// ⚡ BUILD-МАРКЕР: v13.319
/* Single-player campaign AI. This script intentionally does nothing in online games. */
function isOfflineCampaignAIEnabled() {
    const campaign = (typeof appData !== 'undefined' && appData) ? appData.campaign : null;
    return !!(campaign && campaign.active && !campaign.online && Array.isArray(campaign.enemyOpUnits));
}

function operationalAIEnemyFaction() {
    const campaign = appData && appData.campaign;
    if (!campaign) return null;
    return campaign.playerFaction === 'BeVe' ? 'A.I.R.F.' : 'BeVe';
}

// Pick once per campaign and persist the result so a reload never rerolls the
// opponent's operational doctrine. Profiles are data-only at this stage; later
// action planners consume their routes, roles, and behavior constraints.
function operationalAIGroupEnemyArmor() {
    if (!isOfflineCampaignAIEnabled()) return 0;
    const campaign = appData.campaign;
    if (campaign.enemyAIGroupsInitialized || typeof createEnemyVehicleGroup !== 'function') return 0;
    const vehicles = typeof getAvailableEnemyVehicles === 'function' ? getAvailableEnemyVehicles() :
        (campaign.enemyOpUnits || []).filter(unit => unit && !unit.isGroup &&
            (typeof isArmoredUnit === 'function' ? isArmoredUnit(unit) : /танк|бронеавтомобиль|БТР|САУ|Landsverk|CL\/39/i.test(String(unit.name || ''))));
    const groups = new Map();
    vehicles.filter(unit => !unit.isDestroyed && !unit.isInBattle && !unit.embarkedUnit && unit.embarkedUnitId == null &&
        Number.isFinite(Number(unit.col)) && Number.isFinite(Number(unit.row))).forEach(unit => {
        const kind = String(unit.type || unit.name || 'vehicle');
        const key = `${unit.col},${unit.row}|${kind}`;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(unit);
    });
    let grouped = 0;
    groups.forEach(units => {
        if (units.length < 2) return;
        try {
            createEnemyVehicleGroup(units);
            grouped += units.length;
        } catch (e) { console.warn('Enemy AI vehicle grouping:', e && e.message); }
    });
    campaign.enemyAIGroupsInitialized = true;
    if (grouped) {
        try { log(`🧠 Противник объединил ${grouped} бронемашин в группы для согласованного манёвра.`); } catch (e) {}
    }
    return grouped;
}

function operationalAIEnsureStrategy() {
    if (!isOfflineCampaignAIEnabled()) return null;
    const campaign = appData.campaign;
    const faction = operationalAIEnemyFaction();
    if (!faction) return null;
    const current = campaign.enemyAIDoctrine;
    if (current && current.version === 1 && current.faction === faction && current.strategyId) return current;

    const units = (campaign.enemyOpUnits || []).filter(unit => unit && !unit.isDestroyed && !unit.isSurrendered);
    const preparation = typeof operationalAIReconPreparation === 'function' ? operationalAIReconPreparation(campaign,faction,units) : null;
    if (preparation) {campaign.enemyAIDoctrine=preparation;return preparation;}
    const counts = {
        mobile: units.filter(unit => /танк|бронеавтомоб|бронемашин|бтр|самокат|велосипед|мотоцикл/i.test(`${unit.name || ''} ${unit.type || ''}`)).length,
        armor: units.filter(unit => /танк|бронеавтомоб|бронемашин|бтр/i.test(`${unit.name || ''} ${unit.type || ''}`)).length,
        infantry: units.filter(unit => /взвод|пехот|стрелков|штурмов|сапер|сапёр/i.test(`${unit.name || ''} ${unit.type || ''}`)).length,
        recon: units.filter(unit => /развед/i.test(`${unit.name || ''} ${unit.type || ''}`)).length,
        artillery: units.filter(unit => /сау|мином|артиллер/i.test(`${unit.name || ''} ${unit.type || ''}`)).length,
        winch: units.some(unit => unit.winch || unit.hasWinch || (unit.squads || []).some(squad => squad && (squad.winch || squad.hasWinch)))
    };
    let plans;
    if (faction === 'BeVe') {
        plans = [
            { id: 'beve_defense', label: 'Оборонительный сценарий', mode: 'defense', weight: 1,
                objectives: [[4, 7], [8, 10], [11, 8]], retreatHexes: [[3, 5], [4, 5], [5, 6], [4, 7]],
                patrolRoute: [[3, 3], [0, 1]], reserveAreas: [[10, 7], [7, 8], [8, 8]] },
            { id: 'beve_aggressive_raids', label: 'Агрессивная оборона и рейды', mode: 'aggressive', weight: 1,
                route: [[7, 0], [11, 8]], objectives: [[7, 0], [11, 8]], raidTargets: ['enemy_hq', 'enemy_supply', 'enemy_signal_lines'],
                preserveForces: false }
        ];
    } else {
        plans = [
            { id: 'airf_road_breakthrough', label: 'Прорыв бронетехникой по дороге', mode: 'main_breakthrough',
                weight: 1 + Math.min(counts.armor, 4) * 0.8 + Math.min(counts.mobile, 5) * 0.2,
                route: [[11, 8]], forceRoles: ['armor', 'btr_infantry', 'infantry'], acceptHeavyLosses: true },
            { id: 'airf_left_flank', label: 'Скрытый обход слева к гексу 7,0', mode: 'concealed_flank',
                weight: 1 + Math.min(counts.recon, 2) * 0.8 + Math.min(counts.infantry, 6) * 0.15,
                route: [[7, 0]], followUpTargets: [[2, 7], [4, 7], [6, 6], [3, 5], [4, 5]] },
            { id: 'airf_southern_dot_bypass', label: 'Обход через 7,13 и ДОТ у 8,10', mode: 'dot_bypass',
                weight: 1 + Math.min(counts.mobile, 5) * 0.25 + Math.min(counts.infantry, 6) * 0.15,
                route: [[7, 13], [8, 10], [11, 8]], seizeFortification: true },
            { id: 'airf_flexible_raid', label: 'Гибкий удар с бронетанковым рейдом', mode: 'flexible_raid',
                weight: 1 + Math.min(counts.mobile, 5) * 0.35 + Math.min(counts.recon, 2) * 0.6,
                route: [[11, 8]], raidRoutes: [[[7, 0]], [[6, 6], [4, 7]]], raidTargets: ['enemy_hq', 'enemy_supply'] },
            { id: 'airf_heights_assault', label: 'Штурм высот с развитием прорыва', mode: 'heights_assault',
                weight: 1 + Math.min(counts.infantry, 8) * 0.2 + (counts.winch ? 1 : 0) + Math.min(counts.artillery, 3) * 0.2,
                route: [[2, 7], [4, 7], [6, 6], [3, 5], [4, 5]], followUpTargets: [[7, 0], [11, 8]],
                preferWinchArmor: counts.winch }
        ];
    }
    const intel = (campaign.opUnits || []).filter(u=>u && !u.isDestroyed && u.detected===true);
    const knownArmor = intel.some(u=>isArmoredUnit(u));
    const knownFort = intel.some(u=>isStaticOpUnit(u) || u.isDugIn);
    plans.forEach(plan=> {
        if (knownArmor && /defense|flank/.test(plan.mode || '')) plan.weight *= 1.6;
        if (knownFort && /bypass|concealed/.test(plan.mode || '')) plan.weight *= 1.8;
    });
    const totalWeight = plans.reduce((sum, plan) => sum + Math.max(0.01, Number(plan.weight) || 0.01), 0);
    let roll = Math.random() * totalWeight;
    let selected = plans[plans.length - 1];
    for (const plan of plans) {
        roll -= Math.max(0.01, Number(plan.weight) || 0.01);
        if (roll <= 0) { selected = plan; break; }
    }
    campaign.enemyAIDoctrine = {
        version: 1, faction, strategyId: selected.id, label: selected.label, mode: selected.mode,
        selectedAtTurn: Number(campaign.currentTurn) || 1, selectedAt: Date.now(),
        patrolEnabled: selected.id === 'beve_defense' ? Math.random() < 0.45 : false,
        weights: plans.map(plan => ({ id: plan.id, weight: Number(plan.weight) || 1 })),
        plan: JSON.parse(JSON.stringify(selected))
    };
    try { saveData(); } catch (e) {}
    try { log(`🧠 Оперативный ИИ ${faction} выбрал план: «${selected.label}».`); } catch (e) {}
    return campaign.enemyAIDoctrine;
}

// ⚡ v13.257 (п.3 обзора): РЕЕСТР КОНТАКТОВ ИИ.
//    Раньше противник «забывал» отряд игрока в тот же ход, как тот уходил в
//    тень: оставалась только память об огне (гекс, откуда стреляли) и больше
//    ничего. Теперь ИИ ведёт журнал известных контактов, как живой штаб:
//    где и когда отряд видели, что это было и насколько сильным он выглядел.
//    Записи стареют и через OPERATIONAL_AI_CONTACT_MEMORY_TURNS ходов
//    удаляются, а потерянный контакт переводит разведку в «проверить
//    последнее известное место».
//
//    ЧЕСТНОСТЬ: в реестр попадают только те отряды, которые сторона ИИ
//    реально обнаружила (detected === true). Позиции в тумане не читаются,
//    реестр не даёт права стрелять по невидимой цели — он задаёт только
//    точку, куда идти проверять. Протухший контакт — это «здесь были», а не
//    «здесь стоят».
const OPERATIONAL_AI_CONTACT_MEMORY_TURNS = 4;   // сколько ходов помним потерянный контакт
const OPERATIONAL_AI_CONTACT_RECON_PRIORITY = 8; // разведке есть смысл идти проверять
const OPERATIONAL_AI_CONTACT_LINE_PRIORITY = 4;  // линейным взводам — только если дел нет

function operationalAIContactKey(unit) {
    if (!unit) return null;
    const name = String(unit.name || '').trim();
    if (name) return name;
    if (unit.id !== undefined && unit.id !== null) return `id:${unit.id}`;
    return null;
}

// Что штаб записывает о контакте: тип, роль, броня, примерная сила.
function operationalAIContactSnapshot(unit, turn) {
    let strength = 0;
    try { strength = typeof operationalAIUnitStrength === 'function' ? operationalAIUnitStrength(unit) : 0; } catch (e) { strength = 0; }
    let kind = String(unit.type || '');
    try { if (typeof opUnitKindLabel === 'function') kind = opUnitKindLabel(unit); } catch (e) {}
    return {
        id: operationalAIContactKey(unit),
        type: String(unit.type || ''),
        kind,
        role: typeof operationalAIRole === 'function' ? operationalAIRole(unit) : 'infantry',
        armored: typeof isArmoredUnit === 'function' ? !!isArmoredUnit(unit) : false,
        strength: Math.round(Number(strength) || 0),
        lastHex: { col: Number(unit.col), row: Number(unit.row) },
        lastTurn: Number(turn) || 1,
        state: 'visible',
        seenCount: 1
    };
}

function operationalAIContactRegistry() {
    const campaign = appData && appData.campaign;
    if (!campaign) return null;
    const faction = operationalAIEnemyFaction();
    const scenario = campaign.scenario || null;
    let registry = campaign.enemyAIKnownContacts;
    if (!registry || registry.version !== 1 || registry.scenario !== scenario || registry.faction !== faction) {
        registry = campaign.enemyAIKnownContacts = { version: 1, scenario, faction, records: {} };
    }
    if (!registry.records || typeof registry.records !== 'object') registry.records = {};
    return registry;
}

// Обновление журнала по итогам хода: увиденное записывается, потерянное
// помечается, старое и уничтоженное вычищается.
function operationalAIUpdateKnownContacts(targets) {
    const campaign = appData && appData.campaign;
    const registry = operationalAIContactRegistry();
    if (!campaign || !registry) return null;
    const turn = Number(campaign.currentTurn) || 1;
    const visible = (targets && targets.visible) || [];
    const seenIds = new Set();
    visible.forEach(unit => {
        const id = operationalAIContactKey(unit);
        if (!id) return;
        seenIds.add(id);
        const snapshot = operationalAIContactSnapshot(unit, turn);
        const previous = registry.records[id];
        registry.records[id] = {
            ...snapshot,
            seenCount: previous ? Math.max(1, Number(previous.seenCount) || 1) + 1 : 1,
            firstTurn: previous && previous.firstTurn ? previous.firstTurn : turn
        };
    });
    // Ранее виденные, но не видимые сейчас — «потерян», а не «исчез».
    Object.keys(registry.records).forEach(id => {
        const record = registry.records[id];
        if (!record) { delete registry.records[id]; return; }
        if (!seenIds.has(id) && record.state === 'visible') record.state = 'lost';
        // Уничтоженный/сдавшийся отряд больше не контакт.
        const source = (campaign.opUnits || []).find(unit => operationalAIContactKey(unit) === id);
        if (source && (source.isDestroyed || source.isSurrendered)) { delete registry.records[id]; return; }
        if (turn - (Number(record.lastTurn) || 0) > OPERATIONAL_AI_CONTACT_MEMORY_TURNS) delete registry.records[id];
    });
    const records = Object.keys(registry.records).length;
    const lost = Object.keys(registry.records).filter(id => registry.records[id].state === 'lost').length;
    return { records, lost, turn };
}

// Живые записи журнала в виде гексов: свежие и сильные — первыми.
function operationalAIKnownContactHexes(maxAge) {
    const campaign = appData && appData.campaign;
    const registry = campaign && campaign.enemyAIKnownContacts;
    if (!registry || !registry.records) return [];
    const turn = Number(campaign.currentTurn) || 1;
    const age = Math.max(1, Number(maxAge) || OPERATIONAL_AI_CONTACT_MEMORY_TURNS);
    return Object.keys(registry.records).map(id => {
        const record = registry.records[id];
        if (!record || !record.lastHex) return null;
        const col = Number(record.lastHex.col), row = Number(record.lastHex.row);
        if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
        const live = Math.max(0, turn - (Number(record.lastTurn) || 0));
        if (live > age) return null;
        return {
            contactId: id, key: `${col},${row}`, col, row, age: live,
            state: record.state || 'lost', strength: Number(record.strength) || 0,
            kind: record.kind || record.type || 'отряд', armored: !!record.armored,
            role: record.role || 'infantry', lastTurn: Number(record.lastTurn) || 0
        };
    }).filter(Boolean).sort((a, b) => b.strength - a.strength || a.age - b.age);
}

function operationalAITargets() {
    const campaign = appData.campaign;
    const enemies = (campaign.opUnits || []).filter(unit => unit && !unit.isDestroyed && !unit.isSurrendered &&
        !unit.embarkedInBtr && !unit.hidden && unit.col != null && unit.row != null && !isOpUnitWipedOut(unit) && !operationalUnitInTacticalBattle(unit) && Number.isFinite(Number(unit.col)) && Number.isFinite(Number(unit.row)));
    const visible = enemies.filter(unit => unit.detected === true);
    const objectiveDefs = (typeof CAMPAIGN_OBJECTIVE_DEFINITIONS !== 'undefined' && CAMPAIGN_OBJECTIVE_DEFINITIONS[campaign.scenario])
        ? CAMPAIGN_OBJECTIVE_DEFINITIONS[campaign.scenario][operationalAIEnemyFaction()] : null;
    const objectives = objectiveDefs ? [
        ...(objectiveDefs.primary || []).map(obj => ({ ...obj, objectivePriority: 'primary' })),
        ...(objectiveDefs.additional || []).map(obj => ({ ...obj, objectivePriority: 'additional' }))
    ].filter(obj => Number.isFinite(Number(obj.col)) && Number.isFinite(Number(obj.row)) &&
        (!obj.id || !campaign.objectiveProgress || !campaign.objectiveProgress.status || campaign.objectiveProgress.status[obj.id] !== 'completed'))
        .map(obj => ({ col: Number(obj.col), row: Number(obj.row), label: obj.label || 'цель кампании',
            objectiveId: obj.id, kind: obj.objectivePriority, objectiveType: obj.kind })) : [];
    // ⚡ v13.257 (п.3): потерянные контакты — не цели для огня, а точки, куда
    //    имеет смысл сходить на проверку. Гексы, где противник виден сейчас,
    //    в список не попадают.
    const remembered = operationalAIKnownContactHexes()
        .filter(record => !visible.some(unit => Number(unit.col) === record.col && Number(unit.row) === record.row))
        .map(record => ({ col: record.col, row: record.row, contactId: record.contactId,
            lastKnown: true, age: record.age, strength: record.strength,
            objectiveId: `contact:${record.contactId}`,
            label: `Последнее известное место: ${record.kind} (${record.col},${record.row})` }));
    return { enemies, visible, objectives, remembered };
}

// ⚡ v13.257: ОПЕРАТИВНАЯ ДОКТРИНА ИИ.
//    Осторожное наступление = скрытность и раздельные маршруты: обход обнаруженных
//    опорных точек, танки не входят в зону, накрытую огнём артиллерии/ПТО игрока.
//    Решительное наступление = параллельные маршруты, соседние гексы, одновременный подход.
//    Правила одинаковы для обеих сторон: это тактика, а не поблажка.
// ⚡ v13.257 (итерация 15): ЖЁСТКИХ ЛИМИТОВ СТЕКА НЕТ.
//    На оборонительном гексе вполне могут стоять 1 ПТО, 1 ДОТ и 2 взвода пехоты —
//    состав гекса важнее его числа. Запреты были искусственными и ломали игру:
//    взвод не мог встать к своему ПТО, а БТР — к пункту сбора десанта.
//    Вместо лимита — ОЦЕНКА РИСКА АРТОБСТРЕЛА: урон залпа растёт +25% за каждый
//    отряд сверх первого (до +60% по числу снарядов) — толпа стоит только там,
//    где она оправдана позицией, а не по умолчанию.
const OPERATIONAL_AI_CROWD_SOFT = 2;      // сверх этого числа стоит добавлять только с основанием
const OPERATIONAL_AI_CROWD_HEAVY = 4;     // гекс уже плотный — выгодная цель для залпа
const OPERATIONAL_AI_ARMOR_STANDOFF = 3;      // танк не подходит ближе к ПТО/танкам игрока

function operationalAIDoctrineStance(doctrine) {
    const mode = String((doctrine && doctrine.mode) || 'balanced');
    const cautious = mode === 'concealed_flank' || mode === 'defense' || mode === 'recon_prepare' || mode === 'dot_bypass';
    const decisive = mode === 'main_breakthrough' || mode === 'heights_assault' || mode === 'flexible_raid' || mode === 'aggressive';
    return {
        mode, cautious, decisive,
        // Сколько своих ИИ считает нормой на гексе, прежде чем добавлять ещё.
        //    Это НЕ запрет: на позиции могут стоять ПТО, ДОТ и два взвода пехоты.
        stackComfort: decisive ? OPERATIONAL_AI_CROWD_HEAVY : OPERATIONAL_AI_CROWD_SOFT,
        // Осторожный режим идёт скрытно и не перекрывает себе пути отхода.
        stealth: cautious,
        // Решительный режим допускает больше на гексе, но помнит, что плотная
        // цель получает +25% урона за каждого отряда сверх первого.
        avoidConcentration: true
    };
}

