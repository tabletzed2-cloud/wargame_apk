'use strict';
// v13.232: маневрирующая цель −3 (было −2); пулемёты машин 1d6+2; осколочный по
// расчёту ПТО с шансом 1/10 на попадание выводит орудие из строя (и это уходит
// сопернику онлайн); ИИ стреляет осколочными по пехоте и расчётам, машина под
// огнём видимого орудия не стоит на месте.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const TAI = read('js/tactical_ai.js');
const ACTIONS = read('js/map_actions.js');
const ONLINE = read('js/online_battles.js');
const HTML = read('index.html');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
function makeCtx(extra) {
  const ctx = Object.assign({console, currentTurn: 3, logs: [], appData: {squads: [], modifiers: [], map: {grid: {}, enemySquads: []}},
    log(m) { ctx.logs.push(String(m)); }}, extra || {});
  vm.createContext(ctx);
  return ctx;
}
const atCrew = (name) => ({name: name || 'Противотанковый расчёт №1', faction: 'BeVe',
  fighters: [{name: 'Наводчик', hp: 3}, {name: 'Заряжающий', hp: 3}, {name: 'Стрелок', hp: 3}],
  crewInstances: [{weaponName: 'Расчёт ПТО Bohler M37', fighterIndices: [0, 1], active: true}]});
const LIB = [{name: 'Расчёт ПТО Bohler M37', type: 'at_gun'}, {name: 'Станковый пулемет Schwarzlose M.08/15', type: 'mg'}];

ok('маневрирующая цель: −3 к броску орудия; тексты интерфейса берут число из правила', () => {
  const ctx = makeCtx();
  vm.runInContext(ARMOR, ctx);
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run('ARMOR_MANEUVER_TARGET_PENALTY'), -3);
  assert.equal(run('tacticalArmorTargetMotion({armor:{},tacticalStationaryPhases:0,tacticalManeuveringThisPhase:true}).mod'), -3);
  assert.match(run('tacticalArmorTargetMotionText({armor:{},tacticalStationaryPhases:0,tacticalManeuveringThisPhase:true})'), /5\+ и −3/);
  assert.equal(run('armorManeuverPenaltyText()'), '−3');
  assert.doesNotMatch(HTML, /орудия врага −2|маневрирует \(5\+ и −2\)|вражеские орудия −2/, 'в интерфейсе не осталось −2');
  assert.match(HTML, /маневрирует \(5\+ и \$\{\(typeof armorManeuverPenaltyText === 'function' \? armorManeuverPenaltyText\(\) : '−3'\)\}\)/);
});

ok('пулемёт машины: 1d6+2 выстрела за очередь (и на подавлении); у пехоты и пушки — без прибавки', () => {
  const ctx = makeCtx();
  vm.runInContext(ARMOR, ctx);
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run("armorVehicleMgShotBonus({armor:{}}, {type:'mg'})"), 2);
  assert.equal(run("armorVehicleMgShotBonus({isVehicle:true}, {type:'mg'})"), 2);
  assert.equal(run("armorVehicleMgShotBonus({name:'Пулемётный расчёт'}, {type:'mg'})"), 0);
  assert.equal(run("armorVehicleMgShotBonus({armor:{}}, {type:'at_gun'})"), 0);
  assert.match(HTML, /if \(isVehicle && typeof armorVehicleMgShotBonus === 'function'\) shots \+= armorVehicleMgShotBonus\(currentSquad, cw\);/);
  assert.match(HTML, /reduce\(\(a,b\)=>a\+b,0\) \+\n\s+\(typeof armorVehicleMgShotBonus === 'function' \? armorVehicleMgShotBonus\(currentSquad, cw\) : 0\);/);
});

function heCtx(rolls, battle) {
  const queue = rolls.slice();
  const ctx = makeCtx({getFactionCrewWeapons: () => LIB, rollD10: () => queue.shift(),
    getTacticalBattleRecord: () => battle || null});
  vm.runInContext('const MAP_HE_GUN_KNOCKOUT_ROLL = 10;', ctx);
  vm.runInContext(sliceFunction(ACTIONS, 'mapActionEnemyIsVehicle'), ctx);
  vm.runInContext(sliceFunction(ACTIONS, 'mapActionEnemyIsDot'), ctx);
  vm.runInContext(sliceFunction(ACTIONS, 'mapActionHeGunKnockout'), ctx);
  return ctx;
}

ok('осколочный по ПТО: d10 = 10 на попадание выводит орудие, 1–9 — нет; бросков столько, сколько попаданий', () => {
  assert.match(ACTIONS, /const MAP_HE_GUN_KNOCKOUT_ROLL = 10;/);
  assert.match(ACTIONS, /applyDamagePointsToEnemy\(enemy, data\.damage \|\| 0, res\);\n\s+\}\n\s+mapActionHeGunKnockout\(enemy, data\.hits \|\| 0, res, shooterSide\);/);
  let ctx = heCtx([3, 9, 7]);
  ctx.e = atCrew(); ctx.res = {notes: []};
  let r = vm.runInContext("mapActionHeGunKnockout(e, 3, res, 'enemy')", ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), {index: -1, rolls: [3, 9, 7]});
  assert.equal(ctx.e.crewInstances[0].active, true);
  assert.ok(ctx.logs.some(l => /орудие цело \(нужно 10\)/.test(l)));

  const battle = {};
  ctx = heCtx([4, 10], battle);
  ctx.e = atCrew(); ctx.res = {notes: []};
  r = vm.runInContext("mapActionHeGunKnockout(e, 2, res, 'player')", ctx);
  assert.equal(r.index, 0);
  assert.equal(ctx.e.crewInstances[0].status, 'destroyed');
  assert.equal(ctx.e.crewInstances[0].active, false);
  assert.ok(ctx.res.notes.some(n => /выведено из строя осколочным снарядом \(d10=10\)/.test(n)));
  assert.deepEqual(JSON.parse(JSON.stringify(battle.onlineCrewOut)), {'Противотанковый расчёт №1': [{i: 0, w: 'Расчёт ПТО Bohler M37'}]}, 'онлайн: выбитое орудие уходит владельцу');
});

