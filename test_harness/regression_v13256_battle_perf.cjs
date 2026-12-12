'use strict';
// ⚡ v13.257 (тактика п.5): «при большом числе отрядов лаги».
//   Замер в браузере показал, что тормозит не отрисовка (10 мс), а фаза ИИ:
//   6.2 с на 24+24 отряда. Виновник — поиск позиции отряда перебором всех
//   гексов карты (170 292 вызова за фазу) и полный перебор целей на каждое
//   действие (7 712 проверок). Проверяем исправления поведением:
//   1) индекс позиций отвечает так же, как прямой перебор (в т.ч. дубли и
//      отряды вне карты), и обновляется после перемещения;
//   2) индекс пересобирается, даже если состав гексов по количеству совпал;
//   3) поиск цели кешируется на время перебора одного стрелка и сбрасывается
//      при смене состояния (ОД, выстрелы, другой стрелок).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, sliceFunction, sliceConst} = require('./extract');

let pass = 0, fail = 0;
function ok(fn, name) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { fail++; console.error('✗ ' + name + ' — ' + e.message); }
}

const HEX = fs.readFileSync(path.join(ROOT, 'js/hexmaps.js'), 'utf8');
const MA = fs.readFileSync(path.join(ROOT, 'js/map_actions.js'), 'utf8');

function hexContext() {
  const ctx = {console, Math, Number, String, Object, Array, Map, Set};
  vm.createContext(ctx);
  vm.runInContext(sliceConst(HEX, 'battleSquadHexIndexCache'), ctx);
  ['battleSquadHexGridSignature', 'battleSquadHexIndex', 'getBattleSquadHex'].forEach(name => {
    vm.runInContext(sliceFunction(HEX, name), ctx);
  });
  vm.runInContext(`
    var grid = {};
    for (let c = 0; c < 20; c++) for (let r = 0; r < 20; r++) grid[c + ',' + r] = {type: 'grass', squadIds: [], enemySquadIds: []};
    function linear(gridArg, idx, isEnemy) {
      for (const k in gridArg) {
        const cell = gridArg[k];
        const arr = isEnemy ? cell.enemySquadIds : cell.squadIds;
        if (arr && arr.includes(idx)) { const p = k.split(',').map(Number); return {col: p[0], row: p[1], key: k}; }
      }
      return null;
    }
  `, ctx);
  return ctx;
}

ok(() => {
  const ctx = hexContext();
  const res = vm.runInContext(`(() => {
    grid['5,7'].squadIds = [3];
    grid['12,4'].enemySquadIds = [1];
    grid['0,0'].squadIds = [0, 2];
    const checks = [];
    for (const [idx, side] of [[3, false], [1, true], [0, false], [2, false], [9, false], [9, true]]) {
      const a = getBattleSquadHex(grid, idx, side);
      const b = linear(grid, idx, side);
      checks.push(JSON.stringify(a) === JSON.stringify(b));
    }
    const s = getBattleSquadHex(grid, 3, false);
    return {checks, sample: s.col + ',' + s.row + '|' + s.key};
  })()`, ctx);
  assert.ok(res.checks.every(Boolean), 'индекс отвечает так же, как перебор: ' + JSON.stringify(res.checks));
  assert.equal(res.sample, '5,7|5,7', 'позиция найдена');
}, 'индекс позиций совпадает с перебором карты (включая «не на карте»)');

ok(() => {
  const ctx = hexContext();
  const res = vm.runInContext(`(() => {
    grid['3,3'].squadIds = [7];
    const before = getBattleSquadHex(grid, 7, false).key;
    grid['3,3'].squadIds = [];
    grid['8,9'].squadIds = [7];
    const after = getBattleSquadHex(grid, 7, false).key;
    // перемещение с гекса на гекс без изменения количества составов
    grid['8,9'].squadIds = [];
    grid['4,4'].squadIds = [7];
    const identicalCount = getBattleSquadHex(grid, 7, false).key;
    return {before, after, identicalCount};
  })()`, ctx);
  assert.equal(res.before, '3,3', 'позиция до перемещения');
  assert.equal(res.after, '8,9', 'позиция после перемещения');
  assert.equal(res.identicalCount, '4,4', 'пересборка и при том же числе составов');
}, 'индекс обновляется после перемещения отряда');

