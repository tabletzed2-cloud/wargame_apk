'use strict';
// v13.238: прицельный огонь орудий/ПТО по технике (долгое нажатие: башня −1, корпус −1,
// ходовая −2), связка по ДОТу (10 гранат, 60 %, выбранная часть), снайпер — без
// стрельбы в открытую рубку и с отдельным выстрелом по мехводу (5 %), велосипеды и
// мотоциклы верхом в лес не заходят (обе карты).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, ROOT, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const ACTIONS = read('js/map_actions.js');
const PREVIEW = read('js/action_preview.js');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
function armorCtx(extra) {
  const ctx = Object.assign({console, logs: [], appData: {squads: [], map: {enemySquads: []}}, Math,
    vehicleFamilyFor: s => /Brugge|САУ/.test(s.name) ? {id: 'brugge'} : /Landsverk/.test(s.name) ? {id: 'landsverk'} : null}, extra || {});
  ctx.log = m => ctx.logs.push(String(m));
  vm.createContext(ctx);
  vm.runInContext(ARMOR, ctx);
  return ctx;
}
const tankCrew = () => [
  {name: 'Механик-водитель', hp: 3, maxHp: 3}, {name: 'Стрелок-радист', hp: 3, maxHp: 3},
  {name: 'Заряжающий', hp: 3, maxHp: 3}, {name: 'Наводчик', hp: 3, maxHp: 3},
  {name: 'Лейтенант', hp: 3, maxHp: 3, isCommander: true}];
const tank = () => ({name: 'САУ Brugge №1', armor: {front: 20, side: 20, rear: 40, turret: 40}, fighters: tankCrew(),
  crewInstances: [{weaponName: '75-мм орудие SAU Brugge', fighterIndices: [2, 3, 4], active: true}]});

ok('прицел: авто без штрафа, башня −1, корпус −1, ходовая −2; локации 4/2/3', () => {
  const ctx = armorCtx();
  const spot = id => JSON.parse(vm.runInContext(`JSON.stringify(armorAimSpot(${JSON.stringify(id)}))`, ctx));
  assert.deepEqual([spot(null).penalty, spot({aimLoc: 'turret'}).penalty, spot({aimLoc: 'hull'}).penalty, spot({aimLoc: 'track'}).penalty], [0, -1, -1, -2]);
  assert.deepEqual([spot(null).loc, spot('turret').loc, spot('hull').loc, spot('track').loc], [null, 4, 2, 3]);
  assert.equal(spot({aimLoc: 'чепуха'}).id, 'auto', 'неизвестный прицел — авто');
  assert.equal(spot({vehicleWeaponKey: 'k'}).id, 'auto', 'ключ оружия без прицела — авто');
  assert.equal(vm.runInContext("armorAimLabel({aimLoc:'track'})", ctx), 'прицел: ходовая −2');
  assert.match(vm.runInContext('ARMOR_AIM_HINT', ctx), /Долгое нажатие \/ правый клик/);
});

ok('прицельное пробитие: башня — командир/наводчик/заряжающий, корпус — мехвод/курсовой', () => {
  for (let pick = 0; pick < 3; pick++) {
    const ctx = armorCtx(); ctx.v = tank();
    const r = vm.runInContext(`armorAimedCrewStrike(v, 'turret', () => ${pick})`, ctx);
    assert.match(r.name, /Заряжающий|Наводчик|Лейтенант/);
    assert.equal(ctx.v.fighters[0].hp, 3, 'мехвод цел при попадании в башню');
    assert.equal(ctx.v.fighters[1].hp, 3, 'курсовой цел при попадании в башню');
  }
  const ctx = armorCtx(); ctx.v = tank();
  const r = vm.runInContext("armorAimedCrewStrike(v, 'hull', () => 0)", ctx);
  assert.equal(r.name, 'Механик-водитель');
  assert.equal(ctx.v.fighters[0].hp, 0);
  assert.equal(ctx.v.isImmobilized, true, 'выбит мехвод — машина обездвижена');
  const r2 = vm.runInContext("armorAimedCrewStrike(v, 'hull', () => 0)", ctx);
  assert.equal(r2.name, 'Стрелок-радист');
  assert.match(r2.effect, /курсовой пулемёт/);
  assert.equal(vm.runInContext("armorAimedCrewStrike(v, 'hull', () => 0)", ctx), null, 'в корпусе больше некого выбить');
});

