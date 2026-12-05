import { telegramCall } from './bot-welcome.mjs';

const botIdentities = new Map();
export const GROUP = '@goldcoinwind', GROUP_URL = 'https://t.me/goldcoinwind';
export const membershipEnabled = (env = process.env) => env.TELEGRAM_REQUIRE_GROUP === 'true';
export const isMember = member => ['creator', 'administrator', 'member'].includes(member?.status)
  || member?.status === 'restricted' && member.is_member === true;
export function membershipFailure(previouslyJoined = false) {
  return Object.assign(Error(previouslyJoined ? 'Bạn đã rời nhóm. Hãy tham gia lại để tiếp tục.' : 'Bạn cần tham gia nhóm Telegram để sử dụng ứng dụng.'),
    { status: 403, code: 'GROUP_MEMBERSHIP_REQUIRED', groupUrl: GROUP_URL, previouslyJoined });
}
export async function groupReadiness({ env = process.env, call = telegramCall } = {}) {
  if (!env.TELEGRAM_BOT_TOKEN) return { required: membershipEnabled(env), botAdmin: false };
  let bot = botIdentities.get(env.TELEGRAM_BOT_TOKEN);
  if (!bot) { bot = await call(env.TELEGRAM_BOT_TOKEN, 'getMe', {}); botIdentities.set(env.TELEGRAM_BOT_TOKEN, bot); }
  if (bot.username?.toLowerCase() !== 'goldcoinwin_bot') throw Error('Wrong membership bot');
  const self = await call(env.TELEGRAM_BOT_TOKEN, 'getChatMember', { chat_id: GROUP, user_id: bot.id });
  return { required: membershipEnabled(env), botAdmin: ['administrator', 'creator'].includes(self.status), groupUrl: GROUP_URL };
}
export async function checkMembership({ db, stamp }, telegramId, { env = process.env, call = telegramCall } = {}) {
  if (!membershipEnabled(env)) return { joined: true, required: false };
  if (!/^[1-9]\d{0,15}$/.test(String(telegramId)) || !Number.isSafeInteger(Number(telegramId))) throw membershipFailure();
  let member;
  try {
    const ready = await groupReadiness({env,call});
    if (!ready.botAdmin) throw Error('Bot must be a group administrator');
    member = await call(env.TELEGRAM_BOT_TOKEN, 'getChatMember', { chat_id: GROUP, user_id: Number(telegramId) }); }
  catch { throw Object.assign(Error('Chưa kiểm tra được thành viên nhóm. Hãy thử lại sau.'), { status: 503, code: 'GROUP_CHECK_UNAVAILABLE' }); }
  const joined = isMember(member), uid = 'tg-' + telegramId;
  const previous = await db.runTransaction(async tx => {
    const ref = db.doc('gcwTelegramMembership/' + uid), snap = await tx.get(ref), old = snap.data() || {}, date = stamp();
    tx.set(ref, { uid, group: GROUP, telegramId: String(telegramId), joined, status: member.status,
      everJoined: old.everJoined === true || joined, everLeft: old.everLeft === true || !joined && old.everJoined === true,
      checkedAt: date, ...(old.lastJoinedAt ? { lastJoinedAt: old.lastJoinedAt } : {}),
      ...(old.lastLeftAt ? { lastLeftAt: old.lastLeftAt } : {}),
      ...(joined && old.joined !== true ? { lastJoinedAt: date } : {}),
      ...(!joined && old.joined === true ? { lastLeftAt: date } : {}) });
    return old.everJoined === true;
  });
  if (!joined) throw membershipFailure(previous);
  return { joined: true, required: true, groupUrl: GROUP_URL };
}
export async function requireMembership(backend, identity, options = {}) {
  if (!membershipEnabled(options.env)) return { joined: true, required: false };
  if (identity.telegram_verified !== true || identity.uid !== 'tg-' + identity.telegram_id) {
    const admin = await backend.db.doc('gcwAdmins/' + identity.uid).get();
    if (admin.data()?.enabled === true) return { joined: true, required: false };
    throw membershipFailure();
  }
  return checkMembership(backend, identity.telegram_id, options);
}
export function membershipResponse(error) {
  return { error: error.message, code: error.code, ...(error.groupUrl ? { groupUrl: error.groupUrl, previouslyJoined: error.previouslyJoined } : {}) };
}
