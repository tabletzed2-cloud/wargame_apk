// ⚡ BUILD-МАРКЕР: v13.291 — autonomous company command manager (M1 defend_zone, M2 capture_sector, M3 multi-company, M4 occupy_line+polish).
// ============================================================================
// ТЗ: docs/AUTO_COMMAND_COMPANY_SPEC.md (v2). M1 — менеджер defend_zone;
// M2 — задача capture_sector, РОЕ (5 контрактов), автопереключение
// «Сектор захвачен → закрепление» (§6.2) и кнопка «Снять автономию» (§11);
// M3 — несколько рот на общей зоне (ближайший гекс — своей роте, §14),
// уровень батальона (§17: подчинённые — все взводы рот, резерв —
// reserveUnitId) и поддержка (§10: позиция + prep/окопы + огонь по врагу
// в зоне; автопохода у поддержки нет).
//
// Ключевой принцип (§3): бот — «игрок-заместитель» ТОЛЬКО на уровне выдачи
// приказов. Он выпускает те же приказы через тот же конвейер
// (opIssueOneOrder → createOrder → существующая доставка/ретрансляция),
// исполнение — существующее (executeMoveOrder / 5 контрактов / end-state'ы).
// Никакой параллельной логики движения и боя.
//
// Всё опционально: нет hq.autoCommand → функции ничего не делают (§5).
// Новый код — только здесь; правок в executeMoveOrder/контакты/бой нет.
// ============================================================================

const AUTO_COMMAND_PLATOON_TYPES = ['infantry_platoon', 'bicycle_platoon', 'motorcycle_platoon',
  'engineer_platoon', 'recon_platoon'];

// §8: политика стопа по задаче. Последний элемент — терпеливое ожидание;
// выход на финальный «wait» сопровождается строкой «ждёт помощи игрока».
const AUTO_COMMAND_STALL_POLICY = {
  defend_zone: ['avoid', 'wait'],
  occupy_line: ['avoid', 'wait'],
  capture_sector: ['assault', 'avoid', 'wait'],
};

const AUTO_COMMAND_ACTIVE_STATUSES = ['active', 'delivering', 'queued', 'pending', 'waiting'];

// M3 (§10): поддержка (attachments) — «миномёты, ПТО, артиллерия — как их
// ни назовёт ростер»: типы + название на всякий случай.
const AUTO_COMMAND_SUPPORT_TYPES = ['mortar_battery', 'at_gun', 'tank_gun', 'artillery', 'artillery_battery', 'howitzer'];
const AUTO_COMMAND_SUPPORT_NAME_RE = /миномёт|миномет|противотанк|гаубиц|пушк|артиллер/i;

// Юнит пригоден в качестве приданных поддержки: не взвод и не штаб.
function autoCommandSupportCandidate(u) {
  if (!u || u.isDestroyed) return false;
  if (AUTO_COMMAND_PLATOON_TYPES.includes(u.type)) return false;
  if (['company_hq', 'battalion_hq', 'hq'].includes(u.type)) return false;
  return AUTO_COMMAND_SUPPORT_TYPES.includes(u.type) || AUTO_COMMAND_SUPPORT_NAME_RE.test(String(u.name || ''));
}

// ── Утилиты приказов ─────────────────────────────────────────────────────────

function autoCommandOrderTargetsUnit(order, unitId) {
  if (!order) return false;
  const targetId = value => (value === null || value === undefined || value === '') ? null : Number(value);
  const direct = targetId(order.toUnitId !== undefined ? order.toUnitId : (order.unitId !== undefined ? order.unitId : order.targetUnitId));
  if (Number.isInteger(direct) && direct === unitId) return true;
  if (order.type === 'company_order') {
    const recipients = Array.isArray(order.subUnitIdsAll) ? order.subUnitIdsAll : (order.subUnitIds || []);
    return recipients.some(value => targetId(value) === unitId);
  }
  return false;
}

// Все «живые» приказы, адресованные взводу, разделённые на авто- и ручные.
// Ручной = активный приказ БЕЗ autoIssued (§9.1: менеджер его не трогает).
function autoCommandOrdersFor(unitId) {
  const res = { auto: [], manual: [] };
  let list = [];
  try {
    list = (typeof getAllOrdersList === 'function') ? getAllOrdersList() : [];
  } catch (e) { list = []; }
  if (!list || !list.length) {
    const h = (typeof hardMode !== 'undefined' && hardMode) ? hardMode : {};
    list = [...(h.messengerQueue || []), ...(h.pendingOrders || []), ...(h.orders || [])];
  }
  list.forEach(order => {
    if (!order) return;
    if (!AUTO_COMMAND_ACTIVE_STATUSES.includes(String(order.status || '').toLowerCase())) return;
    if (!autoCommandOrderTargetsUnit(order, unitId)) return;
    (order.autoIssued ? res.auto : res.manual).push(order);
  });
  return res;
}

function autoCommandHasManualOrder(unitId) {
  return autoCommandOrdersFor(unitId).manual.length > 0;
}

