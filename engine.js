// Движок краш-теста денежных процессов.
// Процесс = участники + шаги. Поломки выводятся из шагов, последствия считает
// прогон шагов в каждом варианте событий, проверки одинаковы для любого процесса.
// Без DOM: работает и в браузере, и в node (тесты).

export const BLOCKS = {
  check: 'Проверить остаток',
  limit: 'Проверить лимит возврата',
  hold: 'Заморозить деньги',
  call: 'Запрос во внешнюю систему',
  settle: 'Списать окончательно',
};
export const EFFECTS = { credit: 'зачисляет', approve: 'только проверяет' };

export const fmt = n => (n < 0 ? '−' : '') + Math.abs(Math.round(n)).toLocaleString('ru-RU') + ' ₸';

// ---------- Операции решений, по типу поломки ----------
export const OPS = {
  timeout: {
    refund: 'Разморозить и вернуть',
    retry: 'Отправить ещё раз',
    retryIdem: 'Повторить с тем же ключом',
    wait: 'Ждать ответа',
    inquire: 'Спросить статус',
    recon: 'Вечерняя сверка',
    reverse: 'Отменить прошлые зачисления и вернуть',
  },
  decline: {
    retry: 'Повторить',
    refund: 'Разморозить и вернуть',
    reverse: 'Отменить прошлые зачисления и вернуть',
    skip: 'Пропустить ошибку и идти дальше',
  },
  double: {
    both: 'Провести оба',
    uiLock: 'Блокировать кнопку',
    dedup: 'Отклонять одинаковые 5 минут',
    idem: 'Ключ операции',
  },
  funds: {
    reject: 'Отказать сразу',
    waitForever: 'Ждать пополнения',
    wait24: 'Ждать 24 часа, потом отказ',
  },
  limit: {
    reject: 'Отказать',
    partial: 'Вернуть сколько осталось',
  },
};
// Одиночные операции: после них дальше по списку не идём
const SINGLE = new Set(['double', 'funds', 'limit']);

export const PRESETS = {
  timeout: [['refund'], ['retry'], ['retryIdem'], ['wait'], ['inquire', 'recon'], ['inquire', 'recon', 'reverse']],
  decline: [['refund'], ['retry'], ['skip'], ['retry', 'refund'], ['retry', 'reverse']],
  double: [['both'], ['uiLock'], ['dedup'], ['idem']],
  funds: [['reject'], ['waitForever'], ['wait24']],
  limit: [['reject'], ['partial']],
};
export const opsLabel = (type, ops) => ops.map((o, i) => { const t = OPS[type][o] || o; return i ? t[0].toLowerCase() + t.slice(1) : t; }).join(', потом ');

// ---------- Модель ----------
let seq = 0;
export const newId = p => p + Date.now().toString(36) + (seq++).toString(36);

export function normalize(proc) {
  const p = JSON.parse(JSON.stringify(proc));
  p.amount = Math.max(1, Math.round(+p.amount || 1));
  p.recipients = (p.recipients || []).filter(r => r && r.id);
  if (!p.recipients.length) p.recipients = [{ id: 'r1', name: 'Получатель' }];
  p.steps = (p.steps || []).filter(s => s && BLOCKS[s.t]);
  for (const s of p.steps) {
    if (!s.id) s.id = newId('s');
    s.pct = Math.min(100, Math.max(1, Math.round(+s.pct || 100)));
    if (s.t === 'call') {
      s.party = s.party || 'Внешняя система';
      s.eff = EFFECTS[s.eff] ? s.eff : 'credit';
      if (s.eff === 'credit' && !p.recipients.some(r => r.id === s.to)) s.to = p.recipients[0].id;
    }
  }
  p.limit = p.limit ? Math.max(1, Math.round(+p.limit)) : 0;
  p.decisions = p.decisions || {};
  p.off = p.off || [];
  return p;
}

const amt = (p, s, k = 1) => Math.round((p.amount * s.pct) / 100 * k);
const recName = (p, id) => (p.recipients.find(r => r.id === id) || {}).name || 'Получатель';