ok('processVehicleHit: aim передаёт гибель экипажа предсказуемо; без прицела — старое правило', () => {
  const ctx = armorCtx();
  vm.runInContext(sliceFunction(HTML, 'processVehicleHit') + sliceFunction(HTML, 'getLocationName') + sliceFunction(HTML, 'getCrewRole') +
    'function tacticalDisembarkFromDestroyedCarrier(){}', ctx);
  ctx.v = tank();
  const hull = vm.runInContext("processVehicleHit(v, 'hull', 50, 20, 'ПТО', {aim:'hull'})", ctx);
  assert.equal(hull.result, 'crew_killed');
  assert.match(hull.message, /прицельно/);
  assert.equal(ctx.v.fighters.filter(f => /Механик|радист/.test(f.name) && f.hp === 0).length, 1);
  ctx.v = tank();
  const turret = vm.runInContext("processVehicleHit(v, 'turret', 50, 40, 'ПТО', {aim:'turret'})", ctx);
  assert.equal(turret.result, 'crew_killed');
  assert.equal(ctx.v.fighters.filter(f => /Заряжающий|Наводчик|Лейтенант/.test(f.name) && f.hp === 0).length, 1);
  assert.equal(ctx.v.modules.turret.status, 'destroyed');
  ctx.v = tank();
  const blocked = vm.runInContext("processVehicleHit(v, 'turret', 30, 40, 'ПТО', {aim:'turret'})", ctx);
  assert.equal(blocked.result, 'no_penetration', 'без пробития прицел никого не убивает');
  ctx.v = tank();
  const track = vm.runInContext("processVehicleHit(v, 'suspension', 20, 5, 'ПТО', {aim:'track'})", ctx);
  assert.equal(track.result, 'immobilized');
  assert.equal(ctx.v.isImmobilized, true);
});

ok('attackVehicle: штраф прицела к броску и фиксированная локация; маршрут extra → attackVehicle', () => {
  const av = sliceFunction(HTML, 'attackVehicle');
  assert.match(av, /^function attackVehicle\(extra\)/);
  assert.match(av, /const aimSpot = typeof armorAimSpot === 'function' \? armorAimSpot\(extra\)/);
  assert.match(av, /const aimPenalty = armoredTarget && aimSpot\.loc \? aimSpot\.penalty : 0;/);
  assert.match(av, /accMod \+= stationaryTargetBonus \+ maneuveringTargetPenalty \+ gunRangeMod \+ aimPenalty;/);
  assert.match(av, /const loc = aimedLoc \|\| rollD6\(\);/);
  assert.match(av, /aim: aimSpot\.id/);
  assert.match(ACTIONS, /case 'vehicle': return attackVehicle\(extra\);/);
  assert.match(ACTIONS, /applyVehicleHitToEnemy\(enemy, h\.loc, h\.pen, res, shooterName, h\.aim \|\| null\)/);
  assert.match(ACTIONS, /processVehicleHit\(enemy, key, penMM, armorValue, shooterName \|\| '', aim \? \{ aim: aim \} : undefined\)/);
  assert.match(sliceFunction(HTML, 'prepareTacticalVehicleWeaponAndFire'), /aimLoc \? \{vehicleWeaponKey:uniqueKey, aimLoc:aimLoc\}/);
});

