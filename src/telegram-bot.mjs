#!/usr/bin/env node
/**
 * telegram-bot.mjs — Telegram cockpit (control the agency from your phone).
 * ---------------------------------------------------------------------------------------------
 * Run the agency without sitting at the computer. Admin-only, cross-platform, zero deps.
 *
 *   /list           → pending basket items (id + type + title)
 *   /approve <id>   → approve an item
 *   /reject  <id>   → reject an item
 *   /status         → counts + brand + scheduler note
 *   /briefing       → run `node src/briefing.mjs` in the background, reply immediately
 *   /help           → this list
 *   (free text)     → answered by the cheap-LLM assistant, personalised from config
 *
 * Architecture: POLLING (not webhook) — getUpdates every few seconds, offset ensures once-only.
 * Security: ONLY replies to TELEGRAM_ADMIN_CHAT_ID. Every command is try/catch'd; the bot
 * never crashes on a single bad message. Long output is chunked to Telegram's 4096 limit.
 * Commands run ASYNC (spawn) so a long task never blocks the poll loop.
 *
 * Usage: node src/telegram-bot.mjs
 * Test:  node src/telegram-bot.mjs --selftest "/help"   (prints locally, no token needed)
 */
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';
import { loadConfig, ROOT } from './config.mjs';
import { listBasket, setStatus, counts } from './basket.mjs';

// ─── Global handlers — a background service must not die silently ───
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
process.on('uncaughtException', (e) => {
  console.error(`[${stamp()}] [UNCAUGHT]`, e.stack || e.message);
  process.exit(1); // fatal: let the host (systemd / pm2 / Task Scheduler) restart us
});
process.on('unhandledRejection', (reason) => {
  // A single transient rejection must NOT kill the bot (would cause restart + "online" spam).
  console.error(`[${stamp()}] [UNHANDLED_REJECTION]`, String(reason?.stack || reason));
});

const log = (...a) => console.log(`[${stamp()}]`, ...a);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const POLL_MS = 3000;

// --selftest "<msg>" → run one command, print reply to STDOUT (no Telegram, no token needed).
const SELFTEST = process.argv.includes('--selftest');
const SELFTEST_MSG = (() => {
  const i = process.argv.indexOf('--selftest');
  return i >= 0 ? (process.argv[i + 1] || '/help') : null;
})();

const cfg = loadConfig();
const BRAND = cfg.brand?.name || 'AjansAI';
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const ADMIN = String(process.env.TELEGRAM_ADMIN_CHAT_ID || '');
const API = `https://api.telegram.org/bot${TOKEN}`;

// Token/admin are required for LIVE polling only. Selftest renders replies locally, so we
// short-circuit the env check there (help/list still work with no bot token).
if (!SELFTEST && (!TOKEN || !ADMIN)) {
  console.error('✗ TELEGRAM_BOT_TOKEN / TELEGRAM_ADMIN_CHAT_ID missing — set them in .env.local.');
  process.exit(1);
}

// ─── Telegram helpers ───
const escapeHtml = (s) => String(s).replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]));

function chunk(text, limit = 4000) {
  const out = [];
  let buf = '';
  for (const line of String(text || '').split('\n')) {
    if (line.length > limit) {
      if (buf) { out.push(buf); buf = ''; }
      for (let i = 0; i < line.length; i += limit) out.push(line.slice(i, i + limit));
      continue;
    }
    if ((buf + (buf ? '\n' : '') + line).length > limit) { out.push(buf); buf = line; }
    else buf += (buf ? '\n' : '') + line;
  }
  if (buf) out.push(buf);
  return out.length ? out : [''];
}

