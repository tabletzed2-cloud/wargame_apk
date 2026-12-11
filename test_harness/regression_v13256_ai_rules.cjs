'use strict';
// ⚡ v13.256: правила, на которых строятся доктрины ИИ.
//   1. Огонь по готовности у средней артиллерии (82-мм миномёты, САУ, 75-мм
//      пушка) — только в зоне видимости 3 гекса; дальний обстрел гекса идёт
//      отдельным приказом и занимает батарею до конца хода.
//   2. Тактическая артподдержка недоступна батарее, занятой другим приказом
//      обстрела; причина называется в статусе.
//   3. Окружение спрятавшейся стороны: 3 из 4 зон отхода = окружение.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sliceFunction, sliceConst, ROOT } = require('./extract');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let n = 0, f = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { f.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

function sandbox(extra = {}) {
  const context = {
    console,
    appData: { squads: [], map: null, campaign: { opUnits: [], enemyOpUnits: [], activeBattles: [], currentTurn: 1 } },
    OP_MAP_COLS: 20, OP_MAP_ROWS: 15,
    log: () => {}, saveData: () => {}, redrawOperationalMap: () => {},
    ...extra
  };
  context.window = context;
  vm.createContext(context);
  return context;
}

// ── 1. Огонь по готовности и навесной обстрел гекса ──
test('огонь по готовности средней артиллерии ограничен 3 гексами', () => {
  const ctx = sandbox();
  vm.runInContext(sliceFunction(HTML, 'isMediumArtillery'), ctx);
  vm.runInContext(sliceFunction(HTML, 'operationalMediumArtilleryRange'), ctx);
  vm.runInContext(sliceConst(HTML, 'OPERATIONAL_FIRE_AT_WILL_ARTILLERY_RANGE'), ctx);
  vm.runInContext(sliceConst(HTML, 'OPERATIONAL_FIRE_AT_WILL_SIGHT_RANGE'), ctx);
  vm.runInContext(sliceFunction(HTML, 'operationalFireAtWillRange'), ctx);
  ctx.mortar = { name: 'Батарея 82-мм миномётов', type: 'mortar_battery' };
  ctx.sau = { name: 'САУ Brugge', type: 'sau_battery' };
  ctx.rifle = { name: 'Пехотный взвод', type: 'infantry_platoon' };
  assert.equal(vm.runInContext('operationalFireAtWillRange(mortar)', ctx), 3, '82-мм миномёты — 3 гекса');
  assert.equal(vm.runInContext('operationalFireAtWillRange(sau)', ctx), 3, 'САУ — 3 гекса');
  assert.equal(vm.runInContext('operationalFireAtWillRange(rifle)', ctx), 3, 'пехота — 3 гекса');
  assert.equal(vm.runInContext('operationalMediumArtilleryRange(sau)', ctx), 10, 'штатная дальность для приказа обстрела сохранена');
});

test('навесной обстрел гекса стоит 1 ОД и занимает батарею до конца хода', () => {
  const ctx = sandbox();
  vm.runInContext(sliceConst(HTML, 'OP_HEX_FIRE_AP_COST'), ctx);
  vm.runInContext(sliceFunction(HTML, 'isMediumArtistryFireOrder'), ctx);
  vm.runInContext(sliceFunction(HTML, 'markOperationalUnitBusyWithHexFire'), ctx);
  vm.runInContext(sliceFunction(HTML, 'clearOperationalUnitHexFireBusy'), ctx);
  vm.runInContext(sliceFunction(HTML, 'operationalUnitBusyWithHexFire'), ctx);
  vm.runInContext("function isMediumArtillery(u){return /САУ|миномет|миномёт|пушка 75/i.test(String(u&&u.name||''));}", ctx);
  ctx.unit = { name: 'САУ Brugge', ap: 4 };
  assert.equal(vm.runInContext('isMediumArtistryFireOrder(unit)', ctx), true);
  assert.equal(vm.runInContext('operationalUnitBusyWithHexFire(unit)', ctx), false, 'сначала батарея свободна');
  vm.runInContext('markOperationalUnitBusyWithHexFire(unit, "shoot")', ctx);
  assert.equal(vm.runInContext('operationalUnitBusyWithHexFire(unit)', ctx), true, 'после залпа занята');
  ctx.appData.campaign.currentTurn = 2;
  assert.equal(vm.runInContext('operationalUnitBusyWithHexFire(unit)', ctx), false, 'в новом ходу снова свободна');
  assert.equal(vm.runInContext('OP_HEX_FIRE_AP_COST', ctx), 1);
});

