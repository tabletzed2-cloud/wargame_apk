'use strict';
// v13.239: одиночный бой по шагам — свой состав → противник и карточки → карта →
// расстановка → бой; иконки и отклик кнопок каталога; лишние вкладки только в
// песочнице; уведомление о срабатывании «Длинного дыхания».
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, ROOT, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const SETUP = read('js/battle_setup.js');
const PLAYER_UI = read('js/player_ui.js');
const CSS = read('css/player_ui.css');
const ACTIONS = read('js/map_actions.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }

function setupCtx(extra) {
  const ctx = Object.assign({console, inStandaloneBattle: true, selectedFaction: 'BeVe', TACTICAL_MAP_SIZE: 20,
    appData: {squads: [], map: {grid: {}, enemySquads: []}, campaign: {}, currentBattleId: null},
    saveData() {}, log() {}}, extra || {});
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'standaloneSetupState'), ctx);
  vm.runInContext(sliceFunction(HTML, 'standaloneEnemyHexKey'), ctx);
  vm.runInContext(SETUP, ctx);
  return ctx;
}
const grid = () => { const g = {}; for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) g[`${c},${r}`] = {type: 'grass', squadIds: [], enemySquadIds: []}; return g; };

ok('шаги: без своих нельзя к противнику, без противника — к карте/расстановке', () => {
  const ctx = setupCtx();
  const block = step => vm.runInContext(`standaloneWizardBlock(${JSON.stringify(step)})`, ctx);
  assert.equal(block('player'), '');
  assert.match(block('enemy'), /своё подразделение/);
  ctx.appData.squads.push({name: 'A', fighters: []});
  assert.equal(block('enemy'), '');
  assert.match(block('map'), /противника/);
  assert.match(block('placement'), /противника/);
  ctx.appData.map.enemySquads.push({name: 'B', fighters: []});
  assert.equal(block('map'), ''); assert.equal(block('placement'), '');
  assert.equal(vm.runInContext('standaloneWizardStep()', ctx), 'player', 'новый бой — шаг 1');
  ctx.appData._standaloneSetup.step = 'чепуха';
  assert.equal(vm.runInContext('standaloneWizardStep()', ctx), 'player');
  assert.deepEqual(JSON.parse(vm.runInContext('JSON.stringify(STANDALONE_WIZARD_STEPS.map(s=>s.id))', ctx)), ['player', 'enemy', 'map', 'placement', 'battle']);
});

ok('мастер активен только в офлайн-подготовке; после старта — фаза «live»', () => {
  const ctx = setupCtx();
  assert.equal(vm.runInContext('standaloneUiPhase()', ctx), 'setup');
  ctx.appData._standaloneSetup = {started: true, entryDirs: ['W']};
  assert.equal(vm.runInContext('standaloneWizardActive()', ctx), false);
  assert.equal(vm.runInContext('standaloneUiPhase()', ctx), 'live');
  ctx.appData._standaloneSetup.started = false; ctx.appData.currentBattleId = 7;
  assert.equal(vm.runInContext('standaloneUiPhase()', ctx), '', 'бой кампании — не одиночный');
  ctx.appData.currentBattleId = null; ctx.appData.campaign.online = true;
  assert.equal(vm.runInContext('standaloneWizardActive()', ctx), false, 'онлайн — свой порядок');
  ctx.appData.campaign.online = false; ctx.inStandaloneBattle = false;
  assert.equal(vm.runInContext('standaloneUiPhase()', ctx), '');
});

ok('неразмещённые: свои и противник по сетке, пассажиры БТР не требуют гекса', () => {
  const ctx = setupCtx();
  ctx.appData.map.grid = grid();
  ctx.appData.squads.push({name: 'A'}, {name: 'B'}, {name: 'C', embarkedInBtr: true});
  ctx.appData.map.enemySquads.push({name: 'X'}, {name: 'Y'});
  ctx.appData.map.grid['1,1'].squadIds.push(0); ctx.appData.map.grid['2,2'].enemySquadIds.push(1);
  const unplaced = side => JSON.parse(vm.runInContext(`JSON.stringify(standaloneWizardUnplaced(${JSON.stringify(side)}).map(x=>x.i))`, ctx));
  assert.deepEqual(unplaced('player'), [1]);
  assert.deepEqual(unplaced('enemy'), [0]);
  assert.equal(vm.runInContext('standaloneOwnHexKey(0)', ctx), '1,1');
});

ok('ручная вкладка «Поле боя» во время составов → шаг расстановки; «Бой» → шаг состава', () => {
  const ctx = setupCtx();
  ctx.appData.squads.push({name: 'A'}); ctx.appData.map.enemySquads.push({name: 'X'});
  vm.runInContext('standaloneWizardRender = function(){}', ctx);
  vm.runInContext("standaloneWizardOnTab('mapTab')", ctx);
  assert.equal(ctx.appData._standaloneSetup.step, 'placement');
  vm.runInContext("battleBuilderView.side='enemy'; standaloneWizardOnTab('battleTab')", ctx);
  assert.equal(ctx.appData._standaloneSetup.step, 'enemy');
  vm.runInContext("standaloneWizardSwitching = true; standaloneWizardOnTab('mapTab')", ctx);
  assert.equal(ctx.appData._standaloneSetup.step, 'enemy', 'переход самого мастера не перехватывается');
});

