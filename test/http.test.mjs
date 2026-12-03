import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/telegram-auth.mjs';

async function request(method, headers = {}) {
  const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; },
    status(s) { this.code = s; return this; }, json(v) { this.body = v; return this; }, end() {} };
  await handler({ method, headers }, res); return res;
}
test('HTTP auth endpoint rejects unapproved origins and unsupported methods', async () => {
  assert.equal((await request('POST', { origin: 'https://attacker.example' })).code, 403);
  assert.equal((await request('GET')).code, 405);
  const preflight = await request('OPTIONS', { origin: 'https://goldcoinwind.xyz' });
  assert.equal(preflight.code, 204);
  assert.equal(preflight.headers['Access-Control-Allow-Origin'], 'https://goldcoinwind.xyz');
});
test('HTTP auth fails closed when server secrets are missing', async () => {
  const saved = process.env.TELEGRAM_BOT_TOKEN; delete process.env.TELEGRAM_BOT_TOKEN;
  try {
    const res = await request('POST', { 'content-type': 'application/json' });
    assert.equal(res.code, 503); assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.equal((await request('POST', { 'content-type': 'text/plain' })).code, 415);
  } finally { if (saved !== undefined) process.env.TELEGRAM_BOT_TOKEN = saved; }
});
