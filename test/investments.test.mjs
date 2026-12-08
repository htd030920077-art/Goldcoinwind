import test from 'node:test';
import assert from 'node:assert/strict';
import '../investment-plans.js';
import {buyPlan} from '../server/investments.mjs';
import {makeHandler} from '../api/investments.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const policy=globalThis.GWPlans,SCALE=1000000,now=policy.OPEN_AT+1234,id='BUY-11111111-1111-1111-1111-111111111111';
const second='BUY-22222222-2222-2222-2222-222222222222';
const base={uid:'member',name:'Member',balance:100*SCALE,held:0,deposited:100*SCALE,withdrawn:0,revision:0,blocked:false};
function fixture(){
 const rows=new Map(Object.entries({'gcwPlayers/member':base,'gcwSettings/public':{config:{specialEnabled:true},packages:[{id:'p3',name:'XRP',coin:'XRP',cost:50*SCALE,enabled:true,daily:7500000,days:15}]},'gcwSettings/control':{mode:'open',packages:true}}).map(([k,v])=>[k,structuredClone(v)]));
 let queue=Promise.resolve();const ref=path=>({path});
 const db={doc:ref,runTransaction(fn){const task=queue.then(async()=>{
  const writes=[];const result=await fn({get:async r=>{assert.equal(writes.length,0);return {exists:rows.has(r.path),data:()=>structuredClone(rows.get(r.path))};},
   create:(r,v)=>writes.push(['create',r.path,v]),set:(r,v)=>writes.push(['set',r.path,v]),update:(r,v)=>writes.push(['update',r.path,v])});
  const next=new Map(rows);for(const [mode,path,value]of writes){if(mode==='create')assert.equal(next.has(path),false);if(mode==='update')assert.ok(next.has(path));next.set(path,structuredClone(mode==='update'?{...next.get(path),...value}:value));}
  rows.clear();for(const [k,v]of next)rows.set(k,v);return result;
 });queue=task.catch(()=>{});return task;}};
 return {rows,db,stamp:()=>now,now,uid:'member',id};
}
test('daily plan pays 6% and catalogue plans pay 7% every full day for 50 days',()=>{
 const settings={packages:[{id:'p',name:'Plan',cost:50*SCALE,enabled:true}]};
 const small=policy.quote(policy.SMALL,settings,now);assert.equal(small.cost,7*SCALE);assert.equal(small.periodAmount,420000);assert.equal(small.periods,50);assert.equal(small.periodAmount*small.periods,21*SCALE);
 const daily=policy.quote(policy.DAILY,settings,now),term=policy.quote('p',settings,now);
 assert.equal(daily.periodMs,86400000);assert.equal(daily.periodAmount,900000);assert.equal(daily.periods,50);assert.equal(daily.periodAmount*daily.periods,45000000);
 assert.equal(term.periodMs,86400000);assert.equal(term.periodAmount,3500000);assert.equal(term.periods,50);assert.equal(term.periodAmount*term.periods,175000000);
 assert.throws(()=>policy.quote('horizon-150',settings,now),/no longer sold/);
 assert.throws(()=>policy.quote(policy.DAILY,settings,policy.OPEN_AT-1),/Sales open/);
});
test('wallet purchase activates immediately, records schedule and eligibility atomically, without requiring a deposit',async()=>{
 const f=fixture();const [a,b]=await Promise.all([buyPlan({...f,packageId:policy.DAILY,expectedCost:15*SCALE}),buyPlan({...f,packageId:policy.DAILY,expectedCost:15*SCALE})]);
 assert.equal(a.status,'approved');assert.equal(b.replayed,true);
 assert.equal(f.rows.get('gcwPlayers/member').balance,85*SCALE);
 const c=f.rows.get('gcwContracts/order-'+id);assert.equal(c.startAt,now);assert.equal(c.periodAmount,900000);assert.equal(c.periods,50);assert.equal(c.paidTotal,0);
 assert.equal(f.rows.get('gcwInvestmentState/member').firstInvestmentCost,15*SCALE);
 assert.equal([...f.rows.keys()].filter(k=>k.includes('/commissions/')||k.startsWith('gcwEarnings/')).length,0);
 assert.equal(f.rows.get('gcwOrders/'+id).status,'approved');
});
test('50-USDT purchase stores fifty daily payments; catalogue edits do not change active contracts',async()=>{
 const f=fixture();await buyPlan({...f,packageId:'p3',expectedCost:50*SCALE});
 const before=structuredClone(f.rows.get('gcwContracts/order-'+id));
 assert.equal(before.periodMs,86400000);assert.equal(before.totalPayout,175*SCALE);
 f.rows.get('gcwSettings/public').packages[0].daily=999;
 assert.deepEqual(f.rows.get('gcwContracts/order-'+id),before);
});
test('already activated v2 contracts retain their old schedules and descriptions after the rate increase',async()=>{
 const f=fixture(),old={uid:'member',packageId:policy.DAILY,name:'USDT 15 · 3% daily · 90 days',policy:'plans-v2',kind:'regular',status:'active',startAt:now,periodMs:86400000,periodAmount:450000,periods:90,totalPayout:40500000,paidPeriods:2,paidTotal:900000};
 f.rows.set('gcwContracts/existing-v2',structuredClone(old));
 f.rows.set('gcwInvestmentState/member',{uid:'member',active:['existing-v2'],firstOrderId:'old-buy',firstInvestmentCost:15*SCALE});
 await buyPlan({...f,packageId:'p3',expectedCost:50*SCALE});
 assert.deepEqual(f.rows.get('gcwContracts/existing-v2'),old);
 assert.match(policy.terms(old),/3% daily for 90 days/);
 assert.match(policy.terms({...old,packageId:'p3',periodMs:15*86400000,periodAmount:8500000,periods:8,totalPayout:68000000}),/17%.*every 15 days.*120 days/);
 assert.match(policy.terms({...old,policy:'plans-v3'}),/6% daily for 50 days/);
 assert.equal(f.rows.get('gcwContracts/order-'+id).policy,'plans-v3');
});
test('new contracts pay only on full 24-hour boundaries, stop at the term and never pay twice',async()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
 const tag='<script data-source="spark-investments.js">',start=html.indexOf(tag),source=html.slice(start+tag.length,html.indexOf('</script>',start));
 for(const packageId of [policy.SMALL,policy.DAILY,'p3']){
  const f=fixture();await buyPlan({...f,packageId,expectedCost:packageId===policy.SMALL?7*SCALE:packageId===policy.DAILY?15*SCALE:50*SCALE});
  let clock=now;class Clock extends Date{static now(){return clock;}}
  const c=vm.createContext({Date:Clock,GWSparkDomain:{MAX:1000000000000000}});c.window=c;vm.runInContext(source,c);
  const clientFS={doc:(_db,...parts)=>f.db.doc(parts.join('/')),serverTimestamp:f.stamp,runTransaction:(_db,fn)=>f.db.runTransaction(tx=>fn({...tx,get:async r=>{const s=await tx.get(r);return {...s,exists:()=>s.exists};}}))};
  const repo=c.GWSparkInvestmentRepository(clientFS,{},()=> 'member',()=>({})),cid='order-'+id,contract=f.rows.get('gcwContracts/'+cid),initial=f.rows.get('gcwPlayers/member').balance;
  clock=now+contract.periodMs-1;assert.equal(await repo.collectInvestment(cid),0);assert.equal(f.rows.get('gcwPlayers/member').balance,initial);
  clock++;assert.equal(await repo.collectInvestment(cid),contract.periodAmount);assert.equal(await repo.collectInvestment(cid),0);
  clock=now+contract.periodMs*contract.periods;assert.equal(await repo.collectInvestment(cid),contract.periodAmount*(contract.periods-1));
  assert.equal(f.rows.get('gcwPlayers/member').balance,initial+contract.totalPayout);
  assert.equal(f.rows.get('gcwContracts/'+cid).status,'completed');assert.equal(f.rows.get('gcwInvestmentState/member').active.length,0);
  clock+=365*86400000;assert.equal(await repo.collectInvestment(cid),0);
 }
});
test('insufficient funds, changed prices, blocked accounts, paused sales, removed plans and forged replay leave no partial debit',async()=>{
 for(const change of [f=>f.rows.get('gcwPlayers/member').balance=0,f=>f.rows.get('gcwPlayers/member').blocked=true,f=>f.rows.get('gcwSettings/control').packages=false,f=>f.rows.get('gcwSettings/public').packages[0].cost=51*SCALE]){
  const f=fixture();change(f);const before=structuredClone(f.rows.get('gcwPlayers/member'));await assert.rejects(buyPlan({...f,packageId:'p3',expectedCost:50*SCALE}));assert.deepEqual(f.rows.get('gcwPlayers/member'),before);assert.equal(f.rows.has('gcwOrders/'+id),false);
 }
 const f=fixture();await assert.rejects(buyPlan({...f,packageId:'horizon-150',expectedCost:50*SCALE}));
 await buyPlan({...f,packageId:policy.DAILY,expectedCost:15*SCALE});await assert.rejects(buyPlan({...f,packageId:'p3',expectedCost:50*SCALE}),/different details/);
});
test('concurrent buys cannot overspend or exceed three open contracts',async()=>{
 const f=fixture();f.rows.get('gcwPlayers/member').balance=20*SCALE;
 const results=await Promise.allSettled([buyPlan({...f,packageId:policy.DAILY,expectedCost:15*SCALE}),buyPlan({...f,id:second,packageId:policy.DAILY,expectedCost:15*SCALE})]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.rows.get('gcwPlayers/member').balance,5*SCALE);
 const g=fixture();g.rows.set('gcwInvestmentState/member',{active:['one','two','three']});await assert.rejects(buyPlan({...g,packageId:policy.DAILY,expectedCost:15*SCALE}),/maximum 3/);
});
test('purchase endpoint requires a revoked-aware authenticated account, ignores spoofed UID and client payout terms',async()=>{
 const f=fixture();let checks=0;const handler=makeHandler({getNow:()=>policy.OPEN_AT-1,getServices:async()=>({...f,auth:{verifyIdToken:async(token,revoked)=>{checks++;assert.equal(revoked,true);return {uid:'member'};}}})});
 const req=(body,token='x'.repeat(24))=>handler.fetch(new Request('https://goldcoinwind-telegram.vercel.app/api/investments',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body)}));
 assert.equal((await req({action:'buy'},'bad')).status,401);
 const result=await req({action:'buy',uid:'other',id,packageId:policy.SPECIAL,expectedCost:10*SCALE,periodAmount:999999999});
 // Current real time is before the special launch; the server determines all economics.
 assert.equal(result.status,200);assert.equal((await result.json()).uid,'member');
 assert.equal(f.rows.get('gcwContracts/order-'+id).periodAmount,15*SCALE);assert.equal(checks,1);
});

