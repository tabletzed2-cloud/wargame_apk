'use strict';
// ⚡ v13.214: (1) бейдж автономных анархистов (список отрядов + тактическая карта);
// (2) баг: вкладка «Бой» показывала последний просматриваемый отряд чужого боя;
// (3) тактический бой больше не открывается сам — только из списка боёв или
//     кликом по гексу боя.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, sliceFunction, ROOT } = require('./extract.js');

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log(`✓ ${label}`); };

// ───────────── (3) бой не открывается автоматически ─────────────
{
  const start = sliceFunction(HTML, 'startTacticalBattle');
  // новый хвост создания боя — без переключения экрана
  const marker = start.indexOf('бой НЕ открывается автоматически');
  ok(marker > 0, 'бой: маркер новой логики создания боя на месте');
  const tail = start.slice(marker);
  ok(!/showOnlyAppScreen\('battleApp'\)/.test(tail) &&
     !/getElementById\('campaignMapScreen'\)\.style\.display = 'none'/.test(tail),
    'бой: создание боя не переключает экран боя');
  ok(/Бой ждёт в списке боёв — откройте кнопкой «➡️ Перейти в бой» или кликните по гексу боя/.test(tail),
    'бой: уведомление о начале боя объясняет, как открыть бой');
  ok(/appData\.currentBattleId !== existingBattle\.id/.test(start) &&
     /Юниты вступили в идущий бой на гексе \(\$\{existingBattle\.hexKey \|\| '\?'\}\) — бой ждёт в списке «Текущие бои»/.test(start),
    'бой: присоединение к НЕ открытому бою не переключает экран');
  // глобальные данные не подменяются при создании; запись боя возвращается
  const head = start.slice(0, marker);
  ok(!/appData\.squads = playerSquads;/.test(head) && !/appData\.map = tacticalMap;/.test(head),
    'бой: при создании боя глобальные appData.squads/map не подменяются');
  ok(/return newBattle;\s*\n}/.test(start), 'бой: создание боя возвращает запись боя');
  // единственное переключение экрана внутри startTacticalBattle — обновление
  // УЖЕ ОТКРЫТОГО боя при вступлении в него новых юнитов (экран и так на месте)
  const switches = (start.match(/showOnlyAppScreen\('battleApp'\)/g) || []).length;
  ok(switches === 1 && start.indexOf('showOnlyAppScreen') > start.indexOf('Юниты вступили в идущий бой'),
    `бой: единственный переход — обновление уже открытого боя (найдено ${switches})`);
  // переключение экрана осталось только у явных входов игрока и refresh'а
  // уже открытого боя (5 было: +автостарт нового боя, теперь его нет)
  const remain = (HTML.match(/showOnlyAppScreen\('battleApp'\)/g) || []).length;
  ok(remain === 4, `бой: автопереходы — одиночный бой/switchToBattle/подкрепление/refresh открытого (осталось ${remain})`);
  ok(/Открываем бой на гексе \(\$\{closestKey\}\)…/.test(HTML) &&
     /const battleHere = \(appData\.campaign\.activeBattles \|\| \[\]\)\.find\(b => b && String\(b\.hexKey \|\| ''\) === closestKey\);/.test(HTML),
    'бой: клик по гексу боя на карте операции открывает бой (switchToBattle)');
}