ok('осколочный: не по технике, не по ДОТу, не по выбитому/без живого расчёта орудию, не без попаданий', () => {
  const ctx = heCtx([10, 10, 10, 10, 10]);
  const run = (squad, hits) => { ctx.e = squad; return vm.runInContext(`mapActionHeGunKnockout(e, ${hits}, {notes:[]}, 'enemy')`, ctx); };
  assert.equal(run(Object.assign(atCrew(), {armor: {front: 20}}), 2), null, 'техника');
  assert.equal(run(Object.assign(atCrew(), {name: 'ДОТ Bosh'}), 2), null, 'ДОТ — бронированная амбразура');
  const dead = atCrew(); dead.fighters[0].hp = 0; dead.fighters[1].hp = 0;
  assert.equal(run(dead, 2), null, 'расчёт орудия погиб');
  const gone = atCrew(); gone.crewInstances[0].status = 'destroyed';
  assert.equal(run(gone, 2), null);
  assert.equal(run(atCrew(), 0), null, 'промах');
  const mgOnly = atCrew(); mgOnly.crewInstances[0].weaponName = 'Станковый пулемет Schwarzlose M.08/15';
  assert.equal(run(mgOnly, 2), null, 'пулемётный расчёт');
});

ok('онлайн: crewOut в снимке боя, владелец применяет по индексу и имени ствола, повтор безопасен', () => {
  assert.match(ONLINE, /crewOut: onlineCrewOutPlain\(battle\.onlineCrewOut\),/);
  assert.match(ONLINE, /if \(onlineApplyCrewOut\(mySquads, e\.crewOut\)\) \{ changed = true; __onlineMergeMineChanged = true; \}/);
  assert.match(ONLINE, /battle\.onlineDmgOut = \{\}; battle\.onlineOppHpSeen = \{\};\n\s+battle\.onlineCrewOut = \{\};/, 'новый бой соперника — счётчик заново');
  const ctx = makeCtx();
  vm.runInContext(sliceFunction(ONLINE, 'onlineCrewOutPlain'), ctx);
  vm.runInContext(sliceFunction(ONLINE, 'onlineApplyCrewOut'), ctx);
  ctx.raw = {'Противотанковый расчёт №1': [{i: 0, w: 'Расчёт ПТО Bohler M37'}, {i: 'x', w: 1}], 'Пусто': []};
  const plain = JSON.parse(JSON.stringify(vm.runInContext('onlineCrewOutPlain(raw)', ctx)));
  assert.deepEqual(plain, {'Противотанковый расчёт №1': [{i: 0, w: 'Расчёт ПТО Bohler M37'}]});
  ctx.mine = [atCrew(), Object.assign(atCrew('Противотанковый расчёт №2'), {})];
  ctx.plain = plain;
  assert.equal(vm.runInContext('onlineApplyCrewOut(mine, plain)', ctx), 1);
  assert.equal(ctx.mine[0].crewInstances[0].status, 'destroyed');
  assert.equal(ctx.mine[1].crewInstances[0].active, true, 'другой отряд не задет');
  assert.equal(vm.runInContext('onlineApplyCrewOut(mine, plain)', ctx), 0, 'повторный снимок ничего не меняет');
  ctx.wrong = {'Противотанковый расчёт №2': [{i: 0, w: 'Другое орудие'}]};
  assert.equal(vm.runInContext('onlineApplyCrewOut(mine, wrong)', ctx), 0, 'чужое имя ствола — не применяем');
});

ok('ИИ: осколочные по пехоте и расчётам, бронебойный по технике важнее; манёвр и уход из-под орудия', () => {
  assert.match(TAI, /function heTargetBonus\(shooter, target\)/);
  assert.match(TAI, /const base = shooter\.armor \|\| shooter\.isVehicle \|\| \(shooterGuns\.length && shooterGuns\.every\(x => x\.weapon\.type === 'mortar'\)\) \? 2\.5 : 1\.5;/);
  assert.match(TAI, /return base \+ \(gun \? 2 : support \? 1 : 0\);/);
  assert.match(TAI, /const heBonus = actionId === 'ordnance' && !vehicle \? heTargetBonus\(shooter, target\) : null;/);
  assert.match(TAI, /vehicle && actionId === 'vehicle' \? 3 : 2/);
  // досягаемость орудия для манёвра: дальность, но 5..10 гексов
  assert.match(TAI, /const reach = Math\.max\(5, Math\.min\(10, \.\.\.guns\.map/);
  assert.match(TAI, /return visibleGunThreats\(\)\.some\(g => hexGridDistance\(pos\.col, pos\.row, g\.pos\.col, g\.pos\.row\) <= g\.reach\);/);
  // машина под огнём видимого орудия без другого плана — уходит из-под линии огня
  assert.match(TAI, /if \(!plan && underGun\) plan = movementPlan\(squad, index, 'evasive'\);/);
  assert.match(TAI, /score = -exposed \* 3 \+ cover \* 0\.4 \+ Math\.min\(nearestGun, 6\) \* 0\.15 \+ Math\.min\(assaultDist, 4\) \* 0\.4 - drift \* 0\.4 - spent \* 0\.05;/);
});

console.log(`${passed}/6 v13.232 checks passed`);
