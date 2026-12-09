import {send} from '@vercel/queue';
export const BROADCAST_TOPIC='gcw-launch-announcement';
export const scheduleBroadcast=(message,{delay=0,key}={})=>send(BROADCAST_TOPIC,message,{region:'iad1',retentionSeconds:604800,delaySeconds:Math.max(0,delay),idempotencyKey:key});
