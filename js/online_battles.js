// ⚡ BUILD-МАРКЕР: v13.314
// v13.062: monotonic turn handoff; synchronize routing and melee without stale phase rollback.
// ⚡ v13.061: sync retreat state and attacker/defender phase in online battle snapshots.
// ============================================================
// ⚡ v13.051 (R36#5): ОБЩИЕ ТАКТИЧЕСКИЕ БОИ В ОНЛАЙН-МАТЧЕ
//   Раньше тактический бой существовал только на устройстве того, кто его
//   начал: атакованный игрок его не видел вовсе. Теперь:
//   • начавший бой пушит его в облако: state.<роль>.battles.<hКлюч> —
//     гекс, участники, СВОИ отряды (позиции на карте боя, бойцы, hp),
//     накопленный урон, нанесённый отрядам оппонента (dmgOut), и сколько
//     урона оппонента уже применено к своим (dmgIn);
//   • атакованный получает «зеркало» боя (тот же гекс → та же карта поля
//     боя + правки, его юниты на гексе → его отряды; отряды оппонента —
//     с позициями из облака), уведомление и запись в «⚔️ Текущие бои»;
//   • обе стороны играют своими отрядами на своих устройствах; изменения
//     (позиции, потери, ход) синхронизируются через облако с задержкой
//     ~1 с; урон оппоненту передаётся дельтами (dmgOut/dmgIn) — устойчиво
//     к порядку доставки и к лечению санитаром;
//   • «⏹ Завершить бой» одной стороны отмечается у другой; каждая сторона
//     завершает бой сама (потери уже синхронизированы).
//   Ходы боя у сторон независимые (как параллельные ходы оперативной карты).
// ============================================================

let __onlineBattlePushTimer = null;
let __onlineBattlePushDueAt = 0;
let __onlineBattleLastJson = null;
let __onlineReturningToCampaignForTacticalPause = false;
// ⚡ v13.052 (R37#4): отметка времени каждой записи меняется ТОЛЬКО когда меняется
//    её содержимое — иначе два клиента бесконечно «пинг-понговали» пушами
//    (каждый приём чужого updatedAt → свой пуш с новым updatedAt → …).
const __onlineBattleEntrySig = {};
// ⚡ v13.157 (п.18): причина, по которой снапшот боя оппонента не превратился
//    в зеркальный бой — пишем в лог один раз на гекс (не спамим каждый пуш).
const __onlineBattleBlockLogged = {};
function onlineBattleStampEntries(out) {
    const seen = {};
    Object.keys(out).forEach(k => {
        const e = out[k];
        const prevAt = e.updatedAt;
        const sig = JSON.stringify(e, (key, v) => (key === 'updatedAt') ? undefined : v);
        const prev = __onlineBattleEntrySig[k];
        if (prev && prev.sig === sig) e.updatedAt = prev.at;
        else __onlineBattleEntrySig[k] = { sig: sig, at: (e.updatedAt = (typeof prevAt === 'number' && prevAt && prev === undefined) ? prevAt : Date.now()) };
        seen[k] = true;
    });
    Object.keys(__onlineBattleEntrySig).forEach(k => { if (!seen[k]) delete __onlineBattleEntrySig[k]; });
    return out;
}

function onlineBattlesEnabled() {
    return !!(typeof appData !== 'undefined' && appData.campaign && appData.campaign.online &&
        typeof ONLINE !== 'undefined' && ONLINE && ONLINE.docRef && ONLINE.role);
}

function onlineBattleKey(hexKey) {
    return 'h' + String(hexKey || '').replace(/[^0-9]/g, '_');
}

// Короткоживущие визуальные события не участвуют в расчёте урона.
// Идентификатор делает повторный снапшот идемпотентным, а очередь принадлежит
// отправителю: при приёме события не создаётся эхо-пуш.
let __onlineVisualEventSerial = 0;
function onlineVisualEventId(kind, battle) {
    const role = (typeof ONLINE !== 'undefined' && ONLINE && ONLINE.role) ? ONLINE.role : 'local';
    const battleId = battle && battle.id !== undefined ? battle.id : 'battle';
    return `${kind}:${role}:${battleId}:${Date.now()}:${++__onlineVisualEventSerial}`;
}
function onlineVisualBattle() {
    if (typeof getTacticalBattleRecord !== 'function' || !onlineBattlesEnabled()) return null;
    return getTacticalBattleRecord() || null;
}
function onlineQueueVisualEvent(battle, field, event, limit) {
    if (!battle || !event) return;
    if (!Array.isArray(battle[field])) battle[field] = [];
    battle[field].push(event);
    if (battle[field].length > limit) battle[field].splice(0, battle[field].length - limit);
    // FX живут 1.6 с, а обычный autosave-пуш может быть отложен на секунду.
    if (typeof onlineScheduleBattlePush === 'function') onlineScheduleBattlePush(50);
}
function onlineRecordTacticalFx(event) {
    const battle = onlineVisualBattle();
    if (!battle || !event) return;
    const copy = Object.assign({}, event);
    copy.id = String(event.id || onlineVisualEventId('fx', battle));
    event.id = copy.id;
    onlineQueueVisualEvent(battle, 'onlineCombatFxOut', copy, 40);
}
function onlineRecordTacticalShotLine(line) {
    const battle = onlineVisualBattle();
    if (!battle || !line) return;
    // Локальная линия может быть агрегированной по маршруту; в сеть уходит
    // отдельное событие каждого выстрела с count=1, чтобы повтор не удвоил count.
    const event = Object.assign({}, line, { id: onlineVisualEventId('line', battle), count: 1 });
    onlineQueueVisualEvent(battle, 'onlineShotLinesOut', event, 40);
}
function onlineApplyTacticalVisualEvents(battle, e, tacticalMap, live) {
    if (!battle || !e || !tacticalMap) return false;
    const now = Date.now();
    let changed = false;
    let fxChanged = false;
    const fxSeen = Array.isArray(battle.onlineCombatFxSeen) ? battle.onlineCombatFxSeen : (battle.onlineCombatFxSeen = []);
    const lineSeen = Array.isArray(battle.onlineShotLinesSeen) ? battle.onlineShotLinesSeen : (battle.onlineShotLinesSeen = []);
    const remember = (list, id) => {
        if (list.includes(id)) return false;
        list.push(id);
        if (list.length > 160) list.splice(0, list.length - 160);
        return true;
    };
    if (Array.isArray(e.combatFxOut)) {
        if (!Array.isArray(tacticalMap.tacticalCombatFx)) tacticalMap.tacticalCombatFx = [];
        e.combatFxOut.forEach(event => {
            if (!event || !event.id) return;
            const id = String(event.id);
            if (!remember(fxSeen, id)) return;
            if (!event.from || !event.to) return;
            const sentAge = Number(event.ageMs);
            const remoteBorn = Number(event.born);
            // Длительность переносится относительно часов отправителя, а не
            // сравнением wall-clock разных устройств (они могут расходиться).
            const ageMs = Number.isFinite(sentAge) ? sentAge :
                (Number.isFinite(remoteBorn) ? Math.max(0, now - remoteBorn) : 0);
            if (ageMs >= 2800) return;
            tacticalMap.tacticalCombatFx.push({
                id,
                born: now - Math.max(0, ageMs),
                from: String(event.from), to: String(event.to),
                // Стороны в снимке относительны отправителю; у получателя они инвертированы.
                side: event.side === 'enemy' ? 'player' : 'enemy',
                kind: String(event.kind || ''), label: String(event.label || ''),
                tone: String(event.tone || 'hit'), phosphorus: !!event.phosphorus
            });
            if (tacticalMap.tacticalCombatFx.length > 24) tacticalMap.tacticalCombatFx.splice(0, tacticalMap.tacticalCombatFx.length - 24);
            fxChanged = true;
        });
    }
    if (Array.isArray(e.shotLinesOut)) {
        if (!Array.isArray(tacticalMap.tacticalShotLines)) tacticalMap.tacticalShotLines = [];
        const lines = tacticalMap.tacticalShotLines;
        e.shotLinesOut.forEach(event => {
            if (!event || !event.id || !event.from || !event.to) return;
            const id = String(event.id);
            if (!remember(lineSeen, id)) return;
            const from = String(event.from), to = String(event.to);
            const side = event.side === 'enemy' ? 'player' : 'enemy';
            const turn = Number.isFinite(Number(event.turn)) ? Number(event.turn) : ((typeof currentTurn !== 'undefined' && Number(currentTurn)) || 1);
            let line = lines.find(item => item && item.from === from && item.to === to && item.side === side && Number(item.turn) === turn);
            if (!line) {
                line = { id, onlineEventIds: [id], from, to, side,
                    shooter: String(event.shooter || 'Отряд'), target: String(event.target || 'Цель'), count: 1, turn };
                lines.push(line);
            } else {
                if (!Array.isArray(line.onlineEventIds)) line.onlineEventIds = line.id ? [String(line.id)] : [];
                if (!line.onlineEventIds.includes(id)) {
                    line.onlineEventIds.push(id);
                    line.count = (Number(line.count) || 1) + 1;
                }
            }
            if (lines.length > 40) lines.splice(0, lines.length - 40);
            changed = true;
        });
    }
    if (fxChanged) {
        changed = true;
        if (live && typeof tacticalCombatFxAnimate === 'function') tacticalCombatFxAnimate();
    }
    return changed;
}

// Живой ли это бой (открыт на экране) — тогда актуальные данные в appData.squads / appData.map
function onlineBattleIsLive(battle) {
    return !!(battle && typeof appData !== 'undefined' && appData.currentBattleId === battle.id);
}

function onlineBattleMySquads(battle) {
    const live=onlineBattleIsLive(battle);
    const squads=live ? (appData.squads || []) : (battle.playerSquads || []);
    if (typeof reconcileOwnDestroyedOperationalVehicles === 'function') {
        reconcileOwnDestroyedOperationalVehicles(squads,live ? appData.map : battle.tacticalMap);
    }
    return squads;
}
function onlineBattleEnemySquads(battle) {
    if (onlineBattleIsLive(battle)) {
        if (!appData.map.enemySquads) appData.map.enemySquads = [];
        return appData.map.enemySquads;
    }
    // не открытый бой: при входе (switchToBattle) загружается battle.tacticalMap —
    // значит, правим tacticalMap.enemySquads (индексы grid.enemySquadIds — по нему),
    // а battle.enemySquads (копия для syncBattleLossesToCampaign) выравниваем после слияния
    if (!battle.tacticalMap) battle.tacticalMap = { grid: {}, enemySquads: [] };
    if (!Array.isArray(battle.tacticalMap.enemySquads)) {
        battle.tacticalMap.enemySquads = Array.isArray(battle.enemySquads)
            ? battle.enemySquads.map(e => JSON.parse(JSON.stringify(e))) : [];
    }
    return battle.tacticalMap.enemySquads;
}
function onlineSyncBattleEnemyCopy(battle) {
    if (onlineBattleIsLive(battle)) return;
    if (battle.tacticalMap && Array.isArray(battle.tacticalMap.enemySquads)) {
        battle.enemySquads = battle.tacticalMap.enemySquads.map(e => JSON.parse(JSON.stringify(e)));
    }
}
function onlineBattleGrid(battle) {
    if (onlineBattleIsLive(battle)) return (appData.map && appData.map.grid) || {};
    return (battle.tacticalMap && battle.tacticalMap.grid) || {};
}

// Артиллерийская местность передаётся как идемпотентные фактические события:
// получатель не повторяет случайный выбор, а применяет точные гексы отправителя.
function onlineMergeTacticalTerrainChanges(tacticalMap, events) {
    if (!tacticalMap || !tacticalMap.grid || !Array.isArray(events)) return false;
    if (!Array.isArray(tacticalMap.onlineTerrainEventsSeen)) tacticalMap.onlineTerrainEventsSeen = [];
    const seen = new Set(tacticalMap.onlineTerrainEventsSeen.map(String));
    let changed = false;
    events.forEach(event => {
        if (!event || !event.id || !/^\d{1,3},\d{1,3}$/.test(String(event.key)) ||
            !['craters', 'shelled_forest'].includes(event.type)) return;
        const id = String(event.id);
        if (seen.has(id)) return;
        const cell = tacticalMap.grid[event.key];
        if (!cell) return;
        cell.type = event.type;
        seen.add(id);
        tacticalMap.onlineTerrainEventsSeen.push(id);
        changed = true;
    });
    if (tacticalMap.onlineTerrainEventsSeen.length > 400) {
        tacticalMap.onlineTerrainEventsSeen.splice(0, tacticalMap.onlineTerrainEventsSeen.length - 400);
    }
    return changed;
}

// позиции отрядов по сетке: индекс отряда → 'c,r'
function onlineSquadPositions(grid, field) {
    const pos = {};
    Object.keys(grid || {}).forEach(k => {
        const cell = grid[k];
        if (!cell) return;
        (cell[field] || []).forEach(i => { pos[i] = k; });
    });
    return pos;
}

// накопленный урон отрядам оппонента (по разнице с последним известным hp)
function onlineAccumulateDmgOut(battle) {
    const enemies = onlineBattleEnemySquads(battle);
    if (!battle.onlineDmgOut) battle.onlineDmgOut = {};
    if (!battle.onlineOppHpSeen) battle.onlineOppHpSeen = {};
    enemies.forEach(s => {
        if (!s || !s.name) return;
        const seen = battle.onlineOppHpSeen[s.name] || (battle.onlineOppHpSeen[s.name] = []);
        const out = battle.onlineDmgOut[s.name] || (battle.onlineDmgOut[s.name] = []);
        (s.fighters || []).forEach((f, i) => {
            const hp = (typeof f.hp === 'number') ? f.hp : 0;
            if (seen[i] === undefined || seen[i] === null) { seen[i] = hp; return; }
            if (hp < seen[i]) out[i] = (out[i] || 0) + (seen[i] - hp);
            seen[i] = hp;
        });
    });
}

