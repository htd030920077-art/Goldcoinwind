import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

function script(html, name) {
  const tag = '<script data-source="' + name + '">';
  const start = html.indexOf(tag);
  assert.ok(start >= 0, name);
  return html.slice(start + tag.length, html.indexOf('</script>', start));
}
const playerHTML = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const adminHTML = readFileSync(new URL('../adminandanh.html', import.meta.url), 'utf8');

function fixture() {
  const state = new Map([['gcwPlayers/tg-12345', {
    uid: 'tg-12345', balance: 2000000, held: 1000000, deposited: 4000000,
    withdrawn: 3000000, revision: 5, lastAuditId: ''
  }]]);
  const context = vm.createContext({ window: {}, structuredClone });
  vm.runInContext(script(playerHTML, 'spark-domain.js'), context);
  context.GWSparkDomain = context.window.GWSparkDomain;
  context.GWSparkExtensions = () => ({});
  vm.runInContext(script(playerHTML, 'spark-repository.js'), context);
  vm.runInContext(script(playerHTML, 'ledger-events.js'), context);
  const fs = {
    doc(db, ...parts) { return parts.join('/'); }, serverTimestamp: () => 100,
    async runTransaction(db, fn) {
      const writes = [];
      const result = await fn({
        get: async key => ({ exists: () => state.has(key), data: () => structuredClone(state.get(key)) }),
        update: (key, values) => writes.push([key, { ...state.get(key), ...values }]),
        set: (key, values) => writes.push([key, values])
      });
      for (const [key, values] of writes) state.set(key, structuredClone(values));
      return result;
    }
  };
  let actor = 'administrator';
  const repository = context.window.GWSparkRepository(fs, {}, () => actor);
  return { state, repository, ledger: context.window.GWLedger, actor: value => actor = value };
}

test('admin credit updates only available balance and writes a truthful immutable receipt', async () => {
  const f = fixture();
  await f.repository.adminCredit('tg-12345', { amount: '1.234567', reason: 'Hỗ trợ thành viên' }, 5, 'CREDIT-test');
  const p = f.state.get('gcwPlayers/tg-12345');
  assert.equal(p.balance, 3234567);
  assert.equal(p.held, 1000000); assert.equal(p.deposited, 4000000); assert.equal(p.withdrawn, 3000000);
  assert.equal(p.revision, 6);
  const receipt = f.state.get('gcwPlayers/tg-12345/ledger/CREDIT-test');
  assert.equal(receipt.type, 'Admin credit'); assert.equal(receipt.source, 'admin-credit');
  assert.equal(receipt.actor, 'administrator'); assert.equal(receipt.commissionable, false);
  assert.equal(f.state.get('gcwAudit/CREDIT-test').kind, 'admin-credit');
  assert.ok(![...f.state.keys()].some(key => /gcwRequests|commissions|gcwTeams|gcwReferralCounts/.test(key)));
});
test('retrying the same credit is idempotent; modified replay or another actor is rejected', async () => {
  const f = fixture(), input = { amount: '3', reason: 'Cộng số dư hỗ trợ' };
  await f.repository.adminCredit('tg-12345', input, 5, 'CREDIT-once');
  await f.repository.adminCredit('tg-12345', input, 5, 'CREDIT-once');
  assert.equal(f.state.get('gcwPlayers/tg-12345').balance, 5000000);
  await assert.rejects(f.repository.adminCredit('tg-12345', { ...input, amount: '4' }, 5, 'CREDIT-once'));
  f.actor('other-admin');
  await assert.rejects(f.repository.adminCredit('tg-12345', input, 5, 'CREDIT-once'));
});
test('stale balances, invalid amounts and invalid IDs never leave partial credit writes', async () => {
  for (const [amount, revision, operation] of [['0', 5, 'CREDIT-zero'], ['0.0000001', 5, 'CREDIT-round'], ['2', 4, 'CREDIT-stale'], ['1', 5, '../wrong']]) {
    const f = fixture();
    await assert.rejects(f.repository.adminCredit('tg-12345', { amount, reason: 'Hỗ trợ' }, revision, operation));
    assert.equal(f.state.get('gcwPlayers/tg-12345').balance, 2000000); assert.equal(f.state.size, 1);
  }
});
test('legacy gift rows are presented as admin credits; only real confirmed deposits get deposit notifications', () => {
  const f = fixture();
  assert.equal(f.ledger.isAdminCredit({ type: 'Deposit approved', source: 'admin-gift' }), true);
  assert.equal(f.ledger.isRealDeposit({ type: 'Deposit approved', source: 'admin-gift' }), false);
  assert.equal(f.ledger.isRealDeposit({ type: 'Admin credit', source: 'admin-credit' }), false);
  assert.equal(f.ledger.isRealDeposit({ type: 'Deposit approved' }), true);
});
test('admin and player use identical financial modules, rules and Telegram profile validators', () => {
  for (const name of ['firebase-config.js', 'spark-domain.js', 'spark-investments.js', 'spark-launch.js',
    'spark-payments.js', 'spark-extensions.js', 'spark-review.js', 'spark-repository.js', 'ledger-events.js']) {
    assert.equal(script(adminHTML, name), script(playerHTML, name), name);
  }
  const rules = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  for (const html of [adminHTML, playerHTML]) {
    const match = html.match(/window\.GWSparkBundledRules=("(?:[^"\\]|\\.)*");/);
    assert.equal(JSON.parse(match[1]), rules);
  }
  assert.ok(script(adminHTML, 'spark-client.js').includes('au.signInWithEmailAndPassword'));
  assert.ok(script(playerHTML, 'spark-client.js').includes('au.signInWithCustomToken'));
});