// ⚡ v13.257 (п.2): БРОНЯ ИДЁТ ЗА ПЕХОТОЙ, ЕСЛИ ВПЕРЕДИ ПТО.
//    Обнаруженные ПТО/танки игрока у цели — повод не гнать броню первой:
//    она сопровождает ближайший пехотный взвод, идя на соседний гекс за ним.
//    Если пехоты рядом нет, танк остаётся на месте до подавления (артиллерия
//    ИИ в это время накрывает раскрытые позиции).
function operationalAIEscortInfantryForArmor(unit, objective, visibleTargets) {
    if (!unit || !objective || typeof isArmoredUnit !== 'function' || !isArmoredUnit(unit)) return null;
    const guns = (visibleTargets || []).filter(target => target && !target.isDestroyed && target.detected === true &&
        ((typeof hasAtGunWeapons === 'function' && hasAtGunWeapons(target)) || (typeof isArmoredUnit === 'function' && isArmoredUnit(target))));
    if (!guns.length) return null;
    const threatened = guns.some(gun => getOpHexDistance(Number(gun.col), Number(gun.row), Number(objective.col), Number(objective.row)) <= 3);
    if (!threatened) return null;
    const infantry = ((appData.campaign && appData.campaign.enemyOpUnits) || []).filter(other => other && other !== unit &&
        !other.isDestroyed && !other.isSurrendered && !operationalUnitInTacticalBattle(other) &&
        operationalAIRole(other) === 'infantry' && Number.isFinite(Number(other.col)) && Number.isFinite(Number(other.row)));
    if (!infantry.length) return null;
    // Ближайший к цели пехотный взвод — тот, за кем идёт броня.
    const leader = infantry.sort((a, b) => getOpHexDistance(Number(a.col), Number(a.row), Number(objective.col), Number(objective.row)) -
        getOpHexDistance(Number(b.col), Number(b.row), Number(objective.col), Number(objective.row)))[0];
    // ⚡ v13.318 (п.17, сложность «Сложная»): броня не маркирует время на
    //    гексе пехоты — её цель на шаг впереди лидера по направлению к
    //    исходной цели: танк идёт рядом и не отстаёт от темпа взвода.
    let escortObjective = {
        col: Number(leader.col), row: Number(leader.row),
        objectiveId: `escort:${leader.name}`, label: `Сопровождение «${leader.name}»`, kind: 'escort'
    };
    if (operationalAIDifficultyLevel() === 2 && typeof getOpHexNeighbors === 'function') {
        const leaderDist = getOpHexDistance(Number(leader.col), Number(leader.row), Number(objective.col), Number(objective.row));
        let bestStep = null, bestDist = leaderDist;
        (getOpHexNeighbors(Number(leader.col), Number(leader.row)) || []).forEach(nb => {
            const c = Number(nb && nb.col !== undefined ? nb.col : (Array.isArray(nb) ? nb[0] : NaN));
            const r = Number(nb && nb.row !== undefined ? nb.row : (Array.isArray(nb) ? nb[1] : NaN));
            if (!Number.isFinite(c) || !Number.isFinite(r)) return;
            const d = getOpHexDistance(c, r, Number(objective.col), Number(objective.row));
            if (d < bestDist) { bestDist = d; bestStep = { col: c, row: r }; }
        });
        if (bestStep) escortObjective = { ...escortObjective, col: bestStep.col, row: bestStep.row };
    }
    return {
        objective: escortObjective,
        leader
    };
}

// Сколько своих уже стоит на гексе (сам юнит не считается).
function operationalAIHexFriendlyCount(key, exclude) {
    const list = (appData.campaign && appData.campaign.enemyOpUnits) || [];
    return list.filter(unit => unit && unit !== exclude && !unit.isDestroyed && !unit.isSurrendered &&
        !operationalUnitInTacticalBattle(unit) && Number.isFinite(Number(unit.col)) && Number.isFinite(Number(unit.row)) &&
        `${Number(unit.col)},${Number(unit.row)}` === String(key)).length;
}

// Сколько своих стоит на соседних гексах — подсказка «подходить соседними
// гексами», а не колонной в одну точку.
function operationalAIAdjacentFriendlyCount(col, row, exclude) {
    const list = (appData.campaign && appData.campaign.enemyOpUnits) || [];
    return list.filter(unit => unit && unit !== exclude && !unit.isDestroyed && !unit.isSurrendered &&
        !operationalUnitInTacticalBattle(unit) && Number.isFinite(Number(unit.col)) && Number.isFinite(Number(unit.row)) &&
        getOpHexDistance(Number(unit.col), Number(unit.row), Number(col), Number(row)) === 1).length;
}

// Гекс накрыт залпом игрока (артиллерия/миномёты/САУ) — там не стоят.
function operationalAIHexUnderPlayerFire(key, grid) {
    const map = grid || (appData.campaign && appData.campaign.opMapGrid) || {};
    const cell = map[key];
    const mark = cell && cell.areaFire;
    return !!(mark && mark.owner === 'player');
}

// Гекс в зоне поражения ПТО/танков игрока: прямое поле зрения до 3 гексов.
function operationalAIHexUnderPlayerGuns(col, row, opts) {
    const options = opts || {};
    const range = Number(options.range) || OPERATIONAL_AI_ARMOR_STANDOFF;
    const units = (appData.campaign && appData.campaign.opUnits) || [];
    return units.some(unit => {
        if (!unit || unit.isDestroyed || unit.isSurrendered || unit.embarkedInBtr || unit.hidden) return false;
        if (unit.detected !== true) return false;                     // не знаем о цели — не боимся
        if (Number(unit.col) == null || Number(unit.row) == null) return false;
        const gun = (typeof hasAtGunWeapons === 'function' && hasAtGunWeapons(unit)) ||
            (typeof isArmoredUnit === 'function' && isArmoredUnit(unit));
        if (!gun && !options.anyUnit) return false;
        const distance = getOpHexDistance(Number(unit.col), Number(unit.row), Number(col), Number(row));
        if (distance > range) return false;
        return typeof opLineOfSightBlocked === 'function'
            ? !opLineOfSightBlocked(Number(unit.col), Number(unit.row), Number(col), Number(row)) : true;
    });
}

// Гекс пригоден для въезда с точки зрения доктрины.
// ⚡ v13.257 (итерация 15): СКУЧЕННОСТЬ БОЛЬШЕ НЕ ЗАПРЕТ.
//    Проверка отвечает только на вопрос «убьёт ли здесь»: под залпом, в зоне ПТО или
//    в свежем следе огня. Сколько своих уже стоит — это цена (риск залпа учтён
//    в выборе цели), а не проходимость: запрет ломал оборону — нельзя встать
//    к своему ПТО или подойти к пункту сбора десанта, а скопление карает
//    сам артобстрел (+25% урона за каждый отряд сверх первого).
function operationalAIHexAcceptable(unit, col, row) {
    const key = `${Number(col)},${Number(row)}`;
    if (operationalAIHexUnderPlayerFire(key)) return { ok: false, reason: 'shelled' };
    const armor = typeof isArmoredUnit === 'function' && isArmoredUnit(unit);
    // Броня не входит в зону ПТО/танков игрока, пехота в лесу/окопах — может.
    if (armor && operationalAIHexUnderPlayerGuns(col, row)) return { ok: false, reason: 'guns' };
    // ⚡ v13.257: память об огне. Там, откуда игрок недавно стрелял (2 хода,
    //    3 гекса), вероятна огневая точка — броня туда не суётся, если это не
    //    её собственный рубеж (позицию обороны она не оставляет).
    if (armor && typeof operationalAIHexNearRememberedFire === 'function' &&
        operationalAIHexNearRememberedFire(col, row, 2, 3)) {
        const ownHex = `${Number(unit.col)},${Number(unit.row)}`;
        if (ownHex !== key) return { ok: false, reason: 'remembered-fire' };
    }
    // ⚡ v13.257 (п.3): свежий потерянный контакт. Броня не въезжает на гекс,
    //    где ход назад видели ПТО/танки: отряд мог залечь рядом. Это не чтение
    //    тумана: место запомнено, стоит ли там кто-то сейчас — неизвестно.
    if (armor && typeof operationalAIKnownContactHexes === 'function') {
        const ownKey = `${Number(unit.col)},${Number(unit.row)}`;
        const risky = operationalAIKnownContactHexes(1).some(contact => contact.state === 'lost' &&
            (contact.armored || contact.role === 'anti_armor') &&
            getOpHexDistance(contact.col, contact.row, Number(col), Number(row)) <= 2);
        if (risky && ownKey !== key) return { ok: false, reason: 'recent-contact' };
    }
    return { ok: true, reason: '' };
}

function operationalAIUnitDistance(a, b) {
    return getOpHexDistance(Number(a.col), Number(a.row), Number(b.col), Number(b.row));
}

function operationalAICardEligible(unit) {
    if (!unit || unit.isDestroyed || !(unit.squads || []).some(squad => squad &&
        (squad.fighters || []).some(fighter => fighter && Number(fighter.hp) > 0))) return false;
    if (typeof isCardSelectableOpUnit === 'function' && isCardSelectableOpUnit(unit)) return true;
    // Enemy AIRF reconnaissance is represented as an HQ-type op unit in older
    // battalion presets; it is still an eligible infantry platoon for cards.
    return /развед/i.test(String(unit.name || '')) && Array.isArray(unit.squads) && unit.squads.length > 0;
}

function operationalAICardScore(card, unit) {
    if (!card || (card.type || 'bonus') !== 'bonus' || !unit) return -Infinity;
    if (typeof isCardPlayableInTacticalBattle === 'function' && !isCardPlayableInTacticalBattle(card)) return -Infinity;
    const name = String(card.name || '').toLowerCase();
    const text = `${card.effect || ''} ${card.desc || ''}`.toLowerCase();
    const role = operationalAIRole(unit);
    let score = 1;
    if (tacticalIsEngineer(unit)) {
        if (/термит/.test(name)) score += 100;
        else if (/огнем[её]т|рокс/.test(name)) score += 90;
        else if (/дымовые гранаты|двойной бк/.test(name)) score += 20;
    }
    if (/двойной бк|индивидуальный перевязочный пакет|дополнительный па[её]к|ветераны/.test(name)) score += 4;
    if (/дымовые гранаты|бутылки с зажигательной смесью|фосфорные гранаты|кумулятивные винтовочные гранаты/.test(name)) score += 2;
    if (/меткост|точност|боевой дух|укрыти|маскировк|подавлен/.test(text)) score += 1;
    if (role === 'recon' && /развед|обнаруж|маскировк|скрытност/.test(`${name} ${text}`)) score += 4;
    if (role === 'infantry' && /винтовк|пехот|стрелков|штурмов/.test(`${name} ${text}`)) score += 2;
    if (role === 'anti_armor' && /противотанк|кумулятив|бронетехник|гранат/.test(`${name} ${text}`)) score += 4;
    if (role === 'mobile' && /велоблиц|броне|движен|десант/.test(`${name} ${text}`)) score += 3;
    const campaign = appData && appData.campaign;
    const doctrine = campaign && campaign.enemyAIDoctrine;
    const plan = doctrine && doctrine.plan || {};
    const route = (plan.route || []).map(point => Array.isArray(point) ? point.join(',') : '');
    const isSapper = (unit.squads || []).some(squad => squad && /сап[её]р/i.test(String(squad.name || '')));
    const hasEnemyArmor = (campaign && campaign.opUnits || []).some(enemy => enemy && !enemy.isDestroyed && isArmoredUnit(enemy));
    if (/термит/.test(name) && isSapper && doctrine && /dot_bypass|heights_assault|concealed_flank/.test(doctrine.mode || '')) score += 9;
    if (/термит/.test(name) && isSapper && campaign && campaign.enemyAIDoctrine &&
        (campaign.enemyAIDoctrine.plan.route || []).some(point => Array.isArray(point) && [[4, 7], [8, 10]].some(dot => point[0] === dot[0] && point[1] === dot[1]))) score += 8;
    if (/кумулятив|panzerblinde|ослепляющ/.test(`${name} ${text}`) && hasEnemyArmor) score += 6;
    if (/двойной бк/.test(name) && doctrine && (route.length > 1 || doctrine.mode === 'flexible_raid' || doctrine.mode === 'main_breakthrough')) score += 5;
    if (/маскиров|скрытност|горное пончо/.test(`${name} ${text}`) && doctrine && doctrine.mode === 'concealed_flank' && (role === 'recon' || role === 'infantry')) score += 8;
    if (/термит|фосфор|рукопаш|боевой дух|па[её]к|ветеран/.test(`${name} ${text}`) && doctrine &&
        /main_breakthrough|heights_assault|dot_bypass/.test(doctrine.mode || '') && role === 'infantry') score += 2;
    if (/условн|только если/.test(text) && !card.informational) score -= 1;
    return score;
}

function operationalAIEnsureEnemyCards() {
    if (!isOfflineCampaignAIEnabled()) return 0;
    const campaign = appData.campaign;
    const copyCounts = Object.create(null);
    (campaign.enemyOpUnits || []).forEach(unit => (unit && unit.cardSelection && unit.cardSelection.cards || []).forEach(entry => {
        const cardName = typeof entry === 'string' ? entry : entry && entry.name;
        if (cardName) copyCounts[cardName] = (copyCounts[cardName] || 0) + 1;
    }));
    let assignedCount = 0;
    (campaign.enemyOpUnits || []).forEach(unit => {
        if (!operationalAICardEligible(unit) || unit.cardSelection && unit.cardSelection.done) return;
        try {
            const context = (typeof getUnitCardFactionContext === 'function')
                ? getUnitCardFactionContext(unit) : { faction: unit.faction || operationalAIEnemyFaction(), subFaction: null };
            const library = (typeof collectCardLibraryForContext === 'function') ? collectCardLibraryForContext(context) : [];
            const candidates = library.filter(card => card && (card.type || 'bonus') === 'bonus' &&
                (!copyCounts[card.name] || copyCounts[card.name] < 3) &&
                (typeof isCardAvailableToUnit !== 'function' || isCardAvailableToUnit(card, unit, unit.squads || [])))
                .map(card => ({ card, score: operationalAICardScore(card, unit) }))
                .filter(item => Number.isFinite(item.score) && item.score > 0)
                .sort((a, b) => b.score - a.score || String(a.card.name).localeCompare(String(b.card.name)));
            const selected = [];
            const targets = {};
            for (const item of candidates) {
                if (selected.length >= (typeof cardDraftBonusLimit === 'function' ? cardDraftBonusLimit(selected.map(x => x.card.name),unit) : tacticalIsEngineer(unit) ? 3 : 2)) break;
                if (selected.some(entry => entry.card.name === item.card.name)) continue;
                const spec = (typeof getCardTargetSpec === 'function') ? getCardTargetSpec(item.card.name) : null;
                let targetNames = [];
                if (spec) {
                    const targetSquads = (typeof getCardTargetCandidates === 'function')
                        ? getCardTargetCandidates(item.card.name, unit.squads || []) : [];
                    const orderedTargets = targetSquads.slice().sort((a, b) => {
                        const prefersHQ = /санитар|штаб/i.test(item.card.name);
                        return Number(prefersHQ && /штаб/i.test(b.name || '')) - Number(prefersHQ && /штаб/i.test(a.name || ''));
                    });
                    targetNames = orderedTargets.slice(0, Math.min(spec.count, orderedTargets.length)).map(squad => squad.name);
                    if (targetNames.length < spec.count) continue;
                    targets[item.card.name] = targetNames;
                }
                selected.push(item);
                copyCounts[item.card.name] = (copyCounts[item.card.name] || 0) + 1;
            }
            const assigned = [];
            selected.forEach(({ card }) => {
                const faction = card.faction || context.faction;
                try {
                    if (typeof applyCardToPlatoon === 'function') {
                        applyCardToPlatoon(card, faction, unit, unit.squads || [], targets[card.name] || [], { initial: true });
                    }
                    assigned.push({ name: card.name, faction, type: 'bonus' });
                } catch (e) { console.warn(`Enemy card ${card.name}:`, e && e.message); }
            });
            unit.cardSelection = { version: 1, done: true, cards: assigned, targets, campaignStart: true,
                automaticAI: true, lockedAt: Date.now() };
            if (assigned.length) assignedCount++;
        } catch (e) {
            console.warn(`Enemy AI cards for ${unit.name}:`, e && e.message);
            unit.cardSelection = { version: 1, done: true, cards: [], targets: {}, campaignStart: true, automaticAI: true };
        }
    });
    campaign.enemyAICardsInitialized = true;
    if (assignedCount) {
        try { log(`🃏 Противник распределил карты поддержки между ${assignedCount} подходящими подразделениями.`); } catch (e) {}
        try { saveData(); } catch (e) {}
    }
    return assignedCount;
}

function operationalAIRole(unit) {
    const name = String((unit && unit.name) || '');
    if (!unit) return 'reserve';
    if (isStaticOpUnit(unit)) return 'fortification';
    if (typeof isMediumArtillery === 'function' && isMediumArtillery(unit)) return 'artillery';
    if (/развед/i.test(name) || unit.type === 'recon_platoon') return 'recon';
    if (tacticalIsEngineer(unit)) return 'sapper';
    if (/штаб/i.test(name) || unit.type === 'battalion_hq' || unit.type === 'company_hq' || unit.type === 'hq') return 'command';
    if (/снабж|обоз|носильщик|склад/i.test(name)) return 'logistics';
    if (/самокат|велосипед|мотоцикл/i.test(name) || /bicycle|motorcycle|cyclist/i.test(String(unit.type || ''))) return 'mobile';
    if ((typeof hasAtGunWeapons === 'function' && hasAtGunWeapons(unit)) &&
        !(typeof isArmoredUnit === 'function' && isArmoredUnit(unit))) return 'anti_armor';
    if (typeof isArmoredUnit === 'function' && isArmoredUnit(unit)) return 'mobile';
    return 'infantry';
}

function operationalAIRoleCanAdvance(role) {
    return role === 'infantry' || role === 'mobile' || role === 'recon' || role === 'sapper';
}

function operationalAIPlanRouteTask(unit, doctrine) {
    let points = doctrine && doctrine.plan && Array.isArray(doctrine.plan.route) ? doctrine.plan.route : [];
    let routeId = doctrine && doctrine.strategyId;
    if (!points.length && doctrine && doctrine.faction === 'BeVe' && doctrine.strategyId === 'beve_defense' &&
        doctrine.patrolEnabled && operationalAIRole(unit) === 'recon' && Array.isArray(doctrine.plan.patrolRoute)) {
        points = doctrine.plan.patrolRoute;
        routeId = `${routeId}:patrol`;
    }
    if (!points.length) return null;
    let step = unit && unit.enemyAI && unit.enemyAI.routeId === routeId
        ? Math.max(0, Math.min(points.length, Number(unit.enemyAI.planStep) || 0)) : 0;
    while (step < points.length && Number(unit.col) === Number(points[step][0]) && Number(unit.row) === Number(points[step][1])) step++;
    if (step >= points.length) return null;
    const [col, row] = points[step];
    return { planStep: step, routeId, objective: { col, row, objectiveId: `plan:${routeId}:${step}`,
        label: `${doctrine.label}: этап ${step + 1}`, kind: 'plan', strategyTask: true } };
}

// ⚡ v13.257: ГАРНИЗОНЫ ОБОРОНЫ ИЗ ДАННЫХ СЦЕНАРИЯ.
//    Раньше operationalAIStrategyTasks возвращал десять констант карты
//    «Валенсия» (2,7 / 4,7 / 8,10 / 3,5 / 5,6 / 7,8 / 8,8 / 10,7). Теперь задачи
//    строятся из CAMPAIGN_OBJECTIVE_DEFINITIONS своей фракции, из фактических
//    ДОТов и укреплений на оперативной карте и из зоны размещения фракции.
//    Смена карты или целей сценария не требует правки ИИ.

