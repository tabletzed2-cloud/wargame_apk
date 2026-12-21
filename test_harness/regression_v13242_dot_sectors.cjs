'use strict';
// v13.242: сектора амбразур ДОТов в одиночном бою —
//  • ДОТ без оперативной позиции хранит сектора в squad.weaponSectors, и они действуют в бою
//    (tacticalDotHasConfiguredSectors / tacticalDotCanFireAtTarget) для обеих сторон;
//  • по умолчанию амбразура смотрит на противника: обороняющийся ДОТ — на стороны входа,
//    иначе — на центр отрядов противника, иначе — на центр карты;
//  • «🎯 На карте»: клик по гексу задаёт ось точно на гекс, клик по гексу самого ДОТа — отказ.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, ROOT, sliceFunction, sliceConst} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const HEX = read('js/hexmaps.js');
const SETUP = read('js/battle_setup.js');
const PLACEMENT = read('js/placement.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const HEX_FNS = ['_cubeToPixel2D', '_hexCubeCoords', 'hexGridDistance', 'battleSquadHexGridSignature', 'battleSquadHexIndex', 'getBattleSquadHex', 'tacticalWeaponFireSector', 'tacticalDotHasConfiguredSectors',
  'dotSectorAxisHexKey', 'dotSectorAxisValid', 'dotSectorAxisVector', 'tacticalHexInFireSector', 'dotSectorWeaponKind', 'dotSectorWidthDeg',
  'tacticalDotWeaponCanTarget', 'tacticalDotCanFireAtTarget', 'operationalDotSectorAllows', 'initialDotSectorCrewEntries'];
function harness() {
  const ctx = {console, document: {getElementById: () => null}};
  vm.createContext(ctx);
  vm.runInContext(sliceConst(HEX, 'TACTICAL_FIRE_SECTOR_OPTIONS') + '\n' + sliceConst(HEX, 'DOT_FIRE_RANGE_HEXES') + '\n' + sliceConst(HEX, 'battleSquadHexIndexCache'), ctx);
  HEX_FNS.forEach(n => vm.runInContext(sliceFunction(HEX, n), ctx));
  vm.runInContext(`
    var grid = {}; for (let c = 0; c < 20; c++) for (let r = 0; r < 20; r++) grid[c + ',' + r] = {type: 'grass', squadIds: [], enemySquadIds: []};
    var WEAPONS = [{name: 'Расчёт ПТО Bohler M37', type: 'at_gun'}, {name: 'Пулемёт', type: 'mg'}];
    function getFactionCrewWeapons() { return WEAPONS; }
    var setup = {attackerSide: 'enemy', entryDirs: ['W'], step: 'placement'};
    var appData = {squads: [], map: {grid, enemySquads: []}, _standaloneSetup: setup};
    function standaloneSetupState() { return setup; }
    function standaloneWizardActive() { return true; } function standaloneWizardStep() { return setup.step; }
    function saveData() {} function redrawMap() {} function renderStandaloneSetupPanel() {} function setMapMode(m) { appData.map.mode = m; }
    function tacticalIsDotSquad(s) { return /ДОТ/.test(s.name); }
    function dot(name) { return {name, crewInstances: [{weaponName: 'Расчёт ПТО Bohler M37'}, {weaponName: 'Пулемёт'}, {weaponName: 'Пулемёт'}], fighters: [{hp: 3}]}; }
    function put(side, idx, key) { const f = side === 'enemy' ? 'enemySquadIds' : 'squadIds'; Object.values(grid).forEach(c => { c[f] = c[f].filter(x => x !== idx); }); grid[key][f].push(idx); }
  `, ctx);
  ['standaloneIsDotSquad', 'standaloneDotSectorEntries', 'standaloneDotList', 'standaloneDotSquad', 'standaloneDotHexKey', 'standaloneDotDefaultAxis',
    'standaloneEnsureDotSectors', 'standaloneEnsureAllDotSectors', 'standaloneDotSectorPickActive', 'standaloneDotSectorRefresh', 'standaloneSetDotSector',
    'standaloneResetDotSectors', 'standaloneBeginDotSectorPick', 'standaloneDotSectorPickApply'].forEach(n => vm.runInContext(sliceFunction(SETUP, n), ctx));
  return ctx;
}
const run = (ctx, code) => JSON.parse(JSON.stringify(vm.runInContext(code, ctx) ?? null));