// Firestore не принимает undefined (в т.ч. «дырки» в разреженных массивах) — нормализуем
function onlineDmgPlain(map) {
    const out = {};
    Object.keys(map || {}).forEach(name => {
        const arr = map[name];
        if (!Array.isArray(arr)) return;
        out[name] = Array.from(arr, v => (typeof v === 'number' && isFinite(v)) ? v : 0);
    });
    return out;
}

function onlineBattleSnapshot(battle, status) {
    const live = onlineBattleIsLive(battle);
    const squads = onlineBattleMySquads(battle);
    const pos = onlineSquadPositions(onlineBattleGrid(battle), 'squadIds');
    const tacticalMap = live ? ((typeof appData !== 'undefined' && appData.map) || {}) : (battle.tacticalMap || {});
    // ⚡ v13.143 (п.3): номер хода в снимке не может быть меньше сохранённого в
    //    записи боя — иначе после перезагрузки страницы оппонент получал
    //    «откат» хода и фазы расходились.
    const snapshotTurn = Math.max(1,
        Number(live ? ((typeof currentTurn !== 'undefined' && currentTurn) || 0) : 0) || 0,
        Number(battle.currentTurn) || 0);
    onlineAccumulateDmgOut(battle);
    // ⚡ v13.055 (R39#3): фаза размещения — позиции своих отрядов уходят оппоненту
    //    только после «✅ Размещение завершено» (расстановка скрыта до готовности обоих)
    const pl = battle.placement || null;
    const myPlaced = !pl || !!pl.playerReady;
    const localActiveSide = (typeof getTacticalActiveSide === 'function')
        ? getTacticalActiveSide(battle)
        : (battle.activeSide || (pl && pl.attackerSide === 'enemy' ? 'enemy' : 'player'));
    const localAttackerSide = pl && pl.attackerSide === 'enemy' ? 'enemy' : 'player';
    const activeSide = localActiveSide === localAttackerSide ? 'attacker' : 'defender';
    return {
        placed: myPlaced,
        attacker: pl ? (pl.attackerSide === 'player' ? 'me' : 'opp') : null,
        activeSide: activeSide,
        phaseRevision: battle.phaseRevision || 0,
        entryDir: pl ? (pl.entryDir || null) : null,
        battleMode:pl && pl.battleMode || 'normal',
        entryDirs:pl && pl.entryDirs || null,
        firstSide:pl && pl.firstSide || null,
        id: battle.id,
        authority: onlineBattleAuthority(battle),
        hexKey: battle.hexKey,
        status: status || (battle.onlineFinished ? 'finished' : 'active'),
        result: battle.result || null,
        turn: snapshotTurn,
        myUnitNames: battle.playerUnitNames || (battle.playerUnitName ? battle.playerUnitName.split(', ') : []),
        oppUnitNames: battle.enemyUnitNames || (battle.enemyUnitName ? battle.enemyUnitName.split(', ') : []),
        startedBy: battle.onlineMirror ? 'opponent' : 'me',
        oppBattleId: battle.onlineOppBattleId || null,
        updatedAt: Date.now(),
        tacticalPhasesCompleted: Number.isFinite(Number(battle.tacticalPhasesCompleted))
            ? Number(battle.tacticalPhasesCompleted) : Math.max(0, (Number(battle.currentTurn) || 1) - 1),
        pausedForOrders: !!battle.pausedForOrders,
        pausedAtOperationalTurn: Number.isFinite(Number(battle.pausedAtOperationalTurn)) ? Number(battle.pausedAtOperationalTurn) : null,
        pausedCampaignTime: Number.isFinite(Number(battle.pausedCampaignTime)) ? Number(battle.pausedCampaignTime) : null,
        pausedCampaignTurn: Number.isFinite(Number(battle.pausedCampaignTurn)) ? Number(battle.pausedCampaignTurn) : null,
        // ⚡ v13.296 (п.8): явные якоря пунктов боепитания МОЕЙ стороны по взводам —
        //    переезд пункта (приказ за ОД) виден сопернику; маркеры у него
        //    появятся на новой позиции при слиянии снимка.
        supplyAnchors: (() => {
            try {
                const map = tacticalMap;
                const mapSquads = onlineBattleMySquads(battle);
                const seen = {};
                (mapSquads || []).forEach((s, i) => {
                    const unit = String(s.opUnitName || '').trim();
                    if (!unit || seen[unit]) return;
                    const origins = map[supplyPointOriginStateKey('player')] || {};
                    const byUnit = map[supplyPointOriginKeyForSide('player')] || {};
                    const fallback = map.supplyFallbackOriginsPlayer || {};
                    const hqIdx = (mapSquads || []).findIndex(x => isPlatoonHQBattleSquad(x) && String(x.opUnitName || '').trim() === unit);
                    const key = hqIdx >= 0 ? (origins[hqIdx] || byUnit[unit] || null) : (fallback[unit] || byUnit[unit] || null);
                    if (key) seen[unit] = key;
                });
                const movedAt = (map.supplyMovedAt && typeof map.supplyMovedAt === 'object') ? map.supplyMovedAt : {};
                const moved = {};
                Object.keys(seen).forEach(u => { const v = movedAt['player:' + u]; if (Number.isFinite(Number(v))) moved[u] = Number(v); });
                // ⚡ v13.309 (п.7): цели выдвижения обозов — чтобы соперник видел,
                //    куда обоз едет, а не только его текущий гекс.
                const trainTargets = (map.supplyTrainTargets && typeof map.supplyTrainTargets === 'object') ? map.supplyTrainTargets : {};
                const targets = {};
                Object.keys(seen).forEach(u => { const v = trainTargets['player:' + u]; if (v && map.grid && map.grid[v]) targets[u] = v; });
                return Object.keys(seen).length ? { byUnit: seen, movedAt: moved, targets } : null;
            } catch (err) { return null; }
        })(),
        pauseSourceBattleId: battle.pauseSourceBattleId || null,
        squads: squads.map((s, i) => ({
            name: s.name,
            opUnitName: s.opUnitName || null,
            faction: s.faction || null,
            appliedCards: Array.isArray(s.appliedCards) ? s.appliedCards.slice() : [],
            effects: s.effects && typeof s.effects === 'object' ? JSON.parse(JSON.stringify(s.effects)) : {},
            baseMorale: Number.isFinite(Number(s.baseMorale)) ? Number(s.baseMorale) : 5,
            tacticalMoraleMax: Number.isFinite(Number(s.tacticalMoraleMax)) ? Number(s.tacticalMoraleMax) : null,
            tacticalMoraleLegacyScale: Number.isFinite(Number(s.tacticalMoraleLegacyScale)) ? Number(s.tacticalMoraleLegacyScale) : null,
            tacticalMoraleScaleVersion: Number.isFinite(Number(s.tacticalMoraleScaleVersion)) ? Number(s.tacticalMoraleScaleVersion) : null,
            tacticalOriginalRosterSize: Number.isFinite(Number(s.tacticalOriginalRosterSize)) ? Number(s.tacticalOriginalRosterSize) : null,
            icon: s.icon || s.vehicleIcon || null,
            isVehicle: !!s.isVehicle,
            armor: s.armor || null,
            isImmobilized: !!s.isImmobilized,
            // ⚡ v13.231: движение/манёвр машины — от них зависит меткость орудий
            //    соперника (стоит 4+, движется 5+, маневрирует 5+ и −2). Раньше эти
            //    поля не уходили в сеть, и у соперника любая машина считалась стоящей.
            tacticalStationaryPhases: (s.armor || s.isVehicle) && Number.isFinite(Number(s.tacticalStationaryPhases)) ? Number(s.tacticalStationaryPhases) : null,
            tacticalManeuveringThisPhase: !!((s.armor || s.isVehicle) && s.tacticalManeuveringThisPhase),
            movedThisTurn: !!((s.armor || s.isVehicle) && s.movedThisTurn),
            modules: s.modules ? JSON.parse(JSON.stringify(s.modules)) : null,
            destroyed: !!s.destroyed,
            facing: s.facing || null,
            pos: myPlaced ? (pos[i] || null) : null,
            hidden: !!s.hidden,
            camouflaged: !!s.camouflaged,
            detected: !!s.detected,
            firedThisTurn: !!(s.actionsThisTurn && (s.actionsThisTurn.shots || 0) > 0),
            isDestroyed: !!s.isDestroyed,
            isSurrendered: !!s.isSurrendered,
            isRetreated: !!s.isRetreated,
            isRouting: !!s.isRouting,
            meleeOpponentName: s.meleeOpponentName || null,
            dismounted: !!s.dismounted,
            status: s.status || null,
            retreatReason: s.retreatReason || null,
            retreatTurn: Number.isFinite(s.retreatTurn) ? s.retreatTurn : null,
            suppressed: !!s.suppressed,
            suppressedTurn: Number.isFinite(s.suppressedTurn) ? s.suppressedTurn : null,
            maraudingInactivityStartedTurn: Number.isFinite(Number(s.maraudingInactivityStartedTurn)) ? Number(s.maraudingInactivityStartedTurn) : null,
            maraudingInactivityThroughTurn: Number.isFinite(Number(s.maraudingInactivityThroughTurn)) ? Number(s.maraudingInactivityThroughTurn) : null,
            currentMorale: (s.currentMorale !== undefined) ? s.currentMorale : null,
            fighters: (s.fighters || []).map(f => ({
                name: f.name || null, weapon: f.weapon || null, isCommander: !!f.isCommander,
                // Санитар должен остаться санитаром и в чужой копии отряда:
                // иначе онлайн-снимок теряет признак, по которому работает лечение.
                isMedic: !!f.isMedic,
                hp: (typeof f.hp === 'number') ? f.hp : 0,
                maxHp: (typeof f.maxHp === 'number') ? f.maxHp : ((typeof f.hp === 'number') ? f.hp : 0)
            }))
        })),
        moraleOut: onlineSupPlain(battle.onlineMoraleOut),
        moraleIn: onlineSupPlain(battle.onlineMoraleIn),
        dmgOut: onlineDmgPlain(battle.onlineDmgOut),
        dmgIn: onlineDmgPlain(battle.onlineDmgIn),
        phosphorusBurnOut: onlinePhosphorusBurnPlain(battle.onlinePhosphorusBurnOut),
        // Визуальные события передаются отдельно от урона и состояния отрядов.
        // Wall-clock timestamps are not comparable across two players' devices.
        // Carry elapsed age relative to the sender's clock; the receiver rebuilds
        // born from its own clock so skew cannot discard otherwise fresh effects.
        combatFxOut: (Array.isArray(battle.onlineCombatFxOut) ? battle.onlineCombatFxOut : []).slice(-40).map(event =>
            Object.assign({}, event, { ageMs: Math.max(0, Date.now() - Number(event.born || 0)) })),
        shotLinesOut: (Array.isArray(battle.onlineShotLinesOut) ? battle.onlineShotLinesOut : []).slice(-40).map(event => Object.assign({}, event)),
        // ⚡ v13.232: орудия соперника, выбитые нашими осколочными (идемпотентно).
        crewOut: onlineCrewOutPlain(battle.onlineCrewOut),
        smokeClouds: (Array.isArray(tacticalMap.smokeClouds) ? tacticalMap.smokeClouds : []).map(cloud => ({
            id: cloud.id, center: cloud.center, hexes: Array.isArray(cloud.hexes) ? cloud.hexes.slice() : [],
            sourceSide: cloud.sourceSide || null, createdTurn: Number(cloud.createdTurn) || 1,
            expiresAfterTurn: Number(cloud.expiresAfterTurn) || 0
        })),
        // До срабатывания «Огненного поля» координаты остаются локальными;
        // оппонент получает только уже активные (горящие) клетки.
        fireFields: typeof tacticalFireFieldSnapshot === 'function'
            ? tacticalFireFieldSnapshot(tacticalMap, snapshotTurn) : [],
        fireFieldEvents: (Array.isArray(tacticalMap.fireFieldEvents) ? tacticalMap.fireFieldEvents : []).slice(-50).map(event => ({
            id: event.id, fieldId: event.fieldId, target: event.target, targetName: event.targetName,
            fromKey: event.fromKey, toKey: event.toKey, turn: Number(event.turn) || snapshotTurn
        })),
        // Shared illumination and anonymous armored-vehicle noise contacts.
        illuminationFlare: tacticalMap.illuminationFlare &&
            (!onlineBattlesEnabled() || !tacticalMap.illuminationFlare.ownerRole || tacticalMap.illuminationFlare.ownerRole === ONLINE.role) ? {
            id: String(tacticalMap.illuminationFlare.id || ''),
            turn: Number(tacticalMap.illuminationFlare.turn) || snapshotTurn,
            expiresTurn: Number(tacticalMap.illuminationFlare.expiresTurn) || (Number(tacticalMap.illuminationFlare.turn) || snapshotTurn) + 1,
            owner: tacticalMap.illuminationFlare.owner || 'player',
            ownerRole: tacticalMap.illuminationFlare.ownerRole || null
        } : null,
        tacticalTerrainChanges: (Array.isArray(tacticalMap.tacticalArtilleryTerrainChanges) ? tacticalMap.tacticalArtilleryTerrainChanges : [])
            .slice(-200).filter(event => event && event.id && /^\d{1,3},\d{1,3}$/.test(String(event.key)) && ['craters', 'shelled_forest'].includes(event.type))
            .map(event => ({ id: String(event.id), key: String(event.key), type: event.type })),
        noiseMarkers: (Array.isArray(tacticalMap.tacticalNoiseMarkers) ? tacticalMap.tacticalNoiseMarkers : [])
            .filter(marker => marker && marker.viewerSide === 'enemy' && Number(marker.expiresTurn) >= snapshotTurn)
            .map(marker => ({ col: Number(marker.col), row: Number(marker.row), label: 'Шум', turn: Number(marker.turn) || snapshotTurn, expiresTurn: Number(marker.expiresTurn) || snapshotTurn })),
        // ⚡ v13.054 (R39#4): подавление отрядов оппонента моим огнём с карты
        //    {имя отряда: метка времени} — у оппонента отряд получит «Подавлен»
        panzerOut: onlineSupPlain(battle.onlinePanzerOut),
        supOut: onlineSupPlain(battle.onlineSupOut)
    };
}

