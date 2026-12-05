# Egytronic POS

Point of sale for a shop or café. Works in Arabic (right to left) and English, on phones and desktops, and keeps working offline.

The web build has no server. Products, tables, staff, invoices, shifts and reports are stored in the browser (IndexedDB) as JSON. Nothing is sent anywhere.

## What it does

- Sell from the product list, by search or barcode, with line and invoice discounts, tax, cash, card or split payment, change, and an 80 mm receipt.
- Tables: open a tab, add or remove items, move a tab to another table, hand it to another waiter, merge two tabs, pay part of a bill.
- Shifts: open with opening cash, close with the counted cash and the difference.
- Invoice history with search and filters; refunds (per item, with a reason) and voids (with a reason, blocked after a refund).
- Reports by day, item and payment method, with CSV export.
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

The site is the contents of `public/`. GitHub Pages serves the repository root (source: branch `main`, folder `/`), so the same files are copied to the root: `index.html`, `css/`, `js/`, `sw.js`, `manifest.webmanifest`. After any change in `public/`, copy it again with `cp -a public/. ./` and keep both in step. `.nojekyll` turns off Jekyll. Every path in the app is relative, so it works under the `/egytronic-pos/` subpath at https://yk445kauod-coder.github.io/egytronic-pos/.

## Server code (not used by the web build)

`src/worker.js`, `migrations/` and `wrangler.toml` are an earlier server version that synchronised the browser data to a shared database. The web build does not call it and never deploys it. The code is kept as code and its tests still run with `npm test`; `npm run loadtest` drives it.

## Layout

- `public/index.html`, `public/css/app.css`, `public/manifest.webmanifest`, `public/sw.js`: the shell.
- `public/js/core/`: money, invoice, tabs, ids, auth (PIN hashing), access (login limits and staff rules), backup (file format and file name). Pure rules, shared with the tests.
- `public/js/store.js`: local data in IndexedDB, setup, login, staff, backup export and import.
- `public/js/app.js`: screens.
- `tests/unit/`: unit tests. `tests/e2e/`: browser check. `tests/integration/`, `tests/load/`, `tests/support/api.js`, `tests/support/d1.js`, `tests/support/factory.js`: tests of the kept server code.
