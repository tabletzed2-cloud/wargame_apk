'use strict';
// ⚡ v13.224: отдельный онлайн-бой — двухклиентная симуляция (хост p1 + гость p2).
//    Проверяет жизненный цикл отдельной комнаты: режим «отдельный бой», фракции,
//    валидация состава, публикация карты, готовность → 'placing' + battleId,
//    создание боя, синхрон снимков между двумя клиентами, ограничения действий,
//    завершение (сдача/ничья) и бесконечное окно фаз (RPTX → Infinity).
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { sliceFunction, ROOT } = require('./extract');

const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const INDEX_FNS = [
    'onlineMe', 'onlineOppData', 'onlineBody', 'onlineEscape',
    'getTacticalBattleRecord', 'getTacticalActiveSide', 'deepCloneGameData',
    'isCardSelectableOpUnit', 'getScopedCardRecordsForUnit', 'getCardDefinitionByName',
    'getUnitCardFactionContext', 'ensureBattleHQFlareSupply',
    'tacticalHQFlareOwnerKey', 'onlineOnSnapshotSync',
    'onlineSetFaction', 'onlineSetReady', 'onlineOppRole', 'onlineLeaveCurrentRoom', 'escapeCardHtml',
    'RPTX_PHASES_PER_WINDOW'
];
const MODULES = ['js/online_standalone.js', 'js/online_battles.js', 'js/placement.js', 'js/battle_setup.js'];

let pass = 0, fail = 0;
function ok(cond, name) {
    if (cond) { pass++; console.log('  ✓ ' + name); }
    else { fail++; console.log('  ✗ ' + name); }
}

// ---------- ФЕЙКОВЫЙ FIRESTORE (общая комната + точечные обновления) ----------
const DOC = {
    code: 'B224', status: 'lobby', gameMode: 'battle', scenario: 'valencia',
    currentTurn: 1, turn: 1, time: 0,
    players: {
        p1: { id: 'playerA', name: 'Хост', faction: null, ready: false, battleDraft: null, drawAccepted: false },
        p2: { id: 'playerB', name: 'Гость', faction: null, ready: false, battleDraft: null, drawAccepted: false }
    },
    battleSetup: { revision: 1, attackerRole: 'p1', entryDir: 'W', terrainJson: null },
    state: null, events: []
};
function applyPatch(doc, patch) {
    for (const k of Object.keys(patch)) {
        const parts = k.split('.');
        let cur = doc;
        for (let i = 0; i < parts.length - 1; i++) {
            if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
            cur = cur[parts[i]];
        }
        cur[parts[parts.length - 1]] = patch[k];
    }
}
const devices = [];
function notifyAll() { devices.forEach(d => d.applySnapshot()); }

function makeElement(id) {
    const el = {
        id: id || '', value: '', innerHTML: '', textContent: '', style: {}, disabled: false,
        hidden: false, options: [], className: '', parentNode: null, dataset: {},
        classList: { add() {}, remove() {}, contains() { return false; }, toggle() {} },
        addEventListener() {}, removeEventListener() {},
        appendChild(c) { c.parentNode = el; return c; }, removeChild(c) { c.parentNode = null; return c; },
        append(c) { c.parentNode = el; }, prepend(c) { c.parentNode = el; },
        replaceChildren() {}, remove() { el.parentNode = null; }, focus() {}, blur() {}, click() {},
        setAttribute() {}, getAttribute() { return null; },
        getContext() {
            const noop = () => {};
            return new Proxy({}, { get: (t, k) => (k === 'measureText' ? () => ({ width: 10 }) : noop), set: () => true });
        },
        getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; }
    };
    return el;
}

