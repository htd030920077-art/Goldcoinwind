import {services} from '../server/firebase.mjs';
import {runBroadcastJob} from '../server/bot-broadcast.mjs';
import {runAdminBroadcastJob} from '../server/admin-broadcasts.mjs';
import {broadcastQueue,scheduleBroadcast} from '../server/broadcast-queue.mjs';
export default broadcastQueue.handleNodeCallback(async message=>{
 const context={...services(),schedule:scheduleBroadcast};
 if(message?.type?.startsWith('admin-'))await runAdminBroadcastJob(message,context);else await runBroadcastJob(message,context);
},{visibilityTimeoutSeconds:90,retry:()=>({afterSeconds:15})});
