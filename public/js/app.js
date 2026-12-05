// Screens, actions and rendering. Money and tab rules come from core/ (shared with the Worker).
import { t, setLang, currentLang, itemName } from './i18n.js';
import * as S from './store.js';
import { priceLines, businessDate, summarize, toCsv } from './core/invoice.js';
import { backupFileName } from './core/backup.js';
import { settle, refundQuote, refundedByLine, PosError } from './core/money.js';
import { openTabs, openTabsByTable, transferTab, transferWaiter, mergeTabs, splitEqually } from './core/tabs.js';
import {
  modeOf, checkModifiers, unitPriceWith, modKey, unsentLines, buildTicket,
  nextTicketStatus, orderStatus, GROUPS, GROUP_KIND, TICKET_STATES,
} from './core/cafe.js';
import { normalizeCode, findByBarcode, barcodeTaken, cameraSupport, CAMERA_FORMATS } from './core/barcode.js';
import { receiptModel, receiptHtml } from './core/receipt.js';
import { receiptSteps, drawerBytes, testPageSteps } from './core/escpos.js';
import { printerCfg, drawerWorks, browserSupport, normalizeBridge, paperCols, ARABIC_MODES } from './core/printer.js';
import { sendRaw, pairUsb, pairBluetooth, hasUsb, hasBluetooth, PrintError, slipFor } from './printers.js';

const $ = (sel) => document.querySelector(sel);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const egp = (p) => `${((p || 0) / 100).toFixed(2)} ${t('cur')}`;
const num2 = (p) => ((p || 0) / 100).toFixed(2);
const today = () => businessDate(Date.now());
const me = () => S.state.session?.staff || null;
const isAdmin = () => me()?.role === 'admin';
const shop = () => S.get('settings', 'shop') || { tax_inclusive: true, invoice_discount: null };
const taxInclusive = () => shop().tax_inclusive !== false;
const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''));
const timeOf = (ts) => new Date(ts).toLocaleString(currentLang() === 'ar' ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo', dateStyle: 'short', timeStyle: 'short' });
const tableName = (id) => S.get('tables', id)?.name || '';

// Amounts typed in EGP to piasters. Empty or invalid gives null.
function parseMoney(s) {
  const txt = String(s ?? '').trim();
  if (txt === '') return null;
  const v = Number(txt.replace(',', '.'));
  if (!Number.isFinite(v) || v < 0) return null;
  return Math.round(v * 100);
}

const ERR_KEY = {
  card_over_total: 'err_card', cash_short: 'err_cash', bad_amount: 'err_money', over_refund: 'err_refund',
  bad_qty: 'err_refund', duplicate_line: 'err_refund', bad_line: 'err_refund', table_busy: 'no_free_table',
  no_table: 'no_free_table', same_table: 'err_transfer', tab_not_open: 'err_transfer', same_tab: 'err_transfer',
  no_staff: 'err_transfer', bad_discount: 'err_money', bad_name: 'bad_name', bad_role: 'bad_role',
  bad_pin: 'bad_pin', bad_login: 'wrong_pin', too_many_attempts: 'too_many', already_set_up: 'err_generic',
  bad_backup: 'bad_backup', last_admin: 'last_admin', bad_option: 'err_option', bad_price: 'err_money',
  empty_ticket: 'err_ticket', bad_ticket_no: 'err_ticket', bad_status: 'err_ticket', already_served: 'err_ticket',
  bad_barcode: 'err_barcode',
};
const errKey = (e) => (e instanceof PosError ? ERR_KEY[e.code] || 'err_generic' : 'err_generic');

const ui = {
  screen: 'sell', tableId: null, cart: [], selected: new Set(), invDisc: null, cat: 'all', q: '',
  payOpen: false, payMethod: 'cash', cashIn: '', cardIn: '', payTotal: 0, receipt: null, receiptStyle: 'plain',
  openInvoice: null, invQ: '', invStatus: 'all', invFrom: '', invTo: '', report: null,
  reportFrom: today(), reportTo: today(), editProduct: null, editCategory: null, editTable: null,
  editStaff: '', adminTab: 'products', pin: '', loginStaff: null, staffName: '',
  flash: null, setupNeeded: false, staffList: [],
  pick: null, pickMods: [], printId: null, camera: false, camNote: null, scanFocus: false,
};

const groupOf = (m) => (GROUP_KIND[m.group] ? m.group : 'other');
const deltaText = (d) => (d ? `${d > 0 ? '+' : ''}${num2(d)}` : '');
const slimMod = (m) => ({ id: m.id, group: groupOf(m), name_en: m.name_en || '', name_ar: m.name_ar || '', price_delta: m.price_delta || 0 });
const modsNames = (mods) => (mods || []).map((m) => itemName(m)).filter(Boolean).join(', ');
const isCafe = () => modeOf(shop()) === 'cafe';
// Tables are used in retail too. Café mode can turn them off for counter-only sales.
const tablesOn = (s = shop()) => modeOf(s) !== 'cafe' || s.table_service !== false;

function currentTab() {
  if (!ui.tableId) return null;
  return openTabsByTable(S.all('tabs')).get(ui.tableId)?.[0] || null;
}

// Lines on screen: the cart (no table) or the unpaid lines of the table's open tab.
function currentLines() {
  if (!ui.tableId) return ui.cart;
  const tab = currentTab();
  return tab ? S.all('tab_lines').filter((l) => l.tab_id === tab.id && !l.paid) : [];
}

function payLines() {
  const lines = currentLines();
  if (!ui.tableId || ui.selected.size === 0) return lines;
  return lines.filter((l) => ui.selected.has(l.id));
}

const toIn = (l) => ({
  product_id: l.product_id, name_ar: l.name_ar, name_en: l.name_en, unit_price: l.unit_price,
  qty: l.qty, tax_rate: l.tax_rate || 0, discount: l.discount || null,
});

function priceOf(lines, invoiceDiscount) {
  return priceLines(lines.map(toIn), { tax_inclusive: taxInclusive(), invoice_discount: invoiceDiscount });
}

function tabTotal(tab) {
  const lines = S.all('tab_lines').filter((l) => l.tab_id === tab.id && !l.paid);
  return priceOf(lines, null).total;
}

function flashHtml() {
  const f = ui.flash;
  ui.flash = null;
  return f ? `<div class="flash" role="status" data-testid="flash">${t(f)}</div>` : '';
}

function statusText() {
  return t('saved_here');
}

function updateStatus() {
  const el = $('#status');
  if (el) el.textContent = statusText();
}

function render() {
  const app = $('#app');
  app.innerHTML = S.state.session ? shell(view()) : `<main class="main login">${flashHtml()}${loginView()}</main>`;
  attachCamera();
  if (ui.scanFocus) {
    ui.scanFocus = false;
    $('[data-testid="scan-input"]')?.focus();
  }
}

function shell(content) {
  const navs = ['sell'];
  if (isCafe()) navs.push('kitchen');
  navs.push('tables', 'invoices', 'shift', 'reports');
  if (isAdmin()) navs.push('admin');
  const labels = { sell: 'nav_sell', kitchen: 'nav_kitchen', tables: 'nav_tables', invoices: 'nav_invoices', shift: 'nav_shifts', reports: 'nav_reports', admin: 'nav_admin' };
  return `<header class="top">
    <div class="brand">${t('app')}</div>
    <div id="status" class="status" data-testid="status">${statusText()}</div>
    <div class="who">${esc(me().name)}</div>
    <button class="link" data-act="lang" data-testid="lang">${t('lang_switch')}</button>
    <button class="link" data-act="logout">${t('logout')}</button>
  </header>
  <nav class="nav">${navs.map((k) => `<button data-act="go" data-k="${k}" class="${ui.screen === k ? 'on' : ''}" data-testid="nav-${k}">${t(labels[k])}</button>`).join('')}</nav>
  <main class="main">${flashHtml()}${content}</main>`;
}

function view() {
  switch (ui.screen) {
    case 'kitchen': return isCafe() ? kitchenView() : sellView();
    case 'tables': return tablesView();
    case 'invoices': return ui.openInvoice ? invDetail() : invoicesView();
    case 'receipt': return receiptView();
    case 'shift': return shiftView();
    case 'reports': return reportsView();
    case 'admin': return adminView();
    default: return sellView();
  }
}

// ---------- login and setup ----------

function loginView() {
  if (ui.setupNeeded) {
    return `<section class="card center"><h2>${t('setup_title')}</h2>
      <form data-form="setup" class="stack" data-testid="setup-form">
        <label>${t('name')}<input name="name" required maxlength="60" autocomplete="off"></label>
        <label>${t('pin')}<input name="pin" type="password" inputmode="numeric" required autocomplete="off"></label>
        <label>${t('pin_again')}<input name="pin2" type="password" inputmode="numeric" required autocomplete="off"></label>
        <button class="primary" type="submit">${t('setup_btn')}</button>
      </form></section>`;
  }
  if (!ui.loginStaff) {
    if (!ui.staffList.length) {
      return `<section class="card center"><p>${t('no_active_staff')}</p></section>`;
    }
    return `<section class="card center"><h2>${t('choose_staff')}</h2><div class="grid staff">${ui.staffList.map((s) =>
      `<button class="tile" data-act="pickStaff" data-id="${esc(s.id)}" data-testid="staff">${esc(s.name)}</button>`).join('')}</div></section>`;
  }
  return `<section class="card center" data-testid="pin-panel"><h2>${esc(ui.staffName)}</h2>
    <p class="pindots" data-testid="pin-dots">${'•'.repeat(ui.pin.length)}</p>
    ${pinPad()}
    <div class="row"><button class="primary" data-act="pinOk" data-testid="pin-ok">${t('enter_pin')}</button>
    <button data-act="pinBack">${t('cancel')}</button></div></section>`;
}

function pinPad() {
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];
  return `<div class="pad">${keys.map((k) => `<button data-act="pinKey" data-k="${k}" data-testid="pin-key-${k}">${k}</button>`).join('')}
    <button data-act="pinClear">${t('cancel')}</button><button data-act="pinKey" data-k="0" data-testid="pin-key-0">0</button><span></span></div>`;
}

