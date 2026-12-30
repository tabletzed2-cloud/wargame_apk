'use strict';
// v13.296 (замечания по тактическому бою и отдельному онлайн-бою):
//  п.1 — меню гида обучения перетаскивается за шапку (мышь/сенсор);
//  п.2 — удалённое перемещение противника идёт по маршруту гексов (BFS), а не телепортом/по прямой;
//  п.3 — отмену действия запрещает вскрытие врага/своего отряда (анти-разведка), обычная отмена работает;
//  п.4 — подбитая техника: горизонтальные силуэты по типу сверху + анимированный дым без поворота;
//        дальность по умолчанию — максимальная по отряду, ручной выбор сохранён;
//  п.5 — связка гранат: подсказка и дефолт размера под броню выбранной цели;
//  п.6 — в идущем отдельном онлайн-бою нет standalone-панели, сдача/ничья — в полосе раунда;
//  п.7 — восстановление: turn UI по каждому снимку, видимая причина при неподключённой комнате;
//  п.8 — переезд пункта боепитания приказом: якорь взвода, 1 раз за ход, не для бронетехники.
const fs = require('fs');
const path = require('path');
const { createSandbox, freshAppData } = require('./sandbox');
const { sliceFunction: extractFn, sliceConst, SRC, HTML } = require('./extract');
const ROOT = path.join(__dirname, '..');
const OB_SRC = fs.readFileSync(path.join(ROOT, 'js/online_battles.js'), 'utf8');
const OS_SRC = fs.readFileSync(path.join(ROOT, 'js/online_standalone.js'), 'utf8');
const CF_SRC = fs.readFileSync(path.join(ROOT, 'js/combat_feedback.js'), 'utf8');
const HEXMAPS_SRC = fs.readFileSync(path.join(ROOT, 'js/hexmaps.js'), 'utf8');
const CSS = fs.readFileSync(path.join(ROOT, 'css/player_ui.css'), 'utf8');

let pass = 0;
const fails = [];
function ok(condition, name, extra) {
    if (condition) { pass++; console.log('  ✓ ' + name); }
    else { fails.push(name + (extra !== undefined ? ' → ' + extra : '')); console.log('  ✗ ' + name, extra === undefined ? '' : extra); }
}

const parts = [
    'pushTacticalUndoSnapshot', 'undoLastTacticalAction', 'satchelCharge',
    'tacticalWreckKindOfSquad', 'tacticalWreckKindOfMark', 'drawTacticalWreckSilhouette',
    'tacticalWreckSmokeKick', 'tacticalWreckSmokeActiveNow', 'drawTacticalLossMark', 'makeTrainingGuideDraggable',
    // ⚡ v13.302: отрисовка обломка зовёт ещё и картинку конкретной машины.
    'tacticalWreckImagePathOfText', 'tacticalWreckImageOfMark',
    // ⚡ v13.308: обломок повёрнут по курсу машины в момент уничтожения.
    'tacticalWreckDrawAngle', 'tacticalWreckBaseAngleOfMark',
    'getHexNeighbors', 'tacticalStartRemoteMoveAnimation', 'tacticalRemoteMoveDrawPosition'
].map(f => { try { return extractFn(HTML, f); } catch (e) { console.log('extract miss', f, e.message); return ''; } });
parts.push(extractFn(CF_SRC, 'selectedCombatRangeProfile'));
parts.push(sliceConst(HTML, 'TACTICAL_WRECK_IMAGE_RULES')); // ⚡ v13.302
parts.push(sliceConst(HTML, 'TACTICAL_WRECK_IMAGE_BASE_ANGLE')); // ⚡ v13.308
// TACTICAL_FIRE_SECTOR_OPTIONS уже есть в песочнице (sandbox грузит hexmaps.js целиком).
const prelude = parts.join('\n\n') + `
var tacticalUndoStack = [];
var __tacticalUndoArmed = false;
var actionPoints = {};
var currentSquadIndex = 0;
var currentTurn = 1;
var currentSquad = null;
var __tacticalRemoteMoveRaf = 0;
var __wreckSmokeTimer = null;
var __wreckSmokeSeenAt = 0;
var combatRangeSelection = {squad: null, key: null};
var __promptCalls = [];
var __infos = [];
function prompt(m, d) { __promptCalls.push({msg: String(m), def: d}); return null; }
function mapActionInfo(m, c) { __infos.push(String(m)); }
function mapActionSideOfSquad(s) { return 'player'; }
function tacticalIsDotSquad(s) { return /ДОТ/.test((s && s.name) || ''); }
function spendAP() { return true; }
function spendTacticalAmmo() {}
function getTacticalSuppressionAccuracyPenalty() { return 0; }
function combatWeaponProfiles() {
    return [
        {key: 'mortar', range: 2, weapon: {name: 'Миномёт'}},
        {key: 'atgun', range: 8, weapon: {name: 'ПТО'}},
        {key: 'mg', range: 5, weapon: {name: 'Пулемёт'}}
    ];
}
`;

