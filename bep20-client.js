(function(){
'use strict';
const config=window.GW_TELEGRAM_CONFIG||{},store=window.GWBep20={current:null,orders:[],working:false,lookupResult:null,lookupError:'',lookupQuery:{txHash:'',id:''}};
window.GWNotifyDeposit=async id=>{
 try{
  const url=new URL(config.authEndpoint||'/api/telegram-auth',location.origin);url.pathname='/api/notifications';url.search='';url.hash='';
  const token=await GWSpark.backendToken();
  await fetch(url.href,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'deposit',id}),signal:AbortSignal.timeout(15000)});
 }catch{/* A committed balance update stays successful if notifications are unavailable. */}
};

function endpoint(){const base=new URL(config.authEndpoint||'/api/telegram-auth',location.origin);base.pathname='/api/bep20-deposit';base.search='';base.hash='';return base.href;}
function key(){return 'gcw-bep20-order-'+(window.GWCloud?.uid||'');}
function changed(){window.dispatchEvent(new Event('gw-bep20-changed'));}
async function request(body){
 if(store.working)throw Error('Đang kiểm tra khoản nạp.');
 const uid=window.GWCloud?.uid,accountKey=key();if(!uid)throw Error('Hãy đăng nhập trước.');
 store.working=true;
 try{
  const token=await GWSpark.backendToken(),controller=new AbortController(),timer=setTimeout(()=>controller.abort(),28000);
  let response;try{response=await fetch(endpoint(),{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(body),signal:controller.signal});}finally{clearTimeout(timer);}
  let data;try{data=await response.json();}catch{throw Error('Máy chủ nạp chưa được triển khai hoặc đang lỗi. Chưa xác nhận khoản nạp.');}
  if(!response.ok){window.GWTelegram?.membershipError(data);throw Error(data.error||'Không thể kiểm tra khoản nạp.');}
  if(data.uid!==uid&&!GWSpark.isAdmin)throw Error('Đơn nạp không thuộc tài khoản đang đăng nhập.');
  if(body.action==='lookup'&&window.GWCloud.uid===uid)store.lookupResult=data;
  if(body.action!=='lookup'&&!GWSpark.isAdmin&&window.GWCloud.uid===uid){
   if(body.action==='dismiss'||data.dismissed){
    if(!store.current||store.current.id===data.id)store.current=null;
    store.restoredUid=uid;
    try{if(localStorage.getItem(accountKey)===data.id)localStorage.removeItem(accountKey);}catch{}
   }else{store.current=data;try{localStorage.setItem(accountKey,data.id);}catch{}}
  }
  store.lastError='';changed();return data;
 }catch(e){if(e.name==='AbortError')e=Error('Kết nối quá lâu. Chưa xác nhận nạp; hãy kiểm tra lại.');e.gcwBep20=true;throw e;}
 finally{store.working=false;}
}
store.create=(amount,id,packageId)=>request({action:'create',amount,id,packageId});
store.lookup=async(txHash,id='')=>{const owner=window.GWCloud?.uid||'';store.lookupOwner=owner;store.lookupResult=null;store.lookupError='';store.lookupQuery={txHash:txHash.trim(),id:id.trim()};try{return await request({action:'lookup',...store.lookupQuery});}catch(error){if(window.GWCloud?.uid===owner){store.lookupError=error.message;changed();}throw error;}};
store.dismiss=id=>request({action:'dismiss',id});
store.check=(id,txHash='')=>request({action:'check',id,txHash});
store.health=async()=>{const r=await fetch(endpoint(),{cache:'no-store',signal:AbortSignal.timeout(20000)});const data=await r.json();if(!r.ok||data.ready!==true)throw Error('Backend BEP20 chưa sẵn sàng.');return data;};
store.restore=async()=>{let id;try{id=localStorage.getItem(key());}catch{}if(/^BEP-[a-f0-9-]{36}$/.test(id||''))return store.check(id);};
store.resume=()=>{const uid=window.GWCloud?.uid;if(!uid||store.current||store.working||store.restoredUid===uid)return;store.restoredUid=uid;store.restore().catch(e=>{store.lastError=e.message;changed();});};
window.addEventListener('gw-data-changed',()=>{if(store.lookupOwner&&store.lookupOwner!==window.GWCloud?.uid){store.lookupResult=null;store.lookupError='';store.lookupQuery={txHash:'',id:''};store.lookupOwner='';}if(store.current&&store.current.uid!==window.GWCloud?.uid){store.current=null;store.restoredUid='';store.lastError='';changed();}});
})();
