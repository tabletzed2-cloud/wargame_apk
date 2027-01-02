// ⚡ BUILD-МАРКЕР: v13.319
// Оперативная артиллерия ИИ: смена позиции после залпа и планирование
// навесного огня по гексам (видимые цели, память об огне, реестр
// контактов). Вынесено из index.html (п.1 обзора: монолит): правила залпа,
// амуниция и обнаружение живут рядом с другими файлами ИИ, а не в двадцати
// тысячах строк движка.
// Все зависимости движка (гексы, амуниция, обнаружение) вызываются через
// глобальные имена с проверкой typeof — файл грузится после движка, но не
// зависит от порядка объявлений внутри него.

// ⚡ v13.257 (п.1 обзора, монолит): номер хода читается из кампании, а не из
// глобальной переменной движка: файл должен работать без неё.
function operationalArtilleryTurn() {
    const camp = (typeof appData !== 'undefined' && appData && appData.campaign) || null;
    const turn = Number(camp && camp.currentTurn);
    if (Number.isFinite(turn) && turn > 0) return turn;
    return typeof currentTurn !== 'undefined' && Number.isFinite(Number(currentTurn)) ? Number(currentTurn) : 1;
}

function operationalAIRepositionEnemyArtillery(art, targets, grid) {
    if (!art || Number(art.ap) <= 0 || !Array.isArray(targets) || !targets.length || typeof getRouteToTarget !== 'function') return false;
    const range = (typeof operationalHexFireRange === 'function') ? operationalHexFireRange(art) : 10;
    const currentTurn = Number(appData.campaign.currentTurn) || 1;
    const streak = Number(art.enemyAIFireStreak) || 0;
    // ⚡ v13.257 (п.3): батарея меняет позицию не только по счётчику залпов.
    //    Достаточно того, что её РАСКРЫЛИ и она под обстрелом/под наблюдением:
    //    «поработал несколько ходов — сменил гекс» против контрбатарейной борьбы.
    const ownKey = `${Number(art.col)},${Number(art.row)}`;
    const ownCell = grid && grid[ownKey];
    const shelledHere = !!(ownCell && ownCell.areaFire && ownCell.areaFire.owner === 'player');
    const spotted = art.detected === true;
    const threatened = spotted && (shelledHere || (typeof operationalAIHexUnderPlayerGuns === 'function' &&
        operationalAIHexUnderPlayerGuns(Number(art.col), Number(art.row), { range: range, anyUnit: true })));
    if (streak < 2 && !threatened) return false;
    if (art.enemyAIRepositionedTurn === currentTurn) return false;
    if (threatened && art.enemyAIThreatLoggedTurn !== currentTurn) {
        art.enemyAIThreatLoggedTurn = currentTurn;
        try { log(`🧠 Артиллерия противника «${art.name}»: позиция раскрыта и под огнём — расчёт снимается с гекса.`); } catch (e) {}
    }
    const occupied = new Set((appData.campaign.enemyOpUnits || []).filter(u => u && u !== art && !u.isDestroyed && !u.isSurrendered &&
        Number.isFinite(Number(u.col)) && Number.isFinite(Number(u.row))).map(u => `${u.col},${u.row}`));
    const playerOccupied = new Set((appData.campaign.opUnits || []).filter(u => u && !u.isDestroyed && !u.isSurrendered &&
        Number.isFinite(Number(u.col)) && Number.isFinite(Number(u.row))).map(u => `${u.col},${u.row}`));
    const candidates = Object.keys(grid || {}).map(key => {
        const [col, row] = key.split(',').map(Number);
        if (!Number.isFinite(col) || !Number.isFinite(row) || key === `${art.col},${art.row}` || occupied.has(key) || playerOccupied.has(key)) return null;
        if (typeof isHexInPlayableArea === 'function' && !isHexInPlayableArea(appData.campaign.scenario, col, row)) return null;
        const nearestThreat = Math.min(...targets.map(target => getOpHexDistance(col, row, target.col, target.row)));
        if (nearestThreat <= 2 || nearestThreat > range) return null;
        let route = [];
        try { route = getRouteToTarget(Number(art.col), Number(art.row), col, row, art) || []; } catch (e) {}
        if (!route.length) return null;
        let cost = 0, prev = { col: Number(art.col), row: Number(art.row) };
        for (const step of route) {
            const stepCost = (typeof getOpPlannedMoveCost === 'function')
                ? getOpPlannedMoveCost(art, prev.col, prev.row, Number(step.col), Number(step.row))
                : getOpMoveCost(art, prev.col, prev.row, Number(step.col), Number(step.row));
            if (!Number.isFinite(stepCost)) return null;
            cost += stepCost; prev = step;
        }
        return { col, row, route, cost, nearestThreat, cover: (grid[key] && grid[key].markers || []).includes('forest') ? 1 : 0 };
    }).filter(candidate => candidate && candidate.cost <= Number(art.ap));
    candidates.sort((a, b) => a.cost - b.cost || b.nearestThreat - a.nearestThreat || b.cover - a.cover);
    const destination = candidates[0];
    if (!destination) return false;
    let moved = 0;
    for (const step of destination.route) {
        const cost = (typeof getOpPlannedMoveCost === 'function')
            ? getOpPlannedMoveCost(art, Number(art.col), Number(art.row), Number(step.col), Number(step.row))
            : getOpMoveCost(art, Number(art.col), Number(art.row), Number(step.col), Number(step.row));
        if (!Number.isFinite(cost) || cost <= 0 || cost > Number(art.ap)) break;
        art.ap -= cost;
        if (typeof opRecordPrevPos === 'function') opRecordPrevPos(art);
        art.col = Number(step.col); art.row = Number(step.row); art.movedThisTurn = true; moved++;
    }
    if (moved) {
        art.enemyAIFireStreak = 0;
        art.enemyAIRepositionedTurn = operationalArtilleryTurn();
        try { log(`🧠 Артиллерия противника «${art.name}» сменила позицию после серии залпов.`); } catch (e) {}
        return true;
    }
    return false;
}

