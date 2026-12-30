// ⚡ BUILD-МАРКЕР: v13.309
// v13.062: fixed DOT coordinates and no placement bypass for eliminated squads.
// ⚡ v13.061: current release tactical deployment rules.
// ============================================================
// ⚡ v13.055 (R39#3): РАЗМЕЩЕНИЕ В НАЧАЛЕ ТАКТИЧЕСКОГО БОЯ
//   • Атакующий — тот, кто ВОШЁЛ на гекс. Его зона размещения — полоса
//     3 ряда у края карты боя со стороны входа (вход по диагонали — угол:
//     та же полоса 3 ряда, «согнутая» вдоль двух краёв у угла);
//     см. v13.099 (п.19) — ширина зоны уменьшена с 3 гексов до 2.
//   • Обороняющийся размещает отряды где угодно ВНЕ зоны атакующего.
//   • Пока размещение не завершено — двигаться, стрелять и завершать ход
//     нельзя (кнопка «✅ Размещение завершено» под картой боя).
//   • Онлайн: обе стороны размещаются одновременно; расстановка противника
//     скрыта, пока не готовы оба (js/online_battles.js: placed/attacker/entryDir).
//   • Сторона входа определяется по последнему шагу юнита на оперативной
//     карте (unit.prevCol/prevRow — см. opRecordPrevPos в index.html);
//     при ручном перемещении ВРАГА на гекс с нашими юнитами атакует враг.
//   Старые бои (без battle.placement) идут как раньше — без ограничений.
// ============================================================

// v13.099 (п.19): ширина зоны размещения атакующего — 2 гекса (было 3).
// ⚡ v13.277 (п.2): по спеке онлайн-одиночного боя — 3 гекса края со стороны
//    атаки (симметрично запрету обороняющегося: расстояние от края ≤ 3).
const PLACEMENT_STRIP_DEPTH = 3;
const PLACEMENT_DIRS = ['E', 'NE', 'NW', 'W', 'SW', 'SE'];
const PLACEMENT_DIR_LABELS = {
    E:  'с востока (правый край)',
    W:  'с запада (левый край)',
    NE: 'с северо-востока (правый верхний угол)',
    NW: 'с северо-запада (левый верхний угол)',
    SE: 'с юго-востока (правый нижний угол)',
    SW: 'с юго-запада (левый нижний угол)'
};

// ---------- геометрия ----------
// Центр гекса оперативной/тактической карты в «единицах» (odd-r: нечётные ряды сдвинуты вправо)
function opHexCenterUnits(col, row) {
    return { x: col * Math.sqrt(3) + ((row % 2) ? Math.sqrt(3) / 2 : 0), y: row * 1.5 };
}

// Направление от гекса (c1,r1) К гексу (c2,r2) — одно из E/NE/NW/W/SW/SE (по углу,
// работает и для несоседних гексов). Ряд 0 — север (верх карты).
function opDirectionBetween(c1, r1, c2, r2) {
    if (![c1, r1, c2, r2].every(v => typeof v === 'number' && isFinite(v))) return null;
    if (c1 === c2 && r1 === r2) return null;
    const a = opHexCenterUnits(c1, r1), b = opHexCenterUnits(c2, r2);
    let ang = Math.atan2(-(b.y - a.y), b.x - a.x) * 180 / Math.PI; // 0° = восток, 90° = север
    if (ang <= -30) ang += 360;                                      // → (-30, 330]
    if (ang <= 30) return 'E';
    if (ang <= 90) return 'NE';
    if (ang <= 150) return 'NW';
    if (ang <= 210) return 'W';
    if (ang <= 270) return 'SW';
    return 'SE';
}

function placementOppositeDir(dir) {
    return { E: 'W', W: 'E', NE: 'SW', SW: 'NE', NW: 'SE', SE: 'NW' }[dir] || null;
}

// Клетки зоны атакующего на карте боя N×N для стороны входа entryDir
function placementZoneKeys(entryDir, size) {
    const N = Math.max(4, parseInt(size, 10) || (typeof TACTICAL_MAP_SIZE !== 'undefined' ? TACTICAL_MAP_SIZE : 20) || 20);
    const D = PLACEMENT_STRIP_DEPTH;
    const arm = Math.ceil(N / 3); // длина «рукавов» угла вдоль краёв — на треть короче (было N/2)
    const keys = [];
    for (let row = 0; row < N; row++) {
        for (let col = 0; col < N; col++) {
            let inZone = false;
            switch (entryDir) {
                case 'E':  inZone = col >= N - D; break;
                case 'W':  inZone = col < D; break;
                case 'NE': inZone = (row < D && col >= N - arm) || (col >= N - D && row < arm); break;
                case 'NW': inZone = (row < D && col < arm) || (col < D && row < arm); break;
                case 'SE': inZone = (row >= N - D && col >= N - arm) || (col >= N - D && row >= N - arm); break;
                case 'SW': inZone = (row >= N - D && col < arm) || (col < D && row >= N - arm); break;
                default: inZone = false;
            }
            if (inZone) keys.push(col + ',' + row);
        }
    }
    return keys;
}

function placementBattleGrid(battle) {
    return battle && typeof appData !== 'undefined' && appData.currentBattleId === battle.id && appData.map && appData.map.grid
        ? appData.map.grid : (battle && battle.tacticalMap && battle.tacticalMap.grid) || {};
}
function placementBicycleBlitzHasCard(squad) {
    return !!(squad && ((squad.effects && squad.effects.bicycleBlitz && squad.effects.bicycleBlitz.active !== false) ||
        (Array.isArray(squad.appliedCards) && squad.appliedCards.includes('Велоблиц'))));
}
function placementBicycleBlitzUnitNames(battle) {
    const p = battle && battle.placement;
    return p && Array.isArray(p.bicycleBlitzUnitNames) ? p.bicycleBlitzUnitNames.slice() : [];
}
function placementBicycleBlitzEligible(battle, squad) {
    const p = battle && battle.placement;
    return !!(p && p.phase !== 'done' && squad &&
        placementBicycleBlitzUnitNames(battle).includes(String(squad.opUnitName || '')) &&
        typeof isBicycleTacticalSquad === 'function' && isBicycleTacticalSquad(squad) &&
        !squad.dismounted && placementBicycleBlitzHasCard(squad));
}
function placementBicycleBlitzZoneKeys(battle, unitName, dir) {
    if (!PLACEMENT_DIRS.includes(dir)) return [];
    const grid = placementBattleGrid(battle);
    return placementZoneKeys(dir, placementMapSize(battle)).filter(key => {
        const cell = grid[key];
        return !!cell && (Number(cell.level) || 0) === 0;
    });
}
function placementRegisterBicycleBlitz(battle) {
    const p = battle && battle.placement;
    const unitName = p && String(p.bicycleBlitzOpportunityUnitName || '');
    if (!unitName) return [];
    const eligible = (battle.playerSquads || []).filter(squad => squad && squad.opUnitName === unitName &&
        typeof isBicycleTacticalSquad === 'function' && isBicycleTacticalSquad(squad) &&
        !squad.dismounted && !squad.hidden && !squad.isDestroyed &&
        (squad.fighters || []).some(f => f && Number(f.hp) > 0) && placementBicycleBlitzHasCard(squad));
    if (!eligible.length) return [];
    const hasLevelZeroDeployment = PLACEMENT_DIRS.some(dir => placementBicycleBlitzZoneKeys(battle, unitName, dir).length > 0);
    if (!hasLevelZeroDeployment) return []; // нет законной зоны — не блокируем обычное размещение
    p.bicycleBlitzUnitNames = [unitName];
    if (!p.bicycleBlitzDirections || typeof p.bicycleBlitzDirections !== 'object') p.bicycleBlitzDirections = {};
    return p.bicycleBlitzUnitNames.slice();
}
// ⚡ v13.309 (п.2): в онлайн-боях (отдельном и общем) поле возможности раньше
//    ставил только кампанийный старт при входе движением в занятый гекс —
//    поэтому у локального атакующего самокатного взвода с «Велоблицем» не
//    включались ни выбор фланга, ни регистрация. Здесь возможность выставляется
//    самому локальному атакующему велосипедному взводу (приоритет — уже с
//    картой/эффектом; иначе первый живой монтированный велосипедный взвод,
//    карта которого может быть выбрана позже в кампании). Реальную готовность
//    по-прежнему проверяет placementRegisterBicycleBlitz (карта + зона высоты 0).
function placementEnsureLocalBicycleBlitzOpportunity(battle) {
    const p = battle && battle.placement;
    if (!p || p.phase === 'done') return null;
    if (String(p.bicycleBlitzOpportunityUnitName || '')) {
        placementRegisterBicycleBlitz(battle);
        return p.bicycleBlitzOpportunityUnitName;
    }
    if (p.attackerSide !== 'player') return null;
    if (p.battleMode === 'meeting') return null; // во встречном бою фланги заданы встречным входом
    const squads = Array.isArray(battle.playerSquads) ? battle.playerSquads : [];
    const unitNames = [];
    squads.forEach(squad => {
        if (!squad || squad.hidden || squad.isDestroyed || squad.dismounted) return;
        const unitName = String(squad.opUnitName || '');
        if (!unitName || unitNames.includes(unitName)) return;
        if (typeof isBicycleTacticalSquad !== 'function' || !isBicycleTacticalSquad(squad)) return;
        if (!(squad.fighters || []).some(f => f && Number(f.hp) > 0)) return;
        unitNames.push(unitName);
    });
    if (!unitNames.length) return null;
    const chosen = unitNames.find(name => squads.some(squad => squad && String(squad.opUnitName || '') === name && placementBicycleBlitzHasCard(squad))) || unitNames[0];
    p.bicycleBlitzOpportunityUnitName = chosen;
    placementRegisterBicycleBlitz(battle);
    return chosen;
}
function placementRecordBicycleBlitzCardSelection(battle, unitName, selection) {
    const p = battle && battle.placement;
    if (!p || String(p.bicycleBlitzOpportunityUnitName || '') !== String(unitName || '')) return false;
    const cards = selection && Array.isArray(selection.cards) ? selection.cards : [];
    if (!cards.some(card => (card && (card.name || card.card && card.card.name)) === 'Велоблиц')) return false;
    p.bicycleBlitzCardSelected = true;
    placementRegisterBicycleBlitz(battle);
    return true;
}
function placementMaybeReopenForBicycleBlitz(battle) {
    const p = battle && battle.placement;
    if (!p || !p.bicycleBlitzCardSelected || p.phase !== 'done' || p.bicycleBlitzRepositionUsed ||
        Number(battle.tacticalPhasesCompleted || 0) > 0 || Number(battle.currentTurn || 1) > 1) return false;
    const names = placementRegisterBicycleBlitz(battle);
    if (!names.length) return false;
    p.bicycleBlitzReposition = true;
    p.bicycleBlitzRepositionUsed = true;
    p.bicycleBlitzDirections = {};
    p.playerReady = false;
    p.enemyReady = true;
    p.phase = 'placing';
    try { saveData(); } catch (e) {}
    openPlacementPhase(battle);
    return true;
}
function placementSetBicycleBlitzDir(unitName, dir) {
    const battle = getCurrentBattleRecord();
    const p = battle && battle.placement;
    const name = String(unitName || '');
    if (!p || !placementBicycleBlitzUnitNames(battle).includes(name) || !PLACEMENT_DIRS.includes(dir)) return false;
    if (!placementBicycleBlitzZoneKeys(battle, name, dir).length) {
        placementInfo('⛔ На выбранном фланге нет клеток уровня высоты 0. Выберите другой фланг.', '#e74c3c');
        return false;
    }
    if (!p.bicycleBlitzDirections || typeof p.bicycleBlitzDirections !== 'object') p.bicycleBlitzDirections = {};
    p.bicycleBlitzDirections[name] = dir;
    try { saveData(); } catch (e) {}
    renderPlacementPanel();
    try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
    return true;
}

// ---------- запись боя ----------
function getBattleRecordById(id) {
    if (typeof appData === 'undefined' || !appData.campaign || !Array.isArray(appData.campaign.activeBattles)) return null;
    return appData.campaign.activeBattles.find(b => b && b.id === id) || null;
}
function getCurrentBattleRecord() {
    if (typeof appData === 'undefined' || !appData.currentBattleId) return null;
    return getBattleRecordById(appData.currentBattleId);
}

function placementMapSize(battle) {
    if (battle && typeof appData !== 'undefined' && appData.currentBattleId === battle.id && appData.map && appData.map.mapSize) return appData.map.mapSize;
    if (battle && battle.tacticalMap && battle.tacticalMap.mapSize) return battle.tacticalMap.mapSize;
    return (typeof TACTICAL_MAP_SIZE !== 'undefined' && TACTICAL_MAP_SIZE) || 20;
}