function operationalAIHasEnemyPhoneConnection(fromUnit, toUnit) {
    if (!fromUnit || !toUnit || fromUnit === toUnit) return !!(fromUnit && toUnit);
    const lines = (typeof hardMode !== 'undefined' && hardMode && Array.isArray(hardMode.enemyPhoneLines))
        ? hardMode.enemyPhoneLines.filter(line => line && line.intact !== false && !line.laying) : [];
    const graph = new Map();
    lines.forEach(line => {
        const from = String(line.fromName || ''), to = String(line.toName || '');
        if (!from || !to) return;
        if (!graph.has(from)) graph.set(from, new Set());
        if (!graph.has(to)) graph.set(to, new Set());
        graph.get(from).add(to); graph.get(to).add(from);
    });
    const start = String(fromUnit.name || ''), goal = String(toUnit.name || '');
    const queue = [start], seen = new Set(queue);
    while (queue.length) {
        const name = queue.shift();
        if (name === goal) return true;
        (graph.get(name) || []).forEach(next => { if (!seen.has(next)) { seen.add(next); queue.push(next); } });
    }
    return false;
}

function operationalAIAllocateRadios(assignments, previousByUnit, doctrine) {
    const campaign = appData.campaign;
    let profile = null;
    try { profile = typeof signalEquipmentFor === 'function' ? signalEquipmentFor(doctrine && doctrine.faction) : null; } catch (e) {}
    const portableCount = Math.max(0, Number(profile && profile.radios) - Number(profile && profile.companyRadios || 0));
    const hq = (campaign.enemyOpUnits || []).find(unit => unit && (/штаб батальона/i.test(String(unit.name || '')) ||
        unit.type === 'battalion_hq' || unit.type === 'hq'));
    const range = Number(profile && profile.radioRange) || 10;
    const priority = assignment => {
        const role = assignment.role || '';
        let score = assignment.planTarget ? 5 : 0;
        if (doctrine && doctrine.faction === 'A.I.R.F.') {
            if (doctrine.mode === 'main_breakthrough') score += role === 'mobile' ? 8 : role === 'infantry' ? 5 : 0;
            else if (doctrine.mode === 'concealed_flank') score += role === 'recon' ? 10 : role === 'infantry' ? 4 : 0;
            else score += role === 'mobile' ? 6 : role === 'recon' ? 5 : 2;
        } else if (doctrine && doctrine.faction === 'BeVe') {
            if (doctrine.mode === 'defense') score += role === 'anti_armor' ? 10 : role === 'mobile' ? 7 : role === 'infantry' && assignment.planTarget ? 6 : 0;
            else score += role === 'mobile' ? 10 : role === 'recon' ? 7 : 3;
        }
        return score;
    };
    const ranked = assignments.map((assignment, index) => ({ assignment, index,
        unit: (campaign.enemyOpUnits || []).find(unit => unit && unit.name === assignment.unitName) }))
        .filter(item => item.unit && !item.unit.isDestroyed && !item.unit.isSurrendered &&
            Number.isFinite(Number(item.unit.col)) && Number.isFinite(Number(item.unit.row)))
        .filter(item => !hq || typeof getOpHexDistance !== 'function' ||
            getOpHexDistance(hq.col, hq.row, item.unit.col, item.unit.row) <= range)
        .filter(item => !hq || !operationalAIHasEnemyPhoneConnection(hq, item.unit))
        .sort((a, b) => priority(b.assignment) - priority(a.assignment) || a.index - b.index);
    const assigned = ranked.slice(0, portableCount);
    const radioNames = new Set(assigned.map(item => item.assignment.unitName));
    const turn = Number(campaign.currentTurn) || 1;
    assignments.forEach(assignment => {
        const unit = (campaign.enemyOpUnits || []).find(candidate => candidate && candidate.name === assignment.unitName);
        if (!unit) return;
        const prior = previousByUnit.get(unit);
        assignment.radioAssigned = radioNames.has(assignment.unitName);
        if (assignment.radioAssigned && (!prior || !prior.radioAssigned)) {
            try { log(`📻 Штаб ИИ закрепил рацию за «${unit.name}» как подразделением первоочередного управления.`); } catch (e) {}
        }
        const targetHex = assignment.targetHex || assignment.planTarget;
        const signature = [assignment.strategyId, assignment.orderType || 'hold', assignment.objectiveId, assignment.routeId || '',
            targetHex ? `${targetHex.col},${targetHex.row}` : ''].join('|');
        const phoneConnected = !!(hq && operationalAIHasEnemyPhoneConnection(hq, unit));
        const commandMethod = assignment.radioAssigned ? 'radio' : phoneConnected ? 'phone' : 'messenger';
        const sameOrder = prior && prior.commandSignature === signature && prior.commandMethod === commandMethod;
        assignment.commandSignature = signature;
        if (sameOrder && Number.isFinite(Number(prior.commandReadyTurn))) {
            assignment.commandIssuedTurn = prior.commandIssuedTurn;
            assignment.commandReadyTurn = prior.commandReadyTurn;
            assignment.commandMethod = prior.commandMethod;
        } else {
            const distance = hq && typeof getOpHexDistance === 'function'
                ? getOpHexDistance(hq.col, hq.row, unit.col, unit.row) : 0;
            const movePerTurn = doctrine && doctrine.faction === 'BeVe' ? 4 : 3;
            const deliveryTurns = commandMethod === 'messenger' ? Math.max(1, Math.ceil(Math.max(0, distance) / movePerTurn)) : 0;
            assignment.commandIssuedTurn = turn;
            assignment.commandReadyTurn = turn + deliveryTurns;
            assignment.commandMethod = commandMethod;
        }
        unit.enemyAI = assignment;
    });
    return assigned.map(item => ({ unitName: item.assignment.unitName, priority: priority(item.assignment) }));
}

// ⚡ v13.316 (ИИ кампании, п.5): АНАЛИЗ УГРОЗ КЛЮЧЕВЫМ ГЕКСАМ И ПРОРЫВОВ.
//    Видимый враг в радиусе 2 от ключевого гекса сценария — гекс под угрозой.
//    Враг на ключевом гексе, жмущий удерживаемый нами ключевой гекс или
//    забравшийся в тыл (≤3 от центра тыла) — прорыв. Планирование по этому
//    анализу: (1) держит и окапывает ключевые гексы; (2) ближайшая подвижная
//    часть контратакует прорыв, а не уходит по дальней цели.
function operationalAIDistanceHexes(aCol, aRow, bCol, bRow) {
    try { if (typeof getOpHexDistance === 'function') return getOpHexDistance(Number(aCol), Number(aRow), Number(bCol), Number(bRow)); } catch (e) {}
    try { if (typeof opEngineHexDistance === 'function') return opEngineHexDistance(Number(aCol), Number(aRow), Number(bCol), Number(bRow)); } catch (e) {}
    return Math.abs(Number(aCol) - Number(bCol)) + Math.abs(Number(aRow) - Number(bRow));
}
// ⚡ v13.317 (ИИ кампании п.5): УРОВЕНЬ СЛОЖНОСТИ ИИ. 0 — лёгкий, 1 — обычный,
//    2 — сложный: из кампании (enemyAILevel фиксируется при первом планировании)
//    или из настройки главного меню (wg_enemy_ai_level). Масштаб 0.7/1/1.35
//    применяется к приоритетам контратак, обороны ключевых гексов и выбора цели.
function operationalAIDifficultyLevel() {
    const c = (typeof appData !== 'undefined' && appData && appData.campaign) || {};
    const fromCampaign = Number(c.enemyAILevel);
    if (Number.isFinite(fromCampaign)) return Math.max(0, Math.min(2, Math.round(fromCampaign)));
    try {
        const stored = Number(localStorage.getItem('wg_enemy_ai_level'));
        if (Number.isFinite(stored)) return Math.max(0, Math.min(2, Math.round(stored)));
    } catch (e) {}
    return 1;
}
function operationalAIDifficultyScale() { return [0.7, 1, 1.35][operationalAIDifficultyLevel()]; }
function operationalAIThreatAnalysis(targets, doctrine) {
    const visible = (targets && targets.visible) || [];
    const keyHexes = [];
    try {
        const list = (typeof operationalAIScenarioObjectiveHexes === 'function') ? operationalAIScenarioObjectiveHexes(doctrine) : [];
        (list || []).forEach(h => { if (h) keyHexes.push({ col: Number(h.col), row: Number(h.row), kind: h.kind || 'hold', label: h.label || '', id: h.id || `${h.col},${h.row}` }); });
    } catch (e) {}
    ((targets && targets.objectives) || []).forEach(o => {
        const k = `${Number(o.col)},${Number(o.row)}`;
        if (!keyHexes.some(h => `${h.col},${h.row}` === k)) keyHexes.push({ col: Number(o.col), row: Number(o.row), kind: o.kind || 'hold', label: o.label || '', id: o.objectiveId || k });
    });
    const threatenedKeys = new Set();
    const threatened = [];
    keyHexes.forEach(hex => {
        let nearest = null;
        visible.forEach(enemy => {
            const d = operationalAIDistanceHexes(enemy.col, enemy.row, hex.col, hex.row);
            if (nearest === null || d < nearest) nearest = d;
        });
        if (nearest !== null && nearest <= 2) {
            threatenedKeys.add(`${hex.col},${hex.row}`);
            threatened.push({ ...hex, enemyDistance: nearest });
        }
    });
    let rearCenter = null;
    try { if (typeof operationalAIEnemyRearCenter === 'function') rearCenter = operationalAIEnemyRearCenter(); } catch (e) {}
    const heldKeys = new Set();
    ((appData.campaign && appData.campaign.enemyOpUnits) || []).forEach(u => {
        if (u && !u.isDestroyed && u.col != null && u.row != null) heldKeys.add(`${Number(u.col)},${Number(u.row)}`);
    });
    const breakthroughs = [];
    const seen = new Set();
    visible.forEach(enemy => {
        const key = `${Number(enemy.col)},${Number(enemy.row)}`;
        if (seen.has(key)) return;
        const onKey = keyHexes.some(h => h.col === Number(enemy.col) && h.row === Number(enemy.row));
        const pressesHeldKey = keyHexes.some(h => heldKeys.has(`${h.col},${h.row}`) &&
            operationalAIDistanceHexes(enemy.col, enemy.row, h.col, h.row) <= 1);
        const nearRear = rearCenter ? operationalAIDistanceHexes(enemy.col, enemy.row, rearCenter.col, rearCenter.row) <= 3 : false;
        let why = '';
        if (onKey) why = 'на ключевом гексе';
        else if (nearRear) why = 'в тылу';
        else if (pressesHeldKey) why = 'у удерживаемого ключевого гекса';
        if (why) {
            seen.add(key);
            breakthroughs.push({ col: Number(enemy.col), row: Number(enemy.row), objectiveId: `counter:${key}`,
                kind: 'counterattack', label: `Контратака: прорыв (${why})`, unitName: enemy.name || '' });
        }
    });
    return { keyHexes, threatened, threatenedKeys, breakthroughs, rearCenter };
}

