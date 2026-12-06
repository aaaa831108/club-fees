// 驗收腳本：node acceptance.test.js
// 不需安裝任何套件。用假的瀏覽器環境載入 index.html 裡的程式，逐項驗收。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

function makeStorage(init) {
  const data = Object.assign({}, init);
  return {
    data,
    getItem: k => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

// 每題執行時記下開過的頁面和算過的數字，跑完照著印出來
let opened = [];
let traces = [];

const strip = h => h.replace(/<\/div>/g, '\n').replace(/<[^>]+>/g, '')
  .split('\n').map(s => s.trim()).filter(Boolean);

function describeInput(s) {
  const g = k => (s[k] === undefined || s[k] === '' ? 0 : s[k]);
  return '輸入：場地費 ' + g('court') + '、出席 ' + g('total') + '（新人 ' + g('newbies') +
    '）、老社員半場 ' + g('vetHalf') + '、新人半場 ' + g('newHalf') +
    '、球 ' + g('balls') + ' 顆 × ' + (s.price === undefined ? '（預設）' : s.price) + ' 元';
}

function describeResult(r) {
  if (r.error) return ['結果：' + (r.error === 'empty' ? '（沒填出席人數）' : '錯誤「' + r.error + '」')];
  const n = x => Math.round(x * 100) / 100;
  const out = [
    '場地費每份 ' + n(r.courtShare) + '（共 ' + n(r.courtShares) + ' 份）；球錢每份 ' + n(r.ballShare) + '（共 ' + n(r.ballShares) + ' 份）',
  ];
  const pays = [];
  if (r.vetFull > 0) pays.push('老社員全場 ' + r.vetPay + '×' + r.vetFull);
  if (r.vetHalf > 0) pays.push('老社員半場 ' + r.vetHalfPay + '×' + r.vetHalf);
  if (r.newFull > 0) pays.push('新人全場 ' + r.newPay + '×' + r.newFull);
  if (r.newHalf > 0) pays.push('新人半場 ' + r.newHalfPay + '×' + r.newHalf);
  out.push('每人應付：' + pays.join('、'));
  out.push('收到 ' + r.collected + '，總費用 ' + n(r.grand) + '，進位多收 ' + r.diff);
  return out;
}

// 開啟一個「頁面」：可傳入既有的 storage，模擬關掉再打開
function openPage(storage = makeStorage(), opts = {}) {
  const els = {};
  const copied = [];
  const document = {
    getElementById: id => els[id] || (els[id] = {
      id, value: '', innerHTML: '', textContent: '',
      classList: { add() {}, remove() {} },
    }),
  };
  const ctx = vm.createContext({
    document, localStorage: storage, console,
    location: { search: opts.debug ? '?debug=1' : '' },
    navigator: { clipboard: { writeText: async t => { copied.push(t); } } },
    setTimeout: () => 0,
    confirm: () => (opts.confirm === undefined ? true : opts.confirm),
    prompt: () => null,
  });
  vm.runInContext(script, ctx);
  const page = {
    els, ctx, storage, copied,
    calc: s => {
      const r = vm.runInContext('calc(' + JSON.stringify(s) + ')', ctx);
      traces.push({ s, r });
      return r;
    },
    fill(values) {
      for (const [id, v] of Object.entries(values)) { els[id].value = String(v); els[id].oninput(); }
    },
    click: id => els[id].onclick(),
    result: () => els.result.innerHTML,
    history: () => els.history.innerHTML,
  };
  opened.push(page);
  return page;
}

const BASE = { court: '1600', total: '10', newbies: '2', balls: '6', price: '50' };

const tests = [];
const test = (name, fn) => tests.push([name, fn]);

// ---------- 規則：老社員／新人 ----------
test('你的範例：出席10、新人2、場地費1600、球6顆×50 → 老社員230、新人30', () => {
  const r = openPage().calc(BASE);
  assert.strictEqual(r.error, null);
  assert.strictEqual(r.vetPay, 230);
  assert.strictEqual(r.newPay, 30);
  assert.strictEqual(r.collected, 1900);
});

test('球單價預設是 55 元', () => {
  assert.strictEqual(openPage().els.price.value, '55');
});

test('球單價 55：同樣範例 → 老社員233、新人33', () => {
  const r = openPage().calc(Object.assign({}, BASE, { price: '55' }));
  assert.strictEqual(r.vetPay, 233);
  assert.strictEqual(r.newPay, 33);
  assert.strictEqual(r.grand, 1930);
});

test('新人不分場地費：場地費怎麼變，新人金額都不變', () => {
  const p = openPage();
  const a = p.calc(Object.assign({}, BASE, { court: '0' }));
  const b = p.calc(Object.assign({}, BASE, { court: '5000' }));
  assert.strictEqual(a.newPay, b.newPay);
});

test('沒有新人：全部人分場地費和球錢', () => {
  const r = openPage().calc({ court: '1000', total: '5', newbies: '0', balls: '5', price: '50' });
  assert.strictEqual(r.vetPay, 250); // 200 + 50
  assert.strictEqual(r.newPay, 50);
});

test('除不盡：每人無條件進位，並算出多收的差額', () => {
  const r = openPage().calc({ court: '1000', total: '5', newbies: '2', balls: '0', price: '55' });
  assert.strictEqual(r.vetPay, 334); // 1000/3
  assert.strictEqual(r.collected, 1002);
  assert.strictEqual(r.diff, 2);
});

test('只出席 1 人也能算', () => {
  const r = openPage().calc({ court: '300', total: '1', newbies: '0', balls: '2', price: '50' });
  assert.strictEqual(r.vetPay, 400);
});

// ---------- 規則：按份數（半場） ----------
test('沒有半場時，結果和不分半場完全一樣', () => {
  const p = openPage();
  const a = p.calc(BASE);
  const b = p.calc(Object.assign({}, BASE, { vetHalf: '0', newHalf: '0' }));
  assert.strictEqual(a.vetPay, b.vetPay);
  assert.strictEqual(a.newPay, b.newPay);
});

test('半場：老社員半場2位、新人半場1位（單價55）→ 268 / 134 / 39 / 20', () => {
  const r = openPage().calc(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  assert.strictEqual(r.error, null);
  assert.strictEqual(r.vetPay, 268);
  assert.strictEqual(r.vetHalfPay, 134);
  assert.strictEqual(r.newPay, 39);
  assert.strictEqual(r.newHalfPay, 20);
  assert.strictEqual(r.collected, 1935);
  assert.strictEqual(r.diff, 5);
});

test('結果是一張表：老社員、新人各一列，全場、打半場各一欄，每格寫每人多少（268 / 134 / 39 / 20）', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  const h = p.result();
  assert.ok(h.includes('<table'), '要有表格');
  assert.deepStrictEqual((h.match(/<th>[^<]*<\/th>/g) || []).map(x => x.replace(/<[^>]+>/g, '')), ['', '全場', '打半場', '老社員', '新人']);
  const amt = (who, kind) => {
    const m = h.match(new RegExp('<td data-who="' + who + '" data-kind="' + kind + '"><div class="amt">NT\\$ ([\\d,]+)</div>'));
    assert.ok(m, who + '/' + kind + ' 那格沒有金額');
    return Number(m[1].replace(/,/g, ''));
  };
  assert.deepStrictEqual([amt('vet', 'full'), amt('vet', 'half'), amt('new', 'full'), amt('new', 'half')], [268, 134, 39, 20]);
});

test('表格：沒有人的那一格寫「—」，不寫金額', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '50' }));
  const h = p.result();
  assert.ok(h.includes('<td data-who="vet" data-kind="half"><div class="none">—</div></td>'));
  assert.ok(h.includes('<td data-who="new" data-kind="half"><div class="none">—</div></td>'));
});

