#!/usr/bin/env node
/**
 * briefing.mjs — Generalized daily all-agent content briefing.
 *
 * Every configured agent (see agents/*.json) reads a shared block of fresh signals
 * plus its own role/focus/pillars, then returns a small JSON payload: one observation,
 * 1–2 concrete content ideas, and one improvement suggestion. Technical agents produce
 * ONLY an improvement (no ideas). All ideas are flattened, run through the anti-slop
 * diversity filter, written to disk, pushed into the content basket, and summarized to
 * Telegram (or stdout).
 *
 * Brand/region/language/pillars are 100% config-driven — no hardcoded brand.
 * Cheap-LLM router keeps it essentially free; every step is non-fatal.
 *
 * Usage: node src/briefing.mjs [--dry] [--only=id1,id2]
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { loadConfig, loadAgents, loadEnv, today, p } from './config.mjs';
import { cheapLLM } from '../lib/cheap-llm.mjs';
import { filterAndDiversify, loadHistory, saveHistory } from './diversify.mjs';

// ─── small helpers ───
const readJsonSafe = async (absPath, fallback) => {
  try { return JSON.parse(await readFile(absPath, 'utf8')); } catch { return fallback; }
};
const escHtml = s => String(s || '').replace(/[<>&]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ─── 1) FRESH SIGNALS (shared context for every agent) ───
async function gatherSignals(cfg) {
  const parts = [];
  const files = cfg.signals?.files || {};

  // Local news JSON — shape tolerant: { items:[{title,category,source}] }
  if (files.news) {
    const news = await readJsonSafe(p(files.news), { items: [] });
    const lines = (news.items || news || []).slice(0, 10)
      .map(n => `- [${n.category || 'news'}] ${n.title || ''}${n.source ? ' (' + n.source + ')' : ''}`)
      .filter(l => l.length > 8);
    if (lines.length) parts.push('NEWS (today):\n' + lines.join('\n'));
  }

  // Local events JSON — shape tolerant: { items:[{title,category,source}] }
  if (files.events) {
    const events = await readJsonSafe(p(files.events), { items: [] });
    const lines = (events.items || events || []).slice(0, 10)
      .map(e => `- ${e.title || ''}${e.category ? ' [' + e.category + ']' : ''}${e.source ? ' (' + e.source + ')' : ''}`)
      .filter(l => l.length > 4);
    if (lines.length) parts.push('EVENTS (today):\n' + lines.join('\n'));
  }

  // Optional RSS feeds — best-effort, skip silently on any error.
  for (const url of cfg.signals?.rss || []) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) continue;
      const xml = await res.text();
      const titles = [...xml.matchAll(/<title>([\s\S]*?)<\/title>/gi)]
        .map(m => m[1].replace(/<!\[CDATA\[|\]\]>/g, '').replace(/\s+/g, ' ').trim())
        .filter(Boolean).slice(1, 6); // skip channel title
      if (titles.length) parts.push(`RSS (${new URL(url).hostname}):\n` + titles.map(t => `- ${t}`).join('\n'));
    } catch { /* best-effort */ }
  }

  return parts.join('\n\n') || '(no fresh signals — produce evergreen content from the pillars)';
}

// ─── 2) TASK PROMPT per agent ───
const IDEA_SCHEMA = `{"observation":"...","ideas":[{"type":"article|reel","title":"...","angle":"..."}],"improvement":"..."}`;

function buildTask(agent, cfg, signals, date) {
  const pillars = (cfg.contentPillars || []).map(p => `• ${p.label}: ${p.hint || ''}`).join('\n');
  const brand = cfg.brand || {};
  const head =
    `Today is ${date}. You work for ${brand.name}, an AI-run local media brand for the ${brand.region} region. ` +
    `Fresh news is rare — your job is NOT to repeat headlines but to produce ORIGINAL, EVERGREEN, engaging content in your role.\n\n` +
    `CONTENT PILLARS (draw ORIGINAL, TIMELESS content from these):\n${pillars}\n\n` +
    `YOUR FOCUS: ${agent.focus || '(general)'}\n` +
    `YOUR PILLARS: ${(agent.pillars || []).join(', ') || '(any)'}\n\n` +
    `(Optional fresh signals — use ONLY if genuinely interesting; skip routine/bureaucratic items):\n${signals}\n\n`;

  if (agent.technical) {
    return head +
      `You are a TECHNICAL agent. Produce NO content ideas.\n` +
      `Return: an "observation" (1 line on the state of the product in your area) and an "improvement" ` +
      `(1 concrete, actionable suggestion to improve the platform in your area). Leave "ideas" as [].\n` +
      `Language: ${brand.language}. Output ONLY this JSON: ${IDEA_SCHEMA}`;
  }

  return head +
    `Produce, per your ROLE:\n` +
    `1) observation: 1 fresh OR evergreen angle worth working today (short).\n` +
    `2) ideas: 1-2 ORIGINAL content pieces — each {type: "article" or "reel", title (catchy), angle (1 sentence)}. ` +
    `Prefer EVERGREEN (history/business story/culture/food/nature) over news repetition. Stay in your own pillars.\n` +
    `3) improvement: 1 concrete suggestion to improve the platform in your area.\n\n` +
    `RULES: Base history/legend on well-documented general knowledge. NEVER invent business-specific numbers/dates ` +
    `(how old, revenue, etc.) — propose the angle and note the real detail comes from the business. No clichés, filler or praise. ` +
    `Language: ${brand.language}. Output ONLY this JSON: ${IDEA_SCHEMA}`;
}

