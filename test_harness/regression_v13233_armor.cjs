'use strict';
// v13.233:
//  1) пулемёт бронетехники — очередь 1d10;
//  2) дистанция стрельбы орудия по бронецели: в упор +2, 3–5 гексов +1, 6–8 — 0,
//     9–11 −1, дальше −2; d10=1 — промах; дневной штраф «движется на 4+» убран;
//  3) спаренный пулемёт даёт 1 очередь в фазе, когда стреляло орудие, если жив
//     весь расчёт орудия (танк: командир и заряжающий; САУ: ещё наводчик);
//  4) открытая рубка (БТР Llanero, САУ Brugge): бутылки КС, бутылкомёт,
//     ампуломёт, связка гранат и огнемёт с шансом ранят экипаж и десант.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, sliceFunction, SRC} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const ACTIONS = read('js/map_actions.js');
const FEEDBACK = read('js/combat_feedback.js');
const HTML = read('index.html');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const LIB = [
  {name: '45-мм 53К танковая', type: 'at_gun'},
  {name: '75-мм орудие SAU Brugge', type: 'at_gun'},
  {name: 'Пулемёт Hotchkiss танковый', type: 'mg'},
  {name: 'Пулемёт Schwarzlose танковый', type: 'mg'}
];
function makeCtx(extra) {
  const ctx = Object.assign({console, currentTurn: 3, logs: [], appData: {squads: [], modifiers: [], map: {grid: {}, enemySquads: []}},
    log(m) { ctx.logs.push(String(m)); },
    getFactionCrewWeapons: () => LIB,
    getWeaponShotCount: (s, key) => Number(s.actionsThisTurn && s.actionsThisTurn.shotCounts && s.actionsThisTurn.shotCounts[key]) || 0,
    getWeaponMaxShots: w => w.type === 'mg' ? 2 : 1,
    vehicleFamilyFor: s => /Brugge|САУ/.test(s.name) ? {id: 'brugge'} : /CL\/39/.test(s.name) ? {id: 'cl39'} :
      /Llanero|БТР/.test(s.name) ? {id: 'llanero'} : /Landsverk/.test(s.name) ? {id: 'landsverk'} : null,
    tacticalBtrPassengerIndices: c => c && c.embarkedSquadIndex != null ? [Number(c.embarkedSquadIndex)] : [],
    tacticalBtrCanFire: () => true
  }, extra || {});
  vm.createContext(ctx);
  vm.runInContext(ARMOR, ctx);
  return ctx;
}
const people = names => names.map(name => ({name, hp: 3, maxHp: 3}));
function cl39() {
  return {name: 'Легкий танк CL/39 №1', armor: {front: 40}, faction: 'A.I.R.F.', ammoSmall: 40, ammoOrdnance: 40,
    fighters: people(['Механик-водитель', 'Стрелок-радист', 'Заряжающий', 'Лейтенант']),
    crewInstances: [
      {weaponName: '45-мм 53К танковая', fighterIndices: [2, 3], active: true, uniqueKey: 'gun'},
      {weaponName: 'Пулемёт Hotchkiss танковый', sectorRole: 'coax', fighterIndices: [2, 3], active: true, uniqueKey: 'coax'},
      {weaponName: 'Пулемёт Hotchkiss танковый', sectorRole: 'bow', fighterIndices: [1], active: true, uniqueKey: 'bow'}
    ]};
}
function brugge() {
  return {name: 'САУ Brugge №1', armor: {front: 20}, faction: 'BeVe', ammoSmall: 40, ammoOrdnance: 40,
    fighters: people(['Механик-водитель', 'Стрелок-радист', 'Заряжающий', 'Наводчик', 'Лейтенант']),
    crewInstances: [
      {weaponName: '75-мм орудие SAU Brugge', fighterIndices: [2, 3, 4], active: true, uniqueKey: 'gun'},
      {weaponName: 'Пулемёт Schwarzlose танковый', sectorRole: 'bow', fighterIndices: [1], active: true, uniqueKey: 'bow'},
      {weaponName: 'Пулемёт Schwarzlose танковый', sectorRole: 'coax', fighterIndices: [2, 3, 4], active: true, uniqueKey: 'coax'}
    ]};
}

ok('пулемёт машины: очередь 1d10 в обычной стрельбе и на подавлении', () => {
  const ctx = makeCtx({rollD10: () => 9});
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run('ARMOR_VEHICLE_MG_SHOT_DIE'), 10);
  assert.equal(run("armorVehicleMgBurst({armor:{}}, {type:'mg'})"), 9);
  assert.equal(run("armorVehicleMgBurst({isVehicle:true}, {type:'mg'})"), 9);
  assert.equal(run("armorVehicleMgBurst({name:'Пулемётный расчёт'}, {type:'mg'})"), null);
  assert.doesNotMatch(HTML + ARMOR, /armorVehicleMgShotBonus|ARMOR_VEHICLE_MG_SHOT_BONUS/, '1d6+2 больше нигде не прибавляется');
  const smallArms = sliceFunction(HTML, 'attackSmallArms');
  assert.match(smallArms, /const vehicleBurst = isVehicle && typeof armorVehicleMgBurst === 'function' \? armorVehicleMgBurst\(currentSquad, cw\) : null;/);
  assert.match(smallArms, /if \(vehicleBurst !== null\) \{\n\s+shots = vehicleBurst;/);
  assert.match(SRC, /const shots = vehicleBurst !== null \? vehicleBurst : Array\.from\(\{length:dice\},\(\)=>rollD6\(\)\)\.reduce\(\(a,b\)=>a\+b,0\);/);
});