// Активный авто-ПРИКАЗ ДВИЖЕНИЯ взвода (для issue-on-change: свой ли это гекс).
// Учитывает relay-путь: при отсутствии рации приказ едет company_order'ом
// (orderType 'move', статус pending/active) — его нельзя терять, иначе каждый
// тик отменял и переиздавал бы приказ, пока ретрансляция в пути (спам).
function autoCommandActiveAutoMove(unitId) {
  return autoCommandOrdersFor(unitId).auto.find(o =>
    (o.type === 'move' || o.orderType === 'move')) || null;
}

function autoCommandOrderTargetHex(order) {
  if (!order) return null;
  if (order.targetHex) return String(order.targetHex);
  const wps = order.waypoints || [];
  if (wps.length) {
    const last = wps[wps.length - 1];
    return `${last.col},${last.row}`;
  }
  return null;
}

function autoCommandCancelOrder(order) {
  if (!order) return false;
  try {
    order.status = 'cancelled';
    return true;
  } catch (e) { return false; }
}

// Отмена всех активных авто-приказов движения взвода (резерв/переназначение/снятие).
function autoCommandCancelAutoMove(unitId) {
  let n = 0;
  autoCommandOrdersFor(unitId).auto.forEach(o => {
    if ((o.type === 'move' || o.orderType === 'move') && autoCommandCancelOrder(o)) n++;
  });
  return n;
}

// ── Состав подчинённых (§5, О1) ──────────────────────────────────────────────
// По умолчанию — ростер (unit.rosterCompany, штампится при создании кампании);
// старые сейвы без поля — fallback на ближайший штаб (findParentCompany).
// Дельты игрока: members.extra / members.removed (ручные важнее ростера, О1).
function autoCommandSubordinates(hqId) {
  const hq = ((appData && appData.campaign && appData.campaign.opUnits) || [])[hqId];
  if (!hq) return [];
  const units = appData.campaign.opUnits || [];
  const rosterTag = hq.rosterCompany || null;
  const ids = [];
  const isBattalion = hq.type === 'battalion_hq';
  units.forEach((u, id) => {
    if (!u || id === hqId) return;
    if (!AUTO_COMMAND_PLATOON_TYPES.includes(u.type)) return;
    let belongs = false;
    if (isBattalion) {
      // M3 (§17): подчинённые батальона — взводы ВСЕХ рот (по типу) ± дельты О1.
      belongs = true;
    } else if (rosterTag && u.rosterCompany) belongs = (u.rosterCompany === rosterTag);
    else {
      // Старый сейв (нет штампа) — прежняя эвристика: ближайший штаб роты.
      try {
        if (typeof findParentCompany === 'function') belongs = (findParentCompany(u) === hq);
      } catch (e) { belongs = false; }
    }
    ids.push({ id, belongs });
  });
  const ac = hq.autoCommand || {};
  const members = ac.members || {};
  const removed = new Set((members.removed || []).map(Number));
  const extra = (members.extra || []).map(Number);
  const out = ids.filter(e => !removed.has(e.id) && (e.belongs || extra.includes(e.id)))
    .map(e => e.id);
  extra.forEach(id => { if (!out.includes(id) && units[id] && !removed.has(id)) out.push(id); });
  return out;
}

// M3 (§14): гексы, занятые назначениями ДРУГИХ включённых штабов (других
// рот/батальонов). Общий сектор размежёвывается: «ближайший гекс — своей
// роте», чужой план не перетираем; в stateHash — смена чужого плана будит тик.
function autoCommandClaims(hqId) {
  const claims = [];
  try {
    const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
    units.forEach((h, i) => {
      if (i === hqId || !h || !h.autoCommand || !h.autoCommand.enabled || h.isDestroyed) return;
      const plan = h.autoCommand.plan;
      if (!plan || !plan.assignments) return;
      // Значения assignments — это ГЕКСЫ (ключи — id подчинённых).
      Object.keys(plan.assignments).forEach(idKey => {
        const hexKey = plan.assignments[idKey];
        if (hexKey) claims.push(`${i}:${hexKey}`);
      });
    });
  } catch (e) { /* нет данных — занятости нет */ }
  return claims.sort();
}

// M3 (§14/§17): включённый штаб батальона, которому принадлежит взвод
// (подчинённые батальона — все взводы рот). -1 — нет такого штаба.
function autoCommandBattalionOwner(unitId) {
  try {
    const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
    for (let i = 0; i < units.length; i++) {
      const h = units[i];
      if (!h || h.type !== 'battalion_hq' || !h.autoCommand || !h.autoCommand.enabled || h.isDestroyed) continue;
      if (autoCommandSubordinates(i).indexOf(unitId) >= 0) return i;
    }
  } catch (e) { /* ignore */ }
  return -1;
}

