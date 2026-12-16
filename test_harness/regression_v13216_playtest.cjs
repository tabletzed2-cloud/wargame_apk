'use strict';
// ⚡ v13.216: волна плейтеста «ОБЯЗАТЕЛЬНО ИСПРАВИТЬ» — 12 пунктов.
// 1 кнопки огня у техники без расчётов; 2 разведка: маршрут ≠ точки наблюдения;
// 3 телефонные линии: концы не режут, рез трассы до штаба; 4 чужие фракции и
// техника без squads в бою; 5 потери бойцов врага в соло; 6 отступление в бой
// как подкрепление; 7 настройка одиночного боя; 8 «хвост» взводов вступает в
// бой; 9 патовый бой завершается отходом; 10 движение в гекс боя = вступление;
// 11 голубые полосы у края карты; 12 ДОТ: расчёт укрыт, арт бьёт амбразуры.
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const vm = require('vm');
const { sliceFunction, sliceConst, HTML, SRC, ROOT } = require('./extract');
const MAP_ACTIONS = fs.readFileSync(path.join(ROOT, 'js/map_actions.js'), 'utf8');
const TACTICAL_AI = fs.readFileSync(path.join(ROOT, 'js/tactical_engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js/tactical_ai.js'), 'utf8');
const OPERATIONAL_AI = fs.readFileSync(path.join(ROOT, 'js/operational_ai.js'), 'utf8');
const RECON = fs.readFileSync(path.join(ROOT, 'js/recon.js'), 'utf8');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('✓ ' + name); }

function sandbox(extra) {
  const ctx = Object.assign({
    appData: { squads: [], map: { grid: {}, enemySquads: [] }, campaign: { battalions: {} } },
    log() {}, Math: Object.create(Math), saveData() {}, updateUI() {}, redrawMap() {},
    console
  }, extra || {});
  ctx.globalThis = ctx; ctx.window = ctx;
  return vm.createContext(ctx);
}

