# Egytronic POS

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
![Node.js](https://img.shields.io/badge/Node.js-Express-339933?logo=node.js&logoColor=white)
![SvelteKit](https://img.shields.io/badge/Frontend-SvelteKit-FF3E00?logo=svelte&logoColor=white)
![SQLite](https://img.shields.io/badge/Database-SQLite-003B57?logo=sqlite&logoColor=white)
![Docker](https://img.shields.io/badge/Deploy-Docker%20Compose-2496ED?logo=docker&logoColor=white)

Egytronic POS is a self-hosted restaurant point-of-sale system: order counter,
kitchen display, table floor plan, checkout, time clock, and a sales dashboard.
It runs on one machine behind Docker Compose, with no cloud dependency. Money
is shown in Egyptian pounds (EGP) and the default tax rate is Egypt's 14% VAT.

The project is adapted from the open-source OpenEats POS (MIT licence). See
[NOTICE](NOTICE) for attribution.

> Status: work in progress. Expect rough edges. There is no automated test
> suite yet.

## Screenshots

| Order counter | Floor plan | Dashboard |
| --- | --- | --- |
| ![Order counter](docs/screenshots/order-counter.png) | ![Floor plan](docs/screenshots/tables.png) | ![Dashboard](docs/screenshots/dashboard.png) |

## Features

- **Order counter**: category tabs, a running cart, dine-in table selection,
  and to-go / delivery order types.
- **Floor plan**: configurable tables and landmarks with live status (open,
  ordered, cooking, ready, needs bill).
- **Kitchen and bar displays**: ticket queue with status steps (new, cooking,
  ready), optional auto-print of new tickets, and an order-ready alert on every
  staff screen.
- **Checkout**: cash, card, or split payment, quick-cash buttons, automatic
  change, tips, and a printable receipt.
- **Dashboard and reports**: sales, food cost, gross profit, margin per item,
  labour cost, and order-efficiency reports.
- **Admin panel**: staff accounts and roles, tables, menu, vendors, purchase
  orders, inventory counts, schedules, wage rates, and settings (restaurant
  name, tax rate, idle timeout, printer and display options).
- **Time clock**: a PIN-based clock-in / clock-out kiosk page at `/punch`.
- **Arabic support**: right-to-left layout for Arabic text, and an English /
  Arabic switch on the main sign-in, order and checkout screens.

## Tech stack

- **Frontend**: SvelteKit, TypeScript, Tailwind CSS, served as a static build
  behind nginx.
- **Backend**: Node.js, Express, better-sqlite3 (single-file SQLite database),
  JWT sign-in with a PIN.
- **Deployment**: Docker Compose (`frontend` and `backend` services, with a
  named volume for the database).

## Quick start with Docker

1. Copy the example environment file and fill in real values:

   ```bash
   cp .env.example .env
   ```

   Set `JWT_SECRET` (generate one with `openssl rand -hex 32`) and
   `BOOTSTRAP_ADMIN_PIN` (4 to 6 digits). Never commit `.env`.

2. Start the stack:

   ```bash
   docker compose up -d --build
   ```

3. Open the app at [http://localhost:8080](http://localhost:8080). The API
   health check is at [http://localhost:3000/api/health](http://localhost:3000/api/health).

4. Sign in with the bootstrap admin PIN, then change it from **Admin > Users**.

## Running locally without Docker (development)

Requires Node.js 20 or newer. `better-sqlite3` compiles a native module on
install, so on Windows you need the Visual Studio C++ build tools.

```bash
cd backend && npm install && JWT_SECRET=<long-random-string> BOOTSTRAP_ADMIN_PIN=<4-6 digits> npm run dev
cd frontend && npm install && npm run dev
```

The backend runs on port 3000 and the frontend on port 5173.

## Configuration

| Variable              | Description                                                         | Default  |
| --------------------- | ------------------------------------------------------------------- | -------- |
| `JWT_SECRET`          | Secret used to sign staff sign-in tokens. Required, no default.     | none     |
| `TAX_RATE`            | First-boot tax rate seed. Change it later in Admin > Settings.      | `0.14`   |
| `BOOTSTRAP_ADMIN_PIN` | PIN for the admin account created on first boot. Required.          | none     |

## Known gaps

- Most admin and report screens are in English only. The Arabic switch covers
  the sign-in, order, cart and checkout labels.
- No automated tests yet.
- Kitchen auto-print needs a default printer on the kitchen or bar device.

## Credits and licence

Egytronic POS is adapted from OpenEats, an MIT-licensed restaurant POS. The
original licence text is kept in [LICENSE](LICENSE). Attribution details are in
[NOTICE](NOTICE).

---

# مشروع Egytronic POS (بالعربي)

Egytronic POS نظام نقاط بيع (POS) للمطاعم، يشتغل على جهاز واحد بـ Docker
Compose من غير ما يحتاج سيرفر سحابي. العملة بالجنيه المصري (EGP)، ونسبة
الضريبة الافتراضية 14% (ضريبة القيمة المضافة).

**الميزات الأساسية:** شاشة الكاشير وإضافة الطلبات، شاشة المطبخ والبار، خريطة
الترابيزات، الدفع (كاش / كارت / تقسيم الفاتورة)، تقارير المبيعات والتكلفة،
إدارة الموظفين والجداول، وتسجيل الحضور والانصراف.

**التشغيل بسرعة:**

1. انسخ ملف `.env.example` لملف `.env` واملأ `JWT_SECRET` و`BOOTSTRAP_ADMIN_PIN`
   (من 4 لـ 6 أرقام). ملف `.env` ما يترفعش على GitHub أبداً.
2. شغّل `docker compose up -d --build`.
3. افتح [http://localhost:8080](http://localhost:8080) وادخل بالرقم السري للأدمن، وغيّره فوراً من لوحة الإدارة.

**ملحوظة:** المشروع لسه تحت التطوير. أغلب شاشات الإدارة والتقارير بالإنجليزي
حالياً، وزر اللغة العربية بيغطي شاشات الدخول والطلب والدفع بس.

**الترخيص:** MIT. المشروع مبني على OpenEats (MIT)، والتفاصيل في ملف [NOTICE](NOTICE).
