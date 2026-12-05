import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawerWorks, normalizeBridge, printerCfg, browserSupport, pickOutEndpoint, DEFAULT_BRIDGE } from '../../public/js/core/printer.js';

test('only direct printers can open the cash drawer; the system dialog cannot', () => {
  assert.equal(drawerWorks('system'), false);
  assert.equal(drawerWorks('usb'), true);
  assert.equal(drawerWorks('bluetooth'), true);
  assert.equal(drawerWorks('bridge'), true);
  assert.equal(drawerWorks('laser'), false);
});

test('the bridge address must be plain http on this computer with a port', () => {
  assert.equal(normalizeBridge('http://127.0.0.1:8765/'), 'http://127.0.0.1:8765');
  assert.equal(normalizeBridge('http://localhost:9000'), 'http://localhost:9000');
  assert.equal(normalizeBridge('https://127.0.0.1:8765'), null);
  assert.equal(normalizeBridge('http://192.168.1.20:8765'), null);
  assert.equal(normalizeBridge('http://evil.example:8765'), null);
  assert.equal(normalizeBridge('http://127.0.0.1'), null);
  assert.equal(normalizeBridge('not a url'), null);
});

test('saved printer settings fall back to the system dialog when a value is wrong', () => {
  assert.deepEqual(printerCfg({}), { type: 'system', bridge: DEFAULT_BRIDGE, drawerOnReceipt: false, usb: null, bt: null });
  assert.equal(printerCfg({ type: 'laser' }).type, 'system');
  assert.equal(printerCfg({ type: 'bridge', bridge: 'http://192.168.1.2:8765' }).bridge, DEFAULT_BRIDGE);
  const usb = printerCfg({ type: 'usb', usb: { vendorId: 1155, productId: 22304, name: 'Printer' } });
  assert.deepEqual(usb.usb, { vendorId: 1155, productId: 22304, name: 'Printer' });
  assert.equal(printerCfg({ type: 'usb', usb: { vendorId: 'x' } }).usb, null);
});

test('browser support needs the feature and a secure page', () => {
  assert.deepEqual(browserSupport({ usb: false, bluetooth: true, secure: true }), { usb: { ok: false }, bluetooth: { ok: true } });
  assert.deepEqual(browserSupport({ usb: true, bluetooth: true, secure: false }), { usb: { ok: false }, bluetooth: { ok: false } });
  assert.deepEqual(browserSupport({ usb: true, bluetooth: true, secure: true }), { usb: { ok: true }, bluetooth: { ok: true } });
});

test('the USB endpoint is a bulk-out endpoint, preferring a printer-class interface', () => {
  const conf = {
    interfaces: [
      { interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 3, endpoints: [{ endpointNumber: 1, direction: 'out', type: 'bulk' }] }] },
      { interfaceNumber: 1, alternates: [{ alternateSetting: 0, interfaceClass: 7, endpoints: [{ endpointNumber: 2, direction: 'out', type: 'bulk' }] }] },
    ],
  };
  assert.deepEqual(pickOutEndpoint(conf), { iface: 1, alt: 0, ep: 2, printer: true });
});

test('the USB endpoint search ignores input endpoints and interrupt endpoints', () => {
  const conf = {
    interfaces: [
      { interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 7, endpoints: [
        { endpointNumber: 1, direction: 'in', type: 'bulk' },
        { endpointNumber: 3, direction: 'out', type: 'interrupt' },
      ] }] },
    ],
  };
  assert.equal(pickOutEndpoint(conf), null);
  assert.equal(pickOutEndpoint(null), null);
  const other = { interfaces: [{ interfaceNumber: 0, alternates: [{ alternateSetting: 0, interfaceClass: 255, endpoints: [{ endpointNumber: 4, direction: 'out', type: 'bulk' }] }] }] };
  assert.deepEqual(pickOutEndpoint(other), { iface: 0, alt: 0, ep: 4, printer: false });
});
