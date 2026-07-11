/**
 * cheap-llm.mjs — Cheap/free LLM router (cost control).
 *
 * Routes cheap "grunt" work (extraction, captions, summaries, translation, classification,
 * drafts) to free/cheap models; only falls back to premium (Claude) when needed. This keeps
 * running an autonomous agency essentially free.
 *
 * Providers (priority via env CHEAP_LLM_ORDER; default below):
 *   - ollama   : local, 100% free. Pull a model first: `ollama pull llama3.1`
 *   - groq     : free, no card, fast LPU (Llama 3.3 70B). env: GROQ_API_KEY
 *   - cerebras : free, no card, very fast. env: CEREBRAS_API_KEY
 *   - nvidia   : NVIDIA NIM free tier (~40 RPM), OpenAI-compatible. env: NVIDIA_API_KEY
 *   - gemini   : Google Gemini free tier. env: GOOGLE_GEMINI_API_KEY
 *   - routellm : Abacus RouteLLM smart routing (paid credits). env: ROUTELLM_API_KEY
 *   - claude   : quality fallback. env: ANTHROPIC_API_KEY
 *
 * No server/serverless function required — these are plain HTTP endpoints called from any script.
 *
 * Usage:
 *   import { cheapLLM } from '../lib/cheap-llm.mjs';
 *   const { text } = await cheapLLM('Extract events from: ...', { system: '...', json: true });
 */

const ENV = (k) => process.env[k];

// Timeout signal whose timer is UNREF'd — unlike AbortSignal.timeout(), a resolved fetch won't leave a
// ref'd timer keeping the event loop (and CLI processes) alive for the full timeout. Also avoids a Windows
// libuv assertion when a script calls process.exit() right after a fetch.
function timeoutSignal(ms) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(new Error(`timeout after ${ms}ms`)), ms);
  if (typeof t.unref === 'function') t.unref();
  return ctl.signal;
}

const PROVIDERS = {
  ollama: {
    available: () => true, // local; verified at call time
    url: 'http://localhost:11434/v1/chat/completions',
    headers: () => ({ 'Content-Type': 'application/json' }),
    model: () => ENV('OLLAMA_MODEL') || 'llama3.1',
    openai: true,
  },
  groq: {
    available: () => !!ENV('GROQ_API_KEY'),
    url: 'https://api.groq.com/openai/v1/chat/completions',
    headers: () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${ENV('GROQ_API_KEY')}` }),
    model: () => ENV('GROQ_MODEL') || 'llama-3.3-70b-versatile',
    openai: true,
  },
  cerebras: {
    available: () => !!ENV('CEREBRAS_API_KEY'),
    url: 'https://api.cerebras.ai/v1/chat/completions',
    headers: () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${ENV('CEREBRAS_API_KEY')}` }),
    model: () => ENV('CEREBRAS_MODEL') || 'gemma-4-31b',
    openai: true,
  },
  nvidia: {
    available: () => !!ENV('NVIDIA_API_KEY'),
    url: 'https://integrate.api.nvidia.com/v1/chat/completions',
    headers: () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${ENV('NVIDIA_API_KEY')}` }),
    model: () => ENV('NVIDIA_MODEL') || 'meta/llama-3.3-70b-instruct',
    openai: true,
  },
  routellm: {
    available: () => !!(ENV('ROUTELLM_API_KEY') || ENV('ABACUS_API_KEY')),
    url: 'https://routellm.abacus.ai/v1/chat/completions',
    headers: () => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${ENV('ROUTELLM_API_KEY') || ENV('ABACUS_API_KEY')}` }),
    model: () => ENV('ROUTELLM_MODEL') || 'route-llm',
    openai: true,
  },
  gemini: {
    available: () => !!ENV('GOOGLE_GEMINI_API_KEY'),
    custom: 'gemini',
    model: () => ENV('GEMINI_MODEL') || 'gemini-2.0-flash',
  },
  claude: {
    available: () => !!ENV('ANTHROPIC_API_KEY'),
    custom: 'claude',
    model: () => ENV('CLAUDE_CHEAP_MODEL') || 'claude-haiku-4-5',
  },
};

function order() {
  const raw = ENV('CHEAP_LLM_ORDER');
  if (raw) return raw.split(',').map(s => s.trim()).filter(Boolean);
  return ['ollama', 'groq', 'cerebras', 'nvidia', 'gemini', 'claude'];
}

