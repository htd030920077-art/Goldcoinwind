const {JSDOM}=require('jsdom');const fs=require('fs');const assert=require('node:assert/strict');const root=require('node:path').resolve(__dirname,'..');const test=require('node:test');
const sdk=`window.__links=[];window.Telegram={WebApp:{initData:'signed-test-data',ready(){},expand(){},onEvent(){},openTelegramLink(u){window.__links.push(u)},BackButton:{show(){},hide(){},onClick(f){window.__back=f}}}};`;
const appModule=`export function getApps(){return []} export function initializeApp(){return {}}`;
const authModule=`let listeners=[];let currentUser=null;export const inMemoryPersistence={};export function getAuth(){return {get currentUser(){return currentUser}}}export async function setPersistence(){}export function onAuthStateChanged(a,cb){listeners.push(cb);cb(null)}export async function signInWithCustomToken(a,token){currentUser={uid:'tg-12345',email:null,getIdTokenResult:async()=>({claims:{telegram_verified:true,telegram_id:'12345'}})};listeners.forEach(f=>f(currentUser));return {user:currentUser}}export async function signOut(){currentUser=null;listeners.forEach(f=>f(null))}`;
const firestoreModule=`
export function getFirestore(){return {}}
export const serverTimestamp=()=>Date.now();
export function doc(...v){return {path:v.map(x=>typeof x==='string'?x:x?.path||'').filter(Boolean).join('/')}}
export const collection=doc;
export function query(r){return {...r,isQuery:true}}
export const where=()=>({}),orderBy=()=>({}),limit=()=>({});
const profile={uid:'tg-12345',name:'Đức',email:'',phone:'',balance:0,held:0,deposited:0,withdrawn:0,blocked:false,parent:'',code:'GCWtg-12345',revision:0,createdAt:1,updatedAt:1};
function snap(r){let data;if(r.path==='gcwSettings/public')data={...window.GW_INITIAL,revision:1};if(r.path==='gcwPlayers/tg-12345')data=profile;return {id:r.path.split('/').pop(),exists:()=>!!data,data:()=>data,docs:[],size:0}}
export function onSnapshot(r,cb){cb(snap(r));return ()=>{}}
export async function getDoc(r){return snap(r)}
export async function getDocs(){return {docs:[],size:0}}
export async function runTransaction(db,fn){return fn({get:getDoc,set(){},update(){}})}
`;

test('player UI with mocked Telegram and Firebase services',async()=>{
for(const mode of ['outside','inside','error']){
 const dom=new JSDOM(fs.readFileSync(root+'/index.html','utf8'),{url:'https://gcw.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;const errors=[];w.addEventListener('error',e=>errors.push(e.error?.message||e.message));
 w.structuredClone=structuredClone;w.AbortController=AbortController;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.fetch=async()=>({ok:mode!=='error',json:async()=>mode==='error'?{error:'Phiên Telegram đã hết hạn.'}:{token:'test',uid:'tg-12345',telegramId:'12345',name:'Đức',username:'duc'}});
 w.__mods={};
 for(const [key,code,names] of [['app',appModule,['getApps','initializeApp']],['auth',authModule,['inMemoryPersistence','getAuth','setPersistence','onAuthStateChanged','signInWithCustomToken','signOut']],['firestore',firestoreModule,['getFirestore','serverTimestamp','doc','collection','query','where','orderBy','limit','onSnapshot','getDoc','getDocs','runTransaction']]]){
  w.__mods[key]=w.eval('(function(){'+code.replaceAll('export ','')+';return {'+names.join(',')+'}})()');
 }
 if(mode!=='outside')w.eval(sdk);
 for(const script of [...w.document.querySelectorAll('script')]){
  if(script.src){if(script.src.includes('telegram.org'))continue;w.eval(fs.readFileSync(root+'/'+new URL(script.src).pathname.split('/').pop(),'utf8'));}
  else {let code=script.textContent.replaceAll("import(base+'firebase-app.js')","Promise.resolve(window.__mods.app)").replaceAll("import(base+'firebase-auth.js')","Promise.resolve(window.__mods.auth)").replaceAll("import(base+'firebase-firestore.js')","Promise.resolve(window.__mods.firestore)");w.eval(code);}
 }
 for(let i=0;i<100;i++){await new Promise(r=>setTimeout(r,10));if(mode==='outside'||['ready','error'].includes(w.GWTelegram.status))break;}
 const click=selector=>{const el=w.document.querySelector(selector);assert.ok(el,selector);el.click()};
 if(mode==='outside'){assert.ok(w.document.querySelector('[data-telegram-open]'));assert.equal(w.document.querySelector('input[type=email]'),null);}
 else if(mode==='error'){assert.match(w.document.querySelector('main').textContent,/Phiên Telegram đã hết hạn/);}
 else{
  assert.equal(w.GWTelegram.status,'ready',w.GWSpark.error);assert.equal(w.GWCloud.uid,'tg-12345');
  click('button[data-tab=me]');assert.match(w.document.querySelector('main').textContent,/@duc/);
  click('button[data-tab=friends]');assert.equal(w.document.querySelector('textarea[readonly]').value,'https://t.me/GoldCoinWin_bot?startapp=ref_GCWtg-12345');
  click('button[data-action=share]');await new Promise(r=>setTimeout(r,10));assert.match(w.__links[0],/^https:\/\/t.me\/share\/url/);
  w.__back();assert.equal(w.document.querySelector('button[data-tab=home]').className,'active');
 }
 assert.deepEqual(errors,[]);console.log('PASS DOM smoke:',mode);w.close();
}
});