ok('меню прицела: кнопка ПТО и орудия машины — долгое нажатие / правый клик, обычный клик — авто', () => {
  const ctx = {console, Date, setTimeout, clearTimeout, ARMOR_AIM_HINT: 'Долгое нажатие — прицел', calls: []};
  vm.createContext(ctx);
  for (const name of ['mapAimButtonAttrs', 'mapAimClickSuppressed', 'mapAimTargetFromButton', 'mapAimFire', 'mapAimPressCancel', 'mapCloseAimMenu'])
    vm.runInContext(sliceFunction(ACTIONS, name), ctx);
  vm.runInContext(`var __mapAimSuppressUntil = 0, __mapAimPress = null;
    function mapAction(t, e) { calls.push(['action', t, e === undefined ? null : e]); }
    function selectSquad(i) { calls.push(['select', i]); }
    function prepareTacticalVehicleWeaponAndFire(k, t, a) { calls.push(['gun', k, t, a]); }`, ctx);
  const attrs = vm.runInContext("mapAimButtonAttrs({kind:'gun', squad:2, key:'k\"1', type:'tank_gun'})", ctx);
  assert.match(attrs, /oncontextmenu="return mapAimContextMenu\(event,this\)"/);
  assert.match(attrs, /onpointerdown="mapAimPressStart\(event,this\)"/);
  assert.match(attrs, /title="Долгое нажатие — прицел"/);
  assert.match(attrs, /data-aim-key="k&quot;1"/, 'ключ экранирован');
  assert.equal(vm.runInContext('mapAimClickSuppressed()', ctx), false, 'обычный клик не подавлен');
  vm.runInContext("mapAimFire({kind:'vehicle'}, 'auto'); mapAimFire({kind:'vehicle'}, 'hull'); mapAimFire({kind:'gun', squad:2, key:'K', type:'tank_gun'}, 'track')", ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.calls)), [['action', 'vehicle', null], ['action', 'vehicle', {aimLoc: 'hull'}],
    ['select', 2], ['gun', 'K', 'tank_gun', 'track']]);
  const buttons = sliceFunction(ACTIONS, 'mapVehicleFireButtons');
  assert.match(buttons, /gun && !disabled \? mapAimButtonAttrs\(\{kind:'gun'/);
  assert.match(buttons, /if\(mapAimClickSuppressed\(\)\)return;/);
  assert.match(ACTIONS, /def\.id === 'vehicle' && !reason \? mapAimButtonAttrs\(\{ kind: 'vehicle' \}\)/);
  assert.match(PREVIEW, /Долгое нажатие на кнопку выстрела — башня\/корпус\/ходовая/);
});

ok('снайпер по мехводу: 5 % (d20 = 20), выбит механик-водитель, машина обездвижена', () => {
  const ctx = armorCtx(); ctx.v = tank(); ctx.res = {killed: [], notes: []};
  assert.equal(vm.runInContext('armorSniperDriverRoll(20).hit', ctx), true);
  assert.equal(vm.runInContext('armorSniperDriverRoll(19).hit', ctx), false);
  assert.equal(vm.runInContext('armorSniperDriverChanceText()', ctx), '5 % (d20 = 20)');
  let hits = 0; for (let i = 0; i < 4000; i++) if (vm.runInContext('armorSniperDriverRoll().hit', ctx)) hits++;
  assert.ok(hits > 100 && hits < 320, `частота ~5 %: ${hits}/4000`);
  assert.equal(vm.runInContext('armorSniperDriverApply(v, res)', ctx), true);
  assert.equal(ctx.v.fighters[0].hp, 0);
  assert.equal(ctx.v.isImmobilized, true);
  assert.equal(ctx.v.fighters.filter(f => f.hp === 0).length, 1, 'гибнет только мехвод');
  assert.equal(vm.runInContext('armorSniperDriverTarget(v).ok', ctx), false, 'второй раз — мехвод уже выбит');
  assert.equal(vm.runInContext("armorSniperDriverTarget({name:'Пехота', fighters:[{name:'x', hp:3}]}).ok", ctx), false);
});

