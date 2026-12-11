import {createHash,randomUUID} from 'node:crypto';
import {PublicError} from './telegram.mjs';
import {APP_URL,BOT_USERNAME,telegramCall} from './bot-welcome.mjs';
export const TRANSPORT_VERSION='admin-broadcast-v1';
const UUID=/^[a-f0-9-]{36}$/,CID=/^bc-[a-f0-9-]{36}$/,CHAT=/^[1-9]\d{0,15}$/;
const terminal=s=>['sent','skipped','failed','uncertain'].includes(s);
const campaign=(db,id)=>db.doc('gcwBotBroadcasts/'+id),deliveries=(db,id)=>db.collection(`gcwBotBroadcasts/${id}/deliveries`),row=(db,id,chat)=>db.doc(`gcwBotBroadcasts/${id}/deliveries/${chat}`);
const sha=value=>createHash('sha256').update(value).digest('hex');
const counts=c=>['sent','skipped','failed','uncertain'].reduce((n,k)=>n+(c[k]||0),0);
export const validChat=id=>CHAT.test(String(id))&&Number.isSafeInteger(Number(id));
export function validateContent(input){
 const text=String(input.text||'').trim(),withButton=input.withButton===true;let photo=null;
 if(input.photo){const {data,mime}=input.photo;if(typeof data!=='string'||data.length>4200000||!/^[A-Za-z0-9+/]*={0,2}$/.test(data))throw new PublicError(400,'Ảnh không hợp lệ.');const bytes=Buffer.from(data,'base64');
  const actual=bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP'?'image/webp':'';
  if(!actual||actual!==mime||bytes.length>3000000||!bytes.length)throw new PublicError(400,'Chỉ nhận PNG/JPEG/WebP, tối đa 3 MB.');photo={bytes,mime:actual,hash:sha(bytes)};
 }
 if((!text&&!photo)||text.length>(photo?1024:4096))throw new PublicError(400,photo?'Chú thích ảnh tối đa 1024 ký tự.':'Nội dung cần có 1–4096 ký tự.');
 return {text,withButton,photo,hash:sha(JSON.stringify({text,withButton,photo:photo?.hash||''}))};
}
export async function sendAnnouncement(token,chatId,content,{fetcher=fetch,upload=null}={}){
 const markup=content.withButton?{inline_keyboard:[[{text:'Open GoldCoinWind',web_app:{url:APP_URL}}]]}:undefined;
 const method=upload||content.photoFileId?'sendPhoto':'sendMessage';let body,headers;
 if(upload){body=new FormData();body.set('chat_id',String(chatId));body.set('caption',content.text);body.set('photo',new Blob([upload.bytes],{type:upload.mime}),'announcement.'+(upload.mime==='image/png'?'png':upload.mime==='image/webp'?'webp':'jpg'));if(markup)body.set('reply_markup',JSON.stringify(markup));}
 else{headers={'Content-Type':'application/json'};body=JSON.stringify({chat_id:Number(chatId),...(method==='sendPhoto'?{photo:content.photoFileId,caption:content.text}:{text:content.text,link_preview_options:{is_disabled:true}}),...(markup?{reply_markup:markup}:{})});}
 try{const r=await fetcher(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers,body,signal:AbortSignal.timeout(15000)});let d;try{d=await r.json();}catch{return {status:'uncertain'};}
  if(r.ok&&d.ok&&Number.isSafeInteger(d.result?.message_id)){const photo=d.result.photo?.at(-1)?.file_id;return {status:'sent',messageId:d.result.message_id,...(photo?{photoFileId:photo}:{})};}
  const code=Number(d.error_code)||r.status;if(code===429)return {status:'retry',delay:Math.min(3600,Math.max(1,Number(d.parameters?.retry_after)||30))};if(code===403||code===400&&/chat not found|can't initiate|user is deactivated/i.test(d.description||''))return {status:'skipped'};return {status:code>=500?'uncertain':'failed'};
 }catch{return {status:'uncertain'};}
}
export async function seedKnownSubscribers({db,stamp,now=Date.now()}){
 const players=await db.collection('gcwPlayers').get(),ids=players.docs.map(d=>d.id.match(/^tg-([1-9]\d{0,15})$/)?.[1]).filter(validChat);let added=0;
 for(let i=0;i<ids.length;i+=100){const part=ids.slice(i,i+100);await db.runTransaction(async tx=>{const refs=part.map(id=>db.doc('gcwBotSubscribers/'+id)),rows=await Promise.all(refs.map(ref=>tx.get(ref)));rows.forEach((r,j)=>{if(!r.exists){tx.create(refs[j],{chatId:Number(part[j]),active:true,firstSeenMs:now,lastSeenMs:now,source:'existing-app-account',updatedAt:stamp()});added++;}});});}return added;
}
export async function saveTestPreview({db,stamp,uid,input,token,send=sendAnnouncement,now=Date.now(),verifyBot=async()=>telegramCall(token,'getMe',{})}){
 if(!UUID.test(input.draftId||'')||!validChat(input.chatId))throw new PublicError(400,'Nhập Telegram ID của bạn và mã bản nháp hợp lệ.');
 const content=validateContent(input);const contact=await db.doc('gcwBotSubscribers/'+input.chatId).get();if(!contact.exists||contact.data().active===false)throw new PublicError(400,'Hãy bấm Start với @GoldCoinWin_bot và mở game trước, rồi kiểm tra lại Telegram ID.');
 const bot=await verifyBot();if(bot.username?.toLowerCase()!==BOT_USERNAME.toLowerCase())throw new PublicError(503,'Token máy chủ không thuộc bot GoldCoinWin.');
 // Send-test is an explicit operator action. Never called by deployment or a list/read action.
 const result=await send(token,input.chatId,{text:content.text,withButton:content.withButton},{upload:content.photo});
 if(result.status!=='sent'||content.photo&&!result.photoFileId)throw new PublicError(409,result.status==='retry'?`Telegram yêu cầu chờ ${result.delay} giây trước khi thử lại.`:result.status==='skipped'?'Bot không nhắn được cho ID này. Hãy mở bot, bấm Start và bỏ chặn.':'Chưa xác nhận gửi thử thành công. Hãy kiểm tra Telegram trước khi thử lại.');
 const ref=db.doc(`gcwBroadcastDrafts/${uid}__${input.draftId}`);await ref.set({uid,text:content.text,withButton:content.withButton,photoFileId:result.photoFileId||'',hash:content.hash,testChatId:String(input.chatId),testedAtMs:now,messageId:result.messageId,updatedAt:stamp()});
 return {draftId:input.draftId,hash:content.hash,testChatId:String(input.chatId),testedAtMs:now,hasPhoto:!!content.photo};
}
export async function createAnnouncement({db,stamp,uid,input,schedule,now=Date.now()}){
 if(!CID.test(input.id||'')||!UUID.test(input.draftId||'')||input.confirm!==true)throw new PublicError(400,'Cần xác nhận gửi bản đã thử.');
 const mode=input.mode;let dueAtMs=now;
 if(mode==='at'){if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input.localTime||''))throw new PublicError(400,'Chọn ngày giờ gửi theo UTC+1.');dueAtMs=Date.parse(input.localTime+':00+01:00');if(!Number.isFinite(dueAtMs)||dueAtMs<now+30000||dueAtMs>now+6*86400000)throw new PublicError(400,'Hẹn giờ từ 30 giây đến 6 ngày, theo UTC+1.');}else if(mode!=='now')throw new PublicError(400,'Chọn gửi ngay hoặc hẹn giờ.');
 const ref=campaign(db,input.id),draftRef=db.doc(`gcwBroadcastDrafts/${uid}__${input.draftId}`);
 const result=await db.runTransaction(async tx=>{const [old,draft,transport]=await Promise.all([tx.get(ref),tx.get(draftRef),tx.get(db.doc('gcwBroadcastTransport/status'))]);
  if(old.exists){const c=old.data();if(c.actor!==uid||c.draftId!==input.draftId||c.contentHash!==input.hash||c.mode!==mode||(mode==='at'&&c.localTime!==input.localTime))throw new PublicError(409,'Mã chiến dịch đã dùng cho nội dung khác.');return {id:input.id,dueAtMs:c.dueAtMs,status:c.status,replayed:true};}
  const p=draft.data(),t=transport.data();if(!p||p.uid!==uid||p.hash!==input.hash||(!Number.isFinite(p.testedAtMs)||p.testedAtMs<now-86400000))throw new PublicError(400,'Cần gửi thử lại nội dung và ảnh hiện tại trong vòng 24 giờ.');
  if(t?.version!==TRANSPORT_VERSION||(!Number.isFinite(t.verifiedAtMs)||t.verifiedAtMs<now-86400000))throw new PublicError(503,'Chưa xác nhận bộ gửi nền hoạt động. Bấm Kiểm tra bộ gửi trước.');
  tx.create(ref,{id:input.id,source:'admin',actor:uid,draftId:input.draftId,contentHash:p.hash,text:p.text,withButton:p.withButton,photoFileId:p.photoFileId||'',mode,localTime:input.localTime||'',dueAtMs,expiresAtMs:dueAtMs+86400000,status:'scheduled',audienceFrozen:false,freezeCount:0,freezeCursor:'',sent:0,skipped:0,failed:0,uncertain:0,createdAtMs:now,updatedAt:stamp()});
  tx.create(db.doc('gcwAudit/'+input.id),{kind:'broadcast-create',actor:uid,playerId:'',reason:mode==='now'?'Xác nhận thông báo gửi ngay sau khi gửi thử.':'Xác nhận thông báo theo lịch UTC+1 sau khi gửi thử.',createdAt:stamp()});return {id:input.id,dueAtMs,status:'scheduled',replayed:false};});
 if(!['completed','cancelled','expired'].includes(result.status)){try{const queued=await schedule({type:'admin-dispatch',campaignId:input.id},{delay:Math.max(0,Math.ceil((result.dueAtMs-now)/1000)),key:input.id+':dispatch'});await ref.update({enqueueAccepted:!!queued?.messageId,updatedAt:stamp()});}catch{throw new PublicError(503,'Chiến dịch đã lưu nhưng chưa xác nhận vào hàng đợi. Giữ nguyên bản này và bấm xác nhận lại, không tạo chiến dịch mới.');}}
 return result;
}
async function finish({db,stamp,id,chatId,status,messageId}){await db.runTransaction(async tx=>{const ref=row(db,id,chatId),[old,camp]=await Promise.all([tx.get(ref),tx.get(campaign(db,id))]),r=old.data(),c=camp.data();if(!r||terminal(r.status))return;tx.update(ref,{status,...(messageId?{messageId}:{}),updatedAt:stamp()});tx.update(campaign(db,id),{[status]:(c[status]||0)+1,status:c.audienceFrozen&&counts(c)+1>=c.recipientCount?'completed':'sending',updatedAt:stamp()});if(status==='skipped')tx.set(db.doc('gcwBotSubscribers/'+chatId),{active:false,updatedAt:stamp()},{merge:true});});}
async function freeze({db,stamp,id,schedule,now}){const ref=campaign(db,id),owner=randomUUID();const cursor=await db.runTransaction(async tx=>{const r=await tx.get(ref),c=r.data();if(!c||['cancelled','expired','completed'].includes(c.status))return null;if(c.audienceFrozen)return true;if((c.leaseUntilMs||0)>now)return null;tx.update(ref,{status:'preparing',leaseOwner:owner,leaseUntilMs:now+45000,updatedAt:stamp()});return c.freezeCursor||'';});if(cursor===true)return true;if(cursor===null){await schedule({type:'admin-dispatch',campaignId:id},{delay:10,key:id+':busy:'+Math.floor(now/10000)});return false;}
 const c=(await ref.get()).data(),contacts=await db.collection('gcwBotSubscribers').get(),ids=contacts.docs.filter(d=>validChat(d.id)&&d.id>cursor&&d.data().active!==false&&d.data().firstSeenMs<=c.dueAtMs).map(d=>d.id).sort(),start=Date.now();
 for(let i=0;i<ids.length;i+=100){const part=ids.slice(i,i+100);await db.runTransaction(async tx=>{const current=await tx.get(ref),c=current.data();if(c.leaseOwner!==owner||c.status!=='preparing')throw Error('BROADCAST_LEASE_LOST');const rows=await Promise.all(part.map(chat=>tx.get(row(db,id,chat))));let added=0;rows.forEach((r,j)=>{if(!r.exists){tx.create(row(db,id,part[j]),{chatId:part[j],status:'queued',attempts:0,createdAt:stamp()});added++;}});tx.update(ref,{freezeCount:c.freezeCount+added,freezeCursor:part.at(-1),leaseUntilMs:Date.now()+45000,updatedAt:stamp()});});if(Date.now()-start>25000){await ref.update({leaseUntilMs:0});await schedule({type:'admin-dispatch',campaignId:id},{delay:1,key:id+':freeze:'+part.at(-1)});return false;}}
 await db.runTransaction(async tx=>{const r=await tx.get(ref),c=r.data();if(c.leaseOwner!==owner)throw Error('BROADCAST_LEASE_LOST');tx.update(ref,{audienceFrozen:true,recipientCount:c.freezeCount,status:c.freezeCount?'queued':'completed',leaseUntilMs:0,updatedAt:stamp()});});return true;}
