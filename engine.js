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
  notify: 'Уведомить клиента',
};
export const EFFECTS = { credit: 'зачисляет', approve: 'только проверяет' };
// Процесс без денег (заявка): те же блоки, другой смысл
export const KINDS = { money: 'С деньгами', request: 'Без денег: заявка' };
const BLOCKS_REQ = {
  hold: 'Сохранить заявку',
  call: 'Запрос во внешнюю систему',
  settle: 'Зафиксировать решение',
  notify: 'Уведомить клиента',
};
const EFFECTS_REQ = { approve: 'проверяет', credit: 'создаёт запись' };
export const isReq = p => p && p.kind === 'request';
export const blocksOf = p => isReq(p) ? BLOCKS_REQ : BLOCKS;
export const effectsOf = p => isReq(p) ? EFFECTS_REQ : EFFECTS;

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
  crash: {
    nothing: 'Ничего: процесс просто прерван',
    restart: 'Начать операцию заново',
    resume: 'Продолжить с места остановки по журналу',
    resumeIdem: 'Продолжить по журналу, повтор с ключом операции',
    rollback: 'Откатить незавершённое: разморозить и вернуть',
    recon: 'Сверить состояние с банком, потом продолжить',
  },
};
const OPS_REQ = {
  timeout: { refund: 'Закрыть заявку с отказом', reverse: 'Отменить созданные записи и отказать' },
  decline: { refund: 'Закрыть заявку с отказом', reverse: 'Отменить созданные записи и отказать', skip: 'Пропустить ошибку и одобрить дальше' },
  double: { both: 'Принять обе заявки', dedup: 'Отклонять одинаковые 5 минут', idem: 'Ключ заявки' },
  crash: { rollback: 'Откатить незавершённое: закрыть заявку', recon: 'Сверить состояние с системами, потом продолжить', restart: 'Подать заявку заново' },
};
export const opName = (type, op, p) => (isReq(p) && OPS_REQ[type] && OPS_REQ[type][op]) || OPS[type][op] || op;
// Одиночные операции: после них дальше по списку не идём
const SINGLE = new Set(['double', 'funds', 'limit', 'crash']);

export const PRESETS = {
  timeout: [['refund'], ['retry'], ['retryIdem'], ['wait'], ['inquire', 'recon'], ['inquire', 'recon', 'reverse']],
  decline: [['refund'], ['retry'], ['skip'], ['retry', 'refund'], ['retry', 'reverse']],
  double: [['both'], ['uiLock'], ['dedup'], ['idem']],
  funds: [['reject'], ['waitForever'], ['wait24']],
  limit: [['reject'], ['partial']],
  crash: [['nothing'], ['restart'], ['resume'], ['resumeIdem'], ['rollback'], ['recon']],
};
export const opsLabel = (type, ops, p) => ops.map((o, i) => { const t = opName(type, o, p); return i ? t[0].toLowerCase() + t.slice(1) : t; }).join(', потом ');

// ---------- Модель ----------
let seq = 0;
export const newId = p => p + Date.now().toString(36) + (seq++).toString(36);

