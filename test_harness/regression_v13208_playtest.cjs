'use strict';
// ⚡ v13.208: регрессии на 19 пунктов плейтеста.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, SRC, sliceFunction, sliceConst, ROOT } = require('./extract.js');

const PLACEMENT = fs.readFileSync(ROOT + '/js/placement.js', 'utf8');
const HEXMAPS = fs.readFileSync(ROOT + '/js/hexmaps.js', 'utf8');
const MAP_ACTIONS = fs.readFileSync(ROOT + '/js/map_actions.js', 'utf8');
const DATA = fs.readFileSync(ROOT + '/js/data.js', 'utf8');
const WEAPONS = fs.readFileSync(ROOT + '/js/weapons.js', 'utf8');
const OPERATIONAL_AI = fs.readFileSync(ROOT + '/js/operational_ai.js', 'utf8');
const PLAYTEST = fs.readFileSync(ROOT + '/js/playtest_rules.js', 'utf8');

let passed = 0;
const ok = (cond, label, extra) => {
  assert.ok(cond, label + (extra !== undefined ? ` :: ${extra}` : ''));
  passed++;
  console.log(`✓ ${label}`);
};

function runSlice(ctx, src, names) {
  names.forEach(name => { try { vm.runInContext(sliceFunction(src, name), ctx); } catch (e) { console.warn('slice fail', name, e.message); } });
}
function runConst(ctx, src, names) {
  names.forEach(name => { try { vm.runInContext(sliceConst(src, name), ctx); } catch (e) { console.warn('const fail', name, e.message); } });
}

function makeGrid(ctx, size = 7, type = 'grass') {
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    ctx.appData.map.grid[`${x},${y}`] = { type, squadIds: [], enemySquadIds: [], markers: [], rotation: 0, variant: 0, level: 0 };
  }
}

// ───────────────────────── п.4: бинокль ИИ не пишет reconRevealedHexes ─────────────────────────
{
  const observer = { name: 'Штаб', tacticalAP: 2, hexPos: [1, 1], fighters: [{ hp: 3 }] };
  const target = { name: 'Скрытая пехота', hidden: true, detected: false, hexPos: [2, 1], fighters: [{ hp: 3 }] };
  const ctx = {
    appData: { squads: [target], map: { grid: { '1,1': { enemySquadIds: [0] }, '2,1': { squadIds: [0] } }, enemySquads: [observer] } },
    currentTurn: 3,
    window: { tacticalHasLineOfSight: () => true },
    getBattleSquadHex: (_g, i, enemy) => {
      const s = (enemy ? ctx.appData.map.enemySquads : ctx.appData.squads)[i];
      return { key: s.hexPos.join(','), col: s.hexPos[0], row: s.hexPos[1] };
    },
    tacticalActionAllowed: (_s, _a, _q, o) => o && o.side === 'enemy' && o.ai,
    getTacticalSideAP: s => s.tacticalAP,
    spendTacticalSideAP: (s, n) => { s.tacticalAP -= n; return true; },
    log: () => {},
  };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(ROOT + '/js/tactical_rules.js', 'utf8'), ctx);
  vm.runInContext(MAP_ACTIONS, ctx);
  assert.equal(ctx.run("mapActionUseBinocularsForSide(0, '2,1', 'enemy')"), true);
  assert.equal(target.detected, true);
  ok(ctx.appData.map.reconRevealedHexes === undefined,
    'п.4: бинокль ИИ обнаруживает цель, но не пишет reconRevealedHexes (нет жёлтых гексов игрока)');
}

