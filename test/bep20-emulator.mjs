import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createOrder, creditOrder } from '../server/bep20.mjs';
const require=createRequire(import.meta.url);
const {initializeApp,deleteApp}=require('firebase-admin/app');
const {getFirestore,FieldValue}=require('firebase-admin/firestore');
if(!process.env.FIRESTORE_EMULATOR_HOST)throw Error('Run only against the Firestore emulator.');

test('real Firestore transactions credit one deposit and first-deposit commissions exactly once under concurrent retries',async()=>{
 const app=initializeApp({projectId:'demo-goldcoinwind-bep20'},'bep20-emulator-test'),db=getFirestore(app);
 try{
  const now=Date.now(),uid='emulator-member',id='BEP-11111111-1111-1111-1111-111111111111';
  const profile=parent=>({uid,name:'Member',parent,balance:0,held:0,deposited:0,withdrawn:0,blocked:false,revision:0,createdAt:now});
  await Promise.all(Object.entries({
   ['gcwPlayers/'+uid]:profile('parent'),'gcwPlayers/parent':profile(''),
   'gcwSettings/public':{config:{autoBep20Enabled:true}},'gcwSettings/control':{mode:'open'},
   'gcwSettings/payments':{minDeposit:3000000,maxDeposit:3000000000,addresses:{BSC:'0x'+'1'.repeat(40)}}
  }).map(([p,v])=>db.doc(p).set(v)));
  const args={db,stamp:()=>FieldValue.serverTimestamp(),uid,id,value:'5',now,random:()=>123,rpc:async method=>({eth_chainId:'0x38',eth_call:'0x12',eth_blockNumber:'0x64'})[method]};
  const invoices=await Promise.all(Array.from({length:4},()=>createOrder(args)));
  assert.equal(new Set(invoices.map(x=>x.id)).size,1);
  const proof={pending:false,amount:5000123,txHash:'0x'+'a'.repeat(64),block:101,blockHash:'0x'+'b'.repeat(64),logIndex:2,confirmations:12};
  await Promise.all(Array.from({length:4},()=>creditOrder({...args,proof})));
  const member=(await db.doc('gcwPlayers/'+uid).get()).data(),parent=(await db.doc('gcwPlayers/parent').get()).data();
  assert.equal(member.balance,5000123);assert.equal(member.deposited,5000123);assert.equal(member.revision,1);
  assert.equal(parent.balance,750018);assert.equal(parent.revision,1);
  assert.equal((await db.collection('gcwTransfers').get()).size,1);
  assert.equal((await db.doc('gcwTeamStats/parent').get()).data().fundedCount,1);
  assert.equal((await db.doc('gcwBep20Orders/'+id).get()).data().status,'confirmed');
 }finally{await deleteApp(app);}
});