function onlineApplyPanzerblindeEvents(battle, events, mySquads) {
    let changed = false;
    battle.onlinePanzerSeen = battle.onlinePanzerSeen || {};
    Object.entries(events || {}).forEach(([name, stamp]) => {
        if (!Number.isFinite(stamp) || stamp <= (battle.onlinePanzerSeen[name] || 0)) return;
        const squad = mySquads.find(s => s && s.name === name && (s.armor || s.isVehicle));
        if (!squad) return;
        battle.onlinePanzerSeen[name] = stamp;
        squad.panzerblindePhasesRemaining = 2;
        changed = true;
    });
    return changed;
}

function onlineCrewOutPlain(map) {
    const out = {};
    Object.keys(map || {}).forEach(name => {
        const list = (Array.isArray(map[name]) ? map[name] : [])
            .filter(x => x && Number.isInteger(Number(x.i)) && Number(x.i) >= 0 && typeof x.w === 'string')
            .map(x => ({ i: Number(x.i), w: x.w }));
        if (list.length) out[name] = list;
    });
    return out;
}
// Применяет выбитые соперником орудия к своим отрядам: тот же ствол (индекс и имя).
function onlineApplyCrewOut(mySquads, crewOut) {
    let applied = 0;
    Object.keys(crewOut || {}).forEach(name => {
        const squad = (mySquads || []).find(s => s && s.name === name);
        if (!squad || !Array.isArray(squad.crewInstances)) return;
        (Array.isArray(crewOut[name]) ? crewOut[name] : []).forEach(x => {
            const ci = x && squad.crewInstances[Number(x.i)];
            if (!ci || ci.weaponName !== x.w || ci.status === 'destroyed') return;
            ci.active = false;
            ci.status = 'destroyed';
            ci.destroyedByHe = true;
            applied++;
            try { log(`💥 «${squad.name}»: орудие «${ci.weaponName}» выведено из строя осколочным снарядом противника.`); } catch (err) {}
        });
    });
    return applied;
}
function onlineSupPlain(map) {
    const out = {};
    Object.keys(map || {}).forEach(name => {
        const v = map[name];
        if (typeof v === 'number' && isFinite(v)) out[name] = v;
    });
    return out;
}

// Фосфорное горение в онлайн-бою принадлежит владельцу пострадавшего отряда.
// Стрелок только публикует событие; локальная копия противника не получает
// второй отложенный урон. Идентификатор события делает повторный снимок
// идемпотентным, а event.turn фиксирует ход броска для dueTurn = event.turn + 1.
function onlineRecordPhosphorusBurn(battle, enemy, fighter) {
    if (!battle || !enemy || !fighter || !appData || !appData.campaign || !appData.currentBattleId) return false;
    if (!appData.campaign.online && !appData.campaign.standaloneOnline) return false;
    if (typeof onlineBattleIsLive === 'function' && !onlineBattleIsLive(battle)) return false;
    if (!appData.map || !Array.isArray(appData.map.enemySquads) || !appData.map.enemySquads.includes(enemy)) return false;
    const fighterIndex = (enemy.fighters || []).indexOf(fighter);
    if (fighterIndex < 0 || !enemy.name) return false;
    if (!Array.isArray(battle.onlinePhosphorusBurnOut)) battle.onlinePhosphorusBurnOut = [];
    const turn = Number((typeof currentTurn !== 'undefined' && currentTurn) || battle.currentTurn) || 1;
    // Несколько очков урона одного залпа не создают несколько ожогов:
    // локальная версия также перезаписывает один dueTurn для этого бойца.
    if (battle.onlinePhosphorusBurnOut.some(event => event && event.squad === String(enemy.name) &&
        Number(event.fighter) === fighterIndex && Number(event.turn) === turn)) return true;
    const serial = (Number(battle.onlinePhosphorusBurnSerial) || 0) + 1;
    battle.onlinePhosphorusBurnSerial = serial;
    const role = (typeof ONLINE !== 'undefined' && ONLINE && ONLINE.role) || 'local';
    battle.onlinePhosphorusBurnOut.push({
        id: `${role}:${String(battle.id || 'battle')}:${serial}`,
        squad: String(enemy.name),
        fighter: fighterIndex,
        name: fighter.name || null,
        turn
    });
    return true;
}

function onlinePhosphorusBurnPlain(events) {
    return (Array.isArray(events) ? events : []).filter(event => event && event.id && event.squad &&
        Number.isInteger(Number(event.fighter)) && Number(event.fighter) >= 0).map(event => ({
        id: String(event.id), squad: String(event.squad), fighter: Number(event.fighter),
        name: event.name || null, turn: Number(event.turn) || 1
    }));
}

function onlineApplyPhosphorusBurnEvents(battle, events, mySquads, localTurnBeforePhase) {
    if (!battle || !Array.isArray(events) || !events.length) return false;
    if (!battle.onlinePhosphorusBurnSeen) battle.onlinePhosphorusBurnSeen = {};
    const localTurn = Math.max(1, Number(localTurnBeforePhase) || Number(battle.currentTurn) || 1);
    let changed = false;
    events.forEach(event => {
        if (!event || !event.id || battle.onlinePhosphorusBurnSeen[event.id]) return;
        const squad = (mySquads || []).find(s => s && s.name === event.squad);
        if (!squad || !Array.isArray(squad.fighters)) return; // список ещё не загружен — повторим со следующим снимком
        const fighter = squad.fighters[Number(event.fighter)];
        // Не помечаем событие обработанным, пока identity цели не совпало:
        // состав может прийти в следующем снимке позже события.
        if (!fighter) return;
        if (event.name && fighter.name && String(event.name) !== String(fighter.name)) return;
        battle.onlinePhosphorusBurnSeen[event.id] = true;
        // Даже если dueTurn уже задан локально, новый seen-id нужно сохранить
        // в снапшоте, иначе после reload событие может сработать повторно.
        changed = true;
        if (Number(fighter.hp) <= 0) return;
        // Ход хранится в событии, а не вычисляется из момента получения
        // снимка: иначе событие, пришедшее после фазы, откладывается лишний раз.
        const eventTurn = Math.max(1, Number(event.turn) || localTurn);
        const dueTurn = eventTurn + 1;
        if (!fighter.phosphorusBurn || Number(fighter.phosphorusBurn.dueTurn) > dueTurn) {
            fighter.phosphorusBurn = { dueTurn };
        }
    });
    return changed;
}

// ---------- ПУШ ----------
function onlinePushBattles(immediate) {
    if (!onlineBattlesEnabled()) return;
    const m = ONLINE.match;
    if (m && m.status !== 'playing' && m.status !== 'placing') return;
    const out = {};
    (appData.campaign.activeBattles || []).forEach(b => {
        if (!b || !b.hexKey) return;
        out[onlineBattleKey(b.hexKey)] = onlineBattleSnapshot(b);
    });
    // завершённые с моей стороны — оппонент должен об этом узнать
    const fin = appData.campaign.onlineFinishedBattles || {};
    Object.keys(fin).forEach(k => {
        const f = fin[k];
        if (!f || !f.hexKey) return;
        if (out[onlineBattleKey(f.hexKey)]) return; // новый бой на этом гексе — важнее
        out[onlineBattleKey(f.hexKey)] = { id: f.id, hexKey: f.hexKey, status: 'finished', turn: f.turn || 1,
            oppBattleId: f.oppBattleId || null, updatedAt: f.at || Date.now(), squads: [],
            dmgOut: onlineDmgPlain(f.dmgOut), dmgIn: onlineDmgPlain(f.dmgIn) };
    });
    onlineBattleStampEntries(out);
    const json = JSON.stringify(out);
    if (json === __onlineBattleLastJson) return;
    __onlineBattleLastJson = json;
    ONLINE.docRef.update({ ['state.' + ONLINE.role + '.battles']: out })
        .catch(e => { __onlineBattleLastJson = null; console.warn('onlinePushBattles:', e.message); });
}

function onlineScheduleBattlePush(delayMs) {
    if (!onlineBattlesEnabled()) return;
    const delay = Math.max(0, (delayMs === undefined) ? 1000 : Number(delayMs) || 0);
    const dueAt = Date.now() + delay;
    // Visual events request a fast push; do not let a pre-existing ordinary
    // autosave debounce hold the attack animation in the sender's queue.
    if (__onlineBattlePushTimer && __onlineBattlePushDueAt <= dueAt) return;
    if (__onlineBattlePushTimer) clearTimeout(__onlineBattlePushTimer);
    __onlineBattlePushDueAt = dueAt;
    __onlineBattlePushTimer = setTimeout(() => {
        __onlineBattlePushTimer = null;
        __onlineBattlePushDueAt = 0;
        try { onlinePushBattles(); } catch (e) { console.warn('onlinePushBattles:', e.message); }
    }, delay);
}

// Вызывается из saveData(): открытый бой → отправка с задержкой
function onlineBattleOnSave() {
    if (typeof appData === 'undefined' || !appData || !appData.currentBattleId) return;
    if (!onlineBattlesEnabled()) return;
    onlineScheduleBattlePush(1000);
}

// Бой создан у меня (я начал или получил зеркало) — сразу в облако
function onlineBattleCreated(battle) {
    if (!onlineBattlesEnabled() || !battle) return;
    // начальные «известные» hp отрядов оппонента — чтобы урон считался от них
    onlineAccumulateDmgOut(battle);
    onlinePushBattles(true);
}

function onlinePublishTacticalBattlePause(barrier) {
    if (!onlineBattlesEnabled() || !barrier || !ONLINE.docRef) return false;
    const pause = {
        active: true,
        operationalTurn: Number(barrier.pausedAtOperationalTurn),
        campaignTime: Number(barrier.pausedCampaignTime),
        campaignTurn: Number(barrier.pausedCampaignTurn),
        sourceBattleId: barrier.sourceBattleId || null,
        createdBy: ONLINE.role,
        createdAt: Date.now()
    };
    ONLINE.docRef.update({ tacticalPause: pause }).catch(e => console.warn('onlinePublishTacticalBattlePause:', e.message));
    return true;
}

function onlineHandleGlobalTacticalPause(pause) {
    if (!pause || !pause.active || typeof pauseCampaignTacticalBattlesForOrders !== 'function') return false;
    const opTurn = Number(pause.operationalTurn);
    const matchTurn = (typeof ONLINE !== 'undefined' && ONLINE.match) ? Number(ONLINE.match.turn) : NaN;
    if (Number.isFinite(matchTurn) && Number.isFinite(opTurn) && matchTurn > opTurn) return false;
    const alreadyPaused = !!(appData.campaign && appData.campaign.tacticalOrdersBarrier);
    pauseCampaignTacticalBattlesForOrders(null, {
        pausedAtOperationalTurn: pause.operationalTurn,
        pausedCampaignTime: pause.campaignTime,
        pausedCampaignTurn: pause.campaignTurn,
        pauseSourceBattleId: pause.sourceBattleId,
        publish: false
    });
    if (!alreadyPaused && typeof showTacticalOrdersPauseNotice === 'function') showTacticalOrdersPauseNotice();
    const liveBattle = appData.currentBattleId
        ? (appData.campaign.activeBattles || []).find(b => b && b.id === appData.currentBattleId) : null;
    if (liveBattle && liveBattle.pausedForOrders && !__onlineReturningToCampaignForTacticalPause && typeof returnToCampaign === 'function') {
        __onlineReturningToCampaignForTacticalPause = true;
        try {
            log('⏸ После пяти тактических раундов бои приостановлены. Завершите оперативный ход, чтобы продолжить бой в следующем оперативном ходу.');
            returnToCampaign();
        } catch (e) { console.warn('online global tactical pause:', e); }
        finally { __onlineReturningToCampaignForTacticalPause = false; }
    } else if (!alreadyPaused) {
        try { if (typeof renderActiveBattlesList === 'function') renderActiveBattlesList(); } catch (e) {}
        try { if (typeof saveData === 'function') saveData(); } catch (e) {}
    }
    return true;
}

