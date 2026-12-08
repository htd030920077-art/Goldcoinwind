import {createHash} from 'node:crypto';
const valid=id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id);
const stable=key=>{const h=createHash('sha256').update(key).digest('hex').slice(0,32);return [h.slice(0,8),h.slice(8,12),h.slice(12,16),h.slice(16,20),h.slice(20)].join('-');};
export function planGiftcodeMigration(codes,audits){
 const byCode=new Map();
 for(const audit of audits){if(audit.kind!=='giftcode-create'||!Array.isArray(audit.codes))continue;const batch=valid(audit.batchId)?audit.batchId:valid(audit.id)?audit.id:stable('audit:'+audit.id);
  for(const code of audit.codes){if(byCode.has(code)&&byCode.get(code)!==batch)throw Error('AMBIGUOUS_GIFTCODE_BATCH');byCode.set(code,batch);}}
 const groups=new Map();
 for(const code of codes){let batch=code.batchId;
  if(!valid(batch)){batch=byCode.get(code.id);if(!batch){const t=code.createdAt;if(!code.actor||!t||!Number.isInteger(t.seconds)||!Number.isInteger(t.nanoseconds))throw Error('UNRESOLVED_LEGACY_BATCH');batch=stable('legacy:'+code.actor+':'+t.seconds+':'+t.nanoseconds);}}
  if(!groups.has(batch))groups.set(batch,[]);groups.get(batch).push(code.id);
 }
 if([...groups.values()].some(ids=>ids.length>100))throw Error('OVERSIZED_GIFTCODE_BATCH');
 return groups;
}
export async function migrateGiftcodeBatches({db,stamp}){
 const [codes,audits]=await Promise.all([db.collection('gcwGiftcodes').get(),db.collection('gcwAudit').where('kind','==','giftcode-create').get()]);
 const groups=planGiftcodeMigration(codes.docs.map(d=>({...d.data(),id:d.id})),audits.docs.map(d=>({...d.data(),id:d.id})));
 let updated=0,claims=0;
 for(const [batch,ids]of groups){
  if(ids.length>100)throw Error('OVERSIZED_GIFTCODE_BATCH');
  const result=await db.runTransaction(async tx=>{
   const refs=ids.map(id=>db.doc('gcwGiftcodes/'+id)),current=await Promise.all(refs.map(ref=>tx.get(ref)));
   const rows=current.map((s,i)=>s.exists?{...s.data(),id:ids[i],ref:refs[i]}:null).filter(Boolean);
   if(rows.some(g=>g.batchId&&g.batchId!==batch))throw Error('GIFT_BATCH_CHANGED');
   const received=new Map();for(const g of rows.filter(g=>g.consumedBy).sort((a,b)=>(a.usedAt?.toMillis?.()||0)-(b.usedAt?.toMillis?.()||0)||a.id.localeCompare(b.id)))if(!received.has(g.consumedBy))received.set(g.consumedBy,g);
   const existing=await Promise.all([...received].map(async([uid,g])=>{if(typeof uid!=='string'||uid.includes('/'))throw Error('INVALID_CLAIM_OWNER');const ref=db.doc('gcwPlayers/'+uid+'/giftBatches/'+batch);return {uid,g,ref,snap:await tx.get(ref)};}));
   for(const row of existing)if(row.snap.exists){const old=row.snap.data();if(old.uid!==row.uid||old.batchId!==batch||!rows.some(g=>g.id===old.code&&g.consumedBy===row.uid))throw Error('GIFT_CLAIM_CONFLICT');}
   let updated=0,claims=0;for(const g of rows)if(g.batchId!==batch){tx.update(g.ref,{batchId:batch});updated++;}
   for(const row of existing)if(!row.snap.exists){tx.create(row.ref,{uid:row.uid,batchId:batch,code:row.g.id,createdAt:row.g.usedAt||stamp()});claims++;}
   return {updated,claims};
  });updated+=result.updated;claims+=result.claims;
 }
 // Re-read to verify every surviving code has a batch and every historical recipient has its lock.
 const verified=await db.collection('gcwGiftcodes').get();let recipientChecks=0;
 for(const row of verified.docs){const g=row.data();if(!valid(g.batchId))throw Error('GIFT_BATCH_VERIFICATION_FAILED');if(g.consumedBy){const mark=await db.doc('gcwPlayers/'+g.consumedBy+'/giftBatches/'+g.batchId).get();if(!mark.exists||mark.data().uid!==g.consumedBy||mark.data().batchId!==g.batchId)throw Error('GIFT_CLAIM_VERIFICATION_FAILED');recipientChecks++;}}
 return {codes:verified.size,batches:groups.size,updated,claims,recipientChecks};
}