// ── Чистая функция: состояние → план (§6.1, §7) ─────────────────────────────
// НЕ создаёт приказов и НЕ мутирует состояние — только читает и считает.
function evaluateAutoCommand(hq, hqId) {
  const plan = { assignments: {}, reserve: [], skips: {}, stateHash: '' };
  if (!hq || !hq.autoCommand || !hq.autoCommand.enabled) return plan;
  const ac = hq.autoCommand;
  plan.task = ac.task || 'defend_zone';
  const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
  const zone = (Array.isArray(ac.hexes) ? ac.hexes : []).map(String);
  const zoneSet = new Set(zone);

  // Занятость целевых гексов: обнаруженный враг стоит на гексе зоны (§7).
  const enemyKeys = new Set();
  ((appData && appData.campaign && appData.campaign.enemyOpUnits) || []).forEach(e => {
    if (!e || e.isDestroyed || e.col == null || e.row == null) return;
    if (e.detected !== true) return; // видим только обнаруженных
    const key = `${e.col},${e.row}`;
    if (zoneSet.has(key)) enemyKeys.add(key);
  });

  const hqKey = (hq.col != null && hq.row != null) ? `${hq.col},${hq.row}` : null;
  const memberIds = autoCommandSubordinates(hqId);
  // Для окопов под гексом (§6.2.3 «окопы — free»): не копаем под врагом.
  plan.enemyKeys = enemyKeys;
  const claims = autoCommandClaims(hqId);
  const claimedSet = new Set(claims.map(entry => entry.slice(entry.indexOf(':') + 1)));

  // 1. Фильтры доступности/override (§9): noAuto, бой, ручной приказ.
  const eligible = [];
  memberIds.forEach(id => {
    const u = units[id];
    if (!u || u.isDestroyed || u.hidden || u.col == null || u.row == null) { plan.skips[id] = 'unavailable'; return; }
    if (u.noAuto) { plan.skips[id] = 'noAuto'; return; }
    if (u.isInBattle) { plan.skips[id] = 'battle'; return; }
    if (autoCommandHasManualOrder(id)) { plan.skips[id] = 'manual'; return; }
    // M3 (§14/§17): приоритет эшелона — включённый батальон закрепляет за
    // собой все взводы рот; компания его членов не трогает.
    if (hq.type !== 'battalion_hq' && autoCommandBattalionOwner(id) >= 0) { plan.skips[id] = 'battalion'; return; }
    eligible.push(id);
  });

  // 2. Резерв: рота (О5) — счётчик 0..2, ближайшие к штабу без приказа;
  //    батальон (§17) — резерв назначает ИГРОК (reserveUnitId), бот не выбирает.
  const withPos = eligible.filter(id => units[id].col != null);
  let reserve;
  if (hq.type === 'battalion_hq') {
    const ru = Number(ac.reserveUnitId);
    // ⚡ п.9 (c): резерв батальона назначает ИГРОК (§17) — бот его не трогает
    //    даже при враге в зоне; «на помощь» выходит резерв роты (ветка ниже).
    reserve = (Number.isInteger(ru) && withPos.indexOf(ru) >= 0) ? [ru] : [];
  } else {
    const reserveCount = Math.max(0, Math.min(2, Number(ac.reserve) || 0));
    withPos.sort((a, b) => {
      const da = getOpHexDistance(hq.col, hq.row, units[a].col, units[a].row);
      const db = getOpHexDistance(hq.col, hq.row, units[b].col, units[b].row);
      return da - db || a - b;
    });
    // ⚡ п.9 (c): обнаруженный враг в зоне → резервный взвод идёт на помощь
    //    (входит в назначения); без угрозы — остаётся резервом у штаба.
    reserve = enemyKeys.size ? [] : withPos.slice(0, reserveCount);
  }
  plan.reserve = reserve;
  reserve.forEach(id => { plan.skips[id] = 'reserve'; });
  const movers = withPos.filter(id => reserve.indexOf(id) < 0);

  // 3. Назначения (§6.1/§6.2):
  //    defend/occupy — жадный «ближайший свободный» (гекс с обнаруженным врагом
  //    исключён, M1-правило); лимита стакинга нет (О2).
  //    capture_sector — целевые ВСЕ гексы сектора (§6.2.4: занятый врагом гекс
  //    тоже назначается — контакт решает РОЕ-контракт приказа); гекс, где уже
  //    стоят СВОИ, из кандидатов исключается — каждый занимает свой гекс,
  //    иначе сектор никогда не «захвачен». Стоящий на своём гексе взвод
  //    привязывается к нему (на гексе → окопы, без перевыдачи движения).
  const isCapture = ac.task === 'capture_sector';
  const ownOnZone = new Set();
  // M3 (§14): «свои» — ЛЮБОЙ живой наш взвод (не только ростер этого штаба):
  // гекс, занятый соседней ротой, не переназначается и двигает «захвачен».
  units.forEach(u => {
    if (!u || u.isDestroyed || u.hidden || u.col == null || u.row == null) return;
    if (!AUTO_COMMAND_PLATOON_TYPES.includes(u.type)) return;
    const key = `${u.col},${u.row}`;
    if (zoneSet.has(key)) ownOnZone.add(key);
  });
  // M3 (§14): занятые назначениями других штабов гексы не предлагаем —
  // ближайший свободный гекс достаётся «своей» роте (без наложений).
  const candidates = (isCapture
    ? zone.filter(key => !ownOnZone.has(key) && !claimedSet.has(key))
    : zone.filter(key => !enemyKeys.has(key) && !claimedSet.has(key)));
  const isOccupy = ac.task === 'occupy_line';
  if (isOccupy) {
    // M4 (§6.3): «Занять линию» — гексы заполняются В ПОРЯДКЕ, выбранным
    // игроком (линия фронта), а не жадным «ближайший свободный». На своём
    // гексе зоны взвод закрепляется (уже на линии); занятые/чужие/с врагом —
    // пропускаются, остальные левые взводы ждут (zoneBlocked).
    const free = [];
    movers.forEach(id => {
      const u = units[id];
      const ownKey = `${u.col},${u.row}`;
      if (zoneSet.has(ownKey) && ownOnZone.has(ownKey)) plan.assignments[id] = ownKey;
      else free.push(id);
    });
    zone.forEach(key => { // zone — порядок гексов игрока
      if (!free.length) return;
      if (ownOnZone.has(key) || claimedSet.has(key) || enemyKeys.has(key)) return;
      const parts = key.split(',').map(Number);
      let bi = 0, bd = Infinity;
      free.forEach((id, i) => {
        const u = units[id];
        const d = getOpHexDistance(u.col, u.row, parts[0], parts[1]);
        if (d < bd) { bd = d; bi = i; }
      });
      plan.assignments[free.splice(bi, 1)[0]] = key;
    });
    free.forEach(id => { plan.skips[id] = zone.length ? 'zoneBlocked' : 'nozone'; });
  } else {
  movers.forEach(id => {
    const u = units[id];
    const ownKey = `${u.col},${u.row}`;
    if (isCapture && zoneSet.has(ownKey) && ownOnZone.has(ownKey)) {
      plan.assignments[id] = ownKey; // занятый своими гекс сектора — закреплён за ним
      return;
    }
    if (!candidates.length) { plan.skips[id] = zone.length ? 'zoneBlocked' : 'nozone'; return; }
    let best = null;
    let bestDist = Infinity;
    candidates.forEach(key => {
      const [c, r] = key.split(',').map(Number);
      const d = getOpHexDistance(u.col, u.row, c, r);
      if (d < bestDist) { bestDist = d; best = key; }
    });
    plan.assignments[id] = best;
  });
  }

  // §6.2.3: все гексы сектора заняты своими → «Сектор захвачен»
  // (автопереход в defend_zone делает тик, здесь — чистый признак).
  plan.captured = isCapture && zone.length > 0 && zone.every(key => ownOnZone.has(key));

  // 4. stateHash (§7): зона, враги в зоне, состав + их активные приказы, штаб.
  const memberFlags = memberIds.slice().sort((a, b) => a - b).map(id => {
    const u = units[id];
    const active = autoCommandOrdersFor(id);
    return [id,
      u ? `${u.col},${u.row}` : 'dead',
      plan.skips[id] || '',
      u && u.noAuto ? 1 : 0,
      active.auto.length,
      autoCommandOrderTargetHex(autoCommandActiveAutoMove(id)) || ''];
  });
  // ⚡ п.9 (b): поддержка (минбат, ПТО, гаубицы) — бот привязывает сам, если
  //    игрок ничего не приданныл: без attachments support-tick молчит (§10).
  //    Один раз на конфигурацию (`_autoAttached`), чтобы «снять» игроком не
  //    пере-прикреплялось каждый тик.
  if ((!Array.isArray(ac.attachments) || !ac.attachments.length) && !ac._autoAttached) {
    let pick = -1, bd = Infinity;
    units.forEach((u, id) => {
      if (id === hqId) return;
      // typeof-guard: тесты грузят функции точечно и могут не включать хелпер.
      if (typeof autoCommandSupportCandidate !== 'function' || !autoCommandSupportCandidate(u)) return;
      if (u.isDestroyed || u.isInBattle || u.col == null || u.row == null) return;
      if (hq.type !== 'battalion_hq' && hq.rosterCompany && u.rosterCompany && u.rosterCompany !== hq.rosterCompany) return;
      const d = getOpHexDistance(hq.col, hq.row, u.col, u.row);
      if (d < bd) { bd = d; pick = id; }
    });
    if (pick >= 0) {
      ac.attachments = [pick];
      ac.attachmentPositions = Object.assign({}, ac.attachmentPositions);
      ac.attachmentPositions[String(pick)] = `${units[pick].col},${units[pick].row}`;
      ac._autoAttached = true;
      try { if (typeof log === 'function') log(`🤖 Поддержка «${units[pick].name}» привязана ботом к позиции (${units[pick].col},${units[pick].row}) — подготовка и огонь по врагу в зоне.`); } catch (e) {}
    }
  }

  plan.stateHash = JSON.stringify([
    zone.slice().sort(),
    Array.from(enemyKeys).sort(),
    hqKey,
    reserve.slice().sort(),
    memberFlags,
    claims,                     // M3: занятость чужими штабами → переиздание
    ac.task || 'defend_zone',   // смена задачи игроком → новый хеш → тик отрабатывает
    ac.roe || 'hold'            // смена РОЕ → переиздание с новым контрактом
  ]);
  return plan;
}

