'use strict';
// v13.229: бронетехника — ОД только на ход, огонь без ОД по расчётам, режимы огня
// (стоя / с короткой остановки / с ходу), местность по типу машины, экипаж по ролям,
// утюжка окопов; ДОТ без ОД.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, HTML, sliceFunction, sliceConst} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
const ACTIONS = read('js/map_actions.js');
const PREVIEW = read('js/action_preview.js');
const TEMPLATES = read('js/templates.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }

const WEAPONS = [
  {name: '45-мм 53К танковая', type: 'tank_gun', crewSize: 2, shotsFull: 2, shotsReduced2: 1, shotsReduced1: 1},
  {name: '37-мм Bofors', type: 'at_gun', crewSize: 2},
  {name: 'Пулемёт Hotchkiss танковый', type: 'mg'},
  {name: 'Пулемёт Schwarzlose танковый', type: 'mg'}
];
function makeCtx(extra) {
  const ctx = Object.assign({
    console, currentTurn: 3, logs: [],
    appData: {squads: [], map: {grid: {}, enemySquads: []}},
    log(msg) { ctx.logs.push(String(msg)); },
    getFactionCrewWeapons: () => WEAPONS,
    vehicleFamilyFor: s => {
      const n = String(s && s.name || '');
      if (/Landsverk/.test(n)) return {id: 'landsverk'};
      if (/CL\/39/.test(n)) return {id: 'cl39'};
      if (/Llanero/.test(n)) return {id: 'llanero'};
      if (/Brugge/.test(n)) return {id: 'brugge'};
      return null;
    },
    getWeaponShotCount: (s, key) => (s.actionsThisTurn && s.actionsThisTurn.shotCounts && s.actionsThisTurn.shotCounts[key]) || 0,
    getWeaponMaxShots: w => w.type === 'mg' ? 2 : 1,
    tacticalBtrCanFire: s => !!s.hasPassenger
  }, extra || {});
  vm.createContext(ctx);
  vm.runInContext(ARMOR, ctx);
  return ctx;
}
const fighters = names => names.map(name => ({name, hp: 3, maxHp: 3}));
function cl39() {
  return {name: 'Легкий танк CL/39 №1', armor: {front: 40}, faction: 'A.I.R.F.',
    fighters: fighters(['Механик-водитель', 'Стрелок-радист', 'Заряжающий', 'Лейтенант']),
    crewInstances: [
      {weaponName: '45-мм 53К танковая', fighterIndices: [2, 3], active: true, uniqueKey: 'gun_0'},
      {weaponName: 'Пулемёт Hotchkiss танковый', sectorRole: 'coax', fighterIndices: [2, 3], active: true, uniqueKey: 'coax_1'},
      {weaponName: 'Пулемёт Hotchkiss танковый', sectorRole: 'bow', fighterIndices: [1], active: true, uniqueKey: 'bow_2'}
    ], ammoSmall: 40, ammoOrdnance: 40};
}

ok('ОД хода по типу машины: Landsverk 10 гексов дороги / 5 поля, CL/39 и БТР 9 / 6, САУ 7', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run("armorMobilityClass({name:'Бронеавтомобиль Landsverk 183 №1',armor:{}})"), 'wheeled');
  assert.equal(run("armorMobilityClass({name:'Легкий танк CL/39 №1',armor:{}})"), 'tracked');
  assert.equal(run("armorMobilityClass({name:'БТР Llanero №1',armor:{}})"), 'tracked');
  assert.equal(run("armorHullAP({name:'Бронеавтомобиль Landsverk 183 №1',armor:{}})"), 20);
  assert.equal(run("armorHullAP({name:'Легкий танк CL/39 №1',armor:{}})"), 18);
  assert.equal(run("armorHullAP({name:'БТР Llanero №2',armor:{}})"), 18);
  assert.equal(run("armorHullAP({name:'САУ Brugge №1',armor:{}})"), 14);
  // getMaxAP: машина — ОД хода, ДОТ — 0, пехота как раньше
  vm.runInContext(sliceFunction(HTML, 'getMaxAP'), ctx);
  ctx.tacticalTaalkwetieApPenalty = () => 0;
  assert.equal(run("getMaxAP({name:'Бронеавтомобиль Landsverk 183 №1',armor:{},fighters:[{},{},{},{},{}]})"), 20);
  // v13.231: у ДОТа 2 ОД наблюдения (бинокль, ракета); огонь по-прежнему без ОД.
  assert.equal(run("getMaxAP({name:'ДОТ Van Hees',fighters:[{},{}]})"), 4);
  assert.equal(run("getMaxAP({name:'Стрелки',fighters:[{}]})"), 6);
});

