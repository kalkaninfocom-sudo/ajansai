# AjansAI Architecture

## Design Philosophy

AjansAI is built on one principle: **the engine is brand-agnostic, the config is brand-specific**.

Every piece of brand knowledge — name, region, language, content pillars, agent personas, LLM preferences, schedule — lives in `ajansai.config.json` and `agents/*.json`. The engine code (`src/`, `lib/`) contains no brand references. To deploy AjansAI for a different client, you change config and agents. You never touch the engine.

A second principle governs dependencies: **zero runtime packages**. The entire stack is Node.js built-ins (`node:fs`, `node:path`) plus native `fetch`. This keeps deployment trivial (no `npm install`, no lockfile drift, no supply-chain surface), and makes the code readable without framework knowledge.

---

## Data Flow

```
Environment (.env.local / .env)
        │
        ▼
src/config.mjs ──── loadConfig() ──── ajansai.config.json
        │                                      │
        │           loadAgents() ──── agents/*.json
        │                    │
        │              renderTemplate()
        │           (resolves {{brand.*}}, {{pillars}})
        │
        ▼
src/briefing.mjs
  For each agent:
    1. Build context (RSS feeds, data files from signals.*)
    2. Compose system + user prompt using agent.system + agent.focus
    3. Call cheapLLM() → observation, ideas[], improvement
  Collect all ideas into a flat list

        │
        ▼
src/diversify.mjs ── filterAndDiversify()
  For each idea:
    a. Cliché block (regex match against diversity.clichePatterns)
    b. Within-run similarity dedup (Jaccard ≥ threshold → drop)
    c. Cross-run history dedup (Jaccard vs. last N days → drop)
    d. Per-topic daily quota (drop when cap reached)
  Record kept titles into rolling history file

        │  kept ideas
        ▼
src/basket.mjs ── addItems()
  Assign id / status:'pending' / createdAt
  Persist to data/basket/<stream>.json

        │
        ▼
src/telegram-bot.mjs          src/scheduler.mjs
  /list → listBasket()          cron → briefing task
  /approve → setStatus()        (or GitHub Actions)
  /reject  → setStatus()
  /status  → counts()
  /briefing → trigger run

        │  approved items
        ▼
  publish adapter (you implement)
  src/adapters/<platform>.mjs
```

---

## Module Reference

### `src/config.mjs`

**Responsibility:** Single source of truth. Loads `.env.local`/`.env`, parses `ajansai.config.json`, merges with defaults, loads and template-renders agent personas.

**Key exports:**

| Export | Description |
|--------|-------------|
| `loadConfig()` | Returns the merged, cached tenant config. Reads `AJANSAI_CONFIG` env to override path. |
| `loadAgents(cfg?)` | Reads all `agents/*.json`, resolves `{{brand.*}}`/`{{pillars}}` placeholders, returns array. |
| `renderTemplate(str, cfg)` | Replaces `{{dotted.path}}` and `{{pillars}}` in any string. |
| `loadEnv()` | Parses `.env.local` then `.env` into `process.env` (no-overwrite). |
| `today(cfg?)` | Returns `YYYY-MM-DD` in the tenant timezone. |
| `ROOT` | Absolute path to the project root. |
| `p(...parts)` | `path.join(ROOT, ...parts)` shorthand. |

Secrets are never in `ajansai.config.json` — they come from the environment. `loadConfig()` never reads API keys; `cheap-llm.mjs` reads them directly from `process.env`.

---

### `lib/cheap-llm.mjs`

**Responsibility:** Route "grunt" LLM work to the cheapest working provider. Keeps running costs near zero.

**Providers** (default priority order):

| Name | Endpoint | Free? | Key env |
|------|----------|-------|---------|
| `ollama` | `localhost:11434` | Yes (local) | none — model via `OLLAMA_MODEL` |
| `groq` | `api.groq.com` | Free tier, no card | `GROQ_API_KEY` |
| `cerebras` | `api.cerebras.ai` | Free tier, no card | `CEREBRAS_API_KEY` |
| `nvidia` | `integrate.api.nvidia.com` | Free NIM tier | `NVIDIA_API_KEY` |
| `gemini` | `generativelanguage.googleapis.com` | Free tier | `GOOGLE_GEMINI_API_KEY` |
| `routellm` | `routellm.abacus.ai` | Paid credits | `ROUTELLM_API_KEY` |
| `claude` | `api.anthropic.com` | Paid | `ANTHROPIC_API_KEY` |