// ---------- Поломки выводятся из шагов ----------
export function faultsFor(p) {
  const A = p.amount, F = [];
  const start = 3 * A;
  for (const s of p.steps) {
    if (s.t !== 'call') continue;
    const did = s.eff === 'credit' ? 'Зачислил' : 'Одобрил';
    F.push({
      id: 'timeout:' + s.id, type: 'timeout', step: s.id, title: 'Нет ответа: ' + s.party,
      q: s.party + ' молчит. Что делаем?', expect: [0, 1], start,
      worlds: [
        { id: 'pb', name: did + ', связь вернулась', processed: true, back: true },
        { id: 'pd', name: did + ', лежит до вечера', processed: true, back: false },
        { id: 'nb', name: 'Не получил, связь вернулась', processed: false, back: true },
        { id: 'nd', name: 'Не получил, лежит до вечера', processed: false, back: false },
      ],
    });
    F.push({
      id: 'decline:' + s.id, type: 'decline', step: s.id, title: 'Отказ: ' + s.party,
      q: s.party + ' ответил ошибкой. Что делаем?', expect: [0, 1], start,
      worlds: [
        { id: 'tmp', name: 'Временная ошибка', temporary: true },
        { id: 'fin', name: 'Окончательный отказ', temporary: false },
      ],
    });
  }
  F.push({
    id: 'double', type: 'double', title: 'Двойной запрос', q: 'Пришёл второй такой же запрос. Что делаем?', start,
    worlds: [
      { id: 'click', name: 'Двойной клик', src: 'click', expect: [1] },
      { id: 'net', name: 'Приложение само повторило', src: 'net', expect: [1] },
      { id: 'intent', name: 'Нужно было два раза', src: 'intent', expect: [2] },
    ],
  });
  const hasCheck = p.steps.some(s => s.t === 'check');
  const low = Math.round(A * 0.6);
  F.push({
    id: 'funds', type: 'funds', title: 'Не хватило денег', expect: [0, 1], start: low, noChoice: !hasCheck,
    q: hasCheck ? `Есть ${fmt(low)}, а нужно ${fmt(A)}. Что делаем?` : 'Шага «Проверить остаток» нет. Вот что будет:',
    worlds: hasCheck
      ? [{ id: 'no', name: 'Не пополнил', topup: false }, { id: 'yes', name: 'Пополнил через час', topup: true }]
      : [{ id: 'no', name: 'Денег не хватает', topup: false }],
  });
  if (p.limit) {
    const hasLimit = p.steps.some(s => s.t === 'limit');
    F.push({
      id: 'limit', type: 'limit', title: 'Возврат больше оплаты', expect: [0, 1], start, noChoice: !hasLimit,
      q: hasLimit ? `Раньше уже вернули часть. Осталось меньше ${fmt(A)}. Что делаем?` : 'Шага «Проверить лимит возврата» нет. Вот что будет:',
      worlds: [{ id: 'over', name: 'Лимита не хватает', over: true }],
    });
  }
  return F.filter(f => !p.off.includes(f.id));
}
// все поломки, включая выключенные (для экрана настроек)
export function allFaults(p) { return faultsFor({ ...p, off: [] }); }

