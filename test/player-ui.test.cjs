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
export function onSnapshot(r,cb){cb(snap(r));if(r.path==='gcwPlayers/tg-12345/ledger')window.__pushLedger=rows=>cb({docs:rows.map(row=>({id:row.id,data:()=>({...row,createdAt:1})}))});return ()=>{}}
export async function getDoc(r){return snap(r)}
export async function getDocs(){return {docs:[],size:0}}
export async function runTransaction(db,fn){return fn({get:getDoc,set(){},update(){}})}
`;

function captureUI(w,name){
 const node=w.document.documentElement.cloneNode(true);for(const el of [...node.querySelectorAll('script,link[rel=stylesheet]')])el.remove();
 const style=w.document.createElement('style');style.textContent=fs.readFileSync(root+'/member-panels.css','utf8');node.querySelector('head').append(style);
 const open=w.document.createElement('script');open.textContent='for(const d of document.querySelectorAll("dialog[open]")){d.removeAttribute("open");d.showModal();}';node.querySelector('body').append(open);
 fs.mkdirSync(process.env.GW_UI_CAPTURE_DIR,{recursive:true});fs.writeFileSync(process.env.GW_UI_CAPTURE_DIR+'/'+name+'.html','<!DOCTYPE html>'+node.outerHTML);
}

test('player UI with mocked Telegram and Firebase services',async()=>{
for(const mode of ['outside','inside','error','html-error','membership']){
 const dom=new JSDOM(fs.readFileSync(root+'/index.html','utf8'),{url:'https://gcw.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;const errors=[];w.addEventListener('error',e=>errors.push(e.error?.message||e.message));
 w.structuredClone=structuredClone;w.AbortController=AbortController;
 w.HTMLDialogElement.prototype.showModal=function(){this.open=true};w.HTMLDialogElement.prototype.close=function(){this.open=false};
 w.fetch=async()=>({status:mode==='html-error'?500:mode==='membership'?403:mode==='error'?401:200,ok:!['error','html-error','membership'].includes(mode),json:async()=>{if(mode==='html-error')throw Error('HTML error page');return mode==='membership'?{error:'Bạn đã rời nhóm. Hãy tham gia lại.',code:'GROUP_MEMBERSHIP_REQUIRED',previouslyJoined:true}:mode==='error'?{error:'Phiên Telegram đã hết hạn.'}:{token:'test',uid:'tg-12345',telegramId:'12345',name:'Đức',username:'duc'};}});
 w.__mods={};
 for(const [key,code,names] of [['app',appModule,['getApps','initializeApp']],['auth',authModule,['inMemoryPersistence','getAuth','setPersistence','onAuthStateChanged','signInWithCustomToken','signOut']],['firestore',firestoreModule,['getFirestore','serverTimestamp','doc','collection','query','where','orderBy','limit','onSnapshot','getDoc','getDocs','runTransaction']]]){
  w.__mods[key]=w.eval('(function(){'+code.replaceAll('export ','')+';return {'+names.join(',')+'}})()');
 }
 if(mode!=='outside')w.eval(sdk);
 for(const script of [...w.document.querySelectorAll('script')]){
  if(script.src){if(script.src.includes('telegram.org'))continue;w.eval(fs.readFileSync(root+'/'+new URL(script.src).pathname.split('/').pop(),'utf8'));}
  else {let code=script.textContent.replaceAll("import(base+'firebase-app.js')","Promise.resolve(window.__mods.app)").replaceAll("import(base+'firebase-auth.js')","Promise.resolve(window.__mods.auth)").replaceAll("import(base+'firebase-firestore.js')","Promise.resolve(window.__mods.firestore)");w.eval(code);}
 }
 for(let i=0;i<100;i++){await new Promise(r=>setTimeout(r,10));if(mode==='outside'||['ready','error','membership-required'].includes(w.GWTelegram.status))break;}
 const click=selector=>{const el=w.document.querySelector(selector);assert.ok(el,selector);el.click()};
 if(mode==='outside'){assert.ok(w.document.querySelector('[data-telegram-open]'));assert.equal(w.document.querySelector('input[type=email]'),null);}
 else if(mode==='membership'){assert.equal(w.GWTelegram.status,'membership-required');assert.equal(w.GWCloud.uid,'');assert.ok(w.document.querySelector('#gw-group').open);assert.ok(w.document.querySelector('[data-action=join-required-group]'));assert.equal(w.document.querySelector('[data-action=close-group]'),null);assert.equal(w.document.querySelector('.nav button'),null);assert.match(w.document.querySelector('#gw-group').textContent,/đã rời nhóm/);}
 else if(['error','html-error'].includes(mode)){assert.match(w.document.querySelector('main').textContent,mode==='error'?/Phiên Telegram đã hết hạn/:/HTTP 500/);}
 else{
  assert.equal(w.GWTelegram.status,'ready',w.GWSpark.error);assert.equal(w.GWCloud.uid,'tg-12345');
  const granted={id:'CREDIT-test',uid:'tg-12345',amount:1250000,held:0,type:'Admin credit',source:'admin-credit'};
  w.__pushLedger([granted]);
  assert.match(w.document.querySelector('#gw-status').textContent,/You just received/);
  assert.ok(!w.document.querySelector('#gw-status').textContent.toLowerCase().includes('deposit'));
  w.__pushLedger([granted,{id:'deposit-verified',uid:'tg-12345',amount:2000000,held:0,type:'Deposit approved'}]);
  assert.match(w.document.querySelector('#gw-status').textContent,/deposit.*confirmed/);
  click('button[data-tab=wallet]');click('button[data-wallet=history]');
  assert.match(w.document.querySelector('main').textContent,/Administrator credit/);

  click('button[data-tab=me]');assert.match(w.document.querySelector('main').textContent,/@duc/);
  click('button[data-tab=friends]');assert.equal(w.document.querySelector('textarea[readonly]').value,'https://t.me/GoldCoinWin_bot?startapp=ref_GCWtg-12345');
  w.GWSpark.team=[{id:'tg-101',uid:'tg-101',name:'An <script>unsafe</script>',funded:true,parent:'tg-12345'},{id:'tg-202',uid:'tg-202',name:'Bình',funded:false,parent:'tg-12345'},{id:'tg-303',uid:'tg-303',name:'Hidden F2',funded:true,parent:'tg-101'}];
  click('button[data-tab=friends]');assert.ok(!w.document.querySelector('main').textContent.includes('Bình'),'member rows stay inside the popup');
  click('[data-action=open-f1]');const friendsPopup=w.document.querySelector('#gw-f1-friends');assert.equal(friendsPopup.open,true);assert.equal(friendsPopup.querySelectorAll('.f1-member').length,2);assert.equal(friendsPopup.querySelectorAll('.f1-deposit-status.paid').length,1);assert.equal(friendsPopup.querySelectorAll('.f1-deposit-status.unpaid').length,1);assert.equal(friendsPopup.querySelector('script'),null);assert.ok(!friendsPopup.textContent.includes('Hidden F2'));
  const search=friendsPopup.querySelector('[data-f1-search]');search.value='GCWtg-202';search.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(friendsPopup.querySelectorAll('.f1-member').length,1);assert.match(friendsPopup.textContent,/Bình/);
  w.GWSpark.team[1].funded=true;w.dispatchEvent(new w.Event('gw-data-changed'));assert.equal(friendsPopup.querySelectorAll('.f1-deposit-status.paid').length,1);assert.equal(search.value,'GCWtg-202');
  search.value='999999';search.dispatchEvent(new w.Event('input',{bubbles:true}));assert.ok(friendsPopup.querySelector('.f1-empty'));search.value='';search.dispatchEvent(new w.Event('input',{bubbles:true}));
  if(process.env.GW_UI_CAPTURE_DIR){w.GWSpark.team[1].funded=false;w.dispatchEvent(new w.Event('gw-data-changed'));captureUI(w,'f1-popup');}
  w.__back();assert.equal(friendsPopup.open,false);click('[data-action=open-f1]');click('[data-action=close-f1]');assert.equal(friendsPopup.open,false);
  click('button[data-action=share]');await new Promise(r=>setTimeout(r,10));assert.match(w.__links[0],/^https:\/\/t.me\/share\/url/);
  w.__back();assert.equal(w.document.querySelector('button[data-tab=home]').className,'active');
  assert.equal(w.document.querySelectorAll('[data-promo-open]').length,4);
  click('[data-promo-step="1"]');assert.equal(w.document.querySelector('.gw-promo-count').textContent,'2 / 4');
  click('[data-promo-open=friends]');assert.ok(w.document.querySelector('[data-promo-anchor=friends]'));
  click('button[data-tab=home]');click('[data-promo-dot="2"]');click('[data-promo-open=giftcode]');assert.equal(w.document.activeElement.name,'code');
  click('button[data-tab=home]');click('[data-promo-dot="0"]');click('[data-promo-open="daily-15-v2"]');assert.equal(w.document.activeElement.dataset.planId,'daily-15-v2');
  click('button[data-tab=home]');const highest=w.GWSparkLaunch.catalogue(w.GWCloud.state.packages).filter(p=>p.enabled).sort((a,b)=>b.cost-a.cost)[0];
  click('[data-promo-dot="3"]');assert.match(w.document.querySelector('[data-promo-open=highest]').textContent,new RegExp(w.GWI18n.money(highest.cost).replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));click('[data-promo-open=highest]');assert.equal(w.document.activeElement.dataset.planId,highest.id);
  w.GWCloud.state.config.autoBep20Enabled=true;w.GWSpark.backendToken=async()=> 'test-id-token';
  const payment={id:'BEP-11111111-1111-1111-1111-111111111111',uid:'tg-12345',amountDue:10000123,requestedAmount:10000000,address:'0x'+'1'.repeat(40),status:'pending',expiresAtMs:Date.now()+1800000,paymentUri:'ethereum:test',plan:w.GWPlans.quote(w.GWPlans.SPECIAL,{config:{specialEnabled:true}})};
  const paymentCalls=[];w.fetch=async(url,options)=>{const body=JSON.parse(options.body);paymentCalls.push(body);assert.equal(options.headers.Authorization,'Bearer test-id-token');return {ok:true,json:async()=>body.action==='lookup'?{...payment,confirmations:2,lookupStatus:'confirming',lookupTxHash:body.txHash}:body.action==='dismiss'?{...w.GWBep20.current,dismissed:true}:{...payment,status:body.action==='check'?'confirmed':'pending'}};};
  w.GWCloud.state.config.specialEnabled=true;click('button[data-tab=products]');click('[data-action=buy-special]');
  assert.match(w.document.querySelector('#gw-status').textContent,/Choose this package payment tier/);
  assert.equal(w.document.querySelector('[data-form=auto-deposit] select'),null);assert.ok(w.document.querySelectorAll('.deposit-tier-option').length>=4);assert.equal(w.document.querySelector('[name=packageId][value="daily-7-v1"]').disabled,true);
  if(process.env.GW_UI_CAPTURE_DIR)captureUI(w,'deposit-tiers');
  const deposit=w.document.querySelector('[data-form=auto-deposit]');assert.ok(deposit,JSON.stringify({errors,html:w.document.querySelector('main').innerHTML.slice(0,1600),config:w.GWCloud.state.config.autoBep20Enabled,status:w.document.querySelector('#gw-status').textContent}));deposit.elements.packageId.value='special-dec5-2026';deposit.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await new Promise(r=>setTimeout(r,30));assert.ok(paymentCalls[0],JSON.stringify({errors,status:w.document.querySelector('#gw-status').textContent,valid:deposit.checkValidity()}));assert.equal(paymentCalls[0].action,'create');assert.equal(paymentCalls[0].amount,'10');assert.equal(paymentCalls[0].packageId,'special-dec5-2026');
  assert.match(w.document.querySelector('main').textContent,/10.000123/);assert.match(w.document.querySelector('main').textContent,/no wallet credit/);assert.ok(w.document.querySelector('#bep20-qr svg'));
  assert.equal(w.document.querySelector('#bep20-exact-amount').value,'10.000123');assert.equal(w.document.querySelector('[data-form=auto-deposit] button[type=submit]').disabled,true);
  const lookup=w.document.querySelector('[data-form=deposit-lookup]');lookup.elements.txHash.value='0x'+'a'.repeat(64);lookup.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,30));assert.equal(paymentCalls.at(-1).action,'lookup');assert.equal(w.GWBep20.current.id,payment.id);assert.equal(w.localStorage.getItem('gcw-bep20-order-tg-12345'),payment.id);assert.match(w.document.querySelector('.lookup-result').textContent,/2\/12/);if(process.env.GW_UI_CAPTURE_DIR)captureUI(w,'txid-lookup');
  const originalMatrix=w.QRCode.matrix,encoded=[];w.QRCode.matrix=value=>{encoded.push(value);return originalMatrix(value);};click('button[data-wallet=history]');click('button[data-wallet=deposit]');assert.deepEqual(encoded.slice(-2),[payment.address,payment.paymentUri]);w.QRCode.matrix=originalMatrix;
  click('[data-action=check-bep20]');await new Promise(r=>setTimeout(r,30));assert.match(w.document.querySelector('main').textContent,/package activated/);
  const priorOperation=w.document.querySelector('[data-form=auto-deposit]').dataset.operation;
  click('[data-action=dismiss-bep20]');await new Promise(r=>setTimeout(r,30));assert.equal(w.GWBep20.current,null);assert.equal(w.localStorage.getItem('gcw-bep20-order-tg-12345'),null);assert.equal(w.document.querySelector('#bep20-qr'),null);assert.notEqual(w.document.querySelector('[data-form=auto-deposit]').dataset.operation,priorOperation);assert.equal(paymentCalls.at(-1).action,'dismiss');
  const beforeResume=paymentCalls.length;w.GWBep20.resume();await new Promise(r=>setTimeout(r,10));assert.equal(paymentCalls.length,beforeResume,'a dismissed invoice must not automatically reappear');
  w.GWBep20.current={...payment,plan:undefined,expiresAtMs:Date.now()-1000,expired:true,status:'pending'};w.localStorage.setItem('gcw-bep20-order-tg-12345',payment.id);w.dispatchEvent(new w.Event('gw-bep20-changed'));assert.ok(w.document.querySelector('[data-action=dismiss-bep20]'));click('[data-action=dismiss-bep20]');await new Promise(r=>setTimeout(r,30));assert.equal(w.GWBep20.current,null);assert.equal(w.localStorage.getItem('gcw-bep20-order-tg-12345'),null);
  w.GWCloud.state.users[0].balance=11000000;click('button[data-tab=products]');click('[data-action=buy-special]');assert.ok(w.document.querySelector('[data-form=purchase]'));assert.equal(w.document.querySelector('[data-form=purchase] [name=amount]').value,'10');assert.equal(w.document.querySelector('[data-form=purchase] [name=txid]'),null);
  w.document.querySelector('dialog[open]').close();
  w.Date.now=()=>1796857200000+1000;
  w.GWCloud.state.users[0].balance=20000000;
  w.fetch=async(url,options)=>{const body=JSON.parse(options.body);paymentCalls.push(body);assert.match(url,/\/api\/investments$/);assert.equal(body.action,'buy');return {ok:true,json:async()=>({id:body.id,uid:'tg-12345',status:'approved',contractId:'order-'+body.id})};};
  click('button[data-tab=products]');
  assert.equal(w.document.querySelector('[data-action=buy-horizon]'),null);
  assert.match(w.document.querySelector('[data-plan-id="daily-15-v2"]').textContent,/50 days/);
  for(const pid of ['daily-15-v2','daily-7-v1'])assert.match(w.document.querySelector(`[data-plan-id="${pid}"] img`).src,/^data:image\/svg\+xml,/);
  assert.match(w.document.querySelector('[data-plan-id="daily-7-v1"]').textContent,/0.42 USDT/);
  assert.match(w.document.querySelector('[data-plan-id="p3"]').textContent,/7% of the plan value daily/);
  click('[data-action=buy-package][data-id="daily-15-v2"]');
  const purchase=w.document.querySelector('[data-form=purchase]');purchase.elements.ack.checked=true;
  purchase.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await new Promise(r=>setTimeout(r,30));
  const bought=paymentCalls.find(row=>row.action==='buy');assert.equal(bought.packageId,'daily-15-v2');assert.equal(bought.expectedCost,15000000);assert.match(bought.id,/^BUY-/);
  w.GWCloud.state.users[0].deposited=20000000;click('button[data-tab=wallet]');click('[data-wallet=withdraw]');
  assert.equal(w.document.querySelector('[data-form=withdraw] [type=submit]').disabled,true);
  assert.match(w.document.querySelector('main').textContent,/active owned package/);
  const clock=w.Date.now();w.GWSpark.contracts=[{id:'own-details',uid:'tg-12345',packageId:'daily-7-v1',name:'USDT 7',kind:'regular',funding:'deposit',policy:'plans-v3',principal:7000000,status:'active',startAt:clock-86400000,periodMs:86400000,periodAmount:420000,periods:50,totalPayout:21000000,paidPeriods:1,paidTotal:420000},{id:'foreign-details',uid:'someone-else',status:'active'}];w.GWSpark.investmentState={active:['own-details']};
  click('button[data-tab=products]');const owned=w.document.querySelector('[data-owned-contract="own-details"]');assert.ok(owned);assert.match(owned.textContent,/Activated/);assert.match(owned.textContent,/Schedule ends/);assert.match(owned.textContent,/Next unpaid installment/);assert.equal(w.document.querySelector('[data-owned-contract="foreign-details"]'),null);if(process.env.GW_UI_CAPTURE_DIR)captureUI(w,'owned-contract');
  w.GWCloud.state.users[0].balance=10000000;w.GWCloud.state.users[0].held=4000000;w.GWSpark.withdrawDay={day:w.GWSparkPayments.day(),amount:4999000000,ready:true};click('button[data-tab=wallet]');click('[data-wallet=withdraw]');assert.match(w.document.querySelector('[data-withdraw-readiness]').textContent,/remaining limit is below/);assert.equal(w.document.querySelector('[data-form=withdraw] [type=submit]').disabled,true);
  w.GWSpark.withdrawDay.amount=4980000000;w.GWCloud.state.requests=[{kind:'withdraw',status:'pending',amount:4000000}];w.dispatchEvent(new w.Event('gw-data-changed'));const withdraw=w.document.querySelector('[data-form=withdraw]');assert.equal(withdraw.querySelector('[type=submit]').disabled,false);assert.match(w.document.querySelector('[data-withdraw-readiness]').textContent,/await review/);
  withdraw.elements.amount.value='11';withdraw.elements.amount.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(withdraw.querySelector('[type=submit]').disabled,true);assert.match(w.document.querySelector('[data-withdraw-readiness]').textContent,/entered amount exceeds the available balance/);if(process.env.GW_UI_CAPTURE_DIR)captureUI(w,'withdraw-readiness');
  withdraw.elements.amount.value='3';withdraw.elements.amount.dispatchEvent(new w.Event('input',{bubbles:true}));assert.equal(withdraw.querySelector('[type=submit]').disabled,false);
  w.GWSpark.contracts[0].status='paused';w.dispatchEvent(new w.Event('gw-data-changed'));assert.equal(withdraw.querySelector('[type=submit]').disabled,true);assert.match(w.document.querySelector('[data-withdraw-readiness]').textContent,/active owned package/);



 }
 if(mode==='outside'){
  click('button[data-tab=products]');assert.ok(w.document.querySelectorAll('main .package-logo').length>0,'public investment packages remain visible before login');
  assert.equal(w.document.querySelector('main .telegram-gate'),null,'auth gate does not replace the packages page');
  click('button[data-tab=wallet]');assert.equal(w.document.querySelector('input[name=amount]'),null,'anonymous visitors cannot submit financial requests');
  click('button[data-tab=me]');assert.ok(w.document.querySelector('main .telegram-gate'));
 }
 if(['error','html-error','membership'].includes(mode))assert.equal(w.document.querySelector('.nav button'),null);
 assert.deepEqual(errors,[]);console.log('PASS DOM smoke:',mode);w.close();
}
});
