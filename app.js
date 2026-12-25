import * as E from './engine.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = E.fmt;

/* ---------- Хранение: свои процессы ---------- */
const LS = 'crash-test-processes-v1';
let procs = [], cur = null, db = null, dbPath = '', dl = null;
const ui = { view: 'crash', f: {}, ws: {}, tplOpen: false, confirm: false, tour: null };

function loadLocal() { try { const a = JSON.parse(localStorage.getItem(LS) || '[]'); return Array.isArray(a) ? a.map(E.normalize) : []; } catch { return []; } }
function saveLocal() { try { localStorage.setItem(LS, JSON.stringify(procs.filter(p => p.saved))); } catch { } }
const pending = new Map();
function persist(p) {
  p.saved = true; p.updated = Date.now();
  if (!procs.includes(p)) procs.unshift(p);
  saveLocal(); setSaved('Сохранено');
  if (!db) return;
  clearTimeout(pending.get(p.id));
  pending.set(p.id, setTimeout(() => {
    db.doc(dbPath + '/' + p.id).set(JSON.parse(JSON.stringify(p))).then(() => setSaved('Сохранено'), () => setSaved('Сохранено только здесь'));
  }, 600));
}
function removeProc(p) {
  procs = procs.filter(x => x !== p); saveLocal();
  if (db && p.saved) db.doc(dbPath + '/' + p.id).delete().catch(() => { });
}
function setSaved(t) { $('saved').textContent = t; }
async function connect() {
  const use = window.claude && window.claude.use;
  if (!use) { $('dlMd').hidden = false; return; } // обычный сайт: скачивание браузером
  const late = ms => new Promise(r => setTimeout(() => r(null), ms));
  try {
    dl = await Promise.race([window.claude.use('downloads'), late(10000)]);
    $('dlMd').hidden = !dl;
    const [d, user] = await Promise.all([Promise.race([window.claude.use('db'), late(10000)]), Promise.race([window.claude.use('user'), late(10000)])]);
    const uid = user && await user.id();
    if (!d || !uid) return;
    dbPath = 'data/users/' + uid + '/processes';
    const snap = await d.collection(dbPath).get();
    if (snap.metadata && snap.metadata.fromCache) return; // не знаем, что сохранено: не трогаем
    db = d;
    const remote = snap.docs.map(x => x.data()).filter(x => x && x.id).map(x => E.normalize({ ...x, saved: true }));
    const byId = new Map(procs.map(p => [p.id, p]));
    for (const r of remote) { const l = byId.get(r.id); if (!l || (r.updated || 0) > (l.updated || 0)) byId.set(r.id, r); }
    const merged = [...byId.values()].filter(p => p.saved).sort((a, b) => (b.updated || 0) - (a.updated || 0));
    // свои процессы, созданные в этом браузере без связи, догружаем в облако
    for (const p of merged) if (!remote.some(r => r.id === p.id)) persist(p);
    const keep = cur && !cur.saved ? cur : null;
    procs = merged; saveLocal();
    if (keep) cur = keep; else if (cur) cur = procs.find(p => p.id === cur.id) || procs[0] || cur;
    render();
  } catch { db = null; }
}

/* ---------- Изменения процесса ---------- */
function changed(structural) {
  cur = E.normalize(cur); const i = procs.findIndex(p => p.id === cur.id); if (i >= 0) procs[i] = cur;
  persist(cur);
  if (structural) render(); else { renderTop(); }
}

