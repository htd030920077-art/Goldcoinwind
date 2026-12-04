const {test}=require('node:test');
const assert=require('node:assert/strict');
const {JSDOM}=require('jsdom');
const fs=require('node:fs');
const path=require('node:path');
test('carousel supports rotation, swipe, keyboard, pause and reduced motion',()=>{
 for(const reduced of [false,true]){
  const dom=new JSDOM('<html lang="en"><body><main></main></body></html>',{runScripts:'outside-only',pretendToBeVisual:true});const w=dom.window;let callbacks=new Map(),seq=0;w.matchMedia=()=>({matches:reduced});w.setTimeout=(f,ms)=>{callbacks.set(++seq,{f,ms});return seq;};w.clearTimeout=id=>callbacks.delete(id);
  w.eval(fs.readFileSync(path.join(__dirname,'../home-banners.js'),'utf8'));
  const root=w.document.querySelector('main');root.innerHTML=w.GWHomeBanners.html({language:'en',packages:true,horizon:true,referrals:true,giftcodes:true,highest:{},name:'Top <safe>',price:'1,000 USDT',schedule:'30 days',openAt:1796857200000});const opened=[];w.GWHomeBanners.mount(root,id=>opened.push(id));
  assert.equal(root.querySelectorAll('[data-promo-open]').length,4);assert.equal(root.querySelectorAll('[data-promo-open][tabindex="0"]').length,1);assert.equal(root.querySelector('safe'),null);
  const tick=()=>{const t=[...callbacks].find(([,v])=>v.ms===6000);assert.ok(t);callbacks.delete(t[0]);t[1].f();};
  if(reduced)assert.equal([...callbacks.values()].filter(t=>t.ms===6000).length,0);else{tick();assert.equal(root.querySelector('.gw-promo-count').textContent,'2 / 4');}
  root.querySelector('[data-promo-dot="0"]').click();const viewport=root.querySelector('.gw-promo-window');viewport.dispatchEvent(new w.KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));assert.equal(root.querySelector('.gw-promo-count').textContent,'4 / 4');
  function touch(type,p){const e=new w.Event(type,{bubbles:true});Object.defineProperty(e,type==='touchstart'?'touches':'changedTouches',{value:[p]});viewport.dispatchEvent(e);}
  touch('touchstart',{clientX:200,clientY:50});touch('touchend',{clientX:90,clientY:55});assert.equal(root.querySelector('.gw-promo-count').textContent,'1 / 4');root.querySelector('[data-promo-open="daily-15-v2"]').click();assert.deepEqual(opened,[],'swipe must not activate a banner');
  root.querySelector('[data-promo-open="daily-15-v2"]').click();assert.deepEqual(opened,['daily-15-v2']);
  w.GWHomeBanners.mount(root,()=>{});root.innerHTML='';w.GWHomeBanners.mount(root,()=>{});assert.equal([...callbacks.values()].filter(t=>t.ms===6000).length,0,'leaving home cancels autoplay');dom.window.close();
 }
});