// ─── 3) TOLERANT JSON PARSING (robust extraction + repair) ───

/** Strip code fences / prose and return the first balanced {...} object substring, or null. */
function extractJsonObject(text) {
  let t = String(text || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const start = t.indexOf('{');
  if (start === -1) return null;
  // Walk to the matching close brace (string-aware) so we ignore braces inside strings.
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return t.slice(start, i + 1); }
  }
  // Unbalanced (truncated output) → return from first brace; repairText will try to fix.
  return t.slice(start);
}

/** Light repairs for truncated/loose JSON: trailing commas, unterminated string/array/object. */
function repairText(raw) {
  let t = String(raw || '').trim().replace(/,\s*([}\]])/g, '$1'); // trailing commas
  // Close an unterminated string.
  let inStr = false, esc = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; }
    else if (ch === '"') inStr = true;
  }
  if (inStr) t += '"';
  // Balance brackets/braces (append missing closers in the right order).
  const stack = [];
  inStr = false; esc = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') stack.pop();
  }
  while (stack.length) t += stack.pop() === '{' ? '}' : ']';
  return t.replace(/,\s*([}\]])/g, '$1');
}

/** Parse the model text into a raw object (best-effort, several fallbacks). */
function parseIdeaJson(text) {
  const candidate = extractJsonObject(text);
  if (!candidate) return null;
  for (const c of [candidate, repairText(candidate), candidate.replace(/\\"/g, '"'), candidate.replace(/\\\\/g, '\\')]) {
    try { return JSON.parse(c); } catch { /* next */ }
  }
  return null;
}

/** Coerce one raw idea into { type, title, angle }; accept several field-name variants. */
function normalizeIdea(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const type = /reel|video|short/i.test(String(raw.type || raw.format || 'article')) ? 'reel' : 'article';
  const title = String(raw.title || raw.headline || raw.name || '').trim();
  const angle = String(raw.angle || raw.description || raw.summary || raw.hook || '').trim();
  if (!title) return null;
  return { type, title, angle };
}

/** Normalize a whole model payload into { observation, ideas[], improvement }. */
function normalizePayload(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const observation = String(raw.observation || raw.note || raw.summary || '').trim();
  const improvement = String(raw.improvement || raw.suggestion || raw.fix || '').trim();
  const rawIdeas = raw.ideas || raw.content_ideas || raw.contentIdeas || raw.items || [];
  const ideas = (Array.isArray(rawIdeas) ? rawIdeas : []).map(normalizeIdea).filter(Boolean);
  if (!observation && !improvement && !ideas.length) return null;
  return { observation, ideas, improvement };
}

// ─── Basket import (guarded — briefing must still run if basket.mjs isn't there yet) ───
async function pushToBasket(items, stream = 'main') {
  if (!existsSync(p('src', 'basket.mjs'))) { console.log('ℹ basket not available (src/basket.mjs missing) — skipped'); return; }
  try {
    const { addItems } = await import(pathToFileURL(p('src', 'basket.mjs')).href);
    if (typeof addItems !== 'function') throw new Error('addItems not exported');
    const added = addItems(items, stream);
    console.log(`✓ ${added?.length ?? items.length} ideas → basket (${stream})`);
  } catch (e) {
    console.log(`ℹ basket not available (${e.message}) — skipped`);
  }
}

// ─── Telegram summary (department-grouped, HTML-escaped, chunked) ───
function chunkForTelegram(body, size = 3800) {
  const chunks = [];
  for (let i = 0; i < body.length; i += size) chunks.push(body.slice(i, i + size));
  return chunks;
}

async function sendTelegram(results, ideas, cfg, date) {
  const token = process.env.TELEGRAM_BOT_TOKEN, chat = process.env.TELEGRAM_ADMIN_CHAT_ID;
  const byDept = {};
  for (const r of results) (byDept[r.department || 'other'] ||= []).push(r);

  let body = `<b>☀️ Daily Agency Briefing — ${escHtml(cfg.brand?.name)} — ${date}</b>\n${results.length} agents reported.\n`;
  for (const [dept, list] of Object.entries(byDept)) {
    body += `\n<b>${escHtml(dept)}</b>\n`;
    for (const r of list) body += `• <b>${escHtml(r.name || r.id)}</b>: ${escHtml(String(r.observation || '').slice(0, 160))}\n`;
  }
  const articles = ideas.filter(i => i.type === 'article').slice(0, 8);
  const reels = ideas.filter(i => i.type === 'reel').slice(0, 8);
  if (articles.length) body += `\n<b>📰 Article ideas</b>\n` + articles.map(i => `• ${escHtml(i.title)}`).join('\n') + '\n';
  if (reels.length) body += `\n<b>🎬 Reel ideas</b>\n` + reels.map(i => `• ${escHtml(i.title)}`).join('\n') + '\n';
  const improvements = results.map(r => r.improvement).filter(Boolean).slice(0, 6);
  if (improvements.length) body += `\n<b>🚀 Improvements</b>\n` + improvements.map(d => `• ${escHtml(String(d).slice(0, 140))}`).join('\n');

  if (!token || !chat) { console.log('\n' + body.replace(/<\/?b>/g, '')); console.log('\nℹ Telegram env not set — printed to stdout.'); return; }
  for (const c of chunkForTelegram(body)) {
    try {
      await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chat, text: c, parse_mode: 'HTML', disable_web_page_preview: true }),
      });
    } catch (e) { console.warn('telegram fail:', e.message); }
    await sleep(400);
  }
  console.log('✓ Telegram briefing sent');
}