/* ---------- Шапка ---------- */
function renderTop() {
  const list = procs.includes(cur) || procs.some(p => p.id === cur.id) ? procs : [cur, ...procs];
  $('plist').innerHTML = list.map(p => `<option value="${esc(p.id)}"${p.id === cur.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
  if (document.activeElement !== $('pname')) $('pname').value = cur.name;
  $('tpls').hidden = !ui.tplOpen;
  const steps = n => n + (n % 10 === 1 && n % 100 !== 11 ? ' шаг' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? ' шага' : ' шагов');
  $('tpls').innerHTML = `<button class="tpl blank" data-tpl="empty"><b>+ Пустой процесс</b><span>Начните с нуля и впишите свои шаги</span></button>
    <p class="tpl-h">Или возьмите готовый пример и измените под себя</p>
    ${E.TEMPLATES.filter(t => t.tpl !== 'empty').map(t => `<button class="tpl" data-tpl="${t.tpl}"><small>Пример${t.kind === 'request' ? ' · без денег' : ''}</small><b>${esc(t.name)}</b><span>${esc(t.payer)} → ${esc(t.recipients.map(r => r.name).join(', '))} · ${steps(t.steps.length)}</span></button>`).join('')}`;
  const c = $('confirm');
  c.hidden = !ui.confirm || ui.view === 'home';
  $('namebar').hidden = ui.view === 'home';
  $('foot').hidden = ui.view === 'home';
  c.innerHTML = `<div class="row"><b>Удалить «${esc(cur.name)}»?</b><button class="btn dng" id="delYes">Удалить</button><button class="btn" id="delNo">Нет</button></div>`;
  for (const b of document.querySelectorAll('.views button')) b.setAttribute('aria-pressed', b.dataset.v === ui.view);
  for (const v of ['home', 'proc', 'crash', 'out']) $('v-' + v).hidden = ui.view !== v;
  document.body.dataset.view = ui.view;
}

/* ---------- Раздел «Процесс» ---------- */
function renderProc() {
  const p = cur;
  const setv = (id, v) => { const el = $(id); if (document.activeElement !== el) el.value = v; };
  const R = E.isReq(p);
  setv('e_payer', p.payer); setv('e_bank', p.bank); setv('e_amount', p.amount); setv('e_limit', p.limit || '');
  for (const b of $('kind').children) b.setAttribute('aria-pressed', b.dataset.kind === p.kind);
  $('l_payer').textContent = R ? 'Кто подаёт заявку' : 'Кто платит';
  $('l_bank').textContent = R ? 'Кто рассматривает' : 'Его банк';
  $('w_amount').hidden = $('w_limit').hidden = R;
  $('l_recs').textContent = R ? 'Что создаётся при одобрении' : 'Получатели';
  $('addRec').textContent = R ? '+ Запись' : '+ Получатель';
  $('recs').innerHTML = p.recipients.map((r, i) => `<div class="row" data-r="${i}"><input data-k="name" value="${esc(r.name)}" aria-label="${R ? 'Запись' : 'Получатель'} ${i + 1}" style="flex:1 1 200px">${p.recipients.length > 1 ? `<button class="ib" data-a="delRec" aria-label="Удалить">✕</button>` : ''}</div>`).join('');
  const recOpts = s => p.recipients.map(r => `<option value="${esc(r.id)}"${s.to === r.id ? ' selected' : ''}>→ ${esc(r.name)}</option>`).join('');
  $('steps').innerHTML = p.steps.map((s, i) => `<li><div class="st" data-i="${i}">
    <select class="t" data-k="t" aria-label="Шаг ${i + 1}">${Object.entries(E.blocksOf(p)).map(([k, v]) => `<option value="${k}"${s.t === k ? ' selected' : ''}>${v}</option>`).join('')}</select>
    ${s.t === 'call' ? `<input data-k="party" value="${esc(s.party)}" aria-label="Кто отвечает"><select data-k="eff" aria-label="Что делает">${Object.entries(E.effectsOf(p)).map(([k, v]) => `<option value="${k}"${s.eff === k ? ' selected' : ''}>${v}</option>`).join('')}</select>${s.eff === 'credit' ? `<select data-k="to" aria-label="Кому">${recOpts(s)}</select>` : ''}` : ''}
    ${!R && s.t !== 'notify' && (s.t !== 'call' || s.eff === 'credit') ? `<input class="pct" data-k="pct" value="${s.pct}" inputmode="numeric" aria-label="Процент суммы">%` : ''}
    <button class="ib" data-a="up" aria-label="Выше">↑</button><button class="ib" data-a="down" aria-label="Ниже">↓</button><button class="ib" data-a="del" aria-label="Удалить шаг">✕</button></div></li>`).join('');
  $('faultsOn').innerHTML = E.allFaults(p).map(f => `<label class="chk"><input type="checkbox" data-fo="${esc(f.id)}"${p.off.includes(f.id) ? '' : ' checked'}>${esc(f.title)}</label>`).join('');
}

/* ---------- Раздел «Краш-тест» ---------- */
// «из 1 случая», «из 4 случаев»; «все 2 случая», «все 5 случаев»
const ofCases = n => (n % 10 === 1 && n % 100 !== 11 ? 'случая' : 'случаев');
const allCases = n => (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'случая' : 'случаев');
const verdictText = (bad, n) => bad ? (n === 1 ? 'Сломалось' : `Сломалось в ${bad} из ${n} ${ofCases(n)}`) : (n === 1 ? 'Выдержало' : `Выдержало все ${n} ${allCases(n)}`);
let timer = null, curRun = null, ref = null;
function coins(v, cls, unit) {
  if (!v) return '';
  if (v < 0) return `<span class="coin x">${fmt(v)}</span>`;
  if (!unit || v % unit || v / unit > 3) return `<span class="coin ${cls}">${fmt(v)}</span>`;
  return Array.from({ length: v / unit }, () => `<span class="coin ${cls}">${fmt(unit)}</span>`).join('');
}
const BAD = /молчит|лежит|не получ|потерял|ошибка|ждём|ничего/;
const hotOf = (p, h) => { const s = h && p.steps.find(x => x.id === h); return s ? 'x:' + s.party : h; };
function scene(st, i, total) {
  const p = cur, parties = [...new Set(p.steps.filter(s => s.t === 'call').map(s => s.party))];
  const seen = new Set(curRun.steps.slice(0, i + 1).map(x => hotOf(p, x.hot)));
  const hot = hotOf(p, st.hot);
  const node = (id, title, sub, chips, broken) => `<div class="node ${id === 'payer' || p.recipients.some(r => r.id === id) ? 'pp' : id === 'bank' ? 'bk' : 'ex'}${hot === id ? ' hot' : ''}${broken ? ' broken' : seen.has(id) || id === 'payer' ? ' on' : ''}"><div class="pin"><i></i></div><div><b>${esc(title)}</b><small>${esc(sub)}</small></div><div class="chips">${chips}</div></div>`;
  const R = E.isReq(p), tok = (n, cls, t) => n > 0 ? Array.from({ length: Math.min(n, 3) }, () => `<span class="coin ${cls}">${t}</span>`).join('') : '';
  $('key').innerHTML = R ? '<span><i class="coin h"></i>заявка открыта</span><span><i class="coin r"></i>запись создана</span><span><i class="coin c"></i>уведомление</span>'
    : '<span><i class="coin c"></i>у плательщика</span><span><i class="coin h"></i>заморожено</span><span><i class="coin r"></i>дошло</span><span><i class="coin x"></i>убыток</span>';
  const rows = [
    R ? node('payer', p.payer, 'подаёт заявку', tok(st.told, 'c', 'одобрено')) : node('payer', p.payer, 'счёт плательщика', coins(st.bal.payer, 'c', 0)),
    R ? node('bank', p.bank, 'рассматривает заявку', tok(st.frozen, 'h', 'на рассмотрении')) : node('bank', p.bank, 'замораживает и списывает', coins(st.frozen, 'h', p.amount) + (st.loss ? `<span class="coin x">−${fmt(st.loss)} из своих</span>` : '')),
    ...parties.map(name => {
      const steps = p.steps.filter(s => s.t === 'call' && s.party === name);
      const t = steps.map(s => st.tags[s.id]).filter(Boolean).pop();
      const bad = t && BAD.test(t);
      if (t) seen.add('x:' + name);
      return node('x:' + name, name, 'внешняя система, ' + (steps.some(s => s.eff === 'credit') ? (R ? 'создаёт запись' : 'зачисляет') : 'проверяет'), t ? `<span class="tag ${bad ? 'bad' : 'ok'}">${esc(t)}</span>` : '', bad);
    }),
    ...p.recipients.map(r => (st.bal[r.id] && seen.add(r.id), R ? node(r.id, r.name, 'создаётся при одобрении', tok(st.bal[r.id], 'r', 'создан') + (st.bal[r.id] > 3 ? `<span class="coin r">×${st.bal[r.id]}</span>` : ''))
      : node(r.id, r.name, 'счёт получателя', coins(st.bal[r.id], 'r', ref.delta[r.id] > 0 ? ref.delta[r.id] : 0)))),
  ];
  $('flow').innerHTML = rows.join('');
  $('cap').innerHTML = `<span class="n">${i + 1}/${total}</span><span${st.stuck ? ' class="stuck"' : ''}>${esc(st.t)}${st.stuck ? ' · тупик' : ''}</span>`;
}
function play(from) {
  clearInterval(timer);
  const st = curRun.steps, reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let i = reduce ? st.length - 1 : Math.max(0, Math.min(from, st.length - 1));
  scene(st[i], i, st.length);
  if (reduce) return;
  timer = setInterval(() => { i++; if (i >= st.length) { clearInterval(timer); return; } scene(st[i], i, st.length); }, 850);
}
// экран клиента при этой поломке
const tone = t => /не удалось|ошибк|отклон|отказ|недостаточно|\b[45]\d\d\b|error/i.test(t) ? 'bad' : /обработк|ожида|сообщим/i.test(t) ? 'wait' : t ? 'ok' : 'none';
function screenIssues(f, ev, msg) {
  const c = E.screenCheck(cur, f, ev, msg);
  return (c.issues.length ? c.issues.map(x => `<li>${esc(x)}</li>`).join('') : '<li class="ok">Текст понятный и без технических деталей</li>') + c.hints.map(x => `<li class="tip">${esc(x)}</li>`).join('');
}
function renderScreen(f, ev) {
  const msg = (cur.decisions[f.id] || {}).msg || '';
  $('screen').innerHTML = `<h3>Что увидит клиент</h3>
    <div class="scr-row">
      <div class="phone" aria-hidden="true"><div class="ph-top"><span>9:41</span><i></i><span>●●●</span></div>
        <div class="ph-sheet"><b class="ph-ico ${tone(msg)}" id="phIco"></b><p id="phMsg">${esc(msg) || 'Здесь появится текст для клиента'}</p><span class="ph-btn">Понятно</span></div></div>
      <div class="scr-edit">
        <textarea id="msg" rows="4" placeholder="${E.isReq(cur) ? 'Например: Заявка на рассмотрении. Сообщим решение до конца дня. Код обращения: …' : 'Например: Перевод в обработке. Сообщим результат до конца дня. Код обращения: …'}">${esc(msg)}</textarea>
        <button class="btn" id="sugg">Подставить безопасный текст</button>
      </div>
    </div>
    <ul class="issues" id="scrIss">${screenIssues(f, ev, msg)}</ul>`;
}
function setMsg(f, text) {
  cur.decisions[f.id] = { ...(cur.decisions[f.id] || {}), msg: text };
  persist(cur);
  const ev = E.evaluate(cur, f, undefined, ref);
  $('phMsg').textContent = text || 'Здесь появится текст для клиента';
  $('phIco').className = 'ph-ico ' + tone(text);
  $('scrIss').innerHTML = screenIssues(f, ev, text);
}
$('screen').addEventListener('input', e => { if (e.target.id !== 'msg') return; const f = curFault(); if (f) setMsg(f, e.target.value); });
$('screen').addEventListener('click', e => {
  if (e.target.id !== 'sugg') return; const f = curFault(); if (!f) return;
  const t = E.suggestMsg(cur, f, E.evaluate(cur, f, undefined, ref)); $('msg').value = t; setMsg(f, t);
});
const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => x === b[i]);
function renderCrash(mode) {
  const p = cur, FS = E.faultsFor(p);
  ref = E.reference(p);
  if (!FS.length) { $('screen').innerHTML = ''; $('tabs').innerHTML = ''; $('flow').innerHTML = ''; $('q').textContent = 'Все поломки выключены'; $('opts').innerHTML = ''; $('res').innerHTML = ''; $('own').hidden = true; return; }
  let f = FS.find(x => x.id === ui.f[p.id]) || FS[0]; ui.f[p.id] = f.id;
  const ev = E.evaluate(p, f, undefined, ref);
  $('tabs').innerHTML = FS.map(x => { const e = E.evaluate(p, x, undefined, ref); return `<button class="tab" data-f="${esc(x.id)}" aria-pressed="${x.id === f.id}"><span class="dot ${!e ? '' : e.bad ? 'bad' : 'ok'}"></span>${esc(x.title)}<span class="st">${e ? (e.rs.length - e.bad) + '/' + e.rs.length : ''}</span></button>`; }).join('');
  $('q').textContent = f.q;
  const curOps = E.decisionOps(p, f);
  $('opts').innerHTML = f.noChoice ? '' : E.PRESETS[f.type].map((ops, i) => `<button class="opt" data-pre="${i}" aria-pressed="${same(ops, curOps) && !(p.decisions[f.id] || {}).own}">${esc(E.opsLabel(f.type, ops, p))}</button>`).join('');
  const single = ['double', 'funds', 'limit', 'crash'].includes(f.type);
  $('own').hidden = f.noChoice || single;
  if (!f.noChoice && !single) {
    const dd = p.decisions[f.id];
    $('chain').innerHTML = curOps && dd && dd.own
      ? curOps.map(o => `<span class="op">${esc(E.opName(f.type, o, p))}</span>`).join('→') + ' <button class="btn" id="chainClear">Сбросить</button>'
      : '<span class="hint">Нажимайте по порядку:</span>';
    $('opsAdd').innerHTML = Object.keys(E.OPS[f.type]).map(k => `<button class="opt" data-add="${k}">+ ${esc(E.opName(f.type, k, p))}</button>`).join('');
  }
  const pre = f.noChoice ? null : E.run(p, f, null, f.worlds[0]);
  if (!ev) { curRun = pre; $('res').innerHTML = ''; }
  else {
    const wi = Math.min(ui.ws[f.id] ?? 0, ev.rs.length - 1), r = ev.rs[wi]; curRun = r.w;
    const d = p.decisions[f.id] || {};
    $('res').innerHTML = `<p class="verdict ${ev.bad ? 'bad' : 'ok'}">${verdictText(ev.bad, ev.rs.length)}</p>
      ${ev.rs.length > 1 ? `<div class="worlds">${ev.rs.map((x, i) => `<button class="w" data-w="${i}" aria-pressed="${i === wi}"><b class="${x.issues.length ? 'bad' : 'ok'}">${x.issues.length ? '✗' : '✓'}</b>${esc(x.wd.name)}</button>`).join('')}</div>` : ''}
      <ul class="issues">${r.issues.length ? r.issues.map(x => `<li>${esc(x)}</li>`).join('') : `<li class="ok">${E.isReq(p) ? 'Заявка закрыта верно, лишних записей нет' : 'Деньги там, где должны быть'}</li>`}</ul>
      ${f.noChoice ? '' : `<input class="why" id="why" placeholder="Почему так (для разработчиков)" value="${esc(d.why || '')}">`}`;
  }
  renderScreen(f, ev);
  if (mode === 'still') scene(curRun.steps.at(-1), curRun.steps.length - 1, curRun.steps.length);
  else play(ev && pre && mode === 'decide' ? pre.steps.length - 1 : 0);
}

/* ---------- Раздел «Итог» ---------- */
function seqSvg(p) {
  const ext = [...new Set(p.steps.filter(s => s.t === 'call').map(s => s.party))];
  const cols = [p.payer, p.bank, ...ext, ...p.recipients.map(r => r.name)];
  const ci = { P: 0, B: 1 }; ext.forEach((e, i) => ci['E' + e] = 2 + i); p.recipients.forEach((r, i) => ci['R' + r.id] = 2 + ext.length + i);
  const rows = [];
  const m = (a, b, t, dash) => rows.push({ a: ci[a], b: ci[b], t, dash });
  const R = E.isReq(p);
  m('P', 'B', R ? 'Заявка' : 'Операция ' + fmt(p.amount));
  for (const s of p.steps) {
    const x = fmt(Math.round(p.amount * s.pct / 100));
    if (s.t === 'notify') m('B', 'P', 'Уведомление', 1);
    if (s.t === 'check') m('B', 'B', 'Проверить остаток ' + x);
    if (s.t === 'limit') m('B', 'B', 'Проверить лимит ' + x);
    if (s.t === 'hold') { if (R) m('B', 'B', 'Сохранить заявку'); else m('B', 'P', 'Заморозить ' + x); const cd = p.decisions['crash:' + s.id]; if (cd && cd.ops && cd.ops.length) rows.push({ note: 'Падение сервера → ' + E.opsLabel('crash', cd.ops.slice(0, 1), p), a: ci.B, b: ci.B }); }
    if (s.t === 'settle') m('B', 'B', R ? 'Зафиксировать решение' : 'Списать ' + x);
    if (s.t === 'call') {
      const e = 'E' + s.party;
      if (s.eff === 'credit') { m('B', e, R ? 'Создать' : 'Зачислить ' + x); m(e, 'R' + s.to, R ? 'Создано' : 'Зачислено ' + x); m(e, 'B', 'Ответ', 1); }
      else { m('B', e, 'Проверка'); m(e, 'B', 'Одобрено', 1); }
      for (const [k, lab] of [['timeout:', 'Нет ответа'], ['decline:', 'Ошибка'], ['crash:', 'Падение сервера']]) {
        const d = p.decisions[k + s.id];
        if (d && d.ops && d.ops.length) rows.push({ note: lab + ' → ' + E.opsLabel(k.slice(0, -1), k === 'crash:' ? d.ops.slice(0, 1) : d.ops, p), a: ci.B, b: ci[e] });
      }
    }
  }
  m('B', 'P', 'Статус', 1);
  const cw = 150, W = Math.max(cols.length * cw, 320), H = 70 + rows.length * 38 + 20;
  const cx = i => cw / 2 + i * cw;
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Схема последовательности"><defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10z" fill="currentColor"/></marker></defs>`;
  cols.forEach((c, i) => {
    s += `<line x1="${cx(i)}" y1="46" x2="${cx(i)}" y2="${H - 6}" stroke="var(--line)" stroke-width="1.5" stroke-dasharray="3 5"/>`;
    s += `<rect x="${cx(i) - 68}" y="6" width="136" height="38" rx="10" fill="var(--panel)" stroke="var(--line)" stroke-width="1"/><text x="${cx(i)}" y="30" text-anchor="middle" font-size="13" font-weight="600" fill="var(--ink)">${esc(c.length > 18 ? c.slice(0, 17) + '…' : c)}</text>`;
  });
  rows.forEach((r, k) => {
    const y = 74 + k * 38;
    if (r.note) { const mid = (cx(r.a) + cx(r.b)) / 2, w = Math.min(W - 8, Math.max(Math.abs(cx(r.b) - cx(r.a)) + 120, r.note.length * 6.9 + 28)), x1 = Math.max(4, Math.min(mid - w / 2, W - 4 - w)), x2 = x1 + w; s += `<rect x="${x1}" y="${y - 16}" width="${x2 - x1}" height="26" rx="13" fill="var(--acc)"/><text x="${(x1 + x2) / 2}" y="${y + 2}" text-anchor="middle" font-size="12" font-weight="500" fill="#fff">${esc(r.note)}</text>`; return; }
    if (r.a === r.b) { const x = cx(r.a); s += `<path d="M${x} ${y - 8} h28 v14 h-26" fill="none" stroke="var(--ink)" stroke-width="2" marker-end="url(#ah)" style="color:var(--ink)"/><text x="${x + 34}" y="${y + 2}" font-size="13" fill="var(--ink)">${esc(r.t)}</text>`; return; }
    const x1 = cx(r.a), x2 = cx(r.b);
    s += `<line x1="${x1}" y1="${y}" x2="${x2 + (x2 > x1 ? -4 : 4)}" y2="${y}" stroke="var(--ink)" stroke-width="2"${r.dash ? ' stroke-dasharray="6 4"' : ''} marker-end="url(#ah)" style="color:var(--ink)"/><text x="${(x1 + x2) / 2}" y="${y - 6}" text-anchor="middle" font-size="13" fill="var(--ink)">${esc(r.t)}</text>`;
  });
  return s + '</svg>';
}
function renderOut() {
  const p = cur, log = E.decisionLog(p), tcs = E.testCases(p);
  const ok = log.filter(d => d.chosen && d.passed === d.total).length;
  $('banner').className = 'banner' + (ok === log.length && log.length ? ' ok' : '');
  $('banner').textContent = ok === log.length && log.length ? 'Процесс выдержал все поломки' : `Выдержано ${ok} из ${log.length} поломок`;
  $('seq').innerHTML = seqSvg(p);
  $('log').innerHTML = log.map(d => `<tr><td>${esc(d.fault)}</td><td>${esc(d.decision)}</td><td>${esc(d.why || '—')}</td><td class="${!d.chosen ? '' : d.passed === d.total ? 'ok' : 'bad'}">${d.chosen ? `${d.passed} из ${d.total}` : '—'}${d.issues.length ? '<br>' + d.issues.map(esc).join('<br>') : ''}</td><td>${d.msg ? '«' + esc(d.msg) + '»' : '—'}${d.screen.length ? `<span class="scr-bad">${d.screen.map(esc).join('<br>')}</span>` : ''}</td></tr>`).join('');
  $('tcs').innerHTML = tcs.map(c => `<tr><td>${c.id}</td><td>${esc(c.when)}</td><td>${esc(c.decision)}</td><td>${esc(c.then)}</td><td class="${c.ok === null ? '' : c.ok ? 'ok' : 'bad'}">${c.ok === null ? '—' : c.ok ? 'проходит' : 'падает: ' + c.issues.map(esc).join('; ')}</td></tr>`).join('');
}

function render(mode) {
  renderTop();
  if (ui.view === 'proc') renderProc();
  if (ui.view === 'crash') renderCrash(mode);
  if (ui.view === 'out') renderOut();
  renderCoach();
  window.claude?.hot?.snapshot?.(() => ({ cur: cur.id, unsaved: cur.saved ? null : cur, view: ui.view, f: ui.f }));
}

/* ---------- Подсказки на примере ---------- */
const TOUR_F = 'timeout:s4';
function renderCoach() {
  const c = $('coach'), on = ui.view === 'crash' && ui.tour === cur.id;
  c.hidden = !on; if (!on) return;
  const f = E.faultsFor(cur).find(x => x.id === TOUR_F), d = cur.decisions[TOUR_F];
  let n = 1, text, act = '', hint = -1;
  if (!f) { ui.tour = null; c.hidden = true; return; }
  if (ui.f[cur.id] !== TOUR_F) { text = 'Пример про поломку «Нет ответа: Банк друга».'; act = '<button class="btn" data-coach="back">Вернуться к ней</button>'; }
  else if (!d || !d.ops || !d.ops.length) { text = 'Банк друга не ответил на перевод. Как поступить? Начните с очевидного: «Разморозить и вернуть».'; hint = 0; }
  else {
    const ev = E.evaluate(cur, f, d.ops);
    if (ev.bad) { n = 2; text = `Сломалось в ${ev.bad} из ${ev.rs.length}. Нажмите на случай с ✗ и посмотрите на схему: где оказались деньги? Потом попробуйте «Спросить статус, потом вечерняя сверка».`; hint = 4; }
    else { n = 3; text = 'Это решение выдерживает все варианты. В «Итоге» уже готовы требование для ТЗ, тест-кейсы и схема.'; act = '<button class="btn pri" data-coach="out">Открыть итог</button>'; }
  }
  c.innerHTML = `<span class="c-n">${n} из 3</span><p>${text}</p>${act}<button class="c-x" data-coach="close" aria-label="Закрыть подсказки">✕</button>`;
  for (const b of document.querySelectorAll('#opts [data-pre]')) b.classList.toggle('nudge', +b.dataset.pre === hint);
}
function startTour() {
  cur = E.fromTemplate('phone'); cur.name = 'Пример: перевод другу';
  ui.f[cur.id] = TOUR_F; ui.tour = cur.id; ui.view = 'crash'; ui.tplOpen = false;
  render(); window.scrollTo(0, 0);
}
$('coach').addEventListener('click', e => {
  const b = e.target.closest('[data-coach]'); if (!b) return;
  const a = b.dataset.coach;
  if (a === 'close') ui.tour = null;
  if (a === 'back') ui.f[cur.id] = TOUR_F;
  if (a === 'out') { ui.view = 'out'; window.scrollTo(0, 0); }
  render();
});
$('v-home').addEventListener('click', e => {
  if (e.target.closest('[data-tour]')) return startTour();
  if (e.target.closest('[data-create]')) { cur = E.fromTemplate('empty'); persist(cur); ui.view = 'proc'; render(); window.scrollTo(0, 0); }
});
$('home').addEventListener('click', () => { ui.view = 'home'; ui.tplOpen = false; render(); window.scrollTo(0, 0); });

/* ---------- События ---------- */
$('plist').addEventListener('change', e => { const p = procs.find(x => x.id === e.target.value); if (p) { cur = p; ui.confirm = false; render(); } });
$('new').addEventListener('click', () => { ui.tplOpen = !ui.tplOpen; renderTop(); });
$('tpls').addEventListener('click', e => { const b = e.target.closest('[data-tpl]'); if (!b) return; cur = E.fromTemplate(b.dataset.tpl); persist(cur); ui.tplOpen = false; ui.view = 'proc'; render(); });
$('pname').addEventListener('input', e => { cur.name = e.target.value || 'Без названия'; changed(false); });
$('dup').addEventListener('click', () => { const c = E.normalize({ ...JSON.parse(JSON.stringify(cur)), id: E.newId('p'), name: cur.name + ' (копия)' }); cur = c; persist(c); render(); });
$('del').addEventListener('click', () => { ui.confirm = true; renderTop(); });
$('confirm').addEventListener('click', e => {
  if (e.target.id === 'delNo') { ui.confirm = false; renderTop(); }
  if (e.target.id === 'delYes') { removeProc(cur); ui.confirm = false; cur = procs[0] || E.fromTemplate('transfer'); render(); }
});
document.querySelector('.views').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) { ui.view = b.dataset.v; render(); } });
document.querySelector('[data-go]').addEventListener('click', () => { ui.view = 'crash'; render(); window.scrollTo(0, 0); });

