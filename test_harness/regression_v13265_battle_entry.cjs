'use strict';
// ⚡ v13.264 (п.5): классификация входа в бой при «встречном» контакте.
//   Гекс удерживался стационарным отрядом, а в этот ход вошли ОБА пришедших —
//   раньше это считалось встречным боем (или fallback «атакует игрок») и оба
//   своих взвода оказывались атакующими. Правильно: атакует вошедшая сторона,
//   обороняющийся занимает свою зону; встречный бой — только на пустом гексе.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { ROOT } = require('./extract');

const rules = fs.readFileSync(path.join(ROOT, 'js/tactical_rules.js'), 'utf8');
const placement = fs.readFileSync(path.join(ROOT, 'js/placement.js'), 'utf8');

const ctx = vm.createContext({
  console,
  appData: { campaign: { currentTurn: 7, opUnits: [], enemyOpUnits: [] }, squads: [], map: { grid: {} } },
  TACTICAL_MAP_SIZE: 20, PLACEMENT_STRIP_DEPTH: 2,
  isNightTime: () => false, tacticalIlluminationActive: () => false,
  PLACEMENT_DIRS: ['E', 'SE', 'SW', 'W', 'NW', 'NE'],
  placementMapSize: () => 20, placementBicycleBlitzEligible: () => false,
  opDirectionBetween: (c, r, x, y) => (x < c ? 'W' : x > c ? 'E' : y < r ? 'NW' : 'SE'),
  tacticalHasLineOfSight: () => true, tacticalSmokeBlocksSight: () => false,
  vehicleFacingDir: s => s.facing || 'e', vehicleFamilyFor: () => null,
  getFactionCrewWeapons: () => [], vehicleWeaponSectorSpec: () => null,
  hexGridDistance: () => 1, tacticalSquadHexPosition: s => s.pos || null,
  isStaticOpUnit: u => u.type === 'dots', isArmoredUnit: () => false
});
vm.runInContext(rules, ctx);
const load = (source, names) => names.forEach(name => vm.runInContext(require('./extract').sliceFunction(source, name), ctx));
const run = code => vm.runInContext(code, ctx);
const plain = x => JSON.parse(JSON.stringify(x));
load(placement, ['resolveBattleEntry', 'initBattlePlacement', 'placementSideAllowed']);

// Стационарный защитник + вражеский атакующий + наше подкрепление (п.5).
run(`var def5 = {name:'D', col:4, row:4, opLastMoveTurn:6};
     var en5 = {name:'E', col:4, row:4, prevCol:5, prevRow:4, opLastMoveTurn:7};
     var reinf5 = {name:'R', col:4, row:4, prevCol:3, prevRow:4, opLastMoveTurn:7};`);
const e1 = plain(run('resolveBattleEntry([def5, reinf5],[en5], "4,4", {})'));
assert.equal(e1.attackerSide, 'enemy', 'защитник + подкрепление → атакует враг');
assert.equal(e1.source, 'move', 'не встречный бой');
assert.equal(e1.entryDir, 'E', 'вход врага — с его стороны (восток)');
ctx.battle1 = run('({id:1, hexKey:"4,4", tacticalMap:{}, playerSquads:[]})');
ctx.entry1 = e1;
run('initBattlePlacement(battle1, entry1.attackerSide, entry1.entryDir, entry1.source, entry1)');
assert.equal(run('battle1.placement.attackerSide'), 'enemy', 'размещение: атакует враг');
assert.notEqual(run('battle1.placement.battleMode'), 'meeting', 'battleMode не встречный');

// Симметрично: стационарный ВРАГ + наш вход + вражеское подкрепление.
run(`var den5 = {name:'X', col:4, row:4, opLastMoveTurn:6};
     var pen5 = {name:'P', col:4, row:4, prevCol:3, prevRow:4, opLastMoveTurn:7};
     var een5 = {name:'Q', col:4, row:4, prevCol:5, prevRow:4, opLastMoveTurn:7};`);
const e2 = plain(run('resolveBattleEntry([pen5],[den5, een5], "4,4", {})'));
assert.equal(e2.attackerSide, 'player', 'стационарный враг → атакуем мы');
assert.equal(e2.source, 'move', 'симметрично: не встречный бой');
assert.equal(e2.entryDir, 'W', 'наш вход — с нашей стороны (запад)');

// Пустой гекс, оба вошли — по-прежнему встречный бой.
run(`var pm = {name:'P2', col:4, row:4, prevCol:3, prevRow:4, opLastMoveTurn:7};
     var em = {name:'E2', col:4, row:4, prevCol:5, prevRow:4, opLastMoveTurn:7};`);
const e3 = plain(run('resolveBattleEntry([pm],[em], "4,4", {})'));
assert.equal(e3.source, 'meeting', 'пустой гекс + оба вошли → встречный бой сохранён');
assert.equal(e3.attackerSide, 'player', 'встречный: атакующий задан встречным правилом');

// Встречный бой при стационарном НЕ срабатывает даже при совпадении хода.
const e4 = plain(run('resolveBattleEntry([def5, reinf5],[en5], "4,4", {entry:{attackerSide:"player",entryDir:"W"}})'));
assert.equal(e4.attackerSide, 'enemy', 'стационарный защитник главнее явного entry-подсказа');
assert.notEqual(e4.source, 'meeting', 'встречный бой не приоритетнее удержания гекса');

console.log('regression v13.264 battle entry (п.5): OK (4 сценария)');
