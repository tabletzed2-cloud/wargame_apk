'use strict';
// v13.226: простое меню («Продолжить» / новый «Бой» / новая «Кампания»), командный
// режим всегда включён, визуальные карточки и перетаскивание в одиночном бою,
// приглушение отрядов без ОД и меню «сначала цель».
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, HTML, sliceFunction} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const placementJs = read('js/placement.js');
const battleSetupJs = read('js/battle_setup.js');
const mapActionsJs = read('js/map_actions.js');
const playerCss = read('css/player_ui.css');
const menuCss = read('css/main_menu.css');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const json = value => JSON.parse(JSON.stringify(value));
function run(ctx, sources) {
  vm.createContext(ctx);
  sources.forEach(src => vm.runInContext(src, ctx));
  return ctx;
}

ok('main menu: Continue + new Battle/Campaign + Online, the rest under «Ещё»', () => {
  const menu = HTML.slice(HTML.indexOf('<div id="mainMenu"'), HTML.indexOf('<div id="factionModal"'));
  const visibleButtons = [...menu.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)]
    .filter(m => !/hidden/.test(m[0])).map(m => m[1].replace(/<[^>]*>/g, '').trim());
  const topLevel = menu.slice(0, menu.indexOf('<details'));
  const topButtons = [...topLevel.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)]
    .map(m => m[1].replace(/<[^>]*>/g, '').trim());
  // ⚡ v13.247: вместо двух кнопок обучения — одна, открывающая меню двух курсов.
  // ⚡ v13.263: в главном меню появилась «📚 Библиотека» (вооружение, техника,
  //    награды по фракциям) — инвентарь кнопок обновлён.
  // ⚡ v13.310: иконки кнопок — единый SVG-набор (.menu-glyph > svg), текста глифов больше нет.
  // ⚡ v13.319: с v13.316 в топ-меню вторая кнопка — «🌐 Продолжить онлайн-игру»
  //    (тест падал детерминированно, а не «флейком»: список не обновили).
  assert.deepEqual(topButtons, ['Продолжить', '🌐Продолжить онлайн-игру', 'Бой', 'Обучение', 'Библиотека', 'Кампания', 'Играть онлайн']);
  assert.match(topLevel, /<span class="menu-glyph"[^>]*><svg[\s\S]*?<\/svg><\/span><span>Бой<\/span>/, 'иконка «Боя» — SVG в едином наборе');
  assert.match(topLevel, /id="btnContinueMenu"[^>]*onclick="continueLastSession\(\)"/);
  assert.match(topLevel, /onclick="newStandaloneBattleFromMenu\(\)"/);
  assert.match(topLevel, /onclick="newCampaignFromMenu\(\)"/);
  assert.match(topLevel, /id="btnTrainingMenu"[^>]*onclick="openTrainingMenu\(\)"/);
  assert.match(topLevel, /id="btnLibraryMenu"[^>]*onclick="openLibraryMenu\(\)"/);
  // Меню обучения с двумя курсами есть в разметке (после онлайн-модалки).
  assert.match(HTML, /id="trainingMenuModal"/, 'training menu modal present');
  assert.match(HTML, /onclick="closeTrainingMenu\(\); newTrainingFromMenu\(\)"/, 'modal offers single-battle course');
  assert.match(HTML, /onclick="closeTrainingMenu\(\); newCampaignTrainingFromMenu\(\)"/, 'modal offers campaign-training course');
  const more = menu.slice(menu.indexOf('<details'), menu.indexOf('</details>'));
  for (const label of ['Правила', 'История', 'Обновить игру (свежая версия)', 'Сбросить все данные', 'Выход'])
    assert.ok(more.includes(label), label + ' under «Ещё»');
  assert.ok(!visibleButtons.some(t => /Быстрый старт|Командный режим|Вернуться к кампании/.test(t)), 'no legacy buttons visible');
  assert.match(menuCss, /#mainMenu::before,\s*#mainMenu::after \{ display: none !important; \}/, 'декоративные боковые панели отключены');
  assert.match(menuCss, /#mainMenu \.main-menu-more-body \.menu-btn\s*\{\s*display: grid;/, 'служебные кнопки «Ещё» — та же сетка глиф+подпись, что у главных');
  assert.match(HTML, /class="main-menu-emblem"/, 'эмблема вынесена в явный элемент шапки');
  // Legacy ids remain for old handlers, hidden.
  assert.match(menu, /<button[^>]*id="hardModeBtn"[^>]*hidden[^>]*onclick="toggleHardMode\(\)"/);
  assert.match(menu, /<button[^>]*id="btnReturnToCampaignMenu"[^>]*hidden/);
  // Version once at the top; the badge lives in «Ещё».
  assert.ok(more.includes('id="appVersionBadge"'));
  // Quick start moved to the campaign scenario screen.
  assert.match(sliceFunction(HTML, 'showScenarioSelection'), /onclick="quickStartCampaign\(\)"/);
});