test('半場的人付全場的一半（先進位前的份數比例正確）', () => {
  // 老社員 4 位（1 位半場）、無新人、無球：場地費 900 → 3.5 份，每份約 257.14
  const r = openPage().calc({ court: '900', total: '4', newbies: '0', vetHalf: '1', balls: '0', price: '55' });
  assert.strictEqual(r.vetPay, 258);     // ceil(257.14)
  assert.strictEqual(r.vetHalfPay, 129); // ceil(128.57)
});

test('新人打半場：只付半份球錢，不付場地費', () => {
  // 2 位新人、1 位半場、場地費 0、球 330 → 1.5 份，每份 220
  const r = openPage().calc({ court: '', total: '2', newbies: '2', newHalf: '1', balls: '6', price: '55' });
  assert.strictEqual(r.newPay, 220);
  assert.strictEqual(r.newHalfPay, 110);
  assert.strictEqual(r.collected, 330);
});

// ---------- 防呆 ----------
test('沒填出席人數 → 提示先填', () => {
  assert.strictEqual(openPage().calc({}).error, 'empty');
});

test('新人人數大於出席人數 → 錯誤', () => {
  assert.ok(openPage().calc({ court: '100', total: '2', newbies: '3' }).error.includes('新人'));
});

test('老社員半場人數超過老社員人數 → 錯誤', () => {
  assert.ok(openPage().calc(Object.assign({}, BASE, { vetHalf: '9' })).error.includes('老社員'));
});

