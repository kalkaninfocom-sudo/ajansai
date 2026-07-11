/**
 * basket.mjs — File-backed approval queue (human-in-the-loop). No database.
 *
 * The basket is where agents drop proposed content ("items") and a human approves,
 * rejects or holds them from the cockpit (Telegram bot / CLI). Each stream is one
 * JSON file under `cfg.basket.dir`, so it survives restarts with zero infra.
 *
 * Item shape (what agents add): { type, title, body, agent?, meta? }
 * After addItems it also carries:  { id, status:'pending', createdAt }
 *
 * This module is the stable contract other agents import — keep the API shape steady.
 */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, ROOT } from './config.mjs';

const STATUSES = ['pending', 'approved', 'rejected', 'hold'];

/** Absolute path to a stream's JSON file. */
function streamPath(cfg, stream) {
  return join(ROOT, cfg.basket.dir, `${stream}.json`);
}

/** Ensure the basket dir exists (idempotent). */
function ensureDir(cfg) {
  const dir = join(ROOT, cfg.basket.dir);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

/** Read one stream file. Robust to missing/corrupt files -> empty structure. */
function readStream(cfg, stream) {
  const path = streamPath(cfg, stream);
  if (!existsSync(path)) return { stream, updated: null, items: [] };
  try {
    const d = JSON.parse(readFileSync(path, 'utf8'));
    return { stream, updated: d.updated || null, items: Array.isArray(d.items) ? d.items : [] };
  } catch {
    // Corrupt file -> don't blow up the whole cockpit; start fresh for this stream.
    return { stream, updated: null, items: [] };
  }
}

/** Write one stream file (creates dir if missing). */
function writeStream(cfg, stream, items) {
  ensureDir(cfg);
  const payload = { stream, updated: new Date().toISOString(), items };
  writeFileSync(streamPath(cfg, stream), JSON.stringify(payload, null, 2));
}

/** Which streams exist in config (fallback to ['main']). */
function streamsOf(cfg) {
  return (cfg.basket.streams && cfg.basket.streams.length) ? cfg.basket.streams : ['main'];
}

function makeId(stream) {
  return `${stream}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Add items to a stream. Assigns id/status/createdAt to each and persists.
 * @param {Array<{type,title,body,agent?,meta?}>} items
 * @param {string} stream
 * @returns {Array} the added items (with id/status/createdAt)
 */
export function addItems(items, stream = 'main') {
  const cfg = loadConfig();
  const list = Array.isArray(items) ? items : [items];
  const cur = readStream(cfg, stream);
  const added = list.map((it) => ({
    id: makeId(stream),
    status: 'pending',
    createdAt: new Date().toISOString(),
    type: it?.type || 'post',
    title: it?.title || '(untitled)',
    body: it?.body || '',
    ...(it?.agent ? { agent: it.agent } : {}),
    ...(it?.meta ? { meta: it.meta } : {}),
  }));
  writeStream(cfg, stream, [...cur.items, ...added]);
  return added;
}

/**
 * List items across all configured streams (or one). Optionally filter by status
 * ('pending' by default; pass status=null/'all' for every item).
 */
export function listBasket({ status = 'pending', stream } = {}) {
  const cfg = loadConfig();
  const streams = stream ? [stream] : streamsOf(cfg);
  const out = [];
  for (const s of streams) {
    for (const it of readStream(cfg, s).items) {
      const st = it.status || 'pending';
      if (status == null || status === 'all' || st === status) out.push({ ...it, stream: s });
    }
  }
  return out;
}

/** Find one item by id across all streams (returns item with .stream, or null). */
export function getItem(id) {
  const cfg = loadConfig();
  for (const s of streamsOf(cfg)) {
    const it = readStream(cfg, s).items.find((x) => x.id === id);
    if (it) return { ...it, stream: s };
  }
  return null;
}

/**
 * Set an item's status. Persists to the item's own stream.
 * @returns updated item (with .stream) or null if not found / invalid status.
 */
export function setStatus(id, status) {
  if (!STATUSES.includes(status)) return null;
  const cfg = loadConfig();
  for (const s of streamsOf(cfg)) {
    const cur = readStream(cfg, s);
    const idx = cur.items.findIndex((x) => x.id === id);
    if (idx === -1) continue;
    cur.items[idx] = { ...cur.items[idx], status, updatedAt: new Date().toISOString() };
    writeStream(cfg, s, cur.items);
    return { ...cur.items[idx], stream: s };
  }
  return null;
}

/** Tally items by status across all streams. */
export function counts() {
  const cfg = loadConfig();
  const c = { pending: 0, hold: 0, approved: 0, rejected: 0 };
  for (const s of streamsOf(cfg)) {
    for (const it of readStream(cfg, s).items) {
      const st = it.status || 'pending';
      if (st in c) c[st]++;
    }
  }
  return c;
}