// Reads the device's staff list (no network needed).
async function loadLogin() {
  ui.setupNeeded = S.setupNeeded();
  ui.staffList = ui.setupNeeded ? [] : S.staffList();
}

async function doLogin() {
  try {
    await S.login(ui.loginStaff, ui.pin);
    ui.screen = 'sell';
    ui.loginStaff = null;
    ui.pin = '';
  } catch (e) {
    ui.pin = '';
    ui.flash = e.code === 'too_many_attempts' ? 'too_many' : e.code === 'bad_login' ? 'wrong_pin' : 'err_generic';
  }
  render();
}

// ---------- sell (cart or table tab) ----------

function sellView() {
  const tables = S.all('tables').sort(byName);
  const tab = currentTab();
  const tableOpts = tables.map((tb) => {
    const busy = openTabsByTable(S.all('tabs')).get(tb.id)?.length;
    return `<option value="${esc(tb.id)}" ${ui.tableId === tb.id ? 'selected' : ''}>${esc(tb.name)} (${t(busy ? 'busy' : 'free')})</option>`;
  }).join('');
  return `<div class="sell">
    <div class="bar">
      ${tablesOn() ? `<label>${t('table')}<select data-change="pickTable" data-testid="table-select"><option value="">${t('no_table')}</option>${tableOpts}</select></label>` : ''}
      ${tab && tablesOn() ? tabActions(tab, tables) : ''}
    </div>
    <div class="split">
      <section class="products">
        <div class="cats">${catButtons()}</div>
        ${ui.pick ? pickHtml() : ''}
        <div class="scanrow">
          <input data-input="scan" data-testid="scan-input" type="text" autocomplete="off" placeholder="${t('scan_ph')}" aria-label="${t('scan_ph')}">
          <button data-act="cameraStart" data-testid="camera-scan">${t('camera_scan')}</button>
        </div>
        <p class="muted small" data-testid="scan-help">${t('scan_help')}</p>
        ${ui.camera ? cameraHtml() : ''}
        <input data-input="search" data-testid="search" type="search" placeholder="${t('search_ph')}" value="${esc(ui.q)}">
        <div id="grid" class="grid products-grid">${gridHtml()}</div>
      </section>
      <aside class="cart" data-testid="cart">${cartHtml()}</aside>
    </div></div>`;
}

function tabActions(tab, tables) {
  const tabs = S.all('tabs');
  const busy = openTabsByTable(tabs);
  const free = tables.filter((tb) => tb.id !== tab.table_id && !busy.has(tb.id));
  const others = openTabs(tabs).filter((o) => o.id !== tab.id);
  const staff = S.all('staff').filter((s) => s.active);
  return `<div class="tabact">
    <select data-testid="move-select">${free.map((tb) => `<option value="${esc(tb.id)}">${esc(tb.name)}</option>`).join('')}</select>
    <button data-act="moveTable" data-testid="move-table">${t('transfer_table')}</button>
    <select data-testid="waiter-select">${staff.map((s) => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join('')}</select>
    <button data-act="giveWaiter" data-testid="give-waiter">${t('transfer_waiter')}</button>
    <select data-testid="merge-select">${others.map((o) => `<option value="${esc(o.id)}">${esc(tableName(o.table_id) || o.id)}</option>`).join('')}</select>
    <button data-act="mergeTab" data-testid="merge-tab">${t('merge_tab')}</button>
  </div>`;
}

function catButtons() {
  const cats = [{ id: 'all', label: t('all') }, ...S.all('categories').map((c) => ({ id: c.id, label: itemName(c) }))];
  return cats.map((c) => `<button data-act="cat" data-id="${esc(c.id)}" class="${ui.cat === c.id ? 'on' : ''}">${esc(c.label)}</button>`).join('');
}

function gridHtml() {
  const q = ui.q.trim().toLowerCase();
  const prods = S.all('products').filter((p) => p.active !== 0)
    .filter((p) => ui.cat === 'all' || p.category_id === ui.cat)
    .filter((p) => !q || `${p.name_en || ''} ${p.name_ar || ''}`.toLowerCase().includes(q) || p.barcode === ui.q.trim())
    .sort((a, b) => itemName(a).localeCompare(itemName(b)));
  if (!prods.length) return `<p class="muted empty">${t(q || ui.cat !== 'all' ? 'no_match' : 'no_products')}</p>`;
  return prods.map((p) => `<button class="tile product" data-act="addItem" data-id="${esc(p.id)}" data-testid="product-tile">
    <span class="pn">${esc(itemName(p))}</span><span class="pp">${egp(p.price)}</span></button>`).join('');
}

function cartHtml() {
  const lines = currentLines();
  const settings = shop();
  const all = priceOf(lines, ui.invDisc);
  const discVal = ui.invDisc ? ui.invDisc.value / 100 : '';
  const type = ui.invDisc?.type || 'pct';
  const tab = currentTab();
  return `<h3>${ui.tableId ? esc(tableName(ui.tableId)) : t('new_sale')}</h3>
    ${lines.length === 0 ? `<p class="muted empty">${t('empty_order')}</p>` :
      `<ul class="lines">${lines.map((l, i) => lineHtml(l, all.lines[i])).join('')}</ul>`}
    ${isCafe() && lines.length ? kitchenBarHtml(lines) : ''}
    <form data-form="invDisc" class="inline">
      <select name="type"><option value="pct" ${type === 'pct' ? 'selected' : ''}>${t('disc_pct')}</option><option value="fixed" ${type === 'fixed' ? 'selected' : ''}>${t('disc_fixed')}</option></select>
      <input name="value" inputmode="decimal" value="${discVal}" placeholder="0" aria-label="${t('invoice_disc')}">
      <button>${t('apply')}</button>
    </form>
    <dl class="totals">
      <dt>${t('subtotal')}</dt><dd>${num2(all.subtotal)}</dd>
      <dt>${t('discounts')}</dt><dd>${num2(all.discount_total)}</dd>
      <dt>${t('tax')}</dt><dd>${num2(all.tax)}</dd>
      <dt><b>${t('total')}</b></dt><dd><b data-testid="cart-total">${egp(all.total)}</b></dd>
    </dl>
    ${ui.tableId && lines.length ? `<p class="muted">${t('select_lines')}</p>` : ''}
    <button class="primary big" data-act="openPay" data-testid="pay-open" ${lines.length ? '' : 'disabled'}>${t('pay')} ${egp(payPreview())}</button>
    ${ui.payOpen && lines.length ? payHtml() : ''}
    ${tab ? '' : ''}`;
}

function payPreview() {
  const lines = payLines();
  return priceOf(lines, ui.invDisc).total;
}

function lineHtml(l, pl) {
  const sel = ui.tableId ? `<input type="checkbox" data-change="sel" data-id="${esc(l.id)}" ${ui.selected.has(l.id) ? 'checked' : ''} aria-label="${t('pay_selected')}">` : '';
  return `<li class="line" data-testid="line">${sel}
    <div class="ln"><b>${esc(itemName(l))}</b> <span class="muted">${egp(pl.unit_price)}</span>${l.mods?.length ? `<div class="muted small">${esc(modsNames(l.mods))}</div>` : ''}${isCafe() && l.sent_ticket_id ? ` <span class="chip" data-testid="line-sent">${t('sent_kitchen')}</span>` : ''}</div>
    <span class="lt">${egp(pl.total)}</span>
    <div class="lctl">
      <div class="qtyc"><button data-act="qty" data-id="${esc(l.id)}" data-d="-1" aria-label="-">-</button><span data-testid="line-qty">${l.qty}</span><button data-act="qty" data-id="${esc(l.id)}" data-d="1" aria-label="+">+</button></div>
      <input class="disc" type="number" min="0" max="100" step="1" placeholder="%" value="${l.discount ? l.discount.value / 100 : ''}" data-change="lineDisc" data-id="${esc(l.id)}" aria-label="${t('line_disc')}">
      <button class="link" data-act="removeLine" data-id="${esc(l.id)}">${t('remove')}</button>
    </div></li>`;
}

function computeSettle(total) {
  const cashIn = parseMoney(ui.cashIn);
  if (ui.payMethod === 'card') return settle({ total, cardAmount: total, cashTendered: 0 });
  if (ui.payMethod === 'cash') return settle({ total, cardAmount: 0, cashTendered: cashIn === null ? total : cashIn });
  const card = parseMoney(ui.cardIn);
  if (card === null) throw new PosError('bad_amount');
  return settle({ total, cardAmount: card, cashTendered: cashIn === null ? total - card : cashIn });
}

function changeText() {
  try {
    return egp(computeSettle(ui.payTotal).change);
  } catch {
    return '-';
  }
}

