import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

test('Firebase readiness works with require(ESM) disabled, using a synthetic credential and no database writes', () => {
  const script = `
    import { generateKeyPairSync } from 'node:crypto';
    import handler from './api/telegram-auth.mjs';
    const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048, privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
    process.env.TELEGRAM_BOT_TOKEN = 'SYNTHETIC_TEST_ONLY';
    process.env.FIREBASE_PROJECT_ID = 'goldcoinwin';
    process.env.FIREBASE_SERVICE_ACCOUNT_JSON = JSON.stringify({ project_id: 'goldcoinwin', client_email: 'synthetic-test@goldcoinwin.iam.gserviceaccount.com', private_key: privateKey });
    const response = await handler.fetch(new Request('https://goldcoinwind-telegram.vercel.app/api/telegram-auth'));
    console.log(JSON.stringify({ status: response.status, body: await response.json() }));
  `;
  const result = spawnSync(process.execPath, ['--no-experimental-require-module', '--input-type=module', '-e', script], {
    cwd: fileURLToPath(new URL('..', import.meta.url)), encoding: 'utf8', timeout: 15000
  });
  assert.equal(result.status, 0, result.stderr);
  const actual = JSON.parse(result.stdout.trim());
  assert.equal(actual.status, 200);
  assert.equal(actual.body.firebase, 'ready');
  assert.equal(actual.body.status, 'ready');
  assert.ok(!result.stdout.includes('PRIVATE KEY'));
});