// ───────────────────────── п.3: пункт боепитания врага на гексе боя скрыт ─────────────────────────
{
  const { createSandbox, freshAppData } = require('./sandbox.js');
  const s = createSandbox(freshAppData());
  s.evalCtx(`appData.currentBattleId = 1; appData.map = { hexKey: '4,4', grid: {}, enemySquads: [] };`);
  const hidden = s.evalCtx(`(function () {
    var map = { autoSupplyKeysEnemy: ['4,4'], hexKey: '4,4', enemySquads: [
      { name: 'Штаб взвода', detected: false, hexPos: [4,4], fighters: [{ hp: 3 }] }] };
    return supplyPointVisibleToPlayer(map, '4,4');
  })()`);
  ok(hidden === false, 'п.3: гекс текущего боя больше не раскрывает вражеский пункт боепитания автоматически');
  const revealed = s.evalCtx(`(function () {
    var map = { autoSupplyKeysEnemy: ['4,4'], hexKey: '4,4', enemySquads: [
      { name: 'Штаб взвода', detected: true, hexPos: [4,4], fighters: [{ hp: 3 }] }] };
    return supplyPointVisibleToPlayer(map, '4,4');
  })()`);
  ok(revealed === true, 'п.3: обнаруженный штаб по-прежнему открывает вражеский пункт боепитания');
}

// ───────────────────────── п.9: бронетехника не сдаётся из-за занятого выхода ─────────────────────────
{
  const c = vm.createContext({
    console, currentTurn: 1,
    appData: { squads: [], campaign: { online: false, opUnits: [] }, map: { mapSize: 7, grid: {}, enemySquads: [] } },
    log() {}, saveData() {}, updateUI() {}, updateTacticalTurnUI() {}, redrawMap() {},
    tacticalApplyHeadquartersLossMoralePenalties() {}, tacticalRecordNearbyMoraleLoss() {},
    tacticalIsHeadquartersSquad: s => !!s.hq, tacticalIsDotSquad: () => false, tacticalStubbornAtStartingHex: () => false,
    tacticalSquadHasStubbornCard: () => false, tacticalHasLiveHeadquartersFor: () => true,
    tacticalMoraleIsCritical: s => s.currentMorale <= 10, tacticalMoralePercent: s => s.currentMorale,
    tacticalMoraleCurrent: s => s.currentMorale, tacticalClearMeleeEngagement() {}, recordEnemyPrisoners() {},
    tacticalPlaceSurrenderMarker() {}, tacticalSideSquads: side => side === 'enemy' ? c.appData.map.enemySquads : c.appData.squads,
    tacticalSurrenderEligible: () => true, tacticalMovementContactChecks() {},
    getMovementCost: () => 1,
  });
  c.run = s => vm.runInContext(s, c);
  runSlice(c, HTML, ['tacticalRoutExitIsOccupied', 'tacticalSurrenderUnit', 'isArmoredTacticalSquad']);
  const tank = { name: 'Танк CL/39', armor: { front: 40 }, isRouting: true, retreatReason: 'morale', currentMorale: 5, fighters: [{ hp: 3 }] };
  c.appData.squads.push(tank);
  c.appData.map.grid['6,0'] = { type: 'grass', squadIds: [], enemySquadIds: [0], markers: [] };
  c.appData.map.enemySquads.push({ name: 'blocker', fighters: [{ hp: 3 }], hexPos: [6, 0], detected: true });
  c.getBattleSquadHex = (grid, index, enemy) => {
    const list = enemy ? c.appData.map.enemySquads : c.appData.squads;
    const s = list[index];
    if (!s) return null;
    const key = Object.keys(c.appData.map.grid).find(k => (c.appData.map.grid[k][enemy ? 'enemySquadIds' : 'squadIds'] || []).includes(index) ||
      (s.hexPos && s.hexPos.join(',') === k));
    if (!key) return null;
    const [col, row] = key.split(',').map(Number);
    return { key, col, row };
  };
  assert.equal(c.run("tacticalSurrenderUnit(appData.squads[0], 'player', 0, 'rout_exit_occupied')"), false);
  ok(tank.isRouting === true && !tank.isSurrendered,
    'п.9: бронетехника с занятым выходом НЕ сдаётся и продолжает отход');
  const inf = { name: 'Стрелковое', isRouting: true, retreatReason: 'morale', currentMorale: 5, fighters: [{ hp: 3 }] };
  c.appData.squads.push(inf);
  assert.equal(c.run("tacticalSurrenderUnit(appData.squads[1], 'player', 1, 'rout_exit_occupied')"), true);
  ok(inf.isSurrendered === true, 'п.9: пехота с занятым выходом сдаётся по прежним правилам');
}