// ── Выдача приказа через СТАНДАРТНЫЙ путь игрока (§3) ───────────────────────
// behavior = РОЕ задачи (5 контрактов §5): подход к цели и реакция на контакт
// определяются контрактом; при roe 'hold' (по умолчанию) — окопы по прибытию.
function autoCommandIssueMove(unitId, hexKey, task, roe) {
  if (typeof opIssueOneOrder !== 'function') return null;
  const [col, row] = String(hexKey).split(',').map(Number);
  const behavior = roe || 'hold';
  return opIssueOneOrder(unitId, 'move', {
    waypoints: [{ col, row }],
    behavior,
    // ⚡ п.9 (a): закрепление бота — с галочками «окопаться/расчистка»:
    //    взвод готовит позицию и стреляет по готовности (как п.10 у игрока).
    ...(behavior === 'hold' ? { holdDigIn: true, holdPrep: true } : {}),
    autoIssued: true,            // бот: политика стопа §8, override §9
    autoCommandTask: task || 'defend_zone'
  }, null);
}

// ── Окопы на занятом гексе (§6.2.3 «окопы — free») ──────────────────────────
// Взвод стоит на назначенном гексе, окопов нет → штатный авто-dig
// (тот же паттерн, что end-state hold в opApplyMoveOrderEndState).
// Не копаем: под обнаруженным врагом, под ручным/боевым пропуском (их
// ветка tick сюда не приходит), если окопы уже есть или dig уже активен.
function autoCommandEnsureDig(unitId, plan) {
  try {
    const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
    const u = units[unitId];
    if (!u || u.isDestroyed || u.col == null || u.row == null) return false;
    const hexKey = `${u.col},${u.row}`;
    if (plan && plan.enemyKeys && plan.enemyKeys.has(hexKey)) return false; // враг на гексе — сначала бой
    const hx = (appData.campaign.opMapGrid || {})[hexKey];
    const dug = !!(hx && Array.isArray(hx.markers) && hx.markers.includes('trenches'));
    if (dug) return false;
    if (typeof hardMode === 'undefined' || !hardMode || !Array.isArray(hardMode.orders)) return false;
    const already = hardMode.orders.some(o => o && AUTO_COMMAND_ACTIVE_STATUSES.includes(String(o.status || '').toLowerCase()) &&
      Number(o.toUnitId) === unitId && o.type === 'dig_in');
    if (already) return false;
    hardMode.orders.push({
      id: `auto-dig-${unitId}-${Number(appData.campaign.currentTurn) || 1}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'dig_in', toUnitId: unitId, status: 'active',
      targetHex: hexKey, originalHex: hexKey,
      turnIssued: Number(appData.campaign.currentTurn) || 1,
      autoIssued: true, autoCommandTask: (plan && plan.task) || 'defend_zone', behavior: 'hold'
    });
    try { if (typeof log === 'function') log(`🕳️ [${u.name}] Принимается к окопыванию на гексе (${hexKey}) — 3 хода.`); } catch (e) {}
    return true;
  } catch (e) { return false; }
}

// ── Снятие автономии (§12: штаб уничтожен) ──────────────────────────────────
function releaseAutoCommand(hqId, reason) {
  const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
  const hq = units[hqId];
  if (!hq || !hq.autoCommand) return;
  const ac = hq.autoCommand;
  if (!ac.enabled) return;
  ac.enabled = false;
  ac.plan = { assignments: {}, reserve: [], stateHash: null };
  const memberIds = autoCommandSubordinates(hqId);
  let released = 0;
  memberIds.forEach(id => {
    const u = units[id];
    if (!u || u.isDestroyed) return;
    autoCommandCancelAutoMove(id);
    // §12: «взводы получают hold и ждут игрока» — штатный приказ удержания.
    try {
      if (typeof opIssueOneOrder === 'function') opIssueOneOrder(id, 'hold', {}, null);
    } catch (e) { /* нет связи/штаба — позиция и так удерживается */ }
    released++;
  });
  try {
    if (typeof log === 'function') {
      log(`🤖 Штаб роты: автономия снята (${reason}) — ${released} взвод(ов) ждут игрока.`);
    }
  } catch (e) {}
}

// ── «Снять автономию» кнопкой игрока (§11) ──────────────────────────────────
// В отличие от гибели штаба (§12: взводы получают hold): здесь игрок просто
// выключает флаг — авто-приказы ОТМЕНЯЮТСЯ, взводы переходят под ручное
// управление (без навязанных приказов).
function opAutoCommandDisable(hqId) {
  const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
  const hq = units[hqId];
  if (!hq || !hq.autoCommand || !hq.autoCommand.enabled) return 0;
  hq.autoCommand.enabled = false;
  hq.autoCommand.plan = { assignments: {}, reserve: [], stateHash: null };
  const memberIds = autoCommandSubordinates(hqId);
  let cancelled = 0;
  memberIds.forEach(id => { cancelled += autoCommandCancelAutoMove(id); });
  try {
    if (typeof log === 'function') {
      log(`🤖 Штаб роты: автономия снята игроком — ${cancelled} авто-приказ(ов) отменено, взводы под ручным управлением.`);
    }
  } catch (e) {}
  try { if (typeof saveData === 'function') saveData(); } catch (e) {}
  try { if (typeof renderActiveOrders === 'function') renderActiveOrders(); } catch (e) {}
  try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
  return cancelled;
}

// ── Тик менеджера (§7): issue-on-change, раз в ход, в начале своего хода ────
function runAutoCommandTick() {
  try {
    if (typeof appData === 'undefined' || !appData || !appData.campaign) return;
    const units = appData.campaign.opUnits || [];
    units.forEach((hq, hqId) => {
      if (!hq || (hq.type !== 'company_hq' && hq.type !== 'battalion_hq')) return;
      if (!hq.autoCommand || !hq.autoCommand.enabled) return;
      if (hq.isDestroyed) { releaseAutoCommand(hqId, 'штаб роты уничтожен'); return; }

      let plan = evaluateAutoCommand(hq, hqId);
      // §6.2.3: все гексы сектора заняты своими → лог «Сектор захвачен»
      // и автопереход задачи в defend_zone на тех же гексах (окопы — free).
      // Выполняется ДО проверки хеша: смена задачи меняет хеш (task в stateHash).
      if (plan.captured) {
        hq.autoCommand.task = 'defend_zone';
        try { if (typeof log === 'function') log('🤖 Штаб роты: Сектор захвачен → закрепление.'); } catch (e) {}
        plan = evaluateAutoCommand(hq, hqId);
      }
      const stored = hq.autoCommand.plan && hq.autoCommand.plan.stateHash;
      if (stored != null && stored === plan.stateHash) return; // не изменилось — no-op

      let issued = 0;
      let cancelled = 0;

      // Резерв: прежние авто-приказы движения снимаем (§6.1.2 — без приказа).
      plan.reserve.forEach(id => { cancelled += autoCommandCancelAutoMove(id); });

      // Назначения: выдать/заменить только тем, чьё назначение реально изменилось.
      Object.keys(plan.assignments).forEach(key => {
        const id = Number(key);
        const hexKey = plan.assignments[key];
        const u = units[id];
        if (!u || plan.skips[id]) return;
        if (`${u.col},${u.row}` === hexKey) {
          // Уже на назначенном гексе: убираем устаревший авто-приказ с ДРУГИМ
          // назначением (юнит вернулся «домой») и берёмся за окопы (§6.2.3).
          const activeHere = autoCommandActiveAutoMove(id);
          if (activeHere && autoCommandOrderTargetHex(activeHere) !== hexKey && autoCommandCancelOrder(activeHere)) cancelled++;
          if (autoCommandEnsureDig(id, plan)) issued++;
          return;
        }
        const active = autoCommandActiveAutoMove(id);
        if (active) {
          const sameTarget = autoCommandOrderTargetHex(active) === hexKey;
          const sameRoe = String(active.behavior || 'hold') === String(hq.autoCommand.roe || 'hold');
          if (sameTarget && sameRoe) return;          // идёт туда же с тем же контрактом
          if (autoCommandCancelOrder(active)) cancelled++; // сменилось назначение ИЛИ РОЕ
        }
        try {
          if (autoCommandIssueMove(id, hexKey, hq.autoCommand.task, hq.autoCommand.roe)) issued++;
        } catch (e) {
          try { if (typeof log === 'function') log(`🤖 Штаб роты: не удалось отдать приказ взводу #${id} (${e && e.message}).`); } catch (e2) {}
        }
      });

      // Пересчитываем ход ПОСЛЕ выдачи: хеш отражает новое состояние приказов.
      const finalPlan = evaluateAutoCommand(hq, hqId);
      hq.autoCommand.plan = {
        assignments: finalPlan.assignments,
        reserve: finalPlan.reserve,
        stateHash: finalPlan.stateHash
      };

      if (issued > 0 || cancelled > 0) {
        const working = Object.keys(finalPlan.assignments).length;
        const manual = Object.values(finalPlan.skips).filter(r => r === 'manual').length;
        const battle = Object.values(finalPlan.skips).filter(r => r === 'battle').length;
        try {
          if (typeof log === 'function') {
            log(`🤖 Штаб роты: план обновлён — ${issued > 0 ? `выдано ${issued}` : 'без новой выдачи'}` +
              `${cancelled > 0 ? `, снято ${cancelled}` : ''}; в работе ${working}` +
              `${manual ? `, под ручным ${manual}` : ''}${battle ? `, в бою ${battle}` : ''}.`);
          }
        } catch (e) {}
        try { if (typeof saveData === 'function') saveData(); } catch (e) {}
        try { if (typeof renderActiveOrders === 'function') renderActiveOrders(); } catch (e) {}
        try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
      }
    });
    // M3 (§10): огневые приказы поддержки — после планов (зона уже у штабов).
    autoCommandSupportTick();
  } catch (e) {
    try { if (typeof console !== 'undefined') console.warn('runAutoCommandTick:', e && e.message); } catch (e2) {}
  }
}