test('приказ обстрела гекса проверяет ОД у средней артиллерии', () => {
  assert.ok(/isMediumArtistryFireOrder\(unit\) && Number\(unit\.ap\) < OP_HEX_FIRE_AP_COST/.test(sliceFunction(HTML, 'executeShootOrder')),
    'без ОД обстрел гекса ждёт следующего хода');
  assert.ok(/unit\.ap = salvoRefused \? savedAP : Math\.max\(savedAP - hexFireAPSpent, 0\)/.test(sliceFunction(HTML, 'executeShootOrder')),
    'ОД не возвращаются «полным запасом» после навесного залпа');
  assert.ok(/isMediumArtillery\(shooter\) &&\s*distance > operationalFireAtWillRange\(shooter\)/.test(HTML),
    'прямая наводка средней артиллерии — только в зоне видимости');
});

// ── 2. Тактическая артподдержка и занятость батарей ──
test('батарея с активным приказом обстрела не поддерживает тактический бой', () => {
  const ctx = sandbox();
  vm.runInContext(sliceFunction(HTML, 'operationalHexFireOrderActive'), ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalBatteryBusyReason'), ctx);
  vm.runInContext('var hardMode = { orders: [] };', ctx);
  ctx.battery = { name: 'Батарея 82-мм миномётов', col: 3, row: 3 };
  ctx.other = { name: 'САУ Brugge', col: 4, row: 3 };
  ctx.appData.campaign.opUnits = [ctx.battery, ctx.other];
  assert.equal(vm.runInContext('tacticalBatteryBusyReason(battery)', ctx), null, 'свободная батарея доступна');
  ctx.hardMode = vm.runInContext('hardMode', ctx);
  vm.runInContext('hardMode.orders.push({ toUnitId: 0, type: "shoot", status: "active" })', ctx);
  assert.match(vm.runInContext('tacticalBatteryBusyReason(battery)', ctx), /приказ обстрела/, 'свой приказ обстрела блокирует');
  assert.equal(vm.runInContext('tacticalBatteryBusyReason(other)', ctx), null, 'вторая батарея свободна');
  ctx.battery.firedThisTurn = true;
  assert.match(vm.runInContext('tacticalBatteryBusyReason(battery)', ctx), /уже ведёт огонь/);
  assert.ok(/tacticalBatteryBusyReason\(unit\)/.test(sliceFunction(HTML, 'tacticalArtilleryBatteries')),
    'фильтр занятости применяется в списке батарей');
  assert.ok(/Нет свободной батареи/.test(sliceFunction(HTML, 'tacticalArtilleryStatus')),
    'игрок видит причину отказа');
});

// ── 3. Блокада путей отхода ──
function siegeContext(playerPositions, enemyPositions, size) {
  const grid = {};
  const context = sandbox();
  context.appData.squads = playerPositions.map((pos, i) => ({
    name: `Свои ${i}`, hexPos: pos, detected: false, fighters: [{ hp: 1 }]
  }));
  context.appData.map = {
    mapSize: size, grid,
    enemySquads: enemyPositions.map((pos, i) => ({
      name: `Враг ${i}`, hexPos: pos, detected: true, fighters: [{ hp: 1 }]
    }))
  };
  const place = (list, side) => list.forEach((squad, idx) => {
    const key = squad.hexPos.join(',');
    const cell = grid[key] || (grid[key] = {});
    const field = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
    (cell[field] = cell[field] || []).push(idx);
  });
  place(context.appData.squads, 'player');
  place(context.appData.map.enemySquads, 'enemy');
  context.getBattleSquadHex = (g, index, enemy) => {
    const squad = (enemy ? context.appData.map.enemySquads : context.appData.squads)[index];
    return squad && { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] };
  };
  context.hexGridDistance = (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y));
  context.getHexNeighbors = () => [];
  vm.runInContext(sliceConst(HTML, 'TACTICAL_SIEGE_ZONES'), context);
  vm.runInContext(sliceConst(HTML, 'TACTICAL_SIEGE_ZONES_TO_ENCIRCLE'), context);
  ['tacticalSquadIsCombatCapable', 'tacticalLiveEncirclementContext', 'tacticalSiegeSectorOf',
    'tacticalSiegeEdgeZoneOf', 'tacticalSiegeBlockedZones', 'tacticalSideIsHiding',
    'tacticalSiegeEncirclementForSide'].forEach(name =>
    vm.runInContext(sliceFunction(HTML, name), context));
  return context;
}