// ───────────────────────── п.11: огонь сквозь лес по пути ─────────────────────────
{
  const ctx = { appData: { map: { grid: {} } }, currentSquad: null };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runConst(ctx, DATA, ['FOREST_LIKE_TYPES', 'TERRAIN_DATA', 'COVER_LIKE_ROCKS_TYPES']);
  runSlice(ctx, HEXMAPS, ['isForestHexType', '_hexCubeCoords', 'hexGridDistance', 'tacticalForestDepth',
    'tacticalForestOnPathCount', 'battleSquadHexGridSignature', 'battleSquadHexIndex', 'getBattleSquadHex',
    'smallArmsBlockedByForest']);
  // ⚡ кеш индекса гексов (тактика п.5) объявлен константой уровня модуля.
  vm.runInContext(sliceConst(HEXMAPS, 'battleSquadHexIndexCache'), ctx);
  const grid = ctx.appData.map.grid;
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) grid[`${x},${y}`] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] };
  [1, 2, 3].forEach(x => { grid[`${x},0`] = { type: 'forest', squadIds: [], enemySquadIds: [], markers: [] }; });
  grid['0,0'].squadIds = [0];
  grid['4,0'].enemySquadIds = [0];
  const shooter = { hexPos: [0, 0], fighters: [{ hp: 3 }] };
  const target = { hexPos: [4, 0], fighters: [{ hp: 3 }] };
  ctx.appData.squads = [shooter];
  ctx.appData.map.enemySquads = [target];
  const blocked = ctx.run("smallArmsBlockedByForest(appData.map.grid, 0, 0, 'player')");
  ok(!!blocked && blocked.depth > 2,
    'п.11: стрелковый огонь через три лесовых гекса к открытой цели запрещён');
  const grid2 = ctx.appData.map.grid;
  [1, 2].forEach(x => { grid2[`${x},0`] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] }; });
  const notBlocked = ctx.run("smallArmsBlockedByForest(appData.map.grid, 0, 0, 'player')");
  ok(!notBlocked, 'п.11: огонь через два лесовых гекса разрешён');
}

// ───────────────────────── п.12: размещение техники ─────────────────────────
{
  const ctx = { console, battle: { hexKey: '4,4', placement: { attackerSide: 'player', entryDir: 'W', battleMode: 'normal' }, tacticalMap: { grid: {} } }, appData: { map: null } };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runConst(ctx, DATA, ['TERRAIN_DATA', 'FOREST_LIKE_TYPES']);
  runSlice(ctx, HEXMAPS, ['isForestHexType']);
  runConst(ctx, PLACEMENT, ['PLACEMENT_STRIP_DEPTH']);
  runSlice(ctx, PLACEMENT, ['placementZoneKeys', 'placementMapSize',
    'placementSideAllowed', 'placementVehicleTerrainBlocked']);
  runSlice(ctx, HTML, ['vehicleFamilyFor']);
  runConst(ctx, HTML, ['VEHICLE_FAMILIES']);
  ctx.placementBicycleBlitzEligible = () => false;
  ctx.tacticalDefenderZoneKeys = () => ['0,3', '1,3', '6,3'];
  const grid = ctx.battle.tacticalMap.grid;
  ['0,3', '1,3', '6,3'].forEach(k => { grid[k] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] }; });
  grid['1,3'] = { type: 'forest', squadIds: [], enemySquadIds: [], markers: [] };
  grid['0,3'] = { type: 'rocks', squadIds: [], enemySquadIds: [], markers: [] };
  ctx.armor = { name: 'Танк', armor: { front: 40 } };
  ctx.inf = { name: 'Стрелковое отделение' };
  ok(ctx.run("placementSideAllowed(battle, 'player', '0,3', armor)") === false, 'п.12: техника не разворачивается на камнях');
  // ⚡ v13.209 (уточнение): лес разрешён той технике, которая может по нему перемещаться.
  ok(ctx.run("placementSideAllowed(battle, 'enemy', '1,3', armor)") === true, 'п.12: ИИ разворачивает в лесу технику, способную ехать по лесу');
  ok(ctx.run("placementSideAllowed(battle, 'player', '1,3', armor)") === true, 'п.12: игрок по-прежнему может поставить технику в лес');
  ok(ctx.run("placementSideAllowed(battle, 'enemy', '1,3', inf)") === true, 'п.12: пехота в лесу размещается как раньше');
  ok(ctx.run("placementSideAllowed(battle, 'enemy', '6,3', armor)") === true, 'п.12: техника на траве размещается');
  // Правило движения машины (getMovementCost) приоритетнее списка, когда сетка живая.
  ctx.appData = { map: ctx.battle.tacticalMap };
  ctx.battle.tacticalMap.grid['6,3'] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] };
  ctx.getMovementCost = () => Infinity;
  ok(ctx.run("placementSideAllowed(battle, 'enemy', '6,3', armor)") === false, 'п.12: правило движения машины запрещает гекс (getMovementCost → Infinity)');
  ctx.getMovementCost = () => 3;
  ok(ctx.run("placementSideAllowed(battle, 'enemy', '6,3', armor)") === true, 'п.12: проходимый по правилам движения гекс разрешён');
}