ok('сектора в отряде (без оперативной позиции) действуют для своих и противника', () => {
  const ctx = harness();
  run(ctx, `appData.squads = [dot('ДОТ Bosh')]; appData.map.enemySquads = [{name: 'Пехота', fighters: [{hp: 3}]}]; put('player', 0, '10,10'); put('enemy', 0, '7,10');`);
  assert.equal(run(ctx, 'tacticalDotHasConfiguredSectors(appData.squads[0])'), false, 'без секторов — без ограничений');
  assert.equal(run(ctx, `tacticalDotCanFireAtTarget(0, 0, [1], 'player')`), true);
  run(ctx, `appData.squads[0].weaponSectors = {'0': 'e', '1': 'e', '2': '10,5'};`);
  assert.equal(run(ctx, 'tacticalDotHasConfiguredSectors(appData.squads[0])'), true);
  assert.equal(run(ctx, `tacticalDotCanFireAtTarget(0, 0, [1], 'player')`), false, 'цель на западе — вне сектора «восток»');
  run(ctx, `put('enemy', 0, '13,10');`);
  assert.equal(run(ctx, `tacticalDotCanFireAtTarget(0, 0, [1], 'player')`), true, 'на востоке — в секторе');
  run(ctx, `put('enemy', 0, '10,6');`);
  assert.equal(run(ctx, `tacticalDotCanFireAtTarget(0, 0, [2], 'player')`), true, 'ось на гекс 10,5 — цель к северу в секторе');
  assert.equal(run(ctx, `tacticalDotCanFireAtTarget(0, 0, [1], 'player')`), false);
  // ДОТ противника — та же проверка со стороны ИИ.
  run(ctx, `appData.map.enemySquads = [Object.assign(dot('ДОТ Bosh'), {weaponSectors: {'0': 'w'}})]; appData.squads = [{name: 'Пехота', fighters: [{hp: 3}]}];
    Object.values(grid).forEach(c => { c.squadIds = []; c.enemySquadIds = []; }); put('enemy', 0, '10,10'); put('player', 0, '13,10');`);
  assert.equal(run(ctx, `tacticalDotCanFireAtTarget(0, 0, [0], 'enemy')`), false, 'ИИ: цель вне сектора орудия');
  run(ctx, `put('player', 0, '6,10');`);
  assert.equal(run(ctx, `tacticalDotCanFireAtTarget(0, 0, [0], 'enemy')`), true);
  // Оперативная карта: отряд с секторами в squad.weaponSectors не теряет право огня.
  assert.equal(run(ctx, `operationalDotSectorAllows({col: 5, row: 5, squads: [Object.assign(dot('ДОТ'), {weaponSectors: {'0': 'e'}})]}, 7, 5)`), true);
});

ok('по умолчанию — на противника: стороны входа / его отряды / центр', () => {
  const ctx = harness();
  run(ctx, `appData.squads = [dot('ДОТ Bosh')]; put('player', 0, '15,10'); appData.map.enemySquads = [{name: 'Пехота', fighters: [{hp: 3}]}];`);
  // Мы обороняемся, вход атакующего — запад.
  assert.equal(run(ctx, `standaloneEnsureDotSectors('player', 0)`), true);
  assert.deepEqual(run(ctx, 'appData.squads[0].weaponSectors'), {'0': '0,10', '1': '0,10', '2': '0,10'});
  assert.equal(run(ctx, `standaloneEnsureDotSectors('player', 0)`), false, 'заданные сектора не трогает');
  run(ctx, `appData.squads[0].weaponSectors['1'] = 'ne';`);
  assert.equal(run(ctx, `standaloneEnsureAllDotSectors()`), 0);
  assert.equal(run(ctx, 'appData.squads[0].weaponSectors[1]'), 'ne');
  // Вход с северо-востока и востока — среднее краёв.
  run(ctx, `setup.entryDirs = ['E']; put('player', 0, '5,5');`);
  assert.equal(run(ctx, `standaloneDotDefaultAxis('player', 0)`), '19,10');
  // Атакующий ДОТ (редко) — на отряды противника; противника нет на карте — на центр.
  run(ctx, `setup.attackerSide = 'player';`);
  assert.equal(run(ctx, `standaloneDotDefaultAxis('player', 0)`), '10,10', 'центр карты');
  run(ctx, `put('enemy', 0, '16,2');`);
  assert.equal(run(ctx, `standaloneDotDefaultAxis('player', 0)`), '16,2', 'центр отрядов противника');
  // ДОТ противника обороняется от нас (вход — запад): смотрит на запад.
  run(ctx, `setup.entryDirs = ['W']; appData.map.enemySquads = [dot('ДОТ Van Hees')]; appData.squads = [{name: 'Пехота', fighters: [{hp: 3}]}];
    Object.values(grid).forEach(c => { c.squadIds = []; c.enemySquadIds = []; }); put('enemy', 0, '14,4');`);
  assert.equal(run(ctx, `standaloneDotDefaultAxis('enemy', 0)`), '0,10');
  // Неразмещённый ДОТ секторов не получает.
  run(ctx, `appData.squads.push(dot('ДОТ Bosh 2'));`);
  assert.equal(run(ctx, `standaloneEnsureDotSectors('player', 1)`), false);
  assert.equal(run(ctx, 'appData.squads[1].weaponSectors || null'), null);
});

