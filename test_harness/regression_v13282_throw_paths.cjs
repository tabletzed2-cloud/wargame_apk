'use strict';
// v13.282: пехотный бросок и два vehicle-пути не должны смешиваться.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, sliceFunction} = require('./extract');
const ROOT = path.resolve(__dirname, '..');
const mapActions = fs.readFileSync(path.join(ROOT, 'js/map_actions.js'), 'utf8');

assert.match(HTML, /reportAttackOutcome\('molotovBottles'/);
assert.match(HTML, /reportAttackOutcome\('molotovCrew'/);
assert.match(mapActions, /case 'molotovThrow': return throwMolotovAtVehicle\(\);/);
// ⚡ v13.303 (п.3): бутылка по технике — только соседний гекс (было до 2).
assert.match(mapActions, /id: 'molotovThrow',[\s\S]{0,180}targets: 'vehicle', maxDist: 1/);
// ⚡ v13.303 (п.3): vehicle-бросок проверяет реальную дистанцию ≤1.
assert.match(HTML, /function throwMolotovAtVehicle\(\)[\s\S]{0,1200}tacticalThrowDistanceOk\(1\)/);
assert.match(mapActions, /case 'molotovBottles': \{/);
assert.doesNotMatch(mapActions, /case 'molotovThrow': \{/);

function vehicleContext() {
  const calls = [];
  const shooter = {
    name: 'Пехота', armor: null, effects: {molotov: true}, molotovBottles: 3,
    fighters: [{name: 'Б1', hp: 3}], actionsThisTurn: {}
  };
  const vehicle = {name: 'Танк', armor: {side: 10}, fighters: [{name: 'Экипаж', hp: 3}]};
  const ctx = {
    console, calls, currentSquad: shooter, currentSquadIndex: 0,
    appData: {squads: [shooter], map: {grid: {}, enemySquads: [vehicle], attackTargetEnemyIdx: 0}},
    tacticalActionAllowed: () => true,
    log: message => calls.push(['log', String(message)]),
    molotovBottlesStock: () => 3,
    spendAP: (index, cost) => { calls.push(['ap', cost]); return true; },
    getActionCost: () => 1,
    // ⚡ v13.303 (п.3): успешный vehicle-бросок — цель в соседнем гексе (1).
    getTacticalTargetDistance: () => 1,
    tacticalSquadsDistance: () => 1,
    getScopedActiveModifiersForSquad: () => [],
    tacticalMoraleIsSuppressed: () => false,
    rollD10: () => 10,
    INCENDIARY_HIT_THRESHOLD: 5,
    INCENDIARY_FIRE_THRESHOLD: 7,
    INCENDIARY_BLIND_THRESHOLD: 5,
    reportAttackOutcome: (kind, data) => calls.push(['outcome', kind, data]),
    saveData() {}, updateUI() {}
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalVehicleThrowTarget'), ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalThrowDistanceOk'), ctx); // ⚡ v13.303 (п.3)
  vm.runInContext(sliceFunction(HTML, 'throwMolotovAtVehicle'), ctx);
  return {ctx, shooter, calls};
}

{
  const {ctx, shooter, calls} = vehicleContext();
  vm.runInContext('throwMolotovAtVehicle()', ctx);
  assert.equal(shooter.molotovBottles, 2, 'vehicle-бросок тратит только один bottle');
  assert.equal(calls.filter(c => c[0] === 'ap').length, 1);
  const outcome = calls.find(c => c[0] === 'outcome');
  assert(outcome, 'vehicle-бросок вызвал reportAttackOutcome');
  assert.equal(outcome[1], 'molotovCrew', 'vehicle-бросок не использует пехотный outcome');
  assert.equal(outcome[2].source, 'molotov');
  assert.equal(outcome[2].fires, 1);
}

{
  const {ctx, shooter, calls} = vehicleContext();
  shooter.crewInstances = [{
    uniqueKey: 'crew-1', weaponName: 'Бутылкомёт', active: true, status: 'ready',
    deployed: true, fighterIndices: [0]
  }];
  shooter.ammoOrdnance = 5;
  ctx.getFactionCrewWeapons = () => [{
    name: 'Бутылкомёт', isMolotov: true, shotRule: 'fixed_per_crew', crewSize: 2,
    shotsFull: 1, shotsReduced2: 1, shotsReduced1: 1, effectiveRange: 3
  }];
  ctx.spendTacticalAmmo = (squad, field, count) => { squad[field] -= count; calls.push(['ammo', field, count]); };
  ctx.tacticalDistancePenalty = () => 0;
  ctx.tacticalBreakCamouflage = () => {};
  vm.runInContext(sliceFunction(HTML, 'tacticalIncendiaryTargetRange'), ctx);
  vm.runInContext(sliceFunction(HTML, 'attackMolotovCrew'), ctx);
  vm.runInContext('attackMolotovCrew()', ctx);
  assert.equal(shooter.ammoOrdnance, 4, 'расчёт тратит ordnance, а не пехотный stock');
  assert.equal(shooter.molotovBottles, 3, 'attackMolotovCrew не трогает бутылки пехоты');
  const outcome = calls.find(c => c[0] === 'outcome');
  assert(outcome, 'attackMolotovCrew вызвал reportAttackOutcome');
  assert.equal(outcome[1], 'molotovCrew');
  assert.equal(outcome[2].fires, 1);
}

// Без цели и за дистанцией 1 vehicle-бросок не тратит ресурсы.
{
  const {ctx, shooter, calls} = vehicleContext();
  ctx.appData.map.attackTargetEnemyIdx = null;
  vm.runInContext('throwMolotovAtVehicle()', ctx);
  assert.equal(shooter.molotovBottles, 3, 'vehicle-бросок без цели не списал бутылки');
  assert.equal(calls.filter(c => c[0] === 'ap' || c[0] === 'outcome').length, 0, 'vehicle-бросок без цели потратил ОД или применил урон');
}
{
  const {ctx, shooter, calls} = vehicleContext();
  ctx.appData.map.attackTargetEnemyIdx = null;
  vm.runInContext(sliceFunction(HTML, 'tacticalIncendiaryTargetRange'), ctx);
  vm.runInContext(sliceFunction(HTML, 'attackMolotovCrew'), ctx);
  vm.runInContext('attackMolotovCrew()', ctx);
  assert.equal(shooter.molotovBottles, 3, 'бутылкомёт без цели не тронул пехотный stock');
  assert.equal(calls.filter(c => c[0] === 'ap' || c[0] === 'outcome').length, 0, 'бутылкомёт без цели потратил ресурсы');
}
{
  const {ctx, shooter, calls} = vehicleContext();
  ctx.getTacticalTargetDistance = distance => {
    assert.equal(distance, 1, 'vehicle-бросок должен проверять дистанцию 1 (⚡ v13.303 п.3)');
    return 2;
  };
  vm.runInContext('throwMolotovAtVehicle()', ctx);
  assert.equal(shooter.molotovBottles, 3, 'vehicle-бросок за дистанцией 1 не списал бутылки');
  assert.equal(calls.filter(c => c[0] === 'ap' || c[0] === 'outcome').length, 0, 'vehicle-бросок за дистанцией 1 потратил ресурсы');
}

// Обычные гранаты используют тот же guard без выбранной пехотной цели.
{
  const calls = [];
  const shooter = {name: 'Пехота', armor: null, grenades: 5, fighters: [{name: 'Б1', hp: 3}]};
  const ctx = {
    console, currentSquad: shooter, currentSquadIndex: 0,
    appData: {squads: [shooter], map: {enemySquads: [], attackTargetEnemyIdx: null}},
    tacticalActionAllowed: () => true,
    getTacticalTargetDistance: () => 1,
    spendAP: () => { calls.push('ap'); return true; },
    log() {}
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalInfantryThrowTarget'), ctx);
  vm.runInContext(sliceFunction(HTML, 'throwGrenades'), ctx);
  vm.runInContext('throwGrenades()', ctx);
  assert.equal(shooter.grenades, 5, 'обычные гранаты без цели не списаны');
  assert.equal(calls.length, 0, 'обычные гранаты без цели потратили ОД');
}

// Все пехотные броски отказывают без цели и за дистанцией 1 до spendAP.
{
  const calls = [];
  const shooter = {name: 'Пехота', armor: null, grenades: 5, molotovBottles: 3, phosphorusGrenades: 4, fighters: [{name: 'Б1', hp: 3}]};
  const target = {name: 'Пехота цели', fighters: [{name: 'Ц1', hp: 3}]};
  let distance = 1;
  const ctx = {
    console, currentSquad: shooter, currentSquadIndex: 0,
    appData: {squads: [shooter], map: {grid: {}, enemySquads: [target], attackTargetEnemyIdx: null}},
    tacticalActionAllowed: () => true, tacticalSquadIsPlayerSide: () => true,
    getTacticalTargetDistance: () => distance,
    getActionCost: () => 1,
    spendAP: () => { calls.push('ap'); return true; },
    log() {}
  };
  vm.createContext(ctx);
  for (const name of ['tacticalInfantryThrowTarget', 'tacticalThrowDistanceOk', 'throwGrenades', 'throwMolotovBottles', 'throwPhosphorusGrenades']) {
    vm.runInContext(sliceFunction(HTML, name), ctx);
  }
  for (const fn of ['throwGrenades', 'throwMolotovBottles', 'throwPhosphorusGrenades']) {
    ctx.appData.map.attackTargetEnemyIdx = null;
    vm.runInContext(fn + '()', ctx);
    ctx.appData.map.attackTargetEnemyIdx = 0;
    distance = 2;
    vm.runInContext(fn + '()', ctx);
    distance = 1;
  }
  assert.equal(shooter.grenades, 5);
  assert.equal(shooter.molotovBottles, 3);
  assert.equal(shooter.phosphorusGrenades, 4);
  assert.equal(target.fighters[0].hp, 3);
  assert.equal(calls.filter(call => call === 'ap').length, 0, 'пехотный отказ потратил ОД');
}

// Mixed-hex area damage: техника и закрытый ДОТ исключены у обоих
// пехотных outcome-putей; после подрыва двери ДОТ снова получает урон.
function areaContext() {
  const shooter = {name: 'Пехота', fighters: [{name: 'Б1', hp: 3}]};
  const vehicle = {name: 'Техника', armor: {side: 10}, fighters: [{name: 'Экипаж', hp: 3}]};
  const closedDot = {name: 'ДОТ закрытый', fighters: [{name: 'Д1', hp: 3}], dotDoorDestroyed: false};
  const openDot = {name: 'ДОТ открытый', fighters: [{name: 'Д2', hp: 3}], dotDoorDestroyed: true};
  const infantry = {name: 'Пехота цели', fighters: [{name: 'Ц1', hp: 3}]};
  const occupants = [vehicle, closedDot, openDot, infantry];
  const ctx = {
    console, currentSquad: shooter, currentSquadIndex: 0,
    appData: {squads: [shooter], map: {grid: {}, enemySquads: occupants, attackTargetEnemyIdx: 0}},
    occupants, log() {}, mapActionInfo() {}, mapActionDefById: kind => ({label: kind}),
    getBattleSquadHex: () => ({key: '1,1'}), tacticalSelectedTargetHexKey: () => '1,1',
    tacticalSmokeBlocksSight: () => false, tacticalMaybeAutoRetreat: () => false,
    tacticalIsDotSquad: squad => /ДОТ/.test(String(squad.name || '')),
    applyDamagePointsToEnemy(enemy, points, res) {
      const living = enemy.fighters.filter(f => f.hp > 0);
      const applied = Math.min(points, living.length);
      for (let i = 0; i < applied; i++) living[i].hp--;
      res.damage += applied;
    }
  };
  vm.createContext(ctx);
  for (const name of ['mapActionSideOfSquad', 'mapActionEnemyAlive', 'mapActionEnemyIsVehicle', 'mapActionEnemyIsDot',
    'mapActionInfantryAreaTargetEligible', 'mapActionTacticalSide', 'mapActionApplyAreaDamage', 'reportAttackOutcome']) {
    vm.runInContext(sliceFunction(mapActions, name), ctx);
  }
  ctx.mapActionAreaOccupantsAtTarget = () => occupants;
  return {ctx, occupants, vehicle, closedDot, openDot, infantry};
}
for (const kind of ['grenades', 'molotovBottles', 'phosphorus']) {
  const {ctx, vehicle, closedDot, openDot, infantry} = areaContext();
  const outcomeKind = kind === 'phosphorus' ? 'grenades' : kind;
  const extra = kind === 'phosphorus' ? ", phosphorusBurn: true, source: 'phosphorus'" : '';
  const result = vm.runInContext(`reportAttackOutcome('${outcomeKind}', {hits: 1, damage: 4, areaFire: true${extra}})`, ctx);
  assert.equal(vehicle.fighters[0].hp, 3, kind + ': area-урон задел технику');
  assert.equal(closedDot.fighters[0].hp, 3, kind + ': area-урон задел ДОТ с целой дверью');
  assert(openDot.fighters[0].hp < 3, kind + ': ДОТ с подорванной дверью не получил обычный урон гранат');
  assert(infantry.fighters[0].hp < 3, kind + ': пехота в гексе не получила урон');
  assert(!result.affectedSquads.includes(vehicle) && !result.affectedSquads.includes(closedDot), kind + ': исключенные цели попали в affectedSquads');
}

console.log('v13.282 infantry/vehicle throw paths: PASS');
