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

## Motor + docs + landing (BİTTİ ✅)
- ✅ **Briefing engine** — `src/briefing.mjs` + `src/diversify.mjs` (anti-slop, cross-day dedup düzeltilmiş) + 8 örnek agent
- ✅ **Cockpit/orkestrasyon** — `src/basket.mjs` + `src/telegram-bot.mjs` (bug-fix'li: async, escape, TTL, unref-timer, temiz çıkış) + `src/scheduler.mjs` (config-driven cron, zero-dep matcher) + `bin/ajansai.mjs` CLI + `scripts/setup.mjs` + `scripts/check.mjs` + `examples/demo.mjs`
- ✅ **Docs** — README (flagship) + QUICKSTART + ARCHITECTURE + AGENT_AUTHORING + config.schema.json + CONTRIBUTING
- ✅ **Landing** — `site/index.html` (1381 satır, "mission control" estetiği, elle yapılmış cockpit + 3-tier pricing)
- ✅ **CI** — `.github/workflows/briefing.yml` (ücretsiz GitHub Actions cron ile günlük briefing)

## Entegrasyon (BİTTİ ✅)
- ✅ Uçtan uca doğrulandı: `npm run check` (✓ config/agents/basket/LLM), `npm run demo` (insan-onaylı akış + canlı claude-haiku caption), bot selftest komut+serbest-metin (temiz exit 0, Windows assertion çözüldü)
- ✅ `git init` + ilk commit (0247f1b, 34 dosya; `.env.local`/`.omc` sızmadı — doğrulandı)
- ✅ `.gitattributes` (LF normalize), config.schema.json geçerli JSON

## Kalan (opsiyonel — FAZ 3 SaaS / gelecek)
- ⏳ Yayın adaptörleri (Instagram/X/Facebook publish) — şu an basket=onay, yayın manuel
- ⏳ Web cockpit UI (Telegram dışı)
- ⏳ Multi-tenant SaaS modu (tenant DB + faturalama)
- ⏳ GitHub'a public push (Berkay kararı: repo adı + org)

## Sözleşme (agent'lar buna uyuyor)
- `loadConfig()` → brand/contentPillars/agentsDir/signals/schedule/llm/telegram/basket/diversity
- `loadAgents(cfg)` → [{id,name,department,focus,pillars,technical,system}] (system templated)
- basket API: `addItems(items,stream)` / `listBasket({status,stream})` / `getItem` / `setStatus(id,status)` / `counts()`
- briefing çıktı şeması: `{observation, ideas:[{type,title,angle}], improvement}`

## İlkeler
- Zero npm runtime deps. Node builtins + fetch. Cross-platform (Win+Linux).
- İngilizce, secret yok, marka hardcode yok. Open-core: MIT çekirdek + managed/white-label gelir.
