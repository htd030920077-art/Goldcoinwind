import {handleCallback} from '@vercel/queue';
import {services} from '../server/firebase.mjs';
import {runBroadcastJob} from '../server/bot-broadcast.mjs';
import {scheduleBroadcast} from '../server/broadcast-queue.mjs';
export default {fetch:handleCallback(async message=>runBroadcastJob(message,{...services(),schedule:scheduleBroadcast}),{visibilityTimeoutSeconds:90,retry:()=>({afterSeconds:15})})};