// ───────────── (2) вкладка «Бой» показывает отряды этого боя ─────────────
{
  const src = sliceFunction(HTML, 'activateBattleTab');
  ok(/renderSquadSelector\(\)/.test(src) && /updateUI\(\)/.test(src) &&
     /appData\.squads\.indexOf\(currentSquad\) === currentSquadIndex/.test(src),
    'вкладка «Бой»: активация вкладки пересобирает выбор и перерисовывает список');
  ok(/placePendingReason|battleTab'\)\.style\.display = 'block'[\s\S]*?renderSquadSelector\(\)/.test(src),
    'вкладка «Бой»: перерисовка идёт после того, как вкладка стала видимой');

  // живой тест: «последний просматриваемый отряд чужого боя»
  const el = id => ({ id, style: {}, textContent: '' });
  const ctx = {
    console, document: {
      getElementById: id => el(id),
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    getTacticalBattleRecord: () => null,
    syncCampaignBattleTabVisibility: () => {},
    updateTacticalBattleRetreatButton: () => {},
    appData: { squads: [{ name: 'Отряд ЭТОГО боя', fighters: [{ hp: 3 }], currentMorale: 50, baseMorale: 50 }] },
    currentSquad: { name: 'Отряд ЧУЖОГО боя' },
    currentSquadIndex: 5,
    morale: 50, moraleSourceIdx: -1,
    selected: [], renders: [],
  };
  ctx.selectSquad = function (idx) {
    ctx.selected.push(idx);
    ctx.currentSquadIndex = idx;
    ctx.currentSquad = idx >= 0 ? ctx.appData.squads[idx] : null;
  };
  ctx.renderSquadSelector = () => ctx.renders.push('selector');
  ctx.updateUI = () => ctx.renders.push('ui');
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'activateBattleTab'), ctx);
  vm.runInContext('activateBattleTab()', ctx);
  ok(ctx.selected.length === 1 && ctx.selected[0] === 0,
    'вкладка «Бой»: чужой currentSquad сбрасывается — выбран отряд 0 этого боя');
  ok(ctx.currentSquad && ctx.currentSquad.name === 'Отряд ЭТОГО боя',
    'вкладка «Бой»: currentSquad теперь из открытого боя');
  ok(ctx.renders.includes('selector') && ctx.renders.includes('ui'),
    'вкладка «Бой»: список отрядов и панель отряда перерисованы (HTML прошлого боя вытеснен)');

  // корректный currentSquad — пересбора выбора нет, но перерисовка есть
  const ctx2 = {
    console, document: {
      getElementById: id => el(id), querySelector: () => null, querySelectorAll: () => [],
    },
    getTacticalBattleRecord: () => null,
    syncCampaignBattleTabVisibility: () => {},
    updateTacticalBattleRetreatButton: () => {},
    appData: { squads: [{ name: 'А' }] },
    currentSquad: null, currentSquadIndex: 0,
    morale: 50, moraleSourceIdx: -1,
    selected: [], renders: [],
  };
  ctx2.selectSquad = function (idx) { ctx2.selected.push(idx); ctx2.currentSquad = idx >= 0 ? ctx2.appData.squads[idx] : null; ctx2.currentSquadIndex = idx; };
  ctx2.renderSquadSelector = () => ctx2.renders.push('selector');
  ctx2.updateUI = () => ctx2.renders.push('ui');
  vm.createContext(ctx2);
  vm.runInContext(sliceFunction(HTML, 'activateBattleTab'), ctx2);
  // currentSquad ещё не установлен (null) — при открытии боя выбираем отряд 0
  vm.runInContext('activateBattleTab()', ctx2);
  ok(ctx2.selected.includes(0) && ctx2.currentSquad && ctx2.currentSquad.name === 'А',
    'вкладка «Бой»: пустой выбор при входе в бой тоже исправляется на отряд 0');
}

