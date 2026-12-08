import { telegramCall } from './bot-welcome.mjs';

export const eventPath = id => 'gcwNotificationOutbox/' + id;
export function queueNotification(db, tx, id, data, stamp) {
  tx.create(db.doc(eventPath(id)), { ...data, status: 'pending', createdAt: stamp });
}

// A committed event is claimed before contacting Telegram. Ambiguous network failures
// are not automatically retried: sendMessage has no idempotency key.
export async function deliverNotification({ db, stamp }, id, { env = process.env, send = telegramCall } = {}) {
  try {
    const ref = db.doc(eventPath(id));
    const event = await db.runTransaction(async tx => {
      const snap = await tx.get(ref), data = snap.data();
      if (!snap.exists || data.status !== 'pending' || (data.nextAttemptAt || 0) > Date.now()) return null;
      const token = data.kind === 'registration' ? env.REGISTRATION_NOTIFY_BOT_TOKEN :
        data.kind === 'deposit' ? env.DEPOSIT_NOTIFY_BOT_TOKEN : '';
      if (!token || !env.TELEGRAM_NOTIFY_CHAT_ID) return null;
      tx.set(ref, { ...data, status: 'sending', attemptedAt: stamp() });
      return { data, token };
    });
    if (!event) return;
    const { data, token } = event;
    const text = data.kind === 'registration'
      ? `Thành viên đăng ký thành công\nTên: ${data.name}\nID: ${data.uid}`
      : data.planName?`Thanh toán thành công — đã kích hoạt gói\nThành viên: ${data.name}\nID: ${data.uid}\nGói: ${data.planName}\nSố tiền: ${(data.amount / 1000000).toFixed(6)} USDT\nMã đơn: ${data.requestId}\nKhông cộng tiền vào số dư ví.`
      : `Nạp tiền thành công — đã cộng vào số dư\nThành viên: ${data.name}\nID: ${data.uid}\nSố tiền: ${(data.amount / 1000000).toFixed(6)} USDT\nMã đơn: ${data.requestId}`;
    let status = 'uncertain', messageId = 0, nextAttemptAt = 0;
    try {
      const result = await send(token, 'sendMessage', { chat_id: env.TELEGRAM_NOTIFY_CHAT_ID, text });
      status = 'sent'; messageId = result.message_id;
    } catch (error) {
      // Telegram explicitly rejected these requests, so no message was delivered.
      if (/^TELEGRAM_(400|401|403|404|429)$/.test(error.code || '')) {
        status = 'pending'; nextAttemptAt = Date.now() + 60000;
      }
      // Do not log URLs, tokens or private message content.
    }
    await db.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (current.data()?.status === 'sending') tx.set(ref, { ...current.data(), status, messageId, nextAttemptAt, updatedAt: stamp() });
    });
  } catch { /* Notification failure must never roll back registration or credit. */ }
}

// Manual approvals are client-side transactions. Verify the committed wallet audit
// and ledger on the server before creating a deposit event, never trust a UI flag.
export async function notifyApprovedDeposit(backend, id, actor, options = {}) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(id)) return;
  const { db, stamp } = backend, eventId = 'deposit-' + id;
  await db.runTransaction(async tx => {
    const [request, existing] = await Promise.all([
      tx.get(db.doc('gcwRequests/' + id)), tx.get(db.doc(eventPath(eventId)))
    ]);
    const r = request.data();
    if (!r || r.kind !== 'deposit' || r.status !== 'confirmed') return;
    if (r.uid !== actor) {
      const admin = await tx.get(db.doc('gcwAdmins/' + actor));
      if (admin.data()?.enabled !== true) return;
    }
    if (existing.exists) return;
    const operation = 'review-' + id;
    const [ledger, audit, player] = await Promise.all([
      tx.get(db.doc(`gcwPlayers/${r.uid}/ledger/${operation}`)),
      tx.get(db.doc('gcwAudit/' + operation)), tx.get(db.doc('gcwPlayers/' + r.uid))
    ]);
    const l = ledger.data(), a = audit.data();
    if (l?.type !== 'Deposit approved' || l.source === 'admin-credit' || l.uid !== r.uid || l.amount !== r.amount ||
      !Number.isSafeInteger(r.amount) || r.amount <= 0 || a?.playerId !== r.uid ||
      a.after?.[0] - a.before?.[0] !== r.amount || a.after?.[2] - a.before?.[2] !== r.amount) return;
    // No historical backfill; only a recent approval can create a new notification.
    const approvedAt = r.updatedAt?.toMillis?.() ?? r.updatedAt;
    if (!Number.isFinite(approvedAt) || Math.abs((options.now ?? Date.now()) - approvedAt) > 300000) return;
    queueNotification(db, tx, eventId, { kind: 'deposit', uid: r.uid, name: player.data()?.name || r.uid, amount: r.amount, requestId: id }, stamp());
  });
  await deliverNotification(backend, eventId, options);
}