// ── M3 (§10): поддержка — огневые приказы приданных подразделений ────────────
// Менеджер НЕ двигает поддержку (автопохода нет): стоя на своей позиции
// (назначенной один раз при прикреплении) она получает prep_positions/окопы,
// а при обнаруженном враге в зоне штаба — артудар по СУЩЕСТВУЮЩЕЙ форме
// заказа (лимиты/очередь — те же, что у игрока).
function autoCommandSupportTick() {
  try {
    if (typeof appData === 'undefined' || !appData || !appData.campaign) return;
    const units = appData.campaign.opUnits || [];
    let changed = false;
    units.forEach((hq, hqId) => {
      if (!hq || (hq.type !== 'company_hq' && hq.type !== 'battalion_hq')) return;
      if (!hq.autoCommand || !hq.autoCommand.enabled || hq.isDestroyed) return;
      const ac = hq.autoCommand;
      const atts = (Array.isArray(ac.attachments) ? ac.attachments : [])
        .map(Number).filter(id => Number.isInteger(id) && units[id]);
      if (!atts.length) return;
      const zone = (Array.isArray(ac.hexes) ? ac.hexes : []).map(String);
      const zoneSet = new Set(zone);

      // 1) Расчистка: поддержка стоит на СВОЕЙ позиции и без активных prep/dig.
      atts.forEach(id => {
        const u = units[id];
        if (!u || u.isDestroyed || u.col == null || u.row == null) return;
        const pos = (ac.attachmentPositions || {})[String(id)];
        if (!pos || `${u.col},${u.row}` !== String(pos)) return;
        try {
          const mine = autoCommandOrdersFor(id);
          const busy = mine.auto.concat(mine.manual).some(o => o &&
            (o.type === 'prep_positions' || o.type === 'dig_in') &&
            AUTO_COMMAND_ACTIVE_STATUSES.includes(String(o.status || '').toLowerCase()));
          if (busy) return;
          if (typeof opIssueOneOrder === 'function') {
            opIssueOneOrder(id, 'prep_positions', { targetHex: `${u.col},${u.row}` });
            changed = true;
            try { if (typeof log === 'function') log(`🤖 Поддержка «${u.name}»: расчистка позиции (${u.col},${u.row}).`); } catch (e2) {}
          }
        } catch (e2) { /* нет связи/штаба — позиция и так удерживается */ }
      });

      // 2) Огневой приказ: обнаруженный враг в зоне + лимиты артударов (4).
      if (typeof canIssueArtilleryStrike !== 'function' || !canIssueArtilleryStrike()) return;
      if (typeof hardMode === 'undefined' || !hardMode || !Array.isArray(hardMode.orders)) return;
      const strikes = hardMode.orders.filter(o => o && o.type === 'artillery_strike');
      const activeStrikes = strikes.filter(o => AUTO_COMMAND_ACTIVE_STATUSES.includes(String(o.status || '').toLowerCase()));
      const enemyHexes = [];
      ((appData.campaign.enemyOpUnits) || []).forEach(e => {
        if (!e || e.isDestroyed || e.detected !== true || e.col == null || e.row == null) return;
        const key = `${e.col},${e.row}`;
        if (zoneSet.has(key) && enemyHexes.indexOf(key) < 0) enemyHexes.push(key);
      });
      if (!enemyHexes.length) return;
      // Ближайший к штабу гекс с обнаруженным врагом.
      let target = enemyHexes[0];
      let bestD = Infinity;
      enemyHexes.forEach(key => {
        const parts = key.split(',').map(Number);
        const d = (hq.col != null && hq.row != null) ? getOpHexDistance(hq.col, hq.row, parts[0], parts[1]) : 0;
        if (d < bestD) { bestD = d; target = key; }
      });
      // Не дублировать: активный удар уже назначен на этот гекс.
      if (activeStrikes.some(o => String(o.targetHex) === target)) return;
      const duration = 20; // как в форме по умолчанию: пристрелка + 1 интервал
      const unitsNeeded = Math.floor((duration - 10) / 10);
      const reservedNow = activeStrikes.reduce((sum, o) => sum +
        Math.max(0, (Number(o.artilleryUnitsReserved) || Math.floor(((Number(o.artilleryDurationMin) || 20) - 10) / 10)) -
          (Number(o.artilleryUnitsFired) || 0)), 0);
      const used = Number(appData.campaign.artilleryStrikesUsed) || 0;
      if (used + reservedNow + unitsNeeded > 4) return;
      hardMode.orders.push({
        id: Date.now() + Math.random(),
        fromUnitId: hqId,
        toUnitId: -1, // не адресован ни одному отряду (форма заказа)
        type: 'artillery_strike',
        targetHex: target,
        status: 'active',
        issueTurn: Number(appData.campaign.currentTurn) || 1,
        behavior: 'hold',
        waypoints: [],
        startHex: null,
        targetDistance: null,
        subUnitIds: [],
        ignoreArmor: true,
        startTimeMin: null, // начнётся в следующем ходу (как в форме без времени)
        artilleryDurationMin: duration,
        artilleryElapsedMinutes: 0,
        artilleryUnitsReserved: unitsNeeded,
        artilleryUnitsFired: 0,
        artilleryLastStepTurn: Number(appData.campaign.currentTurn) || 1
      });
      changed = true;
      try { if (typeof log === 'function') log(`🤖 Штаб: огневой приказ по гексу (${target}) — обнаружен враг в зоне (§10).`); } catch (e2) {}
    });
    if (changed) {
      try { if (typeof saveData === 'function') saveData(); } catch (e) {}
      try { if (typeof renderActiveOrders === 'function') renderActiveOrders(); } catch (e) {}
    }
  } catch (e) {
    try { if (typeof console !== 'undefined') console.warn('autoCommandSupportTick:', e && e.message); } catch (e2) {}
  }
}

