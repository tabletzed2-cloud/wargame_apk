'use strict';
// v13.227: поштучные ДОТы/ПТО/миномёты/техника в одиночном бою, расстановка
// противника и укрытия, активный тактический ИИ (выдвижение, окопы, «охота на
// танки», бутылки КС), атака без окна подтверждения, наведение держится между
// фазами, уведомление о победе в одиночном бою.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, HTML, sliceFunction, sliceConst} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const battleSetupJs = read('js/battle_setup.js');
const placementJs = read('js/placement.js');
const previewJs = read('js/action_preview.js');
const mapActionsJs = read('js/map_actions.js');
const rulesJs = read('js/tactical_rules.js');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const json = value => JSON.parse(JSON.stringify(value));
const N = 10;
// Та же «odd-r» геометрия, что в игре (hexmaps.js / getHexNeighbors).
const cube = (c, r) => { const x = c - (r - (r & 1)) / 2; return {x, y: -x - r, z: r}; };
const hexGridDistance = (c1, r1, c2, r2) => { const a = cube(c1, r1), b = cube(c2, r2); return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.z - b.z)); };
const neighborsOf = key => {
  const [col, row] = key.split(',').map(Number);
  const offsets = row % 2 === 0 ? [[1,0],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1]] : [[1,0],[1,1],[0,1],[-1,0],[0,-1],[1,-1]];
  return offsets.map(([dc, dr]) => [col + dc, row + dr]).filter(([c, r]) => c >= 0 && r >= 0 && c < N && r < N).map(([c, r]) => `${c},${r}`);
};
const makeGrid = cells => {
  const grid = {};
  for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) grid[`${c},${r}`] = {type: 'grass', squadIds: [], enemySquadIds: []};
  Object.entries(cells || {}).forEach(([key, patch]) => Object.assign(grid[key], patch));
  return grid;
};
const moveCost = (squad, from, to) => {
  const type = (ctxGrid[to] || {}).type;
  if (type === 'water') return Infinity;
  if (squad.armor && ['rocks', 'water'].includes(type)) return Infinity;
  return type === 'forest' ? 3 : 2;
};
let ctxGrid = {};

// ───────────── 1. Поштучный выбор в конструкторе одиночного боя ─────────────
ok('ДОТы, ПТО, миномёты 82 мм и вся техника разбиваются на отдельные карточки', () => {
  const ctx = {console};
  vm.createContext(ctx);
  vm.runInContext(sliceConst(battleSetupJs, 'BATTLE_BUILDER_SINGLE_TYPES').replace(/^const /, 'var '), ctx);
  ['battleBuilderIsArmorSquad', 'battleBuilderSplitsIntoSingles', 'battleBuilderSingles']
    .forEach(name => vm.runInContext(sliceFunction(battleSetupJs, name), ctx));
  const sq = (name, extra) => ({name, fighters: [{hp: 1}, {hp: 1}], ...extra});
  for (const type of ['dots', 'at_battery', 'mortar_battery', 'sau_battery', 'armored_vehicle_platoon', 'tank_platoon', 'btr_platoon'])
    assert.equal(ctx.battleBuilderSplitsIntoSingles({type, squads: [sq('a'), sq('b')]}), true, type);
  assert.equal(ctx.battleBuilderSplitsIntoSingles({type: 'infantry_platoon', squads: [sq('Стрелки'), sq('Пулемёт')]}), false, 'пехота — взводом');
  assert.equal(ctx.battleBuilderSplitsIntoSingles({type: 'custom', squads: [sq('Танк', {armor: {front: 20}})]}), true, 'любая техника — поштучно');
  const singles = json(ctx.battleBuilderSingles({name: 'Батарея 82-мм', type: 'mortar_battery', squads: [sq('Миномет 82-мм №1'), sq('Миномет 82-мм №2'), sq('Миномет 82-мм №3')]}));
  assert.equal(singles.length, 3);
  assert.ok(singles.every(u => u.single && u.squads.length === 1 && u.groupName === 'Батарея 82-мм'));
  assert.deepEqual(singles.map(u => u.squads[0].name), ['Миномет 82-мм №1', 'Миномет 82-мм №2', 'Миномет 82-мм №3']);
  assert.equal(new Set(singles.map(u => u.name)).size, 3, 'уникальные имена — отдельные группы в черновике');
  assert.match(sliceFunction(battleSetupJs, 'battleBuilderCatalog'), /else if \(battleBuilderSplitsIntoSingles\(unit\)\) out\.push\(\.\.\.battleBuilderSingles\(unit\)\)/);
  assert.match(sliceFunction(battleSetupJs, 'renderBattleBuilder'), /Добавить \(поштучно\)/);
});