ok(() => {
  const ctx = hexContext();
  const res = vm.runInContext(`(() => {
    grid['2,2'].squadIds = [5];
    const first = battleSquadHexIndex(grid);
    for (let i = 0; i < 50; i++) getBattleSquadHex(grid, 5, false);
    const sameIndex = battleSquadHexIndex(grid) === first;
    grid['2,2'].squadIds = [5, 6];
    const rebuilt = battleSquadHexIndex(grid) !== first;
    return {sameIndex, changed: rebuilt};
  })()`, ctx);
  assert.ok(res.sameIndex, 'без изменений индекс не пересобирается');
  assert.ok(res.changed, 'при изменении состава индекс пересобирается');
}, 'индекс кешируется и сбрасывается по изменению состава');

// ── кеш целей: собираем минимальный контекст map_actions ────────────────────
function actionContext() {
  const player = {name: 'Цель', detected: true, fighters: [{hp: 3}], hexPos: [6, 6]};
  const shooter = {name: 'Стрелок', faction: 'A.I.R.F.', tacticalAP: 6, ammoSmall: 9, grenades: 0,
    fighters: [{hp: 3}], crewInstances: [], hexPos: [4, 6]};
  const grid = {};
  for (let c = 0; c < 12; c++) for (let r = 0; r < 12; r++) grid[c + ',' + r] = {type: 'grass', squadIds: [], enemySquadIds: []};
  grid['4,6'].enemySquadIds = [0];
  grid['6,6'].squadIds = [0];
  const ctx = {
    console, Math, Number, String, Object, Array, Map, Set, JSON,
    appData: {squads: [player], map: {grid, enemySquads: [shooter], attackerSide: 'enemy'}},
    currentTurn: 1,
    log: () => {},
    getFactionCrewWeapons: () => [],
    mapActionEnemyAlive: s => (s.fighters || []).filter(f => f && f.hp > 0).length,
    mapActionEnemyIsVehicle: () => false,
    mapActionEnemyIsDot: () => false,
    mapActionHexDistance: (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row)),
    hexGridDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    tacticalHasLineOfSight: () => true,
    tacticalVehicleWeaponCanTarget: () => true,
    tacticalSmokeBlocksSight: () => false,
    tacticalIsMeleeEngaged: () => false,
    getTacticalCoverInfoForSquad: () => ({mod: 0}),
    getTacticalCoverInfoForEnemy: () => ({mod: 0}),
    tacticalBtrCanFire: () => true,
    tacticalForestDepth: () => 0,
    isForestHexType: () => false,
    smallArmsBlockedByForest: () => null
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(sliceConst(HEX, 'battleSquadHexIndexCache'), ctx);
  ['battleSquadHexGridSignature', 'battleSquadHexIndex', 'getBattleSquadHex'].forEach(name => {
    vm.runInContext(sliceFunction(HEX, name), ctx);
  });
  vm.runInContext(MA.slice(MA.indexOf('var MAP_ACTION_DEFS = ['), MA.indexOf('function mapUndoButtonMarkup')), ctx);
  ['mapActionDefById', 'mapActionEvalTarget', 'mapActionAvailableTargetsForSide',
    'mapActionShooterCacheKey', 'mapActionClearTargetCache'].forEach(name => {
    vm.runInContext(sliceFunction(MA, name), ctx);
  });
  // функции кеша объявлены после своих констант — подгружаем константы отдельно
  vm.runInContext(sliceFunction(MA, 'mapActionBeginShooterCache'), ctx);
  return {ctx, shooter, player};
}

ok(() => {
  const {ctx} = actionContext();
  const res = vm.runInContext(`(() => {
    mapActionEvalTarget = (function (original) {
      return function (...args) { globalThis.__evalCalls = (globalThis.__evalCalls || 0) + 1; return original.apply(this, args); };
    })(mapActionEvalTarget);
    const restore = mapActionBeginShooterCache(0, 'enemy');
    mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    const withCache = globalThis.__evalCalls;
    restore();
    mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    const afterRestore = globalThis.__evalCalls - withCache;
    const restore2 = mapActionBeginShooterCache(0, 'enemy');
    appData.map.enemySquads[0].tacticalAP = 2;
    mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    restore2();
    const afterAP = globalThis.__evalCalls - withCache - afterRestore;
    mapActionClearTargetCache();
    mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    return {withCache, afterRestore, afterAP, size: mapActionTargetCache.size};
  })()`, ctx);
  assert.equal(res.withCache, 1, 'три запроса одного стрелка — одна проверка целей: ' + JSON.stringify(res));
  assert.equal(res.afterRestore, 1, 'вне области кеша цель проверяется заново');
  assert.equal(res.afterAP, 1, 'после траты ОД кеш пересчитывается');
}, 'кеш набора целей: одна проверка на действие в пределах хода отряда');

