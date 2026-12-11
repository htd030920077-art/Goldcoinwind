import {CAMPAIGN_ID} from '../server/bot-broadcast.mjs';
export function makeHandler({getServices=async()=>(await import('../server/firebase.mjs')).services()}={}){return {async fetch(request){
 const headers={'Cache-Control':'public, max-age=15, s-maxage=15','X-Content-Type-Options':'nosniff'};
 if(request.method!=='GET')return Response.json({error:'GET required'},{status:405,headers});
 try{const {db}=await getServices();if(new URL(request.url).searchParams.get('workerHealth')==='1'){const t=(await db.doc('gcwBroadcastTransport/status').get()).data();return Response.json({ready:t?.version==='admin-broadcast-v1'&&Number.isFinite(t.verifiedAtMs)&&t.verifiedAtMs>=Date.now()-86400000,verifiedAtMs:t?.verifiedAtMs||null},{headers:{...headers,'Cache-Control':'no-store'}});}const c=(await db.doc('gcwBotBroadcasts/'+CAMPAIGN_ID).get()).data();if(!c)return Response.json({id:CAMPAIGN_ID,status:'not_scheduled'},{headers});
 return Response.json({id:CAMPAIGN_ID,scheduledFor:new Date(c.dueAtMs).toISOString(),timezone:'UTC+1',status:c.status,recipients:c.recipientCount??null,sent:c.sent||0,skipped:c.skipped||0,failed:c.failed||0,uncertain:c.uncertain||0},{headers});
 }catch{return Response.json({error:'Broadcast status unavailable'},{status:503,headers:{...headers,'Cache-Control':'no-store'}});}
}};}
export default makeHandler();