// ───────────── 2a. Расстановка: укрытия и проходимость ─────────────
function placementCtx(grid, setupOverrides) {
  ctxGrid = grid;
  const ctx = {console, appData: {map: {grid, enemySquads: []}, squads: []}, TACTICAL_MAP_SIZE: N, hexGridDistance,
    getMovementCost: moveCost, vehicleFamilyFor: () => null};
  vm.createContext(ctx);
  ['placementVehicleTerrainBlocked', 'standaloneSquadIsFortification', 'standaloneTerrainBlockReason', 'standaloneCoverScore',
    'standalonePlacementRole', 'standaloneDistanceToKeys', 'standaloneDeploymentPlan']
    .forEach(name => vm.runInContext(sliceFunction(placementJs, name), ctx));
  return ctx;
}
ok('обороняющийся ИИ встаёт в окопы/лес не ближе 4 гексов к краю атакующего, не в воду', () => {
  const grid = makeGrid({'6,3': {type: 'trenches'}, '6,4': {type: 'trenches'}, '7,5': {type: 'forest'}, '5,5': {type: 'water'}, '6,6': {type: 'water'}});
  const ctx = placementCtx(grid);
  const west = Object.keys(grid).filter(k => k.startsWith('0,'));
  const enemies = [{name: 'Стрелки 1', fighters: [{hp: 1}]}, {name: 'Стрелки 2', fighters: [{hp: 1}]}, {name: 'Стрелки 3', fighters: [{hp: 1}]}];
  const plan = json(ctx.standaloneDeploymentPlan(enemies, 'enemy', west, false)).map(p => p.key);
  assert.equal(plan.length, 3);
  assert.deepEqual(plan.slice().sort(), ['6,3', '6,4', '7,5'], 'окопы и лес заняты первыми');
  assert.ok(plan.every(k => !['5,5', '6,6'].includes(k)));
  assert.ok(plan.every(k => Number(k.split(',')[0]) >= 4), 'не ближе 4 гексов к краю входа атакующего');
});
ok('атакующий — в 3 рядах у края входа; техника не ставится на камни; ДОТ не в воду', () => {
  const grid = makeGrid({'0,2': {type: 'rocks'}, '1,2': {type: 'rocks'}, '0,3': {type: 'rocks'}, '1,4': {type: 'forest'}});
  const ctx = placementCtx(grid);
  const west = Object.keys(grid).filter(k => k.startsWith('0,'));
  const units = [{name: 'Танк', armor: {front: 20}, fighters: [{hp: 1}]}, {name: 'Стрелки', fighters: [{hp: 1}]}];
  const plan = json(ctx.standaloneDeploymentPlan(units, 'enemy', west, true));
  assert.equal(plan.length, 2);
  assert.ok(plan.every(p => Number(p.key.split(',')[0]) <= 2), 'зона входа — 3 ряда');
  assert.ok(!['0,2', '1,2', '0,3'].includes(plan.find(p => p.squad.name === 'Танк').key), 'танк не на камнях');
  assert.match(ctx.standaloneTerrainBlockReason({name: 'Танк', armor: {front: 20}}, '0,2'), /не может заехать/);
  grid['3,3'].type = 'water';
  assert.match(ctx.standaloneTerrainBlockReason({name: 'Стрелки'}, '3,3'), /непроходима|не может/);
  assert.match(ctx.standaloneTerrainBlockReason({name: 'ДОТ Bosh'}, '3,3'), /ДОТ нельзя/);
  assert.equal(ctx.standaloneTerrainBlockReason({name: 'ДОТ Bosh'}, '4,4'), null);
});
ok('ручная расстановка противника: панель подготовки, клик по гексу, проверка местности', () => {
  const roster = sliceFunction(HTML, 'renderStandaloneEnemyRoster');
  assert.match(roster, /data-battle-place-enemy/);
  assert.match(roster, /standaloneSelectEnemyToPlace\(index\)/);
  assert.match(sliceFunction(HTML, 'standaloneSelectEnemyToPlace'), /setMapMode\('placeEnemy'\)[\s\S]*placementEnemyIdx = index/);
  assert.match(HTML, /Number\.isInteger\(appData\.map\.placementEnemyIdx\) && appData\.map\.enemySquads\[appData\.map\.placementEnemyIdx\]/);
  assert.match(sliceFunction(HTML, 'placeExistingEnemyOnHex'), /standaloneTerrainBlockReason\(appData\.map\.enemySquads\[enemyIdx\], key\)/);
  assert.match(sliceFunction(HTML, 'standalonePlaceUnplaced'), /standaloneDeploymentPlan\(list, side, attackerEdgeKeys, isAttacker\)/);
  assert.match(placementJs, /closest\('\[data-battle-place-enemy\]'\)/);
});