// ───────────────────────── п.15: засадный вождь у края входа ─────────────────────────
{
  const ctx = {
    console, Math,
    TERRAIN_DATA: { grass: { baseCost: 2 }, forest: { baseCost: 4 }, rocks: { baseCost: 5 }, water: { baseCost: 999 } },
    TACTICAL_MAP_SIZE: 7,
    vehicleFamilyFor: () => null,
  };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runConst(ctx, PLACEMENT, ['PLACEMENT_STRIP_DEPTH']);
  // ⚡ v13.264 (п.6): placementRandomizeAmbushEnemies вызывает placementHexStackFull.
  runSlice(ctx, PLACEMENT, ['placementPositions', 'placementZoneKeys', 'placementHexStackFull', 'placementRandomizeAmbushEnemies',
    'isVehicleImpassablePlacement', 'isVehicleForestPlacement', 'placementMapSize']);
  const grid = {};
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) grid[`${x},${y}`] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] };
  [4, 5, 6].forEach(x => { grid[`${x},2`] = { type: 'forest', squadIds: [], enemySquadIds: [], markers: [] }; });
  const tank = { name: 'Танк', armor: { front: 40 }, fighters: [{ hp: 3 }] };
  const inf1 = { name: 'Пехота 1', fighters: [{ hp: 3 }] };
  const inf2 = { name: 'Пехота 2', fighters: [{ hp: 3 }] };
  const map = { grid, mapSize: 7, hexKey: '4,4', enemySquads: [tank, inf1, inf2] };
  const result = ctx.run(`placementRandomizeAmbushEnemies(${JSON.stringify(map)}, 'E')`);
  const keys = Object.values(result);
  ok(keys.length === 3, 'п.15: все засадные отряды размещены');
  // ⚡ v13.277 (п.2): глубина полосы 3 → восточная полоса на 7×7 — колонки 4..6.
  ok(keys.every(k => Number(k.split(',')[0]) >= 4),
    'п.15: вошедший с востока враг развёрнут у восточного края карты (полоса 3)', JSON.stringify(keys));
  const tankKey = result[0];
  ok(tankKey && !['rocks', 'water', 'swamp_passable', 'swamp_impassable', 'craters'].includes(grid[tankKey].type),
    'п.15+12: техника засады не стоит на непроходимой местности (лес разрешён проходимым машинам)', tankKey);
}

