import test from 'node:test';
import assert from 'node:assert/strict';
import { createOrder, verifyTransfer, creditOrder, checkOrder, dismissOrder, lookupPayment, TOKEN, TRANSFER } from '../server/bep20.mjs';
import { makeHandler } from '../api/bep20-deposit.mjs';

const now = Date.parse('2026-12-04T00:00:00Z'), id = 'BEP-11111111-1111-1111-1111-111111111111';
const otherID = 'BEP-22222222-2222-2222-2222-222222222222';
const txHash = '0x' + 'a'.repeat(64), blockHash = '0x' + 'b'.repeat(64), destination = '0x' + '1'.repeat(40);
const profile = parent => ({ uid: 'member', name: 'Member', parent, balance: 0, deposited: 0, held: 0, withdrawn: 0, revision: 0, blocked: false, createdAt: 1 });
function fixture() {
 const rows = new Map(Object.entries({
  'gcwPlayers/member':profile('f1'),'gcwPlayers/other':profile(''),
  'gcwPlayers/f1':profile('f2'),'gcwPlayers/f2':profile('f3'),'gcwPlayers/f3':profile(''),
  'gcwSettings/public':{config:{autoBep20Enabled:true,specialEnabled:true}},'gcwSettings/control':{mode:'open'},
  'gcwSettings/payments':{minDeposit:3000000,maxDeposit:3000000000,addresses:{BSC:destination}}
 }));
 let queue = Promise.resolve();
 const snapshot = path => ({exists:rows.has(path),data:()=>structuredClone(rows.get(path))});
 const ref = path => ({path,get:async()=>snapshot(path)});
 const db = {doc:ref,runTransaction(fn){const result=queue.then(async()=>{
   const writes=[];const value=await fn({get:async r=>snapshot(r.path),create:(r,d)=>writes.push(['create',r.path,d]),
     set:(r,d,options)=>writes.push([options?.merge?'merge':'set',r.path,d]),update:(r,d)=>writes.push(['update',r.path,d])});
   const next=new Map(rows);for(const [mode,key,data] of writes){if(mode==='create'&&next.has(key))throw Error('Already exists');if(mode==='update'&&!next.has(key))throw Error('Missing');next.set(key,structuredClone(['merge','update'].includes(mode)?{...next.get(key),...data}:data));}
   rows.clear();for(const [key,value]of next)rows.set(key,value);return value;
 });queue=result.catch(()=>{});return result;}};
 const queries=[];db.collection=name=>{
  function query(filters=[],cap=50){return {where:(field,operator,value)=>{assert.equal(operator,'==');return query([...filters,[field,value]],cap);},limit:n=>query(filters,n),get:async()=>{queries.push({name,filters});return {docs:[...rows.entries()].filter(([path,data])=>path.startsWith(name+'/')&&!path.slice(name.length+1).includes('/')&&filters.every(([field,value])=>data[field]===value)).slice(0,cap).map(([path,data])=>({id:path.split('/').pop(),data:()=>structuredClone(data)}))};}};}return query();
 };
 const stamp=()=>now;
 const order={id,uid:'member',amountDue:5000123,requestedAmount:5000000,address:destination,createdAtMs:now,expiresAtMs:now+1800000,startBlock:100,scanCursor:100,status:'pending'};
 let receipt={transactionHash:txHash,status:'0x1',blockNumber:'0x65',blockHash,logs:[{address:TOKEN,transactionHash:txHash,blockHash,logIndex:'0x2',topics:[TRANSFER,'0x'+'0'.repeat(64),'0x'+destination.slice(2).padStart(64,'0')],data:'0x'+(5000123n*1000000000000n).toString(16)}]};
 let head='0x70',chain='0x38',canonical={hash:blockHash,timestamp:'0x'+BigInt((now+1000)/1000).toString(16)};
 const rpc=async(method)=>{switch(method){case'eth_chainId':return chain;case'eth_call':return'0x12';case'eth_blockNumber':return head;case'eth_getTransactionReceipt':return structuredClone(receipt);case'eth_getBlockByNumber':return canonical;case'eth_getLogs':return structuredClone(receipt.logs);default:throw Error(method)}};
 return {rows,db,stamp,order,rpc,queries,receipt:()=>receipt,setReceipt:r=>receipt=r,setHead:h=>head=h,setChain:c=>chain=c,setCanonical:c=>canonical=c};
}
test('exact payment verification rejects wrong chain, asset, recipient, amount, failed/old/reorged transfers',async()=>{
 const f=fixture();assert.equal((await verifyTransfer({...f,txHash})).pending,false);
 for(const change of [r=>r.status='0x0',r=>r.blockNumber='0x64',r=>r.logs[0].address='0x'+'2'.repeat(40),r=>r.logs[0].topics[2]='0x'+'3'.repeat(64),r=>r.logs[0].data='0x1',r=>r.logs.push({...r.logs[0]})]){
  const g=fixture(),r=g.receipt();change(r);g.setReceipt(r);await assert.rejects(verifyTransfer({...g,txHash}));assert.equal(g.rows.get('gcwPlayers/member').balance,0);
 }
 const g=fixture();g.setChain('0x1');await assert.rejects(verifyTransfer({...g,txHash}));
 const h=fixture();h.setCanonical({hash:'0x'+'c'.repeat(64),timestamp:'0x1'});await assert.rejects(verifyTransfer({...h,txHash}));
 const late=fixture();late.setCanonical({hash:blockHash,timestamp:'0x'+BigInt((now+1801000)/1000).toString(16)});await assert.rejects(verifyTransfer({...late,txHash}));
 f.setHead('0x66');assert.deepEqual(await verifyTransfer({...f,txHash}),{pending:true,confirmations:2});
});
test('invoice reserves a unique exact amount, attaches only to authenticated member, and never credits on creation',async()=>{
 const f=fixture();f.setHead('0x64');
 const [a,b]=await Promise.all([createOrder({...f,uid:'member',id,value:'10',packageId:'special-dec5-2026',now,random:()=>123}),createOrder({...f,uid:'member',id,value:'10',packageId:'special-dec5-2026',now,random:()=>123})]);
 assert.equal(a.id,b.id);assert.equal(a.amountDue,10000123);assert.equal(a.paymentUri.includes('10000123000000000000'),true);
 assert.equal(f.rows.get('gcwPlayers/member').balance,0);
 let salt=122;const other=await createOrder({...f,uid:'other',id:otherID,value:'10',packageId:'special-dec5-2026',now,random:()=>++salt});
 assert.equal(other.amountDue,10000124);assert.equal(f.rows.get('gcwPlayers/other').balance,0);
 await assert.rejects(createOrder({...f,uid:'other',id,value:'6',now,random:()=>125}));
});
test('confirmed transfer credits the full received amount once, records receipt, without paying deposit commissions',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,f.order);const proof=await verifyTransfer({...f,txHash});
 const [a,b]=await Promise.all([creditOrder({...f,uid:'member',id,proof}),creditOrder({...f,uid:'member',id,proof})]);
 assert.equal(a.status,'confirmed');assert.equal(b.status,'confirmed');assert.equal(f.rows.get('gcwPlayers/member').balance,5000123);
 assert.equal(f.rows.get('gcwNotificationOutbox/deposit-'+id).amount,5000123);assert.equal(f.rows.get('gcwNotificationOutbox/deposit-'+id).status,'pending');
 assert.equal(f.rows.get('gcwPlayers/member').deposited,5000123);assert.equal(f.rows.get('gcwPlayers/member').revision,1);
 assert.equal(f.rows.get('gcwPlayers/f1').balance,0);assert.equal(f.rows.get('gcwPlayers/f2').balance,0);assert.equal(f.rows.get('gcwPlayers/f3').balance,0);
 assert.equal(f.rows.get('gcwTeamStats/f1').fundedCount,1);assert.equal(f.rows.get('gcwRequests/'+id).status,'confirmed');
 f.rows.set('gcwBep20Orders/'+otherID,{...f.order,id:otherID});
 await assert.rejects(creditOrder({...f,uid:'member',id:otherID,proof}),/đã được ghi nhận/);
 const secondHash='0x'+'d'.repeat(64);await creditOrder({...f,uid:'member',id:otherID,proof:{...proof,txHash:secondHash}});
 assert.equal(f.rows.get('gcwPlayers/member').balance,10000246);assert.equal(f.rows.get('gcwPlayers/f1').balance,0);
 assert.equal(f.rows.get('gcwTeamStats/f1').fundedCount,1);
});
test('scan identifies a transfer but other users, blocked accounts and insufficient confirmation cannot credit it',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,f.order);
 await assert.rejects(checkOrder({...f,uid:'other',id,now}),/Không tìm thấy/);
 assert.equal((await checkOrder({...f,uid:'member',id,now})).status,'confirmed');
 const b=fixture();b.rows.set('gcwBep20Orders/'+id,b.order);b.rows.get('gcwPlayers/member').blocked=true;
 await assert.rejects(checkOrder({...b,uid:'member',id,now}));assert.equal(b.rows.get('gcwPlayers/member').balance,0);
});
test('HTTP authenticates revoked-aware Firebase tokens, ignores spoofed UID and requires server-generated proofs',async()=>{
 const f=fixture();f.setHead('0x64');let checks=0;
 const handler=makeHandler({getServices:async()=>({...f,auth:{async verifyIdToken(token,revoked){checks++;assert.equal(revoked,true);return{uid:'member'};}}}),getRPC:()=>f.rpc});
 const req=(body,auth=true)=>handler.fetch(new Request('https://test/api/bep20-deposit',{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+'x'.repeat(30)}:{})},body:JSON.stringify(body)}));
 assert.equal((await req({action:'create'},false)).status,401);assert.equal(checks,0);
 const created=await req({action:'create',id,amount:'10',packageId:'special-dec5-2026',uid:'other',proof:{pending:false}});assert.equal(created.status,200);assert.equal((await created.json()).uid,'member');
 assert.equal((await req({action:'credit',proof:{pending:false}})).status,400);
 assert.equal((await req({action:'check',id})).status,429);
 assert.equal(f.rows.get('gcwPlayers/member').balance,0);
});