function makeSandboxA() {
    const ad = freshAppData();
    const s = createSandbox(ad, {prelude});
    return {s, ad};
}

// ── п.3: отмена запрещена, если действие вскрыло врага или свой отряд ──
{
    const {s} = makeSandboxA();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        appData.currentBattleId = 7;
        appData.squads = [{name: 'A', hp: 3, detected: false}];
        appData.map = {grid: {'0,0': {}}, enemySquads: [{name: 'E', hp: 3, detected: false}]};
        currentTurn = 1; currentSquadIndex = 0; actionPoints = {0: {ap: 5}};
        tacticalUndoStack.length = 0;
        // действие вскрыло противника
        pushTacticalUndoSnapshot('шаг');
        appData.map.enemySquads[0].detected = true; appData.map.enemySquads[0].hp = 1;
        const blockedByEnemy = undoLastTacticalAction();
        const enemyHpAfterBlock = appData.map.enemySquads[0].hp;
        // действие вскрыло СВОЙ отряд (выстрел/двойной манёвр)
        pushTacticalUndoSnapshot('выстрел');
        appData.squads[0].detected = true;
        const blockedByOwn = undoLastTacticalAction();
        const ownDetectedAfterBlock = appData.squads[0].detected;
        // обычное случайное перемещение отменяется как раньше
        pushTacticalUndoSnapshot('перемещение');
        appData.squads[0].hp = 2; actionPoints[0].ap = 1;
        const allowed = undoLastTacticalAction();
        return {blockedByEnemy, enemyHpAfterBlock, blockedByOwn, ownDetectedAfterBlock,
            allowed, hp: appData.squads[0].hp, ap: actionPoints[0].ap, infos: __infos.slice()};
    })())`));
    ok(res.blockedByEnemy === false && res.enemyHpAfterBlock === 1,
        'п.3: отмена запрещена, если действие вскрыло противника (состояние не откачено)', JSON.stringify(res));
    ok(res.blockedByOwn === false && res.ownDetectedAfterBlock === true,
        'п.3: отмена запрещена, если свой отряд стал обнаружен', JSON.stringify(res));
    ok(res.allowed === true && res.hp === 3 && res.ap === 5,
        'п.3: обычная отмена (без вскрытия) по-прежнему работает', JSON.stringify(res));
    ok(res.infos.some(m => /вскрыло врага/.test(m)),
        'п.3: игроку показана причина отказа отмены', JSON.stringify(res.infos));
}

// ── п.5: связка — подсказка и дефолт под броню цели ──
{
    const {s} = makeSandboxA();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        currentSquad = {name: 'Пехотное отделение', armor: null, grenades: 10, fighters: [{hp: 3}]};
        currentSquadIndex = 0;
        appData.map = {attackTargetEnemyIdx: 0,
            enemySquads: [{name: 'Бронеавтомобиль Landsverk 183', armor: {front: 20, side: 16, rear: 16, turret: 20}, isVehicle: true}],
            grid: {}};
        __promptCalls.length = 0;
        satchelCharge(undefined); // prompt возвращает null → отмена без трат
        const armored = __promptCalls[0] || {};
        __promptCalls.length = 0;
        appData.map.enemySquads = [{name: 'Пехотное отделение противника', fighters: []}];
        satchelCharge(undefined);
        const plain = __promptCalls[0] || {};
        return {armored, plain};
    })())`));
    // ⚡ v13.303 (п.2): в связке — на одну гранату больше нужного (3+1=4, 28 мм).
    ok(res.armored.def === '4' && /20 мм/.test(res.armored.msg) && /4 шт/.test(res.armored.msg),
        'п.5/v13.303: для Landsverk (броня 20 мм) дефолт связки — нужное+1 = 4 гранаты (28 мм), а не 1', JSON.stringify(res.armored));
    ok(res.plain.def === '1' && !/нужно \\d+ шт/.test(res.plain.msg),
        'п.5: без бронетехники подсказки нет, дефолт прежний (1)', JSON.stringify(res.plain));
}

