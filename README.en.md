# Hydra Real Estate Bot (ربات هوشمند املاک هیدرا) 🏠🤖

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-Edge-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://hydra-bot.a77aslani.workers.dev/admin/)
[![Cloudflare D1](https://img.shields.io/badge/Cloudflare_D1-SQLite-0284c7?style=for-the-badge&logo=sqlite&logoColor=white)](migrations/0001_init.sql)
[![Vitest](https://img.shields.io/badge/Tests-36_Passing-10b981?style=for-the-badge)](tests)
[![Website](https://img.shields.io/badge/Website-hydra.startstar.ir-0f766e?style=for-the-badge)](https://hydra.startstar.ir/)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-aliaslanik-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/aliaslanik)

🌐 **[Live Product Website](https://hydra.startstar.ir/)** · 📘 **[SEO & Architecture Guide](https://hydra.startstar.ir/seo.html)** · 🖥 **[Admin Dashboard](https://hydra-bot.a77aslani.workers.dev/admin/)** · 🤖 **[@hydrasendertelBot](https://t.me/hydrasendertelBot)** · 📢 **[@aliabadmelk](https://t.me/aliabadmelk)** · 🇮🇷 **[نسخه فارسی (پیش‌فرض)](README.md)**

> 📌 **Repository Split Notice:**  
> The legacy 4-messenger Python broadcaster (`Telegram / Bale / Rubika / Eitaa`) has been preserved intact on branch/tag [`legacy-hydra-sender`](https://github.com/aliaslany/hydra-sender/tree/legacy-hydra-sender). The active `HydraSender` branch is now dedicated exclusively to the serverless **Cloudflare Workers Real Estate Ads Bot**.

---

## Core Capabilities

- **Dual-Source Real Estate Ingestion (`Divar API v8` + `Sheypoor API v10`):** Multi-city slug support (`resolveSheypoorCitySlugs`), Sheypoor pre-filtering (`shouldSkipSheypoorSummaryBlock`) before spending detail subrequests, fast transient retry on `502`/`503`/`504` (`fetchWithTransientRetry`), and fair token interleaving (`interleaveSourceTokens`).
- **Two-Stage Scoring, Price-Drop Tracking & Rejection Analytics (`src/engine/scorer.ts`):** Deal-type/category inference, ±0–25% tolerance, Persian NLP with negation awareness, real **5%–45% price-drop detection** (`computePropertyIdentityKey`, `detectPriceDrop`) on previously sent properties with a `📉 کاهش قیمت استثنایی` card banner, and `SKIPPED` rejection reason logging + 7-day breakdown.
- **Multi-Tenant Mini App Auth & Security (`src/api/auth.ts`, `src/api/admin.ts`):** Telegram Mini App HMAC verification (`X-Telegram-Init-Data`, `verifyTelegramInitData`) alongside timing-safe `ADMIN_MASTER_TOKEN`, owner scoping vs. `SUPERADMIN`-guarded endpoints, restricted CORS (`buildCorsHeaders`), and SuperAdmin Telegram alerts on auto-pauses and incoming leads.
- **Public Live Stats & Lead Attribution (`src/api/public.ts`, `src/telegram/webhook.ts`):** Read-only `/api/public/stats` + honeypot-protected `/api/public/leads` feeding `hydra.startstar.ir`, plus `/start web_...` Telegram deep-link attribution into `onboarding_leads`.
- **Modular Edge Admin Dashboard (`public/admin/js/*.js`):** Split into `core`, `overview`, `rules`, `channels`, `simulator`, and `logs` modules with Telegram WebApp integration, Leaflet Geo-Fence polygons, `#r-districts` input, 7-day rejection chart, and price-drop badges.

---

## Verification

```bash
npm install
npm run typecheck
npm test
```

Latest verified test run: **7 test files / 36 tests passing** (`tests/api.test.ts`, `tests/cardBuilder.test.ts`, `tests/geo.test.ts`, `tests/scheduler.test.ts`, `tests/scorer.test.ts`, `tests/sheypoor.test.ts`, `tests/webhook.test.ts`).

---

## Creator & Contact

- **Ali Aslani (علی اصلانی)**
- 💼 **LinkedIn:** [https://www.linkedin.com/in/aliaslanik](https://www.linkedin.com/in/aliaslanik)
- 💻 **GitHub:** [https://github.com/aliaslany/hydra-sender](https://github.com/aliaslany/hydra-sender)
- 🌐 **Website:** [https://hydra.startstar.ir/](https://hydra.startstar.ir/)
