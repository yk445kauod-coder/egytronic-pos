#!/usr/bin/env node
// Print bridge for Wi-Fi and Ethernet receipt printers. The Egytronic POS web app POSTs ESC/POS bytes to
// http://127.0.0.1:<port>/print, and this script forwards them to the printer's raw port (9100).
// It listens on this computer only, answers only the web app's origin, and has no dependencies.
//
// Run:  node bridge.mjs --printer 192.168.1.50 [--port 8765] [--printer-port 9100]
//                        [--origin https://yk445kauod-coder.github.io]
import http from 'node:http';
import net from 'node:net';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_ORIGIN = 'https://yk445kauod-coder.github.io';
export const MAX_BYTES = 1024 * 1024;

// Sends the bytes to the printer, then closes. Resolves once the bytes have left this computer.
function sendToPrinter(bytes, host, port, timeoutMs) {
  return new Promise((ok, fail) => {
    const sock = net.connect({ host, port });
    sock.setTimeout(timeoutMs, () => sock.destroy(new Error('timeout')));
    sock.once('error', fail);
    sock.once('connect', () => {
      sock.end(bytes, () => {
        setTimeout(() => sock.destroy(), 200);
        ok();
      });
    });
  });
}

// Reads the request body up to max bytes. Longer bodies are read to the end and refused.
function readBody(req, max) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size <= max) chunks.push(c);
    });
    req.on('end', () => (size > max ? fail(Object.assign(new Error('too_big'), { status: 413 })) : ok(Buffer.concat(chunks, size))));
    req.on('error', fail);
  });
}

export function createBridge({ printerHost, printerPort = 9100, origins = [DEFAULT_ORIGIN], maxBytes = MAX_BYTES, timeoutMs = 8000 } = {}) {
  if (!printerHost) throw new Error('printerHost is required');
  const allowed = new Set(origins);

  const send = (res, code, body) => {
    res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  return http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin) {
      if (!allowed.has(origin)) return send(res, 403, { ok: false, error: 'origin_not_allowed' });
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      // Chrome asks for this when a secure page talks to a local address.
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      return res.end();
    }
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true });
    if (req.method !== 'POST' || path !== '/print') return send(res, 404, { ok: false, error: 'not_found' });
    if (req.headers['content-type'] !== 'application/octet-stream') return send(res, 415, { ok: false, error: 'bad_content_type' });

    readBody(req, maxBytes)
      .then((bytes) => sendToPrinter(bytes, printerHost, printerPort, timeoutMs).then(() => bytes.length))
      .then((n) => send(res, 200, { ok: true, bytes: n }))
      .catch((err) => {
        if (err.status === 413) return send(res, 413, { ok: false, error: 'too_big' });
        send(res, 502, { ok: false, error: 'printer_unreachable' });
      });
  });
}

function parseArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i];
    if (!key.startsWith('--')) throw new Error(`unexpected argument: ${key}`);
    opts[key.slice(2)] = argv[i + 1];
  }
  return opts;
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.printer) {
    console.error('Usage: node bridge.mjs --printer <printer address> [--port 8765] [--printer-port 9100] [--origin <app address>]');
    process.exit(1);
  }
  const port = Number(opts.port || 8765);
  const server = createBridge({
    printerHost: opts.printer,
    printerPort: Number(opts['printer-port'] || 9100),
    origins: opts.origin ? [opts.origin] : [DEFAULT_ORIGIN],
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`Print bridge listening on http://127.0.0.1:${port} and sending to the printer at ${opts.printer}.`);
  });
}