// ───────────── (1) бейдж автономных анархистов ─────────────
{
  const sel = sliceFunction(HTML, 'renderSquadSelector');
  ok(/🌀 анархисты/.test(sel) && /anarchistsBadge/.test(sel),
    'бейдж: список отрядов вкладки «Бой» помечает анархистов 🌀');
  ok(/Автономные анархисты: сами стреляют и двигаются/.test(HTML) && /отменено комиссаром/.test(sel),
    'бейдж: подсказка объясняет автономию и отмену «Комиссаром»');
  ok(/squad\.effects && squad\.effects\.anarchists\)\s*{\s*ctx\.save\(\);/.test(HTML) &&
     // v13.225: значок перенесён вниз влево — правый край занят колонкой меток состояния.
     /ctx\.fillText\('🌀', drawX - iconSize \* 0\.58, drawY \+ iconSize \* 0\.42\);/.test(HTML),
    'бейдж: 🌀 рисуется у иконки отряда на тактической карте');

  // живой тест renderSquadSelector: анархисты / комиссар / обычный отряд
  const area = { id: 'activeSquadArea', innerHTML: '' };
  const appData = {
    factions: { 'A.I.R.F.': { icon: '' } },
    campaign: { opUnits: [{ name: 'Пехотный взвод', cardSelection: { cards: [] } }] },
    squads: [
      { name: 'Анархисты №1', effects: { anarchists: true }, opUnitName: 'Пехотный взвод', faction: 'A.I.R.F.', fighters: [{ hp: 3 }], currentMorale: 70, baseMorale: 70 },
      { name: 'Обычное отделение', faction: 'A.I.R.F.', fighters: [{ hp: 3 }], currentMorale: 60, baseMorale: 60 },
    ],
  };
  const ctx = {
    console, log: () => {},
    document: { getElementById: id => (id === 'activeSquadArea' ? area : { id, style: {} }) },
    deferHiddenTacticalRoster: () => false,
    getSquadPlatoonName: s => (s && s.opUnitName) || 'Отдельные отряды',
    getSquadBattleStatus: () => ({ key: 'alive', label: '', color: '' }),
    getSquadGroupState: () => ({}),
    currentSquadIndex: 0,
    currentSquad: null,
    appData,
  };
  vm.createContext(ctx);
  ['renderSquadSelector', 'anarchistPlatoonTookCommissar', 'tacticalSquadIsAnarchist']
    .forEach(name => vm.runInContext(sliceFunction(HTML, name), ctx));
  vm.runInContext('renderSquadSelector()', ctx);
  const hits = (area.innerHTML.match(/🌀 анархисты/g) || []).length;
  ok(hits === 1, `бейдж: в списке ровно один 🌀 (получено ${hits})`);
  ok(area.innerHTML.includes('Автономные анархисты: сами стреляют и двигаются'),
    'бейдж: у автономного отряда полная подсказка');
  ok(!area.innerHTML.includes('отменено комиссаром'),
    'бейдж: без «Комиссара» примечание об отмене не показывается');

  // «Комиссар» во взводе (взят раньше карты) — примечание в подсказке
  ctx.appData.campaign.opUnits[0].cardSelection = { cards: [{ name: 'Комиссар' }] };
  vm.runInContext('renderSquadSelector()', ctx);
  ok(area.innerHTML.includes('🌀 анархисты — отменено комиссаром'),
    'бейдж: с «Комиссаром» во взводе помечено «отменено комиссаром»');
}