ok('местность: колёсные — без леса и окопов, поле вдвое дороже; гусеничные — лес на 1 гекс, окопы, поле ×1.5', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  const ba = "{name:'Бронеавтомобиль Landsverk 183 №1',armor:{}}";
  const tank = "{name:'Легкий танк CL/39 №1',armor:{}}";
  const cost = (sq, from, to) => run(`armorTerrainStepCost(${sq}, ${JSON.stringify(from)}, ${JSON.stringify(to)})`);
  assert.equal(cost(ba, {type: 'road'}, {type: 'road'}), 2);
  assert.equal(cost(ba, {type: 'road'}, {type: 'grass'}), 4);
  assert.equal(cost(ba, {type: 'grass'}, {type: 'forest'}), Infinity);
  assert.equal(cost(ba, {type: 'grass'}, {type: 'trenches'}), Infinity);
  assert.equal(cost(tank, {type: 'road'}, {type: 'road'}), 2);
  assert.equal(cost(tank, {type: 'road'}, {type: 'grass'}), 3);
  assert.equal(cost(tank, {type: 'grass'}, {type: 'trenches'}), 4);
  assert.equal(cost(tank, {type: 'grass'}, {type: 'forest'}), 6);
  assert.equal(cost(tank, {type: 'forest'}, {type: 'forest'}), Infinity, 'вглубь леса — только 1 гекс');
  assert.equal(cost(tank, {type: 'forest'}, {type: 'shelled_forest'}), Infinity);
  assert.equal(cost(tank, {type: 'grass', level: 0}, {type: 'grass', level: 1}), 5, 'подъём +1 ОД');
  // getMovementCost: выше уровня 1 — только с талреп-якорем; выбит водитель — стоит.
  const GM = sliceFunction(HTML, 'getMovementCost');
  assert.match(GM, /if \(toLevel > 1 && !hasWinch\) return Infinity;/);
  assert.match(GM, /armorDriverDown\(squad\)\) return Infinity;/);
  assert.match(GM, /armorTerrainStepCost\(squad, fromHex, toHex\)/);
});

ok('экипаж по ролям: выбит водитель — обездвижен; выбит радист — молчит курсовой; расчёт орудия 1 из 2 — выстрелов вдвое меньше', () => {
  const ctx = makeCtx();
  const t = cl39();
  ctx.t = t;
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run('tacticalCrewStationAlive(t, t.crewInstances[2])'), 1);
  t.fighters[1].hp = 0;
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[2]).ok'), false);
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[2]).reason'), 'расчёт выбит');
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[0]).ok'), true, 'орудие стреляет');
  t.fighters[0].hp = 0;
  assert.equal(run('armorSyncCrewLosses(t)'), true);
  assert.equal(t.isImmobilized, true);
  assert.equal(run('armorDriverDown(t)'), true);
  // половина расчёта орудия: 2 выстрела → 1 (shotsFull 2 / shotsReduced1 1)
  const AV = sliceFunction(HTML, 'attackVehicle');
  assert.match(AV, /alive >= \(cw\.crewSize \|\| 3\) \? \(cw\.shotsFull \|\| 3\) : alive >= 2 \? \(cw\.shotsReduced2 \|\| 2\) : \(cw\.shotsReduced1 \|\| 1\)/);
  t.fighters[2].hp = 0; t.fighters[3].hp = 0;
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[0]).ok'), false, 'оба выбиты — орудие молчит');
  assert.match(HTML, /armorSyncCrewLosses\(squad\)/, 'handleFighterDeath синхронизирует потери экипажа');
});