// ---------- Прогон одного варианта событий ----------
export function run(p, f, ops, wd) {
  const A = p.amount;
  const w = {
    start: { payer: f.start }, bal: { payer: f.start }, frozen: 0, owed: 0, paid: 0,
    used: 0, preUsed: 0, credited: 0, k: 1, status: 'В обработке',
    final: false, stuck: false, paused: false, refused: false, tags: {}, steps: [], legs: [],
  };
  for (const r of p.recipients) { w.bal[r.id] = 0; w.start[r.id] = 0; }
  if (f.type === 'limit' && wd.over) { w.preUsed = Math.max(0, p.limit - Math.round(A * 0.5)); }
  w.pre0 = w.preUsed;
  const snap = (t, hot) => w.steps.push({ t, hot: hot || '', bal: { ...w.bal }, frozen: w.frozen, tags: { ...w.tags }, loss: 0 });
  const unwind = st => {
    if (w.frozen) { w.bal.payer += w.frozen; snap('Разморожено и возвращено: ' + fmt(w.frozen), 'payer'); w.frozen = 0; }
    w.used = 0; w.status = st;
  };
  const effect = (s, again) => {
    if (s.eff === 'credit') {
      const x = amt(p, s, w.k);
      w.bal[s.to] += x; w.owed += x; w.credited += x; w.tags[s.id] = 'зачислил'; w.legs.push({ s, x });
      snap(`${s.party}: ${again ? 'ещё ' : ''}зачислено ${fmt(x)} → ${recName(p, s.to)}`, s.to);
    } else { w.tags[s.id] = 'одобрил'; snap(s.party + ': одобрено', s.id); }
  };
  // отмена: с откатом прошлых зачислений, если в решении есть «reverse»
  const cancel = (st, s) => {
    if (ops && ops.includes('reverse')) {
      for (const l of w.legs) if (l.s.id !== s.id) {
        w.bal[l.s.to] -= l.x; w.owed -= l.x; w.credited -= l.x; w.tags[l.s.id] = 'отменил';
        snap(`${l.s.party}: зачисление ${fmt(l.x)} отменено`, l.s.to);
      }
      w.legs = w.legs.filter(l => l.s.id === s.id);
    }
    unwind(st);
  };
  let faultUsed = false;
  const faultHere = s => !faultUsed && f.step === s.id;

  // 'ok' | 'stop' | 'stuck' | 'pause'
  function pass(withFault) {
    w.k = 1; w.legs = [];
    for (const s of p.steps) {
      if (s.t === 'check') {
        const need = amt(p, s, w.k);
        if (w.bal.payer >= need) { snap(`Остаток ${fmt(w.bal.payer)}: хватает`, 'payer'); continue; }
        snap(`Остаток ${fmt(w.bal.payer)}, нужно ${fmt(need)}`, 'payer');
        if (!(withFault && f.type === 'funds')) { unwind('Отказ'); snap('Отказ: не хватает денег', 'payer'); return 'stop'; }
        if (!ops) return 'pause';
        const op = ops[0];
        if (op === 'reject') { unwind('Отказ'); snap('Отказ: не хватает ' + fmt(need - w.bal.payer), 'payer'); return 'stop'; }
        if (wd.topup) { w.bal.payer += A; w.start.payer += A; snap('Пополнили на ' + fmt(A), 'payer'); continue; }
        if (op === 'wait24') { unwind('Отказ'); snap('Прошли сутки: отказ', 'payer'); return 'stop'; }
        snap('Операция ждёт пополнения. Срока нет', 'payer'); return 'stuck';
      }
      if (s.t === 'limit') {
        const need = amt(p, s, w.k), left = p.limit - w.preUsed - w.used;
        if (need <= left) { w.used += need; snap(`Лимит: осталось ${fmt(left)}, хватает`, 'bank'); continue; }
        snap(`Лимит: осталось ${fmt(left)}, а нужно ${fmt(need)}`, 'bank');
        if (!(withFault && f.type === 'limit')) { unwind('Отказ'); snap('Отказ: превышен лимит', 'bank'); return 'stop'; }
        if (!ops) return 'pause';
        if (ops[0] === 'reject' || left <= 0) { unwind('Отказ'); snap('Отказ: превышен лимит', 'bank'); return 'stop'; }
        w.k = left / need; w.used += left; snap('Возвращаем только ' + fmt(left), 'bank'); continue;
      }
      if (s.t === 'hold') {
        const x = amt(p, s, w.k);
        w.bal.payer -= x; w.frozen += x;
        snap(`${p.bank}: заморожено ${fmt(x)}${w.bal.payer < 0 ? ', счёт в минусе' : ''}`, 'bank'); continue;
      }
      if (s.t === 'settle') {
        const x = amt(p, s, w.k), take = Math.min(w.frozen, x);
        w.frozen -= take; w.bal.payer -= x - take; w.paid += x;
        snap(`${p.bank}: списано ${fmt(x)} окончательно`, 'bank'); continue;
      }
      if (s.t === 'call') {
        if (!(withFault && faultHere(s))) { effect(s); continue; }
        faultUsed = true;
        if (f.type === 'timeout') {
          w.tags[s.id] = 'ждём ответ'; snap('Запрос ушёл: ' + s.party, s.id);
          if (!ops) { w.tags[s.id] = 'молчит'; snap(s.party + ' молчит', s.id); return 'pause'; }
          if (wd.processed) effect(s);
          w.tags[s.id] = wd.processed ? 'выполнил, ответ потерялся' : 'не получил';
          snap(wd.processed ? s.party + ': выполнено, но ответ потерялся' : s.party + ' запрос не получил', s.id);
          let go = false;
          for (const op of ops) {
            if (op === 'refund') { cancel('Возврат', s); return 'stop'; }
            if (op === 'wait') {
              if (wd.processed && wd.back) { snap('Пришёл запоздалый ответ', s.id); go = true; break; }
              w.tags[s.id] = wd.back ? 'ничего не получал' : 'лежит';
              snap(wd.processed ? s.party + ' лежит, ответа нет' : 'Ответа не будет: ' + s.party + ' ничего не получал', s.id);
            }
            if (op === 'retry') {
              if (wd.back) { effect(s, wd.processed); go = true; break; }
              w.tags[s.id] = 'лежит'; snap('Повтор тоже без ответа', s.id);
            }
            if (op === 'retryIdem') {
              if (wd.back) { if (wd.processed) snap(s.party + ' узнал ключ: «уже выполнено»', s.id); else effect(s); go = true; break; }
              w.tags[s.id] = 'лежит'; snap('Повтор тоже без ответа', s.id);
            }
            if (op === 'inquire') {
              if (wd.back) {
                snap(s.party + ' ответил на запрос статуса', s.id);
                if (!wd.processed) { cancel('Возврат', s); return 'stop'; }
                go = true; break;
              }
              w.tags[s.id] = 'лежит'; snap('На запрос статуса тоже тишина', s.id);
            }
            if (op === 'reverse') { cancel('Возврат', s); return 'stop'; }
            if (op === 'recon') {
              snap('Вечером сверили реестры: ' + s.party, s.id);
              if (!wd.processed) { cancel('Возврат', s); return 'stop'; }
              go = true; break;
            }
          }
          if (!go) return 'stuck';
          w.tags[s.id] = s.eff === 'credit' ? 'зачислил' : 'одобрил';
          continue;
        }
        if (f.type === 'decline') {
          w.tags[s.id] = 'ошибка'; snap(s.party + ': ошибка', s.id);
          if (!ops) return 'pause';
          let go = false, tries = 0;
          for (const op of ops) {
            if (op === 'retry') {
              tries++;
              if (wd.temporary) { snap('Повтор прошёл', s.id); effect(s); go = true; break; }
              snap('Снова отказ', s.id);
            }
            if (op === 'refund' || op === 'reverse') { cancel('Отказ', s); return 'stop'; }
            if (op === 'skip') { w.tags[s.id] = 'ошибка пропущена'; snap('Ошибку пропустили, идём дальше', s.id); go = true; break; }
          }
          if (!go) { snap('Повторяем без конца', s.id); return 'stuck'; }
          continue;
        }
      }
    }
    w.status = 'Успешно';
    return 'ok';
  }

  let r;
  if (f.type === 'double') {
    snap('Первый запрос', 'payer'); pass(false);
    snap('Пришёл второй такой же запрос', 'payer');
    if (!ops) { w.paused = true; return w; }
    const op = ops[0], usedBefore = w.used;
    const again = () => { w.preUsed += usedBefore; w.used = 0; return pass(false); };
    if (op === 'both') r = again();
    if (op === 'uiLock') {
      if (wd.src === 'click') snap('Кнопка неактивна, второго запроса нет', 'payer');
      else { snap(wd.src === 'net' ? 'Приложение повторило запрос в обход кнопки' : 'Форму открыли заново', 'payer'); r = again(); }
    }
    if (op === 'dedup') { w.refused = true; snap('Отклонили: такая же была 5 минут назад', 'payer'); }
    if (op === 'idem') {
      if (wd.src === 'intent') { snap('Новая форма, новый ключ: новая операция', 'payer'); r = again(); }
      else snap('Тот же ключ: вернули первую операцию', 'payer');
    }
  } else {
    snap('Старт: ' + fmt(A), 'payer');
    r = pass(true);
    if (r === 'pause') { w.paused = true; return w; }
  }
  if (r === 'stuck') w.stuck = true; else w.final = true;
  const last = w.steps[w.steps.length - 1];
  if (!w.stuck && w.owed > w.paid) last.loss = w.owed - w.paid;
  if (w.stuck) last.stuck = true;
  return w;
}

