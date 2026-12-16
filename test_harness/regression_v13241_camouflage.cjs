'use strict';
// v13.241: маскировка —
//  • стоит 1 ОД (2 полу-ОД); у ИИ так же;
//  • отряд, который в этой фазе двигался или стрелял, замаскироваться не может (только 1-й раунд);
//  • любой выстрел (гранаты, снайпер, бутылки…) и рукопашная снимают маскировку у обеих сторон,
//    движение — тоже.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, ROOT, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ACTIONS = read('js/map_actions.js');
const AI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }

function camoHarness(ap, extra) {
  const ctx = Object.assign({console, logs: [], spent: [], currentTurn: 1, currentSquadIndex: 0, actionPoints: [{ap}]}, extra || {});
  vm.createContext(ctx);
  vm.runInContext(`
    var appData = {squads: [{name: 'Пехота', fighters: [{hp: 3}], actionsThisTurn: {}, hexPos: [0, 0]}], map: {grid: {'0,0': {type: 'forest'}}}};
    var currentSquad = appData.squads[0];
    function getTacticalBattleRecord(){ return {}; } function getTacticalRoundProgress(){ return {round: 1}; }
    function getBattleSquadHex(){ return {key: '0,0', col: 0, row: 0}; }
    function tacticalActionAllowed(){ return true; }
    function getAP(i){ return actionPoints[i].ap; }
    function spendAP(i, n){ if (actionPoints[i].ap < n) return false; spent.push(n); actionPoints[i].ap -= n; return true; }
    function log(m){ logs.push(m); } function saveData(){} function updateUI(){} function redrawMap(){}
  `, ctx);
  vm.runInContext(HTML.match(/var TACTICAL_CAMOUFLAGE_AP = \d+;/)[0], ctx);
  for (const fn of ['tacticalRoundNumber', 'tacticalSquadHasFired', 'tacticalCanCamouflage', 'tacticalBreakCamouflage', 'tacticalCamouflageSelectedSquad']) {
    vm.runInContext(sliceFunction(HTML, fn), ctx);
  }
  return ctx;
}

ok('маскировка: 1 ОД (2 полу-ОД)', () => {
  const full = camoHarness(6);
  assert.equal(vm.runInContext('tacticalCamouflageSelectedSquad()', full), true);
  assert.deepEqual(Array.from(full.spent), [2]);
  assert.equal(vm.runInContext('currentSquad.camouflaged && actionPoints[0].ap === 4', full), true);
  assert.match(full.logs.join('\n'), /замаскировался \(1 ОД\)/);
  const low = camoHarness(1);
  assert.equal(vm.runInContext('tacticalCamouflageSelectedSquad()', low), false, 'меньше 1 ОД — отказ');
  assert.equal(vm.runInContext('!!currentSquad.camouflaged', low), false);
  assert.deepEqual(Array.from(low.spent), [], 'ОД не списаны');
  assert.match(low.logs.join('\n'), /нужно 1 ОД/);
});

ok('маскировка: после движения или стрельбы в этой фазе — нельзя', () => {
  for (const setup of ['currentSquad.movedThisTurn = true', 'currentSquad.firedThisTurn = true', 'currentSquad.actionsThisTurn.shots = 1', 'currentSquad.actionsThisTurn.attacks = 1']) {
    const ctx = camoHarness(6);
    vm.runInContext(setup, ctx);
    assert.equal(vm.runInContext('tacticalCamouflageSelectedSquad()', ctx), false, setup);
    assert.deepEqual(Array.from(ctx.spent), [], setup);
    assert.match(ctx.logs.join('\n'), /не двигался и не стрелял/);
  }
});

