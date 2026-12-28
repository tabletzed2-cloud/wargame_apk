'use strict';
// v13.295 (замечания по отдельному онлайн-бою):
//  п.2 — конструктор запрещает брать один и тот же юнит каталога дважды;
//  п.4 — собственная иконка пресета применяется к отряду (Пулемётный расчёт
//        №5 голландцев → «отделение пуль2.jpg»), старые сейвы лечатся;
//  п.5 — в отдельном онлайн-бое при одном бое приходит уведомление о начале хода.
const fs = require('fs');
const path = require('path');
const { createSandbox, freshAppData } = require('./sandbox');
const { sliceFunction: extractFn, sliceConst: extractConst, HTML } = require('./extract');
const ROOT = path.join(__dirname, '..');
const BS_SRC = fs.readFileSync(path.join(ROOT, 'js/battle_setup.js'), 'utf8');
const TR_SRC = fs.readFileSync(path.join(ROOT, 'js/tactical_run.js'), 'utf8');

let pass = 0;
const fails = [];
function ok(condition, name, extra) {
    if (condition) { pass++; console.log('  ✓ ' + name); }
    else { fails.push(name + (extra !== undefined ? ' → ' + extra : '')); console.log('  ✗ ' + name, extra === undefined ? '' : extra); }
}

const FNS = [
    'infantryAmmoEligible', 'initializeInfantryAmmo', 'syncInfantryAmmoStrength',
    'generateBattalion', 'cloneTemplate', 'assignUniqueCrewKeys',
    'getPresetSignature', 'getBattalionSignature'
];
const parts = FNS.map(f => { try { return extractFn(HTML, f); } catch (e) { return ''; } });
parts.push(extractFn(BS_SRC, 'battleBuilderAdd'));
parts.push(extractFn(BS_SRC, 'battleBuilderAddedCount'));
parts.push(extractFn(BS_SRC, 'battleBuilderUnits'));
parts.push(extractFn(BS_SRC, 'repairDutchMg5Icon'));
parts.push(extractFn(TR_SRC, 'notifyEnemyPhaseComplete'));
try { parts.push(extractFn(HTML, 'deepCloneGameData')); } catch (e) {}
const prelude = parts.join('\n\n') + `
var battleBuilderView = {side:'player', faction:null, category:'Все', search:'', pane:'catalog'};
var selectedFaction = null;
function standaloneRosterEditable() { return true; }
function tacticalInitializeSquadMorale() {}
function ensureAP() {}
function battleBuilderRefresh() {}
function tacticalBattleStillFought() { return true; }
var __logs = [];
function log(m) { __logs.push(String(m)); }
var __toasts = [];
var window = { toast: function(m) { __toasts.push(String(m)); } };
`;

function makeSandbox() {
    const ad = freshAppData();
    const s = createSandbox(ad, {prelude});
    s.run('appData.templates = SQUAD_TEMPLATES.map(t => JSON.parse(JSON.stringify(t)));');
    return {s, ad, logs: s.logs || []};
}

// ── п.4: иконка пресета у генерации батальона ──
{
    const {s} = makeSandbox();
    const found = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const battalion = generateBattalion('BeVe', []);
        const out = {};
        const visitUnit = u => {
            (u.squads || []).forEach(sq => { out[sq.name] = sq.icon || null; });
            (u.platoons || []).forEach(pl => (pl.squads || []).forEach(sq => { out[sq.name] = sq.icon || null; }));
            if (u.hq) out[u.hq.name] = u.hq.icon || null;
        };
        battalion.units.forEach(visitUnit);
        return out;
    })())`));
    ok(found['Пулемётный расчёт №5'] === 'images/BeVe/отделение пуль2.jpg',
        'п.4: Пулемётный расчёт №5 (гол.) получает иконку «отделение пуль2.jpg»', found['Пулемётный расчёт №5']);
    ok(found['Расчёт ПТО №2'] === 'images/BeVe/пто2.jpg',
        'п.4: Расчёт ПТО №2 получает собственную иконку пресета', found['Расчёт ПТО №2']);
    ok(found['Пулемётный расчёт №4'] === 'images/BeVe/отделение пуль4.jpg',
        'п.4: Пулемётный расчёт №4 keeps template icon (no preset override)', found['Пулемётный расчёт №4']);
    ok(!String(found['Пулемётный расчёт №4'] || '').includes('штаб'),
        'п.4: иконка взвода/роты не штампуется на отряды без собственной иконки');
}

// ── п.4: лечение старого сейва ──
{
    const {s} = makeSandbox();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const data = { squads: [
            {name:'Пулемётный расчёт №5', faction:'BeVe', templateName:'Пулеметный расчёт №2', icon:'images/BeVe/mg-team-2.png'},
            {name:'Пулемётный расчёт №2', faction:'BeVe', templateName:'Пулеметный расчёт №2', icon:'images/BeVe/mg-team-2.png'},
            {name:'Пулемётный расчёт №5', faction:'BeVe', templateName:'Пулеметный расчёт №5', icon:'images/BeVe/отделение пуль5.jpg'}
        ]};
        const changed = repairDutchMg5Icon(data);
        return {changed, icons: data.squads.map(x => x.icon)};
    })())`));
    ok(res.changed === 1 && res.icons[0] === 'images/BeVe/отделение пуль2.jpg',
        'п.4: старый сейв — иконка №5 исправлена на «отделение пуль2.jpg»', JSON.stringify(res));
    ok(res.icons[1] === 'images/BeVe/mg-team-2.png' && res.icons[2] === 'images/BeVe/отделение пуль5.jpg',
        'п.4: прочие отряды не задеты', JSON.stringify(res.icons));
}