function makeDevice(role) {
    const appData = {
        squads: [], map: { grid: {}, enemySquads: [], centers: [], baseHexSize: 30, mode: 'view' },
        currentBattleId: null,
        campaign: {
            active: true, online: { code: DOC.code, role: role, playerId: role === 'p1' ? 'playerA' : 'playerB' },
            scenario: 'valencia', currentTurn: 1, opUnits: [], enemyOpUnits: [],
            opMapGrid: {}, activeBattles: [], currentTime: 0
        },
        _battleBuilder: { player: [], enemy: [], serial: 0 }, activeCards: [], factions: {
            BeVe: { cardLibrary: [] }, 'A.I.R.F.': { cardLibrary: [] }, _global: { cardLibrary: [] }
        },
        templates: [], modifiers: [], currentTurn: 1
    };
    const alerts = [];
    const els = {};
    const sandbox = {
        console, appData,
        alert: (m) => { alerts.push(String(m)); },
        confirm: () => true,
        log: () => {}, saveData: () => {},
        setTimeout: (fn) => { try { fn(); } catch (e) {} return 0; },
        TextEncoder,
        actionPoints: {}, currentTurn: 1, currentSquad: null, currentSquadIndex: -1,
        // AP-аптак только для lifecycle-теста: расчёт AP не проверяется в v13.224
        resetAP: () => {},
        selectedFaction: null, inStandaloneBattle: false, TACTICAL_MAP_SIZE: 20,
        document: {
            getElementById: (id) => { if (!els[id]) els[id] = makeElement(id); return els[id]; },
            createElement: (tag) => makeElement(''),
            addEventListener() {}, querySelector: () => null, querySelectorAll: () => []
        },
        // UI-стабы (рендеринг не участвует в логике цикла)
        openTab: () => {}, showOnlyAppScreen: () => {}, renderSquadSelector: () => {},
        updateUI: () => {}, initMap: () => {}, redrawMap: () => {},
        renderPlacementPanel: () => {}, refreshSquadToPlaceDropdown: () => {}
    };
    const ctx = vm.createContext(sandbox);
    const code = INDEX_FNS.map(f => sliceFunction(HTML, f)).join('\n\n') + '\n\n'
        + MODULES.map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n\n')
        + '\n\nrenderBattleBuilder = function () {};';  // battle_setup рендер — не участвует в цикле
    vm.runInContext(code, ctx);

    const handler = { data: () => JSON.parse(JSON.stringify(DOC)) };
    vm.runInContext('ONLINE = { db: null, docRef: null, listener: null, code: "' + DOC.code + '", role: "' + role + '", ' +
        'playerId: "' + (role === 'p1' ? 'playerA' : 'playerB') + '", match: null, pendingStart: null, started: true, ' +
        'lastPushedJson: null, prevTurn: null, advancedTurn: null, announcedWait: false, announcedOppDone: false, fogVisible: {} };', ctx);
    vm.runInContext('ONLINE.docRef = { ' +
        'update: function (o) { __docUpdate(o); return Promise.resolve(); }, ' +
        'set: function (o) { __docUpdate(o); return Promise.resolve(); } };', ctx);
    sandbox.__docUpdate = (o) => { applyPatch(DOC, o); notifyAll(); };
    vm.runInContext('ONLINE.db = { runTransaction: function (fn) { ' +
        'const tx = { get: async () => ({ exists: true, data: () => __roomData() }), ' +
        'update: function (ref, patch) { __txUpdate(patch); } }; ' +
        'return fn(tx).then(function (r) { __txFlush(); return r; }); } };', ctx);
    sandbox.__roomData = () => JSON.parse(JSON.stringify(DOC));
    sandbox.__txUpdate = (patch) => { applyPatch(DOC, patch); };
    sandbox.__txFlush = () => { notifyAll(); };

    const dev = {
        role, appData, alerts, els, ctx,
        applySnapshot() {
            vm.runInContext('ONLINE.match = ' + JSON.stringify(JSON.parse(JSON.stringify(DOC))) + '; onlineOnSnapshotSync();', ctx);
        },
        eval: (code) => vm.runInContext(code, ctx)
    };
    devices.push(dev);
    dev.applySnapshot();
    return dev;
}

// ---------- ПРИМЕРЫ СОСТАВОВ ----------
function makeUnit(name, faction, fighterHp) {
    return {
        name, type: 'infantry_platoon', faction,
        squads: [{
            name: name + '-отр', faction, opUnitName: name,
            fighters: [{ name: 'Б1', hp: fighterHp, maxHp: fighterHp }, { name: 'Б2', hp: fighterHp, maxHp: fighterHp }]
        }],
        cardSelection: { done: true, cards: [] }
    };
}

