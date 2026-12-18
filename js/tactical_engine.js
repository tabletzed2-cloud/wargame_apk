// ⚡ BUILD-МАРКЕР: v13.278
// TACTICAL ENGINE — ЯВНЫЙ ФАСАД ДВИЖКА ДЛЯ ТАКТИЧЕСКОГО ИИ И «РАН-ФАЗЫ».
//
// Зачем: тактический ИИ (и в будущем — бегунок фаз тактического боя) читает
// состояние напрямую из 55 тысяч строк index.html: appData.map.*, appData.squads,
// currentTurn, getTacticalBattleRecord()… То есть ИИ зависит от всего файла и не
// может быть протестирован вне полной страницы. Этот файл — единственная точка,
// где тактический слой касается движка. Это прямой аналог operational_engine.js,
// сделанный для оперативного ИИ.
//
// Правила файла:
//   • только чтение/запись через узкий набор функций, без побочных эффектов вне
//     движка (кроме тех случаев, где сама запись в appData — это и есть состояние);
//   • каждый аксессор переживает отсутствие движка (typeof-проверки), поэтому
//     модули ИИ грузятся в пустую песочницу и не падают;
//   • если движок меняет имя функции или поле — правится одно место здесь, а не
//     тридцать вызовов по файлам ИИ.

// Бой (запись сражения): единственный источник тактического состояния одиночного боя.
function tacticalEngineBattle() {
  if (typeof getTacticalBattleRecord === 'function') {
    try { return getTacticalBattleRecord(); } catch (e) {}
  }
  return null;
}

// Тактическая карта (grid, враги, размер, пометки боя).
function tacticalEngineMap() {
  const data = (typeof appData !== 'undefined' && appData) ? appData : null;
  return (data && data.map) || null;
}

// Гекс-сетка тактической карты.
function tacticalEngineGrid() {
  const map = tacticalEngineMap();
  return (map && map.grid) || null;
}

// Размер карты (число гексов по стороне), с честным фолбэком.
function tacticalEngineMapSize() {
  const map = tacticalEngineMap();
  const size = map && Number(map.mapSize);
  return Number.isFinite(size) && size > 0 ? size : 20;
}

// Свои отряды на тактической карте.
function tacticalEnginePlayerSquads() {
  const data = (typeof appData !== 'undefined' && appData) ? appData : null;
  return Array.isArray(data && data.squads) ? data.squads : [];
}

// Отряды противника на тактической карте.
function tacticalEngineEnemySquads() {
  const map = tacticalEngineMap();
  return Array.isArray(map && map.enemySquads) ? map.enemySquads : [];
}

// Номер текущего хода (currentTurn), с фолбэком 0, если движок не загружен.
function tacticalEngineCurrentTurn() {
  if (typeof currentTurn !== 'undefined') {
    const t = Number(currentTurn);
    if (Number.isFinite(t)) return t;
  }
  return 0;
}

// Номер тактического раунда: из движка, иначе из текущего хода.
function tacticalEngineRoundNumber() {
  if (typeof tacticalRoundNumber === 'function') {
    try {
      const r = Number(tacticalRoundNumber());
      if (Number.isFinite(r)) return r;
    } catch (e) {}
  }
  return tacticalEngineCurrentTurn() || 1;
}

// Активная сторона боя (player/enemy), с фолбэком 'player'.
function tacticalEngineActiveSide(battle) {
  if (typeof getTacticalActiveSide === 'function') {
    try { return getTacticalActiveSide(battle); } catch (e) {}
  }
  return 'player';
}

// Тот же тест на «атакующую сторону», что и battleIsAttacker() в tactical_ai.js.
// Скопирован дословно, чтобы фасад был единственным источником этого правила.
function tacticalEngineIsAttacker() {
  const map = tacticalEngineMap();
  const battle = tacticalEngineBattle();
  const side = (battle && battle.placement && battle.placement.attackerSide) ||
    (map && map.attackerSide) || 'player';
  return !!(battle && battle.placement && battle.placement.battleMode === 'meeting' ||
    map && map.battleMode === 'meeting') || side === 'enemy';
}

// Список отрядов стороны: единая точка выбора массива.
function tacticalEngineSquadList(side) {
  return side === 'enemy' ? tacticalEngineEnemySquads() : tacticalEnginePlayerSquads();
}

// Индекс отряда в своём списке стороны (-1, если не найден).
function tacticalEngineSquadIndex(squad, side) {
  if (!squad) return -1;
  return tacticalEngineSquadList(side).indexOf(squad);
}

// Гекс отряда на карте через движок getBattleSquadHex, с фолбэком null.
function tacticalEngineSquadHex(squad, side) {
  if (!squad) return null;
  const index = tacticalEngineSquadIndex(squad, side);
  if (index < 0) return null;
  const grid = tacticalEngineGrid();
  if (grid && typeof getBattleSquadHex === 'function') {
    try { return getBattleSquadHex(grid, index, side === 'enemy'); } catch (e) {}
  }
  return null;
}

// Константы фаз/раундов с фолбэком, чтобы ИИ работал и в песочнице без движка.
function tacticalEnginePhasesPerRound() {
  return (typeof TACTICAL_PHASES_PER_ROUND === 'number' && TACTICAL_PHASES_PER_ROUND > 0)
    ? TACTICAL_PHASES_PER_ROUND : 2;
}
function tacticalEngineRoundsPerOperationalTurn() {
  return (typeof TACTICAL_ROUNDS_PER_OPERATIONAL_TURN === 'number' && TACTICAL_ROUNDS_PER_OPERATIONAL_TURN > 0)
    ? TACTICAL_ROUNDS_PER_OPERATIONAL_TURN : 5;
}
