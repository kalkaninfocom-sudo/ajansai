#!/usr/bin/env node
/**
 * scheduler.mjs — Config-driven cron runner (zero dependencies, cross-platform).
 *
 * Reads cfg.schedule = [{ cron:'0 7 * * *', task:'briefing', label }] and runs each task
 * when its 5-field cron expression matches the current minute in the tenant timezone.
 * Tasks run detached/async so one long task never blocks the once-a-minute tick.
 *
 * Supported cron syntax (per field): star | number | step (star-slash-n) | range (a-b) | comma list
 * Fields: minute hour day-of-month month day-of-week
 *
 * Usage:
 *   node src/scheduler.mjs            # run forever, checking every minute
 *   node src/scheduler.mjs --once briefing   # run one task now (testing / GitHub Actions)
 */
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { loadConfig, ROOT } from './config.mjs';

const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ');
const log = (...a) => console.log(`[${stamp()}]`, ...a);

// ─── Task registry — extend by adding entries here ───
const TASKS = {
  briefing: () => runNode('src/briefing.mjs'),
};

/** Spawn `node <script>` detached so a long task doesn't block the scheduler tick. */
function runNode(script, args = []) {
  const child = spawn('node', [join(ROOT, script), ...args], {
    cwd: ROOT, env: process.env, detached: true, stdio: 'ignore',
  });
  child.on('error', (e) => log(`⚠ task spawn error (${script}):`, e.message));
  child.unref();
  return child;
}

/** Match one cron field (star, a number, a step like star-slash-15, or a comma list) against a value. */
function fieldMatches(field, value) {
  for (const part of String(field).split(',')) {
    if (part === '*') return true;
    const step = part.match(/^\*\/(\d+)$/);
    if (step) { if (value % Number(step[1]) === 0) return true; continue; }
    const range = part.match(/^(\d+)-(\d+)$/);
    if (range) { if (value >= +range[1] && value <= +range[2]) return true; continue; }
    if (Number(part) === value) return true;
  }
  return false;
}

/** Does a 5-field cron expression match the given time parts? */
function cronMatches(cron, { min, hour, dom, month, dow }) {
  const f = String(cron).trim().split(/\s+/);
  if (f.length !== 5) return false;
  return (
    fieldMatches(f[0], min) &&
    fieldMatches(f[1], hour) &&
    fieldMatches(f[2], dom) &&
    fieldMatches(f[3], month) &&
    fieldMatches(f[4], dow)
  );
}

/** Current time parts in a given IANA timezone. dow: 0=Sunday..6=Saturday. */
function nowInTz(tz) {
  // en-US gives predictable numeric parts; weekday derived separately for dow.
  const d = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hour12: false,
    minute: '2-digit', hour: '2-digit', day: '2-digit', month: '2-digit', weekday: 'short',
  }).formatToParts(d);
  const get = (t) => parts.find((p) => p.type === t)?.value;
  const DOW = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    min: Number(get('minute')),
    hour: Number(get('hour')) % 24, // '24' → 0 at midnight in some locales
    dom: Number(get('day')),
    month: Number(get('month')),
    dow: DOW[get('weekday')] ?? 0,
    key: `${get('month')}-${get('day')} ${get('hour')}:${get('minute')}`,
  };
}

function runTask(task, label) {
  const fn = TASKS[task];
  if (!fn) { log(`⚠ unknown task '${task}' — skipped`); return; }
  log(`▶ running task '${task}'${label ? ` (${label})` : ''}`);
  try { fn(); } catch (e) { log(`⚠ task '${task}' error:`, e.message); }
}

/** Sleep until the top of the next minute (aligns ticks to minute boundaries). */
function msToNextMinute() {
  const now = new Date();
  return 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds());
}

async function main() {
  const cfg = loadConfig();
  const tz = cfg.brand?.timezone || 'UTC';
  const schedule = cfg.schedule || [];

  // --once <task>: run immediately and exit (testing / CI).
  const onceIdx = process.argv.indexOf('--once');
  if (onceIdx >= 0) {
    const task = process.argv[onceIdx + 1];
    if (!task) { console.error('Usage: node src/scheduler.mjs --once <task>'); process.exit(1); }
    runTask(task, '--once');
    return;
  }

  log(`═══ SCHEDULER ONLINE (tz=${tz}, ${schedule.length} task(s)) ═══`);
  for (const s of schedule) log(`  · ${s.cron} → ${s.task}${s.label ? ` (${s.label})` : ''}`);

  let lastKey = ''; // prevent double-run within the same minute
  for (;;) {
    await new Promise((r) => setTimeout(r, msToNextMinute()));
    const t = nowInTz(tz);
    if (t.key === lastKey) continue; // same minute already handled
    lastKey = t.key;
    for (const s of schedule) {
      if (cronMatches(s.cron, t)) runTask(s.task, s.label);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main().catch((e) => { console.error('[scheduler] fatal:', e); process.exit(1); });
}

export { cronMatches, fieldMatches, nowInTz, TASKS };