// ───────────────────────── п.16: устаревший detected не даёт целей ─────────────────────────
{
  const ctx = { console };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runSlice(ctx, MAP_ACTIONS, ['mapActionEnemyAlive', 'mapActionEnemyTargetable', 'mapActionEnemyHexInPlayerVision']);
  ctx.appData = { map: { enemySquads: [{ name: 'враг', detected: true, hexPos: [3, 3], fighters: [{ hp: 3 }] }] } };
  ctx.tacticalEnemyHexVisibleNow = () => false;
  ok(ctx.run("mapActionEnemyTargetable(appData.map.enemySquads[0])") === false,
    'п.16: враг с устаревшим detected вне зоны видимости — не цель и не красный круг');
  ctx.tacticalEnemyHexVisibleNow = () => true;
  ok(ctx.run("mapActionEnemyTargetable(appData.map.enemySquads[0])") === true,
    'п.16: видимый враг остаётся целью');
  ok(/tacticalEnemyHexVisibleNow/.test(HEXMAPS) && /fillModalTargets/.test(HEXMAPS) &&
     /if \(typeof tacticalEnemyHexVisibleNow === 'function' && !tacticalEnemyHexVisibleNow\(pos\.key\)\) return;/.test(HEXMAPS),
    'п.16: список целей модалки тоже перепроверяет туман войны');
  ok(/window\.tacticalEnemyHexVisibleNow/.test(HTML), 'п.16: глобальная перепроверка тумана экспортирована');
}

// ───────────────────────── п.7/8: каталог орудий для старых сохранений ─────────────────────────
{
  const ctx = { console, appData: { factions: {} }, BEVE_CREW_WEAPONS: null, AIRF_CREW_WEAPONS: null };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runConst(ctx, WEAPONS, ['BEVE_CREW_WEAPONS', 'AIRF_CREW_WEAPONS']);
  runSlice(ctx, DATA, ['resolveCrewWeaponCatalog']);
  ctx.run(`
    var stock = AIRF_CREW_WEAPONS.map(w => JSON.parse(JSON.stringify(w)));
    // старое сохранение: каталог без танковых MG (до v13.198)
    appData.factions['A.I.R.F.'] = { crewWeapons: stock.filter(w => !/танковый/i.test(w.name)) };
    var cat = resolveCrewWeaponCatalog('A.I.R.F.').map(w => w.name);
  `);
  ok(ctx.run("cat.includes('Пулемёт Hotchkiss танковый')"), 'п.7: каталог восстанавливает отсутствующий танковый MG');
  ok(ctx.run("cat.includes('45-мм 53К танковая')"), 'п.7: 45-мм 53К танковая по-прежнему в каталоге');
  ok(ctx.run("cat.includes('Танковый пулемет Hotchkiss Mle 1914')"), 'п.7: legacy-имена старых сохранений разрешаются');
  ok(ctx.run("resolveCrewWeaponCatalog('BeVe').some(w => w.name === 'Пулемёт Schwarzlose танковый')"),
    'п.8: у BeVe в каталоге танковый Schwarzlose');
}

// ───────────────────────── п.10: вражеские подкрепления размещаются в идущем бою ─────────────────────────
{
  const ctx = {
    console, TACTICAL_MAP_SIZE: 7, currentTurn: 2,
    appData: { campaign: { active: true, online: false, enemyOpUnits: [] } },
    log() {},
  };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runSlice(ctx, OPERATIONAL_AI, ['isOfflineCampaignAIEnabled', 'operationalAIPlaceJoinedEnemySquads']);
  ctx.battle = { hexKey: '4,4', tacticalMap: { hexKey: '4,4', mapSize: 7, grid: {}, enemySquads: [] } };
  ctx.armor = { name: 'БА Landsverk', isVehicle: true, armor: { front: 9 }, fighters: [{ hp: 3 }], tacticalAP: NaN };
  const battle = ctx.battle;
  for (let y = 0; y < 7; y++) for (let x = 0; x < 7; x++) battle.tacticalMap.grid[`${x},${y}`] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] };
  const n = ctx.run(`operationalAIPlaceJoinedEnemySquads(battle, [armor])`);
  ok(n === 1, 'п.10: вступивший в идущий бой враг размещается на сетке');
  const es = battle.tacticalMap.enemySquads;
  ok(es.length === 1 && Array.isArray(es[0].hexPos) &&
     battle.tacticalMap.grid[es[0].hexPos.join(',')].enemySquadIds.includes(0),
    'п.10: отряд зарегистрирован на сетке и получил позицию');
  ok(es[0].tacticalAP === 2 && es[0].detected === false,
    'п.10: у отряда есть ОД и он скрыт туманом до обнаружения');
  ok(/operationalAIPlaceJoinedEnemySquads\(existingBattle, joinedEnemy\)/.test(HTML),
    'п.10: ветка присоединения вызывает размещение вражеских отрядов');
}

