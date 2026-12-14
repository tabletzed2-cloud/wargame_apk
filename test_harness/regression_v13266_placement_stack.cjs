'use strict';
// ⚡ v13.264 (п.6): в тактическом размещении — не более 3 отрядов на гексе.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { ROOT, sliceFunction } = require('./extract');

const rules = fs.readFileSync(path.join(ROOT, 'js/tactical_rules.js'), 'utf8');
const placement = fs.readFileSync(path.join(ROOT, 'js/placement.js'), 'utf8');

const ctx = vm.createContext({
  console,
  appData: {
    currentBattleId: 'b6',
    campaign: { currentTurn: 7, opUnits: [], enemyOpUnits: [], activeBattles: [] },
    squads: [{ name: 'A', fighters: [{ hp: 1 }] }, { name: 'B', fighters: [{ hp: 1 }] },
      { name: 'C', fighters: [{ hp: 1 }] }, { name: 'D', fighters: [{ hp: 1 }] }],
    map: { grid: {} }
  },
  TACTICAL_MAP_SIZE: 20, PLACEMENT_STRIP_DEPTH: 2,
  isNightTime: () => false, tacticalIlluminationActive: () => false,
  PLACEMENT_DIRS: ['E', 'SE', 'SW', 'W', 'NW', 'NE'],
  PLACEMENT_DIR_LABELS: { E: 'восток', W: 'запад', NW: 'с-з', NE: 'с-в', SW: 'ю-з', SE: 'ю-в' },
  placementMapSize: () => 20, placementBicycleBlitzEligible: () => false,
  opDirectionBetween: (c, r, x, y) => (x < c ? 'W' : x > c ? 'E' : y < r ? 'NW' : 'SE'),
  tacticalHasLineOfSight: () => true, tacticalSmokeBlocksSight: () => false,
  vehicleFacingDir: () => 'e', vehicleFamilyFor: () => null,
  getFactionCrewWeapons: () => [], vehicleWeaponSectorSpec: () => null,
  hexGridDistance: () => 1, tacticalSquadHexPosition: s => s.pos || null,
  isStaticOpUnit: u => u.type === 'dots', isArmoredUnit: () => false,
  isBicycleTacticalSquad: () => false
});
vm.runInContext(rules, ctx);
const load = names => names.forEach(name => vm.runInContext(sliceFunction(placement, name), ctx));
const run = code => vm.runInContext(code, ctx);
load(['placementHexStackFull', 'placementBattleGrid', 'getBattleRecordById', 'getCurrentBattleRecord',
  'placementZoneKeys', 'placementSideAllowed', 'placementCheckPlace']);

// Бой в фазе размещения; зона атакующего игрока — полоса у западного края (entryDir W).
run(`appData.campaign.activeBattles = [{id:'b6', hexKey:'8,8', tacticalMap:{}, placement:{phase:'placing', attackerSide:'player', entryDir:'W', battleMode:'normal'}}];
     appData.map.grid = {
       '0,10': {type:'grass', squadIds:[0,1]},                 // 2 отряда — можно
       '0,11': {type:'grass', squadIds:[0,1,2]},               // 3 отряда — лимит
       '0,12': {type:'grass', squadIds:[0,1,2]},               // полный, но тут же стоит переставляемый [0]
       '8,8' : {type:'grass', squadIds:[0,1,2], enemySquadIds:[0,1,2]}
     };`);

// 1) 2 отряда на гексе → разрешено (зона ОК).
assert.equal(run("placementCheckPlace('player','0,10',false,appData.squads[3])"), null, '2 отряда — можно ставить');
// 2) 3 отряда → отказ с лимитом.
const deny = run("placementCheckPlace('player','0,11',false,appData.squads[3])");
assert.ok(deny && /3 отряда/.test(deny), '3 отряда — отказ, получил: ' + deny);
// 3) Перестановка отряда, УЖЕ стоящего на полном гексе (self не считается) — можно.
assert.equal(run("placementCheckPlace('player','0,12',true,appData.squads[0])"), null, 'перестановка на полный «свой» гекс не нарушение');
// 4) Чужая сторона: у врага на гексе 3 отряда → отказ и для врага.
const denyE = run("placementCheckPlace('enemy','8,8',false,appData.map.enemySquads && appData.map.enemySquads[0])");
// appData.map.enemySquads отсутствует → self=-1; enemySquadIds [0,1,2] → лимит
assert.ok(denyE && (/3 отряда/.test(denyE) || /лимит/.test(denyE)), 'врагу тоже лимит, получил: ' + denyE);
// 5) Хелпер: ровно 3 — full, 2 — нет; self исключается.
run("ctxCell = {squadIds:[0,1,2]}; ctxCell2 = {squadIds:[0,1,2]}; ctxCell3 = {enemySquadIds:[5,6,7]};");
assert.equal(run('placementHexStackFull(ctxCell,"player",-1)'), true);
assert.equal(run('placementHexStackFull(ctxCell,"player",2)'), false, 'свой индекс исключён');
assert.equal(run('placementHexStackFull({squadIds:[0,1]},"player",-1)'), false);
assert.equal(run('placementHexStackFull(ctxCell3,"enemy",-1)'), true);
assert.equal(run('placementHexStackFull(null,"player",-1)'), false);

console.log('regression v13.264 placement stack cap (п.6): OK (5 проверок)');
