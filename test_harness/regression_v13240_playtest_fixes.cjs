'use strict';
// v13.240: недочёты одиночного боя из плейтеста —
//  • кнопка манёвра техники в основной панели действий (не в свёрнутом блоке);
//  • нажатие по занятому гексу при расстановке ставит выбранный отряд туда же;
//  • ПТО / орудие расчёта / ДОТ — прямая наводка не сквозь лес (миномёт — навесом);
//  • днём соседний гекс на виду — обнаружение без броска; днём на виду до 3 гексов +1;
//  • стрелявший отряд выдаёт себя: противник виден в тумане войны до конца фазы игрока.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, ROOT, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ACTIONS = read('js/map_actions.js');
const PLACEMENT = read('js/placement.js');
const PLAYTEST = read('js/playtest_rules.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const run = (ctx, names, source) => { vm.createContext(ctx); names.forEach(n => vm.runInContext(sliceFunction(source, n), ctx)); return ctx; };

ok('манёвр: кнопка в основной сетке, причина на кнопке, без дубля в «Дополнительных действиях»', () => {
  const ctx = run({setTacticalVehicleManeuvering() {}, armorManeuverPenaltyText: () => '−3', armorDriverDown: () => false},
    ['mapVehicleManeuverButton'], ACTIONS);
  const btn = (squad, state) => vm.runInContext(`mapVehicleManeuverButton(${JSON.stringify(squad)}, 2, ${JSON.stringify(state)})`, ctx);
  const tank = {name: 'Танк', armor: {front: 20}};
  const ready = btn(tank, {ap: 8, pos: {key: '1,1'}});
  assert.match(ready, /class="map-maneuver-btn"/);
  assert.match(ready, /selectSquad\(2\);setTacticalVehicleManeuvering\(true\)/);
  assert.match(ready, /↪️ Маневрирование \(ход ×1,5, орудия врага −3\)/);
  assert.doesNotMatch(ready, /disabled/);
  assert.match(btn(Object.assign({tacticalManeuveringThisPhase: true, movedThisTurn: true}, tank), {ap: 2, pos: {}}), /ВКЛ.*выключить/);
  assert.match(btn(Object.assign({movedThisTurn: true}, tank), {ap: 6, pos: {}}), /disabled.*только до начала движения/);
  assert.match(btn(tank, {ap: 0, pos: {}}), /disabled.*ОД хода закончились/);
  assert.match(btn(tank, {ap: 8, pos: {}, phaseLocked: true}), /фаза противника/);
  assert.equal(btn({name: 'ДОТ №1', armor: {front: 50}}, {ap: 8, pos: {}}), '', 'у ДОТа манёвра нет');
  assert.equal(btn({name: 'Отделение'}, {ap: 8, pos: {}}), '', 'у пехоты манёвра нет');
  assert.match(ACTIONS, /if \(squad\.armor\) html \+= mapVehicleManeuverButton\(squad, idx, \{ ap, routed, pos, phaseLocked, meleeEngaged \}\);/);
  assert.match(ACTIONS, /'маневрирование'\n\];/, 'копия из вкладки «Бой» в свёрнутый блок не попадает');
});