test('the configured maximum can use an exact amount and an expired completed scan stops repeated log queries',async()=>{
 const f=fixture();f.setHead('0x64');f.rows.get('gcwSettings/public').packages=[{id:'top',name:'Top',cost:3000000000,enabled:true}];const top=await createOrder({...f,uid:'member',id,value:'3000',packageId:'top',now:globalThis.GWPlans.OPEN_AT+1});assert.equal(top.amountDue,3000000000);
 const g=fixture();g.rows.set('gcwBep20Orders/'+id,g.order);g.setCanonical({hash:blockHash,timestamp:'0x'+BigInt((now+1801000)/1000).toString(16)});
 let logs=0;const rpc=async(m,p)=>{if(m==='eth_getLogs'){logs++;return [];}return g.rpc(m,p);};
 const first=await checkOrder({...g,rpc,uid:'member',id,now:now+1802000});assert.equal(first.expired,true);assert.equal(first.searchComplete,true);
 await checkOrder({...g,rpc,uid:'member',id,now:now+1802000});assert.equal(logs,1);assert.equal(g.rows.get('gcwPlayers/member').balance,0);
});

test('verified package payments activate once, never increase cash balance, and pay purchase commissions once',async()=>{
 const f=fixture(),createdAt=globalThis.GWPlans.OPEN_AT+1000,activatedAt=createdAt+60000;f.rows.get('gcwPlayers/member').balance=2000000;
 const invoice=await createOrder({...f,uid:'member',id,value:'7',packageId:'daily-7-v1',now:createdAt,random:()=>123});
 assert.equal(f.rows.has('gcwContracts/order-'+id),false);assert.equal(f.rows.get('gcwInvestmentState/member').active.length,0);
 assert.equal(f.rows.get('gcwInvestmentState/member').depositReservation.id,id);
 const proof={pending:false,amount:invoice.amountDue,txHash,block:101,blockHash,logIndex:2,confirmations:12};
 const pending=await creditOrder({...f,uid:'member',id,proof:{pending:true,confirmations:2}});assert.equal(pending.pending,true);assert.equal(f.rows.has('gcwContracts/order-'+id),false);
 const [a,b]=await Promise.all([creditOrder({...f,stamp:()=>activatedAt,uid:'member',id,proof}),creditOrder({...f,stamp:()=>activatedAt,uid:'member',id,proof})]);
 assert.equal(a.status,'confirmed');assert.equal(b.status,'confirmed');assert.equal(f.rows.get('gcwPlayers/member').balance,2000000);
 assert.equal(f.rows.get('gcwPlayers/member').deposited,7000123);
 const contract=f.rows.get('gcwContracts/order-'+id);assert.equal(contract.packageId,'daily-7-v1');assert.equal(contract.periodAmount,420000);assert.equal(contract.periods,50);assert.equal(contract.startAt,activatedAt);assert.equal(contract.funding,'deposit');
 assert.deepEqual(f.rows.get('gcwInvestmentState/member').active,['order-'+id]);assert.equal(f.rows.get('gcwInvestmentState/member').depositReservation,null);
 assert.equal(f.rows.get('gcwPlayers/f1').balance,700000);assert.equal(f.rows.get('gcwPlayers/f2').balance,210000);assert.equal(f.rows.get('gcwPlayers/f3').balance,140000);
 assert.equal(f.rows.get('gcwPlayers/member/ledger/bep20-'+id).amount,0);assert.equal(f.rows.get('gcwNotificationOutbox/deposit-'+id).planName,contract.name);
});
test('new invoices reject arbitrary cash amounts, mismatched tiers, changed idempotent details and full slots',async()=>{
 const now=globalThis.GWPlans.OPEN_AT+1;
 for(const args of [{value:'7'},{value:'8',packageId:'daily-7-v1'},{value:'7',packageId:'missing'}]){
  const f=fixture();await assert.rejects(createOrder({...f,uid:'member',id,now,...args}));assert.equal(f.rows.has('gcwBep20Orders/'+id),false);assert.equal(f.rows.has('gcwInvestmentState/member'),false);
 }
 const f=fixture();f.rows.set('gcwInvestmentState/member',{uid:'member',active:['one','two','three']});await assert.rejects(createOrder({...f,uid:'member',id,now,value:'7',packageId:'daily-7-v1'}));
});
test('slot reservations survive expiry until the chain is fully scanned, then release without giving a package or cash',async()=>{
 const f=fixture(),now=globalThis.GWPlans.OPEN_AT+1000;
 await createOrder({...f,uid:'member',id,value:'7',packageId:'daily-7-v1',now,random:()=>123});
 await assert.rejects(createOrder({...f,uid:'member',id:otherID,value:'7',packageId:'daily-7-v1',now:now+1800001,random:()=>124}),/kiểm tra đơn nạp cũ/);
 f.setCanonical({hash:blockHash,timestamp:'0x'+BigInt((now+1801000)/1000).toString(16)});
 f.setHead('0x80');const rpc=async(m,p)=>m==='eth_getLogs'?[]:f.rpc(m,p);
 await checkOrder({...f,rpc,uid:'member',id,now:now+1802000});assert.equal(f.rows.get('gcwInvestmentState/member').depositReservation,null);assert.equal(f.rows.get('gcwBep20Orders/'+id).status,'expired');assert.equal(f.rows.has('gcwContracts/order-'+id),false);assert.equal(f.rows.get('gcwPlayers/member').balance,0);
});