// процесс
const num = v => Math.round(+String(v).replace(/[^\d]/g, '')) || 0;
$('v-proc').addEventListener('input', e => {
  const el = e.target;
  if (el.id === 'e_payer') { cur.payer = el.value || 'Плательщик'; return changed(false); }
  if (el.id === 'e_bank') { cur.bank = el.value || 'Банк'; return changed(false); }
  if (el.id === 'e_amount') { cur.amount = Math.max(1, num(el.value)); return changed(false); }
  if (el.id === 'e_limit') { cur.limit = num(el.value); return changed(false); }
  const rr = el.closest('[data-r]'); if (rr) { cur.recipients[+rr.dataset.r].name = el.value || 'Получатель'; return changed(false); }
  const row = el.closest('[data-i]'); if (row && el.tagName === 'INPUT') {
    const s = cur.steps[+row.dataset.i];
    s[el.dataset.k] = el.dataset.k === 'pct' ? num(el.value) : el.value;
    changed(false);
  }
});
$('v-proc').addEventListener('change', e => {
  const el = e.target;
  if (el.dataset.fo) { cur.off = el.checked ? cur.off.filter(x => x !== el.dataset.fo) : [...cur.off, el.dataset.fo]; return changed(true); }
  if (['e_amount', 'e_limit'].includes(el.id) || el.closest('[data-r]') || (el.tagName === 'INPUT' && el.closest('[data-i]'))) return changed(true);
  const row = el.closest('[data-i]'); if (row && el.tagName === 'SELECT') {
    const s = cur.steps[+row.dataset.i]; s[el.dataset.k] = el.value;
    if (s.t === 'call') { s.party = s.party || 'Внешняя система'; s.eff = s.eff || 'credit'; }
    changed(true);
  }
});
$('v-proc').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.kind && b.dataset.kind !== cur.kind) {
    const R = b.dataset.kind === 'request';
    cur.kind = b.dataset.kind; cur.decisions = {}; cur.off = [];
    if (R) { cur.steps = cur.steps.filter(s => s.t !== 'check' && s.t !== 'limit'); cur.limit = 0; if (cur.payer === 'Плательщик') cur.payer = 'Клиент'; if (cur.bank === 'Его банк') cur.bank = 'Банк'; }
    else cur.amount = 10000;
    return changed(true);
  }
  if (b.id === 'addStep') { const n = cur.steps.filter(x => x.t === 'call').length + 1; cur.steps.push({ id: E.newId('s'), t: 'call', party: n > 1 ? 'Внешняя система ' + n : 'Внешняя система', eff: 'approve' }); return changed(true); }
  if (b.id === 'addRec') { cur.recipients.push({ id: E.newId('r'), name: (E.isReq(cur) ? 'Запись ' : 'Получатель ') + (cur.recipients.length + 1) }); return changed(true); }
  const rr = b.closest('[data-r]');
  if (rr && b.dataset.a === 'delRec') { cur.recipients.splice(+rr.dataset.r, 1); return changed(true); }
  const row = b.closest('[data-i]'); if (!row) return;
  const i = +row.dataset.i, st = cur.steps;
  if (b.dataset.a === 'del') st.splice(i, 1);
  if (b.dataset.a === 'up' && i > 0) [st[i - 1], st[i]] = [st[i], st[i - 1]];
  if (b.dataset.a === 'down' && i < st.length - 1) [st[i + 1], st[i]] = [st[i], st[i + 1]];
  changed(true);
});

