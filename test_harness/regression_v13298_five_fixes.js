'use strict';
// v13.298 (пять замечаний пользователя):
//  п.1 — в standalone онлайн-бою подпись хода в полосе раунда («ХОД ПРОТИВНИКА»)
//        обновляется и до standalone-ветки (раньше навсегда оставалось «ВАШ ХОД»);
//  п.2 — повторный тап по выбранному отряду и отпускание перетаскивания на своём
//        гексе выбор НЕ сбрасывают (снятие — явные ✖/Esc/панель);
//  п.3 — скоординированное подавление и подавление по гексу пишут supOut в
//        онлайн-snapshot (чужой снимок не стирает значок) и сразу перерисовывают карту;
//  п.4 — стрельбу отменить нельзя: снимок помечается blockUndo маркером атак,
//        кнопка отмены недоступна, обычная отмена работает как раньше;
//  п.5 — +15 к духу от штаба взвода начисляется при ВХОДЕ в зону (штаб подошёл
//        или отряд вошёл), без двойного начисления на границе той же фазы.
const fs = require('fs');
const path = require('path');
const { createSandbox, freshAppData } = require('./sandbox');
const { sliceFunction: extractFn, SRC, HTML } = require('./extract');
const ROOT = path.join(__dirname, '..');
const TR_SRC = fs.readFileSync(path.join(ROOT, 'js/tactical_run.js'), 'utf8');
const PL_SRC = fs.readFileSync(path.join(ROOT, 'js/placement.js'), 'utf8');
const MA_SRC = fs.readFileSync(path.join(ROOT, 'js/map_actions.js'), 'utf8');

let pass = 0;
const fails = [];
function ok(condition, name, extra) {
    if (condition) { pass++; console.log('  ✓ ' + name); }
    else { fails.push(name + (extra !== undefined ? ' → ' + extra : '')); console.log('  ✗ ' + name, extra === undefined ? '' : extra); }
}
function sandbox(prelude, ad) { return createSandbox(ad || freshAppData(), { prelude }); }

// ── п.1: подпись стороны хода в standalone ──
{
    const prelude = extractFn(TR_SRC, 'updateTacticalRoundUI') + `
var __standaloneUiCalls = 0;
var __activeSide = 'enemy';
function onlineStandaloneUpdateBattleUI() { __standaloneUiCalls++; }
function getTacticalBattleRecord() { return { pausedForOrders: false }; }
function getTacticalActiveSide() { return __activeSide; }
`;
    const s = sandbox(prelude);
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        appData.campaign.standaloneOnline = true;
        const el = document.getElementById('tacticalRoundSide');
        el.textContent = 'ВАШ ХОД';
        updateTacticalRoundUI();
        const enemyLabel = el.textContent;
        __activeSide = 'player';
        updateTacticalRoundUI();
        return { enemyLabel, playerLabel: el.textContent, standaloneCalls: __standaloneUiCalls };
    })())`));
    ok(res.enemyLabel === 'ХОД ПРОТИВНИКА', 'п.1: в standalone при ходе противника подпись — «ХОД ПРОТИВНИКА»', JSON.stringify(res));
    ok(res.playerLabel === 'ВАШ ХОД', 'п.1: при своём ходе подпись — «ВАШ ХОД»', JSON.stringify(res));
    ok(res.standaloneCalls >= 2, 'п.1: standalone-ветка UI по-прежнему вызывается', JSON.stringify(res));
}

// ── п.2: выбор не сбрасывается тапом по выбранному отряду ──
{
    let hha = '';
    try { hha = extractFn(HTML, 'handleHexAction'); } catch (e) { hha = ''; }
    ok(hha && !/mapDeselectSquad\(\)/.test(hha), 'п.2: handleHexAction больше не снимает выбор тапом по своему отряду');
    ok(/уже выбран/.test(hha), 'п.2: повторный тап по выбранному отряду показывает подсказку');
    ok(/keyD === curKey\.key/.test(PL_SRC), 'п.2: отпускание перетаскивания на своём гексе — только выбор, без хода/сброса');
    ok(/mapDeselectSquad\(\)/.test(MA_SRC), 'п.2: явное снятие выбора (✖/Esc/панель) сохранено');
}

// ── п.3: подавление по гексам — supOut + перерисовка ──
{
    const prelude = [
        extractFn(HTML, 'tacticalEnemySquadsOnTacticalHex'),
        extractFn(HTML, 'tacticalSuppressCoordinatedHexes'),
        extractFn(HTML, 'tacticalSuppressHexForSide')
    ].join('\n\n') + `
