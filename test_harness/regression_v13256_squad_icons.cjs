'use strict';
// ⚡ v13.257 (тактика п.4 и п.11): «иконки отрядов на тактической карте: одна
// большая и на неё наслаиваются несколько маленьких» и «иконки уничтоженных
// мешаются, но нужна информация, где какой отряд был потерян».
//   Проверяем поведением (без браузера):
//   1) в раскладке гекса не больше четырёх иконок одного размера, остаток
//      уходит в счётчик «+N»;
//   2) уничтоженные, сдавшиеся и ушедшие отряды не занимают место в раскладке;
//   3) погибший отряд оставляет след потери: сторона, название, ход боя;
//   4) под иконками рисуется подложка (контраст на любой местности).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, sliceFunction, sliceConst} = require('./extract');

let pass = 0, fail = 0;
function ok(fn, name) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { fail++; console.error('✗ ' + name + ' — ' + e.message); }
}

const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function iconContext(squads, enemySquads) {
  const ctx = {
    console, Math, Number, String, JSON, Object, Array, Map, Set, Date,
    document: {},
    currentTurn: 5,
    log: () => {},
    appData: {squads, map: {grid: {}, enemySquads, activeSide: 'player'}},
    tacticalIsHeadquartersSquad: s => /штаб/i.test(s.name || ''),
    tacticalIsDotSquad: s => false,
    tacticalSquadIsFixedFortification: () => false,
    standaloneSetupShowsAllEnemies: () => true,
    tacticalShouldShowEnemyAt: () => true,
    getAP: () => 3,
    getCurrentBattleRecord: () => null,
    drawTacticalStatusIcon: () => true,
    redrawMap: () => {},
    setInterval: () => 1,
    clearInterval: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  // ⚡ v13.296 (п.4): метка гибели теперь зовёт тип обломка и дымовую анимацию.
  vm.runInContext('var __wreckSmokeTimer = null; var __wreckSmokeSeenAt = 0;', ctx);
  ['TACTICAL_HEX_ICON_MAX', 'tacticalSquadIconHidden', 'tacticalHexIconLayout', 'tacticalCellIconLayout',
    'tacticalRememberIconCenter', 'drawTacticalCellOverflow', 'tacticalMarkTacticalHexOccupied',
    'tacticalMarkTacticalSquadDestroyedHex', 'drawTacticalLossMark',
    'tacticalWreckKindOfSquad', 'tacticalWreckKindOfMark', 'drawTacticalWreckSilhouette', 'tacticalWreckSmokeKick', 'tacticalWreckSmokeActiveNow',
    // ⚡ v13.302: метка гибели и отрисовка зовут ещё и картинку обломка конкретной машины.
    'tacticalWreckImagePathOfText', 'tacticalWreckImageOfMark'].forEach(name => {
    const decl = name === 'TACTICAL_HEX_ICON_MAX' ? `const TACTICAL_HEX_ICON_MAX = 4;` : sliceFunction(HTML, name);
    vm.runInContext(decl, ctx);
  });
  vm.runInContext(sliceConst(HTML, 'TACTICAL_WRECK_IMAGE_RULES'), ctx);
  return ctx;
}

const live = (name) => ({name, fighters: [{hp: 2}, {hp: 2}]});
const dead = (name) => ({name, isDestroyed: true, status: 'destroyed', hexPos: [0, 0], fighters: [{hp: 0}]});

ok(() => {
  const ctx = iconContext([], []);
  const layout = vm.runInContext('tacticalHexIconLayout(7, 100, 100, 30)', ctx);
  assert.equal(layout.shown, 4, 'показано не больше четырёх иконок');
  assert.equal(layout.overflow, 3, 'остальные отряды — в счётчике «+3»');
  assert.equal(layout.positions.length, 4, 'позиций ровно по показанным иконкам');
  const single = vm.runInContext('tacticalHexIconLayout(1, 100, 100, 30)', ctx);
  assert.equal(single.positions.length, 1, 'один отряд в гексе — по центру');
  const crowd = vm.runInContext('tacticalHexIconLayout(4, 100, 100, 30)', ctx);
  assert.ok(crowd.iconSize <= layout.iconSize * 1.001, 'иконка толпы не крупнее одиночной: ' + crowd.iconSize + ' / ' + layout.iconSize);
}, 'раскладка гекса: не больше четырёх иконок, остаток — счётчик «+N»');

ok(() => {
  const enemy = [live('Отряд А'), dead('Отряд Б'), live('Отряд В'), Object.assign(live('Отряд Г'), {isSurrendered: true}),
    Object.assign(live('Отряд Д'), {isRetreated: true}), Object.assign(live('Отряд Е'), {fighters: [{hp: 0}]})];
  const ctx = iconContext([], enemy);
  const cell = {squadIds: [], enemySquadIds: [0, 1, 2, 3, 4, 5], markers: []};
  const icons = vm.runInContext(`tacticalCellIconLayout(${JSON.stringify(cell)}, 100, 100, 30, '4,4')`, ctx);
  assert.deepEqual(Array.from(icons.enemy), [0, 2], 'иконки только у живых: ' + JSON.stringify(Array.from(icons.enemy)));
  assert.equal(icons.overflow, 0, 'скрытые отряды не попадают и в счётчик');
}, 'иконки: уничтоженные, сдавшиеся и ушедшие отряды не занимают гекс');

ok(() => {
  const armoredWreck = Object.assign(dead('Танк'), {armor: {front: 5}, isVehicle: true});
  const enemy = [live('Отряд А'), dead('Отряд Б'), dead('Отряд В'), armoredWreck];
  const ctx = iconContext([], enemy);
  ctx.appData.map.grid['0,0'] = {squadIds: [], enemySquadIds: [1, 2, 3], markers: []};
  const marked = vm.runInContext(`(() => {
    const a = tacticalMarkTacticalSquadDestroyedHex(appData.map.enemySquads[1], 'enemy');
    const b = tacticalMarkTacticalSquadDestroyedHex(appData.map.enemySquads[2], 'enemy');
    const again = tacticalMarkTacticalSquadDestroyedHex(appData.map.enemySquads[1], 'enemy');
    const tank = tacticalMarkTacticalSquadDestroyedHex(appData.map.enemySquads[3], 'enemy');
    return {a, b, again, tank};
  })()`, ctx);
  assert.ok(marked.a && marked.b && marked.tank, 'след потери записан для всех отрядов, включая танк');
  const cell = ctx.appData.map.grid['0,0'];
  assert.ok(cell && Array.isArray(cell.tacticalLossMarks), 'на гексе есть журнал потерь');
  assert.equal(cell.tacticalLossMarks.length, 3, 'повторный вызов не дублирует запись, бронетехника добавляет отдельную: ' + JSON.stringify(cell.tacticalLossMarks));
  const tankMark = cell.tacticalLossMarks.find(mark => mark.name === 'Танк');
  assert.ok(tankMark && tankMark.armor && Number.isFinite(tankMark.wreckX) && Number.isFinite(tankMark.wreckY), 'позиция маркера остова сохранена в записи');
  assert.ok(cell.tacticalLossMarks.every(m => m.side === 'enemy' && Number(m.turn) === 5), 'в следе сторона и ход боя');
  assert.match(cell.tacticalLossMarks[0].name, /Отряд/, 'в следе название погибшего отряда');
  assert.equal(cell.tacticalDestroyedUnitSides.enemy, true, 'признак уничтоженного юнита на гексе сохранён');
}, 'гибель отряда: на гексе остаётся след потери с названием и ходом');

ok(() => {
  const texts = [];
  const ctx = iconContext([], []);
  ctx.ctx = {
    save() {}, restore() {}, beginPath() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, closePath() {},
    measureText: t => ({width: String(t).length * 6}),
    fillText: t => texts.push(String(t)), fillRect() {},
    set fillStyle(v) {}, set strokeStyle(v) {}, set font(v) {}, set lineWidth(v) {},
    set textAlign(v) {}, set textBaseline(v) {}, set globalAlpha(v) {}
  };
  vm.runInContext(`drawTacticalLossMark(ctx, 100, 100, 30, {tacticalLossMarks: [
    {side: 'player', name: 'Наш отряд', turn: 3},
    {side: 'player', name: 'Наш отряд 2', turn: 4},
    {side: 'enemy', name: 'Враг', turn: 5}
  ]})`, ctx);
  assert.ok(texts.includes('✝2'), 'потери игрока показаны с числом: ' + JSON.stringify(texts));
  assert.ok(texts.includes('☠'), 'потери противника показаны: ' + JSON.stringify(texts));
}, 'след потерь: крест своей стороны и череп противника с числом');

ok(() => {
  assert.match(HTML, /ctx\.fillStyle = 'rgba\(14,16,20,\.38\)'/, 'под иконками рисуется тёмная подложка');
  assert.match(HTML, /ctx\.arc\(pos\.x, pos\.y, cellIcons\.iconSize \* 0\.58/, 'подложка по кругу иконки');
  assert.match(HTML, /if \(typeof drawTacticalCellOverflow === 'function'\) drawTacticalCellOverflow\(ctx, cellIcons, x, y, size\)/,
    'счётчик «+N» вызывается из отрисовки гекса');
  assert.match(HTML, /if \(typeof drawTacticalLossMark === 'function'\) drawTacticalLossMark\(ctx, x, y, size, hexData\)/,
    'след потерь вызывается из отрисовки гекса');
}, 'отрисовка: подложка под иконками, счётчик и след потерь подключены');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