ok('дистанция орудия по броне: в упор +2, 3–5 +1, 6–8 0, 9–11 −1, дальше −2; d10=1 — промах', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  const expected = {1: 2, 2: 2, 3: 1, 5: 1, 6: 0, 8: 0, 9: -1, 11: -1, 12: -2, 20: -2};
  Object.entries(expected).forEach(([d, mod]) => assert.equal(run(`armorGunRangeModifier(${d})`), mod, 'дистанция ' + d));
  assert.match(run('armorGunRangeText(4)'), /Дистанция 4 гекс\. \(близко\): \+1/);
  assert.match(run('armorGunRangeText(12)'), /−2/);
  const av = sliceFunction(HTML, 'attackVehicle');
  assert.match(av, /const gunRangeMod = armoredTarget && typeof armorGunRangeModifier === 'function' \? armorGunRangeModifier\(tacDistance\) : 0;/);
  // v13.238: к модификаторам добавлен штраф прицела (aimPenalty).
  assert.match(av, /accMod \+= stationaryTargetBonus \+ maneuveringTargetPenalty \+ gunRangeMod( \+ aimPenalty)?;/);
  assert.match(av, /if \(roll > 1 && effRoll >= hitTarget\) \{/);
  // дневной штраф «движется на 4+» убран, ночной остался
  const pen = sliceFunction(HTML, 'tacticalArmoredRangePenalty');
  assert.match(pen, /return !squad\.armor && night && distance >= 4 && moving \? 1 : 0;/);
  assert.match(FEEDBACK, /штраф за дальность \$\{rangeText\}/);
  assert.doesNotMatch(ARMOR, /на 4\+ гексах/);
});

ok('спаренный: при полном расчёте башни — 1 очередь вместе с орудием (танк)', () => {
  const ctx = makeCtx();
  const t = cl39(); ctx.t = t;
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run('armorTurretCrewFull(t)'), true);
  t.actionsThisTurn = {shotCounts: {gun: 1}};
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[1]).ok'), true, 'после орудия спаренный даёт очередь');
  t.actionsThisTurn = {shotCounts: {gun: 1, coax: 1}};
  assert.match(run('tacticalCrewStationReady(t, t.crewInstances[1]).reason'), /одну очередь/);
  t.actionsThisTurn = {shotCounts: {coax: 1}};
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[0]).ok'), true, 'после одной очереди орудие стреляет');
  t.actionsThisTurn = {shotCounts: {coax: 2}};
  assert.match(run('tacticalCrewStationReady(t, t.crewInstances[0]).reason'), /больше одной очереди/);
  // командир выбит — снова «либо орудие, либо спаренный»
  t.fighters[3].hp = 0;
  assert.equal(run('armorTurretCrewFull(t)'), false);
  t.actionsThisTurn = {shotCounts: {gun: 1}};
  assert.match(run('tacticalCrewStationReady(t, t.crewInstances[1]).reason'), /расчёт башни неполный/);
  t.actionsThisTurn = {shotCounts: {coax: 1}};
  assert.match(run('tacticalCrewStationReady(t, t.crewInstances[0]).reason'), /расчёт башни неполный/);
  // курсовой не зависит от башни
  t.actionsThisTurn = {shotCounts: {gun: 1, coax: 1}};
  assert.equal(run('tacticalCrewStationReady(t, t.crewInstances[2]).ok'), true);
});

ok('спаренный САУ Brugge: нужны командир, заряжающий и наводчик', () => {
  const ctx = makeCtx();
  const s = brugge(); ctx.s = s;
  const run = c => vm.runInContext(c, ctx);
  s.actionsThisTurn = {shotCounts: {gun: 1}};
  assert.equal(run('tacticalCrewStationReady(s, s.crewInstances[2]).ok'), true);
  s.fighters[3].hp = 0; // наводчик
  assert.equal(run('tacticalCrewStationReady(s, s.crewInstances[2]).ok'), false);
  s.fighters[3].hp = 3; s.fighters[2].hp = 0; // заряжающий
  assert.equal(run('tacticalCrewStationReady(s, s.crewInstances[2]).ok'), false);
  s.fighters[2].hp = 3; s.fighters[4].hp = 0; // командир
  assert.equal(run('tacticalCrewStationReady(s, s.crewInstances[2]).ok'), false);
});

