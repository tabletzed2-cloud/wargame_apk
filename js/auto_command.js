// ⚡ BUILD-МАРКЕР: v13.259 — autonomous company command manager (M1 defend_zone).
// ============================================================================
// ТЗ: docs/AUTO_COMMAND_COMPANY_SPEC.md (v2). M1 — менеджер defend_zone.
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
function autoCommandActiveAutoMove(unitId) {
  return autoCommandOrdersFor(unitId).auto.find(o =>
    (o.type === 'move' || o.orderType === 'move') &&
    String(o.status || '').toLowerCase() === 'active') || null;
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
  units.forEach((u, id) => {
    if (!u || id === hqId) return;
    if (!AUTO_COMMAND_PLATOON_TYPES.includes(u.type)) return;
    let belongs = false;
    if (rosterTag && u.rosterCompany) belongs = (u.rosterCompany === rosterTag);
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

// ── Чистая функция: состояние → план (§6.1, §7) ─────────────────────────────
// НЕ создаёт приказов и НЕ мутирует состояние — только читает и считает.
function evaluateAutoCommand(hq, hqId) {
  const plan = { assignments: {}, reserve: [], skips: {}, stateHash: '' };
  if (!hq || !hq.autoCommand || !hq.autoCommand.enabled) return plan;
  const ac = hq.autoCommand;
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

  // 1. Фильтры доступности/override (§9): noAuto, бой, ручной приказ.
  const eligible = [];
  memberIds.forEach(id => {
    const u = units[id];
    if (!u || u.isDestroyed || u.hidden || u.col == null || u.row == null) { plan.skips[id] = 'unavailable'; return; }
    if (u.noAuto) { plan.skips[id] = 'noAuto'; return; }
    if (u.isInBattle) { plan.skips[id] = 'battle'; return; }
    if (autoCommandHasManualOrder(id)) { plan.skips[id] = 'manual'; return; }
    eligible.push(id);
  });

  // 2. Резерв (О5): счётчик 0..2 — ближайшие к штабу, без приказа (§6.1.2).
  const reserveCount = Math.max(0, Math.min(2, Number(ac.reserve) || 0));
  const withPos = eligible.filter(id => units[id].col != null);
  withPos.sort((a, b) => {
    const da = getOpHexDistance(hq.col, hq.row, units[a].col, units[a].row);
    const db = getOpHexDistance(hq.col, hq.row, units[b].col, units[b].row);
    return da - db || a - b;
  });
  const reserve = withPos.slice(0, reserveCount);
  plan.reserve = reserve;
  reserve.forEach(id => { plan.skips[id] = 'reserve'; });
  const movers = withPos.slice(reserveCount);

  // 3. Жадное назначение: ближайший гекс зоны, не занятый обнаруженным врагом.
  //    Лимита стакинга нет (О2) — «свой» гекс не считается занятым.
  const freeZone = zone.filter(key => !enemyKeys.has(key));
  movers.forEach(id => {
    const u = units[id];
    if (!freeZone.length) { plan.skips[id] = zone.length ? 'zoneBlocked' : 'nozone'; return; }
    let best = null;
    let bestDist = Infinity;
    freeZone.forEach(key => {
      const [c, r] = key.split(',').map(Number);
      const d = getOpHexDistance(u.col, u.row, c, r);
      if (d < bestDist) { bestDist = d; best = key; }
    });
    plan.assignments[id] = best;
  });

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
  plan.stateHash = JSON.stringify([
    zone.slice().sort(),
    Array.from(enemyKeys).sort(),
    hqKey,
    reserve.slice().sort(),
    memberFlags
  ]);
  return plan;
}

// ── Выдача приказа через СТАНДАРТНЫЙ путь игрока (§3) ───────────────────────
function autoCommandIssueMove(unitId, hexKey, task) {
  if (typeof opIssueOneOrder !== 'function') return null;
  const [col, row] = String(hexKey).split(',').map(Number);
  return opIssueOneOrder(unitId, 'move', {
    waypoints: [{ col, row }],
    behavior: 'hold',            // прибытие → авто-окопы (end-state hold, §6.1.4)
    autoIssued: true,            // бот: политика стопа §8, override §9
    autoCommandTask: task || 'defend_zone'
  }, null);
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

// ── Тик менеджера (§7): issue-on-change, раз в ход, в начале своего хода ────
function runAutoCommandTick() {
  try {
    if (typeof appData === 'undefined' || !appData || !appData.campaign) return;
    const units = appData.campaign.opUnits || [];
    units.forEach((hq, hqId) => {
      if (!hq || hq.type !== 'company_hq') return;
      if (!hq.autoCommand || !hq.autoCommand.enabled) return;
      if (hq.isDestroyed) { releaseAutoCommand(hqId, 'штаб роты уничтожен'); return; }

      const plan = evaluateAutoCommand(hq, hqId);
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
        if (`${u.col},${u.row}` === hexKey) return; // уже на своём гексе
        const active = autoCommandActiveAutoMove(id);
        if (active) {
          if (autoCommandOrderTargetHex(active) === hexKey) return; // идёт туда же
          if (autoCommandCancelOrder(active)) cancelled++;           // назначение изменилось
        }
        try {
          if (autoCommandIssueMove(id, hexKey, hq.autoCommand.task)) issued++;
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
  } catch (e) {
    try { if (typeof console !== 'undefined') console.warn('runAutoCommandTick:', e && e.message); } catch (e2) {}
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
    if (!h || h.type !== 'company_hq' || !h.autoCommand || !h.autoCommand.enabled || h.isDestroyed) continue;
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
