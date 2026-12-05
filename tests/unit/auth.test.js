import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hashPin, verifyPin, validPin, signToken, verifyToken } from '../../public/js/core/auth.js';

test('PIN rules: 4 to 8 digits', () => {
  assert.equal(validPin('1234'), true);
  assert.equal(validPin('12345678'), true);
  assert.equal(validPin('123'), false);
  assert.equal(validPin('12a4'), false);
  assert.equal(validPin(1234), false);
});

test('PIN hash verifies the right PIN only and has a random salt', async () => {
  const h = await hashPin('4321', undefined, 1000);
  assert.match(h, /^pbkdf2\$1000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(await verifyPin('4321', h), true);
  assert.equal(await verifyPin('4322', h), false);
  const h2 = await hashPin('4321', undefined, 1000);
  assert.notEqual(h, h2);
  assert.equal(await verifyPin('4321', 'garbage'), false);
});

test('session token: valid until exp, rejects tampering and other secrets', async () => {
  const now = 1_800_000_000;
  const token = await signToken({ sid: 'staff-1', exp: now + 60 }, 'secret-a');
  assert.equal((await verifyToken(token, 'secret-a', now)).sid, 'staff-1');
  assert.equal(await verifyToken(token, 'secret-a', now + 61), null, 'expired');
  assert.equal(await verifyToken(token, 'secret-b', now), null, 'wrong secret');
  const [body, sig] = token.split('.');
  const forged = await signToken({ sid: 'admin-x', exp: now + 60 }, 'secret-c');
  assert.equal(await verifyToken(`${forged.split('.')[0]}.${sig}`, 'secret-a', now), null, 'swapped body');
  assert.equal(await verifyToken(`${body}.`, 'secret-a', now), null);
  assert.equal(await verifyToken('nonsense', 'secret-a', now), null);
});