var COORDINATED_SUPPRESSION_HEXES = 2;
var currentTurn = 1;
var __supOut = [];
var __redraws = 0;
var __logs = [];
function log(m) { __logs.push(String(m)); }
function tacticalIsDotSquad() { return false; }
function markTacticalSuppressed(sq, side) { sq.suppressed = true; sq.suppressedBySide = side; return true; }
function mapActionMarkSuppressOut(name) { __supOut.push(name); }
function redrawMap() { __redraws++; }
function spawnTacticalCombatFx() {}
function saveData() {}
function getBattleSquadHex(grid, i, isEnemy) {
    const list = isEnemy ? (appData.map.enemySquads || []) : (appData.squads || []);
    const sq = list[i];
    return sq && sq._hex ? { key: sq._hex } : null;
}
`;
    const s = sandbox(prelude);
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const e1 = {name: 'Отделение А', fighters: [{hp: 3}], _hex: '1,1'};
        const e2 = {name: 'Отделение Б', fighters: [{hp: 3}], _hex: '2,2'};
        appData.map = { grid: { '1,1': {enemySquadIds: [0]}, '2,2': {enemySquadIds: [1]} }, enemySquads: [e1, e2] };
        appData.squads = [];
        const suppressed = tacticalSuppressCoordinatedHexes(['1,1', '2,2'], 4, 8);
        const afterCoord = { count: suppressed.length, flags: [!!e1.suppressed, !!e2.suppressed], supOut: __supOut.slice(), redraws: __redraws };
        __supOut.length = 0; __redraws = 0;
        e1.suppressed = false;
        tacticalSuppressHexForSide('1,1', 'player', 3, 6);
        return { afterCoord, hexSuppressed: !!e1.suppressed, hexSupOut: __supOut.slice(), hexRedraws: __redraws };
    })())`));
    ok(res.afterCoord.count === 2 && res.afterCoord.flags.every(Boolean),
        'п.3: скоординированное подавление помечает оба отряда', JSON.stringify(res));
    ok(res.afterCoord.supOut.includes('Отделение А') && res.afterCoord.supOut.includes('Отделение Б'),
        'п.3: скоординированное подавление пишет supOut обоих отрядов в snapshot', JSON.stringify(res));
    ok(res.afterCoord.redraws >= 1, 'п.3: карта перерисовывается сразу после скоординированного подавления', JSON.stringify(res));
    ok(res.hexSuppressed && res.hexSupOut.includes('Отделение А'),
        'п.3: подавление по одному гексу тоже пишет supOut', JSON.stringify(res));
}

// ── п.4: стрельбу отменить нельзя ──
{
    const prelude = [
        extractFn(HTML, 'pushTacticalUndoSnapshot'),
        extractFn(HTML, 'undoLastTacticalAction')
    ].join('\n\n') + `
var tacticalUndoStack = [];
var __tacticalUndoArmed = false;
var __tacticalUndoBlockArmed = false;
var actionPoints = {};
var currentSquadIndex = 0;
var currentTurn = 1;
var __infos = [];
var __logs = [];
function log(m) { __logs.push(String(m)); }
function mapActionInfo(m) { __infos.push(String(m)); }
function saveData() {}
function updateUI() {}
function redrawMap() {}
function renderMapActionPanel() {}
function renderSquadSelector() {}
function getTacticalActiveSide() { return 'player'; }
`;
    const s = sandbox(prelude);
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        appData.currentBattleId = 7;
        appData.squads = [{name: 'A', hp: 3, ammoSmall: 20}];
        appData.map = {grid: {'0,0': {}}, enemySquads: []};
        currentTurn = 1; currentSquadIndex = 0; actionPoints = {0: {ap: 5}};
        tacticalUndoStack.length = 0;
        // выстрел: маркер атаки взведён перед spendAP (как в mapRunAttack)
        __tacticalUndoBlockArmed = true;
        pushTacticalUndoSnapshot('действие');
        __tacticalUndoBlockArmed = false;
        appData.squads[0].hp = 1; appData.squads[0].ammoSmall = 10; actionPoints[0].ap = 3;
        const blockedShot = undoLastTacticalAction();
        const shotState = {hp: appData.squads[0].hp, ammo: appData.squads[0].ammoSmall};
        // обычное действие отменяется как раньше
        pushTacticalUndoSnapshot('перемещение');
        appData.squads[0].hp = 2; actionPoints[0].ap = 1;
        const allowed = undoLastTacticalAction();
        return { blockedShot, shotState, allowed, hp: appData.squads[0].hp, ap: actionPoints[0].ap, infos: __infos.slice() };
    })())`));
    ok(res.blockedShot === false && res.shotState.hp === 1 && res.shotState.ammo === 10,
        'п.4: отмена выстрела запрещена, состояние не откачено', JSON.stringify(res));
    ok(res.allowed === true && res.hp === 1 && res.ap === 3,
        'п.4: обычная отмена по-прежнему работает (откат к снимку после выстрела)', JSON.stringify(res));
    ok(res.infos.some(m => /Стрельбу отменить нельзя/.test(m)),
        'п.4: игроку видна причина отказа отмены стрельбы', JSON.stringify(res.infos));

    // кнопка отмены недоступна при blockUndo верхним снимком
    const btnSrc = extractFn(MA_SRC, 'mapUndoButtonMarkup');
    ok(/blockUndo/.test(btnSrc) && /disabled/.test(btnSrc),
        'п.4: кнопка отмены дизейблится при верхнем снимке-стрельбе');
    ok(/Отменить последнее действие/.test(btnSrc) && /undoLastTacticalAction\(\)/.test(btnSrc),
        'п.4: разметка кнопки сохраняет прежние маркеры');
}

// ── п.5: +15 при входе в зону штаба ──
{
    const prelude = [
        extractFn(HTML, 'tacticalPlatoonHqInRange'),
        extractFn(HTML, 'tacticalGrantPlatoonHqMoraleBoost'),
        extractFn(HTML, 'tacticalApplyPlatoonHqMoraleBoost'),
        extractFn(HTML, 'tacticalRefreshPlatoonHqMoraleZones')
    ].join('\n\n') + `
