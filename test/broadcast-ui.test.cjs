const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),{JSDOM}=require('jsdom');
const tick=()=>new Promise(r=>setTimeout(r,15));
test('composer requires current tested content and explicit acknowledgement, sends only on button clicks',async()=>{
 const dom=new JSDOM('<main></main>',{url:'https://goldcoinwind.xyz/adminandanh.html#broadcasts',runScripts:'outside-only'}),w=dom.window,calls=[];
 w.GWSpark={user:{uid:'owner'},isAdmin:true,backendToken:async()=> 'mock-token'};w.AbortSignal=AbortSignal;w.confirm=()=>true;
 w.fetch=async(url,options)=>{const p=JSON.parse(options.body);calls.push(p);return {ok:true,json:async()=>p.action==='list'?{contacts:111,transportReady:true,campaigns:[]}:p.action==='test'?{draftId:p.draftId,hash:'tested-hash'}:{id:p.id}};};
 try{w.eval(fs.readFileSync('admin-broadcast-ui.js','utf8'));w.document.querySelector('main').innerHTML=w.GWBroadcastAdmin.html();await tick();
 const click=a=>w.document.querySelector(`[data-bc-action="${a}"]`).click();const input=(name,value)=>{const el=w.document.querySelector(`[name="${name}"]`);el.value=value;el.dispatchEvent(new w.Event('input',{bubbles:true}));};
 assert.deepEqual(calls.map(p=>p.action),['list']);assert.equal(w.document.querySelector('[data-bc-action=review]').disabled,true);
 input('bc-text','Hello <members>');click('test');await tick();assert.equal(calls.at(-1).action,'test');assert.equal(calls.at(-1).chatId,'7865394196');assert.equal(w.document.querySelector('[data-bc-action=review]').disabled,false);
 input('bc-text','Changed');assert.equal(w.document.querySelector('[data-bc-action=review]').disabled,true);click('test');await tick();click('review');click('create');assert.equal(calls.some(p=>p.action==='create'),false);click('review');w.document.querySelector('#bc-ack').checked=true;click('create');await tick();
 const created=calls.filter(p=>p.action==='create');assert.equal(created.length,1);assert.equal(created[0].hash,'tested-hash');assert.equal(created[0].confirm,true);assert.equal(w.document.querySelector('[data-bc-action=review]').disabled,true);
 }finally{w.close();}
});
