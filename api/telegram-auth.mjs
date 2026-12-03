import { services } from '../server/firebase.mjs';
import { PublicError, telegramLogin } from '../server/telegram.mjs';

export default async function handler(req, res) {
  const origin = req.headers.origin;
  const allowed = (process.env.ALLOWED_ORIGINS || 'https://goldcoinwind.xyz').split(',').map(s => s.trim());
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (origin && !allowed.includes(origin)) return res.status(403).json({ error: 'Nguồn truy cập không được phép.' });
  if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') { res.setHeader('Allow', 'POST, OPTIONS'); return res.status(405).json({ error: 'Chỉ chấp nhận POST.' }); }
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || ''))
    return res.status(415).json({ error: 'Cần dữ liệu JSON.' });
  if (!process.env.TELEGRAM_BOT_TOKEN)
    return res.status(503).json({ error: 'Đăng nhập Telegram chưa được cấu hình trên máy chủ.' });
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    if (!body || typeof body.initData !== 'string') throw new PublicError(400, 'Thiếu dữ liệu Telegram.');
    const result = await telegramLogin({ ...services(), botToken: process.env.TELEGRAM_BOT_TOKEN, initData: body.initData });
    return res.status(200).json(result);
  } catch (error) {
    // Do not log initData, tokens, credentials, or full request bodies.
    if (!(error instanceof PublicError)) console.error('Telegram auth failed:', error.code || error.name);
    return res.status(error.status || 503).json({ error: error instanceof PublicError ? error.message : 'Không thể đăng nhập lúc này. Hãy thử lại.' });
  }
}
