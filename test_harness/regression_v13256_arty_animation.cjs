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
  assert.match(resolve, /tacticalRegisterArtyFlash\(hexKey, impactSide/, 'фактический гекс разрыва подсвечивается на карте');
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
  let list = vm.runInContext('tacticalArtilleryPendingCallList().map(c => c.arriveTurn)', c);
  assert.deepEqual(list, [], 'цель вражеского заказа не раскрывается');
  c.appData.campaign.activeBattles[0].pendingArtillery[0].side = 'player';
  list = vm.runInContext('tacticalArtilleryPendingCallList().map(c => c.arriveTurn)', c);
  assert.deepEqual(list, [6], 'заказчик видит только свой активный вызов');
}, 'цель артобстрела видит только заказавшая его сторона');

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
  // Оппонент видит только реальный разрыв, без рамки и координаты заказанной цели.
  c.appData.campaign.activeBattles[0].pendingArtillery[0].side = 'enemy';
  const fn = vm.runInContext('drawTacticalArtyPendingHexes', c);
  c.appData.map.artyImpactFlashes.push({ hexKey: '5,3', side: 'enemy', count: 3, until: Date.now() + 5000 });
  fn(g, 30);
  let texts = g.calls.fillText.join(' | ');
  assert.doesNotMatch(texts, /Обстрел|Артналёт/, 'opponent is not shown the requested target');
  assert.match(texts, /×3/, 'impact animation shows the number of shells');
  assert.equal(g.calls.stroke, 1, 'only the actual impact is drawn');
  // Заказчик видит прицельную рамку с обратным отсчётом.
  c.appData.campaign.activeBattles[0].pendingArtillery[0].side = 'player';
  const ownerCtx = fakeCtx();
  fn(ownerCtx, 30);
  texts = ownerCtx.calls.fillText.join(' | ');
  assert.match(texts, /Артналёт через 2/, 'owner countdown marker is drawn on the target hex');
  assert.ok(ownerCtx.calls.stroke >= 2, 'owner marker and impact are both visible');
}, 'заказчик видит цель и отсчёт, соперник — только фактический разрыв');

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
