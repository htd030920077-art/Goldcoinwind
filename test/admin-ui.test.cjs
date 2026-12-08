const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const tick = () => new Promise(resolve => setTimeout(resolve, 10));

test('admin finds a Telegram user by numeric ID, credits only after acknowledgement, and checks shared connection', async () => {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'adminandanh.html'), 'utf8'), {
    url: 'https://goldcoinwind-telegram.vercel.app/adminandanh.html#credits', runScripts: 'outside-only'
  });
  const w = dom.window, errors = [], calls = [];
  w.addEventListener('error', event => errors.push(event.error?.message || event.message));
  w.structuredClone = structuredClone;
  w.AbortController = AbortController;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; };
  w.fetch = async () => ({ ok: true, json: async () => ({ firebase: 'ready' }) });
  let copied;
  Object.defineProperty(w.navigator, 'clipboard', { value: { writeText: async value => copied = value } });
  const member = { id: 'tg-12345', uid: 'tg-12345', name: 'Đức', email: '', phone: '',
    balance: 2000000, held: 1000000, deposited: 0, withdrawn: 0, revision: 5, code: 'GCWtg-12345' };

  for (const node of w.document.querySelectorAll('script')) {
    if (node.src) { w.eval(fs.readFileSync(path.join(root, new URL(node.src).pathname.split('/').pop()), 'utf8')); continue; }
    if (node.dataset.source === 'spark-client.js') continue;
    if (node.dataset.source === 'spark-admin.js') {
      w.GWSpark = { ready: true, isAdmin: true, user: { uid: 'admin', email: 'admin@example.test' },
        players: [member], audit: [], codes: [], orders: [], contracts: [], paymentRequests: [],
        control: { mode: 'open' }, publicRevision: 1, payments: w.GWSparkPayments.DEFAULT,
        settings: () => structuredClone(w.GW_INITIAL),
        async lookup(uid) { calls.push({ type: 'lookup', uid }); assert.equal(uid, member.id); return member; },
        async clearCodes(){calls.push({type:'clearCodes'});return 305;},
        async adminCredit(uid, input, revision, operation) { calls.push({ type: 'credit', uid, input, revision, operation }); }
      };
    }
    w.eval(node.textContent);
  }
  const click = selector => { const element = w.document.querySelector(selector); assert.ok(element, selector); element.click(); };
  const form = w.document.querySelector('[data-form=credit-lookup]');
  form.elements.uid.value = '12345';
  form.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  const credit = w.document.querySelector('[data-form=admin-credit]');
  assert.ok(credit);
  assert.match(w.document.querySelector('#editor').textContent, /Telegram ID: 12345/);
  assert.match(w.document.querySelector('#editor').textContent, /không tăng tổng nạp/);
  assert.ok(!w.document.querySelector('#editor').textContent.includes('Nạp tiền thành công'));
  credit.elements.amount.value = '1.25'; credit.elements.reason.value = 'Hỗ trợ thành viên';
  credit.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick(); assert.equal(calls.filter(row => row.type === 'credit').length, 0);
  credit.elements.ack.checked = true;
  credit.dispatchEvent(new w.Event('submit', { bubbles: true, cancelable: true }));
  await tick();
  const call = calls.find(row => row.type === 'credit');
  assert.equal(call.uid, member.id); assert.equal(call.input.amount, '1.25'); assert.equal(call.revision, 5);
  assert.match(call.operation, /^CREDIT-/);
  assert.match(w.document.querySelector('#toast').textContent, /Đã cộng tiền/);
  click('#navigation [data-id=players]');
  assert.match(w.document.querySelector('#main').textContent, /Telegram · ID 12345/);
  assert.equal(w.document.querySelector('[data-action=password]'), null);
  click('[data-action=copy-member-ref]'); await tick();
  assert.equal(copied, 'https://t.me/GoldCoinWin_bot?startapp=ref_GCWtg-12345');
  click('#navigation [data-id=telegram]'); click('[data-action=check-telegram]'); await tick();
  assert.match(w.document.querySelector('#main').textContent, /Telegram và Firebase đang sẵn sàng/);
  click('#navigation [data-id=codes]');click('[data-action=clear-codes]');
  assert.equal(calls.filter(row=>row.type==='clearCodes').length,0);
  const clear=w.document.querySelector('[data-form=clear-codes]');assert.ok(clear);clear.elements.confirmation.value='không';
  clear.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(calls.filter(row=>row.type==='clearCodes').length,0);
  clear.elements.confirmation.value='XÓA TẤT CẢ';clear.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(calls.filter(row=>row.type==='clearCodes').length,1);
  assert.deepEqual(errors, []);
  w.close();
});
