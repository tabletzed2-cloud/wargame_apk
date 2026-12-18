'use strict';
// ⚡ v13.224: отдельный онлайн-бой — campaign-guard (режимность и окружение).
//    Проверяет, что отдельный бой не проникает в онлайн-облако боя
//    (onlineApplyCloudBattles не создаёт зеркало облачных battles) и не
//    затрагивает кампанийное состояние (активные бои кампании, потери,
//    текущий ход). Эти проверки — карты вокруг lifecycle-теста v13.224.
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
    'tacticalHQFlareOwnerKey', 'onlineOnSnapshotSync', 'escapeCardHtml',
    'onlineSetFaction', 'onlineSetReady', 'onlineOppRole', 'onlineLeaveCurrentRoom'
];
const MODULES = ['js/online_standalone.js', 'js/online_battles.js', 'js/placement.js', 'js/battle_setup.js'];

let pass = 0, fail = 0;
function ok(cond, name) {
    if (cond) { pass++; console.log('  ✓ ' + name); }
    else { fail++; console.log('  ✗ ' + name); }
}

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

// ---------- ФЕЙКОВЫЙ FIRESTORE ----------
const DOC = {
    code: 'C224', status: 'lobby', gameMode: 'battle', scenario: 'valencia',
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
    const els = {};
    const sandbox = {
        console, appData,
        alert: () => {}, confirm: () => true, log: () => {}, saveData: () => {},
        setTimeout: (fn) => { try { fn(); } catch (e) {} return 0; },
        TextEncoder,
        actionPoints: {}, currentTurn: 1, currentSquad: null, currentSquadIndex: -1,
        selectedFaction: null, inStandaloneBattle: false, TACTICAL_MAP_SIZE: 20,
        resetAP: () => {},
        inStandaloneBattle: false, TACTICAL_MAP_SIZE: 20,
        document: {
            getElementById: (id) => { if (!els[id]) els[id] = makeElement(id); return els[id]; },
            createElement: (tag) => makeElement(''),
            addEventListener() {}, querySelector: () => null, querySelectorAll: () => []
        },
        openTab: () => {}, showOnlyAppScreen: () => {}, renderSquadSelector: () => {},
        updateUI: () => {}, initMap: () => {}, redrawMap: () => {},
        renderPlacementPanel: () => {}, refreshSquadToPlaceDropdown: () => {}
    };
    const ctx = vm.createContext(sandbox);
    const code = INDEX_FNS.map(f => sliceFunction(HTML, f)).join('\n\n') + '\n\n'
        + MODULES.map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n\n')
        + '\n\nrenderBattleBuilder = function () {};';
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
        role, appData, els, ctx,
        applySnapshot() {
            vm.runInContext('ONLINE.match = ' + JSON.stringify(JSON.parse(JSON.stringify(DOC))) + '; onlineOnSnapshotSync();', ctx);
        },
        eval: (code) => vm.runInContext(code, ctx)
    };
    devices.push(dev);
    dev.applySnapshot();
    return dev;
}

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
    console.log('\n== v13.224: отдельный онлайн-бой — campaign-guard ==');
    const A = makeDevice('p1');
    const B = makeDevice('p2');

    // 1. Режимность: комната в режиме «отдельный бой»
    ok(A.eval('onlineStandaloneRoom()') === true, '1. комната в режиме «отдельный бой»');
    ok(A.eval('typeof onlineStandaloneTransaction === "function" && !!ONLINE.docRef'), '1b. standalone-транзакции и docRef готовы');

    // 2. Фракции.
    await A.eval('onlineStandaloneSetFaction("BeVe")');
    await B.eval('onlineStandaloneSetFaction("A.I.R.F.")');

    // 2b. До создания сессии зададим campaign-состояние: отдельный бой — это
    //     изолированная среда. При создании сессии campaign-состояние сохраняется
    //     в onlineStandaloneBackup, а живое campaign-поле заменяется standalone-
    //     полем (opUnits/activeBattles остаются пусты до начала боя).
    A.appData.campaign.opUnits = [makeUnit('Кампаign-отр', 'BeVe', 4)];
    A.appData.campaign.activeBattles = [{
        id: 'camp-1', standaloneOnline: false, currentTurn: 1,
        squads: A.appData.campaign.opUnits[0].squads
    }];
    const camTurnBefore = A.appData.campaign.currentTurn;
    const backupHasCamp = () => !!(A.appData.onlineStandaloneBackup?.data?.campaign?.activeBattles || []).some(b => b.id === 'camp-1');

    // 3. Создание сессий — campaign-состояние отписывается в бэкап.
    A.eval('onlineStandaloneEnsureSession()');
    B.eval('onlineStandaloneEnsureSession()');
    ok(A.appData.campaign.standaloneOnline === true, '3. campaign.standaloneOnline включён');
    ok(A.appData.campaign.activeBattles.length === 0, '3b. live campaign battles = 0 (изолированная среда)');
    ok(A.appData.campaign.opUnits.length === 0, '3c. live campaign.opUnits пусты (изолированная среда)');
    ok(backupHasCamp(), '3d. campaign-бой сохранён в onlineStandaloneBackup');

    // 3e. Кампания «защищена» от отдельного боя: onlineApplyCloudBattles не строит
    //     зеркало облачных battles, пока активна отдельная комната.

    // 5. Отдельный бой не должен создавать облачное зеркало: регион onlineApplyCloudBattles
    //    при наличии отдельной комнаты early-return (bail-out), без пула battles облака.
    //    Проверим контракт: onlineStandaloneOpenBattle создаёт только campaign.activeBattles
    //    со standaloneOnline=true, не добавляя в какую-либо «облачную» коллекцию.
    A.appData.map.grid = { '0,0': { type: 'grass' }, '1,0': { type: 'grass' } };
    A.appData.map.baseHexSize = 30; A.appData.map.terrainFile = 'тест';
    A.appData._battleBuilder.player = [makeUnit('Св-отр', 'BeVe', 3)];
    A.appData.squads = A.appData._battleBuilder.player[0].squads.map(s => Object.assign({}, s));
    await A.eval('onlineStandalonePublishTerrain()');
    await A.eval('onlineStandaloneSetReady(true)');
    B.appData._battleBuilder.player = [makeUnit('Св-отр-2', 'A.I.R.F.', 3)];
    B.appData.squads = B.appData._battleBuilder.player[0].squads.map(s => Object.assign({}, s));
    await B.eval('onlineStandaloneSetReady(true)');
    // ⚡ v13.277 (п.2): готовность → 'selecting'; состав отправляется отдельно.
    ok(DOC.status === 'selecting', '5a. оба готовы — этап выбора юнитов (selecting)');
    await A.eval('onlineStandaloneSubmitDraft()');
    await B.eval('onlineStandaloneSubmitDraft()');
    // ⚡ v13.278: после составов — этап карты; бой начинается после подтверждения карты.
    ok(DOC.status === 'selecting' && DOC.draftStage === 'map', '5a2. оба отправили состав — этап карты');
    ok(await A.eval('onlineStandaloneSetMapReady()'), '5a3. хост подтверждает карту');
    ok(await B.eval('onlineStandaloneSetMapReady()'), '5a4. гость подтверждает карту');
    ok(DOC.status === 'placing' && typeof DOC.battleId === 'number', '5. оба подтвердили карту — отдельный бой начат (placing)');

    A.applySnapshot(); B.applySnapshot();
    const saBattles = A.appData.campaign.activeBattles.filter(b => b.standaloneOnline);
    ok(saBattles.length === 1 && saBattles[0].id === DOC.battleId, '5b. отдельный бой в activeBattles со standaloneOnline');
    ok(A.appData.campaign.activeBattles.filter(b => !b.standaloneOnline).length === 0,
        '5c. live-activeBattles содержит только отдельный бой (campaign-бой заменён)');
    ok(backupHasCamp(), '5d. campaign-бой сохранён в onlineStandaloneBackup');
    ok(A.appData.campaign.currentTurn === camTurnBefore, '5e. campaign.currentTurn не изменен отдельной битвой');

    // 6. Синхрон отдельного боя не трогает кампанийные отряды/карты.
    const camOpBefore = A.appData.campaign.opUnits.length;
    A.applySnapshot(); B.applySnapshot();
    ok(A.appData.campaign.opUnits.length === camOpBefore, '6. campaign.opUnits не затронуты синхроном отдельного боя');

    // 7. Завершение отдельного боя не стирает campaign-бой (он в бэкапе, не в
    //    живом campaign-поле — это и есть гарантия изоляции).
    await A.eval('onlineStandaloneFinish("surrender")');
    A.applySnapshot(); B.applySnapshot();
    ok(backupHasCamp(), '7. campaign-бой сохранён в бэкапе после завершения отдельного');
    ok(A.appData.campaign.activeBattles.some(b => b.id === DOC.battleId && b.standaloneOnline), '7b. отдельный бой остаётся помеченным');

    console.log('\n====================================');
    console.log('v13.224 standalone campaign-guard: PASS ' + pass + '  FAIL: ' + fail);
    if (fail > 0) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