test('新人半場人數超過新人人數 → 錯誤', () => {
  assert.ok(openPage().calc(Object.assign({}, BASE, { newHalf: '3' })).error.includes('新人'));
});

test('全部是新人但有場地費 → 提示沒人分攤，不算錢', () => {
  const r = openPage().calc({ court: '1000', total: '3', newbies: '3', balls: '3', price: '50' });
  assert.ok(r.error.includes('場地費'));
});

test('全部是新人且沒有場地費 → 可以算（只分球錢）', () => {
  const r = openPage().calc({ court: '', total: '3', newbies: '3', balls: '3', price: '50' });
  assert.strictEqual(r.error, null);
  assert.strictEqual(r.newPay, 50);
});

// ---------- 畫面操作 ----------
test('在欄位輸入數字，畫面即時顯示老社員與新人金額', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '50' }));
  assert.ok(p.result().includes('NT$ 230'));
  assert.ok(p.result().includes('NT$ 30'));
});

test('有半場時，畫面分四種身分列出', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  const cells = p.result().match(/<td data-who="\w+" data-kind="\w+">/g);
  assert.deepStrictEqual(cells, ['<td data-who="vet" data-kind="full">', '<td data-who="vet" data-kind="half">', '<td data-who="new" data-kind="full">', '<td data-who="new" data-kind="half">']);
});

test('輸入的數字關掉再打開還在', () => {
  const p = openPage();
  p.fill({ court: '1234', total: '8', vetHalf: '1' });
  const q = openPage(p.storage);
  assert.strictEqual(q.els.court.value, '1234');
  assert.strictEqual(q.els.total.value, '8');
  assert.strictEqual(q.els.vetHalf.value, '1');
});

test('清空這週：數字和半場清掉，球單價保留，歷史紀錄不動', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '60', vetHalf: '1' }));
  p.click('record');
  p.click('reset');
  for (const id of ['court', 'total', 'newbies', 'vetHalf', 'newHalf', 'balls']) assert.strictEqual(p.els[id].value, '', id);
  assert.strictEqual(p.els.price.value, '60');
  assert.ok(p.history().includes('class="hist"'));
});

test('複製文字：含總費用、人數與每種身分的金額', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  p.click('copy');
  assert.strictEqual(p.copied.length, 1);
  const t = p.copied[0];
  assert.ok(t.includes('場地費 1600 元，球 330 元，出席 10 人'));
  assert.ok(t.includes('老社員全場（6 位）每人：268 元'));
  assert.ok(t.includes('老社員半場（2 位）每人：134 元'));
  assert.ok(t.includes('新人全場（1 位）每人：39 元'));
  assert.ok(t.includes('新人半場（1 位）每人：20 元'));
});

test('資料有錯時不複製', () => {
  const p = openPage();
  p.click('copy');
  assert.strictEqual(p.copied.length, 0);
});

// ---------- 歷史紀錄 ----------
test('按「計算並存入紀錄」：加一筆今天日期＋老社員／新人金額', () => {
  const p = openPage();
  p.fill(BASE);
  p.click('record');
  const d = new Date(), z = n => String(n).padStart(2, '0');
  const today = d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate());
  assert.ok(p.history().includes(today));
  assert.ok(p.history().includes('<b>230</b>'));
  assert.ok(p.history().includes('<b>30</b>'));
});