function payHtml() {
  const pricedPay = priceOf(payLines(), ui.invDisc);
  ui.payTotal = pricedPay.total;
  return `<div class="pay" data-testid="pay-panel">
    <div class="methods">
      ${['cash', 'card', 'split'].map((m) => `<button data-act="payMethod" data-m="${m}" class="${ui.payMethod === m ? 'on' : ''}" data-testid="method-${m}">${t(m === 'cash' ? 'pay_cash' : m === 'card' ? 'pay_card' : 'pay_split')}</button>`).join('')}
    </div>
    ${ui.payMethod !== 'card' ? `<label>${t('received')}<input data-input="payCalc" name="cash" inputmode="decimal" value="${esc(ui.cashIn)}" data-testid="cash-in"></label>` : ''}
    ${ui.payMethod === 'split' ? `<label>${t('card_amt')}<input data-input="payCalc" name="card" inputmode="decimal" value="${esc(ui.cardIn)}" data-testid="card-in"></label>` : ''}
    <p>${t('change')}: <b id="change-out" data-testid="change-out">${changeText()}</b></p>
    <label>${t('split_equal')}<input type="number" min="1" max="50" value="1" data-input="splitN" aria-label="${t('split_equal')}"> ${t('people')}</label>
    <p id="split-out" class="muted">${splitOut(1)}</p>
    <div class="row"><button class="primary" data-act="confirmPay" data-testid="confirm-pay">${t('confirm_pay')}</button>
    <button data-act="closePay">${t('cancel')}</button></div>
  </div>`;
}

function splitOut(n) {
  const k = Number(n);
  if (!Number.isInteger(k) || k < 2) return '';
  return splitEqually(ui.payTotal, k).map(num2).join(' + ');
}

// mods: null means "not chosen yet". In café mode a product with options opens the picker first.
function addItem(pid, mods = null) {
  const p = S.get('products', pid);
  if (!p) return;
  if (mods === null && isCafe() && (p.options || []).length) {
    ui.pick = pid;
    ui.pickMods = [];
    return render();
  }
  const chosen = mods || [];
  let unit;
  try {
    unit = unitPriceWith(p.price, chosen);
  } catch (e) {
    ui.flash = errKey(e);
    return render();
  }
  const lines = currentLines();
  const same = lines.find((l) => l.product_id === pid && !l.discount && !l.sent_ticket_id && modKey(l.mods) === modKey(chosen));
  if (same) return changeQty(same.id, 1);
  const base = {
    product_id: pid, name_ar: p.name_ar || '', name_en: p.name_en || '', unit_price: unit, qty: 1,
    tax_rate: p.tax_rate || 0, discount: null, mods: chosen.map(slimMod),
  };
  if (!ui.tableId) {
    ui.cart.push({ ...base, id: crypto.randomUUID() });
    render();
    return;
  }
  (async () => {
    let tab = currentTab();
    if (!tab) {
      tab = S.make('tabs', { table_id: ui.tableId, waiter_id: me().id, status: 'open', opened_at: Date.now() });
      await S.save(tab);
    }
    await S.save(S.make('tab_lines', { ...base, tab_id: tab.id, paid: 0 }));
    render();
  })();
}

// ---------- barcode: scanner box (USB scanners type the code and press Enter) and the camera ----------
let camStream = null;
let camTimer = null;

// One code from the scanner box or the camera: add the product, or say why not.
function scanCode(raw) {
  ui.scanFocus = true;
  let code;
  try {
    code = normalizeCode(raw);
  } catch (e) {
    ui.flash = errKey(e);
    return render();
  }
  if (!code) return render();
  const p = findByBarcode(S.all('products'), code);
  if (!p) {
    ui.flash = 'scan_not_found';
    return render();
  }
  if (p.active === 0) {
    ui.flash = 'scan_inactive';
    return render();
  }
  ui.q = '';
  addItem(p.id);
}

function cameraHtml() {
  return `<div class="card stack camera" data-testid="camera-panel">
    ${ui.camNote ? '' : '<video data-testid="camera-video" playsinline muted autoplay></video>'}
    <p class="muted" data-testid="camera-status">${t(ui.camNote || 'camera_help')}</p>
    <div class="row"><button data-act="cameraStop" data-testid="camera-stop">${t('close')}</button></div>
  </div>`;
}

// Opens the camera panel. Without the barcode reader or a camera it says so instead of starting.
function cameraStart() {
  const support = cameraSupport({ BarcodeDetector: window.BarcodeDetector, mediaDevices: navigator.mediaDevices });
  ui.camera = true;
  ui.camNote = support === 'ok' ? null : support === 'no_detector' ? 'camera_unsupported' : 'camera_no_camera';
  render();
  if (support === 'ok') openCamera();
}

async function openCamera() {
  try {
    camStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
  } catch (e) {
    camStream = null;
    ui.camNote = 'camera_denied';
    return render();
  }
  let detector;
  try {
    detector = new window.BarcodeDetector({ formats: CAMERA_FORMATS });
  } catch (e) {
    detector = new window.BarcodeDetector();
  }
  ui.camNote = null;
  render();
  const tick = async () => {
    if (!camStream || !document.querySelector('[data-testid="camera-video"]')) return;
    try {
      const found = await detector.detect(document.querySelector('[data-testid="camera-video"]'));
      const code = found.find((f) => f.rawValue)?.rawValue;
      if (code) {
        stopCamera(true);
        return scanCode(code);
      }
    } catch (e) {
      // A frame that cannot be read is skipped; the next frame is tried.
    }
    camTimer = setTimeout(tick, 250);
  };
  camTimer = setTimeout(tick, 250);
}

function stopCamera(silent = false) {
  clearTimeout(camTimer);
  camTimer = null;
  if (camStream) camStream.getTracks().forEach((track) => track.stop());
  camStream = null;
  ui.camera = false;
  ui.camNote = null;
  if (!silent) render();
}

// After every redraw the stream goes back on the new video element. If the panel is gone, the camera stops.
function attachCamera() {
  const video = document.querySelector('[data-testid="camera-video"]');
  if (!camStream) return;
  if (!video) return stopCamera(true);
  if (video.srcObject !== camStream) {
    video.srcObject = camStream;
    video.play?.().catch(() => {});
  }
}

// ---------- café: options, kitchen tickets, order status ----------

function pickHtml() {
  const p = S.get('products', ui.pick);
  if (!p) return '';
  const mods = (p.options || []).map((id) => S.get('modifiers', id)).filter((m) => m && !m.deleted);
  let price = p.price;
  try {
    price = unitPriceWith(p.price, ui.pickMods.map((id) => S.get('modifiers', id)).filter(Boolean));
  } catch { /* shows the base price */ }
  return `<div class="pick card stack" data-testid="pick-panel">
    <h3>${esc(itemName(p))} · <span data-testid="pick-price">${egp(price)}</span></h3>
    <p class="muted">${t('options_help')}</p>
    ${GROUPS.filter((g) => mods.some((m) => groupOf(m) === g)).map((g) => `<fieldset><legend>${t('mod_' + g)}</legend>
      ${mods.filter((m) => groupOf(m) === g).map((m) => `<label class="opt"><input type="checkbox" data-change="pickMod" data-id="${esc(m.id)}" ${ui.pickMods.includes(m.id) ? 'checked' : ''} data-testid="opt-${esc(m.name_en || m.id)}"> ${esc(itemName(m))} <span class="muted">${deltaText(m.price_delta)}</span></label>`).join('')}
    </fieldset>`).join('')}
    <div class="row"><button class="primary" data-act="confirmPick" data-testid="confirm-pick">${t('add_with_options')}</button>
    <button data-act="cancelPick">${t('cancel')}</button></div>
  </div>`;
}

// Ticking an option. A single-choice group (size, sugar) keeps only the last pick.
function pickMod(el) {
  const m = S.get('modifiers', el.dataset.id);
  if (!m) return;
  let list = ui.pickMods.filter((id) => id !== m.id);
  if (el.checked) {
    if (GROUP_KIND[groupOf(m)] === 'single') {
      list = list.filter((id) => {
        const o = S.get('modifiers', id);
        return !o || groupOf(o) !== groupOf(m);
      });
    }
    list.push(m.id);
  }
  ui.pickMods = list;
  render();
}

function confirmPick() {
  const p = S.get('products', ui.pick);
  if (!p) {
    ui.pick = null;
    return render();
  }
  const chosen = ui.pickMods.map((id) => S.get('modifiers', id)).filter(Boolean);
  try {
    checkModifiers(chosen, p.options || []);
  } catch (e) {
    ui.flash = errKey(e);
    return render();
  }
  ui.pick = null;
  ui.pickMods = [];
  addItem(p.id, chosen);
}

function cancelPick() {
  ui.pick = null;
  ui.pickMods = [];
  render();
}

function kitchenBarHtml(lines) {
  const pending = unsentLines(lines).length;
  const ids = new Set(lines.map((l) => l.id));
  const tickets = S.all('kitchen_tickets').filter((tk) => tk.items.some((i) => ids.has(i.line_id)));
  const st = orderStatus(tickets);
  return `<div class="kbar" data-testid="kitchen-bar">
    <span>${t('order_status')}: <b data-testid="order-status">${st ? t('st_' + st) : t('not_sent')}</b></span>
    ${pending ? `<button data-act="sendKitchen" data-testid="send-kitchen">${t('send_kitchen')} (${pending})</button>` : ''}
  </div>`;
}

// Ticket numbers count up per business day on this till.
function nextTicketNo() {
  const day = today();
  return 1 + S.all('kitchen_tickets').filter((x) => x.business_date === day).reduce((m, x) => Math.max(m, x.ticket_no || 0), 0);
}

// Sends the lines that are not on a ticket yet. Each line keeps the id of its ticket.
async function sendKitchen() {
  const pending = unsentLines(currentLines());
  if (!pending.length) {
    ui.flash = 'nothing_new';
    return render();
  }
  try {
    const tab = currentTab();
    const ticket = buildTicket({
      lines: pending, label: ui.tableId ? tableName(ui.tableId) : t('counter'), table_id: ui.tableId || null,
      tab_id: tab?.id || null, staff_name: me().name, ticket_no: nextTicketNo(), now: Date.now(),
    });
    const rec = S.make('kitchen_tickets', { ...ticket, business_date: today() });
    await S.save(rec);
    for (const l of pending) {
      if (ui.tableId) await S.save(S.edit(l, { sent_ticket_id: rec.id }));
      else l.sent_ticket_id = rec.id;
    }
    ui.flash = 'sent_kitchen';
  } catch (e) {
    ui.flash = errKey(e);
  }
  render();
}

