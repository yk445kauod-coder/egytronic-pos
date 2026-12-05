// Printer choice rules, shared by the till and the tests. Which transport to use, which bridge address
// is allowed, what each browser can reach, and which USB endpoint to write to. No browser calls here.
export const TYPES = ['system', 'usb', 'bluetooth', 'bridge'];
export const DIRECT = ['usb', 'bluetooth', 'bridge'];
export const DEFAULT_BRIDGE = 'http://127.0.0.1:8765';

// The cash drawer only opens through a printer the till talks to directly. The system dialog cannot.
export function drawerWorks(type) {
  return DIRECT.includes(type);
}

// Paper width of the receipt printer: 80 mm or 58 mm. Anything else is 80 mm.
export const PAPERS = [80, 58];
export const paperOf = (v) => (Number(v) === 58 ? 58 : 80);
// Text columns in the default font, and printable dots for a bitmap line, for each paper width.
export const paperCols = (paper) => (paperOf(paper) === 58 ? 32 : 48);
export const paperDots = (paper) => (paperOf(paper) === 58 ? 384 : 576);

// Arabic lines: "auto" draws only the lines that have Arabic, "raster" draws the whole receipt as
// pictures, "text" sends plain text only (Arabic letters then print as "?").
export const ARABIC_MODES = ['auto', 'raster', 'text'];

// The bridge must run on this device: plain http to 127.0.0.1 or localhost with a port.
// Anything else gives null.
export function normalizeBridge(raw) {
  let u;
  try {
    u = new URL(String(raw ?? '').trim());
  } catch {
    return null;
  }
  if (u.protocol !== 'http:') return null;
  if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return null;
  if (!u.port) return null;
  return `http://${u.hostname}:${u.port}`;
}

// Settings as stored. Anything unknown falls back to the system dialog, so a bad value never breaks printing.
export function printerCfg(raw = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const usb = r.usb && Number.isInteger(r.usb.vendorId) && Number.isInteger(r.usb.productId)
    ? { vendorId: r.usb.vendorId, productId: r.usb.productId, name: String(r.usb.name || '').slice(0, 60) }
    : null;
  const bt = r.bt && typeof r.bt.name === 'string' ? { name: r.bt.name.slice(0, 60) } : null;
  return {
    type: TYPES.includes(r.type) ? r.type : 'system',
    bridge: normalizeBridge(r.bridge) || DEFAULT_BRIDGE,
    drawerOnReceipt: r.drawerOnReceipt === true,
    paper: paperOf(r.paper),
    arabic: ARABIC_MODES.includes(r.arabic) ? r.arabic : 'auto',
    usb,
    bt,
  };
}

// Which features this browser has. Pages is served over https, so a secure context is needed too.
export function browserSupport(env = {}) {
  const secure = env.secure !== false;
  return {
    usb: { ok: secure && env.usb === true },
    bluetooth: { ok: secure && env.bluetooth === true },
  };
}

// The USB bulk-out endpoint to write to. A printer-class interface (class 7) is preferred.
// conf has the shape of a WebUSB configuration: { interfaces: [{ interfaceNumber, alternates: [{ alternateSetting, interfaceClass, endpoints: [{ endpointNumber, direction, type }] }] }] }
export function pickOutEndpoint(conf) {
  if (!conf || !Array.isArray(conf.interfaces)) return null;
  let best = null;
  for (const iface of conf.interfaces) {
    for (const alt of iface.alternates || []) {
      for (const ep of alt.endpoints || []) {
        if (ep.direction !== 'out' || ep.type !== 'bulk') continue;
        const cand = {
          iface: iface.interfaceNumber,
          alt: alt.alternateSetting,
          ep: ep.endpointNumber,
          printer: alt.interfaceClass === 7,
        };
        if (!best || (cand.printer && !best.printer)) best = cand;
      }
    }
  }
  return best;
}
