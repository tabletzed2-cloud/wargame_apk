'use strict';
// v13.228: туман войны в одиночном бою, расставленный противник виден до старта,
// ИИ возит пехоту на БТР, танк ИИ стреляет каждую фазу (журнал выстрелов
// противника обнуляется), машины ИИ разворачиваются лбом к угрозе.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, HTML, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
const placementJs = read('js/placement.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const load = (ctx, names, source = HTML) => names.forEach(name => vm.runInContext(sliceFunction(source, name), ctx));

ok('туман войны: в одиночном бою — только после «Начать бой», в расстановке противник виден', () => {
  const ctx = {appData: null, inStandaloneBattle: true};
  vm.createContext(ctx);
  load(ctx, ['tacticalFogIsActive', 'standaloneFogOfWarActive', 'standaloneSetupShowsAllEnemies']);
  ctx.appData = {map: {mode: 'place'}, _standaloneSetup: {started: false}, campaign: {}};
  assert.equal(ctx.tacticalFogIsActive(), false, 'расстановка — без тумана');
  assert.equal(ctx.standaloneSetupShowsAllEnemies(), true, 'расставленный противник виден');
  ctx.appData._standaloneSetup.started = true;
  assert.equal(ctx.tacticalFogIsActive(), true, 'бой начат — туман включён');
  assert.equal(ctx.standaloneSetupShowsAllEnemies(), false);
  ctx.appData.map.mode = 'hexEdit';
  assert.equal(ctx.tacticalFogIsActive(), false, 'редактор карты — без тумана');
  ctx.appData.map.mode = 'view'; ctx.inStandaloneBattle = false;
  assert.equal(ctx.tacticalFogIsActive(), false, 'вне боя — без тумана');
  // отрисовка иконок пропускает необнаруженных только вне расстановки
  assert.match(HTML, /if \(!fixed && !sq\.detected && !standaloneSetupShowsAllEnemies\(\)\) return false;/);
  assert.match(HTML, /enemy\.status !== 'retreated' && !standaloneSetupShowsAllEnemies\(\)\) return;/);
});

ok('старт одиночного боя: обе стороны обнаружены (как в кампании), десант в БТР остаётся скрытым', () => {
  const ctx = {};
  vm.createContext(ctx);
  load(ctx, ['standaloneRevealCombatantsAtStart']);
  vm.runInContext(sliceFunction(read('js/playtest_rules.js'), 'tacticalBtrPassengerIndices'), ctx);
  ctx.appData = {squads: [{name: 'A', detected: false}], map: {enemySquads: [
    {name: 'БТР', embarkedSquadIndex: 1, detected: false}, {name: 'Десант', hidden: true, detected: false}, {name: 'Танк', detected: false, noiseMarker: true}]}};
  ctx.standaloneRevealCombatantsAtStart();
  const e = ctx.appData.map.enemySquads;
  assert.equal(ctx.appData.squads[0].detected, true);
  assert.deepEqual([e[0].detected, e[1].detected, e[1].hidden, e[2].detected, e[2].noiseMarker], [true, false, true, true, false]);
  const start = sliceFunction(HTML, 'standaloneStartBattle');
  assert.ok(start.indexOf('standaloneAIEmbarkTransports()') < start.indexOf('standaloneRevealCombatantsAtStart()'), 'посадка до раскрытия');
  assert.ok(start.indexOf('standaloneRevealCombatantsAtStart()') < start.indexOf('setup.started = true'));
});

ok('журнал выстрелов противника обнуляется в начале каждой его фазы (танк ИИ стреляет снова)', () => {
  const ctx = {log() {}, ADRENALINE_AP_PENALTY: 4, getMaxAP: () => 8};
  vm.createContext(ctx);
  load(ctx, ['resetTacticalEnemyPhaseAP']);
  const tank = {name: 'CL/39', actionsThisTurn: {shotCounts: {'45-мм_0': 1}, shots: 1}, firedThisTurn: true, tacticalAP: 4};
  ctx.appData = {map: {enemySquads: [tank]}};
  ctx.resetTacticalEnemyPhaseAP();
  assert.deepEqual(JSON.parse(JSON.stringify(tank.actionsThisTurn)), {});
  assert.equal(tank.firedThisTurn, false);
  assert.equal(tank.tacticalAP, 8);
});