test('спрятавшаяся сторона окружена при перекрытии 3 из 4 выходов', () => {
  // Враг держит север (2,0), восток (19,9) и юг (9,19); запад (0,9) свободен.
  const ctx = siegeContext([[5, 5], [6, 6]], [[2, 0], [19, 9], [9, 19]], 20);
  assert.deepEqual(Array.from(vm.runInContext('tacticalSiegeBlockedZones(true)', ctx)).sort(), ['east', 'north', 'south']);
  assert.equal(vm.runInContext('tacticalSideIsHiding(appData.squads)', ctx), true, 'свои отряды не обнаружены');
  assert.equal(vm.runInContext('tacticalSiegeEncirclementForSide("player").size', ctx), 2,
    'оба скрытых отряда в блокаде');
});

test('двух перекрытых выходов недостаточно, обнаруженные не блокируются', () => {
  const twoZones = siegeContext([[5, 5]], [[2, 0], [19, 9]], 20);
  assert.equal(vm.runInContext('tacticalSiegeEncirclementForSide("player").size', twoZones), 0,
    '2 из 4 — ещё не окружение');
  const visible = siegeContext([[5, 5]], [[2, 0], [19, 9], [9, 19]], 20);
  visible.appData.squads[0].detected = true;
  assert.equal(vm.runInContext('tacticalSiegeEncirclementForSide("player").size', visible), 0,
    'обнаруженная сторона не считается спрятавшейся');
});

test('полное окружение даёт −10 духа, далее −5 за фазу', () => {
  for (const name of ['TACTICAL_ENCIRCLE_MORALE_FIRST', 'TACTICAL_ENCIRCLE_MORALE_PHASE']) {
    vm.runInContext(sliceConst(HTML, name), sandbox());
  }
  const ctx = sandbox();
  ['TACTICAL_ENCIRCLE_MORALE_FIRST', 'TACTICAL_ENCIRCLE_MORALE_PHASE',
    'tacticalMoraleScale', 'tacticalApplyEncirclementMorale'].forEach(name => {
    try { vm.runInContext(sliceConst(HTML, name), ctx); } catch (e) {}
    try { vm.runInContext(sliceFunction(HTML, name), ctx); } catch (e) {}
  });
  assert.equal(vm.runInContext('TACTICAL_ENCIRCLE_MORALE_FIRST', ctx), 10);
  assert.equal(vm.runInContext('TACTICAL_ENCIRCLE_MORALE_PHASE', ctx), 5);
});

console.log(`\nv13.256 AI rules: ${n} passed, ${f.length} failed`);
if (f.length) { console.error(f.join('\n')); process.exit(1); }
