import '../investment-plans.js';
import { PublicError } from './telegram.mjs';

const plans=globalThis.GWPlans,MAX=1000000000000000;
const wallet=p=>[p.balance,p.held,p.deposited,p.withdrawn];
const valid=v=>Number.isSafeInteger(v)&&v>=0&&v<=MAX;
export async function buyPlan({db,stamp,uid,id,packageId,expectedCost,now=Date.now()}){
 if(!/^BUY-[a-f0-9-]{36}$/.test(id||'')||typeof packageId!=='string'||!valid(expectedCost))throw new PublicError(400,'Invalid purchase details.');
 return db.runTransaction(async tx=>{
  const orderRef=db.doc('gcwOrders/'+id),playerRef=db.doc('gcwPlayers/'+uid),stateRef=db.doc('gcwInvestmentState/'+uid),contractId='order-'+id;
  const [existing,player,state,settings,control]=await Promise.all([tx.get(orderRef),tx.get(playerRef),tx.get(stateRef),tx.get(db.doc('gcwSettings/public')),tx.get(db.doc('gcwSettings/control'))]);
  if(existing.exists){const order=existing.data();if(order.uid!==uid||order.packageId!==packageId||order.cost!==expectedCost)throw new PublicError(409,'Purchase ID belongs to different details.');return {id,uid,contractId,status:order.status,replayed:true};}
  const p=player.data(),s=state.data()||{uid,active:[],firstOrderId:'',firstInvestmentCost:0},cfg=settings.data(),ctl=control.data();
  if(!p||p.blocked||!wallet(p).every(valid)||!Number.isSafeInteger(p.revision))throw new PublicError(403,'Account unavailable.');
  if(ctl?.mode&&ctl.mode!=='open'||ctl?.packages===false||cfg?.config?.maintenance)throw new PublicError(403,'Package purchases are paused.');
  let plan;try{plan=plans.quote(packageId,cfg,now);}catch(e){throw new PublicError(400,e.message);}
  if(plan.cost!==expectedCost)throw new PublicError(409,'Price changed. Review the plan again.');
  if(p.balance<plan.cost)throw new PublicError(409,'Insufficient wallet balance. Deposit first.');
  if(!Array.isArray(s.active)||s.active.length>=3)throw new PublicError(409,'Complete a package first; maximum 3 open contracts.');
  const date=stamp(),next=wallet(p);next[0]-=plan.cost;
  const contract={uid,orderId:id,giftId:contractId,packageId,kind:plan.kind,name:plan.name,funding:'wallet',policy:plan.policy,
   principal:plan.cost,periodMs:plan.periodMs,periodAmount:plan.periodAmount,periods:plan.periods,totalPayout:plan.periodAmount*plan.periods,
   paidPeriods:0,paidTotal:0,status:'active',startAt:date,createdAt:date,updatedAt:date,lastPayoutId:'',...(plan.kind==='special'?{maturityAt:plan.maturityAt}:{})};
  if(!valid(contract.totalPayout))throw new PublicError(409,'Contract payout exceeds limit.');
  tx.update(playerRef,{balance:next[0],revision:p.revision+1,lastAuditId:contractId,updatedAt:date});
  tx.create(orderRef,{uid,packageId,index:-1,kind:plan.kind,funding:'wallet',name:plan.name,cost:plan.cost,status:'approved',policy:plan.policy,createdAt:date,updatedAt:date,actor:'server:investment'});
  tx.create(db.doc('gcwContracts/'+contractId),contract);
  tx.create(db.doc(`gcwPlayers/${uid}/gifts/${contractId}`),{uid,packageId,name:plan.name,description:plans.terms(plan),days:plan.days,status:'active',mode:'catalogue',value:plan.cost,contractId,reason:'Wallet purchase',actor:'server:investment',createdAt:date});
  tx.set(stateRef,{...s,uid,active:[...s.active,contractId],firstOrderId:s.firstInvestmentCost>0?s.firstOrderId:id,firstInvestmentCost:s.firstInvestmentCost>0?s.firstInvestmentCost:plan.cost,updatedAt:date});
  tx.create(db.doc('gcwAudit/'+contractId),{kind:'Package purchase',playerId:uid,actor:'server:investment',reason:'Member wallet purchase; no purchase commission',before:wallet(p),after:next,createdAt:date});
  tx.create(db.doc(`gcwPlayers/${uid}/ledger/${contractId}`),{uid,type:'Package purchase',amount:-plan.cost,held:0,ref:contractId,reason:'Wallet purchase and immediate activation',createdAt:date});
  return {id,uid,contractId,status:'approved',replayed:false};
 });
}