test('新的排最上面', () => {
  const p = openPage();
  p.fill(BASE); p.click('record');                      // 230 / 30
  p.fill({ court: '800' }); p.click('record');          // 之後這筆較新
  const first = p.history().split('class="hist"')[1];
  const second = p.history().split('class="hist"')[2];
  assert.ok(first.includes('<b>130</b>'), first);        // 800/8 + 30
  assert.ok(second.includes('<b>230</b>'), second);
});

test('關掉網頁再打開，紀錄還在', () => {
  const p = openPage();
  p.fill(BASE); p.click('record'); p.click('record');
  const q = openPage(p.storage);
  assert.strictEqual(q.history().split('class="hist"').length - 1, 2);
});

test('有半場時，紀錄也記下半場金額', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  p.click('record');
  assert.ok(p.history().includes('半場 <b>134</b>'));
  assert.ok(p.history().includes('半場 <b>20</b>'));
});

test('舊格式的紀錄（沒有半場欄位）仍可正常顯示', () => {
  const st = makeStorage({ 'badminton-fees-history-v1': JSON.stringify([{ date: '2026-12-01', vetPay: 233, newPay: 33 }]) });
  const p = openPage(st);
  assert.ok(p.history().includes('2026-12-01'));
  assert.ok(!p.history().includes('半場'));
});

test('資料有錯時不會存入紀錄', () => {
  const p = openPage();
  p.click('record');
  assert.ok(p.history().includes('還沒有紀錄'));
  assert.strictEqual(p.storage.getItem('badminton-fees-history-v1'), null);
});

test('「清除紀錄」：確認後清空，關掉再打開也是空的', () => {
  const p = openPage();
  p.fill(BASE); p.click('record');
  p.click('clearHistory');
  assert.ok(p.history().includes('還沒有紀錄'));
  assert.ok(openPage(p.storage).history().includes('還沒有紀錄'));
});

test('「清除紀錄」：按取消則不清除', () => {
  const st = makeStorage();
  const p = openPage(st);
  p.fill(BASE); p.click('record');
  const q = openPage(st, { confirm: false });
  q.click('clearHistory');
  assert.ok(q.history().includes('class="hist"'));
});

// ---------- 「怎麼算的」說明 ----------
test('網址加 ?debug=1 時，結果下面有「怎麼算的」：場地費 ÷ 份數、球錢 ÷ 份數（無半場）', () => {
  const p = openPage(makeStorage(), { debug: true });
  p.fill(BASE);
  const t = strip(p.result()).join('\n');
  assert.ok(t.includes('怎麼算的'), t);
  assert.ok(t.includes('場地費 1600 ÷ 8 份（只有老社員分）＝ 200 元／份'), t);
  assert.ok(t.includes('球錢 300 ÷ 10 份（所有出席者分）＝ 30 元／份'), t);
  assert.ok(t.includes('老社員（全場）每人 1 份：1 份場地 200 ＋ 1 份球 30 ＝ 230 → 進位 230 元'), t);
  assert.ok(t.includes('新人（全場）每人 1 份：1 份球 30 ＝ 30 → 進位 30 元'), t);
});

