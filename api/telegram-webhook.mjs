import { validWebhookSecret, welcomeReply } from '../server/bot-welcome.mjs';
import {recordBotSubscriber} from '../server/bot-broadcast.mjs';
export function makeHandler({register=async update=>recordBotSubscriber((await import('../server/firebase.mjs')).services(),update)}={}){return { async fetch(request) {
  const json=(body,status=200)=>Response.json(body,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
  if(request.method==='GET')return json({service:'telegram-welcome',version:3,ready:!!process.env.TELEGRAM_BOT_TOKEN});
  if(request.method!=='POST')return json({error:'Method not allowed'},405);
  if(!process.env.TELEGRAM_BOT_TOKEN)return json({error:'Bot is not configured'},503);
  if(!validWebhookSecret(request.headers.get('x-telegram-bot-api-secret-token'),process.env.TELEGRAM_BOT_TOKEN))return json({error:'Unauthorized'},401);
  if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({error:'JSON required'},415);
  if(Number(request.headers.get('content-length'))>65536)return json({error:'Update too large'},413);
  const raw=await request.text();if(Buffer.byteLength(raw)>65536)return json({error:'Update too large'},413);
  let update;try{update=JSON.parse(raw);}catch{return json({error:'Invalid JSON'},400);}
  // Persist a private contact before answering /start; no financial writes.
  const reply=welcomeReply(update);if(reply){try{await register(update);}catch(error){console.error('Bot subscriber registration failed:',error.name);return json({error:'Please retry'},503);}}
  return json(reply||{ok:true});
} };}
export default makeHandler();
