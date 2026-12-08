import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {reserveWithdrawal,processWithdrawal} from '../server/withdrawals.mjs';
import {PAYOUT_ADDRESS} from '../server/withdrawal-chain.mjs';
const require=createRequire(import.meta.url),{initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore,FieldValue,Timestamp}=require('firebase-admin/firestore');
const host=process.env.FIRESTORE_EMULATOR_HOST;if(!/^127\.0\.0\.1:\d+$/.test(host||''))throw Error('Local Firestore emulator required');
const project='demo-gcw-withdraw-auto',app=initializeApp({projectId:project},'automatic-withdrawal-tests'),db=getFirestore(app),address='0x'+'2'.repeat(40),id='11111111-1111-4111-8111-111111111111';
function jwt(uid){const now=Math.floor(Date.now()/1000);return Buffer.from('{"alg":"none","typ":"JWT"}').toString('base64url')+'.'+Buffer.from(JSON.stringify({iss:'https://securetoken.google.com/'+project,aud:project,sub:uid,user_id:uid,iat:now,exp:now+3600,auth_time:now,firebase:{sign_in_provider:'custom'}})).toString('base64url')+'.';}
test('real Firestore reservation and settlement survive concurrent deliveries without duplicate payment or exposed signing bytes',async()=>{try{
 const rules=await fetch(`http://${host}/emulator/v1/projects/${project}:securityRules`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}]}})});assert.equal(rules.ok,true,await rules.text());
 await fetch(`http://${host}/emulator/v1/projects/${project}/databases/(default)/documents`,{method:'DELETE'});
 const now=Date.now(),uid='member',stamp=()=>FieldValue.serverTimestamp();
 const seeds={'gcwPlayers/member':{uid,balance:10000000,held:0,deposited:0,withdrawn:0,blocked:false,revision:0},'gcwSettings/payments':{minWithdraw:2000000,maxWithdraw:2000000000,dailyCap:5000000000},'gcwSettings/control':{mode:'open'},'gcwSettings/public':{config:{maintenance:false}},'gcwInvestmentState/member':{active:['gift']},'gcwContracts/gift':{uid,status:'active',kind:'referral',startAt:Timestamp.fromMillis(now-1000),periods:50,paidPeriods:0,periodMs:86400000},['gcwWithdrawalWallets/'+address]:{count:1},['gcwWithdrawalWallets/'+address+'/members/member']:{uid},'gcwAdmins/admin':{enabled:true}};
 await Promise.all(Object.entries(seeds).map(([p,v])=>db.doc(p).set(v)));
 const args={db,stamp,uid,id,address,value:'2'};await Promise.all(Array.from({length:4},()=>reserveWithdrawal(args)));assert.equal((await db.doc('gcwPlayers/member').get()).data().held,2000000);
 let signs=0,confirmed=false;const chain={config:{enabled:true,configured:true},prepare:async()=>({usdt:100000000000000000000n,native:1000000n,nonce:3,gasFee:'100'}),sign:async()=>{signs++;return {raw:'private-signed-bytes',hash:'0x'+'a'.repeat(64)};},receipt:async()=>({state:confirmed?'confirmed':'absent',confirmations:confirmed?12:0}),broadcast:async()=>{}};
 await Promise.all(Array.from({length:4},()=>processWithdrawal({...args,chain})));assert.equal(signs,1);assert.equal((await db.doc('gcwPayoutWallets/'+PAYOUT_ADDRESS).get()).data().reservedMicros,'2000000');
 // The existing rules cannot manually approve an automatic request in processing state.
 for(const actor of ['member','admin']){const privateRead=await fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents/gcwPayouts/${id}`,{headers:{Authorization:'Bearer '+jwt(actor)}});assert.equal(privateRead.status,403);}
 const edit=await fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents/gcwRequests/${id}?updateMask.fieldPaths=status`,{method:'PATCH',headers:{Authorization:'Bearer '+jwt('admin'),'Content-Type':'application/json'},body:JSON.stringify({fields:{status:{stringValue:'confirmed'}}})});assert.equal(edit.status,403);
 confirmed=true;await Promise.all(Array.from({length:4},()=>processWithdrawal({...args,chain})));const p=(await db.doc('gcwPlayers/member').get()).data();assert.equal(p.balance,8000000);assert.equal(p.held,0);assert.equal(p.withdrawn,2000000);assert.equal((await db.collection('gcwTransfers').get()).size,1);assert.equal((await db.collection('gcwPlayers/member/ledger').get()).size,1);
 }finally{await deleteApp(app);}});
