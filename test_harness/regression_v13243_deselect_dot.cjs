'use strict';
// v13.243:
//  1. Снять выбор с отряда (одиночный бой и тактика): плашка «✖ Снять выбор» поверх карты,
//     «✖» в шапке панели, повторное нажатие на выбранный отряд, Esc.
//  2. Обычные орудия и миномёты не повреждают ДОТ и его расчёт (игрок, ИИ, обстрел гекса,
//     подорванная дверь). САУ и налёт САУ выводят амбразуру только на d10 = 10 (расчёт цел);
//     миномётный налёт ДОТу не вредит.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, ROOT, sliceFunction} = require('./extract');
const MA = fs.readFileSync(path.join(ROOT, 'js/map_actions.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'css/player_ui.css'), 'utf8');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const norm = v => JSON.parse(JSON.stringify(v));

function deselectCtx() {
  const calls = [];
  const ctx = {console, calls, document: {querySelector: () => null, getElementById: () => null}};
  vm.createContext(ctx);
  vm.runInContext(`
    var appData = {squads: [{name: 'A'}, {name: 'B'}], map: {grid: {}, mode: 'move', selectedMoveSquadIdx: 0,
      pendingMapAttack: {type: 'smallArms'}, pendingArtilleryCall: {}, pendingTargetHex: '3,3', reachableHexes: ['1,1'], reachableCosts: {}}};
    var currentBattleId = null, inStandaloneBattle = true, hexEditorState = null, wizard = false;
    appData.currentBattleId = null;
    function standaloneWizardActive() { return wizard; }
    function mapCloseQuickActionMenu() { calls.push('closeMenu'); }
    function mapActionInfo(t) { calls.push('info:' + t); }
    function renderMapActionPanel() { calls.push('render'); }
    function redrawMap() { calls.push('redraw'); }
    function closeTacticalSquadSummary() { calls.push('closeSummary'); }
    function mapCancelAction() { calls.push('cancel'); appData.map.pendingMapAttack = null; appData.map.pendingArtilleryCall = null; }
  `, ctx);
  ['mapActionSelectedIdx', 'mapDeselectSquad', 'mapSelectionChipVisible', 'mapSelectionEscape'].forEach(n => vm.runInContext(sliceFunction(MA, n), ctx));
  return ctx;
}

ok('mapDeselectSquad: выбор, маршруты и режимы «ждём гекс» сброшены, подсказка показана', () => {
  const ctx = deselectCtx();
  vm.runInContext('mapDeselectSquad()', ctx);
  const m = norm(vm.runInContext('appData.map', ctx));
  assert.equal(m.selectedMoveSquadIdx, null);
  assert.equal(m.pendingMapAttack, null); assert.equal(m.pendingArtilleryCall, null); assert.equal(m.pendingTargetHex, null);
  assert.deepEqual(m.reachableHexes, []);
  assert.equal(m.mode, 'move', 'режим карты не меняется — следующее нажатие на свой отряд выбирает его');
  assert.ok(ctx.calls.some(c => /^info:✖ Выбор снят/.test(c)));
  assert.ok(ctx.calls.includes('closeSummary') && ctx.calls.includes('render') && ctx.calls.includes('redraw'));
  ctx.calls.length = 0;
  vm.runInContext('mapDeselectSquad()', ctx);
  assert.ok(!ctx.calls.some(c => /^info:/.test(c)), 'без выбора подсказка не повторяется');
});

ok('плашка видна только в бою, при выбранном отряде и не во время подготовки', () => {
  const ctx = deselectCtx();
  assert.equal(vm.runInContext('mapSelectionChipVisible()', ctx), true);
  vm.runInContext('wizard = true', ctx);
  assert.equal(vm.runInContext('mapSelectionChipVisible()', ctx), false, 'подготовка одиночного боя');
  vm.runInContext('wizard = false; inStandaloneBattle = false', ctx);
  assert.equal(vm.runInContext('mapSelectionChipVisible()', ctx), false, 'не в бою');
  vm.runInContext('appData.currentBattleId = "b1"', ctx);
  assert.equal(vm.runInContext('mapSelectionChipVisible()', ctx), true, 'тактический бой кампании');
  vm.runInContext('appData.map.mode = "place"', ctx);
  assert.equal(vm.runInContext('mapSelectionChipVisible()', ctx), false, 'режим расстановки');
  vm.runInContext('appData.map.mode = "move"; appData.map.selectedMoveSquadIdx = null', ctx);
  assert.equal(vm.runInContext('mapSelectionChipVisible()', ctx), false, 'ничего не выбрано');
});

ok('Esc: сначала отменяет выбор цели, затем снимает выбор; поля ввода и диалоги не трогает', () => {
  const ctx = deselectCtx();
  const ev = extra => `({key: 'Escape', defaultPrevented: false, target: {tagName: 'CANVAS'}, preventDefault() { this.defaultPrevented = true; }, ${extra || ''}})`;
  assert.equal(vm.runInContext(`mapSelectionEscape(${ev()})`, ctx), true);
  assert.ok(ctx.calls.includes('cancel'));
  assert.equal(vm.runInContext('appData.map.selectedMoveSquadIdx', ctx), 0, 'отряд ещё выбран');
  assert.equal(vm.runInContext(`mapSelectionEscape(${ev()})`, ctx), true);
  assert.equal(vm.runInContext('appData.map.selectedMoveSquadIdx', ctx), null);
  vm.runInContext('appData.map.selectedMoveSquadIdx = 1', ctx);
  assert.equal(vm.runInContext(`mapSelectionEscape(${ev("target: {tagName: 'INPUT'}")})`, ctx), false, 'в поле ввода Esc не снимает выбор');
  assert.equal(vm.runInContext(`mapSelectionEscape(Object.assign(${ev()}, {defaultPrevented: true}))`, ctx), false, 'Esc уже обработан (закрыта шторка)');
  assert.equal(vm.runInContext(`mapSelectionEscape(Object.assign(${ev()}, {key: 'Enter'}))`, ctx), false);
  vm.runInContext('document.querySelector = () => ({})', ctx);
  assert.equal(vm.runInContext(`mapSelectionEscape(${ev()})`, ctx), false, 'открыт диалог');
  assert.equal(vm.runInContext('appData.map.selectedMoveSquadIdx', ctx), 1);
});

ok('карта: повторное нажатие на выбранный отряд НЕ снимает выбор (v13.298 п.2); снятие — плашка, «✖» в шапке, Esc', () => {
  const hha = sliceFunction(HTML, 'handleHexAction');
  assert.match(hha, /tappedIdx === selectedIdx && \(squadIds\.length <= 1 \|\| tappedExact\)/, 'ветка повторного нажатия на выбранный отряд на месте');
  assert.doesNotMatch(hha, /mapDeselectSquad\(\)/, 'тап по выбранному отряду выбор не сбрасывает');
  assert.match(hha, /уже выбран/, 'показывается подсказка вместо сброса выбора');
  assert.match(hha, /mapSelectSquadOnMap\(tappedIdx, key\)/, 'нажатие на другой свой отряд в том же гексе выбирает его');
  assert.match(HTML, /mapSelectionChipSync === 'function'\) mapSelectionChipSync\(\)/, 'плашка синхронизируется при отрисовке карты');
  const panel = sliceFunction(MA, 'renderMapActionPanel');
  assert.match(panel, /mapSelectionChipSync\(\)/);
  assert.match(panel, /class="map-deselect-head" onclick="mapDeselectSquad\(\)"/);
  assert.match(MA, /document\.addEventListener\('keydown', mapSelectionEscape\)/);
  assert.match(CSS, /\.tactical-selection-chip \{ position: sticky;/);
});

function dotCtx() {
  const logs = [];
  const ctx = {console, logs, log: t => logs.push(t), Math};
  vm.createContext(ctx);
  vm.runInContext(MA.match(/var MAP_ACTION_LOC_KEYS = .*;/)[0] + '\n' + MA.match(/var MAP_ORDNANCE_DOT_IMMUNE_REASON = .*;/)[0], ctx);
  ['mapActionEnemyIsVehicle', 'mapActionEnemyIsDot', 'mapOrdnanceSkipsDot', 'mapActionTacticalSide', 'applyDamagePointsToEnemy', 'applyVehicleHitToEnemy',
    'mapActionApplyAreaDamage', 'mapActionEnemyAlive'].forEach(n => vm.runInContext(sliceFunction(MA, n), ctx));
  vm.runInContext(`
    function tacticalIsDotSquad(s) { return /ДОТ/.test(s.name); }
    function mapActionSideOfSquad() { return 'enemy'; }
    var appData = null;
    function mk(name, n, door) { return {name, dotDoorDestroyed: !!door, fighters: Array.from({length: n}, (_, i) => ({name: 'f' + i, hp: 3, maxHp: 3}))}; }
    var occupants = [];
    function mapActionAreaOccupantsAtTarget() { return occupants; }
    function newRes(kind) { return {kind, damage: 0, killed: [], wounded: [], notes: []}; }
  `, ctx);
  return ctx;
}

ok('обстрел гекса орудиями: ДОТ (даже с подорванной дверью) не делит урон, пехота получает весь', () => {
  const ctx = dotCtx();
  const out = norm(vm.runInContext(`
    const dot = mk('ДОТ Bosh', 4, true), inf = mk('Пехота', 4);
    occupants = [dot, inf];
    const res = newRes('ordnance');
    mapActionApplyAreaDamage(0, 6, res, {ordnance: true});
    ({dot: dot.fighters.map(f => f.hp), inf: inf.fighters.reduce((n, f) => n + f.hp, 0), dmg: res.damage, target: res.target})
  `, ctx));
  assert.deepEqual(out.dot, [3, 3, 3, 3], 'расчёт ДОТа цел');
  assert.equal(out.inf, 12 - 6); assert.equal(out.dmg, 6);
  assert.doesNotMatch(out.target, /ДОТ/);
  // Гранаты (не орудия) после подрыва двери по-прежнему ранят расчёт.
  const gren = norm(vm.runInContext(`
    const d2 = mk('ДОТ Bosh', 2, true); occupants = [d2];
    const r2 = newRes('grenades'); mapActionApplyAreaDamage(0, 2, r2, {}); d2.fighters.map(f => f.hp)
  `, ctx));
  assert.notDeepEqual(gren, [3, 3], 'гранаты после подрыва двери ранят расчёт');
});

ok('бронебойный снаряд по ДОТу урона не наносит; связка — по-прежнему считается', () => {
  const ctx = dotCtx();
  const out = norm(vm.runInContext(`
    const dot = mk('ДОТ Van Hees', 3, true), inf = mk('Пехота', 3);
    applyVehicleHitToEnemy(dot, 2, 60, newRes('vehicle'), 'ПТО');
    applyVehicleHitToEnemy(inf, 2, 60, newRes('vehicle'), 'ПТО');
    const sat = mk('ДОТ Van Hees', 3, true); applyVehicleHitToEnemy(sat, 2, 60, newRes('satchel'), 'Связка');
    ({dot: dot.fighters.map(f => f.hp), inf: inf.fighters.reduce((n, f) => n + f.hp, 0), sat: sat.fighters.reduce((n, f) => n + f.hp, 0)})
  `, ctx));
  assert.deepEqual(out.dot, [3, 3, 3]);
  assert.equal(out.inf, 8, 'по пехоте — 1 урон');
  assert.equal(out.sat, 8, 'связка после подрыва двери — как раньше');
});

ok('правило подключено: цель, стрельба, итог, ИИ, артиллерия', () => {
  const evalSrc = sliceFunction(MA, 'mapActionEvalTarget');
  assert.match(evalSrc, /def\.id === 'ordnance' && mapActionEnemyIsDot\(enemy\) && !mapOrdnanceCanStrikeDot\(shooters\[shooterIdx\]\)\) \{\s*out\.reason = MAP_ORDNANCE_DOT_IMMUNE_REASON/,
    'ДОТ не цель «Орудия / миномёты» — и для ИИ (selectShot берёт цели через mapActionEvalTarget)');
  const ord = sliceFunction(HTML, 'attackOrdnance');
  const guard = ord.indexOf('ordnanceSkipsDot(ordnanceTarget)'), spend = ord.indexOf('spendAP(currentSquadIndex');
  assert.ok(guard > 0 && guard < spend, 'отказ по ДОТу — до списания ОД и снарядов');
  assert.match(ord, /areaOccupants = areaFireMode \? allTargetHexOccupants\.filter\(s => !ordnanceSkipsDot\(s\)\)/);
  const rep = sliceFunction(MA, 'reportAttackOutcome');
  assert.match(rep, /mapActionApplyAreaDamage\(idx, data\.damage, res, \{ mortar: isMortar, ordnance: true \}\)/);
  assert.match(rep, /else if \(mapOrdnanceSkipsDot\(enemy\)\) \{/);
  // Решение игрока: артобстрел и САУ амбразуры повреждают — и выведенная амбразура молчит.
  const arty = sliceFunction(HTML, 'tacticalArtilleryResolveCall');
  assert.match(arty, /if \(!call\.isSau\) \{\s*log\(`[^`]*миномётный налёт ДОТу не вредит/, 'миномётный налёт ДОТу не вредит');
  assert.match(arty, /embRoll < TACTICAL_ARTY_SAU_DOT_EMBRASURE_ROLL/, 'налёт САУ — бросок d10 по амбразуре');
  assert.match(arty, /tacticalDisableDotEmbrasure\(dot, `Налёт САУ «\$\{call\.batteryName\}»: снаряд повредил амбразуру ДОТа/, 'налёт САУ ослепляет расчёт амбразуры');
  assert.match(HTML, /const TACTICAL_ARTY_SAU_DOT_EMBRASURE_ROLL = 10;/, 'налёт САУ — только на 10');
  assert.match(ord, /sauVsDot = /, 'САУ стреляет по ДОТу');
  assert.match(rep, /mapOrdnanceSkipsDot\(enemy\) && mapOrdnanceCanStrikeDot\(shooter\)\) \{\s*mapSauStrikeDotEmbrasures/);
  const knock = sliceFunction(MA, 'mapActionHeGunKnockout');
  assert.match(knock, /mapActionEnemyIsDot\(enemy\)\) return null/, 'осколочные не выбивают орудия ДОТа');
});

ok('САУ: попадание по ДОТу выводит амбразуру только на d10 = 10, расчёт цел; другие орудия — нет', () => {
  const ctx = dotCtx();
  vm.runInContext(MA.match(/var MAP_SAU_DOT_EMBRASURE_ROLL = .*;/)[0], ctx);
  ['mapOrdnanceCanStrikeDot', 'mapSauStrikeDotEmbrasures'].forEach(n => vm.runInContext(sliceFunction(MA, n), ctx));
  vm.runInContext(sliceFunction(HTML, 'tacticalDisableDotEmbrasure'), ctx);
  vm.runInContext(`
    function getFactionCrewWeapons() { return [{name: 'ПТО', type: 'at_gun'}, {name: 'Пулемёт', type: 'mg'}]; }
    function dotWithCrews() { const d = mk('ДОТ Bosh', 6, false); d.crewInstances = [{weaponName: 'ПТО', fighterIndices: [0, 1]}, {weaponName: 'Пулемёт', fighterIndices: [2, 3]}, {weaponName: 'Пулемёт', fighterIndices: [4, 5]}]; return d; }
    var rolls = [];
    function rollD10() { return rolls.shift(); }
  `, ctx);
  assert.equal(vm.runInContext(`mapOrdnanceCanStrikeDot({name: 'САУ Brugge №1 · 1'})`, ctx), true);
  assert.equal(vm.runInContext(`mapOrdnanceCanStrikeDot({name: 'x', type: 'sau_battery'})`, ctx), true);
  assert.equal(vm.runInContext(`mapOrdnanceCanStrikeDot({name: 'Легкий танк CL/39 №1'})`, ctx), false);
  assert.equal(vm.runInContext(`mapOrdnanceCanStrikeDot({name: 'Миномет 82-мм №1'})`, ctx), false);
  const out = norm(vm.runInContext(`
    const d = dotWithCrews(); rolls = [5, 9, 10, 10]; const res = newRes('ordnance');
    const n = mapSauStrikeDotEmbrasures(d, 4, res, 'САУ Brugge');
    ({n, status: d.crewInstances.map(c => c.status || ''), hp: d.fighters.map(f => f.hp), emb: d.embrasuresDisabled, note: res.notes[0]})
  `, ctx));
  assert.equal(out.n, 2, 'd10 5 и 9 — амбразура цела (калибр мал), два раза 10 — две амбразуры');
  assert.deepEqual(out.status, ['', 'blinded', 'blinded'], 'сначала пулемётные амбразуры');
  assert.equal(out.emb, 2);
  assert.deepEqual(out.hp, [3, 3, 3, 3, 3, 3], 'расчёт цел');
  assert.match(out.note, /выведено амбразур — 2/);
  const miss = norm(vm.runInContext(`const d3 = dotWithCrews(); rolls = [9]; const r3 = newRes('ordnance'); ({n: mapSauStrikeDotEmbrasures(d3, 1, r3, 'САУ'), emb: d3.embrasuresDisabled || 0, note: r3.notes[0]})`, ctx));
  assert.equal(miss.n, 0); assert.equal(miss.emb, 0); assert.match(miss.note, /амбразуры ДОТа целы \(d10=9, нужно 10\)/);
  assert.equal(vm.runInContext('MAP_SAU_DOT_EMBRASURE_ROLL', ctx), 10);
});

console.log(`regression v13.243 deselect + DOT gun immunity: ${passed}/8 passed`);
