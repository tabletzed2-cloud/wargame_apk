'use strict';
// ⚡ v13.257 (тактика п.7): «Непонятен запрос артналёта: один обстрел прошёл,
// дальше неясно; нужна анимация идущего артобстрела гекса — и на тактической,
// и на операционной карте».
//   Проверяем: (1) обе карты вызывают отрисовку идущего обстрела;
//   (2) тактическая функция берёт активные заявки из pendingArtillery и рисует
//   обратный отсчёт; (3) оперативная версия отмечает и areaFire, и заявки
//   тактических боёв; (4) при разборе залпа ставится вспышка гекса.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT, sliceFunction } = require('./extract');

let pass = 0, fail = 0;
function ok(fn, name) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { fail++; console.error('✗ ' + name + ' — ' + e.message); }
}

const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

// ── 1. вызовы из обеих отрисовок ───────────────────────────────────────────
ok(() => {
  const redrawMap = sliceFunction(HTML, 'redrawMap');
  assert.match(redrawMap, /drawTacticalArtyPendingHexes\(ctx, size\)/, 'тактическая карта рисует идущий налёт');
}, 'тактическая карта вызывает drawTacticalArtyPendingHexes');

ok(() => {
  const opRedraw = sliceFunction(HTML, 'redrawOperationalMapNow');
  assert.match(opRedraw, /drawOperationalArtyPendingHexes\(ctx, size\)/, 'оперативная карта рисует идущий обстрел');
}, 'оперативная карта вызывает drawOperationalArtyPendingHexes');

// ── 2. вспышка после разбора залпа ─────────────────────────────────────────
ok(() => {
  const resolve = sliceFunction(HTML, 'resolveTacticalArtilleryCalls');
  assert.match(resolve, /tacticalRegisterArtyFlash\(call\.targetHex/, 'попадание залпа подсвечивается на карте');
}, 'пришедший залп даёт вспышку гекса');

// ── 3. сбор активных заявок и вспышек ──────────────────────────────────────
function ctx() {
  const c = {
    console, Math, Number, String, JSON, Object, Array, Date,
    currentTurn: 4,
    log: () => {},
    redrawMap: () => {},
    appData: {
      map: {
        centers: [
          { key: '2,2', x: 100, y: 100 },
          { key: '5,3', x: 300, y: 150 },
        ],
        grid: { '2,2': {}, '5,3': {} },
        artyImpactFlashes: []
      },
      campaign: {
        currentTurn: 7,
        opUnits: [],
        activeBattles: [
          { id: 'b1', hexKey: '5,3', pendingArtillery: [
            { targetHex: '2,2', arriveTurn: 6, shells: 4, resolved: false, side: 'enemy' },
            { targetHex: '2,2', arriveTurn: 4, shells: 4, resolved: true },
          ] },
        ]
      },
      currentBattleId: 'b1'
    },
    tacticalArtilleryRecord: () => null
  };
  c.window = c;
  vm.createContext(c);
  ['artilleryCountdownLabel', 'tacticalArtilleryPendingCallList', 'tacticalRegisterArtyFlash',
    'drawTacticalArtyPendingHexes', 'drawOperationalArtyPendingHexes'].forEach(name => {
    vm.runInContext(sliceFunction(HTML, name), c);
  });
  // tacticalArtilleryPendingCallList берёт бой через tacticalArtilleryRecord — подменяем.
  vm.runInContext('tacticalArtilleryRecord = () => appData.campaign.activeBattles[0];', c);
  return c;
}

ok(() => {
  const c = ctx();
  const list = vm.runInContext('tacticalArtilleryPendingCallList().map(c => c.arriveTurn)', c);
  assert.deepEqual(list, [6], 'разобранная заявка в счёт не идёт');
}, 'активные заявки = неразобранные записи pendingArtillery');

ok(() => {
  const c = ctx();
  const label = vm.runInContext("artilleryCountdownLabel({ arriveTurn: 6 }, 4)", c);
  assert.match(label, /через 2 хода/, 'отсчёт до залпа: ' + label);
  assert.match(vm.runInContext("artilleryCountdownLabel({ arriveTurn: 4 }, 4)", c), /в этом ходу/);
}, 'подпись отсчёта до прихода залпа');

// фейковый 2d-контекст: считаем заливки/штрихи и тексты
function fakeCtx() {
  const calls = { fillText: [], strokeRect: 0, fillRect: 0, stroke: 0, arc: 0 };
  return {
    calls,
    globalAlpha: 1, lineWidth: 1, fillStyle: '', strokeStyle: '', font: '', textAlign: '', textBaseline: '',
    save() {}, restore() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
    fill() {}, stroke() { calls.stroke++; }, setLineDash() {}, rect() {},
    fillRect() { calls.fillRect++; }, strokeRect() { calls.strokeRect++; },
    measureText(t) { return { width: String(t).length * 6 }; },
    fillText(t) { calls.fillText.push(String(t)); }, arc() { calls.arc++; },
    drawImage() {}, clip() {}, translate() {}, scale() {}
  };
}

ok(() => {
  const c = ctx();
  const g = fakeCtx();
  // Заявка врага на гекс 2,2 → рамка + плашка «Обстрел через 2».
  c.appData.campaign.activeBattles[0].pendingArtillery[0].side = 'enemy';
  const pending = vm.runInContext('tacticalArtilleryPendingCallList()', c);
  assert.equal(pending.length, 1, 'одна активная заявка');
  const fn = vm.runInContext('drawTacticalArtyPendingHexes', c);
  // Мок вспышки: попадание уже пришло на 5,3.
  c.appData.map.artyImpactFlashes.push({ hexKey: '5,3', side: 'enemy', count: 3, until: Date.now() + 5000 });
  fn(g, 30);
  const texts = g.calls.fillText.join(' | ');
  assert.match(texts, /Обстрел через 2/, 'плашка отсчёта на гексе: ' + texts);
  assert.match(texts, /×3/, 'вспышка показывает число снарядов');
  assert.ok(g.calls.stroke >= 2, 'рамка заявки и вспышка нарисованы');
}, 'тактическая карта: рамка заявки, отсчёт и вспышка залпа');

ok(() => {
  const c = ctx();
  const g = fakeCtx();
  // areaFire на оперативной карте + заявка тактического боя в гексе 5,3.
  c.appData.campaign.opMapGrid = { '1,1': { areaFire: { turn: 7, turnsLeft: 2, rounds: 12 } } };
  c.appData.campaign.activeBattles[0].pendingArtillery[0].side = 'player';
  const fn = vm.runInContext('drawOperationalArtyPendingHexes', c);
  fn(g, 30);
  const texts = g.calls.fillText.join(' | ');
  assert.match(texts, /💥 12/, 'метка areaFire подписана числом снарядов');
  assert.match(texts, /📻/, 'заявка из тактического боя видна на оперативной карте');
  assert.match(texts, /1×4/, 'видно, сколько снарядов заказано: ' + texts);
}, 'оперативная карта: идущий обстрел гекса и заявки боёв');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