ok('башня: при неполном расчёте за фазу стреляет ЛИБО орудие, ЛИБО спаренный; курсовой независим', () => {
  const ctx = makeCtx();
  const t = cl39();
  // v13.233: при полном расчёте башни спаренный даёт ещё 1 очередь — здесь заряжающий выбит.
  t.fighters[2].hp = 0;
  ctx.t = t;
  const run = s => vm.runInContext(s, ctx);
  t.actionsThisTurn = {shotCounts: {gun_0: 1}};
  assert.match(run('tacticalCrewStationReady(t, t.crewInstances[1]).reason'), /стреляло орудие/);
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[2]).ok'), true);
  t.actionsThisTurn = {shotCounts: {coax_1: 1}};
  assert.match(run('tacticalCrewStationReady(t, t.crewInstances[0]).reason'), /спаренный пулемёт/);
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[1]).ok'), true, 'вторая очередь спаренного');
  t.actionsThisTurn = {shotCounts: {}};
  t.fighters[2].hp = 3;
  const summary = run('tacticalVehicleStationSummary(t).map(s => s.label + ":" + s.ready).join(",")');
  assert.equal(summary, 'Орудие:true,Спаренный:true,Курсовой:true');
  // все боевые пути проверяют общую башню
  for (const fn of ['attackSmallArms', 'attackOrdnance', 'attackVehicle']) assert.match(sliceFunction(HTML, fn), /tacticalTurretShareBlock/, fn);
});

ok('БТР: в экипаже только водитель; пулемёт стреляет лишь с десантом и без ОД', () => {
  const ctx = makeCtx();
  const btr = {name: 'БТР Llanero №1', armor: {front: 25}, fighters: fighters(['Механик-водитель']),
    crewInstances: [{weaponName: 'Пулемёт Hotchkiss танковый', sectorRole: 'bow', fighterIndices: [0], active: true, uniqueKey: 'mg_0'}], ammoSmall: 40};
  ctx.btr = btr;
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run('tacticalCrewStationReady(btr, btr.crewInstances[0]).reason'), 'нет десанта у пулемёта');
  btr.hasPassenger = true;
  assert.equal(run('tacticalCrewStationReady(btr, btr.crewInstances[0]).ok'), true);
  btr.fighters[0].hp = 0;
  assert.equal(run('tacticalCrewStationReady(btr, btr.crewInstances[0]).ok'), true, 'пулемёт у десанта, не у водителя');
  assert.equal(run('tacticalFreeStationFire(btr)'), true);
  assert.match(HTML, /armorIsBtr\(squad\) && weapons\.some\(w => w && w\.name === ci\.weaponName && w\.type === 'mg'\)\) return;/,
    'преемственность расчёта не передаёт пулемёт БТР');
});

ok('огонь без ОД: машина и ДОТ — getActionCost/attackPreviewCost 0, все attack* тратят 0', () => {
  const ctx = makeCtx();
  vm.runInContext(sliceFunction(HTML, 'getActionCost'), ctx);
  const run = s => vm.runInContext(s, ctx);
  ctx.t = cl39();
  assert.equal(run("getActionCost(t, 'shoot')"), 0);
  assert.equal(run("getActionCost({name:'ДОТ Van Hees',crewInstances:[]}, 'shoot')"), 0);
  assert.equal(run("getActionCost({name:'Стрелки',fighters:[{}]}, 'shoot')"), 2);
  assert.match(PREVIEW, /tacticalFreeStationFire\(squad\)\) return 0;/);
  assert.match(sliceFunction(HTML, 'attackSmallArms'), /spendAP\(currentSquadIndex, typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire\(currentSquad\) \? 0 : 2\)/);
  assert.match(sliceFunction(HTML, 'attackOrdnance'), /tacticalFreeStationFire\(currentSquad\)\) \? 0/);
  assert.match(sliceFunction(HTML, 'attackVehicle'), /tacticalFreeStationFire\(currentSquad\)\) \? 0/);
  assert.match(sliceFunction(HTML, 'fireDOTMG'), /spendAP\(currentSquadIndex, 0\)/);
  assert.doesNotMatch(ACTIONS, /mapAction\('dotmg', \$\{ciIdx\}\)" \$\{ap < 2/, 'амбразура не требует ОД');
});

