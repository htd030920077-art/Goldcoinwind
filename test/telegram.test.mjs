import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { validateInitData, telegramLogin } from '../server/telegram.mjs';

const token = '123456789:TEST_ONLY_NOT_A_REAL_TOKEN';
const now = Date.parse('2026-12-03T12:00:00Z');
function signed(extra = {}) {
  const p = new URLSearchParams({ auth_date: String(now / 1000),
    user: JSON.stringify({ id: 12345, first_name: 'Đức', username: 'duc' }), ...extra });
  const data = [...p].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => `${k}=${v}`).join('\n');
  const key = createHmac('sha256', 'WebAppData').update(token).digest();
  p.set('hash', createHmac('sha256', key).update(data).digest('hex'));
  return p.toString();
}
function fixture(initial = {}, membershipCheck) {
  const rows = new Map(Object.entries(initial));
  let minted = 0;
  const db = { doc: p => p, async runTransaction(fn) {
    const writes = [];
    const result = await fn({
      async get(p) { return { exists: rows.has(p), data: () => rows.get(p) }; },
      create(p, v) { if (rows.has(p)) throw Error('Document exists'); writes.push([p, v]); },
      set(p, v) { writes.push([p, v]); }
    });
    for (const [p, v] of writes) rows.set(p, v);
    return result;
  } };
  const auth = {
    async getUser() { throw Object.assign(Error('missing'), { code: 'auth/user-not-found' }); },
    async createCustomToken(uid, claims) { minted++; assert.equal(claims.telegram_verified, true); assert.equal(claims.admin, undefined); return 'custom:' + uid; }
  };
  return { rows, auth, minted: () => minted,
    login: (data = signed(), time = now) => telegramLogin({ db, auth, stamp: () => time, botToken: token, initData: data, now: time, ...(membershipCheck?{membershipCheck}:{}) }) };
}
const inviter = { 'gcwPlayers/parent': { uid: 'parent', blocked: false }, 'gcwReferralCodes/GCWparent': { uid: 'parent' } };

