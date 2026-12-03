import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import handler from '../api/telegram-auth.mjs';

function request(method, headers = {}, body) {
  return handler.fetch(new Request('https://goldcoinwind-telegram.vercel.app/api/telegram-auth', {
    method, headers, ...(body === undefined ? {} : { body })
  }));
}
function secrets(fn) {
  return async () => {
    const saved = { token: process.env.TELEGRAM_BOT_TOKEN, account: process.env.FIREBASE_SERVICE_ACCOUNT_JSON };
    try { await fn(); } finally {
      for (const [key, value] of [['TELEGRAM_BOT_TOKEN', saved.token], ['FIREBASE_SERVICE_ACCOUNT_JSON', saved.account]])
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  };
}
test('health route works with the real Web Request/Response contract and no Firebase config', secrets(async () => {
  delete process.env.TELEGRAM_BOT_TOKEN; delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
  const res = await request('GET');
  assert.equal(res.status, 200); assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), { service: 'telegram-auth', version: 'telegram-auth-3', status: 'running', configured: false });
}));
test('rejects unapproved origins, supports CORS preflight and refuses unsupported methods', async () => {
  assert.equal((await request('POST', { origin: 'https://attacker.example' })).status, 403);
  assert.equal((await request('PUT')).status, 405);
  const preflight = await request('OPTIONS', { origin: 'https://goldcoinwind.xyz' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), 'https://goldcoinwind.xyz');
});
test('missing server secrets give a JSON error, not an uncaught invocation failure', secrets(async () => {
  delete process.env.TELEGRAM_BOT_TOKEN;
  const res = await request('POST', { 'content-type': 'application/json' }, '{}');
  assert.equal(res.status, 503); assert.match((await res.json()).error, /TELEGRAM_BOT_TOKEN/);
  assert.equal((await request('POST', { 'content-type': 'text/plain' }, '')).status, 415);
}));
test('invalid signatures are rejected before importing or initializing Firebase', secrets(async () => {
  process.env.TELEGRAM_BOT_TOKEN = 'TEST_ONLY';
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = 'not-valid-json';
  const res = await request('POST', { 'content-type': 'application/json' }, JSON.stringify({ initData: 'user=fake' }));
  assert.equal(res.status, 401); assert.match((await res.json()).error, /Telegram/);
  const malformed = await request('POST', { 'content-type': 'application/json' }, '{');
  assert.equal(malformed.status, 400);
}));
test('credential initialization failures stay JSON and do not expose secret values', secrets(async () => {
  process.env.TELEGRAM_BOT_TOKEN = 'TEST_ONLY';
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = 'SECRET_TEST_VALUE_NOT_JSON';
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), user: JSON.stringify({ id: 12, first_name: 'Test' }) });
  const check = [...params].sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => `${k}=${v}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update('TEST_ONLY').digest();
  params.set('hash', createHmac('sha256', key).update(check).digest('hex'));
  const res = await request('POST', { 'content-type': 'application/json' }, JSON.stringify({ initData: params.toString() }));
  assert.equal(res.status, 503);
  const data = await res.json(); assert.equal(data.code, 'FIREBASE_CONFIGURATION_INVALID');
  assert.ok(!JSON.stringify(data).includes('SECRET_TEST_VALUE'));
}));
