// ⚡ BUILD-МАРКЕР: v13.316 — offline enemy visibility follows detection rules.
(function () {
  'use strict';

  const STAGES = ['placement', 'fortifications', 'communications', 'cards', 'orders'];
  const STAGE_TITLES = {
    placement: 'Этап 1 из 5 · Размещение',
    fortifications: 'Этап 2 из 5 · Укрепления',
    communications: 'Этап 3 из 5 · Связь',
    cards: 'Этап 4 из 5 · Бонусные карты',
    orders: 'Этап 5 из 5 · Приказы'
  };
  const state = {
    menuOpen: false,
    menuPage: 'main',
    draft: null,
    mapPick: null,
    selectedUnitId: null,
    placementSignature: '',
    drag: null,
    canvasDrag: null,
    lastDragAt: 0,
    ordersSig: null,
    commCollapsed: false,
    error: ''
  };

  const esc = value => escapeCardHtml(value);

  function campaign() {
    return (typeof appData !== 'undefined' && appData && appData.campaign) ? appData.campaign : null;
  }
  function units() { return (campaign() && Array.isArray(campaign().opUnits)) ? campaign().opUnits : []; }
  function activeMap() {
    const screen = document.getElementById('campaignMapScreen');
    return !!(screen && screen.style.display !== 'none' && campaign() && campaign().active);
  }
  function getStage() {
    const c = campaign();
    return c && STAGES.includes(c.opSetupStage) ? c.opSetupStage : 'placement';
  }
  function setStage(stage) {
    const c = campaign();
    if (!c || !STAGES.includes(stage)) return;
    const prevStage = c.opSetupStage;
    c.opSetupStage = stage;
    if (typeof placementLocked !== 'undefined') placementLocked = stage === 'orders' || stage === 'cards';
    if (typeof placementUnlockCount !== 'undefined') placementUnlockCount = 0;
    // ⚡ v13.136 (п.3): на этапе связи панель раскрывается автоматически —
    //    иначе её можно случайно пропустить и не распределить рации/телефоны.
    if (stage === 'communications') {
      ensureHardMode();
      // ⚡ v13.138 (playtest): «на стадии распределения связи так и не открывается меню связи» —
      //    v13.136 раскрывал только тело панели (commCollapsed), а боковая панель оставалась
      //    скрытой; теперь меню связи раскрывается САМО (force=true — без toggle-закрытия).
      state.commCollapsed = false;
      setTimeout(() => {
        if (activeMap() && getStage() === 'communications') {
          try { if (typeof showCommunicationPanel === 'function') showCommunicationPanel(true); } catch (e) {}
        }
      }, 0);
    } else if (prevStage === 'communications') {
      // ⚡ v13.254 (замечание 3 по кампании): когда этап связи завершён и игрок
      //    переходит на следующий этап (карты/приказы), панель связи закрывается
      //    автоматически — не остаётся открытой, закрывая интерфейс.
      try { if (typeof closeOperationalSidePanels === 'function') closeOperationalSidePanels(); } catch (e) {}
    }
    try { saveData(); } catch (e) {}
    renderSetup();
    renderPinnedActions();
  }
  function isOnlineTurn() {
    const c = campaign();
    return !(c && c.online && typeof ONLINE !== 'undefined' && ONLINE && ONLINE.started &&
      typeof onlineMyTurnActive === 'function' && !onlineMyTurnActive());
  }
  function setMapMessage(message, color) {
    const el = document.getElementById('mapInfo');
    if (el) { el.textContent = message || ''; el.style.color = color || '#f1c40f'; }
  }
  function saveAndRefresh() {
    try { if (typeof saveData === 'function') saveData(); } catch (e) {}
    try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
    try { if (typeof renderActiveOrders === 'function') renderActiveOrders(); } catch (e) {}
  }
  function findBattalionHq() {
    const list = units();
    let id = (typeof hardMode !== 'undefined' && hardMode) ? hardMode.hqUnitId : null;
    if (id != null && list[id] && !list[id].isDestroyed) return Number(id);
    id = list.findIndex(unit => unit && !unit.isDestroyed &&
      (unit.type === 'battalion_hq' || unit.type === 'hq' ||
       (unit.name && /Штаб.*Батальон/i.test(unit.name))));
    if (id >= 0 && typeof hardMode !== 'undefined' && hardMode) hardMode.hqUnitId = id;
    return id;
  }
  function ensureHardMode() {
    const c = campaign();
    if (!c || typeof hardMode === 'undefined' || !hardMode) return false;
    const wasEnabled = !!hardMode.enabled;
    if (!wasEnabled) {
      hardMode.enabled = true;
      try { if (typeof initHardMode === 'function') initHardMode(); } catch (e) { console.warn('initHardMode:', e); }
      try { if (typeof applyHardModeUI === 'function') applyHardModeUI(); } catch (e) {}
      try { if (typeof updateHardModeButtons === 'function') updateHardModeButtons(); } catch (e) {}
    }
    try { if (typeof ensureSignalPlatoonState === 'function') ensureSignalPlatoonState(); } catch (e) {}
    if (!wasEnabled) { try { if (typeof saveData === 'function') saveData(); } catch (e) {} }
    return true;
  }
  function setInitialStage() {
    const c = campaign();
    if (!c) return;
    if (!STAGES.includes(c.opSetupStage)) {
      c.opSetupStage = ((typeof placementLocked !== 'undefined' && placementLocked) || (c.currentTurn || 1) > 1)
        ? 'orders' : 'placement';
    }
    // v13.097: сохранение могло успеть закрепить карты, но не сменить UI-этап.
    if (c.opSetupStage === 'cards' && c.initialPlatoonCardsAssigned) c.opSetupStage = 'orders';
    if (c.initialPlatoonCardsAssigned) delete c.initialCardDraft;
    if (typeof placementLocked !== 'undefined') placementLocked = c.opSetupStage === 'orders' || c.opSetupStage === 'cards';
    if (['communications', 'cards', 'orders'].includes(c.opSetupStage)) ensureHardMode();
    // ⚡ v13.136 (п.3): вернулись в игру на этапе связи — панель раскрыта.
    // ⚡ v13.138 (playtest): раскрытой должна быть и САМА боковая панель меню связи —
    //    v13.136 раскрывал только тело панели внутри скрытого контейнера (no-op).
    if (c.opSetupStage === 'communications') {
      state.commCollapsed = false;
      setTimeout(() => {
        if (activeMap() && getStage() === 'communications') {
          try { if (typeof showCommunicationPanel === 'function') showCommunicationPanel(true); } catch (e) {}
        }
      }, 0);
    }
  }

  function setDisplay(id, show, displayValue) {
    const el = document.getElementById(id);
    if (!el) return;
    el.style.display = show ? (displayValue || '') : 'none';
  }
  function setButtonByOnclick(needle, show) {
    const buttons = document.querySelectorAll('#opPhaseDeploy button, #opPhaseRare button');
    buttons.forEach(button => {
      const code = button.getAttribute('onclick') || '';
      if (code.indexOf(needle) >= 0) button.style.display = show ? '' : 'none';
    });
  }
  function renderSetup() {
    const c = campaign();
    const host = document.getElementById('opSetupWizard');
    const sig = JSON.stringify([
      activeMap(), getStage(), c && c.playerFaction,
      typeof getUnplacedOpUnits === 'function' ? getUnplacedOpUnits().length : 0,
      typeof hardMode !== 'undefined' && hardMode && !!hardMode.enabled,
      c && c.online, c && c.initialPlatoonCardsAssigned,
      typeof initialFortificationHexCount === 'function' ? initialFortificationHexCount() : 0,
      typeof initialFortificationComplete === 'function' ? initialFortificationComplete() : false
    ]);
    if (host && (sig !== state.setupSig || host !== state.setupHost)) {
      renderSetupCore();
      state.setupSig = sig;
      state.setupHost = host;
    }
    syncStageLayout();
  }
  function renderSetupCore() {
    const host = document.getElementById('opSetupWizard');
    if (!host) return;
    const c = campaign();
    if (!c || !c.active || !activeMap()) { host.style.display = 'none'; return; }
    const stage = getStage();
    if (['communications', 'cards', 'orders'].includes(stage)) ensureHardMode();
    // ⚡ v13.249 (замечания 1,3,5): на этапах связи, карт и приказов гид
    //    уступает место — wizard и кнопки перехода этапа не перекрываются
    //    его панелью (на телефоне это блокировало «Перейти к связи»).
    if (['communications', 'cards', 'orders'].includes(stage) &&
        typeof campaignTrainingYieldGuide === 'function') campaignTrainingYieldGuide('stage:' + stage);
    // ⚡ v13.254 (замечание 2): кнопка «Завершить оперативный ход» доступна
    //    только на этапе распределения приказов — на этапах подготовки она
    //    скрыта (пропуск хода раньше готовности привёл бы к потере действий).
    setDisplay('opEndTurnBtn', stage === 'orders');
    ['showOrderPanelBtn', 'showCommPanelBtn', 'showSupplyPanelBtn'].forEach(id => setDisplay(id, false));
    const onlineEnemyPanel = document.getElementById('opEnemyPanel');
    if (onlineEnemyPanel && c.online) onlineEnemyPanel.style.display = 'none';
    const oldOrdersPanel = document.getElementById('hardModePanel');
    if (oldOrdersPanel) oldOrdersPanel.style.display = 'none';
    if (stage === 'orders') {
      host.style.display = 'none';
      setDisplay('opPlacementTray', false);
      const deploy = document.getElementById('opPhaseDeploy');
      if (deploy) deploy.style.display = 'none';
      return;
    }
    host.style.display = 'block';

    let copy = '';
    let detail = '';
    if (stage === 'placement') {
      const count = (typeof getUnplacedOpUnits === 'function') ? getUnplacedOpUnits().length : 0;
      copy = 'Выберите отряд в списке: панель закроется, затем нажмите на гекс своей зелёной зоны. Чтобы выбрать следующий отряд, снова откройте «Подготовка». На широком экране можно перетаскивать карточки на видимую часть карты.';
      detail = count ? `Осталось разместить: ${count}.` : (c.playerFaction === 'BeVe'
        ? 'Все отряды на карте. После проверки переходите к расстановке ДОТов.'
        : 'Все отряды на карте. После проверки переходите к этапу укреплений.');
    } else if (stage === 'fortifications') {
      const isBeVe = c.playerFaction === 'BeVe';
      const isAirf = c.playerFaction === 'A.I.R.F.';
      const needsDots = isBeVe && typeof initialFortificationHexCount === 'function' && initialFortificationHexCount() > 0;
      const dotsDone = !needsDots || (typeof initialFortificationComplete === 'function' && initialFortificationComplete());
      // На этом этапе показываем только действие текущей фракции.
      if (isBeVe) {
        copy = 'Разместите ДОТы батальона: нажмите «Расставить ДОТы» и укажите клетку на карте каждого оперативного гекса.';
        detail = needsDots ? (dotsDone ? 'ДОТы расставлены.' : 'ДОТы ещё не расставлены — откройте «Расставить ДОТы».') : 'У этого батальона нет ДОТов для размещения.';
      } else if (isAirf) {
        copy = 'Выдайте талреп-якорь выбранной бронетехнике, если хотите использовать фракционный бонус.';
        detail = 'Талреп-якорь можно выдать выбранной технике.';
      } else {
        copy = 'Проверьте укрепления батальона и переходите к настройке связи.';
        detail = 'Для этой фракции отдельные действия на этапе укреплений не требуются.';
      }
    } else if (stage === 'cards') {
      copy = 'Связь настроена. Теперь отдельным меню распределите бонусные карты между пехотными, сапёрными и разведывательными взводами: третья бонусная карта добавит случайную четвёртую карту (бонус или дебафф), не более 3 копий одной бонусной карты на батальон.';
      detail = c.initialPlatoonCardsAssigned ? 'Карты уже закреплены за взводами.' : 'Нажмите «Распределить карты», чтобы открыть меню раздачи.';
    } else {
      copy = 'Hard Mode включён автоматически, меню связи раскрыто само — распределите в нём рации и телефоны. Если меню скрыто, нажмите кнопку «📡 Меню связи». После этого подтвердите готовность перейти к картам.';
      detail = 'Связь штаба уже настроена; дополнительные рации/телефоны можно распределить сейчас или позже.';
    }
    const progress = STAGES.indexOf(stage) + 1;
    const stageTitle = stage === 'fortifications'
      ? (c.playerFaction === 'BeVe' ? 'Этап 2 из 5 · Расстановка ДОТов'
        : c.playerFaction === 'A.I.R.F.' ? 'Этап 2 из 5 · Талреп-якорь' : STAGE_TITLES[stage])
      : STAGE_TITLES[stage];
    host.innerHTML = `<div class="op-setup-title" style="display:flex;align-items:center;gap:8px;">${stageTitle}` +
      `<button type="button" id="opSetupCollapseBtn" onclick="var w=document.getElementById('opSetupWizard');w.classList.toggle('is-collapsed');var b=document.getElementById('opSetupCollapseBtn');if(b)b.textContent=w.classList.contains('is-collapsed')?'▴ Развернуть':'▾ Свернуть';" style="margin-left:auto;background:#555;color:#fff;border:0;border-radius:4px;padding:1px 8px;cursor:pointer;font-size:.8rem;" title="Свернуть панель подготовки, чтобы освободить карту">▾ Свернуть</button></div>` +
      `<div class="op-setup-copy">${copy}</div>` +
      `<div class="op-setup-actions"><span class="op-setup-note">${detail}</span>` +
      (stage === 'communications' ? `<button type="button" id="btnOpenCommMenu" onclick="showCommunicationPanel(true)" style="padding:4px 8px;">📡 Меню связи</button>` : '') +
      `<button type="button" onclick="showCampaignTutorialStage('${stage}', true)" style="padding:4px 8px;">❔ Подсказка</button>` +
      `<span class="op-setup-progress">${progress}/${STAGES.length}</span></div>`;

    const button = document.getElementById('btnFinishPlacement');
    if (button) {
      button.textContent = stage === 'placement' ? '✅ Размещение завершено' :
        stage === 'fortifications' ? '➡️ Перейти к связи' :
        stage === 'cards' ? (c.initialPlatoonCardsAssigned ? '✅ Перейти к приказам' : '🎖️ Распределить карты') : '🎖️ Перейти к картам';
      button.title = stage === 'placement'
        ? (c.playerFaction === 'BeVe' ? 'Перейти к расстановке ДОТов' : 'Перейти к этапу укреплений')
        : stage === 'fortifications' ? 'Завершить этап укреплений' :
        stage === 'cards' ? 'Открыть меню распределения бонусных карт по взводам' : 'Подтвердить готовность и перейти к распределению карт';
      button.style.display = 'inline-block';
    }

    const deployGroup = document.getElementById('opPhaseDeploy');
    if (deployGroup) deployGroup.style.display = 'flex';
    setButtonByOnclick("setOpMapMode('placePlayer')", stage === 'placement');
    setButtonByOnclick("setOpMapMode('view')", stage === 'placement');
    setButtonByOnclick('autoPlaceUnplacedUnits', stage === 'placement');
    setButtonByOnclick('undoLastAction', stage === 'placement');
    setDisplay('btnInitialFortificationSetup', stage === 'fortifications' &&
      c.playerFaction === 'BeVe' && typeof initialFortificationHexCount === 'function' && initialFortificationHexCount() > 0);
    setDisplay('initialFortificationStatus', stage === 'fortifications' &&
      c.playerFaction === 'BeVe' && typeof initialFortificationHexCount === 'function' && initialFortificationHexCount() > 0);
    setDisplay('winchBtn', stage === 'fortifications' && c.playerFaction === 'A.I.R.F.');
    setDisplay('opPlacementTray', stage === 'placement', 'block');
    const rare = document.getElementById('opPhaseRare');
    if (rare) rare.style.display = stage === 'orders' ? 'flex' : 'none';
    const enemyPanel = document.getElementById('opEnemyPanel');
    if (enemyPanel && c.online) enemyPanel.style.display = 'none';
    updatePlacementTray();
    if (typeof showCampaignTutorialStage === 'function') showCampaignTutorialStage(stage, false);
  }


  // ===== v13.087: passengers, dock, grouped tray, icon drag, pick bar, winch info =====
  function carrierOf(passenger) {
    const list = units();
    const pid = list.indexOf(passenger);
    const byIds = (passenger.btrIds || []).map(id => list[Number(id)]).find(b => b && !b.isDestroyed);
    if (byIds) return byIds;
    return list.find(b => b && (b.embarkedUnit === passenger.name ||
      (b.embarkedUnitId != null && Number(b.embarkedUnitId) === pid))) || null;
  }
  function passengerOf(btr) {
    if (!btr) return null;
    const list = units();
    const bi = list.indexOf(btr);
    const found = list.find(u => u && u.embarkedInBtr && !u.isDestroyed &&
      ((Array.isArray(u.btrIds) && u.btrIds.map(Number).includes(bi)) ||
       (btr.embarkedUnitId != null && Number(btr.embarkedUnitId) === list.indexOf(u)) ||
       (btr.embarkedUnit && btr.embarkedUnit === u.name)));
    return found ? { unit: found, id: list.indexOf(found) } : null;
  }
  function unitHexKey(unit) {
    if (!unit) return '';
    if (unit.col != null && unit.row != null) return `${unit.col},${unit.row}`;
    const carrier = unit.embarkedInBtr ? carrierOf(unit) : null;
    return (carrier && carrier.col != null) ? `${carrier.col},${carrier.row}` : '';
  }

  // Dock: the deploy group (placement buttons, tray) is pinned to the bottom of the viewport.
  function ensureDock() {
    let dock = document.getElementById('opStageDock');
    if (dock) return dock;
    const deploy = document.getElementById('opPhaseDeploy');
    if (!deploy) return null;
    dock = document.createElement('div');
    dock.id = 'opStageDock';
    dock.setAttribute('role', 'region');
    dock.setAttribute('aria-label', 'Кнопки этапа и список отрядов');
    dock.style.display = 'none';
    const winchBox = document.createElement('div');
    winchBox.id = 'winchInfoBox';
    winchBox.hidden = true;
    winchBox.addEventListener('click', onWinchBoxClick);
    dock.appendChild(winchBox);
    dock.appendChild(deploy);
    document.body.appendChild(dock);
    return dock;
  }
  function dockHeight() {
    const dock = document.getElementById('opStageDock');
    return (dock && dock.style.display !== 'none') ? dock.offsetHeight : 0;
  }
  function renderOrdersListIfChanged() {
    if (typeof getAllOrdersList !== 'function' || typeof renderActiveOrders !== 'function') return;
    const sig = getAllOrdersList().map(o => `${o.id}:${o.status}:${(o.series || []).length}`).join('|');
    if (sig === state.ordersSig) return;
    state.ordersSig = sig;
    renderActiveOrders();
  }
  function syncStageLayout() {
    const autoPlace = document.querySelector('#opPhaseDeploy button[onclick*="autoPlaceUnplacedUnits"]');
    if (autoPlace) {
      const primary = getStage() === 'placement' && typeof getUnplacedOpUnits === 'function' && getUnplacedOpUnits().length > 0;
      autoPlace.style.order = primary ? '-1' : '';
      autoPlace.style.background = primary ? '#27ae60' : '#16a085';
    }

    const c = campaign();
    const dock = ensureDock();
    const active = activeMap();
    const stage = getStage();
    const showDock = !!(dock && active && c && stage !== 'orders');
    if (dock) dock.style.display = showDock ? 'block' : 'none';
    const screen = document.getElementById('campaignMapScreen');
    if (screen) screen.style.paddingBottom = showDock ? `${dock.offsetHeight + 12}px` : '';
    document.body.classList.toggle('op-placement-stage', showDock && stage === 'placement');
    document.body.classList.toggle('op-show-place-select', !!(c && c.opMapMode === 'placeEnemy'));
    const commBody = document.getElementById('commPanelBody');
    if (commBody) commBody.style.display = state.commCollapsed ? 'none' : '';
    const commBtn = document.getElementById('commCollapseBtn');
    if (commBtn) commBtn.textContent = state.commCollapsed ? '▾ Развернуть' : '▴ Свернуть';
    // Панель всех отданных приказов (v13.087, пункт 11): видна на этапе приказов
    const list = document.getElementById('activeOrdersList');
    if (list) list.style.display = (active && stage === 'orders') ? 'block' : 'none';
    if (active && stage === 'orders') renderOrdersListIfChanged();
    renderPickBar();
    positionUnitActions();
  }

  // Placement tray grouping (v13.087, пункт 5): rows by battalion structure.
  const ROW_TITLES = { bat: 'Батальон', veh: 'Бронетехника взводов', btr: 'БТР', tank: 'Танки', sau: 'САУ',
    art: 'Артиллерия полка', dots: 'ДОТы', coOther: 'Прочие роты', other: 'Прочее' };
  const ROW_TAIL = ['veh', 'btr', 'tank', 'sau', 'art', 'dots', 'other'];
  const TYPE_RANK = ['battalion_hq', 'company_hq', 'recon_platoon', 'engineer_platoon', 'mortar_battery', 'at_gun', 'hq'];
  function typeRank(u) {
    const i = TYPE_RANK.indexOf(u.type);
    return i >= 0 ? i : TYPE_RANK.length;
  }
  function placementRows(entries) {
    const c = campaign();
    const bat = c && c.battalions && c.battalions.player;
    const bu = (bat && Array.isArray(bat.units)) ? bat.units : [];
    const nameRow = new Map();
    const companies = [];
    const titles = {};
    const put = (name, key) => { if (name && !nameRow.has(String(name))) nameRow.set(String(name), key); };
    bu.forEach(unit => {
      if (!unit) return;
      if (unit.type === 'infantry_company') {
        const key = 'co:' + (unit.name || companies.length);
        if (!titles[key]) { titles[key] = unit.name || 'Рота'; companies.push(key); }
        put(unit.hq && unit.hq.name, key);
        (unit.platoons || []).forEach(pl => {
          put(pl.name, key);
          (pl.squads || []).forEach(sq => put(sq && sq.name, key));
        });
        return;
      }
      let key = null;
      if (['hq', 'mortar_battery', 'at_battery', 'engineer_platoon', 'recon_platoon', 'artillery_support'].includes(unit.type)) key = 'bat';
      else if (unit.type === 'armored_vehicle_platoon') key = 'veh';
      else if (unit.type === 'btr_platoon') key = 'btr';
      else if (unit.type === 'tank_platoon') key = 'tank';
      else if (unit.type === 'sau_battery') key = 'sau';
      else if (unit.type === 'regimental_artillery') key = 'art';
      else if (unit.type === 'dots') key = 'dots';
      if (!key) return;
      put(unit.name, key);
      (unit.squads || []).forEach(sq => put(sq && sq.name, key));
    });
    const rowKeyOf = u => {
      const hit = nameRow.get(String(u.name || ''));
      if (hit) return hit;
      if (['battalion_hq', 'hq', 'recon_platoon', 'engineer_platoon', 'mortar_battery', 'at_gun'].includes(u.type)) return 'bat';
      if (['company_hq', 'infantry_platoon', 'bicycle_platoon', 'motorcycle_platoon'].includes(u.type)) return 'coOther';
      if (u.type === 'vehicle') return 'veh';
      if (u.type === 'btr_platoon') return 'btr';
      if (u.type === 'tank_platoon') return 'tank';
      if (u.type === 'sau_battery') return 'sau';
      if (u.type === 'regimental_artillery') return 'art';
      if (u.type === 'dots') return 'dots';
      return 'other';
    };
    const groups = new Map();
    entries.forEach(entry => {
      const key = rowKeyOf(entry.u);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(entry);
    });
    const order = ['bat', ...companies, 'coOther', ...ROW_TAIL];
    [...groups.keys()].forEach(k => { if (!order.includes(k)) order.push(k); });
    const rows = [];
    order.forEach(key => {
      const items = groups.get(key);
      if (!items || !items.length) return;
      items.sort((a, b) => (typeRank(a.u) - typeRank(b.u)) || (a.i - b.i));
      rows.push({ key, title: key.indexOf('co:') === 0 ? titles[key] : (ROW_TITLES[key] || key), items });
    });
    return rows;
  }
  function placementButton(u, i) {
    const placed = u.col != null && u.row != null;
    const pos = placed ? `(${u.col},${u.row})` : 'не размещён';
    const selected = state.selectedUnitId === i || (campaign() && campaign().selectedOpUnit === u);
    return `<button type="button" class="op-placement-unit${placed ? '' : ' is-unplaced'}${selected ? ' is-selected' : ''}" data-op-place-unit="${i}" aria-label="${esc(u.name)}; ${pos}; перетащите на карту" title="${esc(u.name)}" draggable="false">` +
      `${safeUnitIcon(u)}<span>${esc(u.name || 'Отряд')}</span><small>${esc(pos)}</small><span class="op-drag-handle" data-op-drag-handle aria-hidden="true">⠿</span></button>`;
  }

  // Drag a placed unit by its icon directly on the map (v13.087, пункт 1).
  function canvasPoint(event) {
    const canvas = document.getElementById('opMapCanvas');
    if (!canvas || !campaign()) return null;
    const rect = canvas.getBoundingClientRect();
    const dpr = (typeof canvasBackingScale === 'function') ? canvasBackingScale(canvas) : (window.devicePixelRatio || 1);
    const scaleX = (canvas.width / dpr) / Math.max(1, rect.width);
    const scaleY = (canvas.height / dpr) / Math.max(1, rect.height);
    return {
      inside: event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom,
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY
    };
  }
  function unitIconCenter(unit) {
    const zoom = campaign().opZoomLevel || 1;
    const size = (typeof OP_HEX_SIZE === 'number' ? OP_HEX_SIZE : 40) * zoom;
    let x = unit.col * Math.sqrt(3) * size + (unit.row % 2) * Math.sqrt(3) * size / 2 + Math.sqrt(3) * size / 2;
    let y = unit.row * 1.5 * size + size;
    const entry = typeof operationalUnitIconLayout === 'function'
      ? operationalUnitIconLayout(size, 18 * zoom).find(entry => entry.unit === unit) : null;
    return entry ? {x:entry.x,y:entry.y,radius:(entry.radius || 18 * zoom) * 1.15} : {x,y,radius:20 * zoom};
  }

  function hitPlacedUnit(point) {
    let best = null, bestDistance = Infinity;
    units().forEach((u, i) => {
      if (!u || u.isDestroyed || u.hidden || u.embarkedInBtr || u.col == null || u.row == null) return;
      const c = unitIconCenter(u);
      const d = Math.hypot(point.x - c.x, point.y - c.y);
      if (d <= c.radius && d < bestDistance) { best = i; bestDistance = d; }
    });
    return best;
  }
  // ══════════ ⚡ v13.092 (п.1): ПРОКРУТКА ОПЕРАТИВНОЙ КАРТЫ «ЗА РУКУ» ══════════
  // Карту можно листать перетаскиванием: мышью или одним пальцем (сенсорный жест
  // берём на себя — canvas с touch-action: none, иначе браузер прокручивал бы
  // страницу). Два пальца по-прежнему масштабируют карту (setupOpMapTouchControls).
  // Короткий клик без сдвига — это выбор гекса, как раньше; после настоящей
  // прокрутки клик гасится, чтобы гекс не выбирался случайно.
  const PAN_THRESHOLD = 7;          // порог «это прокрутка, а не клик» (px)
  const pan = { id: null, startX: 0, startY: 0, left: 0, top: 0, moved: false,
    x: 0, y: 0, t: 0, vx: 0, vy: 0, raf: 0, suppressUntil: 0 };
  function panViewport() { return document.getElementById('opMapContainer'); }
  function panNow() {
    return (typeof performance !== 'undefined' && performance && performance.now) ? performance.now() : Date.now();
  }
  function stopPanInertia() {
    if (pan.raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(pan.raf);
    pan.raf = 0;
  }
  function clampPanViewport(viewport) {
    if (!viewport) return;
    viewport.scrollLeft = Math.max(0, Math.min(viewport.scrollLeft, Math.max(0, viewport.scrollWidth - viewport.clientWidth)));
    viewport.scrollTop = Math.max(0, Math.min(viewport.scrollTop, Math.max(0, viewport.scrollHeight - viewport.clientHeight)));
  }
  function panInertia(viewport) {
    pan.vx *= 0.92; pan.vy *= 0.92;
    if (Math.abs(pan.vx) < 0.4 && Math.abs(pan.vy) < 0.4) { pan.raf = 0; return; }
    viewport.scrollLeft -= pan.vx;
    viewport.scrollTop -= pan.vy;
    clampPanViewport(viewport);
    if (typeof requestAnimationFrame === 'function') pan.raf = requestAnimationFrame(() => panInertia(viewport));
    else pan.raf = 0;
  }
  function beginPan(event) {
    const viewport = panViewport();
    if (!viewport) return false;
    stopPanInertia();
    pan.id = event.pointerId;
    pan.startX = pan.x = event.clientX;
    pan.startY = pan.y = event.clientY;
    pan.left = viewport.scrollLeft;
    pan.top = viewport.scrollTop;
    pan.t = panNow();
    pan.vx = pan.vy = 0;
    pan.moved = false;
    const canvas = document.getElementById('opMapCanvas');
    if (canvas && canvas.classList) canvas.classList.add('op-map-panning');
    return true;
  }
  function movePan(event) {
    const viewport = panViewport();
    if (!viewport || pan.id == null) return;
    // мышь отпустили за пределами окна — прекращаем прокрутку
    if (event.pointerType === 'mouse' && typeof event.buttons === 'number' && event.buttons === 0) { endPan(); return; }
    const dx = event.clientX - pan.startX;
    const dy = event.clientY - pan.startY;
    if (!pan.moved && Math.hypot(dx, dy) < PAN_THRESHOLD) return;
    pan.moved = true;
    const now = panNow();
    // скорость — px за кадр (16 мс), со сглаживанием: последнее событие одно
    // не решает, иначе рывок получается случайным на частых pointermove
    const dt = Math.min(64, Math.max(4, now - pan.t));
    const instX = (event.clientX - pan.x) / dt * 16;
    const instY = (event.clientY - pan.y) / dt * 16;
    pan.vx = pan.vx * 0.6 + instX * 0.4;
    pan.vy = pan.vy * 0.6 + instY * 0.4;
    pan.x = event.clientX; pan.y = event.clientY; pan.t = now;
    viewport.scrollLeft = pan.left - dx;
    viewport.scrollTop = pan.top - dy;
    clampPanViewport(viewport);
  }
  function endPan() {
    if (pan.id == null && !pan.raf) return;
    const viewport = panViewport();
    const canvas = document.getElementById('opMapCanvas');
    if (canvas && canvas.classList) canvas.classList.remove('op-map-panning');
    const moved = pan.moved;
    pan.id = null;
    if (!moved || !viewport) { pan.moved = false; return; }
    // после прокрутки следующий click не должен выбирать гекс
    pan.suppressUntil = Date.now() + 400;
    pan.moved = false;
    // инерция — только если палец/мышь отпустили «на ходу» (не после паузы)
    const fresh = (panNow() - pan.t) < 90;
    const cap = (v) => Math.max(-45, Math.min(45, v));   // не больше ~560 px пробега
    if (fresh && (Math.abs(pan.vx) > 2 || Math.abs(pan.vy) > 2)) {
      pan.vx = cap(pan.vx); pan.vy = cap(pan.vy);
      stopPanInertia();
      if (typeof requestAnimationFrame === 'function') pan.raf = requestAnimationFrame(() => panInertia(viewport));
    }
  }
  function installCanvasDrag() {
    const canvas = document.getElementById('opMapCanvas');
    if (!canvas || canvas.__opIconDrag) return;
    canvas.__opIconDrag = true;
    try { canvas.style.touchAction = 'none'; } catch (e) {}
    // Клик, пришедший сразу после прокрутки, — не выбор гекса. Слушаем на
    // контейнере в фазе перехвата: она идёт раньше onclick самого канваса.
    const viewport = panViewport();
    if (viewport && !viewport.__opPanClickGuard) {
      viewport.__opPanClickGuard = true;
      viewport.addEventListener('click', event => {
        if (Date.now() > pan.suppressUntil) return;
        pan.suppressUntil = 0;
        try { event.stopPropagation(); event.preventDefault(); } catch (e) {}
      }, true);
      // колесо/тачпад: не отдаём прокрутку странице, пока карта не уперлась в край
      viewport.style.overscrollBehavior = 'contain';
    }
    canvas.addEventListener('pointerdown', event => {
      if (event.button > 0 || !activeMap() || !campaign()) return;
      const point = canvasPoint(event);
      if (!point || !point.inside) return;
      // второй палец — это щипок (масштаб), прокрутку отдаём ему
      if (pan.id != null && event.pointerId !== pan.id) { endPan(); return; }
      const dragUnits = getStage() === 'placement' && isOnlineTurn();
      const id = dragUnits ? hitPlacedUnit(point) : null;
      if (id != null) {
        // этап размещения: тянем сам отряд за его иконку
        try { event.preventDefault(); } catch (e) {}
        state.canvasDrag = { id, x: event.clientX, y: event.clientY, moved: false };
        return;
      }
      // иначе — прокрутка карты
      if (event.pointerType === 'mouse') { try { event.preventDefault(); } catch (e) {} }
      beginPan(event);
    });
    document.addEventListener('pointermove', event => {
      if (pan.id != null && event.pointerId === pan.id) { movePan(event); return; }
      const drag = state.canvasDrag;
      if (!drag) return;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 7) return;
        drag.moved = true;
        if (!selectPlacementUnit(drag.id)) { state.canvasDrag = null; canvas.style.touchAction = 'none'; return; }
        try { if (typeof setOpMapMode === 'function') setOpMapMode('placePlayer'); } catch (e) {}
        const ghost = document.createElement('div');
        ghost.className = 'op-placement-ghost';
        ghost.textContent = (units()[drag.id] && units()[drag.id].name) || 'Отряд';
        ghost.dataset.opPlacementGhost = '1';
        document.body.appendChild(ghost);
      }
      movePlacementGhost(event.clientX, event.clientY);
    }, { passive: true });
    document.addEventListener('pointerup', event => {
      if (pan.id != null && event.pointerId === pan.id) endPan();
      const drag = state.canvasDrag;
      if (!drag) return;
      state.canvasDrag = null;
      canvas.style.touchAction = 'none';
      removePlacementGhost();
      if (!drag.moved) return;
      state.lastDragAt = Date.now();
      const point = canvasPoint(event);
      if (!point || !point.inside) { setMapMessage('Отпустите отряд над картой, чтобы поставить его на гекс.', '#e67e22'); return; }
      const sel = document.getElementById('opPlaceSelect');
      if (sel) sel.value = String(drag.id);
      selectPlacementUnit(drag.id);
      if (typeof handleOpMapClick === 'function') handleOpMapClick({ clientX: event.clientX, clientY: event.clientY, __opPlacementDrop: true });
      updatePlacementTray(true);
      renderSetup();
    }, { passive: true });
    document.addEventListener('pointercancel', event => {
      if (pan.id != null && (event.pointerId === pan.id || event.pointerId == null)) endPan();
      state.canvasDrag = null; canvas.style.touchAction = 'none'; removePlacementGhost();
    }, { passive: true });
    window.addEventListener('blur', () => { if (pan.id != null) endPan(); });
    // ⚡ v13.092 (п.1): прокрутка карты — на любом этапе операции
    window.opMapPanActive = function () { return pan.id != null; };
  }

  // Pick bar: while a route or target hex is being chosen the order menu steps aside (v13.087, пункт 8).
  function renderPickBar() {
    let bar = document.getElementById('opPickBar');
    if (!bar) {
      if (!document.body) return;
      bar = document.createElement('div');
      bar.id = 'opPickBar';
      bar.className = 'op-pick-bar';
      bar.setAttribute('role', 'toolbar');
      bar.addEventListener('click', onPickBarClick);
      document.body.appendChild(bar);
    }
    const show = !!(state.menuOpen && state.mapPick && activeMap());
    bar.style.display = show ? 'flex' : 'none';
    if (!show) return;
    const hints = {
      route: 'Маршрут: кликайте по гексам по порядку; повторный клик по последней точке снимает её.',
      sector: 'Контроль гексов: клик добавляет гекс, повторный клик убирает.',
      attach: 'Кликните по гексу — позиция для приданной поддержки (назначается один раз).',
      target: 'Кликните по целевому гексу на карте.',
      ambush: 'Кликните по гексу, где отряд устроит засаду.',
      prep: 'Кликните по гексу, который нужно расчистить.',
      special: 'Кликните по гексу, где отряд выполнит действие.',
      cutpaths: 'Три смежных гекса цепочкой: крайний → средний → крайний.'
    };
    const multi = state.mapPick === 'route' || state.mapPick === 'sector' || state.mapPick === 'cutpaths';
    const count = state.draft ? ((state.draft.waypoints || []).length || (state.draft.targetHexes || []).length) : 0;
    bar.innerHTML = `<span class="op-pick-text">🗺️ ${esc(hints[state.mapPick] || 'Выберите гекс на карте.')}${multi ? ` Выбрано: ${count}.` : ''}</span>` +
      (multi ? '<button type="button" data-pick-action="done" class="op-pick-done">✅ Готово</button>' : '') +
      '<button type="button" data-pick-action="cancel">✖ Отмена выбора</button>';
  }
  function onPickBarClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-pick-action]') : null;
    if (!button) return;
    const action = button.getAttribute('data-pick-action');
    const count = state.draft ? ((state.draft.waypoints || []).length || (state.draft.targetHexes || []).length) : 0;
    state.mapPick = null;
    state.error = '';
    if (typeof isPlanningRoute !== 'undefined') isPlanningRoute = false;
    if (action === 'done') setMapMessage(count ? `✅ Выбрано гексов: ${count}. Откройте приказ и отдайте его.` : 'Гексы не выбраны.', count ? '#27ae60' : '#e67e22');
    else setMapMessage('Выбор на карте отменён; уже выбранные гексы сохранены.', '#aaa');
    renderCommandMenu();
    positionUnitActions();
    try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
  }

  // Winch (талреп-якорь, v13.087, пункт 6): one per battalion, description on hover/click.
  function winchCandidate(unit) {
    return !!unit && !unit.isDestroyed && (unit.mobility === 'vehicle' || /tank|sau|btr|armored|vehicle/i.test(String(unit.type || '')));
  }
  function renderWinchInfo() {
    const box = document.getElementById('winchInfoBox');
    if (!box) return;
    const holder = units().find(u => u && u.winch && !u.isDestroyed) || null;
    const picked = selectedUnit();
    const selected = picked && picked.unit;
    const canGive = winchCandidate(selected);
    box.innerHTML = `<div class="op-winch-title">🏔️ Талреп-якорь · один на батальон <button type="button" class="op-winch-close" data-winch-action="close" aria-label="Закрыть">×</button></div>` +
      `<p>Техника с якорем поднимается на <b>1 горный гекс</b> за ход (подъём занимает весь ход). Два горных гекса подряд не проходятся.</p>` +
      `<p>Скрытный ход на холм стоит 2 ОД: за ход — минимум 1 гекс.</p>` +
      `<p><b>Рекомендация:</b> выдать объединённому отряду бронетехники (группе машин), чтобы якорь работал на всю колонну. Выдача другому отряду снимает якорь с прежнего.</p>` +
      `<p><b>Как назначить:</b> выберите на карте отряд техники (или объединённую группу), затем нажмите «Выдать выбранной технике».</p>` +
      `<p class="op-winch-holder">Сейчас у: <b>${holder ? esc(holder.name) : 'никого'}</b></p>` +
      `<div class="op-winch-actions"><button type="button" data-winch-action="give"${canGive ? '' : ' disabled'}>✅ Выдать ${selected ? '«' + esc(selected.name) + '»' : 'выбранной технике'}</button>` +
      (canGive || !selected ? '' : '<span class="op-winch-hint">Выбранный отряд — не техника</span>') + '</div>';
  }
  function showWinchInfo() {
    const box = document.getElementById('winchInfoBox');
    if (!box) return;
    box.hidden = false;
    renderWinchInfo();
  }
  function onWinchBoxClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-winch-action]') : null;
    if (!button) return;
    const action = button.getAttribute('data-winch-action');
    if (action === 'close') { const box = document.getElementById('winchInfoBox'); if (box) box.hidden = true; return; }
    if (action === 'give' && typeof window.grantWinchToSelected === 'function') {
      window.grantWinchToSelected();
      renderWinchInfo();
    }
  }

  function allUnitsPlaced() {
    const unplaced = (typeof getUnplacedOpUnits === 'function') ? getUnplacedOpUnits() :
      units().filter(u => u && !u.isDestroyed && u.col == null && !u.embarkedInBtr);
    return !unplaced.length;
  }
  function advanceSetup() {
    const c = campaign();
    if (!c) return;
    const stage = getStage();
    if (stage === 'placement') {
      if (!allUnitsPlaced()) {
        const count = (typeof getUnplacedOpUnits === 'function') ? getUnplacedOpUnits().length : 0;
        setMapMessage(`⚠️ Сначала разместите все отряды: осталось ${count}.`, '#e67e22');
        renderSetup();
        return;
      }
      markChecklist('place');
      setStage('fortifications');
      if (typeof setOpMapMode === 'function') setOpMapMode('view');
      setMapMessage(c.playerFaction === 'BeVe'
        ? '✅ Размещение подтверждено. Теперь этап расстановки ДОТов.'
        : '✅ Размещение подтверждено. Теперь этап укреплений.', '#27ae60');
      return;
    }
    if (stage === 'fortifications') {
      const hasDots = c.playerFaction === 'BeVe' && typeof initialFortificationHexCount === 'function' && initialFortificationHexCount() > 0;
      if (hasDots && !(typeof initialFortificationComplete === 'function' && initialFortificationComplete())) {
        setMapMessage('🪖 Сначала завершите расстановку ДОТов: выберите оперативные гексы и клетки на картах ДОТов.', '#e67e22');
        try { if (typeof renderInitialFortificationStatus === 'function') renderInitialFortificationStatus(); } catch (e) {}
        renderSetup();
        return;
      }
      ensureHardMode();
      setStage('communications');
      setMapMessage('📡 Этап связи. Hard Mode включён автоматически; меню связи раскрыто само — распределите рации и телефоны (кнопка «📡 Меню связи» — в панели этапа).', '#3498db');
      return;
    }
    if (stage === 'communications') {
      ensureHardMode();
      const before = (typeof placementLocked !== 'undefined') && placementLocked;
      if (typeof state.originalFinishPlacement === 'function') state.originalFinishPlacement();
      if (typeof placementLocked !== 'undefined' && placementLocked && !before) {
        markChecklist('communication');
        // ⚡ v13.095 (п.1): раздача бонусных карт — ОТДЕЛЬНЫЙ этап ПОСЛЕ связи.
        if (!c.initialPlatoonCardsAssigned) {
          c.initialCardStageMinimized = false;
          // ⚡ v13.254 (замечание 4 по кампании): подсказка (памятка) показывается
          //    ВСЕРЕДИ — а потом только меню распределения, а не наоборот. Флаг
          //    briefingSeen сбрасываем при каждом новом входе на этап карт, чтобы
          //    уже ранее видевший подсказку игрок (например, из сохранённой игры)
          //    опять сначала увидел памятку, а не сразу вылетело меню выбора.
          c.initialCardBriefingSeen = false;
          setStage('cards');
          setMapMessage('🎖️ Этап связи завершён. Сначала ознакомьтесь с памяткой, затем распределите бонусные карты по взводам.', '#f1c40f');
          if (typeof window.openInitialCardDistributionStage === 'function') window.openInitialCardDistributionStage();
        } else {
          setStage('orders');
          setMapMessage('✅ Этап связи завершён. Теперь выберите отряд на карте и нажмите «Приказ».', '#27ae60');
        }
      } else {
        renderSetup();
      }
      return;
    }
    if (stage === 'cards') {
      if (c.initialPlatoonCardsAssigned) {
        setStage('orders');
        setMapMessage('✅ Карты закреплены за взводами. Теперь выберите отряд на карте и нажмите «Приказ».', '#27ae60');
      } else if (typeof window.openInitialCardDistributionStage === 'function') {
        window.openInitialCardDistributionStage();
      } else {
        renderSetup();
      }
      return;
    }
  }
  // ⚡ v13.095 (п.1): меню раздачи карт завершено — закрываем его и идём к приказам.
  function completeCardStage() {
    // ⚡ v13.312 (п.2): подсказку обучения по картам убираем — карты розданы.
    try { if (typeof hideCampaignCardTrainingHint === 'function') hideCampaignCardTrainingHint(); } catch (e) {}
    if (typeof window.closeInitialCardDistributionStage === 'function') window.closeInitialCardDistributionStage(true);
    if (getStage() === 'cards') {
      setStage('orders');
      setMapMessage('✅ Бонусные карты распределены. Теперь выберите отряд на карте и нажмите «Приказ».', '#27ae60');
    }
  }
  function markChecklist(id) {
    try {
      const key = 'opOnboardingChecklist_v1';
      const obj = JSON.parse(localStorage.getItem(key) || '{}');
      obj[id] = true;
      localStorage.setItem(key, JSON.stringify(obj));
      if (typeof window.uxGatesRefresh === 'function') window.uxGatesRefresh();
    } catch (e) {}
  }

  function safeUnitIcon(unit) {
    const src = unit && unit.icon ? String(unit.icon) : '';
    return src ? `<img src="${esc(src)}" alt="">` : '<span aria-hidden="true">⚔️</span>';
  }

  function updatePlacementTray(force) {
    const tray = document.getElementById('opPlacementTray');
    if (!tray || getStage() !== 'placement') return;
    const list = units();
    const signature = list.map((u, i) => u ? `${i}:${u.name}:${u.col},${u.row}:${u.isDestroyed}:${u.embarkedInBtr}` : `${i}:_`).join('|');
    if (!force && signature === state.placementSignature) return;
    state.placementSignature = signature;
    const usable = list.map((u, i) => ({ u, i })).filter(x => x.u && !x.u.isDestroyed && !x.u.embarkedInBtr);
    const oldScroll = tray.querySelector('.op-placement-units');
    const scrollTop = oldScroll ? oldScroll.scrollTop : 0;
    const rows = placementRows(usable);
    tray.innerHTML = `<div class="op-placement-title">Перетащите отряд за ⠿ или за иконку на карте (в зелёную зону) · либо выберите карточку и кликните гекс</div>` +
      `<div class="op-placement-units">${rows.map(row => `<div class="op-placement-row">` +
        `<div class="op-placement-row-title">${esc(row.title)} <span>${row.items.length}</span></div>` +
        `<div class="op-placement-row-units">${row.items.map(({ u, i }) => placementButton(u, i)).join('')}</div></div>`).join('')}</div>`;
    const scroller = tray.querySelector('.op-placement-units');
    if (scroller) scroller.scrollTop = scrollTop;
  }
  function updatePlacementSelectionStyles() {
    const tray = document.getElementById('opPlacementTray');
    if (!tray || typeof tray.querySelectorAll !== 'function') return;
    tray.querySelectorAll('[data-op-place-unit]').forEach(button => {
      const selected = Number(button.getAttribute('data-op-place-unit')) === state.selectedUnitId;
      if (button.classList && typeof button.classList.toggle === 'function') button.classList.toggle('is-selected', selected);
      else button.className = String(button.className || '').replace(/\s+is-selected/g, '') + (selected ? ' is-selected' : '');
    });
  }

  function selectPlacementUnit(id) {
    const c = campaign();
    const unit = units()[Number(id)];
    if (!c || !unit || unit.isDestroyed) return false;
    state.selectedUnitId = Number(id);
    c.selectedOpUnit = unit;
    c.selectedPlaceUnitId = Number(id);
    // ⚡ v13.156 (п.6): игрок ВЫДЕЛИЛ отряд в панели размещения — только после
    //    этого клик по карте переносит его на гекс в любом режиме. Простой клик по
    //    карте (без выделения) больше не двигает штаб батальона.
    c.opPlacementExplicitIndex = Number(id);
    const select = document.getElementById('opPlaceSelect');
    if (select) { select.value = String(id); }
    try { if (typeof updateDismountPanel === 'function') updateDismountPanel(); } catch (e) {}
    try { if (typeof updateBtrPanel === 'function') updateBtrPanel(); } catch (e) {}
    try { if (typeof updateVehiclePanel === 'function') updateVehiclePanel(); } catch (e) {}
    updatePlacementSelectionStyles(); // do not replace the dragged DOM node mid-pointer gesture
    try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
    setMapMessage(`Выбран «${unit.name}». Перетащите карточку на гекс или используйте список «Юнит».`, '#f1c40f');
    return true;
  }

  function installPlacementInteractions() {
    const tray = document.getElementById('opPlacementTray');
    const canvas = document.getElementById('opMapCanvas');
    if (!tray || tray.__opPlacementBound) return;
    tray.__opPlacementBound = true;
    tray.addEventListener('click', event => {
      const button = event.target && event.target.closest ? event.target.closest('[data-op-place-unit]') : null;
      if (!button) return;
      if (Date.now() - state.lastDragAt < 350) return;
      const id = Number(button.getAttribute('data-op-place-unit'));
      selectPlacementUnit(id);
      if (getStage() === 'placement' && !state.drag) {
        try { if (typeof setOpMapMode === 'function') setOpMapMode('placePlayer'); } catch (e) {}
      }
    });
    tray.addEventListener('pointerdown', event => {
      const button = event.target && event.target.closest ? event.target.closest('[data-op-place-unit]') : null;
      if (!button || getStage() !== 'placement' || event.button > 0 ||
          (event.pointerType === 'touch' && !event.target.closest('[data-op-drag-handle]'))) return;
      const id = Number(button.getAttribute('data-op-place-unit'));
      if (!selectPlacementUnit(id)) return;
      try { if (typeof setOpMapMode === 'function') setOpMapMode('placePlayer'); } catch (e) {}
      state.drag = { id, x: event.clientX, y: event.clientY, moved: false };
      try { event.preventDefault(); } catch (e) {}
      const ghost = document.createElement('div');
      ghost.className = 'op-placement-ghost';
      ghost.textContent = (units()[id] && units()[id].name) || 'Отряд';
      ghost.dataset.opPlacementGhost = '1';
      document.body.appendChild(ghost);
      movePlacementGhost(event.clientX, event.clientY);
    });
    document.addEventListener('pointermove', event => {
      if (!state.drag) return;
      if (Math.hypot(event.clientX - state.drag.x, event.clientY - state.drag.y) > 7) state.drag.moved = true;
      if (state.drag.moved) movePlacementGhost(event.clientX, event.clientY);
    }, { passive: true });
    document.addEventListener('pointerup', event => {
      const drag = state.drag;
      if (!drag) return;
      state.drag = null;
      removePlacementGhost();
      if (!drag.moved || !canvas || getStage() !== 'placement') return;
      const rect = canvas.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
      state.lastDragAt = Date.now();
      try { if (typeof setOpMapMode === 'function') setOpMapMode('placePlayer'); } catch (e) {}
      const select = document.getElementById('opPlaceSelect');
      if (select) select.value = String(drag.id);
      selectPlacementUnit(drag.id);
      if (typeof handleOpMapClick === 'function') handleOpMapClick({ clientX: event.clientX, clientY: event.clientY, __opPlacementDrop: true });
      updatePlacementTray(true);
    }, { passive: true });
    document.addEventListener('pointercancel', () => { state.drag = null; removePlacementGhost(); }, { passive: true });
  }
  function movePlacementGhost(x, y) {
    const ghost = document.querySelector('[data-op-placement-ghost]');
    if (!ghost) return;
    ghost.style.left = `${Math.round(x + 12)}px`;
    ghost.style.top = `${Math.round(y + 12)}px`;
  }
  function removePlacementGhost() {
    const ghost = document.querySelector('[data-op-placement-ghost]');
    if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
  }

  function formatMinuteInput(minute) {
    let n = Number(minute);
    if (!Number.isFinite(n)) n = 0;
    n = ((Math.round(n / 10) * 10) % 1440 + 1440) % 1440;
    return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  }
  function parseMinuteInput(value) {
    const match = /^(\d{2}):([0-5]\d)$/.exec(String(value || '').trim());
    if (!match) return null;
    const h = Number(match[1]), m = Number(match[2]);
    if (h > 23 || m % 10 !== 0) return null;
    return h * 60 + m;
  }
  function currentTimeValue() {
    const c = campaign();
    const t = c && Number.isFinite(Number(c.currentTime)) ? Number(c.currentTime) : 0;
    return formatMinuteInput(t);
  }
  function contactOptions(selected) {
    // ⚡ v13.259 (контракты): 5 вариантов поведения при контакте.
    //    Легаси-значения skirmish/retreat убраны из UI (в старых сохранениях работают).
    const list = [
      ['ignore', '🚶 Игнорировать — пройти без ответа на огонь'],
      ['hold', '🛡️ Закрепиться — дойти и окопаться'],
      ['engage', '🔥 Наступление — обстрелять и взять гекс'],
      ['assault', '⚡ Штурм — войти в гекс и захватить'],
      ['avoid', '🌀 Обход — мимо врага, у цели засада']
    ];
    return list.map(([value, label]) => `<option value="${value}"${selected === value ? ' selected' : ''}>${label}</option>`).join('');
  }
  // ⚡ v13.259 (P2): карточки-пресеты вместо выпадающего списка — все пять
  //    контрактов видно сразу, с обещанием в одну строку. Скрытый select
  //    остаётся носителем значения (совместимость со старой логикой).
  function contactField(selected, opts) {
    // ⚡ v13.261 (M2, §11): те же 5 карточек-контрактов используются для
    //    РОЕ автономного управления (opts подставляет cmd/attr/field/label).
    opts = opts || {};
    const cmd = opts.cmd || 'behavior';
    const attr = opts.attr || 'data-behavior';
    const field = opts.field || 'behavior';
    const label = opts.label || 'При встрече с врагом';
    const cur = selected || 'hold';
    const cards = [
      ['ignore', '🚶', 'Игнорировать', 'пройти без ответа на огонь'],
      ['hold', '🛡️', 'Закрепиться', 'дойти и окопаться'],
      ['engage', '🔥', 'Наступление', 'обстрелять и взять гекс'],
      ['assault', '⚡', 'Штурм', 'войти в гекс и захватить'],
      ['avoid', '🌀', 'Обход', 'мимо врага, у цели засада']
    ];
    const cardHtml = cards.map(function (c) {
      const v = c[0], ico = c[1], name = c[2], hint = c[3];
      const active = cur === v;
      return `<button type="button" data-cmd="${cmd}" ${attr}="${v}" ` +
        `style="text-align:left; width:100%; background:${active ? '#3d3420' : '#2f2f2f'}; ` +
        `border:1px solid ${active ? '#f1c40f' : '#555'}; color:${active ? '#ffe9a8' : '#ddd'}; ` +
        `border-radius:4px; padding:4px 7px; font-size:.8rem; cursor:pointer;">` +
        `${ico} <b>${name}</b> <span style="opacity:.75;">— ${hint}</span></button>`;
    }).join('');
    return `<div class="op-cmd-field">${label}` +
      `<div style="display:flex; flex-direction:column; gap:3px; margin-top:3px;">${cardHtml}</div>` +
      `<select data-draft-field="${field}" style="display:none;">${contactOptions(cur)}</select></div>`;
  }
  function timeField(value) {
    const displayedValue = value == null ? '' : value;
    return `<label class="op-cmd-field">Время начала (пусто — после предыдущего приказа)` +
      `<input type="time" step="600" data-draft-field="time" value="${esc(displayedValue)}"></label>`;
  }
  function routeLabel(points) {
    if (!points || !points.length) return 'Маршрут не задан';
    return points.map((p, i) => `${i + 1}. (${p.col},${p.row})`).join(' → ');
  }
  function pointPicker(label, kind) {
    return `<button type="button" class="op-cmd-wide" data-cmd="pick-map" data-pick="${kind}">📍 ${label}</button>`;
  }
  function mapPickHint() {
    if (!state.mapPick) return '';
    const map = { route: 'Кликайте по гексам по порядку; повторный клик по последней точке снимает её.',
      target: 'Кликните по целевому гексу на карте.', sector: 'Кликайте по гексам, которые нужно контролировать; повторный клик удаляет точку.',
      attach: 'Кликните по гексу — позиция для приданной поддержки (назначается один раз).',
      ambush: 'Кликните по гексу, где отряд должен устроить засаду.', prep: 'Кликните по гексу, который нужно расчистить.',
      special: 'Кликните по гексу, где отряд выполнит действие.',
      cutpaths: 'Выберите 3 смежных гекса цепочкой: крайний → средний → крайний. Повторный клик снимает гекс.' };
    return `<div class="op-cmd-note">🗺️ ${map[state.mapPick] || 'Выберите гекс на карте.'}</div>`;
  }
  function enemyOptions(selectedId) {
    const c = campaign();
    return ((c && c.enemyOpUnits) || []).map((enemy, id) => {
      if (!enemy || enemy.isDestroyed || enemy.col == null || enemy.row == null || enemy.hidden || !enemyVisibleToPlayer(enemy)) return '';
      return `<option value="${id}"${Number(selectedId) === id ? ' selected' : ''}>${esc(enemy.name)} (${enemy.col},${enemy.row})</option>`;
    }).join('');
  }
  // ⚡ v13.088 (пункт 4): сопровождать можно ЛЮБОЙ отряд — пехоту и технику.
  //    Исключаются уничтоженные, скрытые, сидящие в БТР и сам сопровождающий.
  function escortTargetOptions(selectedId, excludeId) {
    const list = units();
    return list.map((unit, id) => {
      if (!unit || unit.isDestroyed || unit.col == null || unit.hidden || unit.embarkedInBtr) return '';
      if (excludeId != null && Number(excludeId) === id) return '';
      const kind = (typeof isVehicleMobilityUnit === 'function' && isVehicleMobilityUnit(unit)) ? 'техника' : 'пехота';
      return `<option value="${id}"${Number(selectedId) === id ? ' selected' : ''}>${esc(unit.name)} · ${kind} (${unit.col},${unit.row})</option>`;
    }).join('');
  }
  function infantryOptions(selectedId) {
    return escortTargetOptions(selectedId, null);
  }

  function btrOptions(passenger, selectedId) {
    const list = units();
    const required = (typeof getUnitBtrRequirement === 'function') ? getUnitBtrRequirement(passenger) : 1;
    return list.map((unit, id) => {
      const isBtr = unit && (unit.type === 'btr_platoon' || /БТР/i.test(String(unit.name || '')));
      if (!isBtr || unit === passenger || unit.isDestroyed || unit.col == null || unit.hidden) return '';
      if (unit.embarkedUnit || unit.embarkedUnitId != null || (Array.isArray(unit.embarkedUnitIds) && unit.embarkedUnitIds.length)) return '';
      const seats = unit.isGroup && unit.groupSize ? unit.groupSize : 1;
      if (seats < required) return '';
      const same = unit.col === passenger.col && unit.row === passenger.row;
      return `<option value="${id}"${Number(selectedId) === id ? ' selected' : ''}>${esc(unit.name)} · ${seats} мест · (${unit.col},${unit.row})${same ? ' · на этом гексе' : ''}</option>`;
    }).join('');
  }
  // ⚡ v13.088 (пункт 3): есть ли у отряда неотработанный приказ «Сесть в БТР»
  //    (отдельный приказ или шаг серии) — тогда «Выйти из БТР» уже доступен.
  function pendingEmbarkOrder(unit) {
    const id = units().indexOf(unit);
    if (id < 0 || typeof getAllOrdersList !== 'function') return null;
    return getAllOrdersList().find(order => {
      if (!order || order.status === 'cancelled' || order.status === 'completed') return false;
      const recipients = order.type === 'company_order'
        ? (Array.isArray(order.subUnitIdsAll) ? order.subUnitIdsAll : order.subUnitIds || [])
        : [order.toUnitId];
      if (!recipients.some(x => Number(x) === Number(id))) return false;
      const type = order.type === 'company_order' ? order.orderType : order.type;
      if (type === 'embark') return true;
      return Array.isArray(order.series) &&
        order.series.some(step => step && step.type === 'embark' && step.status !== 'completed' && step.status !== 'cancelled');
    }) || null;
  }
  // ⚡ v13.089 (пункт 3): кто ещё только садится в эту машину (приказ посадки
  //    отдан, но не выполнен) — таким машинам высадка уже доступна.
  function incomingPassengersOf(carrier) {
    const id = units().indexOf(carrier);
    if (id < 0 || typeof getAllOrdersList !== 'function') return [];
    const out = [];
    getAllOrdersList().forEach(order => {
      if (!order || order.status === 'cancelled' || order.status === 'completed') return;
      const steps = Array.isArray(order.series) && order.series.length ? order.series : [order];
      steps.forEach(step => {
        if (!step || step.status === 'completed' || step.status === 'cancelled') return;
        const type = step.type === 'company_order' ? step.orderType : step.type;
        if (type !== 'embark') return;
        if (Number(step.btrUnitId) !== Number(id)) return;
        const who = Number(order.toUnitId);
        if (Number.isInteger(who) && !out.includes(who)) out.push(who);
      });
    });
    return out;
  }
  function canIssueSpecial(unit, action) {
    if (!unit) return false;
    if (action === 'pour_oil') {
      if (typeof campaignUnitHasCard !== 'function' || !campaignUnitHasCard(unit, 'Огненное поле')) return false;
      if (unit.isDestroyed || unit.embarkedInBtr || unit.col == null || unit.fireFieldOrderState) return false;
      const id = units().indexOf(unit);
      const pending = typeof getAllOrdersList === 'function' && getAllOrdersList().some(order => {
        if (!order || order.status === 'cancelled' || order.status === 'completed') return false;
        const recipients = order.type === 'company_order'
          ? (Array.isArray(order.subUnitIdsAll) ? order.subUnitIdsAll : order.subUnitIds || [])
          : [order.toUnitId];
        if (!recipients.some(value => Number(value) === id)) return false;
        const steps = order.type === 'series' && Array.isArray(order.series) ? order.series : [order];
        return steps.some(step => step && step.type === 'pour_oil' && step.status !== 'completed' && step.status !== 'cancelled');
      });
      return !pending;
    }
    // ⚡ v13.147: «Перерезать пути» — отдельный приказ только пехоте.
    if (action === 'cut_paths') {
      if (typeof unitCanExecuteOrderType === 'function') return unitCanExecuteOrderType(unit, 'cut_paths');
      return !(typeof isVehicleMobilityUnit === 'function' && isVehicleMobilityUnit(unit)) &&
        !(typeof isStaticOpUnit === 'function' && isStaticOpUnit(unit));
    }
    if (action === 'recon') return typeof reconCanReceiveMission === 'function' && reconCanReceiveMission(unit);
    if (action === 'dig_in' || action === 'prep_positions') return !(typeof isVehicleMobilityUnit === 'function' && isVehicleMobilityUnit(unit)) && !(typeof isStaticOpUnit === 'function' && isStaticOpUnit(unit));
    // ⚡ v13.137 (п.1): спешивание/посадка — велосипедисты И мотоциклы верхом:
    //    «Спешиться» — только сидящему верхом; «Сесть» — только спешенному.
    //    Обычной пехоте без такой функции опции не показываются.
    if (action === 'dismount') return (unit.mobility === 'bicycle' || unit.mobility === 'motorcycle') && !unit.dismounted;
    if (action === 'remount') return !!unit.dismounted && (unit.dismountedFromMobility === 'bicycle' || unit.dismountedFromMobility === 'motorcycle' || unit.mobility === 'bicycle' || unit.mobility === 'motorcycle');
    if (action === 'embark') return !unit.embarkedInBtr && !unit.hidden && unit.col != null &&
      !/БТР|танк|САУ|ДОТ|Бронеавтомобиль/i.test(String(unit.name || ''));
    if (action === 'disembark') {
      if (unit.embarkedInBtr || pendingEmbarkOrder(unit)) return true;
      if (!(unit.type === 'btr_platoon' || /БТР/i.test(String(unit.name || '')))) return false;
      const aboard = !!unit.embarkedUnit || !!(unit.embarkedUnitIds && unit.embarkedUnitIds.length) ||
        !!(unit.isGroup && unit.vehicleList && unit.vehicleList.some(v => v && v.embarkedUnit));
      // ⚡ v13.089 (пункт 3): десант может ещё только идти к машине — приказ
      //    «доехать и высадить» отдаётся заранее, БТР дождётся посадки.
      return aboard || incomingPassengersOf(unit).length > 0;
    }
    return true;
  }

  function selectedUnit() {
    const c = campaign();
    if (!c) return null;
    // The map's live selection wins over a cached menu id, so changing units
    // after closing/reopening the order menu never issues an order to the old unit.
    const hasSelection = !!c.selectedOpUnit;
    const selectedId = hasSelection ? units().indexOf(c.selectedOpUnit) : -1;
    const id = hasSelection ? selectedId : (state.selectedUnitId != null ? Number(state.selectedUnitId) : -1);
    return { unit: units()[id] || null, id };
  }
  function openCommandMenu() {
    if (!campaign() || !activeMap()) return;
    if (!isOnlineTurn()) { setMapMessage('⏳ Ход оппонента — карта доступна только для просмотра.', '#999'); return; }
    const picked = selectedUnit();
    if (!picked.unit || picked.id < 0) {
      state.menuOpen = false;
      renderCommandMenu();
      setMapMessage('Сначала выберите свой отряд кликом по карте, затем нажмите «Приказ».', '#e67e22');
      return;
    }
    if (picked.unit.isDestroyed || (picked.unit.hidden && !picked.unit.embarkedInBtr) || picked.unit.isInBattle) {
      setMapMessage('Этот отряд сейчас не может получать оперативные приказы.', '#e67e22');
      return;
    }
    // ⚡ v13.249 (замечания 4,7): открывая меню приказа, закрываем карточку
    //    юнита (она лежит выше меню и перекрывает его) и сворачиваем гид
    //    обучения — иначе на телефоне «Приказ» и выбор юнита недоступны.
    if (typeof closeOpUnitInfoPopup === 'function') closeOpUnitInfoPopup();
    if (typeof campaignTrainingYieldGuide === 'function') campaignTrainingYieldGuide('orders');
    state.selectedUnitId = picked.id;
    state.menuOpen = true;
    state.menuPage = 'main';
    state.draft = null;
    state.error = '';
    renderCommandMenu();
  }
  function closeCommandMenu(clearRoute) {
    state.menuOpen = false;
    state.menuPage = 'main';
    state.draft = null;
    state.mapPick = null;
    state.error = '';
    if (clearRoute) clearRoutePreview();
    renderCommandMenu();
    renderPinnedActions(); // ⚡ v13.088 (пункт 8): панель возвращается после приказа/закрытия
  }
  function clearRoutePreview() {
    if (typeof orderWaypoints !== 'undefined') orderWaypoints = [];
    if (typeof isPlanningRoute !== 'undefined') isPlanningRoute = false;
    window.uxOrderRouteUnitId = null;
    try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
  }
  function goBack() {
    if (state.mapPick) {
      state.mapPick = null;
      if (state.draft && Array.isArray(state.draft.waypoints)) state.draft.waypoints = [];
      if (state.draft && Array.isArray(state.draft.targetHexes)) state.draft.targetHexes = [];
      clearRoutePreview();
    }
    state.menuPage = 'main';
    state.draft = null;
    state.error = '';
    renderCommandMenu();
  }
  // ⚡ v13.259 (M0): подчинённые взводы штаба в радиусе рации — общий список
  //    для массового приказа (та же логика фильтра, что у классической панели
  //    subUnitsPanel: типы пехотных взводов в радиусе рации штаба).
  function companyMassIssueTargets(hqUnit) {
    if (!hqUnit || hqUnit.col === null || hqUnit.row === null) return [];
    if (!['company_hq', 'battalion_hq', 'hq'].includes(hqUnit.type)) return [];
    const radioRange = (typeof radioRangeForUnit === 'function') ? radioRangeForUnit(hqUnit) : 10;
    const PLATOON_TYPES = ['infantry_platoon', 'bicycle_platoon', 'motorcycle_platoon',
      'engineer_platoon', 'recon_platoon'];
    return units().map((u, id) => ({ u, id })).filter(({ u }) =>
      u && !u.isDestroyed && !u.hidden && u.col !== null && u.row !== null &&
      PLATOON_TYPES.includes(u.type) &&
      getOpHexDistance(hqUnit.col, hqUnit.row, u.col, u.row) <= radioRange
    ).map(({ id }) => id);
  }
  function beginDraft(category, mode) {
    const picked = selectedUnit();
    if (!picked.unit || picked.id < 0) return;
    const specialActions = ['recon', 'dig_in', 'prep_positions', 'cut_paths', 'embark', 'disembark', 'dismount', 'remount', 'pour_oil'];
    const firstSpecial = category === 'special'
      ? (specialActions.find(action => canIssueSpecial(picked.unit, action)) || 'dig_in') : '';
    state.draft = {
      category, mode: mode || '', behavior: category === 'ambush' ? 'ignore' : 'hold',
      time: '', waypoints: [], targetHex: '', targetHexes: [],
      targetEnemyId: '', targetDistance: category === 'fire_at_will' ? operationalWeaponRange(picked.unit) : 3, escortInfantryId: '', btrUnitId: '',
      shellMinutes: 10,
      fireOnMove: category === 'moving_fire',
      // ⚡ v13.259 (M0): приказ движения — всем взводам роты (галка в форме)
      companyWide: false,
      // ⚡ v13.260 (M1): автономное управление — резерв при штабе (0..2, О5)
      autoReserve: 0,
      // ⚡ v13.261 (M2): задача и РОЕ автономии (ниже — префилл из autoCommand)
      autoTask: 'defend_zone',
      autoRoe: 'hold',
      // ⚡ v13.262 (M3): поддержка (§10) — подразделение, позиция, приданное;
      //    резерв батальона (§17) — назначает игрок (autoReserveUnit).
      attachUnitId: '',
      attachPos: '',
      attachments: [],
      autoReserveUnit: '',
      specialAction: firstSpecial
    };
    // ⚡ v13.261 (M2): повторное открытие панели — текущая конфигурация штаба.
    if (category === 'autonomy' && picked.unit && picked.unit.autoCommand) {
      const acPrev = picked.unit.autoCommand;
      state.draft.autoTask = ['capture_sector', 'occupy_line'].includes(acPrev.task) ? acPrev.task : 'defend_zone';
      state.draft.autoRoe = ['hold', 'engage', 'assault', 'ignore', 'avoid'].includes(acPrev.roe) ? acPrev.roe : 'hold';
      state.draft.autoReserve = Math.max(0, Math.min(2, Number(acPrev.reserve) || 0));
      // M3: приданная поддержка и резерв батальона — из текущей конфигурации.
      state.draft.attachments = [];
      const prevPos = acPrev.attachmentPositions || {};
      (Array.isArray(acPrev.attachments) ? acPrev.attachments : []).forEach(aid => {
        state.draft.attachments.push({ unitId: Number(aid), pos: prevPos[String(aid)] || '' });
      });
      state.draft.attachUnitId = '';
      state.draft.attachPos = '';
      state.draft.autoReserveUnit = (acPrev.reserveUnitId != null && Number.isInteger(Number(acPrev.reserveUnitId)))
        ? String(Number(acPrev.reserveUnitId)) : '';
      if (Array.isArray(acPrev.hexes) && acPrev.hexes.length) {
        state.draft.targetHexes = acPrev.hexes.map(k => {
          const parts = String(k).split(',').map(Number);
          return Number.isFinite(parts[0]) && Number.isFinite(parts[1]) ? { col: parts[0], row: parts[1] } : null;
        }).filter(Boolean);
      }
    }
    state.menuPage = 'details';
    state.error = '';
    renderCommandMenu();
  }

  // ⚡ v13.147: напоминание о перерезанных путях в меню приказов.
  function cutPathsMenuNote(unit) {
    const keys = Array.isArray(unit && unit.cutPathHexes) ? unit.cutPathHexes.filter(Boolean) : [];
    if (!keys.length) return '';
    return `<div class="op-cmd-note">✂️ Взвод перерезал пути: <b>${esc(keys.join(' / '))}</b>. ` +
      `Внутри этих гексов он может ходить, окапываться, расчищать местность и вести разведку — перерезание сохраняется. ` +
      `Любой приказ за их пределами (или отступление/уничтожение) перерезание прекращает. ` +
      `Враг, вошедший на подконтрольный гекс, вступает в бой прямо в нём.</div>`;
  }

  function renderMain(unit, id) {
    const passenger = !!unit.embarkedInBtr;
    const artillery = !passenger && unit && (unit.type === 'battalion_hq' || unit.type === 'hq') &&
      typeof canIssueArtilleryStrike === 'function' && canIssueArtilleryStrike();
    const artilleryReserved = campaign() && typeof getAllOrdersList === 'function' ? getAllOrdersList().reduce((sum, order) => {
      if (!order || order.type !== 'artillery_strike' || !['active','queued','pending','delivering'].includes(order.status) || !Number.isFinite(Number(order.artilleryDurationMin))) return sum;
      const duration = Number(order.artilleryDurationMin) || 20;
      return sum + Math.max(0, (Number(order.artilleryUnitsReserved) || Math.floor((duration - 10) / 10)) - (Number(order.artilleryUnitsFired) || 0));
    }, 0) : 0;
    const artilleryLeft = campaign() ? 4 - (Number(campaign().artilleryStrikesUsed) || 0) - artilleryReserved : 0;
    const carried = passenger ? null : passengerOf(unit);
    return `<div class="op-cmd-head"><div><div class="op-cmd-title">${esc(unit.name)}</div>` +
      `<div class="op-cmd-subtitle">${passenger ? 'Десант в БТР · выберите приказ' : 'Выберите тип приказа'}</div></div><button type="button" class="op-cmd-close" data-cmd="close" aria-label="Закрыть">×</button></div>` +
      `<div class="op-cmd-buttons">` +
      `<button type="button" data-cmd="category" data-category="move">🚶 Движение</button>` +
      `<button type="button" data-cmd="category" data-category="fire">🎯 Обстрел${passenger ? ' (после высадки)' : ''}</button>` +
      `<button type="button" data-cmd="category" data-category="special">⚙️ Специальное</button>` +
      // ⚡ v13.260 (M1): только у штаба роты — панель автономного управления.
      ((unit.type === 'company_hq' || unit.type === 'battalion_hq') ? `<button type="button" data-cmd="category" data-category="autonomy">🤖 Автономия</button>` : '') +
      (artillery ? `<button type="button" class="op-cmd-wide" data-cmd="artillery">💣 Арт. обстрел · осталось ${Math.max(0, artilleryLeft)}</button>` : '') +
      (carried ? `<button type="button" class="op-cmd-wide" data-cmd="select-passenger" data-id="${carried.id}">👥 Приказы десанту: ${esc(carried.unit.name)}</button>` : '') +
      `</div>${cutPathsMenuNote(unit)}<div class="op-cmd-note">${passenger
        ? 'Отряд в БТР: приказ сохранится и будет ждать отдельной высадки. Приказ высадки отдайте БТР; десант начнёт действовать со следующего оперативного хода после неё. Стрельба с борта недоступна.'
        : 'Время по умолчанию — текущее время операции. Приказ поступит по штатной связи штаба батальона.'}</div>`;
  }
  function renderDetails(unit, draft) {
    const head = `<div class="op-cmd-head"><div><div class="op-cmd-title">${esc(unit.name)}</div>` +
      `<div class="op-cmd-subtitle">${draft.category === 'move' ? 'Движение' : draft.category === 'autonomy' ? 'Автономное управление' : ['specific','hex_fire','fire_at_will','armor_priority','sector_fire','ambush','artillery','moving_fire'].includes(draft.category) ? 'Обстрел' : 'Специальное действие'}</div></div>` +
      `<button type="button" data-cmd="close" aria-label="Закрыть">×</button></div>`;
    const back = `<button type="button" data-cmd="back" class="op-cmd-back">← Назад к типам приказа</button>`;
    let body = '';

    if (draft.category === 'move') {
      // ⚡ v13.088 (пункт 4): «Сопровождение» — любому отряду, за любым отрядом.
      body += `<label class="op-cmd-field">Способ движения<select data-draft-field="moveMode">` +
        `<option value="simple"${draft.mode === 'simple' ? ' selected' : ''}>Простое</option>` +
        `<option value="stealth"${draft.mode === 'stealth' ? ' selected' : ''}>Скрытное</option>` +
        `<option value="escort"${draft.mode === 'escort' ? ' selected' : ''}>Сопровождение</option></select></label>`;
      // ⚡ v13.259 (M0): штаб может отдать приказ движения ВСЕМ подчинённым
      //    взводам сразу (через существующий company_order, по 3 взвода на
      //    посыльного) — вместо N отдельных приказов. Штаб при этом не двигается.
      if (draft.mode !== 'escort' && ['company_hq', 'battalion_hq', 'hq'].includes(unit.type)) {
        const massIds = companyMassIssueTargets(unit);
        body += `<label class="op-cmd-field" style="cursor:pointer;"><input type="checkbox" data-draft-field="companyWide"${draft.companyWide && massIds.length ? ' checked' : ''}> 📋 Всем взводам роты — ${massIds.length} в радиусе рации</label>`;
        if (!massIds.length) body += `<div class="op-cmd-note">Подчинённых взводов рядом нет — приказ получит только штаб.</div>`;
        else if (draft.companyWide) body += `<div class="op-cmd-note">Приказ получат ${massIds.length} взвод(ов); штаб останется на месте.</div>`;
      }
      if (draft.mode === 'escort') {
        body += `<label class="op-cmd-field">Кого сопровождать<select data-draft-field="escortInfantryId"><option value="">Выберите отряд</option>${escortTargetOptions(draft.escortInfantryId, units().indexOf(unit))}</select></label>` +
          `<div class="op-cmd-note">Отряд идёт вместе с выбранным и повторяет все его приказы (движение, обстрел, специальные действия).</div>`;
      }
      // ⚡ v13.259: подприказ — только для движения; у «Сопровождения» его нет
      const holdOpts = (draft.behavior === 'hold') ? (
        `<div class="op-cmd-field" style="display:flex; flex-direction:column; gap:3px; padding:4px; border:1px solid #444; border-radius:4px;">` +
        `<label style="cursor:pointer;"><input type="checkbox" data-draft-field="holdDigIn"${draft.holdDigIn ? ' checked' : ''}> 🕳️ Окопаться по прибытии</label>` +
        `<label style="cursor:pointer;"><input type="checkbox" data-draft-field="holdPrep"${draft.holdPrep ? ' checked' : ''}> 🪓 Расчистка местности</label>` +
        `<span style="opacity:.75; font-size:.78em;">Без галочек — по прибытии огонь по готовности.</span></div>`) : '';
      body += (draft.mode === 'escort' ? '' : contactField(draft.behavior) + holdOpts) + timeField(draft.time) +
        `<div class="op-cmd-note">Маршрут: ${esc(routeLabel(draft.waypoints))}</div>` +
        pointPicker('Выбрать маршрут на карте', 'route') +
        `<button type="button" class="op-cmd-wide" data-cmd="clear-route">Очистить маршрут</button>`;
      if (state.mapPick === 'route') body += mapPickHint();
    } else if (draft.category === 'hex_fire') {
      body += `<div class="op-cmd-note">Целевой гекс: <b>${esc(draft.targetHex || 'не выбран')}</b>. Все вражеские подразделения в выбранном гексе попадут под один обстрел.</div>` +
        pointPicker('Выбрать гекс обстрела', 'target') +
        `<label class="op-cmd-field">Длительность обстрела<select data-draft-field="shellMinutes">${[10, 20, 30, 60].map(m => `<option value="${m}"${Number(draft.shellMinutes) === m ? ' selected' : ''}>${m} мин${m === 10 ? ' (один залп)' : ` (${m / 10} залп${m / 10 < 5 ? 'а' : 'ов'})`}</option>`).join('')}</select></label>` +
        `<div class="op-cmd-note">Один залп — каждые 10 минут (одна фаза). Окопы на гексе снижают урон залпов.</div>` +
        timeField(draft.time);
      if (state.mapPick === 'target') body += mapPickHint();
    } else if (draft.category === 'specific') {
      body += `<label class="op-cmd-field">Конкретная цель<select data-draft-field="targetEnemyId"><option value="">Выберите обнаруженного врага</option>${enemyOptions(draft.targetEnemyId)}</select></label>` +
        `<div class="op-cmd-note">Отряд будет следить за выбранной целью и обстреляет её, когда она окажется в дальности оружия.</div>` +
        timeField(draft.time);
    } else if (draft.category === 'fire_at_will' || draft.category === 'armor_priority') {
      const maxFireDistance = draft.category === 'fire_at_will' ? operationalWeaponRange(unit) : 5;
      body += `<label class="op-cmd-field">Дальность огня<select data-draft-field="targetDistance">` +
        Array.from({ length: Math.max(1, maxFireDistance) }, (_, i) => i + 1).map(n => `<option value="${n}"${Number(draft.targetDistance) === n ? ' selected' : ''}>${n} гекс${n === 1 ? '' : n < 5 ? 'а' : 'ов'}</option>`).join('') +
        `</select></label><div class="op-cmd-note">${draft.category === 'armor_priority' ? 'ПТО автоматически выбирает ближайшую бронетехнику; если цели нет, приказ ждёт её появления.' : 'Приказ остаётся активным и открывает огонь по обнаруженному противнику.'}</div>` +
        timeField(draft.time);
    } else if (draft.category === 'sector_fire') {
      body += `<div class="op-cmd-note">Контролируемые гексы: ${esc(routeLabel(draft.targetHexes))}</div>` +
        pointPicker('Добавить гекс для контроля', 'sector') +
        `<label class="op-cmd-field">Дальность огня<select data-draft-field="targetDistance">` +
        [1, 2, 3, 4, 5].map(n => `<option value="${n}"${Number(draft.targetDistance) === n ? ' selected' : ''}>${n} гекс.</option>`).join('') + `</select></label>` +
        timeField(draft.time);
      if (state.mapPick === 'sector') body += mapPickHint();
    } else if (draft.category === 'moving_fire') {
      // ⚡ v13.143 (п.2): огонь на ходу — разрешение стрелять после движения
      body += `<div class="op-cmd-note">Машина едет своим маршрутом (отдельный приказ «Движение») и после каждого перехода открывает огонь по <b>обнаруженным</b> целям в радиусе <b>3 гексов</b>. Точность снижена (×0.35). Приказ действует один оперативный ход.</div>` +
        `<div class="op-cmd-note">Приоритетная цель (необязательно): <b>${esc(draft.targetHex || 'нет — ближайший обнаруженный враг')}</b></div>` +
        pointPicker('Выбрать приоритетный гекс', 'target') +
        timeField(draft.time);
      if (state.mapPick === 'target') body += mapPickHint();
    } else if (draft.category === 'ambush') {
      body += `<div class="op-cmd-note">Засада даёт бонус скрытности и не раскрывается обычной разведкой; при контакте — «Игнорировать».</div>` +
        `<div class="op-cmd-note">Гекс засады: ${esc(draft.targetHex || 'не выбран')}</div>` +
        pointPicker('Выбрать гекс засады', 'ambush') + timeField(draft.time);
      if (state.mapPick === 'ambush') body += mapPickHint();
    } else if (draft.category === 'special') {
      const actions = [
        ['dig_in', '🕳️ Окопаться'], ['recon', '🔍 Разведка'], ['prep_positions', '🪓 Расчистка местности'],
        // ⚡ v13.147: приказ «Перерезать пути» — 3 смежных гекса, взвод в середине
        ['cut_paths', '✂️ Перерезать пути'],
        ['embark', '🚌 Сесть в БТР'],
        // ⚡ v13.089 (пункт 3): машине — «высадить десант», десанту — «выйти из БТР»
        ['disembark', (isBtrUnit(unit) && !unit.embarkedInBtr) ? '🚌 Высадить десант' : '🚶 Выйти из БТР'],
        ['dismount', '🚲 Спешиться'], ['remount', '🚴 Сесть на велосипеды'], ['pour_oil', '🛢️ Разлить нефть']
      ];
      // ⚡ v13.136 (п.2): «Спешиться»/«Сесть на велосипеды» показываются ТОЛЬКО
      //    подразделениям, которые можно спешить (велосипедисты и т.п.);
      //    остальным юнитам опции не показываются вообще.
      const visibleActions = actions.filter(([value]) =>
        ((value !== 'dismount' && value !== 'remount') || canIssueSpecial(unit, value)) &&
        (value !== 'recon' || canIssueSpecial(unit, value)));
      if (visibleActions.length && visibleActions.every(([value]) => value !== draft.specialAction)) {
        draft.specialAction = visibleActions[0][0];
      }
      body += `<label class="op-cmd-field">Действие<select data-draft-field="specialAction">` +
        visibleActions.map(([value, label]) => `<option value="${value}"${draft.specialAction === value ? ' selected' : ''}${canIssueSpecial(unit, value) ? '' : ' disabled'}>${label}</option>`).join('') + `</select></label>`;
      if (unit.embarkedInBtr && draft.specialAction !== 'disembark') {
        body += `<div class="op-cmd-note">Отряд в БТР. Действие ждёт отдельной высадки: оно не высаживает десант автоматически и начнёт выполняться со следующего оперативного хода после высадки.</div>`;
      }
      if (draft.specialAction === 'recon') body += '<div class="op-cmd-note">Обычный марш с остановками для разведки. Выберите по порядку точки наблюдения; после каждой остановки взвод продолжит путь, затем выполнит следующие приказы.</div>' +
        `<div class="op-cmd-note">Точки: ${esc(routeLabel(draft.waypoints))}</div>` + pointPicker('Выбрать точки наблюдения на маршруте', 'route');
      if (['dig_in', 'prep_positions'].includes(draft.specialAction)) {
        const hexKey = draft.targetHex || unitHexKey(unit);
        body += `<div class="op-cmd-note">Гекс выполнения: <b>${esc(hexKey || 'не выбран')}</b>${draft.targetHex ? '' : ' (по умолчанию — текущий гекс)'}. Отряд подойдёт к нему и выполнит действие.</div>` +
          pointPicker('Выбрать гекс на карте', 'special');
      }
      // ⚡ v13.254 (доп. замечание): приказ «Спешиться» — игрок выбирает гекс
      //    спешивания на маршруте; отряд подходит к нему и спешивается там.
      if (draft.specialAction === 'dismount') {
        const hexKey = draft.targetHex || unitHexKey(unit);
        body += `<div class="op-cmd-note">Гекс спешивания: <b>${esc(hexKey || 'не выбран')}</b>${draft.targetHex ? '' : ' (по умолчанию — текущий гекс)'}. Отряд подойдет к нему по маршруту и спешится там.</div>` +
          pointPicker('Выбрать гекс спешивания', 'special');
        if (state.mapPick === 'special') body += mapPickHint();
      }
      if (draft.specialAction === 'embark') {
        body += `<label class="op-cmd-field">БТР для посадки<select data-draft-field="btrUnitId"><option value="">Выберите БТР</option>${btrOptions(unit, draft.btrUnitId)}</select></label>` +
          `<div class="op-cmd-note">Отряд подойдёт к выбранной машине и сядет в неё, даже если она стоит на другом гексе.</div>`;
      }
      if (draft.specialAction === 'disembark') {
        // ⚡ v13.088/089 (пункт 3): гекс высадки выбирается на карте, приказ уходит БТР
        const hexKey = draft.targetHex || unitHexKey(unit);
        body += `<div class="op-cmd-note">Гекс высадки: <b>${esc(hexKey || 'не выбран')}</b>${draft.targetHex ? '' : ' (по умолчанию — гекс машины)'}. ` +
          `Если этого гекса нет в маршруте БТР, маршрут дополняется им: машина в любом случае доедет до точки высадки.</div>` +
          pointPicker('Выбрать гекс высадки', 'special');
        body += `<div class="op-cmd-note">Приказ получит БТР: доедет до гекса, выпустит отряд и продолжит свои приказы. ` +
          `Высаженный отряд дальше выполняет свою серию приказов.</div>`;
        if (state.mapPick === 'special') body += mapPickHint();
      }
      if (draft.specialAction === 'cut_paths') {
        // ⚡ v13.147: три смежных гекса цепочкой; взвод встаёт на средний.
        const chosen = opDraftCutHexKeys(draft);
        body += `<div class=\"op-cmd-note\">Выберите <b>3 смежных гекса</b> подряд (крайний → средний → крайний). ` +
          `Взвод выдвинется на <b>средний</b> гекс, а все три станут контролируемыми противником: пройти через них нельзя. ` +
          `Замкнутое кольцо из таких гексов вокруг врага = окружение.</div>` +
          `<div class=\"op-cmd-note\">Выбрано: <b>${chosen.length} из 3</b>${chosen.length ? ' · ' + esc(chosen.join(' → ')) : ''}` +
          `${chosen.length === 3 ? ` · взвод встанет на (${esc(chosen[1])})` : ''}</div>` +
          pointPicker(chosen.length ? 'Уточнить гексы на карте' : 'Выбрать 3 гекса на карте', 'cutpaths') +
          (chosen.length ? `<button type=\"button\" class=\"op-cmd-wide\" data-cmd=\"clear-cut-paths\">Очистить выбор</button>` : '');
        if (state.mapPick === 'cutpaths') body += mapPickHint();
      }
      if (draft.specialAction === 'pour_oil') {
        body += `<div class="op-cmd-note">После выполнения приказа откройте редактор местности и отметьте любые три клетки тактической карты. До срабатывания метки видны только вашему игроку; противник может свободно пройти по ним.</div>`;
      }
      body += timeField(draft.time);
    } else if (draft.category === 'artillery') {
      body += `<div class="op-cmd-note">Пристрелка: 10 снарядов, 5% попадания, 1d12 урона. Полный интервал: 20 снарядов, 25% (в окопах 15%); корректировщик — 40% +5 п.п. за каждый дополнительный пехотный взвод на гексе. Каждый полный интервал расходует 1 из 4 единиц; минимум 20 минут.</div>` +
        `<div class="op-cmd-note">Целевой гекс: ${esc(draft.targetHex || 'не выбран')}</div>` +
        pointPicker('Выбрать гекс обстрела', 'target') +
        `<label class="op-cmd-field">Длительность<select data-draft-field="duration">${[20,30,40,50].map(m => `<option value="${m}"${Number(draft.duration) === m ? ' selected' : ''}>${m} минут · ${m / 10 - 1} ед.</option>`).join('')}</select></label>` + timeField(draft.time);
      if (state.mapPick === 'target') body += mapPickHint();
    }

    // ⚡ v13.260 (M1, ТЗ §11): панель автономного управления штаба роты.
    //    Зона — существующий мульти-гексовый выбор mapPick:'sector'.
    if (draft.category === 'autonomy') {
      const hqId = units().indexOf(unit);
      const status = (hqId >= 0 && typeof autoCommandStatusLine === 'function') ? autoCommandStatusLine(hqId) : null;
      if (status) body += `<div class="op-cmd-note">${esc(status)}</div>`;
      // ⚡ v13.261 (M2, §11): задача — карточки; v13.263 (M4): «Занять линию» (§6.3).
      const autoTasks = [
        ['defend_zone', '🛡️', 'Закрепиться в зоне', 'занять гексы зоны и окопаться'],
        ['capture_sector', '⚔️', 'Захватить сектор', 'взять назначенные гексы; контакт — по РОЕ'],
        ['occupy_line', '📏', 'Занять линию', 'встать по порядку гексов игрока — линия фронта']
      ];
      body += `<div class="op-cmd-field">Задача` +
        `<div style="display:flex; flex-direction:column; gap:3px; margin-top:3px;">` +
        autoTasks.map(t => {
          const active = (draft.autoTask || 'defend_zone') === t[0];
          return `<button type="button" data-cmd="autotask" data-autotask="${t[0]}" ` +
            `style="text-align:left; width:100%; background:${active ? '#3d3420' : '#2f2f2f'}; ` +
            `border:1px solid ${active ? '#f1c40f' : '#555'}; color:${active ? '#ffe9a8' : '#ddd'}; ` +
            `border-radius:4px; padding:4px 7px; font-size:.8rem; cursor:pointer;">` +
            `${t[1]} <b>${t[2]}</b> <span style="opacity:.75;">— ${t[3]}</span></button>`;
        }).join('') +
        `</div><select data-draft-field="autoTask" style="display:none;">` +
        autoTasks.map(t => `<option value="${t[0]}"${(draft.autoTask || 'defend_zone') === t[0] ? ' selected' : ''}>${t[2]}</option>`).join('') +
        `</select></div>`;
      const isCapture = (draft.autoTask || 'defend_zone') === 'capture_sector';
      body += `<div class="op-cmd-note">${isCapture
        ? '<b>⚔️ Захват сектора:</b> штаб ведёт взводы к гексам сектора по РОЕ; когда все гексы заняты своими — «Сектор захвачен» и автопереключение в закрепление на тех же гексах (окопы бесплатны).'
        : '<b>🛡️ Закрепиться в зоне:</b> штаб отдаёт подчинённым взводам приказ движения к гексам зоны; по прибытию — авто-окопы.'} Ручные приказы взводам имеют приоритет — менеджер их не трогает.</div>`;
      // ⚡ v13.261 (M2, §11): РОЕ — те же 5 карточек-контрактов, что «При встрече с врагом».
      body += contactField(draft.autoRoe, {
        cmd: 'autoroe', attr: 'data-autoroe', field: 'autoroe',
        label: isCapture ? 'РОЕ: подход к сектору и контакт' : 'РОЕ: контакт по дороге к зоне'
      });
      body += `<div class="op-cmd-note">Гексы ${isCapture ? 'сектора' : 'зоны'}: ${esc(routeLabel(draft.targetHexes))}</div>` +
        pointPicker(isCapture ? 'Добавить гекс сектора' : 'Добавить гекс зоны', 'sector') +
        `<button type="button" class="op-cmd-wide" data-cmd="clear-route">Очистить ${isCapture ? 'сектор' : 'зону'}</button>`;
      if (state.mapPick === 'sector') body += mapPickHint();
      if (unit.type === 'battalion_hq') {
        // M3 (§17): резерв батальона назначает ИГРОК (reserveUnitId), бот не выбирает.
        const memberOpts = (typeof autoCommandSubordinates === 'function') ? autoCommandSubordinates(hqId) : [];
        body += `<label class="op-cmd-field">Резерв (назначает игрок)<select data-draft-field="autoReserveUnit">` +
          `<option value="">— без резерва —</option>` +
          memberOpts.map(id => {
            const mu = units()[id];
            return `<option value="${id}"${String(draft.autoReserveUnit || '') === String(id) ? ' selected' : ''}>${esc((mu && mu.name) || ('#' + id))}</option>`;
          }).join('') +
          `</select></label>`;
        body += `<div class="op-cmd-note">Резерв батальона остаётся при штабе без приказа; остальные взводы рот занимают ближайшие гексы ${isCapture ? 'сектора' : 'зоны'}.</div>`;
      } else {
        body += `<label class="op-cmd-field">Резерв при штабе<select data-draft-field="autoReserve">` +
          [0, 1, 2].map(n => `<option value="${n}"${Number(draft.autoReserve || 0) === n ? ' selected' : ''}>${n} взвод(ов)</option>`).join('') +
          `</select></label>`;
        body += `<div class="op-cmd-note">Резерв остаётся при штабе без приказа; остальные занимают ближайшие гексы ${isCapture ? 'сектора' : 'зоны'}.</div>`;
      }
      // M3 (§10): поддержка — придать подразделение и назначить позицию
      // (map-pick один раз при прикреплении; автопохода у поддержки нет).
      const supportOpts = units().map((u, i) => ({ u, i }))
        .filter(o => typeof autoCommandSupportCandidate === 'function' && autoCommandSupportCandidate(o.u));
      const attList = Array.isArray(draft.attachments) ? draft.attachments : [];
      if (supportOpts.length || attList.length) {
        body += `<div class="op-cmd-field">Придать поддержку<select data-draft-field="attachUnitId">` +
          `<option value="">— выберите подразделение —</option>` +
          supportOpts.map(o => `<option value="${o.i}"${String(draft.attachUnitId || '') === String(o.i) ? ' selected' : ''}>${esc((o.u && o.u.name) || ('#' + o.i))}</option>`).join('') +
          `</select></div>`;
        body += pointPicker('Назначить позицию поддержки (один раз при прикреплении)', 'attach');
        if (draft.attachPos) body += `<div class="op-cmd-note">📍 Позиция: (${esc(draft.attachPos)})</div>`;
        if (state.mapPick === 'attach') body += mapPickHint();
        body += `<button type="button" class="op-cmd-wide" data-cmd="attach-confirm">➕ Придать на позицию</button>`;
        if (attList.length) {
          body += `<div class="op-cmd-note">В поддержке: ` + attList.map((a, i2) => {
            const au = units()[a.unitId];
            return `${esc((au && au.name) || ('#' + a.unitId))}${a.pos ? ` → (${esc(a.pos)})` : ''} ` +
              `<button type="button" data-cmd="attach-remove" data-attach-idx="${i2}" ` +
              `style="background:#4a2f2f; border:1px solid #c0392b; color:#ffb3ab; border-radius:4px; cursor:pointer;">✖</button>`;
          }).join(' · ') + `</div>`;
        } else {
          body += `<div class="op-cmd-note">Поддержка получает позицию при прикреплении: prep/окопы на позиции и огонь по врагу в зоне штаба; автопохода нет (§10).</div>`;
        }
      }
      // M4 (О4): краткая справка по автономному управлению — прямо в панели.
      body += `<div class="op-cmd-note">ℹ️ <b>Справка:</b> автономия — конфигурация штаба, не приказ: план выдаётся в начале каждого хода. Ручные приказы взводам имеют приоритет — менеджер их не трогает; ✋ в карточке взвода — «под моим управлением». Стопы: обход → терпение (без общего отхода — решение за игроком). «✋ Снять автономию» отменяет все авто-приказы.</div>`;
      // ⚡ v13.261 (M2, §11): кнопка «Снять автономию» — только когда включена.
      if (unit.autoCommand && unit.autoCommand.enabled) {
        body += `<button type="button" class="op-cmd-wide" data-cmd="autonomy-disable" ` +
          `style="background:#4a2f2f; border:1px solid #c0392b; color:#ffb3ab; margin-top:6px;">✋ Снять автономию</button>` +
          `<div class="op-cmd-note">Все авто-приказы отменятся, взводы переходят под ручное управление.</div>`;
      }
    }

    const arrivalPreview = renderDraftConsequences(unit, draft);
    const submitText = draft.category === 'move' ? '✅ Отдать приказ' :
      draft.category === 'autonomy' ? '🤖 Включить автономию' :
      draft.category === 'artillery' ? '💣 Назначить обстрел' : '✅ Отдать приказ';
    return head + back + `<div class="op-cmd-form">${body}</div>` + arrivalPreview +
      (state.error ? `<div class="op-cmd-error">${esc(state.error)}</div>` : '') +
      `<div class="op-cmd-buttons"><button type="button" class="op-cmd-wide" data-cmd="submit">${submitText}</button></div>`;
  }

  function renderDraftConsequences(unit, draft) {
    // ⚡ v13.260 (M1): автономия — не приказ, а конфигурация штаба; превью не нужно.
    if (draft.category === 'autonomy') return '';
    // Preview uses the same parser as submission, but never issues an order.
    try {
      const isArtillery = draft.category === 'artillery';
      let parsed;
      if (isArtillery) {
        if (!draft.targetHex) throw new Error('Выберите гекс артиллерийского обстрела.');
        const hasTime = String(draft.time || '').trim() !== '';
        const time = hasTime ? parseMinuteInput(draft.time) : null;
        if (hasTime && time == null) throw new Error('Укажите корректное время с шагом 10 минут (ЧЧ:ММ).');
        parsed = { type: 'artillery', options: { targetHex: draft.targetHex, startTimeMin: time } };
      } else parsed = parseDraftOptions(draft, unit);
      const options = { ...parsed.options, waypoints: (parsed.options.waypoints || []).map(p => ({ ...p })) };
      if (!options.waypoints.length && options.targetHex && ['attack', 'retreat', 'dig_in', 'prep_positions', 'disembark', 'ambush', 'cut_paths'].includes(parsed.type)) {
        const [col, row] = options.targetHex.split(',').map(Number); options.waypoints = [{ col, row }];
      }
      const lines = typeof operationalOrderConsequenceLines === 'function' ? operationalOrderConsequenceLines(unit, parsed.type, options) : [];
      if (isArtillery) {
        const cost = (Number(draft.duration) || 20) / 10 - 1;
        lines.unshift(`Длительность: ${Number(draft.duration) || 20} мин. · расход ${cost} из 4 единиц поддержки (уже использовано ${Number(campaign().artilleryStrikesUsed) || 0}).`);
        if (cost + (Number(campaign().artilleryStrikesUsed) || 0) > 4) lines.unshift('Недостаточно единиц артиллерийской поддержки для выбранной длительности.');
      }
      let eta = '';
      if (!isArtillery && options.waypoints.length && typeof previewOperationalArrival === 'function') {
        const estimate = previewOperationalArrival(unit, options, typeof getCommandingHQUnit === 'function' ? getCommandingHQUnit() : units()[findBattalionHq()]);
        eta = `<p class="op-arrival-preview">${esc(estimate.message)}</p>`;
      }
      return `<section class="order-consequence-preview" aria-label="Последствия приказа"><b>Перед отправкой: ${esc(unit.name)}</b>` +
        `<ul>${lines.map(line => `<li>${esc(line)}</li>`).join('')}</ul>${eta}</section>`;
    } catch (error) {
      return `<section class="order-consequence-preview" aria-label="Последствия приказа"><b>Приказ ещё не готов</b><p>${esc(error.message)}</p></section>`;
    }
  }

  function renderCommandMenu() {
    const host = document.getElementById('opCommandMenu');
    if (!host) return;
    if (!state.menuOpen || !activeMap()) { host.style.display = 'none'; host.innerHTML = ''; renderPickBar(); return; }
    const picked = selectedUnit();
    const unit = state.draft && state.draft.category === 'artillery' ?
      (units()[findBattalionHq()] || picked.unit) : picked.unit;
    if (!unit) { host.style.display = 'none'; renderPickBar(); return; }
    // ⚡ v13.087: пока выбирается маршрут или гекс, меню не перекрывает карту
    if (state.mapPick) { host.style.display = 'none'; renderPickBar(); return; }
    host.innerHTML = state.menuPage === 'main' ? renderMain(unit, picked.id) : renderDetails(unit, state.draft || {});
    host.style.display = 'block';
    // ⚡ v13.088 (пункт 8): убираем закреплённую панель на время выбора приказа
    const quick = document.getElementById('opQuickActions');
    if (quick) { quick.classList.add('op-quick-menu-open'); quick.style.display = 'none'; }
    positionUnitActions();
    renderPickBar();
  }
  function unitAnchor() {
    const picked = selectedUnit();
    let unit = picked && picked.unit;
    if (unit && unit.embarkedInBtr) unit = carrierOf(unit) || unit;
    const canvas = document.getElementById('opMapCanvas');
    const viewport = document.getElementById('opMapContainer');
    if (!unit || !canvas || !viewport || unit.col == null || unit.row == null || unit.isDestroyed) return null;
    const zoom = campaign().opZoomLevel || 1;
    const size = (typeof OP_HEX_SIZE === 'number' ? OP_HEX_SIZE : 40) * zoom;
    let x = unit.col * Math.sqrt(3) * size + (unit.row % 2) * Math.sqrt(3) * size / 2 + Math.sqrt(3) * size / 2;
    let y = unit.row * 1.5 * size + size;
    const center = unitIconCenter(unit);
    x = center.x; y = center.y;
    const rect = canvas.getBoundingClientRect();
    const scale = (typeof canvasBackingScale === 'function') ? canvasBackingScale(canvas) : 1;
    const px = rect.left + x * rect.width / (canvas.width / scale);
    const py = rect.top + y * rect.height / (canvas.height / scale);
    const map = viewport.getBoundingClientRect();
    if (px < map.left || px > map.right || py < map.top || py > map.bottom) return null;
    return { x: px, y: py, radius: 22 * zoom * rect.width / (canvas.width / scale) };
  }
  function positionUnitActions() {
    const bar = document.getElementById('opQuickActions');
    const menu = document.getElementById('opCommandMenu');
    if (!bar || !activeMap()) return;
    const anchor = getStage() === 'orders' ? unitAnchor() : null;
    bar.classList.toggle('op-unit-anchored', !!anchor);
    const order = bar.querySelector('[data-quick-action="order"]');
    if (order) order.style.display = anchor && isOnlineTurn() ? '' : 'none';
    if (!anchor) {
      const dh = dockHeight();
      bar.style.left = '50%'; bar.style.top = 'auto'; bar.style.bottom = dh ? `${dh + 8}px` : 'max(8px, env(safe-area-inset-bottom))';
      bar.style.transform = 'translateX(-50%)';
      if (menu) menu.style.display = state.menuOpen && !state.mapPick && document.body.classList.contains('player-ui') ? 'block' : 'none';
      return;
    }
    const width = Math.min(bar.offsetWidth || 290, window.innerWidth - 16);
    const left = Math.max(8, Math.min(window.innerWidth - width - 8, anchor.x - width / 2));
    const barHeight = bar.offsetHeight || 45;
    const above = anchor.y - anchor.radius - barHeight - 8;
    const top = above >= 8 ? above : Math.min(window.innerHeight - barHeight - 8, anchor.y + anchor.radius + 8);
    bar.style.left = `${left}px`; bar.style.top = `${top}px`; bar.style.bottom = 'auto';
    bar.style.transform = 'none';
    if (menu && state.menuOpen && !state.mapPick) {
      menu.style.display = 'block';
      const menuWidth = Math.min(menu.offsetWidth || 330, window.innerWidth - 16);
      menu.style.left = `${Math.max(8, Math.min(window.innerWidth - menuWidth - 8, anchor.x - menuWidth / 2))}px`;
      const aboveSpace = Math.max(0, top - 14);
      const belowSpace = Math.max(0, window.innerHeight - top - barHeight - 14);
      const placeAbove = aboveSpace >= Math.min(menu.scrollHeight || 220, 180) || aboveSpace >= belowSpace;
      menu.style.maxHeight = `${Math.max(80, Math.min(560, placeAbove ? aboveSpace : belowSpace))}px`;
      const height = menu.offsetHeight || 220;
      menu.style.top = `${placeAbove ? Math.max(8, top - height - 6) : Math.min(window.innerHeight - height - 8, top + barHeight + 6)}px`;
    }
  }
  function renderPinnedActions() {
    const bar = document.getElementById('opQuickActions');
    const c = campaign();
    if (!bar) return;
    // ⚡ v13.088 (пункт 8): пока открыто меню приказа, панель «Связь / Приказ /
    //    Снабжение» убрана — она не должна перекрывать карту. Вернётся, когда
    //    приказ отдан или меню закрыто.
    const show = !!(c && c.active && activeMap()) && !state.menuOpen;
    bar.style.display = show ? 'flex' : 'none';
    const stage = getStage();
    const sideTabs = document.getElementById('opPanelTabs');
    const commTab = sideTabs && sideTabs.querySelector('[data-op-side-tab="communication"]');
    const supplyTab = sideTabs && sideTabs.querySelector('[data-op-side-tab="supply"]');
    const hardModeOn = typeof hardMode !== 'undefined' && !!hardMode.enabled;
    if (commTab) commTab.style.display = hardModeOn && ['communications', 'orders'].includes(stage) ? '' : 'none';
    if (supplyTab) supplyTab.style.display = hardModeOn && stage === 'orders' ? '' : 'none';
    const comm = bar.querySelector('[data-quick-action="communication"]');
    const order = bar.querySelector('[data-quick-action="order"]');
    const supply = bar.querySelector('[data-quick-action="supply"]');
    if (comm) comm.style.display = ['communications', 'orders'].includes(stage) ? '' : 'none';
    if (order) order.style.display = 'none'; // shown only next to a selected map unit
    if (supply) supply.style.display = stage === 'orders' ? '' : 'none';
    // ⚡ v13.088 (пункт 6): «📦 Объединить технику» — в этой же закреплённой панели.
    //    Видимость держит updateVehiclePanel() (нужна выбранная техника).
    try { if (typeof updateVehiclePanel === 'function' && show) updateVehiclePanel(); } catch (e) {}
    const merge = bar.querySelector('[data-quick-action="merge"]');
    if (merge && !show) merge.style.display = 'none';
    if (show) positionUnitActions();
    const hasVisibleAction = (order && order.style.display !== 'none') || (merge && merge.style.display !== 'none');
    bar.style.display = show && hasVisibleAction ? 'flex' : 'none';
  }

  function setCategory(category) {
    const picked = selectedUnit();
    if (!picked.unit) return;
    if (category === 'move') beginDraft('move', 'simple');
    else if (category === 'fire') {
      state.menuPage = 'fire';
      state.draft = null;
      renderFireChoices(picked.unit);
    } else if (category === 'special') beginDraft('special', '');
    // ⚡ v13.260 (M1): панель автономного управления штаба роты (ТЗ §11).
    else if (category === 'autonomy') beginDraft('autonomy', '');
  }
  function renderFireChoices(unit) {
    const host = document.getElementById('opCommandMenu');
    if (!host) return;
    const hq = (unit.type === 'battalion_hq' || unit.type === 'hq') &&
      typeof canIssueArtilleryStrike === 'function' && canIssueArtilleryStrike();
    const hasAntiTank = typeof hasAtGunWeapons === 'function' && hasAtGunWeapons(unit);
    const canFireAtHex = (typeof isMediumArtillery === 'function' && isMediumArtillery(unit)) ||
      hasAntiTank || unit.type === 'tank_platoon' || /танк/i.test(String(unit.name || ''));
    const canMovingFire = (typeof opUnitCanReceiveMovingFireOrder === 'function')
      ? opUnitCanReceiveMovingFireOrder(unit) : (!!unit.armor || !!unit.isVehicle);
    host.innerHTML = `<div class="op-cmd-head"><div><div class="op-cmd-title">${esc(unit.name)}</div><div class="op-cmd-subtitle">Выберите вид огня</div></div><button type="button" data-cmd="close" aria-label="Закрыть">×</button></div>` +
      `<div class="op-cmd-buttons">` +
      `<button type="button" data-cmd="fire-kind" data-kind="specific">🎯 Конкретная цель</button>` +
      (canFireAtHex ? `<button type="button" data-cmd="fire-kind" data-kind="hex_fire">🎯 Обстрелять гекс</button>` : '') +
      `<button type="button" data-cmd="fire-kind" data-kind="fire_at_will">🔥 Огонь по готовности</button>` +
      `<button type="button" data-cmd="fire-kind" data-kind="armor_priority"${hasAntiTank ? '' : ' disabled title="Доступно только отрядам с ПТО"'}>🛡️ Приоритет бронетехники для ПТ</button>` +
      `<button type="button" data-cmd="fire-kind" data-kind="sector_fire">🧭 Контролировать выбранные гексы</button>` +
      // ⚡ v13.143 (п.2): «огонь на ходу» — только бронетехнике (танки, САУ, БТР, БА)
      (canMovingFire ? `<button type="button" data-cmd="fire-kind" data-kind="moving_fire">🔫 Огонь на ходу (после движения)</button>` : '') +
      `<button type="button" data-cmd="fire-kind" data-kind="ambush">🥷 Засада в гексе</button>` +
      (hq ? `<button type="button" class="op-cmd-wide" data-cmd="artillery">💣 Арт. обстрел</button>` : '') +
      `</div><button type="button" class="op-cmd-back" data-cmd="back">← Назад</button>`;
    host.style.display = 'block';
  }

  function startFireKind(kind) {
    const mapping = {
      specific: 'specific', hex_fire: 'hex_fire', fire_at_will: 'fire_at_will', armor_priority: 'armor_priority',
      sector_fire: 'sector_fire', ambush: 'ambush',
      // ⚡ v13.143 (п.2): огонь на ходу
      moving_fire: 'moving_fire'
    };
    if (!mapping[kind]) return;
    beginDraft(mapping[kind], kind);
    if (kind === 'ambush') state.draft.behavior = 'ignore';
  }
  function applyDraftField(field, value) {
    const draft = state.draft;
    if (!draft) return;
    if (field === 'moveMode') draft.mode = value;
    else if (field === 'companyWide') draft.companyWide = !!value;
    // ⚡ v13.264 (п.10): галочки приказа «Закрепиться»
    else if (field === 'holdDigIn') draft.holdDigIn = !!value;
    else if (field === 'holdPrep') draft.holdPrep = !!value;
    // ⚡ v13.260 (M1): резерв при штабе — 0..2 (О5)
    else if (field === 'autoReserve') draft.autoReserve = Math.max(0, Math.min(2, Number(value) || 0));
    // ⚡ v13.261 (M2): задача и РОЕ автономии
    else if (field === 'autoTask') draft.autoTask = ['capture_sector', 'occupy_line'].includes(value) ? value : 'defend_zone';
    else if (field === 'autoroe') draft.autoRoe = ['hold', 'engage', 'assault', 'ignore', 'avoid'].includes(value) ? value : 'hold';
    // ⚡ v13.262 (M3): поддержка (§10) и резерв батальона (§17)
    else if (field === 'attachUnitId') draft.attachUnitId = value;
    else if (field === 'autoReserveUnit') draft.autoReserveUnit = value;
    else if (field === 'targetDistance') draft.targetDistance = Math.max(1, Math.min(10, Number(value) || 3));
    else if (field === 'time') draft.time = value;
    else if (field === 'behavior') draft.behavior = value;
    else if (field === 'specialAction') { draft.specialAction = value; draft.btrUnitId = ''; draft.targetHex = ''; }
    else if (field === 'escortInfantryId') draft.escortInfantryId = value;
    else if (field === 'btrUnitId') draft.btrUnitId = value;
    else if (field === 'targetEnemyId') draft.targetEnemyId = value;
    else if (field === 'shellMinutes') draft.shellMinutes = (typeof normalizeShellMinutes === 'function') ? normalizeShellMinutes(value) : 10;
    else if (field === 'duration') draft.duration = Math.max(20, Math.min(50, Math.ceil((Number(value) || 20) / 10) * 10));
  }
  // ⚡ v13.147: «Перерезать пути» — выбранные гексы черновика в виде ключей.
  function opDraftCutHexKeys(draft) {
    if (!draft) return [];
    return (Array.isArray(draft.targetHexes) ? draft.targetHexes : []).map(entry => {
      if (entry && typeof entry === 'object') return `${Number(entry.col)},${Number(entry.row)}`;
      return String(entry || '');
    }).filter(key => /^-?\d+,-?\d+$/.test(key));
  }
  function opDraftCutSetHexes(draft, keys) {
    if (!draft) return;
    draft.targetHexes = keys.map(key => {
      const [col, row] = String(key).split(',').map(Number);
      return { col, row };
    });
    draft.cutPathHexes = draft.targetHexes.map(entry => `${entry.col},${entry.row}`);
  }
  // Цепочка должна быть смежной: новый гекс примыкает к краю цепочки
  // (крайний → средний → крайний), повторный клик по гексу убирает его.
  function opDraftCutToggleHex(draft, hex) {
    const keys = opDraftCutHexKeys(draft);
    const key = `${hex.col},${hex.row}`;
    const at = keys.indexOf(key);
    if (at >= 0) { keys.splice(at, 1); opDraftCutSetHexes(draft, keys); return { ok: true, removed: true, keys }; }
    if (keys.length >= 3) return { ok: false, reason: 'Выбрано уже три гекса — сначала снимите один из них.', keys };
    if (!keys.length) { keys.push(key); opDraftCutSetHexes(draft, keys); return { ok: true, keys }; }
    const adjacent = (a, b) => {
      const [ac, ar] = a.split(',').map(Number), [bc, br] = b.split(',').map(Number);
      return (typeof getOpHexDistance === 'function')
        ? getOpHexDistance(ac, ar, bc, br) === 1
        : (Math.abs(ac - bc) + Math.abs(ar - br) === 1);
    };
    const edge = keys.length === 1 ? [keys[0]] : [keys[0], keys[keys.length - 1]];
    if (!edge.some(item => adjacent(item, key))) {
      return { ok: false, reason: 'Гекс должен примыкать к краю цепочки (крайний → средний → крайний).', keys };
    }
    keys.push(key);
    // Средний гекс цепочки должен быть смежным к обоим крайним.
    if (keys.length === 3 && !(adjacent(keys[0], keys[1]) && adjacent(keys[1], keys[2]))) {
      return { ok: false, reason: 'Тройка не складывается в цепочку — взвод должен стоять между крайними гексами.', keys: opDraftCutHexKeys(draft) };
    }
    opDraftCutSetHexes(draft, keys);
    return { ok: true, keys };
  }

  function startMapPick(kind) {
    if (!state.draft) return;
    state.mapPick = kind;
    state.error = '';
    if (kind === 'route') {
      state.draft.waypoints = [];
      if (typeof orderWaypoints !== 'undefined') orderWaypoints = [];
      window.uxOrderRouteUnitId = state.selectedUnitId;
      if (typeof isPlanningRoute !== 'undefined') isPlanningRoute = true;
    }
    if (kind === 'sector') state.draft.targetHexes = state.draft.targetHexes || [];
    // ⚡ v13.147: приказ «Перерезать пути» — ровно 3 смежных гекса
    if (kind === 'cutpaths') {
      state.draft.targetHexes = state.draft.targetHexes || [];
      setMapMessage('✂️ Выберите 3 смежных гекса: крайний → средний → крайний.', '#f1c40f');
    }
    renderCommandMenu();
    setMapMessage(kind === 'route' ? '🗺️ Добавляйте маршрутные гексы кликами по карте.' : '🗺️ Выберите целевой гекс на карте.', '#f1c40f');
  }
  function closestMapHex(event) {
    const canvas = document.getElementById('opMapCanvas');
    if (!canvas || !campaign()) return null;
    const rect = canvas.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return null;
    const dpr = (typeof canvasBackingScale === 'function') ? canvasBackingScale(canvas) : (window.devicePixelRatio || 1);
    const scaleX = (canvas.width / dpr) / Math.max(1, rect.width);
    const scaleY = (canvas.height / dpr) / Math.max(1, rect.height);
    const x = (event.clientX - rect.left) * scaleX;
    const y = (event.clientY - rect.top) * scaleY;
    const size = (typeof OP_HEX_SIZE === 'number' ? OP_HEX_SIZE : 40) * (campaign().opZoomLevel || 1);
    let best = null, bestDistance = Infinity;
    (campaign().opCenters || []).forEach(center => {
      const distance = Math.hypot(x - center.x, y - center.y);
      if (distance < bestDistance) { bestDistance = distance; best = center; }
    });
    if (!best || bestDistance >= size) return null;
    const [col, row] = best.key.split(',').map(Number);
    if (typeof isHexInPlayableArea === 'function' && !isHexInPlayableArea(campaign().scenario, col, row)) return null;
    return { col, row };
  }
  function handleQuickMapPick(event) {
    if (!state.mapPick || !state.menuOpen) return false;
    if (!isOnlineTurn()) { setMapMessage('⏳ Ход оппонента — подождите.', '#999'); return true; }
    const hex = closestMapHex(event);
    if (!hex) { setMapMessage('Кликните по гексу внутри игровой карты.', '#e67e22'); return true; }
    const draft = state.draft;
    const key = `${hex.col},${hex.row}`;
    if (state.mapPick === 'route') {
      const points = draft.waypoints || (draft.waypoints = []);
      const last = points[points.length - 1];
      if (last && last.col === hex.col && last.row === hex.row) points.pop();
      else if (!points.some(p => p.col === hex.col && p.row === hex.row)) points.push(hex);
      if (typeof orderWaypoints !== 'undefined') orderWaypoints = points.slice();
      window.uxOrderRouteUnitId = state.selectedUnitId;
      if (typeof isPlanningRoute !== 'undefined') isPlanningRoute = true;
      setMapMessage(`📍 Маршрут: ${routeLabel(points)}`, '#f1c40f');
    } else if (state.mapPick === 'sector') {
      const hexes = draft.targetHexes || (draft.targetHexes = []);
      const at = hexes.findIndex(p => p.col === hex.col && p.row === hex.row);
      if (at >= 0) hexes.splice(at, 1); else hexes.push(hex);
      setMapMessage(`🧭 Гексов под контролем: ${hexes.length}.`, '#f1c40f');
    } else if (state.mapPick === 'attach') {
      // M3 (§10): позиция поддержки — один гекс, один раз при прикреплении.
      draft.attachPos = key;
      state.mapPick = null;
      setMapMessage(`📍 Позиция поддержки: (${key}).`, '#f1c40f');
    } else if (state.mapPick === 'cutpaths') {
      // ⚡ v13.147: три смежных гекса; взвод встанет на средний
      const result = opDraftCutToggleHex(draft, hex);
      const keys = result.keys || [];
      if (!result.ok) {
        state.error = result.reason || 'Этот гекс не подходит.';
        setMapMessage(`✂️ ${state.error}`, '#e67e22');
      } else if (keys.length === 3) {
        draft.targetHex = keys[1];
        state.mapPick = null;
        setMapMessage(`✂️ Готово: ${keys.join(' → ')}. Взвод встанет на (${keys[1]}).`, '#27ae60');
      } else {
        state.error = '';
        setMapMessage(`✂️ Выбрано гексов: ${keys.length} из 3${keys.length ? ' · ' + keys.join(' → ') : ''}.`, '#f1c40f');
      }
    } else {
      draft.targetHex = key;
      state.mapPick = null;
      setMapMessage(`🎯 Выбран гекс (${key}).`, '#f1c40f');
    }
    state.error = '';
    renderCommandMenu();
    try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
    return true;
  }

  function parseDraftOptions(draft, unit) {
    const hasManualTime = String(draft.time || '').trim() !== '';
    const startTime = hasManualTime ? parseMinuteInput(draft.time) : null;
    if (hasManualTime && startTime == null) throw new Error('Укажите корректное время с шагом 10 минут (ЧЧ:ММ).');
    const behavior = draft.category === 'ambush' ? 'ignore' : (draft.behavior || 'hold');
    const options = {
      behavior,
      waypoints: [],
      targetHex: null,
      targetHexes: [],
      targetDistance: Number(draft.targetDistance) || null,
      targetEnemyId: null,
      btrUnitId: null,
      startHex: (unit.col != null && unit.row != null) ? `${unit.col},${unit.row}` : null,
      startTimeMin: startTime,
      stealth: false,
      escortInfantryId: null,
      ignoreArmor: true,
      contactRadius: 2,
      holdFireDistance: (draft.behavior || 'hold') === 'hold' ? 1 : null,
      retreatDistance: 3,
      // ⚡ v13.264 (п.10): галочки «Закрепиться» (окопаться/расчистка)
      holdDigIn: (draft.behavior || 'hold') === 'hold' ? !!draft.holdDigIn : false,
      holdPrep: (draft.behavior || 'hold') === 'hold' ? !!draft.holdPrep : false
    };
    let type = '';

    // Приказы огня можно планировать на борту; исполнение ждёт отдельной высадки.
    if (draft.category === 'move') {
      const route = draft.waypoints || [];
      if (draft.mode === 'escort') {
        // ⚡ v13.088 (пункт 4): сопровождение доступно всем юнитам, цель — любой отряд.
        //    Маршрут не нужен: отряд сам подходит к сопровождаемому и повторяет его приказы.
        type = 'escort';
        if (draft.escortInfantryId === '' || draft.escortInfantryId == null) throw new Error('Выберите отряд для сопровождения.');
        const id = Number(draft.escortInfantryId);
        const leader = units()[id];
        if (!Number.isInteger(id) || !leader || leader === unit || leader.isDestroyed) {
          throw new Error('Выберите другой отряд для сопровождения.');
        }
        options.escortInfantryId = id;
        options.waypoints = (leader.col != null && leader.row != null) ? [{ col: leader.col, row: leader.row }] : [];
        options.targetHex = (leader.col != null && leader.row != null) ? `${leader.col},${leader.row}` : null;
      } else {
        if (!route.length) throw new Error('Сначала выберите маршрут на карте.');
        options.waypoints = route.map(p => ({ col: Number(p.col), row: Number(p.row) }));
        options.targetHex = `${route[route.length - 1].col},${route[route.length - 1].row}`;
        if (draft.mode === 'stealth') { type = 'move'; options.stealth = true; }
        else type = 'move';
      }
    } else if (draft.category === 'hex_fire') {
      const eligible = (typeof isMediumArtillery === 'function' && isMediumArtillery(unit)) ||
        (typeof hasAtGunWeapons === 'function' && hasAtGunWeapons(unit)) || unit.type === 'tank_platoon' || /танк/i.test(String(unit.name || ''));
      if (!eligible) throw new Error('Приказ «Обстрелять гекс» доступен только артиллерии, САУ, танкам, миномётам и ПТО.');
      if (!/^\d+,\d+$/.test(String(draft.targetHex || ''))) throw new Error('Выберите гекс для обстрела.');
      // Дальность проверяется при выполнении, а не при постановке в очередь:
      // приказ может идти после «Движения», когда батарея прибудет в радиус.
      type = 'shoot';
      options.targetHex = String(draft.targetHex);
      // ⚡ v13.106 (п.10): длительность обстрела — 10/20/30/60 минут (залп каждые 10 минут)
      options.shellMinutes = (typeof normalizeShellMinutes === 'function') ? normalizeShellMinutes(draft.shellMinutes) : 10;
    } else if (draft.category === 'specific') {
      if (draft.targetEnemyId === '' || draft.targetEnemyId == null) throw new Error('Выберите обнаруженную цель.');
      const targetId = Number(draft.targetEnemyId);
      const target = (campaign().enemyOpUnits || [])[targetId];
      if (!target || target.isDestroyed || target.col == null ||
          (campaign().online && typeof onlineEnemyVisible === 'function' && !onlineEnemyVisible(target))) {
        throw new Error('Выберите обнаруженную цель.');
      }
      type = 'shoot_enemy';
      options.targetEnemyId = targetId;
      options.targetEnemyUnitId = target.id != null ? String(target.id) : null;
      options.targetEnemyName = String(target.name || '');
      options.targetHex = `${target.col},${target.row}`;
    } else if (draft.category === 'fire_at_will') {
      const maxDistance = operationalWeaponRange(unit);
      const requestedDistance = Number(draft.targetDistance) || maxDistance;
      if (requestedDistance < 1 || requestedDistance > maxDistance) {
        throw new Error(`Дальность огня по готовности для этого подразделения — не более ${maxDistance} гексов.`);
      }
      options.targetDistance = requestedDistance;
      type = 'fire_at_will';
    } else if (draft.category === 'armor_priority') {
      if (typeof hasAtGunWeapons === 'function' && !hasAtGunWeapons(unit)) throw new Error('Приоритет бронетехники доступен только отрядам с ПТО.');
      type = 'shoot_at';
    } else if (draft.category === 'sector_fire') {
      const hexes = draft.targetHexes || [];
      if (!hexes.length) throw new Error('Добавьте хотя бы один гекс для контроля.');
      type = 'sector_fire';
      options.targetHexes = hexes.map(p => `${p.col},${p.row}`);
      options.targetHex = options.targetHexes[0];
    } else if (draft.category === 'moving_fire') {
      // ⚡ v13.143 (п.2): только бронетехника; приоритетный гекс необязателен
      if (typeof opUnitCanReceiveMovingFireOrder === 'function' && !opUnitCanReceiveMovingFireOrder(unit)) {
        throw new Error('«Огонь на ходу» доступен только бронетехнике (танки, САУ, БТР, бронеавтомобили).');
      }
      if (typeof canUnitShoot === 'function' && !canUnitShoot(unit)) {
        throw new Error('У подразделения нет исправного вооружения для огня на ходу.');
      }
      if (draft.targetHex && !/^\d+,\d+$/.test(String(draft.targetHex))) {
        throw new Error('Приоритетный гекс задан неверно.');
      }
      type = 'moving_fire';
      options.fireOnMove = true;
      options.targetHex = draft.targetHex ? String(draft.targetHex) : null;
    } else if (draft.category === 'ambush') {
      if (!draft.targetHex) throw new Error('Выберите гекс для засады.');
      type = 'ambush';
      options.targetHex = draft.targetHex;
      options.behavior = 'ignore';
      options.stealth = true;
      options.ambushStealthBonus = true;
    } else if (draft.category === 'special') {
      type = draft.specialAction;
      if (!type || !canIssueSpecial(unit, type)) throw new Error('Это действие сейчас недоступно выбранному отряду.');
      if (type === 'recon') { options.waypoints = (draft.waypoints || []).map(p=>({...p})); }
      if (type === 'dig_in' || type === 'recon' || type === 'prep_positions') {
        // ⚡ v13.087: гекс выполнения выбирается на карте; по умолчанию — текущий
        options.targetHex = draft.targetHex || unitHexKey(unit) || null;
        if (!options.targetHex) throw new Error('Не удалось определить гекс для действия.');
      }
      if (type === 'cut_paths') {
        // ⚡ v13.147: ровно три смежных гекса, взвод — на среднем
        const keys = opDraftCutHexKeys(draft);
        if (keys.length !== 3) throw new Error('Выберите три смежных гекса для перерезания путей.');
        if (new Set(keys).size !== 3) throw new Error('Гексы не должны повторяться.');
        const adjacent = (a, b) => {
          const [ac, ar] = a.split(',').map(Number), [bc, br] = b.split(',').map(Number);
          return (typeof getOpHexDistance === 'function')
            ? getOpHexDistance(ac, ar, bc, br) === 1
            : (Math.abs(ac - bc) + Math.abs(ar - br) === 1);
        };
        if (!(adjacent(keys[0], keys[1]) && adjacent(keys[1], keys[2]))) {
          throw new Error('Гексы должны идти цепочкой: средний примыкает к обоим крайним.');
        }
        if (typeof isHexInPlayableArea === 'function' && keys.some(key => {
          const [col, row] = key.split(',').map(Number);
          return !isHexInPlayableArea(campaign() && campaign().scenario, col, row);
        })) throw new Error('Один из гексов вне игрового поля.');
        options.targetHexes = keys.slice();
        options.cutPathsMiddle = keys[1];
        options.targetHex = keys[1];
        type = 'cut_paths';
      }
      if (type === 'disembark') {
        // ⚡ v13.088 (пункт 3): гекс высадки; по умолчанию — гекс машины
        options.targetHex = draft.targetHex || unitHexKey(unit) || null;
      }
      // ⚡ v13.254 (доп. замечание): гекс спешивания выбирает игрок; по умолчанию — текущий
      if (type === 'dismount') {
        options.targetHex = draft.targetHex || unitHexKey(unit) || null;
      }
      if (type === 'embark') {
        if (draft.btrUnitId === '' || draft.btrUnitId == null) throw new Error('Выберите свободный БТР подходящей вместимости.');
        const id = Number(draft.btrUnitId);
        const btr = units()[id];
        const isBtr = btr && (btr.type === 'btr_platoon' || /БТР/i.test(String(btr.name || '')));
        const capacity = btr && ((btr.isGroup && btr.groupSize) ? btr.groupSize : 1);
        const required = (typeof getUnitBtrRequirement === 'function') ? getUnitBtrRequirement(unit) : 1;
        if (!Number.isInteger(id) || !isBtr || btr === unit || btr.isDestroyed || btr.col == null || btr.embarkedUnit || btr.embarkedUnitId != null ||
            (Array.isArray(btr.embarkedUnitIds) && btr.embarkedUnitIds.length) || capacity < required) {
          throw new Error('Выберите свободный БТР подходящей вместимости.');
        }
        options.btrUnitId = id;
        options.targetHex = `${btr.col},${btr.row}`;
      }
      // ⚡ v13.088 (пункт 3): «Выйти из БТР» доступно и отряду с приказом «Сесть в БТР»
      if (type === 'disembark' && !canIssueSpecial(unit, 'disembark')) {
        throw new Error('Выберите десант в БТР, отряд с приказом посадки или сам БТР с десантом.');
      }
      if (type === 'pour_oil') {
        if (!campaignUnitHasCard(unit, 'Огненное поле')) throw new Error('Приказ доступен только взводу с картой «Огненное поле».');
        if (!options.startHex) throw new Error('Нужно выбрать расположенный на карте взвод.');
        options.targetHex = options.startHex;
      }
    } else {
      throw new Error('Неизвестный тип приказа.');
    }
    options.orderType = type;
    return { type, options };
  }

  function enemyVisibleToPlayer(enemy) {
    if (!enemy || enemy.isDestroyed || enemy.col == null || enemy.row == null) return false;
    const c = campaign();
    if (c && c.online) return !(typeof onlineEnemyVisible === 'function' && !onlineEnemyVisible(enemy));
    return typeof opEnemyVisibleToPlayer !== 'function' || opEnemyVisibleToPlayer(enemy);
  }
  // ⚡ v13.257: огонь ПО ГОТОВНОСТИ у всех подразделений ограничен зоной
  //    видимости (3 гекса). Штатная дальность орудия (4/10 гексов) работает
  //    только через приказ «🎯 Обстрелять гекс» с выбранной длительностью —
  //    там батарея бьёт навесом по площади, а не «сама открывает огонь»
  //    по цели, которую не видит.
  function operationalWeaponRange(unit) {
    if (typeof operationalFireAtWillRange === 'function') return operationalFireAtWillRange(unit);
    return 3;
  }
  function executeOperationalTargetOrder(unit, order) {
    if (!unit || !order || unit.isDestroyed) { if (order) order.status = 'cancelled'; return; }
    if (unit.isInBattle || unit.col == null || unit.row == null) {
      // ⚡ v13.099 (п.21): раньше — молчаливый выход, игрок не понимал, почему нет огня
      log(`⏳ [${unit.name}] Обстрел конкретной цели отложен: отряд в тактическом бою или не размещён на карте.`);
      return;
    }
    const id = Number(order.targetEnemyId);
    const enemies = campaign().enemyOpUnits || [];
    let enemy = null;
    if (order.targetEnemyUnitId != null) enemy = enemies.find(candidate => candidate && String(candidate.id) === String(order.targetEnemyUnitId)) || null;
    if (!enemy && order.targetEnemyName) enemy = enemies.find(candidate => candidate && String(candidate.name || '') === String(order.targetEnemyName)) || null;
    if (!enemy && order.targetEnemyUnitId == null && !order.targetEnemyName) enemy = enemies[id] || null;
    if (!enemy || enemy.isDestroyed) {
      order.status = 'completed';
      log(`🎯 [${unit.name}] Выбранная цель больше не существует; приказ завершён.`);
      return;
    }
    if (!enemyVisibleToPlayer(enemy)) {
      log(`⏳ [${unit.name}] Цель временно не видна — приказ остаётся активным.`);
      return;
    }
    order.targetHex = `${enemy.col},${enemy.row}`;
    const distance = getOpHexDistance(unit.col, unit.row, enemy.col, enemy.row);
    const range = operationalWeaponRange(unit);
    if (distance > range) {
      log(`⏳ [${unit.name}] Цель «${enemy.name}» вне дальности (${distance}/${range} гексов); приказ ждёт.`);
      return;
    }
    if (unit.firedThisTurn) {
      log(`⏳ [${unit.name}] Уже стрелял в этом ходу по цели «${enemy.name}» — приказ подождёт следующего хода.`);
      return;
    }
    const shot = { ...order, type: 'shoot', targetHex: order.targetHex, status: 'active' };
    executeShootOrder(unit, shot);
    if (shot.status === 'completed') {
      order.status = 'completed';
      unit.firedThisTurn = true;
    } else if (shot.status === 'cancelled') {
      order.status = 'cancelled';
    }
  }
  function executeOperationalSectorFireOrder(unit, order) {
    if (!unit || !order || unit.isDestroyed) { if (order) order.status = 'cancelled'; return; }
    if (unit.isInBattle || unit.col == null || unit.row == null || unit.firedThisTurn) {
      // ⚡ v13.099 (п.21): контроль гексов ждёт — сообщаем один раз за ход
      const waitTurn = (campaign() && campaign().currentTurn) || 1;
      if (order.lastSectorWaitTurn !== waitTurn) {
        order.lastSectorWaitTurn = waitTurn;
        log(`⏳ [${unit.name}] Контроль гексов: ${unit.isInBattle ? 'отряд в тактическом бою' : unit.firedThisTurn ? 'уже стрелял в этом ходу' : 'отряд не размещён на карте'} — огонь продолжается, когда это станет возможно.`);
      }
      return;
    }
    const raw = Array.isArray(order.targetHexes) ? order.targetHexes : [];
    const keys = raw.map(value => {
      if (value && typeof value === 'object') return `${Number(value.col)},${Number(value.row)}`;
      return String(value || '');
    }).filter(value => /^\d+,\d+$/.test(value));
    if (!keys.length && order.targetHex) keys.push(String(order.targetHex));
    if (!keys.length) { order.status = 'cancelled'; return; }
    const distanceLimit = Number(order.targetDistance) || operationalWeaponRange(unit);
    const pool = (campaign().enemyOpUnits || []).filter(enemy => enemyVisibleToPlayer(enemy) &&
      keys.includes(`${enemy.col},${enemy.row}`) &&
      getOpHexDistance(unit.col, unit.row, enemy.col, enemy.row) <= distanceLimit &&
      (!campaign().online || typeof onlineEnemyVisible !== 'function' || onlineEnemyVisible(enemy)));
    if (!pool.length) {
      // ⚡ v13.099 (п.21): ничего не произошло молча — пишем причину (раз за ход)
      const waitTurn = (campaign() && campaign().currentTurn) || 1;
      if (order.lastSectorWaitTurn !== waitTurn) {
        order.lastSectorWaitTurn = waitTurn;
        log(`👁️ [${unit.name}] Контроль выбранных гексов: обнаруженных целей в зоне нет — отряд ждёт (приказ активен).`);
      }
      return; // контроль сохраняется до появления противника
    }
    const target = pool.sort((a, b) => getOpHexDistance(unit.col, unit.row, a.col, a.row) - getOpHexDistance(unit.col, unit.row, b.col, b.row))[0];
    const shot = { ...order, type: 'shoot', targetHex: `${target.col},${target.row}`, status: 'active' };
    executeShootOrder(unit, shot);
    if (shot.status === 'cancelled') order.status = 'cancelled';
    else if (shot.status === 'completed') unit.firedThisTurn = true;
    // Секторный приказ намеренно остаётся активным после выстрела.
  }

  function executeOperationalEmbarkOrder(unit, order) {
    if (!unit || !order || unit.isDestroyed || unit.isInBattle) { if (order) order.status = 'cancelled'; return; }
    const btrId = Number(order.btrUnitId);
    const btr = units()[btrId];
    const isBtr = btr && (btr.type === 'btr_platoon' || /БТР/i.test(String(btr.name || '')));
    const required = (typeof getUnitBtrRequirement === 'function') ? getUnitBtrRequirement(unit) : 1;
    const capacity = btr && ((btr.isGroup && btr.groupSize) ? btr.groupSize : 1);
    const free = !!(isBtr && !btr.isDestroyed && btr.col != null && !btr.embarkedUnit && btr.embarkedUnitId == null &&
      !(Array.isArray(btr.embarkedUnitIds) && btr.embarkedUnitIds.length) && capacity >= required);
    if (!free || unit.embarkedInBtr || unit.col == null || unit.row == null) {
      order.status = 'cancelled';
      log(`❌ [${unit.name}] Посадка в БТР не выполнена: свободный БТР нужной вместимости не найден.`);
      saveAndRefresh();
      return;
    }
    // ⚡ v13.087: отряд подходит к БТР (тратя ОД), затем садится; приказ остаётся активным в пути
    if (unit.col !== btr.col || unit.row !== btr.row) {
      const result = (typeof stepUnitTowardTarget === 'function') ? stepUnitTowardTarget(unit, btr.col, btr.row) : 'no_route';
      if (result === 'no_route' || result === 'blocked') {
        order.status = 'cancelled';
        log(`❌ [${unit.name}] Не может добраться до БТР «${btr.name}» (${btr.col},${btr.row}). Посадка отменена.`);
        saveAndRefresh();
        return;
      }
      if (result === 'battle') { log(`⚔️ [${unit.name}] вступил в бой по пути к БТР.`); saveAndRefresh(); return; }
      if (result !== 'reached') {
        log(`⏳ [${unit.name}] Идёт к БТР «${btr.name}» (${btr.col},${btr.row}). Осталось ОД: ${unit.ap}.`);
        saveAndRefresh();
        return;
      }
    }
    unit.embarkedInBtr = true;
    unit.btrIds = [btrId];
    unit.mobilityBeforeBtr = unit.mobility || 'foot';
    unit.hidden = true;
    unit.embarkedCol = unit.col;
    unit.embarkedRow = unit.row;
    unit.col = null;
    unit.row = null;
    btr.embarkedUnit = unit.name;
    btr.embarkedUnitId = units().indexOf(unit);
    order.status = 'completed';
    log(`🚌 [${unit.name}] сел в ${btr.name}.`);
    saveAndRefresh();
    try { if (typeof updateBtrPanel === 'function') updateBtrPanel(); } catch (e) {}
  }
  // Orders issued to the same recipient during one planning turn share one
  // delivery and execute in sequence, rather than all racing at end-of-turn.
  function seriesStep(type, source) {
    return { type, ...source, type, status: 'pending',
      waypoints: (source.waypoints || []).map(p => ({ ...p })),
      targetHexes: (source.targetHexes || []).slice() };
  }
  function appendTurnOrder(targetId, type, options) {
    const turn = Number(campaign().currentTurn || 1);
    const list = typeof getAllOrdersList === 'function' ? getAllOrdersList() :
      [...(hardMode.messengerQueue || []), ...(hardMode.pendingOrders || []), ...(hardMode.orders || [])];
    const existing = list.find(o => o && Number(o.turnIssued) === turn &&
      ['pending', 'queued', 'delivering', 'active'].includes(o.status) &&
      ((o.type !== 'company_order' && Number(o.toUnitId) === targetId) ||
       (o.type === 'company_order' && o.relayOnly === true && (o.subUnitIdsAll || o.subUnitIds || []).length === 1 &&
        Number((o.subUnitIdsAll || o.subUnitIds)[0]) === targetId && (o.subUnitIds || []).length === 1)) &&
      !o.relayParentId && o.type !== 'artillery_strike');
    if (!existing) return null;
    if (existing.type === 'company_order' && !(existing.subUnitIds || []).some(id => Number(id) === targetId)) return null;
    if (!Array.isArray(existing.series) || !existing.series.length) {
      const firstType = existing.type === 'company_order' ? existing.orderType : existing.type;
      // Use the actual saved order fields, not defaults from the new draft.
      const saved = { ...existing };
      existing.series = [seriesStep(firstType, saved)];
    }
    existing.series.push(seriesStep(type, options));
    if (existing.type === 'company_order') existing.orderType = 'series';
    else existing.type = 'series';
    // The first step's time determines delivery; later steps wait individually.
    return existing;
  }
  // ⚡ v13.129 (п.1): «окопаться» / «расчистка местности» больше НЕ открывают
  //    карту гекса сразу при отдаче приказа. Меню расстановки открывается,
  //    когда юнит ДОШЁЛ до целевого гекса (openHexEditorOnFortificationArrival
  //    в executeDigInOrder / executePrepPositionsOrder). Черновик создаём сразу,
  //    чтобы игрок мог заранее отметить клетки через «🛠️ Карты гексов».
  function openHexEditorForIssuedOrder(type, options, receiver) {
    if (type !== 'dig_in' && type !== 'prep_positions') return false;
    const hexKey = (options && (options.targetHex || options.startHex)) || null;
    if (!hexKey || !receiver) return false;
    const kind = type === 'dig_in' ? 'trenches' : 'prep';
    const unitName = receiver.name || null;
    try { if (typeof beginPendingHexEditDraft === 'function') beginPendingHexEditDraft(hexKey, kind, unitName); } catch (e) { console.warn('beginPendingHexEditDraft:', e); }
    return true;
  }
  function issueOneOrder(targetId, type, options, mirrored) {
    const list = units();
    const receiver = list[targetId];
    const hqId = findBattalionHq();
    if (!receiver || receiver.isDestroyed) throw new Error('Отряд не найден или уничтожен.');
    // ⚡ v13.090 (пункт 2): если это копия приказа отряда для сопровождающего —
    //    метку зеркала нужно передать сразу в createOrder, иначе снимется
    //    действующее сопровождение (копия выглядит как новый приказ машины).
    const createOptions = (mirrored !== null && mirrored !== undefined)
      ? { ...options, escortMirrorInfantryId: Number(mirrored) }
      : options;
    const appended = appendTurnOrder(targetId, type, createOptions);
    if (appended) {
      // ⚡ v13.100 (п.1): шаг серии «окопаться»/«расчистка» тоже открывает карту гекса
      if (mirrored == null) openHexEditorForIssuedOrder(type, createOptions, receiver);
      return appended;
    }
    if (hqId < 0 || !list[hqId]) throw new Error('Штаб батальона не найден.');
    let order = null;
    let relay = null;
    try {
      if (typeof hardMode !== 'undefined' && hardMode.enabled && typeof getRelayCompanyForOrder === 'function') {
        relay = getRelayCompanyForOrder(list[hqId], receiver);
      }
    } catch (e) { relay = null; }
    if (relay) {
      const companyId = list.indexOf(relay);
      order = createOrder(hqId, companyId, 'company_order', {
        ...createOptions, subUnitIds: [targetId], orderType: type, relayOnly: true
      });
    } else {
      order = createOrder(hqId, targetId, type, createOptions);
    }
    if (!order) throw new Error(`Не удалось создать приказ «${type}».`);
    if (mirrored != null) order.escortMirrorInfantryId = mirrored;
    // ⚡ v13.099 (п.6) / v13.100 (п.1): «окопаться» и «расчистка местности»
    //    открывают редактор гекса СРАЗУ; отметки идут черновиком и появляются
    //    на карте только после выполнения приказа.
    if (mirrored == null) openHexEditorForIssuedOrder(type, createOptions, receiver);
    return order;
  }
  function linkedEscortIds(infantryId) {
    const result = new Set();
    units().forEach((unit, id) => {
      if (!unit || unit.isDestroyed || id === infantryId) return;
      if (Number(unit.escortInfantryId) === Number(infantryId)) result.add(id);
    });
    const pending = (typeof getAllOrdersList === 'function') ? getAllOrdersList() :
      ((typeof hardMode !== 'undefined' && hardMode.orders) ? hardMode.orders : []);
    pending.forEach(order => {
      if (!order || order.status === 'cancelled' || order.status === 'completed') return;
      const effectiveType = order.type === 'company_order' ? order.orderType : order.type;
      if (effectiveType !== 'escort' || Number(order.escortInfantryId) !== Number(infantryId)) return;
      const ids = order.type === 'company_order'
        ? (Array.isArray(order.subUnitIdsAll) ? order.subUnitIdsAll : order.subUnitIds || [])
        : [order.toUnitId];
      ids.forEach(id => { if (units()[Number(id)]) result.add(Number(id)); });
    });
    return Array.from(result);
  }
  // ⚡ v13.088 (пункт 4): сопровождение дублирует ВСЕ приказы сопровождаемого —
  //    уже отданные копируются сразу, будущие — в issueDraftOrder (linkedEscortIds).
  function mirrorLeaderOrdersToEscort(escortId, leaderId) {
    if (!Number.isInteger(leaderId) || Number(escortId) === Number(leaderId)) return 0;
    const escort = units()[Number(escortId)];
    if (!escort || escort.isDestroyed) return 0;
    const list = (typeof getAllOrdersList === 'function') ? getAllOrdersList() : [];
    const hqId = findBattalionHq();
    if (hqId < 0 || typeof createOrder !== 'function') return 0;
    let copied = 0;
    list.forEach(order => {
      if (!order || ['cancelled', 'completed'].includes(order.status)) return;
      const effectiveType = order.type === 'company_order' ? order.orderType : order.type;
      if (!effectiveType || ['escort', 'series', 'artillery_strike', 'company_order'].includes(effectiveType)) return;
      if (effectiveType === 'attack') return; // ⚡ v13.312 (п.9): атаку ведёт сам сопровождаемый отряд
      const recipients = order.type === 'company_order'
        ? (Array.isArray(order.subUnitIdsAll) ? order.subUnitIdsAll : order.subUnitIds || [])
        : [order.toUnitId];
      if (!recipients.some(id => Number(id) === Number(leaderId))) return;
      // ⚡ v13.089 (пункт 1): повторяем только то, что сопровождающий может выполнить,
      //    иначе он просто продолжает следовать за отрядом.
      if (typeof unitCanExecuteOrderType === 'function' && !unitCanExecuteOrderType(escort, effectiveType)) return;
      const mirrored = { ...order,
        behavior: order.behavior === 'assault' ? 'ignore' : order.behavior, // ⚡ v13.312 (п.9): не штурмовать за лидера
        escortMirrorInfantryId: Number(leaderId),   // ⚡ v13.090 (пункт 2): метка — сразу в createOrder
        waypoints: (order.waypoints || []).map(p => ({ ...p })),
        targetHexes: (order.targetHexes || []).slice(),
        startHex: (escort.col != null && escort.row != null) ? `${escort.col},${escort.row}` : order.startHex };
      try {
        const copy = createOrder(hqId, Number(escortId), effectiveType, mirrored);
        if (copy) { copy.escortMirrorInfantryId = Number(leaderId); copied++; }
      } catch (e) { console.warn('escort mirror:', e.message); }
    });
    return copied;
  }
  // ⚡ v13.088 (пункт 3): приказ отряду, у которого ещё не отработан приказ
  //    «Сесть в БТР», дописывается в серию посадки: «сесть → выйти на гексе → …».
  function appendToPendingEmbark(unit, type, options) {
    const order = pendingEmbarkOrder(unit);
    if (!order) return null;
    // ⚡ v13.147 (п.2): серия собирается только из приказов ОДНОГО хода.
    //    Приказ, отданный в следующем ходу, идёт отдельным посыльным и
    //    исполняется после предыдущего (барьер operationalOrderWaitsForPredecessor).
    if (Number(order.turnIssued) !== Number(campaign().currentTurn || 1)) return null;
    if (!Array.isArray(order.series) || !order.series.length) {
      const firstType = order.type === 'company_order' ? order.orderType : order.type;
      order.series = [seriesStep(firstType, { ...order })];
    }
    order.series.push(seriesStep(type, options));
    if (order.type === 'company_order') order.orderType = 'series';
    else order.type = 'series';
    return order;
  }
  function isBtrUnit(unit) {
    return !!unit && (unit.type === 'btr_platoon' || /БТР/i.test(String(unit.name || '')));
  }
  // ⚡ v13.089 (пункт 3): какая машина везёт (или повезёт) этот отряд.
  function carrierIdForPassenger(unitId) {
    const list = units();
    const passenger = list[Number(unitId)];
    if (!passenger) return -1;
    const carries = (b) => !!b && !b.isDestroyed &&
      (b.embarkedUnit === passenger.name ||
        (b.embarkedUnitId != null && Number(b.embarkedUnitId) === Number(unitId)) ||
        (Array.isArray(b.vehicleList) && b.vehicleList.some(v => v && (v.embarkedUnit === passenger.name ||
          (v.embarkedUnitId != null && Number(v.embarkedUnitId) === Number(unitId))))));
    if (passenger.embarkedInBtr) {
      const byIds = (passenger.btrIds || []).map(id => list[Number(id)]).filter(carries);
      if (byIds.length) return list.indexOf(byIds[0]);
      const found = list.find(carries);
      return found ? list.indexOf(found) : -1;
    }
    // посадка ещё не выполнена — берём БТР из приказа посадки
    const order = pendingEmbarkOrder(passenger);
    if (!order) return -1;
    const steps = Array.isArray(order.series) && order.series.length ? order.series : [order];
    for (const step of steps) {
      const type = step && (step.type === 'company_order' ? step.orderType : step.type);
      if (type !== 'embark') continue;
      const btrId = Number(step.btrUnitId);
      if (Number.isInteger(btrId) && list[btrId] && !list[btrId].isDestroyed) return btrId;
    }
    return -1;
  }
  function issueDraftOrder() {
    const picked = selectedUnit();
    if (!picked.unit || picked.id < 0) throw new Error('Сначала выберите отряд.');
    if (!isOnlineTurn()) throw new Error('Сейчас ход оппонента.');
    if (!ensureHardMode()) throw new Error('Не удалось включить режим приказов.');
    // ⚡ v13.260 (M1, ТЗ §11): включение/обновление автономного управления —
    //    это конфигурация штаба, а не приказ: просто записываем autoCommand,
    //    план выдаст первый тик в начале следующего хода (§7).
    if (state.draft && state.draft.category === 'autonomy') {
      if (picked.unit.type !== 'company_hq' && picked.unit.type !== 'battalion_hq') {
        throw new Error('Автономное управление доступно только штабу роты или батальона.');
      }
      const isBattalion = picked.unit.type === 'battalion_hq';
      const zoneHexes = (state.draft.targetHexes || []).map(p => p && typeof p === 'object' ? `${p.col},${p.row}` : String(p)).filter(Boolean);
      if (!zoneHexes.length) throw new Error('Отметьте хотя бы один гекс зоны на карте.');
      const reserve = Math.max(0, Math.min(2, Number(state.draft.autoReserve) || 0));
      // ⚡ v13.261 (M2): задача и РОЕ выбираются игроком (по умолчанию — defend/hold).
      const acTask = ['capture_sector', 'occupy_line'].includes(state.draft.autoTask) ? state.draft.autoTask : 'defend_zone';
      const acRoe = ['hold', 'engage', 'assault', 'ignore', 'avoid'].includes(state.draft.autoRoe) ? state.draft.autoRoe : 'hold';
      // M3: резерв батальона (§17) — назначает игрок; поддержка (§10) — прикрепление с позицией.
      const reserveUnitId = (isBattalion && state.draft.autoReserveUnit !== '' && state.draft.autoReserveUnit != null &&
        Number.isInteger(Number(state.draft.autoReserveUnit))) ? Number(state.draft.autoReserveUnit) : null;
      const attsDraft = Array.isArray(state.draft.attachments) ? state.draft.attachments : [];
      const attachPositions = {};
      const attachIds = [];
      attsDraft.forEach(a => {
        const aid = Number(a && a.unitId);
        if (!Number.isInteger(aid) || !units()[aid]) return;
        attachIds.push(aid);
        if (a.pos) attachPositions[String(aid)] = String(a.pos);
      });
      const prev = picked.unit.autoCommand || {};
      picked.unit.autoCommand = {
        enabled: true,
        task: acTask,
        hexes: zoneHexes,
        roe: acRoe,
        reserve: reserve,
        reserveUnitId: reserveUnitId,
        attachments: attachIds,
        attachmentPositions: attachPositions,
        members: prev.members || {},
        plan: prev.plan || {},
        log: []
      };
      const taskWord = acTask === 'capture_sector' ? 'захват сектора'
        : acTask === 'occupy_line' ? 'занять линию' : 'закрепиться в зоне';
      const attWord = attachIds.length ? `, поддержка ${attachIds.length}` : '';
      const resWord = isBattalion
        ? (reserveUnitId != null ? `, резерв: ${((units()[reserveUnitId] || {}).name) || ('#' + reserveUnitId)}` : ', резерв не назначен')
        : `, резерв ${reserve}`;
      setMapMessage(`🤖 Автономное управление включено: ${taskWord} (${zoneHexes.length} гекс(ов)), РОЕ «${acRoe}»${resWord}${attWord}. Взводы получат приказы в начале следующего хода.`, '#27ae60');
      try {
        if (typeof log === 'function') log(`🤖 Штаб роты «${picked.unit.name}»: автономия ВКЛ — ${taskWord} (${zoneHexes.length} гекс(ов)), РОЕ «${acRoe}»${resWord}${attWord}.`);
      } catch (e) {}
      try { if (typeof saveData === 'function') saveData(); } catch (e) {}
      try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
      closeCommandMenu(true);
      return;
    }
    const result = parseDraftOptions(state.draft, picked.unit);
    // ⚡ v13.259 (M0): приказ движения — ВСЕМ подчинённым взводам штаба.
    //    Тот же конвейер, что у классической панели: company_order адресован
    //    штабу роты, взводы — в subUnitIds, по 3 взвода на посыльного (v13.018).
    //    Исполнение (ретрансляция по каналам связи штаба) — существующее.
    if (state.draft && state.draft.companyWide && result.type === 'move') {
      const massIds = companyMassIssueTargets(picked.unit);
      if (!massIds.length) throw new Error('Нет подчинённых взводов в радиусе рации штаба.');
      const massHqId = findBattalionHq();
      if (massHqId < 0) throw new Error('Штаб батальона не найден.');
      const groups = [];
      for (let i = 0; i < massIds.length; i += 3) groups.push(massIds.slice(i, i + 3));
      let created = 0;
      groups.forEach(group => {
        const order = createOrder(massHqId, picked.id, 'company_order', {
          ...result.options, subUnitIds: group, orderType: result.type
        });
        if (order) created++;
      });
      if (!created) throw new Error('Не удалось создать приказы для взводов роты.');
      const massLabel = (typeof getOrderTypeLabel === 'function') ? getOrderTypeLabel(result.type) : result.type;
      setMapMessage(`📋 Приказ «${massLabel}» передан ${massIds.length} взводам роты (${created} прик. штабу, по 3 взвода на посыльного).`, '#27ae60');
      try { if (typeof log === 'function') log(`📋 Приказ «${massLabel}» от «${picked.unit.name}» передан ${massIds.length} взводам через штаб роты (${created} прик.).`); } catch (e) {}
      markChecklist('orders');
      try { if (typeof renderActiveOrders === 'function') renderActiveOrders(); } catch (e) {}
      try { if (typeof saveData === 'function') saveData(); } catch (e) {}
      try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
      closeCommandMenu(true);
      return;
    }
    // v13.097: обычный приказ НЕ высаживает десант автоматически.
    // executeOrder сохраняет его активным до отдельной высадки БТР.
    // ⚡ v13.089 (пункт 3): «Высадить десант» — приказ МАШИНЕ: БТР доезжает до
    //    выбранного гекса, выпускает отряд и дальше живёт своими приказами,
    //    а высаженный отряд продолжает свою серию («сесть → штурмовать …»).
    let issueTargetId = picked.id;
    if (result.type === 'disembark' && !isBtrUnit(picked.unit)) {
      const carrierId = carrierIdForPassenger(picked.id);
      if (carrierId >= 0) {
        result.options.disembarkUnitId = picked.id;
        issueTargetId = carrierId;
      }
    }
    const appendedToEmbark = (issueTargetId === picked.id && result.type !== 'embark' &&
      result.type !== 'disembark' && !picked.unit.embarkedInBtr)
      ? appendToPendingEmbark(picked.unit, result.type, result.options) : null;
    const created = appendedToEmbark
      ? [appendedToEmbark]
      : [issueOneOrder(issueTargetId, result.type, result.options, null)];
    let mirroredNow = 0;
    if (result.type === 'escort' && result.options.escortInfantryId != null) {
      mirroredNow = mirrorLeaderOrdersToEscort(picked.id, Number(result.options.escortInfantryId));
    }
    // ⚡ v13.089 (пункт 1): приказы сопровождающего больше не копируются здесь —
    //    это делает mirrorOrderToEscorts() внутри createOrder (для всех путей
    //    создания приказа и только если сопровождающий может такой приказ выполнить).
    try { if (typeof renderActiveOrders === 'function') renderActiveOrders(); } catch (e) {}
    try { if (typeof saveData === 'function') saveData(); } catch (e) {}
    try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
    const status = created[0].status;
    // ⚡ v13.088 (пункт 9): подтверждение — что за приказ, кому, через сколько
    //    ходов доставит посыльный и к какому времени операции он начнётся.
    const label = (typeof getOrderTypeLabel === 'function') ? getOrderTypeLabel(result.type) : result.type;
    const eta = (typeof describeOrderEta === 'function') ? describeOrderEta(created[0]) : '';
    const receiverName = issueTargetId === picked.id ? picked.unit.name : (units()[issueTargetId] || {}).name || picked.unit.name;
    const audience = created.length > 1
      ? `отряду «${receiverName}» и ${created.length - 1} отряду(ам) сопровождения`
      : `отряду «${receiverName}»` + (issueTargetId === picked.id ? '' : ` (высадка десанта «${picked.unit.name}»)`);
    const tail = (status === 'delivering' ? ' · доставляется штабом' : status === 'queued' ? ' · ждёт посыльного' : '') +
      (issueTargetId === picked.id && picked.unit.embarkedInBtr && result.type !== 'disembark'
        ? ' · выполнение ждёт отдельной высадки' : '');
    setMapMessage(`📋 Приказ «${label}» передан ${audience}${tail}${eta ? `. ${eta.charAt(0).toUpperCase() + eta.slice(1)}.` : '.'}`, '#27ae60');
    try { if (typeof log === 'function') log(`📋 Приказ «${label}» для «${picked.unit.name}»${eta ? `: ${eta}` : ''}${mirroredNow ? ` · скопировано приказов сопровождаемого: ${mirroredNow}` : ''}.`); } catch (e) {}
    markChecklist('orders');
    closeCommandMenu(true);
  }
  function submitQuickArtillery() {
    const picked = selectedUnit();
    if (!picked.unit || !(picked.unit.type === 'battalion_hq' || picked.unit.type === 'hq')) throw new Error('Арт. обстрел назначает штаб батальона.');
    if (typeof canIssueArtilleryStrike === 'function' && !canIssueArtilleryStrike()) throw new Error('У батальона нет артиллерийской поддержки.');
    if ((Number(campaign().artilleryStrikesUsed) || 0) >= 4) throw new Error('Лимит артиллерийской поддержки исчерпан: 4 единицы уже применены.');
    if (!state.draft.targetHex) throw new Error('Выберите гекс артиллерийского обстрела.');
    const hasManualTime = String(state.draft.time || '').trim() !== '';
    const time = hasManualTime ? parseMinuteInput(state.draft.time) : null;
    if (hasManualTime && time == null) throw new Error('Укажите корректное время с шагом 10 минут (ЧЧ:ММ).');
    const target = document.getElementById('orderTargetHex');
    const timeEl = document.getElementById('orderStartTime');
    if (target) target.value = state.draft.targetHex;
    if (timeEl) timeEl.value = time == null ? '' : formatMinuteInput(time);
    if (submitArtilleryStrikeOrder(Number(state.draft.duration) || 20) !== true) throw new Error('Артиллерийский обстрел не назначен — проверьте лимит выделенных единиц.');
    markChecklist('orders');
    closeCommandMenu(true);
  }

  function onCommandClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-cmd]') : null;
    if (!button) return;
    const action = button.getAttribute('data-cmd');
    if (action === 'close') { closeCommandMenu(true); return; }
    if (action === 'back') { goBack(); return; }
    if (action === 'category') { setCategory(button.getAttribute('data-category')); return; }
    // ⚡ v13.259 (P2): карточка-пресет поведения в блоке «При встрече с врагом»
    if (action === 'behavior') {
      if (state.draft) state.draft.behavior = button.getAttribute('data-behavior') || 'hold';
      renderCommandMenu();
      return;
    }
    // ⚡ v13.261 (M2): карточки задачи и РОЕ в панели автономии
    if (action === 'autotask') {
      if (state.draft) state.draft.autoTask = button.getAttribute('data-autotask') === 'capture_sector' ? 'capture_sector' : 'defend_zone';
      state.error = '';
      renderCommandMenu();
      return;
    }
    if (action === 'autoroe') {
      if (state.draft) state.draft.autoRoe = button.getAttribute('data-autoroe') || 'hold';
      state.error = '';
      renderCommandMenu();
      return;
    }
    if (action === 'attach-confirm') {
      const draftA = state.draft;
      const aid = Number(draftA && draftA.attachUnitId);
      if (!draftA || !Number.isInteger(aid) || !units()[aid]) {
        state.error = 'Выберите подразделение для поддержки.';
        renderCommandMenu();
        return;
      }
      if (!draftA.attachPos) {
        state.error = 'Назначьте позицию поддержки: 📍 на карте (один раз при прикреплении).';
        renderCommandMenu();
        return;
      }
      const atts = draftA.attachments || (draftA.attachments = []);
      const rec = { unitId: aid, pos: String(draftA.attachPos) };
      const at = atts.findIndex(a => a && Number(a.unitId) === aid);
      if (at >= 0) atts[at] = rec; else atts.push(rec);
      draftA.attachUnitId = '';
      draftA.attachPos = '';
      state.error = '';
      try {
        const au = units()[aid];
        setMapMessage(`➕ Поддержка придана: ${(au && au.name) || ('#' + aid)} → (${rec.pos}).`, '#27ae60');
      } catch (e) { setMapMessage('➕ Поддержка придана.', '#27ae60'); }
      renderCommandMenu();
      return;
    }
    if (action === 'attach-remove') {
      const idxRemove = Number(button.getAttribute('data-attach-idx'));
      if (state.draft && Array.isArray(state.draft.attachments)) state.draft.attachments.splice(idxRemove, 1);
      state.error = '';
      renderCommandMenu();
      return;
    }
    if (action === 'autonomy-disable') {
      const pickedDisable = selectedUnit();
      if (pickedDisable.unit && (pickedDisable.unit.type === 'company_hq' || pickedDisable.unit.type === 'battalion_hq')) {
        try {
          if (typeof opAutoCommandDisable === 'function') opAutoCommandDisable(units().indexOf(pickedDisable.unit));
        } catch (e) { state.error = e.message || 'Не удалось снять автономию.'; }
      }
      closeCommandMenu(true);
      try { if (typeof saveData === 'function') saveData(); } catch (e) {}
      try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
      return;
    }
    if (action === 'fire-kind') { startFireKind(button.getAttribute('data-kind')); return; }
    if (action === 'artillery') {
      state.menuPage = 'details';
      state.draft = { category: 'artillery', behavior: 'ignore', time: '', targetHex: '', duration: 20 };
      state.error = '';
      renderCommandMenu();
      return;
    }
    if (action === 'pick-map') { startMapPick(button.getAttribute('data-pick')); return; }
    // ⚡ v13.147: сброс выбранных гексов для «Перерезать пути»
    if (action === 'clear-cut-paths') {
      if (state.draft) { state.draft.targetHexes = []; state.draft.targetHex = ''; state.draft.cutPathHexes = []; }
      state.error = '';
      renderCommandMenu();
      try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
      return;
    }
    if (action === 'select-passenger') {
      const pid = Number(button.getAttribute('data-id'));
      const passenger = units()[pid];
      if (!passenger || !campaign()) return;
      campaign().selectedOpUnit = passenger;
      state.selectedUnitId = pid;
      state.menuPage = 'main'; state.draft = null; state.error = '';
      renderCommandMenu();
      positionUnitActions();
      return;
    }
    if (action === 'clear-route') {
      if (state.draft) { state.draft.waypoints = []; state.draft.targetHexes = []; }
      state.mapPick = null; clearRoutePreview(); renderCommandMenu(); return;
    }
    if (action === 'submit') {
      try {
        if (state.draft && state.draft.category === 'artillery') submitQuickArtillery();
        else issueDraftOrder();
      } catch (e) { state.error = e.message || 'Не удалось отдать приказ.'; renderCommandMenu(); }
    }
  }
  function onCommandChange(event) {
    const el = event.target;
    if (!el || !el.getAttribute) return;
    const field = el.getAttribute('data-draft-field');
    if (!field || !state.draft) return;
    // ⚡ v13.259 (M0): чекбокс передаём как checked, а не как value
    applyDraftField(field, (field === 'companyWide' || field === 'holdDigIn' || field === 'holdPrep') ? !!el.checked : el.value);
    if (field === 'moveMode' || field === 'specialAction') renderCommandMenu();
  }
  function onPinnedClick(event) {
    const button = event.target && event.target.closest ? event.target.closest('[data-quick-action]') : null;
    if (!button) return;
    const action = button.getAttribute('data-quick-action');
    if (action === 'communication') {
      ensureHardMode();
      if (typeof showCommunicationPanel === 'function') showCommunicationPanel();
      const panel = document.getElementById('communicationPanel');
      if (panel && panel.style.display === 'block' && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else if (action === 'order') {
      openCommandMenu();
    } else if (action === 'merge') {
      // ⚡ v13.088 (пункт 6): объединение техники — из закреплённой панели
      if (typeof showGroupDialog === 'function') showGroupDialog();
      else setMapMessage('Объединение техники недоступно.', '#e67e22');
    } else if (action === 'supply') {
      if (typeof showSupplyPanel === 'function') showSupplyPanel();
      const panel = document.getElementById('supplyPanel');
      if (panel && panel.style.display === 'block' && typeof panel.scrollIntoView === 'function') panel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function patchFinishPlacement() {
    if (state.finishPatched) return;
    if (typeof window.finishPlacement !== 'function') return;
    state.originalFinishPlacement = window.finishPlacement;
    const wrapper = function () {
      if (activeMap() && getStage() !== 'orders') return advanceSetup();
      return state.originalFinishPlacement.apply(this, arguments);
    };
    wrapper.__opSetupWrapper = true;
    window.finishPlacement = wrapper;
    state.finishPatched = true;
  }
  function patchMapClick() {
    if (typeof window.handleOpMapClick !== 'function' || window.handleOpMapClick.__opCommandWrapper) return;
    const original = window.handleOpMapClick;
    const wrapped = function (event) {
      // Обычный click после drag игнорируем, но drop-событие должно дойти
      // до handleOpMapClick, иначе перетаскивание не размещает выбранный юнит.
      if (Date.now() - state.lastDragAt < 500 && !(event && event.__opPlacementDrop)) return;
      if (typeof handleSupplyDangerPick === 'function' && handleSupplyDangerPick(event)) return;
      if (state.mapPick && handleQuickMapPick(event)) return;
      const cardsCampaign = campaign();
      if (cardsCampaign && getStage() === 'cards' && !cardsCampaign.initialPlatoonCardsAssigned && isOnlineTurn()) {
        const canvas = document.getElementById('opMapCanvas');
        if (canvas && event && typeof opOwnUnitAtPoint === 'function') {
          const rect = canvas.getBoundingClientRect();
          const scale = typeof canvasBackingScale === 'function' ? canvasBackingScale(canvas) : 1;
          const x = (event.clientX - rect.left) * (canvas.width / scale) / rect.width;
          const y = (event.clientY - rect.top) * (canvas.height / scale) / rect.height;
          const hit = opOwnUnitAtPoint(x, y, OP_HEX_SIZE * (cardsCampaign.opZoomLevel || 1));
          if (hit) {
            cardsCampaign.selectedOpUnit = hit;
            state.selectedUnitId = units().indexOf(hit);
            closeCommandMenu(true);
            if (typeof closeOpUnitInfoPopup === 'function') closeOpUnitInfoPopup();
            openInitialUnitCardMenu(state.selectedUnitId);
            return;
          }
        }
      }
      const result = original.apply(this, arguments);
      const c = campaign();
      if (c && c.selectedOpUnit) {
        const nextId = units().indexOf(c.selectedOpUnit);
        state.selectedUnitId = nextId >= 0 ? nextId : null;
        if (nextId >= 0 && getStage() === 'cards' && !c.initialPlatoonCardsAssigned) {
          closeCommandMenu(true);
          if (typeof openInitialUnitCardMenu === 'function') openInitialUnitCardMenu(nextId);
          return result;
        }
        if (nextId >= 0 && state.menuOpen) {
          state.draft = null;
          state.menuPage = 'main';
          state.error = '';
          renderCommandMenu();
        }
      } else {
        state.selectedUnitId = null;
        if (state.menuOpen) closeCommandMenu(true);
      }
      positionUnitActions();
      return result;
    };
    wrapped.__opCommandWrapper = true;
    window.handleOpMapClick = wrapped;
    const canvas = document.getElementById('opMapCanvas');
    if (canvas) canvas.onclick = wrapped;
  }
  function resetOperationalUi() {
    state.menuOpen = false; state.menuPage = 'main'; state.draft = null; state.mapPick = null;
    state.selectedUnitId = null; state.placementSignature = ''; state.error = '';
    clearRoutePreview(); renderCommandMenu();
  }
  function restoreCardStage() {
    const c = campaign();
    if (!c || !c.active || !activeMap()) return;
    setInitialStage();
    renderSetup();
    if (state.menuOpen && c.selectedOpUnit != null && units()[c.selectedOpUnit]) renderCommandMenu();
    else renderPinnedActions();
    const overlay = document.getElementById('initialCardStageOverlay');
    if (getStage() === 'cards' && !c.initialPlatoonCardsAssigned) {
      // ⚡ v13.099 (п.2): свёрнутое игроком меню раздачи не открываем принудительно —
      //    карта остаётся доступной, вернуться можно кнопкой «🎖️ Раздача карт».
      if (!c.initialCardStageMinimized &&
          (!overlay || overlay.style.display === 'none') && typeof window.openInitialCardDistributionStage === 'function') {
        window.openInitialCardDistributionStage();
      }
    } else if (overlay && overlay.style.display !== 'none' && typeof window.closeInitialCardDistributionStage === 'function') {
      window.closeInitialCardDistributionStage(true);
    }
    if (typeof window.updateInitialCardStageRestoreBar === 'function') window.updateInitialCardStageRestoreBar();
    if (typeof window.showTacticalOrdersPauseNotice === 'function') window.showTacticalOrdersPauseNotice();
  }
  function applyCompactMapUi() {
    const c = campaign();
    if (!c) return;
    ['showOrderPanelBtn', 'showCommPanelBtn', 'showSupplyPanelBtn'].forEach(id => setDisplay(id, false));
    const legacy = document.getElementById('hardModePanel');
    if (legacy) legacy.style.display = 'none';
    const enemyPanel = document.getElementById('opEnemyPanel');
    if (enemyPanel && c.online) enemyPanel.style.display = 'none';
    renderSetup();
    renderPinnedActions();
  }
  function patchHardModeToggle() {
    if (state.hardModeTogglePatched || typeof window.toggleHardMode !== 'function') return;
    const original = window.toggleHardMode;
    window.toggleHardMode = function () {
      if (campaign() && ['communications', 'orders'].includes(getStage()) && hardMode && hardMode.enabled) {
        setMapMessage('🎯 Hard Mode обязателен после этапа связи — приказы проходят через штаб батальона.', '#e67e22');
        try { if (typeof applyHardModeUI === 'function') applyHardModeUI(); } catch (e) {}
        return;
      }
      return original.apply(this, arguments);
    };
    state.hardModeTogglePatched = true;
  }
  function patchCampaignResetters() {
    if (!state.confirmBattalionPatched && typeof window.confirmBattalion === 'function') {
      const originalConfirm = window.confirmBattalion;
      window.confirmBattalion = function () {
        resetOperationalUi();
        return originalConfirm.apply(this, arguments);
      };
      state.confirmBattalionPatched = true;
    }
    if (!state.showOperationalMapPatched && typeof window.showOperationalMap === 'function') {
      const originalShow = window.showOperationalMap;
      window.showOperationalMap = function () {
        const result = originalShow.apply(this, arguments);
        state.menuOpen = false; state.draft = null; state.mapPick = null;
        state.selectedUnitId = null; state.placementSignature = '';
        setInitialStage();
        applyCompactMapUi();
        restoreCardStage();
        return result;
      };
      state.showOperationalMapPatched = true;
    }
  }
  function install() {
    if (install.done) return;
    install.done = true;
    setInitialStage();
    patchFinishPlacement();
    patchMapClick();
    patchHardModeToggle();
    patchCampaignResetters();
    installPlacementInteractions();
    installCanvasDrag();
    ensureDock();
    const tray = document.getElementById('opPlacementTray');
    const menu = document.getElementById('opCommandMenu');
    const pinned = document.getElementById('opQuickActions');
    if (menu) {
      menu.addEventListener('click', onCommandClick);
      menu.addEventListener('change', onCommandChange);
      menu.addEventListener('input', onCommandChange);
    }
    if (pinned) pinned.addEventListener('click', onPinnedClick);
    const winchButton = document.getElementById('winchBtn');
    if (winchButton) {
      winchButton.addEventListener('mouseenter', () => { if (activeMap()) showWinchInfo(); });
      winchButton.addEventListener('focus', () => { if (activeMap()) showWinchInfo(); });
    }
    document.addEventListener('resume', restoreCardStage);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) restoreCardStage(); });
    window.addEventListener('pageshow', restoreCardStage);
    window.addEventListener('resize', () => { try { syncStageLayout(); } catch (e) {} });
    const mapViewport = document.getElementById('opMapContainer');
    if (mapViewport) mapViewport.addEventListener('scroll', positionUnitActions, { passive: true });
    window.addEventListener('resize', positionUnitActions);
    window.addEventListener('scroll', positionUnitActions, { passive: true });
    const placeSelect = document.getElementById('opPlaceSelect');
    if (placeSelect) placeSelect.addEventListener('change', () => {
      const id = Number(placeSelect.value);
      if (Number.isFinite(id) && units()[id]) selectPlacementUnit(id);
    });
    if (tray) tray.setAttribute('aria-live', 'polite');
    renderSetup();
    renderPinnedActions();
    restoreCardStage();
    setInterval(() => {
      if (!campaign() || !campaign().active) return;
      const tacticalScreen = document.getElementById('battleApp');
      if (appData.currentBattleId && tacticalScreen && tacticalScreen.style.display !== 'none') return;
      if (!state.finishPatched) patchFinishPlacement();
      if (!window.handleOpMapClick || !window.handleOpMapClick.__opCommandWrapper) patchMapClick();
      if (!state.hardModeTogglePatched) patchHardModeToggle();
      if (!state.confirmBattalionPatched || !state.showOperationalMapPatched) patchCampaignResetters();
      if (activeMap()) {
        if (getStage() === 'placement') installPlacementInteractions();
        installCanvasDrag();
        renderSetup();
        renderPinnedActions();
      } else {
        syncStageLayout();
        const bar = document.getElementById('opQuickActions');
        if (bar) bar.style.display = 'none';
        const host = document.getElementById('opCommandMenu');
        if (host) host.style.display = 'none';
      }
    }, 800);
  }

  window.completeInitialCardStage = completeCardStage;
  window.executeOperationalTargetOrder = executeOperationalTargetOrder;
  window.executeOperationalSectorFireOrder = executeOperationalSectorFireOrder;
  window.executeOperationalEmbarkOrder = executeOperationalEmbarkOrder;
  window.opSetupAdvance = advanceSetup;
  window.resetOperationalUi = resetOperationalUi;
  window.opOpenCommandMenu = openCommandMenu;
  window.opCloseCommandMenu = () => closeCommandMenu(true);
  window.opIssueQuickOrder = issueDraftOrder;
  // ⚡ v13.260 (M1): менеджер автономного управления выдаёт приказы через
  //    ТОТ ЖЕ путь, что и игрок (issueOneOrder → createOrder → доставка).
  window.opIssueOneOrder = issueOneOrder;
  window.opOperationalUiState = state;
  // Expose the live sector-fire draft to the campaign-map renderer so selected
  // control hexes are highlighted while the player is picking them.
  window.uxGetSectorDraftHexes = function () {
    if (!state.menuOpen || state.mapPick !== 'sector' || !state.draft) return [];
    return (state.draft.targetHexes || []).map(point => ({ col: Number(point.col), row: Number(point.row) }))
      .filter(point => Number.isFinite(point.col) && Number.isFinite(point.row));
  };
  // ⚡ v13.167 (п.4): приказ «✂️ Перерезать пути» — выбранные гексы и подсказка,
  //    КУДА можно поставить следующий. Раньше карта во время выбора гексов
  //    никак не подсвечивалась, и было непонятно, какие гексы уже перерезаны.
  window.uxGetCutPathsDraftHexes = function () {
    if (!state.menuOpen || state.mapPick !== 'cutpaths' || !state.draft) return null;
    const keys = opDraftCutHexKeys(state.draft);
    const toPoint = key => {
      const [col, row] = String(key).split(',').map(Number);
      return (Number.isFinite(col) && Number.isFinite(row)) ? { col, row } : null;
    };
    const chosen = keys.map(toPoint).filter(Boolean);
    const keySet = new Set(keys);
    const selected = (state.selectedUnitId != null) ? (units()[state.selectedUnitId] || null) : null;
    if (!selected || selected.col == null || selected.row == null ||
        !Number.isFinite(Number(selected.col)) || !Number.isFinite(Number(selected.row))) {
      return { chosen, candidates: [], unitHex: null };
    }
    const neighboursOf = (col, row) => {
      let list = [];
      try {
        list = (typeof getOpHexNeighbors === 'function') ? getOpHexNeighbors(col, row) : [];
      } catch (e) { list = []; }
      if (!list || !list.length) {
        list = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]
          .map(offset => ({ col: col + offset[0], row: row + offset[1] }));
      }
      return list
        .map(point => ({ col: Number(point && point.col), row: Number(point && point.row) }))
        .filter(point => Number.isFinite(point.col) && Number.isFinite(point.row))
        .filter(point => !keySet.has(point.col + ',' + point.row))
        .filter(point => {
          if (typeof isHexInPlayableArea !== 'function') return true;
          return isHexInPlayableArea(campaign() && campaign().scenario, point.col, point.row);
        });
    };
    let candidates = [];
    if (keys.length === 0) {
      // первая точка цепочки — рядом со взводом (он встанет на средний гекс)
      candidates = selected && selected.col != null && selected.row != null && Number.isFinite(Number(selected.col)) && Number.isFinite(Number(selected.row))
        ? neighboursOf(Number(selected.col), Number(selected.row)) : [];
    } else if (keys.length < 3) {
      const edges = keys.length === 1 ? [keys[0]] : [keys[0], keys[keys.length - 1]];
      const seen = new Set();
      edges.forEach(key => {
        const point = toPoint(key);
        if (!point) return;
        neighboursOf(point.col, point.row).forEach(candidate => {
          const candidateKey = candidate.col + ',' + candidate.row;
          if (seen.has(candidateKey)) return;
          seen.add(candidateKey);
          candidates.push(candidate);
        });
      });
    }
    return { chosen, candidates, unitHex: selected && selected.col != null && selected.row != null && Number.isFinite(Number(selected.col)) && Number.isFinite(Number(selected.row))
      ? { col: Number(selected.col), row: Number(selected.row) } : null };
  };
  window.toggleCommPanelBody = function () { state.commCollapsed = !state.commCollapsed; syncStageLayout(); };
  window.showWinchInfo = showWinchInfo;
  window.opStageLayoutSync = syncStageLayout;
  // ⚡ v13.254: expose stage control for tests / external callers.
  window.opSetStage = setStage;

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install);
  else install();
})();