Priority is overridable at runtime via `CHEAP_LLM_ORDER=groq,cerebras` env or per-call `opts.order`.

**Key exports:**

| Export | Description |
|--------|-------------|
| `cheapLLM(prompt, opts)` | Main entry. Returns `{ text, provider, model }`. |
| `cheapJSON(prompt, opts)` | Like `cheapLLM` but parses JSON from the response (tolerant extraction). |
| `availableProviders()` | Returns array of provider names that have a key configured. |

**`opts` fields:**

| Field | Default | Description |
|-------|---------|-------------|
| `system` | — | System message string |
| `json` | `false` | Request JSON output mode (where supported) |
| `maxTokens` | `700` | Max output tokens |
| `temperature` | `0.4` | Sampling temperature |
| `order` | config default | Override provider order for this call |
| `only` | — | Force a single provider |
| `timeoutMs` | `30000` | Per-request timeout |
| `verbose` | `false` | Log provider name and errors to stderr |

---

### `src/diversify.mjs`

**Responsibility:** Anti-slop diversity filter. Takes a flat list of agent-generated ideas and removes low-quality or redundant entries before they reach the basket.

**Filter pipeline** (applied in order per idea):

1. **Cliché block** — title is tested against each regex in `diversity.clichePatterns`. Match → dropped with reason `cliche:<pattern>`.
2. **Within-run dedup** — Jaccard similarity of the normalized title against all titles kept so far in this run. Score ≥ `similarityThreshold` → dropped with reason `similar:<score>`.
3. **Cross-run history dedup** — same Jaccard check but against titles recorded in the rolling history file over the last `historyWindowDays` days.
4. **Per-topic daily quota** — if the idea's topic has an entry in `dailyTopicQuota`, it is counted. When the cap is reached → dropped with reason `quota:<topic>`.

**Similarity algorithm:** Jaccard word-overlap on normalized titles (lowercase, unicode punctuation stripped, whitespace collapsed). Simple, zero-dependency, and effective for short titles.

**History file:** `data/briefing/topic-history.json`. Shape: `{ topics: [{ topic, title, date }] }`. Entries older than `historyWindowDays` are pruned on every load and save.

**Key exports:**

| Export | Description |
|--------|-------------|
| `filterAndDiversify(ideas, cfg, history)` | Main filter. Returns `{ kept, dropped, history }`. |
| `loadHistory(cfg)` | Read + prune the history file. |
| `saveHistory(history)` | Persist updated history to disk. |
| `titleSimilarity(a, b)` | Jaccard similarity of two title strings (0–1). |
| `normalizeTitle(title)` | Lowercase + strip punctuation + collapse whitespace. |

---

### `src/basket.mjs`

**Responsibility:** File-backed human-in-the-loop approval queue. No database required.

**Item lifecycle:**

```
addItems()        → status: "pending"
setStatus(id, "approved")  → status: "approved"
setStatus(id, "rejected")  → status: "rejected"
setStatus(id, "hold")      → status: "hold"
```

Items persist in `data/basket/<stream>.json`. The file survives process restarts. Corrupt files are handled gracefully (reset to empty, log warning).

**Item shape** (after `addItems`):

```json
{
  "id": "main-lrz4abc-k9x2",
  "status": "pending",
  "createdAt": "2026-07-11T07:00:00.000Z",
  "type": "post",
  "title": "The 300-year-old olive press still running in Kalkan",
  "body": "...",
  "agent": "reporter",
  "meta": { "pillar": "history", "angle": "living heritage" }
}
```

**Key exports:**

| Export | Description |
|--------|-------------|
| `addItems(items, stream?)` | Add one or more items to a stream. Returns added items with assigned IDs. |
| `listBasket({ status?, stream? })` | List items filtered by status (default `"pending"`). Pass `status: "all"` for everything. |
| `getItem(id)` | Find one item by ID across all streams. |
| `setStatus(id, status)` | Update an item's status. Returns updated item or `null`. |
| `counts()` | `{ pending, hold, approved, rejected }` tally across all streams. |

