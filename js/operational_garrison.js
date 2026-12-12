// ⚡ BUILD-МАРКЕР: v13.257
// ГАРНИЗОНЫ ОБОРОНЫ ИИ ИЗ ДАННЫХ СЦЕНАРИЯ (вынесено из js/operational_ai.js).
//
// Здесь только «где стоять»: гексы целей сценария, ДОТы на карте, заслон из
// своей зоны размещения и второй эшелон. Ни одного захардкоженного гекса
// «Валенсии» нет — всё приходит из данных кампании через opEngine-фасад
// (js/operational_engine.js). Смена карты или целей не требует правки ИИ.
//
// Файл грузится ДО js/operational_ai.js: там эти задачи используются
// планировщиком. Зависимости: только фасад движка + оперативные хелперы.

// Приоритет гарнизона по типу цели сценария (чем важнее — тем ниже число:
// в скоринге приоритет вычитается из стоимости маршрута).
const OPERATIONAL_AI_TASK_PRIORITY_BY_KIND = {
    hold_at_deadline: 9,
    limit_enemy_hold: 8,
    hold: 7,
    control_at_deadline: 6
};

// Гекс из любого формата: строка 'c,r', объект {col,row} или
// пара [col,row]. getOpHexNeighbors в движке возвращает объекты, а тесты могут
// подавать строки — ломаться на этом нельзя.
function operationalAIHexParts(point) {
    if (point && typeof point === 'object') {
        const col = Number(point.col !== undefined ? point.col : point[0]);
        const row = Number(point.row !== undefined ? point.row : point[1]);
        return Number.isFinite(col) && Number.isFinite(row) ? { col, row } : null;
    }
    const parts = String(point).split(',').map(Number);
    if (parts.length !== 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return null;
    return { col: parts[0], row: parts[1] };
}

// Гекс внутри игрового поля сценария — спрашиваем у фасада движка.
function operationalAIHexOk(scenario, col, row) {
    const c = Number(col), r = Number(row);
    if (!Number.isFinite(c) || !Number.isFinite(r)) return false;
    return opEngineHexInPlayableArea(scenario, c, r);
}

function operationalAIHexDistanceTo(a, b) {
    return opEngineHexDistance(a.col, a.row, b.col, b.row);
}

// Все гексы-цели сценария для фракции ИИ.
function operationalAIScenarioObjectiveHexes(doctrine) {
    const faction = (doctrine && doctrine.faction) || opEngineEnemyFaction();
    const scenario = opEngineScenario();
    let defs = null;
    try { defs = opEngineScenarioObjectiveDefinitions(scenario, faction); } catch (e) { defs = null; }
    const hexes = [];
    const push = (col, row, kind, label, id) => {
        if (!operationalAIHexOk(scenario, col, row)) return;
        const c = Number(col), r = Number(row);
        if (hexes.some(item => item.col === c && item.row === r)) return;
        hexes.push({ col: c, row: r, kind: kind || 'hold', label: label || '', id: id || `${c},${r}` });
    };
    const collect = list => (list || []).forEach(obj => {
        if (!obj) return;
        const kind = obj.kind || 'hold';
        if (Array.isArray(obj.hexes)) obj.hexes.forEach(pair => Array.isArray(pair) && push(pair[0], pair[1], kind, obj.label, obj.id));
        if (obj.col !== undefined && obj.row !== undefined) push(obj.col, obj.row, kind, obj.label, obj.id);
    });
    if (defs) {
        collect(defs.primary);
        collect(defs.additional);
    }
    if (!hexes.length) {
        const plan = (doctrine && doctrine.plan) || {};
        (plan.objectives || []).forEach(point => Array.isArray(point) && push(point[0], point[1], 'hold', doctrine.label || 'цель плана', `plan:${point[0]},${point[1]}`));
    }
    return hexes;
}

// ДОТы и долговременные укрепления на карте: их держит пехота по факту наличия.
function operationalAIMapFortificationHexes() {
    const grid = opEngineGrid();
    const scenario = opEngineScenario();
    const out = [];
    Object.keys(grid).forEach(key => {
        const cell = grid[key];
        if (!cell) return;
        const point = operationalAIHexParts(key);
        if (!point || !operationalAIHexOk(scenario, point.col, point.row)) return;
        const markers = Array.isArray(cell.markers) ? cell.markers : [];
        const types = Array.isArray(cell) ? cell : (Array.isArray(cell.types) ? cell.types : []);
        const fortified = markers.concat(types).some(value => /dot|bunker|fortification|pillbox|дот/i.test(String(value)));
        if (!fortified) return;
        out.push({ col: point.col, row: point.row, kind: 'fortification', label: `Оборона ДОТа ${key}`, id: `dot:${key}` });
    });
    return out;
}

// Своя зона размещения (данные сценария) — тыл фракции ИИ.
function operationalAIEnemyRearHexes() {
    const faction = opEngineEnemyFaction();
    const scenario = opEngineScenario();
    const out = [];
    try {
        opEnginePlacementZoneHexes(scenario, faction).forEach(point => {
            if (!Array.isArray(point) || point.length < 2) return;
            const hex = { col: Number(point[0]), row: Number(point[1]) };
            if (operationalAIHexOk(scenario, hex.col, hex.row)) out.push(hex);
        });
    } catch (e) {}
    return out;
}

function operationalAIEnemyRearCenter() {
    const hexes = operationalAIEnemyRearHexes();
    if (!hexes.length) return null;
    return {
        col: Math.round(hexes.reduce((sum, point) => sum + point.col, 0) / hexes.length),
        row: Math.round(hexes.reduce((sum, point) => sum + point.row, 0) / hexes.length)
    };
}

// Передовые гексы (заслон): ближайшие к противнику гексы своей зоны размещения.
// Они дают приказ «держать в поле» без окапывания.
function operationalAIScreenHexes() {
    const zone = operationalAIEnemyRearHexes();
    if (!zone.length) return [];
    const targets = opEnginePlayerUnits().filter(unit => unit && !unit.isDestroyed);
    const reference = targets.length
        ? { col: Math.round(targets.reduce((sum, unit) => sum + Number(unit.col || 0), 0) / targets.length),
            row: Math.round(targets.reduce((sum, unit) => sum + Number(unit.row || 0), 0) / targets.length) }
        : (operationalAIEnemyEntryCenter() || operationalAIEnemyRearCenter());
    if (!reference) return [];
    const scored = zone.map(hex => ({ ...hex, distance: operationalAIHexDistanceTo(hex, reference) }))
        .sort((a, b) => a.distance - b.distance);
    const closest = scored[0].distance;
    return scored.filter(hex => hex.distance <= closest + 1).slice(0, 2);
}

// Центр входа противника: противоположная сторона поля зрения карты.
function operationalAIEnemyEntryCenter() {
    const rear = operationalAIEnemyRearCenter();
    if (!rear) return null;
    const area = opEnginePlayableArea(opEngineScenario());
    if (!area) return rear;
    const col = Math.min(area.maxCol, Math.max(area.minCol, area.maxCol - rear.col));
    const row = Math.min(area.maxRow, Math.max(area.minRow, area.maxRow - rear.row));
    return { col, row };
}

// Второй эшелон: на 2 гекса вглубь от позиции, в сторону своего тыла.
function operationalAISecondEchelonHex(hex) {
    const rear = operationalAIEnemyRearCenter();
    if (!rear) return null;
    const scenario = opEngineScenario();
    const neighbors = opEngineHexNeighbors(hex.col, hex.row);
    const candidates = [];
    neighbors.map(operationalAIHexParts).filter(Boolean).forEach(point => {
        opEngineHexNeighbors(point.col, point.row).map(operationalAIHexParts).filter(Boolean).forEach(step => {
            if (step.col === Number(hex.col) && step.row === Number(hex.row)) return;
            if (!operationalAIHexOk(scenario, step.col, step.row)) return;
            candidates.push({ ...step, rearDistance: operationalAIHexDistanceTo(step, rear) });
        });
    });
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.rearDistance - b.rearDistance);
    return candidates[0];
}

