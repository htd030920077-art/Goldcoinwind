import '../investment-plans.js';
import { prepareCommissions, writeActivation } from './investments.mjs';
import { queueNotification } from './notifications.mjs';
import { randomInt } from 'node:crypto';
import { PublicError } from './telegram.mjs';

export const CHAIN = 56;
export const TOKEN = '0x55d398326f99059ff775485246999027b3197955';
export const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
export const CONFIRMATIONS = 12;
const SCALE = 1000000, MAX = 1000000000000000, TTL = 30 * 60 * 1000;
const hash = value => /^0x[0-9a-f]{64}$/i.test(value || '');
const address = value => /^0x[0-9a-f]{40}$/i.test(value || '');
const operation = value => /^BEP-[a-f0-9-]{36}$/.test(value || '');
const hex = value => '0x' + value.toString(16);
const qty = value => { if (!/^0x[0-9a-f]+$/i.test(value || '')) throw new PublicError(503, 'Dữ liệu blockchain không hợp lệ.'); return BigInt(value); };
export function amount(value) {
  if (!/^\d{1,9}(?:\.\d{1,6})?$/.test(String(value))) throw new PublicError(400, 'Số USDT không hợp lệ (tối đa 6 số lẻ).');
  const [whole, fraction = ''] = String(value).split('.');
  const result = Number(whole) * SCALE + Number(fraction.padEnd(6, '0'));
  if (!Number.isSafeInteger(result) || result <= 0 || result > MAX) throw new PublicError(400, 'Số tiền vượt hạn mức.');
  return result;
}
export function rpcClient(url = process.env.BSC_RPC_URL || 'https://bsc-rpc.publicnode.com', fetcher = fetch) {
  if (new URL(url).protocol !== 'https:') throw new PublicError(503, 'RPC cần dùng HTTPS.');
  return async (method, params = []) => {
    try {
      const response = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(6000) });
      const data = await response.json();
      if (!response.ok || data.error || !Object.hasOwn(data, 'result')) throw Error('RPC unavailable');
      return data.result;
    } catch { throw new PublicError(503, 'Chưa kết nối được blockchain. Chưa cộng tiền; hãy thử kiểm tra lại sau.'); }
  };
}
export async function checkChain(rpc) {
  const [chain, decimals] = await Promise.all([rpc('eth_chainId'), rpc('eth_call', [{ to: TOKEN, data: '0x313ce567' }, 'latest'])]);
  if (qty(chain) !== 56n || qty(decimals) !== 18n) throw new PublicError(503, 'Sai mạng hoặc hợp đồng USDT BEP20.');
}
function enabled(player, control, settings) {
  if (!player || player.blocked) throw new PublicError(403, 'Tài khoản không hoạt động.');
  if (control?.mode && control.mode !== 'open' || settings?.config?.maintenance) throw new PublicError(403, 'Hệ thống đang bảo trì.');
  if (settings?.config?.autoBep20Enabled !== true) throw new PublicError(503, 'Admin chưa bật nạp BEP20 tự động.');
}
function publicOrder(order) {
  const { id, uid, amountDue, requestedAmount, address, expiresAtMs, createdAtMs, status, txHash = '', confirmations = 0 } = order;
  return { id, uid, amountDue, requestedAmount, address, expiresAtMs, createdAtMs, status, txHash, confirmations,
    chainId: CHAIN, token: TOKEN, minConfirmations: CONFIRMATIONS,
    ...(order.plan?{plan:order.plan,contractId:order.contractId||'',delivery:'plan'}:{}),
    searchComplete: order.scanFinished === true, dismissed: !!order.dismissedAt,
    paymentUri: `ethereum:${TOKEN}@56/transfer?address=${address}&uint256=${BigInt(amountDue) * 1000000000000n}` };
}
export async function loadOrder(db, uid, id, asAdmin = false) {
  if (!operation(id)) throw new PublicError(400, 'Mã đơn nạp không hợp lệ.');
  const doc = await db.doc('gcwBep20Orders/' + id).get();
  if (!doc.exists || !asAdmin && doc.data().uid !== uid) throw new PublicError(404, 'Không tìm thấy đơn nạp của bạn.');
  return doc.data();
}
export async function createOrder({ db, rpc, stamp, uid, id, value, packageId, now = Date.now(), random = randomInt }) {
  if (!operation(id)) throw new PublicError(400, 'Mã đơn nạp không hợp lệ.');
  const base = amount(value);
  const limits = (await db.doc('gcwSettings/payments').get()).data();
  if (!limits || !Number.isSafeInteger(limits.maxDeposit)) throw new PublicError(503, 'Chưa cấu hình hạn mức nạp.');
  if (base > limits.maxDeposit) throw new PublicError(400, 'Số tiền vượt hạn mức nạp.');
  const maxSalt = Math.min(999, limits.maxDeposit - base);
  await checkChain(rpc);
  const startBlock = Number(qty(await rpc('eth_blockNumber')));
  // A slot is reserved transactionally; two active orders can never use the same exact amount.
  for (let attempt = 0; attempt < 20; attempt++) {
    const salt = maxSalt > 0 ? random(1, maxSalt + 1) : 0, due = base + salt;
    const result = await db.runTransaction(async tx => {
      const orderRef = db.doc('gcwBep20Orders/' + id), pendingRef = db.doc('gcwBep20Pending/' + uid);
      const [old, pointer, player, settings, control, payments, slot, investment] = await Promise.all([
        tx.get(orderRef), tx.get(pendingRef), tx.get(db.doc('gcwPlayers/' + uid)), tx.get(db.doc('gcwSettings/public')),
        tx.get(db.doc('gcwSettings/control')), tx.get(db.doc('gcwSettings/payments')), tx.get(db.doc('gcwBep20Amounts/' + due)), tx.get(db.doc('gcwInvestmentState/' + uid))
      ]);
      enabled(player.data(), control.data(), settings.data());
      if (old.exists) {
        const data = old.data();
        if (data.uid !== uid || data.requestedAmount !== base || (data.plan?.id||'') !== (packageId||'')) throw new PublicError(409, 'Mã thao tác đã dùng cho đơn khác.');
        return data;
      }
      if (pointer.exists && pointer.data().expiresAtMs > now) {
        const active = await tx.get(db.doc('gcwBep20Orders/' + pointer.data().id));
        if (active.exists && active.data().status === 'pending') return active.data();
      }
      let plan;try{plan=globalThis.GWPlans.quote(packageId,settings.data(),now);}catch(error){throw new PublicError(400,error.message);}
      if(plan.cost!==base)throw new PublicError(400,'Số tiền phải đúng giá gói đã chọn.');
      if(control.data()?.packages===false)throw new PublicError(403,'Mua gói đang tạm dừng.');
      const state=investment.data()||{uid,active:[]};
      if(state.depositReservation)throw new PublicError(409,'Hãy kiểm tra đơn nạp cũ đến khi kết thúc trước khi tạo đơn mới.');
      if(!Array.isArray(state.active)||state.active.length>=3)throw new PublicError(409,'Đã đủ 3 gói hoạt động hoặc tạm dừng.');
      const cfg = payments.data();
      if (!cfg || !address(cfg.addresses?.BSC)) throw new PublicError(503, 'Admin chưa cấu hình đúng ví USDT BEP20.');
      if (base < cfg.minDeposit || due > cfg.maxDeposit) throw new PublicError(400, 'Số tiền cần chuyển, gồm phần lẻ đối chiếu, vượt hạn mức nạp.');
      if (slot.exists && slot.data().expiresAtMs > now) return null;
      const data = { id, uid, requestedAmount: base, amountDue: due, address: cfg.addresses.BSC.toLowerCase(),
        token: TOKEN, chainId: CHAIN, startBlock, scanCursor: startBlock, createdAtMs: now, expiresAtMs: now + TTL,
        plan, delivery:'plan', status: 'pending', txHash: '', createdAt: stamp(), updatedAt: stamp() };
      tx.create(orderRef, data);
      tx.set(db.doc('gcwInvestmentState/'+uid),{...state,depositReservation:{id,expiresAtMs:data.expiresAtMs},updatedAt:stamp()});
      tx.set(db.doc('gcwBep20Amounts/' + due), { id, expiresAtMs: data.expiresAtMs });
      tx.set(pendingRef, { id, expiresAtMs: data.expiresAtMs });
      return data;
    });
    if (result) return publicOrder(result);
  }
  throw new PublicError(409, 'Các số tiền đối chiếu đang bận. Hãy tạo đơn lại sau.');
}
export async function verifyTransfer({ rpc, order, txHash }) {
  if (!hash(txHash)) throw new PublicError(400, 'TXID BEP20 không hợp lệ.');
  const [chain, receipt, latest] = await Promise.all([rpc('eth_chainId'), rpc('eth_getTransactionReceipt', [txHash]), rpc('eth_blockNumber')]);
  if (qty(chain) !== 56n) throw new PublicError(503, 'Sai mạng blockchain.');
  if (!receipt) return { pending: true, confirmations: 0 };
  if (receipt.transactionHash?.toLowerCase() !== txHash.toLowerCase() || qty(receipt.status) !== 1n)
    throw new PublicError(400, 'Giao dịch chưa thành công hoặc TXID không khớp.');
  const block = Number(qty(receipt.blockNumber)), head = Number(qty(latest));
  if (block <= order.startBlock) throw new PublicError(400, 'Giao dịch có trước đơn nạp.');
  const canonical = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false]);
  if (!canonical || !hash(receipt.blockHash) || canonical.hash?.toLowerCase() !== receipt.blockHash?.toLowerCase())
    throw new PublicError(409, 'Blockchain đang cập nhật. Hãy kiểm tra lại sau.');
  const time = Number(qty(canonical.timestamp)) * 1000;
  if (time < order.createdAtMs - 2000 || time > order.expiresAtMs)
    throw new PublicError(400, 'Giao dịch nằm ngoài thời hạn đơn nạp.');
  const destination = '0x' + order.address.slice(2).toLowerCase().padStart(64, '0');
  const logs = (receipt.logs || []).filter(log => !log.removed && log.address?.toLowerCase() === TOKEN
    && log.topics?.length === 3 && log.topics[0]?.toLowerCase() === TRANSFER
    && log.topics[2]?.toLowerCase() === destination && log.transactionHash?.toLowerCase() === txHash.toLowerCase()
    && log.blockHash?.toLowerCase() === receipt.blockHash.toLowerCase() && qty(log.data) === BigInt(order.amountDue) * 1000000000000n);
  if (logs.length !== 1) throw new PublicError(400, 'Không có đúng một khoản USDT đúng hợp đồng, ví nhận và số tiền của đơn.');
  const confirmations = Math.max(0, head - block + 1);
  if (confirmations < CONFIRMATIONS) return { pending: true, confirmations };
  return { pending: false, confirmations, txHash: txHash.toLowerCase(), block, blockHash: receipt.blockHash,
    logIndex: Number(qty(logs[0].logIndex)), amount: order.amountDue };
}
const wallet = p => [p.balance, p.held, p.deposited, p.withdrawn];
export async function creditOrder({ db, stamp, uid, id, proof }) {
  if (proof.pending) return proof;
  return db.runTransaction(async tx => {
    const orderRef = db.doc('gcwBep20Orders/' + id), transferRef = db.doc('gcwTransfers/BSC-' + proof.txHash);
    const [saved, transfer, player, settings, control] = await Promise.all([
      tx.get(orderRef), tx.get(transferRef), tx.get(db.doc('gcwPlayers/' + uid)), tx.get(db.doc('gcwSettings/public')), tx.get(db.doc('gcwSettings/control'))
    ]);
    const order = saved.data(), p = player.data();
    if (!order || order.uid !== uid) throw new PublicError(404, 'Không tìm thấy đơn nạp.');
    if (order.status === 'confirmed') return publicOrder(order);
    enabled(p, control.data(), settings.data());
    if (order.status !== 'pending' || proof.amount !== order.amountDue || !hash(proof.txHash)) throw new PublicError(409, 'Đơn nạp không hợp lệ.');
    if (transfer.exists) throw new PublicError(409, 'Giao dịch này đã được ghi nhận. Không cộng lại.');
    const amount = order.amountDue, direct=!!order.plan;
    const investment=direct?await tx.get(db.doc('gcwInvestmentState/'+uid)):null;
    const state=investment?.data()||{uid,active:[]};
    if(direct&&(state.depositReservation?.id!==id||!Array.isArray(state.active)||state.active.length>=3))throw new PublicError(409,'Đơn chưa có suất kích hoạt hợp lệ. Cần admin kiểm tra.');
    const uplines=direct?await prepareCommissions({db,tx,uid,p,cost:order.plan.cost}):[];
    if (!wallet(p).every(Number.isSafeInteger) || !Number.isSafeInteger(p.balance + (direct?0:amount)) || p.balance + (direct?0:amount) > MAX || p.deposited + amount > MAX)
      throw new PublicError(409, 'Số dư vượt giới hạn. Cần admin kiểm tra.');
    const fundedRef = db.doc('gcwFunded/' + uid), funded = await tx.get(fundedRef);
    const first = p.deposited === 0;
    const statsRef = first && p.parent && !funded.exists ? db.doc('gcwTeamStats/' + p.parent) : null;
    const stats = statsRef ? await tx.get(statsRef) : null;
    const date = stamp(), op = 'bep20-' + id, after = wallet(p); if(!direct)after[0] += amount; after[2] += amount;
    const audit = (key, target, reason, before, next) => tx.create(db.doc('gcwAudit/' + key), {
      kind: 'bep20-verified', playerId: target, actor: 'server:bep20', reason, before, after: next, createdAt: date });
    tx.update(db.doc('gcwPlayers/' + uid), { balance: after[0], deposited: after[2], revision: p.revision + 1, lastAuditId: op, updatedAt: date });
    tx.create(db.doc(`gcwPlayers/${uid}/ledger/${op}`), { uid, type: direct?'Deposit plan activated':'Deposit approved', source: 'bep20-verified', amount:direct?0:amount, paymentAmount:amount, held: 0, ref: id,
      reason: direct?'Verified payment; package activated without wallet credit':'USDT BEP20 verified on chain', createdAt: date });
    audit(op, uid, 'Confirmed USDT BEP20 ' + proof.txHash, wallet(p), after);
    tx.create(transferRef, { uid, requestId: id, network: 'BSC', txid: proof.txHash, amount, block: proof.block,
      blockHash: proof.blockHash, logIndex: proof.logIndex, actor: 'server:bep20', createdAt: date });
    tx.create(db.doc('gcwRequests/' + id), { uid, kind: 'deposit', amount, network: 'BSC', address: order.address, txid: proof.txHash,
      paidTxid: proof.txHash, status: 'confirmed', reviewRequired: false, day: Math.floor((order.createdAtMs + 3600000) / 86400000),
      ...(direct?{packageId:order.plan.id,contractId:'order-'+id,delivery:'plan'}:{}), note: 'Blockchain verified', actor: 'server:bep20', createdAt: date, updatedAt: date });
    queueNotification(db, tx, 'deposit-' + id, { kind: 'deposit', uid, name: p.name, amount, requestId: id,...(direct?{planName:order.plan.name,contractId:'order-'+id}:{}) }, date);
    const completed = { ...order,...(direct?{contractId:'order-'+id}:{}), status: 'confirmed', txHash: proof.txHash, confirmations: proof.confirmations };
    tx.update(orderRef, { ...(direct?{contractId:'order-'+id}:{}), status: 'confirmed', txHash: proof.txHash, confirmations: proof.confirmations, updatedAt: date });
    if(direct)writeActivation({db,tx,uid,id,p,s:state,plan:order.plan,date,uplines,funding:'deposit'});
    if (statsRef) {
      tx.create(fundedRef, { uid, parent: p.parent, createdAt: date });
      tx.set(statsRef, { fundedCount: (stats.data()?.fundedCount || 0) + 1, updatedAt: date });
      tx.set(db.doc(`gcwTeams/${p.parent}/members/${uid}`), { uid, name: p.name, registeredAt: p.createdAt, funded: true, updatedAt: date }, { merge: true });
    }
    return publicOrder(completed);
  });
}
export async function checkOrder({ db, rpc, stamp, uid, id, txHash = '', now = Date.now(), asAdmin = false }) {
  const order = await loadOrder(db, uid, id, asAdmin);
  if (order.status === 'confirmed') return publicOrder(order);
  if (order.status === 'expired')return {...publicOrder(order),expired:true};
  let hashes = txHash ? [txHash] : [];
  if (!txHash && order.scanFinished) return { ...publicOrder(order), expired: now > order.expiresAtMs };
  if (!txHash) {
    const [chain, latest] = await Promise.all([rpc('eth_chainId'), rpc('eth_blockNumber')]);
    if (qty(chain) !== 56n) throw new PublicError(503, 'Sai mạng blockchain.');
    const head = Number(qty(latest)) - CONFIRMATIONS + 1;
    const from = (order.scanCursor || order.startBlock) + 1, to = Math.min(head, from + 1999);
    if (from <= to) {
      const chunks = [];
      for (let start = from; start <= to; start += 500) chunks.push(rpc('eth_getLogs', [{ address: TOKEN,
        topics: [TRANSFER, null, '0x' + order.address.slice(2).padStart(64, '0')], fromBlock: hex(start), toBlock: hex(Math.min(start + 499, to)) }]));
      const logs = (await Promise.all(chunks)).flat();
      hashes = [...new Set(logs.filter(log => !log.removed && log.address?.toLowerCase() === TOKEN
        && qty(log.data) === BigInt(order.amountDue) * 1000000000000n).map(log => log.transactionHash))];
      if (!hashes.length) {
        const lastBlock = now > order.expiresAtMs ? await rpc('eth_getBlockByNumber', [hex(to), false]) : null;
        const finished = !!lastBlock && Number(qty(lastBlock.timestamp)) * 1000 >= order.expiresAtMs;
        order.scanFinished = finished;
        await db.runTransaction(async tx => {
        const ref = db.doc('gcwBep20Orders/' + id), saved = await tx.get(ref),stateRef=db.doc('gcwInvestmentState/'+order.uid),state=finished&&order.plan?await tx.get(stateRef):null;
        if (saved.exists && saved.data().status === 'pending') {
          tx.update(ref, { scanCursor: Math.max(saved.data().scanCursor || 0, to), scanFinished: finished,...(finished&&order.plan?{status:'expired'}:{}), updatedAt: stamp() });
          if(finished&&order.plan&&state?.data()?.depositReservation?.id===id)tx.update(stateRef,{depositReservation:null,updatedAt:stamp()});
        }
        });
      }
    }
  }
  for (const candidate of hashes.slice(0, 3)) {
    const proof = await verifyTransfer({ rpc, order, txHash: candidate });
    if (proof.pending) return { ...publicOrder(order), confirmations: proof.confirmations };
    return creditOrder({ db, stamp, uid: order.uid, id, proof });
  }
  return { ...publicOrder(order), expired: now > order.expiresAtMs };
}