test('validates signed Unicode user data and a signed referral parameter', () => {
  const v = validateInitData(signed({ start_param: 'ref_GCWparent' }), token, now / 1000);
  assert.equal(v.user.first_name, 'Đức'); assert.equal(v.startParam, 'ref_GCWparent');
});
test('rejects tampered identity, duplicate fields, wrong bot, stale and future data', () => {
  const p = new URLSearchParams(signed()); p.set('user', JSON.stringify({ id: 999, first_name: 'Fake' }));
  assert.throws(() => validateInitData(p.toString(), token, now / 1000));
  assert.throws(() => validateInitData(signed() + '&user={}', token, now / 1000));
  assert.throws(() => validateInitData(signed(), token + 'wrong', now / 1000));
  assert.throws(() => validateInitData(signed(), token, now / 1000 + 301));
  assert.throws(() => validateInitData(signed({ auth_date: String(now / 1000 + 31) }), token, now / 1000));
});
test('creates a zero wallet and counts an invitation exactly once across repeated logins', async () => {
  const f = fixture(inviter), raw = signed({ start_param: 'ref_GCWparent' });
  const first = await f.login(raw); await f.login(raw);
  assert.equal(first.uid, 'tg-12345');
  assert.equal(f.rows.get('gcwNotificationOutbox/registration-tg-12345').kind, 'registration');
  assert.equal([...f.rows.keys()].filter(k=>k.startsWith('gcwNotificationOutbox/')).length,1);
  assert.equal(f.rows.get('gcwPlayers/tg-12345').parent, 'parent');
  assert.equal(f.rows.get('gcwPlayers/tg-12345').balance, 0);
  assert.equal(f.rows.get('gcwPlayers/tg-12345').email, '');
  assert.equal(f.rows.get('gcwReferralCounts/parent').count, 1);
  assert.ok(f.rows.has('gcwTeams/parent/members/tg-12345'));
});
test('a different later referral cannot change the parent, wallet, or existing web account', async () => {
  const f = fixture({ ...inviter, 'gcwPlayers/old-web': { balance: 5000000 } });
  await f.login(signed({ start_param: 'ref_GCWparent' }));
  f.rows.get('gcwPlayers/tg-12345').balance = 7100000;
  await f.login(signed({ start_param: 'ref_GCWother' }));
  assert.equal(f.rows.get('gcwPlayers/tg-12345').balance, 7100000);
  assert.equal(f.rows.get('gcwPlayers/tg-12345').parent, 'parent');
  assert.equal(f.rows.get('gcwPlayers/old-web').balance, 5000000);
});
test('unknown or blocked inviters reject registration without partial writes or minting tokens', async () => {
  for (const initial of [{}, { ...inviter, 'gcwPlayers/parent': { blocked: true } }]) {
    const f = fixture(initial);
    await assert.rejects(f.login(signed({ start_param: 'ref_GCWparent' })));
    assert.equal(f.rows.has('gcwPlayers/tg-12345'), false); assert.equal(f.minted(), 0);
    assert.equal([...f.rows.keys()].some(k=>k.startsWith('gcwNotificationOutbox/')),false);
  }
});
test('maintenance/closed registration prevents new accounts but permits existing login', async () => {
  const f = fixture({ 'gcwSettings/control': { mode: 'maintenance', registration: false } });
  await assert.rejects(f.login());
  f.rows.set('gcwPlayers/tg-12345', { balance: 45, blocked: false });
  await f.login(); assert.equal(f.rows.get('gcwPlayers/tg-12345').balance, 45);
  assert.equal(f.rows.has('gcwNotificationOutbox/registration-tg-12345'),false);
});
test('blocked Firestore users and disabled Auth users never receive a token', async () => {
  const blocked = fixture({ 'gcwPlayers/tg-12345': { blocked: true } });
  await assert.rejects(blocked.login()); assert.equal(blocked.minted(), 0);
  const disabled = fixture(); disabled.auth.getUser = async () => ({ disabled: true });
  await assert.rejects(disabled.login()); assert.equal(disabled.minted(), 0);
});
test('referrals after the launch deadline join the team but do not increase launch counts', async () => {
  const f = fixture(inviter), later = Date.parse('2026-12-10T01:00:00Z');
  await f.login(signed({ auth_date: String(later / 1000), start_param: 'ref_GCWparent' }), later);
  assert.ok(f.rows.has('gcwTeams/parent/members/tg-12345'));
  assert.equal(f.rows.has('gcwReferralCounts/parent'), false);
});
test('self-referral is rejected before writing a profile', async () => {
  const f = fixture({ 'gcwReferralCodes/GCWtg-12345': { uid: 'tg-12345' } });
  await assert.rejects(f.login(signed({ start_param: 'ref_GCWtg-12345' })));
  assert.equal(f.rows.has('gcwPlayers/tg-12345'), false);
});


test('registrations between old Dec 5 and new Dec 10 deadlines count; exact new boundary does not', async () => {
  const middle = Date.parse('2026-12-08T12:00:00Z'), boundary = Date.parse('2026-12-09T23:00:00Z');
  const before = fixture(inviter);await before.login(signed({auth_date:String(middle/1000),start_param:'ref_GCWparent'}),middle);
  assert.equal(before.rows.get('gcwReferralCounts/parent').count,1);
  const after = fixture(inviter);await after.login(signed({auth_date:String(boundary/1000),start_param:'ref_GCWparent'}),boundary);
  assert.ok(after.rows.has('gcwTeams/parent/members/tg-12345'));assert.equal(after.rows.has('gcwReferralCounts/parent'),false);
});

test('group verification runs before registration or token minting, including every returning login',async()=>{
 let joined=false,checks=0;
 const f=fixture({},async()=>{checks++;if(!joined)throw Object.assign(Error('Join group first'),{code:'GROUP_MEMBERSHIP_REQUIRED'});});
 await assert.rejects(f.login());assert.equal(f.minted(),0);assert.equal(f.rows.has('gcwPlayers/tg-12345'),false);assert.equal(f.rows.has('gcwNotificationOutbox/registration-tg-12345'),false);
 joined=true;await f.login();await f.login();assert.equal(checks,3);assert.equal(f.minted(),2);
 joined=false;await assert.rejects(f.login());assert.equal(f.minted(),2);assert.equal(checks,4);
});
