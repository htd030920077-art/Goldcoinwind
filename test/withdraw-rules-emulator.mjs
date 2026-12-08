import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore, Timestamp } = require('firebase-admin/firestore');
const host = process.env.FIRESTORE_EMULATOR_HOST;
if (!/^127\.0\.0\.1:\d+$/.test(host || '')) throw Error('A local emulator is required.');
const project = 'demo-goldcoinwind-tests', app = initializeApp({ projectId: project }, 'withdraw-rules-test'), db = getFirestore(app);
const prefix = `projects/${project}/databases/(default)/documents/`, address = '0x' + '1'.repeat(40);
const value = v => typeof v === 'number' ? { integerValue: String(v) } : typeof v === 'boolean' ? { booleanValue:v } : { stringValue:v };
const fields = data => Object.fromEntries(Object.entries(data).map(([k,v]) => [k,value(v)]));
const transforms = names => names.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
function jwt(uid) {
  const now = Math.floor(Date.now()/1000);
  return Buffer.from(JSON.stringify({alg:'none',typ:'JWT'})).toString('base64url') + '.' + Buffer.from(JSON.stringify({iss:'https://securetoken.google.com/'+project,aud:project,sub:uid,user_id:uid,iat:now,exp:now+3600,auth_time:now,firebase:{sign_in_provider:'custom'}})).toString('base64url') + '.';
}
async function attempt(uid,id,scenario) {
  const day=Math.floor((Date.now()+3600000)/86400000);
  const writes=[
    {update:{name:prefix+'gcwPlayers/'+uid,fields:fields({balance:8000000,held:2000000,revision:1,lastAuditId:'request-'+id})},updateMask:{fieldPaths:['balance','held','revision','lastAuditId','updatedAt']},updateTransforms:transforms(['updatedAt'])},
    {update:{name:prefix+'gcwRequests/'+id,fields:fields({uid,kind:'withdraw',amount:2000000,network:'BSC',address,txid:'',status:'pending',reviewRequired:false,day,note:'',activeContractId:uid})},updateTransforms:transforms(['createdAt','updatedAt'])},
    {update:{name:prefix+`gcwPlayers/${uid}/withdrawDays/${day}`,fields:fields({uid,day,amount:2000000,lastRequest:id})},updateTransforms:transforms(['updatedAt'])}
  ];
  if(scenario==='bad-wallet')writes[0].update.fields.balance=value(9000000);
  if(scenario==='bad-bucket')writes[2].update.fields.amount=value(1);
  if(scenario==='no-request')writes.splice(1,1);
  if(scenario==='no-wallet')writes.splice(0,1);
  return fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents:commit`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt(uid)},body:JSON.stringify({writes})});
}
test('real Firestore rules allow the active 25-friend gift without a deposit and reject inactive or foreign contracts',async()=>{
  try {
    const loaded=await fetch(`http://${host}/emulator/v1/projects/${project}:securityRules`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}]}})});assert.equal(loaded.ok,true,await loaded.text());
    await fetch(`http://${host}/emulator/v1/projects/${project}/databases/(default)/documents`,{method:'DELETE'});
    await db.doc('gcwSettings/payments').set({minWithdraw:2000000,maxWithdraw:2000000000,dailyCap:5000000000});
    await db.doc('gcwSettings/control').set({mode:'open'});await db.doc('gcwSettings/public').set({config:{maintenance:false}});
    await db.doc('gcwWithdrawalWallets/'+address).set({count:1});
    for(const scenario of ['referral','paid','none','paused','completed','revoked','expired','foreign','three-active','bad-wallet','bad-bucket','no-request','no-wallet','shared-review','not-in-state']) {
      const uid='rules-'+scenario,now=Date.now(),contract={uid,kind:'referral',funding:'gift',packageId:'launch-25',status:'active',startAt:Timestamp.fromMillis(now-1000),periodMs:86400000,periods:2,paidPeriods:0};
      if(['paused','completed','revoked'].includes(scenario))contract.status=scenario;
      if(scenario==='expired')contract.startAt=Timestamp.fromMillis(now-3*86400000);
      if(scenario==='foreign')contract.uid='someone-else';
      const ids=['none','not-in-state'].includes(scenario)?[]:scenario==='three-active'?['first-'+uid,'second-'+uid,uid]:[uid];
      await db.doc('gcwWithdrawalWallets/'+address).set({count:scenario==='shared-review'?3:1});
      await db.doc('gcwPlayers/'+uid).set({uid,balance:10000000,held:0,deposited:scenario==='referral'?0:10000000,withdrawn:0,revision:0,lastAuditId:'',blocked:false});
      await db.doc('gcwWithdrawalWallets/'+address+'/members/'+uid).set({uid});
      await db.doc('gcwInvestmentState/'+uid).set({uid,active:ids,firstOrderId:'legacy'});
      await db.doc('gcwContracts/'+uid).set(contract);
      if(scenario==='three-active')for(const id of ids.slice(0,2))await db.doc('gcwContracts/'+id).set({...contract,status:'paused'});
      const response=await attempt(uid,'withdraw-'+uid,scenario),body=await response.json();
      const allowed=['referral','paid','three-active'].includes(scenario);
      assert.equal(response.ok,allowed,JSON.stringify({scenario,status:response.status,body}));
      assert.equal((await db.doc('gcwPlayers/'+uid).get()).data().held,allowed?2000000:0);
      if(allowed){const replay=await attempt(uid,'withdraw-'+uid);assert.equal(replay.ok,false);assert.equal((await db.doc('gcwPlayers/'+uid).get()).data().held,2000000);}
    }
  } finally { await deleteApp(app); }
});