// A TXID lookup can only fulfil an invoice belonging to the verified caller.
// It reuses the same transfer proof and atomic settlement as automatic checks.
export async function lookupPayment({ db, rpc, stamp, uid, txHash, id = '' }) {
  if (!hash(txHash)) throw new PublicError(400, 'TXID phải có dạng 0x và 64 ký tự hexadecimal.');
  txHash = txHash.toLowerCase();
  async function finish(order, knownReceipt) {
    if (order.status === 'confirmed') {
      if (order.txHash?.toLowerCase() !== txHash) throw new PublicError(400, 'TXID không khớp bill đã xác nhận.');
      return { ...publicOrder(order), lookupStatus: 'fulfilled', lookupTxHash: txHash };
    }
    const receipt=knownReceipt||await rpc('eth_getTransactionReceipt',[txHash]);
    if(!receipt)return {...publicOrder(order),lookupStatus:'not_found',lookupTxHash:txHash};
    const proof = await verifyTransfer({ rpc, order, txHash });
    if (proof.pending) return { ...publicOrder(order), confirmations: proof.confirmations, lookupStatus: 'confirming', lookupTxHash: txHash };
    if (order.status !== 'pending') throw new PublicError(409, 'Khoản chuyển khớp bill đã đóng và giải phóng suất. Hãy gửi TXID cùng mã bill cho admin để đối soát; chưa cộng gói hoặc tiền lần nữa.');
    const result = await creditOrder({ db, stamp, uid, id: order.id, proof });
    if(result.txHash?.toLowerCase()!==txHash)throw new PublicError(409,'Bill đã được xử lý bằng TXID khác. Hãy gửi giao dịch này cho admin đối soát.');
    return { ...result, lookupStatus: 'fulfilled', lookupTxHash: txHash };
  }
  if (id) return finish(await loadOrder(db, uid, id));
  const [chain, receipt] = await Promise.all([rpc('eth_chainId'), rpc('eth_getTransactionReceipt', [txHash])]);
  if (qty(chain) !== 56n) throw new PublicError(503, 'Sai mạng blockchain.');
  if (!receipt) return { uid, lookupStatus: 'not_found', lookupTxHash: txHash, chainId: CHAIN };
  if (receipt.transactionHash?.toLowerCase() !== txHash || qty(receipt.status) !== 1n) throw new PublicError(400, 'Giao dịch chưa thành công hoặc TXID không khớp.');
  const transfers = (receipt.logs || []).filter(log => !log.removed && log.address?.toLowerCase() === TOKEN && log.topics?.length === 3 && log.topics[0]?.toLowerCase() === TRANSFER);
  const amounts = [...new Set(transfers.map(log => qty(log.data)).filter(n => n > 0n && n % 1000000000000n === 0n).map(n => Number(n / 1000000000000n)).filter(Number.isSafeInteger))];
  if (!amounts.length || amounts.length > 8) throw new PublicError(400, 'Không có khoản USDT BEP20 phù hợp hoặc giao dịch có quá nhiều khoản chuyển. Hãy nhập mã bill để đối chiếu.');
  const block = Number(qty(receipt.blockNumber)), canonical = await rpc('eth_getBlockByNumber', [receipt.blockNumber, false]);
  if (!canonical || canonical.hash?.toLowerCase() !== receipt.blockHash?.toLowerCase()) throw new PublicError(409, 'Blockchain đang cập nhật. Hãy thử lại sau.');
  const time = Number(qty(canonical.timestamp)) * 1000;
  // Equality filters use Firestore's existing single-field index merging.
  const matches = await Promise.all(amounts.map(value => db.collection('gcwBep20Orders').where('uid', '==', uid).where('amountDue', '==', value).limit(50).get()));
  const candidates = matches.flatMap(s => s.docs.map(d => d.data())).filter(order =>
    order.uid === uid && block > order.startBlock && time >= order.createdAtMs - 2000 && time <= order.expiresAtMs &&
    transfers.some(log => log.topics[2]?.toLowerCase() === '0x' + order.address?.slice(2).toLowerCase().padStart(64, '0') && qty(log.data) === BigInt(order.amountDue) * 1000000000000n));
  if (!candidates.length) return { uid, lookupStatus: 'no_order', lookupTxHash: txHash, chainId: CHAIN };
  if (candidates.length !== 1) throw new PublicError(409, 'Có nhiều bill cần đối chiếu. Hãy nhập mã bill để kiểm tra chính xác.');
  return finish(candidates[0],receipt);
}