test('every paid purchase pays 10/3/2 once, even with no deposit, and preserves historical commissions',async()=>{
 const f=fixture();f.rows.get('gcwPlayers/member').deposited=0;f.rows.get('gcwPlayers/member').parent='f1';
 for(const [uid,parent]of [['f1','f2'],['f2','f3'],['f3','']])f.rows.set('gcwPlayers/'+uid,{...base,uid,parent,balance:0,deposited:0});
 f.rows.set('gcwPlayers/f1/commissions/old-deposit',{amount:123,source:'confirmed-deposit'});
 const [a,b]=await Promise.all([buyPlan({...f,packageId:policy.SMALL,expectedCost:7*SCALE}),buyPlan({...f,packageId:policy.SMALL,expectedCost:7*SCALE})]);
 assert.equal(a.status,'approved');assert.equal(b.replayed,true);
 assert.equal(f.rows.get('gcwPlayers/f1').balance,700000);assert.equal(f.rows.get('gcwPlayers/f2').balance,210000);assert.equal(f.rows.get('gcwPlayers/f3').balance,140000);
 await buyPlan({...f,id:second,packageId:policy.DAILY,expectedCost:15*SCALE});
 assert.equal(f.rows.get('gcwPlayers/f1').balance,2200000);assert.equal(f.rows.get('gcwEarnings/f1').direct,2200000);
 assert.equal(f.rows.get('gcwEarnings/f2').indirect,660000);assert.equal(f.rows.get('gcwPlayers/f1/commissions/old-deposit').amount,123);
 assert.equal(f.rows.get('gcwPurchaseCommissions/'+id).cost,7*SCALE);
});
test('failed purchases cannot pay commissions; suspended, missing and cyclic uplines cannot create duplicate shares',async()=>{
 const f=fixture();f.rows.get('gcwPlayers/member').parent='f1';f.rows.set('gcwPlayers/f1',{...base,uid:'f1',parent:'member',balance:0,blocked:true});
 await assert.rejects(buyPlan({...f,packageId:policy.SMALL,expectedCost:8*SCALE}));assert.equal(f.rows.has('gcwPurchaseCommissions/'+id),false);
 await buyPlan({...f,packageId:policy.SMALL,expectedCost:7*SCALE});assert.equal(f.rows.get('gcwPlayers/f1').balance,0);assert.equal(f.rows.get('gcwPlayers/member').balance,93*SCALE);
});

test('wallet purchases preserve a pending deposit reservation and cannot oversell its slot',async()=>{
 const f=fixture();f.rows.set('gcwInvestmentState/member',{uid:'member',active:['old'],depositReservation:{id:'pending-deposit',expiresAtMs:now+1800000}});
 await buyPlan({...f,packageId:policy.SMALL,expectedCost:7*SCALE});
 assert.equal(f.rows.get('gcwInvestmentState/member').depositReservation.id,'pending-deposit');
 await assert.rejects(buyPlan({...f,id:second,packageId:policy.SMALL,expectedCost:7*SCALE}),/maximum 3/);
});
