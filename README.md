<div dir="rtl">

# ربات هوشمند پایش آگهی‌های املاک هیدرا (Hydra Real Estate Bot) 🏠🤖

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-Edge-F38020?style=for-the-badge&logo=cloudflare&logoColor=white)](https://hydra-bot.a77aslani.workers.dev/admin/)
[![Cloudflare D1](https://img.shields.io/badge/Cloudflare_D1-SQLite-0284c7?style=for-the-badge&logo=sqlite&logoColor=white)](migrations/0001_init.sql)
[![Vitest](https://img.shields.io/badge/Tests-36_Passing-10b981?style=for-the-badge)](tests)
[![Website](https://img.shields.io/badge/Website-hydra.startstar.ir-0f766e?style=for-the-badge)](https://hydra.startstar.ir/)
[![LinkedIn](https://img.shields.io/badge/LinkedIn-aliaslanik-0A66C2?style=for-the-badge&logo=linkedin&logoColor=white)](https://www.linkedin.com/in/aliaslanik)

🌐 **[وب‌سایت رسمی و دمو زنده](https://hydra.startstar.ir/)** · 📘 **[صفحه SEO و مستندات فنی](https://hydra.startstar.ir/seo.html)** · 🖥 **[پنل مدیریت وب (Dashboard)](https://hydra-bot.a77aslani.workers.dev/admin/)** · 🤖 **[@hydrasendertelBot](https://t.me/hydrasendertelBot)** · 📢 **[@aliabadmelk](https://t.me/aliabadmelk)** · 🌍 **[English README](README.en.md)**

> 📌 **جداسازی پروژه از نسخه قدیمی هیدرا سندر:**  
> نسخه قدیمی اسکریپت پایتون ارسال چهارپیام‌رسانی (تلگرام، بله، روبیکا، ایتا) برای نگهداری تاریخچه در شاخه و تگ [`legacy-hydra-sender`](https://github.com/aliaslany/hydra-sender/tree/legacy-hydra-sender) بایگانی شده است و شاخه اصلی (`HydraSender`) به‌طور کامل به **ربات هوشمند پایش و ارسال آگهی‌های املاک روی کلودفلر ورکرز** اختصاص دارد.

---

## ✨ قابلیت‌های کلیدی

* **پایش دو منبعی دیوار و شیپور (`Divar API v8` + `Sheypoor API v10`):**
  * پشتیبانی از جستجوی چندشهری (`resolveSheypoorCitySlugs`)، پیش‌فیلتر هوشمند بلاک‌های تبلیغاتی/نامرتبط شیپور پیش از دریافت جزئیات (`shouldSkipSheypoorSummaryBlock`) و تلاش مجدد سریع برای خطاهای موقت `502`/`503`/`504` (`fetchWithTransientRetry`).
  * نوبت‌دهی متناوب و عادلانه (`interleaveSourceTokens`) برای جلوگیری از گرسنگی شیپور زیر سقف ساب‌ریکوئست کلودفلر (`42` ساب‌ریکوئست در هر کرون‌تیک).
* **موتور امتیازدهی دو مرحله‌ای، شکار کاهش قیمت و تحلیل ردشدن (`src/engine/scorer.ts`):**
  * تشخیص نوع معامله واقعی (`BUY` در برابر `RENT`) و ردیابی **کاهش قیمت واقعی (`۵٪` تا `۴۵٪`)** ملک‌های ارسال‌شده (`computePropertyIdentityKey`, `detectPriceDrop`) همراه با بنر ویژه `📉 کاهش قیمت استثنایی` در کارت تلگرام.
  * ثبت علت رد شدن آگهی‌های `SKIPPED` در دیتابیس و نمایش نمودار ۷ روزه دلایل رد شدن در داشبورد.
  * تلورانس پویا تا **±۲۵٪** (پیش‌فرض ±۱۵٪) و NLP فارسی با درک عبارات نفی و استخراج مشخصات ملک.
* **فیلترهای امنیتی، چندکاربری Mini App و جغرافیایی پیشرفته:**
  * احراز هویت چندکاربری **Telegram Mini App HMAC (`X-Telegram-Init-Data`)** با تفکیک دسترسی مالک قانون (`OWNER`) و مدیر ارشد (`SUPERADMIN`)، CORS محدودشده و هشدار آنی تلگرام هنگام توقف خودکار قوانین.
  * API عمومی آمار زنده و ثبت سرنخ (`GET /api/public/stats`, `POST /api/public/leads`) متصل به وب‌سایت `hydra.startstar.ir` و دیپ‌لینک `/start web_...` در تلگرام.
  * کنترل دقیق شهر، محله (`r-districts`) و محدوده چندضلعی نقشه (`Geo-Fence`) + حذف تکرار بین‌منبعی ۷۲ ساعته.
* **تحویل هوشمند تلگرام و پنل مدیریت ماژولار (`public/admin/`):**
  * ارسال آلبوم چندتصویری (`sendMediaGroup`) با زنجیره بازیابی خودکار، برندینگ اختصاصی و دکمه ورود مستقیم به Mini App.
  * رابط وب ماژولار (`public/admin/js/{core,overview,rules,channels,simulator,logs}.js`)، تم تاریک/روشن، نمودار تحلیل ردشدن، نشان کاهش قیمت، لیست سرنخ‌ها و شبیه‌ساز زنده امتیازدهی.

---

## 🏛 معماری سامانه

```mermaid
flowchart TD
    D["دیوار (API v8)"] --> R["تلاش مجدد ۵۰۲/۵۰۳/۵۰۴ + پیش‌فیلتر"]
    SP["شیپور (API v10)"] --> R
    R --> S["زمان‌بند کرون دقیقه‌ای<br/>src/cron/scheduler.ts"]
    S --> SC["امتیازدهی، NLP، ضداملاک و کاهش قیمت<br/>src/engine/scorer.ts"]
    SC --> D1[("Cloudflare D1 v3<br/>sent_ads / filter_rules / onboarding_leads")]
    D1 --> CB["کارت‌ساز + بنر کاهش قیمت<br/>src/telegram/cardBuilder.ts"]
    CB --> TG["کانال‌های تلگرام + هشدار مدیر"]
    UI["پنل ماژولار و Mini App<br/>public/admin/js/"] <--> API["Auth + Admin/Public REST API<br/>src/api/"] <--> D1
    WEB["وب‌سایت زنده (hydra.startstar.ir)"] <--> PUB["/api/public/stats & /leads"] <--> D1
    WH["وب‌هوک ربات + /start web_...<br/>src/telegram/webhook.ts"] <--> D1
```

---

## 🗂 ساختار مخزن

```text
├── index.html              # وب‌سایت معرفی تعاملی، آمار زنده واقعی و فرم سرنخ (hydra.startstar.ir)
├── seo.html                # صفحه تخصصی SEO و راهنمای معماری سامانه
├── sitemap.xml / robots.txt
├── assets/                 # استایل، اسکریپت آمار/لید زنده و کاور برداری وب‌سایت
├── migrations/
│   ├── 0001_init.sql       # اسکیمای پایه جدول‌های D1 (همگام با v3)
│   ├── 0002_improvements.sql
│   └── 0003_v3_features.sql # ستون‌های کاهش قیمت و جدول onboarding_leads
├── public/admin/           # پنل مدیریت ماژولار و Mini App تلگرام (سرو در /admin/)
│   ├── index.html
│   └── js/                 # core, overview, rules, channels, simulator, logs
├── src/
│   ├── index.ts            # مسیریابی Worker و بوت‌استرپ D1 (SCHEMA_VERSION = 3)
│   ├── types.ts            # تایپ‌های تایپ‌اسکریپت
│   ├── utils/network.ts    # retry خطای موقت شبکه و ارسال هشدار SuperAdmin
│   ├── api/
│   │   ├── auth.ts         # احراز هویت HMAC تلگرام، توکن امن و CORS
│   │   ├── public.ts       # آمار عمومی زنده و ثبت سرنخ‌های وب‌سایت
│   │   └── admin.ts        # API مدیریت با تفکیک دسترسی OWNER / SUPERADMIN
│   ├── cron/scheduler.ts   # کرون، کاهش قیمت، لاگ علت ردشدن، Backoff و هشدار
│   ├── divar/scraper.ts    # کلاینت دیوار API v8 با بازیابی خطای موقت
│   ├── sheypoor/scraper.ts # کلاینت شیپور API v10 با پیش‌فیلتر و بازیابی خطای موقت
│   ├── engine/             # امتیازدهی، NLP، ضداملاک، کاهش قیمت و Geo-Fence
│   └── telegram/           # کارت‌ساز آلبوم/کاهش قیمت و ویزارد وب‌هوک + Mini App
├── tests/                  # ۳۶ تست واحد Vitest در ۷ فایل تست
└── .github/workflows/deploy.yml
```

---

## 🚀 راه‌اندازی، تست و استقرار

```bash
# ۱. نصب وابستگی‌ها
npm install

# ۲. بررسی تایپ‌ها و اجرای ۳۶ تست خودکار
npm run typecheck
npm test

# ۳. اعمال اسکیمای پایه در دیتابیس Cloudflare D1 (بوت‌استرپ خودکار v3 هنگام اولین درخواست فعال است)
npx wrangler d1 execute hydra-db --remote --file=migrations/0001_init.sql

# ۴. تنظیم متغیرهای محرمانه و استقرار روی Cloudflare Workers
npx wrangler secret put BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put ADMIN_MASTER_TOKEN
npx wrangler deploy
```

> 💡 برای استقرار خودکار در GitHub Actions، دو مقدار `CLOUDFLARE_API_TOKEN` و `CLOUDFLARE_ACCOUNT_ID` را در بخش **Settings → Secrets and variables → Actions** مخزن ثبت کنید.

---

## 👨‍💻 توسعه‌دهنده و ارتباط مستقیم

* **علی اصلانی (Ali Aslani)**
* 💼 **لینکدین:** [linkedin.com/in/aliaslanik](https://www.linkedin.com/in/aliaslanik)
* 💻 **گیت‌هاب:** [github.com/aliaslany/hydra-sender](https://github.com/aliaslany/hydra-sender)
* 🌐 **وب‌سایت و دمو:** [hydra.startstar.ir](https://hydra.startstar.ir/)
* 🖥 **پنل مدیریت:** [hydra-bot.a77aslani.workers.dev/admin/](https://hydra-bot.a77aslani.workers.dev/admin/)

</div>