async function send(text, opts = {}) {
  if (SELFTEST) { console.log('─── BOT REPLY ───\n' + text + '\n─────────────────'); return; }
  for (const c of chunk(text)) {
    try {
      const res = await fetch(`${API}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: ADMIN, text: c, disable_web_page_preview: true, ...opts }),
        signal: AbortSignal.timeout(15000),
      });
      const body = await res.json().catch(() => ({}));
      if (!body.ok) log(`⚠ send failed: ${JSON.stringify(body).slice(0, 200)}`);
      else log(`▶ reply sent (${c.length} chars)`);
    } catch (e) { log('⚠ send error:', e.message); }
    await sleep(300);
  }
}

// ─── Command handlers ───
const HELP =
  `🤖 <b>${escapeHtml(BRAND)} — Cockpit</b>\n\n` +
  '/list — show pending basket items\n' +
  '/approve &lt;id&gt; — approve an item\n' +
  '/reject &lt;id&gt; — reject an item\n' +
  '/status — basket counts + scheduler note\n' +
  '/briefing — run the all-agent briefing in the background\n' +
  '/help — this list\n\n' +
  'Send any plain text and I answer as the assistant for this agency.';

function formatList() {
  const items = listBasket({ status: 'pending' });
  if (!items.length) return '📋 Basket is empty (no pending items).';
  const lines = items.map((it) => `• <code>${escapeHtml(it.id)}</code> [${escapeHtml(it.type)}] ${escapeHtml(it.title)}`);
  return `📋 <b>Pending (${items.length})</b>\n` + lines.join('\n');
}

async function handleCommand(text) {
  const [cmdRaw, ...rest] = text.trim().split(/\s+/);
  const cmd = cmdRaw.toLowerCase().replace(/@.*$/, ''); // /list@BotName → /list
  const arg = rest.join(' ').trim();

  switch (cmd) {
    case '/start':
    case '/help':
      await send(HELP, { parse_mode: 'HTML' });
      return;

    case '/list':
      await send(formatList(), { parse_mode: 'HTML' });
      return;

    case '/approve': {
      if (!arg) { await send('Usage: /approve <id>  (find the id with /list)'); return; }
      const it = setStatus(arg.split(/\s+/)[0], 'approved');
      await send(it ? `✅ Approved: ${it.title} (${it.id})` : `⚠ Not found: ${escapeHtml(arg)}`);
      return;
    }

    case '/reject': {
      if (!arg) { await send('Usage: /reject <id>'); return; }
      const it = setStatus(arg.split(/\s+/)[0], 'rejected');
      await send(it ? `🚫 Rejected: ${it.title} (${it.id})` : `⚠ Not found: ${escapeHtml(arg)}`);
      return;
    }

    case '/status': {
      const c = counts();
      const sched = (cfg.schedule || []).map((s) => `  · ${s.cron} → ${s.task}${s.label ? ` (${s.label})` : ''}`).join('\n')
        || '  · (no scheduled tasks configured)';
      const msg =
        `📊 <b>${escapeHtml(BRAND)}</b>\n` +
        `• Region: ${escapeHtml(cfg.brand?.region || '—')}\n` +
        `• Basket: <b>${c.pending}</b> pending · ${c.hold} hold · ${c.approved} approved · ${c.rejected} rejected\n` +
        `• Schedule (run via <code>ajansai scheduler</code>):\n${escapeHtml(sched).replace(/&lt;|&gt;/g, '')}`;
      await send(msg, { parse_mode: 'HTML' });
      return;
    }

    case '/briefing': {
      await send('🧠 Briefing started in the background. You will see items appear in /list when it finishes.');
      try {
        const child = spawn('node', [join(ROOT, 'src', 'briefing.mjs')], {
          cwd: ROOT, env: process.env, detached: true, stdio: 'ignore',
        });
        child.on('error', (e) => log('⚠ briefing spawn error:', e.message));
        child.unref();
      } catch (e) { await send(`⚠ could not start briefing: ${e.message}`); }
      return;
    }

    default: {
      // Unknown /command → help. Escape it so a raw /<x> doesn't break HTML parsing.
      const safe = escapeHtml(cmd);
      await send(`Unknown command: ${safe}\n\n${HELP}`, { parse_mode: 'HTML' });
      return;
    }
  }
}

// ─── Free text → assistant (cheap-LLM) ───
async function handleFreeText(text) {
  try {
    const { cheapLLM } = await import(pathToFileURL(join(ROOT, 'lib', 'cheap-llm.mjs')).href);
    const b = cfg.brand || {};
    const system =
      `You are the Telegram assistant for ${b.name || 'this agency'}, a local guide for ${b.region || 'the region'}. ` +
      (b.tagline ? `${b.tagline}. ` : '') +
      `Help the founder with local content, ideas and questions. Be concise, honest and useful. ` +
      `Do not invent facts. Reply in ${b.language || 'English'}, in a few sentences at most.`;
    const res = await cheapLLM(text, { system, maxTokens: 500, temperature: 0.5, timeoutMs: 30000, order: cfg.llm?.order });
    await send(res.text || '(empty reply)');
  } catch (e) {
    await send(`⚠ could not answer right now: ${String(e.message).slice(0, 140)}`);
  }
}

// ─── Message router ───
async function processMessage(msg) {
  const chatId = String(msg.chat?.id || '');
  const text = msg.text || '';
  if (chatId !== ADMIN) { log(`⛔ unauthorized chat ${chatId} — ignored`); return; } // SECURITY
  if (!text.trim()) return;
  log(`◀ msg: ${text.slice(0, 80)}`);
  // Run async so a slow command/LLM call never blocks the poll loop.
  const run = text.trim().startsWith('/') ? handleCommand(text) : handleFreeText(text);
  run.catch(async (e) => {
    log('⚠ handler error:', e.message);
    try { await send(`⚠ error handling that: ${String(e.message).slice(0, 140)}`); } catch {}
  });
}

// ─── Polling loop ───
async function main() {
  // Selftest: run one command locally and exit (no polling, no Telegram).
  if (SELFTEST) {
    console.log(`[selftest] msg: ${SELFTEST_MSG}`);
    if (SELFTEST_MSG.trim().startsWith('/')) await handleCommand(SELFTEST_MSG);
    else await handleFreeText(SELFTEST_MSG);
    // Exit naturally (no process.exit): cheap-llm's timeout timer is unref'd and undici's keep-alive
    // socket idles out shortly, so the loop drains cleanly — avoiding the Windows fetch+exit assertion.
    process.exitCode = 0;
    return;
  }

  log(`═══ ${BRAND} COCKPIT BOT ONLINE ═══`);
  let offset = 0;
  try {
    const r = await (await fetch(`${API}/getUpdates?offset=-1&timeout=0`, { signal: AbortSignal.timeout(15000) })).json();
    if (r.ok && r.result?.length) offset = r.result[r.result.length - 1].update_id + 1;
  } catch (e) { log('⚠ initial getUpdates:', e.message); }

  await send(`🟢 ${escapeHtml(BRAND)} cockpit online. Send /help for commands.`, { parse_mode: 'HTML' });

  for (;;) {
    try {
      const url = `${API}/getUpdates?offset=${offset}&timeout=25`;
      const res = await (await fetch(url, { signal: AbortSignal.timeout(30000) })).json();
      if (res.ok && Array.isArray(res.result)) {
        for (const u of res.result) {
          offset = u.update_id + 1;
          if (u.message) await processMessage(u.message);
        }
      }
    } catch (e) {
      log('⚠ poll error (continuing):', e.message);
      await sleep(POLL_MS);
    }
    await sleep(POLL_MS);
  }
}

// pathToFileURL guard: only run when executed directly (not when imported).
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error('[telegram-bot] fatal:', e); process.exit(1); });
}
