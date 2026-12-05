import { requireMembership, membershipResponse } from '../server/membership.mjs';
import { buyPlan } from '../server/investments.mjs';
import { PublicError } from '../server/telegram.mjs';
export function makeHandler({getServices=async()=> (await import('../server/firebase.mjs')).services(),getNow=Date.now}={}){
 return {async fetch(request){
  const origin=request.headers.get('origin'),allowed=(process.env.ALLOWED_ORIGINS||'https://goldcoinwind.xyz,https://goldcoinwind-telegram.vercel.app').split(',').map(x=>x.trim());
  const headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',Vary:'Origin','Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization'};
  const json=(v,status=200)=>Response.json(v,{status,headers});
  try{
   if(origin&&!allowed.includes(origin))return json({error:'Origin is not allowed.'},403);
   if(origin)headers['Access-Control-Allow-Origin']=origin;
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
   if(request.method!=='POST')return json({error:'POST required.'},405);
   if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({error:'JSON required.'},415);
   const token=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{20,5000})$/)?.[1];
   if(!token)return json({error:'Sign in again.'},401);
   if(Number(request.headers.get('content-length'))>2048)return json({error:'Request too large.'},413);
   const text=await request.text();if(Buffer.byteLength(text)>2048)return json({error:'Request too large.'},413);
   let body;try{body=JSON.parse(text);}catch{return json({error:'Invalid JSON.'},400);}
   if(!body||body.action!=='buy')return json({error:'Invalid action.'},400);
   const backend=await getServices();let identity;
   try{identity=await backend.auth.verifyIdToken(token,true);}catch{return json({error:'Session expired or revoked.'},401);}
   if(!identity.uid||identity.firebase?.sign_in_provider==='anonymous')return json({error:'Invalid account.'},403);
   await requireMembership(backend,identity);
   return json(await buyPlan({...backend,uid:identity.uid,id:body.id,packageId:body.packageId,expectedCost:body.expectedCost,now:getNow()}));
  }catch(e){if(e.code?.startsWith('GROUP_'))return json(membershipResponse(e),e.status);if(e instanceof PublicError)return json({error:e.message},e.status);console.error('Investment service failed:',e.code||e.name);return json({error:'Purchase could not be completed. Check wallet history before retrying.'},503);}
 }};
}
export default makeHandler();
