'use strict';
// ⚡ v13.256 (тактика п.2): «Пункт боепитания должен появляться в гексе штаба
// взвода; если взвод вступил в текущий бой — у него свой пункт боепитания,
// а не тот, что уже был на карте».
//   Метка 📦 привязана к гексу, где штаб взвода впервые появился в этом бою.
//   Раньше якорь запоминался по порядковому номеру штаба в списке отрядов:
//   подкрепление, вошедшее в идущий бой, получало якорь чужого (уже стоявшего)
//   штаба и «свой» пункт на карте чужого взвода.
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

const SRC = fs.readFileSync(path.join(ROOT, 'js/hexmaps.js'), 'utf8');

function makeMap(size) {
  const grid = {};
  for (let col = 0; col < (size || 10); col++) {
    for (let row = 0; row < (size || 10); row++) {
      grid[col + ',' + row] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] };
    }
  }
  return { grid, enemySquads: [] };
}

function supplyContext() {
  const ctx = {
    console, Math, Number, String, JSON, Object, Array,
    appData: { map: makeMap() },
    log: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ['isPlatoonHQBattleSquad', 'supplyPointStateKey', 'supplyPointOriginStateKey',
    'supplyPointOriginKeyForSide', 'syncSupplyPointsOnGrid'].forEach(name => {
    vm.runInContext(sliceFunction(SRC, name), ctx);
  });
  vm.runInContext(`var SUPPLY_POINT_MARKER = 'ammoPoint';
    var liveMap = { grid: {}, enemySquads: [] };
    for (let c = 0; c < 10; c++) for (let r = 0; r < 10; r++)
      liveMap.grid[c + ',' + r] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] };`, ctx);
  ctx.marked = () => vm.runInContext(
    `Object.keys(liveMap.grid).filter(k => (liveMap.grid[k].markers || []).includes('ammoPoint')).sort()`, ctx);
  ctx.syncPlayer = squads => vm.runInContext(
    `syncSupplyPointsOnGrid(liveMap, ${JSON.stringify(squads)}, 'squadIds', 'player')`, ctx);
  ctx.syncEnemy = squads => vm.runInContext(
    `syncSupplyPointsOnGrid(liveMap, ${JSON.stringify(squads)}, 'enemySquadIds', 'enemy')`, ctx);
  ctx.place = (side, index, key) => vm.runInContext(
    `liveMap.grid['${key}'].${side === 'enemy' ? 'enemySquadIds' : 'squadIds'} = [${index}];`, ctx);
  return ctx;
}

const hq = (unit, hexPos) => ({ name: 'Штаб взвода ' + unit, opUnitName: unit, faction: 'BeVe',
  fighters: [{ name: 'связист', hp: 3 }], hexPos, isRetreated: false });
const rifle = (unit, hexPos) => ({ name: 'Отделение ' + unit, opUnitName: unit, faction: 'BeVe',
  fighters: [{ name: 'стрелок', hp: 3 }], hexPos, isRetreated: false });

{
  const ctx = supplyContext();
  ok(() => {
    ctx.place('player', 0, '2,2');
    ctx.place('player', 1, '2,3');
    ctx.syncPlayer([hq('Взвод №1', [2, 2]), rifle('Взвод №1', [2, 3])]);
    assert.deepEqual(ctx.marked(), ['2,2'], 'пункт боепитания стоит в гексе штаба взвода');
  }, 'пункт боепитания появляется в гексе штаба своего взвода');

  ok(() => {
    // Штаб второго взвода вошёл в идущий бой на своём гексе.
    ctx.place('player', 2, '6,6');
    ctx.syncPlayer([hq('Взвод №1', [2, 2]), rifle('Взвод №1', [2, 3]), hq('Взвод №2', [6, 6])]);
    assert.deepEqual(ctx.marked(), ['2,2', '6,6'], 'у нового взвода свой пункт в гексе своего штаба');
  }, 'взвод, вошедший в идущий бой, получает СВОЙ пункт боепитания, а не чужой');

  ok(() => {
    // У второго взвода штаб переехал — метка остаётся там, где бой для него начался.
    ctx.place('player', 2, '7,7');
    ctx.syncPlayer([hq('Взвод №1', [2, 2]), rifle('Взвод №1', [2, 3]), hq('Взвод №2', [7, 7])]);
    assert.deepEqual(ctx.marked(), ['2,2', '6,6'], 'пункт закреплён за местом штаба на начало боя');
  }, 'перемещение штаба не утаскивает пункт боепитания с исходного гекса');

  ok(() => {
    ctx.place('enemy', 0, '8,8');
    ctx.syncEnemy([{ name: 'Штаб взвода ИИ', opUnitName: 'Взвод ИИ', faction: 'A.I.R.F.',
      fighters: [{ hp: 3 }], isRetreated: false }]);
    assert.deepEqual(ctx.marked(), ['2,2', '6,6', '8,8'], 'пункт противника добавляется, свои не пропадают');
  }, 'пункты обеих сторон живут раздельно');

  ok(() => {
    assert.match(SRC, /supplyPointOriginsByUnitEnemy/,
      'якорь пункта хранится по взводу');
    assert.match(SRC, /const remembered = unitName \? byUnit\[unitName\] : prev\[hqOrdinal\];/,
      'новый взвод не наследует якорь чужого штаба');
  }, 'якорь пункта привязан к взводу, а не к порядковому номеру штаба');
}

console.log(`\nv13.256 пункты боепитания: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
