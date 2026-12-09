import {test} from 'node:test';
import assert from 'node:assert/strict';
import {welcomeReply,webhookSecret,configureBot,WEBHOOK_URL,DESCRIPTION,SHORT_DESCRIPTION} from '../server/bot-welcome.mjs';
import {makeHandler as makeWebhook} from '../api/telegram-webhook.mjs';
const webhook=makeWebhook({register:async()=>{}});
import {makeHandler} from '../api/telegram-bot-setup.mjs';
const token='123456:test-token-for-local-tests',now=Date.now();
const update=(text='/start')=>({update_id:123,message:{message_id:2,date:Math.floor(now/1000),text,chat:{id:123,type:'private'},from:{id:123,first_name:'<Alice & Bob>',is_bot:false}}});
test('welcome escapes the name, provides real destinations and preserves signed Mini App referral flow',()=>{
 const r=welcomeReply(update(),now);assert.match(r.text,/&lt;Alice &amp; Bob&gt;/);assert.ok(!r.text.includes('<Alice'));assert.equal(r.reply_markup.inline_keyboard[0][0].web_app.url,'https://goldcoinwind-telegram.vercel.app/index.html');assert.deepEqual(r.reply_markup.inline_keyboard.flat().map(b=>b.text),['🎮 Open game','💬 Community']);assert.ok(!JSON.stringify(r.reply_markup).includes('goldcoinwind.xyz'));assert.equal(r.method,'sendMessage');assert.equal(r.chat_id,123);
 const ref=welcomeReply(update('/start ref_GCWtg-333'),now);assert.equal(ref.reply_markup.inline_keyboard[0][0].url,'https://t.me/GoldCoinWin_bot?startapp=ref_GCWtg-333');assert.match(ref.text,/invitation link is preserved/);
 assert.ok(welcomeReply(update('/help'),now));assert.ok(welcomeReply(update('/open@GoldCoinWin_bot'),now));assert.equal(welcomeReply(update('/start@OtherBot'),now),null);assert.equal(welcomeReply(update('hi'),now),null);assert.ok(DESCRIPTION.length<=512);assert.ok(SHORT_DESCRIPTION.length<=120);
 const old=update();old.message.date-=1000;assert.equal(welcomeReply(old,now),null);const group=update();group.message.chat.type='group';assert.equal(welcomeReply(group,now),null);const forged=update();forged.message.from.id=999;assert.equal(welcomeReply(forged,now),null);
});
test('webhook rejects unauthenticated or malformed updates and only answers valid private commands',async()=>{
 const prior=process.env.TELEGRAM_BOT_TOKEN;process.env.TELEGRAM_BOT_TOKEN=token;
 try{
  const req=(body,secret)=>new Request('https://gcw.test/api/telegram-webhook',{method:'POST',headers:{'content-type':'application/json','x-telegram-bot-api-secret-token':secret||''},body});
  assert.equal((await webhook.fetch(req(JSON.stringify(update())))).status,401);
  assert.equal((await webhook.fetch(req('{}','a'.repeat(64)))).status,401);
  assert.equal((await webhook.fetch(req('{',webhookSecret(token)))).status,400);
  const result=await webhook.fetch(req(JSON.stringify(update()),webhookSecret(token)));assert.equal(result.status,200);assert.equal((await result.json()).method,'sendMessage');
  const ignored=await webhook.fetch(req(JSON.stringify(update('/unsupported')),webhookSecret(token)));assert.deepEqual(await ignored.json(),{ok:true});
 }finally{if(prior===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=prior;}
});
const mockTelegram=(existing='')=>{const calls=[];const fetcher=async(url,opts)=>{const method=url.split('/').pop(),payload=JSON.parse(opts.body);calls.push({method,payload});return {ok:true,json:async()=>({ok:true,result:method==='getMe'?{username:'GoldCoinWin_bot'}:method==='getWebhookInfo'?{url:calls.some(c=>c.method==='setWebhook')?WEBHOOK_URL:existing,pending_update_count:0}:true})};};return {calls,fetcher};};
test('activation installs welcome profile and authenticated webhook without dropping pending messages',async()=>{
 const {calls,fetcher}=mockTelegram();const result=await configureBot(token,'activate',fetcher);assert.equal(result.active,true);const set=calls.find(c=>c.method==='setWebhook').payload;assert.equal(set.secret_token,webhookSecret(token));assert.equal(set.drop_pending_updates,false);assert.deepEqual(set.allowed_updates,['message']);assert.ok(!JSON.stringify(result).includes(set.secret_token));assert.ok(calls.some(c=>c.method==='setMyDescription'));
 const other=mockTelegram('https://other.test/webhook');await assert.rejects(()=>configureBot(token,'activate',other.fetcher),{code:'WEBHOOK_CONFLICT'});assert.deepEqual(other.calls.map(c=>c.method),['getMe','getWebhookInfo']);
 const status=mockTelegram(WEBHOOK_URL);assert.equal((await configureBot(token,'status',status.fetcher)).active,true);assert.equal(status.calls.length,2);
});
test('setup is restricted to enabled Firebase administrators and verifies token revocation',async()=>{
 const prior=process.env.TELEGRAM_BOT_TOKEN;process.env.TELEGRAM_BOT_TOKEN=token;
 try{
  let enabled=false;const mock=mockTelegram();const backend={auth:{async verifyIdToken(value,revoked){assert.equal(revoked,true);return {uid:'admin'};}},db:{doc(path){assert.equal(path,'gcwAdmins/admin');return {get:async()=>({data:()=>({enabled})})};}}};
  const h=makeHandler({getServices:async()=>backend,fetcher:mock.fetcher});const request=(authorization='Bearer '+'a'.repeat(30))=>new Request('https://gcw.test/api/telegram-bot-setup',{method:'POST',headers:{'content-type':'application/json',authorization},body:JSON.stringify({action:'activate'})});
  assert.equal((await h.fetch(request(''))).status,401);assert.equal((await h.fetch(request())).status,403);assert.equal(mock.calls.length,0);enabled=true;const r=await h.fetch(request());assert.equal(r.status,200);assert.equal((await r.json()).active,true);
 }finally{if(prior===undefined)delete process.env.TELEGRAM_BOT_TOKEN;else process.env.TELEGRAM_BOT_TOKEN=prior;}
});