// Кто атакует и откуда вошёл. Вызывается из startTacticalBattle.
//   opts.entry      — {attackerSide, entryDir} задано явно;
//   opts.mirrorOf   — зеркало онлайн-боя: attacker/entryDir из снапшота оппонента;
//   pendingBattleEntry — враг вручную перемещён на гекс с нашими юнитами (атакует враг);
//   иначе атакует наш юнит: направление — из последнего шага (prevCol/prevRow),
//   запасной вариант — сторона ближайшего своего юнита, потом — запад.
function resolveBattleEntry(playerUnits, enemyUnits, hexKey, opts) {
    opts = opts || {};
    // ⚡ v13.264 (п.5): гекс мог УДЕРЖИВАТЬСЯ чужой/свой стороной до этого хода.
    //    Если на гексе стоит стационарный владелец (не входил в этот ход), бой —
    //    НЕ встречный: атакует вошедшая сторона, а обороняющийся занимает свою
    //    зону. Раньше «оба вошли в этот ход» без стационарного владельца давало
    //    встречный бой со случайным первым ходом, а при стационарном защитнике
    //    всё равно срабатывал fallback «атакует игрок» — оба своих взвода
    //    считались атакующими (баг пользователя: защитник + подкрепление).
    const parts0 = String(hexKey || '').split(',').map(Number);
    const hc0 = parts0[0], hr0 = parts0[1];
    const turn0 = Number(typeof appData !== 'undefined' && appData.campaign && appData.campaign.currentTurn) || 1;
    const atHex0 = u => !!u && Number(u.col) === hc0 && Number(u.row) === hr0;
    const entrant0 = u => atHex0(u) && Number(u.opLastMoveTurn) === turn0 &&
        Number.isFinite(u.prevCol) && Number.isFinite(u.prevRow) && (u.prevCol !== u.col || u.prevRow !== u.row);
    const stationaryPlayer = (playerUnits || []).some(u => atHex0(u) && !entrant0(u));
    const stationaryEnemy = (enemyUnits || []).some(u => atHex0(u) && !entrant0(u));
    const meeting = !opts.mirrorOf && !stationaryPlayer && !stationaryEnemy &&
        tacticalMeetingEntry(playerUnits, enemyUnits, hexKey, typeof appData !== 'undefined' && appData.campaign && appData.campaign.currentTurn || 1);
    if (meeting) {
        if (typeof pendingBattleEntry !== 'undefined') pendingBattleEntry = null;
        return {...meeting, attackerSide:'player', entryDir:meeting.entryDirs.player, source:'meeting'};
    }
    // A real current-turn entrant wins over stale UI/AI attacker hints.
    if (!opts.mirrorOf) {
        const turn = turn0;
        const entered = units => (units || []).find(u => u && Number(u.opLastMoveTurn) === turn &&
            `${u.col},${u.row}` === String(hexKey) && Number.isFinite(u.prevCol) && Number.isFinite(u.prevRow) &&
            (u.prevCol !== u.col || u.prevRow !== u.row));
        const player = entered(playerUnits), enemy = entered(enemyUnits);
        if (!!player !== !!enemy) {
            const mover = player || enemy;
            if (typeof pendingBattleEntry !== 'undefined') pendingBattleEntry = null;
            return {attackerSide:player?'player':'enemy', entryDir:opDirectionBetween(mover.col,mover.row,mover.prevCol,mover.prevRow),source:'move'};
        }
        // Оба вошли в этот ход, но гекс удерживался: атакует вошедшая на
        // чужой/свой гекс сторона — не встречный бой.
        if (player && enemy) {
            if (stationaryPlayer && !stationaryEnemy) {
                if (typeof pendingBattleEntry !== 'undefined') pendingBattleEntry = null;
                return {attackerSide:'enemy', entryDir:opDirectionBetween(enemy.col,enemy.row,enemy.prevCol,enemy.prevRow), source:'move'};
            }
            if (stationaryEnemy && !stationaryPlayer) {
                if (typeof pendingBattleEntry !== 'undefined') pendingBattleEntry = null;
                return {attackerSide:'player', entryDir:opDirectionBetween(player.col,player.row,player.prevCol,player.prevRow), source:'move'};
            }
        }
    }
    if (opts.entry && opts.entry.attackerSide) {
        return { ...opts.entry, attackerSide: opts.entry.attackerSide === 'enemy' ? 'enemy' : 'player',
            entryDir: PLACEMENT_DIRS.includes(opts.entry.entryDir) ? opts.entry.entryDir : 'W',
            source: opts.entry.source || 'explicit' };
    }
    const parts = String(hexKey || '').split(',').map(Number);
    const hc = parts[0], hr = parts[1];
    if (opts.mirrorOf) {
        const e = opts.mirrorOf;
        const attackerSide = (e.attacker === 'opp') ? 'player' : 'enemy'; // бой начал оппонент → обычно атакует он
        let dir = PLACEMENT_DIRS.includes(e.entryDir) ? e.entryDir : null;
        if (!dir) dir = placementFallbackDir(attackerSide, hc, hr, enemyUnits, playerUnits);
        return { attackerSide, entryDir: dir, source: 'online', battleMode:e.battleMode,
            firstSide:e.firstSide === 'player' ? 'enemy' : 'player',
            entryDirs:e.entryDirs ? {player:e.entryDirs.enemy,enemy:e.entryDirs.player} : null };
    }
    let attackerSide = 'player';
    let mover = (playerUnits || [])[0] || null;
    const pend = (typeof pendingBattleEntry !== 'undefined') ? pendingBattleEntry : null;
    if (pend && pend.attackerSide === 'enemy' && pend.unit && (enemyUnits || []).includes(pend.unit)) {
        attackerSide = 'enemy';
        mover = pend.unit;
    }
    if (typeof pendingBattleEntry !== 'undefined') pendingBattleEntry = null;
    let dir = null;
    if (mover && typeof mover.prevCol === 'number' && typeof mover.prevRow === 'number' && (mover.prevCol !== hc || mover.prevRow !== hr)) {
        dir = opDirectionBetween(hc, hr, mover.prevCol, mover.prevRow);
    }
    if (!dir) dir = placementFallbackDir(attackerSide, hc, hr, enemyUnits, playerUnits);
    return { attackerSide: attackerSide, entryDir: dir, source: mover && dir && typeof mover.prevCol === 'number' ? 'move' : 'fallback' };
}

// Запасное направление: сторона ближайшего к гексу боя юнита атакующей стороны (не на самом гексе)
function placementFallbackDir(attackerSide, hc, hr, enemyUnits, playerUnits) {
    try {
        const camp = (typeof appData !== 'undefined' && appData.campaign) || {};
        const pool = attackerSide === 'enemy' ? (camp.enemyOpUnits || []) : (camp.opUnits || []);
        let best = null, bestD = Infinity;
        pool.forEach(u => {
            if (!u || u.isDestroyed || typeof u.col !== 'number' || typeof u.row !== 'number') return;
            if (u.col === hc && u.row === hr) return;
            const d = (typeof getOpHexDistance === 'function') ? getOpHexDistance(hc, hr, u.col, u.row)
                : Math.max(Math.abs(u.col - hc), Math.abs(u.row - hr));
            if (d < bestD) { bestD = d; best = u; }
        });
        if (best) return opDirectionBetween(hc, hr, best.col, best.row) || 'W';
    } catch (e) {}
    return 'W';
}

function initBattlePlacement(battle, attackerSide, entryDir, source, entry) {
    if (!battle) return null;
    battle.placement = {
        attackerSide: attackerSide === 'enemy' ? 'enemy' : 'player',
        entryDir: PLACEMENT_DIRS.includes(entryDir) ? entryDir : 'W',
        phase: 'placing',
        playerReady: false,
        enemyReady: false,
        source: source || null,
        battleMode: entry && entry.battleMode || 'normal',
        entryDirs: entry && entry.entryDirs || null,
        firstSide: entry && entry.firstSide || attackerSide,
        createdAt: Date.now()
    };
    battle.battleMode = battle.placement.battleMode;
    return battle.placement;
}

// Нужно ли МНЕ ещё разместиться в этом бою
function placementNeedsMyAction(battle) {
    const p = battle && battle.placement;
    return !!(p && p.phase !== 'done' && !p.playerReady);
}

// ⚡ v13.208 (п.12), v13.209 (уточнение): клетка, куда ЭТА машина не может
//    заехать по правилам движения (getMovementCost → Infinity: вода, болото,
//    камни, воронки). Лес разрешён той технике, которая умеет по нему ехать.
function placementVehicleTerrainBlocked(squad, cell, key) {
    if (!squad || !cell) return false;
    const isVehicle = !!(squad.armor || squad.isVehicle || squad.mobilityType === 'vehicle' || squad.mobility === 'vehicle' ||
        (typeof vehicleFamilyFor === 'function' && vehicleFamilyFor(squad)));
    if (!isVehicle) return false;
    // Правило движения самой машины — если сетка размещения совпадает с живой
    // (иначе getMovementCost прочитал бы чужую карту и запретил всё подряд).
    try {
        const am = (typeof appData !== 'undefined' && appData) ? appData.map : null;
        if (typeof getMovementCost === 'function' && am && am.grid && am.grid[String(key)] === cell) {
            const probe = Object.assign({}, squad, { isImmobilized: false });
            if (!Number.isFinite(Number(getMovementCost(probe, String(key), String(key), false, 99)))) return true;
        }
    } catch (e) {}
    return ['water', 'swamp_passable', 'swamp_impassable', 'rocks', 'craters'].includes(String(cell.type || 'grass'));
}

// Причина, по которой действия в бою пока запрещены (null — можно)
function placementPendingReason(battle) {
    battle = battle || getCurrentBattleRecord();
    const p = battle && battle.placement;
    if (p && p.reinforcementPending) return '📍 Разместите подкрепление и нажмите «✅ Завершить размещение подкрепления».';
    if (!p || p.phase === 'done') return null;
    if (!p.playerReady) return '📍 Сначала завершите размещение отрядов: вкладка «🗺️ Поле боя» → «✅ Размещение завершено».';
    return '⏳ Противник ещё размещает отряды — дождитесь его готовности (бой начнётся автоматически).';
}

// Можно ли стороне side ('player'|'enemy') стоять на клетке key по правилам зон
function placementSideAllowed(battle, side, key, squad) {
    const p = battle && battle.placement;
    const squads = side === 'player' ? (battle && battle.playerSquads || []) : (battle && battle.tacticalMap && battle.tacticalMap.enemySquads || []);
    if (squad && squad.fixedTacticalPosition && squad.fixedTacticalPosition.key === key && squad.fixedTacticalPosition.hexKey === battle.hexKey) return true;
    if (!squad && squads.some(s => s.fixedTacticalPosition && s.fixedTacticalPosition.key === key && s.fixedTacticalPosition.hexKey === battle.hexKey)) return true;
    if (squad) {
        // ⚡ v13.208 (п.12) / v13.209: техника не разворачивается на гексах,
        //    куда не может заехать по своим правилам движения. Лес разрешён
        //    той технике, которая может по нему перемещаться (обе стороны).
        const map = (battle && battle.tacticalMap) || ((typeof appData !== 'undefined' && appData) ? appData.map : null);
        const cell = map && map.grid ? map.grid[key] : null;
        if (typeof placementVehicleTerrainBlocked === 'function' && placementVehicleTerrainBlocked(squad, cell, key)) return false;
    }
    if (!p) return true;
    if (p.ambush) return true;
    if (p.battleMode === 'meeting') return placementZoneKeys(p.entryDirs && p.entryDirs[side] || p.entryDir, placementMapSize(battle)).includes(key);
    if (side === 'player' && placementBicycleBlitzEligible(battle, squad)) {
        const unitName = String(squad.opUnitName || '');
        const dir = p.bicycleBlitzDirections && p.bicycleBlitzDirections[unitName];
        return !!dir && placementBicycleBlitzZoneKeys(battle, unitName, dir).includes(key);
    }
    // ⚡ v13.099 (п.18): подкрепление обороны входит со своим подразделением
    //    с той стороны, откуда оно пришло на гекс боя (полоса у соответствующего края).
    if (squad && squad.placementArrivalDir) {
        const arrivalZone = placementZoneKeys(squad.placementArrivalDir, placementMapSize(battle));
        return arrivalZone.includes(key);
    }
    const zone = placementZoneKeys(p.entryDir, placementMapSize(battle));
    const inZone = zone.includes(key);
    return (p.attackerSide === side) ? inZone : tacticalDefenderZoneKeys(placementMapSize(battle)).includes(key);
}

// Проверка при размещении (режим «🏷️ Разместить» / «📌 Разместить врага»).
// wasPlaced — отряд уже стоял на карте до этого клика (переставляем).
// allowReposition — явное «перемещение» уже размещённого отряда (режим перемещения врага).
// Возвращает текст запрета или null.
// ⚡ v13.264 (п.6): лимит — не более 3 отрядов ОДНОЙ стороны на гексе.
function placementHexStackFull(cell, side, selfIdx) {
    if (!cell) return false;
    const ids = side === 'enemy' ? (cell.enemySquadIds || []) : (cell.squadIds || []);
    return ids.filter(i => i !== selfIdx).length >= 3;
}
function placementCheckPlace(side, key, wasPlaced, squad, allowReposition) {
    if (squad && (squad.isDestroyed || squad.isRetreated || squad.status === 'retreated' || (squad.fighters || []).every(f => !f || f.hp <= 0))) return 'Уничтоженный или отступивший отряд нельзя размещать.';
    const battle = getCurrentBattleRecord();
    // ⚡ v13.066: закреплённый ДОТ нельзя переставлять, но только в СВОЁМ
    //    оперативном гексе: ДОТы одного юнита могут стоять на разных гексах,
    //    и в чужом бою отряд ДОТа размещается как обычный.
    if (squad && squad.fixedTacticalPosition) {
        const sameHex = !battle || !battle.hexKey || String(squad.fixedTacticalPosition.hexKey) === String(battle.hexKey);
        if (sameHex) return key === squad.fixedTacticalPosition.key ? null : 'ДОТ закреплён на постоянной позиции.';
    }
    const p = battle && battle.placement;
    if (!p) return null;
    if (p.phase === 'done' && wasPlaced) return null; // после размещения — как раньше (свободная перестановка)
    // Разрешаем перестановку уже размещённых отрядов до нажатия Finish:
    // кликнутый отряд снимается с прежнего гекса и ставится на новый
    // (проверка зоны ниже всё равно не даст поставить вне своей зоны).
    if (p.phase !== 'done' && wasPlaced && !allowReposition) {
        if (side === 'player' && p.bicycleBlitzReposition && placementBicycleBlitzEligible(battle, squad)) return null;
        // было: return '⛔ Уже размещён ...' — теперь разрешаем reposition
    }
    if (p.phase !== 'done' && side === 'player' && p.playerReady) return '✅ Вы уже завершили размещение — переставлять отряды нельзя, ждём противника.';
    if (p.bicycleBlitzReposition && side === 'player' && !placementBicycleBlitzEligible(battle, squad)) {
        return '⛔ Дополнительное размещение «Велоблиц» доступно только атакующему велосипедному взводу.';
    }
    if (placementBicycleBlitzEligible(battle, squad) && !(p.bicycleBlitzDirections && p.bicycleBlitzDirections[squad.opUnitName])) {
        return '🚲 Сначала выберите фланг «Велоблица» в панели размещения.';
    }
    // ⚡ v13.264 (п.6): на гексе уже 3 отряда — больше не ставим (и не
    //    переставляем сюда): пересчёт без самого отряда, чтобы перестановка
    //    «на своё место» и повторный клик не считались нарушением.
    try {
        const grid6 = placementBattleGrid(battle);
        const cell6 = grid6 && grid6[key];
        if (cell6) {
            const pool6 = side === 'player'
                ? (typeof appData !== 'undefined' ? appData.squads : null)
                : (typeof appData !== 'undefined' && appData.map ? appData.map.enemySquads : null);
            const self6 = pool6 && squad ? pool6.indexOf(squad) : -1;
            if (placementHexStackFull(cell6, side, self6)) {
                return '⛔ На гексе уже 3 отряда — лимит стека, выберите соседний гекс.';
            }
        }
    } catch (e) {}
    if (placementSideAllowed(battle, side, key, squad)) return null;
    // Обороняющемуся игроку не раскрываем направление и форму стартовой зоны атакующего.
    if (squad && squad.placementArrivalDir && p.attackerSide !== side) {
        return `⛔ Подкрепление размещается со стороны, откуда пришло (${PLACEMENT_DIR_LABELS[squad.placementArrivalDir] || squad.placementArrivalDir}) — подсвеченная полоса у края карты.`;
    }
    if (p.battleMode === 'meeting') return '⛔ Встречный бой: размещайтесь в 3 рядах у своего края входа.';
    const isAttacker = (p.attackerSide === side);
    const who = side === 'player' ? 'Ваш' : 'Вражеский';
    return isAttacker
        ? `⛔ ${who} отряд атакует и размещается только в зоне входа (${PLACEMENT_DIR_LABELS[p.entryDir]}, 3 ряда у края — подсвечено на карте).`
        : `⛔ ${who} отряд обороняется — край и 3 ряда рядом с каждым краем запрещены (минимум 4 гекса от края).`;
}