ok('режим огня: стоя 0 (+1 наведение), короткая остановка −1, с ходу орудие −3 / башенный −2 / курсовой −3', () => {
  const ctx = makeCtx();
  const t = cl39();
  ctx.t = t;
  const run = s => vm.runInContext(s, ctx);
  const pen = i => run(`tacticalVehicleFirePenalty(t, armorWeaponFor(t, t.crewInstances[${i}]), t.crewInstances[${i}])`);
  assert.deepEqual([pen(0), pen(1), pen(2)], [0, 0, 0]);
  t.movedThisTurn = true;
  assert.deepEqual([pen(0), pen(1), pen(2)], [-3, -2, -3]);
  assert.equal(run('tacticalVehicleFireMode(t).label'), 'С ходу');
  t.vehicleAim = {hexKey: '3,3', fromKey: '1,1', bonus: 1, afterMove: true};
  assert.deepEqual([pen(0), pen(1), pen(2)], [-1, -1, -1]);
  assert.equal(run('tacticalVehicleFireMode(t).label'), 'С короткой остановки');
  // +1 наведения — только стоящей машине
  assert.match(read('js/tactical_rules.js'), /if\(squad\.movedThisTurn\)return 0;/);
});

ok('«Остановка/наведение» стоит 3 ОД, после неё можно ехать дальше (движение снимает остановку)', () => {
  assert.match(sliceConst(HTML, 'VEHICLE_AIM_AP_COST'), /= 6;/);
  const spent = [];
  const ctx = makeCtx({VEHICLE_AIM_AP_COST: 6,
    tacticalSquadHexPosition: () => ({key: '1,1'}),
    tacticalHexDirectionFromTo: () => 'N',
    spendAP: (idx, cost) => { spent.push(cost); return cost <= 6; }});
  ctx.appData.map.grid = {'1,1': {}, '3,3': {}};
  const t = cl39();
  t.movedThisTurn = true;
  ctx.t = t;
  const run = s => vm.runInContext(s, ctx);
  const res = run("tacticalVehicleHaltAt(t, '3,3', {side:'player', index:0})");
  assert.equal(res.ok, true);
  assert.equal(res.afterMove, true);
  assert.deepEqual(spent, [6]);
  assert.equal(t.vehicleAim.hexKey, '3,3');
  assert.equal(run('tacticalVehicleFireMode(t).id'), 'halt');
  // движение снимает остановку → снова «с ходу»
  assert.match(sliceFunction(HTML, 'tacticalMarkSquadMoved'), /delete squad\.vehicleAim;/);
  assert.match(sliceFunction(HTML, 'vehicleAimClickHex'), /tacticalVehicleHaltAt\(squad, hexKey/);
});

ok('утюжка окопа: гусеничная машина — пехота противника в окопе −20 духа один раз за фазу; колёсная — нет', () => {
  const retreats = [];
  const ctx = makeCtx({tacticalMoraleScale: () => 100, tacticalMaybeAutoRetreat: (s, side, i) => retreats.push([s.name, side, i])});
  const inf = {name: 'Стрелки', currentMorale: 70, fighters: [{hp: 3}]};
  ctx.appData.map = {grid: {'2,2': {type: 'trenches', squadIds: [], enemySquadIds: [0]}, '2,3': {type: 'grass', enemySquadIds: [0]}}, enemySquads: [inf]};
  ctx.tank = cl39();
  ctx.ba = {name: 'Бронеавтомобиль Landsverk 183 №1', armor: {}};
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run("tacticalResolveTrenchOverrun(ba, 'player', '2,2')"), 0);
  assert.equal(run("tacticalResolveTrenchOverrun(tank, 'player', '2,3')"), 0, 'не окоп');
  assert.equal(run("tacticalResolveTrenchOverrun(tank, 'player', '2,2')"), 1);
  assert.equal(inf.currentMorale, 50);
  assert.equal(run("tacticalResolveTrenchOverrun(tank, 'player', '2,2')"), 0, 'повторно в той же фазе — нет');
  assert.deepEqual(retreats, [['Стрелки', 'enemy', 0]]);
  assert.match(sliceFunction(HTML, 'tacticalMoveAlongPath'), /tacticalResolveTrenchOverrun\(squad, 'player', nextKey, map\)/);
  assert.match(TAI, /tacticalResolveTrenchOverrun\(squad, 'enemy', next, map\)/);
});

