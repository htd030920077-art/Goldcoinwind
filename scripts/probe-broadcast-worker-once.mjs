// A deployment-only transport check. Contains no Telegram or wallet operation.
import {randomUUID} from 'node:crypto';
import {QueueClient} from '@vercel/queue';
import {BROADCAST_TOPIC} from '../server/broadcast-queue.mjs';
const expected=process.argv[2];
if(process.env.VERCEL_ENV!=='production'||!/^[a-f0-9]{40}$/.test(expected||'')||process.env.VERCEL_GIT_COMMIT_SHA!==expected)throw Error('PROBE_DEPLOYMENT_MISMATCH');
const target=process.argv[3];if(!/^dpl_[A-Za-z0-9]+$/.test(target||''))throw Error('PROBE_TARGET_REQUIRED');
const queue=new QueueClient({region:'iad1',deploymentId:target});
const probeId=randomUUID();
const result=await queue.send(BROADCAST_TOPIC,{type:'admin-probe',probeId},{idempotencyKey:'deployment-probe:'+probeId,retentionSeconds:3600});
console.info('GCW_BROADCAST_PROBE_PUBLISHED',JSON.stringify({accepted:!!result?.messageId,deferred:!result?.messageId}));
