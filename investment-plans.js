(function(root){
'use strict';
const SCALE=1000000,DAY=86400000,OPEN_AT=1796857200000,DAILY='daily-15-v2',SMALL='daily-7-v1',SPECIAL='special-dec5-2026',VERSION='plans-v3';
function quote(id,settings,now=Date.now()){
 const config=settings?.config||{};
 if(id==='horizon-150')throw Error('This plan is no longer sold.');
 if(id===SPECIAL){
  if(config.specialEnabled!==true||now>=OPEN_AT)throw Error('Special plan is unavailable.');
  return {id,name:'Special 10 USDT · 15 USDT on 10 Dec 2026',coin:'USDT',cost:10*SCALE,kind:'special',periodMs:DAY,periodAmount:15*SCALE,periods:1,maturityAt:OPEN_AT,days:1,policy:VERSION};
 }
 if(now<OPEN_AT)throw Error('Sales open on 10 December 2026 at 00:00 UTC+1.');
 if(id===DAILY||id===SMALL){
  if(id===DAILY?config.daily15Enabled===false:config.daily7Enabled===false)throw Error('This plan is unavailable.');
  const cost=(id===SMALL?7:15)*SCALE;
  return {id,name:`USDT ${cost/SCALE} · 6% daily · 50 days`,coin:'USDT',cost,kind:'regular',periodMs:DAY,periodAmount:cost*6/100,periods:50,days:50,policy:VERSION};
 }
 const pkg=(settings?.packages||[]).find(p=>p.id===id);
 if(!pkg?.enabled||!Number.isSafeInteger(pkg.cost)||pkg.cost<50*SCALE)throw Error('This plan is unavailable.');
 return {id:pkg.id,name:pkg.name,coin:pkg.coin,cost:pkg.cost,kind:'regular',periodMs:DAY,
  periodAmount:Number(BigInt(pkg.cost)*7n/100n),periods:50,days:50,policy:VERSION};
}
function catalogue(settings){
 const results=[];
 if(settings?.config?.daily7Enabled!==false)results.push({...quote(SMALL,settings,OPEN_AT),enabled:true});
 if(settings?.config?.daily15Enabled!==false)results.push({...quote(DAILY,settings,OPEN_AT),enabled:true});
 for(const p of settings?.packages||[]){if(p.cost>=50*SCALE)results.push({...quote(p.id,{...settings,packages:[{...p,enabled:true}]},OPEN_AT),enabled:p.enabled});}
 return results;
}
function terms(p,vi=false){
 if(!p?.policy)return '';
 if(p.kind==='special')return vi?'Nhận một lần tổng 15 USDT ngày 10/12/2026, 00:00 UTC+1.':'Receive 15 USDT once on 10 December 2026, 00:00 UTC+1.';
 if(p.policy==='plans-v3'&&(p.id===SMALL||p.packageId===SMALL))return vi?'6%/ngày trong 50 ngày. Kỳ đầu sau đúng 24 giờ từ lúc mua và kích hoạt. Mỗi ngày 0,42 USDT; tổng 21 USDT; không hoàn thêm vốn.':'6% daily for 50 days. First payment exactly 24 hours after purchase and activation. Daily 0.42 USDT; total 21 USDT; no additional principal refund.';
 if(p.policy==='plans-v3')return p.id===DAILY||p.packageId===DAILY
  ?vi?'6%/ngày trong 50 ngày. Kỳ đầu sau đúng 24 giờ từ lúc mua và kích hoạt. Tổng 45 USDT; không hoàn thêm vốn.':'6% daily for 50 days. First payment exactly 24 hours after purchase and activation. Total 45 USDT; no additional principal refund.'
  :vi?'Mỗi ngày nhận 7% giá trị gói trong 50 ngày (50 kỳ). Kỳ đầu sau đúng 24 giờ từ lúc mua. Tổng 350% giá trị gói; không hoàn thêm vốn.':'Receive 7% of the plan value daily for 50 days (50 payments). First payment exactly 24 hours after purchase. Total 350%; no additional principal refund.';
 return p.id===DAILY||p.packageId===DAILY
  ?vi?'3%/ngày trong 90 ngày. Kỳ đầu sau đúng 24 giờ từ lúc mua và kích hoạt. Tổng 40,5 USDT; không hoàn thêm vốn.':'3% daily for 90 days. First payment exactly 24 hours after purchase and activation. Total 40.5 USDT; no additional principal refund.'
  :vi?'Mỗi 15 ngày nhận 17% giá trị gói, trong 120 ngày (8 kỳ). Kỳ đầu sau đúng 15 ngày từ lúc mua. Tổng 136% giá trị gói; không hoàn thêm vốn.':'Receive 17% of the plan value every 15 days for 120 days (8 payments). First payment exactly 15 days after purchase. Total 136%; no additional principal refund.';
}
root.GWPlans={SCALE,DAY,OPEN_AT,DAILY,SMALL,SPECIAL,VERSION,quote,catalogue,terms};
})(typeof window==='undefined'?globalThis:window);
