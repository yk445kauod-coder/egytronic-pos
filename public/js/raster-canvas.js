// Browser only: draws one receipt line (or a label-and-amount pair) to an offscreen canvas, in the first
// Arabic-capable font the device has, at the printer's width, and turns the pixels into 1-bit dots.
// The result is {width, height, bits} for core/escpos.js. No text leaves the browser in this step.
import { packMono } from './core/raster.js';

// Font names in order of preference. Windows and macOS have Arial and Tahoma with Arabic letters, Android
// has Noto Naskh Arabic, iPhone has Geeza Pro. Whatever is missing falls through to the next name.
const FONT_STACK = '"Tahoma", "Arial", "Segoe UI", "Noto Naskh Arabic", "Noto Sans Arabic", "Geeza Pro", "Arabic Typesetting", sans-serif';
const GAP = 0.5; // space between a label and its amount, in font sizes

function makeCanvas(w, h) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

// item is a slip step: {k:'line', s, align, bold} or {k:'pair', l, r, bold}. widthDots is 576 or 384.
export function renderRows(item, widthDots) {
  // 24 px fonts on 576 dots, 16 px on 384 dots: about 48 or 32 characters across.
  const px = Math.round(widthDots / 24);
  const lineH = Math.round(px * 1.6);
  const font = `${item.bold ? 'bold ' : ''}${px}px ${FONT_STACK}`;
  const probe = makeCanvas(1, 1).getContext('2d');
  probe.font = font;

  let rows;
  if (item.k === 'pair') {
    const fits = probe.measureText(item.l).width + probe.measureText(item.r).width + px * GAP <= widthDots;
    rows = fits
      ? [[{ text: item.l, align: 'left' }, { text: item.r, align: 'right' }]]
      : [[{ text: item.l, align: 'left' }], [{ text: item.r, align: 'right' }]];
  } else {
    rows = [[{ text: item.s, align: item.align || 'left' }]];
  }

  const height = rows.length * lineH + Math.round(lineH * 0.2);
  const canvas = makeCanvas(widthDots, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, widthDots, height);
  ctx.fillStyle = '#000000';
  ctx.font = font;
  ctx.textBaseline = 'middle';
  rows.forEach((row, r) => {
    const y = r * lineH + lineH / 2;
    for (const part of row) {
      ctx.textAlign = part.align;
      const x = part.align === 'right' ? widthDots : part.align === 'center' ? widthDots / 2 : 0;
      ctx.fillText(part.text, x, y);
    }
  });
  const rgba = ctx.getImageData(0, 0, widthDots, height).data;
  return { width: widthDots, height, bits: packMono(rgba, widthDots, height) };
}