// позиции отрядов на сетке: индекс → 'c,r'
function placementPositions(grid, field) {
    const pos = {};
    Object.keys(grid || {}).forEach(k => {
        const cell = grid[k];
        if (!cell || !Array.isArray(cell[field])) return;
        cell[field].forEach(i => { pos[i] = k; });
    });
    return pos;
}

// При срабатывании засады противник не использует стартовую полосу: его живые
// отряды (кроме скрытого десанта внутри БТР) случайно расставляются по карте.
function placementRandomizeAmbushEnemies(tacticalMap, entryDir) {
    if (!tacticalMap || !tacticalMap.grid || !Array.isArray(tacticalMap.enemySquads)) return {};
    const grid = tacticalMap.grid;
    const squads = tacticalMap.enemySquads;
    const positions = placementPositions(grid, 'enemySquadIds');
    const fixed = new Set();
    squads.forEach((s, i) => {
        if (!s || !s.fixedTacticalPosition || !s.fixedTacticalPosition.key) return;
        const sameBattle = !s.fixedTacticalPosition.hexKey || String(s.fixedTacticalPosition.hexKey) === String(tacticalMap.hexKey);
        if (sameBattle) fixed.add(i);
    });
    Object.keys(grid).forEach(key => {
        const cell = grid[key];
        if (!cell) return;
        cell.enemySquadIds = (cell.enemySquadIds || []).filter(i => fixed.has(i));
    });
    squads.forEach((s, i) => {
        if (!s) return;
        s.detected = true;
        // hidden is reserved for passengers inside carriers; all deployed enemy
        // combat squads are revealed for an ambush deployment.
        if (!fixed.has(i)) delete s.hexPos;
    });
    const passable = Object.keys(grid).filter(key => {
        if (!/^\d+,\d+$/.test(key) || !grid[key]) return false;
        const type = grid[key].type;
        const terrain = (typeof TERRAIN_DATA !== 'undefined' && TERRAIN_DATA && TERRAIN_DATA[type]) || null;
        return !terrain || (Number.isFinite(Number(terrain.baseCost)) && Number(terrain.baseCost) < 999);
    });
    // ⚡ v13.208 (п.15): вошедший в засаду противник разворачивается У КРАЯ
    //    карты — на той стороне, с которой вошёл (полоса входа атакующего),
    //    а не в любой точке карты. Техника — только на проходимой для неё
    //    местности вне леса (п.12).
    const size = tacticalMap.mapSize || (typeof TACTICAL_MAP_SIZE !== 'undefined' ? TACTICAL_MAP_SIZE : 20);
    const stripKeys = new Set(entryDir ? placementZoneKeys(entryDir, size) : []);
    const suit = key => {
        const cell = grid[key];
        if (!cell) return false;
        if ((cell.squadIds || []).length) return false;
        return true;
    };
    const entryStrip = stripKeys.size ? passable.filter(key => stripKeys.has(key) && suit(key)) : [];
    // v13.209: техника засады — только вне непроходимых для неё гексов; лес
    // разрешён тем машинам, которые умеют по нему двигаться (п.12).
    const entryStripVehicles = entryStrip.filter(key => !isVehicleImpassablePlacement(grid[key]));
    const available = entryStrip.filter(key => !(grid[key].enemySquadIds || []).length);
    const availableVehicles = entryStripVehicles.filter(key => !(grid[key].enemySquadIds || []).length);
    // Fallback: прежнее поведение (вся карта) — если полоса входа забита.
    const wholeMap = passable.filter(suit);
    const wholeMapVehicles = wholeMap.filter(key => !isVehicleImpassablePlacement(grid[key]));
    const shuffle = arr => {
        for (let i = arr.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [arr[i], arr[j]] = [arr[j], arr[i]];
        }
        return arr;
    };
    shuffle(available); shuffle(availableVehicles); shuffle(wholeMap); shuffle(wholeMapVehicles);
    // If every empty tile is taken, allow enemy stacking but never overwrite a
    // friendly deployment cell.
    const fallback = (stripKeys.size ? passable.filter(key => stripKeys.has(key) && !(grid[key].squadIds || []).length) : [])
        .concat(passable.filter(key => !(grid[key].squadIds || []).length));
    for (let i = fallback.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [fallback[i], fallback[j]] = [fallback[j], fallback[i]];
    }
    const result = {};
    let next = 0, nextVehicle = 0, fellBack = false;
    squads.forEach((s, i) => {
        if (!s || s.hidden || s.isDestroyed || (s.fighters || []).every(f => !f || f.hp <= 0)) return;
        let key = fixed.has(i) ? positions[i] : null;
        if (!key) {
            const armored = !!(s.armor || s.isVehicle ||
                (typeof vehicleFamilyFor === 'function' && vehicleFamilyFor(s)));
            const list = armored ? (nextVehicle < availableVehicles.length ? availableVehicles : wholeMapVehicles) :
                (next < available.length ? available : wholeMap);
            if (armored) { key = list[nextVehicle++] || null; } else { key = list[next++] || null; }
            if (!key) {
                fellBack = true;
                key = fallback.find(k => !placementHexStackFull(grid[k], 'enemy', i) && !(grid[k].enemySquadIds || []).includes(i))
                    || passable.find(k => !placementHexStackFull(grid[k], 'enemy', i)) || passable[0];
            }
        }
        if (!key || !grid[key]) return;
        let cell = grid[key];
        // ⚡ v13.264 (п.6): если выбранный гекс уже заполнен (3 отряда) —
        //    ищем ближайший свободный, иначе отряд остаётся без позиции.
        if (placementHexStackFull(cell, 'enemy', i)) {
            const alt = passable.find(k => !placementHexStackFull(grid[k], 'enemy', i) && !(grid[k].squadIds || []).length) ||
                passable.find(k => !placementHexStackFull(grid[k], 'enemy', i));
            if (alt) { key = alt; cell = grid[key]; }
        }
        if (!Array.isArray(cell.enemySquadIds)) cell.enemySquadIds = [];
        if (!cell.enemySquadIds.includes(i)) cell.enemySquadIds.push(i);
        s.hexPos = key.split(',').map(Number);
        result[i] = key;
    });
    return result;
}
// Локальный предикат местности для техники при расстановке засады (п.12):
// непроходимые типы — по тем же правилам, что и getMovementCost. Лес техники
// не запрещается: ограничение — только реальная проходимость самой машины.
function isVehicleImpassablePlacement(cell) {
    return !cell || ['water', 'swamp_passable', 'swamp_impassable', 'rocks', 'craters'].includes(String(cell.type || 'grass'));
}

function placementSideStatus(battle, side) {
    const grid = (appData.map && appData.map.grid) || {};
    const list = side === 'player' ? (appData.squads || []) : ((appData.map && appData.map.enemySquads) || []);
    const pos = placementPositions(grid, side === 'player' ? 'squadIds' : 'enemySquadIds');
    const placed = [], unplaced = [], violations = [];
    list.forEach((s, i) => {
        if (!s || s.hidden || s.isDestroyed) return;
        const alive = (s.fighters || []).some(f => f && f.hp > 0);
        if (!alive) return;
        if (pos[i]) {
            placed.push(s.name);
            if (!placementSideAllowed(battle, side, pos[i], s)) violations.push(`${s.name} (${pos[i]})`);
        } else unplaced.push(s.name);
    });
    return { placed, unplaced, violations, total: placed.length + unplaced.length };
}

// Отряды игрока для панели перетаскивания. До подтверждения размещения
// доступны и уже выставленные отряды — игрок может переставлять их между
// допустимыми гексами; после завершения фазы остаются только резервы.
function placementTrayUnplacedSquads(battle, includePlaced) {
    const grid = placementBattleGrid(battle) || {};
    const placedIdx = new Set();
    Object.keys(grid).forEach(k => {
        const cell = grid[k];
        if (cell && Array.isArray(cell.squadIds)) cell.squadIds.forEach(i => placedIdx.add(i));
    });
    const p = battle && battle.placement;
    const canReposition = includePlaced === true;
    // ⚡ v13.136 (п.4): источник отрядов — тот же, что у placementSideStatus;
    //    в кампании это appData.squads, но на старых сейвах мог остаться только
    //    battle.playerSquads — берём непустой список.
    const source = (Array.isArray(appData.squads) && appData.squads.length)
        ? appData.squads : ((battle && battle.playerSquads) || []);
    return source.map((s, i) => ({ s, i })).filter(x =>
        x.s && !x.s.hidden && !x.s.isDestroyed &&
        // ⚡ v13.215 (п.3): отряды, отступившие за край карты (и сдавшиеся),
        //    покинули бой — они НЕ подкрепление и не должны ждать размещения,
        //    блокируя завершение фазы и отступление.
        !x.s.isRetreated && !x.s.isSurrendered && !x.s.isRouting &&
        x.s.status !== 'retreated' && x.s.status !== 'surrendered' &&
        (x.s.fighters || []).some(f => f && f.hp > 0) &&
        (canReposition || !placedIdx.has(x.i)));
}

// ═══════════════════════════════════════════════════════════════════════════
// ⚡ v13.184 (п.2): панель расстановки — отряды СГРУППИРОВАНЫ ПО ВЗВОДАМ.
//
//    Раньше резерв был одним длинным списком фишек, и в бою с участием
//    нескольких взводов было непонятно, кто чей. Теперь каждая группа — свой
//    взвод (поле squad.opUnitName; без него — «Без привязки к взводу»),
//    с заголовком, цветной меткой и счётчиком отрядов.
// ═══════════════════════════════════════════════════════════════════════════
function placementPlatoonLabel(squad) {
    return String((squad && squad.opUnitName) || 'Без привязки к взводу');
}

// Устойчивый порядок групп: по первому появлению в списке отрядов боя.
function placementGroupByPlatoon(entries) {
    const groups = [];
    const index = new Map();
    (entries || []).forEach(entry => {
        if (!entry || !entry.s) return;
        const label = placementPlatoonLabel(entry.s);
        if (!index.has(label)) {
            index.set(label, groups.length);
            groups.push({ label, entries: [] });
        }
        groups[index.get(label)].entries.push(entry);
    });
    return groups;
}