function operationalAIPlanAssignments(targets) {
    const campaign = appData.campaign;
    const doctrine = operationalAIEnsureStrategy();
    const eligible = (campaign.enemyOpUnits || []).filter(unit => unit && !unit.embarkedInBtr && !unit.hidden && unit.col != null && unit.row != null && !unit.isDestroyed && !unit.isSurrendered &&
        !isOpUnitWipedOut(unit) && !operationalUnitInTacticalBattle(unit) &&
        Number.isFinite(Number(unit.col)) && Number.isFinite(Number(unit.row)));
    const assignments = [];
    const objectiveUse = Object.create(null);
    const previousByUnit = new Map();
    const strategyTasks = operationalAIStrategyTasks(doctrine);
    // ⚡ v13.316 (ИИ п.5): угрозы ключевым гексам и прорывы для планирования.
    const threat = operationalAIThreatAnalysis(targets, doctrine);
    const difficultyScale = operationalAIDifficultyScale();
    if (campaign.enemyAILevel === undefined) campaign.enemyAILevel = operationalAIDifficultyLevel();
    // Fast/mobile groups choose first; slower infantry then fills gaps instead of
    // every unit independently converging on the same nearest map marker.
    const planners = eligible.filter(unit => operationalAIRoleCanAdvance(operationalAIRole(unit)))
        .sort((a, b) => {
            const roleRank = role => role === 'mobile' ? 0 : role === 'recon' ? 1 : 2;
            return roleRank(operationalAIRole(a)) - roleRank(operationalAIRole(b)) || String(a.name).localeCompare(String(b.name));
        });
    planners.forEach(unit => {
        const unitRole = operationalAIRole(unit);
        let best = null;
        const consider = (objective, taskPriority, planStep) => {
            let route = [];
            try { route = getRouteToTarget(Number(unit.col), Number(unit.row), objective.col, objective.row, unit) || []; }
            catch (e) { return; }
            const distance = operationalAIUnitDistance(unit, objective);
            if (distance > 0 && !route.length) return;
            const used = objectiveUse[objective.objectiveId] || 0;
            const alreadyHeld = (campaign.enemyOpUnits || []).some(other => other && !other.isDestroyed &&
                Number(other.col) === Number(objective.col) && Number(other.row) === Number(objective.row));
            const contestedByPlayer = targets.visible.some(other => other && !other.isDestroyed &&
                Number(other.col) === Number(objective.col) && Number(other.row) === Number(objective.row));
            const importance = objective.kind === 'primary' ? 3 : 0;
            const garrisonAdjustment = alreadyHeld ? 2 : 0;
            // ⚡ v13.316 (ИИ п.5): оспариваемый КЛЮЧЕВОЙ гекс притягивает
            //    защитников (отбить и держать), а не отпугивает, как обычный.
            const keyThreatened = threat.threatenedKeys.has(`${Number(objective.col)},${Number(objective.row)}`);
            const contactAdjustment = contestedByPlayer ? (keyThreatened ? Math.round(6 * difficultyScale) : -4) : 0;
            // ⚡ v13.257: не скучиваться. Свои на целевом гексе — сильный минус,
            //    на соседних — слабый: подход идёт соседними гексами, а не
            //    колонной в одну точку.
            const key = `${Number(objective.col)},${Number(objective.row)}`;
            const sameHex = operationalAIHexFriendlyCount(key, unit);
            const stance = operationalAIDoctrineStance(doctrine);
            // ⚡ v13.257 (итерация 15): цена скученности мягкая и не отменяет задачу.
            //    Позиция (ПТО, ДОТ, два взвода) — нормально; штраф растёт только
            //    за плотные гексы (выше комфортного числа), и тогда идём соседним гексом.
            const stackedPenalty = sameHex <= stance.stackComfort ? sameHex * 2 : 6 + (sameHex - stance.stackComfort) * 10;
            const neighbours = operationalAIAdjacentFriendlyCount(Number(objective.col), Number(objective.row), unit);
            const neighbourPenalty = stance.cautious ? neighbours * 2 : neighbours * 0.5;
            // Осторожный режим обходит гексы под залпом и не лезет под орудия.
            const bracketed = stance.cautious && operationalAIHexUnderPlayerFire(key) ? 25 : 0;
            const underGuns = stance.cautious && (typeof isArmoredUnit === 'function' && isArmoredUnit(unit)) &&
                operationalAIHexUnderPlayerGuns(Number(objective.col), Number(objective.row)) ? 20 : 0;
            const score = route.length + used * 3 - importance + garrisonAdjustment + contactAdjustment
                + stackedPenalty + neighbourPenalty + bracketed + underGuns - (taskPriority || 0)
                - (keyThreatened ? Math.round(5 * difficultyScale) : 0);
            if (!best || score < best.score) best = { objective, route, score, planStep };
        };
        targets.objectives.forEach(objective => consider(objective, 0, null));
        // ⚡ v13.257 (п.3): потерянный контакт — задача разведки. Штаб не
        //    стреляет по пустому гексу, а посылает туда разведку: если противник
        //    ушёл — точка закрыта, если стоит — он будет обнаружен и станет целью.
        //    Линейным взводам это низкий приоритет: они идут туда, только если своих задач нет.
        if (unitRole === 'recon' || unitRole === 'infantry' || unitRole === 'mobile') {
            const contactPriority = unitRole === 'recon' ? OPERATIONAL_AI_CONTACT_RECON_PRIORITY : OPERATIONAL_AI_CONTACT_LINE_PRIORITY;
            (targets.remembered || []).forEach(contact => consider({ col: contact.col, row: contact.row,
                objectiveId: contact.objectiveId, kind: 'contact', label: contact.label, lastKnown: true }, contactPriority, null));
        }
        // ⚡ v13.258 (оп.п.7): ПОДКРЕПЛЕНИЕ НА ОСПАРИВАЕМЫЙ ГЕКС. Идущий бой
        //    важнее обычной задачи: пехота, броня и разведка идут туда, где уже
        //    дерётся свой взвод, и вступают в тот же бой подкреплением. Ключевые
        //    гексы с противником игроком притягиваются сильнее прочих целей.
        if (unitRole === 'recon' || unitRole === 'infantry' || unitRole === 'mobile') {
            ((campaign.activeBattles) || []).forEach(battle => {
                if (!battle || !battle.hexKey) return;
                const botNames = battle.enemyUnitNames ||
                    (battle.enemySquads || []).map(sq => sq && sq.opUnitName).filter(Boolean);
                const inBattle = (botNames || []).some(name =>
                    (campaign.enemyOpUnits || []).some(u => u && u.name === name && !u.isDestroyed));
                if (!inBattle) return;
                const parts = String(battle.hexKey).split(',').map(Number);
                if (!Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return;
                const reinforceId = `reinforce:${battle.id || battle.hexKey}`;
                if ((objectiveUse[reinforceId] || 0) >= 4) return;
                consider({ col: parts[0], row: parts[1], objectiveId: reinforceId, kind: 'reinforce',
                    label: 'Подкрепление: идущий бой', strategyTask: true, taskKind: 'reinforce' }, 12, null);
            });
        }
        // ⚡ v13.316 (ИИ п.5): КОНТРАТАКА НА ПРОРЫВ. Видимый враг на ключевом
        //    гексе / в тылу / у удерживаемого ключевого гекса — ближайшая
        //    подвижная часть идёт бить именно его, а не по дальней цели.
        //    Потолок — 3 участника на гекс прорыва (без скучивания).
        if (unitRole === 'mobile' || unitRole === 'infantry' || unitRole === 'recon') {
            (threat.breakthroughs || []).forEach(bt => {
                if ((objectiveUse[bt.objectiveId] || 0) >= 3) return;
                const d = operationalAIDistanceHexes(unit.col, unit.row, bt.col, bt.row);
                consider({ col: bt.col, row: bt.row, objectiveId: bt.objectiveId, kind: 'counterattack',
                    label: bt.label, strategyTask: true, taskKind: 'counterattack' }, d <= 4 ? Math.round(16 * difficultyScale) : Math.round(9 * difficultyScale), null);
            });
            threat.threatened.filter(h => h.enemyDistance === 0).forEach(hex => {
                const cid = `counter:${hex.col},${hex.row}`;
                if ((objectiveUse[cid] || 0) >= 3) return;
                const d = operationalAIDistanceHexes(unit.col, unit.row, hex.col, hex.row);
                consider({ col: hex.col, row: hex.row, objectiveId: cid, kind: 'counterattack',
                    label: 'Контратака: отбить ключевой гекс', strategyTask: true, taskKind: 'counterattack' }, d <= 4 ? Math.round(16 * difficultyScale) : Math.round(9 * difficultyScale), null);
            });
        }
        if (unitRole === 'sapper') targets.visible.filter(target => target && !target.isDestroyed &&
            (isStaticOpUnit(target) || target.isDugIn || (typeof getOpHexTypes === 'function' && getOpHexTypes(target.col,target.row).some(type => /trenches|fortification|bunker/.test(String(type)))) || (target.squads || []).some(s => s && (s.fixedTacticalPosition || s.isDugIn || s.inTrench))))
            .forEach(target => consider({col:Number(target.col),row:Number(target.row),objectiveId:'sapper-fort-'+target.col+','+target.row,kind:'fortification',name:target.name},18,null));
        // Броня ищет не точку прорыва, а пехоту, за которой идти, если впереди ПТО.
        const escort = operationalAIEscortInfantryForArmor(unit, best && best.objective, targets.visible);
        if (escort) {
            let escortRoute = [];
            try { escortRoute = getRouteToTarget(Number(unit.col), Number(unit.row), escort.objective.col, escort.objective.row, unit) || []; } catch (e) {}
            if (escortRoute.length) {
                unit.enemyAIEscortFor = escort.leader.name;
                best = { objective: escort.objective, route: escortRoute, score: (best ? best.score : 0) - 2, planStep: best ? best.planStep : null };
            }
        } else if (unit.enemyAIEscortFor) {
            unit.enemyAIEscortFor = null;
        }
        const routeTask = operationalAIPlanRouteTask(unit, doctrine);
        if (routeTask) consider(routeTask.objective, 8, routeTask.planStep);
        strategyTasks.filter(task => task.role === unitRole &&
            (objectiveUse[task.objective.objectiveId] || 0) < task.capacity).forEach(task =>
            consider(task.objective, task.priority, null));

        // ⚡ v13.318 (п.17, сложность «Сложная»): разведка без задачи уходит
        //    вскрывать оборону к целям сценария, а броня без задачи не сидит —
        //    выдвигается общим наступлением к ближайшей цели (подступы —
        //    кольцом standoff, как обычно).
        // ⚡ v13.319 (п.8): роли разнесены по сложности — разведка боем уже
        //    на «Средней» (level>=1), броня без задачи — только на «Сложной».
        if (!best && operationalAIDifficultyLevel() >= 1) {
            const isArmorUnit = (typeof isArmoredUnit === 'function' && isArmoredUnit(unit));
            if (unitRole === 'recon' || (isArmorUnit && operationalAIDifficultyLevel() === 2)) {
                const objs = (targets.objectives || []).filter(o => o && Number.isFinite(Number(o.col)) && Number.isFinite(Number(o.row)));
                if (objs.length) {
                    let nearest = objs[0], nd = Infinity;
                    objs.forEach(o => {
                        const d = getOpHexDistance(Number(unit.col), Number(unit.row), Number(o.col), Number(o.row));
                        if (d < nd) { nd = d; nearest = o; }
                    });
                    if (nearest && nd > 0) consider({
                        col: Number(nearest.col), row: Number(nearest.row),
                        objectiveId: nearest.objectiveId || `hard-probe:${nearest.col},${nearest.row}`,
                        kind: unitRole === 'recon' ? 'probe' : 'objective',
                        label: unitRole === 'recon' ? 'Разведка боем: вскрыть оборону' : 'Наступление брони'
                    }, 4, null);
                }
            }
        }
        const selected = best && best.objective;
        previousByUnit.set(unit, unit.enemyAI || null);
        const selectedIsRoute = !!(selected && routeTask && selected.objectiveId === routeTask.objective.objectiveId);
        const selectedIsGarrison = !!(selected && selected.strategyTask && String(selected.objectiveId).startsWith('garrison:'));
        const selectedIsReserve = !!(selected && selected.strategyTask && String(selected.objectiveId).startsWith('garrison:reserve_'));
        // ⚡ v13.257: тип задачи берём из данных (taskKind), а не из имени гекса.
        const selectedTaskKind = (selected && selected.taskKind) || '';
        const selectedIsScreen = selectedTaskKind === 'screen' || selectedTaskKind === 'reserve';
        let orderType = 'hold';
        if (selectedIsRoute) orderType = 'move';
        else if (selectedIsGarrison) orderType = selectedIsReserve || selectedIsScreen ? 'defend' :
            (Number(unit.col) === Number(selected.col) && Number(unit.row) === Number(selected.row) ? 'dig_in' : 'defend');
        else if (selected) orderType = targets.visible.some(enemy => enemy && !enemy.isDestroyed &&
            Number(enemy.col) === Number(selected.col) && Number(enemy.row) === Number(selected.row)) ? 'attack' : 'move';
        // ⚡ v13.316 (ИИ п.5): отряд уже стоит на угрожаемом ключевом гексе и
        //    врага прямо на гексе нет — окапываться на месте.
        if (selected && orderType !== 'attack' && Number(unit.col) === Number(selected.col) && Number(unit.row) === Number(selected.row) &&
            threat.threatenedKeys.has(`${Number(unit.col)},${Number(unit.row)}`)) orderType = 'dig_in';
        // ⚡ v13.257 (п.2): разведка впереди наступления. Пока опорные точки
        //    игрока не вскрыты, разведвзвод выдвигается первым (флаг
        //    reconAhead в задании): он вскрывает ПТО и ДОТы, а линейные взводы
        //    подтягиваются за ним. Тип приказа остаётся 'move' — исполнение
        //    идёт тем же маршем, меняется только порядок и приоритет.
        //    v13.257 (п.3): если видимых целей нет, но есть потерянный контакт,
    //    разведка идёт проверять именно его последнее известное место.
    const reconAhead = unitRole === 'recon' && !targets.visible.length && !!selected;
        const assignment = {
            unitName: unit.name, role: unitRole, objectiveId: selected ? selected.objectiveId : null, orderType,
            strategyId: doctrine ? doctrine.strategyId : null,
            ...(selected ? { targetHex: { col: Number(selected.col), row: Number(selected.row) } } : {}),
            ...(selected && selected.strategyTask ? { planTarget: { col: selected.col, row: selected.row, id: selected.objectiveId,
                taskKind: selected.taskKind || '' } } : {}),
            ...(best && best.planStep !== null && best.planStep !== undefined ? { planStep: best.planStep, routeId: selectedIsRoute ? routeTask.routeId : doctrine.strategyId } : {}),
            ...(reconAhead ? { reconAhead: true } : {}),
            ...(selected && selected.taskKind === 'counterattack' ? { counterattack: true } : {}),
            ...(selected && selected.lastKnown ? { verifyContact: true, lastKnownContactId: selected.objectiveId } : {})
        };
        unit.enemyAI = assignment;
        if (selected) objectiveUse[selected.objectiveId] = (objectiveUse[selected.objectiveId] || 0) + 1;
        assignments.push(assignment);
    });
    eligible.filter(unit => !operationalAIRoleCanAdvance(operationalAIRole(unit))).forEach(unit => {
        previousByUnit.set(unit, unit.enemyAI || null);
        const role = operationalAIRole(unit);
        unit.enemyAI = { unitName: unit.name, role, objectiveId: null,
            orderType: role === 'artillery' ? 'shoot' : role === 'anti_armor' ? 'defend' : 'hold',
            strategyId: doctrine ? doctrine.strategyId : null };
        assignments.push(unit.enemyAI);
    });
    // ⚡ v13.257 (итерация 18, оп.п.3): БТР везёт десант к ЦЕЛИ ДЕСАНТА.
    //    Севший в машину взвод скрыт и в планировании не участвует, поэтому машина
    //    берёт его задачу на себя (цель известна из последнего плана взвода) — иначе десант
    //    едет туда, куда ехала бы машина без него.
    (assignments || []).forEach(assignment => {
        const carrier = (campaign.enemyOpUnits || []).find(u => u && u.name === assignment.unitName);
        if (!carrier || carrier.embarkedInBtr) return;
        const passenger = carrier.embarkedUnit
            ? (campaign.enemyOpUnits || []).find(u => u && u.name === carrier.embarkedUnit)
            : (carrier.embarkedUnitId != null ? (campaign.enemyOpUnits || [])[Number(carrier.embarkedUnitId)] : null);
        if (!passenger) return;
        const carried = passenger.enemyAI || {};
        const target = carried.planTarget || carried.targetHex || null;
        if (!target || target.col == null || target.row == null) return;
        carrier.enemyAI = { ...assignment,
            carriedUnit: passenger.name,
            objectiveId: carried.objectiveId || assignment.objectiveId,
            planTarget: { col: Number(target.col), row: Number(target.row),
                id: (carried.planTarget && carried.planTarget.id) || carried.objectiveId || null,
                taskKind: (carried.planTarget && carried.planTarget.taskKind) || '',
                carried: true },
            orderType: 'move'
        };
        const index = assignments.indexOf(assignment);
        if (index >= 0) assignments[index] = carrier.enemyAI;
    });
    const radioAssignments = operationalAIAllocateRadios(assignments, previousByUnit, doctrine);
    campaign.enemyAIState = {
        version: 1,
        plannedTurn: Number(campaign.currentTurn) || 1,
        stance: doctrine ? doctrine.mode : 'balanced',
        strategyId: doctrine ? doctrine.strategyId : null,
        strategyLabel: doctrine ? doctrine.label : null,
        assignments,
        orders: assignments.map(assignment => ({ unitName: assignment.unitName, role: assignment.role,
            type: assignment.orderType || 'hold', objectiveId: assignment.objectiveId,
            ...(assignment.verifyContact ? { verifyContact: true } : {}),
            target: assignment.targetHex ? { col: assignment.targetHex.col, row: assignment.targetHex.row } :
                assignment.planTarget ? { col: assignment.planTarget.col, row: assignment.planTarget.row } : null,
            issuedTurn: Number(assignment.commandIssuedTurn) || Number(campaign.currentTurn) || 1,
            readyTurn: Number(assignment.commandReadyTurn) || Number(campaign.currentTurn) || 1,
            delivery: assignment.commandMethod || 'radio', radioAssigned: !!assignment.radioAssigned })),
        radioAssignments
    };
    return assignments;
}

// ⚡ v13.257 (итерация 18, оп.п.2): РАССРЕДОТОЧЕННЫЙ ПОДХОД К ЦЕЛИ.
//    Раньше все взводы брали один и тот же гекс цели и шли к нему одним
//    маршрутом — в итоге до 9 взводов в одном гексе и атака с одной стороны. Теперь:
//    • гекс цели берут, пока там есть место (не больше комфортного числа своих);
//    • остальные занимают СОСЕДНИЕ гексы с разных сторон (выбираются по наименьшей
//      скученности и короткому маршруту) — подход получается с разных направлений;
//    • накрытый залпом гекс не занимают, если есть свободный соседний.
function operationalAISpreadDestinations(col, row) {
    const out = [{ col: Number(col), row: Number(row), ring: 0 }];
    if (typeof getOpHexNeighbors !== 'function') return out;
    let neighbors = [];
    try { neighbors = getOpHexNeighbors(Number(col), Number(row)) || []; } catch (e) { neighbors = []; }
    neighbors.forEach(nb => {
        if (!nb) return;
        const c = Number(nb.col !== undefined ? nb.col : (Array.isArray(nb) ? nb[0] : NaN));
        const r = Number(nb.row !== undefined ? nb.row : (Array.isArray(nb) ? nb[1] : NaN));
        if (!Number.isFinite(c) || !Number.isFinite(r)) return;
        out.push({ col: c, row: r, ring: 1 });
    });
    return out;
}

function operationalAIChooseTarget(unit, targets, assignment) {
    const role = assignment && assignment.role || operationalAIRole(unit);
    // ⚡ v13.316 (ИИ п.5): враг на ключевом гексе сценария — цель номер один.
    const objectiveHexSet = new Set((targets.objectives || []).map(o => `${Number(o.col)},${Number(o.row)}`));
    const candidates = targets.visible.map(target => ({ target, kind: 'contact',
        priority: objectiveHexSet.has(`${Number(target.col)},${Number(target.row)}`) ? -6 - 4 * operationalAIDifficultyLevel() : -2 }))
        .concat(targets.objectives.filter(objective => assignment && assignment.objectiveId === objective.objectiveId)
            .map(target => ({ target, kind: 'objective', priority: 0 })))
        .concat(assignment && assignment.planTarget ? [{
            target: { col: assignment.planTarget.col, row: assignment.planTarget.row, objectiveId: assignment.planTarget.id },
            kind: 'plan', priority: -1
        }] : []);
    if (!operationalAIRoleCanAdvance(role) && role !== 'anti_armor') return null;
    if (role === 'anti_armor' && !targets.visible.some(target => isArmoredUnit(target))) return null;
    let best = null;
    let stance = { stackComfort: 2 };
    try { stance = operationalAIDoctrineStance(operationalAIEnsureStrategy()); } catch (e) { stance = { stackComfort: 2 }; }
    const comfort = Math.max(1, Number(stance.stackComfort) || 2);
    candidates.forEach(candidate => {
        if (role === 'anti_armor' && candidate.kind === 'contact' && !isArmoredUnit(candidate.target)) return;
        const distance = operationalAIUnitDistance(unit, candidate.target);
        const destinations = operationalAISpreadDestinations(candidate.target.col, candidate.target.row);
        // ⚡ v13.258 (оп.п.6): БРОНЕ — ПОДСТУП НА ДАЛЬНОСТИ. Раньше у брони
        //    были только гексы в кольце 0–1 вокруг цели, а зона ПТО/танков
        //    игрока (3 гекса) отсекала их все — танк/БТР противника просто
        //    стоял, даже когда игрок въезжал к нему на территорию. Теперь
        //    броня занимает рубеж на дистанции standoff+1: вне зоны орудий,
        //    но в пределах марша — и работает по цели с безопасной дистанции.
        if (typeof isArmoredUnit === 'function' && isArmoredUnit(unit)) {
            const standoff = OPERATIONAL_AI_ARMOR_STANDOFF + 1;
            const have = new Set(destinations.map(d => `${d.col},${d.row}`));
            try {
                const grid = (appData.campaign && appData.campaign.opMapGrid) || {};
                Object.keys(grid).forEach(hexKey => {
                    const parts = String(hexKey).split(',').map(Number);
                    if (!Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return;
                    const d = getOpHexDistance(parts[0], parts[1],
                        Number(candidate.target.col), Number(candidate.target.row));
                    if (d < standoff || d > standoff + 1) return;
                    const key = `${parts[0]},${parts[1]}`;
                    if (have.has(key)) return;
                    have.add(key);
                    destinations.push({ col: parts[0], row: parts[1], ring: d });
                });
            } catch (e) { console.warn('armor standoff destinations:', e && e.message); }
        }
        destinations.forEach(destination => {
            const key = `${destination.col},${destination.row}`;
            const crowd = operationalAIHexFriendlyCount(key, unit);
            // Гекс цели берут, пока там есть место; соседние — только как подход.
            //    Исключение — гекс с противником: там начинается бой, и взвод уходит
            //    в тактическую сцену, не оставаясь стоять стопкой на карте.
            const isContact = candidate.kind === 'contact';
            if (destination.ring > 0 && crowd >= comfort) return;
            if (destination.ring === 0 && !isContact && crowd >= comfort + 1) return;
            const verdict = operationalAIHexAcceptable(unit, destination.col, destination.row);
            const ownKey = `${Number(unit.col)},${Number(unit.row)}`;
            // ⚡ v13.258 (оп.п.6): неприемлемый гекс — ШТРАФ, а не стоп.
            //    Раньше зона ПТО/танков игрока или память об огне отсекали
            //    ВСЕ подступы брони к цели (в кольце 0–1 гекса от игрока их
            //    и так не было свободных) — и броня противника простаивала.
            //    Активный залп ('shelled') по-прежнему не входим ни для кого.
            let verdictPenalty = 0;
            if (!verdict.ok && ownKey !== key) {
                if (verdict.reason === 'shelled') return;
                verdictPenalty = verdict.reason === 'guns' ? 14
                    : verdict.reason === 'recent-contact' ? 10
                    : verdict.reason === 'remembered-fire' ? 8 : 6;
            }
            let route = [];
            try { route = getRouteToTarget(Number(unit.col), Number(unit.row), destination.col, destination.row, unit) || []; }
            catch (e) { return; }
            const toTarget = destination.ring === 0 ? distance : getOpHexDistance(Number(unit.col), Number(unit.row), destination.col, destination.row);
            if (toTarget > 0 && !route.length) return;
            // Найти гекс цели выгоднее (там бой), но толпа и обход стоят дорого.
            const score = candidate.priority + toTarget + route.length * 0.05 + crowd * 3.5 + destination.ring * 0.6 +
                (verdict.ok ? 0 : verdictPenalty);
            if (!best || score < best.score) best = { ...candidate, score, route,
                destCol: destination.col, destRow: destination.row, destKey: key, destRing: destination.ring };
        });
    });
    return best;
}

function operationalAIUnitStrength(unit) {
    if (!unit || unit.isDestroyed || unit.isSurrendered) return 0;
    let strength = 0;
    const squads = (typeof operationalAmmoSquads === 'function') ? operationalAmmoSquads(unit) : (unit.squads || []);
    squads.forEach(squad => (squad && squad.fighters || []).forEach(fighter => {
        if (fighter && Number(fighter.hp) > 0 && !fighter.isAway) strength += Number(fighter.hp) > 1 ? Number(fighter.hp) : 1;
    }));
    if (unit.isGroup) strength += (unit.vehicleList || []).filter(vehicle => vehicle && !vehicle.isDestroyed && !vehicle.destroyed).length * 8;
    else if (isArmoredUnit(unit)) strength += 8;
    if (operationalAIRole(unit) === 'artillery') strength *= 0.75;
    return strength;
}

function operationalAIUnitCasualtyRatio(unit) {
    if (!unit) return 0;
    let fighters = [];
    const squads = typeof operationalAmmoSquads === 'function' ? operationalAmmoSquads(unit) : (unit.squads || []);
    (squads || []).forEach(squad => {
        if (!squad || squad.isSignalSquad || squad.isSurrendered || squad.status === 'surrendered' || squad.isDestroyed || !Array.isArray(squad.fighters)) return;
        fighters.push(...squad.fighters.filter(fighter => fighter && !fighter.isSignalman));
    });
    const living = fighters.filter(fighter => Number(fighter.hp) > 0).length;
    const recordedInitial = Number(unit.operationalInitialStrength);
    const initial = Math.max(fighters.length, Number.isFinite(recordedInitial) && recordedInitial > 0 ? recordedInitial : 0);
    return initial > 0 ? Math.max(0, Math.min(1, 1 - living / initial)) : 0;
}

// ⚡ v13.257: ОБЩИЙ ОТХОД ДЛЯ ОБЕИХ ФРАКЦИЙ.
//    Раньше отход был привязан к фракции BeVe, доктрине beve_defense и
//    жёстко заданному гексу 2,7, а маршрут брался из констант
//    [[3,5],[4,5],[5,6],[4,7]]. Теперь:
//      • порог давления одинаков для любой фракции и любой оборонительной
//        (и не только) доктрины — решает соотношение сил, дух и потери;
//      • уходить разрешено с любой позиции, а не только с 2,7;
//      • гексы отхода берутся из доктрины (plan.retreatHexes), а при их
//        отсутствии — из своей зоны размещения по данным сценария.
//    Решение остаётся честным: видны только обнаруженные цели (visibleTargets),
//    позиции в тумане не читаются.

// Кандидаты отхода: сначала доктрина, затем тыл из данных сценария.
function operationalAIRetreatHexes(unit, doctrine) {
    const campaign = (appData && appData.campaign) || {};
    const scenario = campaign.scenario;
    const points = [];
    // Источник важен: линия отхода из доктрины — приказ командира, она
    // приоритетнее автоматически выведенного второго эшелона.
    const add = (col, row, source) => {
        const c = Number(col), r = Number(row);
        if (!operationalAIHexOk(scenario, c, r)) return;
        if (Number(c) === Number(unit.col) && Number(r) === Number(unit.row)) return;
        if (points.some(point => point.col === c && point.row === r)) return;
        points.push({ col: c, row: r, source });
    };
    ((doctrine && doctrine.plan && doctrine.plan.retreatHexes) || []).forEach(point => Array.isArray(point) && add(point[0], point[1], 'doctrine'));
    // Резерв из данных: тыл своей зоны размещения и второй эшелон от текущей позиции.
    operationalAIEnemyRearHexes().forEach(point => add(point.col, point.row, 'rear'));
    const echelon = operationalAISecondEchelonHex({ col: unit.col, row: unit.row });
    if (echelon) add(echelon.col, echelon.row, 'echelon');
    return points;
}

function operationalAIRetreatTask(unit, doctrine, visibleTargets) {
    if (!unit || !doctrine || !unit.enemyAI) return null;
    const campaign = (appData && appData.campaign) || {};
    const alreadyRetreating = !!unit.enemyAIForcedRetreat;
    // Уже уходит: доводим марш до выбранной точки.
    if (alreadyRetreating && unit.enemyAIRetreatTarget) {
        const retreatTarget = unit.enemyAIRetreatTarget;
        if (Number(unit.col) === Number(retreatTarget.col) && Number(unit.row) === Number(retreatTarget.row)) {
            unit.enemyAIForcedRetreat = false;
            unit.enemyAIRetreatTarget = null;
            return null;
        }
        let retreatRoute = [];
        try { retreatRoute = getRouteToTarget(Number(unit.col), Number(unit.row), Number(retreatTarget.col), Number(retreatTarget.row), unit) || []; } catch (e) {}
        return retreatRoute.length ? { target: retreatTarget, route: retreatRoute } : { waiting: true };
    }
    // Не уходит отряд, который не может двигаться сам (тыловой/штабной), и
    // тот, кому запрещено покидать позицию приказом «держать до конца».
    const role = typeof operationalAIRole === 'function' ? operationalAIRole(unit) : 'infantry';
    if (!operationalAIRoleCanAdvance(role)) return null;
    const nearbyEnemies = (visibleTargets || []).filter(enemy => operationalAIUnitDistance(unit, enemy) <= 2);
    if (!nearbyEnemies.length) return null;
    const allies = (campaign.enemyOpUnits || []).filter(friend => friend && friend !== unit &&
        !friend.isDestroyed && !friend.isSurrendered && !operationalUnitInTacticalBattle(friend) &&
        operationalAIUnitDistance(unit, friend) <= 2);
    const ourStrength = operationalAIUnitStrength(unit) + allies.reduce((sum, friend) => sum + operationalAIUnitStrength(friend), 0);
    const enemyStrength = nearbyEnemies.reduce((sum, enemy) => sum + operationalAIUnitStrength(enemy), 0);
    const enemyArmor = nearbyEnemies.some(enemy => isArmoredUnit(enemy));
    const morale = typeof getOperationalMorale === 'function' &&
        (typeof isOperationalMoraleUnit !== 'function' || isOperationalMoraleUnit(unit))
        ? Number(getOperationalMorale(unit)) : 100;
    const casualtyRatio = operationalAIUnitCasualtyRatio(unit);
    const lowMorale = morale <= 40;
    const heavyLosses = casualtyRatio >= 0.4;
    const criticalLosses = casualtyRatio >= 0.6;
    const outnumbered = enemyStrength > ourStrength;
    const severePressure = enemyStrength >= Math.max(1, ourStrength) * 1.4 ||
        (enemyArmor && enemyStrength >= Math.max(1, ourStrength) * 1.1) ||
        (nearbyEnemies.length >= allies.length + 2 && outnumbered) ||
        (nearbyEnemies.length > 0 && lowMorale && enemyStrength >= Math.max(1, ourStrength) * 0.85) ||
        (nearbyEnemies.length > 0 && heavyLosses && enemyStrength >= Math.max(1, ourStrength) * 0.8) ||
        (nearbyEnemies.length > 0 && criticalLosses);
    if (!severePressure) return null;
    // Точка отхода: ближайшая безопасная из данных доктрины/сценария.
    const candidates = operationalAIRetreatHexes(unit, doctrine)
        .filter(point => !nearbyEnemies.some(enemy => Number(enemy.col) === point.col && Number(enemy.row) === point.row))
        .map(point => {
            let route = [];
            try { route = getRouteToTarget(Number(unit.col), Number(unit.row), point.col, point.row, unit) || []; } catch (e) {}
            const unsafe = route.some(step => (campaign.opUnits || []).some(enemy => enemy && !enemy.isDestroyed &&
                Number(enemy.col) === Number(step.col) && Number(enemy.row) === Number(step.row)));
            // Приоритет источников: приказ доктрины, затем тыл своей зоны
            // размещения, затем выведенный второй эшелон.
            const rank = point.source === 'doctrine' ? 0 : point.source === 'rear' ? 1 : 2;
            return { ...point, route, unsafe, rank };
        }).filter(point => !point.unsafe && point.route.length)
        .sort((a, b) => a.rank - b.rank || a.route.length - b.route.length);
    // Уходить некуда — держим позицию и не тратим ход на пустой манёвр.
    if (!candidates.length) return null;
    const target = candidates[0];
    unit.enemyAIForcedRetreat = true;
    unit.enemyAIRetreatTarget = { col: target.col, row: target.row };
    unit.enemyAI.retreatStartedTurn = Number(campaign.currentTurn) || 1;
    unit.enemyAI.retreatFromHex = { col: Number(unit.col), row: Number(unit.row) };
    unit.enemyAI.orderType = 'retreat';
    const reason = criticalLosses ? 'критические потери'
        : lowMorale ? 'низкий боевой дух'
        : heavyLosses ? 'тяжёлые потери при локальном давлении'
        : 'локальное превосходство атакующего';
    try {
        log(`🏃 ${doctrine.faction || 'ИИ'}: ${unit.name} оставляет гекс ${unit.col},${unit.row} — ${reason}; ` +
            `соотношение сил ${Math.round(enemyStrength)}:${Math.round(ourStrength)}, дух ${Math.round(morale)}/100, ` +
            `потери ${Math.round(casualtyRatio * 100)}%. Отход на ${target.col},${target.row}.`);
    } catch (e) {}
    return { target, route: target.route };
}

function operationalAIAmmoAllowsShot(unit, target, distance) {
    if (!unit || typeof operationalAmmoSquads !== 'function') return true;
    const tracked = operationalAmmoSquads(unit).filter(squad => squad && Array.isArray(squad.fighters) &&
        squad.fighters.some(fighter => fighter && Number(fighter.hp) > 0) &&
        (squad.ammoSmall !== undefined || squad.ammoOrdnance !== undefined));
    if (!tracked.length) return true;
    const kind = isArmoredUnit(target) ? 'ordnance' : 'small';
    let available = 0;
    try { available = typeof unitOperationalAmmoTotal === 'function' ? unitOperationalAmmoTotal(unit, kind) : 0; } catch (e) {}
    // Always preserve the final round; operational fire must not drain a unit
    // completely: a real supply convoy may be delayed, intercepted or out of stock.
    if (available <= 1) return false;
    const reserve = unit.ammoReserve || {};
    const initial = Number(reserve[`initial${kind}`]) || 0;
    if (initial > 0 && available <= Math.max(2, initial * 0.2) && distance > 1) return false;
    return true;
}

function operationalAIImproveDefensivePosition(unit, doctrine, visibleTargets) {
    // ⚡ v13.257: окапывание доступно любой оборонительной доктрине любой
    //    фракции. Гекс заслона отличаем по типу задачи из данных (taskKind),
    //    а не по имени цели screen_2_7.
    const taskKind = String((unit.enemyAI && unit.enemyAI.planTarget && unit.enemyAI.planTarget.taskKind) || '');
    const defenceMode = !doctrine || doctrine.mode === 'defense' || /defen[cs]e|defense|оборон/i.test(String(doctrine.strategyId || ''));
    const planTarget = unit && unit.enemyAI && unit.enemyAI.planTarget;
    const onGarrisonHex = !!(planTarget && String(planTarget.id || '').startsWith('garrison:') && taskKind !== 'screen' && taskKind !== 'reserve' &&
        Number(planTarget.col) === Number(unit.col) && Number(planTarget.row) === Number(unit.row));
    // ⚡ v13.316 (ИИ п.5): угрожаемый ключевой гекс окапывается в ЛЮБОЙ доктрине —
    //    оборона ключевых точек не ждёт оборонительной стратегии.
    let onThreatenedKey = false;
    if (!onGarrisonHex && unit && typeof operationalAIThreatAnalysis === 'function') {
        try { onThreatenedKey = operationalAIThreatAnalysis(operationalAITargets(), doctrine).threatenedKeys.has(`${Number(unit.col)},${Number(unit.row)}`); } catch (e) {}
    }
    if (!unit || operationalAIRole(unit) !== 'infantry' || !unit.enemyAI ||
        (!defenceMode && !onThreatenedKey) || (!onGarrisonHex && !onThreatenedKey) || Number(unit.ap) <= 0) return false;
    // ⚡ v13.316: на угрожаемом ключевом гексе копаем, пока враг не в контакте (дистанция 1).
    const closeLimit = onThreatenedKey && !onGarrisonHex ? 1 : 2;
    if ((visibleTargets || []).some(enemy => operationalAIUnitDistance(unit, enemy) <= closeLimit)) {
        unit.enemyAIDigProgress = 0;
        return false;
    }
    const key = `${unit.col},${unit.row}`;
    if (unit.enemyAIDigHex && unit.enemyAIDigHex !== key) unit.enemyAIDigProgress = 0;
    unit.enemyAIDigHex = key;
    const grid = appData.campaign.opMapGrid || (appData.campaign.opMapGrid = {});
    const cell = grid[key] || (grid[key] = { types: ['grass'], markers: [] });
    if (Array.isArray(cell)) grid[key] = { types: cell, markers: [] };
    if (!Array.isArray(grid[key].markers)) grid[key].markers = [];
    // ⚡ v13.257 (п.3): не копать там, где только что видели противника. Если
    //    отряд ушёл только что или виден с гекса, работа под огнём погубит взвод.
    if ((visibleTargets || []).some(enemy => operationalAIUnitDistance(unit, enemy) <= (onThreatenedKey && !onGarrisonHex ? 1 : 3))) return false;
    if (typeof operationalAIKnownContactHexes === 'function') {
        const shelled = operationalAIKnownContactHexes(1).some(contact => contact.state === 'lost' &&
            getOpHexDistance(contact.col, contact.row, Number(unit.col), Number(unit.row)) <= 1);
        if (shelled) return false;
    }
    if (grid[key].markers.includes('trenches')) { unit.enemyAIDigProgress = 0; return false; }
    unit.enemyAIDigProgress = Number(unit.enemyAIDigProgress) || 0;
    unit.ap = 0;
    unit.enemyAIDigProgress++;
    if (unit.enemyAIDigProgress < 3) {
        try { log(`🧠 ${unit.name} укрепляет оборонительную позицию (${unit.enemyAIDigProgress}/3).`); } catch (e) {}
        return true;
    }
    if (typeof markOperationalMarkerOwner === 'function') markOperationalMarkerOwner(key, 'trenches', unit);
    else if (!grid[key].markers.includes('trenches')) grid[key].markers.push('trenches');
    try { if (typeof grantTrenchPoints === 'function' && typeof countSquadsForHexEdit === 'function') grantTrenchPoints(key, countSquadsForHexEdit(unit), unit.name, true); } catch (e) {}
    unit.enemyAIDigProgress = 0;
    try { log(`🕳️ ${unit.name} подготовил окопы на оборонительном гексе (${key}).`); } catch (e) {}
    try { saveData(); } catch (e) {}
    try { redrawOperationalMap(); } catch (e) {}
    return true;
}

function operationalAIArtilleryHasAmmo(unit) {
    if (!unit || typeof operationalAmmoSquads !== 'function') return true;
    const tracked = operationalAmmoSquads(unit).filter(squad => squad && Array.isArray(squad.fighters) &&
        squad.fighters.some(fighter => fighter && Number(fighter.hp) > 0) && squad.ammoOrdnance !== undefined);
    if (!tracked.length) return true;
    let available = 0;
    try { available = typeof unitOperationalAmmoTotal === 'function' ? unitOperationalAmmoTotal(unit, 'ordnance') : 0; } catch (e) {}
    if (available <= 1) return false;
    const initial = Number((unit.ammoReserve || {}).initialordnance) || 0;
    return !initial || available > Math.max(2, initial * 0.2);
}

function operationalAIIsValidEnemy(unit) {
    return !!(unit && !unit.embarkedInBtr && !unit.hidden && unit.col != null && unit.row != null && !unit.isDestroyed && !unit.isSurrendered && !isOpUnitWipedOut(unit) &&
        !isStaticOpUnit(unit) && !operationalUnitInTacticalBattle(unit) &&
        Number.isFinite(Number(unit.col)) && Number.isFinite(Number(unit.row)) && Number(unit.ap) > 0);
}

// ⚡ v13.257: огонь по готовности артиллерии ИИ — ровно те же ограничения, что
//    у игрока: только обнаруженные цели, только зона видимости (3 гекса),
//    только прямая видимость, только при наличии снарядов. Дальний навесной
//    огонь по гексу — отдельная артиллерийская фаза (planEnemyArtilleryFire).
function operationalAIArtilleryFire(unit, visibleTargets) {
    if (!unit || unit.firedThisTurn || operationalUnitInTacticalBattle(unit)) return false;
    if (typeof operationalFireAtWillRange !== 'function') return false;
    const range = operationalFireAtWillRange(unit);
    const isSau = unit.type === 'sau_battery' || /САУ/i.test(String(unit.name || ''));
    const isMortar = typeof isMortarUnit === 'function' && isMortarUnit(unit);
    const hasAT = typeof hasAtGunWeapons === 'function' && hasAtGunWeapons(unit);
    const candidates = (visibleTargets || []).filter(target => target && !target.isDestroyed && !target.isSurrendered &&
        !target.embarkedInBtr && !target.hidden && target.detected === true &&
        !operationalUnitInTacticalBattle(target) && Number.isFinite(Number(target.col)) && Number.isFinite(Number(target.row)))
        .map(target => ({ target, distance: operationalAIUnitDistance(unit, target) }))
        .filter(item => item.distance > 0 && item.distance <= range)
        .filter(item => typeof opLineOfSightBlocked !== 'function' ||
            !opLineOfSightBlocked(Number(unit.col), Number(unit.row), Number(item.target.col), Number(item.target.row)))
        // Миномёты бьют только по пехоте — броня не их цель (как у игрока).
        .filter(item => !isMortar || !(typeof isArmoredUnit === 'function' && isArmoredUnit(item.target)))
        .filter(item => operationalAIAmmoAllowsShot(unit, item.target, item.distance))
        .sort((a, b) => {
            const armorFirst = (candidate) => (hasAT && typeof isArmoredUnit === 'function' && isArmoredUnit(candidate.target)) ? -1 : 0;
            return armorFirst(a) - armorFirst(b) || a.distance - b.distance;
        });
    if (!candidates.length) return false;
    const { target, distance } = candidates[0];
    const armored = typeof isArmoredUnit === 'function' && isArmoredUnit(target);
    const previous = { active: opShootingState.active, shooter: opShootingState.shooter,
        targets: opShootingState.targets, weaponType: opShootingState.weaponType };
    try {
        opShootingState.active = true;
        opShootingState.shooter = unit;
        opShootingState.targets = [target];
        opShootingState.weaponType = armored ? 'at' : 'artillery';
        unit.firedThisTurn = true;
        if (isSau || isMortar) {
            const rounds = isSau ? 7 * Math.max(1, (unit.isGroup && Array.isArray(unit.vehicleList))
                ? unit.vehicleList.filter(v => v && !v.destroyed).length : 1) : ((typeof mortarRoundsForUnit === 'function')
                    ? mortarRoundsForUnit(unit, 15) : 15);
            if (typeof executeMortarSalvo === 'function') executeMortarSalvo(unit, [target], distance, rounds, isSau ? '1d10' : '1d6');
            else if (typeof executeOpShoot === 'function') executeOpShoot([target], distance);
        } else if (hasAT && armored && typeof executeOpShootAt === 'function') executeOpShootAt([target], distance);
        else if (typeof executeLightArtilleryBarrage === 'function') executeLightArtilleryBarrage(unit, [target], distance);
        else if (typeof executeOpShoot === 'function') executeOpShoot([target], distance);
        return true;
    } catch (e) {
        console.warn('Operational enemy artillery fire:', e && e.message);
        return false;
    } finally {
        if (opShootingState.active && opShootingState.shooter === unit) {
            opShootingState.active = previous.active;
            opShootingState.shooter = previous.shooter;
            opShootingState.targets = previous.targets;
            opShootingState.weaponType = previous.weaponType;
        }
    }
}

function operationalAIEngage(unit, visibleTargets) {
    if (!unit || unit.firedThisTurn || operationalUnitInTacticalBattle(unit)) return false;
    // ⚡ v13.257: миномёты, САУ и орудия ИИ ведут огонь по готовности ПО ТЕМ ЖЕ
    //    правилам, что и игрок: только по обнаруженным целям в зоне видимости
    //    (3 гекса), навесной огонь по гексу — отдельным приказом (см.
    //    planEnemyArtilleryFire). Одна реализация — одно правило для двух сторон.
    if (typeof isMediumArtillery === 'function' && isMediumArtillery(unit)) {
        // unitAutoFire смотрит на enemyOpUnits (сторона игрока) — для ИИ нужен
        // зеркальный вызов по обнаруженным отрядам игрока с теми же лимитами.
        return operationalAIArtilleryFire(unit, visibleTargets);
    }
    if (unit.movedThisTurn && typeof opMovingFireAllowed === 'function' && !opMovingFireAllowed(unit)) return false;
    const role = operationalAIRole(unit);
    const range = (typeof operationalFireAtWillRange === 'function') ? operationalFireAtWillRange(unit) : 3;
    const hasAT = (typeof hasAtGunWeapons === 'function') && hasAtGunWeapons(unit);
    const hasMG = (typeof hasMgWeapons === 'function') && hasMgWeapons(unit);
    const targets = visibleTargets.map(target => ({ target, distance: operationalAIUnitDistance(unit, target),
        armored: (typeof isArmoredUnit === 'function') && isArmoredUnit(target) }))
        .filter(candidate => (role !== 'anti_armor' || candidate.armored) &&
            candidate.distance <= range &&
            !opLineOfSightBlocked(unit.col, unit.row, candidate.target.col, candidate.target.row) &&
            (!candidate.armored || hasAT) &&
            (candidate.armored || hasMG || hasAT || (unit.fighters && unit.fighters.length)) &&
            operationalAIAmmoAllowsShot(unit, candidate.target, candidate.distance))
        .sort((a, b) => a.distance - b.distance);
    if (!targets.length) return false;
    const { target, distance: targetDistance, armored } = targets[0];

    const previous = { active: opShootingState.active, shooter: opShootingState.shooter,
        targets: opShootingState.targets, weaponType: opShootingState.weaponType };
    try {
        opShootingState.active = true;
        opShootingState.shooter = unit;
        opShootingState.targets = [target];
        opShootingState.weaponType = armored ? 'at' : 'mg';
        if (armored) executeOpShootAt([target], operationalAIUnitDistance(unit, target));
        else executeOpShoot([target], operationalAIUnitDistance(unit, target));
        return !!unit.firedThisTurn;
    } catch (e) {
        console.warn('Operational enemy AI fire:', e && e.message);
        return false;
    } finally {
        // The shooting helpers normally clear this state themselves. Restore it
        // only when a helper left it active, without disrupting another action.
        if (opShootingState.active && opShootingState.shooter === unit) {
            opShootingState.active = previous.active;
            opShootingState.shooter = previous.shooter;
            opShootingState.targets = previous.targets;
            opShootingState.weaponType = previous.weaponType;
        }
    }
}

// ⚡ v13.257 (п.2): БРОНЯ НЕ ЗАДЕРЖИВАЕТСЯ ПОД ОГНЁМ.
//    Если танк/БТР/бронеавтомобиль стоит на гексе, накрытом залпом игрока,
//    или в прямой видимости его ПТО/танков, он снимается с гекса: короткий
//    отход в безопасную точку в пределах ОД. Это не отступление из боя —
//    это выход из-под обстрела с сохранением задачи (продолжит с нового гекса).
function operationalAIRepositionArmor(unit, grid) {
    if (!unit || Number(unit.ap) <= 0 || typeof isArmoredUnit !== 'function' || !isArmoredUnit(unit)) return false;
    if (typeof getRouteToTarget !== 'function' || isStaticOpUnit(unit)) return false;
    const campaign = appData.campaign || {};
    const currentTurn = Number(campaign.currentTurn) || 1;
    if (unit.enemyAIRepositionedTurn === currentTurn) return false;
    const ownKey = `${Number(unit.col)},${Number(unit.row)}`;
    const shelled = operationalAIHexUnderPlayerFire(ownKey, grid);
    const underGuns = operationalAIHexUnderPlayerGuns(Number(unit.col), Number(unit.row), { range: OPERATIONAL_AI_ARMOR_STANDOFF + 1 });
    // ⚡ v13.257: стоять там, откуда/куда недавно били — плохая идея для брони.
    const rememberedFire = typeof operationalAIHexNearRememberedFire === 'function' &&
        operationalAIHexNearRememberedFire(Number(unit.col), Number(unit.row), 1, 2);
    if (!shelled && !underGuns && !rememberedFire) return false;
    const map = grid || campaign.opMapGrid || {};
    const occupied = new Set(((campaign.enemyOpUnits) || []).filter(other => other && other !== unit && !other.isDestroyed &&
        Number.isFinite(Number(other.col)) && Number.isFinite(Number(other.row))).map(other => `${other.col},${other.row}`));
    const candidates = Object.keys(map || {}).map(key => {
        const [col, row] = key.split(',').map(Number);
        if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
        if (key === ownKey || occupied.has(key)) return null;
        if (typeof isHexInPlayableArea === 'function' && !isHexInPlayableArea(campaign.scenario, col, row)) return null;
        if (operationalAIHexUnderPlayerFire(key, map)) return null;
        if (operationalAIHexUnderPlayerGuns(col, row, { range: OPERATIONAL_AI_ARMOR_STANDOFF + 1 })) return null;
        if (typeof operationalAIHexNearRememberedFire === 'function' &&
            operationalAIHexNearRememberedFire(col, row, 1, 2)) return null;
        // ⚡ v13.257 (п.3): и не вставать в свежий след ПТО/танков противника.
        if (typeof operationalAIKnownContactHexes === 'function' &&
            operationalAIKnownContactHexes(1).some(contact => contact.state === 'lost' &&
                (contact.armored || contact.role === 'anti_armor') &&
                getOpHexDistance(contact.col, contact.row, col, row) <= 2)) return null;
        // ⚡ v13.257 (итерация 15): скученность — не запрет, а цена (см. ниже crowd).
        let route = [];
        try { route = getRouteToTarget(Number(unit.col), Number(unit.row), col, row, unit) || []; } catch (e) { return null; }
        if (!route.length) return null;
        let cost = 0, prev = { col: Number(unit.col), row: Number(unit.row) };
        for (const step of route) {
            const stepCost = typeof getOpPlannedMoveCost === 'function'
                ? getOpPlannedMoveCost(unit, prev.col, prev.row, Number(step.col), Number(step.row))
                : getOpMoveCost(unit, prev.col, prev.row, Number(step.col), Number(step.row));
            if (!Number.isFinite(stepCost)) return null;
            cost += stepCost; prev = step;
        }
        if (cost > Number(unit.ap)) return null;
        const cover = (map[key] && map[key].markers || []).some(marker => /forest|bushes|rocks|trenches|fortification/.test(String(marker))) ? 1 : 0;
        // Ближе к своим и в укрытие — лучше; длиннее марш — хуже.
        const friendly = operationalAIAdjacentFriendlyCount(col, row, unit);
        // Риск залпа: урон артиллерии растёт +25% за каждый отряд сверх первого,
        //    поэтому плотный гекс дешевле не становится: укрытие и свои рядом
        //    могут перевесить штраф, но штраф растёт линейно с числом отрядов.
        const crowd = operationalAIHexFriendlyCount(key, unit);
        const crowdPenalty = crowd <= 1 ? 0 : crowd >= OPERATIONAL_AI_CROWD_HEAVY ? (crowd - 1) * 6 : (crowd - 1) * 3;
        return { col, row, route, cost, score: cover * 4 + friendly * 2 - cost - crowdPenalty };
    }).filter(Boolean).sort((a, b) => b.score - a.score || a.cost - b.cost);
    const destination = candidates[0];
    if (!destination) return false;
    let moved = 0;
    for (const step of destination.route) {
        const cost = typeof getOpPlannedMoveCost === 'function'
            ? getOpPlannedMoveCost(unit, Number(unit.col), Number(unit.row), Number(step.col), Number(step.row))
            : getOpMoveCost(unit, Number(unit.col), Number(unit.row), Number(step.col), Number(step.row));
        if (!Number.isFinite(cost) || cost <= 0 || cost > Number(unit.ap)) break;
        unit.ap -= cost;
        if (typeof opRecordPrevPos === 'function') opRecordPrevPos(unit);
        unit.col = Number(step.col); unit.row = Number(step.row);
        unit.movedThisTurn = true; moved++;
    }
    if (moved) {
        unit.enemyAIRepositionedTurn = currentTurn;
        try {
            log(`🛡️ ${unit.name}: броня выведена из-под огня на гекс ${unit.col},${unit.row}` +
                `${shelled ? ' (гекс был накрыт артиллерией)' : ' (позиция простреливалась ПТО)'}.`);
        } catch (e) {}
        return true;
    }
    return false;
}

// ⚡ v13.257 (итерация 18, оп.п.2): ПОЛОСЫ НА МАРШЕ.
//    Рассредоточенные гексы цели не помогают, если все взводы идут одним
//    коридором: на марше они снова сбиваются в один гекс (8–9 взводов в одной точке).
//    Если очередной гекс уже плотный, взвод шагает боком — на соседний гекс,
//    который не дальше от цели и где меньше своих. Цель марша при этом не меняется.
function operationalAIMarchSideStep(unit, step, destination) {
    if (!unit || !step || !destination || destination.col == null || destination.row == null) return null;
    let comfort = 2;
    try { comfort = Math.max(1, Number(operationalAIDoctrineStance(operationalAIEnsureStrategy()).stackComfort) || 2); } catch (e) { comfort = 2; }
    const stepKey = `${Number(step.col)},${Number(step.row)}`;
    if (operationalAIHexFriendlyCount(stepKey, unit) < comfort) return null;
    if (typeof getOpHexNeighbors !== 'function') return null;
    const fromCol = Number(unit.col), fromRow = Number(unit.row);
    const currentDistance = getOpHexDistance(fromCol, fromRow, Number(destination.col), Number(destination.row));
    const options = [];
    (getOpHexNeighbors(fromCol, fromRow) || []).forEach(nb => {
        const col = Number(nb && (nb.col !== undefined ? nb.col : nb[0]));
        const row = Number(nb && (nb.row !== undefined ? nb.row : nb[1]));
        if (!Number.isFinite(col) || !Number.isFinite(row)) return;
        const key = `${col},${row}`;
        if (key === stepKey) return;
        const crowd = operationalAIHexFriendlyCount(key, unit);
        if (crowd >= comfort) return;
        const distance = getOpHexDistance(col, row, Number(destination.col), Number(destination.row));
        // Боком — только без отката назад: гекс не дальше текущего положения от цели.
        if (distance > currentDistance) return;
        const verdict = operationalAIHexAcceptable(unit, col, row);
        if (!verdict.ok) return;
        const cost = getOpPlannedMoveCost(unit, fromCol, fromRow, col, row);
        if (!Number.isFinite(cost) || cost <= 0) return;
        options.push({ col, row, crowd, distance, cost });
    });
    if (!options.length) return null;
    options.sort((a, b) => a.crowd - b.crowd || a.distance - b.distance || a.cost - b.cost);
    return options[0];
}

function operationalAIMove(unit, route, options) {
    if (!route || !route.length || Number(unit.ap) <= 0 || isStaticOpUnit(unit)) return 0;
    const opts = options || {};
    // ⚡ v13.257: приказ «движение» ИИ уважает ту же доктрину, что и выбор
    //    цели: не более N взводов на гекс, не входить в накрытый залпом гекс,
    //    броня не подставляется под ПТО/танки игрока. Отступление (retreat)
    //    идёт без ограничения на скученность: уходить можно и к своим.
    const enforceDoctrine = opts.ignoreDoctrine !== true;
    // Цель марша для разведения по полосам: последний гекс маршрута.
    const marchDestination = route[route.length - 1] || null;
    let moved = 0;
    for (let index = 0; index < route.length; index++) {
        let hex = route[index];
        // ⚡ v13.257 (итерация 18, оп.п.2): если гекс уже плотный — шаг в сторону,
        //    чтобы колонна не сбивалась в один гекс (и чтобы после бокового шага
        //    взвод вернулся на свой маршрут, а не пошёл по устаревшему).
        if (enforceDoctrine && index + 1 < route.length && marchDestination) {
            const sideStep = operationalAIMarchSideStep(unit, hex, marchDestination);
            if (sideStep) {
                hex = { col: sideStep.col, row: sideStep.row };
                if (!opts.silent) { try { log(`🧭 ${unit.name}: гекс ${route[index].col},${route[index].row} занят своими — обход сбоку через ${hex.col},${hex.row}.`); } catch (e) {} }
            }
        }
        if (enforceDoctrine) {
            const verdict = operationalAIHexAcceptable(unit, Number(hex.col), Number(hex.row));
            if (!verdict.ok) {
                if (!opts.silent) {
                    const reason = verdict.reason === 'shelled'
                        ? `гекс ${hex.col},${hex.row} накрыт огнём артиллерии`
                        : verdict.reason === 'remembered-fire' ? `с гекса ${hex.col},${hex.row} недавно стреляли — там вероятна огневая точка`
                        : verdict.reason === 'recent-contact' ? `гекс ${hex.col},${hex.row} в свежем следе ПТО/танков`
                        : `гекс ${hex.col},${hex.row} простреливается ПТО/танками`;
                    try { log(`🧠 ${unit.name}: марш остановлен — ${reason}.`); } catch (e) {}
                }
                break;
            }
        }
        let cost = getOpPlannedMoveCost(unit, Number(unit.col), Number(unit.row), Number(hex.col), Number(hex.row));
        if (!Number.isFinite(cost) && (unit.mobility === 'bicycle' || unit.mobility === 'motorcycle') && !unit.dismounted &&
            typeof autoDismountOperational === 'function') {
            autoDismountOperational(unit);
            cost = getOpPlannedMoveCost(unit, Number(unit.col), Number(unit.row), Number(hex.col), Number(hex.row));
        }
        if (!Number.isFinite(cost) || cost <= 0 || cost > Number(unit.ap)) break;
        // Keep the same terrain and movement rules as player-planned routes.
        unit.ap -= cost;
        unit.prevCol = Number(unit.col);
        unit.prevRow = Number(unit.row);
        unit.col = Number(hex.col);
        unit.row = Number(hex.row);
        try { if (typeof checkPhoneLineCrossing === 'function') checkPhoneLineCrossing(unit, unit.prevCol, unit.prevRow, unit.col, unit.row); } catch (e) {}
        unit.movedThisTurn = true;
        moved++;
        if (typeof opVehicleIsImmobile === 'function' && opVehicleIsImmobile(unit)) break;
        const contact = (appData.campaign.opUnits || []).find(player => player && !player.embarkedInBtr && !player.hidden && player.col != null && player.row != null && !player.isDestroyed && !player.isSurrendered &&
            !isOpUnitWipedOut(player) && !operationalUnitInTacticalBattle(player) &&
            Number(player.col) === Number(unit.col) && Number(player.row) === Number(unit.row));
        if (contact) {
            try {
                startTacticalBattle([contact], [unit], operationalAIBattleEntry(unit));
            } catch (e) { console.warn('Operational enemy AI contact:', e && e.message); }
            break;
        }
        // ⚡ v13.216 (п.8): на гексе уже идёт бой (предыдущие взводы вступили,
        //    защитник числится в бою) — этот взвод вступает в ТОТ ЖЕ бой как
        //    подкрепление со стороны своего подхода, а не остаётся стоять рядом.
        const battleHere = ((appData.campaign || {}).activeBattles || []).find(b => b &&
            String(b.hexKey || '') === `${Number(unit.col)},${Number(unit.row)}`);
        if (battleHere) {
            const defenders = (appData.campaign.opUnits || []).filter(pl => pl && !pl.isDestroyed &&
                Number(pl.col) === Number(unit.col) && Number(pl.row) === Number(unit.row));
            if (defenders.length) {
                try {
                    startTacticalBattle(defenders, [unit], { battleHexKey: `${Number(unit.col)},${Number(unit.row)}` });
                } catch (e) { console.warn('Operational enemy AI join battle:', e && e.message); }
                break;
            }
        }
    }
    return moved;
}

function operationalAIBattleEntry(unit) {
    const hexCol = Number(unit && unit.col), hexRow = Number(unit && unit.row);
    let entryDir = null;
    if (unit && unit.movedThisTurn === true && unit.prevCol !== null && unit.prevCol !== undefined &&
        unit.prevRow !== null && unit.prevRow !== undefined && Number.isFinite(Number(unit.prevCol)) &&
        Number.isFinite(Number(unit.prevRow)) && (Number(unit.prevCol) !== hexCol || Number(unit.prevRow) !== hexRow) &&
        typeof opDirectionBetween === 'function') {
        entryDir = opDirectionBetween(hexCol, hexRow, Number(unit.prevCol), Number(unit.prevRow));
    }
    if (!entryDir && typeof placementFallbackDir === 'function') {
        entryDir = placementFallbackDir('enemy', hexCol, hexRow,
            (appData && appData.campaign && appData.campaign.enemyOpUnits) || [],
            (appData && appData.campaign && appData.campaign.opUnits) || []);
    }
    // ⚡ v13.257 (итерация 9): ОПЕРАТИВНАЯ ДОКТРИНА ЕДЕТ В ТАКТИКУ.
    //    Досих пор оперативный уровень различал осторожное и решительное
    //    наступление (operationalAIDoctrineStance), а тактика играла одинаково: enemyAIDoctrine
    //    в js/tactical_ai.js не читался вовсе. Теперь режим кладётся в варианты входа боя
    //    (battleMode) и переживает сохранение через запись боя.
    let battleMode = 'normal';
    try {
        const stance = typeof operationalAIDoctrineStance === 'function'
            ? operationalAIDoctrineStance(typeof operationalAIEnsureStrategy === 'function' ? operationalAIEnsureStrategy() : null) : null;
        if (stance && stance.mode !== 'balanced' && (stance.cautious || stance.decisive)) {
            battleMode = stance.cautious ? 'cautious' : 'decisive';
        }
    } catch (e) { console.warn('Operational AI battle mode:', e && e.message); }
    return { entry: { attackerSide: 'enemy', entryDir: entryDir || 'W', source: 'offline-ai', battleMode } };
}

function operationalAIPlaceEnemyBattleSquads(battle) {
    if (!isOfflineCampaignAIEnabled() || !battle || !battle.placement || !battle.tacticalMap ||
        !battle.tacticalMap.grid || !Array.isArray(battle.tacticalMap.enemySquads) ||
        battle.placement.aiDeploymentDone || battle.placement.ambush) return 0;
    if (typeof placementSideAllowed !== 'function' || typeof placementZoneKeys !== 'function') return 0;
    const map = battle.tacticalMap;
    const grid = map.grid;
    const squads = map.enemySquads;
    const size = Number(map.mapSize) || (typeof TACTICAL_MAP_SIZE !== 'undefined' ? Number(TACTICAL_MAP_SIZE) : 20) || 20;
    const playerZone = Object.keys(grid).filter(key => grid[key] && placementSideAllowed(battle, 'player', key));
    const centerOf = keys => {
        const points = (keys || []).map(key => String(key).split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));
        if (!points.length) return null;
        return `${Math.round(points.reduce((sum, p) => sum + p[0], 0) / points.length)},${Math.round(points.reduce((sum, p) => sum + p[1], 0) / points.length)}`;
    };
    const aimKey = centerOf(playerZone);
    const coverScore = cell => {
        const layers = [cell && cell.type, ...((cell && cell.markers) || [])].map(x => String(x || '').toLowerCase());
        let score = 0;
        if (layers.includes('trenches')) score += 6;
        if (layers.includes('building')) score += 5;
        if (layers.some(x => /forest|shelter|ruin/.test(x))) score += 4;
        if (layers.some(x => /rocks|bushes|crater/.test(x))) score += 2;
        if (Number(cell && cell.level) > 0) score += 1;
        return score;
    };
    const role = squad => {
        const name = String((squad && squad.name) || '');
        if (typeof tacticalSquadIsFixedFortification === 'function' && tacticalSquadIsFixedFortification(squad)) return 'fortification';
        if (typeof isArmoredTacticalSquad === 'function' && isArmoredTacticalSquad(squad)) return 'armor';
        if (/штаб|командир|санитар|снабж/i.test(name)) return 'support';
        if (/пулем|мином|оруд|пто|противотанк|расч[её]т/i.test(name)) return 'weapon_team';
        return 'infantry';
    };
    const alive = (squad) => squad && !squad.hidden && !squad.isDestroyed &&
        (squad.fighters || []).some(fighter => fighter && Number(fighter.hp) > 0);
    const entries = squads.map((squad, index) => ({ squad, index, role: role(squad) })).filter(entry => alive(entry.squad));
    const fixedPositions = new Set();
    // Give each AI fortification a legal tactical hex, preserving any explicit
    // per-map placement already stored in the campaign.
    entries.filter(entry => entry.role === 'fortification').forEach(entry => {
        const squad = entry.squad;
        let fixed = squad.fixedTacticalPosition;
        if (fixed && String(fixed.hexKey) !== String(battle.hexKey)) fixed = null;
        let key = fixed && fixed.key && grid[fixed.key] &&
            placementSideAllowed(battle, 'enemy', String(fixed.key), squad) &&
            !(grid[fixed.key].squadIds || []).length ? String(fixed.key) : null;
        if (!key) {
            const candidates = Object.keys(grid).filter(candidate => grid[candidate] &&
                placementSideAllowed(battle, 'enemy', candidate, squad) &&
                !(grid[candidate].enemySquadIds || []).length && !(grid[candidate].squadIds || []).length);
            candidates.sort((a, b) => coverScore(grid[b]) - coverScore(grid[a]) || String(a).localeCompare(String(b)));
            key = candidates[0] || null;
        }
        if (!key) return;
        let weaponSectors = Object.assign({}, (fixed && fixed.weaponSectors) || {});
        const crewWeapons = (typeof getFactionCrewWeapons === 'function') ? getFactionCrewWeapons(squad.faction) || [] : [];
        (squad.crewInstances || []).forEach((crew, crewIndex) => {
            if (!crew || crew.active === false || crew.status === 'destroyed' || crew.status === 'blinded') return;
            const weapon = crewWeapons.find(item => item && item.name === crew.weaponName);
            if (!weapon || !['mg', 'at_gun', 'tank_gun'].includes(weapon.type)) return;
            if (!weaponSectors[String(crewIndex)]) {
                let axis = null;
                try { axis = aimKey && typeof tacticalSectorIdBetween === 'function' ? tacticalSectorIdBetween(key, aimKey) : null; } catch (e) {}
                weaponSectors[String(crewIndex)] = axis || 'e';
            }
        });
        squad.fixedTacticalPosition = { ...(fixed || {}), hexKey: String(battle.hexKey), key,
            ...(Object.keys(weaponSectors).length ? { weaponSectors } : {}) };
        const storedSquad = (battle.enemySquads || [])[entry.index];
        if (storedSquad) storedSquad.fixedTacticalPosition = JSON.parse(JSON.stringify(squad.fixedTacticalPosition));
        fixedPositions.add(entry.index);
    });

    // Place forts first, then fighting units; leaders and support are kept close
    // to the body of the force. Cover and a usable frontage matter more for the
    // defender, while attackers prefer cover without bunching on one cell.
    const placed = [];
    entries.sort((a, b) => {
        const order = { fortification: 0, infantry: 1, armor: 2, weapon_team: 3, support: 4 };
        return order[a.role] - order[b.role] || String(a.squad.name).localeCompare(String(b.squad.name));
    }).forEach(({ squad, index, role: unitRole }) => {
        const fixed = fixedPositions.has(index);
        let candidates = fixed ? [String(squad.fixedTacticalPosition.key)] : Object.keys(grid).filter(key => grid[key] &&
            placementSideAllowed(battle, 'enemy', key, squad) &&
            !(grid[key].enemySquadIds || []).length && !(grid[key].squadIds || []).length);
        if (!fixed && !candidates.length) candidates = Object.keys(grid).filter(key => grid[key] &&
            placementSideAllowed(battle, 'enemy', key, squad) && !(grid[key].squadIds || []).length &&
            (grid[key].enemySquadIds || []).length < 3); // ⚡ v13.264 (п.6): лимит 3 отрядов на гексе
        const distance = (a, b) => {
            const p = String(a).split(',').map(Number), q = String(b).split(',').map(Number);
            if (p.length !== 2 || q.length !== 2) return 99;
            return (typeof getOpHexDistance === 'function') ? getOpHexDistance(p[0], p[1], q[0], q[1]) : Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]);
        };
        const score = key => {
            const cell = grid[key] || {};
            const friends = placed.map(item => distance(key, item.key));
            const spacing = friends.length ? Math.min(...friends) : 3;
            const cover = coverScore(cell);
            const clustered = unitRole === 'support' ? -Math.abs(spacing - 1) * 1.5 : Math.min(spacing, 4) * 0.45;
            const attackDistance = aimKey ? distance(key, aimKey) : 4;
            const frontage = battle.placement.attackerSide === 'enemy' ? -attackDistance * 0.2 : Math.min(attackDistance, 6) * 0.15;
            const terrainPreference = unitRole === 'weapon_team' ? cover * 0.65 : cover;
            return terrainPreference + clustered + frontage;
        };
        candidates.sort((a, b) => score(b) - score(a) || String(a).localeCompare(String(b)));
        const key = candidates[0];
        if (!key || !grid[key]) return;
        const cell = grid[key];
        if (!Array.isArray(cell.enemySquadIds)) cell.enemySquadIds = [];
        cell.enemySquadIds = cell.enemySquadIds.filter(id => id !== index);
        cell.enemySquadIds.push(index);
        squad.hexPos = String(key).split(',').map(Number);
        const storedSquad = (battle.enemySquads || [])[index];
        if (storedSquad) storedSquad.hexPos = squad.hexPos.slice();
        placed.push({ index, key, role: unitRole, name: squad.name });
    });
    battle.placement.aiDeploymentDone = true;
    battle.placement.aiDeployment = placed;
    battle.placement.enemyReady = true;
    // ⚡ v13.209 (п.3): развёртывание ИИ больше не пишет в журнал —
    //    начало боя сопровождается одной строкой announceBattleStart.
    if (placed.length) {
        try { console.log(`AI deployed ${placed.length} squads`); } catch (e) {}
    }
    return placed.length;
}

