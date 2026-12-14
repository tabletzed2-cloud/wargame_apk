'use strict';
// ⚡ v13.257 (итерация 11, измерение баланса п.1): правило исход боя ИИ-против-ИИ.
// Проверяется поведение чистых функций отчёта, без браузера: сам бой в песочнице
// не запускается (нет системных библиотек Chromium), но вердикт по итогам боя —
// это чистая арифметика, и именно она раньше отсутствовала: отчёт писал потери,
// а кто выиграл — не писал вовсе.
const assert = require('node:assert/strict');
const { duelOutcome, duelSurvivors } = require('../tools/ai_duel.cjs');

let pass = 0;
const failed = [];
function test(name, fn) {
  try { fn(); pass++; console.log('✓', name); }
  catch (e) { failed.push(`${name}: ${e.message}`); console.log('✗', name, e.message); }
}

// Снимок отряда в том виде, в каком его отдаёт прогон дуэли.
const squad = (fighters, extra = {}) => ({ name: 'отряд', armor: false, fighters,
  destroyed: false, immobilized: false, gone: false, ...extra });

test('все отряды одной стороны уничтожены — победа другой', () => {
  const out = duelOutcome([squad(4)], [squad(4)], [squad(3)], [squad(0, { destroyed: true })]);
  assert.equal(out.winner, 'A');
  assert.equal(out.reason, 'Обороняющийся уничтожен');
  assert.equal(out.defendersAlive, 0);
});

test('атакующий уничтожен — победа обороняющегося', () => {
  const out = duelOutcome([squad(4)], [squad(4)], [squad(0, { destroyed: true })], [squad(2)]);
  assert.equal(out.winner, 'B');
});

test('обе стороны выбиты — ничья', () => {
  const out = duelOutcome([squad(4)], [squad(4)],
    [squad(0, { destroyed: true })], [squad(0, { destroyed: true })]);
  assert.equal(out.winner, 'draw');
});

test('равные доли сохранённых бойцов — ничья', () => {
  const out = duelOutcome([squad(4)], [squad(4)], [squad(3)], [squad(3)]);
  assert.equal(out.winner, 'draw');
  assert.match(out.reason, /Ничья/);
});

test('перевес меньше 15 пунктов — всё ещё ничья (случайные броски не решают исход)', () => {
  // 4 → 3 (75%) против 4 → 2 (50%): разница 25 пунктов — это уже не ничья.
  const close = duelOutcome([squad(10)], [squad(10)], [squad(7)], [squad(6)]);
  assert.equal(close.winner, 'draw', '70% против 60% — в пределах шума');
  const clear = duelOutcome([squad(4)], [squad(4)], [squad(3)], [squad(2)]);
  assert.equal(clear.winner, 'A', '75% против 50% — победа');
});

// ⚡ v13.263 (фикс баланс-инструмента): текст причины должен называть ту же
//    сторону, что и код победителя. A = атакующий, B = обороняющийся.
test('причина по долям называет правильную сторону (A=атакующий, B=обороняющийся)', () => {
  const attackerBetter = duelOutcome([squad(4)], [squad(4)], [squad(3)], [squad(2)]);
  assert.equal(attackerBetter.winner, 'A');
  assert.match(attackerBetter.reason, /^Атакующий сохранил 75% бойцов против 50%$/);
  const defenderBetter = duelOutcome([squad(4)], [squad(4)], [squad(2)], [squad(3)]);
  assert.equal(defenderBetter.winner, 'B');
  assert.match(defenderBetter.reason, /^Обороняющийся сохранил 75% бойцов против 50%$/);
});

test('сбежавший отряд не считается выжившим', () => {
  const out = duelOutcome([squad(4)], [squad(4)], [squad(2, { gone: true })], [squad(2)]);
  assert.equal(out.winner, 'B', 'отошедший отряд не держит гекс');
  assert.equal(out.attackersAlive, 0);
});

test('обездвиженная машина без бойцов — не выживший отряд', () => {
  const tank = squad(0, { armor: true, immobilized: true });
  const out = duelOutcome([tank], [squad(2)], [tank], [squad(1)]);
  assert.equal(out.winner, 'B');
});

test('счётчик бойцов считает только боеспособные отряды', () => {
  const end = [squad(3), squad(0, { destroyed: true }), squad(5, { gone: true })];
  assert.equal(duelSurvivors(end).length, 1);
  const out = duelOutcome([squad(3), squad(0, { destroyed: true }), squad(5, { gone: true })],
    [squad(8)], end, [squad(8)]);
  assert.equal(out.attackers1, 3, 'в сумму идут только живые на карте');
});

test('доли сохранённых бойцов симметричны и не зависят от размера отряда', () => {
  const small = duelOutcome([squad(2)], [squad(2)], [squad(1)], [squad(2)]);
  const big = duelOutcome([squad(20)], [squad(20)], [squad(10)], [squad(20)]);
  assert.equal(small.attackersShare, big.attackersShare);
  assert.equal(small.winner, big.winner);
});

test('отчёт не падает на пустых списках (прогон прервался до первого хода)', () => {
  const out = duelOutcome([], [], [], []);
  assert.equal(out.winner, 'draw');
  assert.equal(out.attackers0, 0);
});

console.log(`\nv13.257 исход дуэли ИИ: ${pass} passed, ${failed.length} failed`);
if (failed.length) {
  failed.forEach(line => console.error(' -', line));
  process.exitCode = 1;
}
