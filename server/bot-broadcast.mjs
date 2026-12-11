import {randomUUID} from 'node:crypto';
import {APP_URL,BOT_USERNAME} from './bot-welcome.mjs';
export const CAMPAIGN_ID='launch-en-20261210';
export const DUE_AT=Date.parse('2026-12-09T23:00:00Z');
export const POSTER_URL='https://goldcoinwind-telegram.vercel.app/assets/launch-poster-en-3c2126a7.png';
export const POSTER_SHA='3c2126a7acf2f8a73e3782aabf7e6072c795c6b923a9744d56e0e4cf2d8445b0';
const terminal=status=>['sent','skipped','failed','uncertain'].includes(status);
const validId=id=>/^[1-9]\d{0,15}$/.test(String(id))&&Number.isSafeInteger(Number(id));
const root=db=>db.doc('gcwBotBroadcasts/'+CAMPAIGN_ID);
const delivery=(db,id)=>db.doc(`gcwBotBroadcasts/${CAMPAIGN_ID}/deliveries/${id}`);
const assertCampaign=c=>{if(!c||c.dueAtMs!==DUE_AT||c.posterUrl!==POSTER_URL||c.posterSha!==POSTER_SHA)throw Error('BROADCAST_CAMPAIGN_MISMATCH');};
export async function recordBotSubscriber({db,stamp},update,now=Date.now()){
 const m=update?.message;if(m?.chat?.type!=='private'||m.from?.is_bot||m.from?.id!==m.chat?.id||!validId(m.chat.id))return;
 const ref=db.doc('gcwBotSubscribers/'+m.chat.id);await db.runTransaction(async tx=>{const old=await tx.get(ref);tx.set(ref,{...(old.data()||{}),chatId:m.chat.id,active:true,firstSeenMs:old.data()?.firstSeenMs??now,lastSeenMs:now,source:old.data()?.source||'bot-command',updatedAt:stamp()});});
}
export async function prepareBroadcast({db,stamp,schedule,now=Date.now()}){
 if(now>=DUE_AT)throw Error('BROADCAST_SCHEDULE_ALREADY_PASSED');
 // Telegram has no historical subscriber-list API. Seed known Mini App accounts only.
 const players=await db.collection('gcwPlayers').get();let imported=0;
 for(const doc of players.docs){const match=doc.id.match(/^tg-([1-9]\d{0,15})$/);if(!match||!validId(match[1]))continue;const id=match[1],ref=db.doc('gcwBotSubscribers/'+id);
  imported+=await db.runTransaction(async tx=>{const old=await tx.get(ref);if(old.exists)return 0;tx.create(ref,{chatId:Number(id),active:true,firstSeenMs:now,lastSeenMs:now,source:'existing-app-account',updatedAt:stamp()});return 1;});}
 await db.runTransaction(async tx=>{const ref=root(db),old=await tx.get(ref);if(old.exists){assertCampaign(old.data());return;}tx.create(ref,{id:CAMPAIGN_ID,dueAtMs:DUE_AT,timezone:'UTC+1',posterUrl:POSTER_URL,posterSha:POSTER_SHA,status:'scheduled',audienceFrozen:false,freezeCount:0,freezeCursor:'',sent:0,skipped:0,failed:0,uncertain:0,createdAt:stamp(),updatedAt:stamp()});});
 const campaign=(await root(db).get()).data();if(campaign.status!=='completed')await schedule({type:'dispatch',campaignId:CAMPAIGN_ID},{delay:Math.ceil((DUE_AT-now)/1000),key:CAMPAIGN_ID+':dispatch'});
 return {id:CAMPAIGN_ID,dueAt:new Date(DUE_AT).toISOString(),knownContacts:(await db.collection('gcwBotSubscribers').get()).size,imported,status:campaign.status};
}
async function freezeAudience({db,stamp,schedule,now}){
 const ref=root(db),owner=randomUUID();const claim=await db.runTransaction(async tx=>{const old=await tx.get(ref),c=old.data();assertCampaign(c);if(c.audienceFrozen)return 'frozen';if((c.leaseUntilMs||0)>now)return 'busy';tx.update(ref,{status:'preparing',leaseOwner:owner,leaseUntilMs:now+45000});return c.freezeCursor||'';});
 if(claim==='frozen')return true;if(claim==='busy'){await schedule({type:'dispatch',campaignId:CAMPAIGN_ID},{delay:10,key:CAMPAIGN_ID+':dispatch-busy:'+Math.floor(now/10000)});return false;}
 const contacts=await db.collection('gcwBotSubscribers').get();const ids=contacts.docs.filter(d=>d.data().active!==false&&d.data().firstSeenMs<=DUE_AT&&validId(d.id)&&d.id>claim).map(d=>d.id).sort();const started=Date.now();
 for(let offset=0;offset<ids.length;offset+=100){const batch=ids.slice(offset,offset+100);await db.runTransaction(async tx=>{const current=await tx.get(ref),c=current.data();if(c.leaseOwner!==owner)throw Error('BROADCAST_LEASE_LOST');const rows=await Promise.all(batch.map(id=>tx.get(delivery(db,id))));let count=0;rows.forEach((row,i)=>{if(!row.exists){tx.create(delivery(db,batch[i]),{chatId:Number(batch[i]),status:'queued',attempts:0,createdAt:stamp()});count++;}});tx.update(ref,{freezeCount:c.freezeCount+count,freezeCursor:batch.at(-1),leaseUntilMs:Date.now()+45000,updatedAt:stamp()});});
  if(Date.now()-started>30000){await ref.update({leaseUntilMs:0});await schedule({type:'dispatch',campaignId:CAMPAIGN_ID},{delay:1,key:CAMPAIGN_ID+':freeze:'+batch.at(-1)});return false;}}
 await db.runTransaction(async tx=>{const old=await tx.get(ref),c=old.data();if(c.leaseOwner!==owner)throw Error('BROADCAST_LEASE_LOST');tx.update(ref,{audienceFrozen:true,status:c.freezeCount?'queued':'completed',recipientCount:c.freezeCount,leaseUntilMs:0,updatedAt:stamp()});});return true;
}
async function dispatch(context){const {db,stamp,schedule,now}=context;if(!await freezeAudience(context))return;
 const rows=await db.collection(`gcwBotBroadcasts/${CAMPAIGN_ID}/deliveries`).where('status','==','queued').get();
 for(let i=0;i<rows.docs.length;i++){const id=rows.docs[i].id,r=rows.docs[i].data();await schedule({type:'deliver',campaignId:CAMPAIGN_ID,chatId:id},{delay:Math.max(Math.floor(i/20),Math.ceil(((r.notBeforeMs||0)-now)/1000),0),key:`${CAMPAIGN_ID}:deliver:${id}:${r.attempts||0}`});}
 await root(db).update({lastDispatchAt:stamp()});await schedule({type:'sweep',campaignId:CAMPAIGN_ID},{delay:120,key:CAMPAIGN_ID+':sweep:'+Math.floor(now/60000)});
}
async function finish({db,stamp,id,status,messageId}){
 await db.runTransaction(async tx=>{const ref=delivery(db,id),[old,campaign]=await Promise.all([tx.get(ref),tx.get(root(db))]);const r=old.data(),c=campaign.data();if(!r||terminal(r.status))return;const completed=c.sent+c.skipped+c.failed+c.uncertain+1;
  tx.update(ref,{status,...(messageId?{messageId}:{}),updatedAt:stamp()});tx.update(root(db),{[status]:(c[status]||0)+1,status:c.audienceFrozen&&completed>=c.recipientCount?'completed':'sending',updatedAt:stamp()});if(status==='skipped')tx.set(db.doc('gcwBotSubscribers/'+id),{chatId:Number(id),active:false,updatedAt:stamp()},{merge:true});});
}
export async function sendPoster(token,chatId,fetcher=fetch){
 try{const response=await fetcher(`https://api.telegram.org/bot${token}/sendPhoto`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:Number(chatId),photo:POSTER_URL,caption:'GoldCoinWind launch overview: package schedules, referral rewards and app features. Please review the terms and eligibility conditions in the app.',reply_markup:{inline_keyboard:[[{text:'Open GoldCoinWind',web_app:{url:APP_URL}}]]}}),signal:AbortSignal.timeout(15000)});let data;try{data=await response.json();}catch{return {status:'uncertain'};}
  if(response.ok&&data.ok&&Number.isSafeInteger(data.result?.message_id))return {status:'sent',messageId:data.result.message_id};
  const code=Number(data.error_code)||response.status;if(code===429)return {status:'retry',delay:Math.min(3600,Math.max(1,Number(data.parameters?.retry_after)||30))};if(code===403||code===400&&/chat not found|can't initiate|user is deactivated/i.test(data.description||''))return {status:'skipped'};return {status:code>=500?'uncertain':'failed'};
 }catch{return {status:'uncertain'};}
}
async function deliver({db,stamp,schedule,now,token,send},id){
 if(!validId(id))return;const ref=delivery(db,id);const claimed=await db.runTransaction(async tx=>{const [old,campaign,subscriber]=await Promise.all([tx.get(ref),tx.get(root(db)),tx.get(db.doc('gcwBotSubscribers/'+id))]);const r=old.data(),c=campaign.data();assertCampaign(c);if(now<c.dueAtMs||!c.audienceFrozen||!r||r.status!=='queued'||(r.notBeforeMs||0)>now)return false;if(subscriber.data()?.active===false)return 'skip';tx.update(ref,{status:'sending',startedMs:now,attempts:(r.attempts||0)+1,updatedAt:stamp()});return (r.attempts||0)+1;});
 if(!claimed)return;if(claimed==='skip'){await finish({db,stamp,id,status:'skipped'});return;}
 const result=await send(token,id);
 if(result.status==='retry'&&claimed<6){const notBeforeMs=Date.now()+result.delay*1000;await ref.update({status:'queued',notBeforeMs,updatedAt:stamp()});await schedule({type:'deliver',campaignId:CAMPAIGN_ID,chatId:id},{delay:result.delay,key:`${CAMPAIGN_ID}:deliver:${id}:${claimed}`});return;}
 await finish({db,stamp,id,status:result.status==='retry'?'failed':result.status,messageId:result.messageId});
}
export async function runBroadcastJob(message,{db,stamp,schedule,token=process.env.TELEGRAM_BOT_TOKEN,send=sendPoster,now=Date.now()}={}){
 if(!message||message.campaignId!==CAMPAIGN_ID||!['dispatch','deliver','sweep'].includes(message.type))return;
 if(!token)throw Error('BROADCAST_BOT_NOT_CONFIGURED');const c=(await root(db).get()).data();assertCampaign(c);if(['completed','expired','cancelled'].includes(c.status))return;
 if(now>DUE_AT+86400000){await root(db).update({status:'expired',updatedAt:stamp()});return;}
 if(now<DUE_AT){await schedule(message,{delay:Math.ceil((DUE_AT-now)/1000),key:`${CAMPAIGN_ID}:${message.type}:${message.chatId||''}:due`});return;}
 const context={db,stamp,schedule,now,token,send};
 if(message.type==='dispatch')await dispatch(context);else if(message.type==='deliver')await deliver(context,String(message.chatId));else{
  const rows=await db.collection(`gcwBotBroadcasts/${CAMPAIGN_ID}/deliveries`).get();for(const row of rows.docs)if(row.data().status==='sending'&&(row.data().startedMs||0)<now-120000)await finish({db,stamp,id:row.id,status:'uncertain'});
  const current=(await root(db).get()).data();if(current.status!=='completed'){await dispatch(context);}
 }
 console.info('GCW_LAUNCH_BROADCAST_JOB',message.type);
}