ok('ИИ: «по технике»/«ПТО» доступны только с готовым орудием; отказ не завершает ход', () => {
  assert.match(TAI, /if \(action\.id === 'ordnance' \|\| action\.id === 'vehicle'\) \{/);
  assert.doesNotMatch(TAI, /if \(action\.id === 'vehicle'\) return !!shooter\.armor \|\| dist <= 8;/);
  assert.match(TAI, /function selectShot\(squad, shooterIndex, exclude\)/);
  assert.match(TAI, /refused\.add\(shot\.key\);/);
});

ok('раунд одиночного боя считается по завершённым фазам', () => {
  const ctx = {inStandaloneBattle: true, getTacticalBattleRecord: () => null, TACTICAL_PHASES_PER_ROUND: 2, TACTICAL_ROUNDS_PER_OPERATIONAL_TURN: 5};
  vm.createContext(ctx);
  load(ctx, ['tacticalRoundNumber', 'getTacticalRoundProgress']);
  ctx.appData = {_standaloneTacticalPhasesCompleted: 0};
  assert.equal(ctx.tacticalRoundNumber(), 1);
  ctx.appData._standaloneTacticalPhasesCompleted = 5;
  assert.equal(ctx.tacticalRoundNumber(), 3);
  ctx.inStandaloneBattle = false;
  assert.equal(ctx.tacticalRoundNumber(), 1, 'вне одиночного боя — прежнее поведение');
});

ok('ИИ-атакующий сажает пехоту в БТР; тяжёлые расчёты, штабы и укрепления идут пешком', () => {
  const grid = {};
  for (let c = 0; c < 6; c++) for (let r = 0; r < 6; r++) grid[`${c},${r}`] = {type: 'grass', squadIds: [], enemySquadIds: []};
  const f = n => Array.from({length: n}, () => ({hp: 3}));
  const enemy = [
    {name: 'БТР Llanero №1', armor: {front: 25}, fighters: f(1), embarkedSquadIndex: null},
    {name: 'Стрелковое отделение №1', fighters: f(10)},
    {name: 'Стрелковое отделение №2', fighters: f(9)},
    {name: 'Штаб взвода', fighters: f(4)},
    {name: 'Миномет 82-мм', fighters: f(3), crewInstances: [{weaponName: 'M'}]},
    {name: 'БТР Llanero №2', armor: {front: 25}, fighters: f(1), embarkedSquadIndex: null}
  ];
  enemy.forEach((s, i) => { grid[`5,${i}`].enemySquadIds.push(i); });
  const ctx = {
    appData: {map: {grid, enemySquads: enemy}}, log() {},
    standaloneSetupState: () => ({attackerSide: 'enemy'}),
    getBattleSquadHex: (g, i) => { const key = Object.keys(g).find(k => (g[k].enemySquadIds || []).includes(i)); return key && {key, col: +key.split(',')[0], row: +key.split(',')[1]}; },
    getFactionCrewWeapons: () => [{name: 'M', type: 'mortar'}],
    hexGridDistance: (c1, r1, c2, r2) => Math.abs(c1 - c2) + Math.abs(r1 - r2)
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(read('js/playtest_rules.js'), 'tacticalBtrPassengerIndices'), ctx);
  ['standaloneSquadIsFortification', 'standaloneAIEmbarkTransports'].forEach(n => vm.runInContext(sliceFunction(placementJs, n), ctx));
  assert.equal(ctx.standaloneAIEmbarkTransports(), 2);
  const seated = [...ctx.tacticalBtrPassengerIndices(enemy[0]), ...ctx.tacticalBtrPassengerIndices(enemy[5])].sort();
  assert.deepEqual(seated, [1, 2], 'оба стрелковых отделения в БТР');
  assert.ok(enemy[1].hidden && enemy[2].hidden && !enemy[3].hidden && !enemy[4].hidden);
  assert.ok(!Object.values(grid).some(c => c.enemySquadIds.includes(1) || c.enemySquadIds.includes(2)), 'десант снят с карты');
  ctx.standaloneSetupState = () => ({attackerSide: 'player'});
  enemy[0].embarkedSquadIndex = null; enemy[5].embarkedSquadIndex = null;
  assert.equal(ctx.standaloneAIEmbarkTransports(), 0, 'обороняющийся ИИ не сажает десант');
});

ok('БТР ИИ: рубеж высадки 2 гекса, высадка у объекта, при остановке и с 5-го раунда', () => {
  assert.match(TAI, /function transportShouldDismount\(carrier, pos, options\)/);
  assert.match(TAI, /positional = 'transport';/);
  assert.match(TAI, /if \(mode === 'transport'\) \{\n\s+if \(nearThreat < 2\) return null;/);
  assert.match(TAI, /if \(round >= 5\) return true;/);
  assert.match(TAI, /disembarkBtrPassengerWhenUseful\(squad, \{ force: delivering && !movedNow \}\);/);
});

ok('десант внутри БТР не проходит отдельную проверку обнаружения', () => {
  const ctx = {};
  vm.createContext(ctx);
  load(ctx, ['tacticalSquadIsAboardCarrier']);
  vm.runInContext(sliceFunction(read('js/playtest_rules.js'), 'tacticalBtrPassengerIndices'), ctx);
  const btr = {name: 'БТР', embarkedSquadIndex: 1}, troop = {name: 'Десант', hidden: true}, other = {name: 'Стрелки'};
  ctx.appData = {squads: [other], map: {enemySquads: [btr, troop]}};
  assert.equal(ctx.tacticalSquadIsAboardCarrier(troop), true);
  assert.equal(ctx.tacticalSquadIsAboardCarrier(other), false);
  assert.match(sliceFunction(HTML, 'autoDetectOneSquad'), /tacticalSquadIsAboardCarrier\(squad\)\) return;/);
});

ok('машина ИИ разворачивается лбом к ближайшей противотанковой угрозе', () => {
  assert.match(TAI, /function faceArmorThreat\(squad, index\)/);
  assert.match(TAI, /faceArmorThreat\(squad, index\);\n\s+\}\n\s+\}/);
  assert.match(TAI, /vehicleSetFacing\(squad, dir\.id\);/);
});

console.log(`v13.228 playtest: ${passed} checks passed`);
