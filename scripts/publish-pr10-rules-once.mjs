// One-time publisher for the exact PR #10 rules, explicitly approved by the user.
// This is not a project build hook. Invoke only against the pinned PR #10 deployment.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
const expected='5da56f94edef68a06d4d8036dc7a46fdb7b4a06dfed4d299e45e494dcbd5a403';
const content=await readFile('firestore.rules','utf8');
if(createHash('sha256').update(content).digest('hex')!==expected)throw Error('RULES_HASH_MISMATCH');
if(process.env.VERCEL_ENV!=='production')throw Error('PRODUCTION_REQUIRED');
if(process.env.VERCEL_GIT_COMMIT_SHA&&process.env.VERCEL_GIT_COMMIT_SHA!=='2286e9097fb210efc7921c7f25b0177db6a65603')throw Error('COMMIT_MISMATCH');
const {services}=await import('./server/firebase.mjs');services();
const require=createRequire(import.meta.url),{getApp}=require('firebase-admin/app');
const {access_token:token}=await getApp().options.credential.getAccessToken();
const project='projects/goldcoinwin',release=project+'/releases/cloud.firestore';
async function api(method,path,body){
 const r=await fetch('https://firebaserules.googleapis.com/v1/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(20000)});
 if(!r.ok)throw Error('FIREBASE_RULES_HTTP_'+r.status);
 return r.json();
}
const current=await api('GET',release);
if(!current.rulesetName.startsWith(project+'/rulesets/')||!new RegExp('^[A-Za-z0-9-]+$').test(current.rulesetName.slice((project+'/rulesets/').length)))throw Error('RULESET_PROJECT_MISMATCH');
const existing=await api('GET',current.rulesetName);
const prior=createHash('sha256').update(existing.source?.files?.[0]?.content||'').digest('hex');
if(existing.source?.files?.length===1&&prior===expected){console.log('GCW_RULES_VERIFIED '+JSON.stringify({changed:false,sha256:expected,ruleset:current.rulesetName}));}
else{
 const next=await api('POST',project+'/rulesets',{source:{files:[{name:'firestore.rules',content}]}});
 const published=await api('PATCH',release,{release:{name:release,rulesetName:next.name},updateMask:'ruleset_name'});
 if(published.rulesetName!==next.name)throw Error('RULES_RELEASE_MISMATCH');
 const verified=await api('GET',release);
 if(verified.rulesetName!==next.name)throw Error('RULES_VERIFICATION_FAILED');
 console.log('GCW_RULES_VERIFIED '+JSON.stringify({changed:true,sha256:expected,previousRuleset:current.rulesetName,ruleset:next.name}));
}