async function callOpenAICompat(prov, messages, opts) {
  const res = await fetch(prov.url, {
    method: 'POST',
    headers: prov.headers(),
    body: JSON.stringify({
      model: prov.model(),
      messages,
      temperature: opts.temperature ?? 0.4,
      max_tokens: opts.maxTokens ?? 700,
      ...(opts.json ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: timeoutSignal(opts.timeoutMs ?? 30000),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
  const d = await res.json();
  // Reasoning models (e.g. gpt-oss) may leave content empty → fall back to reasoning_content.
  return d.choices?.[0]?.message?.content || d.choices?.[0]?.message?.reasoning_content || '';
}

async function callGemini(prov, messages, opts) {
  const sys = messages.find(m => m.role === 'system')?.content;
  const contents = messages.filter(m => m.role !== 'system')
    .map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }));
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${prov.model()}:generateContent?key=${ENV('GOOGLE_GEMINI_API_KEY')}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents,
      ...(sys ? { systemInstruction: { parts: [{ text: sys }] } } : {}),
      generationConfig: {
        temperature: opts.temperature ?? 0.4, maxOutputTokens: opts.maxTokens ?? 700,
        ...(opts.json ? { responseMimeType: 'application/json' } : {}),
      },
    }),
    signal: timeoutSignal(opts.timeoutMs ?? 30000),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
  const d = await res.json();
  return d.candidates?.[0]?.content?.parts?.map(x => x.text).join('') ?? '';
}

async function callClaude(prov, messages, opts) {
  const sys = messages.find(m => m.role === 'system')?.content;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': ENV('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({
      model: prov.model(), max_tokens: opts.maxTokens ?? 700,
      ...(sys ? { system: sys } : {}),
      messages: messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: m.content })),
    }),
    signal: timeoutSignal(opts.timeoutMs ?? 30000),
  });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
  const d = await res.json();
  return d.content?.map(b => b.text).join('') ?? '';
}

/**
 * Route grunt work to the first working cheap provider.
 * @param {string|Array} prompt  Plain text or [{role,content}] messages
 * @param {object} opts { system, json, maxTokens, temperature, only, order, timeoutMs, verbose }
 * @returns {Promise<{text, provider, model}>}
 */
export async function cheapLLM(prompt, opts = {}) {
  const messages = typeof prompt === 'string'
    ? [...(opts.system ? [{ role: 'system', content: opts.system }] : []), { role: 'user', content: prompt }]
    : prompt;

  const seq = opts.only ? [opts.only] : (Array.isArray(opts.order) && opts.order.length ? opts.order : order());
  const errors = [];
  for (const name of seq) {
    const prov = PROVIDERS[name];
    if (!prov || !prov.available()) { errors.push(`${name}: missing/no-key`); continue; }
    try {
      let text;
      if (prov.openai) text = await callOpenAICompat(prov, messages, opts);
      else if (prov.custom === 'gemini') text = await callGemini(prov, messages, opts);
      else if (prov.custom === 'claude') text = await callClaude(prov, messages, opts);
      if (text && text.trim()) {
        if (opts.verbose) console.error(`[cheap-llm] ✓ ${name} (${prov.model()})`);
        return { text: text.trim(), provider: name, model: prov.model() };
      }
      errors.push(`${name}: empty`);
    } catch (e) {
      errors.push(`${name}: ${e.message}`);
      if (opts.verbose) console.error(`[cheap-llm] ✗ ${name}: ${e.message}`);
    }
  }
  throw new Error(`All providers failed → ${errors.join(' | ')}`);
}

/** JSON shortcut (parse + tolerant extraction). */
export async function cheapJSON(prompt, opts = {}) {
  const { text, provider, model } = await cheapLLM(prompt, { ...opts, json: true });
  try {
    const m = text.match(/\{[\s\S]*\}/);
    return { data: JSON.parse(m ? m[0] : text), provider, model };
  } catch {
    throw new Error(`cheapJSON parse error (${provider}): ${text.slice(0, 120)}`);
  }
}

export function availableProviders() {
  return Object.entries(PROVIDERS).filter(([, prov]) => prov.available()).map(([k]) => k);
}

// CLI smoke test: node lib/cheap-llm.mjs "say hi"
if (process.argv[1]?.endsWith('cheap-llm.mjs')) {
  const q = process.argv[2] || 'In one word: what is an AI agent?';
  console.error('Available providers:', availableProviders().join(', ') || '(none — no keys set)');
  try {
    const r = await cheapLLM(q, { verbose: true, maxTokens: 50 });
    console.log(`\n[${r.provider}/${r.model}] ${r.text}`);
  } catch (e) { console.error('ERROR:', e.message); }
}
