// One-time scheduling only: no Telegram promotional message is sent by this script.
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {services} from '../server/firebase.mjs';
import {telegramCall,BOT_USERNAME} from '../server/bot-welcome.mjs';
import {prepareBroadcast,POSTER_SHA} from '../server/bot-broadcast.mjs';
import {scheduleBroadcast} from '../server/broadcast-queue.mjs';
async function main(){
 const commit=process.argv[2];if(!/^[a-f0-9]{40}$/.test(commit||'')||process.env.VERCEL_GIT_COMMIT_SHA!==commit||process.env.VERCEL_ENV!=='production')throw Error('PINNED_PRODUCTION_COMMIT_REQUIRED');
 const photo=await readFile('assets/launch-poster-en-3c2126a7.png');if(createHash('sha256').update(photo).digest('hex')!==POSTER_SHA)throw Error('POSTER_HASH_MISMATCH');
 const bot=await telegramCall(process.env.TELEGRAM_BOT_TOKEN,'getMe',{});if(bot.username?.toLowerCase()!==BOT_USERNAME.toLowerCase())throw Error('WRONG_BOT');
 const result=await prepareBroadcast({...services(),schedule:scheduleBroadcast});console.log('GCW_LAUNCH_BROADCAST_SCHEDULED '+JSON.stringify(result));
}
main().catch(()=>{console.error('GCW_LAUNCH_SCHEDULING_FAILED');process.exitCode=1;});
