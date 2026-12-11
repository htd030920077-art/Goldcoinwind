// A deployment-only transport check. Contains no Telegram or wallet operation.
import {randomUUID} from 'node:crypto';
import {scheduleBroadcast} from '../server/broadcast-queue.mjs';
const expected=process.argv[2];
if(process.env.VERCEL_ENV!=='production'||!/^[a-f0-9]{40}$/.test(expected||'')||process.env.VERCEL_GIT_COMMIT_SHA!==expected)throw Error('PROBE_DEPLOYMENT_MISMATCH');
const probeId=randomUUID();
const result=await scheduleBroadcast({type:'admin-probe',probeId},{key:'deployment-probe:'+probeId});
console.info('GCW_BROADCAST_PROBE_PUBLISHED',JSON.stringify({accepted:!!result?.messageId,deferred:!result?.messageId}));
