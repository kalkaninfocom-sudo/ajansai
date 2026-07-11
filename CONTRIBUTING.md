# Contributing to AjansAI

Thanks for your interest. Contributions are welcome — keep them focused and the bar is quality over quantity.

## Running Locally

```bash
git clone https://github.com/your-org/ajansai.git
cd ajansai

# No npm install needed — zero runtime dependencies.
# Copy and fill in at least one LLM provider key:
cp .env.example .env.local

# Verify everything is wired up:
npm run check

# Run the demo to confirm the engine works end-to-end:
npm run demo

# Run a real briefing:
npm run briefing
```

## Code Style

- **Zero runtime dependencies** — `node:fs`, `node:path`, native `fetch`. Do not add packages to `dependencies`.
- **ESM throughout** — `.mjs` files, `"type": "module"` in `package.json`. No CommonJS.
- **English** in code, comments, and commit messages.
- **Concise** — functions do one thing. No abstraction layers that exist only to add indirection.
- **No build step** — code runs directly with `node`. Keep it that way.
- Secrets come from the environment, never from config or source files.

## Adding an Agent

1. Create a new file in `agents/` named `<id>.json`.
2. Follow the shape in `agents/reporter.json` — see [docs/AGENT_AUTHORING.md](docs/AGENT_AUTHORING.md) for the full guide.
3. Add a test run: `npm run briefing` and confirm the agent produces non-empty, non-cliché ideas.

## Adding a Publish Adapter

Publishing adapters belong in `src/adapters/<platform>.mjs`. Each adapter should export an `async function publish(item, cfg)` that takes an approved basket item and posts it. Wire it into the scheduler or bot — do not couple it to the briefing.

## Adding a Scheduled Task

Add an entry to `schedule` in `ajansai.config.json`:

```json
{ "cron": "0 9 * * 1", "task": "your-task-name", "label": "Monday 09:00 recap" }
```

Then handle `"your-task-name"` in `src/scheduler.mjs`.

## Pull Request Expectations

- **One concern per PR.** A PR that adds an agent, refactors the basket, and updates docs is three PRs.
- **Tests or a demo run output** showing the change works.
- **No scope creep** — if you notice an unrelated issue, open a separate issue rather than folding a fix in.
- Commit messages in the imperative: `Add reporter agent`, `Fix Jaccard edge case for empty titles`.
- The `docs/config.schema.json` must stay in sync with any config changes.

## Reporting Issues

Open a GitHub issue with:
- Node version (`node --version`)
- Provider in use
- The exact error output (scrub any API keys first)
- Minimal reproduction steps