ok('command mode is always on: declaration, load and toggle never disable', () => {
  assert.match(HTML, /let hardMode = \{\s*enabled: true,/);
  assert.match(HTML, /hardMode\.enabled = true; \/\/ ⚡ v13\.226: командный режим всегда включён/);
  assert.doesNotMatch(HTML, /hardMode\.enabled = appData\.hardMode\.enabled/);
  assert.doesNotMatch(HTML, /hardMode\.enabled = !hardMode\.enabled/);
  let inits = 0, saves = 0;
  const ctx = run({
    hardMode: {enabled: false}, appData: {campaign: {active: false}},
    initHardMode() { inits++; }, updateHardModeButtons() {}, buildOperationalUnits() {},
    applyHardModeUI() {}, saveData() { saves++; }, console,
  }, [sliceFunction(HTML, 'toggleHardMode'), sliceFunction(HTML, 'ensureCommandModeAlwaysOn')]);
  ctx.toggleHardMode();
  assert.equal(ctx.hardMode.enabled, true);
  ctx.toggleHardMode();
  assert.equal(ctx.hardMode.enabled, true, 'second toggle keeps it on');
  assert.equal(inits, 1, 'initialised once when it was off');
  assert.equal(saves, 1);
  // UI: the operational toggle and hint are hidden.
  const ui = sliceFunction(HTML, 'applyHardModeUI');
  assert.match(ui, /opBtn\.hidden = true/);
  assert.match(ui, /hint\.hidden = true/);
});

function sessionCtx(appData) {
  return run({appData, console, confirm: () => true,
    campaignCanResume() { const c = appData.campaign; return !!(c && c.active && c.scenario && c.battalions && c.battalions.player); }},
  ['standaloneCanResume', 'continueMenuTarget', 'continueMenuDescription', 'clearStandaloneBattleState']
    .map(name => sliceFunction(HTML, name)).concat(['var TACTICAL_MAP_SIZE = 33, currentTurn = 4, actionPoints = {0:{ap:1}}, currentSquad = 1, currentSquadIndex = 2;']));
}
const campaign = () => ({active: true, scenario: 'valencia', battalions: {player: {}}, currentTurn: 3});

ok('Continue resumes the most recent session', () => {
  const data = {campaign: campaign(), squads: [{name: 'A'}], map: {enemySquads: [{name: 'E'}], grid: {}}, lastSession: 'standalone', currentBattleId: null, currentTurn: 2};
  const ctx = sessionCtx(data);
  assert.equal(ctx.continueMenuTarget(), 'standalone');
  assert.match(ctx.continueMenuDescription('standalone'), /Одиночный бой · подготовка · отрядов: 1 против 1/);
  data._standaloneSetup = {started: true};
  assert.match(ctx.continueMenuDescription('standalone'), /ход 2/);
  data.lastSession = 'campaign';
  assert.equal(ctx.continueMenuTarget(), 'campaign', 'campaign was used last');
  assert.match(ctx.continueMenuDescription('campaign'), /Кампания «Валенсия» · ход 3/);
  data.campaign = {active: false};
  assert.equal(ctx.continueMenuTarget(), null, 'standalone data replaced by a campaign battle is not resumable');
  data.lastSession = 'standalone'; data.currentBattleId = 'b1';
  assert.equal(ctx.continueMenuTarget(), null, 'open campaign battle is never a standalone resume');
  data.currentBattleId = null; data.squads = []; data.map.enemySquads = [];
  assert.equal(ctx.continueMenuTarget(), null, 'empty standalone draft is not offered');
  data.squads = [{}]; data.campaign = {standaloneOnline: true};
  assert.equal(ctx.continueMenuTarget(), null, 'online standalone room is resumed from the online menu');
});

ok('new Battle clears only standalone state; campaign platoon cards survive', () => {
  const data = {
    campaign: campaign(), currentBattleId: 'stale', lastSession: 'standalone', currentTurn: 4,
    squads: [{name: 'A'}], map: {grid: {'0,0': {squadIds: [0]}}, enemySquads: [{name: 'E'}], baseHexSize: 30, zoomLevel: 2, mapSize: 33},
    _battleBuilder: {player: [{name: 'P · И1'}], enemy: [{name: 'E · П2'}], serial: 2},
    _standaloneSetup: {started: true}, _standaloneAP: {0: {ap: 0}},
    activeCards: [{name: 'Двойной БК', opUnitName: 'P · И1'}, {name: 'X', opUnitName: 'E · П2'}, {name: 'Кампания', opUnitName: '1-й взвод'}, {name: 'Ночь'}],
  };
  const ctx = sessionCtx(data);
  ctx.clearStandaloneBattleState();
  assert.equal(data.currentBattleId, null);
  assert.deepEqual(json(data.squads), []);
  assert.deepEqual(json(data.map), {grid: {}, enemySquads: [], centers: [], mode: 'view', baseHexSize: 30, zoomLevel: 2, mapSize: 20});
  assert.deepEqual(json(data._battleBuilder), {player: [], enemy: [], serial: 0});
  assert.equal(data._standaloneSetup, undefined);
  assert.equal(data._standaloneAP, undefined);
  assert.deepEqual(json(data.activeCards.map(c => c.name)), ['Кампания', 'Ночь']);
  assert.equal(data.lastSession, null);
  assert.equal(data.currentTurn, 1);
  assert.equal(vm.runInContext('TACTICAL_MAP_SIZE + "/" + currentTurn + "/" + JSON.stringify(actionPoints) + "/" + currentSquadIndex', ctx), '20/1/{}/-1');
  assert.ok(data.campaign.active, 'campaign untouched');
});

ok('menu entry points: fresh starts with confirmation, resume without prompt()', () => {
  const battle = sliceFunction(HTML, 'newStandaloneBattleFromMenu');
  assert.match(battle, /standaloneCanResume\(\) &&\s*!confirm\(/);
  assert.match(battle, /clearStandaloneBattleState\(\);\s*openBattle\(\);/);
  const camp = sliceFunction(HTML, 'newCampaignFromMenu');
  assert.match(camp, /if \(campaignCanResume\(\)\) \{\s*if \(!confirm\([^]*startFreshCampaignProgress\(\);/);
  assert.match(camp, /openCampaign\(\);/);
  const resume = sliceFunction(HTML, 'resumeStandaloneBattle');
  assert.doesNotMatch(resume, /prompt\(/);
  assert.match(resume, /actionPoints = JSON\.parse\(JSON\.stringify\(saved\)\)/);
  assert.doesNotMatch(resume, /clearStandaloneBattleState|startBattleModule/);
  assert.match(sliceFunction(HTML, 'startBattleModule'), /appData\.lastSession = 'standalone'/);
  assert.match(sliceFunction(HTML, 'switchToBattle'), /appData\.lastSession = 'campaign'/);
  assert.match(sliceFunction(HTML, 'returnToCampaignFromMenu'), /inStandaloneBattle = false;/, 'Continue into the campaign leaves standalone card context');
  assert.match(sliceFunction(HTML, 'quickStartCampaign'), /inStandaloneBattle = false;/);
  assert.match(sliceFunction(HTML, 'renderStandaloneSetupPanel'), /installBattlePlacementTray\(\)/, 'drag listener installed for standalone preparation');
  assert.match(sliceFunction(HTML, 'showOnlyAppScreen'), /screenId === 'campaignApp'\) appData\.lastSession = 'campaign'/);
  assert.match(sliceFunction(HTML, 'saveData'), /appData\._standaloneAP = JSON\.parse\(JSON\.stringify\(actionPoints\)\)/);
  assert.match(sliceFunction(HTML, 'standaloneStartBattle'), /setup\.started = true/);
  assert.match(sliceFunction(HTML, 'renderStandaloneSetupPanel'), /if \(setup\.started\) \{ panel\.style\.display = 'none'; return; \}/);
  assert.match(HTML, /resumeScreen === 'battle' && appData\.lastSession === 'standalone' && standaloneCanResume\(\)\) \{[^}]*resumeStandaloneBattle\(\);/);
});

ok('reset needs the typed confirmation word', () => {
  const ctx = run({}, ['var RESET_CONFIRM_WORD = \'СБРОС\';', sliceFunction(HTML, 'resetConfirmWordMatches')]);
  assert.equal(ctx.resetConfirmWordMatches('СБРОС'), true);
  assert.equal(ctx.resetConfirmWordMatches('  сброс '), true);
  assert.equal(ctx.resetConfirmWordMatches('да'), false);
  assert.equal(ctx.resetConfirmWordMatches(''), false);
  assert.doesNotMatch(sliceFunction(HTML, 'resetAllData'), /removeItem|location\.reload/, 'the dialog itself never wipes data');
  assert.match(sliceFunction(HTML, 'performResetAllData'), /safeLocalStorage\('removeItem', STORAGE_KEY\)/);
});

ok('standalone card picker renders campaign-style selectable cards', () => {
  const el = battleSetupJs.slice(battleSetupJs.indexOf('function battleBuilderCardElement'), battleSetupJs.indexOf('async function battleBuilderCards'));
  assert.match(el, /'card-item selectable battle-builder-card'/);
  assert.match(el, /card-type-badge bonus/);
  assert.match(el, /safeImageUrl\(card\.icon\)/);
  assert.doesNotMatch(el, /innerHTML/, 'card text is set with textContent');
  const dialog = battleSetupJs.slice(battleSetupJs.indexOf('async function battleBuilderCards'), battleSetupJs.indexOf('var battleBuilderView'));
  assert.match(dialog, /classList\.toggle\('selected', c\.checked\)/);
  assert.match(dialog, /Выбрано: \$\{names\.length\} из \$\{limit\}/);
  assert.match(dialog, /battleBuilderCommitCards\(unit,side,selectedNames\(\)\)/, 'commit still validates via battleBuilderValidateCards');
  assert.match(playerCss, /\.battle-builder-card-dialog \.card-item\.selected \.battle-builder-card-mark/);
  // Side counts ignore the unit being edited.
  const ctx = run({battleBuilderUnits: () => units}, [sliceFunction(battleSetupJs, 'battleBuilderSideCardCounts')]);
  var units = [{cardSelection: {cards: [{name: 'A', type: 'bonus'}, {name: 'D', type: 'negative'}]}}, {cardSelection: {cards: [{name: 'A', type: 'bonus'}]}}];
  assert.deepEqual(json([...ctx.battleBuilderSideCardCounts('player', units[1])]), [['A', 1]]);
  assert.deepEqual(json([...ctx.battleBuilderSideCardCounts('player', null)]), [['A', 2]]);
});

function placementCtx(over) {
  const appData = {currentBattleId: null, map: {mode: 'place', placementSquadIdx: null, grid: {
    '1,1': {squadIds: [0, 1], enemySquadIds: [0]}, '2,2': {squadIds: [], enemySquadIds: [0, 1]}, '3,3': {squadIds: [2], enemySquadIds: []}},
    enemySquads: [{name: 'E0'}, {name: 'E1'}]}, squads: [{name: 'A'}, {name: 'B'}, {name: 'C', embarkedInBtr: true}]};
  return run({appData, inStandaloneBattle: true, standaloneRosterEditable: () => true, console, ...over},
    ['standalonePlacementDragActive', 'standalonePlacementCanDragEnemies', 'standalonePlacementPickAt'].map(n => sliceFunction(placementJs, n)));
}

ok('standalone preparation: placed squads (and offline enemies) can be dragged', () => {
  let ctx = placementCtx();
  assert.equal(ctx.standalonePlacementDragActive(), true);
  assert.deepEqual(json(ctx.standalonePlacementPickAt('1,1')), {side: 'player', idx: 1}, 'own squad has priority (top icon)');
  ctx.appData.map.placementSquadIdx = 0;
  assert.deepEqual(json(ctx.standalonePlacementPickAt('1,1')), {side: 'player', idx: 0}, 'selected squad is picked');
  assert.deepEqual(json(ctx.standalonePlacementPickAt('2,2')), {side: 'enemy', idx: 1});
  assert.equal(ctx.standalonePlacementPickAt('3,3'), null, 'embarked passenger is moved with its carrier only');
  assert.equal(ctx.standalonePlacementPickAt('9,9'), null);
  ctx.appData.map.mode = 'edit';
  assert.equal(ctx.standalonePlacementDragActive(), false, 'terrain editor keeps its clicks');
  ctx = placementCtx({onlineStandaloneSession: () => true});
  assert.equal(ctx.standalonePlacementPickAt('2,2'), null, 'online: only own squads');
  ctx = placementCtx({standaloneRosterEditable: () => false});
  assert.equal(ctx.standalonePlacementDragActive(), false, 'after «Начать бой» no dragging');
  ctx = placementCtx(); ctx.appData.currentBattleId = 'b1';
  assert.equal(ctx.standalonePlacementDragActive(), false, 'campaign battles use their own placement phase');
  const tray = sliceFunction(placementJs, 'installBattlePlacementTray');
  assert.match(tray, /else if \(standalonePlacementDragActive\(\)\) \{\s*const pick = standalonePlacementPickAt\(key\);/);
  assert.match(tray, /standalonePlacementDropEnemy\(d\.idx, keyE\)/);
  assert.match(tray, /handleHexAction\(key, null\)/, 'own squads move through the regular place branch');
});

ok('squads without AP are dimmed only in the player phase of a live battle', () => {
  let ap = 0;
  const appData = {currentBattleId: null, map: {activeSide: 'player'}, _standaloneSetup: {started: true}};
  const ctx = run({appData, inStandaloneBattle: true, getAP: () => ap, getCurrentBattleRecord: () => battle, console},
    [sliceFunction(HTML, 'tacticalSquadDimmedForNoAP')]);
  var battle = null;
  const squad = {name: 'A'};
  assert.equal(ctx.tacticalSquadDimmedForNoAP(squad, 0), true);
  ap = 1; assert.equal(ctx.tacticalSquadDimmedForNoAP(squad, 0), false);
  ap = 0; appData.map.activeSide = 'enemy';
  assert.equal(ctx.tacticalSquadDimmedForNoAP(squad, 0), false, 'enemy phase');
  appData.map.activeSide = 'player'; appData._standaloneSetup.started = false;
  assert.equal(ctx.tacticalSquadDimmedForNoAP(squad, 0), false, 'standalone preparation');
  appData.currentBattleId = 'b'; battle = {placement: {phase: 'player'}};
  assert.equal(ctx.tacticalSquadDimmedForNoAP(squad, 0), false, 'campaign placement');
  battle.placement.phase = 'done';
  assert.equal(ctx.tacticalSquadDimmedForNoAP(squad, 0), true);
  assert.equal(ctx.tacticalSquadDimmedForNoAP({isDestroyed: true}, 0), false, 'destroyed squads keep their red cross look');
  assert.match(HTML, /if \(dimNoAp\) ctx\.globalAlpha = TACTICAL_NO_AP_ICON_ALPHA;/);
});

ok('target-first: tapping a detected enemy offers the attack menu with reasons', () => {
  const appData = {map: {grid: {'5,5': {squadIds: [], enemySquadIds: [0, 1]}, '6,6': {squadIds: [], enemySquadIds: [1]}}, enemySquads: [{name: 'E0', detected: true}, {name: 'E1', hidden: true}]},
    squads: [{name: 'Отделение', ammoSmall: 10}]};
  let ap = 4;
  const ctx = run({appData, console, getAP: () => ap,
    MAP_ACTION_DEFS: [
      {id: 'smallArms', label: '🔫 Стрелковое', show: s => s.ammoSmall > 0},
      {id: 'sniper', label: '🎯 Снайпер', show: () => true},
      {id: 'thermite', aiOnly: true, label: 'x', show: () => true},
      {id: 'ordnance', label: '💥', show: () => false}],
    mapActionEnemyTargetable: e => !!e && e.detected && !e.hidden,
    mapActionEvalTarget: (def, idx, enemyIdx) => def.id === 'smallArms' ? {ok: true} : {ok: false, reason: 'вне дальности'},
    tacticalActionAllowed: () => true, tacticalIsMeleeEngaged: () => false,
    getTacticalActiveSide: () => 'player', placementPendingReason: () => ''},
  ['mapTargetFirstOptions', 'mapTargetFirstEligible'].map(n => sliceFunction(mapActionsJs, n)));
  const res = ctx.mapTargetFirstOptions(0, '5,5');
  assert.deepEqual(json(res.enemies), [0]);
  assert.deepEqual(json(res.options.map(o => [o.def.id, o.ok, o.target, o.reason])), [['smallArms', true, 0, ''], ['sniper', false, null, 'вне дальности']]);
  assert.equal(ctx.mapTargetFirstEligible(0, '5,5'), true);
  assert.equal(ctx.mapTargetFirstEligible(0, '6,6'), false, 'hidden enemy is not revealed by the menu');
  ap = 0;
  assert.deepEqual(json(ctx.mapTargetFirstOptions(0, '5,5').options.map(o => o.reason)), ['нет ОД', 'нет ОД']);
  appData.map.pendingMapAttack = {type: 'smallArms'};
  assert.equal(ctx.mapTargetFirstEligible(0, '5,5'), false, 'an action already waiting for a target keeps its flow');
  assert.match(HTML, /mapTargetFirstEligible\(selectedIdx, key\)\) \{\s*const pt = [^;]*;\s*mapShowTargetFirstMenu\(selectedIdx, key, pt\.x, pt\.y\);/);
  const menu = sliceFunction(mapActionsJs, 'mapShowTargetFirstMenu');
  assert.match(menu, /mapAction\(opt\.def\.id\);\s*if \(appData\.map\.pendingMapAttack && appData\.map\.pendingMapAttack\.type === opt\.def\.id\) mapHexClickDuringAttack\(hexKey\);/);
  assert.doesNotMatch(menu, /innerHTML/);
});

ok('«Бой» tab: duplicate round bar hidden in live battle, awards only in sandbox', () => {
  assert.match(HTML, /<div id="battleTurnBar"/);
  assert.match(playerCss, /\.player-battle-live:not\(\.player-sandbox\) #battleTurnBar \{ display: none !important; \}/);
  assert.match(playerCss, /\.player-ui:not\(\.player-sandbox\) \.tab \.tablinks\[onclick\*="'awardsTab'"\] \{ display: none !important; \}/);
});

ok('squad summary popup is anchored inside the map, not over the header/toolbar', () => {
  assert.match(sliceFunction(HTML, 'showTacticalSquadSummary'), /popup\.hidden = false;\s*positionTacticalSquadSummary\(popup\);/);
  const style = {};
  const map = {getBoundingClientRect: () => ({left: 5, top: 240, right: 385, bottom: 612, width: 380, height: 372})};
  const ctx = run({window: {innerWidth: 390, innerHeight: 844}, document: {getElementById: id => id === 'mapContainer' ? map : null, documentElement: {clientWidth: 390}}},
    [sliceFunction(HTML, 'positionTacticalSquadSummary')]);
  assert.equal(ctx.positionTacticalSquadSummary({hidden: false, style}), true);
  assert.deepEqual(json({top: style.top, right: style.right, maxHeight: style.maxHeight, overflowY: style.overflowY}), {top: '248px', right: '13px', maxHeight: '356px', overflowY: 'auto'});
  assert.match(read('js/player_ui.js'), /if \(tactical\) invoke\('positionTacticalSquadSummary'\);/);
});

console.log(`v13.226 menu/session/standalone: ${passed} checks passed`);