// ───────────── 2b. Тактический ИИ ─────────────
function aiCtx({enemy, players, grid, attackerSide = 'player', turn = 3}) {
  ctxGrid = grid;
  const appData = {squads: players, map: {attackerSide, grid, enemySquads: enemy, mapSize: N}, campaign: {online: false}};
  const ctx = {appData, currentTurn: turn, console, log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {}};
  vm.createContext(ctx);
  vm.runInContext(read('js/tactical_rules.js'), ctx);
  vm.runInContext(read('js/playtest_rules.js'), ctx);
  vm.runInContext(TAI, ctx);
  Object.assign(ctx, {
    getBattleSquadHex: (_g, index, enemySide) => {
      const squad = (enemySide ? appData.map.enemySquads : appData.squads)[index];
      return squad && squad.hexPos && {key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1]};
    },
    getTacticalBattleRecord: () => null, hexGridDistance, getHexNeighbors: neighborsOf,
    getTacticalSideAP: squad => Number(squad.tacticalAP) || 0, tacticalActionAllowed: () => true,
    spendTacticalSideAP: (squad, amount) => { if (squad.tacticalAP < amount) return false; squad.tacticalAP -= amount; return true; },
    getMovementCost: moveCost, getTacticalCoverMod: type => ['forest', 'trenches', 'bushes'].includes(type) ? 1 : 0,
    tacticalIsHeadquartersSquad: squad => /штаб/i.test(squad.name || ''), tacticalIsDotSquad: squad => /дот/i.test(squad.name || ''),
    tacticalIsMeleeEngaged: () => false, mapActionHasSniper: () => false, mapActionAvailableTargetsForSide: () => [],
    getFactionCrewWeapons: () => [], tacticalIsEngineer: () => false, tacticalFortifiedTarget: () => false,
    tacticalMapEdgeHexKeys: () => [], tacticalRoundNumber: () => turn,
  });
  return ctx;
}
const unit = (name, hexPos, extra = {}) => ({name, hexPos, tacticalAP: 6, fighters: [{hp: 1}, {hp: 1}, {hp: 1}], ...extra});
const run = (ctx, expr) => vm.runInContext(expr, ctx);
ok('обороняющийся ИИ без видимых целей занимает окоп рядом, а не стоит на краю', () => {
  const enemy = [unit('Стрелковое отделение №1', [9, 4])];
  const players = [unit('Пехота', [0, 4], {detected: false})];
  const ctx = aiCtx({enemy, players, grid: makeGrid({'7,4': {type: 'trenches'}, '9,4': {enemySquadIds: [0]}, '0,4': {squadIds: [0]}})});
  const plan = run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
  assert.equal(plan.maneuver, 'defend');
  const mv = json(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[0], 0)'));
  assert.ok(mv && mv.positional === 'occupy' && mv.destination === '7,4', JSON.stringify(mv));
  // уже в окопе — остаётся
  enemy[0].hexPos = [7, 4]; ctx.appData.map.grid['9,4'].enemySquadIds = []; ctx.appData.map.grid['7,4'].enemySquadIds = [0];
  assert.equal(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[0], 0)'), null);
});
ok('атакующий ИИ без видимых целей выдвигается через карту (от укрытия к укрытию)', () => {
  const enemy = [unit('Стрелковое отделение №1', [0, 4], {tacticalAP: 4})];
  const players = [unit('Пехота', [9, 4], {detected: false})];
  const ctx = aiCtx({enemy, players, attackerSide: 'enemy', grid: makeGrid({'2,4': {type: 'forest'}, '0,4': {enemySquadIds: [0]}, '9,4': {squadIds: [0]}})});
  const plan = run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
  assert.equal(plan.maneuver, 'probe');
  assert.equal(plan.assignments[0].doctrine, 'assault', 'атакующие стрелки не «держат» стартовую полосу');
  const mv = json(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[0], 0)'));
  assert.ok(mv && mv.positional === 'advance' && mv.path.length >= 1, JSON.stringify(mv));
  const [dc] = mv.destination.split(',').map(Number);
  assert.ok(dc >= 1, 'продвинулся на восток');
});
ok('атакующая техника и поддержка выдвигаются следом за пехотой', () => {
  for (const detected of [false, true]) {
    const tank = unit('Легкий танк', [0, 5], {
      tacticalAP: 4, armor: {front: 20}, ammoSmall: 20, ammoOrdnance: 3,
      crewInstances: [{weaponName: 'ПКТ', fighterIndices: [0], active: true, deployed: true}]
    });
    const enemy = [
      unit('Стрелковое отделение №1', [2, 4], {tacticalAP: 4}),
      tank,
      unit('Пулемётный расчёт №1', [0, 4], {tacticalAP: 4, ammoSmall: 20})
    ];
    const players = [unit('Пехота', [9, 4], {detected})];
    const grid = makeGrid({
      '2,4': {enemySquadIds: [0]}, '0,5': {enemySquadIds: [1]},
      '0,4': {enemySquadIds: [2]}, '9,4': {squadIds: [0]}
    });
    const ctx = aiCtx({enemy, players, attackerSide: 'enemy', grid});
    ctx.getFactionCrewWeapons = () => [{name: 'ПКТ', type: 'mg'}];
    ctx.tacticalBtrCanFire = () => true;
    const plan = run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
    assert.equal(plan.attacking, true);
    assert.equal(plan.assignments[1].doctrine, 'support', 'танк получает задачу поддержки');
    assert.equal(plan.assignments[2].doctrine, 'support', 'пулемётный расчёт получает задачу поддержки');
    const infantryMove = json(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[0], 0)'));
    const tankMove = json(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[1], 1)'));
    const gunMove = json(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[2], 2)'));
    const contextLabel = detected ? 'цель видна' : 'цели нет';
    assert.ok(infantryMove && infantryMove.path.length >= 1, 'пехота двигается (' + contextLabel + '): ' + JSON.stringify(infantryMove));
    assert.ok(tankMove && tankMove.path.length >= 1 && tankMove.positional === 'advance-support',
      'танк идёт вровень с пехотой (' + contextLabel + '): ' + JSON.stringify(tankMove));
    assert.ok(gunMove && gunMove.path.length >= 1 && gunMove.positional === 'advance-support',
      'расчёт поддержки идёт следом (' + contextLabel + '): ' + JSON.stringify(gunMove));
  }
});
ok('обороняющаяся техника при удалённой цели остаётся на позиции', () => {
  const tank = unit('Легкий танк', [7, 4], {
    tacticalAP: 4, armor: {front: 20}, ammoSmall: 20, ammoOrdnance: 3,
    crewInstances: [{weaponName: 'ПКТ', fighterIndices: [0], active: true, deployed: true}]
  });
  const players = [unit('Пехота', [0, 4], {detected: true})];
  const grid = makeGrid({'7,4': {enemySquadIds: [0]}, '0,4': {squadIds: [0]}});
  const ctx = aiCtx({enemy: [tank], players, attackerSide: 'player', grid});
  ctx.getFactionCrewWeapons = () => [{name: 'ПКТ', type: 'mg'}];
  ctx.tacticalBtrCanFire = () => true;
  const plan = run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
  assert.equal(plan.attacking, false);
  assert.equal(plan.assignments[0].doctrine, 'hold');
  assert.equal(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[0], 0)'), null,
    'в обороне правило удержания позиции не отключается');
});
ok('маскировка атакующих — пауза только до 2-го раунда', () => {
  const enemy = [unit('Стрелковое отделение №1', [0, 4], {camouflaged: true})];
  const players = [unit('Пехота', [9, 4], {detected: false})];
  const early = aiCtx({enemy, players, attackerSide: 'enemy', turn: 1, grid: makeGrid({'0,4': {type: 'forest', enemySquadIds: [0]}})});
  assert.equal(run(early, 'tacticalEnemyAI.chooseDoctrine(appData.map.enemySquads[0])'), 'stealth');
  const late = aiCtx({enemy, players, attackerSide: 'enemy', turn: 3, grid: makeGrid({'0,4': {type: 'forest', enemySquadIds: [0]}})});
  assert.notEqual(run(late, 'tacticalEnemyAI.chooseDoctrine(appData.map.enemySquads[0])'), 'stealth');
});
ok('«охота на танки»: пехота с гранатами сближается с видимой техникой', () => {
  const enemy = [unit('Стрелковое отделение №1', [8, 4], {grenades: 4})];
  const players = [unit('Танк', [5, 4], {detected: true, armor: {front: 14, side: 10}})];
  const ctx = aiCtx({enemy, players, grid: makeGrid({'8,4': {type: 'trenches', enemySquadIds: [0]}, '5,4': {squadIds: [0]}})});
  run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
  const mv = json(run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[0], 0)'));
  assert.ok(mv && mv.path.length >= 1, JSON.stringify(mv));
  const [c, r] = mv.destination.split(',').map(Number);
  assert.ok(hexGridDistance(c, r, 5, 4) < 3, 'ближе к танку');
});
ok('бутылки КС — действие ИИ и карты; связка/бутылка в приоритете против техники', () => {
  const squad = unit('Стрелки', [0, 0], {grenades: 3, molotovBottles: 3, effects: {molotov: true}, ammoSmall: 10});
  const ctx = aiCtx({enemy: [squad], players: [], grid: makeGrid({})});
  const ids = json(run(ctx, 'tacticalEnemyAI.actionOptions ? tacticalEnemyAI.actionOptions(appData.map.enemySquads[0]).map(o=>o.id) : null'));
  if (ids) assert.ok(ids.includes('molotovThrow') && ids.includes('satchel'), String(ids));
  assert.match(TAI, /out\.push\(\{ id: 'molotovThrow'/);
  assert.match(TAI, /if \(action\.id === 'molotovThrow'\) return dist <= 2/);
  assert.match(TAI, /closeAntiArmor = vehicle && \['satchel', 'molotovThrow', 'atGrenade'\]/);
  assert.match(mapActionsJs, /id: 'molotovThrow',\s+label: '🍾 Бутылка КС/);
  assert.match(mapActionsJs, /case 'molotovThrow': return throwMolotovAtVehicle\(\);/);
  assert.match(sliceFunction(HTML, 'runTacticalAIAction'), /'molotovThrow'/);
  // ОД не списываются, если бутылок нет
  const throwFn = sliceFunction(HTML, 'throwMolotovAtVehicle');
  assert.ok(throwFn.indexOf("currentSquad.molotovBottles <= 0") < throwFn.indexOf('spendAP('), 'проверка бутылок до списания ОД (v13.272: отдельный запас)');
});

// ───────────── 4. Атака без подтверждения ─────────────
function previewCtx({confirm = false, ok = true} = {}) {
  const calls = [];
  const storage = new Map(confirm ? [['wargame.attackConfirm', '1']] : []);
  const ctx = {console, calls,
    localStorage: {getItem: k => storage.has(k) ? storage.get(k) : null, setItem: (k, v) => storage.set(k, String(v)), removeItem: k => storage.delete(k)},
    document: {activeElement: null, getElementById: () => null, readyState: 'complete'},
    appData: {currentBattleId: null, squads: [{name: 'Стрелки', grenades: 5}], map: {enemySquads: [{name: 'Танк', armor: {side: 20}}], pendingMapAttack: {type: 'smallArms', extra: null}}},
    mapActionSelectedIdx: () => 0, mapPickTarget: idx => calls.push(['pick', idx]), renderMapAttackPreview: () => calls.push(['dialog']),
    closeMapAttackPreview: () => {}, log: () => {}, mapActionEnemyIsDot: () => false,
    buildMapAttackPreview: () => ({ok}), playerAttackPreview: null};
  vm.createContext(ctx);
  vm.runInContext(previewJs, ctx);
  vm.runInContext("renderMapAttackPreview = () => calls.push(['dialog']); closeMapAttackPreview = () => {};", ctx);
  return ctx;
}
ok('атака выполняется сразу, без окна «Перед атакой»', () => {
  const ctx = previewCtx();
  vm.runInContext('buildMapAttackPreview = () => ({ok:true}); mapPreviewTarget(0)', ctx);
  assert.deepEqual(json(ctx.calls), [['pick', 0]]);
});
ok('невозможная атака показывает причину в окне, а не выполняется', () => {
  const ctx = previewCtx();
  vm.runInContext('buildMapAttackPreview = () => ({ok:false}); mapPreviewTarget(0)', ctx);
  assert.deepEqual(json(ctx.calls), [['dialog']]);
});
ok('окно подтверждения — только по желанию игрока («☰ Ещё»)', () => {
  const ctx = previewCtx({confirm: true});
  vm.runInContext('buildMapAttackPreview = () => ({ok:true}); mapPreviewTarget(0)', ctx);
  assert.deepEqual(json(ctx.calls), [['dialog']]);
  assert.equal(vm.runInContext('setAttackConfirmEnabled(false)', ctx), false);
  assert.match(HTML, /id="attackConfirmToggle" onchange="setAttackConfirmEnabled\(this\.checked\)"/);
});
ok('связка гранат без окна: число гранат подбирается по броне цели', () => {
  const ctx = previewCtx();
  vm.runInContext("appData.map.pendingMapAttack = {type:'satchel', extra:null}; buildMapAttackPreview = () => ({ok:true}); mapPreviewTarget(0)", ctx);
  assert.equal(ctx.appData.map.pendingMapAttack.extra, 3, '20 мм → 3 гранаты (21 мм)');
  assert.equal(vm.runInContext("mapRecommendedSatchelCount({grenades:2},{armor:{side:30}})", ctx), 2, 'не больше, чем есть');
  assert.equal(vm.runInContext("mapRecommendedSatchelCount({grenades:6},{armor:{}})", ctx), 1);
});

// ───────────── 3. Наведение держится ─────────────
ok('наведение не сбрасывается в начале фазы; снимается движением/разворотом/новым наведением', () => {
  assert.doesNotMatch(sliceFunction(HTML, 'resetAP'), /delete s\.vehicleAim/);
  assert.match(sliceFunction(HTML, 'resetAP'), /tacticalRevealVehicleAimZone\(s\)/);
  assert.doesNotMatch(sliceFunction(HTML, 'resetTacticalEnemyPhaseAP'), /delete squad\.vehicleAim/);
  assert.match(sliceFunction(HTML, 'tacticalMarkSquadMoved'), /delete squad\.vehicleAim/);
  assert.match(sliceFunction(HTML, 'vehicleSetFacing'), /delete squad\.vehicleAim/);
  // vm: resetAP сохраняет наведение
  const tank = {name: 'Танк', vehicleAim: {hexKey: '5,5', fromKey: '1,1', bonus: 1}};
  const ctx = {appData: {squads: [tank]}, actionPoints: [], getMaxAP: () => 6, revealed: 0};
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'resetAP') + '; function tacticalRevealVehicleAimZone(){ revealed++; }', ctx);
  ctx.resetAP();
  assert.deepEqual(json(tank.vehicleAim), {hexKey: '5,5', fromKey: '1,1', bonus: 1});
  assert.equal(ctx.revealed, 1, 'зона снова просматривается в новой фазе');
  const moved = {vehicleAim: {hexKey: '5,5', fromKey: '1,1'}};
  const ctx2 = {};
  vm.createContext(ctx2);
  vm.runInContext(sliceFunction(HTML, 'tacticalMarkSquadMoved'), ctx2);
  ctx2.tacticalMarkSquadMoved(moved);
  assert.equal(moved.vehicleAim, undefined);
  assert.match(rulesJs, /function tacticalVehicleAimActive\(squad\)/);
  assert.match(rulesJs, /function tacticalAimOverlayZones\(\)/);
});

// ───────────── 5. Победа в одиночном бою ─────────────
ok('все враги уничтожены/сдались/бежали — уведомление о победе (один раз) и «Завершить бой»', () => {
  const shown = [];
  const button = {style: {display: 'none'}};
  const ctx = {console, inStandaloneBattle: true, logs: [], log: m => ctx.logs.push(m), saveData: () => {},
    appData: {currentBattleId: null, campaign: {}, _standaloneSetup: {started: true}, currentTurn: 4,
      squads: [{name: 'Свои', fighters: [{hp: 1}, {hp: 0}]}],
      map: {enemySquads: [{name: 'A', isDestroyed: true, fighters: [{hp: 0}]}, {name: 'B', isSurrendered: true, fighters: [{hp: 1}]}, {name: 'C', isRetreated: true, fighters: [{hp: 1}]}]}},
    document: {getElementById: id => id === 'btnFinishStandaloneBattle' ? button : null},
    tacticalUnresolvedEnemies: () => ctx.appData.map.enemySquads.filter(e => !(e.isDestroyed || e.isSurrendered || e.isRetreated)),
  };
  vm.createContext(ctx);
  ['standaloneVictoryApplicable', 'standaloneVictoryAchieved', 'standaloneVictorySummary', 'standaloneSyncVictoryButton', 'standaloneCheckVictory',
   // ⚡ v13.307: sync-кнопка победы теперь зовёт и проверку поражения
   'standaloneDefeatAchieved', 'standaloneCheckDefeat']
    .forEach(name => vm.runInContext(sliceFunction(battleSetupJs, name), ctx));
  vm.runInContext('function showStandaloneVictoryDialog(sum){ shown.push(JSON.parse(JSON.stringify(sum))); }', Object.assign(ctx, {shown}));
  assert.equal(ctx.standaloneCheckVictory(), true);
  assert.equal(ctx.standaloneCheckVictory(), true);
  assert.equal(shown.length, 1, 'уведомление показывается один раз');
  assert.deepEqual({d: shown[0].destroyed, s: shown[0].surrendered, f: shown[0].fled}, {d: 1, s: 1, f: 1});
  assert.equal(button.style.display, 'inline-block');
  assert.ok(ctx.logs.some(m => /ПОБЕДА/.test(m)));
  // бой ещё идёт — ничего
  ctx.appData.map.enemySquads[1].isSurrendered = false; delete ctx.appData.map.standaloneVictoryShown;
  assert.equal(ctx.standaloneCheckVictory(), false);
  assert.equal(button.style.display, 'none');
  // кампания — не наш случай
  ctx.appData.map.enemySquads[1].isSurrendered = true; ctx.appData.currentBattleId = 'b1';
  assert.equal(ctx.standaloneCheckVictory(), false);
  assert.match(sliceFunction(HTML, 'updateTacticalTurnUI'), /standaloneCheckVictory\(\)/);
  assert.match(HTML, /id="btnFinishStandaloneBattle" onclick="standaloneFinishBattle\(\)"/);
});

console.log(`v13.227 playtest: ${passed} checks passed`);