// ───────────── клик по гексу боя vs выбор цели приказа ─────────────
// Проверяем, что «клик по гексу боя открывает бой» (v13.214) НЕ перебивает
// режимы, где клик означает выбор цели: планирование маршрута, выбор целевого
// гекса, перемещение юнита; бой открывается только «пустым» кликом просмотра.
{
  // статический порядок: все потребители клика — до проверки боя
  const fn = sliceFunction(HTML, 'handleOpMapClick');
  const battlePos = fn.indexOf('Открываем бой на гексе');
  ok(fn.indexOf('addOrderWaypoint(col, row)') < battlePos &&
     fn.indexOf('tryMoveSelectedOpUnitToHex(clickX, clickY)') < battlePos &&
     fn.indexOf('if (pickingTargetHex && closestKey)') < battlePos,
    'клик/приказ: маршрут, перемещение и выбор целевого гекса перехватываются до открытия боя');
  const ui = fs.readFileSync(ROOT + '/js/operational_ui.js', 'utf8');
  ok(ui.indexOf('if (state.mapPick && handleQuickMapPick(event)) return;') < ui.indexOf('original.apply(this, arguments)'),
    'клик/приказ: компактное меню (mapPick route/target/…) потребляет клик до handleOpMapClick');

  // живой вызов handleOpMapClick с минимальным окружением
  const battle = { id: 77, hexKey: '3,4' };
  const makeCtx = (mode, flags) => {
    const els = {};
    const mk = (id, extra) => (els[id] = Object.assign({ id, style: {}, value: '', textContent: '', innerHTML: '', color: '' }, extra));
    const clicks = { waypoints: [], switched: [] };
    const ctx = {
      console: { log: () => {}, warn: () => {} },
      document: { getElementById: id => {
        // как настоящий DOM: один и тот же узел на каждый id
        if (els[id]) return els[id];
        if (id === 'opMapCanvas') return mk('opMapCanvas', { width: 2000, height: 1500, getBoundingClientRect: () => ({ left: 0, top: 0, width: 2000, height: 1500 }) });
        if (id === 'hardModePanel') return mk('hardModePanel', { style: { display: flags.panelOpen ? 'block' : 'none' } });
        return mk(id);
      } },
      window: {},
      appData: { campaign: { online: false, opZoomLevel: 1, scenario: null, opMapMode: mode,
        opCenters: [{ key: '3,4', x: 100, y: 100 }], activeBattles: [battle], opUnits: [], selectedOpUnit: null } },
      OP_HEX_SIZE: 45,
      canvasBackingScale: () => 1,
      hardMode: { enabled: false },
      isPlanningRoute: !!flags.isPlanningRoute,
      pickingTargetHex: !!flags.pickingTargetHex,
      handlePhoneRouteDraftClick: () => false,
      tryMoveSelectedOpUnitToHex: () => false,
      isHexInPlayableArea: () => true,
      operationalUnitAtPoint: () => null,
      redrawOperationalMap: () => {},
      addOrderWaypoint: (col, row) => clicks.waypoints.push(`${col},${row}`),
      switchToBattle: id => clicks.switched.push(id),
    };
    ctx.__clicks = clicks;
    vm.createContext(ctx);
    vm.runInContext(sliceFunction(HTML, 'handleOpMapClick'), ctx);
    return ctx;
  };
  const click = (ctx, x = 100, y = 100) =>
    vm.runInContext(`handleOpMapClick({ clientX: ${x}, clientY: ${y} })`, ctx);

  // (A) планирование маршрута приказа: клик по гексу боя = точка маршрута
  {
    const ctx = makeCtx('view', { panelOpen: true, isPlanningRoute: true });
    click(ctx);
    ok(ctx.__clicks.waypoints.includes('3,4') && ctx.__clicks.switched.length === 0,
      'клик/приказ: гекс боя выбран ТОЧКОЙ МАРШРУТА — бой не открылся');
  }
  // (B) «📍 Выбрать на карте» (pickTargetHex): клик по гексу боя = целевой гекс
  {
    const ctx = makeCtx('view', { pickingTargetHex: true });
    click(ctx);
    ok(els_get(ctx, 'orderTargetHex').value === '3,4' && ctx.__clicks.switched.length === 0,
      'клик/приказ: гекс боя выбран ЦЕЛЕВЫМ ГЕКСОМ приказа — бой не открылся');
  }
  // (C) пустой клик в режиме просмотра: бой открывается
  {
    const ctx = makeCtx('view', {});
    click(ctx);
    ok(ctx.__clicks.switched.length === 1 && ctx.__clicks.switched[0] === 77 &&
       ctx.__clicks.waypoints.length === 0,
      'клик/приказ: обычный клик по гексу боя открывает бой (switchToBattle(77))');
  }
}

function els_get(ctx, id) { return ctx.document.getElementById(id); }

console.log(`\nv13.214 battle auto-open + badge regressions: ${passed} passed`);
