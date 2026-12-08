// One-time legacy batch recovery and rules upgrade. Not a recurring build hook.
// Never deletes giftcodes, alters balances, or changes existing financial receipts.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const expected='b1e4be58a0c5a02d0759fd038b851ad7df626c90caf3f8397aceefcbc0f5526d';
const previous='5db32d70f43aee9bbca09d647f02af80773e582cb20b5f1b9101ba966a5f50b3';
const commit=process.argv[2];
if(!/^[a-f0-9]{40}$/.test(commit||''))throw Error('PINNED_COMMIT_REQUIRED');
const sha=value=>createHash('sha256').update(value).digest('hex');
const content=await readFile('firestore.rules','utf8');
if(sha(content)!==expected)throw Error('RULES_HASH_MISMATCH');
if(process.env.VERCEL_ENV!=='production')throw Error('PRODUCTION_REQUIRED');
if(process.env.VERCEL_GIT_COMMIT_SHA!==commit)throw Error('COMMIT_MISMATCH');
const {services}=await import('../server/firebase.mjs');const backend=services();
const {planGiftcodeMigration,migrateGiftcodeBatches}=await import('../server/giftcode-migration.mjs');
const [codes,audits]=await Promise.all([backend.db.collection('gcwGiftcodes').get(),backend.db.collection('gcwAudit').where('kind','==','giftcode-create').get()]);
planGiftcodeMigration(codes.docs.map(d=>({...d.data(),id:d.id})),audits.docs.map(d=>({...d.data(),id:d.id}))); // Validate grouping before changing rules.
const require=createRequire(import.meta.url),{getApp}=require('firebase-admin/app');
const {access_token:token}=await getApp().options.credential.getAccessToken();
const project='projects/goldcoinwin',release=project+'/releases/cloud.firestore';
async function api(method,path,body){
 const r=await fetch('https://firebaserules.googleapis.com/v1/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('FIREBASE_RULES_HTTP_'+r.status);
 return r.json();
}
const current=await api('GET',release);
if(!current.rulesetName.startsWith(project+'/rulesets/'))throw Error('RULESET_PROJECT_MISMATCH');
const existing=await api('GET',current.rulesetName),prior=sha(existing.source?.files?.[0]?.content||'');
if(existing.source?.files?.length!==1||![previous,expected].includes(prior))throw Error('UNEXPECTED_LIVE_RULES_ABORT');
if(prior===expected)console.log('GCW_LEGACY_RULES_VERIFIED '+JSON.stringify({changed:false,sha256:expected,ruleset:current.rulesetName}));
else{
 const next=await api('POST',project+'/rulesets',{source:{files:[{name:'firestore.rules',content}]}});
 const published=await api('PATCH',release,{release:{name:release,rulesetName:next.name},updateMask:'ruleset_name'});
 if(published.rulesetName!==next.name)throw Error('RULES_RELEASE_MISMATCH');
 const verified=await api('GET',release);
 if(verified.rulesetName!==next.name)throw Error('RULES_VERIFICATION_FAILED');
 console.log('GCW_LEGACY_RULES_VERIFIED '+JSON.stringify({changed:true,sha256:expected,previousRuleset:current.rulesetName,ruleset:next.name}));
}

console.log('GCW_LEGACY_MIGRATION_VERIFIED '+JSON.stringify(await migrateGiftcodeBatches(backend)));
