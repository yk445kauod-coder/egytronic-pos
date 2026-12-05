// Browser check with headless Chromium against the static public/ folder served under /egytronic-pos/.
// No server runs behind it: all data lives in the browser. Covers setup and PIN login, a cash sale with
// an 80 mm receipt, a table transfer, a phone layout, an offline sale after a reload, the daily report,
// export backup, import restore (same data back), and the language switch.
import { chromium } from 'playwright-core';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from '../support/dev-server.mjs';
import { summarize, businessDate } from '../../public/js/core/invoice.js';

const CHROME = process.env.CHROME_PATH || '/usr/bin/chromium';
const NUMBER_RE = /^[A-HJ-NP-Z2-9]{4}-\d{6}$/;
const results = [];
const numbers = {};
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ` (${extra})` : ''}`);
};

const server = await start();
const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox'] });
const errors = [];
const apiCalls = [];
let tmp = null;
try {
  tmp = await mkdtemp(join(tmpdir(), 'egytronic-e2e-'));
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: 'ar-EG', acceptDownloads: true });
  await context.addInitScript(() => {
    window.__printCalls = 0;
    window.print = () => { window.__printCalls += 1; };
  });
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) errors.push(`console: ${m.text()}`); });
  page.on('request', (r) => { if (new URL(r.url()).pathname.includes('/api/')) apiCalls.push(r.url()); });
  page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) errors.push(`http ${r.status()}: ${r.url()}`); });

  const sel = (id) => page.locator(`[data-testid="${id}"]`);
  const waitFor = (id, timeout = 8000) => sel(id).first().waitFor({ timeout });
  const pinIn = async (pin) => {
    for (const k of pin) await page.click(`[data-testid="pin-key-${k}"]`);
    await page.click('[data-testid="pin-ok"]');
  };
  const sellEspresso = async () => {
    await sel('nav-sell').click();
    await waitFor('product-tile');
    await sel('product-tile').filter({ hasText: 'إسبريسو' }).click();
    await sel('pay-open').click();
    await waitFor('confirm-pay');
    await sel('confirm-pay').click();
    await waitFor('receipt');
    return (await sel('invoice-number').textContent()).trim();
  };
  const reportTotals = async () => {
    await sel('nav-reports').click();
    await sel('show-report').click();
    await waitFor('report-totals');
    return (await sel('report-totals').locator('dd').allTextContents()).map((s) => s.trim());
  };

  // 1. Setup and direction
  await page.goto(server.url);
  await waitFor('setup-form');
  check('first load shows the setup form', await sel('setup-form').isVisible());
  check('default direction is rtl', (await page.getAttribute('html', 'dir')) === 'rtl');
  await page.fill('[data-testid="setup-form"] input[name="name"]', 'Owner');
  await page.fill('[data-testid="setup-form"] input[name="pin"]', '1234');
  await page.fill('[data-testid="setup-form"] input[name="pin2"]', '1234');
  await page.click('[data-testid="setup-form"] button[type="submit"]');

  // 2. PIN login
  await waitFor('staff');
  await sel('staff').first().click();
  await waitFor('pin-panel');
  await pinIn('1234');
  await waitFor('nav-admin');
  check('PIN login reaches the sell screen with admin nav', await sel('nav-admin').isVisible());

  // 3. Products and tables in admin
  await sel('nav-admin').click();
  const addProduct = async (nameEn, nameAr, price) => {
    await page.fill('[data-testid="product-form"] input[name="name_en"]', nameEn);
    await page.fill('[data-testid="product-form"] input[name="name_ar"]', nameAr);
    await page.fill('[data-testid="product-form"] input[name="price"]', price);
    await page.fill('[data-testid="product-form"] input[name="tax"]', '14');
    await page.click('[data-testid="product-form"] button.primary');
    await page.waitForFunction((n) => document.body.innerText.includes(n), nameAr);
  };
  await addProduct('Espresso', 'إسبريسو', '30');
  await addProduct('Croissant', 'كرواسون', '25');
  await page.click('button[data-act="adminTab"][data-k="tables_admin"]');
  for (const name of ['T1', 'T2']) {
    await page.fill('form[data-form="table"] input[name="name"]', name);
    await page.click('form[data-form="table"] button.primary');
    await page.waitForFunction((n) => document.body.innerText.includes(n), name);
  }
  check('two products and two tables saved in admin', true);

  // 4. Cash sale and 80 mm receipt
  await sel('nav-sell').click();
  await waitFor('product-tile');
  await sel('product-tile').filter({ hasText: 'إسبريسو' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="cart-total"]')?.textContent.includes('30.00'));
  check('cart total is 30.00 for one Espresso', true);
  await sel('pay-open').click();
  await waitFor('confirm-pay');
  await page.fill('[data-testid="cash-in"]', '30');
  await sel('confirm-pay').click();
  await waitFor('receipt');
  numbers.cash = (await sel('invoice-number').textContent()).trim();
  check('receipt shows an invoice number in the agreed format', NUMBER_RE.test(numbers.cash), numbers.cash);
  await sel('print').click();
  const printCalls = await page.evaluate(() => window.__printCalls);
  check('print button opens the print dialog once', printCalls === 1, `${printCalls} call(s)`);
  const receiptBox = await sel('receipt').boundingBox();
  check('receipt is about 80 mm wide', receiptBox && Math.abs(receiptBox.width - 302) < 12,
    receiptBox ? `${Math.round(receiptBox.width)}px` : 'none');

  // 5. Table transfer
  await sel('nav-sell').click();
  const tableSelect = sel('table-select');
  await tableSelect.selectOption({ index: 1 });
  await sel('product-tile').filter({ hasText: 'كرواسون' }).click();
  await waitFor('move-select');
  const targetId = await page.locator('[data-testid="table-select"] option').nth(2).getAttribute('value');
  await sel('move-select').selectOption({ index: 0 });
  await sel('move-table').click();
  await page.waitForFunction((id) => document.querySelector('[data-testid="table-select"]')?.value === id, targetId);
  check('table transfer moves the open tab to the other table', (await tableSelect.inputValue()) === targetId);

  // 6. Phone layout
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(200);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  check('phone layout has no horizontal overflow at 390px', overflow <= 1, `${overflow}px`);
  await page.setViewportSize({ width: 1280, height: 900 });

  // 7. Reload with the network off (the shell comes from the service worker cache), then a sale offline
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
  await context.setOffline(true);
  await page.reload();
  await waitFor('nav-sell', 15000);
  check('app shell loads offline after reload', await sel('nav-sell').isVisible());
  await tableSelect.selectOption({ index: 0 });
  numbers.offline = await sellEspresso();
  check('sale works offline and gets a number', NUMBER_RE.test(numbers.offline) && numbers.offline !== numbers.cash, numbers.offline);
  await context.setOffline(false);

  // 8. Daily report, checked against the same rules applied to the stored records
  const beforeTotals = await reportTotals();
  check('report counts the two paid sales', beforeTotals[0] === '2', `invoices=${beforeTotals[0]}`);

  // 9. Export backup
  await sel('nav-admin').click();
  await page.click('button[data-act="adminTab"][data-k="backups"]');
  await waitFor('backup-now');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    sel('backup-now').click(),
  ]);
  const backupPath = join(tmp, download.suggestedFilename());
  await download.saveAs(backupPath);
  const backupText = await readFile(backupPath, 'utf8');
  const backup = JSON.parse(backupText);
  const byEntity = (e) => backup.records.filter((r) => r.entity === e && !r.deleted);
  check('export backup downloads a JSON file', /^egytronic-backup-\d{4}-\d{2}-\d{2}-\d{4}\.json$/.test(download.suggestedFilename()),
    download.suggestedFilename());
  check('backup file has the expected format and counts',
    backup.format === 'egytronic-pos-backup' && backup.version === 1 && backup.count === backup.records.length,
    `${backup.records.length} records`);
  check('backup holds 2 products, 2 tables, 1 staff and 2 invoices',
    byEntity('products').length === 2 && byEntity('tables').length === 2 && byEntity('staff').length === 1 && byEntity('invoices').length === 2,
    `products=${byEntity('products').length} tables=${byEntity('tables').length} staff=${byEntity('staff').length} invoices=${byEntity('invoices').length}`);
  const pinInFile = backup.records.some((r) => r.entity === 'staff' && JSON.stringify(r).includes('1234'));
  check('backup file does not contain the PIN in plain text', !pinInFile);

  // Numbers from the backup against the daily rules (summarize) and the screen
  const today = businessDate(Date.now());
  const expected = summarize(byEntity('invoices'), byEntity('refunds'), { from: today, to: today }).totals;
  const money = (p) => (p / 100).toFixed(2);
  check('report invoices match the rule count', Number(beforeTotals[0]) === expected.invoices,
    `screen ${beforeTotals[0]} / rule ${expected.invoices}`);
  check('report gross matches the rule total', beforeTotals[1].includes(money(expected.gross)),
    `screen ${beforeTotals[1]} / rule ${money(expected.gross)}`);
  check('report tax matches the rule total', beforeTotals[4].includes(money(expected.tax)),
    `screen ${beforeTotals[4]} / rule ${money(expected.tax)}`);

  // 10. A later sale, so the restore visibly changes data
  const laterNumber = await sellEspresso();
  numbers.later = laterNumber;
  const laterTotals = await reportTotals();
  check('a later sale changes the report before restore', laterTotals[0] === '3', `invoices=${laterTotals[0]}`);

  // 11. Import restore gives the same data back
  await sel('nav-admin').click();
  await page.click('button[data-act="adminTab"][data-k="backups"]');
  await waitFor('restore-form');
  await sel('restore-file').setInputFiles(backupPath);
  await sel('restore-confirm').fill('RESTORE');
  await page.click('[data-testid="restore-form"] button');
  await waitFor('staff', 15000);
  check('restore returns to the login list', await sel('staff').first().isVisible());
  await sel('staff').first().click();
  await waitFor('pin-panel');
  await pinIn('1234');
  await waitFor('nav-admin');
  check('the restored staff PIN logs in again', await sel('nav-admin').isVisible());
  const afterTotals = await reportTotals();
  check('restored report totals equal the totals before the later sale',
    JSON.stringify(afterTotals) === JSON.stringify(beforeTotals),
    `before=${beforeTotals.join(' | ')} after=${afterTotals.join(' | ')}`);
  await sel('nav-sell').click();
  await waitFor('product-tile');
  const tileNames = await sel('product-tile').allTextContents();
  check('restored products are on the sell screen', tileNames.length === 2 && tileNames.some((t) => t.includes('إسبريسو'))
    && tileNames.some((t) => t.includes('كرواسون')), `${tileNames.length} tiles`);
  const afterSale = await sellEspresso();
  const seq = (n) => Number(n.split('-')[1]);
  check('next invoice number is not reused after restore', seq(afterSale) > seq(laterNumber),
    `${laterNumber} -> ${afterSale}`);

  // 12. Language switch
  await sel('lang').click();
  check('English switch sets ltr', (await page.getAttribute('html', 'dir')) === 'ltr');
  await sel('lang').click();
  check('switch back to Arabic sets rtl', (await page.getAttribute('html', 'dir')) === 'rtl');

  console.log(`numbers: cash=${numbers.cash} offline=${numbers.offline} later=${numbers.later} afterRestore=${afterSale}`);
  console.log(`report before export: ${beforeTotals.join(' | ')}`);
} catch (e) {
  check('e2e run completed', false, e.message.split('\n')[0]);
} finally {
  await browser.close();
  await server.close();
}

check('no calls to the API path', apiCalls.length === 0, `${apiCalls.length} call(s)`);
const realErrors = errors;
check('no page errors', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