// ── п.4: дальность по умолчанию — максимальная; ручной выбор сохранён ──
{
    const {s} = makeSandboxA();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        appData.map = {pendingMapAttack: null};
        const sq = {name: 'X'};
        combatRangeSelection = {squad: null, key: null};
        const def = selectedCombatRangeProfile(sq);
        combatRangeSelection = {squad: sq, key: 'mortar'};
        const manual = selectedCombatRangeProfile(sq);
        return {defKey: def && def.key, manualKey: manual && manual.key};
    })())`));
    ok(res.defKey === 'atgun', 'п.4: контур дальности по умолчанию — оружие с максимальной дальностью (8)', JSON.stringify(res));
    ok(res.manualKey === 'mortar', 'п.4: ручной выбор оружия по-прежнему уважается', JSON.stringify(res));
}

// ── п.4: обломки — силуэты по типу, дым; ⚡ v13.308 — поворот по курсу гибели ──
{
    const {s} = makeSandboxA();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const kinds = {
            tank: tacticalWreckKindOfSquad({name: 'Танк CL/39'}),
            spg: tacticalWreckKindOfSquad({name: 'САУ «Бруми»'}),
            btr: tacticalWreckKindOfSquad({name: 'БТР Llanero'}),
            truck: tacticalWreckKindOfSquad({name: 'Грузовик Trado'}),
            armoredcar: tacticalWreckKindOfSquad({name: 'Бронеавтомобиль Landsverk 183'})
        };
        const calls = [];
        const ctx = {calls,
            save(){calls.push('save')}, restore(){calls.push('restore')}, translate(){calls.push('translate')},
            rotate(a){calls.push('rotate:'+a)}, beginPath(){}, moveTo(){}, lineTo(){}, arcTo(){}, closePath(){},
            fillRect(){calls.push('fillRect')}, ellipse(){calls.push('ellipse')}, arc(){calls.push('arc')},
            fill(){}, stroke(){}, strokeRect(){}, drawImage(){calls.push('drawImage')},
            measureText(){return {width: 10}}, fillText(){calls.push('fillText')}};
        const cell = {tacticalLossMarks: [{side: 'enemy', armor: true, wreckKind: 'armoredcar',
            name: 'Бронеавтомобиль Landsverk 183', wreckX: 0, wreckY: 0}]};
        drawTacticalLossMark(ctx, 0, 0, 100, cell);
        const callsLegacy = calls.slice();
        cell.tacticalLossMarks[0].wreckFacing = 'se';
        calls.length = 0;
        drawTacticalLossMark(ctx, 0, 0, 100, cell);
        return {kinds, calls: callsLegacy, callsSe: calls.slice()};
    })())`));
    ok(res.kinds.tank === 'tank' && res.kinds.spg === 'spg' && res.kinds.btr === 'btr' &&
       res.kinds.truck === 'truck' && res.kinds.armoredcar === 'armoredcar',
        'п.4: тип обломка определяется по технике (танк/САУ/БТР/грузовик/бронеавтомобиль)', JSON.stringify(res.kinds));
    ok(!res.calls.includes('drawImage') && res.calls.includes('rotate:0'),
        'п.4: метка без курса рисуется без поворота (0) и без общей картинки танка', JSON.stringify(res.calls));
    const rotSe = (res.callsSe || []).map(c => c.startsWith('rotate:') ? Number(c.slice(7)) : NaN).find(Number.isFinite);
    ok(Number.isFinite(rotSe) && Math.abs(rotSe - 5 * Math.PI / 6) < 0.01,
        '⚡ v13.308: остов повёрнут по курсу машины в момент гибели (ЮВ + силуэт севером → 5π/6)', 'rotSe=' + rotSe);
    ok(res.calls.filter(c => c === 'arc').length >= 4,
        'п.4: над обломком рисуется анимируемый дым (клубы)', JSON.stringify(res.calls));
}

