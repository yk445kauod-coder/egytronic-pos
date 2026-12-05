// Calls the Worker's fetch handler directly, without a network.
import worker from '../../src/worker.js';

export async function call(env, method, path, { body, token } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = `Bearer ${token}`;
  const req = new Request(`http://test.local${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const res = await worker.fetch(req, env);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { status: res.status, body: data };
}

export async function login(env, staffId, pin) {
  const r = await call(env, 'POST', '/api/login', { body: { staff_id: staffId, pin } });
  if (r.status !== 200) throw new Error(`login failed with ${r.status} ${r.body?.error}`);
  return r.body.token;
}

// Set up a shop with one admin (PIN 1234) and return { env, admin, token }.
export async function setupShop(env, { name = 'Owner', pin = '1234' } = {}) {
  const s = await call(env, 'POST', '/api/setup', { body: { name, pin } });
  if (s.status !== 200) throw new Error(`setup failed ${s.status}`);
  const staffList = await call(env, 'GET', '/api/staff-list');
  const admin = staffList.body.staff.find((x) => x.name === name);
  const token = await login(env, admin.id, pin);
  return { admin, token };
}
