import test from 'node:test';
import assert from 'node:assert/strict';
import {runPaymentJob} from '../api/payment-worker.mjs';
test('the durable recovery tick is scheduled before scanning the payout outbox',async()=>{const events=[];const backend={db:{collection:name=>({where:()=>({get:async()=>{events.push(name);return {docs:[]};}})})}};await runPaymentJob({type:'tick'},{backend,chain:{config:{enabled:true,configured:true}},start:async()=>events.push('next-tick'),schedule:async()=>{},now:1000});assert.equal(events[0],'next-tick');assert.deepEqual(events.slice(1),['gcwPayouts','gcwBep20Orders']);});
test('disabled automation never starts a background polling loop',async()=>{let started=false;await runPaymentJob({type:'tick'},{backend:{},chain:{config:{enabled:false,configured:true}},start:async()=>started=true});assert.equal(started,false);});
test('forged message shapes cannot invoke financial processing',async()=>{for(const message of [null,{type:'unknown'},{type:'payout',id:'../gcwPlayers/member'}])await runPaymentJob(message,{backend:{},chain:{config:{enabled:true,configured:true}}});});