// ── п.1: гид перетаскивается за шапку ──
{
    const {s} = makeSandboxA();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        window.innerWidth = 1000; window.innerHeight = 700;
        const mkPanel = () => ({style: {}, __guideDragAttached: false, _h: {},
            addEventListener(t, f) { this._h[t] = f; },
            removeEventListener(t, f) { if (this._h[t] === f) delete this._h[t]; },
            getBoundingClientRect() { return {left: 100, top: 50, width: 200, height: 80}; }});
        const head = {};
        const panel = mkPanel();
        makeTrainingGuideDraggable(panel);
        const evHead = {clientX: 150, clientY: 70, preventDefault() {},
            target: {closest: sel => sel === '.training-guide-head' ? head : null}};
        panel._h.pointerdown(evHead);
        const hasMove = typeof panel._h.pointermove === 'function';
        if (hasMove) panel._h.pointermove({clientX: 250, clientY: 170});
        // клик по кнопке в шапке — не перетаскивание
        const panel2 = mkPanel();
        makeTrainingGuideDraggable(panel2);
        const evBtn = {clientX: 150, clientY: 70, preventDefault() {},
            target: {closest: sel => sel === '.training-guide-head' ? head : (sel === 'button' ? {} : null)}};
        panel2._h.pointerdown(evBtn);
        return {left: panel.style.left, top: panel.style.top, hasMove,
            buttonStartsDrag: typeof panel2._h.pointermove === 'function'};
    })())`));
    ok(res.hasMove && res.left === '200px' && res.top === '150px',
        'п.1: гид перемещается перетаскиванием за шапку', JSON.stringify(res));
    ok(res.buttonStartsDrag === false,
        'п.1: клик по кнопке/точкам гида не запускает перетаскивание', JSON.stringify(res));
    ok(/\.training-guide-head[^}]*touch-action:\s*none/.test(CSS) && /cursor:\s*grab/.test(CSS.split('.training-guide-head')[1].split('}')[0]),
        'п.1: шапка гида — touch-action:none + cursor:grab (сенсор/мышь)');
}

// ── п.2: удалённое перемещение — по гексам ──
{
    const {s} = makeSandboxA();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        if (typeof TACTICAL_MAP_SIZE === 'undefined') TACTICAL_MAP_SIZE = 40;
        appData.map = {grid: {}, enemySquads: [],
            centers: [{key: '0,0', x: 0, y: 0}, {key: '1,0', x: 100, y: 40}, {key: '2,0', x: 200, y: 0}]};
        const started = tacticalStartRemoteMoveAnimation('enemy', 0, '0,0', '2,0');
        const fx = appData.map.tacticalRemoteMoveFx && appData.map.tacticalRemoteMoveFx['enemy:0'];
        let mid = null;
        if (fx) {
            fx.startedAt = Date.now() - fx.duration / 2;
            mid = tacticalRemoteMoveDrawPosition('enemy', 0, 0, 0);
        }
        return {started, points: fx ? fx.points : null, duration: fx ? fx.duration : null, mid};
    })())`));
    ok(res.started === true && Array.isArray(res.points) && res.points.length === 3,
        'п.2: маршрут удалённого перемещения строится по гексам (0,0 → 1,0 → 2,0)', JSON.stringify(res));
    ok(res.points && res.points[1].x === 100 && res.points[1].y === 40,
        'п.2: промежуточная точка маршрута — центр промежуточного гекса, не прямая', JSON.stringify(res.points));
    ok(res.mid && res.mid.x === 100 && res.mid.y === 40,
        'п.2: в середине анимации значок — в промежуточном гексе', JSON.stringify(res.mid));
    ok(res.duration >= 520, 'п.2: длительность зависит от числа шагов маршрута', String(res.duration));
    const obFn = (() => { try { return extractFn(OB_SRC, 'onlineMergeOppBattle'); } catch (e) { return ''; } })();
    ok(/live && curPos && newPos && !s\.hidden && s\.detected/.test(obFn),
        'п.2: анимация стартует для любого видимого detected противника (гейт одиночного гекса снят)');
}