// ── п.2: дубль юнита в конструкторе запрещён ──
{
    const {s} = makeSandbox();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        appData.squads = []; appData.map = appData.map || {grid:{}, enemySquads:[]}; appData.map.enemySquads = [];
        const mk = name => ({name, type:'infantry_platoon', squads:[{name:name+'-отр', faction:'BeVe', fighters:[{name:'Б1',hp:3,maxHp:3}]}]});
        const unit = mk('1-й взвод (гол.)');
        const first = battleBuilderAdd(unit, 'player');
        const countAfterFirst = battleBuilderUnits('player').length;
        const second = battleBuilderAdd(unit, 'player');
        const countAfterSecond = battleBuilderUnits('player').length;
        const rejectStatus = battleBuilderView.status || '';
        const other = battleBuilderAdd(mk('2-й взвод (гол.)'), 'player');
        return {first, second, other, countAfterFirst, countAfterSecond,
            countFinal: battleBuilderUnits('player').length, status: rejectStatus};
    })())`));
    ok(res.first === true && res.countAfterFirst === 1, 'п.2: первое добавление юнита проходит', JSON.stringify(res));
    ok(res.second === false && res.countAfterSecond === 1,
        'п.2: повторное добавление того же юнита отклонено (состав не вырос)', JSON.stringify(res));
    ok(/уже в составе/.test(res.status), 'п.2: причина отказа показана в статусе', res.status);
    ok(res.other === true && res.countFinal === 2, 'п.2: другой юнит по-прежнему добавляется', JSON.stringify(res));
}

// ── п.5: уведомление о начале хода в отдельном онлайн-бою ──
{
    const {s, logs} = makeSandbox();
    const res = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const battle = {id: 42, standaloneOnline: true, hexKey: '0,0'};
        appData.campaign.standaloneOnline = true;
        appData.campaign.activeBattles = [battle];
        notifyEnemyPhaseComplete(battle, 'online');
        const afterStandalone = __toasts.slice();
        const logsAfterStandalone = __logs.slice();
        __toasts.length = 0; __logs.length = 0;
        // Обычный кампанейный бой при одном бое по-прежнему молчит (порог ≥2).
        const camp = {id: 43, hexKey: '1,1'};
        appData.campaign.standaloneOnline = false;
        appData.campaign.activeBattles = [camp];
        notifyEnemyPhaseComplete(camp, 'online');
        return {afterStandalone, campToasts: __toasts.slice(), logs: logsAfterStandalone};
    })())`));
    ok(res.afterStandalone.length === 1 && /ваш ход начался/.test(res.afterStandalone[0]),
        'п.5: отдельный онлайн-бой — тоast о начале хода при одном бое', JSON.stringify(res.afterStandalone));
    ok(res.logs.some(m => /ваш ход начался/.test(m)) || (logs || []).some(m => /ваш ход начался/.test(m)), 'п.5: уведомление также в журнале боя');
    ok(res.campToasts.length === 0, 'п.5: поведение кампанейных боёв не изменилось (тихо при <2 боёв)', JSON.stringify(res.campToasts));
}

console.log(`\nv13.295 online setup fixes: ${pass} passed` + (fails.length ? `, FAIL ${fails.length}: ${fails.join('; ')}` : ', все проверки пройдены'));
process.exit(fails.length ? 1 : 0);