test('old legacy invoices can be dismissed immediately without deleting receipts or changing balances',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,f.order);f.rows.set('gcwBep20Pending/member',{id,expiresAtMs:f.order.expiresAtMs});f.rows.set('gcwPlayers/member/ledger/existing',{amount:123,type:'Package return'});
 const args={...f,uid:'member',id,now:f.order.expiresAtMs+1,rpc:async()=>{throw Error('legacy dismissal must not need RPC');}};
 const a=await dismissOrder(args),b=await dismissOrder(args);assert.equal(a.dismissed,true);assert.equal(b.dismissed,true);
 assert.equal(f.rows.get('gcwBep20Orders/'+id).status,'pending');assert.equal(f.rows.get('gcwBep20Pending/member').id,'');assert.equal(f.rows.get('gcwPlayers/member').balance,0);assert.equal(f.rows.get('gcwPlayers/member/ledger/existing').amount,123);
 const fresh=await createOrder({...f,uid:'member',id:otherID,now:args.now,value:'10',packageId:'special-dec5-2026',random:()=>456});assert.equal(fresh.id,otherID);
});
test('live, foreign and nonexistent invoices cannot be dismissed',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,f.order);
 await assert.rejects(dismissOrder({...f,uid:'member',id,now}),e=>e.status===409);
 await assert.rejects(dismissOrder({...f,uid:'other',id,now:now+3600000}),e=>e.status===404);
 await assert.rejects(dismissOrder({...f,uid:'member',id:otherID,now:now+3600000}),e=>e.status===404);
 assert.equal(f.rows.get('gcwBep20Orders/'+id).dismissedAt,undefined);
});
test('dismissing a confirmed invoice preserves receipts, packages and a newer pending reservation',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,{...f.order,status:'confirmed'});f.rows.set('gcwBep20Pending/member',{id:otherID,expiresAtMs:now+3600000});f.rows.set('gcwInvestmentState/member',{uid:'member',active:['paid-package'],depositReservation:{id:otherID}});f.rows.set('gcwTransfers/BSC-'+txHash,{uid:'member',requestId:id});
 await dismissOrder({...f,uid:'member',id,now});assert.equal(f.rows.get('gcwBep20Orders/'+id).status,'confirmed');assert.ok(f.rows.has('gcwTransfers/BSC-'+txHash));assert.equal(f.rows.get('gcwBep20Pending/member').id,otherID);assert.equal(f.rows.get('gcwInvestmentState/member').depositReservation.id,otherID);assert.deepEqual(f.rows.get('gcwInvestmentState/member').active,['paid-package']);
});
test('an expired package invoice must finish scanning before dismissal releases its slot',async()=>{
 const f=fixture(),created=globalThis.GWPlans.OPEN_AT+1000;
 await createOrder({...f,uid:'member',id,value:'7',packageId:'daily-7-v1',now:created,random:()=>123});
 const noLogs=async(m,p)=>m==='eth_getLogs'?[]:f.rpc(m,p);
 await assert.rejects(dismissOrder({...f,rpc:noLogs,uid:'member',id,now:created+1800001}),e=>e.status===409);
 assert.equal(f.rows.get('gcwInvestmentState/member').depositReservation.id,id);assert.equal(f.rows.get('gcwBep20Orders/'+id).dismissedAt,undefined);
 f.setHead('0x80');f.setCanonical({hash:blockHash,timestamp:'0x'+BigInt((created+1801000)/1000).toString(16)});
 const done=await dismissOrder({...f,rpc:noLogs,uid:'member',id,now:created+1802000});assert.equal(done.dismissed,true);assert.equal(f.rows.get('gcwBep20Orders/'+id).status,'expired');assert.equal(f.rows.get('gcwInvestmentState/member').depositReservation,null);assert.equal(f.rows.has('gcwContracts/order-'+id),false);assert.equal(f.rows.get('gcwPlayers/member').balance,0);
});
test('a real timely payment found while dismissing activates the package before the bill is archived',async()=>{
 const f=fixture(),created=globalThis.GWPlans.OPEN_AT+1000;
 await createOrder({...f,uid:'member',id,value:'7',packageId:'daily-7-v1',now:created,random:()=>123});
 const receipt=f.receipt();receipt.blockNumber='0x71';receipt.logs[0].data='0x'+(7000123n*1000000000000n).toString(16);f.setHead('0x80');f.setCanonical({hash:blockHash,timestamp:'0x'+BigInt((created+1000)/1000).toString(16)});
 const done=await dismissOrder({...f,uid:'member',id,now:created+1802000});assert.equal(done.status,'confirmed');assert.equal(done.dismissed,true);assert.equal(f.rows.get('gcwContracts/order-'+id).status,'active');assert.equal(f.rows.get('gcwPlayers/member').balance,0);assert.ok(f.rows.has('gcwTransfers/BSC-'+txHash));assert.ok(f.rows.has('gcwNotificationOutbox/deposit-'+id));
});
test('the dismiss endpoint verifies authentication and does not trust a spoofed member ID',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,f.order);const handler=makeHandler({getServices:async()=>({...f,auth:{verifyIdToken:async(token,revoked)=>{assert.equal(revoked,true);return {uid:'other'};}}}),getRPC:()=>f.rpc});
 const req=token=>handler.fetch(new Request('https://test/api/bep20-deposit',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+'x'.repeat(30)}:{})},body:JSON.stringify({action:'dismiss',id,uid:'member'})}));
 assert.equal((await req(false)).status,401);assert.equal((await req(true)).status,404);assert.equal(f.rows.get('gcwBep20Orders/'+id).dismissedAt,undefined);
});

