import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const root = new URL('../', import.meta.url);
const read = path => fs.readFileSync(new URL(path, root), 'utf8');
const at = Date.parse('2026-12-09T23:00:00Z'), old = Date.parse('2026-12-04T23:00:00Z');
function module(html, name) {const tag='<script data-source="'+name+'">';const p=html.indexOf(tag);assert.ok(p>=0,name);return html.slice(p+tag.length,html.indexOf('</script>',p));}
for (const file of ['index.html','adminandanh.html']) {
 const html=read(file),c=vm.createContext({window:{},Date});
 vm.runInContext(module(html,'spark-investments.js'),c);vm.runInContext(module(html,'spark-launch.js'),c);
 const f=c.window.GWSparkFinance,launch=c.window.GWSparkLaunch;
 test(file+': catalogue and special sale change at midnight Dec 10 UTC+1',()=>{
  assert.equal(f.OPEN_AT,at);assert.equal(launch.LAUNCH,at);
  assert.throws(()=>f.assertSale('regular-50',at-1),/saleNotOpen/);assert.doesNotThrow(()=>f.assertSale('regular-50',at));
  assert.doesNotThrow(()=>f.assertSale(f.SPECIAL,old));assert.doesNotThrow(()=>f.assertSale(f.SPECIAL,at-1));assert.throws(()=>f.assertSale(f.SPECIAL,at),/specialClosed/);
  assert.throws(()=>f.assertSale('horizon-150',at-1),/no longer sold/);
 });
 test(file+': existing Dec 5 special contract pays only at Dec 10, without duplicate payments',()=>{
  const contract={kind:'special',status:'active',maturityAt:old,periods:1,paidPeriods:0};
  assert.equal(f.maturity(contract),at);assert.equal(f.due(contract,old),0);assert.equal(f.due(contract,at-1),0);assert.equal(f.due(contract,at),1);
  assert.equal(f.due({...contract,maturityAt:1796684400000},1796684400000),0);assert.equal(f.maturity({...contract,maturityAt:1796684400000}),at);
  assert.equal(f.due({...contract,maturityAt:at},at),1);assert.equal(f.due({...contract,paidPeriods:1},at+1),0);
  assert.equal(f.due({...contract,status:'completed'},at+1),0);
  assert.equal(f.maturity({...contract,maturityAt:at+86400000}),at+86400000);
 });
 test(file+': daily/referral and 48-hour contracts retain existing schedules',()=>{
  for(const kind of ['regular','referral','horizon']){
   const period=kind==='horizon'?172800000:86400000,c={kind,status:'active',startAt:old,periodMs:period,periods:1,paidPeriods:0};
   assert.equal(f.due(c,old+period-1),0);assert.equal(f.due(c,old+period),1);
  }
 });
 test(file+': 25-friend reward opens exactly on Dec 10 and cannot be claimed twice',async()=>{
  let now=at-1;
  class Clock extends Date {static now(){return now;}}
  c.Date=Clock;
  const rows=new Map([['gcwPlayers/member',{blocked:false}],['gcwReferralCounts/member',{count:25}]]);
  const mock={doc:(_db,...parts)=>parts.join('/'),serverTimestamp:()=>now,
   runTransaction:async(_db,fn)=>fn({get:async key=>({exists:()=>rows.has(key),data:()=>rows.get(key)}),set:(key,value)=>rows.set(key,value)})};
  const repo=c.window.GWSparkLaunchRepository(mock,{},()=> 'member',()=>({}));
  await assert.rejects(repo.claimLaunch(),/10 December 2026/);
  assert.equal(rows.has('gcwPlayers/member/gifts/'+launch.REWARD),false);
  now=at;assert.equal(await repo.claimLaunch(),true);
  assert.equal(await repo.claimLaunch(),false);
  assert.equal(rows.get('gcwPlayers/member/gifts/'+launch.REWARD).value,50000000);
  c.Date=Date;
 });
 test(file+': embedded security rules and scheduler use extended effective maturity',()=>{
  const rules=read('firestore.rules'),m=html.match(/window\.GWSparkBundledRules=("(?:[^"\\]|\\.)*");/);
  assert.equal(JSON.parse(m[1]),rules);assert.ok(rules.includes("timestamp.value('2026-12-09T23:00:00Z')"));
  assert.ok(rules.includes('c.maturityAt == '+old));assert.ok(rules.includes('c.maturityAt == 1796684400000) ? '+at));
  assert.ok(module(html,'spark-client.js').includes('GWSparkFinance.maturity(c)'));
  assert.ok(module(html,'spark-investments.js').includes("SPECIAL='special-dec5-2026'"));
 });
}
