'use strict';
// v13.230: маневрирование бронетехники — ход ×1,5 ОД, вражеские орудия −2 поверх
// «цель движется»; включается до начала движения; остановка прерывает манёвр.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, HTML, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
const PREVIEW = read('js/action_preview.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
function makeCtx(extra) {
  const ctx = Object.assign({console, currentTurn: 2, logs: [], appData: {squads: [], map: {grid: {}, enemySquads: []}},
    log(m) { ctx.logs.push(String(m)); },
    vehicleFamilyFor: s => /Landsverk/.test(s && s.name) ? {id: 'landsverk'} : /CL\/39/.test(s && s.name) ? {id: 'cl39'} : null}, extra || {});
  vm.createContext(ctx);
  vm.runInContext(ARMOR, ctx);
  return ctx;
}

ok('состояние бронецели для орудий: стоит → движется → маневрирует (−3 с v13.232)', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  run("var t={name:'Легкий танк CL/39 №1',armor:{},tacticalStationaryPhases:1}");
  assert.equal(run('tacticalArmorTargetMotion(t).id'), 'stationary');
  run('t.tacticalStationaryPhases=0');
  assert.equal(run('tacticalArmorTargetMotion(t).id'), 'moving');
  assert.equal(run('tacticalArmorTargetMotion(t).mod'), 0);
  run('t.tacticalManeuveringThisPhase=true');
  assert.equal(run('tacticalArmorTargetMotion(t).id'), 'maneuvering');
  assert.equal(run('tacticalArmorTargetMotion(t).mod'), -3); // v13.232: −3 вместо −2
  // манёвр включён, но машина не двигалась — для орудий она стоит
  run('t.tacticalStationaryPhases=1');
  assert.equal(run('tacticalArmorTargetMotion(t).id'), 'stationary');
  assert.equal(run("tacticalArmorTargetMotion({name:'Стрелки'})"), null, 'пехота — не бронецель');
  assert.match(run('tacticalArmorTargetMotionText({armor:{},tacticalStationaryPhases:0,tacticalManeuveringThisPhase:true})'), /5\+ и −3/);
});

ok('скорость манёвра: ход ×1,5 ОД — около 2/3 обычной дальности', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run('armorManeuverStepCost({tacticalManeuveringThisPhase:true}, 3)'), 4.5);
  assert.equal(run('armorManeuverStepCost({tacticalManeuveringThisPhase:false}, 3)'), 3);
  assert.equal(run('armorManeuverStepCost({tacticalManeuveringThisPhase:true}, Infinity)'), Infinity, 'непроходимое остаётся непроходимым');
  const GM = sliceFunction(HTML, 'getMovementCost');
  assert.match(GM, /if \(squad\.armor && typeof armorManeuverStepCost === 'function'\) baseCost = armorManeuverStepCost\(squad, baseCost\);/);
  assert.match(GM, /return typeof armorManeuverStepCost === 'function' \? armorManeuverStepCost\(squad, climbCost\) : climbCost;/);
});

ok('остановка прерывает манёвр; манёвр включается только до начала движения', () => {
  const ctx = makeCtx({VEHICLE_AIM_AP_COST: 6, tacticalSquadHexPosition: () => ({key: '1,1'}), spendAP: () => true});
  ctx.appData.map.grid = {'1,1': {}, '4,1': {}};
  const run = s => vm.runInContext(s, ctx);
  run("var v={name:'Легкий танк CL/39 №1',armor:{},movedThisTurn:true,tacticalManeuveringThisPhase:true,tacticalStationaryPhases:0}");
  assert.equal(run("tacticalVehicleHaltAt(v,'4,1',{side:'player',index:0}).ok"), true);
  assert.equal(run('v.tacticalManeuveringThisPhase'), false);
  assert.equal(run('tacticalArmorTargetMotion(v).id'), 'moving');
  assert.ok(ctx.logs.some(l => /прерывает маневрирование/.test(l)));
  const SET = sliceFunction(HTML, 'setTacticalVehicleManeuvering');
  assert.match(SET, /enabled && currentSquad\.movedThisTurn && !currentSquad\.tacticalManeuveringThisPhase/);
  assert.match(sliceFunction(HTML, 'renderActiveCardButtons'), /Маневрирование — только до начала движения/);
});

ok('все орудия (не только ПТО) получают −2 по маневрирующей цели; предпросмотр показывает состояние цели', () => {
  const AV = sliceFunction(HTML, 'attackVehicle');
  assert.match(AV, /const targetMotion = armoredTarget && typeof tacticalArmorTargetMotion === 'function' \? tacticalArmorTargetMotion\(tacTgt\) : null;/);
  assert.doesNotMatch(AV, /ptoShooter && armoredTarget && tacTgt && tacTgt\.tacticalManeuveringThisPhase/);
  assert.match(AV, /цель маневрирует /);
  assert.match(PREVIEW, /tacticalArmorTargetMotionText\(target\)/);
});

ok('ИИ: манёвр включает до движения и не прерывает его остановкой', () => {
  assert.match(TAI, /if \(!squad \|\| !squad\.armor \|\| squad\.movedThisTurn\) return false;/);
  assert.match(TAI, /if \(squad\.movedThisTurn && squad\.tacticalManeuveringThisPhase\) return false;/);
});

console.log(`PASS v13.230 maneuver: ${passed} checks`);