// ---------- Эталон: как процесс идёт без поломок ----------
export function reference(p) {
  const f = { id: 'ref', type: 'none', start: 3 * p.amount, expect: [1] };
  const w = run(p, f, [], {});
  const d = {};
  for (const k of Object.keys(w.bal)) d[k] = w.bal[k] - w.start[k];
  return { delta: d, w };
}

// ---------- Проверки: одни и те же для любого процесса ----------
export function check(p, f, wd, w, ref) {
  const out = [];
  const exp = wd.expect || f.expect || [0, 1];
  const names = { payer: p.payer };
  for (const r of p.recipients) names[r.id] = r.name;
  const delta = {};
  for (const k of Object.keys(w.bal)) delta[k] = w.bal[k] - w.start[k] + (k === 'payer' ? w.frozen : 0);
  const debited = -delta.payer;

  if (w.stuck) {
    out.push(w.frozen ? `Тупик: ${fmt(w.frozen)} заморожены, выхода нет`
      : debited > 0 ? `Тупик: ${fmt(debited)} уже списаны, итог неизвестен` : 'Тупик: операция висит без срока');
  } else {
    if (w.frozen) out.push('Деньги остались замороженными: ' + fmt(w.frozen));
    const diff = n => Object.keys(delta).reduce((a, k) => a + Math.abs(delta[k] - n * (ref.delta[k] || 0)), 0);
    const n = exp.reduce((b, x) => (diff(x) <= diff(b) ? x : b), exp[0]);
    if (diff(n) > 0) {
      for (const k of Object.keys(delta)) {
        const want = n * (ref.delta[k] || 0), got = delta[k];
        if (got === want) continue;
        if (k === 'payer') out.push(`${names[k]}: списано ${fmt(-got)} вместо ${fmt(-want)}`);
        else out.push(`${names[k]}: пришло ${fmt(got)} вместо ${fmt(want)}`);
      }
      if (w.refused && n > 1) out.push('Нужная операция отклонена');
    }
    if (w.owed > w.paid) out.push(`${p.bank} потерял ${fmt(w.owed - w.paid)}`);
    if (w.paid > w.owed && delta.payer < 0 && w.credited < w.paid) out.push(`${p.bank} оплатил ${fmt(w.paid - w.owed)}, которые никто не получил`);
  }
  if (w.bal.payer < 0) out.push(`${p.payer}: минус ${fmt(-w.bal.payer)} без договора`);
  if (p.limit && w.pre0 + w.credited > p.limit) out.push(`Вернули больше, чем оплачено: ${fmt(w.pre0 + w.credited)} из ${fmt(p.limit)}`);
  if (w.status === 'Возврат' && w.credited > 0) out.push('Написали «возврат», а деньги ушли');
  return [...new Set(out)];
}