ok('штатные расчёты: курсовой — у стрелка-радиста; у CL/39 есть курсовой пулемёт; старые сохранения мигрируют', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  ctx.ls = {name: 'Бронеавтомобиль Landsverk 183 №1', armor: {}, fighters: fighters(['Механик-водитель', 'Стрелок-радист', 'Заряжающий', 'Наводчик', 'Лейтенант']),
    crewInstances: [{weaponName: 'Пулемёт Schwarzlose танковый', sectorRole: 'bow', fighterIndices: [0]}]};
  assert.equal(run('tacticalNormalizeVehicleCrewStations(ls)'), true);
  assert.deepEqual(Array.from(ctx.ls.crewInstances[0].fighterIndices), [1]);
  ctx.old = {name: 'Легкий танк CL/39 №2', armor: {}, fighters: fighters(['Механик-водитель', 'Стрелок-радист', 'Заряжающий', 'Наводчик']),
    crewInstances: [{weaponName: '45-мм 53К танковая', fighterIndices: [2, 3]}, {weaponName: 'Пулемёт Hotchkiss танковый', sectorRole: 'coax', fighterIndices: [2, 3]}]};
  assert.equal(run('tacticalNormalizeVehicleCrewStations(old)'), true);
  assert.equal(ctx.old.crewInstances.length, 3);
  assert.equal(ctx.old.crewInstances[2].sectorRole, 'bow');
  assert.equal(run('tacticalNormalizeVehicleCrewStations(old)'), false, 'идемпотентно');
  assert.match(sliceFunction(HTML, 'assignUniqueCrewKeys'), /tacticalNormalizeVehicleCrewStations\(squad\)/);
  assert.doesNotMatch(TEMPLATES, /"Пулемёт Schwarzlose танковый", "sectorRole": "bow", "fighterIndices": \[0\]/);
  assert.equal((TEMPLATES.match(/"Пулемёт Hotchkiss танковый", "sectorRole": "bow", "fighterIndices": \[1\]/g) || []).length, 5);
});

ok('ИИ: стрельба машины/ДОТа не требует ОД, короткая остановка после движения, станции по готовности', () => {
  assert.match(TAI, /const freeFire = typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire\(squad\);/);
  assert.match(TAI, /if \(!result\.spentAP && !freeFire\) break;/);
  // ⚡ v13.264 (п.4 R4): «короткая остановка после движения» — кроме ПРОРЫВА
  //    (breakthrough идёт без остановок); ожидание обновлено вместе с правкой.
  assert.match(TAI, /if \(freeFire && squad\.armor && squad\.movedThisTurn && chooseDoctrine\(squad\) !== 'breakthrough'\) aiVehicleHalt\(squad, index, shot\);/);
  assert.match(TAI, /tacticalCrewStationReady\(squad, x\.ci, x\.weapon\)\.ok/);
  assert.match(TAI, /function aiVehicleHalt\(squad, index, shot\)/);
  // карточка: «Ход: x/y», станции, режим огня
  const panel = sliceFunction(HTML, 'renderFieldVehiclePanel');
  assert.match(panel, /Ход: \$\{fmtHull\(ap\)\}\/\$\{fmtHull\(maxAp\)\}/);
  assert.match(panel, /tacticalVehicleStationSummary/);
  assert.match(panel, /tacticalVehicleFireModeText/);
  assert.match(ACTIONS, /tacticalCrewStationReady\(squad,ci,weapon\)/);
});

ok('сборка: armor_rules.js подключён в index.html и в офлайн-кэше', () => {
  assert.match(HTML, /<script src="js\/armor_rules\.js"><\/script>/);
  const sw = read('service-worker.js');
  assert.equal((sw.match(/'\.\/js\/armor_rules\.js'/g) || []).length, 2);
  assert.match(ARMOR, /^\/\/ ⚡ BUILD-МАРКЕР: v13\.2\d\d/);
});

console.log(`PASS v13.229 armour: ${passed} checks`);
