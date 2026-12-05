import { membershipResponse } from '../server/membership.mjs';
import { PublicError, telegramLogin, validateInitData } from '../server/telegram.mjs';

const VERSION = 'telegram-auth-3';
const required = ['TELEGRAM_BOT_TOKEN', 'FIREBASE_SERVICE_ACCOUNT_JSON'];

// Use the Web Standard handler supported by Vercel, without Node response helpers.
export default {
  async fetch(request) {
    const origin = request.headers.get('origin');
    const allowed = (process.env.ALLOWED_ORIGINS || 'https://goldcoinwind.xyz,https://goldcoinwind-telegram.vercel.app')
      .split(',').map(s => s.trim()).filter(Boolean);
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin',
      'X-Content-Type-Options': 'nosniff',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type' };
    const json = (body, status = 200) => Response.json(body, { status, headers });
    try {
      if (origin && !allowed.includes(origin)) return json({ error: 'Địa chỉ web chưa được cho phép trong ALLOWED_ORIGINS.' }, 403);
      if (origin) headers['Access-Control-Allow-Origin'] = origin;
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
      if (request.method === 'GET') {
        const configured = required.every(key => !!process.env[key]);
        if (!configured) return json({ service: 'telegram-auth', version: VERSION, status: 'running', configured: false });
        // This readiness check does not read a user, write data, or mint a token.
        // It verifies the actual deployed module and parses the stored credential.
        try {
          const firebase = await import('../server/firebase.mjs');
          firebase.services();
          return json({ service: 'telegram-auth', version: VERSION, status: 'ready', configured: true, firebase: 'ready' });
        } catch (error) {
          const code = String(error.code || error.name || 'Error').slice(0, 80);
          console.error('Firebase readiness failed:', code);
          return json({ service: 'telegram-auth', version: VERSION, status: 'error', configured: true, firebase: 'unavailable', code }, 503);
        }
      }
      if (request.method !== 'POST') return json({ error: 'Chỉ chấp nhận POST.' }, 405);
      if (!/^application\/json(?:;|$)/i.test(request.headers.get('content-type') || ''))
        return json({ error: 'Cần dữ liệu JSON.' }, 415);
      const missing = required.filter(key => !process.env[key]);
      if (missing.length) return json({ error: 'Máy chủ thiếu cấu hình: ' + missing.join(', ') }, 503);
      if (Number(request.headers.get('content-length')) > 20000)
        return json({ error: 'Dữ liệu đăng nhập quá lớn.' }, 413);
      const raw = await request.text();
      if (Buffer.byteLength(raw) > 20000) return json({ error: 'Dữ liệu đăng nhập quá lớn.' }, 413);
      let body;
      try { body = JSON.parse(raw); } catch { return json({ error: 'Dữ liệu JSON không hợp lệ.' }, 400); }
      if (!body || typeof body.initData !== 'string') throw new PublicError(400, 'Thiếu dữ liệu Telegram.');
      // Reject unsigned data before loading Firebase or accessing the database.
      validateInitData(body.initData, process.env.TELEGRAM_BOT_TOKEN);
      let firebase;
      try { firebase = await import('../server/firebase.mjs'); }
      catch (error) {
        console.error('Telegram dependency failed:', error.code || error.name);
        return json({ error: 'Không nạp được dịch vụ Firebase trên máy chủ.', code: 'FIREBASE_RUNTIME_IMPORT_FAILED' }, 503);
      }
      let backend;
      try { backend = firebase.services(); }
      catch (error) {
        console.error('Firebase configuration failed:', error.code || error.name);
        return json({ error: 'Khóa Firebase trên máy chủ không hợp lệ. Kiểm tra FIREBASE_SERVICE_ACCOUNT_JSON và FIREBASE_PROJECT_ID.',
          code: 'FIREBASE_CONFIGURATION_INVALID' }, 503);
      }
      const result = await telegramLogin({ ...backend, botToken: process.env.TELEGRAM_BOT_TOKEN, initData: body.initData });
      return json(result);
    } catch (error) {
      if (error.code?.startsWith('GROUP_')) return json(membershipResponse(error),error.status);
      if (error instanceof PublicError) return json({ error: error.message }, error.status);
      // Never log request bodies, initData, environment values or private keys.
      console.error('Telegram auth failed:', error.code || error.name);
      return json({ error: 'Không thể kết nối Firebase để đăng nhập. Vui lòng thử lại.', code: 'FIREBASE_LOGIN_FAILED' }, 503);
    }
  }
};
