import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { isMember, checkMembership, requireMembership, groupReadiness } from '../server/membership.mjs';

function fixture() {
  const rows = new Map(), calls = [], env = { TELEGRAM_REQUIRE_GROUP: 'true', TELEGRAM_BOT_TOKEN: 'TEST-' + Math.random() };
  let status = { status: 'member' }, botStatus = 'administrator', now = 1000;
  const backend = { stamp: () => ++now, db: { doc: p => ({ path: p, get: async () => ({ data: () => rows.get(p) }) }),
    async runTransaction(fn) {
      const writes = []; const result = await fn({ get: async r => ({ exists: rows.has(r.path), data: () => structuredClone(rows.get(r.path)) }), set: (r,d) => writes.push([r.path,d]) });
      for (const [p,d] of writes) rows.set(p,d); return result;
    } } };
  const options = { env, call: async (_token, method, body) => {
    calls.push({ method, body });
    if(method === 'getMe') return { id: 900, username: 'GoldCoinWin_bot' };
    if(body.user_id === 900) return { status: botStatus };
    return status;
  } };
  return { rows, calls, backend, options, setStatus: s => status = s, setBotStatus: s => botStatus = s };
}
test('membership accepts only active members, including restricted members still in the group', () => {
  for(const status of ['creator','administrator','member']) assert.equal(isMember({status}),true);
  assert.equal(isMember({status:'restricted',is_member:true}),true);
  for(const status of ['left','kicked','restricted','unknown']) assert.equal(isMember({status}),false);
});
test('every entry queries Telegram, detects leaving after joining, and allows rejoining without deleting history', async () => {
  const f=fixture();
  assert.equal((await checkMembership(f.backend,'123',f.options)).joined,true);
  assert.equal((await checkMembership(f.backend,'123',f.options)).joined,true);
  assert.equal(f.calls.filter(c=>c.body.user_id===123).length,2);
  f.setStatus({status:'left'});
  await assert.rejects(checkMembership(f.backend,'123',f.options),e=>e.status===403&&e.code==='GROUP_MEMBERSHIP_REQUIRED'&&e.previouslyJoined===true);
  const left=f.rows.get('gcwTelegramMembership/tg-123');assert.equal(left.joined,false);assert.equal(left.everLeft,true);assert.ok(left.lastLeftAt);
  f.setStatus({status:'member'});await checkMembership(f.backend,'123',f.options);
  const rejoined=f.rows.get('gcwTelegramMembership/tg-123');assert.equal(rejoined.joined,true);assert.equal(rejoined.everLeft,true);assert.equal(rejoined.lastLeftAt,left.lastLeftAt);
});
test('first-time nonmembers are blocked; missing bot permissions and Telegram outages fail closed', async()=>{
  const f=fixture();f.setStatus({status:'left'});
  await assert.rejects(checkMembership(f.backend,'123',f.options),e=>e.previouslyJoined===false);
  f.setBotStatus('member');assert.equal((await groupReadiness(f.options)).botAdmin,false);
  await assert.rejects(checkMembership(f.backend,'456',f.options),e=>e.status===503);
  assert.equal(f.rows.has('gcwTelegramMembership/tg-456'),false);
  await assert.rejects(checkMembership(f.backend,'123',{...f.options,call:async()=>{throw Error('offline');}}),e=>e.code==='GROUP_CHECK_UNAVAILABLE');
});
test('membership uses verified identity claims; only enabled email administrators may bypass the player gate',async()=>{
  const f=fixture();
  await requireMembership(f.backend,{uid:'tg-123',telegram_id:'123',telegram_verified:true},f.options);
  await assert.rejects(requireMembership(f.backend,{uid:'tg-456',telegram_id:'123',telegram_verified:true},f.options));
  await assert.rejects(requireMembership(f.backend,{uid:'email-user'},f.options));
  f.rows.set('gcwAdmins/admin',{enabled:true});assert.equal((await requireMembership(f.backend,{uid:'admin'},f.options)).joined,true);
});
test('Telegram resume checks lock a departed member and require a fresh successful check to reopen the app',async()=>{
  const events={},requests=[];let joined=true;
  const context={URL,Event,AbortController,AbortSignal,setTimeout,clearTimeout,location:{origin:'https://example.test'},document:{hidden:false,documentElement:{style:{setProperty(){}}},addEventListener:(name,fn)=>events[name]=fn}};
  context.window=context;context.GW_TELEGRAM_CONFIG={botUsername:'GoldCoinWin_bot'};
  context.addEventListener=(name,fn)=>events[name]=fn;context.dispatchEvent=()=>{};
  context.Telegram={WebApp:{initData:'signed',ready(){},expand(){},onEvent:(name,fn)=>events[name]=fn,BackButton:{onClick(){}}}};
  context.GWSpark={backendToken:async()=> 'verified-token'};
  context.fetch=async(url,options)=>{requests.push({url,options});return url.endsWith('/api/telegram-auth')?{ok:true,json:async()=>({token:'custom',telegramId:'123',name:'Member'})}:{ok:joined,json:async()=>joined?{joined:true}:{code:'GROUP_MEMBERSHIP_REQUIRED',previouslyJoined:true,error:'Bạn đã rời nhóm.'}};};
  vm.runInNewContext(readFileSync(new URL('../telegram-bridge.js',import.meta.url),'utf8'),context);
  let signedIn=0;await context.GWTelegram.authenticate(async()=>signedIn++);
  assert.equal(context.GWTelegram.status,'ready');joined=false;
  events.activated();assert.equal(context.GWTelegram.status,'checking-membership');
  await new Promise(r=>setTimeout(r,0));assert.equal(context.GWTelegram.status,'membership-required');assert.equal(context.GWTelegram.previouslyJoined,true);
  joined=true;await context.GWTelegram.recheck();assert.equal(context.GWTelegram.status,'ready');assert.equal(signedIn,1);
  assert.equal(requests.filter(r=>r.url.endsWith('/api/telegram-membership')).length,2);
  assert.equal(requests[1].options.headers.Authorization,'Bearer verified-token');
});