test('?debug=1：「怎麼算的」有半場：份數 7 與 8.5，各身分幾份', () => {
  const p = openPage(makeStorage(), { debug: true });
  p.fill(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  const t = strip(p.result()).join('\n');
  assert.ok(t.includes('場地費 1600 ÷ 7 份（只有老社員分）＝ 228.57 元／份'), t);
  assert.ok(t.includes('球錢 330 ÷ 8.5 份（所有出席者分）＝ 38.82 元／份'), t);
  assert.ok(t.includes('老社員（半場）每人 0.5 份：0.5 份場地 114.29 ＋ 0.5 份球 19.41 ＝ 133.7 → 進位 134 元'), t);
  assert.ok(t.includes('新人（半場）每人 0.5 份：0.5 份球 19.41 ＝ 19.41 → 進位 20 元'), t);
});

test('「怎麼算的」的份數和金額，與每人應付一致', () => {
  const p = openPage();
  const s = Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' });
  const r = p.calc(s);
  assert.strictEqual(r.courtShares, 6 + 0.5 * 2);
  assert.strictEqual(r.ballShares, 10 - 3 + 0.5 * 3);
  assert.ok(Math.abs(r.courtShare * r.courtShares - 1600) < 1e-9);
  assert.ok(Math.abs(r.ballShare * r.ballShares - 330) < 1e-9);
});

test('?debug=1：沒有老社員時，「怎麼算的」說明場地費不分攤', () => {
  const p = openPage(makeStorage(), { debug: true });
  p.fill({ court: '', total: '3', newbies: '3', balls: '3', price: '50' });
  assert.ok(strip(p.result()).join('\n').includes('場地費：沒有老社員，不分攤'));
});

test('資料有錯時，連 debug 模式也不顯示「怎麼算的」', () => {
  const p = openPage(makeStorage(), { debug: true });
  p.fill({ court: '100', total: '2', newbies: '3' });
  assert.ok(!p.result().includes('怎麼算的'));
});

test('社員平常的網址（沒加 ?debug=1）：完全看不到「怎麼算的」與算式', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  const t = strip(p.result()).join('\n');
  assert.ok(t.includes('老社員') && t.includes('NT$ 268'), '應付金額要有');
  for (const w of ['怎麼算的', '元／份', '份場地', '÷', '進位 ']) assert.ok(!t.includes(w), '不該出現：' + w);
  assert.ok(!/份球 \d/.test(t), '不該出現算式「N 份球 金額」');
  assert.ok(!p.result().includes('class="how"'));
});

test('社員平常的網址：複製文字也不含算式', () => {
  const p = openPage();
  p.fill(Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' }));
  p.click('copy');
  assert.ok(!/÷|元／份|怎麼算的/.test(p.copied[0]));
});

test('debug 只影響畫面：兩種網址算出的每人應付相同', () => {
  const s = Object.assign({}, BASE, { price: '55', vetHalf: '2', newHalf: '1' });
  const a = openPage().calc(s), b = openPage(makeStorage(), { debug: true }).calc(s);
  for (const k of ['vetPay', 'vetHalfPay', 'newPay', 'newHalfPay', 'collected']) assert.strictEqual(a[k], b[k], k);
});

// ---------- 單一檔案、不連網 ----------
test('index.html 是單一檔案，沒有外部連結的程式或樣式', () => {
  assert.ok(!/<script[^>]+src=/i.test(html));
  assert.ok(!/<link[^>]+href=["']?https?:/i.test(html));
  assert.ok(!/fetch\(|XMLHttpRequest/.test(html));
});

test('資料只存在瀏覽器 localStorage，不上傳', () => {
  assert.ok(html.includes('localStorage'));
});

// ---------- 執行 ----------
let failed = 0;
const failedNames = [];
const pad = '        ';
tests.forEach(([name, fn], i) => {
  opened = []; traces = [];
  let err = null;
  try { fn(); } catch (e) { err = e; }
  if (err) { failed++; failedNames.push(name); }
  console.log('\n' + (err ? '✗' : '✓') + ' [' + (i + 1) + '/' + tests.length + '] ' + name);

  // 這題算過哪些數字
  traces.forEach(t => {
    console.log(pad + describeInput(t.s));
    describeResult(t.r).forEach(l => console.log(pad + '  ' + l));
  });
  // 這題最後畫面上看到的內容
  opened.forEach((p, k) => {
    const label = opened.length > 1 ? '畫面 ' + (k + 1) : '畫面';
    const res = strip(p.result()), his = strip(p.history());
    if (res.length) { console.log(pad + label + '（每人應付）：'); res.forEach(l => console.log(pad + '  ' + l)); }
    if (his.length && !his[0].includes('還沒有紀錄')) { console.log(pad + label + '（歷史紀錄）：'); his.forEach(l => console.log(pad + '  ' + l)); }
    p.copied.forEach(t => { console.log(pad + label + '（複製的文字）：'); t.split('\n').forEach(l => console.log(pad + '  ' + l)); });
  });
  if (err) {
    console.log(pad + '>>> 哪裡不對：');
    String(err.message || err).split('\n').filter(Boolean).forEach(l => console.log(pad + '    ' + l));
  }
});

console.log('\n' + '='.repeat(40));
console.log((tests.length - failed) + ' / ' + tests.length + ' 通過');
if (failed) { console.log('失敗的題目：'); failedNames.forEach(n => console.log('  - ' + n)); }
process.exit(failed ? 1 : 0);
