# AjansAI — Canlı Durum (single source of truth)

**Ne:** kalkan-info'dan ayıklanmış, genelleştirilmiş, satılabilir **açık-kaynak template repo**.
Config-driven AI sosyal-medya ajans motoru. Secret yok, marka yok — her şey config.

> Bu dosya TEK canlı yol haritasıdır. Her büyük adımda güncelle. (Berkay ADHD kuralı + başa-sarma yasağı.)

## Legend: ✅ bitti · 🔨 devam · ⏳ bekliyor · ⛔ bloke

## Çekirdek (elle kuruldu — deterministik)
- ✅ `package.json` (zero-dep, MIT, scripts: setup/briefing/bot/scheduler/demo/check)
- ✅ `src/config.mjs` — TEK kaynak: loadConfig/loadAgents/loadEnv/renderTemplate/today. {{brand.*}} templating.
- ✅ `lib/cheap-llm.mjs` — 7 sağlayıcılı ücretsiz LLM router (İngilizce port, secret env'den)
- ✅ `ajansai.config.json` — demo tenant "Demoville Guide" (marka/pillar/signals/schedule/diversity)
- ✅ `.env.example`, `.gitignore`, `LICENSE` (MIT), `agents/reporter.json` (referans persona)
- ✅ Doğrulandı: config + agents yükleniyor, templating çözülüyor (CORE OK)

## Paralel executor'lar (devam)
- 🔨 **Briefing engine** — `src/briefing.mjs` + `src/diversify.mjs` (anti-slop, cross-day dedup düzeltilmiş) + 7 örnek agent
- 🔨 **Cockpit/orkestrasyon** — `src/basket.mjs` (onay kuyruğu) + `src/telegram-bot.mjs` (genelleştirilmiş, bug-fix'li) + `src/scheduler.mjs` (config-driven cron) + `bin/ajansai.mjs` CLI + `scripts/setup.mjs` + `scripts/check.mjs` + `examples/demo.mjs`
- 🔨 **Docs** — README (flagship) + QUICKSTART + ARCHITECTURE + AGENT_AUTHORING + config.schema.json + CONTRIBUTING
- 🔨 **Landing** — `site/index.html` (premium marketing + 3-tier pricing: Open Source / Managed / White-label)

## Entegrasyon (sıradaki)
- ⏳ Tüm parçalar gelince: uçtan uca demo çalıştır (`npm run demo`, `npm run check`, bot selftest)
- ⏳ `git init` + ilk commit
- ⏳ GitHub Actions örneği (`.github/workflows/briefing.yml`) — scheduler yerine CI cron
- ⏳ README'deki quickstart'ı gerçekten takip edip doğrula

## Sözleşme (agent'lar buna uyuyor)
- `loadConfig()` → brand/contentPillars/agentsDir/signals/schedule/llm/telegram/basket/diversity
- `loadAgents(cfg)` → [{id,name,department,focus,pillars,technical,system}] (system templated)
- basket API: `addItems(items,stream)` / `listBasket({status,stream})` / `getItem` / `setStatus(id,status)` / `counts()`
- briefing çıktı şeması: `{observation, ideas:[{type,title,angle}], improvement}`

## İlkeler
- Zero npm runtime deps. Node builtins + fetch. Cross-platform (Win+Linux).
- İngilizce, secret yok, marka hardcode yok. Open-core: MIT çekirdek + managed/white-label gelir.