ok('расстановка: укладка в занятый гекс — только из лотка (итерация 18, оп.п.7)', () => {
  // Простой тап по занятому гексу больше не кладёт отряд: он выбирает стоящего,
  // а стопка кладётся только после выбора значка в лотке (placementArmed).
  const ctx = {appData: {squads: [{}, {}, {}], map: {mode: 'place', placementSquadIdx: 1, enemySquads: [{}, {}]}}};
  run(ctx, ['placementPendingSelection'], PLACEMENT);
  const pend = (idx, enemy) => JSON.parse(JSON.stringify(vm.runInContext(`placementPendingSelection(${idx}, ${enemy})`, ctx)));
  assert.equal(pend(0, false), null, 'без взведённой укладки тап не кладёт отряд');
  ctx.appData.map.placementArmed = true;
  assert.deepEqual(pend(0, false), {side: 'player', idx: 1}, 'в гексе стоит другой свой отряд');
  assert.deepEqual(pend(0, true), {side: 'player', idx: 1}, 'в гексе стоит отряд противника');
  assert.equal(pend(1, false), null, 'нажали на сам выбранный отряд — это перетаскивание');
  ctx.appData.map.mode = 'placeEnemy'; ctx.appData.map.placementEnemyIdx = 1;
  assert.deepEqual(pend(0, true), {side: 'enemy', idx: 1});
  assert.equal(pend(1, true), null);
  ctx.appData.map.placementArmed = false;
  assert.equal(pend(0, true), null, 'укладка снята — снова только выбор');
  ctx.appData.map.mode = 'view';
  assert.equal(pend(0, false), null, 'вне расстановки — прежнее поведение');
  assert.match(PLACEMENT, /if \(!d\.moved && d\.pendingPlace && d\.key\) \{\n\s+\/\/ Отложенный click[^\n]*\n\s+window\.__battlePlacementSuppressUntil = Date\.now\(\) \+ 450;\n\s+(?:window\.__battlePlacementSuppressClick = [^\n]*\n\s+)?placementApplyPendingTap\(d\.pendingPlace, d\.key\);/,
    'отложенный клик карты не ставит в тот же гекс следующий отряд');
});

ok('ПТО и орудия: лес на линии огня закрывает прямую наводку; миномёт стреляет навесом', () => {
  let sight = true;
  const lib = [{name: '47-мм ПТО', type: 'at_gun'}, {name: '81-мм миномёт', type: 'mortar'}, {name: 'ДП', type: 'mg'}];
  const ctx = run({getFactionCrewWeapons: () => lib, tacticalHasLineOfSight: () => sight}, ['mapActionSightFn', 'mapActionLosBlockText', 'mapActionLosCheck', 'mapActionDirectGunLineBlocked'], ACTIONS); // ⚡ v13.319: LOS-причина отказа
  const check = (crew, def) => vm.runInContext(`mapActionDirectGunLineBlocked({crewInstances:${JSON.stringify(crew)}}, {col:1,row:1}, {col:6,row:1}, '${def}', null)`, ctx);
  const pto = [{weaponName: '47-мм ПТО', active: true}], mortar = [{weaponName: '81-мм миномёт', active: true}];
  sight = false;
  assert.equal(check(pto, 'vehicle'), 'нет линии огня: лес или высота между орудием и целью');
  assert.equal(check(pto, 'ordnance'), 'нет линии огня: лес или высота между орудием и целью');
  assert.equal(check(mortar, 'ordnance'), '', 'миномёт — навесом');
  assert.equal(check(pto, 'smallArms'), '', 'стрелковое — прежнее правило леса (2 гекса)');
  sight = true;
  assert.equal(check(pto, 'vehicle'), '');
  assert.match(ACTIONS, /if \(shooterSquad && !\(shooterSquad\.armor \|\| shooterSquad\.isVehicle\) && \['ordnance','vehicle'\]\.includes\(def\.id\)\) \{\n\s+const blocked = mapActionDirectGunLineBlocked/);
  assert.match(HTML, /mapActionCurrentGunLineRefusal\('vehicle'\)/, 'проверка и внутри attackVehicle');
  assert.match(HTML, /mapActionCurrentGunLineRefusal\('ordnance'\)/, 'и внутри attackOrdnance');
});

ok('обнаружение: днём соседний гекс на виду — без броска; ночью и вне видимости — нет; днём до 3 гексов +1', () => {
  const g = {'1,1': {}, '2,1': {}, '4,1': {}};
  const pos = s => ({key: s.hexPos.join(','), col: s.hexPos[0], row: s.hexPos[1]});
  const foe = {name: 'враг', hexPos: [2, 1], fighters: [{hp: 1}]}, me = {name: 'свой', hexPos: [1, 1], fighters: [{hp: 1}]};
  let night = false, visible = true;
  const ctx = run({appData: {squads: [me], map: {grid: g, enemySquads: [foe]}, modifiers: []},
    isNightTime: () => night, tacticalIlluminationActive: () => false, currentTurn: 1,
    tacticalSquadHexPosition: pos, getBattleSquadHex: (grid, i, enemy) => pos(enemy ? foe : me),
    hexGridDistance: (a, b, c, d) => Math.abs(a - c) + Math.abs(b - d), tacticalObserverCanSeeHex: () => visible},
  ['tacticalDaylightNow', 'tacticalDaylightCloseContact'], HTML);
  const contact = () => vm.runInContext('tacticalDaylightCloseContact(appData.map.enemySquads[0])', ctx);
  assert.equal(contact() && contact().name, 'свой');
  night = true; assert.equal(contact(), null, 'ночью — бросок, как раньше'); night = false;
  visible = false; assert.equal(contact(), null, 'без линии видимости (дым, высота) — нет'); visible = true;
  foe.hexPos = [4, 1]; assert.equal(contact(), null, 'через гекс — нет'); foe.hexPos = [2, 1];
  foe.camouflaged = true; assert.equal(contact(), null, 'маскировка не снимается'); delete foe.camouflaged;
  assert.match(HTML, /const dayContact = typeof tacticalDaylightCloseContact === 'function' \? tacticalDaylightCloseContact\(squad\) : null;/);
  assert.match(HTML, /else if \(\(!nightActive \|\| flareUp\) && proximity && proximity\.losDist !== null && proximity\.losDist <= 3\) mod \+= 1;/);
  assert.match(PLAYTEST, /const revealed=distance===0 \|\| \(distance===1 \? \(daylight \|\| Math\.random\(\)<0\.99\) :/);
});

ok('выстрел выдаёт стрелка: противник виден в тумане до конца следующей фазы игрока, рамка красная', () => {
  const g = {'9,9': {enemySquadIds: [0]}, '1,1': {squadIds: [0]}};
  const shooter = {name: 'ПТО врага', hexPos: [9, 9], detected: false, hidden: true}, mine = {name: 'мой', hexPos: [1, 1]};
  const logs = [];
  const ctx = {appData: {squads: [mine], map: {grid: g, enemySquads: [shooter], reconRevealedHexes: [{key: '3,3', expiresTurn: 5}]}},
    currentTurn: 5, log: m => logs.push(m), console,
    getBattleSquadHex: (grid, i, enemy) => enemy ? {key: '9,9', col: 9, row: 9} : {key: '1,1', col: 1, row: 1},
    window: {tacticalEnemyHexVisibleNow: () => false}};
  run(ctx, ['mapActionShotFingerprint', 'tacticalRevealShooterByFire'], ACTIONS);
  assert.equal(vm.runInContext('tacticalRevealShooterByFire(appData.map.enemySquads[0])', ctx), true);
  assert.equal(shooter.detected, true); assert.equal(shooter.hidden, false);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.appData.map.reconRevealedHexes)), [{key: '3,3', expiresTurn: 5}, {key: '9,9', expiresTurn: 6, byFire: true}]);
  assert.match(logs.join('\n'), /💥 Вспышки выстрелов выдали «ПТО врага» \(гекс 9,9\)/);
  vm.runInContext('tacticalRevealShooterByFire(appData.map.enemySquads[0])', ctx);
  assert.equal(ctx.appData.map.reconRevealedHexes.filter(x => x.byFire).length, 1, 'без дублей');
  // Свой стрелок — сразу обнаружен для ИИ, гекс не «подсвечивается».
  mine.detected = false;
  vm.runInContext('tacticalRevealShooterByFire(appData.squads[0])', ctx);
  assert.equal(mine.detected, true);
  assert.equal(ctx.appData.map.reconRevealedHexes.length, 2);
  const fp = s => vm.runInContext(`mapActionShotFingerprint(${JSON.stringify(s)})`, ctx);
  assert.notEqual(fp({ammoSmall: 10}), fp({ammoSmall: 9}), 'расход патронов = выстрел');
  // ⚡ v13.298 (п.4): перед fingerprint вставлено взведение blockUndo для снимка
  //    отмены (стрельбу отменять нельзя) — структура fingerprint→resolve та же.
  assert.match(ACTIONS, /function mapRunAttack\(type, extra\) \{[\s\S]*?__tacticalUndoBlockArmed = true;[\s\S]*?const shooter = [^\n]+\n\s+const before = mapActionShotFingerprint\(shooter\);\n\s+try \{ return mapRunAttackResolve\(type, extra\); \}/);
  assert.match(HTML, /const byFire = revealItems\.every\(item => item\.byFire\);/);
});

console.log(`regression v13.240 playtest fixes: ${passed}/5 passed`);
