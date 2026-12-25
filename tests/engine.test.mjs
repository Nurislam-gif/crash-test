import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../engine.js';

const proc = (tpl, mut) => { const p = E.fromTemplate(tpl); if (mut) mut(p); return E.normalize(p); };
const fault = (p, id) => E.faultsFor(p).find(f => f.id === id);
const bad = (p, id, ops) => E.evaluate(p, fault(p, id), ops).bad;
const norm = x => x.replace(/[\u00a0\u202f]/g, ' ');
const issues = (p, id, ops) => E.evaluate(p, fault(p, id), ops).rs.flatMap(r => r.issues).map(norm);

test('эталон: плательщик отдал сумму, получатели получили ровно её', () => {
  for (const t of E.TEMPLATES) {
    const p = proc(t.tpl), ref = E.reference(p);
    const got = Object.entries(ref.delta).filter(([k]) => k !== 'payer').reduce((a, [, v]) => a + v, 0);
    assert.equal(ref.delta.payer, -p.amount, t.tpl);
    assert.equal(got, p.amount, t.tpl);
    assert.equal(ref.w.frozen, 0);
    assert.equal(ref.w.owed, ref.w.paid);
  }
});

test('перевод: нет ответа банка Б — готовые решения', () => {
  const p = proc('transfer'), id = 'timeout:s3';
  assert.equal(bad(p, id, ['refund']), 2);
  assert.equal(bad(p, id, ['retry']), 3);
  assert.equal(bad(p, id, ['retryIdem']), 2);
  assert.equal(bad(p, id, ['wait']), 3);
  assert.equal(bad(p, id, ['inquire', 'recon']), 0);
  assert.ok(issues(p, id, ['retry']).some(x => x.includes('пришло 200 000')));
  assert.ok(issues(p, id, ['refund']).some(x => x.includes('Банк А потерял')));
  assert.ok(issues(p, id, ['wait']).some(x => x.startsWith('Тупик')));
});

test('своё решение из операций: повтор с ключом, потом сверка выдерживает всё', () => {
  const p = proc('transfer');
  assert.equal(bad(p, 'timeout:s3', ['retryIdem', 'recon']), 0);
});

test('двойной запрос и нехватка денег', () => {
  const p = proc('transfer');
  assert.deepEqual(['both', 'uiLock', 'dedup', 'idem'].map(o => bad(p, 'double', [o])), [2, 1, 1, 0]);
  assert.deepEqual(['reject', 'waitForever', 'wait24'].map(o => bad(p, 'funds', [o])), [0, 1, 0]);
  assert.ok(issues(p, 'double', ['dedup']).includes('Нужная операция отклонена'));
});

test('отказ внешней системы', () => {
  const p = proc('transfer'), id = 'decline:s3';
  assert.equal(bad(p, id, ['refund']), 0);
  assert.equal(bad(p, id, ['retry']), 1);
  assert.equal(bad(p, id, ['skip']), 2);
  assert.equal(bad(p, id, ['retry', 'refund']), 0);
});

test('запрос без денег безопасно повторять, запрос с деньгами — нет', () => {
  const p = proc('market');
  assert.equal(bad(p, 'timeout:s2', ['refund']), 0);   // антифрод: вернуть безопасно
  assert.equal(bad(p, 'timeout:s2', ['retry']), 2);    // ломается только когда лежит
  assert.equal(bad(p, 'timeout:s4', ['refund']), 2);   // банк продавца: вернуть опасно
  assert.equal(bad(p, 'timeout:s4', ['retry']), 3);
});

test('несколько получателей: двойная оплата видна по каждому', () => {
  const p = proc('market');
  const is = issues(p, 'double', ['both']);
  assert.ok(is.some(x => x.startsWith('Продавец: пришло 95 000')));
  assert.ok(is.some(x => x.startsWith('Маркетплейс: пришло 5 000')));
});

test('нет шага проверки остатка — движок показывает минус без выбора', () => {
  const p = proc('transfer', p => { p.steps = p.steps.filter(s => s.t !== 'check'); });
  const f = fault(p, 'funds');
  assert.ok(f.noChoice);
  const ev = E.evaluate(p, f);
  assert.equal(ev.bad, 1);
  assert.ok(ev.rs[0].issues.map(norm).some(x => x.includes('минус 40 000')));
});

test('списать до запроса — сверка перестаёт спасать', () => {
  const p = proc('transfer', p => { const st = p.steps; [st[2], st[3]] = [st[3], st[2]]; });
  assert.equal(bad(p, 'timeout:s3', ['inquire', 'recon']), 2);
  assert.ok(issues(p, 'timeout:s3', ['inquire', 'recon']).some(x => x.includes('которые никто не получил')));
});

