import {randomUUID} from 'node:crypto';
import {PublicError} from '../server/telegram.mjs';
import {TRANSPORT_VERSION,seedKnownSubscribers,saveTestPreview,createAnnouncement,cancelAnnouncement,publicCampaign} from '../server/admin-broadcasts.mjs';
import {scheduleBroadcast} from '../server/broadcast-queue.mjs';
export function makeHandler({getServices=async()=>(await import('../server/firebase.mjs')).services(),schedule=scheduleBroadcast,getNow=Date.now,testPreview=saveTestPreview}={}){return {async fetch(request){
 const origin=request.headers.get('origin'),allowed=(process.env.ALLOWED_ORIGINS||'https://goldcoinwind.xyz,https://goldcoinwind-telegram.vercel.app').split(',').map(x=>x.trim());
 const headers={'Cache-Control':'no-store',Vary:'Origin','X-Content-Type-Options':'nosniff','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization'},json=(body,status=200)=>Response.json(body,{status,headers});
 if(origin&&!allowed.includes(origin))return json({error:'Origin không được phép.'},403);if(origin)headers['Access-Control-Allow-Origin']=origin;
 if(request.method==='OPTIONS')return new Response(null,{status:204,headers});if(request.method!=='POST')return json({error:'Chỉ nhận POST.'},405);
 const bearer=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{20,5000})$/)?.[1];if(!bearer)return json({error:'Hãy đăng nhập quản trị.'},401);
 if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({error:'Cần JSON.'},415);
 if(Number(request.headers.get('content-length'))>4300000)return json({error:'Yêu cầu quá lớn.'},413);
 try{const backend=await getServices();let identity;try{identity=await backend.auth.verifyIdToken(bearer,true);}catch{return json({error:'Phiên đăng nhập hết hạn.'},401);}
 if(!identity.uid||identity.firebase?.sign_in_provider==='anonymous'||(await backend.db.doc('gcwAdmins/'+identity.uid).get()).data()?.enabled!==true)return json({error:'Cần quyền quản trị.'},403);
 const raw=await request.text();if(Buffer.byteLength(raw)>4300000)return json({error:'Yêu cầu quá lớn.'},413);let body;try{body=JSON.parse(raw);}catch{return json({error:'JSON không hợp lệ.'},400);}if(!body||typeof body!=='object')return json({error:'Thao tác không hợp lệ.'},400);
 const now=getNow(),context={...backend,uid:identity.uid,input:body,schedule,now};
 if(body.action==='list'){
  await seedKnownSubscribers(context);const [contacts,campaigns,transport]=await Promise.all([backend.db.collection('gcwBotSubscribers').get(),backend.db.collection('gcwBotBroadcasts').get(),backend.db.doc('gcwBroadcastTransport/status').get()]);const t=transport.data();
  return json({contacts:contacts.docs.filter(d=>d.data().active!==false).length,transportReady:t?.version===TRANSPORT_VERSION&&t.verifiedAtMs>=now-86400000,verifiedAtMs:t?.verifiedAtMs||null,campaigns:campaigns.docs.map(d=>publicCampaign(d.id,d.data())).sort((a,b)=>b.dueAtMs-a.dueAtMs).slice(0,50)});
 }
 if(body.action==='probe'){const probeId=randomUUID();await schedule({type:'admin-probe',probeId},{key:'probe:'+probeId});return json({probeId});}
 if(body.action==='probe-status'){if(!/^[a-f0-9-]{36}$/.test(body.probeId||''))return json({error:'Mã kiểm tra không hợp lệ.'},400);const p=(await backend.db.doc('gcwBroadcastTransport/'+body.probeId).get()).data();return json({ready:p?.version===TRANSPORT_VERSION&&p.verifiedAtMs>=now-60000});}
 if(body.action==='test'){if(!process.env.TELEGRAM_BOT_TOKEN)return json({error:'Máy chủ thiếu cấu hình bot.'},503);await seedKnownSubscribers(context);return json(await testPreview({...context,token:process.env.TELEGRAM_BOT_TOKEN}));}
 if(body.action==='create')return json(await createAnnouncement(context));
 if(body.action==='cancel')return json(await cancelAnnouncement({...context,id:body.id}));
 return json({error:'Thao tác không hợp lệ.'},400);
 }catch(e){if(e instanceof PublicError)return json({error:e.message},e.status);console.error('Admin broadcast service failed:',e.code||e.name);return json({error:'Dịch vụ thông báo tạm thời chưa sẵn sàng. Kiểm tra trạng thái trước khi thử lại.'},503);}
}};}
export default makeHandler();