function placementEscape(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// HTML панели: группы по взводам, в каждой — свои фишки.
function placementTrayGroupsHtml(entries, options) {
    const opts = options || {};
    const groups = placementGroupByPlatoon(entries);
    if (!groups.length) {
        return `<div style="color:#9ad3a8;">${opts.emptyText || 'Все отряды размещены.'}</div>`;
    }
    const colorOf = (typeof window !== 'undefined' && typeof window.tacticalPlatoonColor === 'function')
        ? window.tacticalPlatoonColor : null;
    return groups.map((group, groupIdx) => {
        const color = colorOf ? colorOf(group.label, groupIdx) : null;
        const border = color || '#3f7a54';
        return `<div class="battle-placement-group" style="border-left-color:${border};">` +
            `<div class="battle-placement-group-title">` +
            (color ? `<span class="battle-placement-group-dot" style="background:${color};"></span>` : '') +
            `${placementEscape(group.label)}<span class="battle-placement-group-count">${group.entries.length}</span></div>` +
            `<div class="battle-placement-tray-units">` +
            group.entries.map(x =>
                `<button type="button" class="battle-placement-chip" data-battle-place-unit="${x.i}" ` +
                `style="border-color:${border};" title="${placementEscape(x.s.name)}">` +
                (x.s.icon ? `<img src="${placementEscape(x.s.icon)}" alt="">` : '') +
                `<span>${placementEscape(x.s.name)}</span></button>`).join('') +
            `</div></div>`;
    }).join('');
}

// ⚡ v13.226: подготовка одиночного боя — уже расставленные отряды можно
//    перетаскивать по карте (свои — всегда, отряды противника — в офлайне,
//    где игрок расставляет обе стороны). Редактор местности/меток не затрагивается.
function standalonePlacementDragActive() {
    if (typeof inStandaloneBattle === 'undefined' || !inStandaloneBattle) return false;
    if (typeof appData === 'undefined' || !appData || appData.currentBattleId) return false;
    if (typeof standaloneRosterEditable !== 'function' || !standaloneRosterEditable()) return false;
    const mode = appData.map && appData.map.mode;
    return !mode || ['view', 'place', 'placeEnemy', 'placePlayer'].includes(mode);
}
function standalonePlacementCanDragEnemies() {
    return standalonePlacementDragActive() &&
        !(typeof onlineStandaloneSession === 'function' && onlineStandaloneSession());
}
// Какой отряд «под пальцем» на гексе: свой (приоритет) или противника.
function standalonePlacementPickAt(key) {
    const cell = key && appData.map.grid && appData.map.grid[key];
    if (!cell) return null;
    const own = (cell.squadIds || []).filter(i => appData.squads[i] && !appData.squads[i].embarkedInBtr);
    if (own.length) return { side: 'player', idx: own.includes(appData.map.placementSquadIdx) ? appData.map.placementSquadIdx : own[own.length - 1] };
    if (standalonePlacementCanDragEnemies()) {
        const foes = (cell.enemySquadIds || []).filter(i => (appData.map.enemySquads || [])[i]);
        if (foes.length) return { side: 'enemy', idx: foes[foes.length - 1] };
    }
    return null;
}
function standalonePlacementDropEnemy(idx, key) {
    const hex = appData.map.grid && appData.map.grid[key];
    if (!hex || !(appData.map.enemySquads || [])[idx] || typeof placeExistingEnemyOnHex !== 'function') return false;
    placeExistingEnemyOnHex(hex, idx, key);
    const enemy = appData.map.enemySquads[idx];
    return !!(enemy && (hex.enemySquadIds || []).includes(idx) && (enemy.hexPos = key.split(',').map(Number)));
}

// ⚡ v13.257 (итерация 18, оп.п.7): НА ЭТАПЕ РАССТАНОВКИ ОТРЯД МОЖНО
//    ПРОСТО ВЫБРАТЬ нажатием: тап по гексу со своими теперь выбирает
//    стоящий там отряд (раньше всегда клал туда следующий). Укладывать
//    несколько отрядов в один гекс по-прежнему можно — отряд берут
//    в лотке (это взводит «режим укладки») и жмут гекс.
function placementArmSquad(idx) {
    const map = typeof appData !== 'undefined' && appData && appData.map;
    if (!map || !Number.isInteger(idx)) return false;
    map.placementArmed = true;
    map.placementSquadIdx = idx;
    const select = document.getElementById('squadToPlace');
    if (select && [...select.options].some(o => o.value === String(idx))) select.value = String(idx);
    return true;
}
function placementDisarm() {
    if (typeof appData !== 'undefined' && appData && appData.map) appData.map.placementArmed = false;
}
// Выбор уже стоящего отряда тапом: отряд остаётся на месте и
// становится выбранным — следующий тап по другому гексу его переставит.
function placementSelectPlacedSquad(idx, key) {
    const map = typeof appData !== 'undefined' && appData && appData.map;
    const squad = (typeof appData !== 'undefined' && appData && (appData.squads || [])[idx]) || null;
    if (!map || !squad) return false;
    map.placementSelectedIdx = idx;
    placementDisarm();
    try { if (typeof setMapMode === 'function') setMapMode('place'); } catch (e) {}
    map.placementSquadIdx = idx;
    const select = document.getElementById('squadToPlace');
    if (select && [...select.options].some(o => o.value === String(idx))) select.value = String(idx);
    const fighters = (squad.fighters || []).filter(f => f && Number(f.hp) > 0).length;
    placementInfo(`✋ Выбран «${placementEscape(squad.name || '')}» (гекс ${key}, бойцов ${fighters}). Нажмите другой гекс или перетащите значок, чтобы переставить.`, '#f1c40f');
    try { if (typeof renderPlacementPanel === 'function') renderPlacementPanel(); } catch (e) {}
    try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
    return true;
}

// ⚡ v13.240: какой отряд ждёт гекса для расстановки (и это не тот, что стоит под пальцем).
function placementPendingSelection(pickedIdx, pickedEnemy) {
    const map = typeof appData !== 'undefined' && appData && appData.map;
    if (!map) return null;
    if (!map.placementArmed) return null;
    if (map.mode === 'place' && Number.isInteger(map.placementSquadIdx) && (appData.squads || [])[map.placementSquadIdx] &&
        (pickedEnemy || pickedIdx !== map.placementSquadIdx)) return { side: 'player', idx: map.placementSquadIdx };
    if (map.mode === 'placeEnemy' && Number.isInteger(map.placementEnemyIdx) && (map.enemySquads || [])[map.placementEnemyIdx] &&
        (!pickedEnemy || pickedIdx !== map.placementEnemyIdx)) return { side: 'enemy', idx: map.placementEnemyIdx };
    return null;
}
function placementApplyPendingTap(pending, key) {
    if (!pending || !key || typeof handleHexAction !== 'function') return false;
    const map = appData.map;
    if (pending.side === 'enemy') {
        if (map.mode !== 'placeEnemy') return false;
        map.placementEnemyIdx = pending.idx;
    } else {
        if (map.mode !== 'place') return false;
        map.placementSquadIdx = pending.idx;
        const select = document.getElementById('squadToPlace');
        if (select && [...select.options].some(o => o.value === String(pending.idx))) select.value = String(pending.idx);
    }
    // Укладка выполнена — режим укладки снимаем, чтобы следующий тап
    // снова выбирал отряд, а не клал их стопкой.
    map.placementArmed = false;
    map.placementForcePlace = true;
    try { handleHexAction(key, null); } catch (e) { console.warn('placement tap on occupied hex:', e && e.message); } finally { map.placementForcePlace = false; }
    try { if (typeof renderPlacementPanel === 'function') renderPlacementPanel(); } catch (e) {}
    return true;
}

// ⚡ v13.129 (п.5): перетаскивание карточек отрядов из панели на тактическую карту
function installBattlePlacementTray() {
    if (typeof window === 'undefined' || window.__battlePlacementTrayBound) return;
    if (typeof document === 'undefined') return;
    window.__battlePlacementTrayBound = true;
    let drag = null;
    const moveGhost = (x, y) => {
        const ghost = document.querySelector('[data-op-placement-ghost]');
        if (!ghost) return;
        ghost.style.left = `${Math.round(x + 12)}px`;
        ghost.style.top = `${Math.round(y + 12)}px`;
    };
    const removeGhost = () => {
        const ghost = document.querySelector('[data-op-placement-ghost]');
        if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
    };
    document.addEventListener('pointerdown', event => {
        const btn = event.target && event.target.closest ? event.target.closest('[data-battle-place-unit]') : null;
        if (!event.target || (event.button || 0) > 0) return;
        let idx, ambush=false, enemy=false, fromButton=false, placementDone=false;
        // ⚡ v13.242: выбор оси сектора ДОТа — нажатие по карте уходит в handleHexAction, не в перетаскивание.
        if (event.target.id === 'gameMap' && typeof standaloneDotSectorPickActive === 'function' && standaloneDotSectorPickActive()) return;
        // ⚡ v13.257 (оп.п.7): противник взят кнопкой «Разместить» — тап по гексу
        //    ставит именно его: не перетаскиваем и не переключаем выбор на стоящего в гексе.
        // ⚡ v13.277 (п.3): НО раньше ранний return отдавал весь жест пан-хендеру —
        //    пока стоял вооруженный враг, перетаскивание уже размещенных отрядов было
        //    мертво («вместо перетаскивания двигается карта»). Теперь: пустой гекс —
        //    прежний тап-постановка врага, а отряд под пальцем идет в общую ветку
        //    перетаскивания; короткий тап без движения ставит врага (см. pointerup).
        let armedEnemyTap = false;
        if (event.target.id === 'gameMap' && appData.map && appData.map.placementEnemyArmed && appData.map.mode === 'placeEnemy') {
            const armedKey = tacticalCanvasHexAt(event.clientX, event.clientY, event.target);
            const armedPick = typeof standalonePlacementPickAt === 'function' ? standalonePlacementPickAt(armedKey) : null;
            if (!armedPick) return;
            armedEnemyTap = true;
        }
        // ⚡ v13.227: кнопку «📍» отряда противника из панели подготовки можно перетащить на карту
        const enemyBtn = !btn && event.target.closest ? event.target.closest('[data-battle-place-enemy]') : null;
        if (enemyBtn) {
            if (!standalonePlacementCanDragEnemies()) return;
            idx = Number(enemyBtn.getAttribute('data-battle-place-enemy'));
            if (!Number.isInteger(idx)) return;
            drag = { idx, ambush: false, enemy: true, fromButton: true, x: event.clientX, y: event.clientY, moved: false };
            return; // без preventDefault: короткое нажатие остаётся обычным click
        }
        if (!btn && event.target.id==='gameMap' && typeof hexEditorState!=='undefined' && hexEditorState?.kind==='ambush') {
            const st=hexEditorState, key=tacticalCanvasHexAt(event.clientX,event.clientY,event.target);
            const unit=ambushEditorUnit(st), squads=ambushEditorSquads(unit);
            idx=squads.findIndex(s=>unit.ambushDeployment?.positions[s.name]===key);
            if (idx<0) return;
            st.ambushSquadIndex=idx;ambush=true;
        } else if (btn) idx = Number(btn.getAttribute('data-battle-place-unit'));
        else {
            if (event.target.id !== 'gameMap') return;
            const battle = getCurrentBattleRecord(), p = battle && battle.placement;
            const key = tacticalCanvasHexAt(event.clientX,event.clientY,event.target);
            if (p && p.phase !== 'done' && !p.playerReady) {
                const ids=key && appData.map.grid[key]?.squadIds;
                idx = ids?.includes(appData.map.placementSquadIdx) ? appData.map.placementSquadIdx : ids?.[0];
            } else if (standalonePlacementDragActive()) {
                const pick = standalonePlacementPickAt(key);
                if (!pick) return;
                idx = pick.idx; enemy = pick.side === 'enemy';
            } else if ((typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle) || (p && p.phase === 'done')) {
                // ⚡ v13.272 (п.1): расстановка завершена (панель скрыта) — раньше
                //    пустой return отдавал жест пан-хенлеру и карта ездила вместо отряда.
                //    Теперь тап выбирает своего отряда, перетаскивание двигает его.
                const ids = key && appData.map.grid[key] && Array.isArray(appData.map.grid[key].squadIds)
                    ? appData.map.grid[key].squadIds : [];
                // ⚡ v13.276 (ACTIVE11 п.1): в захват тапа попадают только ЖИВЫЕ свои отряды —
                // погибший на метке гекса не должен перехватывать тап у выбранного отряда.
                const own = ids.filter(i => Number.isInteger(i) && (appData.squads || [])[i]
                    && typeof tacticalSquadSelectable === 'function' && tacticalSquadSelectable((appData.squads || [])[i]));
                if (!own.length) return;
                idx = own.includes(appData.map.placementSquadIdx) ? appData.map.placementSquadIdx : own[own.length - 1];
                placementDone = true;
            } else return;
        }
        if (!Number.isInteger(idx)) return;
        // ⚡ v13.257 (оп.п.7): короткий тап по значку в лотке — взять отряд в руку;
        //    тап по иконке на карте — выбрать стоящий там отряд.
        const fromChip = !!btn;
        // ⚡ v13.240: уже выбран другой отряд для расстановки — короткое нажатие по занятому
        //    гексу ставит ВЫБРАННЫЙ отряд туда же (несколько отрядов в одном гексе), а не
        //    перехватывает стоящий там отряд. Перетаскивание стоящего отряда работает как раньше.
        let pendingPlace = !btn && !ambush && event.target.id === 'gameMap' ? placementPendingSelection(idx, enemy) : null;
        if (placementDone) pendingPlace = null; // ⚡ v13.272: боевой дроп — без отложенной укладки
        // ⚡ v13.266 (п.2): выбранный в списке/лотке отряд ЕЩЁ НЕ стоит на этом
        //    гексе (неразмещённый либо стоящий в другом) — тап по занятому гексу
        //    ИМЕННО мимо иконок укладывает его стопкой (в т.ч. в расстановке
        //    кампании, где лоток не взводит укладку), а не перехватывает стоящего.
        //    Тап по иконке стоящего отряда — как раньше, это его выбор.
        if (!pendingPlace && !btn && !ambush && !enemy && event.target.id === 'gameMap' &&
            appData.map && appData.map.mode === 'place') {
            const selSelect = document.getElementById('squadToPlace');
            const selIdx = Number.isInteger(appData.map.placementSquadIdx)
                ? appData.map.placementSquadIdx
                : parseInt(selSelect && selSelect.value, 10);
            if (Number.isInteger(selIdx) && selIdx >= 0 && (appData.squads || [])[selIdx]) {
                const tapKey = typeof tacticalCanvasHexAt === 'function'
                    ? tacticalCanvasHexAt(event.clientX, event.clientY, event.target) : null;
                const cell = tapKey && appData.map.grid && appData.map.grid[tapKey];
                const ownIds = (cell && Array.isArray(cell.squadIds) ? cell.squadIds : [])
                    .filter(i => Number.isInteger(i) && (appData.squads || [])[i]);
                const selOnHex = ownIds.includes(selIdx);
                let onIcon = false;
                try {
                    if (ownIds.length && typeof window !== 'undefined' && typeof window.tacticalSquadAtPoint === 'function') {
                        const hit = window.tacticalSquadAtPoint(tapKey, event.clientX, event.clientY);
                        onIcon = !!(hit && Number.isInteger(hit.squadId) && ownIds.includes(hit.squadId));
                    }
                } catch (e) {}
                const selPlaced = Object.keys(appData.map.grid || {}).some(k => {
                    const c = appData.map.grid[k];
                    return !!(c && Array.isArray(c.squadIds) && c.squadIds.includes(selIdx));
                });
                if (!selOnHex && !selPlaced && !onIcon) pendingPlace = { side: 'player', idx: selIdx };
            }
        }
        window.__battlePlacementDragging = true;
        event.stopPropagation();
        drag = { idx, ambush, enemy, fromChip, placementDone, armedEnemyTap, x: event.clientX, y: event.clientY, moved: false, pendingPlace,
            key: pendingPlace ? tacticalCanvasHexAt(event.clientX, event.clientY, event.target) : null };
        // ⚡ v13.308 (п.1): долгое удержание БЕЗ клавиатуры — палец/мышь неподвижно
        //    500 мс в бою: выбранный отряд перемещается в этот гекс (forceMove),
        //    даже если удержание началось на иконке своего отряда. Тап по иконке
        //    по-прежнему выбирает, тап по пустому месту движет, удержание движет
        //    в любом случае — на планшете выбор и перемещение больше не спорят.
        if (placementDone && !ambush && !enemy) {
            drag.longPressTimer = setTimeout(() => {
                const lpDrag = drag;
                if (lpDrag) lpDrag.longPressTimer = null;
                if (!lpDrag || lpDrag.moved || lpDrag.longPressFired) return;
                const lpCanvas = document.getElementById('gameMap');
                const lpKey = lpCanvas && typeof tacticalCanvasHexAt === 'function'
                    ? tacticalCanvasHexAt(lpDrag.x, lpDrag.y, lpCanvas) : null;
                if (!lpKey || typeof handleHexAction !== 'function') return;
                let lpPoint = { forceMove: true, longPress: true };
                try {
                    const lpRect = lpCanvas.getBoundingClientRect();
                    const lpDpr = canvasBackingScale(lpCanvas);
                    lpPoint.x = (lpDrag.x - lpRect.left) * ((lpCanvas.width / lpDpr) / lpRect.width);
                    lpPoint.y = (lpDrag.y - lpRect.top) * ((lpCanvas.height / lpDpr) / lpRect.height);
                } catch (e) {}
                lpDrag.longPressFired = true;
                try { handleHexAction(lpKey, lpPoint); } catch (e) { console.warn('long-press move:', e && e.message); }
            }, 500);
        }
        try { event.preventDefault(); } catch (e) {}
    }, { passive: false, capture:true });
    document.addEventListener('pointermove', event => {
        if (!drag) return;
        if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) <= 7) return;
        if (!drag.moved) {
            drag.moved = true;
            // ⚡ v13.308 (п.1): движение пальца отменяет удержание (дальше — перетаскивание).
            if (drag.longPressTimer) { clearTimeout(drag.longPressTimer); drag.longPressTimer = null; }
            const ghost = document.createElement('div');
            ghost.className = 'op-placement-ghost';
            const s = drag.ambush ? ambushEditorSquads(ambushEditorUnit(hexEditorState))[drag.idx]
                : drag.enemy ? (appData.map.enemySquads || [])[drag.idx] : (appData.squads || [])[drag.idx];
            ghost.textContent = (s && s.name) || 'Отряд';
            ghost.setAttribute('data-op-placement-ghost', '1');
            document.body.appendChild(ghost);
        }
        moveGhost(event.clientX, event.clientY);
    }, { passive: true });
    document.addEventListener('pointerup', event => {
        const d = drag;
        drag = null;
        // ⚡ v13.308 (п.1): отпускание гасит таймер удержания.
        if (d && d.longPressTimer) { clearTimeout(d.longPressTimer); d.longPressTimer = null; }
        setTimeout(()=>{window.__battlePlacementDragging=false;},0);
        removeGhost();
        if (!d) return;
        if (d.moved) window.__battlePlacementSuppressUntil=Date.now()+350;
        // ⚡ v13.277 (п.3): короткий тап при вооруженном враге (v13.257) — ставим
        //    врага тем же handleHexAction, что и обычный click (click подавлен
        //    preventDefault'ом pointerdown). Без движения отряд НЕ выбирается —
        //    семантика тапа сохраняется, а перетаскивание работает при d.moved.
        if (d.armedEnemyTap && !d.moved) {
            window.__battlePlacementSuppressUntil = Date.now() + 450;
            window.__battlePlacementSuppressClick = { x: d.x, y: d.y, expires: Date.now() + 2500 };
            const canvasA = document.getElementById('gameMap');
            const keyA = canvasA && typeof tacticalCanvasHexAt === 'function'
                ? tacticalCanvasHexAt(d.x, d.y, canvasA) : null;
            if (keyA) {
                let pointA = null;
                try {
                    const rectA = canvasA.getBoundingClientRect();
                    const dprA = canvasBackingScale(canvasA);
                    pointA = {
                        x: (d.x - rectA.left) * ((canvasA.width / dprA) / rectA.width),
                        y: (d.y - rectA.top) * ((canvasA.height / dprA) / rectA.height)
                    };
                } catch (e) { pointA = null; }
                try { handleHexAction(keyA, pointA); } catch (e) { console.warn('armed enemy tap:', e && e.message); }
            }
            return;
        }
        if (d.placementDone) {
            // ⚡ v13.308 (п.1): удержание уже переместило отряд (forceMove) —
            //    гасим последующий тап и отложенный click, чтобы жест не сработал дважды.
            if (d.longPressFired) {
                window.__battlePlacementSuppressUntil = Date.now() + 450;
                window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
                return;
            }
            // ⚡ v13.272 (п.1): бой — тап выбирает отряд, перетаскивание двигает
            //    его по гексам (штатный click-move с ОД), карта НЕ двигается.
            const canvasD = document.getElementById('gameMap');
            const keyD = canvasD && typeof tacticalCanvasHexAt === 'function'
                ? tacticalCanvasHexAt(event.clientX, event.clientY, canvasD) : null;
            const curKey = typeof getBattleSquadHex === 'function'
                ? getBattleSquadHex(appData.map.grid, d.idx, false) : null;
            if (!d.moved) {
                // ⚡ v13.276 (ACTIVE11 п.1): единый путь тапа — выбор/снятие/движение/
                // переключение решает handleHexAction по точке тапа. Тап НЕ по выбранному
                // отряду больше не перехватывает управление: движение идёт даже на гекс
                // своего отряда и на метку погибшего; выбор другого — только если гекс
                // недостижим (case2/case4 handleHexAction).
                window.__battlePlacementSuppressUntil = Date.now() + 350; // не дать click продублировать
                window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
                if (!keyD) return;
                let pointD = null;
                try {
                    const rectD = canvasD.getBoundingClientRect();
                    const dprT = canvasBackingScale(canvasD);
                    pointD = {
                        x: (event.clientX - rectD.left) * ((canvasD.width / dprT) / rectD.width),
                        y: (event.clientY - rectD.top) * ((canvasD.height / dprT) / rectD.height)
                    };
                } catch (e) { pointD = null; }
                if (typeof handleHexAction === 'function') handleHexAction(keyD, pointD);
                return;
            }
            if (!keyD) return;
            window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
            if (typeof mapSelectSquadOnMap === 'function') mapSelectSquadOnMap(d.idx, (curKey && curKey.key) || keyD);
            // ⚡ v13.301 (п.2): отпускание на СВОЁМ гексе — это выбор, а не ход:
            //    handleHexAction на том же гексе снимал выбор сразу после выбора.
            if (curKey && keyD === curKey.key) return;
            try { if (typeof handleHexAction === 'function') handleHexAction(keyD, null); } catch (e) { console.warn('battle drag-move:', e && e.message); }
            return;
        }
        if (!d.moved && d.pendingPlace && d.key) {
            // Отложенный click карты (220 мс) не должен поставить сюда же ещё и следующий отряд.
            window.__battlePlacementSuppressUntil = Date.now() + 450;
            window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
            placementApplyPendingTap(d.pendingPlace, d.key);
            return;
        }
        if (d.ambush) {
            window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
            if (d.moved) {const canvas=document.getElementById('gameMap');const key=tacticalCanvasHexAt(event.clientX,event.clientY,canvas);if(key)ambushEditorClick(hexEditorState,key);}
            else showHexEditorBanner();
            return;
        }
        if (d.enemy && d.fromButton) {
            if (!d.moved) return; // обработает click кнопки
            const canvasB = document.getElementById('gameMap');
            const keyB = canvasB && typeof tacticalCanvasHexAt === 'function' ? tacticalCanvasHexAt(event.clientX, event.clientY, canvasB) : null;
            if (keyB) { window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 }; try { standalonePlacementDropEnemy(d.idx, keyB); } catch (e) { console.warn('standalone enemy drop:', e && e.message); } }
            try { if (typeof renderStandaloneEnemyRoster === 'function') renderStandaloneEnemyRoster(); } catch (e) {}
            return;
        }
        if (d.enemy) {
            const enemySelect = document.getElementById('enemySquadToPlace');
            if (enemySelect) enemySelect.value = String(d.idx);
            if (!d.moved) {
                window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
                try { if (typeof setMapMode === 'function') setMapMode('placeEnemy'); } catch (e) {}
                if (enemySelect) enemySelect.value = String(d.idx);
                appData.map.placementEnemyIdx = d.idx;
                const foe = (appData.map.enemySquads || [])[d.idx];
                placementInfo(`🎯 Выбран противник «${placementEscape(foe && foe.name || '')}». Нажмите гекс, чтобы переставить, или перетащите иконку.`, '#f1c40f');
                return;
            }
            const canvasE = document.getElementById('gameMap');
            const keyE = canvasE && typeof tacticalCanvasHexAt === 'function' ? tacticalCanvasHexAt(event.clientX, event.clientY, canvasE) : null;
            if (keyE) { window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 }; try { standalonePlacementDropEnemy(d.idx, keyE); } catch (e) { console.warn('standalone enemy drop:', e && e.message); } }
            try { if (typeof renderStandaloneEnemyRoster === 'function') renderStandaloneEnemyRoster(); } catch (e) {}
            return;
        }
        appData.map.placementSquadIdx = d.idx;
        const select = document.getElementById('squadToPlace');
        // ⚡ v13.257 (оп.п.7): короткий тап по своей иконке на карте выбирает этот
        //    отряд (раньше тап по карте ничего не делал с иконкой и можно было только тащить).
        if (!d.moved && !d.fromChip) {
            const tapCanvas = document.getElementById('gameMap');
            const tapKey = tapCanvas && typeof tacticalCanvasHexAt === 'function'
                ? tacticalCanvasHexAt(event.clientX, event.clientY, tapCanvas) : null;
            if (tapKey && typeof placementSelectPlacedSquad === 'function') {
                window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
                placementDisarm();
                placementSelectPlacedSquad(d.idx, tapKey);
                return;
            }
        }
        if (!d.moved) {
            // короткий тап по значку в лотке — берём отряд «в руку»: следующий тап по гексу положит его
            // (в т.ч. в гекс, где уже стоят свои — несколько отрядов в одном гексе).
            if (select) select.value = String(d.idx);
            try { if (typeof setMapMode === 'function') setMapMode('place'); } catch (e) {}
            appData.map.placementSquadIdx = d.idx;
            if (select) select.value = String(d.idx);
            if (standalonePlacementDragActive()) {
                placementArmSquad(d.idx);
                const own = (appData.squads || [])[d.idx];
                placementInfo(`✋ Взят «${placementEscape(own && own.name || '')}»: нажмите гекс, чтобы поставить, или перетащите значок.`, '#f1c40f');
            }
            return;
        }
        const canvas = document.getElementById('gameMap');
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) return;
        const key = (typeof tacticalCanvasHexAt === 'function')
            ? tacticalCanvasHexAt(event.clientX, event.clientY, canvas) : null;
        if (!key) return;
        try { if (typeof setMapMode === 'function') setMapMode('place'); } catch (e) {}
        if (select) select.value = String(d.idx);
        // ⚡ v13.266 (п.2): дроп на занятый гекс — укладка/перестановка, а не
        //    «выбор стоящего» (без force дроп не ставил отряд стопкой).
        window.__battlePlacementSuppressClick = { x: event.clientX, y: event.clientY, expires: Date.now() + 2500 };
        appData.map.placementForcePlace = true;
        try {
            if (typeof handleHexAction === 'function') handleHexAction(key, null);
        } catch (e) { console.warn('battle placement drop:', e && e.message); }
        finally { appData.map.placementForcePlace = false; }
        // ⚡ v13.277 (п.3): дроп своего отряда, пока wizard вооружил врага
        //    (шаг «Расстановка»), не должен терять шаг постановки врага —
        //    setMapMode('place') выше переключил режим, возвращаем placeEnemy.
        if (d.armedEnemyTap && appData.map && appData.map.placementEnemyArmed) {
            try { if (typeof setMapMode === 'function') setMapMode('placeEnemy'); } catch (e) {}
        }
        try { if (typeof renderPlacementPanel === 'function') renderPlacementPanel(); } catch (e) {}
    }, { passive: true });
    document.addEventListener('pointercancel', () => { drag = null; window.__battlePlacementDragging=false; removeGhost(); }, { passive: true });
}