// ── Политика стопа для авто-приказов (§8) ───────────────────────────────────
// Вызывается из executeMoveOrder ВМЕСТО постановки stallDecision=true, когда
// приказ autoIssued: игрок не спрашивается, решение берёт политика задачи.
// Ручные приказы (!autoIssued) сюда не попадают — их порядок не меняется.
function autoResolveStallOrder(order) {
  if (!order || !order.autoIssued) return false;
  const task = order.autoCommandTask || 'defend_zone';
  const seq = AUTO_COMMAND_STALL_POLICY[task] || AUTO_COMMAND_STALL_POLICY.defend_zone;
  const step = Math.max(0, Number(order.autoStallStep) || 0);
  const action = seq[Math.min(step, seq.length - 1)];
  order.autoStallStep = step + 1;

  let who = 'взвод';
  try {
    const u = (appData.campaign.opUnits || [])[Number(order.toUnitId)];
    if (u) who = u.name;
  } catch (e) {}

  const finalWait = action === 'wait' && step >= seq.length - 1;
  try {
    if (typeof log === 'function') {
      if (finalWait) {
        log(`🤖 Штаб роты: ждёт помощи игрока — ${who} не может продвинуться (политика задачи «${task}»).`);
      } else if (action === 'wait') {
        log(`🤖 [${who}] Приказ продолжен: ЖДАТЬ — терпеливое ожидание (политика задачи «${task}»).`);
      } else if (action === 'assault') {
        log(`🤖 [${who}] Приказ продолжен: ШТУРМ — политика задачи «${task}».`);
      } else {
        log(`🤖 [${who}] Приказ продолжен: ОБХОД — политика задачи «${task}».`);
      }
    }
  } catch (e) {}

  try {
    if (typeof resolveStallOrder === 'function') resolveStallOrder(order.id, action, null);
  } catch (e) { return false; }
  return true;
}

