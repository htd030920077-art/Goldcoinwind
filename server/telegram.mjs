import { checkMembership } from './membership.mjs';
import { queueNotification, deliverNotification } from './notifications.mjs';
import { createHmac, timingSafeEqual } from 'node:crypto';

export class PublicError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function validateInitData(raw, botToken, now = Math.floor(Date.now() / 1000)) {
  if (typeof raw !== 'string' || !raw || Buffer.byteLength(raw) > 16384)
    throw new PublicError(401, 'Hãy mở lại ứng dụng từ Telegram.');
  const params = new URLSearchParams(raw);
  const keys = [...params.keys()];
  if (new Set(keys).size !== keys.length)
    throw new PublicError(401, 'Dữ liệu Telegram không hợp lệ.');
  const hash = params.get('hash');
  if (!/^[a-fA-F0-9]{64}$/.test(hash || ''))
    throw new PublicError(401, 'Chữ ký Telegram không hợp lệ.');
  params.delete('hash');
  const check = [...params].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
    .map(([key, value]) => `${key}=${value}`).join('\n');
  const secret = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const expected = createHmac('sha256', secret).update(check).digest();
  if (!timingSafeEqual(expected, Buffer.from(hash, 'hex')))
    throw new PublicError(401, 'Không thể xác minh tài khoản Telegram.');
  const date = Number(params.get('auth_date'));
  if (!Number.isSafeInteger(date) || date <= 0 || now - date > 300 || date - now > 30)
    throw new PublicError(401, 'Phiên Telegram đã hết hạn. Hãy đóng và mở lại ứng dụng.');
  let user;
  try { user = JSON.parse(params.get('user')); } catch { /* rejected below */ }
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 || user.is_bot === true
    || typeof user.first_name !== 'string' || !user.first_name.trim())
    throw new PublicError(401, 'Không có tài khoản Telegram hợp lệ.');
  return { user, startParam: params.get('start_param') || '' };
}

export function referralCode(startParam) {
  if (!startParam || !startParam.startsWith('ref_')) return '';
  const code = startParam.slice(4);
  if (startParam.length > 64 || !/^GCW[A-Za-z0-9_-]{1,57}$/.test(code))
    throw new PublicError(400, 'Link giới thiệu không hợp lệ.');
  return code;
}

export function newProfile(uid, user, parent, stamp) {
  return {
    uid, name: [user.first_name, user.last_name].filter(Boolean).join(' ').trim().slice(0, 60),
    email: '', phone: '', balance: 0, held: 0, deposited: 0, withdrawn: 0,
    blocked: false, muted: false, claims: [], parent, code: 'GCW' + uid,
    spinCredits: 0, spinsSpent: 0, spinHistory: [], revision: 0, lastAuditId: '',
    createdAt: stamp, updatedAt: stamp
  };
}

// Firebase Admin is injected so authentication and transaction logic can be tested offline.
export async function telegramLogin({ db, auth, stamp, botToken, initData, now = Date.now(), membershipCheck = checkMembership }) {
  const { user, startParam } = validateInitData(initData, botToken, Math.floor(now / 1000));
  const uid = 'tg-' + user.id;
  const code = referralCode(startParam);
  await membershipCheck({db,stamp},String(user.id));
  const profileRef = db.doc('gcwPlayers/' + uid);
  // Check disabled Auth users as well as blocked player profiles.
  try {
    const account = await auth.getUser(uid);
    if (account.disabled) throw new PublicError(403, 'Tài khoản đã bị khóa.');
  } catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
  await db.runTransaction(async tx => {
    const [profile, control, settings] = await Promise.all([
      tx.get(profileRef), tx.get(db.doc('gcwSettings/control')), tx.get(db.doc('gcwSettings/public'))
    ]);
    if (profile.exists) {
      if (profile.data().blocked) throw new PublicError(403, 'Tài khoản đã bị khóa.');
      return; // Reopening another referral link never changes an existing parent or wallet.
    }
    const ctl = control.data();
    if ((ctl && (ctl.mode !== 'open' || ctl.registration !== true)) || settings.data()?.config?.maintenance)
      throw new PublicError(403, 'Hệ thống đang tạm dừng đăng ký.');
    let parent = '', inviter;
    if (code) {
      if (ctl?.referrals === false) throw new PublicError(403, 'Giới thiệu đang tạm dừng.');
      const ref = await tx.get(db.doc('gcwReferralCodes/' + code));
      parent = ref.data()?.uid;
      if (!parent || parent === uid || !/^[A-Za-z0-9_-]{1,128}$/.test(parent) || code !== 'GCW' + parent)
        throw new PublicError(400, 'Mã giới thiệu không tồn tại hoặc là của chính bạn.');
      inviter = await tx.get(db.doc('gcwPlayers/' + parent));
      if (!inviter.exists || inviter.data().blocked)
        throw new PublicError(400, 'Mã giới thiệu không còn hoạt động.');
    }
    const countRef = parent ? db.doc('gcwReferralCounts/' + parent) : null;
    const count = countRef ? await tx.get(countRef) : null;
    const date = stamp();
    const p = newProfile(uid, user, parent, date);
    tx.create(profileRef, p);
    queueNotification(db, tx, 'registration-' + uid, { kind: 'registration', uid, name: p.name }, date);
    tx.create(db.doc('gcwReferralCodes/' + p.code), { uid });
    // Keep Telegram identity outside financial profiles to preserve the existing admin schema.
    tx.create(db.doc('gcwTelegramAccounts/' + user.id), {
      uid, telegramId: String(user.id), username: String(user.username || '').slice(0, 32), createdAt: date
    });
    if (parent) {
      tx.create(db.doc(`gcwTeams/${parent}/members/${uid}`), {
        uid, name: p.name, registeredAt: date, updatedAt: date
      });
      // Preserve the existing launch deadline. Later referrals still join the team.
      if (now < Date.parse('2026-12-09T23:00:00Z')) {
        tx.create(db.doc('gcwReferrals/' + uid), { uid, inviter: parent, createdAt: date });
        tx.set(countRef, { count: (count.data()?.count || 0) + 1, lastUid: uid, updatedAt: date });
      }
    }
  });
  // Never mint admin claims; the existing gcwAdmins allowlist remains authoritative.
  const token = await auth.createCustomToken(uid, { telegram_verified: true, telegram_id: String(user.id) });
  await deliverNotification({ db, stamp }, 'registration-' + uid);
  return { token, uid, telegramId: String(user.id), name: newProfile(uid, user, '', null).name,
    username: String(user.username || '').slice(0, 32) };
}