function placementInfo(text, color) {
    const mi = document.getElementById('mapInfo');
    if (mi) { mi.innerHTML = text; mi.style.color = color || '#f1c40f'; }
}

// ---------- фаза размещения (UI) ----------
function placementIntroText(battle) {
    const p = battle.placement;
    const iAmAttacker = p.attackerSide === 'player';
    const hp = String(battle.hexKey || '').split(',');
    let s = `📍 Размещение перед боем на гексе (${hp[0]},${hp[1]}).\n\n`;
    if (p.bicycleBlitzReposition) {
        s += '🚲 Выберите фланг «Велоблица» и переставьте атакующий велосипедный взвод. Доступны только клетки высоты 0; остальные подразделения менять нельзя.';
    } else if (p.ambush) {
        s += '🥷 Засада сработала: все отряды противника обнаружены и уже расставлены случайно. Вы можете разместить свои отряды в любой точке карты.';
    } else if (p.battleMode === 'meeting') {
        s += `ВСТРЕЧНЫЙ БОЙ: разместитесь в 3 рядах у своего края входа (${PLACEMENT_DIR_LABELS[p.entryDirs.player]}). Первый ход: ${p.firstSide === 'player' ? 'ваш' : 'противника'} (жребий).`;
    } else if (iAmAttacker) {
        s += `Вы — АТАКУЮЩИЙ: ваши юниты вошли на гекс ${PLACEMENT_DIR_LABELS[p.entryDir]}. Ваша зона размещения — 3 ряда у этого края карты боя (зелёная подсветка).`;
    } else {
        s += 'Вы — ОБОРОНЯЮЩИЙСЯ. Размещайтесь не ближе 4 гексов от любого края (край и 3 ряда рядом запрещены). Стартовая зона противника скрыта.';
    }
    s += '\n\nРежим «🏷️ Разместить»: выберите отряд в списке «Отряд» и кликните по гексу. Затем нажмите «✅ Размещение завершено».';
    if (appData.campaign && appData.campaign.online) s += '\n\n🌐 Онлайн: противник размещается одновременно с вами, его расстановка откроется, когда готовы будут оба.';
    else if (!p.ambush) s += '\n\nОтряды противника размещаются в панели «Разместить врага» ниже.';
    return s;
}

function openPlacementPhase(battle) {
    battle = battle || getCurrentBattleRecord();
    if (!battle || !battle.placement) return false;
    try {
        document.querySelectorAll('.tabcontent').forEach(e => e.style.display = 'none');
        document.querySelectorAll('.tablinks').forEach(e => e.classList.remove('active'));
        const tab = document.getElementById('mapTab');
        const btn = document.querySelector('.tablinks[onclick*="mapTab"]');
        if (tab) tab.style.display = 'block';
        if (btn) btn.classList.add('active');
    } catch (e) {}
    ['initMap', 'updateSquadDropdown', 'refreshSquadToPlaceDropdown', 'updateEnemyDropdown', 'updateEnemyFactionDropdown', 'populateTerrainSelect'].forEach(fn => {
        try { if (typeof window !== 'undefined' && typeof window[fn] === 'function') window[fn](); } catch (e) {}
    });
    try { if (typeof setMapMode === 'function') setMapMode('place'); } catch (e) {}
    renderPlacementPanel();
    try { if (typeof updateTacticalRoundUI === 'function') updateTacticalRoundUI(); } catch (e) {}
    const msg = placementIntroText(battle);
    try { log(msg.replace(/\n+/g, ' ')); } catch (e) {}
    placementInfo(msg.split('\n')[2] || msg, '#f1c40f');
    try { alert(msg); } catch (e) { /* WebView без alert */ }
    try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
    return true;
}

// Что показать игроку при входе в бой (новый бой / возврат): размещение → карточки → бой
function battleStartUI(battle) {
    battle = battle || getCurrentBattleRecord();
    if (!battle) return;
    if (battle.placement && battle.placement.phase === 'done' && typeof tacticalCaptureStartingHexes === 'function') {
        try { if (tacticalCaptureStartingHexes(battle)) saveData(); } catch (e) {}
    }
    if (placementNeedsMyAction(battle)) { openPlacementPhase(battle); return; }
    if (!battle.cardsChosen && typeof openCardsTabForBattleStart === 'function') openCardsTabForBattleStart();
}

