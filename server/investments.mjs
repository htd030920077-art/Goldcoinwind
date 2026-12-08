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
  if(!Array.isArray(s.active)||s.active.length+(s.depositReservation?1:0)>=3)throw new PublicError(409,'Complete a package first; maximum 3 open contracts.');
  const uplines=await prepareCommissions({db,tx,uid,p,cost:plan.cost});
  const date=stamp(),next=wallet(p);next[0]-=plan.cost;
  writeActivation({db,tx,uid,id,p,s,plan,date,uplines,funding:'wallet'});
  tx.create(db.doc('gcwAudit/'+contractId),{kind:'Package purchase',playerId:uid,actor:'server:investment',reason:'Member wallet purchase and activation',before:wallet(p),after:next,createdAt:date});
  tx.create(db.doc(`gcwPlayers/${uid}/ledger/${contractId}`),{uid,type:'Package purchase',amount:-plan.cost,held:0,ref:contractId,reason:'Wallet purchase and immediate activation',createdAt:date});
  return {id,uid,contractId,status:'approved',replayed:false};
 });
}

export async function prepareCommissions({db,tx,uid,p,cost}){
 const uplines=[],seen=new Set([uid]);let parent=p.parent;
  for(let level=1;level<=3&&parent&&!seen.has(parent);level++){
   seen.add(parent);const [up,earn]=await Promise.all([tx.get(db.doc('gcwPlayers/'+parent)),tx.get(db.doc('gcwEarnings/'+parent))]);
   if(!up.exists)break;const u=up.data(),rate=[10,3,2][level-1],amount=Number(BigInt(cost)*BigInt(rate)/100n);
   if(!u.blocked&&amount){if(!wallet(u).every(valid)||!valid(u.balance+amount)||!Number.isSafeInteger(u.revision))throw new PublicError(409,'Upline wallet exceeds limit.');
    const earned=earn.data()||{direct:0,indirect:0,total:0};if(![earned.direct,earned.indirect,earned.total].every(valid)||!valid(earned.total+amount))throw new PublicError(409,'Commission total exceeds limit.');
    uplines.push({uid:parent,p:u,earned,level,rate,amount});}
   parent=u.parent;
  }
 return uplines;
}

export function writeActivation({db,tx,uid,id,p,s,plan,date,uplines,funding}){
 const contractId="order-"+id,packageId=plan.id;
  const contract={uid,orderId:id,giftId:contractId,packageId,kind:plan.kind,name:plan.name,funding,policy:plan.policy,
   principal:plan.cost,periodMs:plan.periodMs,periodAmount:plan.periodAmount,periods:plan.periods,totalPayout:plan.periodAmount*plan.periods,
   paidPeriods:0,paidTotal:0,status:'active',startAt:date,createdAt:date,updatedAt:date,lastPayoutId:'',...(plan.kind==='special'?{maturityAt:plan.maturityAt}:{})};
  if(!valid(contract.totalPayout))throw new PublicError(409,'Contract payout exceeds limit.');
  if(funding==='wallet')tx.update(db.doc('gcwPlayers/'+uid),{balance:p.balance-plan.cost,revision:p.revision+1,lastAuditId:contractId,updatedAt:date});
  tx.create(db.doc('gcwOrders/'+id),{uid,packageId,index:-1,kind:plan.kind,funding,name:plan.name,cost:plan.cost,status:'approved',policy:plan.policy,createdAt:date,updatedAt:date,actor:'server:investment'});
  tx.create(db.doc('gcwContracts/'+contractId),contract);
  tx.create(db.doc(`gcwPlayers/${uid}/gifts/${contractId}`),{uid,packageId,name:plan.name,description:plans.terms(plan),days:plan.days,status:'active',mode:'catalogue',value:plan.cost,contractId,reason:funding==='wallet'?'Wallet purchase':'Verified direct deposit',actor:'server:investment',createdAt:date});
  tx.set(db.doc('gcwInvestmentState/'+uid),{...s,depositReservation:funding==='deposit'?null:s.depositReservation||null,uid,active:[...s.active,contractId],firstOrderId:s.firstInvestmentCost>0?s.firstOrderId:id,firstInvestmentCost:s.firstInvestmentCost>0?s.firstInvestmentCost:plan.cost,updatedAt:date});
  tx.create(db.doc('gcwPurchaseCommissions/'+id),{uid,orderId:id,cost:plan.cost,policy:'purchase-v1',createdAt:date});
  for(const u of uplines){const key='purchase-commission-'+id+'-F'+u.level,after=wallet(u.p);after[0]+=u.amount;
   tx.update(db.doc('gcwPlayers/'+u.uid),{balance:after[0],revision:u.p.revision+1,lastAuditId:key,updatedAt:date});
   tx.create(db.doc(`gcwPlayers/${u.uid}/ledger/${key}`),{uid:u.uid,type:'Referral commission',amount:u.amount,held:0,ref:id,reason:'F'+u.level+' paid package purchase',source:'package-purchase',createdAt:date});
   tx.create(db.doc(`gcwPlayers/${u.uid}/commissions/${key}`),{buyerUid:uid,buyerName:p.name,orderId:id,level:u.level,percent:u.rate,amount:u.amount,source:'package-purchase',createdAt:date});
   tx.set(db.doc('gcwEarnings/'+u.uid),{direct:u.earned.direct+(u.level===1?u.amount:0),indirect:u.earned.indirect+(u.level===1?0:u.amount),total:u.earned.total+u.amount,updatedAt:date});
   tx.create(db.doc('gcwAudit/'+key),{kind:'Referral commission',playerId:u.uid,actor:'server:investment',reason:'F'+u.level+' paid package purchase '+id,before:wallet(u.p),after,createdAt:date});
  }
 return contractId;
}