// ⚡ v13.319 (п.9): журнал решений ИИ-артиллерии — почему батарея стреляла
//    или молчала (диагностика «миномёты не обстреливали»). Хранится в
//    campaign.aiArtilleryDecisions (кольцо на 200), читается автоплейтестом.
function noteAIArtilleryDecision(campaign, art, outcome, extra) {
    try {
        if (!campaign || !art) return;
        if (!Array.isArray(campaign.aiArtilleryDecisions)) campaign.aiArtilleryDecisions = [];
        const rec = { turn: campaign.currentTurn || 1, unit: art.name || null, outcome };
        if (extra) Object.assign(rec, extra);
        campaign.aiArtilleryDecisions.push(rec);
        if (campaign.aiArtilleryDecisions.length > 200) {
            campaign.aiArtilleryDecisions.splice(0, campaign.aiArtilleryDecisions.length - 200);
        }
    } catch (e) {}
}
function planEnemyArtilleryFire() {
    const campaign = (typeof appData !== 'undefined' && appData && appData.campaign) ? appData.campaign : null;
    if (!campaign || campaign.online || !campaign.opMapGrid) return;
    const turn = campaign.currentTurn || 1;
    const grid = campaign.opMapGrid;
    const ours = (campaign.opUnits || []).filter(u => u && !u.isDestroyed && !u.embarkedInBtr &&
        u.col != null && u.row != null && u.detected === true);
    // ⚡ v13.319 (п.9): раньше при нуле обнаруженных батарея молчала ВСЕГДА —
    //    в т.ч. на «Сложной», где слепой огонь по ключевым гексам задуман.
    //    Теперь ранний выход только ниже сложной; решения пишутся в журнал.
    const aiLevel = (typeof operationalAIDifficultyLevel === 'function') ? operationalAIDifficultyLevel() : 1;
    if (!ours.length && aiLevel < 2) {
        (campaign.enemyOpUnits || []).forEach(art => {
            if (art && typeof isMediumArtillery === 'function' && isMediumArtillery(art) && !art.isDestroyed) {
                noteAIArtilleryDecision(campaign, art, 'no-detected-targets');
            }
        });
        return;
    }
    const doctrine = campaign.enemyAIDoctrine;
    const strategicHexes = [];
    const plan = doctrine && doctrine.plan || {};
    (plan.route || []).concat(plan.objectives || [], plan.followUpTargets || []).forEach(point => {
        if (Array.isArray(point) && point.length >= 2) strategicHexes.push({ col: Number(point[0]), row: Number(point[1]) });
    });
    // ⚡ v13.257: приоритетные гексы обстрела берутся из целей сценария для
    //    фракции ИИ, а не из констант карты «Валенсия».
    if (typeof operationalAIScenarioObjectiveHexes === 'function') {
        try {
            operationalAIScenarioObjectiveHexes(doctrine).forEach(hex => strategicHexes.push({ col: hex.col, row: hex.row, kind: hex.kind }));
        } catch (e) {}
    }
    const hexGroups = new Map();
    ours.forEach(unit => {
        const key = `${unit.col},${unit.row}`;
        if (!hexGroups.has(key)) hexGroups.set(key, []);
        hexGroups.get(key).push(unit);
    });
    const fireHexes = new Set();
    // ⚡ v13.257: контрбатарейные цели из памяти об огне игрока.
    const remembered = (typeof enemyAIFireMemoryHexes === 'function') ? enemyAIFireMemoryHexes(OP_FIRE_MEMORY_TURNS) : [];
    let planned = 0;
    (campaign.enemyOpUnits || []).forEach(art => {
        if (!art || art.isDestroyed || art.isSurrendered || operationalUnitInTacticalBattle(art) || art.col == null || art.row == null) return;
        if (typeof isMediumArtillery !== 'function' || !isMediumArtillery(art)) return;
        if (typeof operationalAIArtilleryHasAmmo === 'function' && !operationalAIArtilleryHasAmmo(art)) {
            noteAIArtilleryDecision(campaign, art, 'no-ammo');
            return;
        }
        const range = (typeof operationalHexFireRange === 'function') ? operationalHexFireRange(art) : 10;
        const candidates = Array.from(hexGroups.entries()).map(([key, group]) => {
            const [col, row] = key.split(',').map(Number);
            const distance = getOpHexDistance(art.col, art.row, col, row);
            if (distance > range || (typeof isHexInPlayableArea === 'function' && !isHexInPlayableArea(campaign.scenario, col, row))) return null;
            const cell = grid[key] || (grid[key] = { types: ['grass'], markers: [] });
            if (cell.areaFire || fireHexes.has(key)) return null;
            const objectiveValue = strategicHexes.reduce((best, point) => Math.min(best, getOpHexDistance(col, row, point.col, point.row)), Infinity);
            const clusterValue = Math.max(0, group.length - 1) * 4;
            const strategicValue = objectiveValue <= 1 ? 5 - objectiveValue * 2 : 0;
            const unitValue = group.reduce((sum, unit) => sum + (isArmoredUnit(unit) ? 2 : 1), 0);
            // ⚡ v13.319 (п.8): на «Сложной» — подготовка наступления: цели у
            //    ключевых гексов получают бонус, батарея бьёт перед штурмом.
            const prepBoost = (aiLevel === 2 && objectiveValue <= 1) ? 2 : 0;
            const score = clusterValue + strategicValue + unitValue + prepBoost - distance * 0.2;
            return { key, col, row, group, distance, score };
        }).filter(Boolean);
        // ⚡ v13.318 (п.17, сложность «Сложная»): миномёты и САУ накрывают
        //    ключевые гексы сценария (перекрёстки, ДОТы) и без обнаруженных
        //    целей — огонь по площади: урон по-прежнему только по
        //    обнаруженным отрядам (resolveOperationalAreaFire).
        if (typeof operationalAIDifficultyLevel === 'function' && operationalAIDifficultyLevel() === 2) {
            strategicHexes.forEach(point => {
                const key = `${point.col},${point.row}`;
                if (fireHexes.has(key)) return;
                const cell = grid[key] || (grid[key] = { types: ['grass'], markers: [] });
                if (cell.areaFire) return;
                const distance = getOpHexDistance(art.col, art.row, point.col, point.row);
                if (distance > range || (typeof isHexInPlayableArea === 'function' && !isHexInPlayableArea(campaign.scenario, point.col, point.row))) return;
                candidates.push({ key, col: point.col, row: point.row, group: [], distance, score: 1.2 - distance * 0.1, blind: true });
            });
        }
        candidates.sort((a, b) => b.score - a.score || a.distance - b.distance);
        // ⚡ v13.257: контрбатарейные цели из памяти об огне игрока. Гекс, с
        //    которого недавно стреляли, остаётся подозрительной огневой
        //    точкой даже после того, как отряд ушёл в тень.
        const bestVisible = candidates[0] ? candidates[0].score : -Infinity;
        // ⚡ v13.257 (п.3): контакты, потерянные из виду, тоже остаются целями для
        //    навесного огня: это не стрельба «по невидимому отряду», а обстрел
        //    места, где противника видели недавно. Урон по-прежнему получают
        //    только обнаруженные отряды (resolveOperationalAreaFire фильтрует detected === true).
        let lostContacts = [];
        if (typeof operationalAIKnownContactHexes === 'function') {
            try { lostContacts = operationalAIKnownContactHexes(OP_AI_CONTACT_FIRE_AGE); } catch (e) { lostContacts = []; }
        }
        const memoryTarget = lostContacts.map(entry => {
            const distance = getOpHexDistance(art.col, art.row, entry.col, entry.row);
            if (distance > range) return null;
            if (typeof isHexInPlayableArea === 'function' && !isHexInPlayableArea(campaign.scenario, entry.col, entry.row)) return null;
            const cell = grid[entry.key] || (grid[entry.key] = { types: ['grass'], markers: [] });
            if (cell.areaFire || fireHexes.has(entry.key)) return null;
            return { key: entry.key, col: entry.col, row: entry.row, group: [], distance, contact: true,
                score: 2.6 + entry.strength * 0.2 - entry.age * 1.2 - distance * 0.2, remembered: true };
        }).filter(Boolean).sort((a, b) => b.score - a.score || a.distance - b.distance)[0] || null;
        const fireMemoryTarget = remembered.map(entry => {
            const distance = getOpHexDistance(art.col, art.row, entry.col, entry.row);
            if (distance > range) return null;
            if (typeof isHexInPlayableArea === 'function' && !isHexInPlayableArea(campaign.scenario, entry.col, entry.row)) return null;
            const cell = grid[entry.key] || (grid[entry.key] = { types: ['grass'], markers: [] });
            if (cell.areaFire || fireHexes.has(entry.key)) return null;
            return { key: entry.key, col: entry.col, row: entry.row, group: [], distance,
                score: 3.2 + entry.score + (aiLevel === 2 ? 1.5 : 0) - distance * 0.2, remembered: true };
        }).filter(Boolean).sort((a, b) => b.score - a.score || a.distance - b.distance)[0] || null;
        // Объединяем два источника памяти: контакты штаба и память об огне.
        const rememberedTarget = [memoryTarget, fireMemoryTarget].filter(Boolean)
            .sort((a, b) => b.score - a.score || a.distance - b.distance)[0] || null;
        const chosen = (!candidates[0] || (rememberedTarget && rememberedTarget.score > bestVisible)) ? rememberedTarget : candidates[0];
        if (!chosen) {
            noteAIArtilleryDecision(campaign, art, 'no-target-in-range', { range });
            return;
        }
        noteAIArtilleryDecision(campaign, art, chosen.blind ? 'blind-strategic' : (chosen.remembered ? 'remembered' : 'visible'), {
            hex: chosen.key, score: Math.round(Number(chosen.score) * 10) / 10, distance: chosen.distance, targets: (chosen.group || []).length
        });
        const cell = grid[chosen.key];
        fireHexes.add(chosen.key);
        if (typeof addOperationalArtilleryNoise === 'function') addOperationalArtilleryNoise(art, undefined, 'player');
        // ⚡ v13.257: батарея больше не «пропадает» после залпа принудительно.
        //    Непрямой огонь даёт анонимные маркеры шума, а точное раскрытие
        //    считает обычная проверка обнаружения (наблюдатель, БПЛА, разведка).
        //    Игрок, который засёк батарею, получает право на контрбатарейный удар —
        //    иначе п.3 «сохранять миномёты и САУ» работал бы только для ИИ.
        art.noiseMarker = false;
        const mark = buildOpAreaFireMark(art, turn - 1, 3);
        mark.owner = 'enemy';
        cell.areaFire = mark;
        art.enemyAIFireStreak = Number(art.enemyAILastFireTurn) === Number(turn) - 1
            ? (Number(art.enemyAIFireStreak) || 0) + 1 : 1;
        art.enemyAILastFireTurn = Number(turn);
        // ⚡ v13.257 (п.2): паритет с игроком. Батарея ИИ после залпа проходит
        //    ТУ ЖЕ проверку обнаружения, что и своя артиллерия
        //    (opCheckUnitDetection, fireType:'indirect'): обезличенные маркеры
        //    «Шум» достаются другой стороне, а точное раскрытие считает обычная
        //    проверка наблюдателями. Так контрбатарейная борьба работает в обе
        //    стороны, и батарея не «исчезает» после выстрела.
        let detection = null;
        if (typeof opCheckUnitDetection === 'function') {
            try { detection = opCheckUnitDetection(art, { fireType: 'indirect', log: false }); } catch (e) { detection = null; }
        }
        if (!detection || detection.result !== 'noise' || art.enemyAIDetectLoggedTurn !== turn) {
            art.enemyAIDetectLoggedTurn = turn;
            try {
                const outcome = detection && detection.result;
                if (outcome === 'detected') log('🔴 Батарея противника после залпа вскрыта: позиция видна вашим наблюдателям.');
                else if (outcome === 'noise') log('❗ Залп батареи противника: в её гексе и двух соседних появились обезличенные маркеры «Шум».');
            } catch (e) {}
        }
        planned++;
        if (chosen.remembered && art.enemyAIMemoryLoggedTurn !== turn) {
            art.enemyAIMemoryLoggedTurn = turn;
            try {
                log(chosen.contact
                    ? '🎯 Артиллерия противника: обстрел гекса ' + chosen.key + ' — там недавно был контакт.'
                    : '🎯 Артиллерия противника: огонь по запомненной огневой точке на гексе ' + chosen.key + ' — там недавно стреляли.');
            } catch (e) {}
        }
        if (art.enemyAIFireStreak >= 2) operationalAIRepositionEnemyArtillery(art, ours, grid);
    });
    if (planned) {
        try { resolveOperationalAreaFire(); } catch (e) { console.warn('enemy artillery:', e.message); }
    }
}