// ── Строка статуса для панели штаба (§11) ───────────────────────────────────
function autoCommandStatusLine(hqId) {
  const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
  const hq = units[hqId];
  if (!hq || !hq.autoCommand || !hq.autoCommand.enabled) return null;
  const ac = hq.autoCommand;
  const memberIds = autoCommandSubordinates(hqId);
  let working = 0, manual = 0, battle = 0, noAuto = 0;
  memberIds.forEach(id => {
    const u = units[id];
    if (!u || u.isDestroyed) return;
    if (u.noAuto) { noAuto++; return; }
    if (u.isInBattle) { battle++; return; }
    if (autoCommandHasManualOrder(id)) { manual++; return; }
    working++;
  });
  const taskLabel = ac.task === 'capture_sector' ? 'захват сектора'
    : ac.task === 'occupy_line' ? 'занять позиции' : 'закрепиться в зоне';
  const zoneN = (ac.hexes || []).length;
  return `🤖 Автономно: ${taskLabel}${zoneN ? ` · ${zoneN} гекс(ов) зоны` : ''}` +
    ` · ${working} в работе${manual ? ` · ${manual} под ручным` : ''}` +
    `${battle ? ` · ${battle} в бою` : ''}${noAuto ? ` · ${noAuto} ✋` : ''}`;
}