const NEXT_LABEL = { preparing: 'start_ticket', ready: 'mark_ready', served: 'mark_served' };

function kitchenView() {
  const day = today();
  const tickets = S.all('kitchen_tickets').filter((x) => x.business_date === day).sort((a, b) => a.created_at - b.created_at);
  return `<section class="kitchen"><h2>${t('kitchen')}</h2>
    ${tickets.length ? `<p class="muted">${t('kitchen_help')}</p>
    <div class="kcols">${TICKET_STATES.map((st) => `<div class="kcol" data-testid="kcol-${st}">
      <h3>${t('st_' + st)}</h3>
      ${tickets.filter((x) => x.status === st).map(ticketCard).join('') || '<p class="muted">-</p>'}
    </div>`).join('')}</div>` : `<p class="muted">${t('kitchen_empty')}</p>`}</section>`;
}

function ticketCard(tk) {
  const next = tk.status === 'served' ? null : nextTicketStatus(tk.status);
  return `<article class="kticket ${ui.printId === tk.id ? 'print-target' : ''}" data-testid="kitchen-ticket">
    <header><b>#${tk.ticket_no} ${esc(tk.label)}</b> <span class="muted">${timeOf(tk.created_at)}</span></header>
    <ul>${tk.items.map((i) => `<li><b>${i.qty} x</b> ${esc(itemName(i))}${i.mods?.length ? ` <span class="muted">(${esc(modsNames(i.mods))})</span>` : ''}</li>`).join('')}</ul>
    <div class="row noprint">${next ? `<button class="primary" data-act="advanceTicket" data-id="${esc(tk.id)}" data-testid="advance-ticket">${t(NEXT_LABEL[next])}</button>` : ''}
    <button data-act="printTicket" data-id="${esc(tk.id)}" data-testid="print-ticket">${t('print_ticket')}</button></div>
  </article>`;
}

async function advanceTicket(id) {
  const tk = S.get('kitchen_tickets', id);
  if (!tk) return render();
  try {
    await S.save(S.edit(tk, { status: nextTicketStatus(tk.status) }));
  } catch (e) {
    ui.flash = errKey(e);
  }
  render();
}

// Prints one ticket on its own: every other part of the page is hidden during the print dialog.
function printTicket(id) {
  ui.printId = id;
  document.body.classList.add('print-ticket');
  render();
  try {
    window.print();
  } finally {
    document.body.classList.remove('print-ticket');
    ui.printId = null;
    render();
  }
}

function findLine(id) {
  return currentLines().find((l) => l.id === id) || null;
}

async function changeQty(id, d) {
  const l = findLine(id);
  if (!l) return;
  const q = l.qty + d;
  if (q < 1) return removeLine(id);
  if (q > 999) return;
  if (!ui.tableId) l.qty = q;
  else await S.save(S.edit(l, { qty: q }));
  render();
}

async function removeLine(id) {
  const l = findLine(id);
  ui.selected.delete(id);
  if (!l) return render();
  if (!ui.tableId) ui.cart = ui.cart.filter((x) => x.id !== id);
  else await S.save(S.edit(l, { deleted: 1 }));
  render();
}

async function setLineDisc(id, value) {
  const l = findLine(id);
  if (!l) return;
  const raw = String(value ?? '').trim();
  let discount = null;
  if (raw !== '') {
    const pct = Number(raw);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      ui.flash = 'err_money';
      return render();
    }
    discount = { type: 'pct', value: Math.round(pct * 100) };
  }
  if (!ui.tableId) l.discount = discount;
  else await S.save(S.edit(l, { discount }));
  render();
}

async function doPay() {
  const lines = payLines();
  if (!lines.length) return;
  const pricedAll = priceOf(lines, ui.invDisc);
  let s;
  try {
    s = computeSettle(pricedAll.total);
  } catch (e) {
    ui.flash = errKey(e);
    return render();
  }
  const payments = [];
  if (s.cash_applied > 0) payments.push({ method: 'cash', amount: s.cash_applied });
  if (s.card_applied > 0) payments.push({ method: 'card', amount: s.card_applied });
  const at = Date.now();
  const number = S.nextInvoiceNumber();
  const inv = S.make('invoices', {
    ...pricedAll, number, device_code: S.deviceCode(), created_at: at, business_date: businessDate(at),
    staff_id: me().id, staff_name: me().name, table_id: ui.tableId || null, status: 'paid', payments,
    cash_received: s.cash_applied + s.change, change: s.change,
  });
  await S.save(inv);
  const tab = currentTab();
  if (ui.tableId && tab) {
    for (const l of lines) await S.save(S.edit(l, { paid: 1, paid_invoice_id: inv.id }));
    const remaining = S.all('tab_lines').filter((l) => l.tab_id === tab.id && !l.paid);
    if (!remaining.length) {
      await S.save(S.edit(tab, { status: 'paid', closed_at: at }));
      ui.tableId = null;
    }
  } else {
    ui.cart = [];
  }
  ui.selected.clear();
  ui.invDisc = null;
  ui.payOpen = false;
  ui.cashIn = '';
  ui.cardIn = '';
  ui.receipt = inv.id;
  ui.screen = 'receipt';
  render();
}

// Table actions use the core rules (table busy, same table, closed tab).
async function moveTable() {
  const tab = currentTab();
  const to = document.querySelector('[data-testid="move-select"]')?.value;
  if (!tab || !to) return flashAndRender('no_free_table');
  try {
    const next = transferTab(tab, to, { tables: S.all('tables'), tabs: S.all('tabs'), now: S.stamp() });
    await S.save(S.withDevice(next));
    ui.tableId = to;
    ui.flash = 'saved';
  } catch (e) {
    ui.flash = errKey(e);
  }
  render();
}

async function giveWaiter() {
  const tab = currentTab();
  const staffId = document.querySelector('[data-testid="waiter-select"]')?.value;
  if (!tab) return;
  try {
    await S.save(S.withDevice(transferWaiter(tab, staffId, { now: S.stamp() })));
    ui.flash = 'saved';
  } catch (e) {
    ui.flash = errKey(e);
  }
  render();
}

async function mergeTab() {
  const target = currentTab();
  const sourceId = document.querySelector('[data-testid="merge-select"]')?.value;
  const source = S.get('tabs', sourceId);
  if (!target || !source) return flashAndRender('err_transfer');
  try {
    const res = mergeTabs(target, source, S.all('tab_lines'), { now: S.stamp() });
    for (const l of res.moved_lines) await S.save(S.withDevice(l));
    await S.save(S.withDevice(res.source));
    ui.flash = 'saved';
  } catch (e) {
    ui.flash = errKey(e);
  }
  render();
}

function flashAndRender(key) {
  ui.flash = key;
  render();
}

// ---------- tables ----------

function tablesView() {
  const tables = S.all('tables').sort(byName);
  const byT = openTabsByTable(S.all('tabs'));
  if (!tables.length) return `<p class="muted">${t('no_products')}</p>`;
  return `<div class="grid tables">${tables.map((tb) => {
    const tabs = byT.get(tb.id) || [];
    const st = tabs.length === 0 ? 'free' : tabs.length > 1 ? 'conflict' : 'busy';
    return `<button class="tile table ${st}" data-act="pickTableTile" data-id="${esc(tb.id)}" data-testid="table-tile">
      <b>${esc(tb.name)}</b><span>${t(st)}</span><span>${tabs.length ? egp(tabTotal(tabs[0])) : ''}</span></button>`;
  }).join('')}</div>`;
}

// ---------- invoices ----------

function invoicesView() {
  return `<section>
    <div class="bar">
      <input type="search" data-input="invQ" data-testid="inv-search" placeholder="${t('search_inv')}" value="${esc(ui.invQ)}">
      <select data-change="invStatus" aria-label="${t('status')}">${[['all', 'all_status'], ['paid', 'st_paid'], ['voided', 'st_voided']]
        .map(([v, k]) => `<option value="${v}" ${ui.invStatus === v ? 'selected' : ''}>${t(k)}</option>`).join('')}</select>
      <input type="date" data-change="invFrom" value="${esc(ui.invFrom)}" aria-label="${t('from')}">
      <input type="date" data-change="invTo" value="${esc(ui.invTo)}" aria-label="${t('to')}">
    </div>
    <div id="inv-list">${invList()}</div></section>`;
}

function invList() {
  const q = ui.invQ.trim().toLowerCase();
  const rows = S.all('invoices')
    .filter((i) => ui.invStatus === 'all' || i.status === ui.invStatus)
    .filter((i) => !ui.invFrom || i.business_date >= ui.invFrom)
    .filter((i) => !ui.invTo || i.business_date <= ui.invTo)
    .filter((i) => !q || i.number.toLowerCase().includes(q) || i.lines.some((l) => `${l.name_en} ${l.name_ar}`.toLowerCase().includes(q)))
    .sort((a, b) => b.created_at - a.created_at)
    .slice(0, 200);
  if (!rows.length) return `<p class="muted">${t('no_invoices')}</p>`;
  const refunded = new Set(S.all('refunds').map((r) => r.invoice_id));
  return `<table class="rows" data-testid="inv-rows"><thead><tr><th>${t('number')}</th><th>${t('date')}</th><th>${t('total')}</th><th>${t('status')}</th></tr></thead><tbody>
    ${rows.map((i) => `<tr><td><button class="link" data-act="openInv" data-id="${esc(i.id)}" data-testid="inv-number">${esc(i.number)}</button></td>
      <td>${timeOf(i.created_at)}</td><td>${egp(i.total)}</td>
      <td>${i.status === 'voided' ? t('st_voided') : t('st_paid')}${refunded.has(i.id) ? ` · ${t('refunded')}` : ''}</td></tr>`).join('')}
    </tbody></table>`;
}

