#!/usr/bin/env node
/**
 * demo.mjs — End-to-end demo of the human-in-the-loop approval flow. Runs with ZERO API keys.
 *
 * Shows:
 *   1. Loading config + agents.
 *   2. Two agent-proposed ideas added to the basket (pending).
 *   3. Listing pending items.
 *   4. A human approving one and rejecting the other.
 *   5. Resulting basket state (counts).
 *   6. If an LLM provider IS configured, one tiny live caption call; otherwise it skips cleanly.
 *
 * Run: node examples/demo.mjs
 */
import { loadConfig, loadAgents } from '../src/config.mjs';
import { addItems, listBasket, setStatus, counts } from '../src/basket.mjs';
import { availableProviders, cheapLLM } from '../lib/cheap-llm.mjs';

const line = (s = '') => console.log(s);

line('AjansAI — end-to-end demo');
line('=========================\n');

// 1. Config + agents
const cfg = loadConfig();
const agents = loadAgents(cfg);
line(`Brand:  ${cfg.brand.name} (${cfg.brand.region})`);
line(`Agents: ${agents.length} → ${agents.map((a) => a.name || a.id).join(', ') || '(none)'}`);
line('');

// 2. Two agent-proposed ideas → basket
line('Step 1 — an agent drops 2 proposed ideas into the basket:');
const added = addItems([
  { type: 'post', title: `A day in ${cfg.brand.region}`, body: 'Morning market, midday cove, sunset terrace.', agent: agents[0]?.id || 'reporter' },
  { type: 'post', title: 'Local legend of the old harbour', body: 'A short retelling worth a carousel.', agent: agents[0]?.id || 'reporter' },
]);
for (const it of added) line(`  + ${it.id}  [${it.type}]  ${it.title}  (${it.status})`);
line('');

// 3. List pending
line('Step 2 — human opens the cockpit and lists pending items:');
const pending = listBasket({ status: 'pending' });
for (const it of pending) line(`  • ${it.id}  ${it.title}`);
line('');

// 4. Approve one, reject the other (the human-in-the-loop gate)
line('Step 3 — human reviews: approve the first, reject the second:');
const a1 = setStatus(added[0].id, 'approved');
const a2 = setStatus(added[1].id, 'rejected');
line(`  ✓ approved: ${a1?.title}`);
line(`  ✗ rejected: ${a2?.title}`);
line('');

// 5. Resulting basket state
line('Step 4 — resulting basket state:');
line('  ' + JSON.stringify(counts()));
line('');

// 6. Optional live LLM caption
line('Step 5 — live generation (optional, needs an LLM provider):');
const providers = availableProviders();
if (providers.length) {
  try {
    const res = await cheapLLM(
      `Write one short, non-cliché Instagram caption (max 20 words) for a post titled "${added[0].title}" about ${cfg.brand.region}.`,
      { system: `You write for ${cfg.brand.name}. Be concise and specific.`, maxTokens: 60, temperature: 0.6, order: cfg.llm?.order },
    );
    line(`  [${res.provider}/${res.model}] ${res.text}`);
  } catch (e) {
    line(`  (LLM provider set but the call failed: ${String(e.message).slice(0, 120)})`);
  }
} else {
  line('  (no LLM provider set — skipping live generation, basket flow still demoed)');
}
line('');
line('Demo complete — the human-in-the-loop approval flow works end to end.');