ok('открытая рубка: Llanero и Brugge — да, CL/39 и Landsverk — нет; бросок и урон экипажу/десанту', () => {
  const queue = [];
  const ctx = makeCtx({rollD10: () => queue.shift()});
  const run = s => vm.runInContext(s, ctx);
  assert.equal(run("armorIsOpenTop({name:'БТР Llanero №1', armor:{}})"), true);
  assert.equal(run("armorIsOpenTop({name:'САУ Brugge №2', armor:{}})"), true);
  assert.equal(run("armorIsOpenTop({name:'Легкий танк CL/39 №1', armor:{}})"), false);
  assert.equal(run("armorIsOpenTop({name:'Бронеавтомобиль Landsverk 183 №1', armor:{}})"), false);
  assert.equal(run("armorIsOpenTop({name:'Легкий танк CL/39 №1', armor:{}, openTop:true})"), true);
  assert.equal(run("armorIsOpenTop({name:'БТР Llanero №1'})"), false, 'не техника');
  // БТР с десантом (скрытый отряд на той же стороне)
  const btr = {name: 'БТР Llanero №1', armor: {front: 25}, fighters: people(['Механик-водитель']), embarkedSquadIndex: 1};
  const desant = {name: 'Пехотное отделение №1', hidden: true, fighters: people(['Сержант', 'Стрелок 1', 'Стрелок 2'])};
  ctx.appData.squads = [btr, desant];
  ctx.btr = btr;
  queue.push(6);
  const miss = run("armorOpenTopCabinStrike(btr, 'molotov', 1)");
  assert.equal(miss.strikes, 0, 'бутылка: 6 — мимо рубки (нужно 7+)');
  const hpBefore = () => btr.fighters[0].hp + desant.fighters.reduce((a, f) => a + f.hp, 0);
  const before = hpBefore();
  queue.push(7);
  const hit = run("armorOpenTopCabinStrike(btr, 'molotov', 1)");
  assert.equal(hit.strikes, 1);
  assert.ok(hit.damage >= 1 && hit.damage <= 3, 'бутылка: d3 урона');
  assert.equal(before - hpBefore(), hit.damage);
  queue.push(6);
  assert.equal(run("armorOpenTopCabinStrike(btr, 'satchel', 1)").strikes, 1, 'связка: 6+');
  queue.push(5);
  assert.equal(run("armorOpenTopCabinStrike(btr, 'satchel', 1)").strikes, 0);
  queue.push(3);
  assert.equal(run("armorOpenTopCabinStrike(btr, 'flamethrower', 1)").strikes, 0, 'огнемёт: 3 — мимо');
  const beforeFlame = hpBefore();
  queue.push(4);
  const flame = run("armorOpenTopCabinStrike(btr, 'flamethrower', 1)");
  assert.equal(flame.strikes, 1, 'огнемёт: 4+');
  assert.ok(beforeFlame - hpBefore() >= 2, 'струя в рубке — 2–3 урона каждому поражённому');
  assert.ok(ctx.logs.some(l => /Открытая рубка «БТР Llanero №1»/.test(l)));
  // закрытая машина — ничего
  ctx.tank = cl39();
  assert.equal(run("armorOpenTopCabinStrike(tank, 'molotov', 3)"), null);
});

ok('пути огня: бутылка/бутылкомёт/ампуломёт/связка/огнемёт вызывают проверку рубки; закрытую машину ампуломёт не ранит', () => {
  assert.match(ACTIONS, /function mapActionOpenTopStrike\(enemy, source, hits, res\)/);
  assert.match(ACTIONS, /if \(enemy\.armor \|\| enemy\.isVehicle\) mapActionOpenTopStrike\(enemy, 'ampulomet', data\.hits \|\| 0, res\);\n\s+else applyDamagePointsToEnemy\(enemy, data\.damage \|\| 0, res\);/);
  assert.match(ACTIONS, /if \(kind === 'satchel'\) mapActionOpenTopStrike\(enemy, 'satchel', res\.hits, res\);/);
  assert.match(ACTIONS, /mapActionOpenTopStrike\(enemy, data\.source === 'molotov' \? 'molotov' : 'molotovCrew', data\.hits \|\| 0, res\);/);
  assert.match(ACTIONS, /case 'ampulomet':[\s\S]{0,400}tacticalIgniteVehicle\(enemy, 'ампуломёт'\)/, 'поджог ампуломётом на месте');
  const molotov = sliceFunction(HTML, 'throwMolotovAtVehicle');
  assert.match(molotov, /if \(effRoll >= INCENDIARY_HIT_THRESHOLD && typeof reportAttackOutcome === 'function'\) \{\n\s+try \{ reportAttackOutcome\('molotovCrew', \{ hits: 1, fires: molotovFires, blinds: molotovBlinds, source: 'molotov' \}\); \} catch \(e\) \{\}/);
  const flame = sliceFunction(HTML, 'flamethrowerStrikeAtHex');
  assert.match(flame, /armorOpenTopCabinStrike\(enemy, 'flamethrower', 1, flameRes\);/);
  assert.match(flame, /закрытая броня — струя не достаёт экипаж/);
});

console.log(`${passed}/6 v13.233 checks passed`);
