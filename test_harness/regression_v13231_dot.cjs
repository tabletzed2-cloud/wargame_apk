'use strict';
// v13.231: ДОТ — 2 ОД наблюдения (бинокль 1 ОД, осветительная ракета 1 ОД), огонь
// амбразур по-прежнему без ОД; 3 ракеты на бой, только ночью; ИИ-ДОТ пускает ракету
// ночью; ИИ орудий выбирает стоящую технику раньше маневрирующей; гусеничная машина
// ИИ утюжит окоп без ПТ-средств рядом.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, HTML, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
const ACTIONS = read('js/map_actions.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
function makeCtx(extra) {
  const ctx = Object.assign({console, currentTurn: 3, logs: [], appData: {squads: [], modifiers: [], map: {grid: {}, enemySquads: []}},
    log(m) { ctx.logs.push(String(m)); }, isNightTime: () => false}, extra || {});
  vm.createContext(ctx);
  vm.runInContext(ARMOR, ctx);
  return ctx;
}
const dot = () => ({name: 'ДОТ Van Hees', fighters: [{name: 'А', hp: 3}, {name: 'Б', hp: 3}], crewInstances: []});

ok('getMaxAP: ДОТ — 2 ОД наблюдения (4 полу-ОД), машина и пехота как раньше', () => {
  const ctx = makeCtx({tacticalTaalkwetieApPenalty: () => 0, vehicleFamilyFor: () => ({id: 'cl39'})});
  vm.runInContext(sliceFunction(HTML, 'getMaxAP'), ctx);
  assert.equal(vm.runInContext("getMaxAP({name:'ДОТ Van Hees',fighters:[{},{}]})", ctx), 4);
  assert.equal(vm.runInContext("getMaxAP({name:'Легкий танк CL/39 №1',armor:{},fighters:[{},{}]})", ctx), 18);
  assert.equal(vm.runInContext("getMaxAP({name:'Стрелки',fighters:[{}]})", ctx), 6);
});

ok('ОД ДОТа тратятся только на наблюдение; огонь (0 ОД) не блокируется', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  run(`var d=${JSON.stringify(dot())}`);
  assert.equal(run("tacticalDotApBlocked(d, 2, {})"), true, 'маскировка/перевязка за ОД — нельзя');
  assert.equal(run("tacticalDotApBlocked(d, 2)"), true);
  assert.equal(run("tacticalDotApBlocked(d, 2, {observation:true})"), false, 'бинокль/ракета — можно');
  assert.equal(run("tacticalDotApBlocked(d, 0, {})"), false, 'огонь амбразур без ОД');
  assert.equal(run("tacticalDotApBlocked({name:'Стрелки'}, 2, {})"), false, 'обычный отряд не затронут');
  // проводка: spendAP и spendTacticalSideAP проверяют блок; бинокль и ракета помечены observation
  const spend = sliceFunction(HTML, 'spendAP'), side = sliceFunction(HTML, 'spendTacticalSideAP');
  assert.match(spend, /tacticalDotApBlocked\(squad, cost, options\)/);
  assert.match(side, /tacticalDotApBlocked\(squad, amount, options\)/);
  assert.match(sliceFunction(HTML, 'fireFlare'), /spendAP\(currentSquadIndex, 2, 'utility', \{ observation: true \}\)/);
  assert.equal((ACTIONS.match(/observation: true/g) || []).length >= 3, true, 'бинокль игрока, бинокль ИИ, панель');
  assert.match(sliceFunction(HTML, 'tacticalCanCamouflage'), /tacticalSquadIsFixedFortification/);
});

ok('бинокль доступен ДОТу (игроку и ИИ через mapActionCanUseBinoculars)', () => {
  const ctx = makeCtx();
  vm.runInContext(sliceFunction(ACTIONS, 'mapActionCanUseBinoculars'), ctx);
  assert.equal(vm.runInContext("mapActionCanUseBinoculars({name:'ДОТ Van Hees'})", ctx), true);
  assert.equal(vm.runInContext("mapActionCanUseBinoculars({name:'Штаб роты'})", ctx), true);
  assert.equal(vm.runInContext("mapActionCanUseBinoculars({name:'Стрелки'})", ctx), false);
});