function invDetail() {
  const inv = S.get('invoices', ui.openInvoice);
  if (!inv) return `<p>${t('no_invoices')}</p>`;
  const refunds = S.all('refunds').filter((r) => r.invoice_id === inv.id);
  const done = refundedByLine(refunds);
  return `<section class="card" data-testid="inv-detail">
    <div class="row"><button data-act="closeInv">${t('close')}</button><button data-act="receiptOf" data-id="${esc(inv.id)}">${t('receipt')}</button></div>
    <h3>${t('number')}: ${esc(inv.number)} · ${egp(inv.total)} · ${inv.status === 'voided' ? t('st_voided') : t('st_paid')}</h3>
    <form data-form="refund" class="stack" data-testid="refund-form">
      <table class="rows"><thead><tr><th>${t('name')}</th><th>${t('qty')}</th><th>${t('refund_qty')}</th></tr></thead><tbody>
      ${inv.lines.map((l) => {
        const left = l.qty - (done.find((d) => d.index === l.index)?.qty || 0);
        return `<tr><td>${esc(itemName(l))}</td><td>${left}/${l.qty}</td><td><input type="number" min="0" max="${left}" value="0" name="q-${l.index}" ${left ? '' : 'disabled'}></td></tr>`;
      }).join('')}
      </tbody></table>
      <label>${t('reason')}<input name="reason" required maxlength="200"></label>
      <button class="primary" ${inv.status !== 'paid' ? 'disabled' : ''}>${t('refund')}</button>
    </form>
    <form data-form="void" class="stack" data-testid="void-form">
      <label>${t('reason')}<input name="reason" required maxlength="200"></label>
      <button ${inv.status !== 'paid' ? 'disabled' : ''}>${t('void_btn')}</button>
    </form>
    <ul>${refunds.map((r) => `<li>${t('refunded')}: ${egp(r.amount)} · ${timeOf(r.created_at)} · ${esc(r.reason || '')}</li>`).join('')}</ul>
  </section>`;
}

async function submitRefund(form) {
  const inv = S.get('invoices', ui.openInvoice);
  if (!inv) return;
  const reason = form.elements.reason.value.trim();
  if (!reason) {
    ui.flash = 'reason_req';
    return render();
  }
  const requested = [];
  for (const l of inv.lines) {
    const q = Number(form.elements[`q-${l.index}`]?.value || 0);
    if (Number.isInteger(q) && q > 0) requested.push({ index: l.index, qty: q });
  }
  const refunds = S.all('refunds').filter((r) => r.invoice_id === inv.id);
  try {
    const quote = refundQuote(inv.lines, refundedByLine(refunds), requested);
    const now = Date.now();
    const rf = S.make('refunds', {
      invoice_id: inv.id, created_at: now, business_date: businessDate(now), staff_id: me().id, reason,
      method: inv.payments[0]?.method === 'card' ? 'card' : 'cash', amount: quote.amount,
      items: quote.items.map((it) => {
        const line = inv.lines.find((x) => x.index === it.index);
        return { index: it.index, product_id: line.product_id, name_ar: line.name_ar, name_en: line.name_en, qty: it.qty, amount: it.amount };
      }),
    });
    await S.save(rf);
    ui.flash = 'refund_done';
  } catch (e) {
    ui.flash = errKey(e);
  }
  render();
}

async function submitVoid(form) {
  const inv = S.get('invoices', ui.openInvoice);
  if (!inv) return;
  const reason = form.elements.reason.value.trim();
  if (!reason) {
    ui.flash = 'reason_req';
    return render();
  }
  if (S.all('refunds').some((r) => r.invoice_id === inv.id)) {
    ui.flash = 'void_blocked';
    return render();
  }
  await S.save(S.edit(inv, { status: 'voided', void_reason: reason, voided_at: Date.now() }));
  ui.flash = 'void_done';
  render();
}

// Two layouts of the same invoice: the 80 mm slip (default) and the branded A4 invoice. Only the one
// on screen is printed, so the print button prints whichever layout is shown.
function receiptView() {
  const inv = S.get('invoices', ui.receipt);
  if (!inv) return `<p>${t('no_invoices')}</p>`;
  const style = ui.receiptStyle === 'invoice' ? 'invoice' : 'plain';
  const model = receiptModel(inv, shop(), currentLang(), t('app'));
  return `<section class="receipt-wrap">
    <div class="noprint row"><button data-act="go" data-k="sell">${t('close')}</button>
      <button data-act="receiptStyle" data-k="plain" class="${style === 'plain' ? 'primary' : ''}" data-testid="style-plain">${t('receipt_80')}</button>
      <button data-act="receiptStyle" data-k="invoice" class="${style === 'invoice' ? 'primary' : ''}" data-testid="style-invoice">${t('receipt_invoice')}</button>
      <button class="primary" data-act="print" data-testid="print">${t('print')}</button></div>
    ${receiptHtml(model, style)}
  </section>`;
}

// ---------- shift ----------

function shiftSummary(open) {
  let cashSales = 0;
  for (const inv of S.all('invoices')) {
    if (inv.status !== 'paid' || inv.created_at < open.opened_at) continue;
    for (const p of inv.payments) if (p.method === 'cash') cashSales += p.amount;
  }
  let cashRefunds = 0;
  for (const r of S.all('refunds')) {
    if (r.method === 'cash' && r.created_at >= open.opened_at) cashRefunds += r.amount;
  }
  return { expected: open.opening_cash + cashSales - cashRefunds };
}

function shiftView() {
  const open = S.all('shifts').find((s) => !s.closed_at);
  if (!open) {
    return `<section class="card"><h2>${t('open_shift')}</h2><form data-form="openShift" class="stack">
      <label>${t('opening_cash')}<input name="cash" inputmode="decimal" required></label>
      <button class="primary">${t('open_shift')}</button></form></section>`;
  }
  const s = shiftSummary(open);
  return `<section class="card" data-testid="shift-open"><h2>${t('shift_since')} ${timeOf(open.opened_at)}</h2>
    <dl class="totals"><dt>${t('opening_cash')}</dt><dd>${egp(open.opening_cash)}</dd>
    <dt>${t('expected')}</dt><dd>${egp(s.expected)}</dd></dl>
    <form data-form="closeShift" class="stack"><label>${t('counted')}<input name="counted" inputmode="decimal" required></label>
    <p class="muted">${t('confirm_count')}</p><button class="primary">${t('close_shift')}</button></form></section>`;
}

// ---------- reports ----------

function reportsView() {
  if (!isAdmin()) return `<p>${t('no_perm')}</p>`;
  return `<section>
    <div class="bar">
      <label>${t('from')}<input type="date" data-change="rFrom" value="${ui.reportFrom}"></label>
      <label>${t('to')}<input type="date" data-change="rTo" value="${ui.reportTo}"></label>
      <button data-act="showReport" data-testid="show-report">${t('show')}</button>
    </div><div id="report">${reportHtml()}</div></section>`;
}

// Report from this device's own records (same rules as before, see core/invoice.js summarize).
function showReport() {
  const from = ui.reportFrom;
  const to = ui.reportTo;
  ui.report = { ...summarize(S.all('invoices'), S.all('refunds'), { from, to }), src: 'device' };
  render();
}

function reportHtml() {
  const r = ui.report;
  if (!r) return '';
  const tot = r.totals || {};
  const nm = (x) => x.name_en || x.name_ar || x.name || x.product_id || '';
  return `<p class="muted">${t('src_device')}</p>
    <dl class="totals" data-testid="report-totals">
      <dt>${t('invoices_n')}</dt><dd>${tot.invoices || 0}</dd>
      <dt>${t('gross')}</dt><dd>${egp(tot.gross)}</dd>
      <dt>${t('refunds')}</dt><dd>${egp(tot.refunds)}</dd>
      <dt>${t('net')}</dt><dd>${egp(tot.net)}</dd>
      <dt>${t('tax')}</dt><dd>${egp(tot.tax)}</dd>
      <dt>${t('discounts')}</dt><dd>${egp(tot.discount)}</dd>
    </dl>
    <h3>${t('by_day')} <button class="link" data-act="csv" data-k="day">${t('csv')}</button></h3>
    <table class="rows" data-testid="report-day"><thead><tr><th>${t('date')}</th><th>${t('invoices_n')}</th><th>${t('gross')}</th><th>${t('refunds')}</th><th>${t('net')}</th></tr></thead><tbody>
    ${(r.byDay || []).map((d) => `<tr><td>${esc(d.day)}</td><td>${d.invoices}</td><td>${num2(d.gross)}</td><td>${num2(d.refunds)}</td><td>${num2(d.net)}</td></tr>`).join('')}</tbody></table>
    <h3>${t('by_item')} <button class="link" data-act="csv" data-k="item">${t('csv')}</button></h3>
    <table class="rows" data-testid="report-item"><thead><tr><th>${t('name')}</th><th>${t('qty')}</th><th>${t('total')}</th></tr></thead><tbody>
    ${(r.byItem || []).map((i) => `<tr><td>${esc(nm(i))}</td><td>${i.qty}</td><td>${num2(i.amount)}</td></tr>`).join('')}</tbody></table>
    <h3>${t('by_payment')} <button class="link" data-act="csv" data-k="pay">${t('csv')}</button></h3>
    <table class="rows" data-testid="report-pay"><thead><tr><th>${t('method')}</th><th>${t('sales')}</th><th>${t('refunds')}</th><th>${t('net')}</th></tr></thead><tbody>
    ${(r.byPayment || []).map((p) => `<tr><td>${t(p.method === 'cash' ? 'method_cash' : 'method_card')}</td><td>${num2(p.sales)}</td><td>${num2(p.refunds)}</td><td>${num2(p.net)}</td></tr>`).join('')}</tbody></table>`;
}