export function normalize(proc) {
  const p = JSON.parse(JSON.stringify(proc));
  p.kind = p.kind === 'request' ? 'request' : 'money';
  const R = p.kind === 'request';
  p.amount = R ? 1 : Math.max(1, Math.round(+p.amount || 1));
  p.recipients = (p.recipients || []).filter(r => r && r.id);
  if (!p.recipients.length) p.recipients = [{ id: 'r1', name: R ? 'Запись' : 'Получатель' }];
  p.steps = (p.steps || []).filter(s => s && blocksOf(p)[s.t]);
  for (const s of p.steps) {
    if (!s.id) s.id = newId('s');
    s.pct = R ? 100 : Math.min(100, Math.max(1, Math.round(+s.pct || 100)));
    if (s.t === 'call') {
      s.party = s.party || 'Внешняя система';
      s.eff = EFFECTS[s.eff] ? s.eff : 'credit';
      if (s.eff === 'credit' && !p.recipients.some(r => r.id === s.to)) s.to = p.recipients[0].id;
    }
  }
  p.limit = p.limit && !R ? Math.max(1, Math.round(+p.limit)) : 0;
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
  // одинаковые названия систем различаем номером шага
  const calls = p.steps.filter(s => s.t === 'call');
  const label = s => calls.filter(c => c.party === s.party).length > 1 ? `${s.party} (шаг ${p.steps.indexOf(s) + 1})` : s.party;
  for (const s of p.steps) {
    if (s.t !== 'call') continue;
    const did = s.eff === 'credit' ? (isReq(p) ? 'Создал запись' : 'Зачислил') : 'Одобрил';
    F.push({
      id: 'timeout:' + s.id, type: 'timeout', step: s.id, title: 'Нет ответа: ' + label(s),
      q: label(s) + ' молчит. Что делаем?', expect: [0, 1], start,
      worlds: [
        { id: 'pb', name: did + ', связь вернулась', processed: true, back: true },
        { id: 'pd', name: did + ', лежит до вечера', processed: true, back: false },
        { id: 'nb', name: 'Не получил, связь вернулась', processed: false, back: true },
        { id: 'nd', name: 'Не получил, лежит до вечера', processed: false, back: false },
      ],
    });
    F.push({
      id: 'decline:' + s.id, type: 'decline', step: s.id, title: 'Отказ: ' + label(s),
      q: label(s) + ' ответил ошибкой. Что делаем?', expect: [0, 1], start,
      worlds: [
        { id: 'tmp', name: 'Временная ошибка', temporary: true },
        { id: 'fin', name: 'Окончательный отказ', temporary: false },
      ],
    });
  }
  // падение нашего сервера: после шагов, которые меняют деньги
  p.steps.forEach((s, i) => {
    if (i === p.steps.length - 1) return;
    if (!(s.t === 'hold' || (s.t === 'call' && s.eff === 'credit'))) return;
    const held = isReq(p) ? 'сохранения заявки' : 'заморозки';
    const what = s.t === 'hold' ? held : `«${label(s)}»`;
    F.push({
      id: 'crash:' + s.id, type: 'crash', step: s.id, title: 'Сбой сервера после ' + what,
      q: `Наш сервер упал сразу после ${s.t === 'hold' ? held : 'запроса «' + label(s) + '»'} и перезапустился. Что делает процесс?`, expect: [0, 1], start,
      worlds: [
        { id: 'log', name: 'Шаг успел записаться в журнал', logged: true },
        { id: 'nolog', name: 'Шаг прошёл, но в журнал не попал', logged: false },
      ],
    });
  });
  F.push({
    id: 'double', type: 'double', title: isReq(p) ? 'Двойная заявка' : 'Двойной запрос', q: isReq(p) ? 'Пришла вторая такая же заявка. Что делаем?' : 'Пришёл второй такой же запрос. Что делаем?', start,
    worlds: [
      { id: 'click', name: 'Двойной клик', src: 'click', expect: [1] },
      { id: 'net', name: 'Приложение само повторило', src: 'net', expect: [1] },
      { id: 'intent', name: isReq(p) ? 'Нужны были две заявки' : 'Нужно было два раза', src: 'intent', expect: [2] },
    ],
  });
  if (isReq(p)) return F.filter(f => !p.off.includes(f.id));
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
  const A = p.amount, R = isReq(p);
  const w = {
    start: { payer: f.start }, bal: { payer: f.start }, frozen: 0, owed: 0, paid: 0,
    used: 0, preUsed: 0, credited: 0, k: 1, status: 'В обработке',
    final: false, stuck: false, paused: false, refused: false, tags: {}, steps: [], legs: [],
    told: 0, skipped: [],
  };
  for (const r of p.recipients) { w.bal[r.id] = 0; w.start[r.id] = 0; }
  if (f.type === 'limit' && wd.over) { w.preUsed = Math.max(0, p.limit - Math.round(A * 0.5)); }
  w.pre0 = w.preUsed;
  const snap = (t, hot) => w.steps.push({ t, hot: hot || '', bal: { ...w.bal }, frozen: w.frozen, tags: { ...w.tags }, loss: 0, told: w.told });
  const unwind = st => {
    if (w.frozen) {
      const x = w.frozen; w.bal.payer += x; w.frozen = 0;
      snap(R ? `Заявка закрыта: «${st === 'Возврат' ? 'Отказ' : st}»` : 'Разморожено и возвращено: ' + fmt(x), R ? 'bank' : 'payer');
    }
    w.used = 0; w.status = st;
  };
  const created = (s, again) => R ? `${s.party}: создан${again ? ' ещё один' : ''} ${recName(p, s.to).toLowerCase()}` : `${s.party}: ${again ? 'ещё ' : ''}зачислено ${fmt(amt(p, s, w.k))} → ${recName(p, s.to)}`;
  const effect = (s, again) => {
    if (s.eff === 'credit') {
      const x = amt(p, s, w.k);
      w.bal[s.to] += x; w.owed += x; w.credited += x; w.tags[s.id] = R ? 'создал' : 'зачислил'; w.legs.push({ s, x });
      snap(created(s, again), s.to);
    } else { w.tags[s.id] = 'одобрил'; snap(s.party + ': одобрено', s.id); }
  };
  // отмена: с откатом прошлых зачислений, если в решении есть «reverse»
  const cancel = (st, s) => {
    if (ops && ops.includes('reverse')) {
      for (const l of w.legs) if (l.s.id !== s.id) {
        w.bal[l.s.to] -= l.x; w.owed -= l.x; w.credited -= l.x; w.tags[l.s.id] = 'отменил';
        snap(R ? `${l.s.party}: ${recName(p, l.s.to).toLowerCase()} отменён` : `${l.s.party}: зачисление ${fmt(l.x)} отменено`, l.s.to);
      }
      w.legs = w.legs.filter(l => l.s.id === s.id);
    }
    unwind(st);
  };
  let faultUsed = false;
  const faultHere = s => !faultUsed && f.step === s.id && (f.type === 'timeout' || f.type === 'decline');
  // падение нашего сервера сразу после шага s
  const crashAfter = s => {
    faultUsed = true;
    snap('Наш сервер упал', 'bank');
    if (!ops) return 'pause';
    const op = ops[0], who = s.t === 'call' ? s.party : 'ядром банка';
    snap('Сервер перезапустился', 'bank');
    const redo = () => {
      if (s.t === 'hold') { const x = amt(p, s, w.k); w.bal.payer -= x; w.frozen += x; snap(R ? `${p.bank}: сохранена ещё одна заявка` : `${p.bank}: заморожено ещё ${fmt(x)}`, 'bank'); }
      else effect(s, true);
    };
    if (op === 'nothing') { snap('Операцию никто не продолжил', 'bank'); return 'stuck'; }
    if (op === 'restart') { snap(R ? 'Заявку подали заново' : 'Операцию начали заново', 'payer'); return 'restart'; }
    if (op === 'rollback') { snap('Откатываем незавершённое', 'bank'); unwind('Возврат'); return 'stop'; }
    if (op === 'recon') { snap(`Сверились с ${who}: шаг уже выполнен, идём дальше`, 'bank'); return 'cont'; }
    if (wd.logged) { snap('По журналу: шаг выполнен, идём дальше', 'bank'); return 'cont'; }
    if (op === 'resumeIdem') { snap(`Повтор с тем же ключом: ${who} ответил «уже выполнено»`, 'bank'); return 'cont'; }
    snap('В журнале шага нет: выполняем его ещё раз', 'bank'); redo(); return 'cont';
  };
  const crashHere = (withFault, s) => withFault && !faultUsed && f.type === 'crash' && f.step === s.id;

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
        snap(R ? `${p.bank}: заявка сохранена, «На рассмотрении»` : `${p.bank}: заморожено ${fmt(x)}${w.bal.payer < 0 ? ', счёт в минусе' : ''}`, 'bank');
        if (crashHere(withFault, s)) { const c = crashAfter(s); if (c !== 'cont') return c; }
        continue;
      }
      if (s.t === 'settle') {
        const x = amt(p, s, w.k), take = Math.min(w.frozen, x);
        w.frozen -= take; w.bal.payer -= x - take; w.paid += x;
        snap(R ? `${p.bank}: решение зафиксировано, «Одобрено»` : `${p.bank}: списано ${fmt(x)} окончательно`, 'bank'); continue;
      }
      if (s.t === 'notify') {
        w.told++;
        snap(R ? 'Клиенту отправлено: «Заявка одобрена»' : 'Клиенту отправлено: «Операция выполнена»', 'payer'); continue;
      }
      if (s.t === 'call') {
        if (!(withFault && faultHere(s))) {
          effect(s);
          if (crashHere(withFault, s)) { const c = crashAfter(s); if (c !== 'cont') return c; }
          continue;
        }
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
            if (op === 'skip') { w.tags[s.id] = 'ошибка пропущена'; if (s.eff === 'approve') w.skipped.push(s.party); snap('Ошибку пропустили, идём дальше', s.id); go = true; break; }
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
    snap(R ? 'Первая заявка' : 'Первый запрос', 'payer'); pass(false);
    snap(R ? 'Пришла вторая такая же заявка' : 'Пришёл второй такой же запрос', 'payer');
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
      if (wd.src === 'intent') { snap(R ? 'Новая форма, новый ключ: новая заявка' : 'Новая форма, новый ключ: новая операция', 'payer'); r = again(); }
      else snap(R ? 'Тот же ключ: вернули первую заявку' : 'Тот же ключ: вернули первую операцию', 'payer');
    }
  } else {
    snap(R ? `${p.payer} отправил заявку` : 'Старт: ' + fmt(A), 'payer');
    r = pass(true);
    if (r === 'pause') { w.paused = true; return w; }
    if (r === 'restart') r = pass(false);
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
// общая проверка уведомлений: клиенту не сообщили неверный итог и не засыпали дублями
function checkTold(p, w, n, out) {
  if (!p.steps.some(s => s.t === 'notify') || w.stuck) return;
  const okTxt = isReq(p) ? '«заявка одобрена»' : '«операция выполнена»';
  if (w.told && w.status !== 'Успешно') out.push(`Клиенту сообщили ${okTxt}, а итог другой`);
  else if (w.told > Math.max(1, n)) out.push(`Клиент получил ${w.told} уведомления вместо ${Math.max(1, n)}`);
}
function checkReq(p, f, wd, w, ref) {
  const out = [], exp = wd.expect || f.expect || [0, 1];
  const recs = p.recipients.map(r => ({ r, got: w.bal[r.id] - w.start[r.id], one: ref.delta[r.id] || 0 }));
  const made = recs.reduce((a, x) => a + x.got, 0);
  if (w.stuck) {
    out.push(made ? 'Тупик: запись уже создана, а заявка висит без срока' : 'Тупик: заявка висит «На рассмотрении» без срока');
    return out;
  }
  if (w.frozen) out.push(w.status === 'Успешно' ? `Осталась лишняя открытая заявка: ${w.frozen}` : 'Заявка осталась открытой: ни одобрения, ни отказа');
  const diff = n => recs.reduce((a, x) => a + Math.abs(x.got - n * x.one), 0);
  const n = exp.reduce((b, x) => (diff(x) <= diff(b) ? x : b), exp[0]);
  for (const x of recs) {
    const want = n * x.one;
    if (x.got > want) out.push(`${x.r.name}: создано ${x.got} вместо ${want}`);
    else if (x.got < want) out.push(want === 1 ? `Заявка одобрена, а ${x.r.name.toLowerCase()} не создан` : `${x.r.name}: создано ${x.got} вместо ${want}`);
  }
  if (w.status !== 'Успешно' && made > 0) out.push(`Клиенту отказали, а ${recs.find(x => x.got > 0).r.name.toLowerCase()} создан`);
  if (w.status === 'Успешно' && w.skipped.length) out.push(`Одобрено без проверки: ${[...new Set(w.skipped)].join(', ')}`);
  if (w.refused && n > 1) out.push('Нужная заявка отклонена');
  checkTold(p, w, n, out);
  return [...new Set(out)];
}
export function check(p, f, wd, w, ref) {
  if (isReq(p)) return checkReq(p, f, wd, w, ref);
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
  if (!w.stuck) checkTold(p, w, w.status === 'Успешно' ? Math.max(...exp) : 0, out);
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
// ---------- Экран клиента: что человек увидит при поломке ----------
const TECH = [
  [/\b[45]\d\d\b/, 'код ответа сервера'],
  [/https?:\/\/|www\.|\b[\w-]+\.(?:kz|com|ru|net|org|io|local|internal)\b/i, 'адрес сервиса'],
  [/[{}\[\]<>]|\\n/, 'кусок ответа сервера'],
  [/\b(?:error|exception|internal|server|null|undefined|timeout|stack|trace|sql|json|post|get|api|http|status|path|timestamp)\b/i, 'технический термин'],
  [/\b[A-Z][a-z]+[A-Z]\w*|#\w+\(|\w+\.\w+\(/, 'имя класса или метода'],
];
const SAYS = {
  ok: /успешно|выполнен|отправлен|зачислен|готово|доставлен|прош[её]л|одобрен/i,
  back: /верн[её]м|вернул|возвращ|разморож/i,
  fail: /не удалось|ошибк|отклон|отказ|не выполн|не прош|не одобр/i,
  next: /попробуй|повтор|позже|обратит|поддержк|ожида|подожд|сообщим|уведом|пополн|провер|придёт|придет|вернётся|вернется/i,
  ref: /(?:код|номер)\s+(?:обращения|операции)/i,
};
// итог операции в каждом варианте: 'ok' | 'back' | 'wait'
const outcome = r => r.w.stuck ? 'wait' : r.w.status === 'Успешно' ? 'ok' : 'back';
export function screenCheck(p, f, ev, msg) {
  const t = String(msg || '').trim(), issues = [], hints = [];
  if (!t) return { issues: ['Не описано, что увидит клиент'], hints, empty: true };
  const tech = [...new Set(TECH.filter(([re]) => re.test(t)).map(([, n]) => n))];
  if (tech.length) issues.push('Технические детали на экране: ' + tech.join(', '));
  if (t.length > 180) issues.push(`Слишком длинно: ${t.length} символов, клиент не дочитает`);
  if (ev && ev.rs.length) {
    const out = ev.rs.map(outcome), n = out.length;
    const cnt = k => out.filter(x => x === k).length;
    if (SAYS.ok.test(t) && !SAYS.fail.test(t) && cnt('ok') < n) issues.push(`Обещает успех, а в ${n - cnt('ok')} из ${n} случаев операция не прошла или ещё висит`);
    if (SAYS.back.test(t) && cnt('back') < n) issues.push(`Обещает возврат, а в ${n - cnt('back')} из ${n} случаев деньги не вернулись`);
    if (SAYS.fail.test(t) && !SAYS.back.test(t) && cnt('ok') === n) issues.push('Пугает ошибкой, хотя операция прошла');
  }
  const allOk = ev && ev.rs.length && ev.rs.every(r => outcome(r) === 'ok') && f.type !== 'double';
  if (!allOk && !SAYS.next.test(t)) issues.push('Не сказано, что клиенту делать дальше');
  if (!SAYS.ref.test(t)) hints.push('Добавьте код обращения: по нему поддержка найдёт операцию');
  return { issues, hints, empty: false };
}
// безопасный текст под итог выбранного решения
export function suggestMsg(p, f, ev) {
  const code = 'Код обращения: 4821-7730.';
  if (isReq(p)) {
    if (f.type === 'double') return `Такая заявка уже отправлена, вторую мы не создали. Если нужна ещё одна, подайте её заново. ${code}`;
    const o = ev && ev.rs.length ? new Set(ev.rs.map(outcome)) : new Set(['wait']);
    if (o.size === 1 && o.has('back')) return `Не удалось рассмотреть заявку. Попробуйте подать её позже или обратитесь в поддержку. ${code}`;
    if (o.size === 1 && o.has('ok')) return `Заявка одобрена. ${code}`;
    return `Заявка на рассмотрении. Сообщим решение до конца дня. ${code}`;
  }
  if (f.type === 'funds') return `Недостаточно средств. Пополните счёт и повторите перевод. ${code}`;
  if (f.type === 'limit') return `Вернуть можно не больше оплаченной суммы. Проверьте сумму или обратитесь в поддержку. ${code}`;
  if (f.type === 'double') return `Такой перевод уже отправлен, повторно деньги не списаны. Если нужен второй перевод, создайте его заново. ${code}`;
  const out = ev && ev.rs.length ? new Set(ev.rs.map(outcome)) : new Set(['wait']);
  if (out.size === 1 && out.has('back')) return `Не удалось выполнить операцию. Деньги вернулись на счёт. Попробуйте позже. ${code}`;
  if (out.size === 1 && out.has('ok')) return `Операция выполнена. ${code}`;
  return `Операция в обработке. Сообщим результат до конца дня, деньги не потеряются. ${code}`;
}
export const screenMsg = (p, f) => ((p.decisions[f.id] || {}).msg || '').trim();

// Найти решения из готовых, которые выдерживают все варианты
export function goodPresets(p, f) {
  const ref = reference(p);
  return (PRESETS[f.type] || []).filter(ops => evaluate(p, f, ops, ref).bad === 0);
}

// ---------- Выход: тест-кейсы, sequence, журнал ----------
const describeEnd = (p, w) => {
  if (isReq(p)) {
    const parts = p.recipients.map(r => `${r.name}: ${w.bal[r.id] - w.start[r.id]}`);
    if (w.frozen) parts.push(`открытых заявок ${w.frozen}`);
    if (w.told) parts.push(`уведомлений ${w.told}`);
    return parts.join('; ') + `; статус «${w.status === 'Возврат' ? 'Отказ' : w.status}»`;
  }
  const parts = [`${p.payer}: ${fmt(w.bal.payer)}`];
  for (const r of p.recipients) parts.push(`${r.name}: ${fmt(w.bal[r.id])}`);
  if (w.frozen) parts.push(`заморожено ${fmt(w.frozen)}`);
  return parts.join('; ') + `; статус «${w.status}»`;
};
// Правильный итог: что должно получиться при любом решении
export function expectedText(p, f, wd, ref = reference(p)) {
  const exp = wd.expect || f.expect || [0, 1];
  if (isReq(p)) {
    const made = n => p.recipients.filter(r => ref.delta[r.id]).map(r => `${r.name.toLowerCase()} ×${n * ref.delta[r.id]}`).join(', ');
    const parts = exp.map(n => n === 0 ? 'заявка закрыта с отказом, записей нет' : (n > 1 ? `${n} заявки одобрены: ` : 'заявка одобрена: ') + made(n));
    return (parts.length > 1 ? 'Либо ' + parts.join('; либо ') : parts[0][0].toUpperCase() + parts[0].slice(1)) + '. Нет открытых заявок, клиенту сообщили верный итог.';
  }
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
        given: isReq(p) ? `${p.payer} подаёт заявку.` : `${p.payer}: ${fmt(f.start)}. Операция ${fmt(p.amount)}.`,
        when: `${f.title}: ${wd.name.toLowerCase()}`,
        decision: ev ? opsLabel(f.type, ev.ops, p) : f.noChoice ? '—' : 'не выбрано',
        then: expectedText(p, f, wd, ref) + (screenMsg(p, f) ? ` Клиент видит: «${screenMsg(p, f)}»` : ''),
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
  const R = isReq(p);
  L.push(R ? '  P->>B: Заявка' : `  P->>B: Операция ${mm(fmt(p.amount))}`);
  for (const s of p.steps) {
    const x = mm(fmt(amt(p, s)));
    if (s.t === 'notify') L.push('  B-->>P: Уведомление');
    if (s.t === 'check') L.push(`  B->>B: Проверить остаток ${x}`);
    if (s.t === 'limit') L.push(`  B->>B: Проверить лимит возврата ${x}`);
    if (s.t === 'hold') { L.push(R ? '  B->>B: Сохранить заявку' : `  B->>P: Заморозить ${x}`); const cf = p.decisions['crash:' + s.id]; if (cf && cf.ops && cf.ops.length) L.push(`  Note over B: Падение сервера → ${mm(opsLabel('crash', cf.ops.slice(0, 1), p))}`); }
    if (s.t === 'settle') L.push(R ? '  B->>B: Зафиксировать решение' : `  B->>B: Списать ${x} окончательно`);
    if (s.t === 'call') {
      const e = 'E' + ext.indexOf(s.party);
      if (s.eff === 'credit') {
        const ri = p.recipients.findIndex(r => r.id === s.to);
        if (R) L.push(`  B->>${e}: Создать ${mm(recName(p, s.to).toLowerCase())}`, `  ${e}->>R${ri}: Создано`, `  ${e}-->>B: Ответ`);
        else L.push(`  B->>${e}: Запрос на зачисление ${x}`, `  ${e}->>R${ri}: Зачислить ${x}`, `  ${e}-->>B: Ответ`);
      } else L.push(`  B->>${e}: Запрос проверки`, `  ${e}-->>B: Одобрено`);
      const tf = p.decisions['timeout:' + s.id], df = p.decisions['decline:' + s.id];
      if (tf && tf.ops && tf.ops.length) L.push(`  Note over B,${e}: Нет ответа → ${mm(opsLabel('timeout', tf.ops, p))}`);
      if (df && df.ops && df.ops.length) L.push(`  Note over B,${e}: Ошибка → ${mm(opsLabel('decline', df.ops, p))}`);
      const cf = p.decisions['crash:' + s.id];
      if (cf && cf.ops && cf.ops.length) L.push(`  Note over B: Падение сервера → ${mm(opsLabel('crash', cf.ops.slice(0, 1), p))}`);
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
      decision: ev ? (f.noChoice ? '—' : opsLabel(f.type, ev.ops, p)) : 'не выбрано',
      why: d.why || '',
      passed: ev ? ev.rs.length - ev.bad : 0, total: f.worlds.length, chosen: !!ev,
      issues: ev ? [...new Set(ev.rs.flatMap(r => r.issues))] : [],
      msg: d.msg || '', screen: screenCheck(p, f, ev, d.msg).issues,
    };
  });
}
export function markdown(p) {
  const st = p.steps.map((s, i) => `${i + 1}. ${blocksOf(p)[s.t]}${s.t === 'call' ? `: ${s.party} (${effectsOf(p)[s.eff]}${s.eff === 'credit' ? ' → ' + recName(p, s.to) : ''})` : ''}${s.pct !== 100 ? `, ${s.pct}%` : ''}`).join('\n');
  let t = `# ${p.name}\n\n${isReq(p) ? 'Процесс без денег (заявка).' : 'Сумма: ' + fmt(p.amount) + '.'} Участники: ${p.payer} → ${p.bank} → ${p.recipients.map(r => r.name).join(', ')}\n\n## Шаги\n${st}\n\n## Решения по сбоям\n\n| Поломка | Решение | Почему | Проверка |\n|---|---|---|---|\n`;
  for (const d of decisionLog(p)) t += `| ${d.fault} | ${d.decision} | ${d.why || '—'} | ${d.chosen ? `${d.passed} из ${d.total}` : '—'}${d.issues.length ? ': ' + d.issues.join('; ') : ''} |\n`;
  const mt = s => String(s).replace(/\|/g, '/');
  t += `\n## Что видит клиент\n\nОбщее требование: при любой ошибке клиент видит понятный текст и код обращения. Коды ответов, адреса сервисов и ответы бэкенда на экран не выводятся, они пишутся в лог.\n\n| Поломка | Текст на экране | Замечания |\n|---|---|---|\n`;
  for (const d of decisionLog(p)) t += `| ${d.fault} | ${d.msg ? mt(d.msg) : '—'} | ${d.screen.length ? mt(d.screen.join('; ')) : 'нет'} |\n`;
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
    tpl: 'loan', kind: 'request', name: 'Заявка на кредит', payer: 'Клиент', bank: 'Банк', amount: 1,
    recipients: [{ id: 'r1', name: 'Кредитный договор' }],
    steps: [{ id: 's1', t: 'hold' }, { id: 's2', t: 'call', party: 'БКИ', eff: 'approve' }, { id: 's3', t: 'call', party: 'Скоринг', eff: 'approve' },
      { id: 's4', t: 'call', party: 'АБС', eff: 'credit', to: 'r1' }, { id: 's5', t: 'settle' }, { id: 's6', t: 'notify' }],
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
