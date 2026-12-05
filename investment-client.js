(function(){
'use strict';
const config=window.GW_TELEGRAM_CONFIG||{};
window.GWInvestment={async buy(packageId,expectedCost,id){
 const base=new URL(config.authEndpoint||'/api/telegram-auth',location.origin);base.pathname='/api/investments';base.search='';base.hash='';
 const token=await GWSpark.backendToken();
 const response=await fetch(base.href,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
  body:JSON.stringify({action:'buy',id,packageId,expectedCost}),signal:AbortSignal.timeout(28000)});
 let data;try{data=await response.json();}catch{throw Error('Investment service is unavailable. Check wallet history before retrying.');}
 if(!response.ok){window.GWTelegram?.membershipError(data);throw Error(data.error||'Purchase failed.');}return data;
}};
})();
