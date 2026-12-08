(function(root){
'use strict';
const SCALE=1000000;
const millis=value=>typeof value==='number'?value:value?.toMillis?.()||0;
function timeline(c,now=Date.now(),specialMaturity=c.maturityAt){
 const start=millis(c.startAt),periods=Number.isSafeInteger(c.periods)&&c.periods>0?c.periods:0;
 const paid=Math.max(0,Math.min(periods,Number(c.paidPeriods)||0)),period=Number(c.periodMs)||0;
 const end=c.kind==='special'?millis(specialMaturity):start+period*periods;
 const valid=start>0&&periods>0&&period>0&&end>0;
 const first=c.kind==='special'?end:start+period;
 const next=c.kind==='special'?end:start+(paid+1)*period;
 const elapsed=c.kind==='special'?(now>=end?periods:0):Math.max(0,Math.floor((now-start)/period));
 const due=valid&&c.status==='active'?Math.max(0,Math.min(periods,elapsed)-paid):0;
 return {startAt:valid?start:null,firstAt:valid?first:null,endAt:valid?end:null,
  nextAt:valid&&c.status==='active'&&paid<periods?next:null,
  duePeriods:due,dueAmount:due*(Number(c.periodAmount)||0),paidPeriods:paid,periods,
  remaining:Math.max(0,(Number(c.totalPayout)||0)-(Number(c.paidTotal)||0)),
  progress:periods?Math.min(100,paid/periods*100):0,termEnded:valid&&now>=end};
}
function parseAmount(raw){
 if(!/^\d{1,9}(?:\.\d{1,6})?$/.test(String(raw)))return null;
 const [whole,fraction='']=String(raw).split('.'),value=Number(whole)*SCALE+Number(fraction.padEnd(6,'0'));
 return Number.isSafeInteger(value)&&value<=1000000000000000?value:null;
}
function withdrawal({player,active=false,payments={},used=0,ready=false,open=true,rawAmount=''}={}){
 const min=Math.max(2*SCALE,payments.minWithdraw||2*SCALE),max=Math.min(2000*SCALE,payments.maxWithdraw||2000*SCALE);
 const cap=Math.min(5000*SCALE,payments.dailyCap||5000*SCALE),spent=Math.max(0,used||0),dailyRemaining=Math.max(0,cap-spent),balance=Math.max(0,player?.balance||0);
 const issues=[];
 if(!player||player.blocked)issues.push('account');
 if(!open)issues.push('maintenance');
 if(!active)issues.push('active');
 if(!ready)issues.push('loading');
 if(balance<min)issues.push('balance');
 if(ready&&dailyRemaining<min)issues.push('daily');
 const hasAmount=String(rawAmount).trim()!=='',amount=hasAmount?parseAmount(rawAmount):null;
 if(hasAmount){
  if(amount===null)issues.push('invalid');
  else{if(amount<min)issues.push('min');if(amount>max)issues.push('max');if(amount>balance&&!issues.includes('balance'))issues.push('amountBalance');if(ready&&amount>dailyRemaining&&!issues.includes('daily'))issues.push('amountDaily');}
 }
 return {issues,canSubmit:issues.length===0,min,max,cap,used:spent,dailyRemaining,balance,amount,
  availableMax:ready?Math.max(0,Math.min(balance,max,dailyRemaining)):0};
}
root.GWMemberInsights={timeline,withdrawal,parseAmount};
})(typeof window==='undefined'?globalThis:window);
