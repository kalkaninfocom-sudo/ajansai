# Agent Authoring Guide

Agents are the creative force behind AjansAI. Each agent is a persona JSON file in the `agents/` directory. The briefing runs every agent independently, collects their ideas, and passes them through the diversity filter. This guide explains every field, how templating works, and what makes a persona produce useful output.

---

## File Naming

Name the file `<id>.json`. The `id` field in the JSON defaults to the filename (without `.json`) if omitted. Keep IDs lowercase, hyphen-separated: `local-reporter.json`, `food-editor.json`.

---

## Field Reference

### `id` — string, optional

```json
"id": "reporter"
```

Unique identifier for this agent. Used in basket items (`agent: "reporter"`) and in logs. Defaults to the filename without `.json`. Provide it explicitly if you want the ID to differ from the filename.

---

### `name` — string, required

```json
"name": "Ada — Reporter"
```

Human-readable display name. Shown in Telegram listings and basket items. Convention: `FirstName — Role`.

---

### `department` — string, required

```json
"department": "news"
```

Grouping label. Used for filtering and display. There are no enforced values — pick what makes sense for your agency. Common values: `news`, `editorial`, `marketing`, `community`, `product`, `visual`.

---

### `focus` — string, required

```json
"focus": "Local news, events and verified facts with source attribution. Never invents figures."
```

A one-line description of this agent's editorial lens. Supports `{{brand.*}}` and `{{pillars}}` placeholders (see Templating below), though a short literal description is usually clearer here. This text is used internally to keep the agent in its lane during briefings — think of it as the brief you'd give a journalist.

---

### `pillars` — array of strings, required

```json
"pillars": ["history", "guide"]
```

Content pillar keys this agent covers. Each key must match a `key` in `contentPillars` from `ajansai.config.json`. The briefing uses this to constrain which idea types the agent is asked to produce. An agent with `"pillars": ["food"]` will not be asked to generate history content.

If you set `pillars` to an empty array (`[]`), the agent covers all pillars.

---

### `technical` — boolean, required

```json
"technical": false
```

When `true`, this agent produces product improvement suggestions and observations rather than publishable content ideas. Technical agents appear in the briefing output under `improvement` but their ideas are not routed to the content basket. Use this for an agent that reviews your site, suggests UX improvements, or flags data quality issues.

When `false` (default), the agent produces content ideas that flow into the basket for human approval.

---

### `system` — string, required

```json
"system": "You are a local news reporter for {{brand.name}}, covering the {{brand.region}} region. You write in a calm, factual, trustworthy voice. You never invent business-specific numbers, dates or claims — you propose the angle and note that the real detail must come from the business. Language: {{brand.language}}.\n\nYour content pillars:\n{{pillars}}"
```

The full system prompt sent to the LLM for every briefing call from this agent. This is where you define voice, constraints, output style, and factual guardrails.

Supports template placeholders (see below). The resolved value is what the LLM actually receives — you can inspect it by running the briefing with `verbose` logging.

---

## Template Placeholders

Placeholders in `system` and `focus` are resolved by `renderTemplate()` from `src/config.mjs` before the prompt is sent to the LLM. They use double-brace syntax: `{{path}}`.

### `{{brand.name}}`

Replaced with `cfg.brand.name`. Example: `"Demoville Guide"`.

### `{{brand.region}}`

Replaced with `cfg.brand.region`. Example: `"Demoville"`.

### `{{brand.language}}`

Replaced with `cfg.brand.language`. Example: `"en"` or `"tr"`.

### `{{brand.tagline}}`

Replaced with `cfg.brand.tagline`.

### `{{brand.timezone}}`

Replaced with `cfg.brand.timezone`. Rarely needed in prompts but available.

### `{{pillars}}`

Replaced with a formatted block of the agent's assigned content pillars, derived from the matching entries in `contentPillars`:

```
• History & Heritage: ancient sites, local legends, timeless stories
• Practical Guide: a day in the region, tips for families/couples
```

Always include `{{pillars}}` in `system` — it tells the LLM exactly what topics are in scope and what angle to use for each.

