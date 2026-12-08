import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {migrateGiftcodeBatches} from '../server/giftcode-migration.mjs';
const require=createRequire(import.meta.url),{initializeApp,deleteApp}=require('firebase-admin/app'),{getFirestore,Timestamp}=require('firebase-admin/firestore');
const host=process.env.FIRESTORE_EMULATOR_HOST;if(!/^127\.0\.0\.1:\d+$/.test(host||''))throw Error('Local emulator required');
const project='demo-gcw-gift-tests',app=initializeApp({projectId:project},'gift-rules'),db=getFirestore(app),prefix=`projects/${project}/databases/(default)/documents/`;
const batchA='11111111-1111-4111-8111-111111111111',batchB='22222222-2222-4222-8222-222222222222';
const fields=d=>Object.fromEntries(Object.entries(d).map(([k,v])=>[k,typeof v==='number'?{integerValue:String(v)}:{stringValue:v}]));
const time=names=>names.map(fieldPath=>({fieldPath,setToServerValue:'REQUEST_TIME'}));
function jwt(uid){const now=Math.floor(Date.now()/1000);return Buffer.from(JSON.stringify({alg:'none',typ:'JWT'})).toString('base64url')+'.'+Buffer.from(JSON.stringify({iss:'https://securetoken.google.com/'+project,aud:project,sub:uid,user_id:uid,iat:now,exp:now+3600,auth_time:now,firebase:{sign_in_provider:'custom'}})).toString('base64url')+'.';}
async function commit(uid,writes){const r=await fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents:commit`,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+jwt(uid)},body:JSON.stringify({writes})});return {ok:r.ok,status:r.status,body:await r.json()};}
async function redeem(uid,code,mode='normal'){
 const g=(await db.doc('gcwGiftcodes/'+code).get()).data(),p=(await db.doc('gcwPlayers/'+uid).get()).data();
 const writes=[
 {update:{name:prefix+'gcwGiftcodes/'+code,fields:fields({consumedBy:uid})},updateMask:{fieldPaths:['consumedBy','usedAt']},updateTransforms:time(['usedAt'])},
 {update:{name:prefix+'gcwPlayers/'+uid,fields:fields({balance:p.balance+g.amount,revision:p.revision+1,lastAuditId:'gift-'+code})},updateMask:{fieldPaths:['balance','revision','lastAuditId','updatedAt']},updateTransforms:time(['updatedAt'])},
 {update:{name:prefix+`gcwPlayers/${uid}/ledger/gift-${code}`,fields:fields({uid,type:'Gift code',amount:g.amount,held:0,ref:code,reason:'Gift code '+code})},updateTransforms:time(['createdAt'])}
 ];
 if(g.batchId&&mode!=='omit')writes.push({update:{name:prefix+`gcwPlayers/${uid}/giftBatches/${mode==='wrong-batch'?batchB:g.batchId}`,fields:fields({uid:mode==='wrong-uid'?'other':uid,batchId:g.batchId,code, ...(mode==='extra'?{extra:'bad'}:{})})},updateTransforms:time(['createdAt'])});
 return commit(uid,writes);
}
test('Firestore enforces one code per account per batch, including atomic races and hostile writes',async()=>{
 try{
 const loaded=await fetch(`http://${host}/emulator/v1/projects/${project}:securityRules`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({rules:{files:[{name:'firestore.rules',content:readFileSync(new URL('../firestore.rules',import.meta.url),'utf8')}]}})});assert.equal(loaded.ok,true,await loaded.text());
 await fetch(`http://${host}/emulator/v1/projects/${project}/databases/(default)/documents`,{method:'DELETE'});
 await db.doc('gcwSettings/control').set({mode:'open',giftcodes:true});await db.doc('gcwSettings/public').set({config:{maintenance:false}});
 for(const uid of ['member','other','race','bad-omit','bad-wrong-batch','bad-wrong-uid','bad-extra','legacy'])await db.doc('gcwPlayers/'+uid).set({uid,balance:0,held:0,deposited:0,withdrawn:0,blocked:false,revision:0,lastAuditId:''});
 const code=async(id,batchId=batchA)=>db.doc('gcwGiftcodes/'+id).set({...(batchId?{batchId}:{}),amount:1000000,enabled:true,consumedBy:'',actor:'admin',createdAt:Timestamp.now(),expiresAt:Timestamp.fromMillis(Date.now()+3600000)});
 for(const id of ['BATCH-A1','BATCH-A2','BATCH-A3','BATCH-A4','RACE-ONE','RACE-TWO'])await code(id);await code('BATCH-B1',batchB);
 let r=await redeem('member','BATCH-A1');assert.equal(r.ok,true,JSON.stringify(r));
 r=await redeem('member','BATCH-A2');assert.equal(r.ok,false,JSON.stringify(r));assert.equal((await db.doc('gcwPlayers/member').get()).data().balance,1000000);assert.equal((await db.doc('gcwGiftcodes/BATCH-A2').get()).data().consumedBy,'');
 assert.equal((await redeem('member','BATCH-B1')).ok,true);assert.equal((await redeem('other','BATCH-A2')).ok,true);
 for(const mode of ['omit','wrong-batch','wrong-uid','extra']){await code('BAD-'+mode.toUpperCase());r=await redeem('bad-'+mode,'BAD-'+mode.toUpperCase(),mode);assert.equal(r.ok,false,JSON.stringify({mode,...r}));}
 r=await commit('member',[{update:{name:prefix+`gcwPlayers/member/giftBatches/${batchB}`,fields:fields({uid:'member',batchId:batchB,code:'BATCH-A3'})},updateTransforms:time(['createdAt'])}]);assert.equal(r.ok,false);
 r=await commit('member',[{delete:prefix+`gcwPlayers/member/giftBatches/${batchA}`}]);assert.equal(r.ok,false);
 const race=await Promise.all(['RACE-ONE','RACE-TWO'].map(code=>redeem('race',code)));assert.equal(race.filter(x=>x.ok).length,1,JSON.stringify(race));assert.equal((await db.doc('gcwPlayers/race').get()).data().balance,1000000);
 await code('LEGACY-ONE','');assert.equal((await redeem('legacy','LEGACY-ONE')).ok,false);
 // Recover the original legacy wave and its historical recipient without changing balances.
 await code('LEGACY-USED','');await db.doc('gcwGiftcodes/LEGACY-USED').update({consumedBy:'legacy',usedAt:Timestamp.now()});
 await db.doc('gcwAudit/old-wave').set({kind:'giftcode-create',codes:['LEGACY-ONE','LEGACY-USED']});
 const migration=await migrateGiftcodeBatches({db,stamp:()=>Timestamp.now()});assert.ok(migration.updated>=2);assert.ok(migration.claims>=1);
 assert.equal((await redeem('legacy','LEGACY-ONE')).ok,false);assert.equal((await redeem('other','LEGACY-ONE')).ok,true);
 const walletBefore=(await db.doc('gcwPlayers/legacy').get()).data().balance;const replay=await migrateGiftcodeBatches({db,stamp:()=>Timestamp.now()});assert.equal(replay.updated,0);assert.equal(replay.claims,0);assert.equal((await db.doc('gcwPlayers/legacy').get()).data().balance,walletBefore);
 // Admin creation requires batch metadata, and a consumed code cannot be reassigned.
 await db.doc('gcwAdmins/admin').set({enabled:true});
 const newCode={update:{name:prefix+'gcwGiftcodes/ADMIN-NEW',fields:{...fields({batchId:batchA,amount:1000000,consumedBy:'',actor:'admin'}),enabled:{booleanValue:true},expiresAt:{timestampValue:new Date(Date.now()+3600000).toISOString()}}},updateTransforms:time(['createdAt'])};
 assert.equal((await commit('admin',[newCode])).ok,true);delete newCode.update.fields.batchId;newCode.update.name=prefix+'gcwGiftcodes/NO-BATCH';assert.equal((await commit('admin',[newCode])).ok,false);
 assert.equal((await commit('member',[{delete:prefix+'gcwGiftcodes/BATCH-A3'}])).ok,false);assert.equal((await commit('admin',[{delete:prefix+'gcwGiftcodes/BATCH-A3'}])).ok,false);
 const original=await (await fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents/gcwGiftcodes/BATCH-A3`,{headers:{Authorization:'Bearer '+jwt('admin')}})).json();
 const archive={update:{name:prefix+'gcwGiftcodeArchive/BATCH-A3',fields:{...fields({code:'BATCH-A3',deletedBy:'admin'}),original:{mapValue:{fields:original.fields}}}},updateTransforms:time(['deletedAt'])};
 assert.equal((await commit('admin',[archive,{delete:prefix+'gcwGiftcodes/BATCH-A3'}])).ok,true);
 assert.equal((await db.doc('gcwGiftcodeArchive/BATCH-A3').get()).data().original.amount,1000000);
 assert.equal((await commit('admin',[{delete:prefix+'gcwGiftcodeArchive/BATCH-A3'}])).ok,false);
 const bulk=Array.from({length:100},(_,i)=>({update:{name:prefix+'gcwGiftcodes/BULK-'+String(i).padStart(3,'0'),fields:{...newCode.update.fields,batchId:{stringValue:batchB}}},updateTransforms:time(['createdAt'])}));assert.equal((await commit('admin',bulk)).ok,true);
 const cleanup=[];for(let i=0;i<4;i++){const id='BULK-'+String(i).padStart(3,'0');const original=await (await fetch(`http://${host}/v1/projects/${project}/databases/(default)/documents/gcwGiftcodes/${id}`,{headers:{Authorization:'Bearer '+jwt('admin')}})).json();cleanup.push({update:{name:prefix+'gcwGiftcodeArchive/'+id,fields:{...fields({code:id,deletedBy:'admin'}),original:{mapValue:{fields:original.fields}}}},updateTransforms:time(['deletedAt'])},{delete:prefix+'gcwGiftcodes/'+id});}const cleared=await commit('admin',cleanup);assert.equal(cleared.ok,true,JSON.stringify(cleared));
 }finally{await deleteApp(app);}
});
