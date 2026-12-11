import {QueueClient} from '@vercel/queue';
// Pin each job to the deployment that owns its handler and message schema.
export const broadcastQueue=new QueueClient({region:'iad1'});
export const BROADCAST_TOPIC='gcw-launch-announcement';
export const scheduleBroadcast=(message,{delay=0,key}={})=>broadcastQueue.send(BROADCAST_TOPIC,message,{retentionSeconds:604800,delaySeconds:Math.max(0,delay),idempotencyKey:key});
