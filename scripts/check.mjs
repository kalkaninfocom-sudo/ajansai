#!/usr/bin/env node
/**
 * check.mjs — Health check. Prints a ✓/✗ checklist and exits non-zero on failure.
 *
 * Fails (exit 1) if config or agents fail to load. Warns (still exit 0) if there is no
 * LLM provider AND no Telegram configured — the engine loads but can't generate/notify.
 */
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const results = [];
const ok = (label, extra = '') => results.push({ pass: true, label, extra });
const bad = (label, extra = '') => results.push({ pass: false, label, extra });
const warn = (label, extra = '') => results.push({ pass: 'warn', label, extra });

let fatal = false;

// 1. Config loads
let cfg = null;
try {
  const mod = await import('../src/config.mjs');
  cfg = mod.loadConfig();
  ok('Config loads', `brand="${cfg.brand?.name}"`);
} catch (e) {
  bad('Config loads', e.message);
  fatal = true;
}

// 2. At least one agent loads
let agents = [];
if (cfg) {
  try {
    const { loadAgents } = await import('../src/config.mjs');
    agents = loadAgents(cfg);
    if (agents.length >= 1) ok('Agents load', `${agents.length} agent(s)`);
    else { bad('Agents load', 'no agents found in agents/'); fatal = true; }
  } catch (e) { bad('Agents load', e.message); fatal = true; }
}

// 3. Basket dir writable
if (cfg) {
  try {
    const { ROOT } = await import('../src/config.mjs');
    const dir = join(ROOT, cfg.basket.dir);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const probe = join(dir, `.healthcheck-${Date.now()}`);
    writeFileSync(probe, 'ok');
    rmSync(probe);
    ok('Basket dir writable', cfg.basket.dir);
  } catch (e) { bad('Basket dir writable', e.message); fatal = true; }
}

// 4. At least one output channel (LLM provider or Telegram)
try {
  const { availableProviders } = await import('../lib/cheap-llm.mjs');
  const providers = availableProviders();
  const telegram = !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_ADMIN_CHAT_ID);
  if (providers.length) ok('LLM provider available', providers.join(', '));
  else warn('LLM provider available', 'none set (add a key or run Ollama)');
  if (telegram) ok('Telegram configured', 'token + admin chat id set');
  else warn('Telegram configured', 'not set');
  if (!providers.length && !telegram) warn('Output channel', 'no LLM and no Telegram — engine loads but cannot generate or notify');
} catch (e) { warn('Integrations check', e.message); }

// ─── Print checklist ───
console.log('AjansAI — health check\n======================');
for (const r of results) {
  const mark = r.pass === true ? '✓' : r.pass === 'warn' ? '⚠' : '✗';
  console.log(`  ${mark} ${r.label}${r.extra ? `  — ${r.extra}` : ''}`);
}
console.log('');
if (fatal) { console.error('✗ Health check FAILED (see above).'); process.exit(1); }
console.log('✓ Health check passed.');
process.exit(0);