(async () => {
console.log('\n== v13.224: отдельный онлайн-бой — два клиента ==');
const A = makeDevice('p1');  // хост, BeVe
const B = makeDevice('p2');  // гость, A.I.R.F.

// 1. Режим комнаты
ok(A.eval('onlineStandaloneRoom()') === true, '1. комната в режиме «отдельный бой» (gameMode=battle)');
ok(A.eval('onlineStandaloneSession()') === false, '1b. сессия ещё не создана');

// 2. Фракции разные (сначала — фракции: ensureSession требует выбранную фракцию)
ok(await A.eval('onlineStandaloneSetFaction("BeVe")'), '2. хост выбирает BeVe');
ok(DOC.players.p1.faction === 'BeVe', '2b. фракцию хоста записал трансакция в комнату');
ok(await B.eval('onlineStandaloneSetFaction("A.I.R.F.")'), '2c. гость выбирает A.I.R.F.');
ok(DOC.players.p2.faction === 'A.I.R.F.', '2d. фракцию гостя записал трансакция');

// 3. Создание сессий
ok(A.eval('onlineStandaloneEnsureSession()') === true, '3. хост создаёт standalone-сессию (бэкап сохранён)');
ok(A.appData.campaign.standaloneOnline === true && !!A.appData.onlineStandaloneBackup, '3b. campaign.standaloneOnline + бэкап');
ok(B.eval('onlineStandaloneEnsureSession()') === true, '3c. гость создаёт standalone-сессию');
ok(A.eval('onlineStandaloneCanDraft()') === true, '3d. хост может строить состав (canDraft)');
ok(B.eval('onlineStandaloneCanDraft()') === true, '3e. гость может строить состав');

// 3. Карты в лобби НЕТ (v13.278): карта выбирается хостом ПОСЛЕ сбора отрядов.
// 4. Готовность (v13.278): настройки → 'selecting' (этап юнитов) → SubmitDraft →
//    этап карты (draftStage='map') → SetMapReady обеими сторонами → 'placing'.
A.appData._battleBuilder.player = [makeUnit('Пехота-1', 'BeVe', 3)];
A.appData.squads = A.appData._battleBuilder.player[0].squads.map(s => Object.assign({}, s));
ok(await A.eval('onlineStandaloneSetReady(true)'), '5. хост прожимает готовность (настройки без карты)');
ok(DOC.players.p1.ready === true && DOC.players.p1.battleDraft === null, '5b. готовность без draft (состав — следующий этап)');
B.appData._battleBuilder.player = [makeUnit('Пехота-2', 'A.I.R.F.', 3)];
B.appData.squads = B.appData._battleBuilder.player[0].squads.map(s => Object.assign({}, s));
ok(await B.eval('onlineStandaloneSetReady(true)'), '5c. гость готов');
ok(DOC.status === 'selecting' && DOC.draftStage === 'units' && DOC.battleId === undefined,
    '5d. оба готовы — selecting + этап юнитов, бой ещё не создан');
// ⚡ v13.278: панель юнитов — степпер как в одиночном («Шаг 2 из 5»), без вкладок.
A.eval('onlineStandaloneRenderPanel()');
ok(A.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('Шаг 2 из 5')"), '5d2. панель на units — «Шаг 2 из 5 · Меню выбора юнитов»');
ok(A.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('onlineStandaloneSubmitDraft')"), '5d3. панель — кнопка отправки состава (SubmitDraft)');
ok(A.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('standalone-stepper')"), '5d4. панель — степпер этапов (как в одиночном)');
ok(A.eval('onlineStandaloneCanDraft()') === true, 'd4. canDraft true на этапе selecting (состав редактируется после готовности)');
ok(await A.eval('onlineStandaloneSubmitDraft()'), '5e. хост отправляет состав и карточки');
ok(DOC.players.p1.draftReady === true && DOC.players.p1.battleDraft !== null && DOC.status === 'selecting' && DOC.draftStage === 'units',
    '5f. draft хоста в комнате, статус ещё selecting (ждём гостя)');
ok(await B.eval('onlineStandaloneSubmitDraft()'), '5g. гость отправляет состав и карточки');
ok(DOC.status === 'selecting' && DOC.draftStage === 'map' && DOC.battleId === undefined,
    '5h. оба отправили — этап карты (draftStage=map), бой ещё не создан');

// 4b. Панели этапа карты: хост редактирует (слот библиотеки), гость только смотрит.
A.eval('onlineStandaloneRenderPanel()');
ok(A.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('Шаг 3 из 5')"), '5i. панель хоста — «Шаг 3 из 5 · Карта боя»');
ok(A.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('standaloneWizardMapSlot')"), '5i2. у хоста есть слот библиотеки карт');
ok(A.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('onlineStandaloneSetMapReady')"), '5i3. у хоста кнопка подтверждения карты');
B.eval('onlineStandaloneRenderPanel()');
ok(B.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('Карту выбирает и редактирует хост')"), '5i4. панель гостя — только просмотр карты');
ok(B.eval("document.getElementById('onlineStandalonePanel').innerHTML.includes('standaloneWizardMapSlot')") === false, '5i5. у гостя НЕТ слота библиотеки/редактирования');

// 4c. «← Юниты»: возврат к составу сбрасывает готовности этапов, повторная отправка.
ok(await A.eval('onlineStandaloneBackToUnits()'), '5j. хост возвращается к юнитам');
ok(DOC.draftStage === 'units' && DOC.players.p1.draftReady === false && DOC.players.p2.draftReady === false, '5j2. снова этап юнитов, готовности составов сброшены');
ok(await A.eval('onlineStandaloneSubmitDraft()') && await B.eval('onlineStandaloneSubmitDraft()'), '5j3. оба отправили состав заново');
ok(DOC.draftStage === 'map' && DOC.status === 'selecting', '5j4. снова этап карты');

// 4d. Этап карты: хост публикует карту при подтверждении; ревизия обстановки не трогается.
A.appData.map.grid = { '0,0': { type: 'grass' }, '1,0': { type: 'grass' }, '0,1': { type: 'grass' } };
A.appData.map.baseHexSize = 30; A.appData.map.terrainFile = 'тест-карта';
const setupRevisionBefore = DOC.battleSetup.revision;
ok(await A.eval('onlineStandaloneSetMapReady()'), '5k. хост подтверждает карту (публикация в комнату)');
ok(DOC.battleSetup.terrainJson !== null && DOC.battleSetup.terrainRevision >= 1, '5k2. battleSetup.terrainJson + terrainRevision в комнате');
ok(DOC.battleSetup.revision === setupRevisionBefore, '5k3. revision обстановки НЕ изменился — составы в силе');
ok(DOC.players.p1.mapReady === true && DOC.players.p1.draftReady === true && DOC.status === 'selecting', '5k4. хост готов к расстановке, составы не сброшены');
A.applySnapshot(); B.applySnapshot();
ok(B.appData.map.grid && Object.keys(B.appData.map.grid).length === 3, '5k5. гость получил карту хоста в applySetup');
ok(await B.eval('onlineStandaloneSetMapReady()'), '5l. гость подтверждает карту');
ok(DOC.status === 'placing' && typeof DOC.battleId === 'number', '5m. оба подтвердили карту — placing + battleId');

// 5. Создание боя на обоих клиентах
A.applySnapshot(); B.applySnapshot();
ok(A.appData.currentBattleId === DOC.battleId, '6. хост открыл бой (currentBattleId = battleId)');
ok(B.appData.currentBattleId === DOC.battleId, '6b. гость открыл бой');
const battleA = A.appData.campaign.activeBattles[0];
ok(battleA && battleA.standaloneOnline === true, '6c. запись боя помечена standaloneOnline');
ok(battleA.placement && battleA.placement.attackerSide === 'player' && battleA.placement.phase === 'placing',
    '6d. placement: атакует player, фаза placing (хост — атакующий по battleSetup)');
ok(DOC.state && DOC.state.p1 && DOC.state.p1.battles && DOC.state.p1.battles.h0_0, '6e. хост пушит снимок боя в state.p1.battles');
ok(DOC.state.p2 && DOC.state.p2.battles && DOC.state.p2.battles.h0_0, '6f. гость пушит снимок боя в state.p2.battles');

// 6. Синхрон снимков: enemy squads зеркалятся
A.applySnapshot(); B.applySnapshot();
ok(A.appData.map.enemySquads.length === 1 && A.appData.map.enemySquads[0].opUnitName === 'Пехота-2',
    '7. хост видит отряды гостя как противника (onlineMergeOppBattle)');
ok(B.appData.map.enemySquads.length === 1 && B.appData.map.enemySquads[0].opUnitName === 'Пехота-1',
    '7b. гость видит отряды хоста как противника');
ok(A.appData.map.enemySquads[0].fighters[0].hp === 3, '7c. бойцы оппонента с hp пришли в слияние');

// Room-level placement readiness survives a lost/late battle-state snapshot.
A.appData.campaign.activeBattles[0].placement.playerReady = true;
ok(await A.eval('onlineStandaloneSetPlacementReady(true)'), '7d. хост сохраняет готовность расстановки в записи комнаты');
ok(DOC.status === 'placing' && DOC.players.p1.placementReady === true, '7e. ожидаем готовность второго игрока');
B.appData.campaign.activeBattles[0].placement.playerReady = true;
ok(await B.eval('onlineStandaloneSetPlacementReady(true)'), '7f. гость сохраняет готовность расстановки');
ok(DOC.status === 'playing' && DOC.players.p2.placementReady === true, '7g. комната запускает бой после готовности обоих');
A.applySnapshot(); B.applySnapshot();
ok(A.appData.campaign.activeBattles[0].placement.phase === 'done' && B.appData.campaign.activeBattles[0].placement.phase === 'done', '7h. оба клиента завершают фазу размещения');

// 7. Ограничения действий в бою
ok(A.eval('onlineStandaloneMapActionAllowed("placeEnemy")') === false, '8. хост не может размещать противника');
ok(A.eval('onlineStandaloneMapActionAllowed("moveEnemy")') === false, '8b. хост не может двигать противника');
ok(A.eval('onlineStandaloneMapActionAllowed("view")') === true, '8c. просмотр карты разрешён');
ok(A.eval('onlineStandaloneMapActionAllowed("edit")') === false, '8d. редактирование карты в бою запрещено (готов уже)');

// 8. Бесконечное окно фаз
ok(A.eval('RPTX_PHASES_PER_WINDOW()') === Infinity, '9. RPTX_PHASES_PER_WINDOW → Infinity (без оперативных пауз)');

// 9. Завершение: сдача хоста
ok(await A.eval('onlineStandaloneFinish("surrender")'), '10. хост сдаётся — трансакция принята');
ok(DOC.status === 'finished' && DOC.result && DOC.result.winnerRole === 'p2', '10b. комната finished, победитель — гость');
A.applySnapshot(); B.applySnapshot();
ok(A.eval('onlineStandaloneResultText(ONLINE.match)') === 'Поражение', '10c. хост видит «Поражение»');
ok(B.eval('onlineStandaloneResultText(ONLINE.match)') === '🏆 Победа', '10d. гость видит «🏆 Победа»');
ok(await A.eval('onlineStandaloneFinish("surrender")') === false, '10e. повторное завершение блокируется (уже завершён)');

// 10. Ничья — двухшаговое подтверждение
DOC.status = 'placing'; DOC.result = null;
ok(await A.eval('onlineStandaloneFinish("draw")'), '11. хост предлагает ничью (своя отметка)');
ok(DOC.players.p1.drawAccepted === true && DOC.status === 'placing', '11b. ничья ещё не завершена без подтверждения');
ok(await B.eval('onlineStandaloneFinish("draw")'), '11c. гость принимает ничью');
ok(DOC.status === 'finished' && DOC.result.winnerRole === null, '11d. комната finished с ничьей');

console.log('\n====================================');
console.log('v13.224 standalone online: PASS ' + pass + '  FAIL: ' + fail);
if (fail > 0) process.exitCode = 1;

})().catch(e => { console.error(e); process.exitCode = 1; });