function downloadText(name, text) {
  downloadTextFile(name, `﻿${text}`, 'text/csv;charset=utf-8');
}

function downloadTextFile(name, text, type) {
  const blob = new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportCsv(kind) {
  const r = ui.report;
  if (!r) return;
  const m = (p) => num2(p);
  const nm = (x) => x.name_en || x.name_ar || x.name || x.product_id || '';
  if (kind === 'day') {
    downloadText(`day-${ui.reportFrom}-${ui.reportTo}.csv`, toCsv(['Day', 'Invoices', 'Gross', 'Refunds', 'Net'],
      (r.byDay || []).map((d) => [d.day, d.invoices, m(d.gross), m(d.refunds), m(d.net)])));
  } else if (kind === 'item') {
    downloadText(`items-${ui.reportFrom}-${ui.reportTo}.csv`, toCsv(['Item', 'Qty', 'Amount'],
      (r.byItem || []).map((i) => [nm(i), i.qty, m(i.amount)])));
  } else {
    downloadText(`payments-${ui.reportFrom}-${ui.reportTo}.csv`, toCsv(['Method', 'Sales', 'Refunds', 'Net'],
      (r.byPayment || []).map((p) => [p.method, m(p.sales), m(p.refunds), m(p.net)])));
  }
}

// ---------- admin ----------

const ADMIN_TABS = [['products', 'products'], ['categories', 'categories'], ['modifiers', 'modifiers'], ['tables_admin', 'tables_admin'], ['staff', 'staff'], ['settings', 'settings'], ['backups', 'backups']];

function adminView() {
  if (!isAdmin()) return `<p>${t('no_perm')}</p>`;
  // The options tab only exists in café mode. Retail screens stay as they were.
  const tabs = ADMIN_TABS.filter(([k]) => k !== 'modifiers' || isCafe());
  const bodies = { products: productsAdmin, categories: categoriesAdmin, modifiers: modifiersAdmin, tables_admin: tablesAdmin, staff: staffAdmin, settings: settingsAdmin, backups: backupsAdmin };
  const body = (bodies[ui.adminTab] || productsAdmin)();
  return `<section><nav class="subnav">${tabs.map(([k, l]) => `<button data-act="adminTab" data-k="${k}" class="${ui.adminTab === k ? 'on' : ''}">${t(l)}</button>`).join('')}</nav>${body}</section>`;
}

function modifiersAdmin() {
  const list = S.all('modifiers').sort((a, b) => itemName(a).localeCompare(itemName(b)));
  return `<div class="split">
    <form data-form="modifier" class="card stack" data-testid="modifier-form">
      <label>${t('name_en')}<input name="name_en" required></label>
      <label>${t('name_ar')}<input name="name_ar"></label>
      <label>${t('mod_group')}<select name="group">${GROUPS.map((g) => `<option value="${g}">${t('mod_' + g)}</option>`).join('')}</select></label>
      <label>${t('mod_delta')}<input name="delta" inputmode="decimal" value="0"></label>
      <button class="primary">${t('add_modifier')}</button>
    </form>
    <div class="card"><ul class="list">${list.map((m) => `<li>${esc(itemName(m))} · ${t('mod_' + groupOf(m))} · ${deltaText(m.price_delta) || '0'}
      <button class="link" data-act="delModifier" data-id="${esc(m.id)}" data-testid="del-modifier">${t('delete')}</button></li>`).join('')}</ul></div>
  </div>`;
}

function productsAdmin() {
  const p = ui.editProduct ? S.get('products', ui.editProduct) : null;
  return `<div class="split">
    <form data-form="product" class="card stack" data-testid="product-form">
      <label>${t('name_en')}<input name="name_en" required value="${esc(p?.name_en || '')}"></label>
      <label>${t('name_ar')}<input name="name_ar" value="${esc(p?.name_ar || '')}"></label>
      <label>${t('price')}<input name="price" inputmode="decimal" required value="${p ? num2(p.price) : ''}"></label>
      <label>${t('tax_pct')}<input name="tax" inputmode="decimal" value="${p ? (p.tax_rate || 0) / 100 : 14}"></label>
      <label>${t('barcode')}<input name="barcode" value="${esc(p?.barcode || '')}"></label>
      <label>${t('category')}<select name="category_id"><option value="">-</option>${S.all('categories').map((c) => `<option value="${esc(c.id)}" ${p?.category_id === c.id ? 'selected' : ''}>${esc(itemName(c))}</option>`).join('')}</select></label>
      ${isCafe() ? `<fieldset data-testid="options-fieldset"><legend>${t('options')}</legend>${S.all('modifiers').sort((a, b) => itemName(a).localeCompare(itemName(b))).map((m) =>
        `<label class="opt"><input type="checkbox" name="options" value="${esc(m.id)}" ${p?.options?.includes(m.id) ? 'checked' : ''}> ${esc(itemName(m))} <span class="muted">${deltaText(m.price_delta)}</span></label>`).join('') || `<span class="muted">${t('add_modifier')}</span>`}</fieldset>` : ''}
      <label><input type="checkbox" name="active" ${!p || p.active !== 0 ? 'checked' : ''}> ${t('active')}</label>
      <div class="row"><button class="primary">${t('save')}</button>${p ? `<button type="button" data-act="newProduct">${t('add')}</button>` : ''}</div>
    </form>
    <div class="card"><ul class="list">${S.all('products').sort((a, b) => itemName(a).localeCompare(itemName(b))).map((x) =>
      `<li><button class="link" data-act="editProduct" data-id="${esc(x.id)}">${esc(itemName(x))}</button> <span class="muted">${egp(x.price)}</span></li>`).join('')}</ul></div>
  </div>`;
}

function categoriesAdmin() {
  return `<div class="split">
    <form data-form="category" class="card stack">
      <label>${t('name_en')}<input name="name_en" required></label>
      <label>${t('name_ar')}<input name="name_ar"></label>
      <button class="primary">${t('add')}</button>
    </form>
    <div class="card"><ul class="list">${S.all('categories').map((c) => `<li>${esc(itemName(c))}</li>`).join('')}</ul></div></div>`;
}

function tablesAdmin() {
  return `<div class="split">
    <form data-form="table" class="card stack">
      <label>${t('name_en')}<input name="name" required></label>
      <button class="primary">${t('add')}</button>
    </form>
    <div class="card"><ul class="list">${S.all('tables').sort(byName).map((tb) => `<li>${esc(tb.name)}</li>`).join('')}</ul></div></div>`;
}

function staffAdmin() {
  const list = S.all('staff').sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const cur = list.find((s) => s.id === ui.editStaff);
  return `<div class="split">
    <form data-form="staff" class="card stack" data-testid="staff-form">
      <label>${t('staff')}<select name="id" data-change="staffPick"><option value="">+ ${t('add')}</option>${list.map((s) => `<option value="${esc(s.id)}" ${cur?.id === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
      <label>${t('name')}<input name="name" required value="${esc(cur?.name || '')}"></label>
      <label>${t('role')}<select name="role">${['admin', 'cashier', 'waiter'].map((r) => `<option value="${r}" ${cur?.role === r ? 'selected' : ''}>${t('role_' + r)}</option>`).join('')}</select></label>
      <label><input type="checkbox" name="active" ${!cur || cur.active ? 'checked' : ''}> ${t('active')}</label>
      <label>${cur ? t('reset_pin') : t('pin')}<input name="pin" type="password" inputmode="numeric" ${cur ? '' : 'required'} autocomplete="off"></label>
      <button class="primary">${t('save')}</button>
    </form>
    <div class="card"><ul class="list">${list.map((s) => `<li>${esc(s.name)} · ${t('role_' + s.role)} · ${s.active ? t('active') : t('off')}</li>`).join('')}</ul></div></div>`;
}

function settingsAdmin() {
  const s = shop();
  return `<form data-form="settings" class="card stack" data-testid="settings-form">
    <label>${t('name_en')}<input name="name_en" value="${esc(s.name_en || '')}"></label>
    <label>${t('name_ar')}<input name="name_ar" value="${esc(s.name_ar || '')}"></label>
    <label>${t('address')}<input name="address" value="${esc(s.address || '')}"></label>
    <label>${t('tax_no')}<input name="tax_no" value="${esc(s.tax_no || '')}"></label>
    <label><input type="checkbox" name="tax_incl" ${s.tax_inclusive !== false ? 'checked' : ''}> ${t('tax_incl')}</label>
    <label>${t('mode')}<select name="mode" data-testid="mode-select"><option value="retail" ${!isCafe() ? 'selected' : ''}>${t('mode_retail')}</option><option value="cafe" ${isCafe() ? 'selected' : ''}>${t('mode_cafe')}</option></select></label>
    <label><input type="checkbox" name="table_service" ${s.table_service !== false ? 'checked' : ''}> ${t('table_service')}</label>
    <button class="primary">${t('save')}</button></form>${printerCard()}`;
}

// ---------- printers ----------

const PRINT_MSG = {
  pair_cancel: 'printer_err_cancel', no_usb: 'printer_unsupported', no_bt: 'printer_unsupported',
  usb_not_paired: 'printer_err_pair_first', bt_not_connected: 'printer_err_pair_first',
  bridge_bad: 'printer_err_bridge', bridge_down: 'printer_err_bridge',
  printer_unreachable: 'printer_err_unreachable', no_direct: 'printer_need_direct', raster_failed: 'printer_err_raster',
};

function printerSettings() {
  return printerCfg(S.state.meta.printer);
}

function printerErrKey(e) {
  return (e instanceof PrintError && PRINT_MSG[e.code]) || 'printer_err_failed';
}

// Sends bytes to the chosen direct printer and shows the result. The system dialog cannot open the drawer.
async function runPrint(makeBytes, okKey) {
  const cfg = printerSettings();
  if (!drawerWorks(cfg.type)) {
    ui.flash = 'printer_need_direct';
    return render();
  }
  try {
    await sendRaw(await makeBytes(cfg), cfg);
    ui.flash = okKey;
  } catch (e) {
    ui.flash = printerErrKey(e);
  }
  render();
}

function printerCard() {
  const cfg = printerSettings();
  const sup = browserSupport({ usb: hasUsb(), bluetooth: hasBluetooth(), secure: window.isSecureContext });
  const types = [['system', 'printer_system'], ['usb', 'printer_usb'], ['bluetooth', 'printer_bt'], ['bridge', 'printer_bridge']];
  const blocked = (cfg.type === 'usb' && !sup.usb.ok) || (cfg.type === 'bluetooth' && !sup.bluetooth.ok);
  const paired = [cfg.usb?.name || (cfg.usb ? 'USB' : ''), cfg.bt?.name || (cfg.bt ? 'Bluetooth' : '')].filter(Boolean).map(esc).join(', ');
  return `<form data-form="printer" class="card stack" data-testid="printer-form">
    <h3>${t('printer_title')}</h3>
    <p class="muted" data-testid="printer-untested">${t('printer_untested')}</p>
    <label>${t('printer_type')}<select name="type" data-testid="printer-type">${types.map(([k, l]) => `<option value="${k}" ${cfg.type === k ? 'selected' : ''}>${t(l)}</option>`).join('')}</select></label>
    <label>${t('printer_bridge_addr')}<input name="bridge" value="${esc(cfg.bridge)}" data-testid="printer-bridge"></label>
    <label>${t('printer_paper')}<select name="paper" data-testid="printer-paper">${[[80, 'printer_paper_80'], [58, 'printer_paper_58']].map(([k, l]) => `<option value="${k}" ${cfg.paper === k ? 'selected' : ''}>${t(l)}</option>`).join('')}</select></label>
    <label>${t('printer_arabic')}<select name="arabic" data-testid="printer-arabic">${[['auto', 'printer_arabic_auto'], ['raster', 'printer_arabic_raster'], ['text', 'printer_arabic_text']].map(([k, l]) => `<option value="${k}" ${cfg.arabic === k ? 'selected' : ''}>${t(l)}</option>`).join('')}</select></label>
    <p class="muted">${t('printer_arabic_help')}</p>
    <label><input type="checkbox" name="drawer_on_receipt" ${cfg.drawerOnReceipt ? 'checked' : ''}> ${t('drawer_on_receipt')}</label>
    <p class="muted">${t('printer_help')}</p>
    ${blocked ? `<p class="flash" data-testid="printer-unsupported">${t('printer_unsupported')}</p>` : ''}
    ${paired ? `<p class="muted">${t('printer_paired')}: ${paired}</p>` : ''}
    <div class="row">
      <button class="primary">${t('save')}</button>
      <button type="button" data-act="printerPairUsb" data-testid="printer-pair-usb">${t('printer_pair_usb')}</button>
      <button type="button" data-act="printerPairBt" data-testid="printer-pair-bt">${t('printer_pair_bt')}</button>
      <button type="button" data-act="printerTest" data-testid="printer-test">${t('printer_test_page')}</button>
      <button type="button" data-act="drawerTest" data-testid="drawer-test">${t('drawer_test')}</button>
    </div>
    <p class="muted">${drawerWorks(cfg.type) ? t('drawer_note_ok') : t('drawer_note')}</p>
  </form>`;
}

function backupsAdmin() {
  return `<div class="card stack" data-testid="backups">
    <p class="muted">${t('backup_help')}</p>
    <div class="row"><button class="primary" data-act="backupNow" data-testid="backup-now">${t('backup_now')}</button></div>
    <form data-form="restore" class="stack" data-testid="restore-form">
      <label>${t('backup_file')}<input type="file" name="file" accept="application/json,.json" data-testid="restore-file"></label>
      <label>${t('restore_warn')}<input name="confirm" autocomplete="off" data-testid="restore-confirm"></label>
      <button>${t('restore')}</button></form></div>`;
}

// Saves every record on this device to a JSON file the owner keeps.
function downloadBackup() {
  const name = backupFileName(Date.now());
  downloadTextFile(name, S.exportBackup(), 'application/json;charset=utf-8');
  ui.flash = 'backup_done';
}

// ---------- forms ----------

async function handleForm(form) {
  const kind = form.dataset.form;
  const f = form.elements;
  try {
    if (kind === 'setup') {
      if (f.pin.value !== f.pin2.value) {
        ui.flash = 'pin_mismatch';
        return render();
      }
      await S.setup(f.name.value.trim(), f.pin.value);
      ui.setupNeeded = false;
      await loadLogin();
      ui.flash = 'saved';
      return render();
    }
    if (kind === 'invDisc') {
      const raw = f.value.value.trim();
      if (raw === '') ui.invDisc = null;
      else {
        const cents = parseMoney(raw);
        if (cents === null || (f.type.value === 'pct' && cents > 10000)) {
          ui.flash = 'err_money';
          return render();
        }
        ui.invDisc = { type: f.type.value, value: cents };
      }
      return render();
    }
    if (kind === 'product') {
      const price = parseMoney(f.price.value);
      const tax = Number(f.tax.value || 0);
      if (!f.name_en.value.trim() || price === null || !Number.isFinite(tax) || tax < 0 || tax > 100) {
        ui.flash = 'err_money';
        return render();
      }
      const barcode = normalizeCode(f.barcode.value);
      if (barcodeTaken(S.all('products'), barcode, ui.editProduct)) {
        ui.flash = 'barcode_taken';
        return render();
      }
      const fields = {
        name_en: f.name_en.value.trim(), name_ar: f.name_ar.value.trim(), price,
        tax_rate: Math.round(tax * 100), barcode, category_id: f.category_id.value || null,
        active: f.active.checked ? 1 : 0,
      };
      // The options list only shows in café mode; keep the saved options when it is hidden.
      const cur = ui.editProduct ? S.get('products', ui.editProduct) : null;
      if (form.querySelector('input[name="options"]')) {
        fields.options = Array.from(form.querySelectorAll('input[name="options"]:checked')).map((x) => x.value);
      } else {
        fields.options = cur?.options || [];
      }
      await S.save(cur ? S.edit(cur, fields) : S.make('products', fields));
      ui.editProduct = null;
      ui.flash = 'saved';
      return render();
    }
    if (kind === 'category') {
      await S.save(S.make('categories', { name_en: f.name_en.value.trim(), name_ar: f.name_ar.value.trim() }));
      ui.flash = 'saved';
      return render();
    }
    if (kind === 'table') {
      await S.save(S.make('tables', { name: f.name.value.trim(), sort: S.all('tables').length + 1 }));
      ui.flash = 'saved';
      return render();
    }
    if (kind === 'staff') {
      await S.saveStaff(f.id.value || null, { name: f.name.value, role: f.role.value, active: f.active.checked, pin: f.pin.value });
      await loadLogin();
      ui.editStaff = '';
      ui.flash = 'saved';
      return render();
    }
    if (kind === 'printer') {
      const type = ['system', 'usb', 'bluetooth', 'bridge'].includes(f.type.value) ? f.type.value : 'system';
      if (type === 'bridge' && !normalizeBridge(f.bridge.value)) {
        ui.flash = 'printer_bad_bridge';
        return render();
      }
      const cur = printerSettings();
      const arabic = ARABIC_MODES.includes(f.arabic.value) ? f.arabic.value : 'auto';
      await S.setMeta('printer', printerCfg({ ...cur, type, bridge: f.bridge.value, drawerOnReceipt: f.drawer_on_receipt.checked, paper: f.paper.value, arabic }));
      ui.flash = 'printer_saved';
      return render();
    }
    if (kind === 'settings') {
      const cur = S.get('settings', 'shop');
      const fields = {
        name_en: f.name_en.value.trim(), name_ar: f.name_ar.value.trim(), tax_inclusive: f.tax_incl.checked,
        address: f.address.value.trim().slice(0, 200), tax_no: f.tax_no.value.trim().slice(0, 40),
        mode: f.mode.value === 'cafe' ? 'cafe' : 'retail', table_service: f.table_service.checked,
      };
      await S.save(cur ? S.edit(cur, fields) : S.make('settings', { ...fields, id: 'shop' }));
      if (!tablesOn(fields)) ui.tableId = null;
      ui.flash = 'saved';
      return render();
    }
    if (kind === 'modifier') {
      const delta = Number(String(f.delta.value).trim().replace(',', '.') || 0);
      if (!f.name_en.value.trim() || !Number.isFinite(delta) || Math.abs(delta) > 10000 || !GROUPS.includes(f.group.value)) {
        ui.flash = 'err_money';
        return render();
      }
      await S.save(S.make('modifiers', {
        name_en: f.name_en.value.trim(), name_ar: f.name_ar.value.trim(), group: f.group.value, price_delta: Math.round(delta * 100),
      }));
      ui.flash = 'saved';
      return render();
    }
    if (kind === 'openShift') {
      const cash = parseMoney(f.cash.value);
      if (cash === null) {
        ui.flash = 'err_money';
        return render();
      }
      await S.save(S.make('shifts', { opened_at: Date.now(), opening_cash: cash, staff_id: me().id, closed_at: null, counted: null, expected: null, difference: null }));
      return render();
    }
    if (kind === 'closeShift') {
      const open = S.all('shifts').find((s) => !s.closed_at);
      const counted = parseMoney(f.counted.value);
      if (!open || counted === null) {
        ui.flash = 'err_money';
        return render();
      }
      const expected = shiftSummary(open).expected;
      await S.save(S.edit(open, { closed_at: Date.now(), counted, expected, difference: counted - expected }));
      ui.flash = 'shift_done';
      return render();
    }
    if (kind === 'refund') return submitRefund(form);
    if (kind === 'void') return submitVoid(form);
    if (kind === 'restore') {
      if (f.confirm.value !== 'RESTORE') {
        ui.flash = 'restore_warn';
        return render();
      }
      const file = f.file.files && f.file.files[0];
      if (!file) {
        ui.flash = 'choose_file';
        return render();
      }
      await S.importBackup(await file.text());
      ui.setupNeeded = S.setupNeeded();
      ui.loginStaff = null;
      ui.pin = '';
      await loadLogin();
      ui.flash = 'restored';
      return render();
    }
  } catch (e) {
    ui.flash = errKey(e);
    render();
  }
}

// ---------- events ----------

const actions = {
  lang() {
    setLang(currentLang() === 'ar' ? 'en' : 'ar');
    render();
  },
  logout() {
    S.logout();
  },
  cameraStart() {
    cameraStart();
  },
  cameraStop() {
    stopCamera();
  },
  go(el) {
    ui.screen = el.dataset.k;
    ui.payOpen = false;
    ui.openInvoice = null;
    if (ui.screen === 'invoices') ui.openInvoice = null;
    render();
  },
  pickStaff(el) {
    const s = ui.staffList.find((x) => x.id === el.dataset.id);
    ui.loginStaff = el.dataset.id;
    ui.staffName = s ? s.name : '';
    ui.pin = '';
    render();
  },
  pinKey(el) {
    if (ui.pin.length < 8) ui.pin += el.dataset.k;
    render();
  },
  pinClear() {
    ui.pin = '';
    render();
  },
  pinBack() {
    ui.loginStaff = null;
    ui.pin = '';
    render();
  },
  pinOk() {
    if (!/^\d{4,8}$/.test(ui.pin)) {
      ui.flash = 'bad_pin';
      return render();
    }
    doLogin();
  },
  async retryLogin() {
    await loadLogin();
    render();
  },
  cat(el) {
    ui.cat = el.dataset.id;
    render();
  },
  addItem(el) {
    addItem(el.dataset.id);
  },
  qty(el) {
    changeQty(el.dataset.id, Number(el.dataset.d));
  },
  removeLine(el) {
    removeLine(el.dataset.id);
  },
  openPay() {
    ui.payOpen = true;
    ui.payMethod = 'cash';
    ui.cashIn = '';
    ui.cardIn = '';
    render();
  },
  closePay() {
    ui.payOpen = false;
    render();
  },
  payMethod(el) {
    ui.payMethod = el.dataset.m;
    render();
  },
  confirmPay() {
    doPay();
  },
  async print() {
    const inv = S.get('invoices', ui.receipt);
    const cfg = printerSettings();
    // A direct printer gets the 80 mm slip; the A4 invoice and the system dialog use the browser print.
    if (inv && drawerWorks(cfg.type) && ui.receiptStyle !== 'invoice') {
      await runPrint((c) => slipFor(receiptSteps(inv, shop(), { drawer: c.drawerOnReceipt, cols: paperCols(c.paper) }), c), 'printer_print_ok');
      return;
    }
    window.print();
  },
  async printerPairUsb() {
    try {
      const usb = await pairUsb();
      await S.setMeta('printer', printerCfg({ ...printerSettings(), type: 'usb', usb }));
      ui.flash = 'printer_saved';
    } catch (e) {
      ui.flash = printerErrKey(e);
    }
    render();
  },
  async printerPairBt() {
    try {
      const bt = await pairBluetooth();
      await S.setMeta('printer', printerCfg({ ...printerSettings(), type: 'bluetooth', bt }));
      ui.flash = 'printer_saved';
    } catch (e) {
      ui.flash = printerErrKey(e);
    }
    render();
  },
  printerTest() {
    runPrint((c) => slipFor(testPageSteps(shop().name_en || 'Egytronic POS', new Date().toLocaleString('en-GB'), paperCols(c.paper)), c), 'printer_test_ok');
  },
  drawerTest() {
    runPrint(() => drawerBytes(2), 'drawer_test_ok');
  },
  receiptStyle(el) {
    ui.receiptStyle = el.dataset.k === 'invoice' ? 'invoice' : 'plain';
    render();
  },
  moveTable() {
    moveTable();
  },
  giveWaiter() {
    giveWaiter();
  },
  mergeTab() {
    mergeTab();
  },
  pickTableTile(el) {
    ui.tableId = el.dataset.id;
    ui.selected.clear();
    ui.payOpen = false;
    ui.screen = 'sell';
    render();
  },
  openInv(el) {
    ui.openInvoice = el.dataset.id;
    render();
  },
  closeInv() {
    ui.openInvoice = null;
    render();
  },
  receiptOf(el) {
    ui.receipt = el.dataset.id;
    ui.screen = 'receipt';
    render();
  },
  showReport() {
    showReport();
  },
  csv(el) {
    exportCsv(el.dataset.k);
  },
  adminTab(el) {
    ui.adminTab = el.dataset.k;
    ui.editProduct = null;
    render();
  },
  editProduct(el) {
    ui.editProduct = el.dataset.id;
    render();
  },
  newProduct() {
    ui.editProduct = null;
    render();
  },
  backupNow() {
    downloadBackup();
    render();
  },
  sendKitchen() {
    sendKitchen();
  },
  confirmPick() {
    confirmPick();
  },
  cancelPick() {
    cancelPick();
  },
  printTicket(el) {
    printTicket(el.dataset.id);
  },
  advanceTicket(el) {
    advanceTicket(el.dataset.id);
  },
  async delModifier(el) {
    const m = S.get('modifiers', el.dataset.id);
    if (m) await S.save(S.edit(m, { deleted: 1 }));
    render();
  },
};

const changes = {
  pickTable(el) {
    ui.tableId = el.value || null;
    ui.selected.clear();
    ui.payOpen = false;
    render();
  },
  sel(el) {
    const id = el.dataset.id;
    if (el.checked) ui.selected.add(id);
    else ui.selected.delete(id);
    render();
  },
  lineDisc(el) {
    setLineDisc(el.dataset.id, el.value);
  },
  invStatus(el) {
    ui.invStatus = el.value;
    render();
  },
  invFrom(el) {
    ui.invFrom = el.value;
    render();
  },
  invTo(el) {
    ui.invTo = el.value;
    render();
  },
  rFrom(el) {
    ui.reportFrom = el.value;
  },
  rTo(el) {
    ui.reportTo = el.value;
  },
  staffPick(el) {
    ui.editStaff = el.value;
    render();
  },
  pickMod(el) {
    pickMod(el);
  },
};

const inputs = {
  search(el) {
    ui.q = el.value;
    $('#grid').innerHTML = gridHtml();
  },
  invQ(el) {
    ui.invQ = el.value;
    $('#inv-list').innerHTML = invList();
  },
  payCalc(el) {
    if (el.name === 'cash') ui.cashIn = el.value;
    else ui.cardIn = el.value;
    const out = $('#change-out');
    if (out) out.textContent = changeText();
  },
  splitN(el) {
    const out = $('#split-out');
    if (out) out.textContent = splitOut(el.value);
  },
};

function isTyping() {
  const tag = document.activeElement?.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA';
}

function onStore(kind) {
  if (kind === 'status') return updateStatus();
  if (kind === 'logout') {
    ui.flash = 'login_needed';
    ui.loginStaff = null;
    ui.pin = '';
    loadLogin().then(render);
  }
}

async function boot() {
  await S.init();
  setLang(currentLang());
  S.onChange(onStore);
  window.addEventListener('online', updateStatus);
  window.addEventListener('offline', updateStatus);
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || !actions[el.dataset.act]) return;
    e.preventDefault();
    actions[el.dataset.act](el, e);
  });
  document.addEventListener('change', (e) => {
    const el = e.target.closest?.('[data-change]');
    if (el && changes[el.dataset.change]) changes[el.dataset.change](el);
  });
  document.addEventListener('input', (e) => {
    const el = e.target.closest?.('[data-input]');
    if (el && inputs[el.dataset.input]) inputs[el.dataset.input](el);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    if (e.target.dataset?.input === 'scan') {
      e.preventDefault();
      scanCode(e.target.value);
      return;
    }
    if (e.target.dataset?.input !== 'search') return;
    const code = e.target.value.trim();
    const p = code ? S.all('products').find((x) => x.barcode === code) : null;
    if (p) {
      e.preventDefault();
      ui.q = '';
      addItem(p.id);
    }
  });
  document.addEventListener('submit', (e) => {
    const form = e.target.closest?.('[data-form]');
    if (!form) return;
    e.preventDefault();
    handleForm(form);
  });
  // The kitchen board refreshes by itself (tickets can be added on another till).
  setInterval(() => {
    if (S.state.session && ui.screen === 'kitchen' && !isTyping()) render();
  }, 10000);
  if (!S.state.session) await loadLogin();
  render();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}

boot();