test('dismissing an old bill allows immediate creation of a fresh invoice without resetting check/create protection',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,f.order);f.rows.set('gcwBep20Rate/member',{lastAt:Date.now()});
 const handler=makeHandler({getServices:async()=>({...f,auth:{verifyIdToken:async()=>({uid:'member'})}}),getRPC:()=>f.rpc});
 const req=body=>handler.fetch(new Request('https://test/api/bep20-deposit',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+'x'.repeat(30)},body:JSON.stringify(body)}));
 assert.equal((await req({action:'dismiss',id})).status,200);
 assert.equal((await req({action:'create',id:otherID,amount:'10',packageId:'special-dec5-2026'})).status,200);
 assert.equal((await req({action:'create',id:otherID,amount:'10',packageId:'special-dec5-2026'})).status,429);
});

test('TXID lookup automatically matches only the caller invoice and activates the frozen package exactly once',async()=>{
 const f=fixture(),created=globalThis.GWPlans.OPEN_AT+1000;
 await createOrder({...f,uid:'member',id,value:'7',packageId:'daily-7-v1',now:created,random:()=>123});
 const r=f.receipt();r.blockNumber='0x71';r.logs[0].data='0x'+(7000123n*1000000000000n).toString(16);f.setHead('0x80');f.setCanonical({hash:blockHash,timestamp:'0x'+BigInt((created+1000)/1000).toString(16)});
 const [a,b]=await Promise.all([lookupPayment({...f,uid:'member',txHash}),lookupPayment({...f,uid:'member',txHash})]);
 assert.equal(a.lookupStatus,'fulfilled');assert.equal(b.lookupStatus,'fulfilled');assert.equal(a.id,id);assert.equal(f.rows.get('gcwPlayers/member').balance,0);assert.equal(f.rows.get('gcwPlayers/f1').balance,700000);
 assert.equal([...f.rows.keys()].filter(k=>k.startsWith('gcwContracts/')).length,1);assert.ok(f.queries.every(q=>q.filters.some(([key,value])=>key==='uid'&&value==='member')));
});
test('TXID lookup supports hidden legacy bills, pending confirmations, unknown transactions and privacy-safe no-match results',async()=>{
 const pending=fixture();pending.rows.set('gcwBep20Orders/'+id,pending.order);pending.setHead('0x66');
 const first=await lookupPayment({...pending,uid:'member',id,txHash});assert.equal(first.lookupStatus,'confirming');assert.equal(first.confirmations,2);assert.equal(pending.rows.get('gcwPlayers/member').balance,0);
 pending.setHead('0x70');pending.rows.get('gcwBep20Orders/'+id).dismissedAt=now;
 const done=await lookupPayment({...pending,uid:'member',id,txHash});assert.equal(done.lookupStatus,'fulfilled');assert.equal(done.dismissed,true);assert.equal(pending.rows.get('gcwPlayers/member').balance,5000123);
 const missing=fixture();missing.setReceipt(null);assert.equal((await lookupPayment({...missing,uid:'member',txHash})).lookupStatus,'not_found');missing.rows.set('gcwBep20Orders/'+id,missing.order);assert.equal((await lookupPayment({...missing,uid:'member',id,txHash})).lookupStatus,'not_found');
 const foreign=fixture();foreign.rows.set('gcwBep20Orders/'+id,{...foreign.order,uid:'other'});
 const result=await lookupPayment({...foreign,uid:'member',txHash});assert.equal(result.lookupStatus,'no_order');assert.equal(result.uid,'member');assert.ok(!JSON.stringify(result).includes('other'));assert.equal(foreign.rows.get('gcwPlayers/member').balance,0);
});
test('TXID lookup rejects foreign IDs, wrong hashes, failed/wrong-asset payments and closed invoices without granting credit',async()=>{
 const foreign=fixture();foreign.rows.set('gcwBep20Orders/'+id,foreign.order);await assert.rejects(lookupPayment({...foreign,uid:'other',id,txHash}),e=>e.status===404);
 await assert.rejects(lookupPayment({...foreign,uid:'member',txHash:'bad'}),e=>e.status===400);
 for(const change of [r=>r.status='0x0',r=>r.logs[0].address='0x'+'2'.repeat(40)]){const f=fixture(),r=f.receipt();change(r);await assert.rejects(lookupPayment({...f,uid:'member',txHash}));assert.equal(f.rows.get('gcwPlayers/member').balance,0);}
 const closed=fixture();closed.rows.set('gcwBep20Orders/'+id,{...closed.order,status:'expired'});await assert.rejects(lookupPayment({...closed,uid:'member',id,txHash}),e=>e.status===409);assert.equal(closed.rows.get('gcwPlayers/member').balance,0);
 const done=fixture();done.rows.set('gcwBep20Orders/'+id,{...done.order,status:'confirmed',txHash});await assert.rejects(lookupPayment({...done,uid:'member',id,txHash:'0x'+'c'.repeat(64)}),e=>e.status===400);
});
test('lookup endpoint requires a revoked-aware identity and ignores forged owner/proof fields',async()=>{
 const f=fixture();f.rows.set('gcwBep20Orders/'+id,f.order);const handler=makeHandler({getServices:async()=>({...f,auth:{verifyIdToken:async(_token,revoked)=>{assert.equal(revoked,true);return {uid:'other'};}}}),getRPC:()=>f.rpc});
 const req=token=>handler.fetch(new Request('https://test/api/bep20-deposit',{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+'x'.repeat(30)}:{})},body:JSON.stringify({action:'lookup',id,txHash,uid:'member',proof:{pending:false}})}));
 assert.equal((await req(false)).status,401);assert.equal((await req(true)).status,404);assert.equal(f.rows.get('gcwPlayers/member').balance,0);
});
