import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createOrder, lookupPayment } from '../server/bep20.mjs';
const require=createRequire(import.meta.url);
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore,FieldValue}=require('firebase-admin/firestore');
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Run only against the Firestore emulator.');

test('real Firestore TXID lookups grant one package and commission exactly once under concurrent retries',async()=>{
 const app=initializeApp({projectId:'demo-gcw-bep20-'+Date.now().toString(36)},'bep20-emulator-test'),db=getFirestore(app);
 try{
  const now=globalThis.GWPlans.OPEN_AT+1000,uid='emulator-member',id='BEP-11111111-1111-1111-1111-111111111111';
  const profile=parent=>({uid,name:'Member',parent,balance:0,held:0,deposited:0,withdrawn:0,blocked:false,revision:0,createdAt:now});
  await Promise.all(Object.entries({
   ['gcwPlayers/'+uid]:profile('parent'),'gcwPlayers/parent':profile(''),
   'gcwSettings/public':{config:{autoBep20Enabled:true}},'gcwSettings/control':{mode:'open'},
   'gcwSettings/payments':{minDeposit:3000000,maxDeposit:3000000000,addresses:{BSC:'0x'+'1'.repeat(40)}}
  }).map(([p,v])=>db.doc(p).set(v)));
  const args={db,stamp:()=>FieldValue.serverTimestamp(),uid,id,value:'7',packageId:'daily-7-v1',now,random:()=>123,rpc:async method=>({eth_chainId:'0x38',eth_call:'0x12',eth_blockNumber:'0x64'})[method]};
  const invoices=await Promise.all(Array.from({length:4},()=>createOrder(args)));
  assert.equal(new Set(invoices.map(x=>x.id)).size,1);
  const proof={pending:false,amount:7000123,txHash:'0x'+'a'.repeat(64),block:101,blockHash:'0x'+'b'.repeat(64),logIndex:2,confirmations:12};
  const receipt={transactionHash:proof.txHash,status:'0x1',blockNumber:'0x65',blockHash:proof.blockHash,logs:[{address:'0x55d398326f99059ff775485246999027b3197955',transactionHash:proof.txHash,blockHash:proof.blockHash,logIndex:'0x2',topics:['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef','0x'+'0'.repeat(64),'0x'+('1'.repeat(40)).padStart(64,'0')],data:'0x'+(7000123n*1000000000000n).toString(16)}]};
  const rpc=async method=>method==='eth_getTransactionReceipt'?receipt:method==='eth_getBlockByNumber'?{hash:proof.blockHash,timestamp:'0x'+BigInt((now+1000)/1000).toString(16)}:method==='eth_blockNumber'?'0x70':args.rpc(method);
  const lookups=await Promise.all(Array.from({length:4},()=>lookupPayment({...args,rpc,txHash:proof.txHash})));assert.ok(lookups.every(r=>r.lookupStatus==='fulfilled'));
  const member=(await db.doc('gcwPlayers/'+uid).get()).data(),parent=(await db.doc('gcwPlayers/parent').get()).data();
  assert.equal(member.balance,0);assert.equal(member.deposited,7000123);assert.equal(member.revision,1);
  assert.equal(parent.balance,700000);assert.equal(parent.revision,1);
  assert.equal((await db.collection('gcwTransfers').get()).size,1);
  const contract=(await db.doc('gcwContracts/order-'+id).get()).data();assert.equal(contract.status,'active');assert.equal(contract.periodAmount,420000);assert.equal(contract.periods,50);assert.ok(contract.startAt.toMillis()>0);
  assert.equal((await db.collection('gcwContracts').get()).size,1);
  assert.equal((await db.doc('gcwTeamStats/parent').get()).data().fundedCount,1);
  assert.equal((await db.doc('gcwBep20Orders/'+id).get()).data().status,'confirmed');
 }finally{await deleteApp(app);}
});
