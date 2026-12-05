(function () {
  'use strict';
  const config = window.GW_TELEGRAM_CONFIG;
  const app = window.Telegram?.WebApp;
  let pending, checking;
  const bridge = window.GWTelegram = {
    app, status: 'idle', error: '', account: null,
    inside: !!app?.initData,
    link(code = '') {
      const url = new URL('https://t.me/' + config.botUsername);
      if (code && (!/^GCW[A-Za-z0-9_-]{1,57}$/.test(code) || ('ref_' + code).length > 64))
        throw Error('Mã giới thiệu quá dài hoặc không hợp lệ.');
      url.searchParams.set('startapp', code ? 'ref_' + code : '');
      return url.href;
    },
    open(url) { if (bridge.inside) app.openTelegramLink(url); else location.assign(url); },
    share(code) {
      bridge.open('https://t.me/share/url?url=' + encodeURIComponent(bridge.link(code))
        + '&text=' + encodeURIComponent('Tham gia GoldCoinWind cùng tôi trên Telegram!'));
    },
    membershipError(data) {
      if(data?.code !== 'GROUP_MEMBERSHIP_REQUIRED') return;
      bridge.status='membership-required';bridge.error=data.error;bridge.previouslyJoined=data.previouslyJoined===true;changed();
    },
    recheck() {
      if(checking)return checking;
      if(!bridge.account)return window.GWSpark.telegramLogin();
      checking=(async()=>{
        bridge.status='checking-membership';bridge.error='';changed();
        try{
          const endpoint=new URL(config.authEndpoint||'/api/telegram-auth',location.origin);endpoint.pathname='/api/telegram-membership';endpoint.search='';endpoint.hash='';
          const token=await window.GWSpark.backendToken();
          const response=await fetch(endpoint.href,{method:'POST',credentials:'omit',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({action:'check'}),signal:AbortSignal.timeout(20000)});
          const data=await response.json();if(!response.ok){bridge.membershipError(data);throw Error(data.error||'Không thể kiểm tra thành viên nhóm.');}
          if(data.joined!==true)throw Error('Chưa xác nhận tham gia nhóm.');
          bridge.status='ready';bridge.previouslyJoined=false;changed();
        }catch(error){if(bridge.status!=='membership-required')bridge.status='error';bridge.error=error.name==='AbortError'?'Kiểm tra quá lâu. Hãy thử lại.':error.message;changed();throw error;}
        finally{checking=null;}
      })();return checking;
    },
    authenticate(signIn) {
      if (pending) return pending;
      pending = (async () => {
        bridge.status = 'loading'; bridge.error = ''; changed();
        try {
          if (!bridge.inside) throw Error('Hãy mở ứng dụng bằng nút bên dưới trong Telegram.');
          const endpoint = new URL(config.authEndpoint || '/api/telegram-auth', location.origin);
          if (endpoint.protocol !== 'https:') throw Error('Máy chủ đăng nhập cần sử dụng HTTPS.');
          const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 20000);
          let response;
          try {
            response = await fetch(endpoint.href, { method: 'POST', credentials: 'omit',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ initData: app.initData }), signal: controller.signal });
          } finally { clearTimeout(timer); }
          let data;
          try { data = await response.json(); } catch {
            if (response.status >= 500) throw Error('Máy chủ đăng nhập gặp lỗi HTTP ' + response.status + '. Bạn vẫn có thể xem danh sách gói. Vui lòng thử đăng nhập lại sau.');
            throw Error('Không đọc được phản hồi đăng nhập (HTTP ' + response.status + ').');
          }
          if (!response.ok) { bridge.membershipError(data); throw Error(data.error || 'Không thể đăng nhập Telegram.'); }
          if (typeof data.token !== 'string' || typeof data.telegramId !== 'string')
            throw Error('Máy chủ trả về dữ liệu không hợp lệ.');
          await signIn(data.token);
          bridge.account = { id: data.telegramId, name: data.name, username: data.username };
          bridge.status = 'ready'; changed();
        } catch (error) {
          if(bridge.status !== 'membership-required') bridge.status = 'error';
          bridge.error = error.name === 'AbortError' ? 'Kết nối quá lâu. Hãy thử lại.' : error.message;
          changed(); throw error;
        } finally { pending = null; }
      })();
      return pending;
    }
  };
  function changed() { window.dispatchEvent(new Event('gw-data-changed')); }
  if (bridge.inside) {
    app.ready(); app.expand();
    const resume=()=>{if(bridge.account&&!document.hidden)bridge.recheck().catch(()=>{});};
    app.onEvent('activated',resume);
    window.addEventListener('pageshow',event=>{if(event.persisted)resume();});
    document.addEventListener('visibilitychange',()=>{if(!document.hidden)resume();});
    function layout() {
      document.documentElement.style.setProperty('--gcw-tg-safe-bottom',
        Math.max(app.safeAreaInset?.bottom || 0, app.contentSafeAreaInset?.bottom || 0) + 'px');
      document.documentElement.style.setProperty('--gcw-tg-safe-top',
        Math.max(app.safeAreaInset?.top || 0, app.contentSafeAreaInset?.top || 0) + 'px');
    }
    layout(); app.onEvent('safeAreaChanged', layout); app.onEvent('contentSafeAreaChanged', layout);
    app.BackButton.onClick(() => window.dispatchEvent(new Event('gw-telegram-back')));
  }
})();
