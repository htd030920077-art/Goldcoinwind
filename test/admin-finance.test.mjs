import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const root = new URL('../', import.meta.url);
const SCALE = 1_000_000;
const hash = '0x' + 'a'.repeat(64);
function setup(file) {
  const html = fs.readFileSync(new URL(file, root), 'utf8');
  class Clock extends Date { static now() { return Date.parse('2026-12-04T12:00:00Z'); } }
  const context = vm.createContext({Date: Clock, structuredClone, crypto: {randomUUID: () => 'random-audit'}});
  context.window = context;
  for (const name of ['spark-domain.js', 'spark-investments.js', 'spark-payments.js', 'spark-extensions.js', 'spark-repository.js']) {
    const tag = '<script data-source="' + name + '">', start = html.indexOf(tag);
    vm.runInContext(html.slice(start + tag.length, html.indexOf('</script>', start)), context);
  }
  const data = new Map(), copy = x => x === undefined ? undefined : structuredClone(x);
  const snapshot = key => ({exists: () => data.has(key), data: () => copy(data.get(key))});
  const mock = {
    doc: (_db, ...parts) => parts.join('/'),
    serverTimestamp: () => Clock.now(),
    getDoc: async key => snapshot(key),
    collection: (_db, ...parts) => parts.join('/'),
    where: () => ({}), query: key => key, getDocs: async () => ({docs: []}),
    runTransaction: async (_db, fn) => {
      const writes = [];
      const result = await fn({
        get: async key => { assert.equal(writes.length, 0, 'Firestore reads must precede writes'); return snapshot(key); },
        set: (key, value) => writes.push([key, copy(value)]),
        update: (key, value) => writes.push([key, {...copy(data.get(key)), ...copy(value)}]),
      });
      for (const [key, value] of writes) data.set(key, value);
      return result;
    },
  };
  const event = (kind, playerId, reason, before = [], after = []) => ({kind, playerId, reason, before, after, actor:'admin',createdAt:Clock.now()});
  const player = {uid:'member',name:'Member',balance:20*SCALE,held:0,deposited:0,withdrawn:0,revision:0,parent:'',blocked:false};
  data.set('gcwPlayers/member', player);
  data.set('gcwRequests/deposit', {uid:'member',kind:'deposit',network:'BSC',amount:10*SCALE,status:'pending',txid:''});
  data.set('gcwSettings/public', {config:{specialEnabled:true},packages:[]});
  return {html,context,data,mock,event,
    payments:context.GWSparkPaymentRepository(mock, {}, ()=>'admin', event),
    investments:context.GWSparkInvestmentRepository(mock, {}, ()=>'member', event)};
}

for (const file of ['index.html', 'adminandanh.html']) {
  test(file + ': direct deposit credits once with audit, and cannot bypass withdrawal review', async () => {
    const {payments,data} = setup(file);
    await payments.reviewPayment('deposit','confirmed','Manual approval','',false,'direct');
    assert.equal(data.get('gcwPlayers/member').balance,30*SCALE);
    assert.equal(data.get('gcwRequests/deposit').reviewMode,'direct');
    assert.equal(data.get('gcwRequests/deposit').paidTxid,'');
    assert.equal(data.get('gcwAudit/direct-review-deposit').kind,'deposit-direct-approval');
    await payments.reviewPayment('deposit','confirmed','Manual approval','',false,'direct');
    assert.equal(data.get('gcwPlayers/member').balance,30*SCALE);
    data.set('gcwRequests/withdraw', {uid:'member',kind:'withdraw',network:'BSC',amount:SCALE,status:'pending'});
    await assert.rejects(payments.reviewPayment('withdraw','confirmed','Manual approval','',false,'direct'),/chỉ áp dụng/);
  });
  test(file + ': verified review still requires TXID and prevents reuse across both paths', async () => {
    const {payments,data} = setup(file);
    await assert.rejects(payments.reviewPayment('deposit','confirmed','Verified deposit',''),/mã giao dịch/);
    assert.equal(data.get('gcwPlayers/member').balance,20*SCALE);
    await payments.reviewPayment('deposit','confirmed','Verified deposit',hash);
    assert.equal(data.get('gcwRequests/deposit').reviewMode,'verified');
    data.set('gcwRequests/duplicate',{...data.get('gcwRequests/deposit'),status:'pending',txid:hash});
    await assert.rejects(payments.reviewPayment('duplicate','confirmed','Manual duplicate','',false,'direct'),/ghi nhận trước/);
    assert.equal(data.get('gcwPlayers/member').balance,30*SCALE);
  });
  test(file + ': new special costs 10 and pays 15; pending legacy order still pays 7.5', async () => {
    const {investments,data,context,mock,event} = setup(file);
    const special = context.GWSparkFinance.SPECIAL;
    await investments.requestPackage(special,0,'new-special');
    assert.equal(data.get('gcwOrders/new-special').cost,10*SCALE);
    const admin = context.GWSparkInvestmentRepository(mock,{},()=>'admin',event);
    await admin.reviewPackage('new-special','approved','Approve special plan');
    const contract = data.get('gcwContracts/order-new-special');
    assert.equal(contract.principal,10*SCALE);
    assert.equal(contract.totalPayout,15*SCALE);
    assert.equal(contract.maturityAt,Date.parse('2026-12-07T23:00:00Z'));
    data.set('gcwOrders/legacy',{uid:'member',packageId:special,kind:'special',cost:5*SCALE,status:'pending',name:'Special 5 USDT · 7.5 USDT on 08 Dec 2026'});
    await admin.reviewPackage('legacy','approved','Approve existing order');
    assert.equal(data.get('gcwContracts/order-legacy').totalPayout,7.5*SCALE);
    assert.match(data.get('gcwContracts/order-legacy').name,/Special 5 USDT/);
  });
  test(file + ': admin credits are distinct from deposits and replay safely', async () => {
    const {context,mock,data} = setup(file);
    const repo = context.GWSparkRepository(mock,{},()=>'admin');
    const values = {amount:'2',reason:'Support credit'};
    await repo.giftMoney('member',values,0,'gift-1');
    await repo.giftMoney('member',values,0,'gift-1');
    assert.equal(data.get('gcwPlayers/member').balance,22*SCALE);
    assert.equal(data.get('gcwPlayers/member').deposited,0);
    assert.equal(data.get('gcwPlayers/member/ledger/gift-1').type,'Balance credit');
    assert.equal(data.get('gcwPlayers/member/ledger/gift-1').commissionable,false);
    assert.equal(data.get('gcwAudit/gift-1').actor,'admin');
  });
}