function operationalAIStrategyTasks(doctrine) {
    if (!doctrine) return [];
    const defensive = String(doctrine.mode || '') === 'defense' || /defen[cs]e|defense|оборон/i.test(String(doctrine.strategyId || ''));
    if (!defensive) return [];
    const tasks = [];
    const seen = new Set();
    const make = (id, col, row, role, priority, capacity, kind, label) => ({
        objective: { col: Number(col), row: Number(row), objectiveId: `garrison:${id}`, label,
            kind: 'plan', taskKind: kind, strategyTask: true },
        role, priority, capacity
    });
    const add = (hex, role, priority, capacity, prefix, kind, label) => {
        const key = `${hex.col},${hex.row}`;
        if (seen.has(key)) return;
        seen.add(key);
        tasks.push(make(`${prefix}_${hex.col}_${hex.row}`, hex.col, hex.row, role, Math.max(1, priority), capacity,
            kind, label || `Позиция ${hex.col},${hex.row}`));
    };
    // 1. ДОТы и укрепления на карте — пехота.
    operationalAIMapFortificationHexes().forEach(hex => add(hex, 'infantry', 9, 1, 'dot', 'fortification', hex.label));
    // 2. Цели сценария: приоритет по типу цели, резерв за двумя главными.
    const objectiveHexes = operationalAIScenarioObjectiveHexes(doctrine);
    objectiveHexes.forEach((hex, index) => {
        const base = OPERATIONAL_AI_TASK_PRIORITY_BY_KIND[hex.kind] !== undefined ? OPERATIONAL_AI_TASK_PRIORITY_BY_KIND[hex.kind] : 5;
        add(hex, 'infantry', base, 1, 'obj', hex.kind, hex.label || `Цель ${hex.col},${hex.row}`);
        if (index < Math.min(2, objectiveHexes.length)) {
            const back = operationalAISecondEchelonHex(hex);
            if (!back) return;
            const key = `${back.col},${back.row}`;
            if (seen.has(key)) return;
            seen.add(key);
            tasks.push(make(`reserve_${hex.col}_${hex.row}`, back.col, back.row, 'mobile', 5, 1,
                'reserve', `Резерв за позицией ${hex.col},${hex.row}`));
        }
    });
    // 3. Заслон: передовые гексы своей зоны размещения — держать в поле.
    operationalAIScreenHexes().forEach(hex => add(hex, 'infantry', 6, 1, 'screen', 'screen', `Заслон ${hex.col},${hex.row}`));
    // 4. Нет данных целей и заслона — держим тыл своей зоны размещения.
    if (!tasks.length) {
        operationalAIEnemyRearHexes().slice(0, 3).forEach((hex, index) => {
            tasks.push(make(`rear_${hex.col}_${hex.row}`, hex.col, hex.row, 'infantry', Math.max(1, 6 - index), 1,
                'rear', `Тыл ${hex.col},${hex.row}`));
        });
    }
    return tasks;
}