function processOfflineCampaignAI() {
    if (!isOfflineCampaignAIEnabled()) return { moved: 0, fired: 0 };
    const campaign = appData.campaign;
    if (typeof operationalAIProcessSupply==='function' && typeof supplyAssetCounts==='function') operationalAIProcessSupply();
    try { operationalAIEnsureEnemyCards(); } catch (e) { console.warn('Enemy AI card setup:', e && e.message); }
    // ⚡ v13.257 (итерация 18, оп.п.4): сначала разведка — её доклады дают цели
    //    для артиллерии и штурма в этом же ходу, а не следующим.
    try { operationalAIReconStep(campaign); } catch (e) { console.warn('Enemy AI recon:', e && e.message); }
    const transportHandled = operationalAIProcessBtrTransports();
    const targets = operationalAITargets();
    // ⚡ v13.257 (п.3): журнал контактов обновляется каждый оперативный ход:
    //    видимое записывается, потерянное помечается, старое вычищается.
    //    Планирование уже учитывает журнал в targets.remembered.
    try { operationalAIUpdateKnownContacts(targets); } catch (e) { console.warn('Enemy AI contacts:', e && e.message); }
    const assignments = operationalAIPlanAssignments(targets);
    const assignmentByName = new Map(assignments.map(assignment => [assignment.unitName, assignment]));
    let moved = 0, fired = 0, improved = 0;
    (campaign.enemyOpUnits || []).forEach(unit => {
        if (!operationalAIIsValidEnemy(unit) || operationalUnitInTacticalBattle(unit) || transportHandled.has(unit.name)) return;
        const sameHexContact = (campaign.opUnits || []).find(player => player && !player.embarkedInBtr && !player.hidden && player.col != null && player.row != null && !player.isDestroyed && !player.isSurrendered &&
            !isOpUnitWipedOut(player) && !operationalUnitInTacticalBattle(player) &&
            Number(player.col) === Number(unit.col) && Number(player.row) === Number(unit.row));
        if (sameHexContact) {
            try {
                startTacticalBattle([sameHexContact], [unit], operationalAIBattleEntry(unit));
            } catch (e) { console.warn('Operational enemy AI contact:', e && e.message); }
            return;
        }
        // ⚡ v13.216 (п.8): взвод, стоящий на гексе идущего боя (защитник уже
        //    в бою), вступает в тот же бой как подкрепление.
        const battleHere = ((campaign.activeBattles) || []).find(b => b &&
            String(b.hexKey || '') === `${Number(unit.col)},${Number(unit.row)}`);
        if (battleHere) {
            const defenders = (campaign.opUnits || []).filter(pl => pl && !pl.isDestroyed &&
                Number(pl.col) === Number(unit.col) && Number(pl.row) === Number(unit.row));
            if (defenders.length) {
                try {
                    startTacticalBattle(defenders, [unit], { battleHexKey: `${Number(unit.col)},${Number(unit.row)}` });
                } catch (e) { console.warn('Operational enemy AI join battle:', e && e.message); }
                return;
            }
        }
        // ⚡ v13.249 (замечание 3): пассивный враг обучения — не двигается по
        //    оперативной карте, стреляет только по ближайшей цели (если она в
        //    радиусе). Контактный бой и вступление в идущий бой выше сохранены.
        if (unit._trainingPassive) {
            if (operationalAIEngage(unit, targets.visible)) fired++;
            return;
        }
        const doctrine = campaign.enemyAIDoctrine || null;
        if (doctrine && doctrine.mode==='recon_prepare' &&
            !(campaign.enemyAIRecon && campaign.enemyAIRecon.scoutNames || []).includes(unit.name)) {
            if (unit.enemyAI) unit.enemyAI.orderType='hold';
            return;
        }
        const retreat = operationalAIRetreatTask(unit, doctrine, targets.visible);
        if (retreat) {
            if (unit.enemyAI) unit.enemyAI.orderType = 'retreat';
            const storedOrder = (campaign.enemyAIState && campaign.enemyAIState.orders || []).find(order => order && order.unitName === unit.name);
            if (storedOrder) { storedOrder.type = 'retreat'; if (retreat.target) storedOrder.target = { col: retreat.target.col, row: retreat.target.row }; }
            if (retreat.route && retreat.route.length) {
                // Отступление выходит из боя: скученность и «накрытый гекс» здесь
                // не блокируют марш — иначе отряд останется под огнём.
                moved += operationalAIMove(unit, retreat.route, { ignoreDoctrine: true });
                const retreatTarget = retreat.target;
                if (retreatTarget && Number(unit.col) === Number(retreatTarget.col) && Number(unit.row) === Number(retreatTarget.row)) {
                    unit.enemyAIForcedRetreat = false;
                    unit.enemyAIRetreatTarget = null;
                }
            }
            return;
        }
        const commandReadyTurn = Number(unit.enemyAI && unit.enemyAI.commandReadyTurn) || 0;
        if (commandReadyTurn > (Number(campaign.currentTurn) || 1)) {
            if (unit.enemyAICommandWaitLoggedTurn !== campaign.currentTurn) {
                unit.enemyAICommandWaitLoggedTurn = campaign.currentTurn;
                log(`📨 ${unit.name}: приказ «${unit.enemyAI.objectiveId || 'оперативная задача'}» ещё доставляется посыльным; исполнение начнётся с хода ${commandReadyTurn}.`);
            }
            return;
        }
        // ⚡ v13.257 (п.2): броня, стоящая под залпом или под прямым огнём ПТО,
        //    сначала уходит с гекса, и только потом ведёт огонь/движение.
        if (operationalAIRepositionArmor(unit, campaign.opMapGrid)) { moved++; return; }
        if (operationalAIEngage(unit, targets.visible)) { fired++; return; }
        const assignment = assignmentByName.get(unit.name) || { role: operationalAIRole(unit), objectiveId: null };
        const choice = operationalAIChooseTarget(unit, targets, assignment);
        if (!choice || !choice.route || !choice.route.length) {
            if (operationalAIImproveDefensivePosition(unit, doctrine, targets.visible)) improved++;
            return;
        }
        // ⚡ v13.257 (итерация 18, оп.п.2): взвод идёт не в тот же гекс цели, а на
        //    своё место в окружении — подход с разных сторон, без стопки из девяти взводов.
        //    Выбранный гекс занимаем заранее, чтобы следующие взводы видели его занятым.
        const plannedKey = choice.destKey || `${Number(choice.target && choice.target.col)},${Number(choice.target && choice.target.row)}`;
        let destCol = Number(choice.destCol !== undefined ? choice.destCol : (choice.target && choice.target.col));
        let destRow = Number(choice.destRow !== undefined ? choice.destRow : (choice.target && choice.target.row));
        if (!Number.isFinite(destCol) || !Number.isFinite(destRow)) { destCol = Number(unit.col); destRow = Number(unit.row); }
        let steps = operationalAIMove(unit, choice.route);
        moved += steps;
        // Дошёл ли взвод до своего места в окружении — если нет, занимаем остаток марша.
        if (steps && (Number(unit.col) !== destCol || Number(unit.row) !== destRow)) {
            let tail = [];
            try { tail = getRouteToTarget(Number(unit.col), Number(unit.row), destCol, destRow, unit) || []; } catch (e) { tail = []; }
            if (tail.length) moved += operationalAIMove(unit, tail);
        }
        if (!operationalUnitInTacticalBattle(unit)) unit.enemyAIPlannedHex = { col: destCol, row: destRow, turn: Number(campaign.currentTurn) || 1, mission: plannedKey };
        // If a visible contact enters range after advancing, the unit may fire
        // this turn unless it has just joined a tactical battle.
        if (!operationalUnitInTacticalBattle(unit) && operationalAIEngage(unit, targets.visible)) fired++;
    });
    if (campaign.enemyAIDoctrine && campaign.enemyAIDoctrine.mode==='recon_prepare') {
        (campaign.opUnits || []).forEach(target=> {
            try { if (typeof opCheckUnitDetection==='function') opCheckUnitDetection(target,{log:false}); } catch(e) {}
        });
    }
    // Re-evaluate enemy visibility after orders: the detection check at the
    // beginning of the operational phase refers to the units' old positions.
    try { if (typeof refreshOfflineEnemyDetectionAfterAI === 'function') refreshOfflineEnemyDetectionAfterAI(); }
    catch (e) { console.warn('Enemy AI detection refresh:', e && e.message); }
    if (moved || fired || improved) {
        try { log(`🧠 Противник: перемещено ${moved} гекс(ов), обстрелов: ${fired}, действий по укреплению позиции: ${improved}.`); } catch (e) {}
        try { saveData(); } catch (e) {}
        try { redrawOperationalMap(); } catch (e) {}
    } else {
        // Radio/messenger delivery timers and issued command state must survive reloads.
        try { saveData(); } catch (e) {}
    }
    return { moved, fired, improved };
}

