# Egytronic POS

<p align="center"><img src="brand/banner.svg" alt="Egytronic POS - a POS that works offline" width="100%"></p>

Point of sale for a shop or café. Works in Arabic (right to left) and English, on phones and desktops, and keeps working offline.

The web build has no server. Products, tables, staff, invoices, shifts and reports are stored in the browser (IndexedDB) as JSON. Nothing is sent anywhere.

## What it does

- Sell from the product list, by search or barcode, with line and invoice discounts, tax, cash, card or split payment, change, and a receipt that prints either as an 80 mm slip or as a branded A4 invoice (shop name, address and tax number from Shop settings, item table, totals, payment method, invoice number, thank-you line).
- Tables: open a tab, add or remove items, move a tab to another table, hand it to another waiter, merge two tabs, pay part of a bill.
- Shifts: open with opening cash, close with the counted cash and the difference.
- Invoice history with search and filters; refunds (per item, with a reason) and voids (with a reason, blocked after a refund).
- Reports by day, item and payment method, with CSV export.
- Café and restaurant mode (Admin, Settings, "Shop type"): products can have options (size, sugar, extras, other), each with a price change; sent items go to the kitchen as numbered tickets (new, preparing, ready, served) on a Kitchen screen; the bill shows the order status. Table service can be switched off for counter-only sales. Retail mode is unchanged and shows none of these screens.
- Staff with PIN login and two roles (admin, cashier/waiter). Login locks after 5 wrong PINs in 15 minutes.
- Backup and restore: the admin screen saves every record on this device to a JSON file, and restores from such a file after a confirmation word. A restore replaces the data on the device. Keep backup files private: they hold the staff PIN codes in protected (hashed) form.
- Offline: the app shell is cached by a service worker, so the till opens and sells without a network connection.

## Run and test

```
npm install
npm test            # unit tests, and the tests of the server code kept in src/
npm run test:unit   # unit tests only (rules for money, invoices, tabs, access, backups)
npm run e2e         # headless Chromium against public/ under /egytronic-pos/, no server
npm run dev         # static preview on port 8787, at http://127.0.0.1:8787/egytronic-pos/
```

The browser check uses the Chromium at `/usr/bin/chromium` (override with `CHROME_PATH`).

## Publish

The contents of `public/` are the site. The site is published under the `/egytronic-pos/` path. Copy `public/` as it is; every path in the app is relative, so it works under a subpath.

## Server code (not used by the web build)

`src/worker.js`, `migrations/` and `wrangler.toml` are an earlier server version that synchronised the browser data to a shared database. The web build does not call it and never deploys it. The code is kept as code and its tests still run with `npm test`; `npm run loadtest` drives it.

## Layout

- `public/index.html`, `public/css/app.css`, `public/manifest.webmanifest`, `public/sw.js`: the shell.
- `public/js/core/`: money, invoice, tabs, ids, auth (PIN hashing), access (login limits and staff rules), backup (file format and file name). Pure rules, shared with the tests.
- `public/js/store.js`: local data in IndexedDB, setup, login, staff, backup export and import.
- `public/js/app.js`: screens.
- `tests/unit/`: unit tests. `tests/e2e/`: browser check. `tests/integration/`, `tests/load/`, `tests/support/api.js`, `tests/support/d1.js`, `tests/support/factory.js`: tests of the kept server code.
