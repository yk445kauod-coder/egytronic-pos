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
  if (overflow > 1) {
    const wide = await page.evaluate(() => [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().right > document.documentElement.clientWidth + 1)
      .slice(0, 6).map((el) => `${el.tagName.toLowerCase()}${el.className ? '.' + String(el.className).split(' ').join('.') : ''}${el.dataset?.testid ? '[' + el.dataset.testid + ']' : ''} ${Math.round(el.getBoundingClientRect().right)}`));
    const info = await page.evaluate(() => ({ inner: innerWidth, client: document.documentElement.clientWidth, docScroll: document.documentElement.scrollWidth, bodyScroll: document.body.scrollWidth, bodyClient: document.body.clientWidth, app: document.getElementById('app')?.scrollWidth, all: [...document.querySelectorAll('*')].map((el) => [Math.round(el.getBoundingClientRect().right), el.tagName, String(el.className).slice(0, 40), el.dataset?.testid || '']).sort((a, b) => b[0] - a[0]).slice(0, 5) }));
    console.log('wide elements:', wide.join(' | '), JSON.stringify(info));
  }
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

  // 13. Café and restaurant mode: retail stays plain, café adds options, kitchen tickets and order status
  check('retail mode has no kitchen nav and no options tab',
    (await page.locator('[data-testid="nav-kitchen"]').count()) === 0
    && (await page.locator('button[data-act="adminTab"][data-k="modifiers"]').count()) === 0);
  await sel('nav-admin').click();
  await page.click('button[data-act="adminTab"][data-k="settings"]');
  await sel('mode-select').selectOption('cafe');
  await page.click('[data-testid="settings-form"] button.primary');
  await waitFor('nav-kitchen', 8000);
  check('settings switch to café mode and show the kitchen nav', await sel('nav-kitchen').isVisible());

  await page.click('button[data-act="adminTab"][data-k="modifiers"]');
  const addModifier = async (nameEn, nameAr, group, delta) => {
    await page.fill('[data-testid="modifier-form"] input[name="name_en"]', nameEn);
    await page.fill('[data-testid="modifier-form"] input[name="name_ar"]', nameAr);
    await page.selectOption('[data-testid="modifier-form"] select[name="group"]', group);
    await page.fill('[data-testid="modifier-form"] input[name="delta"]', delta);
    await page.click('[data-testid="modifier-form"] button.primary');
    await page.waitForFunction((n) => document.body.innerText.includes(n), nameAr);
  };
  await addModifier('Large', 'كبير', 'size', '10');
  await addModifier('No sugar', 'من غير سكر', 'sugar', '0');
  await addModifier('Extra shot', 'شوت زيادة', 'extra', '7');
  check('three options saved (size, sugar, extra)', (await sel('del-modifier').count()) === 3);

  await page.click('button[data-act="adminTab"][data-k="products"]');
  await page.click('button[data-act="editProduct"]:has-text("إسبريسو")');
  await page.waitForSelector('[data-testid="options-fieldset"]');
  for (const name of ['كبير', 'من غير سكر', 'شوت زيادة']) {
    await page.check(`[data-testid="options-fieldset"] label:has-text("${name}") input`);
  }
  await page.click('[data-testid="product-form"] button.primary');
  await page.waitForTimeout(300);

  await sel('nav-sell').click();
  await waitFor('product-tile');
  await sel('product-tile').filter({ hasText: 'إسبريسو' }).click();
  await waitFor('pick-panel');
  check('a product with options opens the option picker first', await sel('pick-panel').isVisible());
  await page.check('[data-testid="pick-panel"] [data-testid="opt-Large"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="pick-price"]')?.textContent.includes('40.00'));
  check('picking Large raises the price from 30.00 to 40.00', true);
  await page.check('[data-testid="pick-panel"] [data-testid="opt-Extra shot"]');
  await page.check('[data-testid="pick-panel"] [data-testid="opt-No sugar"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="pick-price"]')?.textContent.includes('47.00'));
  check('extra shot and no sugar add 7.00 on top', true);
  await sel('confirm-pick').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="cart-total"]')?.textContent.includes('47.00'));
  check('the option line goes to the bill at 47.00', true);

  await sel('product-tile').filter({ hasText: 'كرواسون' }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="cart-total"]')?.textContent.includes('72.00'));
  check('a plain item is added without the picker', (await sel('pick-panel').count()) === 0);

  const notSent = (await sel('order-status').textContent()).trim();
  check('order status says not sent yet before the kitchen gets it', notSent === 'لسه ما اتبعتش', notSent);
  await sel('send-kitchen').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="order-status"]')?.textContent.trim() === 'جديد');
  check('sending makes a kitchen ticket and the order shows new', (await sel('line-sent').count()) === 2);

  await sel('nav-kitchen').click();
  await waitFor('kitchen-ticket');
  const ticketText = (await sel('kitchen-ticket').first().textContent());
  check('the kitchen ticket shows the item and its option in Arabic',
    ticketText.includes('إسبريسو') && ticketText.includes('كبير') && ticketText.includes('كرواسون'));
  const onNew = await page.locator('[data-testid="kcol-new"] [data-testid="kitchen-ticket"]').count();
  check('the new ticket sits in the new column', onNew === 1, `${onNew} ticket(s)`);

  await sel('advance-ticket').click();
  await page.waitForSelector('[data-testid="kcol-preparing"] [data-testid="kitchen-ticket"]');
  await sel('advance-ticket').click();
  await page.waitForSelector('[data-testid="kcol-ready"] [data-testid="kitchen-ticket"]');
  await sel('advance-ticket').click();
  await page.waitForSelector('[data-testid="kcol-served"] [data-testid="kitchen-ticket"]');
  check('the ticket moves new, preparing, ready, served', true);

  const printsBefore = await page.evaluate(() => window.__printCalls);
  await sel('print-ticket').click();
  const printsAfter = await page.evaluate(() => window.__printCalls);
  check('a kitchen ticket prints through the browser dialog', printsAfter === printsBefore + 1,
    `${printsBefore} -> ${printsAfter} (the page reloads on restore, so the count starts again)`);

  await sel('nav-sell').click();
  await waitFor('kitchen-bar');
  const served = (await sel('order-status').textContent()).trim();
  check('the bill shows served once the ticket is served', served === 'اتقدّم', served);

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
