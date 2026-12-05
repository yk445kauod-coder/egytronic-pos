// Browser side of direct printing: WebUSB, Web Bluetooth and the local print bridge. Each one sends the
// same ESC/POS bytes from core/escpos.js. Failures are PrintError with a short code; the screen turns the
// code into a sentence, so no raw browser error text reaches the member.
import { normalizeBridge, pickOutEndpoint, paperDots } from './core/printer.js';
import { rasterTargets, slipBytes } from './core/escpos.js';
import { renderRows } from './raster-canvas.js';

export class PrintError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

// Common printer services, so the browser lets the till write to them after pairing.
const BT_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb',
  '0000ff00-0000-1000-8000-00805f9b34fb',
  '0000ffe0-0000-1000-8000-00805f9b34fb',
  '49535343-fe7d-4ae5-8fa9-9fafd205e455',
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2',
];
const USB_CHUNK = 4096;
const BT_CHUNK = 100;
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

export const hasUsb = () => typeof navigator !== 'undefined' && 'usb' in navigator;
export const hasBluetooth = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

let btDevice = null;
let btChar = null;

const pairError = (e) => new PrintError(e?.name === 'NotFoundError' ? 'pair_cancel' : 'pair_failed');

// Asks the member to pick a USB printer. Must run straight from a button click.
export async function pairUsb() {
  if (!hasUsb()) throw new PrintError('no_usb');
  try {
    const dev = await navigator.usb.requestDevice({ filters: [] });
    return { vendorId: dev.vendorId, productId: dev.productId, name: dev.productName || '' };
  } catch (e) {
    throw pairError(e);
  }
}

// Asks the member to pick a Bluetooth printer. The chosen device is kept for this page visit.
export async function pairBluetooth() {
  if (!hasBluetooth()) throw new PrintError('no_bt');
  try {
    const dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BT_SERVICES });
    btDevice = dev;
    btChar = null;
    return { name: dev.name || '' };
  } catch (e) {
    throw pairError(e);
  }
}

async function sendUsb(bytes, cfg) {
  if (!hasUsb()) throw new PrintError('no_usb');
  if (!cfg.usb) throw new PrintError('usb_not_paired');
  const granted = await navigator.usb.getDevices();
  const dev = granted.find((d) => d.vendorId === cfg.usb.vendorId && d.productId === cfg.usb.productId);
  if (!dev) throw new PrintError('usb_not_paired');
  await dev.open();
  try {
    if (dev.configuration === null) await dev.selectConfiguration(1);
    const pick = pickOutEndpoint(dev.configuration);
    if (!pick) throw new PrintError('usb_failed');
    await dev.claimInterface(pick.iface);
    if (pick.alt) await dev.selectAlternateInterface(pick.iface, pick.alt);
    for (let i = 0; i < bytes.length; i += USB_CHUNK) {
      const r = await dev.transferOut(pick.ep, bytes.subarray(i, i + USB_CHUNK));
      if (r.status !== 'ok') throw new PrintError('usb_failed');
    }
  } catch (e) {
    if (e instanceof PrintError) throw e;
    throw new PrintError('usb_failed');
  } finally {
    await dev.close().catch(() => {});
  }
}

async function btCharacteristic() {
  if (!btDevice) throw new PrintError('bt_not_connected');
  if (btChar && btDevice.gatt.connected) return btChar;
  const server = await btDevice.gatt.connect();
  const services = await server.getPrimaryServices();
  for (const s of services) {
    const chars = await s.getCharacteristics();
    const w = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse);
    if (w) {
      btChar = w;
      return w;
    }
  }
  throw new PrintError('bt_failed');
}

async function sendBluetooth(bytes) {
  try {
    const c = await btCharacteristic();
    const noResponse = c.properties.writeWithoutResponse;
    for (let i = 0; i < bytes.length; i += BT_CHUNK) {
      const part = bytes.slice(i, i + BT_CHUNK);
      if (noResponse) await c.writeValueWithoutResponse(part);
      else await c.writeValueWithResponse(part);
      await wait(20);
    }
  } catch (e) {
    btChar = null;
    if (e instanceof PrintError) throw e;
    throw new PrintError('bt_failed');
  }
}

// POSTs the bytes to the bridge on this device, which forwards them to the printer's port 9100.
async function sendBridge(bytes, cfg) {
  const base = normalizeBridge(cfg.bridge);
  if (!base) throw new PrintError('bridge_bad');
  let res;
  try {
    res = await fetch(`${base}/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: bytes,
      cache: 'no-store',
    });
  } catch {
    throw new PrintError('bridge_down');
  }
  if (res.status === 502) throw new PrintError('printer_unreachable');
  if (!res.ok) throw new PrintError('bridge_failed');
}

// Slip steps to printer bytes. Lines with Arabic (or every line, when the Arabic setting says so) are drawn
// as pictures at the paper's width. A drawing failure gives a short code, never a text that prints "?".
export async function slipFor(steps, cfg) {
  const targets = rasterTargets(steps, cfg.arabic);
  const images = {};
  if (targets.length) {
    const dots = paperDots(cfg.paper);
    try {
      for (const i of targets) images[i] = renderRows(steps[i], dots);
    } catch {
      throw new PrintError('raster_failed');
    }
  }
  return slipBytes(steps, images);
}

// One entry point for every direct transport. The system dialog is not handled here.
export async function sendRaw(bytes, cfg) {
  if (cfg.type === 'usb') return sendUsb(bytes, cfg);
  if (cfg.type === 'bluetooth') return sendBluetooth(bytes);
  if (cfg.type === 'bridge') return sendBridge(bytes, cfg);
  throw new PrintError('no_direct');
}
