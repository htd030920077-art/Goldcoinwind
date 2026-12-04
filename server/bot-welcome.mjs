import { createHmac, timingSafeEqual } from 'node:crypto';
export const APP_URL = 'https://goldcoinwind-telegram.vercel.app/index.html';
export const WEBHOOK_URL = 'https://goldcoinwind-telegram.vercel.app/api/telegram-webhook';
export const BOT_USERNAME = 'GoldCoinWin_bot';
export const DESCRIPTION = 'Welcome to GoldCoinWind ✨\nYour member hub, right inside Telegram.\n\n🎮 Explore available plans and their terms\n👥 Invite friends and track your team\n🎁 Redeem giftcodes\n💼 View your wallet and request history\n\nTap Start, then Open game to begin. Deposits and plan purchases are optional; review the terms before proceeding.';
export const SHORT_DESCRIPTION = 'GoldCoinWind ✨ Open the Mini App, explore plans, invite friends and redeem giftcodes.';
export function webhookSecret(token) { return createHmac('sha256', token).update('goldcoinwind/telegram-webhook/v1').digest('hex'); }
export function validWebhookSecret(value, token) {
  if (!token || !/^[a-f0-9]{64}$/.test(value || '')) return false;
  return timingSafeEqual(Buffer.from(value), Buffer.from(webhookSecret(token)));
}
const html = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function welcomeReply(update, now = Date.now()) {
  const m = update?.message;
  if (!Number.isSafeInteger(update?.update_id) || !m || m.chat?.type !== 'private' || !Number.isSafeInteger(m.chat.id) || m.chat.id <= 0 || m.from?.is_bot || m.from?.id !== m.chat.id || !Number.isFinite(m.date) || Math.abs(now / 1000 - m.date) > 900) return null;
  const command = typeof m.text === 'string' && m.text.match(/^\/(start|help|open)(?:@GoldCoinWin_bot)?(?:\s+([A-Za-z0-9_-]{1,64}))?\s*$/i);
  if (!command) return null;
  const ref = command[1].toLowerCase() === 'start' && /^ref_GCW[A-Za-z0-9_-]+$/.test(command[2] || '') ? command[2] : '';
  const open = ref ? { url: `https://t.me/${BOT_USERNAME}?startapp=${encodeURIComponent(ref)}` } : { web_app: { url: APP_URL } };
  return { method: 'sendMessage', chat_id: m.chat.id, parse_mode: 'HTML',
    text: `✨ <b>GOLDCOINWIND</b>\n<i>Your member hub in Telegram</i>\n\nWelcome, <b>${html(String(m.from.first_name || 'friend').slice(0,80))}</b>! 👋\n\n🎮 <b>Explore</b>\nBrowse available plans and read their payment schedules.\n\n👥 <b>Grow your team</b>\nFind your invitation link and track referral progress.\n\n🎁 <b>Collect rewards</b>\nRedeem giftcodes from your account page.\n\n💼 <b>Stay in control</b>\nView your wallet, deposits and request history.\n\n<blockquote>Tap <b>Open game</b> below to begin. Your account is created when you open the Mini App.${ref ? ' Your invitation link is preserved.' : ''}</blockquote>\n\n<i>Deposits and purchases are optional. Review each plan’s terms before paying. Never share your password or wallet recovery phrase.</i>`,
    link_preview_options: { is_disabled: true },
    reply_markup: { inline_keyboard: [[{text:'🎮 Open game',...open}],[{text:'🌐 Website',url:'https://goldcoinwind.xyz/'},{text:'💬 Community',url:'https://t.me/goldcoinwind'}]] } };
}
export async function telegramCall(token, method, payload, fetcher = fetch) {
  const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload), signal:AbortSignal.timeout(12000) });
  const data = await response.json();
  if (!response.ok || !data.ok) { const e = Error('Telegram request failed'); e.code = `TELEGRAM_${Number(data.error_code) || response.status}`; throw e; }
  return data.result;
}
export async function configureBot(token, action, fetcher = fetch) {
  const call = (method,payload={}) => telegramCall(token,method,payload,fetcher);
  const me = await call('getMe');
  if (me.username?.toLowerCase() !== BOT_USERNAME.toLowerCase()) throw Object.assign(Error('Wrong bot'),{code:'WRONG_BOT'});
  const previous = await call('getWebhookInfo');
  if (action === 'status') return { active:previous.url===WEBHOOK_URL, pending:previous.pending_update_count||0, deliveryError:!!previous.last_error_date, username:me.username };
  if (previous.url && previous.url !== WEBHOOK_URL) throw Object.assign(Error('Another webhook is active'),{code:'WEBHOOK_CONFLICT'});
  await call('setMyDescription',{description:DESCRIPTION});
  await call('setMyShortDescription',{short_description:SHORT_DESCRIPTION});
  await call('setMyCommands',{commands:[{command:'start',description:'Welcome and open GoldCoinWind'},{command:'help',description:'How to use the Mini App'},{command:'open',description:'Open GoldCoinWind'}]});
  await call('setChatMenuButton',{menu_button:{type:'web_app',text:'🎮 Open game',web_app:{url:APP_URL}}});
  await call('setWebhook',{url:WEBHOOK_URL,secret_token:webhookSecret(token),allowed_updates:['message'],drop_pending_updates:false,max_connections:10});
  const status = await call('getWebhookInfo');
  return { active:status.url===WEBHOOK_URL,pending:status.pending_update_count||0,username:me.username };
}
