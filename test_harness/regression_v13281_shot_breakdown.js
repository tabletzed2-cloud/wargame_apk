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

test('хелпер: подсветка снимает «Ночь» — все типы стрелковых атак получают 0, в темноте −1', () => {
  const s = createSandbox(freshAppData(), {});
  // под ракетой реальный getScoped возвращает «Ночь» с accuracyMod: 0:
  s.run(`
    function tacticalIlluminationActive() { return true; }
    function getScopedActiveModifiersForSquad() { return [{ name: 'Ночь', accuracyMod: 0 }]; }
    appData = { modifiers: [{ name: 'Ночь', accuracyMod: -1, active: true }] };
    currentSquad = { fighters: [], effects: {} };
  `);
  for (const type of ['smallArms', 'suppressiveFire', 'dotmg']) {
    assert.equal(s.evalCtx(`tacticalShotBaseAccuracy(currentSquad, '${type}').acc`), 0,
      `${type}: подсветка снимает ночь — ровно 0 (старый двойной счёт давал +1)`);
  }
  // в темноте scoped даёт −1, хелпер его не правит:
  s.run(`
    function tacticalIlluminationActive() { return false; }
    function getScopedActiveModifiersForSquad() { return [{ name: 'Ночь', accuracyMod: -1 }]; }
  `);
  for (const type of ['smallArms', 'suppressiveFire', 'dotmg']) {
    assert.equal(s.evalCtx(`tacticalShotBaseAccuracy(currentSquad, '${type}').acc`), -1,
      `${type}: в темноте ночь действует (−1)`);
  }
});

test('getScopedActiveModifiersForSquad: подсветка обнуляет точность «Ночи» на 2 фазы ракеты', () => {
  const s = createSandbox(freshAppData(), {});
  s.run(`
    currentTurn = 1;
    function getScopedActiveCardsForSquad() { return []; }
    function tacticalIlluminationActive() { return true; }
    appData = { modifiers: [{ name: 'Ночь', accuracyMod: -1, active: true }] };
  `);
  s.run(sliceFunction(HTML, 'getScopedActiveModifiersForSquad'));
  assert.equal(s.evalCtx("getScopedActiveModifiersForSquad({}).find(m => m.name === 'Ночь').accuracyMod"), 0,
    'под ракетой — точность «Ночи» 0 (штраф снят)');
  s.run('tacticalIlluminationActive = () => false;');
  assert.equal(s.evalCtx("getScopedActiveModifiersForSquad({}).find(m => m.name === 'Ночь').accuracyMod"), -1,
    'после 2 фаз — ночь снова −1');
});

test('хелпер: снайпер — оружие + фланг, подавление −2; ракета не даёт +1', () => {
  const s = createSandbox(freshAppData(), {});
  s.run(`
    function mountainHuntersAccuracyBonus() { return 0; }
    function getBicycleBlitzFlankBonus() { return 0; }
    function tacticalIlluminationActive() { return true; }
    appData = { modifiers: [{ name: 'Ночь', accuracyMod: -1, active: true }] };
    currentSquad = { fighters: [], effects: {} };
  `);
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'sniper', { weapon: { accuracyBonus: 1 } }).acc"), 1,
    'под ракетой снайперу не добавляется +1 (квир двойной правки убран)');
  s.run('currentSquad.suppressed = true;');
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'sniper', { weapon: { accuracyBonus: 1 } }).acc"), -1,
    'подавление −2');
});

test('хелпер: снайпер в темноте получает −1 ночи, подсветка снимает; рукопашная — без ночи', () => {
  const s = createSandbox(freshAppData(), {});
  s.run(`
    function mountainHuntersAccuracyBonus() { return 0; }
    function getBicycleBlitzFlankBonus() { return 0; }
    function tacticalIlluminationActive() { return false; }
    appData = { modifiers: [{ name: 'Ночь', accuracyMod: -1, active: true }] };
    currentTurn = 1;
    currentSquad = { fighters: [], effects: {} };
  `);
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'sniper', { weapon: { accuracyBonus: 1 } }).acc"), 0,
    'в темноте: +1 оружие −1 ночь = 0');
  s.run('function tacticalIlluminationActive() { return true; }');
  assert.equal(s.evalCtx("tacticalShotBaseAccuracy(currentSquad, 'sniper', { weapon: { accuracyBonus: 1 } }).acc"), 1,
    'под ракетой ночь снята — снова +1 (тот же свет, что обнуляет «Ночь» в getScoped)');
  // рукопашная: meleeAttack ночного штрафа не читает вообще
  assert.doesNotMatch(sliceFunction(HTML, 'meleeAttack'), /Ночь|nightMod|tacticalIlluminationActive/,
    'рукопашная работает без модификатора «Ночи»');
});

test('отдельный онлайн-бой: время суток выбирается в лобби, по умолчанию день (14:00)', () => {
  const src = fs.readFileSync(path.join(ROOT, 'js', 'online_standalone.js'), 'utf8');
  // лобби: селект времени суток (хост) с умолчанием 14:00 и ночью 01:00
  const lobby = sliceFunction(src, 'onlineStandaloneRenderLobby');
  assert.match(lobby, /onlineBattleTime/, 'в лобби есть селект «Время суток»');
  assert.match(lobby, /value="840"/, 'по умолчанию день 14:00');
  assert.match(lobby, /value="60"/, 'есть вариант ночь 01:00');
  // setConfig принимает и валидирует startTime (0..1439)
  const cfg = sliceFunction(src, 'onlineStandaloneSetConfig');
  assert.match(cfg, /'startTime'/, 'startTime в whiteliste полей');
  assert.match(cfg, /t>=1440/, 'валидация диапазона минут');
  // свежая сессия и создание боя берут время из battleSetup, default 840
  const ensure = sliceFunction(src, 'onlineStandaloneEnsureSession');
  assert.match(ensure, /battleSetup&&ONLINE\.match\.battleSetup\.startTime/, 'EnsureSession читает battleSetup.startTime');
  assert.match(ensure, /:840/, 'EnsureSession: default 14:00');
  const create = sliceFunction(src, 'onlineStandaloneCreateBattle');
  assert.match(create, /setup\.startTime/, 'CreateBattle читает setup.startTime');
  assert.match(create, /:840/, 'CreateBattle: default 14:00');
  // battleSetup инициализируется со временем
  assert.match(src, /battleSetup=\{revision:1,attackerRole:'p1',entryDir:'W',startTime:840/, 'battleSetup по умолчанию 14:00');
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