// Enemy logistics has its own finite depot and real roster transports. Never
// borrow the player's supply state or refill a fighting tactical snapshot.
function operationalAIProcessSupply() {
    if (!isOfflineCampaignAIEnabled()) return 0;
    const camp=appData.campaign,turn=Number(camp.currentTurn)||1;
    const depot=(camp.enemyOpUnits || []).find(u=>u && !u.isDestroyed && !u.isSurrendered &&
        isSupplyOperationalUnit(u) && u.col!=null && u.row!=null);
    if (!depot || operationalUnitInTacticalBattle(depot)) return 0;
    const hostileAt=(col,row)=>(camp.opUnits || []).some(u=>u && !u.isDestroyed && !u.isSurrendered &&
        u.col!=null && u.row!=null && Number(u.col)===Number(col) && Number(u.row)===Number(row));
    if (hostileAt(depot.col,depot.row)) return 0;
    const state=camp.enemyAISupply || (camp.enemyAISupply={stock:{...SUPPLY_DEPOT_MAX},deliveries:[]});
    if (state.processedTurn===turn) return 0;
    state.processedTurn=turn;
    let delivered=0;
    const counts=supplyAssetCounts(depot);
    state.lostAssets ||= {};
    for (const id of Object.keys(counts)) counts[id]=Math.max(0,counts[id]-(Number(state.lostAssets[id])||0));
    for (const trip of state.deliveries.slice()) {
        if (hostileAt(trip.col,trip.row) || !(counts[trip.assetId]>0)) {
            state.lostAssets[trip.assetId]=(Number(state.lostAssets[trip.assetId])||0)+1;
            state.deliveries=state.deliveries.filter(x=>x!==trip);continue;
        }
        const recipient=(camp.enemyOpUnits || []).find(u=>u && u.name===trip.unitName && !u.isDestroyed && !u.isSurrendered);
        if (!recipient || recipient.col==null || recipient.row==null) trip.returning=true;
        const target=trip.returning?depot:recipient;
        if (!target) continue;
        const probe={name:'Колонна снабжения противника',mobility:supplyAssetsMobility([{id:trip.assetId,count:1}]),col:trip.col,row:trip.row};
        const route=operationalAISupplyRoute(probe,target) || [];
        let ap=4;
        for (const step of route) {
            const cost=supplyMoveCost(probe.mobility,step.col,step.row,trip.col,trip.row);
            if (!Number.isFinite(cost) || cost>ap) break;
            ap-=cost;trip.col=Number(step.col);trip.row=Number(step.row);
            if (hostileAt(trip.col,trip.row)) {trip.lost=true;break;}
        }
        if (trip.lost) {state.lostAssets[trip.assetId]=(Number(state.lostAssets[trip.assetId])||0)+1;state.deliveries=state.deliveries.filter(x=>x!==trip);continue;}
        if (trip.col!==Number(target.col) || trip.row!==Number(target.row)) continue;
        if (trip.returning) {
            for (const kind of ['ammoSmall','ammoOrdnance','grenades']) state.stock[kind]+=Number(trip.cargo[kind])||0;
            state.deliveries=state.deliveries.filter(x=>x!==trip);
        } else if (!operationalUnitInTacticalBattle(recipient)) {
            trip.cargo=operationalAIReceiveSupply(recipient,trip.cargo);trip.returning=true;delivered++;
        }
    }
    const requests=(camp.enemyOpUnits || []).filter(u=>u && u!==depot && !u.isDestroyed && !u.isSurrendered &&
        !u.embarkedInBtr && u.col!=null && u.row!=null && !operationalUnitInTacticalBattle(u) &&
        !state.deliveries.some(d=>d.unitName===u.name)).map(unit=>({unit,status:operationalAIAmmoSupplyStatus(unit).status}))
        .filter(({status})=>['ammoSmall','ammoOrdnance'].some(k=>status[k].max>0 && status[k].cur/status[k].max<=0.2))
        .sort((a,b)=>supplyAmmoPercent(a.unit)-supplyAmmoPercent(b.unit));
    for (const {unit,status} of requests) {
        const assetId=supplyAssetIds().find(id=>Number(counts[id])>
            state.deliveries.filter(d=>d.assetId===id).length &&
            Object.entries(supplyCargoOf([{id,count:1}])).some(([k,n])=>n>0 && state.stock[k]>0 && status[k]?.cur<status[k]?.max));
        if (!assetId) continue;
        const probe={col:Number(depot.col),row:Number(depot.row),mobility:supplyAssetsMobility([{id:assetId,count:1}])};
        const route=operationalAISupplyRoute(probe,unit) || [];
        if (!route.length && (unit.col!==depot.col || unit.row!==depot.row)) continue;
        const capacity=supplyCargoOf([{id:assetId,count:1}]),cargo={};
        for (const kind of ['ammoSmall','ammoOrdnance','grenades']) {
            cargo[kind]=Math.max(0,Math.min(Number(capacity[kind])||0,Number(state.stock[kind])||0,status[kind].max-status[kind].cur));
            state.stock[kind]-=cargo[kind];
        }
        state.deliveries.push({unitName:unit.name,assetId,cargo,col:Number(depot.col),row:Number(depot.row),returning:false});
        break; // one newly dispatched convoy per operational turn
    }
    return delivered;
}

