import { configureBot } from '../server/bot-welcome.mjs';
export function makeHandler({getServices=async()=>(await import('../server/firebase.mjs')).services(),fetcher=fetch}={}) {
 return {async fetch(request){
  const allowed=(process.env.ALLOWED_ORIGINS||'https://goldcoinwind.xyz,https://goldcoinwind-telegram.vercel.app').split(',').map(s=>s.trim());
  const origin=request.headers.get('origin'),headers={'Cache-Control':'no-store','Vary':'Origin','X-Content-Type-Options':'nosniff','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization'};
  const json=(body,status=200)=>Response.json(body,{status,headers});
  if(origin&&!allowed.includes(origin))return json({error:'Origin không được phép.'},403);
  if(origin)headers['Access-Control-Allow-Origin']=origin;
  if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
  if(request.method!=='POST')return json({error:'Chỉ chấp nhận POST.'},405);
  const bearer=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{20,5000})$/)?.[1];
  if(!bearer)return json({error:'Hãy đăng nhập quản trị.'},401);
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({error:'Cần JSON.'},415);
  if(Number(request.headers.get('content-length'))>1024)return json({error:'Yêu cầu quá lớn.'},413);
  try{
   const backend=await getServices();let identity;
   try{identity=await backend.auth.verifyIdToken(bearer,true);}catch{return json({error:'Phiên đăng nhập đã hết hạn.'},401);}
   if(!identity.uid||identity.firebase?.sign_in_provider==='anonymous')return json({error:'Cần quyền quản trị.'},403);
   const admin=await backend.db.doc('gcwAdmins/'+identity.uid).get();if(admin.data()?.enabled!==true)return json({error:'Cần quyền quản trị.'},403);
   const raw=await request.text();if(Buffer.byteLength(raw)>1024)return json({error:'Yêu cầu quá lớn.'},413);
   let body;try{body=JSON.parse(raw);}catch{return json({error:'JSON không hợp lệ.'},400);}
   if(!['activate','status'].includes(body?.action))return json({error:'Thao tác không hợp lệ.'},400);
   if(!process.env.TELEGRAM_BOT_TOKEN)return json({error:'Thiếu TELEGRAM_BOT_TOKEN trên máy chủ.'},503);
   return json(await configureBot(process.env.TELEGRAM_BOT_TOKEN,body.action,fetcher));
  }catch(e){
   if(e.code==='WEBHOOK_CONFLICT')return json({error:'Bot đang dùng webhook khác. Chưa thay đổi cấu hình hiện tại.'},409);
   if(e.code==='WRONG_BOT')return json({error:'Token máy chủ không thuộc @GoldCoinWin_bot.'},409);
   console.error('Bot setup failed:',e.code||e.name);return json({error:'Chưa hoàn tất cấu hình Telegram. Hãy kiểm tra lại trạng thái rồi thử lại.'},503);
  }
 }};
}
export default makeHandler();
