import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverNotification, notifyApprovedDeposit } from '../server/notifications.mjs';
import { makeHandler } from '../api/notifications.mjs';

const now = Date.now();
const env = { REGISTRATION_NOTIFY_BOT_TOKEN: 'registration-test', DEPOSIT_NOTIFY_BOT_TOKEN: 'deposit-test', TELEGRAM_NOTIFY_CHAT_ID: 'test-chat' };
function fixture(initial = {}) {
  const rows = new Map(Object.entries(initial)); let queue = Promise.resolve();
  const db = { doc: path => path, runTransaction(fn) {
    const result = queue.then(async () => {
      const writes = [];
      const value = await fn({ get: async p => ({ exists: rows.has(p), data: () => structuredClone(rows.get(p)) }),
        create(p, d) { if (rows.has(p)) throw Error('Already exists'); writes.push([p,d]); }, set(p,d) { writes.push([p,d]); } });
      for (const [p,d] of writes) rows.set(p,d); return value;
    }); queue = result.catch(() => {}); return result;
  } };
  const calls = [], backend = { db, stamp: () => now };
  const options = { env, now, send: async (...args) => { calls.push(args); return { message_id: 123 }; } };
  return { rows, backend, calls, options };
}
const registration = { kind: 'registration', uid: 'member', name: 'Member', status: 'pending' };
const deposit = { kind: 'deposit', uid: 'member', name: 'Member', amount: 10000934, requestId: 'test', status: 'pending' };
test('separate bots receive committed events once, including concurrent delivery attempts', async () => {
  const f = fixture({ 'gcwNotificationOutbox/registration-member': registration, 'gcwNotificationOutbox/deposit-test': deposit });
  await Promise.all(Array.from({length:5}, () => deliverNotification(f.backend,'registration-member',f.options)));
  await deliverNotification(f.backend,'deposit-test',f.options);
  assert.equal(f.calls.length,2); assert.equal(f.calls[0][0],env.REGISTRATION_NOTIFY_BOT_TOKEN);
  assert.equal(f.calls[1][0],env.DEPOSIT_NOTIFY_BOT_TOKEN);
  assert.equal(f.calls[1][2].chat_id,'test-chat'); assert.match(f.calls[1][2].text,/10.000934 USDT/);
  assert.equal(f.rows.get('gcwNotificationOutbox/deposit-test').status,'sent');
});
test('missing configuration preserves pending events; ambiguous failures cannot double-send', async () => {
  const f=fixture({'gcwNotificationOutbox/registration-member':registration});
  await deliverNotification(f.backend,'registration-member',{...f.options,env:{}});
  assert.equal(f.calls.length,0);assert.equal(f.rows.get('gcwNotificationOutbox/registration-member').status,'pending');
  const options={...f.options,send:async()=>{f.calls.push('attempt');throw Error('network error');}};
  await deliverNotification(f.backend,'registration-member',options);
  await deliverNotification(f.backend,'registration-member',options);
  assert.equal(f.calls.length,1);assert.equal(f.rows.get('gcwNotificationOutbox/registration-member').status,'uncertain');
});
function approved() { return {
  'gcwRequests/test':{kind:'deposit',status:'confirmed',uid:'member',amount:10000934,updatedAt:now},
  'gcwPlayers/member':{name:'Member'},
  'gcwPlayers/member/ledger/review-test':{type:'Deposit approved',uid:'member',amount:10000934},
  'gcwAudit/review-test':{playerId:'member',before:[0,0,0,0],after:[10000934,0,10000934,0]},
  'gcwAdmins/admin':{enabled:true}
}; }
test('manual deposit notification requires committed ledger and balance audit, supports admin and member, deduplicates', async()=>{
  const f=fixture(approved());
  await notifyApprovedDeposit(f.backend,'test','outsider',f.options);assert.equal(f.calls.length,0);
  await Promise.all([notifyApprovedDeposit(f.backend,'test','admin',f.options),notifyApprovedDeposit(f.backend,'test','member',f.options)]);
  assert.equal(f.calls.length,1);
});
test('pending/rejected deposits, gifts, historical approvals and missing wallet credit never notify',async()=>{
  for(const mutate of [
    rows=>rows['gcwRequests/test'].status='pending',rows=>rows['gcwRequests/test'].status='rejected',
    rows=>rows['gcwPlayers/member/ledger/review-test'].source='admin-credit',
    rows=>rows['gcwRequests/test'].kind='withdraw',rows=>delete rows['gcwPlayers/member/ledger/review-test'],
    rows=>rows['gcwAudit/review-test'].after[0]=0,rows=>rows['gcwRequests/test'].updatedAt=now-3600000
  ]){
    const rows=approved();mutate(rows);const f=fixture(rows);
    await notifyApprovedDeposit(f.backend,'test','admin',f.options);assert.equal(f.calls.length,0);
    assert.equal(f.rows.has('gcwNotificationOutbox/deposit-test'),false);
  }
});
test('notification endpoint rejects missing/revoked authentication before reading deposits',async()=>{
  let reads=0;
  const handler=makeHandler({getServices:async()=>({auth:{verifyIdToken:async(token,revoked)=>{assert.equal(revoked,true);throw Error('revoked');}},db:{doc(){reads++;}}})});
  const request=authorization=>new Request('https://example.test/api/notifications',{method:'POST',headers:{'content-type':'application/json',...(authorization?{authorization}: {})},body:JSON.stringify({action:'deposit',id:'test'})});
  assert.equal((await handler.fetch(request())).status,401);
  assert.equal((await handler.fetch(request('Bearer '+ 'x'.repeat(25)))).status,401);assert.equal(reads,0);
});

test('a committed direct package payment reports activation rather than wallet credit',async()=>{
 const f=fixture({'gcwNotificationOutbox/deposit-plan':{...deposit,planName:'7 USDT plan'}});
 await deliverNotification(f.backend,'deposit-plan',f.options);
 assert.equal(f.calls.length,1);assert.match(f.calls[0][2].text,/đã kích hoạt gói/);assert.ok(!f.calls[0][2].text.includes('đã cộng vào số dư'));
});