ok('ракеты ДОТа: 3 на бой (выдаются один раз), только ночью', () => {
  const ctx = makeCtx();
  const run = s => vm.runInContext(s, ctx);
  run(`appData.currentBattleId='b1'; var d=${JSON.stringify(dot())}`);
  assert.equal(run('tacticalDotEnsureFlares(d)'), true);
  assert.equal(run('d.flares'), 3);
  run('d.flares=1');
  assert.equal(run('tacticalDotEnsureFlares(d)'), false, 'в том же бою повторно не выдаются');
  assert.equal(run('d.flares'), 1);
  run("appData.currentBattleId='b2'");
  assert.equal(run('tacticalDotEnsureFlares(d)'), true, 'новый бой — новый комплект');
  assert.equal(run('d.flares'), 3);
  assert.equal(run("tacticalDotEnsureFlares({name:'Стрелки'})"), false);
  assert.match(run('tacticalFlareBlockReason(d)'), /только ночью/);
  run("appData.modifiers=[{name:'Ночь',active:true}]");
  assert.equal(run('tacticalFlareBlockReason(d)'), '');
  run("appData.modifiers=[]; isNightTime=()=>true");
  assert.equal(run('tacticalFlareBlockReason(d)'), '', 'ночь по игровым часам');
  run("isNightTime=()=>false");
  assert.equal(run("tacticalFlareBlockReason({name:'Штаб',flares:2})"), '', 'штаб пускает как раньше');
  // выдача встроена в начало фаз обеих сторон и переживает возврат в кампанию
  assert.match(sliceFunction(HTML, 'resetAP'), /tacticalDotEnsureFlares/);
  assert.match(sliceFunction(HTML, 'resetTacticalEnemyPhaseAP'), /tacticalDotEnsureFlares/);
  assert.match(HTML, /'flares', 'dotFlareSupplyBattleKey'/);
  assert.match(sliceFunction(HTML, 'fireFlare'), /tacticalFlareBlockReason\(currentSquad\)/);
});

ok('ИИ: вражеский ДОТ ночью пускает ракету (1 ОД), одна за фазу; днём — нет', () => {
  const events = [];
  const battle = {};
  const ctx = makeCtx({
    tacticalArtilleryRecord: () => battle,
    tacticalIlluminationActive: () => events.length > 0,
    createTacticalFlareEvent: side => events.push(side),
    tacticalFlareRecheckDetection: () => {},
    tacticalFlarePhaseGuard: s => {
      const rec = (battle.flareUsedPhaseByOwner || {})[s.name];
      return rec && rec.turn === 3 ? {ok: false, owner: s.name, turn: 3} : {ok: true, owner: s.name, turn: 3};
    }
  });
  const run = s => vm.runInContext(s, ctx);
  run(`appData.currentBattleId='b1'; var d=${JSON.stringify(dot())}; d.tacticalAP=4; appData.map.enemySquads=[d];
    appData.squads=[{name:'Стрелки',fighters:[{hp:3}],detected:false,hidden:true}];
    var spent=[]; spendTacticalSideAP=(s,c,a,o)=>{ if(!o||!o.observation||s.tacticalAP<c) return false; s.tacticalAP-=c; spent.push(c); return true; };`);
  assert.equal(run('tacticalDotAIFlare(d,0)'), false, 'днём ракету не жжёт');
  run("appData.modifiers=[{name:'Ночь',active:true}]");
  assert.equal(run('tacticalDotAIFlare(d,0)'), true);
  assert.deepEqual(events, ['enemy']);
  assert.equal(run('d.flares'), 2);
  assert.equal(run('d.tacticalAP'), 2, 'ракета стоит 1 ОД, на бинокль остаётся 1 ОД');
  events.length = 0;
  assert.equal(run('tacticalDotAIFlare(d,0)'), false, 'вторая ракета в той же фазе — нельзя');
  // противник виден и шума нет — ракета не нужна
  battle.flareUsedPhaseByOwner = {};
  run("appData.squads[0].detected=true; appData.squads[0].hidden=false");
  assert.equal(run('tacticalDotAIFlare(d,0)'), false);
  // встроено в фазу ИИ до бинокля
  assert.match(TAI, /tacticalDotAIFlare\(s,i\)[\s\S]{0,400}tacticalAIReconAction/);
});

