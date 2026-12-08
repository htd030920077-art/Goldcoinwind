import {PublicError} from '../server/telegram.mjs';
import {requireMembership,membershipResponse} from '../server/membership.mjs';
import {payoutChain,payoutConfiguration,PAYOUT_ADDRESS} from '../server/withdrawal-chain.mjs';
import {reserveWithdrawal} from '../server/withdrawals.mjs';
import {schedulePayment,startPaymentLoop} from '../server/payment-queue.mjs';
export function makeHandler({getServices=async()=>(await import('../server/firebase.mjs')).services(),getChain=payoutChain,getConfiguration=payoutConfiguration,env=process.env,schedule=schedulePayment,start=startPaymentLoop}={}){
 return {async fetch(request){
  const origin=request.headers.get('origin'),allowed=(env.ALLOWED_ORIGINS||'https://goldcoinwind.xyz,https://goldcoinwind-telegram.vercel.app').split(',').map(v=>v.trim()),headers={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',Vary:'Origin','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type, Authorization'},json=(data,status=200)=>Response.json(data,{status,headers});
  try{
   if(origin&&!allowed.includes(origin))return json({error:'Origin is not allowed.'},403);if(origin)headers['Access-Control-Allow-Origin']=origin;
   if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
   const config=getConfiguration(env);
   if(request.method==='GET')return json({service:'withdrawals',mode:config.enabled?'auto':'manual',configured:config.configured,chainId:56,confirmations:12,address:PAYOUT_ADDRESS});
   if(request.method!=='POST')return json({error:'POST required.'},405);
   if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return json({error:'JSON required.'},415);
   const bearer=request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{20,5000})$/)?.[1];if(!bearer)return json({error:'Sign in again.'},401);
   if(Number(request.headers.get('content-length'))>2048)return json({error:'Request too large.'},413);const text=await request.text();if(Buffer.byteLength(text)>2048)return json({error:'Request too large.'},413);let body;try{body=JSON.parse(text);}catch{return json({error:'Invalid JSON.'},400);}
   if(!body||!['create','check','health'].includes(body.action))return json({error:'Invalid action.'},400);
   const backend=await getServices();let identity;try{identity=await backend.auth.verifyIdToken(bearer,true);}catch{return json({error:'Session expired or revoked.'},401);}
   if(!identity.uid||identity.firebase?.sign_in_provider==='anonymous')return json({error:'Invalid account.'},403);
   if(body.action==='health'){
    if(!(await backend.db.doc('gcwAdmins/'+identity.uid).get()).data()?.enabled)return json({error:'Administrator required.'},403);
    const chain=getChain({env}),balances=await chain.inspect();if(config.enabled&&config.configured)await start();
    return json({enabled:config.enabled,configured:config.configured,reason:config.reason,address:PAYOUT_ADDRESS,usdtMicros:(balances.usdt/1000000000000n).toString(),bnbWei:balances.native.toString(),workerStarted:config.enabled&&config.configured});
   }
   await requireMembership(backend,identity);
   if(body.action==='check'){
    if(!/^[a-f0-9-]{36}$/.test(body.id||''))return json({error:'Invalid request.'},400);
    const row=await backend.db.doc('gcwRequests/'+body.id).get(),r=row.data();if(!r||r.uid!==identity.uid||r.kind!=='withdraw')return json({error:'Request not found.'},404);
    if(r.payoutMode==='auto'&&r.status==='processing')await schedule({type:'payout',id:body.id});
    return json({id:body.id,uid:identity.uid,status:r.status,phase:r.payoutPhase||'review',txHash:r.paidTxid||'',confirmations:r.confirmations||0});
   }
   if(!config.enabled||!config.configured)return json({error:'Rút tự động chưa được cấu hình hoặc chưa bật. Không có tiền nào bị giữ.',code:'AUTO_NOT_READY'},503);
   // Establish a durable recovery tick before reserving any member funds.
   await start();const result=await reserveWithdrawal({...backend,uid:identity.uid,id:body.id,value:body.amount,address:body.address,network:body.network});
   if(result.mode==='auto'){try{await schedule({type:'payout',id:result.id});}catch{/* The durable recovery loop will pick up the committed intent. */}}
   return json(result);
  }catch(error){if(error.code?.startsWith('GROUP_'))return json(membershipResponse(error),error.status);if(error instanceof PublicError)return json({error:error.message},error.status);console.error('Automatic withdrawal unavailable:',error.name);return json({error:'Chưa hoàn tất kết nối xử lý rút. Hãy kiểm tra lịch sử trước khi gửi lại.'},503);}
 }};
}
export default makeHandler();
