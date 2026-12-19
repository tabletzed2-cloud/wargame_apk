'use strict';
// ⚡ v13.281 (п.4): единый хелпер точности броска (tacticalShotBaseAccuracy)
//    и тип-осознанная строка порога в модалке/предпросмотре («нужен d10 ≥ …»).
//    Атаки и UI читают ОДИН источник — тест фиксирует, что атаки действительно
//    вызывают хелпер, а математика нужного броска сходится.
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { sliceFunction, HTML, ROOT } = require('./extract');
const { createSandbox, freshAppData } = require('./sandbox');

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failed++; console.log('✗ ' + name + ' — ' + e.message); }
}

test('атаки считают точность через общий хелпер tacticalShotBaseAccuracy', () => {
  assert.match(sliceFunction(HTML, 'attackSmallArms'), /tacticalShotBaseAccuracy\(currentSquad, 'smallArms'\)/);
  assert.match(sliceFunction(HTML, 'suppressiveFire'), /tacticalShotBaseAccuracy\(currentSquad, 'suppressiveFire'\)/);
  assert.match(sliceFunction(HTML, 'fireDOTMG'), /tacticalShotBaseAccuracy\(currentSquad, 'dotmg'\)/);
  assert.match(sliceFunction(HTML, 'sniperShot'), /tacticalShotBaseAccuracy\(currentSquad, 'sniper', \{ weapon: sniperWeapon \}\)/);
});

test('хелпер: карты + флаги smallArms, подавление −2 вычитается', () => {
  const s = createSandbox(freshAppData(), {});
  s.run(`
    function getScopedActiveModifiersForSquad() { return [{ name: 'Тест', accuracyMod: 2, shotMod: 1 }]; }
    currentSquad = { fighters: [], effects: {} };
  `);
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'smallArms').acc"), 2, 'точность = карта');
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'smallArms').shot"), 1, 'скорострельность');
  s.run('currentSquad.suppressed = true;');
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'smallArms').acc"), 0, 'подавление −2');
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'smallArms').flags.suppressedPenalty"), true);
});

test('хелпер: правка «Ночи» ракетой есть у suppressiveFire, но нет у dotmg', () => {
  const s = createSandbox(freshAppData(), {});
  s.run(`
    function tacticalIlluminationActive() { return true; }
    function getScopedActiveModifiersForSquad() { return [{ name: 'Ночь', accuracyMod: -1 }]; }
    appData = { modifiers: [{ name: 'Ночь', accuracyMod: -1, active: true }] };
    currentSquad = { fighters: [], effects: {} };
  `);
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'suppressiveFire').acc"), 0,
    'у suppressiveFire −(−1) снимает ночную правку');
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'dotmg').acc"), -1,
    'dotmg ночную правку не применял — и после выноса хелпера не применяет');
});

test('хелпер: снайпер — оружие + ракета + фланг, подавление −2', () => {
  const s = createSandbox(freshAppData(), {});
  s.run(`
    function mountainHuntersAccuracyBonus() { return 0; }
    function getBicycleBlitzFlankBonus() { return 0; }
    function tacticalIlluminationActive() { return false; }
    appData = { modifiers: [] };
    currentSquad = { fighters: [], effects: {} };
  `);
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'sniper', { weapon: { accuracyBonus: 1 } }).acc"), 1);
  s.run('currentSquad.suppressed = true;');
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'sniper', { weapon: { accuracyBonus: 1 } }).acc"), -1);
});

test('строка порога по типу атаки: фиксированные пороги и автопорог', () => {
  const s = createSandbox(freshAppData(), {});
  assert.match(s.evalCtx("tacticalThresholdView('ordnance')"), /^Порог попадания: 7/);
  assert.match(s.evalCtx("tacticalThresholdView('melee')"), /^Порог попадания: 5/);
  assert.match(s.evalCtx("tacticalThresholdView('molotovCrew')"), /5 попадание \/ 7 поджог/);
  assert.match(s.evalCtx("tacticalThresholdView('vehicle')"), /Порог ПТО: 4/);
  assert.match(s.evalCtx("tacticalThresholdView('smallArms')"), /6 — цель не выбрана/,
    'без карты/цели — прежний дефолт 6');
  assert.match(s.evalCtx("tacticalThresholdView('vehicleAim')"), /Укрытие цели/,
    'прочие типы — прежний текст про укрытие');
});

test('breakdown: нужный d10 = порог − точность + мораль; недостижимость помечается', () => {
  const s = createSandbox(freshAppData(), {});
  s.run(`
    function getScopedActiveModifiersForSquad() { return [{ accuracyMod: 2 }]; }
    function tacticalMoraleIsSuppressed() { return false; }
    currentSquad = { fighters: [], effects: {} };
  `);
  let txt = s.evalCtx("tacticalShotBreakdownText('smallArms', currentSquad, { threshold: 6 })");
  assert.match(txt, /нужен d10 ≥ 4/, 'порог 6 − точность 2 = 4: ' + txt);
  s.run('tacticalMoraleIsSuppressed = () => true;');
  txt = s.evalCtx("tacticalShotBreakdownText('smallArms', currentSquad, { threshold: 6 })");
  assert.match(txt, /нужен d10 ≥ 5/, 'мораль −1 добавляет единицу: ' + txt);
  s.run('getScopedActiveModifiersForSquad = () => []');
  txt = s.evalCtx("tacticalShotBreakdownText('smallArms', currentSquad, { threshold: 10 })");
  assert.match(txt, /недостижимо/, 'порог 10 + мораль −1 → нужно ≥ 11: ' + txt);
  assert.equal(s.evalCtx("tacticalShotBreakdownText('ordnance')"), '', 'фиксированные пороги без breakdown');
});

test('модалка: tacticalCoverViewText собирает порог + модификаторы по pendingAttack', () => {
  const s = createSandbox(freshAppData(), {});
  s.run('pendingAttack = null;');
  assert.match(s.evalCtx('tacticalCoverViewText()'), /Укрытие цели: 6/,
    'без типа — прежний текст (модалка не открыта)');
  s.run(`
    pendingAttack = 'ordnance';
    function getScopedActiveModifiersForSquad() { return []; }
    function tacticalMoraleIsSuppressed() { return false; }
    currentSquad = { fighters: [], effects: {} };
  `);
  assert.match(s.evalCtx('tacticalCoverViewText()'), /^Порог попадания: 7/);
  s.run("pendingAttack = 'smallArms';");
  const line = s.evalCtx('tacticalCoverViewText()');
  assert.match(line, /Порог попадания: 6 — цель не выбрана/);
  assert.match(line, /нужен d10 ≥ 6/, 'точность 0, без морали: ' + line);
});

test('предпросмотр: action_preview использует breakdown и правильный порог орудий', () => {
  const preview = fs.readFileSync(path.join(ROOT, 'js/action_preview.js'), 'utf8');
  assert.match(preview, /tacticalShotBreakdownText\(type, squad, \{ threshold: t \}\)/);
  assert.match(preview, /Порог попадания: 7 — орудия\/миномёты/);
  assert.ok(!/сложность \$\{Math\.min\(10, 6 \+/.test(preview), 'старая строка «сложность 6+mod» убрана');
});

console.log(`\nИтог v13.281 breakdown: PASS ${passed} · FAIL ${failed}`);
if (failed) process.exitCode = 1;