// Я завершил бой — запоминаем (чтобы не получить зеркало заново) и сообщаем
function onlineBattleFinished(battle) {
    if (typeof appData === 'undefined' || !appData.campaign || !battle) return;
    if (!appData.campaign.online) return;
    onlineAccumulateDmgOut(battle);
    if (!appData.campaign.onlineFinishedBattles) appData.campaign.onlineFinishedBattles = {};
    appData.campaign.onlineFinishedBattles[onlineBattleKey(battle.hexKey)] = {
        id: battle.id, hexKey: battle.hexKey, turn: battle.currentTurn || 1,
        oppBattleId: battle.onlineOppBattleId || null, at: Date.now(),
        result: battle.result || null,
        moraleOut: onlineSupPlain(battle.onlineMoraleOut),
        moraleIn: onlineSupPlain(battle.onlineMoraleIn),
        dmgOut: onlineDmgPlain(battle.onlineDmgOut), dmgIn: onlineDmgPlain(battle.onlineDmgIn)
    };
    battle.onlineFinished = true;
    if (onlineBattlesEnabled()) {
        // бой ещё в списке — снапшот уйдёт со статусом finished
        try { onlinePushBattles(true); } catch (e) {}
        // а после удаления из списка — из onlineFinishedBattles
        onlineScheduleBattlePush(300);
    }
}

// ⚡ v13.147 (п.10): тот же бой мог быть закреплён у меня на другом гексе —
//    ищем его по составу участников, чтобы зеркало не «потерялось».
function onlineBattleNames(battle, side) {
    if (!battle) return [];
    const plural = side === 'enemy' ? battle.enemyUnitNames : battle.playerUnitNames;
    const singular = side === 'enemy' ? battle.enemyUnitName : battle.playerUnitName;
    const names = Array.isArray(plural) ? plural : (singular ? String(singular).split(', ') : []);
    return names.filter(Boolean);
}

function onlineFindLocalBattleByParticipants(e) {
    const oppNames = Array.isArray(e.myUnitNames) ? e.myUnitNames : [];
    const mineSnapshot = Array.isArray(e.oppUnitNames) ? e.oppUnitNames : [];
    if (!oppNames.length && !mineSnapshot.length) return null;
    return (appData.campaign.activeBattles || []).find(b => {
        if (!b || b.onlineFinished) return false;
        // у меня «мои» — playerUnitNames, «оппонента» — enemyUnitNames
        const mine = onlineBattleNames(b, 'player');
        const opp = onlineBattleNames(b, 'enemy');
        // оппонент в своём снапшоте называет МОИ взводы oppUnitNames
        const mineMatch = mineSnapshot.length ? mineSnapshot.some(n => mine.includes(n)) : false;
        const oppMatch = oppNames.length ? oppNames.some(n => opp.includes(n)) : false;
        return mineMatch && oppMatch;
    }) || null;
}

// Stable, shared battle metadata: never let two mirrors re-anchor each other
// from independently advancing operational positions. Concurrent originals elect
// the same authority by (creation id, player role), not by local clock ticks.
function onlineBattleAuthority(battle) {
    if (battle.onlineAuthority) return battle.onlineAuthority;
    const mine = ONLINE.role;
    const other = mine === 'p1' ? 'p2' : 'p1';
    const mirror = !!battle.onlineMirror;
    battle.onlineAuthority = {
        role: mirror ? other : mine,
        id: mirror ? (battle.onlineOppBattleId || battle.id) : battle.id,
        hexKey: String(battle.hexKey),
        attackerRole: battle.placement && battle.placement.attackerSide === 'enemy' ? other : mine,
        entryDir: battle.placement && battle.placement.entryDir || null,
        battleMode:battle.placement && battle.placement.battleMode || 'normal',
        firstRole:battle.placement && battle.placement.firstSide === 'enemy' ? other : mine,
        entryDirs:battle.placement && battle.placement.entryDirs ? {[mine]:battle.placement.entryDirs.player,[other]:battle.placement.entryDirs.enemy} : null
    };
    return battle.onlineAuthority;
}
function onlineReconcileBattleAuthority(battle, e, senderRole) {
    const hadAuthority = !!battle.onlineAuthority;
    const local = onlineBattleAuthority(battle);
    const remote = e.authority && ['p1', 'p2'].includes(e.authority.role) ? e.authority : {
        role: e.startedBy === 'opponent' ? ONLINE.role : senderRole,
        id: e.startedBy === 'opponent' ? (e.oppBattleId || e.id) : e.id,
        hexKey: String(e.hexKey),
        attackerRole: e.attacker === 'opp' ? ONLINE.role : senderRole,
        entryDir: e.entryDir || null,
        battleMode:e.battleMode || 'normal',
        firstRole:e.firstSide === 'enemy' ? ONLINE.role : senderRole,
        entryDirs:e.entryDirs ? {[senderRole]:e.entryDirs.player,[ONLINE.role]:e.entryDirs.enemy} : null
    };
    const rank = value => Number.isFinite(Number(value.id)) ? Number(value.id) : Number.MAX_SAFE_INTEGER;
    const wins = rank(remote) < rank(local) || (rank(remote) === rank(local) && remote.role < local.role) ||
        (!hadAuthority && battle.onlineMirror && remote.role === senderRole && rank(remote) === rank(local));
    let changed = false;
    if (wins && /^-?\d+,-?\d+$/.test(String(remote.hexKey))) {
        battle.onlineAuthority = {role:remote.role,id:remote.id,hexKey:String(remote.hexKey),
            attackerRole:['p1','p2'].includes(remote.attackerRole) ? remote.attackerRole : remote.role,
            entryDir:remote.entryDir || null,
            battleMode:remote.battleMode === 'meeting' ? 'meeting' : 'normal',
            firstRole:['p1','p2'].includes(remote.firstRole) ? remote.firstRole : remote.attackerRole,
            entryDirs:remote.entryDirs && PLACEMENT_DIRS.includes(remote.entryDirs.p1) && PLACEMENT_DIRS.includes(remote.entryDirs.p2)
                ? {p1:remote.entryDirs.p1,p2:remote.entryDirs.p2} : null};
        changed = true;
    }
    const authority = battle.onlineAuthority;
    if (onlineReanchorBattleToHex(battle, authority.hexKey)) changed = true;
    const side = authority.attackerRole === ONLINE.role ? 'player' : 'enemy';
    if (!battle.placement && typeof initBattlePlacement === 'function') {
        initBattlePlacement(battle, side, authority.entryDir, 'online');
        changed = true;
    }
    if (battle.tacticalMap) battle.tacticalMap.attackerSide = side;
    if (onlineBattleIsLive(battle) && appData.map) appData.map.attackerSide = side;
    if (battle.placement && battle.placement.attackerSide !== side) {
        battle.placement.attackerSide = side;
        if (authority.entryDir) battle.placement.entryDir = authority.entryDir;
        if (Number(battle.phaseRevision || 0) === 0) {
            battle.activeSide = side;
            if (battle.tacticalMap) battle.tacticalMap.activeSide = side;
            if (onlineBattleIsLive(battle) && appData.map) appData.map.activeSide = side;
        }
        changed = true;
    }
    if (battle.placement) {
        const meeting = authority.battleMode === 'meeting' && authority.entryDirs;
        battle.battleMode = battle.placement.battleMode = meeting ? 'meeting' : 'normal';
        if (meeting) {
            const other = ONLINE.role === 'p1' ? 'p2' : 'p1';
            battle.placement.entryDirs = {player:authority.entryDirs[ONLINE.role],enemy:authority.entryDirs[other]};
            battle.placement.firstSide = authority.firstRole === ONLINE.role ? 'player' : 'enemy';
            if (Number(battle.phaseRevision || 0) === 0) {
                battle.activeSide = battle.placement.firstSide;
                if (battle.tacticalMap) battle.tacticalMap.activeSide = battle.activeSide;
                if (onlineBattleIsLive(battle) && appData.map) appData.map.activeSide = battle.activeSide;
            }
        }
        if (battle.tacticalMap) battle.tacticalMap.battleMode = battle.battleMode;
        if (onlineBattleIsLive(battle) && appData.map) appData.map.battleMode = battle.battleMode;
    }
    // ⚡ v13.309 (п.2): зеркало/пересоздание размещения в общем онлайн-бою не
    //    должно терять возможность «Велоблица» локального атакующего.
    try {
        if (typeof placementEnsureLocalBicycleBlitzOpportunity === 'function' &&
            placementEnsureLocalBicycleBlitzOpportunity(battle)) changed = true;
    } catch (e) {}
    return changed;
}

function onlineReanchorBattleToHex(battle, hexKey) {
    if (!battle || !hexKey) return false;
    if (String(battle.hexKey) === String(hexKey)) return false;
    const old = String(battle.hexKey || '');
    battle.hexKey = String(hexKey);
    if (battle.tacticalMap && typeof battle.tacticalMap === 'object') battle.tacticalMap.hexKey = String(hexKey);
    if (battle.placement && typeof battle.placement === 'object') battle.placement.hexKey = String(hexKey);
    if (appData.currentBattleId === battle.id && appData.map) appData.map.hexKey = String(hexKey);
    if (appData.currentBattleId === battle.id && appData.campaign) appData.campaign.lastOpenedHexKey = String(hexKey);
    if (appData.currentBattleId === battle.id && typeof renderCampaignMiniMap === 'function') { try { renderCampaignMiniMap(); } catch (e) {} }
    try { log(`🧭 Бой согласован с оппонентом: гекс (${hexKey}) вместо «${old || '?'}».`); } catch (err) {}
    return true;
}

// ---------- ПРИЁМ ----------
function onlineApplyCloudBattles(state) {
    if (!onlineBattlesEnabled()) return;
    // ⚡ v13.224: отдельный бой обрабатывает снимки через onlineStandaloneOnSnapshot,
    //    а не через общий облачный путь кампании (иначе дублирующий merge/зеркала).
    if (typeof onlineStandaloneRoom === 'function' && onlineStandaloneRoom()) return;
    if (!state) return;
    const oppRole = (typeof onlineOppRole === 'function') ? onlineOppRole() : (ONLINE.role === 'p1' ? 'p2' : 'p1');
    const oppBattles = (state[oppRole] && state[oppRole].battles) || null;
    if (!oppBattles || typeof oppBattles !== 'object') return;
    let changedAny = false;
    let mineChanged = false; // ⚡ v13.052: ответный пуш — только если изменились мои данные
    Object.keys(oppBattles).forEach(k => {
        const e = oppBattles[k];
        if (!e || !e.hexKey) return;
        // Match identities/participants before the hex: two clients may have
        // created this same clash on adjacent hexes while a convoy was moving.
        let battle = (appData.campaign.activeBattles || []).find(b => b && !b.onlineFinished &&
            ((b.onlineOppBattleId && b.onlineOppBattleId === e.id) || (e.oppBattleId && e.oppBattleId === b.id)))
            || onlineFindLocalBattleByParticipants(e)
            || (appData.campaign.activeBattles || []).find(b => b && !b.onlineFinished && b.hexKey === e.hexKey);
        if (!battle) {
            if (e.status !== 'active') return;
            const fin = (appData.campaign.onlineFinishedBattles || {})[onlineBattleKey(e.hexKey)];
            // я уже завершил этот бой (или он завершён раньше, чем начат новый) — не воскрешаем
            if (fin && (fin.oppBattleId === e.id || (typeof e.id === 'number' && typeof fin.at === 'number' && e.id <= fin.at))) return;
            if (fin && e.oppBattleId && fin.id === e.oppBattleId) return;
            // ⚡ v13.157 (п.18): раньше при открытом другом бое зеркало не создавалось
            //    вовсе, и столкновение «видел только атакующий». Теперь бой
            //    создаётся сразу и тихо (без alert и подмены экрана), а перейти
            //    в него можно из «⚔️ Текущие бои».
            const busyInAnotherBattle = !!appData.currentBattleId;
            battle = onlineCreateMirrorBattle(e, { quiet: busyInAnotherBattle });
            if (!battle) {
                const why = onlineBattleMirrorBlockReason(e);
                if (why && __onlineBattleBlockLogged[e.hexKey] !== why) {
                    __onlineBattleBlockLogged[e.hexKey] = why;
                    try { log(`⚠️ Бой оппонента на гексе (${e.hexKey}) не отображён: ${why}.`); } catch (err) {}
                    try { console.warn('online mirror blocked:', e.hexKey, why); } catch (err) {}
                }
                return;
            }
            changedAny = true;
            mineChanged = true;
        }
        if (onlineReconcileBattleAuthority(battle, e, oppRole)) {
            changedAny = true;
            mineChanged = true;
        }
        __onlineMergeMineChanged = false;
        if (onlineMergeOppBattle(battle, e)) changedAny = true;
        if (__onlineMergeMineChanged) mineChanged = true;
    });
    if (changedAny) {
        // ⚡ v13.147 (п.10/12): после приёма — сверка гекса боя и состава отрядов.
        try { if (typeof repairAllBattleHexAnchors === 'function') repairAllBattleHexAnchors({ silentSave: true }); } catch (e) {}
        try { saveData(); } catch (e) {}
        if (typeof renderActiveBattlesList === 'function') { try { renderActiveBattlesList(); } catch (e) {} }
        if (appData.currentBattleId) {
            if (typeof redrawMap === 'function') { try { redrawMap(); } catch (e) {} }
            if (typeof updateUI === 'function') { try { updateUI(); } catch (e) {} }
        } else if (typeof redrawOperationalMap === 'function') {
            // потери на оперативной карте + отправка своих юнитов (внутри redraw)
            try { redrawOperationalMap(); } catch (e) {}
        }
        // подтверждение принятого урона (dmgIn) / привязка боёв — оппоненту.
        // ⚡ v13.052: только если изменилось МОЁ (иначе — вечный обмен пушами)
        if (mineChanged) onlineScheduleBattlePush(1000);
    }
    const liveBattle = appData.currentBattleId
        ? (appData.campaign.activeBattles || []).find(b => b && b.id === appData.currentBattleId) : null;
    if (liveBattle && liveBattle.pausedForOrders && !__onlineReturningToCampaignForTacticalPause &&
        typeof returnToCampaign === 'function') {
        __onlineReturningToCampaignForTacticalPause = true;
        try {
            log('⏸ Оппонент приостановил тактические бои после пяти ходов. Возвращаемся к оперативным приказам.');
            returnToCampaign();
        } catch (e) { console.warn('return to campaign for tactical pause:', e); }
        finally { __onlineReturningToCampaignForTacticalPause = false; }
    }
}