// ⚡ v13.156 (п.34): ВЗВОД, ВСТУПИВШИЙ В ИДУЩИЙ БОЙ, получает своё меню
//    размещения. Раньше фаза размещения уже была завершена (phase === 'done'),
//    панель не показывалась вовсе, и подкрепление оставалось вне карты без
//    подсказок и без кнопок — приходилось угадывать режим «🏷️ Разместить».
function placementReinforcementUnplaced(battle) {
    battle = battle || (typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null);
    if (!battle) return [];
    const p = battle.placement;
    if (p && p.phase === 'placing') return [];      // идёт обычное размещение — оно и так на экране
    try { return placementTrayUnplacedSquads(battle).filter(item => !p?.reinforcementUnitNames?.length || p.reinforcementUnitNames.includes(item.s.opUnitName)); } catch (e) { return []; }
}
function placementReinforcementPending(battle) {
    return !!(battle && battle.placement && battle.placement.reinforcementPending) || placementReinforcementUnplaced(battle).length > 0;
}
// Полоса, в которой размещается подкрепление: сторона, откуда взвод пришёл,
// иначе — тыл (напротив стороны входа атакующего).
function placementReinforcementZone(battle, squad) {
    const p = battle && battle.placement;
    if (squad && !squad.placementArrivalDir && typeof tacticalSetReinforcementArrival === 'function') {
        const unit = ((appData.campaign && appData.campaign.opUnits) || []).find(u=>u && u.name===squad.opUnitName);
        if (unit) tacticalSetReinforcementArrival(squad, unit, battle);
    }
    const dir = (squad && squad.placementArrivalDir) || (p ? (p.battleMode === 'meeting' ? p.entryDirs.player : p.attackerSide === 'player' ? p.entryDir : placementOppositeDir(p.entryDir)) : null) || 'W';
    let keys = placementZoneKeys(dir, placementMapSize(battle));
    const grid = placementBattleGrid(battle) || {};
    const free = keys.filter(key => grid[key] && !((grid[key].squadIds || []).length) && !((grid[key].enemySquadIds || []).length));
    return { dir, keys: free };
}
// Автоматически выставить подкрепление в его полосе: игрок не обязан водить
// каждый отряд руками посреди боя.
function placementAutoPlaceReinforcements() {
    const battle = getCurrentBattleRecord();
    if (!battle) return 0;
    const grid = placementBattleGrid(battle);
    const list = placementReinforcementUnplaced(battle);
    if (!list.length || !grid) return 0;
    if (battle.placement && battle.placement.phase === 'done') battle.placement.reinforcementPending = true;
    let placed = 0;
    list.forEach(item => {
        const squad = item.s, idx = item.i;
        if (!squad) return;
        const zone = placementReinforcementZone(battle, squad);
        const key = zone.keys.find(k => grid[k] && !((grid[k].squadIds || []).length));
        if (!key) return;
        Object.keys(grid).forEach(k => {
            const cell = grid[k];
            if (cell && Array.isArray(cell.squadIds)) cell.squadIds = cell.squadIds.filter(i => i !== idx);
        });
        if (!Array.isArray(grid[key].squadIds)) grid[key].squadIds = [];
        grid[key].squadIds.push(idx);
        squad.hexPos = key.split(',').map(Number);
        // отметка «гекс занят» — только для живой тактической карты
        const liveMap = (typeof appData !== 'undefined' && appData && appData.map) ? appData.map : null;
        if (liveMap && liveMap.grid === grid && typeof tacticalMarkTacticalHexOccupied === 'function') {
            try { tacticalMarkTacticalHexOccupied(key, 'player', liveMap); } catch (e) {}
        }
        placed++;
    });
    if (placed) {
        try { log(`📍 Подкрепление выставлено на карту: ${placed} отряд(а).`); } catch (e) {}
        try { saveData(); } catch (e) {}
        try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
        try { if (typeof renderPlacementPanel === 'function') renderPlacementPanel(); } catch (e) {}
    }
    return placed;
}
function renderPlacementPanel() {
    const el = document.getElementById('battlePlacementPanel');
    if (!el) return;
    const battle = getCurrentBattleRecord();
    const p = battle && battle.placement;
    // ⚡ v13.277 (п.4): фаза расстановки — «🚶 Переместить» скрыт (см. refreshMapMoveButton).
    try { if (typeof refreshMapMoveButton === 'function') refreshMapMoveButton(); } catch (e) {}
    const selectorWrap = document.getElementById('battleSquadToPlaceWrap');
    const selectorSlot = document.getElementById('squadToPlaceToolbarSlot');
    // Never destroy the persistent selector while replacing panel markup.
    if (selectorSlot && selectorWrap && selectorWrap.parentNode !== selectorSlot) selectorSlot.appendChild(selectorWrap);
    if (!p || p.phase === 'done') {
        // ⚡ v13.156 (п.34): бой идёт, но в него вошёл новый взвод — показываем
        //    компактное меню размещения подкрепления (а не пустоту).
        const reinforcements = placementReinforcementPending(battle) ? placementReinforcementUnplaced(battle) : [];
        if (!reinforcements.length && !p?.reinforcementPending) {
            if (selectorSlot && selectorWrap && selectorWrap.parentNode !== selectorSlot) selectorSlot.appendChild(selectorWrap);
            const tray = document.getElementById('battlePlacementTray');
            if (tray) { tray.innerHTML = ''; tray.style.display = 'none'; }
            el.style.display = 'none'; el.innerHTML = ''; return;
        }
        // Migrate an in-progress wave from saves written before this flag existed.
        if (p && reinforcements.length) p.reinforcementPending = true;
        const names = reinforcements.map(x => x.s && x.s.name).filter(Boolean);
        const zoneInfo = placementReinforcementZone(battle, reinforcements[0] && reinforcements[0].s);
        let reinforcementHtml = `<div style="font-weight:bold; color:#f1c40f; margin-bottom:4px;">📍 Подкрепление в идущем бою</div>` +
            `<div>Не выставлены на карту: <b>${names.join(', ')}</b></div>` +
            `<div style="font-size:.86em; color:#bbb;">Место — полоса ${PLACEMENT_DIR_LABELS[zoneInfo.dir] || zoneInfo.dir} (подсвечена на карте). Выберите отряд в списке «Отряд» и кликните гекс — либо нажмите «🎲 Выставить подкрепление».</div>` +
            `<div style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap;">` +
            `<button onclick="setMapMode('place')" style="background:#27ae60;">🏷️ Разместить</button>` +
            `<button onclick="placementAutoPlaceReinforcements()" style="background:#16a085;">🎲 Выставить подкрепление</button>` +
            `<button onclick="placementFinishReinforcements()" style="background:#27ae60;">✅ Завершить размещение подкрепления</button>` +
            `<button onclick="renderPlacementPanel()" style="background:#555;">🔄 Обновить</button>` +
            `</div>`;
        const trayElR = document.getElementById('battlePlacementTray');
        if (trayElR) {
            trayElR.style.display = 'block';
            trayElR.innerHTML = `<div class="battle-placement-tray-title">🗂 Подкрепление — перетащите на карту (или тап — выбор в списке «Отряд»)</div>` +
                placementTrayGroupsHtml(reinforcements, { emptyText: 'Подкрепление выставлено.' });
        }
        el.innerHTML = reinforcementHtml + placementVehicleFacingHtml();
        el.style.display = 'block';
        try { if (typeof installBattlePlacementTray === 'function') installBattlePlacementTray(); } catch (e) {}
        return;
    }
    const online = !!(appData.campaign && appData.campaign.online);
    const iAmAttacker = p.attackerSide === 'player';
    const mine = placementSideStatus(battle, 'player');
    let html = `<div style="font-weight:bold; color:#f1c40f; margin-bottom:4px;">📍 Размещение перед боем — вы ${p.battleMode === 'meeting' ? 'участник ВСТРЕЧНОГО БОЯ' : iAmAttacker ? 'АТАКУЮЩИЙ' : 'ОБОРОНЯЮЩИЙСЯ'}</div>`;
    if (p.bicycleBlitzReposition) {
        html += '<div>🚲 Дополнительное размещение «Велоблиц»: выберите фланг и переместите велосипедный взвод; остальные подразделения остаются на месте.</div>';
    } else if (p.ambush) {
        html += '<div>🥷 Засада сработала: противник расставлен случайно и обнаружен. Свои отряды размещайте в любой точке карты.</div>';
    } else if (p.battleMode === 'meeting') {
        html += `<div>Встречный бой: свой край входа — ${PLACEMENT_DIR_LABELS[p.entryDirs.player]}. Первый ход: ${p.firstSide === 'player' ? 'ваш' : 'противника'} (жребий один раз).</div>`;
    } else if (iAmAttacker) {
        html += `<div>Вы вошли ${PLACEMENT_DIR_LABELS[p.entryDir]}: размещайтесь в зелёной зоне у края карты.</div>`;
    } else {
        html += '<div>Вы обороняетесь: край и 3 ряда рядом с каждым краем запрещены. Размещайтесь в зелёной зоне; край входа противника скрыт.</div>';
    }
    html += `<div style="margin-top:4px;">Ваши отряды: размещено <b>${mine.placed.length}/${mine.total}</b>` +
        (mine.unplaced.length ? ` · не размещены: ${mine.unplaced.join(', ')}` : '') +
        (mine.violations.length ? ` · <span style="color:#e74c3c;">вне своей зоны: ${mine.violations.join(', ')}</span>` : '') + '</div>';
    if (online) {
        html += `<div>Противник: ${p.enemyReady ? '<span style="color:#2ecc71;">✅ готов</span>' : '<span style="color:#e67e22;">⏳ размещает отряды</span>'}` +
            (p.playerReady ? ' · вы: <span style="color:#2ecc71;">✅ готовы</span>' : '') + '</div>';
    } else if (p.ambush) {
        html += '<div>Отряды противника: случайная расстановка завершена; обнаружены все.</div>';
    } else {
        const en = placementSideStatus(battle, 'enemy');
        html += `<div>Отряды противника: размещено <b>${en.placed.length}/${en.total}</b>` +
            (en.unplaced.length ? ` · не размещены: ${en.unplaced.join(', ')}` : '') +
            (en.violations.length ? ` · <span style="color:#e74c3c;">вне своей зоны: ${en.violations.join(', ')}</span>` : '') +
            ' (панель «📌 Разместить врага» ниже)</div>';
    }
    const canEdit = p.battleMode !== 'meeting' && !p.ambush && iAmAttacker && !p.playerReady && (!online || !battle.onlineMirror);
    if (canEdit) {
        html += '<div style="margin-top:4px; font-size:0.85em; color:#bbb;">Поправить (если определилось неверно): сторона входа ' +
            `<select onchange="placementSetDir(this.value)" style="background:#444; color:#fff;">` +
            PLACEMENT_DIRS.map(d => `<option value="${d}" ${d === p.entryDir ? 'selected' : ''}>${PLACEMENT_DIR_LABELS[d]}</option>`).join('') +
            '</select> · атакует <select onchange="placementSetAttacker(this.value)" style="background:#444; color:#fff;">' +
            `<option value="player" ${iAmAttacker ? 'selected' : ''}>мы</option><option value="enemy" ${!iAmAttacker ? 'selected' : ''}>противник</option></select></div>`;
    }
    html += '<div style="margin-top:6px; display:flex; gap:6px; flex-wrap:wrap; align-items:center;">' +
        `<button onclick="placementFinish()" style="background:${p.playerReady ? '#555' : '#27ae60'};" ${p.playerReady ? 'disabled' : ''}>✅ Размещение завершено</button>` +
        '<button onclick="setMapMode(\'place\')" style="background:#27ae60;">🏷️ Разместить</button>' +
        (p.playerReady ? '<span style="color:#e67e22;">⏳ ждём противника…</span>' : '<span style="font-size:0.85em; color:#bbb;">выберите отряд в списке «Отряд» и кликните по гексу</span>') +
        '</div>';
    const cardGroups = new Map();
    (appData.squads || []).forEach(squad => {
        if (!squad || squad.hidden) return;
        const names = [...new Set((squad.appliedCards || []).filter(Boolean).map(String))];
        if (!names.length) return;
        const owner = String(squad.opUnitName || 'Без привязки к взводу');
        if (!cardGroups.has(owner)) cardGroups.set(owner, new Set());
        names.forEach(name => cardGroups.get(owner).add(name));
    });
    const escapeText = value => String(value).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));
    const blitzNames = placementBicycleBlitzUnitNames(battle);
    if (blitzNames.length) {
        html += `<div style="margin-top:5px;padding:6px;background:#10282d;border:1px solid #20b9c4;border-radius:5px;color:#d7faff;">` +
            `<b>🚲 Велоблиц — выбор фланга</b><div style="font-size:.9em;margin:3px 0;">Атакующий взвод, вошедший на гекс верхом, может развернуться с любого фланга. Размещение разрешено только на клетках высоты 0.</div>` +
            blitzNames.map(name => {
                const selected = p.bicycleBlitzDirections && p.bicycleBlitzDirections[name] || '';
                const options = PLACEMENT_DIRS.map(dir => {
                    const available = placementBicycleBlitzZoneKeys(battle, name, dir).length > 0;
                    return `<option value="${dir}" ${selected === dir ? 'selected' : ''} ${available ? '' : 'disabled'}>${PLACEMENT_DIR_LABELS[dir]}${available ? '' : ' — нет клеток высоты 0'}</option>`;
                }).join('');
                return `<label style="display:inline-flex;align-items:center;gap:5px;margin:3px 6px 3px 0;">${escapeText(name)}: <select data-bicycle-blitz-unit="${escapeText(name)}" onchange="placementSetBicycleBlitzDir(this.dataset.bicycleBlitzUnit,this.value)" style="background:#26343a;color:#fff;">` +
                    `<option value="" disabled ${selected ? '' : 'selected'}>Выбрать фланг</option>${options}</select></label>`;
            }).join('') +
            (p.bicycleBlitzReposition ? '<div style="font-size:.85em;color:#ffd166;">Переставьте велосипедный взвод в выбранную зону; остальные отряды сейчас не перемещаются.</div>' : '') +
            '</div>';
    }
    const cardHtml = cardGroups.size
        ? `<div style="margin-top:5px;padding:5px;background:#15251b;border:1px solid #376244;border-radius:5px;"><b>🃏 Карточки по взводам:</b>${Array.from(cardGroups, ([owner,names]) => `<div>${escapeText(owner)}: ${Array.from(names).map(escapeText).join(', ')}</div>`).join('')}</div>`
        : '';
    // ⚡ v13.129 (п.5) + v13.136 (п.4): ОТДЕЛЬНОЕ меню отрядов с перетаскиванием
    //    на карту боя (#battlePlacementTray над панелью размещения). Палитра:
    //    перетащите фишку на гекс ИЛИ короткий тап — выбор в списке «Отряд».
    //    Размещённые отряды исчезают из меню; список «Отряд» — резервный способ.
    const trayEl = document.getElementById('battlePlacementTray');
    if (trayEl) {
        const traySquads = (typeof placementTrayUnplacedSquads === 'function') ? placementTrayUnplacedSquads(battle) : [];
        const showTray = !p.playerReady && !p.bicycleBlitzReposition;
        if (!showTray) {
            trayEl.style.display = 'none';
            trayEl.innerHTML = '';
        } else {
            trayEl.style.display = 'block';
            trayEl.innerHTML = `<div class="battle-placement-tray-title">🗂 Отряды в резерве — перетащите на карту (или тап — выбор в списке «Отряд», затем клик по гексу)</div>` +
                placementTrayGroupsHtml(traySquads, {
                    emptyText: 'Все отряды размещены — нажмите «✅ Размещение завершено».'
                });
        }
    }
    el.innerHTML = html + placementVehicleFacingHtml() + cardHtml;
    // Online standalone uses the live placement panel rather than the offline
    // wizard; expose the same per-embrasure controls here before the battle starts.
    if (appData.campaign?.standaloneOnline && p && p.phase === 'placing' && !p.playerReady &&
        typeof standaloneWizardRenderDotSectors === 'function') {
        try { standaloneWizardRenderDotSectors(el); } catch (e) { console.warn('online DOT sectors:', e); }
    }
    try { if (typeof installBattlePlacementTray === 'function') installBattlePlacementTray(); } catch (e) {}
    el.style.display = 'block';
}

