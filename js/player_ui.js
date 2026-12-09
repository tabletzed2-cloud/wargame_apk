// ⚡ BUILD-МАРКЕР: v13.253
// Map-first presentation. Reuses live controls; never copies game state or combat handlers.
(function () {
  'use strict';
  const byId = id => document.getElementById(id);
  const visible = el => !!el && el.style.display !== 'none' && !el.hidden && getComputedStyle(el).display !== 'none';
  const state = { screen: '', drawer: null, returnFocus: null, sandbox: false, frame: 0, unitSignature: '', tacticalSelection: null, seenToasts: new WeakSet(), notifications: [], eventsReviewedCount: 0 };
  const titles = { setup: 'Подготовка операции', units: 'Ваши подразделения', briefing: 'Задачи и обстановка', battles: 'Текущие бои', orders: 'Приказы выбранного подразделения', events: 'Уведомления', tools: 'Управление и настройки' };
  const stageNames = { placement: '1/5 · Размещение', fortifications: '2/5 · Укрепления', communications: '3/5 · Связь', cards: '4/5 · Карты', orders: 'Операция · Приказы' };
  let observer;

  function node(tag, id, className, text) {
    const el = document.createElement(tag);
    if (id) el.id = id;
    if (className) el.className = className;
    if (text) el.textContent = text;
    return el;
  }
  function button(label, fn, id) {
    const el = node('button', id, 'player-button', label);
    el.type = 'button'; el.addEventListener('click', fn); return el;
  }
  function text(el, value) { if (el && el.textContent !== String(value)) el.textContent = value; }
  function move(id, parent) { const el = byId(id); if (el && el.parentNode !== parent) parent.appendChild(el); return el; }
  function invoke(name, ...args) { if (typeof window[name] === 'function') return window[name](...args); }
  function campaign() { return typeof appData !== 'undefined' && appData.campaign || {}; }
  function isOnline() { return !!campaign().online; }

  function closeDrawer(restoreFocus) {
    if (state.drawer) state.drawer.hidden = true;
    const more = byId('playerTacticalMore'); if (more) more.setAttribute('aria-expanded', 'false');
    state.drawer = null;
    document.querySelectorAll('[data-player-panel]').forEach(b => b.setAttribute('aria-expanded', 'false'));
    if (restoreFocus && state.returnFocus && state.returnFocus.isConnected) state.returnFocus.focus();
  }
  function closeOtherPanels() {
    invoke('closeOperationalSidePanels'); invoke('closeOpUnitInfoPopup');
    invoke('opCloseCommandMenu');
  }
  function openPanel(kind, trigger) {
    const drawer = byId('playerOpDrawer');
    if (state.drawer === drawer && !drawer.hidden && drawer.dataset.panel === kind) { closeDrawer(true); return; }
    closeDrawer(false); closeOtherPanels();
    state.returnFocus = trigger || document.activeElement;
    drawer.dataset.panel = kind;
    text(byId('playerOpDrawerTitle'), titles[kind]);
    drawer.querySelectorAll('[data-player-section]').forEach(el => { el.hidden = el.dataset.playerSection !== kind; });
    drawer.hidden = false; state.drawer = drawer;
    document.querySelectorAll('[data-player-panel]').forEach(b => b.setAttribute('aria-expanded', String(b.dataset.playerPanel === kind)));
    if (kind === 'units') renderUnits();
    if (kind === 'events') { renderNotifications(); state.eventsReviewedCount = state.notifications.length; updatePanelAlerts(); }
    if (kind === 'orders') {
      invoke('renderActiveOrders');
      const orders = byId('activeOrdersList'); if (orders) orders.style.display = 'block';
    }
    byId('playerOpDrawerClose').focus({ preventScroll: true });
  }
  function panelButton(label, kind, id) {
    const b = button(label, () => openPanel(kind, b), id);
    b.dataset.playerPanel = kind; b.setAttribute('aria-controls', 'playerOpDrawer'); b.setAttribute('aria-expanded', 'false');
    return b;
  }

  // ⚡ v13.253: красная подсветка кнопок панели — «Бои», когда есть тактический
  //    бой, ещё не отыгранный в этом оперативном ходу (активный, незавершённый),
  //    и «События», когда есть новые уведомления, ещё не просмотренные игроком.
  function updatePanelAlerts() {
    const battles = (campaign().activeBattles || []).filter(b => b && !b.finished);
    const battlesBtn = byId('playerBattlesButton');
    if (battlesBtn) battlesBtn.classList.toggle('player-panel-alert', battles.length > 0);
    const eventsBtn = byId('playerEventsButton');
    if (eventsBtn) eventsBtn.classList.toggle('player-panel-alert', state.notifications.length > state.eventsReviewedCount);
  }

  function buildOperational() {
    const screen = byId('campaignMapScreen');
    if (!screen || byId('playerOpNav')) return;
    const originals = Array.from(screen.children);
    const drawer = node('aside', 'playerOpDrawer', 'player-drawer');
    drawer.hidden = true; drawer.setAttribute('role', 'region'); drawer.setAttribute('aria-labelledby', 'playerOpDrawerTitle');
    const head = node('div', '', 'player-drawer-head');
    head.append(node('h3', 'playerOpDrawerTitle'), button('✕', () => closeDrawer(true), 'playerOpDrawerClose'));
    head.lastChild.setAttribute('aria-label', 'Закрыть панель'); drawer.append(head);
    const sections = {};
    Object.keys(titles).forEach(kind => {
      const el = node('section', 'playerOpSection-' + kind, 'player-drawer-content');
      el.dataset.playerSection = kind; el.hidden = true; sections[kind] = el; drawer.append(el);
    });
    screen.append(drawer);
    const nav = node('nav', 'playerOpNav', 'player-nav'); nav.setAttribute('aria-label', 'Панели операции');
    nav.append(panelButton('Подготовка', 'setup', 'playerSetupButton'), panelButton('Отряды', 'units'),
      panelButton('Задачи', 'briefing'), panelButton('Бои', 'battles', 'playerBattlesButton'), panelButton('Приказы', 'orders', 'playerOrdersButton'), panelButton('Ещё', 'tools'), panelButton('События', 'events', 'playerEventsButton'));
    const time = byId('opTimeDisplay'); time.after(nav);
    // Legacy markup nests parts of the map in an anonymous settings wrapper.
    // Lift the live workspace out before moving that wrapper into the drawer.
    const workspace = byId('opMapWorkspace');
    if (workspace) screen.insertBefore(workspace, drawer);
    const footer = node('div', 'playerOpFooter', 'player-footer');
    const stage = button('Подготовка', () => openPanel(campaign().opSetupStage === 'orders' ? 'orders' : 'setup', stage), 'playerStageButton');
    const advance = button('Продолжить', () => {
      const original = byId('btnFinishPlacement');
      if (original && !original.disabled) original.click();
      schedule();
    }, 'playerSetupAdvance');
    footer.append(stage, advance, node('div', 'playerOpSelection', '', 'Выберите свой отряд на карте'));
    screen.append(footer);
    move('opQuickActions', footer);
    move('opSetupWizard', sections.setup); move('opOnboardingPanel', sections.setup);
    move('opStageDock', sections.setup);
    move('campaignObjectivesPanel', sections.briefing); move('opCampaignFieldStatus', sections.briefing);
    move('activeBattlesPanel', sections.battles); move('activeOrdersList', sections.orders);
    const report = button('Итоги боя / объединение', () => { closeDrawer(false); invoke('showTacticalBattleResult'); }, 'playerLastBattleReport');
    nav.append(report);
    const ready = node('details', 'playerReadyWork');
    ready.append(node('summary', 'playerReadyWorkTitle', '', 'Готовые работы'), node('div', 'playerReadyWorkContent'));
    footer.append(ready);
    move('opHexEditsPanel', byId('playerReadyWorkContent'));
    byId('playerReadyWorkContent').append(node('div', 'playerReadyAmbushes'));
    move('opMapLegend', sections.tools);
    // The old top-level panels stay available, but not in the map's scrolling path.
    const keep = new Set([time, byId('opMapWorkspace'), byId('opMapContainer'), byId('opZoomBar')]);
    originals.forEach(el => {
      if (!el.isConnected || el.parentNode !== screen || keep.has(el) || el.tagName === 'SCRIPT') return;
      if (el.tagName === 'H2') { el.classList.add('player-legacy-title'); return; }
      sections.tools.append(el);
    });
    // Command popover must not inherit the hidden tools drawer from legacy markup.
    move('opCommandMenu', screen);
    const zoom = byId('opZoomBar');
    if (zoom) { zoom.classList.add('player-map-zoom'); byId('opMapWorkspace').append(zoom); }
    const tabs = document.querySelector('.op-panel-tabs');
    if (tabs) { tabs.classList.add('player-support-tabs'); nav.append(tabs); }
    const hint = node('p', '', 'player-muted', 'Командный режим включает приказы, связь и посыльных. Он не меняет сложность ИИ.');
    sections.tools.prepend(hint);
    if (typeof buildCombatFeedbackControls === 'function') sections.tools.prepend(buildCombatFeedbackControls());
    // v13.244: глоссарий по механикам в «Ещё» на оперативной карте.
    if (typeof buildMechanicsGlossary === 'function') sections.tools.append(buildMechanicsGlossary());
    const sandbox = node('label', '', 'player-sandbox-switch');
    const check = node('input', 'playerSandboxToggle'); check.type = 'checkbox';
    check.addEventListener('change', () => {
      state.sandbox = check.checked && !isOnline();
      if (!state.sandbox) leaveEditorModes();
      sync();
    });
    sandbox.append(check, document.createTextNode(' Инструменты песочницы (редактор и управление противником)'));
    sections.tools.prepend(sandbox);
    const search = node('input', 'playerUnitSearch'); search.type = 'search'; search.placeholder = 'Найти подразделение';
    search.setAttribute('aria-label', 'Поиск своего подразделения'); search.addEventListener('input', () => renderUnits());
    sections.units.append(search, node('div', 'playerUnitList'));
  }

  function leaveEditorModes() {
    const c = campaign();
    if (['editTerrain', 'placeEnemy', 'moveEnemy'].includes(c.opMapMode)) invoke('setOpMapMode', 'view');
    if (typeof appData !== 'undefined' && appData.map && ['edit', 'moveEnemy', 'placeEnemy'].includes(appData.map.mode)) invoke('setMapMode', 'view');
  }
  function renderUnits() {
    const list = byId('playerUnitList'); if (!list) return;
    const query = (byId('playerUnitSearch').value || '').toLocaleLowerCase('ru');
    const fragment = document.createDocumentFragment();
    (campaign().opUnits || []).filter(u => u && !u.isDestroyed && !u.isSurrendered && String(u.name).toLocaleLowerCase('ru').includes(query)).forEach(unit => {
      const alive = (unit.squads || []).reduce((n, s) => n + (s.fighters || []).filter(f => f && f.hp > 0).length, 0);
      const label = `${unit.name} · ${alive} бойц. · ${unit.col == null ? 'не размещён' : '(' + unit.col + ',' + unit.row + ')'}`;
      const b = button(label, () => {
        closeDrawer(false);
        const c = campaign(); c.selectedOpUnit = unit;
        invoke('showOpUnitInfoPopup', unit); invoke('redrawOperationalMap');
        schedule();
      });
      fragment.append(b);
    });
    if (!fragment.childNodes.length) fragment.append(node('p', '', 'player-muted', 'Подразделения не найдены.'));
    list.replaceChildren(fragment);
  }

  function buildTactical() {
    const tab = byId('mapTab'); if (!tab || byId('playerTacticalSidebar')) return;
    const toolbar = tab.querySelector('h3 + div'); toolbar.id = 'playerTacticalTools';
    const originals = Array.from(tab.children);
    const sidebar = node('aside', 'playerTacticalSidebar'); sidebar.setAttribute('aria-label', 'Отряд и размещение');
    const toggle = button('Отряд и размещение ▾', () => {
      const collapsed = sidebar.classList.toggle('is-collapsed'); toggle.setAttribute('aria-expanded', String(!collapsed));
      // ⚡ v13.244: при раскрытии панели действий сводка-дубликат не нужна — скрываем.
      if (!collapsed && typeof closeTacticalSquadSummary === 'function') closeTacticalSquadSummary();
    }, 'playerTacticalSidebarToggle');
    toggle.setAttribute('aria-expanded', 'true'); toggle.setAttribute('aria-controls', 'playerTacticalActions');
    const actions = node('div', 'playerTacticalActions'); sidebar.append(toggle, actions); tab.append(sidebar);
    ['standaloneSetupPanel', 'battlePlacementTray', 'battlePlacementPanel', 'battleMapActionPanel', 'fieldVehiclePanel', 'battleMapInfoSlot', 'battleHexEditsPanel'].forEach(id => move(id, actions));
    actions.append(node('div', 'playerAmmoRunners', 'player-runner-status'));
    const details = node('aside', 'playerTacticalDrawer', 'player-drawer');
    details.hidden = true; details.setAttribute('role', 'region'); details.setAttribute('aria-label', 'Сводка и инструменты боя');
    const head = node('div', '', 'player-drawer-head');
    head.append(node('h3', '', '', 'Сводка и инструменты'), button('✕', () => closeDrawer(true)));
    head.lastChild.setAttribute('aria-label', 'Закрыть панель'); details.append(head);
    const content = node('div', '', 'player-drawer-content'); details.append(content); tab.append(details);
    const more = button('Сводка / инструменты', () => {
      if (!details.hidden) { closeDrawer(true); return; }
      closeDrawer(false); state.returnFocus = more; details.hidden = false; state.drawer = details;
      more.setAttribute('aria-expanded', 'true');
      head.lastChild.focus({ preventScroll: true });
    }, 'playerTacticalMore');
    more.setAttribute('aria-expanded', 'false'); more.setAttribute('aria-controls', details.id); toolbar.append(more);
    originals.forEach(el => {
      if (el.parentNode !== tab || el === toolbar || el.id === 'mapContainer') return;
      if (el.tagName === 'H3') { el.classList.add('player-legacy-title'); return; }
      content.append(el);
    });
    // The same session-only switch is available in standalone battles as well.
    const sandbox = node('label', '', 'player-sandbox-switch');
    const check = node('input', 'playerTacticalSandboxToggle'); check.type = 'checkbox';
    check.addEventListener('change', () => { state.sandbox = check.checked && !isOnline(); if (!state.sandbox) leaveEditorModes(); sync(); });
    sandbox.append(check, document.createTextNode(' Инструменты песочницы')); content.prepend(sandbox);
    const header = byId('tacticalRoundBar');
    const turn = toolbar.querySelector('button[onclick="nextTurn()"]');
    if (turn) header.append(turn);
    const battleActions = byId('tacticalRoundActions');
    const ret = byId('btnReturnToCampaign'); if (ret) header.append(ret);
    if (battleActions) header.append(battleActions);
    const emergency = byId('btnForceFinishBattleAsDraw');
    if (emergency) {
      const recovery = node('details', 'playerBattleRecovery');
      recovery.append(node('summary', '', '', 'Восстановление зависшего боя'), emergency); content.append(recovery);
    }
    // v13.225: справка по значкам над отрядами — для новичков, без поиска по правилам.
    if (typeof tacticalStatusLegendHtml === 'function') {
      const legend = node('details', 'playerStatusLegend');
      legend.append(node('summary', '', '', 'Что означают значки над отрядами'));
      const list = node('ul', '', 'player-status-legend');
      list.innerHTML = tacticalStatusLegendHtml(); // static, module-owned markup
      legend.append(list, node('p', '', 'player-muted', 'Боезапас противника не показывается: видно только его бегство, сдачу, подавление и обездвиженную технику.'));
      content.prepend(legend);
    }
    const history = node('details', 'playerTacticalHistory');
    history.append(node('summary', '', '', 'Уведомления текущей сессии'), node('div', 'playerTacticalEvents'));
    content.append(history);
    if (typeof buildCombatFeedbackControls === 'function') content.prepend(buildCombatFeedbackControls());
    // v13.244: глоссарий по механикам в тактической сводке.
    if (typeof buildMechanicsGlossary === 'function') content.append(buildMechanicsGlossary());
  }

  function markEditorControls() {
    document.querySelectorAll('.online-editor-control, #opEnemyPanel, #tacticalEnemyPlacementPanel, #repoMapLoadPanel').forEach(el => el.classList.add('player-editor-only'));
    const selectors = ['#mapTab button[onclick="rotateSelectedHex()"]', '#opPhaseRare button[onclick="removeSelectedOpUnit()"]',
      '#mapViewPanel button[onclick="setOpMapMode(\'editTerrain\')"]', '#mapViewPanel button[onclick="exportTerrainMap()"]',
      '#mapViewPanel button[onclick="showMapCodeModal()"]', '#mapViewPanel button[onclick="showStartPositionsCode()"]', '#mapViewPanel button[onclick="importTerrainMap()"]'];
    selectors.forEach(s => document.querySelectorAll(s).forEach(el => el.classList.add('player-editor-only')));
    const terrainAllowed = typeof standaloneMapEditable === 'function' && standaloneMapEditable();
    ['#repoMapLoadPanel', '#mapTab button[onclick="setMapMode(\'edit\')"]', '#mapTab button[onclick="exportCurrentMap()"]', '#mapTab button[onclick="rotateSelectedHex()"]'].forEach(selector => {
      const el = document.querySelector(selector); if (el) el.classList.toggle('player-editor-only', !terrainAllowed);
    });
    const repoMaps = byId('repoMapLoadPanel');
    // v13.239: в мастере одиночного боя библиотека карт живёт только на шаге «Карта».
    const wizard = typeof standaloneWizardActive === 'function' && standaloneWizardActive();
    const wizardSlot = byId('standaloneWizardMapSlot');
    if (repoMaps && wizardSlot) move('repoMapLoadPanel', wizardSlot);
    else if (repoMaps && terrainAllowed && !wizard && byId('playerTacticalActions')) move('repoMapLoadPanel', byId('playerTacticalActions'));
    else if (repoMaps && byId('playerTacticalDrawer')) move('repoMapLoadPanel', byId('playerTacticalDrawer').querySelector('.player-drawer-content'));
    const solo = byId('standaloneSetupPanel');
    // Enemy placement remains a normal part of standalone setup; its whole panel is restored there.
    document.body.classList.toggle('player-standalone-setup', !!(solo && visible(solo) && typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle));
  }

  function renderNotifications() {
    ['playerOpSection-events', 'playerTacticalEvents'].forEach(id => {
      const target = byId(id); if (!target) return;
      const fragment = document.createDocumentFragment();
      state.notifications.slice().reverse().forEach(message => fragment.append(node('p', '', 'player-notification', message)));
      if (!state.notifications.length) fragment.append(node('p', '', 'player-muted', 'Новых уведомлений нет.'));
      target.replaceChildren(fragment);
    });
  }
  function collectNotifications() {
    let changed = false;
    document.querySelectorAll('#toastContainer .ux-toast').forEach(el => {
      if (state.seenToasts.has(el)) return;
      state.seenToasts.add(el);
      const message = el.querySelector('span');
      if (message) { state.notifications.push(message.textContent); changed = true; }
    });
    if (state.notifications.length > 100) state.notifications.splice(0, state.notifications.length - 100);
    if (changed) renderNotifications();
  }

  function sync() {
    if (observer) observer.disconnect();
    try {
      const op = visible(byId('campaignApp')) && visible(byId('campaignMapScreen'));
      const tactical = visible(byId('battleApp')) && visible(byId('mapTab'));
      const screen = op ? 'op' : tactical ? 'tactical' : '';
      if (screen !== state.screen) {
        closeDrawer(false); closeOtherPanels(); state.screen = screen;
        document.body.classList.toggle('player-op', op); document.body.classList.toggle('player-tactical', tactical);
        // A fresh entry always starts at the map, never at an old document scroll offset.
        if (screen) window.scrollTo(0, 0);
      }
      const home = byId('globalMainMenuBtn');
      const homeParent = op ? byId('opTimeDisplay') : tactical ? byId('tacticalRoundBar') : document.body;
      if (home && home.parentNode !== homeParent) homeParent.prepend(home);
      document.body.classList.toggle('player-command-open', op && visible(byId('opCommandMenu')));
      // v13.226: сводка отряда держится над полем карты, а не над шапкой и инструментами.
      if (tactical) invoke('positionTacticalSquadSummary');
      collectNotifications();
      if (isOnline()) state.sandbox = false;
      document.body.classList.toggle('player-sandbox', state.sandbox);
      // v13.239: одиночный бой — лишние вкладки только в песочнице (см. css/player_ui.css).
      const soloPhase = typeof standaloneUiPhase === 'function' ? standaloneUiPhase() : '';
      document.body.classList.toggle('standalone-setup', soloPhase === 'setup');
      document.body.classList.toggle('standalone-live', soloPhase === 'live');
      ['playerSandboxToggle', 'playerTacticalSandboxToggle'].forEach(id => {
        const check = byId(id); if (check) { check.checked = state.sandbox; check.disabled = isOnline(); }
      });
      markEditorControls();
      const dock = byId('opStageDock');
      if (dock && dock.parentNode !== byId('playerOpSection-setup')) move('opStageDock', byId('playerOpSection-setup'));
      const c = campaign(), stage = c.opSetupStage || 'placement';
      const report = c.lastTacticalBattleReport;
      byId('playerLastBattleReport').hidden = !report;
      const mergeCount = report ? (invoke('tacticalPostBattleRegroupOptions', report) || []).length : 0;
      text(byId('playerLastBattleReport'), 'Итоги / объединение' + (mergeCount ? ' · ' + mergeCount : ''));
      const readyPanel = byId('opHexEditsPanel');
      const ambushes = (c.opUnits || []).filter(unit => unit && !unit.isDestroyed && !unit.isInBattle && unit.isAmbush &&
        (!unit.ambushDeployment || !unit.ambushDeployment.ready || unit.ambushDeployment.hexKey !== unit.ambushHex));
      const ambushSig = JSON.stringify(ambushes.map(u => [u.name, u.ambushHex]));
      const ambushBox = byId('playerReadyAmbushes');
      if (ambushBox.dataset.signature !== ambushSig) {
        ambushBox.dataset.signature = ambushSig;
        ambushBox.replaceChildren(...ambushes.map(unit => button('🥷 Расставить засаду · ' + unit.name, () => {
          closeDrawer(false); invoke('openAmbushDeployment', unit);
        })));
      }
      const workCount = (readyPanel && visible(readyPanel) ? readyPanel.querySelectorAll('button').length : 0) + ambushes.length;
      byId('playerReadyWork').hidden = !workCount;
      text(byId('playerReadyWorkTitle'), '🛠️ Готовые работы / засады · ' + workCount);
      const runnerBox = byId('playerAmmoRunners');
      const runners = typeof tacticalPlayerAmmoRunnerEntries === 'function' ? tacticalPlayerAmmoRunnerEntries() : [];
      const runnerSummary = runners.map(r => `${r.squadName}: 🏃 (${r.hex}) · ${r.blocked ? 'путь перекрыт — срок неизвестен' : r.stage === 'returning' ? 'назад' : 'за БК'}${r.blocked ? '' : ' · ≈' + r.eta + ' своих фаз'}`).join('\n');
      text(runnerBox, runnerSummary); runnerBox.hidden = !runners.length;
      text(byId('playerStageButton'), stageNames[stage] || 'Подготовка');
      const advance = byId('playerSetupAdvance'), original = byId('btnFinishPlacement');
      advance.hidden = stage === 'orders';
      if (original) { text(advance, original.textContent); advance.disabled = original.disabled; }
      byId('playerSetupButton').hidden = stage === 'orders';
      const battles = (c.activeBattles || []).filter(b => !b.finished);
      text(byId('playerBattlesButton'), 'Бои' + (battles.length ? ' · ' + battles.length : ''));
      updatePanelAlerts();
      const u = c.selectedOpUnit;
      text(byId('playerOpSelection'), u ? `${u.name} · ОД ${u.ap == null ? '—' : u.ap} · ${u.col == null ? 'не размещён' : '(' + u.col + ',' + u.row + ')'}` : 'Выберите свой отряд на карте');
      const sig = JSON.stringify((c.opUnits || []).map(u => [u.name, u.col, u.row, u.isDestroyed, u.isSurrendered, (u.squads || []).map(s => (s.fighters || []).filter(f => f && f.hp > 0).length)]));
      if (sig !== state.unitSignature) { state.unitSignature = sig; if (state.drawer && state.drawer.dataset.panel === 'units') renderUnits(); }
      if (op) {
        const workspace = byId('opMapWorkspace');
        const external = workspace && (workspace.classList.contains('op-left-open') || workspace.classList.contains('op-right-open'));
        const popup = byId('opUnitInfoPopup');
        if (external || popup && !popup.hidden) closeDrawer(false);
      }
      // v13.225: после расстановки инструменты размещения и ручных режимов не нужны игроку.
      const live = !!(tactical && battleIsLive());
      document.body.classList.toggle('player-battle-live', live);
      // Кнопка «Разместить» скрыта в идущем бою — не оставляем игрока в устаревшем режиме размещения.
      if ((live || soloPhase === 'live') && !state.sandbox && appData.map.mode === 'place') invoke('setMapMode', 'view');
      if (tactical && typeof appData !== 'undefined') {
        const selected = appData.map && appData.map.selectedMoveSquadIdx;
        if (selected !== state.tacticalSelection) {
          state.tacticalSelection = selected;
          byId('playerTacticalSidebar').classList.remove('is-collapsed');
          byId('playerTacticalSidebarToggle').setAttribute('aria-expanded', 'true');
        }
      }
      if (!op) {
        const popup = byId('opUnitInfoPopup'); if (popup && !popup.hidden) popup.hidden = true;
      }
    } finally {
      if (observer) observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['style', 'class', 'hidden'] });
    }
  }
  function battleIsLive() {
    if (typeof appData === 'undefined' || !appData.map) return false;
    // ⚡ v13.244: standalone-бой не держит currentBattleId — определяем «в ходе»
    //    через флаг начала. Так кнопка «Наградить» (§3) скрывается и в одиночном бою.
    if (typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle &&
        appData._standaloneSetup && appData._standaloneSetup.started) return true;
    const battle = invoke('getCurrentBattleRecord');
    const p = battle && battle.placement;
    return !!(p && p.phase === 'done' && !p.reinforcementPending);
  }
  function schedule() {
    if (!state.frame) state.frame = requestAnimationFrame(() => { state.frame = 0; sync(); });
  }
  function init() {
    buildOperational(); buildTactical();
    document.body.classList.add('player-ui');
    observer = new MutationObserver(schedule);
    sync();
    document.addEventListener('click', event => {
      if (event.target.closest('.player-support-tabs, #opQuickActions, #opCommandMenu, .op-placement-unit')) closeDrawer(false);
      schedule();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape' && state.drawer && !document.querySelector('dialog[open]')) { closeDrawer(true); event.preventDefault(); }
    });
    window.addEventListener('resize', schedule);
  }
  // Public refresh for tests and UI integrations, not a second gameplay API.
  window.refreshPlayerInterface = sync;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true }); else init();
})();