// Archive the invoice display, never delete a payment, transfer or wallet record.
// A package slot can be released only after the payment window was fully checked.
export async function dismissOrder({ db, rpc, stamp, uid, id, now = Date.now() }) {
  const order = await loadOrder(db, uid, id);
  if (order.dismissedAt) return publicOrder(order);
  if (order.status === 'pending' && now <= order.expiresAtMs)
    throw new PublicError(409, 'Bill vẫn còn hạn thanh toán. Hãy kiểm tra hoặc đợi hết hạn trước khi bỏ bill.');
  if (order.status === 'pending' && order.plan) {
    const checked = await checkOrder({ db, rpc, stamp, uid, id, now });
    if (checked.status !== 'confirmed' && checked.status !== 'expired' && !checked.searchComplete)
      throw new PublicError(409, 'Đang kiểm tra hết thời hạn thanh toán. Hãy bấm kiểm tra lại trước khi bỏ bill.');
  }
  return db.runTransaction(async tx => {
    const ref = db.doc('gcwBep20Orders/' + id), pointerRef = db.doc('gcwBep20Pending/' + uid), stateRef = db.doc('gcwInvestmentState/' + uid);
    const [saved, pointer, state] = await Promise.all([tx.get(ref), tx.get(pointerRef), tx.get(stateRef)]);
    const current = saved.data();
    if (!current || current.uid !== uid) throw new PublicError(404, 'Không tìm thấy đơn nạp của bạn.');
    if (current.dismissedAt) return publicOrder(current);
    if (current.status === 'pending' && (now <= current.expiresAtMs || current.plan && !current.scanFinished))
      throw new PublicError(409, 'Bill chưa được kiểm tra xong. Chưa giải phóng suất gói.');
    const date = stamp();
    tx.update(ref, { dismissedAt: date, dismissedBy: uid, updatedAt: date });
    if (pointer.data()?.id === id) tx.set(pointerRef, { id: '', expiresAtMs: 0, updatedAt: date });
    if (state.data()?.depositReservation?.id === id) tx.update(stateRef, { depositReservation: null, updatedAt: date });
    return publicOrder({ ...current, dismissedAt: date });
  });
}