test('частичный возврат: лимит', () => {
  const p = proc('qr');
  assert.equal(bad(p, 'limit', ['reject']), 0);
  assert.equal(bad(p, 'limit', ['partial']), 1);
  const q = proc('qr', p => { p.steps = p.steps.filter(s => s.t !== 'limit'); });
  const f = fault(q, 'limit');
  assert.ok(f.noChoice);
  assert.ok(E.evaluate(q, f).rs[0].issues.some(x => x.startsWith('Вернули больше, чем оплачено')));
  // два возврата по 30 000 из 100 000 — не превышение, но двойной возврат
  const is = issues(p, 'double', ['both']);
  assert.ok(is.some(x => x.startsWith('Покупатель: пришло 60 000')));
  assert.ok(!is.some(x => x.startsWith('Вернули больше')));
});

test('выключенная поломка не участвует', () => {
  const p = proc('transfer', p => { p.off = ['decline:s3']; });
  assert.ok(!E.faultsFor(p).some(f => f.id === 'decline:s3'));
  assert.ok(E.allFaults(p).some(f => f.id === 'decline:s3'));
});

test('выходы: тест-кейсы, схема, журнал', () => {
  const p = proc('transfer', p => { p.decisions['timeout:s3'] = { ops: ['inquire', 'recon'], why: 'по факту' }; });
  const tc = E.testCases(p);
  assert.equal(tc.length, E.faultsFor(p).reduce((a, f) => a + f.worlds.length, 0));
  assert.ok(tc.filter(c => c.fault === 'Нет ответа: Банк Б').every(c => c.ok === true));
  const m = E.mermaid(p);
  assert.ok(m.startsWith('sequenceDiagram'));
  assert.ok(m.includes('participant E0 as Банк Б'));
  assert.ok(norm(m).includes('Нет ответа → Спросить статус, потом вечерняя сверка'));
  const log = E.decisionLog(p);
  assert.equal(log.find(d => d.fault === 'Нет ответа: Банк Б').passed, 4);
  assert.ok(norm(E.markdown(p)).includes('| Нет ответа: Банк Б | Спросить статус, потом вечерняя сверка | по факту | 4 из 4 |'));
});

test('нормализация чинит плохой ввод', () => {
  const p = E.normalize({ amount: '-5', steps: [{ t: 'call', eff: 'zzz' }, { t: 'nope' }], recipients: [] });
  assert.equal(p.amount, 1);
  assert.equal(p.steps.length, 1);
  assert.equal(p.steps[0].eff, 'credit');
  assert.equal(p.steps[0].to, 'r1');
});

test('лучшие готовые решения находятся для каждой поломки шаблонов', () => {
  for (const t of ['transfer', 'market', 'qr']) {
    const p = proc(t);
    for (const f of E.faultsFor(p)) if (!f.noChoice) assert.ok(E.goodPresets(p, f).length > 0, t + ' ' + f.id);
  }
});

test('разделённый платёж: если второе плечо не прошло, нужен откат первого', () => {
  const p = proc('market');
  assert.equal(bad(p, 'timeout:s5', ['inquire', 'recon']), 2);
  assert.ok(issues(p, 'timeout:s5', ['inquire', 'recon']).some(x => x.startsWith('Продавец: пришло 47 500 ₸ вместо 0 ₸')));
  assert.equal(bad(p, 'timeout:s5', ['inquire', 'recon', 'reverse']), 0);
  assert.equal(bad(p, 'decline:s5', ['refund']), 2);
  assert.equal(bad(p, 'decline:s5', ['retry', 'reverse']), 0);
});

test('тест-кейс знает правильный итог даже без выбранного решения', () => {
  const p = proc('market');
  const c = E.testCases(p)[0];
  assert.equal(c.ok, null);
  assert.ok(norm(c.then).includes('Продавец +47 500 ₸, Маркетплейс +2 500 ₸'));
  assert.ok(norm(c.then).startsWith('Либо Покупатель: деньги на месте; либо Продавец'));
});

test('пример на главном экране: перевод другу, банк друга молчит', () => {
  const p = proc('phone');
  assert.equal(bad(p, 'timeout:s4', ['retry']), 3);
  assert.equal(bad(p, 'timeout:s4', ['refund']), 2);
  assert.equal(bad(p, 'timeout:s4', ['inquire', 'recon']), 0);
  assert.equal(E.evaluate(p, fault(p, 'timeout:s4'), ['inquire', 'recon']).rs.length, 4);
  assert.equal(bad(p, 'double', ['uiLock']), 1);
  assert.equal(bad(p, 'double', ['idem']), 0);
  assert.ok(issues(p, 'timeout:s4', ['retry']).some(x => x.includes('100 000')));
});

test('падение нашего сервера: место падения меняет правильный ответ', () => {
  const p = proc('phone');
  assert.deepEqual(E.faultsFor(p).filter(f => f.type === 'crash').map(f => f.id), ['crash:s3', 'crash:s4']);
  // после заморозки откат безопасен, после зачисления — нет
  assert.equal(bad(p, 'crash:s3', ['rollback']), 0);
  assert.equal(bad(p, 'crash:s4', ['rollback']), 2);
  assert.equal(bad(p, 'crash:s4', ['resume']), 1);
  assert.equal(bad(p, 'crash:s4', ['resumeIdem']), 0);
  assert.equal(bad(p, 'crash:s4', ['recon']), 0);
  assert.equal(bad(p, 'crash:s4', ['nothing']), 2);
  assert.ok(issues(p, 'crash:s4', ['restart']).some(x => x.includes('100 000')));
  // шаг «только проверяет» не даёт поломки падения
  assert.ok(!E.faultsFor(p).some(f => f.id === 'crash:s2'));
});