ok('ширина сектора — по типу ДОТа и оружия', () => {
  const ctx = harness();
  assert.deepEqual(run(ctx, `[0,1,2].map(i => dotSectorWidthDeg(dot('ДОТ Bosh'), i))`), [90, 60, 60]);
  assert.deepEqual(run(ctx, `[0,1].map(i => dotSectorWidthDeg(dot('ДОТ Van Hees'), i))`), [360, 90]);
});

ok('«🎯 На карте»: ось точно на гекс, гекс ДОТа — отказ, повторное нажатие — отмена', () => {
  const ctx = harness();
  run(ctx, `appData.squads = [dot('ДОТ Bosh')]; put('player', 0, '10,10'); appData.map.mode = 'place';`);
  assert.equal(run(ctx, `standaloneDotSectorPickApply('3,3')`), false, 'вне режима выбора клик не перехватывается');
  run(ctx, `standaloneBeginDotSectorPick('player', 0, 2)`);
  assert.equal(run(ctx, 'appData.map.mode'), 'view', 'режим расстановки снят — клик не ставит отряд');
  assert.deepEqual(run(ctx, 'appData.map.dotSectorPick'), {side: 'player', idx: 0, crew: 2});
  assert.equal(run(ctx, `standaloneDotSectorPickApply('10,10')`), true, 'клик по гексу ДОТа перехвачен…');
  assert.ok(run(ctx, 'appData.map.dotSectorPick'), '…но ось не задана, выбор продолжается');
  assert.equal(run(ctx, `standaloneDotSectorPickApply('14,3')`), true);
  assert.equal(run(ctx, 'appData.squads[0].weaponSectors[2]'), '14,3');
  assert.equal(run(ctx, 'appData.map.dotSectorPick'), null);
  run(ctx, `standaloneBeginDotSectorPick('player', 0, 1); standaloneBeginDotSectorPick('player', 0, 1);`);
  assert.equal(run(ctx, 'appData.map.dotSectorPick'), null, 'повторное нажатие отменяет выбор');
  assert.equal(run(ctx, `standaloneSetDotSector('player', 0, 1, 'sw')`), true);
  assert.equal(run(ctx, `standaloneSetDotSector('player', 0, 1, 'bogus')`), false);
  assert.equal(run(ctx, 'appData.squads[0].weaponSectors[1]'), 'sw');
  assert.equal(run(ctx, `standaloneResetDotSectors('player', 0)`), true);
  assert.deepEqual(run(ctx, 'appData.squads[0].weaponSectors'), {'0': '0,10', '1': '0,10', '2': '0,10'});
  run(ctx, `setup.step = 'battle'; appData.map.dotSectorPick = {side: 'player', idx: 0, crew: 1};`);
  assert.equal(run(ctx, `standaloneDotSectorPickActive()`), false, 'после подготовки режим не действует');
});

ok('сектора амбразур настраиваются в placement UI онлайн-отдельного боя', () => {
  const ctx = harness();
  run(ctx, `standaloneWizardActive = () => false; appData.campaign = {standaloneOnline:true}; appData.currentBattleId = 41;
    var onlineBattle = {placement:{phase:'placing',playerReady:false}}; function getCurrentBattleRecord(){return onlineBattle;}
    appData.map.dotSectorPick = {side:'player',idx:0,crew:0};`);
  assert.equal(run(ctx, 'standaloneDotSectorPickActive()'), true);
  run(ctx, 'onlineBattle.placement.playerReady = true');
  assert.equal(run(ctx, 'standaloneDotSectorPickActive()'), false, 'после готовности своей расстановки сектор уже не меняется');
  assert.match(PLACEMENT, /standaloneWizardRenderDotSectors\(el\)/);
  assert.match(SETUP, /const onlineStandalone = !!appData\?\.campaign\?\.standaloneOnline/);
});

ok('связка: клик карты, расстановка, старт боя, слой карты', () => {
  assert.match(HTML, /if \(typeof standaloneDotSectorPickApply === 'function' && standaloneDotSectorPickApply\(key\)\) return;/);
  assert.match(HTML, /standaloneEnsureAllDotSectors\(\)/);
  assert.match(HTML, /drawStandaloneDotSectorOverlay\(ctx, size\)/);
  assert.match(HTML, /standaloneWizardRefreshDotSectors\(\)/);
  assert.match(PLACEMENT, /standaloneDotSectorPickActive\(\)\) return;/);
  assert.match(SETUP, /standaloneWizardRenderDotSectors\(body\);/);
});

console.log(`regression v13.242 DOT sectors: ${passed}/5 passed`);