var TACTICAL_PLATOON_HQ_MORALE_BOOST = 15;
var __tacticalHqBoostPhaseSeq = 0;
var __logs = [];
function log(m) { __logs.push(String(m)); }
function tacticalIsHeadquartersSquad(s) { return !!(s && s.isHQ); }
function tacticalEnemyIsNeutralized(s) { return !!(s && (s.isDestroyed || s.isSurrendered || s.isRetreated)); }
function tacticalSquadsDistance(a, b) {
    if (!a || !b || !Array.isArray(a.hexPos) || !Array.isArray(b.hexPos)) return null;
    return Math.abs(a.hexPos[0] - b.hexPos[0]) + Math.abs(a.hexPos[1] - b.hexPos[1]);
}
function tacticalMoraleScale() { return 100; }
function updateUI() {}
function redrawMap() {}
`;
    const s = sandbox(prelude);
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const hq = {name: 'Штаб взвода', isHQ: true, opUnitName: 'Взвод 1', faction: 'X', hexPos: [5, 5], currentMorale: 90, fighters: [{hp: 3}]};
        const sub = {name: 'Отделение 1', opUnitName: 'Взвод 1', faction: 'X', hexPos: [9, 9], currentMorale: 40, fighters: [{hp: 3}]};
        appData.squads = [hq, sub];
        appData.map = {enemySquads: []};
        tacticalRefreshPlatoonHqMoraleZones('player');
        const far = sub.currentMorale;
        hq.hexPos = [8, 9]; // штаб подошёл вплотную — вход в зону
        tacticalRefreshPlatoonHqMoraleZones('player');
        const entered = sub.currentMorale;
        tacticalRefreshPlatoonHqMoraleZones('player');
        const twice = sub.currentMorale;
        tacticalApplyPlatoonHqMoraleBoost(); // граница той же фазы — без дубля
        const boundary1 = sub.currentMorale;
        tacticalApplyPlatoonHqMoraleBoost(); // следующая фаза — снова +15
        const boundary2 = sub.currentMorale;
        return { far, entered, twice, boundary1, boundary2 };
    })())`));
    ok(res.far === 40, 'п.5: вне зоны штаба дух не меняется', JSON.stringify(res));
    ok(res.entered === 55, 'п.5: при входе в зону штаба дух +15 сразу', JSON.stringify(res));
    ok(res.twice === 55, 'п.5: повторный пересчёт без движения бонус не дублирует', JSON.stringify(res));
    ok(res.boundary1 === 55, 'п.5: на границе той же фазы второго +15 нет', JSON.stringify(res));
    ok(res.boundary2 === 70, 'п.5: на границе следующей фазы зона снова даёт +15', JSON.stringify(res));
}

console.log(`regression v13.298 five fixes: ${pass} passed, ${fails.length} failed`);
if (fails.length) { console.log('FAILURES:\n' + fails.join('\n')); process.exit(1); }
console.log('ALL PASS');
