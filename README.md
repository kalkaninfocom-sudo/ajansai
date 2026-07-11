# AjansAI

**A self-hostable, config-driven autonomous social-media agency engine.**

Point it at your brand. It wakes up daily, convenes a roster of AI agents, filters out the slop, and surfaces a shortlist of on-brand content ideas to your phone. You tap approve. It runs on free LLMs.

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![Node >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](https://nodejs.org)
[![Zero runtime deps](https://img.shields.io/badge/runtime%20deps-zero-blue.svg)](package.json)

---

## What is AjansAI?

AjansAI is an autonomous content agency you run yourself. A roster of AI agent personas — each with a defined role, content focus, and voice — brainstorms on-brand ideas every morning. A diversity filter strips out clichés and near-duplicates. Surviving ideas land in an approval queue you control from Telegram. Nothing is published without your tap.

The entire system is brand-agnostic: to run it for a new region, product, or client, you edit `ajansai.config.json` and drop in a few agent JSON files. No code changes required.

---

## Features

- **Config-driven, no-code rebranding** — brand name, region, language, content pillars and agent roster all live in one JSON file
- **Multi-agent daily briefings** — each agent independently generates observations and content ideas through its own lens
- **Anti-slop diversity filter** — cliché pattern blocking, per-topic daily quotas, and 7-day cross-run similarity deduplication (Jaccard)
- **Human-in-the-loop approval** — nothing leaves the basket without your explicit `/approve`
- **Telegram cockpit** — control the entire agency from your phone (`/list`, `/approve`, `/reject`, `/status`, `/briefing`, free-text chat)
- **Cheap/free LLM routing** — tries Ollama → Groq → Cerebras → NVIDIA → Gemini → Claude in priority order; most runs cost nothing
- **Zero runtime dependencies** — pure Node.js ESM, `node:fs` / `node:path` / native `fetch` only
- **Cron + GitHub Actions scheduling** — built-in scheduler or drop it into a workflow
- **MIT licensed** — self-host, fork, white-label

---

## Quickstart

```bash
# 1. Clone
git clone https://github.com/your-org/ajansai.git
cd ajansai

# 2. Copy env file
cp .env.example .env.local          # Linux/macOS
copy .env.example .env.local        # Windows

# 3. Set at least one free LLM key in .env.local
#    Easiest: get a free Groq key at https://console.groq.com
#    OR: install Ollama (https://ollama.com) and run: ollama pull llama3.1

# 4. Run setup (creates data dirs, validates config)
npm run setup

# 5. See the engine in action with demo data
npm run demo

# 6. Run a full agent briefing (generates ideas → diversity filter → basket)
npm run briefing

# 7. Start the Telegram cockpit (needs TELEGRAM_BOT_TOKEN + TELEGRAM_ADMIN_CHAT_ID)
npm run bot
```

> **Node 18+ required.** No `npm install` needed — there are zero runtime dependencies.

---

## How It Works

```
ajansai.config.json          agents/*.json
       │                           │
       └──────────┬────────────────┘
                  ▼
           loadConfig() + loadAgents()
                  │
                  ▼
        ┌─────────────────┐
        │  Daily Briefing  │  ← src/briefing.mjs
        │  (per-agent LLM  │
        │   calls via      │
        │   cheap-llm)     │
        └────────┬─────────┘
                 │  raw ideas
                 ▼
        ┌─────────────────┐
        │ Diversity Filter │  ← src/diversify.mjs
        │ cliché block     │
        │ similarity dedup │
        │ topic quota      │
        └────────┬─────────┘
                 │  kept ideas
                 ▼
        ┌─────────────────┐
        │     Basket       │  ← src/basket.mjs
        │  pending queue   │
        │  (file-backed)   │
        └────────┬─────────┘
                 │
        ┌────────┴─────────┐
        │  Telegram Bot     │  ← src/telegram-bot.mjs
        │  /list /approve   │
        │  /reject /hold    │
        └────────┬─────────┘
                 │  approved
                 ▼
           publish adapter
           (you add yours)
```

---

## Configuration

Edit `ajansai.config.json` in the project root. It validates against `docs/config.schema.json`.

### Main config keys

| Key | Type | Description |
|-----|------|-------------|
| `brand.name` | string | Agency / publication name, injected into agent prompts |
| `brand.region` | string | Region name used in prompts and context |
| `brand.language` | string | Language code (`"en"`, `"tr"`, …) passed to agents |
| `brand.timezone` | string | IANA timezone for scheduling and date stamping |
| `contentPillars` | array | Content categories; each has `key`, `label`, `hint` |
| `agentsDir` | string | Folder containing agent persona JSON files (default: `"agents"`) |
| `signals.rss` | array | RSS feed URLs injected as context into briefings |
| `signals.files` | object | Local data files (news, events) injected as context |
| `schedule` | array | Cron jobs: `[{ cron, task, label }]` |
| `llm.order` | array | Provider priority — overridable via `CHEAP_LLM_ORDER` env |
| `telegram.enabled` | boolean | Enable/disable the Telegram cockpit |
| `basket.dir` | string | Where approval-queue JSON files are stored |
| `basket.streams` | array | Named approval streams (default: `["main"]`) |
| `diversity.clichePatterns` | array | Regex strings; matching titles are dropped |
| `diversity.dailyTopicQuota` | object | Max ideas per topic per run: `{ "food": 2 }` |
| `diversity.similarityThreshold` | number | 0–1 Jaccard threshold for duplicate detection |
| `diversity.historyWindowDays` | number | Days of history to dedup against (default: 7) |

### Agents

Each file in `agents/` is a persona JSON. See `agents/reporter.json` for a complete example. Fields: `id`, `name`, `department`, `focus`, `pillars`, `technical`, `system`. The `system` field supports `{{brand.name}}`, `{{brand.region}}`, `{{brand.language}}`, and `{{pillars}}` template placeholders.

### Secrets

Secrets never go in `ajansai.config.json`. They live in `.env.local` (see `.env.example`):
LLM provider API keys, `TELEGRAM_BOT_TOKEN`, and `TELEGRAM_ADMIN_CHAT_ID`.

---

## Use Cases

- **Regional tourism guide** — daily content ideas about local businesses, beaches, culture, and events (this is what the demo ships with)
- **Local news page** — reporter + editor agents that surface angle ideas from RSS feeds
- **Small-business social presence** — product, story, and engagement agents for a single brand
- **Niche community** — set the pillars to your niche; point agents at your community data files

---

## Roadmap

- [ ] Publishing adapters — Instagram, X (Twitter), Facebook, LinkedIn
- [ ] Web cockpit UI — browser-based alternative to the Telegram bot
- [ ] Multi-tenant mode — one engine instance, multiple brand configs
- [ ] Agent pack library — ready-made persona sets for common use cases (tourism, retail, news, SaaS)
- [ ] Webhook triggers — run briefings on external events, not just cron

Contributions welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Commercial / White-Label

The MIT core is free to self-host forever — no licence fees, no telemetry.

If you want managed hosting, white-label setup for a client, or a custom agent pack built for your brand, that service is available. See `site/` for the landing page, or get in touch directly.

This is an **open-core** model: the engine is open, the managed layer is optional and paid.

---

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