// К какому ВКЛЮЧЁННОМУ авто-штабу относится взвод (-1 — ни к какому).
// Для чипа 🤖/✋ в карточке взвода (§11).
function autoCommandHqFor(unitId) {
  const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
  const u = units[unitId];
  if (!u) return -1;
  for (let i = 0; i < units.length; i++) {
    const h = units[i];
    if (!h || (h.type !== 'company_hq' && h.type !== 'battalion_hq') || !h.autoCommand || !h.autoCommand.enabled || h.isDestroyed) continue;
    try {
      if (autoCommandSubordinates(i).includes(unitId)) return i;
    } catch (e) {}
  }
  return -1;
}

// Клик по тумблеру в карточке взвода: переключить ✋ и обновить отображение.
function opAutoToggleNoAuto(unitId) {
  autoCommandToggleNoAuto(unitId);
  try {
    if (typeof showOpUnitInfoPopup === 'function') {
      const u = (appData && appData.campaign && appData.campaign.opUnits || [])[unitId];
      if (u) showOpUnitInfoPopup(u);
    }
  } catch (e) {}
  try { if (typeof redrawOperationalMap === 'function') redrawOperationalMap(); } catch (e) {}
}

// Тумблер «✋ Взвод под моим управлением» (§9.3) — для карточки взвода.
function autoCommandToggleNoAuto(unitId) {
  const units = (appData && appData.campaign && appData.campaign.opUnits) || [];
  const u = units[unitId];
  if (!u) return false;
  u.noAuto = !u.noAuto;
  try {
    if (typeof log === 'function') {
      log(u.noAuto ? `✋ ${u.name}: выведен из-под автономного управления.` : `🤖 ${u.name}: вернулся под автономное управление штаба.`);
    }
  } catch (e) {}
  try { if (typeof saveData === 'function') saveData(); } catch (e) {}
  return u.noAuto;
}
