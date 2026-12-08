import {handleCallback} from '@vercel/queue';
import {services} from '../server/firebase.mjs';
import {payoutChain} from '../server/withdrawal-chain.mjs';
import {processWithdrawal} from '../server/withdrawals.mjs';
import {checkOrder,rpcClient} from '../server/bep20.mjs';
import {deliverNotification} from '../server/notifications.mjs';
import {schedulePayment,startPaymentLoop} from '../server/payment-queue.mjs';
export async function runPaymentJob(message,{backend=services(),chain=payoutChain(),schedule=schedulePayment,start=startPaymentLoop,now=Date.now()}={}){
 if(!message||!['tick','payout','deposit'].includes(message.type))return;
 if(message.type==='tick'){
  if(!chain.config.enabled||!chain.config.configured)return;
  // Schedule recovery first so an invocation crash cannot leave the outbox stranded.
  await start({now});
  const payouts=await backend.db.collection('gcwPayouts').where('phase','in',['queued','waiting_liquidity','prepared','broadcast']).get();
  const pending=payouts.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>(a.lastScheduledMs||0)-(b.lastScheduledMs||0)).slice(0,100);
  for(const row of pending){await schedule({type:'payout',id:row.id},{now});await backend.db.doc('gcwPayouts/'+row.id).update({lastScheduledMs:now});}
  const deposits=await backend.db.collection('gcwBep20Orders').where('status','==','pending').get();
  for(const row of deposits.docs.filter(d=>!(d.data().scanFinished&&d.data().expiresAtMs<now)).slice(0,100))await schedule({type:'deposit',id:row.id},{now});
  return;
 }
 if(message.type==='deposit'){
  if(!chain.config.enabled||!chain.config.configured)return;
  const order=(await backend.db.doc('gcwBep20Orders/'+message.id).get()).data();if(!order||order.status!=='pending')return;
  const result=await checkOrder({...backend,rpc:rpcClient(),uid:order.uid,id:message.id,now});
  if(result.status==='confirmed')await deliverNotification(backend,'deposit-'+result.id);
  return;
 }
 if(!/^[a-f0-9-]{36}$/.test(message.id||''))return;
 const phase=await processWithdrawal({...backend,chain,id:message.id,now});
 if(['prepared','broadcast','busy'].includes(phase))await schedule({type:'payout',id:message.id},{delay:chain.config.enabled&&chain.config.configured?3:30,now});
}
const callback=handleCallback(async message=>runPaymentJob(message),{visibilityTimeoutSeconds:90,retry:()=>({afterSeconds:15})});
export default {fetch:callback};