ok('каталог: иконка позиции, счётчик «В составе», отклик кнопки после перерисовки', () => {
  const ctx = setupCtx();
  assert.equal(vm.runInContext("battleBuilderIconUrl({squads:[{icon:'images/a.png'}]})", ctx), 'images/a.png');
  assert.equal(vm.runInContext("battleBuilderIconUrl({icon:'images/u.png',squads:[{icon:'images/a.png'}]})", ctx), 'images/u.png');
  assert.match(SETUP, /battleBuilderView\.flash = \{name: unit\.name, side, until: Date\.now\(\) \+ 1600\}/);
  assert.match(SETUP, /add\.classList\.add\('is-added'\);add\.textContent=`✓ Добавлено \(\$\{added\}\)`/);
  assert.match(SETUP, /copy\.catalogName = unit\.name;/);
  ctx.appData._battleBuilder = {player: [{name: '1-й взвод · И1', catalogName: '1-й взвод'}, {name: '1-й взвод · И2'}], enemy: [], serial: 2};
  ctx.appData.squads.push({opUnitName: '1-й взвод · И1'}, {opUnitName: '1-й взвод · И2'});
  assert.equal(vm.runInContext("battleBuilderAddedCount({name:'1-й взвод'},'player')", ctx), 2);
  assert.match(CSS, /button\.battle-builder-add\.is-added \{ background: #27ae60 !important;/);
  assert.match(CSS, /button\.battle-builder-add:active, \.battle-builder-columns button\.battle-builder-add\.is-pressed \{ transform: scale\(\.95\)/);
});

ok('вкладки: в подготовке скрыта вся полоса, в бою — всё, кроме «Бой» и «Поле боя»; песочница возвращает', () => {
  assert.match(CSS, /body\.standalone-setup:not\(\.player-sandbox\) #battleApp > \.tab,/);
  assert.match(CSS, /body\.standalone-live:not\(\.player-sandbox\) #battleApp \.tablinks:not\(\[onclick\*="'battleTab'"\]\):not\(\[onclick\*="'mapTab'"\]\) \{ display: none !important; \}/);
  assert.match(CSS, /body\.standalone-setup:not\(\.player-sandbox\) \.standalone-sandbox-only/);
  assert.match(PLAYER_UI, /document\.body\.classList\.toggle\('standalone-setup', soloPhase === 'setup'\)/);
  assert.match(PLAYER_UI, /if \(repoMaps && wizardSlot\) move\('repoMapLoadPanel', wizardSlot\);/);
  assert.match(sliceFunction(HTML, 'renderStandaloneEnemyRoster'), /templateRow\.className = 'standalone-sandbox-only standalone-enemy-template-row'/);
});

ok('панель подготовки и вкладки подключены к мастеру; «Продолжить» помнит шаг', () => {
  const panel = sliceFunction(HTML, 'renderStandaloneSetupPanel');
  assert.match(panel, /standaloneWizardRenderSetupPanel\(panel\);/);
  assert.match(panel, /if \(setup\.started\) \{ panel\.style\.display = 'none'; return; \}/);
  assert.match(sliceFunction(HTML, 'openTab'), /standaloneWizardOnTab\(tabName\)/);
  assert.match(sliceFunction(HTML, 'resumeStandaloneBattle'), /standaloneWizardGo\(savedWizardStep\)/);
  const hex = sliceFunction(HTML, 'handleHexAction');
  assert.match(hex, /standaloneWizardAfterPlace\('player'\)/);
  assert.match(hex, /standaloneWizardAfterPlace\('enemy'\)/);
});

ok('«Длинное дыхание»: всплывающее сообщение при срабатывании и метка «готово»', () => {
  const toasts = [];
  const ctx = {console, toasts, setTimeout: fn => fn(), window: {toast: (m, k) => toasts.push([m, k])}};
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalNotifyLastBreath'), ctx);
  const text = vm.runInContext("tacticalNotifyLastBreath({name:'Отделение'}, 'player', 'd6=[6, 5] (попадание на 5–6) → урон по «Враг»: 2.')", ctx);
  assert.match(text, /^🫁 Ваша карта «Длинное дыхание»: отряд «Отделение» погиб и d6=\[6, 5\]/);
  assert.deepEqual(toasts[0], [text, 'success']);
  vm.runInContext("tacticalNotifyLastBreath({name:'Чужие'}, 'enemy', 'сработало')", ctx);
  assert.match(toasts[1][0], /^🫁 Карта противника/); assert.equal(toasts[1][1], 'warn');
  const resolve = sliceFunction(HTML, 'tacticalResolveLastBreath');
  assert.equal((resolve.match(/tacticalNotifyLastBreath\(/g) || []).length, 2, 'и при уроне, и когда рядом нет пехоты');
  assert.match(ACTIONS, /squad\.effects && squad\.effects\.lastBreath \? `<span class="map-card-ready"[^`]*>🫁 Длинное дыхание готово<\/span>`/);
});

console.log(`regression v13.239 standalone wizard: ${passed}/8 passed`);
