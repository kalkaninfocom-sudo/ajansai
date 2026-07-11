#!/usr/bin/env node
/**
 * setup.mjs — First-run helper. Non-destructive.
 *
 * 1. If .env.local is missing, copy it from .env.example and tell the user to fill it.
 * 2. Print a summary of the loaded config (brand, agents, pillars, schedule).
 * 3. Report which LLM providers are available and whether Telegram is configured.
 * 4. Print actionable next steps.
 */
import { existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, loadAgents, ROOT } from '../src/config.mjs';
import { availableProviders } from '../lib/cheap-llm.mjs';

console.log('AjansAI — setup\n===============\n');

// 1. .env.local
const envLocal = join(ROOT, '.env.local');
const envExample = join(ROOT, '.env.example');
let envJustCreated = false;
if (!existsSync(envLocal)) {
  if (existsSync(envExample)) {
    copyFileSync(envExample, envLocal);
    envJustCreated = true;
    console.log('✓ Created .env.local from .env.example');
  } else {
    console.log('⚠ No .env.local and no .env.example to copy from — create .env.local manually.');
  }
} else {
  console.log('✓ .env.local already exists');
}

// 2. Config summary
const cfg = loadConfig();
const agents = loadAgents(cfg);
console.log('\nConfig');
console.log('------');
console.log(`  Brand:    ${cfg.brand?.name}  (${cfg.brand?.region}, ${cfg.brand?.language}, ${cfg.brand?.timezone})`);
console.log(`  Agents:   ${agents.length} loaded${agents.length ? ' → ' + agents.map((a) => a.id).join(', ') : ''}`);
console.log(`  Pillars:  ${cfg.contentPillars.map((p) => p.label).join(', ') || '(none)'}`);
console.log(`  Schedule: ${(cfg.schedule || []).map((s) => `${s.cron} → ${s.task}`).join(' | ') || '(none)'}`);
console.log(`  Basket:   ${cfg.basket.dir}  streams=[${(cfg.basket.streams || []).join(', ')}]`);

// 3. Providers + Telegram
const providers = availableProviders();
const telegramSet = !!(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_ADMIN_CHAT_ID);
console.log('\nIntegrations');
console.log('------------');
console.log(`  LLM providers: ${providers.length ? providers.join(', ') : '(none — set a key in .env.local or run Ollama)'}`);
console.log(`  Telegram:      ${telegramSet ? '✓ configured' : '✗ not set (TELEGRAM_BOT_TOKEN / TELEGRAM_ADMIN_CHAT_ID)'}`);

// 4. Next steps
console.log('\nNext steps');
console.log('----------');
if (envJustCreated) console.log('  1. Edit .env.local and add at least one LLM key (or run Ollama locally).');
if (!providers.length) console.log('  • No LLM provider yet: add a free key (Groq/Cerebras/Gemini) or `ollama pull llama3.1`.');
if (!telegramSet) console.log('  • For the phone cockpit: create a bot with @BotFather, add token + your chat id.');
console.log('  • Verify health:   node scripts/check.mjs   (or: npx ajansai check)');
console.log('  • Try the demo:    node examples/demo.mjs   (works with zero API keys)');
console.log('  • Start cockpit:   node src/telegram-bot.mjs');
console.log('  • Start scheduler: node src/scheduler.mjs');
console.log('');
