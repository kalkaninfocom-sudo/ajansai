# AjansAI Quickstart

End-to-end setup from zero to a running briefing and Telegram cockpit.

---

## Prerequisites

| Requirement | Notes |
|-------------|-------|
| **Node.js 18+** | `node --version` to check. Download at [nodejs.org](https://nodejs.org). |
| **One LLM provider** | A free Groq key is the easiest start (no credit card). Ollama works fully offline. |
| **Telegram bot** (optional) | Required only for the phone cockpit. Free via @BotFather. |

No `npm install` is needed. AjansAI has zero runtime dependencies.

---

## Step 1 — Clone the repo

```bash
git clone https://github.com/your-org/ajansai.git
cd ajansai
```

---

## Step 2 — Create your env file

```bash
cp .env.example .env.local        # Linux / macOS
copy .env.example .env.local      # Windows (cmd)
```

Open `.env.local` in your editor. You will fill in the keys below.

---

## Step 3 — Set up a free LLM provider

You need at least one. Pick the option that suits you.

### Option A: Groq (recommended — free, fast, no card)

1. Go to [console.groq.com](https://console.groq.com) and sign up.
2. Create an API key under **API Keys**.
3. Paste it in `.env.local`:
   ```
   GROQ_API_KEY=gsk_...
   ```

The default model is `llama-3.3-70b-versatile`. Override with `GROQ_MODEL=` if you prefer another.

### Option B: Ollama (local, unlimited, fully offline)

1. Install Ollama from [ollama.com](https://ollama.com).
2. Pull a model:
   ```bash
   ollama pull llama3.1
   ```
3. Make sure Ollama is running (`ollama serve`). No key needed — it runs on `localhost:11434`.

### Other free options

Set any of these in `.env.local` to activate them:

```
CEREBRAS_API_KEY=     # cerebras.ai — free tier
NVIDIA_API_KEY=       # build.nvidia.com — free NIM tier
GOOGLE_GEMINI_API_KEY= # aistudio.google.com — free tier
```

The router tries providers in the order defined by `llm.order` in `ajansai.config.json` (default: `ollama → groq → cerebras → nvidia → gemini → claude`). The first working provider wins.

---

## Step 4 — Set up a Telegram bot (optional)

Skip this step if you only want to run briefings via CLI.

### 4a. Create the bot

1. Open Telegram and search for **@BotFather**.
2. Send `/newbot` and follow the prompts (name + username).
3. Copy the token that BotFather gives you.
4. Paste it in `.env.local`:
   ```
   TELEGRAM_BOT_TOKEN=123456789:AAF...
   ```

### 4b. Get your admin chat ID

1. Search for **@userinfobot** in Telegram and send it any message.
2. It replies with your chat ID (a number like `987654321`).
3. Paste it in `.env.local`:
   ```
   TELEGRAM_ADMIN_CHAT_ID=987654321
   ```

Only the account whose chat ID matches this value can send commands to the bot.

---

## Step 5 — Configure your brand

Open `ajansai.config.json` and edit the `brand` block:

```json
"brand": {
  "name": "Seaside Antalya",
  "region": "Antalya",
  "tagline": "Your AI-run local guide to Antalya",
  "language": "en",
  "timezone": "Europe/Istanbul"
}
```

Set `contentPillars` to the topic categories that matter for your region or brand. Each pillar needs a `key` (short identifier), a `label` (human-readable), and an optional `hint` (steers the agents):

```json
"contentPillars": [
  { "key": "food",    "label": "Food & Dining",  "hint": "local dishes, restaurants, produce" },
  { "key": "nature",  "label": "Nature",          "hint": "beaches, trails, viewpoints" },
  { "key": "guide",   "label": "Practical Guide", "hint": "tips for visitors" }
]
```

---

## Step 6 — Add your first agent

Agents live in the `agents/` directory as JSON files. Copy the included example:

```bash
cp agents/reporter.json agents/editor.json
```

Edit `agents/editor.json`:

```json
{
  "id": "editor",
  "name": "Sam — Editor",
  "department": "editorial",
  "focus": "Story angles that connect local places to universal themes.",
  "pillars": ["food", "guide"],
  "technical": false,
  "system": "You are the editorial lead for {{brand.name}}, covering {{brand.region}}. You find story angles that make local places interesting to a global audience. Language: {{brand.language}}.\n\nContent pillars:\n{{pillars}}"
}
```

See [AGENT_AUTHORING.md](AGENT_AUTHORING.md) for the full field reference.

---

## Step 7 — Run setup

```bash
npm run setup
```

This creates the required data directories (`data/basket/`, `data/briefing/`) and validates your config and `.env.local`.

---

## Step 8 — Run the demo

```bash
npm run demo
```

Runs a single simulated briefing with example data so you can see the output format before spending any real LLM tokens.

---

## Step 9 — Run a real briefing

```bash
npm run briefing
```

Each agent calls the LLM router, produces observations and ideas, and the diversity filter runs. Surviving ideas are written to `data/basket/main.json` with status `pending`.

---

## Step 10 — Start the Telegram bot

```bash
npm run bot
```

Open Telegram and message your bot. Available commands:

| Command | What it does |
|---------|--------------|
| `/list` | Show pending items in the basket |
| `/approve <id>` | Approve an item |
| `/reject <id>` | Reject an item |
| `/status` | Show basket counts by status |
| `/briefing` | Trigger a briefing from the phone |
| (free text) | Chat with the assistant |

---

## Step 11 — Schedule automatic briefings

The built-in scheduler reads the `schedule` array from `ajansai.config.json`:

```json
"schedule": [
  { "cron": "0 7 * * *", "task": "briefing", "label": "Daily 07:00 briefing" }
]
```

Start it with:

```bash
npm run scheduler
```

Or, if you prefer GitHub Actions, add a workflow that runs `npm run briefing` on a schedule — no server required.

---

## Troubleshooting

### "All providers failed" during briefing

- Check that at least one key is set in `.env.local` (not `.env.example`).
- For Ollama: confirm `ollama serve` is running and your model is pulled (`ollama list`).
- Run `npm run check` to see which providers are detected.
- You can also smoke-test the router directly:
  ```bash
  node lib/cheap-llm.mjs "say hello in one word"
  ```

### Telegram bot not responding

- Confirm `TELEGRAM_BOT_TOKEN` and `TELEGRAM_ADMIN_CHAT_ID` are set in `.env.local`.
- Make sure `npm run bot` is running (you should see a startup log line).
- The bot is admin-only — messages from any other chat ID are silently ignored.
- BotFather's token includes colons and dashes — copy it exactly.

### Basket is empty after briefing

- The diversity filter may have dropped all ideas. Check the briefing output for `dropped:` lines.
- Your `diversity.clichePatterns` may be too broad. Loosen them in `ajansai.config.json`.
- Lower `diversity.similarityThreshold` (e.g. `0.85`) if ideas are being caught as duplicates too aggressively.
- Delete `data/briefing/topic-history.json` to reset the 7-day dedup history.

### Config not loading

- Confirm `ajansai.config.json` is valid JSON (paste it into [jsonlint.com](https://jsonlint.com)).
- To point to a different config path: `AJANSAI_CONFIG=/path/to/myconfig.json npm run briefing`.
