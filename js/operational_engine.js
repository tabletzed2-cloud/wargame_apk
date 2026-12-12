// ⚡ BUILD-МАРКЕР: v13.257
// OPERATIONAL ENGINE — ЯВНЫЙ ФАСАД ДВИЖКА ДЛЯ ЛОГИКИ ИИ.
//
// Зачем: оперативная логика ИИ (гарнизоны, отход, артиллерия, память) читает
// состояние кампании и карты. Раньше она лезла в движок напрямую — в
// `appData.campaign`, `getOpHexDistance`, `isHexInPlayableArea` — то есть
// зависела от 55 тысяч строк index.html и не могла быть протестирована без
// полной страницы. Этот файл — единственная точка, где ИИ касается движка.
//
// Правила файла:
//   • только чтение/запись через узкий набор функций, без побочных эффектов;
//   • каждый аксессор переживает отсутствие движка (typeof-проверки), поэтому
//     модули ИИ грузятся в пустую песочницу и не падают;
//   • если движок меняет имя функции, правится одно место здесь, а не
//     тридцать вызовов по файлам ИИ.

// Кампания: единственный источник состояния одиночной игры.
function opEngineCampaign() {
    const data = (typeof appData !== 'undefined' && appData) ? appData : null;
    const campaign = data && data.campaign;
    return campaign && typeof campaign === 'object' ? campaign : null;
}

function opEngineTurn() {
    const campaign = opEngineCampaign();
    const turn = Number(campaign && campaign.currentTurn);
    if (Number.isFinite(turn) && turn > 0) return turn;
    return typeof currentTurn !== 'undefined' && Number.isFinite(Number(currentTurn))
        ? Number(currentTurn) : 1;
}

function opEngineScenario() {
    const campaign = opEngineCampaign();
    return (campaign && campaign.scenario) || null;
}

// Фракция, которой управляет оперативный ИИ (противник игрока).
function opEngineEnemyFaction() {
    if (typeof operationalAIEnemyFaction === 'function') {
        try { return operationalAIEnemyFaction(); } catch (e) {}
    }
    const campaign = opEngineCampaign();
    if (!campaign) return null;
    return campaign.playerFaction === 'BeVe' ? 'A.I.R.F.' : 'BeVe';
}

function opEnginePlayerFaction() {
    const campaign = opEngineCampaign();
    return (campaign && campaign.playerFaction) || null;
}

// Отряды сторон на оперативной карте.
function opEngineEnemyUnits() {
    const campaign = opEngineCampaign();
    return Array.isArray(campaign && campaign.enemyOpUnits) ? campaign.enemyOpUnits : [];
}

function opEnginePlayerUnits() {
    const campaign = opEngineCampaign();
    return Array.isArray(campaign && campaign.opUnits) ? campaign.opUnits : [];
}

function opEngineGrid() {
    const campaign = opEngineCampaign();
    if (!campaign) return {};
    if (!campaign.opMapGrid || typeof campaign.opMapGrid !== 'object') campaign.opMapGrid = {};
    return campaign.opMapGrid;
}

// Геометрия: расстояние и соседи с честным фолбэком, чтобы ИИ работал
// даже в тестовой песочнице без движка.
function opEngineHexDistance(colA, rowA, colB, rowB) {
    if (typeof getOpHexDistance === 'function') {
        try {
            const value = Number(getOpHexDistance(colA, rowA, colB, rowB));
            if (Number.isFinite(value)) return value;
        } catch (e) {}
    }
    return Math.abs(Number(colA) - Number(colB)) + Math.abs(Number(rowA) - Number(rowB));
}

function opEngineHexNeighbors(col, row) {
    if (typeof getOpHexNeighbors === 'function') {
        try {
            const list = getOpHexNeighbors(Number(col), Number(row));
            if (Array.isArray(list)) return list;
        } catch (e) {}
    }
    return [];
}

// Гекс принадлежит игровому полю сценария (не за краем и не удалён).
function opEngineHexInPlayableArea(scenario, col, row) {
    if (typeof isHexInPlayableArea !== 'function') return true;
    try { return !!isHexInPlayableArea(scenario, col, row); } catch (e) { return true; }
}

// Маршрут до гекса с учётом проходимости (движок знает про воду, пробки и т. д.).
function opEngineRouteTo(fromCol, fromRow, toCol, toRow, unit) {
    if (typeof getRouteToTarget !== 'function') return [];
    try {
        const route = getRouteToTarget(Number(fromCol), Number(fromRow), Number(toCol), Number(toRow), unit);
        return Array.isArray(route) ? route : [];
    } catch (e) { return []; }
}

// Цели сценария для фракции (данные кампании, а не константы карты).
function opEngineScenarioObjectiveDefinitions(scenario, faction) {
    if (typeof CAMPAIGN_OBJECTIVE_DEFINITIONS === 'undefined' || !CAMPAIGN_OBJECTIVE_DEFINITIONS) return null;
    return (CAMPAIGN_OBJECTIVE_DEFINITIONS[scenario] || {})[faction] || null;
}

// Зона размещения фракции в данных сценария.
function opEnginePlacementZoneHexes(scenario, faction) {
    if (typeof SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES === 'undefined' || !SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES) return [];
    const zone = (SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES[scenario] || {})[faction];
    return Array.isArray(zone) ? zone : [];
}

// Границы поля сценария (для расчёта тыла и «противоположного края»).
function opEnginePlayableArea(scenario) {
    if (typeof SCENARIO_PLAYABLE_AREA === 'undefined' || !SCENARIO_PLAYABLE_AREA) return null;
    return SCENARIO_PLAYABLE_AREA[scenario] || null;
}

// Журнал: сообщение в игровой лог, без падения если лога нет.
function opEngineLog(message) {
    try {
        if (typeof log === 'function') log(message);
    } catch (e) {}
}