// краш-тест
const curFault = () => E.faultsFor(cur).find(x => x.id === ui.f[cur.id]);
function decide(ops, own) {
  const f = curFault(); if (!f) return;
  cur.decisions[f.id] = { ...(cur.decisions[f.id] || {}), ops, own: !!own };
  const ev = E.evaluate(cur, f, ops); const i = ev.rs.findIndex(r => r.issues.length); ui.ws[f.id] = i < 0 ? 0 : i;
  persist(cur); render('decide');
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { ui.f[cur.id] = b.dataset.f; render(); } });
$('opts').addEventListener('click', e => { const b = e.target.closest('[data-pre]'); const f = curFault(); if (b && f) decide([...E.PRESETS[f.type][+b.dataset.pre]]); });
$('own').addEventListener('click', e => {
  const f = curFault(); if (!f) return;
  if (e.target.id === 'chainClear') { cur.decisions[f.id] = { ...(cur.decisions[f.id] || {}), ops: [], own: false }; persist(cur); return render('still'); }
  const b = e.target.closest('[data-add]'); if (!b) return;
  const d = cur.decisions[f.id];
  const base = d && d.own ? d.ops : [];
  decide([...base, b.dataset.add].slice(-4), true);
});
$('res').addEventListener('click', e => { const b = e.target.closest('[data-w]'); if (b) { ui.ws[ui.f[cur.id]] = +b.dataset.w; render('decide'); } });
$('res').addEventListener('input', e => { if (e.target.id !== 'why') return; const f = curFault(); if (!f || !cur.decisions[f.id]) return; cur.decisions[f.id].why = e.target.value; persist(cur); });
$('replay').addEventListener('click', () => curRun && play(0));