// ───────────────────────── п.13: снабжение в идущем бою без дублей ─────────────────────────
{
  ok(/const supplyForce = \(typeof supplyBattleForceSquads === 'function'\) \? supplyBattleForceSquads\(unit\) : null;/.test(HTML),
    'п.13: battleEnsureParticipantSquads использует консолидированный состав снабжения');
  const guardPart = HTML.slice(HTML.indexOf('const supplyForce = (typeof supplyBattleForceSquads'));
  ok(/supplyForce && supplyForce\.length \? supplyForce\.filter/.test(guardPart),
    'п.13: сырые отделения снабжения не возвращаются в бой поверх консолидированных');
}

// ───────────────────────── п.19: уничтожение взвода снабжения ─────────────────────────
{
  const ctx = {
    console, log() {},
    markOpUnitSurrendered() {}, isOpUnitWipedOut: unit => (unit.squads || []).every(sq => (sq.fighters || []).every(f => !f || f.hp <= 0)),
    tacticalMoraleCurrent: s => s.currentMorale, getOperationalMorale: () => 50, changeOperationalMorale() {},
  };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runSlice(ctx, HTML, ['syncSupplyBattleForceLossesToCampaign']);
  ctx.unit = { name: 'Взвод снабжения', squads: [
    { name: 'Отделение охраны', fighters: [{ name: 'Боец охраны 1', hp: 3 }] },
    { name: 'Обоз', fighters: [{ name: 'Носильщик 1', hp: 3 }, { name: 'Водитель 1', hp: 3 }] },
  ] };
  ctx.guard = { name: 'Взвод снабжения — охрана склада', opUnitName: 'Взвод снабжения', currentMorale: 40, fighters: [{ name: 'Боец охраны 1', hp: 0 }] };
  ctx.train = { name: 'Взвод снабжения — обоз и носильщики', opUnitName: 'Взвод снабжения', currentMorale: 40, fighters: [{ name: 'Носильщик 1', hp: 0 }, { name: 'Водитель 1', hp: 0 }] };
  const unit = ctx.unit;
  ctx.fullGuard = { name: ctx.guard.name, opUnitName: ctx.guard.opUnitName, fighters: [{ name: 'Боец охраны 1', hp: 3 }] };
  ctx.fullTrain = { name: ctx.train.name, opUnitName: ctx.train.opUnitName, fighters: [{ name: 'Носильщик 1', hp: 3 }, { name: 'Водитель 1', hp: 3 }] };
  ctx.run(`syncSupplyBattleForceLossesToCampaign(unit, [guard, train], { awardInitialPlayerSquads: [JSON.parse(JSON.stringify(fullGuard)), JSON.parse(JSON.stringify(fullTrain))] })`);
  ok(unit.isDestroyed === true, 'п.19: уничтоженный в бою склад снабжения уничтожается на оперативной карте');
  ok(/appData\.campaign\.opUnits\.forEach\(unit => \{[\s\S]*?supplyBattleSquads\.length\) syncSupplyBattleForceLossesToCampaign/.test(HTML),
    'п.19: итоги боя взвода снабжения применяются после синхронизации потерь');
  // частичное выживание
  ctx.unit2 = { name: 'Взвод снабжения 2', squads: [
    { name: 'Отделение охраны', fighters: [{ name: 'Боец охраны 1', hp: 3 }] },
    { name: 'Обоз', fighters: [{ name: 'Носильщик 1', hp: 3 }] },
  ] };
  ctx.g2 = { name: 'Взвод снабжения 2 — охрана склада', opUnitName: 'Взвод снабжения 2', currentMorale: 40, fighters: [{ name: 'Боец охраны 1', hp: 3 }] };
  ctx.t2 = { name: 'Взвод снабжения 2 — обоз и носильщики', opUnitName: 'Взвод снабжения 2', currentMorale: 40, fighters: [{ name: 'Носильщик 1', hp: 0 }] };
  const unit2 = ctx.unit2;
  ctx.fullGuard2 = { name: ctx.g2.name, opUnitName: ctx.g2.opUnitName, fighters: [{ name: 'Боец охраны 1', hp: 3 }] };
  ctx.fullTrain2 = { name: ctx.t2.name, opUnitName: ctx.t2.opUnitName, fighters: [{ name: 'Носильщик 1', hp: 3 }] };
  ctx.run(`syncSupplyBattleForceLossesToCampaign(unit2, [g2, t2], { awardInitialPlayerSquads: [JSON.parse(JSON.stringify(fullGuard2)), JSON.parse(JSON.stringify(fullTrain2))] })`);
  ok(!unit2.isDestroyed && unit2.squads[1].fighters[0].hp === 0 && unit2.squads[0].fighters[0].hp === 3,
    'п.19: потери распределяются по исходным отделениям, выжившая группа сохраняет отряд живым');
}

// ───────────────────────── п.18: пополнение боеприпасов после боя ─────────────────────────
{
  const sync = sliceFunction(HTML, 'syncBattleLossesToCampaign');
  ok(sync.includes('options && options.finalize') &&
     sync.includes('(appData.campaign.opUnits || []).filter(unit => playerNames.has(unit.name)).forEach(refillUnitAmmo)') &&
     sync.includes('(appData.campaign.enemyOpUnits || []).filter(unit => enemyNames.has(unit.name)).forEach(refillUnitAmmo)'),
    'п.18: после завершения боя обе стороны пополняют только участвовавшие взводы; фазы не списывают резерв');
  ok(/\['small', 'ordnance'\]\.forEach\(kind => \{ try \{ platoonAmmoTopUpFromReserve\(unit, kind\); \} catch \(e\) \{\} \}\);/.test(HTML),
    'п.18: пополнение идёт до штатной выкладки через platoonAmmoTopUpFromReserve');
}

// ───────────────────────── п.2: в окне итогов только отряды с потерями ─────────────────────────
{
  const reportSrc = HTML.slice(HTML.indexOf('function showTacticalBattleResult'), HTML.indexOf('function finishBattle'));
  ok(/const lossRows = group\.squads\.filter\(row => row\.losses > 0\);/.test(reportSrc) &&
     /Потерь нет\./.test(reportSrc) && /group\.squads\.filter/.test(reportSrc),
    'п.2: окно итогов боя перечисляет только отряды с потерями');
  ok(/rows\}\$\{noLossNote\}/.test(reportSrc), 'п.2: без потерь окно показывает «Потерь нет»');
  ok(/Перегруппировка \(потери не менее половины\)/.test(HTML) &&
     /regroupTacticalBattleSurvivors\(\$\{option\.unitIdx\}/.test(HTML),
    'п.2: слияние подбитых отделений доступно в окне итогов');
}

// ───────────────────────── п.1: очередь расстановок засад ─────────────────────────
{
  ok(/function drainPendingAmbushDeployments/.test(HEXMAPS) &&
     /st\.kind === 'ambush' && typeof drainPendingAmbushDeployments === 'function'/.test(HEXMAPS),
    'п.1: закрытие редактора засады продолжает очередь отложенных размещений');
  ok(/drainPendingAmbushDeployments\(\); \} catch \(e\) \{\}/.test(HTML),
    'п.1: после боя отложенные расстановки засад открываются');
  const ctx = {
    console, hexEditorState: null, currentBattleId: null, saveData() {}, redrawMap() {},
    appData: { campaign: { opUnits: [], enemyOpUnits: [] } },
    openHexEditorForBattle: (hex, kind, owner) => { ctx.opened = { hex, kind, owner }; return true; },
  };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  runSlice(ctx, HEXMAPS, ['openAmbushDeployment', 'drainPendingAmbushDeployments', 'ambushEditorUnit', 'ambushEditorSquads']);
  const unit = { name: 'Взвод засады', isAmbush: true, ambushHex: '2,2', ambushDeploymentPending: true, squads: [{ name: 'О', fighters: [{ hp: 3 }] }] };
  ctx.appData.campaign.opUnits.push(unit);
  assert.equal(ctx.run('drainPendingAmbushDeployments()'), 1);
  ok(ctx.opened && ctx.opened.kind === 'ambush' && unit.ambushDeploymentPending === false,
    'п.1: отложенная расстановка засады открывается, когда редактор свободен');
}