// Повторная проверка облака (после выхода из боя: отложенные зеркала)
function onlineBattlesRecheck() {
    if (typeof onlineStandaloneRoom === 'function' && onlineStandaloneRoom()) { onlineStandaloneOnSnapshot(); return; }
    if (!onlineBattlesEnabled() || !ONLINE.match) return;
    onlineApplyCloudBattles(ONLINE.match.state || {});
}

// ⚡ v13.157 (п.18): ДИАГНОСТИКА СИНХРОНИЗАЦИИ БОЁВ.
//    Симптом из теста: два устройства в бою на одном гексе, но бой видит
//    только атакующий. Функция объясняет по каждому снапшоту оппонента, что
//    именно помешало создать/слить бой. Вызывается из onlineApplyCloudBattles
//    (пишет причину в лог один раз на гекс) и вручную из консоли:
//    `onlineBattleSyncReport()`.
function onlineBattleMirrorBlockReason(e) {
    if (!e || !e.hexKey) return 'снапшот без гекса боя';
    if (e.status !== 'active') return 'бой у оппонента уже завершён (' + e.status + ')';
    const fin = (appData.campaign.onlineFinishedBattles || {})[onlineBattleKey(e.hexKey)];
    if (fin && (fin.oppBattleId === e.id || (typeof e.id === 'number' && typeof fin.at === 'number' && e.id <= fin.at))) {
        return 'у меня этот бой уже завершён раньше, чем начался новый';
    }
    const parts = String(e.hexKey).split(',').map(Number);
    const [col, row] = parts;
    const myUnits = (appData.campaign.opUnits || []).filter(u => u && !u.isDestroyed &&
        ((Array.isArray(e.oppUnitNames) && e.oppUnitNames.includes(u.name)) || (u.col === col && u.row === row)));
    if (!myUnits.length) return 'на гексе нет моих юнитов (и имена из снапшота не совпали)';
    const oppUnits = (appData.campaign.enemyOpUnits || []).filter(u => u && !u.isDestroyed &&
        ((Array.isArray(e.myUnitNames) && e.myUnitNames.includes(u.name)) || (u.col === col && u.row === row)));
    if (!oppUnits.length && !(Array.isArray(e.squads) && e.squads.length)) return 'в снапшоте нет отрядов оппонента (squads пустой)';
    if (appData.currentBattleId) return 'я сейчас внутри другого боя (зеркало создаётся отложенно)';
    return null;
}
function onlineBattleSyncReport() {
    const out = { online: onlineBattlesEnabled(), role: (typeof ONLINE !== 'undefined' && ONLINE && ONLINE.role) || null,
        matchStatus: (typeof ONLINE !== 'undefined' && ONLINE && ONLINE.match && ONLINE.match.status) || null,
        currentBattleId: (appData && appData.currentBattleId) || null,
        myBattles: (appData.campaign.activeBattles || []).map(b => ({ id: b.id, hexKey: b.hexKey, mirror: !!b.onlineMirror, oppId: b.onlineOppBattleId || null })),
        oppEntries: [], blocked: [] };
    const state = (typeof ONLINE !== 'undefined' && ONLINE && ONLINE.match && ONLINE.match.state) || null;
    if (!state) { try { console.log('online battle sync:', out); } catch (e) {} return out; }
    const oppRole = (typeof onlineOppRole === 'function') ? onlineOppRole() : (ONLINE.role === 'p1' ? 'p2' : 'p1');
    const oppBattles = (state[oppRole] && state[oppRole].battles) || {};
    Object.keys(oppBattles).forEach(k => {
        const e = oppBattles[k];
        if (!e || !e.hexKey) return;
        const local = (appData.campaign.activeBattles || []).find(b => b && b.hexKey === e.hexKey);
        const reason = local ? null : onlineBattleMirrorBlockReason(e);
        out.oppEntries.push({ hexKey: e.hexKey, status: e.status, turn: e.turn, hasLocal: !!local, reason });
        if (reason) out.blocked.push({ hexKey: e.hexKey, reason });
    });
    try { console.log('online battle sync:', out); } catch (e) {}
    return out;
}
function onlineCreateMirrorBattle(e, opts) {
    const parts = String(e.hexKey).split(',').map(Number);
    if (parts.length < 2 || isNaN(parts[0]) || isNaN(parts[1])) return null;
    const [col, row] = parts;
    const myUnits = (appData.campaign.opUnits || []).filter(u => u && !u.isDestroyed &&
        ((Array.isArray(e.oppUnitNames) && e.oppUnitNames.includes(u.name)) || (u.col === col && u.row === row)));
    if (myUnits.length === 0) return null; // моих юнитов там (уже) нет — зеркалить нечего
    let oppUnits = (appData.campaign.enemyOpUnits || []).filter(u => u && !u.isDestroyed &&
        ((Array.isArray(e.myUnitNames) && e.myUnitNames.includes(u.name)) || (u.col === col && u.row === row)));
    if (oppUnits.length === 0 && Array.isArray(e.squads) && e.squads.length > 0) {
        // юнитов оппонента в моём снапшоте нет — временный юнит из данных боя
        oppUnits = [{
            name: (e.myUnitNames && e.myUnitNames[0]) || 'Противник', col: col, row: row, side: 'enemy',
            faction: e.squads[0].faction || null,
            squads: e.squads.map(s => ({ name: s.name, faction: s.faction, icon: s.icon, armor: s.armor, isVehicle: s.isVehicle,
                fighters: (s.fighters || []).map(f => ({ name: f.name, weapon: f.weapon, hp: f.hp, maxHp: f.maxHp })) }))
        }];
    }
    if (oppUnits.length === 0) return null;
    // The initiating snapshot is authoritative; stale operational coordinates
    // must not independently move the defender's battle to another hex.
    const mirrorHexKey = String(e.authority && e.authority.hexKey || e.hexKey);
    // юниты оппонента, вошедшие в бой, — известны (бой не спрячешь)
    oppUnits.forEach(u => { if (typeof onlineRevealEnemy === 'function') onlineRevealEnemy(u, ((appData.campaign.currentTurn || 1) + 1)); });
    let battle = null;
    try {
        // ⚡ v13.147 (п.10): явный battleHexKey — чтобы зеркало встало ровно на
        //    согласованный гекс, а не пересчитывалось из позиций по-своему.
        battle = startTacticalBattle(myUnits, oppUnits, { silent: true, mirrorOf: e, battleHexKey: mirrorHexKey });
    } catch (err) {
        console.warn('onlineCreateMirrorBattle:', err.message);
        return null;
    }
    if (!battle) battle = (appData.campaign.activeBattles || []).find(b => b && b.hexKey === mirrorHexKey) || null;
    if (!battle) return null;
    battle.onlineMirror = true;
    battle.onlineOppBattleId = e.id;
    const myNames = myUnits.map(u => u.name).join(', ');
    const msg = `⚔️ Противник атаковал ваши юниты на гексе (${e.hexKey})! Ваши: ${myNames}. ` +
        'Бой открыт в «⚔️ Текущие бои» — нажмите «➡️ Перейти в бой», расставьте отряды и ведите бой своими силами.';
    try { log(msg); } catch (err) {}
    if (!(opts && opts.quiet)) {
        try { alert(msg); } catch (err) { /* WebView без alert */ }
        const mi = document.getElementById('mapInfo');
        if (mi) { mi.innerHTML = msg; mi.style.color = '#e74c3c'; }
    }
    return battle;
}

