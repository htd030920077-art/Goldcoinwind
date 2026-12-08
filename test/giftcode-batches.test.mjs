import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {webcrypto} from 'node:crypto';
function fixture(file){
 const html=readFileSync(new URL('../'+file,import.meta.url),'utf8'),context=vm.createContext({structuredClone,crypto:webcrypto});context.window=context;
 for(const name of ['spark-domain.js','spark-extensions.js','spark-repository.js']){
  const tag='<script data-source="'+name+'">',start=html.indexOf(tag);assert.ok(start>=0);
  vm.runInContext(html.slice(start+tag.length,html.indexOf('</script>',start)),context);
 }
 const data=new Map(),snapshot=key=>({exists:()=>data.has(key),data:()=>data.get(key)});
 const fs={doc:(_, ...p)=>p.join('/'),serverTimestamp:()=>100,Timestamp:{fromMillis:value=>({toMillis:()=>value})},async runTransaction(_,fn){const writes=[];const result=await fn({get:async key=>{assert.equal(writes.length,0,'all reads before writes');return snapshot(key);},set:(k,v)=>writes.push([k,v]),update:(k,v)=>writes.push([k,{...data.get(k),...v}])});for(const [k,v]of writes)data.set(k,v);return result;}};
 let actor='admin';const repo=context.window.GWSparkRepository(fs,{},()=>actor);
 const player=uid=>data.set('gcwPlayers/'+uid,{uid,balance:0,revision:0,blocked:false});player('member');player('other');
 data.set('gcwSettings/control',{mode:'open',giftcodes:true});data.set('gcwSettings/public',{config:{maintenance:false}});
 return {repo,data,actor:uid=>actor=uid};
}
for(const file of ['index.html','adminandanh.html']){
 test(file+': one claim per account per creation batch with retries and separate batches',async()=>{
  const f=fixture(file),a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222';
  const input={random:true,count:100,amount:'1',expires:Date.now()+3600000,operation:a};
  const codes=await f.repo.createCodes(input);assert.equal(codes.length,100);for(const code of codes)assert.equal(f.data.get('gcwGiftcodes/'+code).batchId,a);
  assert.deepEqual(await f.repo.createCodes(input),codes);assert.equal(f.data.get('gcwAudit/'+a).batchId,a);
  const [second]=await f.repo.createCodes({...input,operation:b,count:1});
  f.actor('member');assert.equal(await f.repo.redeem(codes[0]),1000000);assert.equal(await f.repo.redeem(codes[0]),1000000);assert.equal(f.data.get('gcwPlayers/member').balance,1000000);
  await assert.rejects(f.repo.redeem(codes[1]),/already redeemed a code from this batch/);assert.equal(f.data.get('gcwGiftcodes/'+codes[1]).consumedBy,'');assert.equal(f.data.get('gcwPlayers/member').balance,1000000);
  await f.repo.redeem(second);assert.equal(f.data.get('gcwPlayers/member').balance,2000000);
  f.actor('other');await f.repo.redeem(codes[1]);assert.equal(f.data.get('gcwPlayers/other').balance,1000000);
  assert.equal(f.data.get('gcwPlayers/member/giftBatches/'+a).code,codes[0]);assert.equal(f.data.get('gcwPlayers/other/giftBatches/'+a).code,codes[1]);
 });
 test(file+': invalid or unavailable codes do not consume a batch; fixed codes get a batch too',async()=>{
  const f=fixture(file),batch='33333333-3333-4333-8333-333333333333';
  const [code]=await f.repo.createCodes({code:'FIXED-ONE',amount:'2',expires:Date.now()+3600000,operation:batch});
  f.actor('member');f.data.get('gcwGiftcodes/'+code).enabled=false;
  await assert.rejects(f.repo.redeem(code),/unavailable/);assert.equal(f.data.has('gcwPlayers/member/giftBatches/'+batch),false);
  f.data.get('gcwGiftcodes/'+code).enabled=true;await f.repo.redeem(code);assert.equal(f.data.get('gcwPlayers/member').balance,2000000);
  f.data.set('gcwGiftcodes/LEGACY-ONE',{amount:1000000,enabled:true,consumedBy:'',expiresAt:{toMillis:()=>Date.now()+100000}});
  await f.repo.redeem('LEGACY-ONE');assert.equal(f.data.get('gcwPlayers/member').balance,3000000);
 });
}