test('экран клиента: ловит технические детали и обещания не по итогу', () => {
  const p = proc('phone'), f = fault(p, 'timeout:s4');
  const real = '[500] during [POST] to [https://prod-dbp-online-banking-core.apps.bank.kz/green-front/start-process] [CamundaClient#processStart(LoanStartRequest)]: [{"timestamp":"2026-12-25","status":500,"error":"Internal Server Error"}]';
  const c = E.screenCheck(p, f, null, real);
  assert.ok(c.issues[0].startsWith('Технические детали на экране'));
  assert.ok(c.issues.some(x => x.startsWith('Слишком длинно')));
  assert.deepEqual(E.screenCheck(p, f, null, '').issues, ['Не описано, что увидит клиент']);
  const ev = E.evaluate(p, f, ['inquire', 'recon']);
  assert.ok(E.screenCheck(p, f, ev, 'Перевод успешно выполнен').issues.some(x => x.startsWith('Обещает успех')));
  assert.ok(E.screenCheck(p, f, ev, 'Деньги вернулись на счёт, попробуйте позже').issues.some(x => x.startsWith('Обещает возврат')));
  for (const ff of E.faultsFor(p)) {
    const e = E.evaluate(p, ff, E.goodPresets(p, ff)[0] || undefined);
    assert.deepEqual(E.screenCheck(p, ff, e, E.suggestMsg(p, ff, e)).issues, [], ff.id);
  }
});

test('заявка на кредит: процесс без денег, свои поломки и проверки', () => {
  const p = E.fromTemplate('loan');
  assert.equal(p.kind, 'request');
  const ids = E.faultsFor(p).map(f => f.id);
  assert.deepEqual(ids, ['timeout:s2', 'decline:s2', 'timeout:s3', 'decline:s3', 'timeout:s4', 'decline:s4', 'crash:s1', 'crash:s4', 'double']);
  const F = id => E.faultsFor(p).find(f => f.id === id);
  const bad = (id, ops) => E.evaluate(p, F(id), ops).bad;
  const iss = (id, ops) => [...new Set(E.evaluate(p, F(id), ops).rs.flatMap(r => r.issues))].join(' | ');
  // АБС молчит: отказ клиенту опасен, договор мог быть создан
  assert.equal(bad('timeout:s4', ['refund']), 2);
  assert.match(iss('timeout:s4', ['refund']), /отказали, а кредитный договор создан/);
  assert.equal(bad('timeout:s4', ['retry']), 3);
  assert.match(iss('timeout:s4', ['retry']), /создано 2 вместо 1/);
  assert.equal(bad('timeout:s4', ['inquire', 'recon']), 0);
  // БКИ ответил ошибкой: пропустить нельзя
  assert.match(iss('decline:s2', ['skip']), /Одобрено без проверки: БКИ/);
  assert.equal(bad('decline:s2', ['refund']), 0);
  // сбой после сохранения и после АБС дают разные ответы
  assert.equal(bad('crash:s1', ['rollback']), 0);
  assert.equal(bad('crash:s4', ['rollback']), 2);
  assert.equal(bad('crash:s4', ['resumeIdem']), 0);
  assert.equal(bad('double', ['idem']), 0);
  assert.match(iss('double', ['both']), /уведомления вместо 1/);
});

test('заявка: уведомление до создания договора ловится', () => {
  const q = E.fromTemplate('loan');
  const n = q.steps.splice(5, 1)[0]; q.steps.splice(3, 0, n);
  const p = E.normalize(q), f = E.faultsFor(p).find(x => x.id === 'timeout:s4');
  const iss = E.evaluate(p, f, ['refund']).rs.flatMap(r => r.issues);
  assert.ok(iss.some(x => /сообщили «заявка одобрена», а итог другой/.test(x)));
  assert.equal(E.evaluate(p, f, ['inquire', 'recon']).bad, 2);
});

test('заявка: выход без денег', () => {
  const p = E.fromTemplate('loan');
  assert.doesNotMatch(E.markdown(p), /₸/);
  assert.match(E.mermaid(p), /Создать кредитный договор/);
  assert.equal(E.opsLabel('timeout', ['refund'], p), 'Закрыть заявку с отказом');
  const f = E.faultsFor(p).find(x => x.id === 'timeout:s4');
  const good = E.suggestMsg(p, f, E.evaluate(p, f, ['inquire', 'recon']));
  assert.match(good, /Заявка на рассмотрении/);
  assert.equal(E.screenCheck(p, f, E.evaluate(p, f, ['inquire', 'recon']), good).issues.length, 0);
});
