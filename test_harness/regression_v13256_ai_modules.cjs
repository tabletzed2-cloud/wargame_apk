'use strict';
// ⚡ v13.256 (п.1 обзора: монолит): оперативная логика ИИ вынесена из index.html.
//   • js/operational_artillery.js — смена позиции батареи после залпа и
//     планирование навесного огня по гексам;
//   • js/operational_memory.js — память противника об огне игрока и перепроверка
//     обнаружения после хода ИИ.
// Тест держит контракт «файл самодостаточен»: он грузится в пустую песочницу
// (никакого движка) и функции обязаны не падать, а честно возвращать «нечего
// делать». Так вынос не превращается в тихую поломку при рефакторинге.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT, HTML } = require('./extract');

let n = 0;
const failed = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { failed.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

const ENGINE = fs.readFileSync(path.join(ROOT, 'js/operational_engine.js'), 'utf8');
const GARRISON = fs.readFileSync(path.join(ROOT, 'js/operational_garrison.js'), 'utf8');
const ARTILLERY = fs.readFileSync(path.join(ROOT, 'js/operational_artillery.js'), 'utf8');
const MEMORY = fs.readFileSync(path.join(ROOT, 'js/operational_memory.js'), 'utf8');

// ── 1. Модули самодостаточны: грузятся и не падают без движка ──
test('модули ИИ загружаются без движка и не бросают ошибок', () => {
  const ctx = { console, appData: { campaign: null } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(ENGINE, ctx);
  vm.runInContext(GARRISON, ctx);
  vm.runInContext(ARTILLERY, ctx);
  vm.runInContext(MEMORY, ctx);
  assert.equal(typeof ctx.planEnemyArtilleryFire, 'function');
  assert.equal(typeof ctx.operationalAIStrategyTasks, 'function');
  // Гарнизоны без кампании — пустой список, а не падение.
  assert.deepEqual(Array.from(ctx.operationalAIStrategyTasks({ mode: 'defense', faction: 'BeVe' })), []);
  assert.equal(typeof ctx.operationalAIRepositionEnemyArtillery, 'function');
  assert.equal(typeof ctx.refreshOfflineEnemyDetectionAfterAI, 'function');
  assert.equal(typeof ctx.noteEnemyAIFireMemory, 'function');
  // Без кампании — тихий выход, а не падение.
  assert.equal(vm.runInContext('planEnemyArtilleryFire()', ctx), undefined);
  assert.equal(vm.runInContext('refreshOfflineEnemyDetectionAfterAI()', ctx), 0);
  assert.equal(vm.runInContext('operationalAIRepositionEnemyArtillery({}, [], {})', ctx), false);
});

// ── 2. Дублей с index.html нет ──
test('вынесенные функции больше не объявлены в index.html', () => {
  ['operationalAIStrategyTasks', 'operationalAIScenarioObjectiveHexes',
    'operationalAIHexParts', 'operationalAISecondEchelonHex',
    'planEnemyArtilleryFire', 'operationalAIRepositionEnemyArtillery',
    'refreshOfflineEnemyDetectionAfterAI', 'noteEnemyAIFireMemory',
    'enemyAIFireMemoryHexes', 'operationalAIHexNearRememberedFire'].forEach(name => {
    const re = new RegExp(`\\bfunction\\s+${name}\\s*\\(`);
    assert.ok(!re.test(HTML), `${name} не дублируется в index.html`);
  });
  assert.ok(!/const OP_FIRE_MEMORY_TURNS/.test(HTML), 'константа памяти об огне живёт в модуле');
});

// ── 2a. Гарнизоны не трогают appData напрямую: только через фасад ──
test('модуль гарнизонов работает через фасад движка', () => {
  assert.ok(!/\bappData\b/.test(GARRISON.replace(/\/\/.*$/gm, '')),
    'в коде гарнизонов нет прямых обращений к appData');
  assert.ok(!/\bgetOpHexDistance\s*\(/.test(GARRISON), 'расстояние — через фасад');
  assert.ok(!/\bisHexInPlayableArea\s*\(/.test(GARRISON), 'игровое поле — через фасад');
  // Фасад сам переживает отсутствие движка: свои фолбэки, а не ReferenceError.
  const ctx = { console };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(ENGINE, ctx);
  assert.equal(vm.runInContext('opEngineCampaign()', ctx), null);
  assert.equal(vm.runInContext('opEngineTurn()', ctx), 1);
  assert.equal(vm.runInContext('opEngineHexDistance(0,0,3,4)', ctx), 7);
  assert.deepEqual(Array.from(vm.runInContext('opEngineHexNeighbors(0,0)', ctx)), []);
});

// ── 3. Файлы подключены в index.html и в офлайн-кэше ──
test('модули подключены в index.html и в service worker', () => {
  ['js/operational_engine.js', 'js/operational_garrison.js',
    'js/operational_artillery.js', 'js/operational_memory.js'].forEach(file => {
    assert.ok(HTML.includes(`<script src="${file}"></script>`), `${file} подключён`);
    const sw = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');
    assert.ok(sw.includes(`'./${file}'`), `${file} в офлайн-кэше`);
  });
  // Порядок важен: модули до оперативного ИИ, который их использует.
  ['js/operational_engine.js', 'js/operational_garrison.js',
    'js/operational_artillery.js', 'js/operational_memory.js'].forEach(file => {
    assert.ok(HTML.indexOf(file) < HTML.indexOf('js/operational_ai.js'),
      `${file} грузится до operational_ai.js`);
  });
  // Фасад — самый первый: остальные модули на него опираются.
  assert.ok(HTML.indexOf('js/operational_engine.js') < HTML.indexOf('js/operational_garrison.js'));
});

// ── 4. Модуль памяти сам считает ход, а не полагается на глобал движка ──
test('артиллерия не зависит от глобального currentTurn движка', () => {
  const ctx = { console, appData: { campaign: { currentTurn: 7, opUnits: [], enemyOpUnits: [] } } };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(ARTILLERY, ctx);
  assert.equal(vm.runInContext('operationalArtilleryTurn()', ctx), 7);
  ctx.appData.campaign.currentTurn = 3;
  assert.equal(vm.runInContext('operationalArtilleryTurn()', ctx), 3);
});

// ── 5. Память об огне работает без движка: запись, чтение, старение ──
test('память об огне работает в изоляции', () => {
  const ctx = {
    console,
    appData: { campaign: { currentTurn: 4, opUnits: [], enemyOpUnits: [], opShotLinesCurrent: [] } },
    OP_SHOT_LINES_LIMIT: 60,
    getOpHexDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    redrawOperationalMap: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(MEMORY, ctx);
  vm.runInContext("noteEnemyAIFireMemory({ name: 'ПТО', col: 5, row: 4 });", ctx);
  assert.equal(vm.runInContext('enemyAIFireMemoryHexes(4).length', ctx), 1);
  assert.equal(vm.runInContext('operationalAIHexNearRememberedFire(6, 4, 2, 2)', ctx), true);
  ctx.appData.campaign.currentTurn = 20;
  assert.equal(vm.runInContext('enemyAIFireMemoryHexes(4).length', ctx), 0, 'запись стареет');
});

console.log(failed.length
  ? `\nFAIL: ${failed.length} из ${n + failed.length}\n` + failed.map(line => ' - ' + line).join('\n')
  : `\nPASS: ${n} проверок выноса логики ИИ из монолита.`);
if (failed.length) process.exitCode = 1;
