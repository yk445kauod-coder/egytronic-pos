// Bit images for ESC/POS receipt printers (GS v 0). Pure: no browser APIs, so the byte layout is tested in Node.
// The browser draws a line of text to a canvas (js/raster-canvas.js) and hands the RGBA pixels here.

// Printable width in dots: 80 mm paper is 576 dots, 58 mm paper is 384 dots (203 dpi printers).
export const PAPER_DOTS = { 80: 576, 58: 384 };

// Arabic script blocks: Arabic, Arabic Supplement, Arabic Extended-A, Presentation Forms A and B.
const ARABIC = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
export function hasArabic(s) {
  return ARABIC.test(String(s ?? ''));
}

// Bytes per dot row: each row is padded to a whole byte.
export function bytesPerRow(width) {
  return Math.ceil(width / 8);
}

// Packs row-major RGBA pixels into one bit per dot, high bit first. A dot is black (bit 1, printed) when
// its brightness, after blending over white, is below the threshold. Transparent pixels count as white.
export function packMono(rgba, width, height, threshold = 150) {
  const rowBytes = bytesPerRow(width);
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const a = rgba[i + 3] / 255;
      const lum = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * a + 255 * (1 - a);
      if (lum < threshold) out[y * rowBytes + (x >> 3)] |= 0x80 >> (x & 7);
    }
  }
  return out;
}

// GS v 0 m xL xH yL yH d1...dk: print a bit image. m = 0 is normal density. xL/xH give the width in bytes
// and yL/yH the height in dots, both little-endian. The image is printed at the current position.
export function rasterBytes(width, height, bits) {
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) {
    throw new RangeError('bad_raster_size');
  }
  if (height > 0xffff) throw new RangeError('raster_too_tall');
  const rb = bytesPerRow(width);
  if (!bits || bits.length !== rb * height) throw new RangeError('bad_raster_bits');
  const out = [0x1d, 0x76, 0x30, 0x00, rb & 0xff, (rb >> 8) & 0xff, height & 0xff, (height >> 8) & 0xff];
  for (let i = 0; i < bits.length; i++) out.push(bits[i]);
  return out;
}