---

### `src/telegram-bot.mjs`

**Responsibility:** Phone cockpit. Lets the admin control the basket and trigger runs from Telegram.

Admin identity is enforced by comparing the incoming chat ID against `TELEGRAM_ADMIN_CHAT_ID`. All other chat IDs are silently ignored.

**Commands:**

| Command | Action |
|---------|--------|
| `/list` | Show pending basket items with IDs |
| `/approve <id>` | Call `setStatus(id, "approved")` |
| `/reject <id>` | Call `setStatus(id, "rejected")` |
| `/hold <id>` | Call `setStatus(id, "hold")` |
| `/status` | Show `counts()` summary |
| `/briefing` | Trigger a briefing run inline |
| (free text) | Assistant mode — answered via `cheapLLM` |

---

### `src/scheduler.mjs`

**Responsibility:** Config-driven cron runner. Reads `schedule` from `ajansai.config.json` and executes tasks on their cron expressions.

Each schedule entry: `{ "cron": "0 7 * * *", "task": "briefing", "label": "Daily 07:00" }`.

Can also be triggered from a GitHub Actions workflow on a `schedule:` event — set up `npm run briefing` as the step command and no persistent server is needed.

---

## Config Object Shape

```typescript
{
  brand: {
    name: string,          // injected into agent prompts as {{brand.name}}
    region: string,        // {{brand.region}}
    tagline?: string,
    language: string,      // {{brand.language}} — e.g. "en", "tr"
    timezone: string,      // IANA — e.g. "Europe/Istanbul"
    colors?: object        // optional, used by UI adapters
  },
  contentPillars: Array<{
    key: string,           // short identifier, used in quota config
    label: string,         // human-readable, injected via {{pillars}}
    hint?: string          // extra context for agents
  }>,
  agentsDir: string,       // relative path to agents folder
  signals: {
    rss: string[],         // RSS URLs to inject as context
    files: Record<string, string>  // label → relative file path
  },
  schedule: Array<{
    cron: string,          // standard 5-field cron expression
    task: string,          // task name handled by scheduler.mjs
    label?: string
  }>,
  llm: {
    order: string[]        // provider priority list
  },
  telegram: {
    enabled: boolean
  },
  basket: {
    dir: string,           // relative path for basket JSON files
    streams: string[]      // named streams, e.g. ["main", "instagram"]
  },
  diversity: {
    clichePatterns: string[],       // regex strings (case-insensitive)
    dailyTopicQuota: Record<string, number>,
    similarityThreshold: number,    // 0–1
    historyWindowDays: number
  }
}
```

---

## Agent JSON Shape

```typescript
{
  id: string,          // unique key; defaults to filename without .json
  name: string,        // display name: "Ada — Reporter"
  department: string,  // grouping label: "news", "editorial", "marketing"
  focus: string,       // one-line description of this agent's lens
  pillars: string[],   // content pillar keys this agent covers
  technical: boolean,  // if true: generates product/improvement notes, not content
  system: string       // system prompt — may contain {{brand.*}} and {{pillars}}
}
```

---

## Extension Points

### Add an agent

Create `agents/<id>.json`. See [AGENT_AUTHORING.md](AGENT_AUTHORING.md).

### Add a scheduled task

1. Add to `schedule` in `ajansai.config.json`.
2. Handle the task name in `src/scheduler.mjs`.

### Add a publish adapter

Create `src/adapters/<platform>.mjs` exporting:

```js
export async function publish(item, cfg) {
  // item: an approved basket item
  // cfg: loaded tenant config
  // return: { url } or throw on failure
}
```

Call it from the bot's `/approve` handler or a dedicated scheduled task.

### Override LLM provider per task

Pass `opts.order` or `opts.only` to `cheapLLM()`:

```js
// Always use Groq for this specific call:
await cheapLLM(prompt, { only: 'groq', maxTokens: 200 });

// Try cerebras then claude for high-quality work:
await cheapLLM(prompt, { order: ['cerebras', 'claude'], maxTokens: 1000 });
```