// Supply routes use supply terrain costs, not player-side combat-unit paths.
function operationalAISupplyRoute(probe,target) {
    const start=`${probe.col},${probe.row}`,goal=`${target.col},${target.row}`;
    if (start===goal) return [];
    const camp=appData.campaign;
    const danger=new Set((camp.opUnits || []).filter(u=>u && !u.isDestroyed && !u.isSurrendered &&
        (u.detected || u.noiseMarker) && u.col!=null && u.row!=null).map(u=>`${u.col},${u.row}`));
    const queue=[{col:probe.col,row:probe.row,cost:0}],best=new Map([[start,0]]),previous=new Map();
    while(queue.length) {
        queue.sort((a,b)=>a.cost-b.cost);
        const current=queue.shift(),key=`${current.col},${current.row}`;
        if (key===goal) break;
        if (current.cost>best.get(key)) continue;
        for(const next of getOpHexNeighbors(current.col,current.row)) {
            const nk=`${next.col},${next.row}`;
            if (danger.has(nk) || typeof operationalHexHasActiveBattle==='function' && operationalHexHasActiveBattle(next.col,next.row) ||
                typeof opHexIsCutByPlayer==='function' && opHexIsCutByPlayer(next.col,next.row)) continue;
            const step=supplyMoveCost(probe.mobility,next.col,next.row,current.col,current.row);
            if (!Number.isFinite(step) || step>4) continue;
            const cost=current.cost+step;
            if (cost>=(best.get(nk)??Infinity)) continue;
            best.set(nk,cost);previous.set(nk,key);queue.push({...next,cost});
        }
    }
    if (!previous.has(goal)) return null;
    const route=[];
    for(let key=goal;key!==start;key=previous.get(key)) {
        if (!key) return null;
        const [col,row]=key.split(',').map(Number);route.unshift({col,row});
    }
    return route;
}

