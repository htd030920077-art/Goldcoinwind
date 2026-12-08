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
  context.GWReview = {normalizeAddress:value=>value.toLowerCase()};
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
  test(file + ': only a currently active owned package unlocks withdrawal, including the free 25-friend reward', async () => {
    const {data,context,mock,event} = setup(file);
    const payments=context.GWSparkPaymentRepository(mock,{},()=> 'member',event);
    const address='0x'+'1'.repeat(40);
    data.get('gcwPlayers/member').deposited=10*SCALE;
    data.set('gcwSettings/payments',context.GWSparkPayments.DEFAULT);
    data.set('gcwWithdrawalWallets/'+address,{count:1});
    data.set('gcwWithdrawalWallets/'+address+'/members/member',{uid:'member'});
    const input={amount:'2',network:'BSC',address};
    await assert.rejects(payments.submitPayment('withdraw',input,'withdraw-1'),/active package is required/);
    assert.equal(data.has('gcwRequests/withdraw-1'),false);
    assert.equal(data.get('gcwPlayers/member').held,0);
    data.get('gcwPlayers/member').deposited=0;
    data.set('gcwInvestmentState/member',{active:['referral-contract']});
    data.set('gcwContracts/referral-contract',{uid:'member',packageId:'launch-referral-25',kind:'referral',funding:'gift',status:'active',startAt:Date.parse('2026-12-04T00:00:00Z'),periodMs:86400000,periods:2,paidPeriods:0});
    await payments.submitPayment('withdraw',input,'withdraw-1');
    assert.equal(data.get('gcwPlayers/member').held,2*SCALE);
    assert.equal(data.get('gcwPlayers/member').balance,18*SCALE);
    assert.equal(data.get('gcwRequests/withdraw-1').status,'pending');
    await payments.submitPayment('withdraw',input,'withdraw-1');
    assert.equal(data.get('gcwPlayers/member').held,2*SCALE);
  });
  test(file + ': completed, paused, revoked, expired and foreign contracts cannot unlock withdrawals',()=>{
    const {context}=setup(file),now=Date.parse('2026-12-04T12:00:00Z'),p={uid:'member',blocked:false,deposited:0},state={active:['c']};
    const c={id:'c',uid:'member',kind:'referral',status:'active',startAt:now-1000,periodMs:86400000,periods:2,paidPeriods:0};
    assert.equal(context.GWSparkFinance.withdrawEligible(p,state,[c]),true);
    for(const changed of [{status:'paused'},{status:'completed'},{status:'revoked'},{uid:'other'},{startAt:now-3*86400000},{paidPeriods:2}])assert.equal(context.GWSparkFinance.withdrawEligible(p,state,[{...c,...changed}]),false);
  });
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
  test(file + ': manual deposits no longer pay commissions; legacy withdrawal eligibility stays valid', async () => {
    const {payments,data,context}=setup(file);
    data.get('gcwPlayers/member').parent='f1';
    for(const [uid,parent]of [['f1','f2'],['f2','f3'],['f3','']])data.set('gcwPlayers/'+uid,{...data.get('gcwPlayers/member'),uid,parent,balance:0,deposited:0});
    await payments.reviewPayment('deposit','confirmed','Confirmed deposit',hash);
    data.set('gcwRequests/second',{uid:'member',kind:'deposit',network:'BSC',amount:10*SCALE,status:'pending',txid:''});
    await payments.reviewPayment('second','confirmed','Confirmed second','0x'+'b'.repeat(64));
    await payments.reviewPayment('second','confirmed','Confirmed second','0x'+'b'.repeat(64));
    assert.equal(data.get('gcwPlayers/f1').balance,0);
    assert.equal(data.get('gcwPlayers/f2').balance,0);
    assert.equal(data.get('gcwPlayers/f3').balance,0);
    assert.equal(context.GWSparkFinance.withdrawEligible({uid:'member',deposited:SCALE},{firstOrderId:'legacy',firstInvestmentCost:0},[]),false);
    assert.equal(context.GWSparkFinance.withdrawEligible({deposited:SCALE},{firstOrderId:'',firstInvestmentCost:0}),false);
  });

  test(file + ': legacy paid package approvals pay purchase commissions without requiring a deposit and skip already commissioned linked deposits', async()=>{
    for(const previouslyPaid of [false,true]){
      const {investments,data,context,mock,event}=setup(file);data.get('gcwPlayers/member').parent='f1';
      data.set('gcwPlayers/f1',{...data.get('gcwPlayers/member'),uid:'f1',parent:'',balance:0});
      await investments.requestPackage(context.GWSparkFinance.SPECIAL,0,'legacy-purchase');
      if(previouslyPaid)data.set('gcwDepositCommissions/legacy-purchase',{uid:'member'});
      const admin=context.GWSparkInvestmentRepository(mock,{},()=>'admin',event);
      await admin.reviewPackage('legacy-purchase','approved','Approve purchased plan');
      await admin.reviewPackage('legacy-purchase','approved','Approve purchased plan');
      assert.equal(data.get('gcwPlayers/f1').balance,previouslyPaid?0:SCALE);
    }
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
    assert.equal(contract.maturityAt,Date.parse('2026-12-09T23:00:00Z'));
    data.set('gcwOrders/legacy',{uid:'member',packageId:special,kind:'special',cost:5*SCALE,status:'pending',name:'Special 5 USDT · 7.5 USDT on 10 Dec 2026'});
    await admin.reviewPackage('legacy','approved','Approve existing order');
    assert.equal(data.get('gcwContracts/order-legacy').totalPayout,7.5*SCALE);
    assert.match(data.get('gcwContracts/order-legacy').name,/Special 5 USDT/);
  });
}