ok('ИИ орудий: стоящая техника приоритетнее движущейся, маневрирующая — последняя; утюжка окопа', () => {
  assert.match(TAI, /function gunTargetMotionBonus\(target\)/);
  assert.match(TAI, /motion\.id === 'stationary'\) return immobilized \? 2 : 1\.5/);
  assert.match(TAI, /motion\.id === 'maneuvering' \? -1\.5 : 0/);
  assert.match(TAI, /\['vehicle', 'ordnance'\]\.includes\(actionId\) \? gunTargetMotionBonus\(target\)/);
  assert.match(TAI, /function overrunBonus\(squad, key\)/);
  assert.ok(/const overrun = overrunBonus\(squad, key\)/.test(TAI) && /score \+= overrun;/.test(TAI), 'утюжка в оценке хода');
  assert.ok(/function closeAssaultDistance\(squad, col, row\)/.test(TAI) && /if \(assaultDist <= 1 && !overrun\) return;/.test(TAI), 'техника не подъезжает вплотную к пехоте с гранатами');
  assert.match(TAI, /tacticalBtrPassengerIndices\(squad\)\.length\) return 99;/, 'БТР с десантом довозит пехоту до рубежа (browser v13.220)');
  assert.match(TAI, /closeAssaultDistance\(squad, start\.col, start\.row\) <= 1;\n    if \(standoff\) doctrine = 'standoff';/, 'машина отъезжает от подошедшей пехоты с гранатами');
  assert.match(TAI, /doctrine === 'standoff'\) \{\n        const nearestTarget/);
});

ok('«Орудия» ПТО/ДОТа по бронецели — выстрел по броне (attackVehicle), а не осколочный по экипажу', () => {
  const ctx = makeCtx({appData: {map: {}}, getFactionCrewWeapons: () => [
    {name: 'Bohler M37', type: 'at_gun'}, {name: 'Миномёт 81', type: 'mortar'}, {name: '45-мм танковая', type: 'tank_gun'}]});
  vm.runInContext(sliceFunction(ACTIONS, 'mapResolvedAttackType'), ctx);
  const run = s => vm.runInContext(s, ctx);
  const tank = "{name:'Легкий танк CL/39 №1',armor:{front:40}}";
  assert.equal(run(`mapResolvedAttackType('ordnance', {name:'Расчёт ПТО',crewInstances:[{weaponName:'Bohler M37',active:true}]}, ${tank})`), 'vehicle');
  assert.equal(run(`mapResolvedAttackType('ordnance', {name:'Миномётный расчёт',crewInstances:[{weaponName:'Миномёт 81',active:true}]}, ${tank})`), 'ordnance', 'миномёт — как раньше');
  assert.equal(run(`mapResolvedAttackType('ordnance', {name:'Расчёт ПТО',crewInstances:[{weaponName:'Bohler M37',active:true}]}, {name:'Стрелки'})`), 'ordnance', 'по пехоте — осколочный');
  assert.equal(run(`mapResolvedAttackType('ordnance', {name:'Расчёт ПТО',crewInstances:[{weaponName:'Bohler M37',active:false}]}, ${tank})`), 'ordnance', 'выбитый расчёт');
  assert.equal(run(`mapResolvedAttackType('ordnance', {name:'Танк',armor:{},crewInstances:[{weaponName:'45-мм танковая',uniqueKey:'g'}]}, ${tank}, {vehicleWeaponKey:'g'})`), 'vehicle', 'машина — как раньше');
});

ok('онлайн: движение и манёвр машины уходят сопернику и применяются у него', () => {
  const ONLINE_SRC = read('js/online_battles.js');
  assert.match(ONLINE_SRC, /tacticalStationaryPhases: \(s\.armor \|\| s\.isVehicle\) && Number\.isFinite/);
  assert.match(ONLINE_SRC, /tacticalManeuveringThisPhase: !!\(\(s\.armor \|\| s\.isVehicle\) && s\.tacticalManeuveringThisPhase\)/);
  assert.match(ONLINE_SRC, /\['tacticalManeuveringThisPhase', 'movedThisTurn'\]\.forEach/);
});

console.log(`${passed}/8 v13.231 checks passed`);