### Any other `{{brand.*}}`

You can add arbitrary fields to the `brand` object in `ajansai.config.json` and reference them in prompts. For example, `"brand": { "instagram": "@demovilleguide" }` → `{{brand.instagram}}`.

---

## The `technical` Flag in Practice

```json
{
  "id": "product-scout",
  "name": "Dev — Product Scout",
  "department": "product",
  "focus": "Identify UX improvements, data gaps, and missing features on {{brand.name}}.",
  "pillars": [],
  "technical": true,
  "system": "You are a product scout reviewing the {{brand.name}} platform. Each day you identify one specific, actionable improvement: a missing piece of information, a confusing UX pattern, a data quality gap. Be concrete — name the specific page or feature. Language: {{brand.language}}."
}
```

A `technical: true` agent's `improvement` output surfaces in the briefing log but does not enter the content basket.

---

## Tips for a Strong `system` Prompt

**1. Give the agent a clear identity and voice.**
Not: "You are a helpful AI." — instead: "You are a skeptical investigative journalist with 20 years covering coastal tourism."

**2. Set explicit constraints on what the agent will NOT do.**
Examples: "You never invent specific numbers, prices, or opening hours." / "You only propose angles about businesses with a physical presence in the region."

**3. Specify the output format you expect.**
The briefing expects `{ observation, ideas: [{ type, title, angle }], improvement }`. Tell the agent to produce exactly this — or the briefing parser will have to guess.

**4. Keep scope narrow.**
An agent that covers everything covers nothing well. Assign 1–3 pillars and a tight focus. Use multiple agents for multiple topics.

**5. Include `{{pillars}}`.**
Without it, the agent has no structured awareness of your content categories and will wander.

**6. Set language explicitly.**
`Language: {{brand.language}}.` at the end of the system prompt reliably controls output language across all providers.

---

## Full Annotated Example

```json
{
  // Unique ID — matches filename agents/food-editor.json
  "id": "food-editor",

  // Display name shown in Telegram and basket
  "name": "Maria — Food Editor",

  // Grouping label (no enforced vocabulary)
  "department": "editorial",

  // One-line lens for this agent — used in logs and briefing context
  "focus": "Culinary stories: local dishes, producers, restaurant origins, seasonal ingredients.",

  // Only generates food-pillar ideas
  "pillars": ["food"],

  // Produces content ideas, not product notes
  "technical": false,

  // Full system prompt — all {{}} placeholders are resolved before the LLM call
  "system": "You are the food editor for {{brand.name}}, covering the {{brand.region}} region. You write with warmth and specificity — you name the dish, the producer, the season. You never invent specific prices or claim a restaurant is \"the best\" without a concrete reason. Your goal is one strong, angle-driven food story idea per briefing.\n\nLanguage: {{brand.language}}.\n\nYour content pillars:\n{{pillars}}"
}
```

---

## How the Briefing Uses Your Agent

1. `loadAgents()` reads the file and resolves all `{{}}` placeholders.
2. The briefing builds a context block from `signals.rss` and `signals.files`.
3. It sends the resolved `system` prompt + context to `cheapLLM()`, asking for `{ observation, ideas[], improvement }`.
4. Ideas are tagged with the agent's `id` and `department` before entering the diversity filter.
5. The filter checks ideas against the agent's `pillars` for quota enforcement.
6. Surviving ideas land in the basket with `"agent": "<id>"` so you know which persona produced each idea.

---

## Common Mistakes

| Mistake | Fix |
|---------|-----|
| Forgetting `{{pillars}}` in `system` | Always include it — agents without it ignore your content categories |
| Setting `pillars: []` on a content agent | Assign specific pillars; `[]` means "cover everything" and produces unfocused ideas |
| Writing a vague `focus` field | Make it a constraint, not a job title: "only stories about businesses open year-round" |
| Setting `technical: true` on a content agent | Only use `technical: true` for agents that produce product/improvement notes, not publishable content |
| Prompting the agent to output Markdown | The briefing expects JSON — ask for raw JSON, not formatted text |
