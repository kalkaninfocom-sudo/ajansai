/**
 * diversify.mjs — Anti-slop / diversity filter for briefing content ideas.
 *
 * Ports the "filterAndDiversify" logic from a working system and makes it fully
 * config-driven. Its job: given a flat list of freshly-generated content ideas,
 * drop the ones that are (a) AI cliché slop, (b) near-duplicates of each other,
 * (c) near-duplicates of what we already produced in the recent past, and
 * (d) over the per-topic daily quota. Everything kept is recorded into a rolling
 * history so future runs stay fresh.
 *
 * All knobs come from `cfg.diversity`:
 *   - clichePatterns[]      → case-insensitive RegExps; a title matching any is dropped
 *   - dailyTopicQuota{}     → { topicKey: maxPerDay } cap per topic per run
 *   - similarityThreshold   → 0..1; titles at/above this are treated as duplicates
 *   - historyWindowDays     → how many days of history to keep / compare against
 *
 * History file: data/briefing/topic-history.json  shape { topics:[{topic,title,date}] }
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { ROOT, p, today } from './config.mjs';

const HISTORY_PATH = p('data', 'briefing', 'topic-history.json');

/** Normalize a title for comparison: lowercase, strip punctuation, collapse whitespace. */
export function normalizeTitle(title) {
  return String(title || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ') // drop punctuation/symbols (unicode-aware)
    .replace(/\s+/g, ' ')
    .trim();
}

/** Jaccard word-overlap similarity of two titles → 0..1. */
export function titleSimilarity(a, b) {
  const wa = new Set(normalizeTitle(a).split(' ').filter(Boolean));
  const wb = new Set(normalizeTitle(b).split(' ').filter(Boolean));
  if (!wa.size || !wb.size) return 0;
  let inter = 0;
  for (const w of wa) if (wb.has(w)) inter++;
  const union = wa.size + wb.size - inter;
  return union ? inter / union : 0;
}

/** Build case-insensitive RegExps from the configured cliché pattern strings. */
function clicheRegexes(cfg) {
  return (cfg.diversity?.clichePatterns || []).map(s => {
    try { return new RegExp(s, 'i'); } catch { return null; }
  }).filter(Boolean);
}

/** Read the rolling history file (tolerant), pruned to the configured window. */
export function loadHistory(cfg) {
  let hist = { topics: [] };
  try {
    const raw = JSON.parse(readFileSync(HISTORY_PATH, 'utf8'));
    if (raw && Array.isArray(raw.topics)) hist = raw;
  } catch { /* no/broken history → fresh */ }
  return pruneHistory(hist, cfg);
}

/** Drop history entries older than historyWindowDays. */
function pruneHistory(hist, cfg) {
  const windowDays = cfg.diversity?.historyWindowDays ?? 7;
  const cutoff = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const topics = (hist.topics || []).filter(t => {
    const ts = Date.parse(`${t.date}T00:00:00Z`);
    return Number.isNaN(ts) ? true : ts >= cutoff;
  });
  return { topics };
}

/** Persist history to disk (creates the folder if missing). */
export function saveHistory(history) {
  mkdirSync(dirname(HISTORY_PATH), { recursive: true });
  writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2));
}

/**
 * Filter + diversify a flat idea list.
 * @param {Array} ideas    [{ type, title, angle, agent, department, topic? }, ...]
 * @param {object} cfg     loaded config (uses cfg.diversity + cfg.contentPillars)
 * @param {object} history { topics:[{topic,title,date}] } — recent rolling history
 * @returns {{ kept:Array, dropped:Array, history:object }}
 */
export function filterAndDiversify(ideas, cfg, history = { topics: [] }) {
  const date = today(cfg);
  const cliches = clicheRegexes(cfg);
  const quota = cfg.diversity?.dailyTopicQuota || {};
  const threshold = cfg.diversity?.similarityThreshold ?? 0.7;

  // Recent history titles to dedup against (the real bug in the original: NOT checking these).
  const historyTitles = (history.topics || []).map(t => t.title).filter(Boolean);

  const kept = [];
  const dropped = [];
  const keptTitles = [];           // titles kept in THIS run (also deduped against)
  const topicCounts = {};          // per-topic counter for the daily quota

  for (const idea of ideas) {
    const title = String(idea.title || '').trim();
    if (!title) { dropped.push({ ...idea, reason: 'empty-title' }); continue; }

    // (a) cliché slop
    const clicheHit = cliches.find(re => re.test(title));
    if (clicheHit) { dropped.push({ ...idea, reason: `cliche:${clicheHit.source}` }); continue; }

    // (b+c) similarity dedup against BOTH this run's kept titles AND recent history
    const dupAgainst = [...keptTitles, ...historyTitles];
    const sim = dupAgainst.reduce((max, t) => Math.max(max, titleSimilarity(title, t)), 0);
    if (sim >= threshold) { dropped.push({ ...idea, reason: `similar:${sim.toFixed(2)}` }); continue; }

    // (d) per-topic daily quota (only enforced for topics that HAVE a configured cap)
    const topic = idea.topic || pickTopic(idea, cfg);
    if (topic && Object.prototype.hasOwnProperty.call(quota, topic)) {
      const used = topicCounts[topic] || 0;
      if (used >= quota[topic]) { dropped.push({ ...idea, reason: `quota:${topic}` }); continue; }
      topicCounts[topic] = used + 1;
    }

    kept.push({ ...idea, topic });
    keptTitles.push(title);
  }

  // ALL kept titles (not just quota-matched) go into history — keeps future runs fresh.
  const newHistory = pruneHistory({
    topics: [
      ...(history.topics || []),
      ...kept.map(k => ({ topic: k.topic || '', title: k.title, date })),
    ],
  }, cfg);

  return { kept, dropped, history: newHistory };
}

/** Best-effort topic guess: match idea title/angle against content-pillar keys/labels. */
function pickTopic(idea, cfg) {
  const hay = normalizeTitle(`${idea.title} ${idea.angle || ''}`);
  for (const pil of cfg.contentPillars || []) {
    const key = String(pil.key || '').toLowerCase();
    const label = normalizeTitle(pil.label);
    if ((key && hay.includes(key)) || (label && hay.includes(label))) return pil.key;
  }
  return '';
}

export { HISTORY_PATH };
