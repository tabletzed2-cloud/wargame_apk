'use strict';
// v13.282: фосфорное горение в онлайн-бою должно менять HP и дух ровно один раз.
// Здесь реальные функции событий, отложенного урона и морали; сеть не нужна.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {HTML, sliceFunction, sliceConst} = require('./extract');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');

const ctx = {
  console,
  appData: {
    currentBattleId: 1,
    campaign: {},
    squads: [],
    map: {grid: {}, enemySquads: []}
  },
  currentTurn: 1,
  log() {},
  saveData() {},
  updateUI() {},
  tacticalMaybeAutoRetreat() { return false; },
  tacticalResolveLastBreath() {},
  tacticalMarkTacticalSquadDestroyedHex() {},
  tacticalRecordNearbyMoraleLoss() {},
  tacticalIsHeadquartersSquad() { return false; },
  tacticalApplyHeadquartersLossMoralePenalty() {},
  infantryAmmoEligible() { return true; },
  syncInfantryAmmoStrength() {},
  syncTacticalCrewSuccession() {},
  armorSyncCrewLosses() {},
  tacticalResolvePtoCrewLosses() {},
  tacticalRecordIncomingCasualty(squad) {
    squad.pendingCombatLosses = Math.max(0, Number(squad.pendingCombatLosses) || 0) + 1;
  },
  // Неизменные правила шкалы 0–100; phase/battle keys фиксируем для идемпотентности.
  tacticalMoraleScale() { return 100; },
  tacticalMoraleCurrent(squad) { return Number(squad.currentMorale); },
  tacticalMoralePhaseKey() { return '1:0:player'; },
  tacticalMoraleBattleKey() { return 'battle-1'; }
};
vm.createContext(ctx);
for (const name of [
  'tacticalChangeMoralePoints',
  'tacticalApplyCasualtyMoraleLoss',
  'tacticalApplyFighterMoraleLoss',
  'handleFighterDeath',
  'applyPhosphorusBurnDamage'
]) vm.runInContext(sliceFunction(HTML, name), ctx);
for (const name of [
  'TACTICAL_MORALE_CASUALTY_LOSS',
  'TACTICAL_MORALE_COMMANDER_LOSS',
  'TACTICAL_MORALE_CASUALTY_CAP',
  'TACTICAL_MORALE_DEPLETED_CAP',
  'TACTICAL_MORALE_DEPLETED_RATIO'
]) vm.runInContext(sliceConst(HTML, name), ctx);
vm.runInContext(sliceFunction(fs.readFileSync(path.join(ROOT, 'js/online_battles.js'), 'utf8'), 'onlineApplyPhosphorusBurnEvents'), ctx);

const squad = {
  name: 'Пехотное отделение', faction: 'BeVe', opUnitName: 'Взвод',
  fighters: [
    {name: 'Б1', hp: 1, maxHp: 3},
    {name: 'Б2', hp: 3, maxHp: 3},
    {name: 'Б3', hp: 3, maxHp: 3},
    {name: 'Б4', hp: 3, maxHp: 3},
    {name: 'Б5', hp: 3, maxHp: 3}
  ],
  currentMorale: 100,
  baseMorale: 100,
  tacticalMoraleMax: 100,
  tacticalMoraleScaleVersion: 1,
  tacticalOriginalRosterSize: 5
};
const battle = {id: 1, currentTurn: 1, onlinePhosphorusBurnSeen: {}};
const event = {id: 'p1:1:1', squad: squad.name, fighter: 0, name: 'Б1', turn: 1};
ctx.appData.squads = [squad];
ctx.battle = battle;
ctx.mySquads = [squad];
ctx.event = event;

// Событие назначает dueTurn=2, но не наносит урон немедленно.
assert.equal(vm.runInContext('onlineApplyPhosphorusBurnEvents(battle, [event], mySquads, 1)', ctx), true);
assert.equal(squad.fighters[0].hp, 1);
assert.equal(squad.fighters[0].phosphorusBurn.dueTurn, 2);
assert.equal(squad.currentMorale, 100);

// Повторный снапшот того же события не создаёт второй dueTurn/урон.
assert.equal(vm.runInContext('onlineApplyPhosphorusBurnEvents(battle, [event], mySquads, 1)', ctx), false);
assert.equal(squad.fighters[0].phosphorusBurn.dueTurn, 2);

// В следующий ход горение списывает ровно один HP и один casualty loss.
ctx.currentTurn = 2;
vm.runInContext('applyPhosphorusBurnDamage()', ctx);
assert.equal(squad.fighters[0].hp, 0);
assert.equal(squad.fighters[0].phosphorusBurn, undefined);
assert.equal(squad.pendingCombatLosses, 1);
assert.equal(squad.currentMorale, 92, 'один погибший боец: ровно −8, без повторного события');

// Повторное применение фазы/события и повторный handleFighterDeath не меняют результат.
assert.equal(vm.runInContext('onlineApplyPhosphorusBurnEvents(battle, [event], mySquads, 2)', ctx), false);
vm.runInContext('applyPhosphorusBurnDamage(); handleFighterDeath(appData.squads[0]);', ctx);
assert.equal(squad.fighters[0].hp, 0);
assert.equal(squad.pendingCombatLosses, 1);
assert.equal(squad.currentMorale, 92);

// Порядок сети может быть обратным: фаза уже перешла, а событие пришло
// позже. dueTurn берётся из event.turn, поэтому урон не откладывается на ход.
const lateSquad = {
  name: 'Поздняя цель', faction: 'BeVe', fighters: [{name: 'Б1', hp: 3, maxHp: 3}],
  currentMorale: 100, baseMorale: 100, tacticalMoraleMax: 100
};
const lateBattle = {id: 2, currentTurn: 2, onlinePhosphorusBurnSeen: {}};
const lateEvent = {id: 'p1:2:1', squad: lateSquad.name, fighter: 0, name: 'Б1', turn: 1};
ctx.appData.squads = [lateSquad];
ctx.appData.map.enemySquads = [];
ctx.battle = lateBattle;
ctx.mySquads = [lateSquad];
ctx.event = lateEvent;
ctx.currentTurn = 2;
assert.equal(vm.runInContext('onlineApplyPhosphorusBurnEvents(battle, [event], mySquads, 2)', ctx), true);
assert.equal(lateSquad.fighters[0].phosphorusBurn.dueTurn, 2);
vm.runInContext('applyPhosphorusBurnDamage()', ctx);
assert.equal(lateSquad.fighters[0].hp, 2, 'опоздавшее событие применяется ровно один раз');
assert.equal(lateSquad.fighters[0].phosphorusBurn, undefined);
assert.equal(vm.runInContext('onlineApplyPhosphorusBurnEvents(battle, [event], mySquads, 2)', ctx), false);
vm.runInContext('applyPhosphorusBurnDamage()', ctx);
assert.equal(lateSquad.fighters[0].hp, 2, 'повторный снапшот не добавляет второй урон');

console.log('v13.282 phosphorus event/morale sequence: PASS');
