/**
 * config.mjs — Single source of truth for an AjansAI tenant.
 *
 * Everything brand/region-specific lives in `ajansai.config.json` + per-agent JSON files
 * under `agents/`. The engine code (briefing, bot, scheduler) is brand-agnostic and reads
 * only from here. To run AjansAI for a new region you edit config + agents — never the code.
 *
 * Secrets NEVER live in config — they come from the environment (.env.local / .env / host env).
 */
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Load KEY=VALUE pairs from .env.local then .env into process.env (does not overwrite existing). */
export function loadEnv() {
  for (const file of ['.env.local', '.env']) {
    const p = join(ROOT, file);
    if (!existsSync(p)) continue;
    for (const line of readFileSync(p, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
    }
  }
}

const DEFAULTS = {
  brand: { name: 'AjansAI Demo', region: 'Demoville', tagline: '', language: 'en', timezone: 'Europe/Istanbul' },
  contentPillars: [],
  agentsDir: 'agents',
  signals: { rss: [], files: {} },
  schedule: [],
  llm: { order: ['ollama', 'groq', 'cerebras', 'nvidia', 'gemini', 'claude'] },
  telegram: { enabled: true },
  basket: { dir: 'data/basket', streams: ['main'] },
};

/** Deep-ish merge (one level for known objects) of defaults + user config. */
function merge(base, over) {
  const out = { ...base };
  for (const k of Object.keys(over || {})) {
    out[k] = (over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]))
      ? { ...(base[k] || {}), ...over[k] }
      : over[k];
  }
  return out;
}

let _cache = null;
/** Load and cache the tenant config. Path overridable via AJANSAI_CONFIG env. */
export function loadConfig() {
  if (_cache) return _cache;
  loadEnv();
  const path = process.env.AJANSAI_CONFIG ? resolve(process.env.AJANSAI_CONFIG) : join(ROOT, 'ajansai.config.json');
  let user = {};
  try { user = JSON.parse(readFileSync(path, 'utf8')); }
  catch (e) { console.warn(`[config] ${path} okunamadı, varsayılanlar: ${e.message}`); }
  _cache = merge(DEFAULTS, user);
  _cache.llm.order = (process.env.CHEAP_LLM_ORDER?.split(',').map(s => s.trim()).filter(Boolean)) || _cache.llm.order;
  return _cache;
}

/** Replace {{brand.name}}, {{brand.region}}, {{pillars}} … placeholders in a persona string. */
export function renderTemplate(str, cfg) {
  return String(str || '').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_, path) => {
    if (path === 'pillars') return cfg.contentPillars.map(p => `• ${p.label}: ${p.hint || ''}`).join('\n');
    const val = path.split('.').reduce((o, k) => (o == null ? o : o[k]), cfg);
    return val == null ? '' : String(val);
  });
}

/**
 * Load agent personas from `agents/*.json`. Each file:
 *   { id, name, department, focus, pillars:[], technical:false, system:"..." }
 * `system` may use {{brand.*}} / {{pillars}} placeholders (resolved here).
 */
export function loadAgents(cfg = loadConfig()) {
  const dir = join(ROOT, cfg.agentsDir);
  if (!existsSync(dir)) return [];
  const agents = [];
  for (const f of readdirSync(dir).filter(n => n.endsWith('.json')).sort()) {
    try {
      const a = JSON.parse(readFileSync(join(dir, f), 'utf8'));
      if (!a.id) a.id = f.replace(/\.json$/, '');
      a.system = renderTemplate(a.system, cfg);
      a.focus = renderTemplate(a.focus, cfg);
      a.pillars = a.pillars || [];
      a.technical = !!a.technical;
      agents.push(a);
    } catch (e) { console.warn(`[config] agent ${f} atlandı: ${e.message}`); }
  }
  return agents;
}

/** Today's date in the tenant timezone as YYYY-MM-DD. */
export function today(cfg = loadConfig()) {
  return new Date().toLocaleDateString('en-CA', { timeZone: cfg.brand.timezone });
}

export const p = (...parts) => join(ROOT, ...parts);
