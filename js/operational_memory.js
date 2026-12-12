// ⚡ BUILD-МАРКЕР: v13.257
// ПАМЯТЬ ОБ ОГНЕ И ПЕРЕПРОВЕРКА ОБНАРУЖЕНИЯ ПОСЛЕ ХОДА ИИ.
//    Вынесено из index.html (п.1 обзора: монолит). Здесь живёт всё, что связано
//    с памятью противника об огне игрока и с пересчётом обнаружения после
//    движения ИИ. Функции обращаются к движку только через
//    глобальные имена с проверкой typeof.

// ⚡ v13.257: ПАМЯТЬ ОБ ОГНЕ ДЛЯ ИИ.
//    Игрок, стрелявший с гекса, оставляет в памяти противника запись «здесь
//    была огневая точка» на OP_FIRE_MEMORY_TURNS ходов. Это честный аналог того, что
//    видит живой командир: вспышки выстрелов и донесения соседей.
const OP_FIRE_MEMORY_TURNS = 4;
// ⚡ v13.257 (п.3): сколько ходов потерянный контакт остаётся целью для навесного
// огня по месту. Свежее всего стреляют по свежим записям: через два хода гекс
// уже ничего не говорит о текущем положении противника.
const OP_AI_CONTACT_FIRE_AGE = 2;

function noteEnemyAIFireMemory(shooter) {
    try {
        const camp = appData && appData.campaign;
        if (!camp || !shooter) return null;
        const col = Number(shooter.col), row = Number(shooter.row);
        if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
        const turn = Number(camp.currentTurn) || 1;
        const memory = camp.enemyAIFireMemory || (camp.enemyAIFireMemory = {});
        const key = `${col},${row}`;
        const entry = memory[key] || (memory[key] = { col, row, count: 0 });
        entry.count = Math.min(20, (Number(entry.count) || 0) + 1);
        entry.turn = turn;
        entry.unitName = String(shooter.name || '');
        Object.keys(memory).forEach(other => {
            if (turn - (Number(memory[other] && memory[other].turn) || 0) > OP_FIRE_MEMORY_TURNS * 2) delete memory[other];
        });
        return entry;
    } catch (e) { return null; }
}

// Свежие записи памяти (не старше maxAge ходов), горячие — первыми.
function enemyAIFireMemoryHexes(maxAge) {
    const camp = appData && appData.campaign;
    const memory = (camp && camp.enemyAIFireMemory) || {};
    const turn = Number(camp && camp.currentTurn) || 1;
    const age = Math.max(1, Number(maxAge) || OP_FIRE_MEMORY_TURNS);
    return Object.keys(memory).map(key => {
        const entry = memory[key] || {};
        const col = Number(entry.col), row = Number(entry.row);
        if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
        const live = turn - (Number(entry.turn) || 0);
        if (live < 0 || live > age) return null;
        return { key, col, row, age: live, count: Number(entry.count) || 1,
            score: (Number(entry.count) || 1) * 2 - live * 1.5 };
    }).filter(Boolean).sort((a, b) => b.score - a.score);
}

// Рядом с гексом недавно стреляли — для брони это подозрительная огневая позиция.
function operationalAIHexNearRememberedFire(col, row, maxAge, radius) {
    const limit = Math.max(1, Number(radius) || 3);
    return enemyAIFireMemoryHexes(maxAge || 2).some(entry =>
        getOpHexDistance(entry.col, entry.row, Number(col), Number(row)) <= limit);
}

function refreshOfflineEnemyDetectionAfterAI() {
  const camp = appData && appData.campaign;
  if (!camp || camp.online || !Array.isArray(camp.enemyOpUnits)) return 0;
  const turn = Number(camp.currentTurn) || 1;
  let checked = 0;
  camp.enemyOpUnits.forEach(unit => {
    if (!unit || unit.isDestroyed || unit.isInBattle || unit.col == null || unit.row == null || unit.hidden ||
        (typeof isStaticOpUnit === 'function' && isStaticOpUnit(unit))) return;
    if (unit.movedThisTurn && !unit.firedThisTurn && Number(unit.fireDetectionResolvedTurn) === turn) {
      delete unit.fireDetectionResolvedTurn;
    }
    try { opCheckUnitDetection(unit, { log: false }); checked++; } catch (e) {}
  });
  return checked;
}