function placementSetDir(dir) {
    const battle = getCurrentBattleRecord();
    const p = battle && battle.placement;
    if (!p || p.battleMode === 'meeting' || !PLACEMENT_DIRS.includes(dir)) return;
    p.entryDir = dir;
    p.source = 'manual';
    try { log(`📍 Сторона входа атакующего изменена: ${PLACEMENT_DIR_LABELS[dir]}.`); } catch (e) {}
    try { saveData(); } catch (e) {}
    renderPlacementPanel();
    try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
}

function placementSetAttacker(side) {
    const battle = getCurrentBattleRecord();
    const p = battle && battle.placement;
    if (!p || p.battleMode === 'meeting') return;
    p.attackerSide = side === 'enemy' ? 'enemy' : 'player';
    p.source = 'manual';
    if (Number(battle.phaseRevision || 0) === 0 && Number(battle.tacticalPhasesCompleted || 0) === 0) {
        battle.activeSide = p.attackerSide;
        if (battle.tacticalMap) battle.tacticalMap.activeSide = p.attackerSide;
        if (typeof appData !== 'undefined' && appData && appData.map) appData.map.activeSide = p.attackerSide;
    }
    try { log(`📍 Атакующая сторона изменена: ${p.attackerSide === 'player' ? 'мы' : 'противник'}.`); } catch (e) {}
    try { saveData(); } catch (e) {}
    renderPlacementPanel();
    try { if (typeof updateTacticalRoundUI === 'function') updateTacticalRoundUI(); } catch (e) {}
    try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
}

// «✅ Размещение завершено»
function placementFinish() {
    const battle = getCurrentBattleRecord();
    const p = battle && battle.placement;
    if (!p) return false;
    if (p.playerReady) { placementInfo('✅ Размещение уже завершено.'); return false; }
    const online = !!(appData.campaign && appData.campaign.online);
    const mine = placementSideStatus(battle, 'player');
    if (mine.violations.length) {
        const msg = `⛔ Вне своей зоны: ${mine.violations.join(', ')}. Переставьте их и повторите.`;
        placementInfo(msg, '#e74c3c'); try { alert(msg); } catch (e) {}
        return false;
    }
    if (mine.placed.length === 0) {
        const msg = '⚠️ Разместите хотя бы один свой отряд (режим «🏷️ Разместить»).';
        placementInfo(msg, '#e74c3c'); try { alert(msg); } catch (e) {}
        return false;
    }
    if (mine.unplaced.length > 0) {
        let ok = true;
        try { ok = confirm(`Не размещены: ${mine.unplaced.join(', ')}. Они останутся вне карты (резерв). Завершить размещение?`); } catch (e) {}
        if (!ok) return false;
    }
    if (!online) {
        const en = placementSideStatus(battle, 'enemy');
        if (en.violations.length) {
            const msg = `⛔ Отряды противника вне его зоны: ${en.violations.join(', ')}. Переставьте их и повторите.`;
            placementInfo(msg, '#e74c3c'); try { alert(msg); } catch (e) {}
            return false;
        }
        if (en.unplaced.length > 0 && en.total > 0) {
            let ok = true;
            try { ok = confirm(`Отряды противника не размещены: ${en.unplaced.join(', ')}. Завершить размещение без них?`); } catch (e) {}
            if (!ok) return false;
        }
    }
    p.playerReady = true;
    p.playerReadyAt = Date.now();
    if (!online) p.enemyReady = true;
    if (p.playerReady && p.enemyReady) {
        p.phase = 'done';
        p.bicycleBlitzReposition = false;
    }
    try { log(`📍 Размещение: вы готовы (${mine.placed.length} отр.)${p.phase === 'done' ? ' — бой начинается!' : ' — ждём противника.'}`); } catch (e) {}
    try { saveData(); } catch (e) {}
    if (online) {
        // Separate-online battle uses a room-level readiness flag as a durable
        // fallback to the battle snapshot; this avoids a lost placed:true push
        // leaving both clients waiting forever at the deployment screen.
        try { if (appData.campaign?.standaloneOnline && typeof onlineStandaloneSetPlacementReady === 'function') onlineStandaloneSetPlacementReady(true); } catch (e) {}
        try { if (typeof onlinePushBattles === 'function') onlinePushBattles(true); } catch (e) { console.warn('onlinePushBattles:', e); }
        // ⚡ v13.281: сброс дедупликации — слияние готовности противника
        //    должно перепровериться сразу после нашей готовности, иначе
        //    пропущенный снапшот оставляет ступор «ждём противника».
        try { if (appData.onlineStandalone) appData.onlineStandalone.lastOppJson = null; } catch (e) {}
        // расстановка оппонента могла прийти раньше (была скрыта) — применяем сейчас
        try { if (typeof onlineBattlesRecheck === 'function') onlineBattlesRecheck(); } catch (e) {}
    }
    try { if (typeof setMapMode === 'function') setMapMode('view'); } catch (e) {}
    renderPlacementPanel();
    try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
    if (p.phase === 'done') placementAnnounceDone(battle);
    else {
        const msg = '✅ Ваше размещение отправлено. ⏳ Ждём, пока противник расставит отряды — его расстановка откроется, когда будут готовы оба. Пока можно выбрать карточки.';
        placementInfo(msg); try { alert(msg); } catch (e) {}
    }
    if (!battle.cardsChosen && typeof openCardsTabForBattleStart === 'function') openCardsTabForBattleStart();
    else if (p.phase === 'done' && typeof activateBattleTab === 'function') { try { activateBattleTab(); } catch (e) {} }
    try { if (typeof updateTacticalTurnUI === 'function') updateTacticalTurnUI(); else if (typeof updateTacticalRoundUI === 'function') updateTacticalRoundUI(battle); } catch (e) {}
    // ⚡ v13.271: расчёты орудий в укрытии (лес/кусты/окоп) маскируются при старте боя.
    try { if (typeof tacticalRefreshEmplacedCamouflage === 'function') tacticalRefreshEmplacedCamouflage(); } catch (e) {}
    return true;
}

function placementRevealOfflineCombatants(battle) {
    if (!battle || !appData || !appData.campaign || appData.campaign.online ||
        !battle.placement || battle.placement.phase !== 'done' || battle.placement.ambush) return false;
    let changed = false;
    const reveal = squads => (squads || []).forEach((squad,index) => {
        const aboard = (squads || []).some(host => host && host.embarkedSquadIndex != null &&
            (Number(host.embarkedSquadIndex) === index || (host.embarkedAdditionalPassengers || []).some(ref=>Number(ref.index)===index)));
        if (!squad || squad.isDestroyed || squad.isRetreated || squad.status === 'retreated' || aboard) return;
        if (squad.hidden) { squad.hidden = false; changed = true; }
        if (!squad.detected) { squad.detected = true; changed = true; }
    });
    reveal(battle.playerSquads);
    reveal(battle.enemySquads);
    reveal((battle.tacticalMap && battle.tacticalMap.enemySquads) || []);
    if (appData.currentBattleId === battle.id) {
        reveal(appData.squads);
        reveal(appData.map && appData.map.enemySquads);
    }
    return changed;
}
function placementScheduleOfflineAI(battle) {
    if (!battle || !appData || !appData.campaign || appData.campaign.online ||
        !battle.placement || battle.placement.phase !== 'done' || battle.cardsChosen !== true ||
        (battle.placement.battleMode === 'meeting' ? battle.activeSide !== 'enemy' : battle.placement.attackerSide !== 'enemy')) return false;
    const ai = typeof window !== 'undefined' && window.tacticalEnemyAI;
    if (!ai || typeof ai.schedulePhase !== 'function') return false;
    return !!ai.schedulePhase();
}

// Оба готовы (вызывается и из onlineMergeOppBattle, когда готов оппонент)
function placementAnnounceDone(battle) {
    battle = battle || getCurrentBattleRecord();
    const p = battle && battle.placement;
    if (!p || p.phase !== 'done') return;
    // ⚡ v13.281: оба завершили размещение → комната standalone-боя переходит
    //    'placing' → 'playing' (задуманный переход v13.157 для одиночного
    //    онлайна не был реализован: бой навсегда оставался «расстановкой» —
    //    кнопка «Завершить фазу» скрыта, ход не передавался).
    try {
        if (typeof onlineStandaloneRoom === 'function' && onlineStandaloneRoom() &&
            typeof onlineStandaloneSession === 'function' && onlineStandaloneSession() &&
            typeof ONLINE !== 'undefined' && ONLINE && ONLINE.match &&
            ONLINE.match.status === 'placing' && ONLINE.docRef) {
            onlineStandaloneAttempt(() => onlineStandaloneTransaction((room, role, update) => {
                if (room.status !== 'placing') return false;
                update({ status: 'playing' });
                return true;
            }));
        }
    } catch (e) {}
    let capturedStartHexes = false;
    try { if (typeof tacticalCaptureStartingHexes === 'function') capturedStartHexes = tacticalCaptureStartingHexes(battle); } catch (e) {}
    try {
        if (typeof tacticalInitializeBattleOccupancyHistory === 'function') {
            tacticalInitializeBattleOccupancyHistory(battle.tacticalMap || (appData && appData.map), battle.playerSquads || [],
                (battle.tacticalMap && battle.tacticalMap.enemySquads) || battle.enemySquads || []);
        }
        if (typeof tacticalInitializeBattleMorale === 'function' && battle.cardsChosen !== false) tacticalInitializeBattleMorale(battle);
    } catch (e) {}
    if (placementRevealOfflineCombatants(battle)) capturedStartHexes = true;
    if (capturedStartHexes) { try { if (typeof saveData === 'function') saveData(); } catch (e) {} }
    if (p.announced) { placementScheduleOfflineAI(battle); return; }
    p.announced = true;
    const hp = String(battle.hexKey || '').split(',');
    const msg = `⚔️ Размещение завершено — бой на гексе (${hp[0]},${hp[1]}) начинается!` +
        ((appData.campaign && appData.campaign.online) ? ' Расстановка противника открыта.' : '');
    try { log(msg); } catch (e) {}
    placementInfo(msg, '#5f9e4a');
    if (typeof appData !== 'undefined' && appData.currentBattleId === battle.id) {
        try { alert(msg); } catch (e) {}
        renderPlacementPanel();
        try { if (typeof updateTacticalTurnUI === 'function') updateTacticalTurnUI(); else if (typeof updateTacticalRoundUI === 'function') updateTacticalRoundUI(battle); } catch (e) {}
        try { if (typeof redrawMap === 'function') redrawMap(); } catch (e) {}
    }
    placementScheduleOfflineAI(battle);
}

// ---------- отрисовка зоны на карте боя ----------
function drawPlacementZone(ctx, size) {
    const battle = getCurrentBattleRecord();
    const p = battle && battle.placement;
    if (!p || !ctx || p.ambush) return;
    // The defending player must not see the attacker's deployment strip.
    // Show only the local allowed region, never the enemy entry strip.
    if (p.phase === 'done' && !(appData.map && appData.map.mode === 'place')) return;
    const reinforcement = p.phase === 'done' && placementReinforcementPending(battle);
    const selectedIdx = Number.isInteger(appData.map.placementSquadIdx) ? appData.map.placementSquadIdx : Number(document.getElementById('squadToPlace')?.value);
    const pendingSquads = reinforcement ? placementReinforcementUnplaced(battle) : [];
    const selectedSquad = pendingSquads.find(item=>item.idx===selectedIdx)?.s || pendingSquads[0]?.s || (appData.squads || [])[selectedIdx];
    const zone = reinforcement ? placementReinforcementZone(battle,selectedSquad).keys : p.battleMode === 'meeting' ? placementZoneKeys(p.entryDirs.player, placementMapSize(battle)) :
        p.attackerSide === 'player' ? placementZoneKeys(p.entryDir, placementMapSize(battle)) : tacticalDefenderZoneKeys(placementMapSize(battle));
    if (!zone.length) return;
    const centers = {};
    (appData.map.centers || []).forEach(c => { centers[c.key] = c; });
    const mine = true;
    ctx.save();
    ctx.globalAlpha = 0.28;
    ctx.fillStyle = mine ? '#5f9e4a' : '#e74c3c';
    zone.forEach(key => {
        const c = centers[key];
        if (!c) return;
        ctx.beginPath();
        for (let i = 0; i < 6; i++) {
            const a = Math.PI / 180 * (60 * i - 30);
            const xi = c.x + size * Math.cos(a), yi = c.y + size * Math.sin(a);
            if (i === 0) ctx.moveTo(xi, yi); else ctx.lineTo(xi, yi);
        }
        ctx.closePath();
        ctx.fill();
    });
    const blitzNames = placementBicycleBlitzUnitNames(battle);
    if (blitzNames.length) {
        ctx.globalAlpha = 0.42;
        ctx.fillStyle = '#d9a441';
        blitzNames.forEach(name => {
            const dir = p.bicycleBlitzDirections && p.bicycleBlitzDirections[name];
            if (!dir) return;
            placementBicycleBlitzZoneKeys(battle, name, dir).forEach(key => {
                const c = centers[key];
                if (!c) return;
                ctx.beginPath();
                for (let i = 0; i < 6; i++) {
                    const a = Math.PI / 180 * (60 * i - 30);
                    const xi = c.x + size * Math.cos(a), yi = c.y + size * Math.sin(a);
                    if (i === 0) ctx.moveTo(xi, yi); else ctx.lineTo(xi, yi);
                }
                ctx.closePath();
                ctx.fill();
            });
        });
    }
    ctx.restore();
}