ok('снайпер: обычный выстрел по технике запрещён (в т.ч. открытая рубка), отдельная кнопка по мехводу', () => {
  assert.match(ACTIONS, /\{ id: 'sniper',\s+label: '🎯 Снайперский выстрел',\s+targets: 'infantry'/);
  assert.match(ACTIONS, /\{ id: 'sniperDriver',\s+label: '🎯 Снайпер: по мехводу',\s+targets: 'vehicle', small: true/);
  assert.match(ACTIONS, /case 'sniperDriver': return sniperDriverShot\(\);/);
  assert.match(ACTIONS, /def\.id === 'sniperDriver' && !mapActionVehicleTargetVisible\(\)/, 'кнопка видна, только когда есть машина');
  // ИИ-огнемёт остаётся единственным «пехотным» действием по открытой рубке.
  assert.match(ACTIONS, /const flameOpenTop = def\.id === 'flamethrower' && isVeh/);
  const shot = sliceFunction(HTML, 'sniperShot');
  assert.match(shot, /__t && \(__t\.armor \|\| __t\.isVehicle\)\) \{ log\('⛔ Снайпер не стреляет в рубку/);
  assert.ok(shot.indexOf('Снайпер не стреляет в рубку') < shot.indexOf('spendAP('), 'отказ до траты ОД');
  const driver = sliceFunction(HTML, 'sniperDriverShot');
  assert.match(driver, /armorSniperDriverTarget\(target\)/);
  assert.match(driver, /spendAP\(currentSquadIndex, 2\)/);
  assert.match(driver, /reportAttackOutcome\('sniperDriver'/);
  assert.match(PREVIEW, /sniperDriver: 'Шанс 5 %/);
});

function dotCtx(roll) {
  const ctx = {console, logs: [], spent: 0, currentTurn: 3, appData: {squads: [], map: {enemySquads: []}}};
  ctx.log = m => ctx.logs.push(String(m));
  ctx.rollD10 = () => roll;
  ctx.spendAP = (i, c) => { ctx.spent += c; return true; };
  ctx.getActionCost = () => 4;
  vm.createContext(ctx);
  vm.runInContext(['thermiteDotParts', 'tacticalSpendSabotageGrenades', 'tacticalSatchelDotAutoPart', 'tacticalDisableDotEmbrasureAt',
    'tacticalSatchelDotAttempt'].map(n => sliceFunction(HTML, n)).join('\n') +
    '\nvar DOT_SABOTAGE_GRENADES = 10, DOT_SATCHEL_SUCCESS_MIN = 5;', ctx);
  ctx.squad = {name: 'Штурмовики', grenades: 12, fighters: [{hp: 3}]};
  ctx.dot = {name: 'ДОТ Bosh', fighters: [{hp: 3}, {hp: 3}, {hp: 3}],
    crewInstances: [{weaponName: 'Пулемёт A', fighterIndices: [0]}, {weaponName: 'Пулемёт B', fighterIndices: [1]}, {weaponName: 'ПТО', fighterIndices: [2]}]};
  return ctx;
}
ok('связка по ДОТу: 10 гранат, d10 5+ — выбранная амбразура; промах — гранаты потрачены, ДОТ цел', () => {
  assert.match(HTML, /const DOT_SABOTAGE_GRENADES = 10;/);
  assert.match(HTML, /const DOT_SATCHEL_SUCCESS_MIN = 5;/);
  let ctx = dotCtx(5);
  let r = vm.runInContext("tacticalSatchelDotAttempt(squad, 0, dot, 'embrasure', 1)", ctx);
  assert.equal(r.success, true);
  assert.equal(ctx.dot.crewInstances[1].status, 'blinded', 'выведена именно выбранная амбразура 2');
  assert.equal(ctx.dot.crewInstances[0].status, undefined);
  assert.equal(ctx.squad.grenades, 2);
  assert.equal(ctx.spent, 4);
  ctx = dotCtx(4);
  r = vm.runInContext("tacticalSatchelDotAttempt(squad, 0, dot, 'door', null)", ctx);
  assert.equal(r.success, false);
  assert.equal(ctx.dot.dotDoorDestroyed, undefined, 'промах — дверь цела');
  assert.equal(ctx.squad.grenades, 2, 'промах — гранаты потрачены');
  assert.match(ctx.logs.join('\n'), /d10=4, нужно 5\+/);
  ctx = dotCtx(10);
  r = vm.runInContext("tacticalSatchelDotAttempt(squad, 0, dot, 'door', null)", ctx);
  assert.equal(r.success, true); assert.equal(ctx.dot.dotDoorDestroyed, true); assert.equal(ctx.dot.dotDoorBlownTurn, 3);
  ctx = dotCtx(10); ctx.squad.grenades = 9;
  r = vm.runInContext("tacticalSatchelDotAttempt(squad, 0, dot, 'door', null)", ctx);
  assert.equal(r.ok, false); assert.equal(ctx.spent, 0, 'меньше 10 гранат — ОД не тратятся'); assert.equal(ctx.squad.grenades, 9);
  ctx = dotCtx(10); ctx.dot.crewInstances[0].status = 'blinded';
  r = vm.runInContext("tacticalSatchelDotAttempt(squad, 0, dot, 'embrasure', 0)", ctx);
  assert.equal(r.ok, false, 'уже выведенную амбразуру не выбрать'); assert.equal(ctx.squad.grenades, 12);
  assert.equal(vm.runInContext('tacticalSatchelDotAutoPart(dot).embrasureIndex', ctx), 1, 'ИИ: первая живая амбразура');
  // 60 % на длинной серии
  let wins = 0;
  for (let roll = 1; roll <= 10; roll++) { const c = dotCtx(roll); if (vm.runInContext("tacticalSatchelDotAttempt(squad, 0, dot, 'door', null).success", c)) wins++; }
  assert.equal(wins, 6, 'd10 5+ — 6 из 10');
});

ok('связка по ДОТу: все пути через одно правило; выбор части в окне; ИИ — автоматически', () => {
  const satchel = sliceFunction(HTML, 'satchelCharge');
  assert.ok(satchel.indexOf('tacticalIsDotSquad(dotTarget)') < satchel.indexOf('prompt('), 'ДОТ — до запроса числа гранат');
  assert.ok(satchel.indexOf('tacticalIsDotSquad(dotTarget)') < satchel.indexOf('spendAP('), 'ДОТ — до траты ОД');
  assert.match(satchel, /!choice && !aiContext && typeof openSatchelDotPicker === 'function' && openSatchelDotPicker\(tIdx\)/);
  assert.match(satchel, /tacticalSatchelDotAttempt\(currentSquad, currentSquadIndex, dotTarget, part\.kind, part\.embrasureIndex\)/);
  assert.doesNotMatch(satchel, /count >= 3/, 'старое «3+ гранаты — дверь» убрано');
  assert.match(sliceFunction(HTML, 'sabotageDotEmbrasure'), /openSatchelDotPicker\(target\.index\)/);
  assert.match(sliceFunction(HTML, 'sabotageDotDoor'), /tacticalSatchelDotAttempt\(currentSquad, currentSquadIndex, target\.enemy, 'door', null\)/);
  assert.match(sliceFunction(HTML, 'openSatchelDotPicker'), /satchelDotCommitChoice\(dotIndex, part\.kind, part\.embrasureIndex\)/);
  assert.match(HTML, /Подорвать амбразуру ДОТа \(\$\{sabotageCost\} грн\., 60%\)/);
  assert.match(ACTIONS, /const satchelDot = def\.dotOk === true && !isVeh && mapActionEnemyIsDot\(enemy\);/);
  assert.match(ACTIONS, /по ДОТу нужна связка из \$\{need\} гранат/);
  assert.match(TAI, /action\.id === 'satchel' && typeof mapActionEnemyIsDot === 'function' && mapActionEnemyIsDot\(item\.squad\)/);
  assert.match(PREVIEW, /успех 60 % \(d10 5\+\)/);
});

ok('лес: велосипеды и мотоциклы верхом не заходят ни на оперативной карте, ни в бою', () => {
  const op = sliceFunction(HTML, 'getOpMoveCost');
  assert.match(op, /if \(isWheeledVehicle \|\| isAmphibious \|\| isBicycle \|\| isMotorcycle\) return Infinity;/);
  assert.doesNotMatch(op, /if \(isMotorcycle\) return 4;/);
  const tac = sliceFunction(HTML, 'getMovementCost');
  assert.match(tac, /if \(mountedCycle && \/forest\/\.test\(String\(terrainType \|\| ''\)\)\) return Infinity;/);
  assert.ok(tac.indexOf('mountedCycle && /forest/') < tac.indexOf('climbsOneLevel) {'), 'лес проверяется до подъёма');
  assert.doesNotMatch(tac, /case 'forest': return scooterRider/);
  assert.match(HTML, /Верхом в лес нельзя — сначала нажмите «🚲 Спешиться»/);
});

ok('иконки кнопок стрельбы: прицел — снайперский, пуля — стрелковое/пулемёты', () => {
  // Обычная кнопка и её disabled-вариант (обычные кавычки в шаблоне).
  assert.match(HTML, /openTargetModal\('smallArms'\)"><img src="images\/btn_attack_smallarms\.png"[^>]*>Стрелковое \/ Пулемёты<\/button>/,
    'иконка атаки у «Стрелковое / Пулемёты» (v13.271)');
  assert.match(HTML, /style="opacity:0\.5;"><img src="images\/btn_attack_smallarms\.png"[^>]*>Стрелковое \/ Пулемёты — недоступно/,
    'и у недоступной кнопки');
  // Снайперская кнопка — атрибуты в её фирменном экранировании \".
  assert.match(HTML, /<img src=\\"images\/btn_sniper_aim\.png\\"[^>]*>Снайперский выстрел<\/button>/,
    'прицел у «Снайперский выстрел»');
  // Обе картинки в precache service-worker (офлайн).
  const sw = read('service-worker.js');
  assert.match(sw, /\.\/images\/btn_sniper_aim\.png/, 'SW: прицел в precache');
  assert.match(sw, /\.\/images\/btn_small_arms\.png/, 'SW: пуля в precache');
});

console.log(`${passed}/11 v13.238 checks passed`);