// Слияние данных оппонента в мой бой. Возвращает true, если что-то изменилось.
// ⚡ v13.052: флаг «изменились мои данные (нужен ответный пуш)» — привязка боёв, принятый урон
let __onlineMergeMineChanged = false;
function onlineAcceptBattlePhase(battle, e, live, deferPhosphorusBurn) {
    const revision = Number(e.phaseRevision);
    const localRevision = Number(battle.phaseRevision || 0);
    // ⚡ v13.132 (п.5): после реконнекта оппонента его phaseRevision мог откатиться
    //    к сейву, и строгая проверка «revision > local» отклоняла бы передачу фазы
    //    навсегда (обе стороны ждут «фазу противника»). Принимаем передачу, если
    //    ревизия новее ИЛИ оппонент не отстаёт по счётчику завершённых фаз
    //    (его счётчик подтягивается слиянием снимков, см. onlineMergeOppBattle).
    //    Гварды localSide/nextSide ниже не дают ложных срабатываний от старых
    //    снимков: «чужая» фаза отклоняется.
    const revisionFresh = Number.isInteger(revision) && revision > localRevision;
    const remoteDone = Number(e.tacticalPhasesCompleted);
    const localDone = Math.max(0, Math.floor(Number(battle.tacticalPhasesCompleted || 0)));
    // ⚡ v13.143 (п.3): запасное условие «счётчик не меньше нашего» (>=) срабатывало
    //    на ПОВТОРНОМ снимке той же фазы — после перезагрузки страницы клиент
    //    заново принимал уже отыгранную фазу оппонента и ход менялся сам.
    //    Теперь счётчик должен быть строго больше, а одна и та же фаза
    //    (ревизия + счётчик) не принимается дважды.
    const counterFresh = Number.isFinite(remoteDone) && remoteDone > localDone;
    const phaseSignature = `${Number.isFinite(revision) ? revision : 'x'}:${Number.isFinite(remoteDone) ? remoteDone : 'x'}`;
    if (battle.lastAcceptedOppPhase === phaseSignature) return false;
    if (!revisionFresh && !counterFresh) return false;
    if (Number.isFinite(remoteDone) && remoteDone <= localDone) return false;
    // Absolute tactical turn never resets when an operational window resets.
    // An old window's larger phase counter is not a new end-of-phase event.
    if (e.turn != null && Number.isFinite(Number(e.turn)) && Number(e.turn) <= Number(battle.currentTurn || 1)) return false;
    const attackerIsPlayer = !battle.placement || battle.placement.attackerSide !== 'enemy';
    const localSide = battle.activeSide || (attackerIsPlayer ? 'player' : 'enemy');
    const nextSide = ((e.activeSide === 'attacker') === attackerIsPlayer) ? 'player' : 'enemy';
    // Only the opponent can end its phase; duplicate and delayed snapshots cannot transfer it.
    if (localSide !== 'enemy' || nextSide !== 'player' || !['attacker', 'defender'].includes(e.activeSide)) return false;
    // Оппонент завершил свою фазу: снимаем подавление только с его отрядов.
    // Подавление наших подразделений должно сохраниться на предстоящую фазу.
    if (typeof clearTacticalSuppressionForSide === 'function') clearTacticalSuppressionForSide('enemy', battle);
    // Ревизия только растёт: откат оппонента не должен откатывать нашу.
    battle.lastAcceptedOppPhase = phaseSignature;
    battle.phaseRevision = Math.max(revision, localRevision + 1);
    battle.activeSide = nextSide;
    battle.currentTurn = (battle.currentTurn || 1) + 1;
    const completedPhases = (typeof registerCompletedTacticalPhase === 'function')
        ? registerCompletedTacticalPhase(battle)
        : (battle.tacticalPhasesCompleted = Math.max(0, Number(battle.tacticalPhasesCompleted) || 0) + 1);
    if (battle.tacticalMap) battle.tacticalMap.tacticalPhasesCompleted = completedPhases;
    if (live && typeof appData !== 'undefined' && appData && appData.map) appData.map.tacticalPhasesCompleted = completedPhases;
    const phasesPerRound = (typeof tacticalPhasesPerRound === 'function')
        ? tacticalPhasesPerRound()
        : ((typeof registerCompletedTacticalPhase === 'function') ? 2 : 1);
    // Match offline cadence: advance the tactical clock only after a complete
    // round (both sides' phases), regardless of which side opened the battle.
    if (completedPhases > 0 && completedPhases % phasesPerRound === 0 && typeof advanceTacticalClock === 'function') {
        advanceTacticalClock(2, true);
    }
    if (live) {
        appData.map.activeSide = nextSide;
        currentTurn = battle.currentTurn;
        appData.currentTurn = currentTurn;
        // ⚡ v13.143 (п.3): в новой фазе «скрытный темп» выбирается заново
        try { if (typeof resetTacticalMovePaceForNewPhase === 'function') resetTacticalMovePaceForNewPhase(); } catch (err) {}
        // ⚡ v13.132 (п.7): горение от фосфорных гранат — 1 ед. урона ровно в следующем ходу.
        // При слиянии снапшота вызов переносится после входящего урона и событий горения.
        if (!deferPhosphorusBurn) try { if (typeof applyPhosphorusBurnDamage === 'function') applyPhosphorusBurnDamage(); } catch (err) {}
        if (typeof resetAP === 'function') { try { resetAP(); } catch (err) {} }
        (appData.squads || []).forEach(s => { s.actionsThisTurn = {}; s.movedThisTurn = false; });
        if (typeof syncNightModifier === 'function') syncNightModifier();
        if (typeof updateTacticalRoundUI === 'function') { try { updateTacticalRoundUI(battle); } catch (err) {} }
    } else {
        battle.actionPoints = (battle.playerSquads || []).map(s => ({ ap: getMaxAP(s), maxAp: getMaxAP(s) }));
        (battle.playerSquads || []).forEach(s => { s.actionsThisTurn = {}; s.movedThisTurn = false; });
        // ⚡ v13.132 (п.7): горение от фосфорных гранат (вне живого боя — по спискам боя)
        if (!deferPhosphorusBurn) try {
            if (typeof applyPhosphorusBurnDamage === 'function') {
                applyPhosphorusBurnDamage([battle.playerSquads, battle.enemySquads], battle.currentTurn);
            }
        } catch (err) {}
        if (battle.tacticalMap) battle.tacticalMap.activeSide = nextSide;
    }
    const phasesPerWindow = (typeof RPTX_PHASES_PER_WINDOW === 'function') ? RPTX_PHASES_PER_WINDOW() : 10;
    if (completedPhases >= phasesPerWindow && !battle.pausedForOrders &&
        typeof pauseCampaignTacticalBattlesForOrders === 'function') {
        pauseCampaignTacticalBattlesForOrders(battle);
        const barrier = appData.campaign && appData.campaign.tacticalOrdersBarrier;
        if (typeof onlinePublishTacticalBattlePause === 'function') onlinePublishTacticalBattlePause(barrier);
        if (typeof showTacticalOrdersPauseNotice === 'function') showTacticalOrdersPauseNotice();
        if (typeof saveData === 'function') saveData();
    }
    // ⚡ v13.129 (п.7): фаза противника завершена — уведомляем (если боёв несколько)
    try { if (typeof notifyEnemyPhaseComplete === 'function') notifyEnemyPhaseComplete(battle, 'online'); } catch (err) {}
    return true;
}
function onlineMergeOppBattle(battle, e) {
    let changed = false;
    // --- привязка боёв друг к другу (мой id ↔ id оппонента) ---
    //     счётчики урона (dmgOut/dmgIn) имеют смысл только внутри одной пары боёв
    const linked = (battle.onlineOppBattleId !== undefined && battle.onlineOppBattleId !== null && battle.onlineOppBattleId === e.id) ||
        (e.oppBattleId !== undefined && e.oppBattleId !== null && e.oppBattleId === battle.id);
    if (!linked) {
        if (e.status !== 'active') return false; // завершённый чужой (старый) бой на этом гексе — не наш
        if (battle.onlineOppBattleId !== undefined && battle.onlineOppBattleId !== null && battle.onlineOppBattleId !== e.id) {
            // оппонент завершил прежний бой и начал НОВЫЙ на этом же гексе —
            // перепривязываемся, счётчики урона начинаем заново
            battle.onlineDmgIn = {}; battle.onlineDmgOut = {}; battle.onlineOppHpSeen = {};
            battle.onlineCrewOut = {};
            battle.onlinePhosphorusBurnOut = [];
            battle.onlinePhosphorusBurnSeen = {};
            battle.onlinePhosphorusBurnSerial = 0;
            battle.onlineOppFinished = false;
            try { log(`🌐 Противник начал новый бой на гексе (${battle.hexKey}) — ваш бой продолжается вместе с ним.`); } catch (err) {}
        }
        battle.onlineOppBattleId = e.id;
        changed = true;
        __onlineMergeMineChanged = true;
    }
    // ⚡ v13.296 (п.8): переезд пункта боепитания оппонента — применяем его
    //    явные якоря к МОЕЙ локальной записи оппонента (для отрядов enemySquads
    //    и их маркеров), чтобы соперник видел, куда увезли обоз после приказа.
    try {
        const incomingMap = e && live ? ((typeof appData !== 'undefined' && appData.map) || null) : null;
        if (incomingMap && e.supplyAnchors && e.supplyAnchors.byUnit) {
            const applyAnchors = (mapLike, squads, field, side, byUnit, movedAt, targets) => {
                if (!mapLike || !Array.isArray(squads)) return false;
                let touched = false;
                const origins = mapLike[supplyPointOriginStateKey(side)] || (mapLike[supplyPointOriginStateKey(side)] = {});
                const byUnitKey = supplyPointOriginKeyForSide(side);
                const localByUnit = mapLike[byUnitKey] || (mapLike[byUnitKey] = {});
                const fallbackKey = side === 'enemy' ? 'supplyFallbackOriginsEnemy' : 'supplyFallbackOriginsPlayer';
                const fallback = mapLike[fallbackKey] || (mapLike[fallbackKey] = {});
                Object.entries(byUnit).forEach(([unit, key]) => {
                    if (!unit || !key || !mapLike.grid || !mapLike.grid[key]) return;
                    if (localByUnit[unit] !== key) { localByUnit[unit] = key; touched = true; }
                    const hqIdx = squads.findIndex(s => isPlatoonHQBattleSquad(s) && String(s.opUnitName || '').trim() === unit);
                    if (hqIdx >= 0 && origins[hqIdx] !== key) { origins[hqIdx] = key; touched = true; }
                    if (hqIdx < 0 && fallback[unit] !== key) { fallback[unit] = key; touched = true; }
                    // marker согласованность: по умолчанию синк пересчитает из якорей.
                });
                if (movedAt && typeof movedAt === 'object') {
                    if (!mapLike.supplyMovedAt || typeof mapLike.supplyMovedAt !== 'object') mapLike.supplyMovedAt = {};
                    Object.entries(movedAt).forEach(([u, v]) => {
                        const mk = side + ':' + u;
                        if (Number.isFinite(Number(v)) && mapLike.supplyMovedAt[mk] !== Number(v)) { mapLike.supplyMovedAt[mk] = Number(v); touched = true; }
                    });
                }
                // ⚡ v13.309 (п.7): цели обозов оппонента — только для взводов из
                //    снимка; отсутствие цели означает «обоз прибыл/свободен».
                {
                    if (!mapLike.supplyTrainTargets || typeof mapLike.supplyTrainTargets !== 'object') mapLike.supplyTrainTargets = {};
                    Object.keys(byUnit || {}).forEach(unit => {
                        const mk = side + ':' + unit;
                        const v = (targets && typeof targets === 'object') ? targets[unit] : null;
                        if (v && mapLike.grid && mapLike.grid[v]) {
                            if (mapLike.supplyTrainTargets[mk] !== v) { mapLike.supplyTrainTargets[mk] = v; touched = true; }
                        } else if (mk in mapLike.supplyTrainTargets) { delete mapLike.supplyTrainTargets[mk]; touched = true; }
                    });
                }
                if (touched && typeof syncSupplyPointsOnGrid === 'function') {
                    try { syncSupplyPointsOnGrid(mapLike, squads, field, side); } catch (err) {}
                }
                return touched;
            };
            const enemySquadsNow = onlineBattleEnemySquads(battle);
            const moved1 = applyAnchors(incomingMap, enemySquadsNow, 'enemySquads', 'enemy', e.supplyAnchors.byUnit, e.supplyAnchors.movedAt, e.supplyAnchors.targets);
            if (moved1) {
                const rec = (typeof getCurrentBattleRecord === 'function') ? getCurrentBattleRecord() : null;
                if (rec && rec !== battle && typeof syncBattleRecordSupplyPoints === 'function') {
                    try { syncBattleRecordSupplyPoints(rec); } catch (err) {}
                }
                changed = true;
            }
        }
    } catch (err) { /* снимок без якорей — мягкий пропуск */ }
    const live = onlineBattleIsLive(battle);
    // Запоминаем локальный ход ДО приёма фазы оппонента. dueTurn события
    // переводится относительно этого момента: если фаза уже перешла, горение
    // сработает в новом ходу, иначе — в следующем.
    const localTurnBeforePhase = Math.max(1,
        Number(live && typeof currentTurn !== 'undefined' ? currentTurn : battle.currentTurn) || 1);
    const enemies = onlineBattleEnemySquads(battle);
    const grid = onlineBattleGrid(battle);
    const tacticalMap = live ? ((typeof appData !== 'undefined' && appData.map) || null) : (battle.tacticalMap || null);
    if (tacticalMap && Array.isArray(e.tacticalTerrainChanges) &&
        onlineMergeTacticalTerrainChanges(tacticalMap, e.tacticalTerrainChanges)) changed = true;
    if (tacticalMap && typeof onlineApplyTacticalVisualEvents === 'function') {
        try {
            if (onlineApplyTacticalVisualEvents(battle, e, tacticalMap, live)) changed = true;
        } catch (err) { console.warn('online tactical visual events:', err && err.message); }
    }
    if (tacticalMap && Array.isArray(e.smokeClouds) && typeof tacticalMergeSmokeClouds === 'function') {
        if (tacticalMergeSmokeClouds(tacticalMap, e.smokeClouds, e.turn)) changed = true;
    }
    // A flare is a shared tactical event: translate the sender's turn to the
    // receiver's local turn and apply it once (repeated cloud snapshots must
    // not keep extending the illumination).
    if (tacticalMap && e.illuminationFlare && e.illuminationFlare.id) {
        const seen = Array.isArray(tacticalMap.onlineFlareEventsSeen) ? tacticalMap.onlineFlareEventsSeen : (tacticalMap.onlineFlareEventsSeen = []);
        const flareId = String(e.illuminationFlare.id);
        if (!seen.includes(flareId)) {
            const localTurn = live ? ((typeof currentTurn !== 'undefined' && Number(currentTurn)) || Number(battle.currentTurn) || 1) : (Number(battle.currentTurn) || 1);
            tacticalMap.onlineFlareEventsSeen = [...seen, flareId].slice(-30);
            tacticalMap.illuminationFlare = { id: flareId, turn: localTurn, expiresTurn: localTurn + 1, owner: 'enemy', ownerRole: e.illuminationFlare.ownerRole || null };
            if (live && typeof appData !== 'undefined') {
                appData.flareEventId = flareId;
                appData.flareActive = true;
                appData.flareTurn = localTurn;
                appData.flareExpiresTurn = localTurn + 1;
            }
            try { log('🚀 Противник запустил осветительную ракету: обоим игрокам доступна дневная видимость на этот тактический ход.'); } catch (err) {}
            changed = true;
        }
    }
    if (tacticalMap && Array.isArray(e.noiseMarkers)) {
        const nextMarkers = e.noiseMarkers.filter(marker => marker && Number.isFinite(Number(marker.col)) && Number.isFinite(Number(marker.row)))
            .map(marker => ({ col: Number(marker.col), row: Number(marker.row), label: 'Шум', turn: Number(marker.turn) || Number(e.turn) || 1, expiresTurn: Number(marker.expiresTurn) || Number(e.turn) || 1 }));
        if (JSON.stringify(tacticalMap.remoteTacticalNoiseMarkers || []) !== JSON.stringify(nextMarkers)) {
            tacticalMap.remoteTacticalNoiseMarkers = nextMarkers;
            changed = true;
        }
    }
    const fireFieldMySquads = onlineBattleMySquads(battle);
    if (tacticalMap && Array.isArray(e.fireFields) && typeof tacticalMergeFireFields === 'function') {
        if (tacticalMergeFireFields(tacticalMap, e.fireFields, e.turn)) changed = true;
    }
    if (tacticalMap && Array.isArray(e.fireFieldEvents) && typeof tacticalApplyOnlineFireFieldEvents === 'function') {
        if (tacticalApplyOnlineFireFieldEvents(tacticalMap, e.fireFieldEvents, fireFieldMySquads)) {
            changed = true;
            __onlineMergeMineChanged = true;
        }
    }
    if (!battle.onlineOppHpSeen) battle.onlineOppHpSeen = {};
    if (!battle.onlineDmgOut) battle.onlineDmgOut = {};
    if (!battle.onlineDmgIn) battle.onlineDmgIn = {};
    // сначала учтём урон, который я уже нанёс локально (чтобы не потерять его при слиянии hp)
    onlineAccumulateDmgOut(battle);

    // --- ⚡ v13.055 (R39#3): фаза размещения ---
    //     кто атакует / сторона входа — от того, кто начал бой (зеркало берёт из облака);
    //     готовность оппонента (placed); позиции его отрядов видны только когда готовы ОБА
    // Attacker/entry metadata is resolved once through the shared authority,
    // never repeatedly inverted from a mirror's relative 'me'/'opp' label.
    const oppPlaced = (e.placed === undefined || e.placed === null) ? true : !!e.placed;
    const myPl = battle.placement || null;
    if (myPl) {
        if (!!myPl.enemyReady !== oppPlaced) {
            myPl.enemyReady = oppPlaced;
            changed = true;
            if (oppPlaced && myPl.phase !== 'done') { try { log(`📍 Противник завершил размещение на гексе (${battle.hexKey}).`); } catch (err) {} }
        }
        if (myPl.phase !== 'done' && myPl.playerReady && myPl.enemyReady) {
            myPl.phase = 'done';
            changed = true;
            try { if (typeof placementAnnounceDone === 'function') placementAnnounceDone(battle); } catch (err) {}
        }
    }
    const oppPositionsVisible = !myPl || myPl.phase === 'done' || (!!myPl.playerReady && oppPlaced);

    const acceptedPlayerPhase = onlineAcceptBattlePhase(battle, e, live, true);
    if (acceptedPlayerPhase) changed = true;
    const oppRev = Number(e.phaseRevision);
    const curRev = Number(battle.phaseRevision || 0);
    if ((acceptedPlayerPhase || (e.turn != null && Number(e.turn) > Number(battle.currentTurn || 1))) &&
        Number.isFinite(Number(e.tacticalPhasesCompleted)) &&
        (!Number.isFinite(oppRev) || oppRev >= curRev) &&
        !(e.pausedForOrders && !battle.pausedForOrders && curRev >= 10 && Number(battle.tacticalPhasesCompleted) === 0)) {
        const phases = Math.max(0, Math.floor(Number(e.tacticalPhasesCompleted)));
        const curPhases = Math.max(0, Math.floor(Number(battle.tacticalPhasesCompleted || 0)));
        const revisionAhead = Number.isFinite(oppRev) && oppRev > curRev;
        // ⚡ v13.132 (п.5): после сброса счётчика (новый оперативный ход, см.
        //    resumePausedCampaignBattlesAfterOrders) устаревший «високий» счётчик
        //    оппонента с не-новой ревизией не должен воскрешать свой прогресс —
        //    иначе пауза 5/5 зацикливается и оперативные ходы убегают.
        const staleHighAfterReset = !revisionAhead && curPhases === 0 && phases > 1;
        const nextPhases = revisionAhead ? phases : (staleHighAfterReset ? curPhases : Math.max(curPhases, phases));
        if (battle.tacticalPhasesCompleted !== nextPhases) {
            battle.tacticalPhasesCompleted = nextPhases;
            if (battle.tacticalMap) battle.tacticalMap.tacticalPhasesCompleted = nextPhases;
            if (live && appData.map) appData.map.tacticalPhasesCompleted = nextPhases;
            changed = true;
        }
    }
    if (typeof e.pausedForOrders === 'boolean') {
        if (e.pausedForOrders) {
            if (!battle.pausedForOrders || battle.pausedCampaignTime !== e.pausedCampaignTime ||
                battle.pausedAtOperationalTurn !== e.pausedAtOperationalTurn) changed = true;
            battle.pausedForOrders = true;
            battle.pausedAtOperationalTurn = Number(e.pausedAtOperationalTurn);
            battle.pausedCampaignTime = Number(e.pausedCampaignTime);
            battle.pausedCampaignTurn = Number(e.pausedCampaignTurn);
            battle.pauseSourceBattleId = e.pauseSourceBattleId || null;
            if (battle.tacticalMap) battle.tacticalMap.pausedForOrders = true;
            if (typeof pauseCampaignTacticalBattlesForOrders === 'function') {
                pauseCampaignTacticalBattlesForOrders(battle, e);
                if (typeof showTacticalOrdersPauseNotice === 'function') showTacticalOrdersPauseNotice();
            }
        } else if (battle.pausedForOrders) {
            const matchTurn = (typeof ONLINE !== 'undefined' && ONLINE.match) ? Number(ONLINE.match.turn) : NaN;
            if (Number.isFinite(matchTurn) && matchTurn > Number(battle.pausedAtOperationalTurn || 0)) {
                battle.pausedForOrders = false;
                delete battle.pausedAtOperationalTurn;
                delete battle.pausedCampaignTime;
                delete battle.pausedCampaignTurn;
                delete battle.pauseSourceBattleId;
                if (battle.tacticalMap) battle.tacticalMap.pausedForOrders = false;
                changed = true;
            }
        }
    }

    const theirDmgIn = e.dmgIn || {};
    (Array.isArray(e.squads) ? e.squads : []).forEach(cs => {
        if (!cs || !cs.name) return;
        let idx = enemies.findIndex(s => s && s.name === cs.name);
        if (idx < 0) {
            enemies.push({
                name: cs.name, opUnitName: cs.opUnitName || null, faction: cs.faction || null, icon: cs.icon || null, vehicleIcon: cs.icon || null,
                appliedCards: Array.isArray(cs.appliedCards) ? cs.appliedCards.slice() : [],
                effects: cs.effects && typeof cs.effects === 'object' ? JSON.parse(JSON.stringify(cs.effects)) : {},
                isVehicle: !!cs.isVehicle, armor: cs.armor || null, isRetreated: !!cs.isRetreated,
                isImmobilized: !!cs.isImmobilized, modules: cs.modules ? JSON.parse(JSON.stringify(cs.modules)) : null, facing: cs.facing || null, destroyed: !!cs.destroyed,
                status: cs.status || null, retreatReason: cs.retreatReason || null, retreatTurn: cs.retreatTurn || null,
                currentMorale: (cs.currentMorale !== null && cs.currentMorale !== undefined) ? cs.currentMorale : 5,
                baseMorale: Number.isFinite(Number(cs.baseMorale)) ? Number(cs.baseMorale) : 5,
                tacticalMoraleMax: Number.isFinite(Number(cs.tacticalMoraleMax)) ? Number(cs.tacticalMoraleMax) : undefined,
                tacticalMoraleLegacyScale: Number.isFinite(Number(cs.tacticalMoraleLegacyScale)) ? Number(cs.tacticalMoraleLegacyScale) : undefined,
                tacticalMoraleScaleVersion: Number.isFinite(Number(cs.tacticalMoraleScaleVersion)) ? Number(cs.tacticalMoraleScaleVersion) : undefined,
                tacticalOriginalRosterSize: Number.isFinite(Number(cs.tacticalOriginalRosterSize)) ? Number(cs.tacticalOriginalRosterSize) : undefined,
                embarkedSquadIndex: null,
                fighters: (cs.fighters || []).map(f => ({ name: f.name || 'Боец', weapon: f.weapon || 'Винтовка', isCommander: !!f.isCommander, isMedic: !!f.isMedic, hp: f.hp, maxHp: f.maxHp }))
            });
            idx = enemies.length - 1;
            changed = true;
        }
        const s = enemies[idx];
        const seen = battle.onlineOppHpSeen[s.name] || (battle.onlineOppHpSeen[s.name] = []);
        const mineOut = battle.onlineDmgOut[s.name] || [];
        const ackIn = theirDmgIn[s.name] || [];
        if (!Array.isArray(s.fighters)) s.fighters = [];
        (cs.fighters || []).forEach((cf, i) => {
            if (!s.fighters[i]) { s.fighters[i] = { name: cf.name || 'Боец', weapon: cf.weapon || 'Винтовка', isCommander: !!cf.isCommander, isMedic: !!cf.isMedic, hp: cf.hp, maxHp: cf.maxHp }; changed = true; }
            const f = s.fighters[i];
            if (cf.maxHp !== undefined && f.maxHp !== cf.maxHp) f.maxHp = cf.maxHp;
            if (cf.weapon && f.weapon !== cf.weapon) f.weapon = cf.weapon;
            if (!!f.isCommander !== !!cf.isCommander) f.isCommander = !!cf.isCommander;
            if (cf.isMedic !== undefined && !!f.isMedic !== !!cf.isMedic) { f.isMedic = !!cf.isMedic; changed = true; }
            // мой урон, который оппонент ещё не применил, вычитаем из его hp
            const pending = Math.max(0, (mineOut[i] || 0) - (ackIn[i] || 0));
            const expected = Math.max(0, (typeof cf.hp === 'number' ? cf.hp : 0) - pending);
            if (f.hp !== expected) { f.hp = expected; changed = true; }
            seen[i] = f.hp;
        });
        ['hidden', 'camouflaged', 'isDestroyed', 'isSurrendered', 'isRetreated', 'isRouting', 'dismounted', 'suppressed', 'isImmobilized', 'destroyed'].forEach(k => {
            const v = !!cs[k];
            if (!!s[k] !== v) { s[k] = v; changed = true; }
        });
        if (cs.facing && s.facing !== cs.facing) { s.facing = cs.facing; changed = true; }
        // ⚡ v13.231: движение и манёвр машины соперника (меткость моих орудий по ней).
        if (s.armor || s.isVehicle) {
            const phases = cs.tacticalStationaryPhases === null || cs.tacticalStationaryPhases === undefined ? null : Number(cs.tacticalStationaryPhases);
            if (Number.isFinite(phases) && s.tacticalStationaryPhases !== phases) { s.tacticalStationaryPhases = phases; changed = true; }
            ['tacticalManeuveringThisPhase', 'movedThisTurn'].forEach(k => {
                if (cs[k] === undefined) return;
                const v = !!cs[k];
                if (!!s[k] !== v) { s[k] = v; changed = true; }
            });
        }
        if (cs.modules && typeof cs.modules === 'object') {
            if (JSON.stringify(s.modules || {}) !== JSON.stringify(cs.modules)) {
                s.modules = JSON.parse(JSON.stringify(cs.modules));
                changed = true;
            }
            // башня/ходовая уничтожены => также isImmobilized/isDestroyed липкие
            if (cs.modules.turret && cs.modules.turret.status === 'destroyed' && s.modules.turret.status !== 'destroyed') { s.modules.turret.status = 'destroyed'; changed = true; }
            if (cs.modules.suspension && cs.modules.suspension.status === 'destroyed' && s.modules.suspension.status !== 'destroyed') { s.modules.suspension.status = 'destroyed'; changed = true; }
        }
        if (cs.suppressed && cs.suppressedTurn !== null && cs.suppressedTurn !== undefined && Number.isFinite(Number(cs.suppressedTurn))) s.suppressedTurn = Number(cs.suppressedTurn);
        else if (!cs.suppressed) { delete s.suppressedTurn; delete s.suppressedBySide; }
        ['status', 'retreatReason', 'retreatTurn'].forEach(k => {
            const v = cs[k] === undefined ? null : cs[k];
            if ((s[k] || null) !== v) { if (v === null) delete s[k]; else s[k] = v; changed = true; }
        });
        if (cs.opUnitName !== undefined && s.opUnitName !== cs.opUnitName) { s.opUnitName = cs.opUnitName || null; changed = true; }
        if (Array.isArray(cs.appliedCards)) {
            const cards = cs.appliedCards.slice();
            if (JSON.stringify(s.appliedCards || []) !== JSON.stringify(cards)) { s.appliedCards = cards; changed = true; }
        }
        if (cs.effects && typeof cs.effects === 'object' && JSON.stringify(s.effects || {}) !== JSON.stringify(cs.effects)) {
            s.effects = JSON.parse(JSON.stringify(cs.effects)); changed = true;
        }
        ['baseMorale', 'tacticalMoraleMax', 'tacticalMoraleLegacyScale', 'tacticalMoraleScaleVersion', 'tacticalOriginalRosterSize'].forEach(k => {
            if (cs[k] !== undefined && cs[k] !== null && Number.isFinite(Number(cs[k])) && Number(s[k]) !== Number(cs[k])) {
                s[k] = Number(cs[k]); changed = true;
            }
        });
        ['maraudingInactivityStartedTurn', 'maraudingInactivityThroughTurn'].forEach(k => {
            if (cs[k] !== undefined && cs[k] !== null && Number.isFinite(Number(cs[k])) && Number(s[k]) !== Number(cs[k])) {
                s[k] = Number(cs[k]); changed = true;
            } else if (cs[k] === null && s[k] !== undefined) { delete s[k]; changed = true; }
        });
        if (cs.meleeOpponentName) s.meleeOpponentName = cs.meleeOpponentName;
        else if (s.meleeOpponentName && (battle.phaseRevision || 0) <= (e.phaseRevision || 0)) delete s.meleeOpponentName;
        if (s.isRetreated && typeof tacticalClearMeleeEngagement === 'function') tacticalClearMeleeEngagement(s);
        if (cs.camouflaged) s.detected = false;
        else if (cs.detected || cs.firedThisTurn) s.detected = true;
        if (cs.currentMorale !== null && cs.currentMorale !== undefined) {
            const pendingMorale = Math.max(0, (battle.onlineMoraleOut && battle.onlineMoraleOut[s.name] || 0) - (e.moraleIn && e.moraleIn[s.name] || 0));
            const pendingMoraleDelta = typeof tacticalMoraleDeltaPercent === 'function'
                ? tacticalMoraleDeltaPercent(s, pendingMorale)
                : pendingMorale * 100 / Math.max(1, Number(s.tacticalMoraleLegacyScale) || Number(s.tacticalMoraleMax) || Number(s.baseMorale) || 1);
            const value = Math.max(0, cs.currentMorale - pendingMoraleDelta);
            if (s.currentMorale !== value) { s.currentMorale = value; changed = true; }
        }
        // позиция на карте боя (⚡ v13.055: до готовности обоих расстановка оппонента скрыта)
        if (!oppPositionsVisible) return;
        const curPos = Object.keys(grid).find(k => grid[k] && Array.isArray(grid[k].enemySquadIds) && grid[k].enemySquadIds.includes(idx)) || null;
        const destroyed = !!(cs.isDestroyed || cs.status === 'destroyed');
        const neutralized = destroyed || !!(cs.isSurrendered || cs.status === 'surrendered') || !!(cs.isRetreated || cs.status === 'retreated');
        const newPos = neutralized ? null : (cs.pos || null);
        if (curPos !== newPos) {
            // Анимируем только живой онлайн-бой на открытой карте. Позиции и
            // игровое состояние всё равно обновляются синхронно ниже; FX — лишь
            // локальное представление подтверждённого перемещения соперника.
            // ⚡ v13.296 (п.2): анимируем перемещение любого видимого отряда
            //    противника (был одиночный гейт «целевой гекс пуст, кроме него» —
            //    из-за него отряды, пришедшие в занятый гекс или группой, просто
            //    телепортировались). Невидимые игроку отряды не анимируем.
            if (live && curPos && newPos && !s.hidden && s.detected &&
                typeof tacticalStartRemoteMoveAnimation === 'function') {
                try { tacticalStartRemoteMoveAnimation('enemy', idx, curPos, newPos); } catch (err) {}
            }
            if (curPos && grid[curPos]) {
                if (typeof tacticalMarkTacticalHexOccupied === 'function') tacticalMarkTacticalHexOccupied(curPos, 'enemy', tacticalMap);
                if (destroyed) {
                    const cell = grid[curPos];
                    if (!cell.tacticalDestroyedUnitSides || typeof cell.tacticalDestroyedUnitSides !== 'object') cell.tacticalDestroyedUnitSides = {};
                    cell.tacticalDestroyedUnitSides.enemy = true;
                    if (typeof isArmoredTacticalSquad === 'function' && isArmoredTacticalSquad(s)) {
                        if (!cell.tacticalDestroyedArmorSides || typeof cell.tacticalDestroyedArmorSides !== 'object') cell.tacticalDestroyedArmorSides = {};
                        cell.tacticalDestroyedArmorSides.enemy = true;
                    }
                }
                grid[curPos].enemySquadIds = grid[curPos].enemySquadIds.filter(x => x !== idx);
            }
            if (newPos) {
                if (!grid[newPos]) grid[newPos] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [], rotation: 0, variant: 0, level: 0 };
                if (!Array.isArray(grid[newPos].enemySquadIds)) grid[newPos].enemySquadIds = [];
                if (!grid[newPos].enemySquadIds.includes(idx)) grid[newPos].enemySquadIds.push(idx);
                if (typeof tacticalMarkTacticalHexOccupied === 'function') tacticalMarkTacticalHexOccupied(newPos, 'enemy', tacticalMap);
            }
            changed = true;
        }
        if (curPos && newPos && curPos !== newPos && typeof tacticalCheckMaraudingOnEntry === 'function') {
            try { if (tacticalCheckMaraudingOnEntry(s, newPos, 'enemy')) changed = true; }
            catch (err) { console.warn('online marauding trigger:', err); }
        }
        if (curPos && newPos && curPos !== newPos && typeof tacticalMaybeTriggerFireField === 'function') {
            try {
                if (tacticalMaybeTriggerFireField(s, 'enemy', curPos, newPos, tacticalMap, battle)) changed = true;
            } catch (err) { console.warn('online fire field trigger:', err); }
        }
    });

    // --- урон МОИМ отрядам от оппонента (дельты) ---
    const mySquads = onlineBattleMySquads(battle);
    const theirOut = e.dmgOut || {};
    // ⚡ v13.054 (R39#4): подавление моих отрядов огнём оппонента (supOut: имя → метка)
    if (onlineApplyPanzerblindeEvents(battle, e.panzerOut, mySquads)) changed = true;
    const theirSup = e.supOut || {};
    if (!battle.onlineSupSeen) battle.onlineSupSeen = {};
    Object.keys(theirSup).forEach(name => {
        const ts = theirSup[name];
        if (typeof ts !== 'number' || battle.onlineSupSeen[name] === ts) return;
        battle.onlineSupSeen[name] = ts;
        const s = mySquads.find(x => x && x.name === name);
        if (!s || /ДОТ/i.test(String(s.name || '')) || (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(s))) return;
        if (!s.suppressed) {
            if (typeof markTacticalSuppressed === 'function') markTacticalSuppressed(s, 'enemy');
            else {
                s.suppressed = true;
                s.suppressedTurn = Number.isFinite(Number(e.turn)) ? Number(e.turn) : ((typeof currentTurn === 'number') ? currentTurn : 1);
                s.suppressedBySide = 'enemy';
            }
            changed = true;
        }
        try { log(`💫 Отряд «${name}» подавлен огнём противника (действие с карты боя). В своей фазе он не сможет перемещаться и будет стрелять со штрафом −2.`); } catch (err) {}
    });
    if (onlineApplyCrewOut(mySquads, e.crewOut)) { changed = true; __onlineMergeMineChanged = true; }
    battle.onlineMoraleIn = battle.onlineMoraleIn || {};
    Object.entries(e.moraleOut || {}).forEach(([name, total]) => {
        const squad = mySquads.find(s => s && s.name === name);
        const delta = Number(total) - (battle.onlineMoraleIn[name] || 0);
        if (!squad || !Number.isFinite(delta) || delta <= 0) return;
        if (typeof tacticalChangeMorale === 'function') tacticalChangeMorale(squad, -delta);
        else {
            const legacyScale = Math.max(1, Number(squad.tacticalMoraleLegacyScale) || Number(squad.tacticalMoraleMax) || Number(squad.baseMorale) || 1);
            const current = Number(squad.currentMorale ?? squad.baseMorale ?? 5) || 0;
            squad.currentMorale = Math.max(0, current - delta * 100 / legacyScale);
        }
        battle.onlineMoraleIn[name] = Number(total);
        if (typeof tacticalMaybeAutoRetreat === 'function') tacticalMaybeAutoRetreat(squad, 'player', mySquads.indexOf(squad));
        if (live && typeof currentSquad !== 'undefined' && currentSquad === squad) morale = squad.currentMorale;
        changed = true; __onlineMergeMineChanged = true;
    });
    const hurt = [];
    let lossesChanged = false;
    Object.keys(theirOut).forEach(name => {
        const s = mySquads.find(x => x && x.name === name);
        if (!s || !Array.isArray(s.fighters)) return;
        const applied = battle.onlineDmgIn[name] || (battle.onlineDmgIn[name] = []);
        (theirOut[name] || []).forEach((total, i) => {
            const delta = (total || 0) - (applied[i] || 0);
            if (delta <= 0 || !s.fighters[i]) return;
            const f = s.fighters[i];
            const before = (typeof f.hp === 'number') ? f.hp : 0;
            f.hp = Math.max(0, before - delta);
            applied[i] = (applied[i] || 0) + delta;
            if (before > 0 && f.hp <= 0) {
                if (typeof tacticalRecordIncomingCasualty === 'function') tacticalRecordIncomingCasualty(s);
                if (typeof tacticalApplyFighterMoraleLoss === 'function') tacticalApplyFighterMoraleLoss(s, f, 'player');
                else {
                    const legacyScale = Math.max(1, Number(s.tacticalMoraleLegacyScale) || Number(s.tacticalMoraleMax) || Number(s.baseMorale) || 1);
                    const morale = (s.currentMorale !== undefined && s.currentMorale !== null) ? Number(s.currentMorale) : Number(s.baseMorale || 5);
                    s.currentMorale = Math.max(0, (Number.isFinite(morale) ? morale : 5) - (f.isCommander ? 2 : 1) * 100 / legacyScale);
                }
            }
            if (f.hp !== before) {
                lossesChanged = true;
                hurt.push(`${f.name || 'боец'} (${s.name}) ${before}→${f.hp}${f.hp <= 0 ? ' 💀' : ''}`);
            }
            changed = true;
            __onlineMergeMineChanged = true;
        });
        if (live && typeof currentSquad !== 'undefined' && currentSquad === s) morale = s.currentMorale;
        const wipedOut = (s.fighters || []).length > 0 && (s.fighters || []).every(f => !f || f.hp <= 0);
        if (wipedOut && !s.isDestroyed) {
            s.isDestroyed = true;
            lossesChanged = true;
            changed = true;
            try { log(`💀 Ваш отряд «${s.name}» уничтожен огнём противника.`); } catch (err) {}
        } else if (!wipedOut && !s.isRetreated && typeof tacticalMaybeAutoRetreat === 'function' &&
                   tacticalMaybeAutoRetreat(s, 'player', mySquads.indexOf(s))) {
            lossesChanged = true;
            changed = true;
            __onlineMergeMineChanged = true;
            try { log(`🏳️ Ваш отряд «${s.name}» автоматически отступает из-за критически низкого боевого духа.`); } catch (err) {}
        }
    });
    // Горение приходит отдельными событиями, а не как hp-дельта: владельцу
    // цели нужно назначить его собственному бойцу до обработки следующей фазы.
    const burnEventsChanged = onlineApplyPhosphorusBurnEvents(battle, e.phosphorusBurnOut, mySquads, localTurnBeforePhase);
    if (burnEventsChanged) {
        changed = true;
        __onlineMergeMineChanged = true;
    }
    // При передаче фазы обрабатываем горение после входящего урона и событий.
    // Новое событие, пришедшее уже после этой фазы, также проверяем сразу:
    // его absolute dueTurn может быть равен текущему локальному ходу.
    if (acceptedPlayerPhase || burnEventsChanged) {
        try {
            if (typeof applyPhosphorusBurnDamage === 'function') {
                if (live) applyPhosphorusBurnDamage();
                else applyPhosphorusBurnDamage([battle.playerSquads, battle.enemySquads], battle.currentTurn);
            }
        } catch (err) { console.warn('online phosphorus burn:', err); }
    }
    // В онлайн-бою своя фаза начинается после завершения фазы противника.
    // Локальный nextTurn не вызывается на этом клиенте, поэтому фазовое
    // лечение санитаром нужно выполнить здесь же — после входящего урона,
    // как в офлайн-переходе к своей фазе. Повторный снапшот не даёт второго
    // лечения, потому что acceptedPlayerPhase принимается только один раз.
    if (acceptedPlayerPhase && battle.activeSide === 'player') {
        // Начало своей фазы: флаг «вылечен в этот ход» сбрасывается до
        // лечения, как в offline nextTurn. Повторный снапшот сюда не попадает.
        (mySquads || []).forEach(squad => (squad.fighters || []).forEach(fighter => {
            if (fighter) fighter.healedThisTurn = false;
        }));
    }
    if (acceptedPlayerPhase && battle.activeSide === 'player' && typeof tacticalMedicHealPhase === 'function') {
        try {
            const healed = tacticalMedicHealPhase(mySquads, { spawnFx: live });
            if (Number(healed) > 0) {
                changed = true;
                __onlineMergeMineChanged = true;
            }
        } catch (err) { console.warn('online medic phase heal:', err && err.message); }
    }
    if (acceptedPlayerPhase && battle.activeSide === 'player' && typeof tacticalBeginPlayerTurn === 'function') {
        tacticalBeginPlayerTurn(mySquads);
    }
    if (hurt.length > 0) {
        const msg = `💥 Бой на гексе (${battle.hexKey}): противник нанёс урон — ` + hurt.join(', ');
        try { log(msg); } catch (err) {}
        const mi = document.getElementById('mapInfo');
        if (mi && !live) { mi.innerHTML = msg; mi.style.color = '#e74c3c'; }
    }
    if (live && tacticalMap && typeof tacticalApplySmokeConcealment === 'function' && tacticalApplySmokeConcealment(tacticalMap)) {
        changed = true;
    }

    // --- служебное ---
    if (battle.onlineOppTurn !== e.turn) { battle.onlineOppTurn = e.turn; changed = true; }
    // A heartbeat is not a gameplay change: avoid cloning/saving/redrawing the
    // entire live battle every ten seconds when only updatedAt has changed.
    if (e.updatedAt) battle.onlineOppUpdatedAt = e.updatedAt;
    if (e.status === 'finished' && !battle.onlineOppFinished) {
        battle.onlineOppFinished = true;
        changed = true;
        const msg = `🏁 Противник завершил бой на гексе (${battle.hexKey}). Нажмите «✅ Завершить бой» — результат по текущему состоянию (уничтожен/отступил).`;
        try { log(msg); } catch (err) {}
        try { alert(msg); } catch (err) {}
        try { if (typeof updateTacticalTurnUI === 'function') updateTacticalTurnUI(); } catch (err) {}
    }
    if (changed && live) {
        // Сохраняем входящий урон в запись боя немедленно, а не только при выходе.
        battle.playerSquads = mySquads.map(s => JSON.parse(JSON.stringify(s)));
        battle.tacticalMap = JSON.parse(JSON.stringify(appData.map));
        battle.enemySquads = (appData.map.enemySquads || []).map(s => JSON.parse(JSON.stringify(s)));
        if (lossesChanged && typeof syncBattleLossesToCampaign === 'function') {
            try { syncBattleLossesToCampaign(battle.id); } catch (err) {}
        }
    }
    // Потери в оперативные юниты: незакрытый бой обновляем сразу; открытый — выше,
    // чтобы уничтожение было видно и на тактической карте текущего хода.
    if (changed && !live) {
        onlineSyncBattleEnemyCopy(battle);
        if (typeof syncBattleLossesToCampaign === 'function') { try { syncBattleLossesToCampaign(battle.id); } catch (err) {} }
    }
    return changed;
}

// Строка статуса общего боя в «⚔️ Текущие бои»
function onlineBattleStatusHtml(battle) {
    if (!battle || typeof appData === 'undefined' || !appData.campaign || !appData.campaign.online) return '';
    const who = battle.onlineMirror ? 'бой начал противник' : 'бой начали вы';
    let s = `<div style="color:#f1c40f; font-size:0.8em; margin-bottom:4px;">🌐 Общий бой — ${who}`;
    if (battle.onlineOppTurn) s += ` · ход противника ${battle.onlineOppTurn}`;
    if (battle.onlineOppUpdatedAt) {
        const d = new Date(battle.onlineOppUpdatedAt);
        s += ` · обновлено ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    if (battle.onlineOppFinished) s += ' · <b style="color:#e67e22;">противник завершил бой</b>';
    // ⚡ v13.055 (R39#3): фаза размещения
    if (battle.placement && battle.placement.phase !== 'done') {
        s += ' · 📍 размещение: вы ' + (battle.placement.playerReady ? '✅' : '⏳') + ', противник ' + (battle.placement.enemyReady ? '✅' : '⏳');
    }
    s += '</div>';
    return s;
}
