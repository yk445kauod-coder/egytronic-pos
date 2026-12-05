// Barcode rules: cleaning what a scanner sends, finding a product by code, and checking whether
// the browser can read codes with the camera. Pure functions, no browser objects are changed.
import { PosError } from './money.js';

export const CODE_MIN = 4;
export const CODE_MAX = 64;

// Formats asked for from the camera reader. Most shop items use EAN-13, EAN-8 or UPC-A.
export const CAMERA_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'qr_code'];

// Letters, digits and the few marks that appear on shop codes. Anything else is refused.
const CODE_RE = /^[A-Za-z0-9\-./+$% ]+$/;

// A scanner types the code and then Enter. Spaces or tabs at either end are not part of the code.
// Returns '' for an empty entry. Throws bad_barcode when the text cannot be a code.
export function normalizeCode(raw) {
  const code = cleanCode(raw);
  if (code === null) throw new PosError('bad_barcode');
  return code;
}

// Same cleaning without throwing: stored codes from older saves may not fit the rules, and a
// lookup must never fail because of one of them. Returns null for codes that cannot match.
function cleanCode(raw) {
  const code = String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (code === '') return '';
  if (code.length < CODE_MIN || code.length > CODE_MAX || !CODE_RE.test(code)) return null;
  return code;
}

// The product that carries this code. Deleted products are ignored. Null when no product has it.
export function findByBarcode(products, raw) {
  const code = cleanCode(raw);
  if (!code) return null;
  return (products || []).find((p) => p && !p.deleted && cleanCode(p.barcode || '') === code) || null;
}

// True when another active product already uses this code (used when saving a product).
export function barcodeTaken(products, raw, exceptId = null) {
  const code = normalizeCode(raw);
  if (!code) return false;
  return (products || []).some((p) => p && !p.deleted && p.id !== exceptId && cleanCode(p.barcode || '') === code);
}

// What the camera button can do here. The reader needs the BarcodeDetector API and a camera stream.
// env: { BarcodeDetector, mediaDevices } (pass the window and navigator parts; tests pass plain objects).
export function cameraSupport(env = {}) {
  if (typeof env.BarcodeDetector !== 'function') return 'no_detector';
  if (!env.mediaDevices || typeof env.mediaDevices.getUserMedia !== 'function') return 'no_camera';
  return 'ok';
}