ok(() => {
  const {ctx} = actionContext();
  const res = vm.runInContext(`(() => {
    const restore = mapActionBeginShooterCache(0, 'enemy');
    const first = mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    // другой стрелок не должен получить чужой кеш
    const other = mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    restore();
    return {same: first === other, length: first.length};
  })()`, ctx);
  assert.ok(res.same, 'в пределах хода отряда результат переиспользуется');
  assert.equal(res.length, 1, 'цель найдена');
  const idx = vm.runInContext('mapActionShooterCacheKey(0, "enemy")', ctx);
  assert.match(String(idx), /^enemy\|0\|/, 'ключ кеша включает сторону и индекс стрелка: ' + idx);
}, 'кеш целей привязан к стрелку и текущему состоянию');

ok(() => {
  const {ctx} = actionContext();
  const res = vm.runInContext(`(() => {
    mapActionEvalTarget = (function (original) {
      return function (...args) { globalThis.__ev2 = (globalThis.__ev2 || 0) + 1; return original.apply(this, args); };
    })(mapActionEvalTarget);
    const restore = mapActionBeginShooterCache(0, 'enemy');
    mapActionAvailableTargetsForSide(0, 'smallArms', { vehicleWeaponKey: 'a' }, 'enemy');
    mapActionAvailableTargetsForSide(0, 'smallArms', { vehicleWeaponKey: 'a' }, 'enemy');
    const oneWeapon = globalThis.__ev2;
    mapActionAvailableTargetsForSide(0, 'smallArms', { vehicleWeaponKey: 'b' }, 'enemy');
    const twoWeapons = globalThis.__ev2;
    restore();
    return {oneWeapon, twoWeapons};
  })()`, ctx);
  // v13.257 (фикс CI): раньше кеш различал действия только по id, поэтому
  // второй ствол (extra.vehicleWeaponKey) получал цели первого — танк
  // «стрелял» через неготовый пулемёт, а огнемёт сапёра терял цель.
  assert.equal(res.oneWeapon, 1, 'повтор того же ствола берётся из кеша: ' + JSON.stringify(res));
  assert.equal(res.twoWeapons, 2, 'другой ствол (extra) считается отдельно: ' + JSON.stringify(res));
}, 'кеш целей различает действия с разным extra (ствол машины, расчёт)');

ok(() => {
  const {ctx} = actionContext();
  const res = vm.runInContext(`(() => {
    const restore = mapActionBeginShooterCache(0, 'enemy');
    const first = mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    restore();
    // Тот же стрелок, те же ОД/БК и те же гексы, но это ДРУГОЙ бой: новая
    // карта и новая (скрытая) цель. Кеш прежнего боя не должен отвечать.
    const oldEnemySquads = appData.map.enemySquads;
    const hidden = { name: 'Скрытая', hidden: true, detected: false, fighters: [{ hp: 3 }], hexPos: [6, 6] };
    appData.squads = [hidden];
    appData.map = { grid: {}, enemySquads: oldEnemySquads };
    for (let c = 0; c < 12; c++) for (let r = 0; r < 12; r++) appData.map.grid[c + ',' + r] = { type: 'grass', squadIds: [], enemySquadIds: [] };
    appData.map.grid['6,6'].squadIds = [0];
    appData.map.grid['4,6'].enemySquadIds = [0];
    const restore2 = mapActionBeginShooterCache(0, 'enemy');
    const second = mapActionAvailableTargetsForSide(0, 'smallArms', null, 'enemy');
    restore2();
    return {first: first.length, second: second.length};
  })()`, ctx);
  assert.equal(res.first, 1, 'в первом бою цель найдена: ' + JSON.stringify(res));
  assert.equal(res.second, 0, 'скрытая цель нового боя не считается найденной по кешу прежнего: ' + JSON.stringify(res));
}, 'кеш целей сбрасывается при смене карты боя');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
