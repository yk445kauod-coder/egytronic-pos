import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { createBridge, DEFAULT_ORIGIN } from '../../tools/print-bridge/bridge.mjs';

const APP = DEFAULT_ORIGIN;
// Local requests must not go through an HTTP proxy that the environment may set.
process.env.NO_PROXY = '127.0.0.1,localhost';
process.env.no_proxy = '127.0.0.1,localhost';

// A stand-in for a Wi-Fi printer on port 9100: it records every byte it receives.
function fakePrinter() {
  const got = [];
  const server = net.createServer((sock) => {
    sock.on('data', (d) => got.push(d));
    sock.on('error', () => {});
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({
    server, port: server.address().port, bytes: () => Buffer.concat(got),
  })));
}

const listen = (server) => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(server.address().port)));
const closeAll = (...servers) => Promise.all(servers.map((s) => new Promise((ok) => s.close(() => ok()))));

// Small request helper (Node's fetch does not let a test set the Origin header).
function call(port, { method = 'POST', path = '/print', headers = {}, body = null } = {}) {
  return new Promise((ok, fail) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => ok({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail);
    if (body) req.write(body);
    req.end();
  });
}

const waitFor = async (fn, ms = 2000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return fn();
};

test('bytes posted to the bridge reach the printer unchanged', async () => {
  const printer = await fakePrinter();
  const bridge = createBridge({ printerHost: '127.0.0.1', printerPort: printer.port });
  const port = await listen(bridge);
  try {
    const payload = Buffer.from([0x1b, 0x40, 0x48, 0x69, 0x1d, 0x56, 0x42, 0x00]);
    const res = await call(port, {
      headers: { Origin: APP, 'Content-Type': 'application/octet-stream', 'Content-Length': payload.length },
      body: payload,
    });
    assert.equal(res.status, 200);
    assert.equal(JSON.parse(res.text).bytes, payload.length);
    assert.equal(res.headers['access-control-allow-origin'], APP);
    assert.ok(await waitFor(() => printer.bytes().length >= payload.length));
    assert.deepEqual(printer.bytes(), payload);
  } finally {
    await closeAll(bridge, printer.server);
  }
});

test('a page from another site is refused and nothing is printed', async () => {
  const printer = await fakePrinter();
  const bridge = createBridge({ printerHost: '127.0.0.1', printerPort: printer.port });
  const port = await listen(bridge);
  try {
    const res = await call(port, {
      headers: { Origin: 'https://evil.example', 'Content-Type': 'application/octet-stream', 'Content-Length': 1 },
      body: Buffer.from([0x41]),
    });
    assert.equal(res.status, 403);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(printer.bytes().length, 0);
  } finally {
    await closeAll(bridge, printer.server);
  }
});

test('the preflight from the app origin allows the private-network request', async () => {
  const bridge = createBridge({ printerHost: '127.0.0.1', printerPort: 9 });
  const port = await listen(bridge);
  try {
    const res = await call(port, {
      method: 'OPTIONS',
      headers: { Origin: APP, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Private-Network': 'true' },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers['access-control-allow-origin'], APP);
    assert.equal(res.headers['access-control-allow-private-network'], 'true');
    assert.match(res.headers['access-control-allow-methods'], /POST/);
  } finally {
    await closeAll(bridge);
  }
});

test('a body that is not octet-stream is refused', async () => {
  const bridge = createBridge({ printerHost: '127.0.0.1', printerPort: 9 });
  const port = await listen(bridge);
  try {
    const res = await call(port, { headers: { Origin: APP, 'Content-Type': 'text/plain', 'Content-Length': 2 }, body: 'hi' });
    assert.equal(res.status, 415);
  } finally {
    await closeAll(bridge);
  }
});

test('a printer that is switched off gives a 502 with a short code', async () => {
  const probe = net.createServer();
  const freePort = await listen(probe);
  await closeAll(probe);
  const bridge = createBridge({ printerHost: '127.0.0.1', printerPort: freePort, timeoutMs: 1000 });
  const port = await listen(bridge);
  try {
    const res = await call(port, { headers: { Origin: APP, 'Content-Type': 'application/octet-stream', 'Content-Length': 1 }, body: Buffer.from([0x41]) });
    assert.equal(res.status, 502);
    assert.equal(JSON.parse(res.text).error, 'printer_unreachable');
  } finally {
    await closeAll(bridge);
  }
});

test('health check answers ok, and an unknown path gets 404', async () => {
  const bridge = createBridge({ printerHost: '127.0.0.1', printerPort: 9 });
  const port = await listen(bridge);
  try {
    assert.equal((await call(port, { method: 'GET', path: '/health', headers: { Origin: APP } })).status, 200);
    assert.equal((await call(port, { method: 'GET', path: '/nope' })).status, 404);
  } finally {
    await closeAll(bridge);
  }
});