// ───────────────────────── п.5: гекс боя в шапке ─────────────────────────
ok(/гекс \(\$\{battleHexKey\}\)/.test(SRC) && /battleHexKey = battle && battle\.hexKey/.test(SRC),
  'п.5: updateTacticalRoundUI показывает оперативный гекс боя');

// ───────────────────────── п.14: иконки расчётов ─────────────────────────
ok(/Расч\[её\]т бутылком\[её\]та\/i\.test\(s\.name \|\| ''\)\) s\.icon = 'images\/AIRF\/Бутылкомет расчет\.jpg'/.test(HTML) &&
   /Расч\[её\]т ампулом\[её\]та\/i\.test\(s\.name \|\| ''\)\) s\.icon = 'images\/AIRF\/Ампуломет расчет\.jpg'/.test(HTML),
  'п.14: расчёты бутылкомёта/ампуломёта получают штатные иконки при сборке боя');
ok(fs.existsSync(ROOT + '/images/AIRF/Бутылкомет расчет.jpg') && fs.existsSync(ROOT + '/images/AIRF/Ампуломет расчет.jpg'),
  'п.14: файлы иконок расчётов присутствуют');

// ───────────────────────── п.17: дух 0/100 — отход и запрет действий ─────────────────────────
{
  const c = vm.createContext({
    console, currentTurn: 2, actionPoints: { 0: { ap: 2 } },
    appData: { squads: [], campaign: { online: false, opUnits: [] }, map: { mapSize: 7, grid: {}, enemySquads: [] } },
    log() {}, saveData() {}, updateUI() {}, updateTacticalTurnUI() {}, redrawMap() {},
    tacticalApplyHeadquartersLossMoralePenalties() {}, tacticalRecordNearbyMoraleLoss() {},
    tacticalIsHeadquartersSquad: () => false, tacticalIsDotSquad: () => false, tacticalStubbornAtStartingHex: () => false,
    tacticalSquadHasStubbornCard: () => false, tacticalHasLiveHeadquartersFor: () => true,
    tacticalMoraleIsCritical: s => s.currentMorale <= 10, tacticalMoralePercent: s => s.currentMorale,
    tacticalMoraleCurrent: s => s.currentMorale, tacticalClearMeleeEngagement() {}, recordEnemyPrisoners() {},
    tacticalSurrenderEligible: () => false, tacticalSquadIsEncircled: () => false,
    tacticalRoutExitIsOccupied: () => false, tacticalMapEdgeHexKeys: () => [],
    tacticalRoutExitDirection: () => null, tacticalRoutExitZoneKeys: () => [],
    tacticalRoutExitIsOccupied: () => false, tacticalCheckRoutExitZones() {},
    getMovementCost: () => 1, getMaxAP: () => 2,
    getBattleSquadHex: () => null, isNightTime: () => false, tacticalIlluminationActive: () => false,
  });
  c.run = s => vm.runInContext(s, c);
  runSlice(c, HTML, ['tacticalMaybeAutoRetreat', 'tacticalSquadIsEncircled']);
  const squad = { name: 'Сломанное отделение', currentMorale: 0, tacticalMoraleMax: 100, fighters: [{ hp: 3 }] };
  c.appData.squads.push(squad);
  assert.equal(c.run("tacticalMaybeAutoRetreat(appData.squads[0], 'player', 0)"), true);
  ok(squad.isRouting === true && squad.retreatReason === 'morale',
    'п.17: отряд с духом 0/100 автоматически бежит');
}

console.log(`\nv13.208 playtest regressions: ${passed} passed`);