// ⚡ v13.208 (п.10): вражеские отряды, вступившие в ИДУЩИЙ бой (подкрепление),
// раньше не попадали на тактическую сетку — они не рисовались и не участвовали
// в бою, а после боя оставались на оперативном гексе. Размещаем их по правилам
// зон стороны и местности (техника — вне леса и непроходимых гексов, п.12).
function operationalAIPlaceJoinedEnemySquads(battle, squads) {
    if (!battle || !battle.tacticalMap || !battle.tacticalMap.grid || !Array.isArray(squads) || !squads.length) return 0;
    const map = battle.tacticalMap;
    const grid = map.grid;
    if (!Array.isArray(map.enemySquads)) map.enemySquads = [];
    let placed = 0;
    squads.forEach(squad => {
        if (!squad || squad.isDestroyed || squad.isSurrendered ||
            !(squad.fighters || []).some(f => f && Number(f.hp) > 0)) return;
        if (!Number.isFinite(Number(squad.tacticalAP))) squad.tacticalAP = 2;
        squad.movedThisTurn = false;
        if (!map.enemySquads.includes(squad)) map.enemySquads.push(squad);
        const idx = map.enemySquads.indexOf(squad);
        const already = Object.keys(grid).some(key => (grid[key].enemySquadIds || []).includes(idx));
        if (already) return;
        const empty = Object.keys(grid).filter(key => grid[key] && /^\d+,\d+$/.test(key) &&
            !(grid[key].squadIds || []).length && !(grid[key].enemySquadIds || []).length &&
            (typeof placementSideAllowed !== 'function' || placementSideAllowed(battle, 'enemy', key, squad)));
        const stackable = Object.keys(grid).filter(key => grid[key] && /^\d+,\d+$/.test(key) &&
            !(grid[key].squadIds || []).length &&
            (typeof placementSideAllowed !== 'function' || placementSideAllowed(battle, 'enemy', key, squad)));
        const pick = list => {
            if (!list.length) return null;
            // ближе к центру зоны противника — плотнее к своей стороне
            const size = Number(map.mapSize) || (typeof TACTICAL_MAP_SIZE !== 'undefined' ? TACTICAL_MAP_SIZE : 20) || 20;
            return list.sort((a, b) => {
                const pa = String(a).split(',').map(Number), pb = String(b).split(',').map(Number);
                const da = Math.abs(pa[0] - (size - 1) / 2) + Math.abs(pa[1] - (size - 1) / 2);
                const db = Math.abs(pb[0] - (size - 1) / 2) + Math.abs(pb[1] - (size - 1) / 2);
                return da - db || String(a).localeCompare(String(b));
            })[0];
        };
        const key = pick(empty) || pick(stackable) ||
            Object.keys(grid).find(k => grid[k] && /^\d+,\d+$/.test(k) && !(grid[k].squadIds || []).length);
        if (!key) return;
        const cell = grid[key];
        if (!Array.isArray(cell.enemySquadIds)) cell.enemySquadIds = [];
        if (!cell.enemySquadIds.includes(idx)) cell.enemySquadIds.push(idx);
        const [col, row] = key.split(',').map(Number);
        squad.hexPos = [col, row];
        squad.detected = false; // появится на карте после обнаружения (туман войны)
        placed++;
    });
    if (placed) {
        try { log(`🧠 Противник ввёл в бой ${placed} новых отрядов — они развернуты на карте.`); } catch (e) {}
    }
    return placed;
}

// Rendezvous and boarding use the same saved links as player-operated BTRs.
// Passengers leave the operational grid; no copy of their soldiers is created.
// ⚡ v13.257 (итерация 18, оп.п.3): ВЫСАДКА ДЕСАНТА.
//    БТР сажал взвод и никогда его не высаживал: десант оставался скрытым (hidden) до конца
//    кампании, не участвовал в боях и не занимал целей. Теперь машина
//    довозит десант до ударной дистанции от гекса, куда взвод шёл сам, и высаживает его:
//    пехота продолжает марш своими ногами и вступает в бой, а БТР остаётся позади.
function operationalAIDisembarkPassenger(carrier, passenger) {
    if (!carrier || !passenger) return false;
    const col = Number(carrier.col), row = Number(carrier.row);
    if (!Number.isFinite(col) || !Number.isFinite(row)) return false;
    passenger.embarkedInBtr = false;
    passenger.hidden = false;
    passenger.btrIds = [];
    passenger.col = col;
    passenger.row = row;
    passenger.prevCol = col;
    passenger.prevRow = row;
    if (passenger.mobilityBeforeBtr) { passenger.mobility = passenger.mobilityBeforeBtr; delete passenger.mobilityBeforeBtr; }
    // Высаженный взвод не садится обратно сразу: машина не должна катать его
    //    туда-сюда. Свободная машина берёт следующих, кто ещё идёт пешком.
    passenger.operationalBtrDeliveredTurn = Number(appData.campaign && appData.campaign.currentTurn) || 1;
    // Высадка стоит тех же ОД, что и посадка: взвод не может бежать в тот же ход.
    passenger.ap = Math.min(Number(passenger.ap) || 0, 2);
    delete carrier.embarkedUnit;
    delete carrier.embarkedUnitId;
    return true;
}

// ⚡ v13.257 (итерация 18, оп.п.4): РАЗВЕДКА ПРОТИВНИКА.
//    У игрока есть панель «Разведка» с миссиями, у ИИ её не было: разведвзвод
//    шёл как линейный и никого не вскрывал. Теперь разведактив ИИ уходит с карты
//    (hidden) и идёт по маршруту через точки, где игрок был виден или откуда
//    шёл его огонь: 3 гекса наблюдения в ходу, 5 в точке, проверка d10 + модификатор
//    дистанции. Найденные отряды получают detected = true — и становятся
//    целями артиллерии. После маршрута актив возвращается своим гексом.
const OPERATIONAL_AI_RECON_AP = 4;
const OPERATIONAL_AI_RECON_STEPS_MAX = 10;
function operationalAIReconSquadLive(squad) {
    return !!(squad && !squad.isDestroyed && (squad.fighters || []).some(f => f && Number(f.hp) > 0));
}
function operationalAIReconAsset(unit) {
    if (!unit || typeof reconStandaloneKeyForUnit !== 'function') return null;
    let key = null;
    try { key = reconStandaloneKeyForUnit(unit); } catch (e) { key = null; }
    if (key && typeof RECON_ASSET_TYPES !== 'undefined' && RECON_ASSET_TYPES[key] && RECON_ASSET_TYPES[key].canRecon)
        return { assetKey: key, kind: RECON_ASSET_TYPES[key].kind, squadName: null };
    const squad = (unit.squads || []).find(sq => operationalAIReconSquadLive(sq) &&
        (typeof reconAssetKeyForSquad === 'function' ? !!reconAssetKeyForSquad(sq) : false));
    if (!squad) return null;
    const squadKey = reconAssetKeyForSquad(squad);
    const def = (typeof RECON_ASSET_TYPES !== 'undefined') ? RECON_ASSET_TYPES[squadKey] : null;
    if (!def || !def.canRecon) return null;
    return { assetKey: squadKey, kind: def.kind, squadName: squad.name };
}
function operationalAIReconPoints(campaign, hq) {
    const points = [];
    const add = (col, row) => {
        const c = Number(col), r = Number(row);
        if (!Number.isFinite(c) || !Number.isFinite(r)) return;
        if (points.some(p => p.col === c && p.row === r)) return;
        points.push({ col: c, row: r });
    };
    (campaign.opUnits || []).forEach(u => { if (u && !u.isDestroyed && u.col != null && u.row != null) add(u.col, u.row); });
    (campaign.opNoiseMarkers || []).forEach(marker => { if (marker && marker.col != null) add(marker.col, marker.row); });
    (campaign.opKnownContacts || []).forEach(record => { if (record) add(record.col, record.row); });
    if (hq) points.sort((a, b) => getOpHexDistance(hq.col, hq.row, a.col, a.row) - getOpHexDistance(hq.col, hq.row, b.col, b.row));
    return points;
}
function operationalAIReconObserve(mission, campaign) {
    const range = mission.observing ? 5 : 3;
    const found = [];
    (campaign.opUnits || []).forEach(unit => {
        if (!unit || unit.isDestroyed || unit.isSurrendered || unit.col == null || unit.row == null) return;
        if (unit.detected === true) return;
        const distance = getOpHexDistance(mission.col, mission.row, Number(unit.col), Number(unit.row));
        if (distance > range) return;
        if (typeof opLineOfSightBlocked === 'function' && opLineOfSightBlocked(mission.col, mission.row, Number(unit.col), Number(unit.row))) return;
        // Перекрытие показано отдельно, чтобы разведка не была «немой».
        if (mission.lastBlocked !== `${unit.col},${unit.row}`) {
            mission.lastBlocked = `${unit.col},${unit.row}`;
            try { log(`🛡 Противник с гекса (${mission.col},${mission.row}) не видит цель на (${unit.col},${unit.row}) — линия наблюдения закрыта.`); } catch (e) {}
            return;
        }
        const modifier = distance <= 1 ? 3 : distance === 2 ? 2 : distance === 3 ? 1 : 0;
        // Скрытное движение и неподвижность цели усложняют наблюдение.
        const quiet = !unit.movedThisTurn && !unit.firedThisTurn ? -2 : 0;
        const roll = (typeof rollD10 === 'function') ? rollD10() : (Math.floor(Math.random() * 10) + 1);
        if (roll + modifier + quiet >= 8) {
            unit.detected = true;
            unit.noiseMarker = false;
            found.push(unit);
        }
    });
    if (found.length) {
        try { log(`👁 Противник разведкой вскрыл ${found.length} отр. (${mission.col},${mission.row}): ${found.map(u => u.name).join(', ')}.`); } catch (e) {}
    }
    return found;
}
function operationalAIReconStep(campaign) {
    if (!Array.isArray(campaign.enemyReconMissions)) campaign.enemyReconMissions = [];
    const enemy = campaign.enemyOpUnits || [];
    const hq = enemy.find(u => u && !u.isDestroyed && operationalAIRole(u) === 'battalion_hq') ||
        enemy.find(u => u && !u.isDestroyed && /штаб/i.test(String(u.name || '')));
    const points = operationalAIReconPoints(campaign, hq);
    // Ведём уже начатые миссии.
    let observed = 0;
    campaign.enemyReconMissions = campaign.enemyReconMissions.filter(mission => {
        if (!mission || mission.status !== 'active') return false;
        const unit = enemy[Number(mission.unitIndex)];
        if (!unit || unit.isDestroyed || unit.isSurrendered) return false;
        let ap = OPERATIONAL_AI_RECON_AP;
        let advancedThisTurn = false;
        while (ap > 0 && mission.index < mission.route.length) {
            advancedThisTurn = true;
            const step = mission.route[mission.index];
            mission.col = Number(step.col); mission.row = Number(step.row); ap -= 1;
            mission.observing = false;
            observed += operationalAIReconObserve(mission, campaign).length;
            mission.index += 1;
            if (step.observe) { observed += operationalAIReconObserve(mission, campaign).length; }
        }
        mission.advancedThisTurn = advancedThisTurn;
        if (mission.index >= mission.route.length) {
            // Миссия выполнена: актив возвращается своим гексом.
            unit.col = mission.homeCol; unit.row = mission.homeRow;
            delete unit.reconHidden;
            delete unit.reconMissionId;
            delete unit.enemyAIReconStartedTurn;
            // После возврата — пауза: разведка не должна кружить бесконечно по одному кругу.
            unit.enemyAIReconCooldownUntil = (Number(campaign.currentTurn) || 1) + 2;
            try { log(`🔍 Противник: «${mission.assetName}» вернулся из разведки на (${unit.col},${unit.row}).`); } catch (e) {}
            return false;
        }
        return true;
    });
    // Начинаем новые миссии, если есть что проверить.
    if (points.length) {
        enemy.forEach((unit, unitIndex) => {
            if (!unit || unit.isDestroyed || unit.isSurrendered || unit.col == null || unit.row == null) return;
            if (unit.reconMissionId || unit.embarkedInBtr || unit.hidden || operationalUnitInTacticalBattle(unit)) return;
            if (campaign.enemyReconMissions.some(m => m && m.unitIndex === unitIndex)) return;
            if (Number(unit.enemyAIReconCooldownUntil) > (Number(campaign.currentTurn) || 1)) return;
            const asset = operationalAIReconAsset(unit);
            if (!asset) return;
            // Штабам и артиллерии нельзя уходить в разведку: штаб — узел связи.
            const role = operationalAIRole(unit);
            if (role === 'command' || role === 'artillery' || role === 'fortification' || role === 'logistics') return;
            // Готовим маршрут по гексам (а не точками): разведка идёт
            //    к ближайшему следу противника и смотрит на каждом шагу.
            const target = points.find(point => getOpHexDistance(unit.col, unit.row, point.col, point.row) >= 2) || points[0];
            const route = [];
            let col = Number(unit.col), row = Number(unit.row), guard = 0;
            while ((col !== target.col || row !== target.row) && guard++ < OPERATIONAL_AI_RECON_STEPS_MAX) {
                if (col !== target.col) col += col < target.col ? 1 : -1;
                else if (row !== target.row) row += row < target.row ? 1 : -1;
                route.push({ col, row, observe: true });
            }
            if (!route.length) return;
            unit.reconHidden = true;
            unit.reconMissionId = `ai-recon-${unitIndex}`;
            unit.ap = 0;
            campaign.enemyReconMissions.push({
                unitIndex, assetName: unit.name, assetKey: asset.assetKey, route, index: 0,
                col: Number(unit.col), row: Number(unit.row), homeCol: Number(unit.col), homeRow: Number(unit.row),
                observing: false, startedTurn: Number(campaign.currentTurn) || 1, status: 'active'
            });
            try { log(`🔍 Противник: «${unit.name}» ушёл в разведку — маршрут ${route.map(p => `(${p.col},${p.row})`).join('→')}.`); } catch (e) {}
        });
    }
    return observed;
}

function operationalAIProcessBtrTransports() {
    const handled = new Set();
    if (!isOfflineCampaignAIEnabled()) return handled;
    const c = appData.campaign, units = c.enemyOpUnits || [];
    const living = u => u && !u.isDestroyed && !u.isSurrendered && !u.embarkedInBtr && !u.hidden && !isOpUnitWipedOut(u) &&
        u.col != null && u.row != null && !operationalUnitInTacticalBattle(u);
    const carriers = units.filter(u => living(u) && (u.type === 'btr_platoon' || /БТР|BTR/i.test(u.name || '')));
    const seats = u => u.vehicleList ? u.vehicleList.filter(v => v && !v.isDestroyed && !v.destroyed && !(v.fighters && !v.fighters.some(f => f && f.hp > 0))).length :
        Math.max(1,(u.squads || []).filter(s => s && (s.armor || /БТР|BTR/i.test(s.name || '')) &&
            (s.fighters || []).some(f => f && f.hp > 0)).length);
    const passengers = u => (u.squads || []).filter(s => s && !s.isDestroyed && (s.fighters || []).some(f => f && f.hp > 0));
    carriers.forEach(carrier => {
        // ⚡ v13.257 (итерация 13): одна попытка подбора на машину за фазу, радиус по ОД.
        //    С фиксированным радиусом 3 первый ближайший взвод забирал все шаги машины,
        //    и до остальных десантников она не доезжала никогда.
        //    Без ОД машина ещё может брать своих на своём гексе — поэтому ОД проверяются
        //    только в ветке подъезда.
        // ⚡ v13.257 (итерация 18, оп.п.3): машина с десантом высаживает взвод у цели.
        if (carrier.embarkedUnit || carrier.embarkedUnitId != null) {
            const passenger = carrier.embarkedUnit
                ? units.find(u => u && u.name === carrier.embarkedUnit)
                : (carrier.embarkedUnitId != null ? units[Number(carrier.embarkedUnitId)] : null);
            if (!passenger) { delete carrier.embarkedUnit; delete carrier.embarkedUnitId; return; }
            const visibleContact = (c.opUnits || []).filter(player => player && !player.isDestroyed && !player.isSurrendered &&
                player.detected === true && !player.hidden && !player.embarkedInBtr && player.col != null && player.row != null &&
                !operationalUnitInTacticalBattle(player));
            const nearContact = visibleContact.some(player => getOpHexDistance(carrier.col, carrier.row, player.col, player.row) <= 3);
            // Или машина уже довезла десант до точки своего задания / цели плана.
            const target = (carrier.enemyAI && (carrier.enemyAI.planTarget || carrier.enemyAI.targetHex)) || null;
            const arrived = !!target && target.col != null && target.row != null &&
                getOpHexDistance(carrier.col, carrier.row, Number(target.col), Number(target.row)) <= 1;
            if (!nearContact && !arrived) return;
            if (operationalAIDisembarkPassenger(carrier, passenger)) {
                handled.add(passenger.name);
                if (typeof log === 'function') {
                    try { log(`🚌 Противник: «${passenger.name}» высажен с «${carrier.name}» на гексе ${carrier.col},${carrier.row}` +
                        `${nearContact ? ' — пехота вступает в бой' : ' — десант доставлен к цели'}.`); } catch (e) {}
                }
            }
            return;
        }
        const reach = Math.max(1, Math.floor(Number(carrier.ap) || 0)) * 3;
        const currentTurn = Number(c.currentTurn) || 1;
        const candidates = units.filter(u => living(u) && u !== carrier && !handled.has(u.name) &&
            // ⚡ v13.257 (итерация 18, оп.п.3): только что высаженный взвод не сажается обратно.
            !(Number(u.operationalBtrDeliveredTurn) > 0 && currentTurn - Number(u.operationalBtrDeliveredTurn) < 2) &&
            /infantry|btr_infantry|engineer|rifle/i.test(String(u.type || '')) &&
            !/БТР|BTR/i.test(u.name || '') && passengers(u).length > 0 && (typeof tacticalPackBtrPassengers === 'function' && tacticalPackBtrPassengers(passengers(u), seats(carrier))) &&
            passengers(u).every(s => !s.armor && !s.isVehicle && (s.fighters || []).length <= 10 && !(s.crewInstances || []).some(ci => ci && ci.active !== false && (getFactionCrewWeapons(s.faction || u.faction) || []).some(w => w.name === ci.weaponName && ['at_gun','tank_gun','mortar'].includes(w.type)))))
            .map(u => ({u,dist:getOpHexDistance(carrier.col,carrier.row,u.col,u.row)}))
            .filter(x => x.dist <= reach).sort((a,b) => a.dist-b.dist);
        const candidate = candidates[0]; if (!candidate) return;
        const passenger = candidate.u;
        if (candidate.dist > 0) {
            const route = getRouteToTarget(carrier.col,carrier.row,passenger.col,passenger.row,carrier);
            if (!route || !route.length || Number(carrier.ap) <= 0) return;
            operationalAIMove(carrier,route);
            handled.add(carrier.name); handled.add(passenger.name);
            if (operationalUnitInTacticalBattle(carrier)) return;
        }
        if (carrier.col !== passenger.col || carrier.row !== passenger.row) return;
        passenger.embarkedCol = passenger.col; passenger.embarkedRow = passenger.row;
        passenger.mobilityBeforeBtr = passenger.mobility || 'foot';
        passenger.embarkedInBtr = true; passenger.btrIds = [units.indexOf(carrier)]; passenger.hidden = true;
        passenger.col = null; passenger.row = null;
        carrier.embarkedUnit = passenger.name; carrier.embarkedUnitId = units.indexOf(passenger);
        handled.delete(carrier.name); handled.add(passenger.name);
        log(`🚌 Противник: «${passenger.name}» сел в «${carrier.name}»; десант следует вместе с БТР.`);
    });
    return handled;
}