// Confirm a reinforcement wave without restarting opening deployment or the round.
function placementFinishReinforcements() {
    const battle = getCurrentBattleRecord();
    if (!battle || !battle.placement || battle.placement.phase !== 'done') return false;
    if (placementReinforcementUnplaced(battle).length) {
        log('📍 Сначала разместите всё прибывшее подкрепление.'); return false;
    }
    battle.placement.reinforcementPending = false;
    battle.placement.reinforcementUnitNames = [];
    if (appData.map) {appData.map.mode='move';appData.map.selectedMoveSquadIdx=null;}
    if (battle.tacticalMap && appData.map) battle.tacticalMap.grid = JSON.parse(JSON.stringify(appData.map.grid));
    saveData();
    if (appData.campaign && appData.campaign.online && typeof onlinePushBattles === 'function') onlinePushBattles(true);
    if (typeof setMapMode === 'function') setMapMode('move');
    renderPlacementPanel();
    if (typeof refreshSquadToPlaceDropdown === 'function') refreshSquadToPlaceDropdown();
    if (typeof redrawMap === 'function') redrawMap();
    return true;
}

// Setup orientation is a placement operation, never a paid combat action.
function placementVehicleFacingEditable(index) {
    const squad = (appData.squads || [])[index];
    if (!squad || !squad.armor || /ДОТ|дзот|бункер/i.test(squad.name || '') || squad.isDestroyed || squad.isRetreated || squad.isSurrendered ||
        !(squad.fighters || []).some(f=>f && Number(f.hp)>0)) return false;
    const battle = typeof getTacticalBattleRecord === 'function' ? getTacticalBattleRecord() : null;
    if (battle && battle.placement) {
        const p = battle.placement;
        if (p.phase === 'placing') return !p.playerReady;
        return !!p.reinforcementPending && (p.reinforcementUnitNames || []).includes(squad.opUnitName);
    }
    const panel = document.getElementById('standaloneSetupPanel');
    return !!(typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle && panel && panel.style.display !== 'none');
}
function placementSetVehicleFacing(index, direction) {
    if (!placementVehicleFacingEditable(index)) { log('⛔ Изменение стартового курса недоступно: размещение уже подтверждено.'); return false; }
    const squad = appData.squads[index];
    if (!vehicleSetFacing(squad,direction)) { log('⛔ Выберите одно из шести направлений корпуса.'); return false; }
    saveData();
    if (appData.campaign && appData.campaign.online && typeof onlinePushBattles === 'function') onlinePushBattles(true);
    if (typeof renderFieldVehiclePanel === 'function') renderFieldVehiclePanel();
    redrawMap(); return true;
}

// Dedicated setup controls do not depend on the combat unit being selected.
function placementVehicleFacingHtml() {
    const entries = (appData.squads || []).map((s,index)=>({s,index})).filter(x=>placementVehicleFacingEditable(x.index));
    if (!entries.length) return '';
    const escapeText = value => String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
    return '<div id="placementVehicleFacing" style="margin-top:6px"><b>Курс корпуса при размещении — без ОД</b>' +
        '<label> Машина <select id="placementFacingUnit">' + entries.map(({s,index})=>`<option value="${index}">${escapeText(s.name)}</option>`).join('') + '</select></label><div>' +
        TACTICAL_FIRE_SECTOR_OPTIONS.map(d=>`<button type="button" onclick="placementSetVehicleFacing(Number(document.getElementById('placementFacingUnit').value),'${d.id}')" aria-label="Стартовый курс ${d.id}">${escapeText(d.label || d.id)}</button>`).join('') + '</div></div>';
}

// ==================== v13.227: РАССТАНОВКА В ОДИНОЧНОМ БОЮ ====================
// Общие правила для ручной и автоматической расстановки (обе стороны):
//  • отряд не ставится туда, куда сам не может войти по правилам движения
//    (getMovementCost → Infinity: вода, непроходимое болото, камни для техники…);
//  • ИИ (и «🤖 автоматически») выбирают укрытия: окопы, здания, лес, высоты.
function standaloneSquadIsFortification(squad) {
    try { if (typeof tacticalSquadIsFixedFortification === 'function' && tacticalSquadIsFixedFortification(squad)) return true; } catch (e) {}
    return /ДОТ/i.test(String(squad && squad.name || ''));
}
function standaloneTerrainBlockReason(squad, key) {
    const grid = appData && appData.map && appData.map.grid;
    const cell = grid && grid[String(key)];
    if (!squad || !cell) return 'Гекс не найден.';
    const type = String(cell.type || 'grass');
    if (standaloneSquadIsFortification(squad)) {
        return ['water', 'swamp_impassable', 'swamp_passable'].includes(type) ? '⛔ ДОТ нельзя поставить в воду или болото.' : null;
    }
    if (placementVehicleTerrainBlocked(squad, cell, key)) return `⛔ «${squad.name}» не может заехать на этот гекс (${type}).`;
    try {
        if (typeof getMovementCost === 'function') {
            const probe = Object.assign({}, squad, { isImmobilized: false });
            const cost = Number(getMovementCost(probe, String(key), String(key), false, 99));
            if (!Number.isFinite(cost)) return `⛔ «${squad.name}» не может находиться на этом гексе (${type}) — местность для отряда непроходима.`;
        }
    } catch (e) {}
    if (['water', 'swamp_impassable'].includes(type)) return `⛔ «${squad.name}» не может находиться на этом гексе (${type}).`;
    return null;
}
function standaloneCoverScore(cell) {
    const layers = [cell && cell.type, ...((cell && cell.markers) || [])].map(x => String(x || '').toLowerCase());
    let score = 0;
    if (layers.includes('trenches')) score += 6;
    if (layers.includes('building')) score += 5;
    if (layers.some(x => /forest|shelter|ruin/.test(x))) score += 4;
    if (layers.some(x => /rocks|bushes|crater/.test(x))) score += 2;
    if (Number(cell && cell.level) > 0 || /hill/.test(layers[0] || '')) score += 1;
    return score;
}
function standalonePlacementRole(squad) {
    const name = String((squad && squad.name) || '');
    if (standaloneSquadIsFortification(squad)) return 'fortification';
    if (squad && (squad.armor || squad.isVehicle)) return 'armor';
    if (/штаб|командир|санитар|снабж|hq/i.test(name)) return 'support';
    if (/мином|оруд|пто|противотанк|расч[её]т|пулем/i.test(name)) return 'weapon_team';
    return 'infantry';
}
function standaloneDistanceToKeys(key, keys) {
    if (!keys.length) return 99;
    const [c, r] = String(key).split(',').map(Number);
    let best = Infinity;
    keys.forEach(k => {
        const [c2, r2] = String(k).split(',').map(Number);
        const d = typeof hexGridDistance === 'function' ? hexGridDistance(c, r, c2, r2) : Math.abs(c - c2) + Math.abs(r - r2);
        if (d < best) best = d;
    });
    return best;
}
// role: 'attacker' (у края входа, глубина 3 ряда) или 'defender' (не ближе 4 гексов к краю входа).
function standaloneDeploymentPlan(list, side, attackerEdgeKeys, isAttacker) {
    const map = appData.map, grid = map.grid || {};
    const field = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
    const size = Number(typeof TACTICAL_MAP_SIZE !== 'undefined' ? TACTICAL_MAP_SIZE : 20) || 20;
    const keys = Object.keys(grid).filter(k => /^\d+,\d+$/.test(k));
    const edgeDist = {};
    keys.forEach(k => { edgeDist[k] = standaloneDistanceToKeys(k, attackerEdgeKeys); });
    const maxDepth = Math.max(...keys.map(k => edgeDist[k]).filter(Number.isFinite), 4);
    const taken = new Set();
    const occupied = k => taken.has(k) || (grid[k].squadIds || []).length || (grid[k].enemySquadIds || []).length;
    const positionKey = (squad, idx) => {
        const p = Array.isArray(squad.hexPos) ? `${squad.hexPos[0]},${squad.hexPos[1]}` : null;
        return p && grid[p] && (grid[p][field] || []).includes(idx) ? p : null;
    };
    const placed = list.map((s, i) => s && positionKey(s, i)).filter(Boolean);
    const order = { fortification: 0, infantry: 1, armor: 2, weapon_team: 3, support: 4 };
    const entries = list.map((squad, idx) => ({ squad, idx, role: standalonePlacementRole(squad) }))
        .filter(e => e.squad && !positionKey(e.squad, e.idx) && !e.squad.isDestroyed && !e.squad.embarkedInBtr)
        .sort((a, b) => order[a.role] - order[b.role] || a.idx - b.idx);
    const result = [];
    entries.forEach(({ squad, idx, role }) => {
        const allowedDepth = k => isAttacker ? edgeDist[k] <= 2 : edgeDist[k] >= Math.min(4, maxDepth);
        let candidates = keys.filter(k => allowedDepth(k) && !occupied(k) && !standaloneTerrainBlockReason(squad, k));
        if (!candidates.length) candidates = keys.filter(k => !occupied(k) && !standaloneTerrainBlockReason(squad, k) && (isAttacker ? edgeDist[k] <= 4 : edgeDist[k] >= 3));
        if (!candidates.length) return;
        // Обороняющийся держит рубеж примерно в середине своей половины; штабы и
        // тяжёлое оружие — глубже, пехота — ближе к фронту, техника — на дорогах/открытом.
        const front = Math.max(4, Math.round(Math.min(maxDepth, size) * 0.45));
        const ideal = isAttacker ? 1 : role === 'support' ? front + 3 : role === 'weapon_team' ? front + 1 : front;
        const score = k => {
            const cell = grid[k] || {};
            const cover = standaloneCoverScore(cell);
            const friends = placed.map(p => standaloneDistanceToKeys(k, [p]));
            const spacing = friends.length ? Math.min(...friends) : 3;
            const spread = role === 'support' ? -Math.abs(spacing - 1) * 1.5 : Math.min(spacing, 3) * 0.6 - (spacing > 5 ? (spacing - 5) * 0.4 : 0);
            const depth = -Math.abs(edgeDist[k] - ideal) * (isAttacker ? 0.6 : 0.9);
            const terrain = role === 'armor' ? (['road', 'grass'].includes(String(cell.type)) ? 1.5 : 0) + Math.min(cover, 2) * 0.5
                : role === 'weapon_team' ? cover * 0.7 + (Number(cell.level) > 0 ? 1.5 : 0) : cover * (isAttacker ? 0.8 : 1.2);
            const cohesion = placed.length ? -Math.max(0, Math.min(...friends) - 4) * 0.5 : 0;
            return terrain + spread + depth + cohesion;
        };
        candidates.sort((a, b) => score(b) - score(a) || a.localeCompare(b));
        const key = candidates[0];
        placed.push(key);
        taken.add(key);
        result.push({ idx, key, squad, role });
    });
    return result;
}

// ⚡ v13.228: ИИ-атакующий в одиночном бою сажает пехоту в свои БТР перед боем
//    (до 10 бойцов на машину, несколько небольших отрядов могут ехать вместе).
//    Тяжёлые расчёты (миномёты, ПТО), штабы и укрепления остаются пешими.
function standaloneAIEmbarkTransports() {
    const setup = typeof standaloneSetupState === 'function' ? standaloneSetupState() : {};
    if (setup.attackerSide !== 'enemy' || !appData || !appData.map || !appData.map.grid) return 0;
    const map = appData.map, grid = map.grid, list = map.enemySquads || [];
    const alive = s => s && !s.isDestroyed && !s.isRetreated && !s.isSurrendered && (s.fighters || []).some(f => f && Number(f.hp) > 0);
    const posOf = idx => typeof getBattleSquadHex === 'function' ? getBattleSquadHex(grid, idx, true) : null;
    const weapons = s => (typeof getFactionCrewWeapons === 'function' ? getFactionCrewWeapons(s.faction) || [] : []);
    const heavy = s => (s.crewInstances || []).some(ci => { const w = weapons(s).find(x => x && x.name === ci.weaponName); return w && ['mortar', 'at_gun', 'tank_gun'].includes(w.type); });
    const seated = new Set();
    list.forEach(host => (typeof tacticalBtrPassengerIndices === 'function' ? tacticalBtrPassengerIndices(host) : []).forEach(i => seated.add(i)));
    const carriers = list.map((s, idx) => ({ s, idx, pos: posOf(idx) }))
        .filter(x => alive(x.s) && x.s.armor && /БТР|BTR/i.test(String(x.s.name || '')) && x.s.embarkedSquadIndex == null && x.pos);
    if (!carriers.length) return 0;
    const priority = s => /штаб|командир|hq/i.test(String(s.name || '')) ? 3 : /пулем/i.test(String(s.name || '')) ? 1 : 0;
    const candidates = list.map((s, idx) => ({ s, idx, pos: posOf(idx), size: (s.fighters || []).filter(f => f && Number(f.hp) > 0).length }))
        .filter(x => alive(x.s) && x.pos && !x.s.armor && !x.s.isVehicle && !x.s.hidden && !seated.has(x.idx) &&
            x.size > 0 && x.size <= 10 && !standaloneSquadIsFortification(x.s) && !heavy(x.s) && priority(x.s) < 3);
    let loaded = 0;
    carriers.forEach(carrier => {
        let seats = 10;
        const load = [];
        candidates.filter(c => !seated.has(c.idx))
            .sort((a, b) => priority(a.s) - priority(b.s) ||
                hexGridDistance(carrier.pos.col, carrier.pos.row, a.pos.col, a.pos.row) - hexGridDistance(carrier.pos.col, carrier.pos.row, b.pos.col, b.pos.row) ||
                b.size - a.size)
            .forEach(c => { if (c.size <= seats) { load.push(c); seats -= c.size; seated.add(c.idx); } });
        if (!load.length) return;
        const host = carrier.s;
        host.embarkedAdditionalPassengers = [];
        load.forEach((c, j) => {
            if (!j) { host.embarkedSquadIndex = c.idx; host.embarkedSquadName = c.s.name; host.embarkedSquadOwner = c.s.opUnitName || null; }
            else host.embarkedAdditionalPassengers.push({ index: c.idx, name: c.s.name, owner: c.s.opUnitName || null });
            Object.values(grid).forEach(cell => { if (cell && Array.isArray(cell.enemySquadIds)) cell.enemySquadIds = cell.enemySquadIds.filter(i => i !== c.idx); });
            delete c.s.hexPos;
            c.s.hidden = true;
            loaded++;
        });
        try { log(`🚌 ИИ: в «${host.name}» сели ${load.map(c => '«' + c.s.name + '»').join(', ')} (${10 - seats} бойц.).`); } catch (e) {}
    });
    return loaded;
}
