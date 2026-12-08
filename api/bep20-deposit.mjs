import { requireMembership, membershipResponse } from '../server/membership.mjs';
import { deliverNotification } from '../server/notifications.mjs';
import { PublicError } from '../server/telegram.mjs';
import { checkChain, createOrder, checkOrder, dismissOrder, lookupPayment, rpcClient } from '../server/bep20.mjs';

export function makeHandler({ getServices = async () => (await import('../server/firebase.mjs')).services(), getRPC = rpcClient } = {}) {
  return { async fetch(request) {
    const origin = request.headers.get('origin');
    const allowed = (process.env.ALLOWED_ORIGINS || 'https://goldcoinwind.xyz,https://goldcoinwind-telegram.vercel.app').split(',').map(x => x.trim());
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', 'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' };
    const json = (data, status = 200) => Response.json(data, { status, headers });
    try {
      if (origin && !allowed.includes(origin)) return json({ error: 'Origin chưa được cho phép.' }, 403);
      if (origin) headers['Access-Control-Allow-Origin'] = origin;
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (request.method === 'GET') {
        if (!process.env.FIREBASE_SERVICE_ACCOUNT_JSON) return json({ service: 'bep20-deposit', version: 1, ready: false });
        await getServices(); await checkChain(getRPC());
        return json({ service: 'bep20-deposit', version: 1, ready: true, chainId: 56, confirmations: 12 });
      }
      if (request.method !== 'POST') return json({ error: 'Chỉ chấp nhận POST.' }, 405);
      if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || '')) return json({ error: 'Cần dữ liệu JSON.' }, 415);
      const bearer = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9._-]{20,5000})$/)?.[1];
      if (!bearer) return json({ error: 'Hãy đăng nhập lại.' }, 401);
      if (Number(request.headers.get('content-length')) > 4096) return json({ error: 'Yêu cầu quá lớn.' }, 413);
      const raw = await request.text(); if (Buffer.byteLength(raw) > 4096) return json({ error: 'Yêu cầu quá lớn.' }, 413);
      let body; try { body = JSON.parse(raw); } catch { return json({ error: 'JSON không hợp lệ.' }, 400); }
      if (!body || !['create', 'check', 'dismiss', 'lookup'].includes(body.action)) return json({ error: 'Thao tác không hợp lệ.' }, 400);
      const backend = await getServices(); let identity;
      try { identity = await backend.auth.verifyIdToken(bearer, true); } catch { return json({ error: 'Phiên đăng nhập đã hết hạn hoặc bị khóa.' }, 401); }
      if (!identity.uid || identity.firebase?.sign_in_provider === 'anonymous') return json({ error: 'Tài khoản không hợp lệ.' }, 403);
   await requireMembership(backend,identity);
      const now = Date.now(), limit = body.action === 'create' ? 8000 : body.action === 'dismiss' ? 1000 : 5000;
      await backend.db.runTransaction(async tx => {
        const ref = backend.db.doc('gcwBep20Rate/' + identity.uid), old = await tx.get(ref);
        const previous=old.data()||{},field=body.action==='dismiss'?'lastDismissAt':body.action==='create'?'lastCreateAt':body.action==='lookup'?'lastLookupAt':'lastAt';
        if (previous[field] && now - previous[field] < limit) throw new PublicError(429, 'Hãy chờ vài giây trước khi kiểm tra lại.');
        tx.set(ref, { ...previous,[field]:now,...(['create','check'].includes(body.action)?{lastAt:now}:{}) });
      });
      const rpc = getRPC();
      if (body.action === 'create') return json(await createOrder({ ...backend, rpc, uid: identity.uid, id: body.id, value: body.amount, packageId:body.packageId }));
      const admin = await backend.db.doc('gcwAdmins/' + identity.uid).get();
      const result = body.action === 'lookup' ? await lookupPayment({...backend,rpc,uid:identity.uid,txHash:body.txHash,id:body.id||''}) : body.action === 'dismiss' ? await dismissOrder({...backend,rpc,uid:identity.uid,id:body.id,now}) : await checkOrder({ ...backend, rpc, uid: identity.uid, id: body.id, txHash: body.txHash || '', asAdmin: admin.data()?.enabled === true });
      if (result.status === 'confirmed') await deliverNotification(backend, 'deposit-' + result.id);
      return json(result);
    } catch (error) {
      if(error.code?.startsWith('GROUP_'))return json(membershipResponse(error),error.status);
      if (error instanceof PublicError) return json({ error: error.message }, error.status);
      console.error('BEP20 deposit service failed:', error.code || error.name);
      return json({ error: 'Dịch vụ nạp tạm chưa sẵn sàng. Chưa xác nhận khoản nạp; hãy thử lại sau.' }, 503);
    }
  } };
}
export default makeHandler();