// ── п.1: техника без crewInstances получает расчёты из шаблона ──
test('п.1: техника без расчётов восстанавливается из шаблона (кнопки огня)', () => {
  assert.match(HTML, /function repairVehicleCrewInstances\(/);
  assert.match(HTML, /repairVehicleCrewInstancesDeep\(appData\)/, 'миграция при загрузке');
  const collect = sliceConst(HTML, 'collectBattleSquads');
  assert.match(collect, /repairVehicleCrewInstances\(battleSquad/, 'сбор отрядов боя чинит технику');
  assert.match(HTML, /repairVehicleCrewInstances\(copy/, 'switchToBattle чинит технику');
  const appDataMock = { templates: [{ name: 'Бронеавтомобиль Landsverk 183', faction: 'BeVe', armor: { hull: 2 }, crewInstances: [{ id: 'c1', weapon: '20mm' }], fighters: [{ name: 'Cmd', hp: 3 }] }], campaign: { battalions: { player: { faction: 'BeVe' } } }, squads: [], map: { grid: {}, enemySquads: [] } };
  const ctx = sandbox({ appData: appDataMock, assignUniqueCrewKeys() {} });
  vm.runInContext(sliceFunction(HTML, 'repairVehicleCrewInstances'), ctx);
  const squad = { name: 'Бронеавтомобиль Landsverk 183 №2' };
  ctx.squad = squad;
  const fixed = vm.runInContext('repairVehicleCrewInstances(squad)', ctx);
  assert.equal(fixed, true, 'машина без расчётов восстановлена');
  const res = vm.runInContext('({crew: squad.crewInstances.length, fighter: squad.fighters[0].hp, armor: squad.armor.hull})', ctx);
  assert.equal(JSON.stringify(res), JSON.stringify({ crew: 1, fighter: 3, armor: 2 }));
});

// ── п.2: разведка — раздельный набор маршрута и точек наблюдения ──
test('п.2: разведка — маршрут и точки разведки выбираются раздельно', () => {
  assert.match(RECON, /function reconSetPickMode\(/);
  assert.match(RECON, /observe: reconDraft\.pickMode === 'spots'/, 'клик больше не ставит глаз по умолчанию');
  assert.match(RECON, /Точку разведки/, 'кнопка режима точек разведки в панели');
  const ctx = sandbox({ reconDraft: { pickingRoute: false, pickMode: 'route' }, showReconPanel() {}, renderReconPanel() {} });
  vm.runInContext(sliceFunction(RECON, 'reconSetPickMode'), ctx);
  vm.runInContext("reconSetPickMode('spots')", ctx);
  assert.equal(vm.runInContext('reconDraft.pickMode', ctx), 'spots');
  assert.equal(vm.runInContext('reconDraft.pickingRoute', ctx), true);
});

// ── п.3: телефонные линии — концы не режут кабель ──
test('п.3: концы телефонной линии не режут кабель', () => {
  const crossing = sliceFunction(HTML, 'checkPhoneLineCrossing');
  assert.match(crossing, /phoneLineEndpointHexKeys\(line, fromUnit, toUnit\)/);
  assert.match(crossing, /!endpointKeys\.has\(destKey\)/, 'шаг на конец линии не режет кабель');
  const integrity = sliceFunction(HTML, 'checkPhoneLinesIntact');
  assert.match(integrity, /!endpointKeys\.has\(enemyKey\)/, 'стоящий на конце враг не режет кабель');
  assert.match(HTML, /function phoneLineEndpointHexKeys\(/);
});

// ── п.4: чужие фракции и техника без squads в бою ──
test('п.4: чужие фракции и техника без squads собираются корректно', () => {
  const collect = sliceConst(HTML, 'collectBattleSquads');
  assert.match(collect, /не вступает в бой за сторону/, 'гвард чужой фракции');
  assert.match(collect, /makeVehicleBattleSquad\(u, u, side\)/, 'техника без squads собирается по шаблону');
  const split = sliceFunction(HTML, 'splitVehicleGroup');
  assert.match(split, /isVehicle: true/, 'запасная ветка разбивки даёт полноценную технику');
  assert.match(split, /factionForCrew/, 'экипаж из шаблона своей фракции');
});

// ── п.5: в соло враг теряет бойцов от обстрела ──
test('п.5: обстрел врага в соло наносит потери бойцам', () => {
  const dmg = sliceFunction(HTML, 'applyDamageToOpUnit');
  assert.doesNotMatch(dmg, /if \(isEnemyUnit && !isOnline\) \{\s*return/, 'соло-враг больше не неуязвим');
  assert.match(dmg, /Array\.isArray\(unit\.vehicleList\)/, 'техника без squads тоже несёт потери');
});

// ── п.6: отступление в гекс с боем — вступление как подкрепление ──
test('п.6: отступление в гекс с боем разрешено и ведёт к вступлению', () => {
  const modal = sliceFunction(HTML, 'openRetreatZoneChoice');
  assert.match(modal, /вступите как подкрепление/);
  assert.doesNotMatch(modal, /btn\.disabled = battleBlocks/, 'кнопка зоны с боем активна');
  assert.match(SRC, /retreatBattle && enemiesAtRetreat\.length && typeof startTacticalBattle === 'function'/, 'вход отступивших в бой на гексе');
});

// ── п.7: настройка одиночного боя ──
test('п.7: панель настройки одиночного боя', () => {
  assert.match(HTML, /id="standaloneSetupPanel"/);
  assert.match(HTML, /function standaloneStartBattle\(/);
  assert.match(HTML, /Стороны входа атакующего \(можно несколько\)/, 'выбор сторон входа');
  assert.match(HTML, /function standaloneAutoPlaceEnemy\(/, 'автосстановка противника');
});

// ── п.8: «хвост» взводов вступает в тот же бой ──
test('п.8: неучтённые взводы на гексе вступают в тот же бой', () => {
  assert.match(HTML, /function joinHexLeftoversIntoBattle\(/);
  const finish = sliceFunction(HTML, 'finishBattle');
  assert.match(finish, /joinHexLeftoversIntoBattle\(battlePre\)/, 'finishBattle не завершает бой с неучтёнными взводами');
  assert.match(OPERATIONAL_AI, /battleHere/, 'ИИ вступает в бой на занятом гексе');
});

// ── п.9: патовый бой завершается отходом противника ──
test('п.9: 4 фазы бездействия → противник отходит', () => {
  assert.match(HTML, /const TACTICAL_STALEMATE_PHASES = 4/);
  assert.match(TACTICAL_AI, /tacticalEnemyStalemateUpdate\(stats\)/, 'ИИ-фаза учитывает бездействие');
  const appDataMock = { map: { enemySquads: [{ name: 'враг', fighters: [{ hp: 1 }] }] } };
  const ctx = sandbox({
    appData: appDataMock,
    TACTICAL_STALEMATE_PHASES: 4,
    getTacticalBattleRecord: () => null,
    tacticalEnemyIsNeutralized: () => false,
    tacticalIsMeleeEngaged: () => false,
    tacticalIsDotSquad: () => false,
    tacticalMoraleIsSuppressed: () => false,
    processTacticalRouts() { appDataMock.map.routedCalled = true; }
  });
  // ⚡ v13.257 (п.3): ожидание боепитания — не бездействие; помощник нужен патовому учёту.
  vm.runInContext(sliceFunction(HTML, 'tacticalAIIdleExcused'), ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalEnemyStalemateUpdate'), ctx);
  ctx.stats = { attacks: 0, moves: 0, recon: 0, smoke: 0, flares: 0, supply: 0 };
  for (let i = 0; i < 4; i++) vm.runInContext('tacticalEnemyStalemateUpdate(stats)', ctx);
  assert.equal(vm.runInContext('appData.map.enemySquads[0].isRouting', ctx), true, '4 фазы бездействия → отход');
  assert.equal(vm.runInContext('appData.map.enemySquads[0].retreatReason', ctx), 'stalemate');
  assert.equal(appDataMock.map.routedCalled, true, 'отход обрабатывается штатной логикой бегства');
  vm.runInContext('appData.map.enemySquads[0].isRouting = false; delete appData.map.tacticalStalematePhases;', ctx);
  vm.runInContext('tacticalEnemyStalemateUpdate({ attacks: 2, moves: 0, recon: 0, smoke: 0, flares: 0, supply: 0 })', ctx);
  assert.equal(vm.runInContext('appData.map.tacticalStalematePhases', ctx), 0, 'активная фаза сбрасывает счётчик');
});

// ── п.10: движение в гекс идущего боя = вступление как подкрепление ──
test('п.10: приказ движения в гекс боя — вступление, а не молчаливая отмена', () => {
  const move = sliceFunction(HTML, 'executeMoveOrder');
  assert.match(move, /вступает в идущий бой на гексе/);
  assert.match(move, /battleHexKey: battleNextKey/);
});

// ── п.11: голубые полосы у края карты ──
test('п.11: трассы рисуются только внутри карты', () => {
  assert.match(RECON, /const reconPointOnMap = /, 'маршруты разведки рисуются только в карте');
  const norm = sliceFunction(HTML, 'normalizePhoneRoutePoints');
  assert.match(norm, /point\.col < maxCols/, 'трасса кабеля чистится от точек вне карты');
  const ctx = sandbox({ OP_MAP_COLS: 20, OP_MAP_ROWS: 20, appData: { map: { mapSize: 20, grid: {} } } });
  vm.runInContext(sliceFunction(HTML, 'normalizePhoneRoutePoints'), ctx);
  const kept = vm.runInContext(
    "normalizePhoneRoutePoints([{col:15,row:3},{col:30,row:0},{col:7,row:2},'19,19',{col:0,row:20},5]).map(p => p.col + ',' + p.row)", ctx);
  assert.equal(JSON.stringify(kept), JSON.stringify(['15,3', '7,2', '19,19']), 'точки вне карты отброшены');
});

// ── п.12: ДОТ — расчёт укрыт, артиллерия бьёт только амбразуры ──
test('п.12: расчёт ДОТа укрыт, арт повреждает амбразуры', () => {
  const dmg = sliceFunction(MAP_ACTIONS, 'applyDamagePointsToEnemy');
  assert.match(dmg, /typeof mapActionEnemyIsDot === 'function'/, 'гвард ДОТа устойчив к изолированному контексту');
  const ctx = sandbox({
    mapActionEnemyIsDot: () => true, mapActionTacticalSide: () => 'enemy', log() {}
  });
  vm.runInContext(dmg, ctx);
  ctx.dotEnemy = { name: 'ДОТ', fighters: [{ hp: 3 }], dotDoorDestroyed: false };
  assert.equal(vm.runInContext('applyDamagePointsToEnemy(dotEnemy, 5, null, { silent: true })', ctx), 0, 'расчёт ДОТа не несёт потерь');
  const arty = sliceFunction(HTML, 'tacticalArtilleryResolveCall');
  assert.match(arty, /снаряд повредил амбразуру/, 'арт по ДОТу бьёт амбразуры');
  assert.match(arty, /dot\.embrasuresDisabled = disabled \+ 1/);
});

console.log(`\nv13.216 playtest wave regressions: ${passed} passed`);
