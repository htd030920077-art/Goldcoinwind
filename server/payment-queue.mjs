import {send} from '@vercel/queue';
export const TOPIC='gcw-payment-processing';
export async function schedulePayment(message,{delay=0,now=Date.now()}={}){
 const bucket=Math.floor((now+delay*1000)/3000);
 return send(TOPIC,message,{region:'iad1',retentionSeconds:604800,delaySeconds:delay,idempotencyKey:`${message.type}:${message.id||'loop'}:${bucket}`});
}
export async function startPaymentLoop({now=Date.now()}={}){
 const next=(Math.floor(now/30000)+1)*30000;
 return schedulePayment({type:'tick'},{delay:Math.max(1,Math.ceil((next-now)/1000)),now});
}