// итог
async function copy(t) {
  try { await navigator.clipboard.writeText(t); $('copied').textContent = 'Скопировано'; }
  catch { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); $('copied').textContent = 'Скопировано'; } catch { $('copied').textContent = 'Не удалось скопировать'; } ta.remove(); }
  setTimeout(() => { $('copied').textContent = ''; }, 2500);
}
const fname = ext => (cur.name || 'process').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '') + ext;
function browserDownload(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
async function save(name, text) {
  if (!dl && !(window.claude && window.claude.use)) return browserDownload(name, text);
  if (!dl) return copy(text);
  try { await dl.save({ filename: name, data: text }); $('copied').textContent = 'Сохранено в файл'; } catch { $('copied').textContent = 'Файл не сохранён'; }
}
$('cpMd').addEventListener('click', () => copy(E.markdown(cur)));
$('cpMm').addEventListener('click', () => copy(E.mermaid(cur)));
$('dlMd').addEventListener('click', () => save(fname('.md'), E.markdown(cur)));
$('dlJson').addEventListener('click', () => { const { saved, ...p } = cur; save(fname('.json'), JSON.stringify(p, null, 2)); });
$('imp').addEventListener('change', async e => {
  const file = e.target.files[0]; e.target.value = ''; if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!data || !Array.isArray(data.steps)) throw 0;
    cur = E.normalize({ ...data, id: E.newId('p'), name: String(data.name || 'Импорт').slice(0, 120) });
    persist(cur); ui.view = 'proc'; render();
  } catch { $('copied').textContent = 'Это не файл процесса'; }
});

/* ---------- Старт ---------- */
function start(d) {
  procs = loadLocal();
  if (d && d.unsaved && Array.isArray(d.unsaved.steps)) cur = E.normalize(d.unsaved);
  else cur = (d && procs.find(p => p.id === d.cur)) || procs[0] || E.fromTemplate('transfer');
  let seen = false; try { seen = !!localStorage.getItem('crash-test-seen'); localStorage.setItem('crash-test-seen', '1'); } catch { }
  if (d && d.view) ui.view = d.view; else if (!seen || !procs.length) ui.view = 'home';
  if (d && d.f) ui.f = d.f;
  render();
  connect();
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