ok('выстрел любым оружием и рукопашная снимают маскировку (обе стороны)', () => {
  const ctx = {console, logs: [], currentTurn: 2, attacks: []};
  vm.createContext(ctx);
  vm.runInContext(`
    var appData = {squads: [{name: 'Свои', fighters: [{hp: 3}], hexPos: [1, 1]}], map: {grid: {'1,1': {squadIds: [0], enemySquadIds: []}, '5,5': {squadIds: [], enemySquadIds: [0]}},
      enemySquads: [{name: 'Враг', fighters: [{hp: 3}], hexPos: [5, 5]}]}};
    var currentSquad = null;
    function log(m){ logs.push(m); }
    function getBattleSquadHex(grid, idx, enemy){ return enemy ? {key: '5,5', col: 5, row: 5} : {key: '1,1', col: 1, row: 1}; }
    // Мок-атака: тратит гранаты/патроны (меняет «отпечаток») или ничего не делает.
    function mapRunAttackResolve(type, extra){ attacks.push(type); if (!(extra && extra.noop)) { currentSquad.actionsThisTurn = {attacks: 1}; currentSquad.grenades = (currentSquad.grenades || 5) - 1; } return true; }
  `, ctx);
  for (const fn of ['tacticalBreakCamouflage']) vm.runInContext(sliceFunction(HTML, fn), ctx);
  for (const fn of ['mapActionShotFingerprint', 'tacticalRevealShooterByFire', 'mapRunAttack']) vm.runInContext(sliceFunction(ACTIONS, fn), ctx);
  const shoot = (side, type, extra) => vm.runInContext(`
    currentSquad = ${side === 'enemy' ? 'appData.map.enemySquads[0]' : 'appData.squads[0]'};
    Object.assign(currentSquad, {camouflaged: true, detected: false, hidden: false, actionsThisTurn: {}});
    mapRunAttack(${JSON.stringify(type)}, ${JSON.stringify(extra || null)});
    ({camo: !!currentSquad.camouflaged, detected: !!currentSquad.detected})`, ctx);
  for (const type of ['grenades', 'sniper', 'molotovThrow', 'suppressiveFire', 'satchel', 'flamethrower']) {
    assert.deepEqual(JSON.parse(JSON.stringify(shoot('enemy', type))), {camo: false, detected: true}, 'противник: ' + type);
    assert.deepEqual(JSON.parse(JSON.stringify(shoot('player', type))), {camo: false, detected: true}, 'свои: ' + type);
  }
  assert.equal(shoot('enemy', 'melee').camo, false, 'рукопашная снимает маскировку');
  assert.equal(shoot('enemy', 'grenades', {noop: true}).camo, true, 'отменённая атака (ничего не потрачено) маскировку не снимает');
  assert.match(ctx.logs.join('\n'), /раскрыт: стрельба/);
  assert.match(ctx.logs.join('\n'), /раскрыт: атака/);
});

ok('ИИ: маскировка тоже 1 ОД, движение ИИ снимает маскировку', () => {
  assert.match(AI, /function camouflageCost\(\) \{\n    return typeof TACTICAL_CAMOUFLAGE_AP !== 'undefined' \? Number\(TACTICAL_CAMOUFLAGE_AP\) \|\| 2 : 2;/);
  assert.match(AI, /getTacticalSideAP\(squad, 'enemy'\) >= camouflageCost\(\)/);
  assert.match(AI, /spendTacticalSideAP\(squad, camouflageCost\(\), 'utility'/);
  assert.match(AI, /tacticalBreakCamouflage\(squad, 'движение'\)/);
  assert.doesNotMatch(AI, /getTacticalSideAP\(squad, 'enemy'\) >= 2;/);
});

ok('кнопки: «🎭 Замаскироваться (1 ОД)», неактивна при запасе меньше 1 ОД', () => {
  assert.equal((ACTIONS.match(/Замаскироваться \(1 ОД\)/g) || []).length, 2);
  assert.doesNotMatch(ACTIONS, /Замаскироваться \(3 ОД\)/);
  assert.match(HTML, /var TACTICAL_CAMOUFLAGE_AP = 2;/);
  assert.match(ACTIONS, /const camoDisabled = \(utilityDisabled \|\| ap < camoCost\) \? 'disabled' : '';/);
  assert.match(ACTIONS, /ap < \(typeof TACTICAL_CAMOUFLAGE_AP !== 'undefined' \? TACTICAL_CAMOUFLAGE_AP : 2\)/);
});

console.log(`regression v13.241 camouflage: ${passed}/5 passed`);