// ---------- Оценка решения во всех вариантах ----------
export function decisionOps(p, f) {
  if (f.noChoice) return [];
  const d = p.decisions[f.id];
  if (!d || !Array.isArray(d.ops) || !d.ops.length) return null;
  return SINGLE.has(f.type) ? d.ops.slice(0, 1) : d.ops;
}
export function evaluate(p, f, ops, ref = reference(p)) {
  if (ops === undefined) ops = decisionOps(p, f);
  if (ops === null) return null;
  const rs = f.worlds.map(wd => { const w = run(p, f, ops, wd); return { wd, w, issues: check(p, f, wd, w, ref) }; });
  return { ops, rs, bad: rs.filter(r => r.issues.length).length };
}
// Найти решения из готовых, которые выдерживают все варианты
export function goodPresets(p, f) {
  const ref = reference(p);
  return (PRESETS[f.type] || []).filter(ops => evaluate(p, f, ops, ref).bad === 0);
}

// ---------- Выход: тест-кейсы, sequence, журнал ----------
const describeEnd = (p, w) => {
  const parts = [`${p.payer}: ${fmt(w.bal.payer)}`];
  for (const r of p.recipients) parts.push(`${r.name}: ${fmt(w.bal[r.id])}`);
  if (w.frozen) parts.push(`заморожено ${fmt(w.frozen)}`);
  return parts.join('; ') + `; статус «${w.status}»`;
};
// Правильный итог: что должно получиться при любом решении
export function expectedText(p, f, wd, ref = reference(p)) {
  const exp = wd.expect || f.expect || [0, 1];
  const gets = n => p.recipients.filter(r => ref.delta[r.id]).map(r => `${r.name} +${fmt(n * ref.delta[r.id])}`).join(', ');
  const parts = exp.map(n => n === 0 ? `${p.payer}: деньги на месте` : (n > 1 ? `${n} операции: ` : '') + gets(n));
  return (parts.length > 1 ? 'Либо ' + parts.join('; либо ') : parts[0]) + '. Ничего не заморожено, банк не платит из своих.';
}
export function testCases(p) {
  const ref = reference(p), out = [];
  let i = 1;
  for (const f of faultsFor(p)) {
    const ev = evaluate(p, f, undefined, ref);
    for (const wd of f.worlds) {
      const r = ev && ev.rs.find(x => x.wd === wd);
      out.push({
        id: 'TC-' + String(i++).padStart(2, '0'),
        fault: f.title,
        given: `${p.payer}: ${fmt(f.start)}. Операция ${fmt(p.amount)}.`,
        when: `${f.title}: ${wd.name.toLowerCase()}`,
        decision: ev ? opsLabel(f.type, ev.ops) : f.noChoice ? '—' : 'не выбрано',
        then: expectedText(p, f, wd, ref),
        now: r ? describeEnd(p, r.w) : '—',
        ok: r ? r.issues.length === 0 : null,
        issues: r ? r.issues : [],
      });
    }
  }
  return out;
}
const mm = s => String(s).replace(/[;:#\n]/g, ' ').trim();
export function mermaid(p) {
  const L = ['sequenceDiagram', `  participant P as ${mm(p.payer)}`, `  participant B as ${mm(p.bank)}`];
  const ext = [...new Set(p.steps.filter(s => s.t === 'call').map(s => s.party))];
  ext.forEach((e, i) => L.push(`  participant E${i} as ${mm(e)}`));
  p.recipients.forEach((r, i) => L.push(`  participant R${i} as ${mm(r.name)}`));
  L.push(`  P->>B: Операция ${mm(fmt(p.amount))}`);
  for (const s of p.steps) {
    const x = mm(fmt(amt(p, s)));
    if (s.t === 'check') L.push(`  B->>B: Проверить остаток ${x}`);
    if (s.t === 'limit') L.push(`  B->>B: Проверить лимит возврата ${x}`);
    if (s.t === 'hold') L.push(`  B->>P: Заморозить ${x}`);
    if (s.t === 'settle') L.push(`  B->>B: Списать ${x} окончательно`);
    if (s.t === 'call') {
      const e = 'E' + ext.indexOf(s.party);
      if (s.eff === 'credit') {
        const ri = p.recipients.findIndex(r => r.id === s.to);
        L.push(`  B->>${e}: Запрос на зачисление ${x}`, `  ${e}->>R${ri}: Зачислить ${x}`, `  ${e}-->>B: Ответ`);
      } else L.push(`  B->>${e}: Запрос проверки`, `  ${e}-->>B: Одобрено`);
      const tf = p.decisions['timeout:' + s.id], df = p.decisions['decline:' + s.id];
      if (tf && tf.ops && tf.ops.length) L.push(`  Note over B,${e}: Нет ответа → ${mm(opsLabel('timeout', tf.ops))}`);
      if (df && df.ops && df.ops.length) L.push(`  Note over B,${e}: Ошибка → ${mm(opsLabel('decline', df.ops))}`);
    }
  }
  L.push('  B-->>P: Статус');
  return L.join('\n');
}
export function decisionLog(p) {
  const ref = reference(p);
  return faultsFor(p).map(f => {
    const ev = evaluate(p, f, undefined, ref);
    const d = p.decisions[f.id] || {};
    return {
      fault: f.title, type: f.type, noChoice: !!f.noChoice,
      decision: ev ? (f.noChoice ? '—' : opsLabel(f.type, ev.ops)) : 'не выбрано',
      why: d.why || '',
      passed: ev ? ev.rs.length - ev.bad : 0, total: f.worlds.length, chosen: !!ev,
      issues: ev ? [...new Set(ev.rs.flatMap(r => r.issues))] : [],
    };
  });
}
export function markdown(p) {
  const st = p.steps.map((s, i) => `${i + 1}. ${BLOCKS[s.t]}${s.t === 'call' ? `: ${s.party} (${EFFECTS[s.eff]}${s.eff === 'credit' ? ' → ' + recName(p, s.to) : ''})` : ''}${s.pct !== 100 ? `, ${s.pct}%` : ''}`).join('\n');
  let t = `# ${p.name}\n\nСумма: ${fmt(p.amount)}. Участники: ${p.payer} → ${p.bank} → ${p.recipients.map(r => r.name).join(', ')}\n\n## Шаги\n${st}\n\n## Решения по сбоям\n\n| Поломка | Решение | Почему | Проверка |\n|---|---|---|---|\n`;
  for (const d of decisionLog(p)) t += `| ${d.fault} | ${d.decision} | ${d.why || '—'} | ${d.chosen ? `${d.passed} из ${d.total}` : '—'}${d.issues.length ? ': ' + d.issues.join('; ') : ''} |\n`;
  t += `\n## Схема\n\n\`\`\`mermaid\n${mermaid(p)}\n\`\`\`\n\n## Тест-кейсы\n\n| ID | Дано | Когда | Решение | Ожидаем | Сейчас |\n|---|---|---|---|---|---|\n`;
  for (const c of testCases(p)) t += `| ${c.id} | ${c.given} | ${c.when} | ${c.decision} | ${c.then} | ${c.ok === null ? '—' : c.ok ? 'проходит' : 'падает: ' + c.issues.join('; ')} |\n`;
  return t;
}

// ---------- Шаблоны ----------
export const TEMPLATES = [
  {
    tpl: 'phone', name: 'Перевод другу по номеру', payer: 'Клиент', bank: 'Мой банк', amount: 50000,
    recipients: [{ id: 'r1', name: 'Друг' }],
    steps: [{ id: 's1', t: 'check' }, { id: 's2', t: 'call', party: 'СМП', eff: 'approve' }, { id: 's3', t: 'hold' },
      { id: 's4', t: 'call', party: 'Банк друга', eff: 'credit', to: 'r1' }, { id: 's5', t: 'settle' }],
  },
  {
    tpl: 'transfer', name: 'Перевод в другой банк', payer: 'Клиент', bank: 'Банк А', amount: 100000,
    recipients: [{ id: 'r1', name: 'Получатель' }],
    steps: [{ id: 's1', t: 'check' }, { id: 's2', t: 'hold' }, { id: 's3', t: 'call', party: 'Банк Б', eff: 'credit', to: 'r1' }, { id: 's4', t: 'settle' }],
  },
  {
    tpl: 'market', name: 'Оплата на маркетплейсе', payer: 'Покупатель', bank: 'Банк покупателя', amount: 50000,
    recipients: [{ id: 'r1', name: 'Продавец' }, { id: 'r2', name: 'Маркетплейс' }],
    steps: [{ id: 's1', t: 'check' }, { id: 's2', t: 'call', party: 'Антифрод', eff: 'approve' }, { id: 's3', t: 'hold' },
      { id: 's4', t: 'call', party: 'Банк продавца', eff: 'credit', to: 'r1', pct: 95 },
      { id: 's5', t: 'call', party: 'Банк маркетплейса', eff: 'credit', to: 'r2', pct: 5 }, { id: 's6', t: 'settle' }],
  },
  {
    tpl: 'qr', name: 'Частичный возврат по QR', payer: 'Магазин', bank: 'Банк магазина', amount: 30000, limit: 100000,
    recipients: [{ id: 'r1', name: 'Покупатель' }],
    steps: [{ id: 's1', t: 'call', party: 'Платёжная система', eff: 'approve' }, { id: 's2', t: 'limit' }, { id: 's3', t: 'check' },
      { id: 's4', t: 'hold' }, { id: 's5', t: 'call', party: 'Банк покупателя', eff: 'credit', to: 'r1' }, { id: 's6', t: 'settle' }],
  },
  {
    tpl: 'empty', name: 'Новый процесс', payer: 'Плательщик', bank: 'Его банк', amount: 10000,
    recipients: [{ id: 'r1', name: 'Получатель' }],
    steps: [{ id: 's1', t: 'hold' }, { id: 's2', t: 'call', party: 'Внешняя система', eff: 'credit', to: 'r1' }, { id: 's3', t: 'settle' }],
  },
];
export function fromTemplate(tplId) {
  const t = TEMPLATES.find(x => x.tpl === tplId) || TEMPLATES.find(x => x.tpl === 'transfer');
  return normalize({ ...JSON.parse(JSON.stringify(t)), id: newId('p'), decisions: {}, off: [], updated: Date.now() });
}