// ── п.8: переезд пункта боепитания приказом ──
{
    const ad = freshAppData();
    const s = createSandbox(ad, {}); // hexmaps.js уже загружен песочницей
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        appData.squads = [
            {name: 'Штаб взвода №1', opUnitName: '1-й взвод', hp: 3, fighters: [{hp: 3}]},
            {name: 'Пехотное отделение', opUnitName: '1-й взвод', hp: 3, fighters: [{hp: 3}]},
            {name: 'Бронеавтомобиль', opUnitName: '2-й взвод', armor: {front: 20}, isVehicle: true, hp: 3, fighters: [{hp: 3}]}
        ];
        appData.map = {enemySquads: [], grid: {
            '0,0': {squadIds: [0]}, '1,0': {squadIds: []}, '2,0': {squadIds: [1]}, '3,0': {squadIds: [2]}
        }};
        syncSupplyPointsOnGrid(appData.map, appData.squads, 'squadIds', 'player');
        const before = nearestSupplyPoint(appData.map, '2,0', 'player');
        const infoHqAtPoint = supplyPointRelocationInfo(appData.squads[0], 'player');
        const infoInf = supplyPointRelocationInfo(appData.squads[1], 'player');
        const infoArmor = supplyPointRelocationInfo(appData.squads[2], 'player');
        const moved = relocateSupplyPointOnGrid(appData.map, appData.squads, 'squadIds', 'player', appData.squads[1], 1);
        const afterOrder = nearestSupplyPoint(appData.map, '2,0', 'player');
        const infoSecondSameTurn = supplyPointRelocationInfo(appData.squads[1], 'player');
        // ⚡ v13.309 (п.7): кнопка — приказ, а не телепорт: якорь ещё на месте,
        //    обоз доезжает на границе фазы (advanceSupplyTrains, до 4 гексов).
        const trainAdvance = advanceSupplyTrains(appData.map, appData.squads, 'squadIds', 'player', 4);
        const after = nearestSupplyPoint(appData.map, '2,0', 'player');
        // Без приказа обоз сам следует за живым штабом (штаб ушёл в 3,0).
        appData.map.grid['2,0'].squadIds = [1];
        appData.map.grid['0,0'].squadIds = [];
        appData.map.grid['3,0'].squadIds = [2, 0];
        const followAdvance = advanceSupplyTrains(appData.map, appData.squads, 'squadIds', 'player', 4);
        const afterFollow = nearestSupplyPoint(appData.map, '3,0', 'player');
        return {
            beforeKey: before && before.key,
            infoHqAtPoint, infoInfOk: infoInf.canMove, infoInfFrom: infoInf.pointKey, infoInfTo: infoInf.squadKey,
            infoArmor, moved, afterOrderKey: afterOrder && afterOrder.key, trainAdvance,
            afterKey: after && after.key, infoSecondSameTurn, followAdvance, afterFollowKey: afterFollow && afterFollow.key
        };
    })())`));
    ok(res.beforeKey === '0,0', 'п.8: изначально пункт — в гексе штаба взвода', JSON.stringify(res.beforeKey));
    ok(res.infoHqAtPoint.canMove === false && /уже в этом гексе/.test(res.infoHqAtPoint.reason || ''),
        'п.8: переезд в тот же гекс запрещён', JSON.stringify(res.infoHqAtPoint));
    ok(res.infoInfOk === true && res.infoInfFrom === '0,0' && res.infoInfTo === '2,0',
        'п.8: отряд взвода может перенести пункт в свой гекс', JSON.stringify(res));
    ok(res.infoArmor.canMove === false,
        'п.8: бронетехнике переезд пункта недоступен', JSON.stringify(res.infoArmor));
    ok(res.moved.ok === true && res.moved.from === '0,0' && res.moved.to === '0,0' && res.moved.target === '2,0' && res.moved.ordered === true && res.afterOrderKey === '0,0',
        'п.8/v13.309: кнопка отдаёт приказ обозу, якорь мгновенно не переезжает', JSON.stringify(res.moved) + ' → ' + res.afterOrderKey);
    ok(res.afterKey === '2,0' && (res.trainAdvance || []).some(r => r.moved && r.to === '2,0' && r.arrived),
        'п.8/v13.309: на границе фазы обоз доезжает до приказанного гекса', JSON.stringify(res.trainAdvance) + ' → ' + res.afterKey);
    ok(res.afterFollowKey === '3,0' && (res.followAdvance || []).some(r => r.moved && r.to === '3,0'),
        'п.8/v13.309: без приказа обоз следует за живым штабом', JSON.stringify(res.followAdvance) + ' → ' + res.afterFollowKey);
    ok(res.infoSecondSameTurn.canMove === false && /уже перемещался/.test(res.infoSecondSameTurn.reason || ''),
        'п.8: второй переезд того же взвода в одном ходу запрещён', JSON.stringify(res.infoSecondSameTurn));
    ok(/supplyAnchors/.test(OB_SRC) && /applyAnchors/.test(OB_SRC),
        'п.8: якоря пунктов уходят в онлайн-снимок и применяются на другом клиенте');
}

// ── п.6: standalone-панель скрыта в бою, сдача/ничья — в полосе раунда ──
{
    let renderFn = '';
    try { renderFn = extractFn(OS_SRC, 'onlineStandaloneRenderPanel'); } catch (e) {}
    ok(/status==='playing'\|\|status==='finished'/.test(renderFn) && /panel\.style\.display='none'/.test(renderFn),
        'п.6: в идущем/завершённом отдельном бою панель шага скрыта целиком');
    ok(/onlineStandaloneSurrenderBtn/.test(OS_SRC) && /onlineStandaloneDrawBtn/.test(OS_SRC) &&
       /getElementById\('tacticalRoundBar'\)/.test(OS_SRC),
        'п.6: кнопки «Сдаться»/«Ничья» созданы в верхней полосе боя (tacticalRoundBar)');
}

// ── п.7: восстановление — turn UI по снимку + видимые причины ──
{
    ok(/updateTacticalTurnUI\(\)/.test(OS_SRC) && /Подключение к комнате/.test(OS_SRC),
        'п.7: после применения снимка turn UI синхронизируется; resume без комнаты честно показывает подключение');
    ok(/комната ещё не подключена/.test(SRC),
        'п.7: отказ действия при неподключённой standalone-комнате объясняет причину, а не молчит');
}

console.log(`\nv13.296 tactical fixes: ${pass} passed` + (fails.length ? `, FAIL ${fails.length}: ${fails.join('; ')}` : ', все проверки пройдены'));
process.exit(fails.length ? 1 : 0);
