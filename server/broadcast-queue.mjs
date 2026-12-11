import {QueueClient} from '@vercel/queue';
// Unpinned messages follow the current production consumer across deployments.
export const broadcastQueue=new QueueClient({region:'iad1',deploymentId:null});
export const BROADCAST_TOPIC='gcw-launch-announcement';
export const scheduleBroadcast=(message,{delay=0,key}={})=>broadcastQueue.send(BROADCAST_TOPIC,message,{retentionSeconds:604800,delaySeconds:Math.max(0,delay),idempotencyKey:key});
