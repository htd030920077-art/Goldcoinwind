import test from 'node:test';
import assert from 'node:assert/strict';
import '../member-insights.js';
const {timeline,withdrawal,parseAmount}=globalThis.GWMemberInsights,DAY=86400000,S=1000000,start=1796857200000;
test('contract dates and progress use the frozen schedule and full installment boundaries',()=>{
 const c={kind:'regular',status:'active',startAt:start,periodMs:DAY,periods:50,periodAmount:420000,totalPayout:21000000,paidPeriods:0,paidTotal:0};
 const before=timeline(c,start+DAY-1);assert.equal(before.firstAt,start+DAY);assert.equal(before.dueAmount,0);assert.equal(before.endAt,start+50*DAY);assert.equal(before.nextAt,start+DAY);
 const first=timeline(c,start+DAY);assert.equal(first.dueAmount,420000);
 const paid=timeline({...c,paidPeriods:1,paidTotal:420000},start+DAY);assert.equal(paid.progress,2);assert.equal(paid.nextAt,start+2*DAY);assert.equal(paid.remaining,20580000);
 const old=timeline({...c,periodMs:15*DAY,periods:8,periodAmount:8500000,totalPayout:68000000},start+15*DAY);
 assert.equal(old.firstAt,start+15*DAY);assert.equal(old.endAt,start+120*DAY);assert.equal(old.dueAmount,8500000);
});
test('special maturity, paused/ended contracts and missing dates do not show fictitious payments',()=>{
 const c={kind:'special',status:'active',startAt:start-DAY,periodMs:DAY,periods:1,paidPeriods:0,paidTotal:0,totalPayout:15000000,periodAmount:15000000,maturityAt:start-2*DAY};
 assert.equal(timeline(c,start-1,start).dueAmount,0);assert.equal(timeline(c,start,start).dueAmount,15000000);assert.equal(timeline(c,start,start).endAt,start);
 assert.equal(timeline({...c,status:'paused'},start,start).nextAt,null);assert.equal(timeline({...c,status:'paused'},start,start).dueAmount,0);
 const done=timeline({...c,status:'completed',paidPeriods:1,paidTotal:15000000},start,start);assert.equal(done.nextAt,null);assert.equal(done.remaining,0);assert.equal(done.progress,100);
 assert.equal(timeline({...c,startAt:0},start,start).startAt,null);
});
const args={player:{balance:10*S,held:4*S,blocked:false},active:true,ready:true,used:0,payments:{minWithdraw:2*S,maxWithdraw:2000*S,dailyCap:5000*S}};
test('withdrawal reasons explain active packages, spendable balance and remaining daily limits without double-subtracting held funds',()=>{
 const ready=withdrawal(args);assert.equal(ready.canSubmit,true);assert.equal(ready.availableMax,10*S);
 assert.ok(withdrawal({...args,active:false}).issues.includes('active'));
 const daily=withdrawal({...args,used:4999*S});assert.equal(daily.dailyRemaining,S);assert.ok(daily.issues.includes('daily'));assert.equal(daily.canSubmit,false);
 assert.ok(withdrawal({...args,player:{...args.player,balance:S}}).issues.includes('balance'));
 assert.ok(withdrawal({...args,ready:false}).issues.includes('loading'));
});
test('typed amounts report the exact blocking limit and preserve six decimal precision',()=>{
 assert.equal(parseAmount('3.000001'),3000001);for(const raw of ['-1','1e2','2.1234567','abc'])assert.equal(parseAmount(raw),null);
 assert.ok(withdrawal({...args,rawAmount:'11'}).issues.includes('amountBalance'));
 assert.ok(withdrawal({...args,rawAmount:'1'}).issues.includes('min'));
 assert.ok(withdrawal({...args,player:{balance:3000*S},rawAmount:'2001'}).issues.includes('max'));
 assert.ok(withdrawal({...args,used:4995*S,rawAmount:'6'}).issues.includes('amountDaily'));
 assert.equal(withdrawal({...args,rawAmount:'3'}).canSubmit,true);
 assert.equal(withdrawal({...args,rawAmount:'1e2'}).canSubmit,false);
 assert.equal(withdrawal({...args,player:{...args.player,blocked:true}}).canSubmit,false);
});
