import {randomUUID} from 'node:crypto';
import {PublicError} from './telegram.mjs';
import {amount as parseAmount,CONFIRMATIONS} from './bep20.mjs';
import {atoms,PAYOUT_ADDRESS} from './withdrawal-chain.mjs';
const max=1000000000000000,valid=n=>Number.isSafeInteger(n)&&n>=0&&n<=max;
const wallet=p=>[p.balance,p.held,p.deposited,p.withdrawn],idValid=id=>/^[a-f0-9-]{36}$/.test(id||'');
const ms=t=>typeof t==='number'?t:t?.toMillis?.()||0;
export function activeWithdrawalContract(c,uid,now){
 if(c?.uid!==uid||c.status!=='active'||!Number.isSafeInteger(c.periods)||c.periods<=0||!Number.isSafeInteger(c.paidPeriods)||c.paidPeriods<0||c.paidPeriods>=c.periods||!Number.isSafeInteger(c.periodMs)||c.periodMs<=0)return false;
 const start=ms(c.startAt),maturity=[1796425200000,1796684400000].includes(c.maturityAt)?1796857200000:c.maturityAt,end=c.kind==='special'?maturity:start+c.periodMs*c.periods;
 return start>0&&start<=now&&Number.isSafeInteger(end)&&end>now;
}
export async function reserveWithdrawal({db,stamp,uid,id,value,address,network='BSC',now=Date.now()}){
 if(!idValid(id))throw new PublicError(400,'Mã yêu cầu rút không hợp lệ.');
 const amount=parseAmount(value),destination=String(address||'').trim().toLowerCase();
 if(network!=='BSC'||!/^0x[0-9a-f]{40}$/.test(destination)||/^0x0{40}$/.test(destination)||[PAYOUT_ADDRESS,'0x55d398326f99059ff775485246999027b3197955'].includes(destination))throw new PublicError(400,'Địa chỉ nhận USDT BEP20 không hợp lệ.');
 return db.runTransaction(async tx=>{
  const ref=db.doc('gcwRequests/'+id),pr=db.doc('gcwPlayers/'+uid),day=Math.floor((now+3600000)/86400000),dr=db.doc(`gcwPlayers/${uid}/withdrawDays/${day}`);
  const [old,profile,settings,control,pub,investment,registry,member,daily]=await Promise.all([tx.get(ref),tx.get(pr),tx.get(db.doc('gcwSettings/payments')),tx.get(db.doc('gcwSettings/control')),tx.get(db.doc('gcwSettings/public')),tx.get(db.doc('gcwInvestmentState/'+uid)),tx.get(db.doc('gcwWithdrawalWallets/'+destination)),tx.get(db.doc(`gcwWithdrawalWallets/${destination}/members/${uid}`)),tx.get(dr)]);
  if(old.exists){const r=old.data();if(r.uid!==uid||r.kind!=='withdraw'||r.amount!==amount||r.address!==destination||r.network!=='BSC')throw new PublicError(409,'Mã yêu cầu đã dùng cho nội dung khác.');return {id,uid,status:r.status,mode:r.payoutMode||'manual',replayed:true};}
  const p=profile.data(),cfg=settings.data(),ctl=control.data();
  if(!p||p.blocked||!wallet(p).every(valid)||!Number.isSafeInteger(p.revision)||!valid(p.held+amount))throw new PublicError(403,'Tài khoản không thể rút tiền.');
  if(ctl&&ctl.mode!=='open'||pub.data()?.config?.maintenance)throw new PublicError(403,'Hệ thống đang bảo trì.');
  if(!cfg||![cfg.minWithdraw,cfg.maxWithdraw,cfg.dailyCap].every(valid)||cfg.minWithdraw>cfg.maxWithdraw)throw new PublicError(503,'Chưa cấu hình hạn mức rút hợp lệ.');
  if(amount<Math.max(2000000,cfg.minWithdraw)||amount>Math.min(2000000000,cfg.maxWithdraw)||amount>p.balance)throw new PublicError(400,'Số dư hoặc số tiền rút không đáp ứng hạn mức.');
  if(!member.exists)throw new PublicError(400,'Hãy kiểm tra địa chỉ ví trước khi rút.');
  const ids=(investment.data()?.active||[]).slice(0,3),contracts=await Promise.all(ids.map(id=>tx.get(db.doc('gcwContracts/'+id)))),active=contracts.map((s,i)=>({...s.data(),id:ids[i]})).find(c=>activeWithdrawalContract(c,uid,now));
  if(!active)throw new PublicError(403,'Cần có gói đang hoạt động để rút tiền.');
  const spent=daily.data()?.amount||0;if(!valid(spent)||spent+amount>Math.min(5000000000,cfg.dailyCap))throw new PublicError(400,'Đã vượt hạn mức rút trong ngày.');
  const review=(registry.data()?.count||0)>=3,mode=review?'manual':'auto',status=review?'pending':'processing';
  tx.update(pr,{balance:p.balance-amount,held:p.held+amount,revision:p.revision+1,lastAuditId:'request-'+id,updatedAt:stamp()});
  tx.set(dr,{uid,day,amount:spent+amount,lastRequest:id,updatedAt:stamp()});
  tx.create(ref,{uid,kind:'withdraw',network:'BSC',amount,address:destination,txid:'',status,payoutMode:mode,payoutPhase:review?'review':'queued',reviewRequired:review,day,note:review?'Địa chỉ ví trùng cần rà soát theo quy tắc hiện tại.':'',activeContractId:active.id,createdAt:stamp(),updatedAt:stamp()});
  if(!review)tx.create(db.doc('gcwPayouts/'+id),{id,uid,amount,address:destination,day,phase:'queued',confirmations:0,createdAt:stamp(),createdAtMs:now,updatedAt:stamp()});
  return {id,uid,status,mode,replayed:false};
 });
}
const terminal=phase=>['confirmed','reverted','reconcile'].includes(phase);
export async function processWithdrawal({db,stamp,chain,id,now=Date.now(),leaseId=randomUUID()}){
 if(!idValid(id))throw Error('INVALID_PAYOUT_ID');
 const ref=db.doc('gcwPayouts/'+id),rr=db.doc('gcwRequests/'+id),wr=db.doc('gcwPayoutWallets/'+PAYOUT_ADDRESS);
 let intent=(await ref.get()).data();if(!intent||terminal(intent.phase))return intent?.phase||'missing';
 if(!intent.raw){
  if(!chain.config.enabled||!chain.config.configured)return 'disabled';
  const locked=await db.runTransaction(async tx=>{const w=await tx.get(wr),s=w.data()||{};if((s.leaseUntilMs||0)>now)return false;tx.set(wr,{...s,leaseId,leaseUntilMs:now+45000});return true;});if(!locked)return 'busy';
  try{
   const quote=await chain.prepare(intent.address,intent.amount);
   await db.runTransaction(async tx=>{
    const [row,request,profile,wallet,ctl,pub]=await Promise.all([tx.get(ref),tx.get(rr),tx.get(db.doc('gcwPlayers/'+intent.uid)),tx.get(wr),tx.get(db.doc('gcwSettings/control')),tx.get(db.doc('gcwSettings/public'))]);
    const r=row.data(),p=profile.data(),w=wallet.data(),requestData=request.data();if(r.raw||terminal(r.phase))return;
    if(w.leaseId!==leaseId||w.leaseUntilMs<=Date.now())throw Error('LEASE_EXPIRED');
    if(!requestData||requestData.payoutMode!=='auto'||requestData.status!=='processing'||requestData.uid!==r.uid||requestData.amount!==r.amount||requestData.address!==r.address||!p||p.blocked||!valid(p.held)||p.held<r.amount)throw Error('PAYOUT_REQUIRES_RECONCILIATION');
    if(ctl.data()?.mode&&ctl.data().mode!=='open'||pub.data()?.config?.maintenance)throw Error('PAYMENTS_PAUSED');
    const reserved=BigInt(w.reservedMicros||'0'),reservedGas=BigInt(w.reservedGas||'0');
    if(quote.usdt<atoms(reserved+BigInt(r.amount))||quote.native<reservedGas+BigInt(quote.gasFee))throw Error('WAITING_LIQUIDITY');
    const nonce=Math.max(quote.nonce,w.nextNonce||0);if(!Number.isSafeInteger(nonce))throw Error('INVALID_NONCE');
    const signed=await chain.sign(r,quote,nonce);
    tx.update(ref,{phase:'prepared',raw:signed.raw,txHash:signed.hash,nonce,gasFee:quote.gasFee,updatedAt:stamp()});
    tx.update(rr,{payoutPhase:'prepared',paidTxid:signed.hash,updatedAt:stamp()});
    tx.set(wr,{...w,nextNonce:nonce+1,reservedMicros:(reserved+BigInt(r.amount)).toString(),reservedGas:(reservedGas+BigInt(quote.gasFee)).toString(),leaseUntilMs:0,leaseId:''});
   });
  }catch(error){
   // No raw transaction has been sent. Record only bounded public codes, never SDK secrets.
   const phase=error.message==='PAYOUT_REQUIRES_RECONCILIATION'?'reconcile':error.message==='WAITING_LIQUIDITY'?'waiting_liquidity':'queued';
   await db.runTransaction(async tx=>{const [row,wallet]=await Promise.all([tx.get(ref),tx.get(wr)]),r=row.data(),w=wallet.data();if(!r.raw&&!terminal(r.phase)){tx.update(ref,{phase,updatedAt:stamp()});tx.update(rr,{payoutPhase:phase,updatedAt:stamp()});}if(w?.leaseId===leaseId)tx.update(wr,{leaseId:'',leaseUntilMs:0});});
   return phase;
  }
  intent=(await ref.get()).data();
 }
 if(!intent.raw)return intent.phase;
 const proof=await chain.receipt(intent);
 if(['confirmed','reverted'].includes(proof.state)){
  try{return await settleWithdrawal({db,stamp,id,txHash:intent.txHash,proof});}
  catch(error){if(!['PAYOUT_PROOF_MISMATCH','PAYOUT_RECONCILIATION_REQUIRED','PAYOUT_RESERVATION_MISMATCH','WALLET_LIMIT','DAY_RESERVATION_MISMATCH'].includes(error.message))throw error;await db.runTransaction(async tx=>{const row=await tx.get(ref);if(!terminal(row.data()?.phase)){tx.update(ref,{phase:'reconcile',updatedAt:stamp()});tx.update(rr,{payoutPhase:'reconcile',updatedAt:stamp()});}});return 'reconcile';}
 }
 if(proof.state==='reconcile'){
  await db.runTransaction(async tx=>{const row=await tx.get(ref);if(!terminal(row.data()?.phase)){tx.update(ref,{phase:'reconcile',updatedAt:stamp()});tx.update(rr,{payoutPhase:'reconcile',updatedAt:stamp()});}});return 'reconcile';
 }
 if(proof.state==='absent'&&chain.config.enabled&&chain.config.configured){
  // Retrying only these exact signed bytes cannot pay a request twice.
  try{await chain.broadcast(intent);}catch{return 'prepared';}
 }
 await db.runTransaction(async tx=>{const row=await tx.get(ref);if(!terminal(row.data()?.phase)){tx.update(ref,{phase:'broadcast',confirmations:proof.confirmations,updatedAt:stamp()});tx.update(rr,{payoutPhase:'broadcast',confirmations:proof.confirmations,updatedAt:stamp()});}});
 return 'broadcast';
}
export async function settleWithdrawal({db,stamp,id,txHash,proof}){
 if(!['confirmed','reverted'].includes(proof.state)||proof.confirmations<CONFIRMATIONS)throw Error('UNCONFIRMED_PAYOUT');
 return db.runTransaction(async tx=>{
  const ref=db.doc('gcwPayouts/'+id),rr=db.doc('gcwRequests/'+id),wr=db.doc('gcwPayoutWallets/'+PAYOUT_ADDRESS),row=await tx.get(ref),r=row.data();
  if(!r||!r.raw||r.txHash!==txHash)throw Error('PAYOUT_PROOF_MISMATCH');if(terminal(r.phase))return r.phase;
  const pr=db.doc('gcwPlayers/'+r.uid),dr=db.doc(`gcwPlayers/${r.uid}/withdrawDays/${r.day}`),tr=db.doc('gcwTransfers/BSC-'+txHash),operation='auto-withdraw-'+id;
  const [player,wallet,daily,transfer,request]=await Promise.all([tx.get(pr),tx.get(wr),tx.get(dr),tx.get(tr),tx.get(rr)]),p=player.data(),w=wallet.data(),q=request.data();
  if(!p||!walletStateValid(p)||p.held<r.amount||q?.status!=='processing'||q.payoutMode!=='auto'||q.uid!==r.uid||q.amount!==r.amount||q.address!==r.address||transfer.exists)throw Error('PAYOUT_RECONCILIATION_REQUIRED');
  const success=proof.state==='confirmed',balance=p.balance+(success?0:r.amount),withdrawn=p.withdrawn+(success?r.amount:0);
  if(!valid(balance)||!valid(withdrawn))throw Error('WALLET_LIMIT');
  const reserved=BigInt(w?.reservedMicros||'0')-BigInt(r.amount),gas=BigInt(w?.reservedGas||'0')-BigInt(r.gasFee);if(reserved<0n||gas<0n)throw Error('PAYOUT_RESERVATION_MISMATCH');
  const next={balance,held:p.held-r.amount,withdrawn},reason=success?'USDT BEP20 automatic withdrawal confirmed.':'On-chain transfer reverted; reserved amount refunded.';
  tx.update(pr,{...next,revision:p.revision+1,lastAuditId:operation,updatedAt:stamp()});
  tx.create(db.doc(`gcwPlayers/${r.uid}/ledger/${operation}`),{uid:r.uid,type:success?'Withdrawal paid':'Withdrawal refunded',amount:success?0:r.amount,held:-r.amount,ref:id,reason,createdAt:stamp()});
  tx.create(db.doc('gcwAudit/'+operation),{kind:success?'Withdrawal paid':'Withdrawal refunded',actor:'server:auto-withdraw',playerId:r.uid,reason,before:walletState(p),after:[balance,next.held,p.deposited,withdrawn],createdAt:stamp()});
  tx.create(tr,{uid:r.uid,kind:'withdraw',requestId:id,actor:'server:auto-withdraw',status:proof.state,createdAt:stamp()});
  if(!success){const spent=daily.data()?.amount;if(!valid(spent)||spent<r.amount)throw Error('DAY_RESERVATION_MISMATCH');tx.update(dr,{amount:spent-r.amount,updatedAt:stamp()});}
  tx.update(ref,{phase:proof.state,confirmations:proof.confirmations,updatedAt:stamp()});
  tx.update(rr,{status:success?'confirmed':'rejected',payoutPhase:proof.state,paidTxid:txHash,note:reason,actor:'server:auto-withdraw',confirmations:proof.confirmations,updatedAt:stamp()});
  tx.update(wr,{reservedMicros:reserved.toString(),reservedGas:gas.toString()});return proof.state;
 });
}
const walletState=p=>[p.balance,p.held,p.deposited,p.withdrawn];
const walletStateValid=p=>walletState(p).every(valid)&&Number.isSafeInteger(p.revision);