async function dispatch(context){const {db,stamp,id,schedule,now}=context;if(!await freeze(context))return;const rows=await deliveries(db,id).where('status','==','queued').get();let lastDelay=0;
 for(let i=0;i<rows.docs.length;i++){const d=rows.docs[i],r=d.data();lastDelay=Math.max(Math.floor(i/15),Math.ceil(((r.notBeforeMs||0)-now)/1000),0);await schedule({type:'admin-deliver',campaignId:id,chatId:d.id},{delay:lastDelay,key:`${id}:deliver:${d.id}:${r.attempts||0}`});}
 await campaign(db,id).update({lastDispatchAt:stamp()});await schedule({type:'admin-sweep',campaignId:id},{delay:Math.max(120,lastDelay+120),key:id+':sweep:'+Math.floor(now/60000)});
}
export async function runAdminBroadcastJob(message,{db,stamp,schedule,token=process.env.TELEGRAM_BOT_TOKEN,send=sendAnnouncement,now=Date.now()}={}){
 if(message?.type==='admin-probe'&&UUID.test(message.probeId||'')){await db.doc('gcwBroadcastTransport/'+message.probeId).set({version:TRANSPORT_VERSION,verifiedAtMs:now,updatedAt:stamp()});await db.doc('gcwBroadcastTransport/status').set({version:TRANSPORT_VERSION,verifiedAtMs:now,updatedAt:stamp()});console.info('GCW_BROADCAST_PROBE_ACK');return;}
 if(!CID.test(message?.campaignId||'')||!['admin-dispatch','admin-deliver','admin-sweep'].includes(message.type))return;
 const id=message.campaignId,ref=campaign(db,id),c=(await ref.get()).data();if(!c||c.source!=='admin'||['completed','cancelled','expired'].includes(c.status))return;if(!token)throw Error('BROADCAST_BOT_MISSING');
 if(now<c.dueAtMs){await schedule(message,{delay:Math.ceil((c.dueAtMs-now)/1000),key:`${id}:${message.type}:${message.chatId||''}:due`});return;}
 if(now>c.expiresAtMs){await ref.update({status:'expired',updatedAt:stamp()});return;}
 const context={db,stamp,schedule,now,id};
 if(message.type==='admin-dispatch')await dispatch(context);
 else if(message.type==='admin-deliver'){
  const chatId=String(message.chatId);if(!validChat(chatId))return;const deliveryRef=row(db,id,chatId),claim=await db.runTransaction(async tx=>{const [old,contact,current]=await Promise.all([tx.get(deliveryRef),tx.get(db.doc('gcwBotSubscribers/'+chatId)),tx.get(ref)]),r=old.data(),c=current.data();if(!r||r.status!=='queued'||!c.audienceFrozen||['completed','cancelled','expired'].includes(c.status))return null;if((r.notBeforeMs||0)>now)return {wait:r.notBeforeMs-now,attempts:r.attempts||0};if(contact.data()?.active===false)return 'skip';tx.update(deliveryRef,{status:'sending',startedMs:now,attempts:(r.attempts||0)+1,updatedAt:stamp()});return {attempt:(r.attempts||0)+1};});
  if(!claim)return;if(claim==='skip'){await finish({...context,chatId,status:'skipped'});return;}if(claim.wait){await schedule(message,{delay:Math.ceil(claim.wait/1000),key:`${id}:deliver:${chatId}:${claim.attempts}:wait`});return;}
  const outcome=await send(token,chatId,c);
  if(outcome.status==='retry'&&claim.attempt<6){await deliveryRef.update({status:'queued',notBeforeMs:now+outcome.delay*1000,updatedAt:stamp()});await schedule(message,{delay:outcome.delay,key:`${id}:deliver:${chatId}:${claim.attempt}`});return;}
  await finish({...context,chatId,status:outcome.status==='retry'?'failed':outcome.status,messageId:outcome.messageId});
 }else{
  const rows=await deliveries(db,id).get();for(const d of rows.docs)if(d.data().status==='sending'&&(d.data().startedMs||0)<now-120000)await finish({...context,chatId:d.id,status:'uncertain'});
  if((await ref.get()).data().status!=='completed')await dispatch(context);
 }
 console.info('GCW_ADMIN_BROADCAST_JOB',message.type);
}
export async function cancelAnnouncement({db,stamp,uid,id}){if(!CID.test(id||''))throw new PublicError(400,'Mã chiến dịch không hợp lệ.');return db.runTransaction(async tx=>{const ref=campaign(db,id),old=await tx.get(ref),c=old.data();if(!c||c.source!=='admin')throw new PublicError(404,'Không tìm thấy chiến dịch.');if(c.audienceFrozen||!['scheduled','awaiting_queue'].includes(c.status))throw new PublicError(409,'Chỉ hủy được lịch chưa bắt đầu lập danh sách hoặc gửi.');tx.update(ref,{status:'cancelled',cancelledBy:uid,updatedAt:stamp()});return {id,status:'cancelled'};});}
export const publicCampaign=(id,c)=>({id,source:c.source||'launch',actor:c.actor||'',text:c.text||'',hasPhoto:!!c.photoFileId||!!c.posterUrl,dueAtMs:c.dueAtMs,status:c.status,recipientCount:c.recipientCount??null,sent:c.sent||0,skipped:c.skipped||0,failed:c.failed||0,uncertain:c.uncertain||0,audienceFrozen:!!c.audienceFrozen,enqueueAccepted:c.enqueueAccepted??null});