// ─── Main run (exported for reuse) ───
export async function runBriefing(opts = {}) {
  loadEnv();
  const cfg = loadConfig();
  const dry = !!opts.dry;
  const only = opts.only || null; // array of agent ids
  const date = today(cfg);

  console.log(`\n════ DAILY BRIEFING — ${cfg.brand?.name} — ${date} ════`);
  let agents = loadAgents(cfg);
  if (only?.length) agents = agents.filter(a => only.includes(a.id));
  if (!agents.length) { console.log('No agents to run.'); return { date, results: [], ideas: [], dropped: [] }; }
  console.log(`${agents.length} agents · gathering fresh signals...`);

  const signals = await gatherSignals(cfg);
  const results = [];

  for (const agent of agents) {
    if (dry) { console.log(`  [dry] ${agent.id}`); continue; }
    const task = buildTask(agent, cfg, signals, date);
    let payload = null;
    for (let attempt = 1; attempt <= 2 && !payload; attempt++) {
      try {
        const res = await cheapLLM(task, {
          system: agent.system, json: true, maxTokens: 900, temperature: 0.4,
          order: cfg.llm?.order, timeoutMs: 60000,
        });
        payload = normalizePayload(parseIdeaJson(res.text));
        if (payload) payload._provider = res.provider;
      } catch { /* retry */ }
    }
    if (payload) {
      results.push({ id: agent.id, name: agent.name, department: agent.department, ...payload });
      console.log(`  ✓ ${agent.id} (${payload._provider || '?'})`);
    } else {
      console.log(`  ✗ ${agent.id} — no output (skipped)`);
    }
    await sleep(800); // quota-friendly stagger
  }

  // Flatten ideas (attach agent + department, tolerate technical agents having none).
  const flatIdeas = results.flatMap(r => (r.ideas || []).map(i => ({
    type: i.type, title: i.title, angle: i.angle, agent: r.id, department: r.department,
  })));

  // Diversity filter (config-driven; dedups vs this run + rolling history).
  const history = loadHistory(cfg);
  const { kept, dropped, history: newHistory } = filterAndDiversify(flatIdeas, cfg, history);
  console.log(`\n${flatIdeas.length} ideas → ${kept.length} kept, ${dropped.length} dropped.`);

  if (dry) { console.log('dry — no files written.'); return { date, results, ideas: kept, dropped }; }

  // ─── Write outputs ───
  const briefDir = p('data', 'briefing');
  await mkdir(briefDir, { recursive: true });
  const generatedAt = new Date().toISOString();
  await writeFile(p('data', 'briefing', `${date}.json`),
    JSON.stringify({ date, generatedAt, count: results.length, agents: results }, null, 2));
  await writeFile(p('data', 'briefing', 'content-ideas.json'),
    JSON.stringify({ date, generatedAt, ideas: kept, dropped }, null, 2));
  saveHistory(newHistory);
  console.log(`✓ briefing/${date}.json + content-ideas.json + topic-history.json`);

  // ─── Push kept ideas into the basket ───
  if (kept.length) {
    await pushToBasket(kept.map(idea => ({
      type: idea.type, title: idea.title, body: idea.angle, agent: idea.agent,
      meta: { department: idea.department },
    })), 'main');
  }

  // ─── Telegram / stdout summary ───
  if (cfg.telegram?.enabled) await sendTelegram(results, kept, cfg, date);
  else console.log('ℹ Telegram disabled in config.');

  return { date, results, ideas: kept, dropped };
}

// ─── CLI entry (cross-platform guard) ───
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const dry = process.argv.includes('--dry');
  const only = (process.argv.find(a => a.startsWith('--only=')) || '').split('=')[1]?.split(',').filter(Boolean) || null;
  runBriefing({ dry, only }).catch(e => { console.error('[briefing]', e); process.exit(0); });
}
