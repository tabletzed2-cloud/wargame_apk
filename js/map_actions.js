// ⚡ BUILD-МАРКЕР: v13.319
// v13.062: correct ranges, melee immunity, bicycle controls and tank guns.
// ⚡ v13.061: explicit and morale-driven tactical retreat; respect melee and active side.
// ═══════════════════════════════════════════════════════════════════════════
// ⚡ v13.054 (R39#4): ДЕЙСТВИЯ ОТРЯДА ПРЯМО НА ТАКТИЧЕСКОЙ КАРТЕ
//
//   Клик по своему отряду на карте боя → под картой появляется панель со ВСЕМИ
//   кнопками действий (стрелковое, орудия, ПТО, подавление, гранаты, связка,
//   рукопашная, снайпер, бутылкомёт, пулемёты ДОТа). Движение — как раньше,
//   кликом по подсвеченному гексу.
//
//   Атака: кнопка → «выберите отряд противника» (клик по врагу на карте или
//   кнопка в списке целей) → дистанция и укрытие подставляются автоматически
//   → выполняется ТА ЖЕ функция, что и во вкладке «Отряды» (тратит ОД, патроны,
//   учитывает карточки/модификаторы, лимиты выстрелов) → результат
//   (попадания / урон / пробития) АВТОМАТИЧЕСКИ применяется к выбранному
//   отряду противника: 1 ед. урона = −1 ОЗ случайному живому бойцу
//   (как «💥 Получить урон» у себя), пробитие — модули/экипаж техники,
//   подавление — статус «Подавлен» у цели. В онлайне потери уходят оппоненту
//   (dmgOut по разнице ОЗ), подавление — отдельным полем supOut.
//
//   Если цель НЕ выбрана (старый порядок — модалка с ручной дистанцией), всё
//   работает как раньше: результат только в лог, урон оппонент вносит сам.
// ═══════════════════════════════════════════════════════════════════════════

// Internal AP remain half-points. Preserve quarter-point road movement in the UI.
function formatTacticalAP(value) {
    const number = Number(value);
    return (Number.isFinite(number) ? Math.max(0, Math.round(number * 50) / 100) : 0).toString().replace('.', ',');
}

// ⚡ v13.243: орудия и миномёты не повреждают ДОТ и расчёт ДОТа.
var MAP_ORDNANCE_DOT_IMMUNE_REASON = 'орудия и миномёты не повреждают ДОТ и его расчёт';
function mapOrdnanceSkipsDot(squad) {
    return typeof mapActionEnemyIsDot === 'function' ? mapActionEnemyIsDot(squad) : /ДОТ|дзот|бункер/i.test(String(squad && squad.name || ''));
}
// ⚡ v13.244 (решение игрока): у САУ калибр мал — каждое попадание САУ по ДОТу даёт бросок
//    d10, и только на 10 одна амбразура выведена (её расчёт ослеплён); расчёт HP не теряет.
var MAP_SAU_DOT_EMBRASURE_ROLL = 10;
function mapOrdnanceCanStrikeDot(shooter) {
    if (!shooter) return false;
    return shooter.type === 'sau_battery' || shooter.unitType === 'sau_battery' || /(^|[^А-ЯЁа-яё])САУ([^А-ЯЁа-яё]|$)/.test(String(shooter.name || ''));
}
function mapSauStrikeDotEmbrasures(dot, hits, res, shooterName) {
    const n = Math.max(0, Math.floor(Number(hits) || 0));
    if (!dot || !n) return 0;
    let out = 0;
    const rolls = [];
    for (let h = 0; h < n; h++) {
        const roll = typeof rollD10 === 'function' ? rollD10() : 1 + Math.floor(Math.random() * 10);
        rolls.push(roll);
        if (roll < MAP_SAU_DOT_EMBRASURE_ROLL) continue;
        const done = typeof tacticalDisableDotEmbrasure === 'function'
            ? tacticalDisableDotEmbrasure(dot, `САУ${shooterName ? ` «${shooterName}»` : ''}: снаряд повредил амбразуру ДОТа «${dot.name}» (d10=${roll})`)
            : false;
        if (done) out++;
    }
    const note = out ? `🏰 САУ: выведено амбразур — ${out} (d10=${rolls.join(', ')}, нужно ${MAP_SAU_DOT_EMBRASURE_ROLL}), расчёт ДОТа цел`
        : `🏰 САУ: амбразуры ДОТа целы (d10=${rolls.join(', ')}, нужно ${MAP_SAU_DOT_EMBRASURE_ROLL}), расчёт не пострадал`;
    if (res && Array.isArray(res.notes)) res.notes.push(note);
    if (!out) { try { log(`🏰 «${dot.name}»: ${note.replace('🏰 ', '')}.`); } catch (e) {} }
    return out;
}
var MAP_ACTION_LOC_NAMES = ['Рикошет', 'Корпус', 'Гусеницы', 'Башня', 'Двигатель', 'Укладка/бак'];
var MAP_ACTION_LOC_KEYS = ['ricochet', 'hull', 'suspension', 'turret', 'engine', 'ammo'];

// Описание действий: какие цели допустимы и при каких условиях кнопка видна
var MAP_ACTION_DEFS = [
    {id:'panzerblinde', label:'💥 Ослепляющая граната', targets:'vehicle', maxDist:1, show:s => !s.armor && Number(s.panzerblindeCharges)>0},
    {id:'thermite', aiOnly:true, label:'🧨 Термитный заряд', targets:'any', maxDist:1, show:s => Number(s.thermiteCharges)>0},
    {id:'flamethrower', aiOnly:true, label:'🔥 Огнемёт РОКС', targets:'infantry', maxDist:1, show:s => !!(s.effects && s.effects.flamethrower && s.effects.flamethrower.charges>0)},
    { id: 'smallArms',       label: '🔫 Стрелковое / пулемёты', targets: 'infantry',      small: true, icon: 'images/btn_attack_smallarms.png',
      // ⚡ v13.137 (п.3): без патронов кнопка стрельбы недоступна.
      show: s => !(s.name || '').includes('ДОТ') && (s.ammoSmall || 0) > 0 },
    { id: 'ordnance',        label: '💥 Орудия / миномёты',     targets: 'any',
      show: s => mapActionHasCrewType(s, ['at_gun', 'mortar', 'tank_gun']) },
    { id: 'vehicle',         label: '🚀 ПТО по технике',        targets: 'vehicle',
      show: s => mapActionHasCrewType(s, ['at_gun', 'tank_gun']) },
    { id: 'sniper',          label: '🎯 Снайперский выстрел',   targets: 'infantry', small: true, icon: 'images/btn_sniper_aim.png',
      // ⚡ v13.137 (п.3): снайперский выстрел без патронов тоже недоступен.
      show: s => mapActionHasSniper(s) && (s.ammoSmall || 0) > 0 },
    // ⚡ v13.238: снайпер по технике — только прицельно в мехвода, 5 % (d20 = 20).
    //    Кнопка видна, лишь когда на карте обнаружена вражеская машина.
    { id: 'sniperDriver',    label: '🎯 Снайпер: по мехводу',   targets: 'vehicle', small: true, icon: 'images/btn_sniper_aim.png',
      show: s => mapActionHasSniper(s) && (s.ammoSmall || 0) > 0 },
    { id: 'suppressiveFire', label: '💫 Подавить (2,5 ОД)',     targets: 'infantry', small: true,
      show: s => !s.armor && !(s.name || '').includes('ДОТ') && (s.ammoSmall || 0) > 0 },
    { id: 'grenades',        label: '💣 Гранаты (до 1 гекса)', targets: 'infantry', maxDist: 1,
      icon: 'images/btn_grenades.png',
      show: s => !s.armor },
    { id: 'phosphorusGrenades', label: '☄️ Фосфорные гранаты (до 1 гекса)', targets: 'infantry', maxDist: 1,
      show: s => !s.armor && Number(s.phosphorusGrenades) > 0 },
    { id: 'molotovBottles', label: '🍾 Бутылки с зажигательной смесью (до 1 гекса)', targets: 'infantry', maxDist: 1,
      show: s => !s.armor && typeof molotovBottlesStock === 'function' && molotovBottlesStock(s) > 0 },
    // ⚡ v13.238: связка по ДОТу — 10 гранат, 60 % (d10 5+), игрок выбирает амбразуру или дверь.
    { id: 'satchel',         label: '🧨 Связка гранат (техника рядом)', targets: 'vehicle', maxDist: 1, dotOk: true,
      icon: 'images/btn_satchel.png',
      show: s => !s.armor },
    // ⚡ v13.227: бутылка с зажигательной смесью (карта «Коктейль Молотова») — с карты и для ИИ.
    // ⚡ v13.303 (п.3): бутылка по технике — только соседний гекс (было до 2).
    { id: 'molotovThrow',    label: '🍾 Бутылка КС (техника в соседнем гексе)', targets: 'vehicle', maxDist: 1,
      show: s => !s.armor && !!(s.effects && s.effects.molotov) && typeof molotovBottlesStock === 'function' && molotovBottlesStock(s) > 0 },
    { id: 'melee',           label: '⚔️ Рукопашная (тот же гекс)',   targets: 'infantry', maxDist: 0,
      show: s => !s.armor },
    { id: 'molotovCrew',     label: '🍾 Бутылкомёт по технике', targets: 'vehicle',  small: true,
      show: s => mapActionHasCrewFlag(s, 'isMolotov') },
    { id: 'ampulomet',       label: '🔥 Ампуломёт по технике',  targets: 'vehicle',  small: true, maxDist: 8, // ⚡ v13.272: не дальше очерченной дальности (effectiveRange 8)
      show: s => mapActionHasCrewFlag(s, 'isAmpulomet') },
    { id: 'atGrenade',       label: '💥 Кумулятивная винт. граната', targets: 'vehicle', maxDist: 2,
      show: s => (s.atRifleGrenades || 0) > 0 }
];

// ⚡ v13.271: без снарядов расчёт орудий/миномётов/ПТО стреляет из личного оружия.
// ⚡ v13.301 (п.1): ИСКЛЮЧЕНИЕ для миномётов — миномётный расчёт без снарядов из
//    личного оружия не стреляет: игрок выбрал «Орудия/миномёты» и ждёт миномётный
//    огонь, а винтовки под видом миномётной атаки его только путают. Отказ даёт
//    attackOrdnance с явной причиной.
function mapActionOrdnanceSmallFallback(squad) {
  if (!squad || squad.armor || (squad.name || '').includes('ДОТ')) return false;
  if ((squad.crewInstances || []).some(ci => {
    if (!ci || ci.active === false) return false;
    const list = (typeof mapActionCrewWeapons === 'function' && mapActionCrewWeapons(squad)) || [];
    const w = list.find(x => x && x.name === ci.weaponName);
    return !!(w && w.type === 'mortar');
  })) return false;
  return !(Number(squad.ammoOrdnance) > 0) && (Number(squad.ammoSmall) || 0) > 0;
}

// Отряд выбран на карте (клик) → он же становится активным во вкладке «Отряды»
//    (действия с карты выполняются функциями этой вкладки для currentSquad)
function mapActionsOnSelect(idx) {
    if (typeof mapCloseQuickActionMenu === 'function') mapCloseQuickActionMenu();
    try {
        if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== idx && typeof selectSquad === 'function') selectSquad(idx);
    } catch (e) {}
    if (appData && appData.map) {
        appData.map.pendingMapAttack = null;
        appData.map.pendingMapBinoculars = null;
        appData.map.pendingAmpulometSmoke = null;
        appData.map.pendingArtilleryCall = null;
    }
    renderMapActionPanel();
}

function mapActionCrewWeapons(squad) {
    try { return getFactionCrewWeapons(squad.faction) || []; } catch (e) { return []; }
}
function mapActionHasCrewType(squad, types) {
    const cws = mapActionCrewWeapons(squad);
    return (squad.crewInstances || []).some(ci => {
        if (!ci || ci.active === false || ci.status === 'destroyed') return false;
        const cw = cws.find(w => w.name === ci.weaponName);
        return !!cw && types.indexOf(cw.type) >= 0;
    });
}
function mapActionHasCrewFlag(squad, flag) {
    const cws = mapActionCrewWeapons(squad);
    return (squad.crewInstances || []).some(ci => {
        if (!ci || ci.active === false || ci.status === 'destroyed') return false;
        const cw = cws.find(w => w.name === ci.weaponName);
        return !!cw && !!cw[flag];
    });
}
function mapActionCanUseCoordinatedBarrage(squad) {
    if (!squad || squad.armor) return false;
    const hasCard = typeof tacticalSquadHasCard === 'function'
        ? tacticalSquadHasCard(squad, 'Скоординированный заградительный огонь')
        : (squad.appliedCards || []).includes('Скоординированный заградительный огонь');
    if (!hasCard) return false;
    // ⚡ v13.258 (тактика п.9): бонус даёт вторую цель подавления ЛЮБОМУ
    //    пехотному отделению — ограничение на «поддержку/пулемёт/миномёт» снято.
    return true;
}
// ⚡ v13.225: есть ли видимая вражеская техника/ДОТ в пределах maxDist от гекса pos.
function mapActionArmorTargetNearby(pos, maxDist) {
    if (!pos || !appData || !appData.map || !appData.map.grid) return true;
    try {
        return (appData.map.enemySquads || []).some((enemy, i) => {
            if (!(mapActionEnemyIsVehicle(enemy) || mapActionEnemyIsDot(enemy)) || !mapActionEnemyTargetable(enemy)) return false;
            return mapActionHexDistance(pos, getBattleSquadHex(appData.map.grid, i, true)) <= maxDist;
        });
    } catch (e) { return true; }
}
// ⚡ v13.238: на карте обнаружена хотя бы одна вражеская машина (для кнопки «Снайпер: по мехводу»).
function mapActionVehicleTargetVisible() {
    if (!appData || !appData.map) return false;
    try {
        return (appData.map.enemySquads || []).some(enemy => mapActionEnemyIsVehicle(enemy) && mapActionEnemyTargetable(enemy));
    } catch (e) { return false; }
}
function mapActionHexDistance(a, b) {
    if (!a || !b) return Infinity;
    try { return hexGridDistance(a.col, a.row, b.col, b.row); } catch (e) { return Infinity; }
}
function mapActionDotCrewIndices(squad, types) {
    const cws = mapActionCrewWeapons(squad);
    return (squad && squad.crewInstances || []).map((ci, index) => ({ ci, index }))
        .filter(({ ci }) => {
            if (!ci || ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded') return false;
            const cw = cws.find(w => w.name === ci.weaponName);
            return !!cw && types.includes(cw.type);
        }).map(item => item.index);
}
function mapActionHasSniper(squad) {
    let ws = [];
    try { ws = getFactionWeapons(squad.faction) || []; } catch (e) { return false; }
    return (squad.fighters || []).some(f => f && f.hp > 0 && ws.some(w => w.name === f.weapon && w.sniper));
}

// Боец, который может сходить за боеприпасами: не командир и не наводчик пулемёта.
function mapActionEligibleAmmoRunners(squad) {
    // ⚡ v13.206 (сохранено в v13.258): последний живой боец не уходит посыльным —
    //    отделение не может себя оставить без бойцов. Пополнение одиночного
    //    отделения решается БЕЗ посыльного: авто-пополнение на гексе склада
    //    (тактика п.11, tacticalTopUpSquadAtDepots) и кросс-взводный резерв.
    if (!squad || squad.hidden || squad.isDestroyed || (squad.fighters || []).filter(f => f && f.hp > 0 && !f.isAway).length < 2) return [];
    const excluded = new Set();
    const crewWeapons = mapActionCrewWeapons(squad);
    (squad.crewInstances || []).forEach(ci => {
        if (!ci) return;
        const weapon = crewWeapons.find(w => w && w.name === ci.weaponName);
        if (!weapon || weapon.type !== 'mg') return;
        const indices = Array.isArray(ci.fighterIndices) ? ci.fighterIndices : [];
        const explicit = [ci.gunnerIndex, ci.machineGunnerIndex, ci.operatorIndex]
            .map(Number).find(Number.isInteger);
        if (explicit !== undefined && indices.includes(explicit)) {
            excluded.add(explicit);
            return;
        }
        const namedGunner = indices.find(i => /пулем[её]тчик|наводчик.*пулем/i.test(String((squad.fighters || [])[i]?.name || '')));
        if (namedGunner !== undefined) excluded.add(namedGunner);
        else if (indices.length) excluded.add(indices[0]);
    });
    return (squad.fighters || []).map((fighter, index) => ({ fighter, index })).filter(({ fighter, index }) => {
        if (!fighter || fighter.hp <= 0 || fighter.isAway || fighter.isCommander || excluded.has(index)) return false;
        if (fighter.isMachineGunner || fighter.isGunner) return false;
        if ((squad.crewInstances || []).some(ci => ci && ci.active !== false && ci.status !== 'destroyed' &&
            (ci.fighterIndices || []).includes(index) && !(ci.fighterIndices || []).some(i =>
                i !== index && squad.fighters[i] && squad.fighters[i].hp > 0 && !squad.fighters[i].isAway))) return false;
        return !/командир|пулем[её]тчик|наводчик.*пулем/i.test(String(fighter.name || ''));
    });
}

function mapActionCanUseBinoculars(squad) {
    // ⚡ v13.231: наблюдатель ДОТа — бинокль за ОД наблюдения.
    if (typeof tacticalDotObservationSquad === 'function' && tacticalDotObservationSquad(squad)) return true;
    const label = `${(squad && squad.name) || ''} ${(squad && squad.opUnitName) || ''} ${(squad && squad.opUnitType) || ''}`;
    return (/(штаб|headquarters|\bhq\b|battalion_hq|company_hq|развед)/i.test(label) && !/снабж/i.test(label)) ||
        (squad && squad.faction === 'BeVe' && /снайперское звено OIP/i.test(String(squad.name || '')));
}

// Общая классификация стороны для симметричных тактических действий.
function mapActionSideOfSquad(squad) {
    if (appData && appData.map && Array.isArray(appData.map.enemySquads) && appData.map.enemySquads.includes(squad)) return 'enemy';
    if (appData && Array.isArray(appData.squads) && appData.squads.includes(squad)) return 'player';
    return null;
}
function mapActionEnemyAlive(enemy) {
    if (!enemy || enemy.isDestroyed || enemy.isRetreated || enemy.status === 'retreated') return 0;
    return (enemy.fighters || []).filter(f => f && f.hp > 0).length;
}
function mapActionEnemyTargetable(enemy) {
    return !!enemy && !enemy.camouflaged && enemy.hidden !== true && !!enemy.detected && !enemy.isRetreated && enemy.status !== 'retreated' && mapActionEnemyAlive(enemy) > 0 &&
        // ⚡ v13.208 (п.16): устаревший «detected» (видели раньше, сейчас вне зоны
        //    видимости) больше не делает врага целью — перепроверяем туман войны.
        (typeof mapActionEnemyHexInPlayerVision !== 'function' || !!mapActionEnemyHexInPlayerVision(enemy));
}
function mapActionEnemyHexInPlayerVision(enemy) {
    if (typeof tacticalEnemyHexVisibleNow !== 'function') return true;
    let key = null;
    try {
        const map = appData && appData.map;
        if (map && map.grid) {
            const pos = getBattleSquadHex(map.grid, (map.enemySquads || []).indexOf(enemy), true);
            if (pos) key = pos.key;
        }
        if (!key && Array.isArray(enemy && enemy.hexPos)) key = enemy.hexPos.join(',');
    } catch (e) { return true; }
    return !key || tacticalEnemyHexVisibleNow(key);
}
function mapActionEnemyIsVehicle(enemy) {
    return !!(enemy && (enemy.isVehicle || enemy.armor));
}
function mapActionEnemyIsDot(enemy) {
    if (!enemy) return false;
    if (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(enemy)) return true;
    return /ДОТ/i.test(String(enemy.name || ''));
}
// Пехотный бросок не является vehicle-атакой: техника и закрытый ДОТ
// исключаются из области поражения, а не только из списка целей модалки.
function mapActionInfantryAreaTargetEligible(enemy) {
    if (!enemy || mapActionEnemyIsVehicle(enemy)) return false;
    if (typeof tacticalVehicleIsArmored === 'function' && tacticalVehicleIsArmored(enemy)) return false;
    if (mapActionEnemyIsDot(enemy) && !enemy.dotDoorDestroyed) return false;
    return true;
}
function mapActionIsHexAreaAttackType(type) {
    return type === 'grenades' || type === 'molotovBottles' || type === 'phosphorusGrenades' ||
        type === 'ordnance' || type === 'suppressiveFire' || type === 'coordinatedSuppressiveFollowup';
}
function mapActionFormatActionLabel(def, squad) {
    if (!def) return '';
    if (def.id === 'grenades' && squad && typeof getSquadGrenadeReplacementInfo === 'function') {
        const info = getSquadGrenadeReplacementInfo(squad);
        if (info) {
            const esc = v => String(v || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
            const iconHtml = info.icon
                ? `<img class="grenade-card-btn-icon" src="${esc(info.icon)}" alt="${esc(info.cardName)}" style="width:18px;height:18px;object-fit:cover;border-radius:3px;border:1px solid #f1c40f;vertical-align:middle;margin-right:5px;">`
                : '';
            return `${iconHtml}💣 Гранаты · ${esc(info.shortName || info.cardName)} (до 1 гекса)`;
        }
    }
    // ⚡ v13.318 (п.14): у отряда с карточкой «Скоординированный заградительный
    //    огонь» кнопка подавления на КАРТЕ — отдельная, с эмблемой 🎯
    //    (не 💫 как обычное подавление): она накрывает сразу два гекса.
    if (def.id === 'suppressiveFire' && squad &&
        ((typeof tacticalCanUseCoordinatedSuppression === 'function' && tacticalCanUseCoordinatedSuppression(squad)) ||
         (typeof mapActionCanUseCoordinatedBarrage === 'function' && mapActionCanUseCoordinatedBarrage(squad)))) {
        return '🎯 Скоординированное подавление (2 гекса, 2,5 ОД)';
    }
    return def.label;
}

// ⚡ v13.266 (п.1): подпись действия с картинкой-эмблемой вместо emoji.
//    def.label с emoji остаётся для логов и статусов (текст); в HTML-местах
//    (панель действий, меню выбора цели, окно «Перед атакой») показываем
//    приложенную картинку (images/btn_*.png) и текст без ведущего emoji.
function mapActionEmblemText(label) {
    return String(label == null ? '' : label)
        .replace(/^[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{2049}\u{203C}]\s*/u, '');
}
function mapActionLabelHtml(def, squad) {
    if (!def) return '';
    const base = typeof mapActionFormatActionLabel === 'function' ? mapActionFormatActionLabel(def, squad) : String(def.label || '');
    if (!def.icon || base !== def.label) return base; // замена гранаты (готовый HTML) либо иконки нет
    const esc = v => String(v == null ? '' : v).replace(/[&<>\"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    return `<img src="${esc(def.icon)}" alt="" style="width:20px;height:20px;vertical-align:middle;margin-right:4px;object-fit:contain;">${esc(mapActionEmblemText(def.label))}`;
}

// Текущий выбранный на карте отряд (индекс в appData.squads) или -1
function mapActionSelectedIdx() {
    if (!appData || !appData.map) return -1;
    const idx = appData.map.selectedMoveSquadIdx;
    if (idx === null || idx === undefined || idx < 0) return -1;
    if (!appData.squads || !appData.squads[idx]) return -1;
    return idx;
}

// ⚡ v13.108: кнопки, которые НЕ нужно дублировать в панели действий под картой.
// ⚡ v13.304 (замечания 2–3): управление бронетехникой упрощено — развороты по
//    направлениям и «Навестись» БОЛЬШЕ не блокируются: они лежат плоско в
//    основных действиях под картой наравне с кнопками огня. Остаются фильтрами:
//    • ручное обнаружение убрано совсем (проверяется автоматически в конце хода);
//    • кнопки местности дублируют движение кликом по карте;
//    • пехотные действия (гранаты, связка, рукопашная, ПТО, орудия без ствола)
//      бронетехнике не показываем.
const MAP_EXTRA_BLOCKED_LABELS = [
    'проверить обнаружение', 'обнаружить вручную', 'показать сектор',
    'выбрать цель и стрелять', 'обычный ход', 'скрытный темп',
    'стрелковое/пулеметы', 'стрелковое / пулеметы', 'стрелковое/пулемёты',
    'стрелковое / пулемёты', 'бросок гранат', 'рукопашная', 'связка гранат',
    'орудия / миномёты', 'атака пто по технике', 'пто по технике',
    'тяжелая/камни', 'тяжёлая/камни',
    // ⚡ v13.240: манёвр рисуется отдельной кнопкой в основной сетке (mapVehicleManeuverButton).
    'маневрирование'
];
const MAP_EXTRA_BLOCKED_TERRAIN = ['открытая', 'лес', 'дорога', 'тяжёлая', 'тяжелая', 'бег (откр.)', 'переползание'];
const MAP_EXTRA_INFANTRY_ONLY = ['бросок гранат', 'связка гранат', 'рукопашная', 'снайперский выстрел',
    'орудия / миномёты', 'атака пто', 'подавить', 'дымовая завеса'];
function mapExtraButtonBlocked(squad, label) {
    const text = String(label || '').toLowerCase().replace(/\s*\/\s*/g, '/').replace(/\s+/g, ' ').trim();
    if (!text) return true;
    if (MAP_EXTRA_BLOCKED_LABELS.some(pattern => text.indexOf(pattern.replace(/\s*\/\s*/g, '/')) >= 0)) return true;
    // подписи кнопок местности идут с эмодзи («🌲 Лес») — сравниваем по вхождению
    if (MAP_EXTRA_BLOCKED_TERRAIN.some(pattern => text === pattern || text.endsWith(' ' + pattern))) return true;
    // ⚡ v13.304: кнопки разворота по направлениям НЕ блокируются — управление
    //    техникой целиком в основных действиях под картой (замечания 2–3).
    const armored = !!(squad && (squad.armor || squad.isVehicle));
    if (armored && MAP_EXTRA_INFANTRY_ONLY.some(pattern => text.indexOf(pattern.replace(/\s*\/\s*/g, '/')) >= 0)) return true;
    return false;
}

// ⚡ v13.319 (п.1): проверка LOS с причиной отказа — UI показывает игроку,
//    ЧТО закрывает линию (лес/гребень/плато) и на каком именно гексе.
function mapActionSightFn() {
    return (typeof tacticalHasLineOfSight === 'function') ? tacticalHasLineOfSight
        : (typeof window !== 'undefined' && typeof window.tacticalHasLineOfSight === 'function' ? window.tacticalHasLineOfSight : null);
}
function mapActionLosBlockText(info) {
    if (!info || !info.reason) return '';
    const k = info.blockerKey || '?';
    switch (info.reason) {
        case 'forest': return `лес на гексе ${k}`;
        case 'target-forest': return `густой лес на целевом гексе ${k}`;
        case 'ridge': return `возвышенность на гексе ${k} закрывает линию`;
        case 'slope-depth': return `плато за гребнем (гекс ${k}) не просматривается вглубь`;
        case 'ridge-downhill': return `гребень на гексе ${k} выше линии взгляда`;
        case 'rise-after-descent': return `подъём на гексе ${k} за спуском закрывает цель`;
        default: return `препятствие на гексе ${k}`;
    }
}
function mapActionLosCheck(sPos, tPos) {
    const sight = mapActionSightFn();
    if (!sight || !sPos || !tPos) return { ok: true, info: null };
    const info = {};
    const ok = sight({ col: sPos.col, row: sPos.row }, { col: tPos.col, row: tPos.row }, info);
    return { ok, info };
}

// ⚡ v13.240: прямая наводка ПТО / орудия расчёта / ДОТа. Возвращает причину, если лес
//    или высота на линии закрывают цель (tacticalHasLineOfSight: лес в промежуточном гексе
//    не ниже глаз стрелка — стена). Цель на опушке ближнего леса остаётся доступной.
//    Чисто миномётный расчёт стреляет навесом — для него проверки нет.
function mapActionDirectGunLineBlocked(shooterSquad, sPos, tPos, defId, extra) {
    if (!shooterSquad || !sPos || !tPos || !['ordnance','vehicle'].includes(defId)) return '';
    const lib = typeof getFactionCrewWeapons === 'function' ? (getFactionCrewWeapons(shooterSquad.faction) || []) : [];
    const key = extra && extra.vehicleWeaponKey;
    const types = (shooterSquad.crewInstances || []).filter(ci => ci && ci.active !== false && ci.status !== 'destroyed' && (!key || ci.uniqueKey === key))
        .map(ci => { const w = lib.find(x => x && x.name === ci.weaponName); return w ? w.type : null; }).filter(Boolean);
    const direct = types.some(t => t === 'at_gun' || t === 'tank_gun');
    if (!direct && (defId === 'ordnance' || !types.length)) return '';
    const sight = typeof tacticalHasLineOfSight === 'function' ? tacticalHasLineOfSight
        : (typeof window !== 'undefined' && typeof window.tacticalHasLineOfSight === 'function' ? window.tacticalHasLineOfSight : null);
    if (!sight) return '';
    const chk = mapActionLosCheck(sPos, tPos);
    if (chk.ok) return '';
    const txt = mapActionLosBlockText(chk.info);
    return txt ? `нет линии огня: ${txt}` : 'нет линии огня: лес или высота между орудием и целью';
}

// Та же проверка внутри attackVehicle / attackOrdnance (старое окно атаки, прямые вызовы).
function mapActionCurrentGunLineRefusal(defId) {
    if (typeof currentSquad === 'undefined' || !currentSquad || currentSquad.armor || currentSquad.isVehicle) return '';
    const map = typeof appData !== 'undefined' && appData && appData.map;
    const ti = map && map.attackTargetEnemyIdx;
    if (!map || !map.grid || !Number.isInteger(ti) || ti < 0 || map.tacticalAreaFireMode) return '';
    const shooterIsEnemy = typeof mapActionSideOfSquad === 'function' && mapActionSideOfSquad(currentSquad) === 'enemy';
    const own = shooterIsEnemy ? (map.enemySquads || []) : (appData.squads || []);
    const sPos = getBattleSquadHex(map.grid, own.indexOf(currentSquad), shooterIsEnemy);
    const tPos = getBattleSquadHex(map.grid, ti, !shooterIsEnemy);
    const reason = mapActionDirectGunLineBlocked(currentSquad, sPos, tPos, defId, null);
    return reason ? `⛔ «${currentSquad.name || 'Расчёт'}»: ${reason}.` : '';
}

// Цель по индексу: дистанция/укрытие/причина недопустимости для действия
function mapActionEvalTarget(def, shooterIdx, enemyIdx, extra, shooterSide) {
    shooterSide = shooterSide === 'enemy' ? 'enemy' : 'player';
    const shooterIsEnemy = shooterSide === 'enemy';
    const grid = appData.map.grid;
    const shooters = shooterIsEnemy ? (appData.map.enemySquads || []) : (appData.squads || []);
    const targets = shooterIsEnemy ? (appData.squads || []) : (appData.map.enemySquads || []);
    const enemy = targets[enemyIdx];
    const out = { idx: enemyIdx, enemy, ok: false, reason: '', dist: null, cover: null, hexKey: null };
    if (!enemy) { out.reason = 'нет отряда'; return out; }
    if (enemy.hidden === true || enemy.camouflaged || !enemy.detected) { out.reason = 'не обнаружен'; return out; }
    if (mapActionEnemyAlive(enemy) === 0) { out.reason = 'уничтожен'; return out; }
    const sPos = getBattleSquadHex(grid, shooterIdx, shooterIsEnemy);
    const tPos = getBattleSquadHex(grid, enemyIdx, !shooterIsEnemy);
    if (!sPos) { out.reason = shooterIsEnemy ? 'отряд противника не на карте' : 'ваш отряд не на карте'; return out; }
    if (!tPos) { out.reason = 'не на карте'; return out; }
    out.hexKey = tPos.key;
    if (def.id !== 'melee' && typeof tacticalSmokeBlocksSight === 'function' && tacticalSmokeBlocksSight(sPos.key, tPos.key, appData.map)) {
        out.reason = 'линия обстрела перекрыта дымом'; return out;
    }
    out.dist = hexGridDistance(sPos.col, sPos.row, tPos.col, tPos.row);
    out.cover = typeof getTacticalCoverInfoForSquad === 'function'
        ? getTacticalCoverInfoForSquad(grid, enemyIdx, shooterIsEnemy ? 'player' : 'enemy')
        : getTacticalCoverInfoForEnemy(grid, enemyIdx);
    const shooterSquad = shooters[shooterIdx];
    if (shooterSquad && (shooterSquad.armor || shooterSquad.isVehicle) && ['smallArms','ordnance','vehicle'].includes(def.id)) {
        { const chk = mapActionLosCheck(sPos, tPos); if (!chk.ok) { const txt = mapActionLosBlockText(chk.info); out.reason = txt ? `нет линии обстрела (${txt})` : 'нет линии обстрела (лес или высота)'; return out; } }
        const key = extra && extra.vehicleWeaponKey || appData.map.selectedVehicleFireWeaponKey;
        const lib = typeof getFactionCrewWeapons === 'function' ? getFactionCrewWeapons(shooterSquad.faction) || [] : [];
        const entries = (shooterSquad.crewInstances || []).filter(ci => ci && (!key || ci.uniqueKey === key));
        if (key && !entries.length) { out.reason = 'выбранное оружие отсутствует'; return out; }
        if (entries.length && !entries.some(ci => {
            const cw = lib.find(w => w.name === ci.weaponName);
            return cw && tacticalVehicleWeaponCanTarget(shooterSquad,cw.name,cw.type,tPos.key,ci);
        })) { out.reason = 'цель вне сектора выбранного оружия'; return out; }
    }
    // ⚡ v13.240: ПТО, орудия и ДОТ (не техника) — прямая наводка: лес или высота между
    //    орудием и целью закрывают линию огня, как у орудий машин. Миномёт бьёт навесом.
    if (shooterSquad && !(shooterSquad.armor || shooterSquad.isVehicle) && ['ordnance','vehicle'].includes(def.id)) {
        const blocked = mapActionDirectGunLineBlocked(shooterSquad, sPos, tPos, def.id, extra);
        if (blocked) { out.reason = blocked; return out; }
    }
    if (shooterSquad && !tacticalBtrCanFire(shooterSquad) && ['smallArms','vehicle','ordnance'].includes(def.id)) {out.reason='Без десанта БТР не стреляет.';return out;}
    if (def.id === 'panzerblinde') {
        if (!(shooterSquad.panzerblindeCharges > 0)) {out.reason='Нет ослепляющих гранат';return out;}
        if (Number(enemy.panzerblindePhasesRemaining)>0) {out.reason='Экипаж уже ослеплён';return out;}
        { const chk = mapActionLosCheck(sPos, tPos); if (!chk.ok) { const txt = mapActionLosBlockText(chk.info); out.reason = txt ? `Нет линии видимости (${txt})` : 'Нет линии видимости'; return out; } }
    }
    if (['thermite','flamethrower'].includes(def.id)) {
        if (!def.show(shooterSquad)) {out.reason='Нет зарядов';return out;}
        { const chk = mapActionLosCheck(sPos, tPos); if (!chk.ok) { const txt = mapActionLosBlockText(chk.info); out.reason = txt ? `Нет линии видимости (${txt})` : 'Нет линии видимости'; return out; } }
        if (def.id === 'thermite' && !thermiteEligibleTargets(shooterSquad).some(item => item.enemy === enemy)) {out.reason='Нет доступной цели для термита';return out;}
    }
    // Проверяем, что в целевом гексе нет другого своего отряда (не бить своих).
    if (def.id !== 'melee') {
        // Запрещаем попадание по своим стрелка в целевом гексе. Не проверяем
        // соседние вражеские отряды из target-списка: несколько целей могут
        // законно делить один гекс, и игрок выбирает каждую по отдельному ID.
        const ownTargets = shooterIsEnemy ? (appData.map.enemySquads || []) : (appData.squads || []);
        const friend = ownTargets.find((squad, index) => {
            // ⚡ v13.215 (п.9): уничтоженный отряд («труп» на гексе) НЕ мешает огню —
            //    раньше отряд без флага isDestroyed, но с полностью выбитым составом,
            //    блокировал гранаты/стрельбу по гексу, где он лежал рядом с врагом.
            if (!squad || squad.isDestroyed || squad.isRetreated || squad.status === 'retreated' || squad.status === 'destroyed') return false;
            if (!(squad.fighters || []).some(f => f && Number(f.hp) > 0)) return false;
            const pos = getBattleSquadHex(grid, index, shooterIsEnemy);
            return !!pos && pos.key === tPos.key;
        });
        if (friend) { out.reason = 'в гексе цели стоят свои — огонь запрещён'; return out; }
    }
    if (def.id !== 'melee' && typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(enemy)) { out.reason = 'цель связана рукопашной'; return out; }
    if (def.id === 'melee' && tacticalIsMeleeEngaged(shooterSquad) && shooterSquad.meleeOpponentName && shooterSquad.meleeOpponentName !== enemy.name) { out.reason = 'продолжайте текущую рукопашную'; return out; }
    const isVeh = mapActionEnemyIsVehicle(enemy);
    const satchelDot = def.dotOk === true && !isVeh && mapActionEnemyIsDot(enemy);
    if (def.targets === 'vehicle' && !isVeh && !satchelDot) { out.reason = 'цель — не техника'; return out; }
    if (satchelDot) {
        const need = typeof DOT_SABOTAGE_GRENADES !== 'undefined' ? DOT_SABOTAGE_GRENADES : 10;
        if ((Number(shooterSquad && shooterSquad.grenades) || 0) < need) { out.reason = `по ДОТу нужна связка из ${need} гранат`; return out; }
        const parts = typeof thermiteDotParts === 'function' ? thermiteDotParts(enemy) : [];
        if (parts.length && !parts.some(part => !part.disabled)) { out.reason = 'у ДОТа выведены все амбразуры и дверь'; return out; }
    }
    // ⚡ v13.238: снайпер по машине — только мехвод; в открытую рубку снайпер не стреляет.
    if (def.id === 'sniperDriver' && isVeh && typeof armorSniperDriverTarget === 'function') {
        const driver = armorSniperDriverTarget(enemy);
        if (!driver.ok) { out.reason = driver.reason; return out; }
    }
    // ⚡ v13.234: огнемёт (ИИ) может бить по машине с открытой рубкой — струя в рубку.
    const flameOpenTop = def.id === 'flamethrower' && isVeh && typeof armorIsOpenTop === 'function' && armorIsOpenTop(enemy);
    if (def.targets === 'infantry' && isVeh && !flameOpenTop) { out.reason = 'по технике так нельзя'; return out; }
    if ((def.id === 'suppressiveFire' || def.id === 'coordinatedSuppressiveFollowup') && mapActionEnemyIsDot(enemy)) {
        out.reason = 'подавление ДОТа недоступно'; return out;
    }
    // ⚡ v13.257 (тактика п.3): ПО ДОТУ С ЦЕЛОЙ ДВЕРЬЮ НЕ СТРЕЛЯЮТ ВПУСТУЮ.
    //    Расчёт за бетоном не теряет бойцов (см. applyDamagePointsToEnemy), поэтому огонь
    //    по нему — только трата БК и ОД. Вскрывают ДОТ связкой гранат,
    //    термитным зарядом или огнем САУ; после подрыва двери расчёт уязвим и
    //    обычный огонь снова имеет смысл.
    if (mapActionEnemyIsDot(enemy) && !enemy.dotDoorDestroyed &&
        ['smallArms', 'dotmg', 'sniper', 'sniperDriver', 'suppressiveFire', 'grenades', 'phosphorusGrenades', 'molotovBottles', 'melee',
         'atGrenade', 'molotovThrow', 'molotovCrew', 'ampulomet', 'panzerblinde'].includes(def.id)) {
        out.reason = 'бетон: расчёт ДОТа не уязвим до подрыва двери — нужна связка/термит'; return out;
    }
    // ⚡ v13.243: обычные орудия и миномёты (осколочно-фугасный огонь «Орудия / миномёты»)
    //    не повреждают ни ДОТ, ни его расчёт — снаряды на него не тратятся (и у ИИ).
    //    Исключение — САУ: её попадание на d10 = 10 выводит амбразуру (не расчёт).
    if (def.id === 'ordnance' && mapActionEnemyIsDot(enemy) && !mapOrdnanceCanStrikeDot(shooters[shooterIdx])) {
        out.reason = MAP_ORDNANCE_DOT_IMMUNE_REASON + ' (амбразуру — только САУ на d10 = 10)'; return out;
    }
    let maxDist = def.maxDist;
    const shooter = shooters[shooterIdx];
    if (shooter && /ДОТ/i.test(String(shooter.name || '')) && typeof tacticalDotCanFireAtTarget === 'function') {
        if (def.id === 'ordnance') {
            const crewIndices = mapActionDotCrewIndices(shooter, ['at_gun', 'mortar', 'tank_gun']);
            if (crewIndices.length && !tacticalDotCanFireAtTarget(shooterIdx, enemyIdx, crewIndices, shooterSide)) {
                out.reason = 'цель вне сектора орудий ДОТа'; return out;
            }
        } else if (def.id === 'dotmg') {
            const crewIndices = mapActionDotCrewIndices(shooter, ['mg']);
            const selectedCrew = Number.isInteger(Number(extra)) ? Number(extra) : null;
            const relevant = selectedCrew === null ? crewIndices : crewIndices.filter(i => i === selectedCrew);
            if (relevant.length && !tacticalDotCanFireAtTarget(shooterIdx, enemyIdx, relevant, shooterSide)) {
                out.reason = 'цель вне сектора пулемётной амбразуры'; return out;
            }
        }
    }
    if (def.id === 'ordnance' && typeof is82mmMortarSquad === 'function' && is82mmMortarSquad(shooter)) {
        maxDist = (maxDist === undefined) ? 4 : Math.min(maxDist, 4);
    }
    if (maxDist !== undefined && out.dist > maxDist) { out.reason = `далеко (${out.dist} > ${maxDist})`; return out; }
    if (def.id === 'coordinatedSuppressiveFollowup') {
        const firstIdx = Number(extra && extra.firstTargetIdx);
        if (!Number.isInteger(firstIdx) || firstIdx < 0 || firstIdx === Number(enemyIdx)) {
            out.reason = 'нужно выбрать другую цель'; return out;
        }
        const firstPos = getBattleSquadHex(grid, firstIdx, !shooterIsEnemy);
        if (!firstPos || mapActionHexDistance(firstPos, tPos) > 1) {
            out.reason = 'вторая цель должна стоять на том же или смежном гексе с первой'; return out;
        }
    }
    if (def.small) {
        const blocked = smallArmsBlockedByForest(grid, shooterIdx, enemyIdx, shooterSide);
        if (blocked) { out.reason = `лес глубиной ${blocked.depth} (>2)`; return out; }
    }
    if (typeof mapResolvedAttackType==='function' && mapResolvedAttackType(def.id,shooterSquad,enemy,extra)==='vehicle') {
        const selected=extra && extra.vehicleWeaponKey || appData.map.selectedVehicleFireWeaponKey;
        const lib=mapActionCrewWeapons(shooterSquad);
        const backed=(shooterSquad.crewInstances || []).some(ci=>{
            const w=lib.find(w=>w.name===ci.weaponName);
            return w && ['at_gun','tank_gun'].includes(w.type) && (!selected || !shooterSquad.armor || ci.uniqueKey===selected) && tacticalPenetrationDistanceKnown(w,out.dist);
        });
        if (!backed) {out.reason='Нет данных пробития на дистанции '+out.dist+' гекс.';return out;}
    }
    out.ok = true;
    return out;
}

function mapActionDefById(id) {
    if (id === 'dotmg') return { id: 'dotmg', label: 'Пулемёт ДОТа', targets: 'infantry', small: true };
    if (id === 'coordinatedSuppressiveFollowup') return {
        id: 'coordinatedSuppressiveFollowup', label: 'Скоординированный заградительный огонь — вторая цель',
        targets: 'infantry', small: true
    };
    return MAP_ACTION_DEFS.find(d => d.id === id) || null;
}

// Dedicated stock-labelled throw buttons are rendered in index.html. Keep
// definitions for targeting/dispatch, but omit duplicate generic picker buttons.
function mapActionHasDedicatedThrowButton(def) {
    return !!def && (def.id === 'molotovBottles' || def.id === 'phosphorusGrenades');
}

// «Подавить» может быть отрисован дважды с разной подписью: с карты —
// mapAction('suppressiveFire'), во вкладке отряда — openTargetModal('suppressiveFire').
// Ключ нужен только для этого действия: у smallArms/vehicle могут быть разные
// стволы и расчёты, которые нельзя скрывать по одному общему идентификатору.
function mapActionButtonActionKey(button) {
    const onclick = button && button.getAttribute ? String(button.getAttribute('onclick') || '') : '';
    // ⚡ v13.308 (п.4): ствол бронетехники узнаём по uniqueKey расчёта — иначе
    //    кнопка из сайдбара («Пулемёт X · сектор») не сходилась по подписи с
    //    кнопкой основной панели («… · 2/2») и дублировалась в extras.
    const vehicleWeapon = onclick.match(/prepareTacticalVehicleWeaponAndFire\s*\(\s*(['"])([^'"]+)\1/);
    if (vehicleWeapon) return 'vehicleWeapon:' + vehicleWeapon[2];
    const match = onclick.match(/(?:mapAction|openTargetModal)\s*\(\s*(['"])([^'"]+)\1/);
    return match && match[2] === 'suppressiveFire' ? 'target:suppressiveFire' : null;
}

// Единый набор законных целей для UI и ИИ; расчёт дальности, укрытия,
// обнаружения, дыма, леса, секторов и запрета огня по своим остаётся общим.
// ⚡ v13.257 (тактика п.5): НАБОР ЗАКОННЫХ ЦЕЛЕЙ СЧИТАЕТСЯ ОДИН РАЗ НА ОТРЯД.
//    Поиск выстрела (selectShot) перебирает до восьми действий, и каждое просило
//    полный список целей заново: 40 отрядов × 8 действий × 40 целей — 7712
//    проверок за фазу, каждая перебирала карту. Теперь на один ход отряда
//    (индекс стрелка + индекс отряда) действует кеш: он публикуется из
//    selectShot (mapActionBeginShooterCache) и сбрасывается автоматически,
//    как только меняется сам отряд или действия тратят ОД.
const mapActionTargetCache = new Map();
const MAP_ACTION_TARGET_CACHE_LIMIT = 512;
// Карта, для которой собран кеш целей: новый объект карты (другой бой,
// перезапуск сценария) — другой бой, кеш недействителен целиком.
let mapActionTargetCacheMap = null;
function mapActionSyncTargetCacheMap(map) {
    if (mapActionTargetCacheMap === map) return;
    mapActionTargetCache.clear();
    mapActionTargetCacheMap = map || null;
}
function mapActionShooterCacheKey(shooterIdx, shooterSide) {
    const side = shooterSide === 'enemy' ? 'enemy' : 'player';
    const list = side === 'enemy' ? ((appData && appData.map && appData.map.enemySquads) || []) : ((appData && appData.squads) || []);
    const squad = list[shooterIdx];
    if (!squad) return null;
    const grid = appData && appData.map && appData.map.grid;
    const index = grid ? battleSquadHexIndex(grid) : null;
    // ⚡ v13.257 (фикс): позиция самого стрелка. Индекс собран по карте, но
    //    appData.map часто заменяют новым объектом (бой, рестарт сценария в
    //    тестах), и тогда индекс пуст — в ключ попадало «undefined», и цели
    //    от предыдущего боя с теми же ОД/БК переиспользовались: в
    //    browser_v13221_combat огнемёт сапёра терял единственную цель.
    let own = null;
    try { own = grid ? getBattleSquadHex(grid, Number(shooterIdx), side === 'enemy') : null; } catch (e) { own = null; }
    return side + '|' + shooterIdx + '|' + (Number(squad.tacticalAP) || 0) + '|' + (own ? own.key : '') + '|' +
        (index ? index.key : '') + '|' + (Array.isArray(squad.crewInstances) ? squad.crewInstances.length : 0) +
        '|' + (Number(squad.grenades) || 0) + '|' + (Number(squad.panzerblindeCharges) || 0);
}
// Публикует «текущий стрелок» на время выбора действия. Возвращает функцию
// восстановления прежнего значения — вызывающий обязан её вызвать.
let mapActionShooterScope = null;
function mapActionBeginShooterCache(shooterIdx, shooterSide) {
    const previous = mapActionShooterScope;
    const side = shooterSide === 'enemy' ? 'enemy' : 'player';
    mapActionShooterScope = { side, idx: Number(shooterIdx) };
    return function restoreShooterCache() { mapActionShooterScope = previous; };
}
function mapActionClearTargetCache() {
    mapActionTargetCache.clear();
}
// ⚡ v13.257: кеш целей живёт только на время перебора одного отряда. Выстрел,
//    трата ОД и любое действие меняют состояние (сектора, снаряды, отметки
//    выстрелов), поэтому после действия и по команде из интерфейса кеш
//    сбрасывается — цель не может «залипнуть» законной после выстрела.
if (typeof window !== 'undefined') {
    try {
        window.mapActionClearTargetCache = mapActionClearTargetCache;
        window.mapActionBeginShooterCache = mapActionBeginShooterCache;
    } catch (e) {}
}
function mapActionAvailableTargetsForSide(shooterIdx, actionId, extra, shooterSide) {
    const side = shooterSide === 'enemy' ? 'enemy' : 'player';
    const def = mapActionDefById(actionId);
    if (!def || !appData || !appData.map || !appData.map.grid) return [];
    const targets = side === 'enemy' ? (appData.squads || []) : (appData.map.enemySquads || []);
    // Кеш действует ТОЛЬКО внутри области «текущий стрелок» (перебор действий
    // ИИ): для интерфейса игрока extra (выбранное оружие машины) меняет ответ,
    // и такой запрос всегда считается заново.
    mapActionSyncTargetCacheMap(appData.map);
    const cacheable = !!mapActionShooterScope && mapActionShooterScope.side === side &&
        mapActionShooterScope.idx === Number(shooterIdx);
    const key = cacheable ? mapActionShooterCacheKey(shooterIdx, side) : null;
    // ⚡ v13.257 (фикс): одном и том же действии (например, «Стрелковое оружие»
    //    машины) у каждого ствола свой extra — ключ ствола/индекс расчёта. Кеш по
    //    одному id отдавал цели, посчитанные для первого ствола, всем остальным:
    //    у танка «стрелять» разрешалось через неготовый пулемёт, и огнемёт
    //    сапёра не попадал в список действий (browser_v13221_combat).
    const bucketKey = actionId + '|' + JSON.stringify(extra ?? null);
    if (key) {
        const cached = mapActionTargetCache.get(key);
        if (cached && cached[bucketKey]) return cached[bucketKey];
        const result = targets.map((squad, idx) => ({ squad, idx, evaluation: mapActionEvalTarget(def, shooterIdx, idx, extra, side) }))
            .filter(item => item.squad && item.evaluation.ok);
        const bucket = cached || {};
        bucket[bucketKey] = result;
        if (!cached) {
            mapActionTargetCache.set(key, bucket);
            if (mapActionTargetCache.size > MAP_ACTION_TARGET_CACHE_LIMIT) {
                const oldest = mapActionTargetCache.keys().next().value;
                mapActionTargetCache.delete(oldest);
            }
        }
        return result;
    }
    return targets.map((squad, idx) => ({ squad, idx, evaluation: mapActionEvalTarget(def, shooterIdx, idx, extra, side) }))
        .filter(item => item.squad && item.evaluation.ok);
}

// ───────────────────────── ПАНЕЛЬ ПОД КАРТОЙ ─────────────────────────
function mapUndoButtonMarkup() {
    const available = typeof tacticalUndoStack !== 'undefined' && tacticalUndoStack.length > 0;
    // ⚡ v13.301 (п.4): последнее действие — стрельба: кнопка недоступна.
    const blocked = !!(available && tacticalUndoStack[tacticalUndoStack.length - 1] && tacticalUndoStack[tacticalUndoStack.length - 1].blockUndo);
    const usable = available && !blocked;
    return `<button type="button" onclick="${usable ? 'undoLastTacticalAction()' : 'return false'}" ${usable ? '' : 'disabled'} style="background:${usable ? '#8e44ad' : '#555'};" title="${blocked ? 'Последнее действие — стрельба: выстрел уже произведён, отменять его нельзя' : available ? 'Вернуть состояние боя до последнего действия (ОД, боеприпасы, урон, потери)' : 'В этой фазе ещё нет действия, которое можно отменить'}">↩️ Отменить последнее действие</button>`;
}

const mapActionPanelRenderCache = new WeakMap();
function renderMapActionPanel() {
    try { mapSelectionChipSync(); } catch (e) {}
    const panel = (typeof document !== 'undefined') ? document.getElementById('battleMapActionPanel') : null;
    if (!panel) return;
    if (!appData || !appData.map || !appData.map.grid || !Array.isArray(appData.squads)) { panel.style.display = 'none'; return; }
    if (typeof hexEditorState !== 'undefined' && hexEditorState) { panel.style.display = 'none'; return; }
    try { renderTacticalActionBar(); } catch (e) { console.warn('action bar:', e); }
    const idx = mapActionSelectedIdx();
    if (idx < 0) {
        const anyPlaced = appData.squads.some((s, i) => !s.hidden && getBattleSquadHex(appData.map.grid, i, false));
        if (!anyPlaced) { panel.style.display = 'none'; return; }
        panel.style.display = 'block';
        panel.innerHTML = '<span style="color:#aaa;">👆 Кликните по своему отряду на карте — появятся кнопки действий (стрельба, подавление, гранаты, рукопашная) и подсветка движения.</span>' + mapUndoButtonMarkup();
        return;
    }
    const squad = appData.squads[idx];
    const ap = (typeof getAP === 'function') ? getAP(idx) : 0;
    const maxAp = (typeof actionPoints !== 'undefined' && actionPoints[idx]) ? actionPoints[idx].maxAp : 0;
    const alive = (squad.fighters || []).filter(f => f && f.hp > 0).length;
    const total = (squad.fighters || []).length;
    const pos = getBattleSquadHex(appData.map.grid, idx, false);
    const morale = (squad.currentMorale !== undefined && squad.currentMorale !== null) ? squad.currentMorale : squad.baseMorale;
    const fmtAp = formatTacticalAP;
    const esc = value => escapeCardHtml(String(value == null ? '' : value));

    let html = `<div class="map-panel-head" style="display:flex; flex-wrap:wrap; gap:8px; align-items:center; margin-bottom:6px;">` +
        // ⚡ v13.243: «✖» снять выбор — первым в шапке, не под всеми кнопками действий.
        `<button type="button" class="map-deselect-head" onclick="mapDeselectSquad()" title="Снять выбор с отряда (Esc)" aria-label="Снять выбор с отряда">✖</button>` +
        (squad.icon ? `<img src="${esc(safeImageUrl(squad.icon))}" alt="" style="height:32px; border-radius:4px;">` : '') +
        `<b style="color:#f1c40f;">${esc(squad.name)}</b>` +
        // ⚡ v13.229: у машины — «ОД хода» (огонь без ОД). ⚡ v13.231: у ДОТа — ОД наблюдения.
        (/ДОТ/.test(String(squad.name || '')) ? `<span>Огонь без ОД · ОД наблюдения: <b>${fmtAp(ap)}</b>/${fmtAp(maxAp)}</span>` :
            `<span>${squad.armor ? 'ОД хода' : 'ОД'}: <b>${fmtAp(ap)}</b>/${fmtAp(maxAp)}</span>`) +
        `<span>${squad.detected ? 'Позиция раскрыта' : 'Не обнаружен'}</span>` +
        (typeof getMaxShots === 'function' && typeof getShotsUsed === 'function'
            ? `<span>Атак осталось: ${Math.max(0, getMaxShots(squad) - getShotsUsed(squad))}</span>` : '') +
        // ⚡ v13.239: карта «Длинное дыхание» видна у отряда, пока не сработала.
        (squad.effects && squad.effects.lastBreath ? `<span class="map-card-ready" title="При гибели отряда каждый боец бросает d6: на 5–6 — 1 урон ближайшей вражеской пехоте в радиусе 1 гекса.">🫁 Длинное дыхание готово</span>` : '') +
        // v13.225: подавление показывается подписью-меткой ниже (тот же значок, что на карте).
        (typeof tacticalSquadStatusChipsHtml === 'function' ? '' :
        (squad.suppressed ? `<span style="color:#f39c12;">💫 подавлен огнём: без движения, стрельба −2</span>` :
            (typeof tacticalMoraleIsSuppressed === 'function' && tacticalMoraleIsSuppressed(squad)
                ? `<span style="color:#f1c40f;">😵 низкий дух: без движения, меткость −1</span>` : ''))) +
        (pos ? `<span style="color:#aaa;">гекс ${pos.key}</span>` : `<span style="color:#e74c3c;">не размещён</span>`) +
        `</div>`;
    // ⚡ v13.225: метки состояния выбранного отряда — значки как над иконкой на карте.
    if (typeof tacticalSquadStatusChipsHtml === 'function') html += tacticalSquadStatusChipsHtml(squad, 'player');

    // ⚡ v13.244: наглядные шкалы статов отряда (дух, состав, патроны, гранаты, снаряды).
    //    Единственный источник статов — дубликат с всплывающей сводкой убран.
    if (typeof tacticalSquadStatBarsHtml === 'function') html += tacticalSquadStatBarsHtml(squad);

    if (typeof combatRangeControls === 'function') html += combatRangeControls(squad);
    const pa = appData.map.pendingMapAttack;
    const binocularsPending = appData.map.pendingMapBinoculars;
    // ⚡ v13.143 (п.5): огнемёт — ждём клик по гексу (ввод координат убран)
    const flamethrowerPending = appData.map.pendingFlamethrower;
    if (flamethrowerPending) {
        const charges = Number(squad.effects && squad.effects.flamethrower && squad.effects.flamethrower.charges) || 0;
        html += `<div style="background:#3a1a12; border:1px solid #e67e22; border-radius:6px; padding:6px; margin-bottom:6px;">` +
            `<b style="color:#e67e22;">🔥 Огнемёт РОКС-3</b>: кликните по гексу карты — струя накроет всех в нём (50–90 % бойцов, 2–3 урона, дух −20/−10). Зарядов: ${charges}.` +
            `<div style="margin-top:6px;"><button onclick="mapCancelAction()" style="background:#555;">✖ Отмена</button></div></div>`;
    } else if (binocularsPending) {
        html += `<div style="background:#152c38; border:1px solid #3498db; border-radius:6px; padding:6px; margin-bottom:6px;">` +
            `<b style="color:#5dade2;">🔭 Бинокль</b>: выберите гекс на карте для проверки скрытых противников.` +
            `<div style="margin-top:6px;"><button onclick="mapCancelAction()" style="background:#555;">✖ Отмена</button></div></div>`;
    } else if (pa) {
        const def = mapActionDefById(pa.type);
        const actionHeaderLabel = def ? mapActionFormatActionLabel(def, squad) : pa.type;
        const hexAreaAttack = mapActionIsHexAreaAttackType(pa.type);
        html += `<div style="background:#3a2a12; border:1px solid #f39c12; border-radius:6px; padding:6px; margin-bottom:6px;">` +
            `<b style="color:#f39c12;">🎯 ${actionHeaderLabel}</b>: выберите ${hexAreaAttack ? 'гекс или отряд противника' : 'отряд противника'} — кликните по нему на карте или в списке:` +
            `<div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:6px;">`;
        const enemies = appData.map.enemySquads || [];
        const hexFilter = appData.map.pendingTargetHex;
        const evals = enemies.map((e, i) => mapActionEvalTarget(def || { targets: 'any' }, idx, i, pa.extra))
            .filter(ev => ev.enemy && mapActionEnemyTargetable(ev.enemy) && ev.dist !== null)
            .filter(ev => {
                if (!hexFilter) return true;
                const pos = (typeof getBattleSquadHex === 'function') ? getBattleSquadHex(appData.map.grid, ev.idx, true) : null;
                return pos && pos.key === hexFilter;
            })
            .sort((a, b) => a.dist - b.dist);
        if (evals.length === 0) html += '<span style="color:#e74c3c;">Отрядов противника на карте нет.</span>';
        if (hexAreaAttack) {
            const byHex = new Map();
            evals.forEach(ev => {
                const key = ev.hexKey || `idx:${ev.idx}`;
                if (!byHex.has(key)) byHex.set(key, []);
                byHex.get(key).push(ev);
            });
            byHex.forEach((group, key) => {
                if (group.length > 1) {
                    const okGroup = group.filter(x => x.ok);
                    const first = okGroup[0] || group[0];
                    const targetGroup = okGroup.length ? okGroup : group;
                    const names = targetGroup.map(x => x.enemy.name).join(' + ');
                    const totalAl = targetGroup.reduce((s, x) => s + mapActionEnemyAlive(x.enemy), 0);
                    const totalCap = targetGroup.reduce((s, x) => s + (x.enemy.fighters || []).length, 0);
                    const cov = (first.cover && first.cover.mod) ? `, укрытие ${first.cover.label} +${first.cover.mod}` : '';
                    const title = `📍 Гекс ${key} (${names}) — ${first.dist} гекс(ов)${cov}, бойцов ${totalAl}/${totalCap}`;
                    if (okGroup.length > 0) {
                        html += `<button onclick="mapPreviewTarget(${first.idx})" style="background:#c0392b;">${esc(title)}</button>`;
                    } else {
                        html += `<button disabled title="${esc(first.reason)}" style="background:#555; opacity:0.7;">${esc(title)} — ${esc(first.reason)}</button>`;
                    }
                    return;
                }
                const ev = group[0];
                const e = ev.enemy;
                const al = mapActionEnemyAlive(e);
                const cov = (ev.cover && ev.cover.mod) ? `, укрытие ${ev.cover.label} +${ev.cover.mod}` : '';
                const rangeInfo = typeof combatDistanceFacts === 'function' ? combatDistanceFacts(squad,e,pa.type,ev.dist,pa.extra).join(' ') : '';
                const title = `${e.name} — ${ev.dist} гекс(ов)${cov}, бойцов ${al}/${(e.fighters || []).length}` + (rangeInfo ? ' · '+rangeInfo : '') +
                    ((typeof tacticalSquadIsSuppressed === 'function' ? tacticalSquadIsSuppressed(e) : e.suppressed) ? ', подавлен' : '');
                if (ev.ok) {
                    html += `<button onclick="mapPreviewTarget(${ev.idx})" style="background:#c0392b;">${esc(title)}</button>`;
                } else {
                    html += `<button disabled title="${esc(ev.reason)}" style="background:#555; opacity:0.7;">${esc(title)} — ${esc(ev.reason)}</button>`;
                }
            });
        } else {
            evals.forEach(ev => {
                const e = ev.enemy;
                const al = mapActionEnemyAlive(e);
                const cov = (ev.cover && ev.cover.mod) ? `, укрытие ${ev.cover.label} +${ev.cover.mod}` : '';
                const rangeInfo = typeof combatDistanceFacts === 'function' ? combatDistanceFacts(squad,e,pa.type,ev.dist,pa.extra).join(' ') : '';
                const title = `${e.name} — ${ev.dist} гекс(ов)${cov}, бойцов ${al}/${(e.fighters || []).length}` + (rangeInfo ? ' · '+rangeInfo : '') +
                    ((typeof tacticalSquadIsSuppressed === 'function' ? tacticalSquadIsSuppressed(e) : e.suppressed) ? ', подавлен' : '');
                if (ev.ok) {
                    html += `<button onclick="mapPreviewTarget(${ev.idx})" style="background:#c0392b;">${esc(title)}</button>`;
                } else {
                    html += `<button disabled title="${esc(ev.reason)}" style="background:#555; opacity:0.7;">${esc(title)} — ${esc(ev.reason)}</button>`;
                }
            });
        }
        html += `</div><div style="margin-top:6px;"><button onclick="mapCancelAction()" style="background:#555;">✖ Отмена</button></div></div>`;
    } else {
        // v13.225: class — компактная сетка действий в интерфейсе игрока (css/player_ui.css).
        html += `<div class="map-action-grid" style="display:flex; flex-wrap:wrap; gap:4px;">`;
        const routed = !!squad.isRouting;
        const phaseLocked = typeof getTacticalActiveSide === 'function' && getTacticalActiveSide() !== 'player';
        if (typeof isBicycleTacticalSquad === 'function' && (isBicycleTacticalSquad(squad) || (typeof isMotorcycleTacticalSquad === 'function' && isMotorcycleTacticalSquad(squad))) && !squad.dismounted) {
            html += `<button onclick="selectSquad(${idx}); dismountBicycle(); renderMapActionPanel();" ${tacticalActionAllowed(squad, 'utility', true) ? '' : 'disabled'}>🚲 Спешиться</button>`;
        }
        if (typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad)) {
            html += `<button onclick="selectSquad(${idx}); retreatFromMelee();" ${tacticalActionAllowed(squad, 'retreatMelee', true) ? '' : 'disabled'}>↩ Отступить из рукопашной</button>`;
        }
        const meleeEngaged = typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad);
        // ⚡ v13.229: оружие машины не зависит от ОД хода — у каждого ствола свой стрелок.
        if (squad.armor || squad.isVehicle) html += mapVehicleFireButtons(squad,idx,(!squad.armor && ap<=0) || routed || !pos || phaseLocked || meleeEngaged);
        // ⚡ v13.240: манёвр техники — прямо в панели, а не в свёрнутых «Дополнительных действиях».
        if (squad.armor) html += mapVehicleManeuverButton(squad, idx, { ap, routed, pos, phaseLocked, meleeEngaged });
        MAP_ACTION_DEFS.forEach(def => {
            if (mapActionHasDedicatedThrowButton(def)) return;
        if ((squad.armor || squad.isVehicle) && ['smallArms','ordnance','vehicle'].includes(def.id)) return;
        // Player utility controls retain manual DOT-part / hex selection.
        if (def.aiOnly) return;
            let show = false;
            try { show = def.show(squad); } catch (e) { show = false; }
            if (!show) return;
            // ⚡ v13.225: «Связка гранат» — только когда рядом (≤ 3 гексов) видна вражеская техника или ДОТ.
            if (def.id === 'satchel' && !mapActionArmorTargetNearby(pos, 3)) return;
            if (def.id === 'molotovThrow' && !mapActionArmorTargetNearby(pos, 3)) return; // v13.227
            if (def.id === 'sniperDriver' && !mapActionVehicleTargetVisible()) return; // v13.238
            const isMeleeAction = def.id === 'melee';
            const actionAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, isMeleeAction ? 'melee' : 'attack', true);
            const cost = typeof attackPreviewCost === 'function' ? attackPreviewCost(squad,def.id) : null;
            const noAmmo = ['ordnance','vehicle','molotovCrew','ampulomet'].includes(def.id) && !(Number(squad.ammoOrdnance)>0) && !(def.id === 'ordnance' && typeof mapActionOrdnanceSmallFallback === 'function' && mapActionOrdnanceSmallFallback(squad)); // ⚡ v13.271
            const noGrenades = ['grenades','satchel'].includes(def.id) && !(Number(squad.grenades)>0);
            const reason = !pos ? 'Сначала разместите отряд' : phaseLocked ? 'Фаза противника' : routed ? 'Отряд бежит' :
                meleeEngaged && !isMeleeAction ? 'Отряд связан рукопашной' : !actionAllowed ? (__tacticalActionRefusal || 'Действие запрещено') :
                cost != null && ap < cost ? `Нужно ${fmtAp(cost)} ОД, доступно ${fmtAp(ap)}` : noAmmo ? 'Нет снарядов' : noGrenades ? 'Нет гранат' : '';
            // Reason is visible on touch screens, not only in a hover tooltip.
            // ⚡ v13.238: «ПТО по технике» — долгое нажатие / правый клик открывает меню прицела.
            const aimAttrs = def.id === 'vehicle' && !reason ? mapAimButtonAttrs({ kind: 'vehicle' }) : '';
            const clickCall = def.id === 'vehicle' ? `if(mapAimClickSuppressed())return;mapAction('${def.id}')` : `mapAction('${def.id}')`;
            html += `<button onclick="${clickCall}" ${aimAttrs} ${reason ? 'disabled' : ''}>${mapActionLabelHtml(def, squad)}${cost!=null ? (cost===0 ? ' · без ОД' : ` · ${fmtAp(cost)} ОД`) : ''}${reason ? ` — ${esc(reason)}` : ''}</button>`;
        });
        // ⚡ v13.225: при пустом магазине кнопка стрельбы не исчезает молча —
        //    игрок видит причину и следующий шаг.
        if (!squad.armor && !squad.isVehicle && !(squad.name || '').includes('ДОТ') && (squad.fighters || []).length &&
            !(Number(squad.ammoSmall) > 0) &&
            (Number(squad.ammoSmallFull) > 0 || (typeof infantryAmmoEligible === 'function' && infantryAmmoEligible(squad)))) {
            html += `<button disabled title="Патроны кончились: отправьте бойца за боеприпасами"><img src="images/btn_attack_smallarms.png" alt="" style="width:20px;height:20px;vertical-align:middle;margin-right:4px;object-fit:contain;">Стрелковое — нет патронов (📦 за боеприпасами)</button>`;
        }
        const utilityAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'utility', true);
        const utilityDisabled = (ap < 2 || routed || !pos || phaseLocked || meleeEngaged || !utilityAllowed) ? 'disabled' : '';
        if (typeof tacticalCanCamouflage === 'function' && tacticalCanCamouflage(squad)) {
            const camoCost = typeof TACTICAL_CAMOUFLAGE_AP !== 'undefined' ? TACTICAL_CAMOUFLAGE_AP : 2;
            const camoDisabled = (utilityDisabled || ap < camoCost) ? 'disabled' : '';
            html += `<button onclick="selectSquad(${idx}); tacticalCamouflageSelectedSquad();" ${camoDisabled} title="1 ОД: только в первом раунде, если отряд в этой фазе не двигался и не стрелял, в лесу, на камнях или в кустах; раскрывается при движении или стрельбе">🎭 Замаскироваться (1 ОД)</button>`;
        }
        if (mapActionCanUseBinoculars(squad)) {
            html += `<button onclick="mapBeginBinoculars()" ${utilityDisabled} title="1 ОД: выбрать гекс и обнаружить скрытые в нём отряды"><img src="images/btn_binoculars.png" alt="" style="width:20px;height:20px;vertical-align:middle;margin-right:4px;object-fit:contain;">Бинокль (1 ОД)</button>`;
        }
        if (Number(squad.flares) > 0) {
            // ⚡ v13.231: ДОТ — только ночью; причина видна на кнопке.
            const flareBlock = typeof tacticalFlareBlockReason === 'function' ? tacticalFlareBlockReason(squad) : '';
            html += `<button onclick="mapFireFlare(${idx})" ${utilityDisabled || (flareBlock ? 'disabled' : '')} title="${esc(flareBlock || 'Запустить осветительную ракету; действует до конца хода')}">🚀 Осветительная ракета (${Number(squad.flares)} шт.)${flareBlock ? ' — ' + esc(flareBlock) : ''}</button>`;
        }
        // Boarding uses the actual load cost, not the unrelated utility 2 AP threshold.
        const loadCost = typeof getActionCost === 'function' ? getActionCost(squad, 'load') : 1;
        const loadDisabled = (ap < loadCost || routed || !pos || phaseLocked || meleeEngaged || !utilityAllowed) ? 'disabled' : '';
        if (squad.embarkedSquadIndex != null && appData.squads[squad.embarkedSquadIndex]) {
            html += `<button onclick="selectSquad(${idx}); disembarkSquad(); renderMapActionPanel();" ${loadDisabled} title="БТР тратит 1 ОД; высаженный отряд в этот ход действует с 2 ОД вместо 3">🚌 Высадить десант ·1ОД</button>`;
        } else if (typeof tacticalBtrBoardingCandidates === 'function') {
            tacticalBtrBoardingCandidates(idx).forEach(passengerIdx => {
                const name=String(appData.squads[passengerIdx].name || 'Отряд').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
                html += `<button onclick="selectSquad(${idx}); embarkSelectedSquad(${passengerIdx}); renderMapActionPanel();" ${loadDisabled} title="БТР тратит 1 ОД на посадку">🚌 Посадить ·1ОД: ${name}</button>`;
            });
        }
        // ⚡ v13.094 (п.9): способности от бонусных карточек — в возможных действиях отряда
        if ((squad.thermiteCharges || 0) > 0) {
            html += `<button onclick="selectSquad(${idx}); useThermiteCharge(); renderMapActionPanel();" ${utilityDisabled} title="Карточка «Термитный заряд»: бронетехника или ДОТ в своём/соседнем гексе (1 гекс). Броня любой толщины не спасает; по ДОТу — выбор двери или конкретной амбразуры; при постановке боец может погибнуть">🧨 Термитный заряд (${Number(squad.thermiteCharges)})</button>`;
        }
        if ((squad.smokeGrenades || 0) >= 3 && !squad.armor) {
            html += `<button onclick="selectSquad(${idx}); deploySmokeScreen(); renderMapActionPanel();" ${utilityDisabled} title="Карточка «Дымовые гранаты»: завеса на своём гексе (3 гранаты)">🌫️ Дымовая завеса (${Number(squad.smokeGrenades)} гр.)</button>`;
        }
        if (!squad.armor && (squad.fighters || []).some(f => f && f.hp > 0 && f.weapon === 'РОКС-3')) {
            const flameCharges = Number(squad.effects && squad.effects.flamethrower && squad.effects.flamethrower.charges) || 0;
            html += `<button onclick="selectSquad(${idx}); useFlamethrower(); renderMapActionPanel();" ${utilityDisabled} title="Карточка «Ранцевый огнемёт РОКС-3»: выберите гекс кликом по карте — струя накрывает 50–90 % бойцов в гексе (2–3 урона, дух −20)">🔥 Огнемёт РОКС-3 (${flameCharges})</button>`;
        }
        // Отмена всегда видна в панели боя; неактивна, пока в этой фазе нет снимка.
        html += mapUndoButtonMarkup();
        const ammoRunners = mapActionEligibleAmmoRunners(squad);
        const ammoRunDisabled = (routed || !pos || phaseLocked || meleeEngaged || !utilityAllowed) ? 'disabled' : '';
        if (ammoRunners.length > 0) {
            html += `<button onclick="mapBeginAmmoRun()" ${ammoRunDisabled} title="Случайный боец вернётся с максимальным количеством выбранного боеприпаса">📦 За боеприпасами (${ammoRunners.length} бойц.)</button>`;
        }
        html += mapSupplyPointRelocateMarkup(squad, ammoRunDisabled);
        // пулемёты ДОТа — по амбразурам
        if ((squad.name || '').includes('ДОТ') && squad.crewInstances) {
            const cws = mapActionCrewWeapons(squad);
            squad.crewInstances.forEach((ci, ciIdx) => {
                if (!ci || ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded') return;
                const cw = cws.find(w => w.name === ci.weaponName);
                if (!cw || cw.type !== 'mg') return;
                const dotAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'shoot', true);
                // ⚡ v13.229: амбразура стреляет без ОД — 2 очереди за фазу.
                const dotLeft = typeof getWeaponShotCount === 'function' ? Math.max(0, getWeaponMaxShots(cw) - getWeaponShotCount(squad, ci.uniqueKey)) : 2;
                html += `<button onclick="mapAction('dotmg', ${ciIdx})" ${dotLeft <= 0 || phaseLocked || meleeEngaged || !dotAllowed ? 'disabled' : ''}>Пулемёт ${ciIdx + 1}-й амбразуры · ${dotLeft}/${getWeaponMaxShots(cw)}</button>`;
            });
        }
        html += `</div>`;
        html += `<div style="margin-top:6px; color:#aaa; font-size:0.85rem;">🚶 Движение: клик по подсвеченному гексу или удержание по гексу — переместить выбранный отряд сюда` +
            (phaseLocked ? ' — <span style="color:#e67e22;">сейчас фаза противника</span>' : '') +
            (meleeEngaged ? ' — <span style="color:#e67e22;">связан рукопашной</span>' : '') +
            (/ДОТ/.test(String(squad.name || '')) ? ' — <span style="color:#aaa;">ДОТ неподвижен</span>' : '') +
            (ap <= 0 && !/ДОТ/.test(String(squad.name || '')) ? ' — <span style="color:#e74c3c;">' + (squad.armor ? 'ОД хода закончились (оружие стреляет)' : 'ОД закончились') + '</span>' : '') +
            (routed ? ' — <span style="color:#e74c3c;">отряд бежит (дух ≤ 1)</span>' : '') +
            (!pos ? ' — <span style="color:#e74c3c;">сначала разместите отряд («🏷️ Разместить»)</span>' : '') +
            `</div>`;
        html += `<div style="margin-top:6px; display:flex; flex-wrap:wrap; gap:4px;">` +
            `<button onclick="mapSelectNextSquad()" style="background:#2980b9;">→ Следующий отряд</button>` +
            `<button onclick="mapDeselectSquad()" style="background:#555;">Снять выделение</button>` +
            `</div>`;
    }
    const last = appData.map.lastAttackOutcome;
    if (last && last.text) {
        html += `<div style="margin-top:6px; padding:6px; background:#1e2a1e; border:1px solid #27ae60; border-radius:6px; font-size:0.9rem;">${esc(last.text)}</div>`;
    }
    const sourceIds = ['shootingPanel', 'movementPanel', 'specialPanel', 'fieldVehiclePanel'];
    const canCopyExtras = typeof renderActiveCardButtons === 'function' && typeof currentSquadIndex !== 'undefined' &&
        currentSquadIndex === idx && typeof currentSquad !== 'undefined' && currentSquad === squad;
    if (canCopyExtras) { try { renderActiveCardButtons(); } catch(e) { console.warn('field action buttons:', e); } }
    const sourceSignature = canCopyExtras ? sourceIds.map(id => {
        const source = document.getElementById(id); return source ? source.innerHTML : '';
    }).join('\n') : '';
    const signature = html + '\n' + sourceSignature;
    const previous = mapActionPanelRenderCache.get(panel);
    panel.style.display = 'block';
    if (previous && previous.signature === signature && previous.firstChild === panel.firstChild) return;
    panel.innerHTML = html;
    // Дополняем кнопки карты всеми динамическими действиями, которые уже
    // доступны для выбранного отряда во вкладках стрельбы/движения/особых
    // действий, включая способности карт и управление техникой.
    try {
        if (canCopyExtras) {
            const visibleLabels = new Set(Array.from(panel.querySelectorAll('button')).map(b => b.textContent.replace(/\s+/g, ' ').trim()));
            const visibleActions = new Set(Array.from(panel.querySelectorAll('button')).map(mapActionButtonActionKey).filter(Boolean));
            const addedLabels = new Set();
            const addedActions = new Set();
            const extras = [];
            sourceIds.forEach(id => {
                const source = document.getElementById(id);
                if (!source) return;
                Array.from(source.querySelectorAll('button[onclick]')).forEach(original => {
                    const label = original.textContent.replace(/\s+/g, ' ').trim();
                    const actionKey = mapActionButtonActionKey(original);
                    if (!label || visibleLabels.has(label) || addedLabels.has(label) ||
                        (actionKey && (visibleActions.has(actionKey) || addedActions.has(actionKey)))) return;
                    // ⚡ v13.108: лишние и дублирующиеся кнопки под картой не показываем
                    if (typeof mapExtraButtonBlocked === 'function' && mapExtraButtonBlocked(squad, label)) return;
                    const clone = original.cloneNode(true);
                    clone.removeAttribute('id');
                    clone.style.maxWidth = '100%';
                    clone.style.whiteSpace = 'normal';
                    clone.style.margin = '2px';
                    extras.push(clone);
                    addedLabels.add(label);
                    if (actionKey) addedActions.add(actionKey);
                });
            });
            if (extras.length) {
                // ⚡ v13.304 (замечания 2–3): меню «Дополнительные действия» УБРАНО
                //    полностью — кнопки способностей карт и управления техникой
                //    лежат плоско в основных действиях отряда под картой и всегда
                //    видны (раньше прятались в свёрнутый <details>, их не находили).
                // ⚡ v13.308 (п.3): extras вставляются СРАЗУ после сетки основных
                //    кнопок — все кнопки отряда в одной зоне, а не хвостом в конце
                //    панели после подсказки движения и карточки результата.
                const body = document.createElement('div');
                body.className = 'map-action-extras';
                body.style.cssText = 'display:flex;flex-wrap:wrap;gap:4px;margin-top:8px;padding-top:8px;border-top:1px solid #566573;';
                extras.forEach(button => body.appendChild(button));
                const gridEl = panel.querySelector('.map-action-grid');
                if (gridEl && gridEl.nextSibling) panel.insertBefore(body, gridEl.nextSibling);
                else panel.appendChild(body);
            }
        }
    } catch (e) { console.warn('field action buttons:', e); }
    mapActionPanelRenderCache.set(panel, {signature,firstChild:panel.firstChild});
}
// ⚡ v13.244 (§2.1 P1): постоянная нижняя панель действий — ключевые действия с ценой
//    ОД всегда под боком у выбранного отряда. Редкие (бинокль, ракета, карточки) остаются
//    в развёрнутой панели выше. Переиспользует те же правила дозволения и стоимость.
var TACTICAL_ACTION_BAR_CORE = ['smallArms','ordnance','vehicle','suppressiveFire','grenades','satchel','molotovThrow','melee'];
// P0-2: панель действий фиксирована у нижнего края экрана, поэтому нужно
// резервировать её высоту в #mapTab — иначе нижние панели (боевой лог) уезжали
// бы под панель и их нельзя было бы прокрутить. При скрытии резерв снимается,
// а у скрытой вкладки #mapTab padding на документ не влияет.
function syncTacticalActionBarSpacer(bar) {
    if (typeof document === 'undefined') return;
    const tab = document.getElementById('mapTab');
    if (!tab) return;
    const visible = !!bar && bar.style.display !== 'none';
    tab.style.paddingBottom = visible ? (bar.offsetHeight + 'px') : '';
}
function renderTacticalActionBar() {
    const bar = (typeof document !== 'undefined') ? document.getElementById('tacticalActionBar') : null;
    if (!bar) return;
    if (!appData || !appData.map || typeof hexEditorState !== 'undefined' && hexEditorState) { bar.style.display = 'none'; syncTacticalActionBarSpacer(bar); return; }
    const idx = mapActionSelectedIdx();
    if (idx < 0) { bar.style.display = 'none'; bar.innerHTML = ''; syncTacticalActionBarSpacer(bar); return; }
    const squad = appData.squads[idx];
    const pos = getBattleSquadHex(appData.map.grid, idx, false);
    const ap = (typeof getAP === 'function') ? getAP(idx) : 0;
    const routed = !!squad.isRouting;
    const phaseLocked = typeof getTacticalActiveSide === 'function' && getTacticalActiveSide() !== 'player';
    const meleeEngaged = typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad);
    const esc = value => escapeCardHtml(String(value == null ? '' : value));
    const fmtAp = formatTacticalAP;

    let html = '<div class="map-action-grid tactical-action-bar-grid">';
    // Кнопка «✕ снять» в начале.
    html += `<button type="button" class="map-deselect-bar" onclick="mapDeselectSquad()" title="Снять выбор с отряда (Esc)" aria-label="Снять выбор с отряда">✕</button>`;

    // Кнопка стрельбы (ядро).
    const isArmor = !!(squad.armor || squad.isVehicle);
    if (isArmor) {
        html += mapVehicleFireButtons(squad, idx, ((!squad.armor && ap <= 0) || routed || !pos || phaseLocked || meleeEngaged));
    } else {
        MAP_ACTION_DEFS.forEach(def => {
            if (mapActionHasDedicatedThrowButton(def)) return;
            if (def.aiOnly) return;
            if (!['smallArms','ordnance','vehicle'].includes(def.id)) return;
            let show = false;
            try { show = def.show(squad); } catch (e) { show = false; }
            if (!show) return;
            if (def.id === 'satchel' && !mapActionArmorTargetNearby(pos, 3)) return;
            if (def.id === 'molotovThrow' && !mapActionArmorTargetNearby(pos, 3)) return;
            const cost = typeof attackPreviewCost === 'function' ? attackPreviewCost(squad,def.id) : null;
            const noAmmo = ['ordnance','vehicle','molotovCrew','ampulomet'].includes(def.id) && !(Number(squad.ammoOrdnance)>0) && !(def.id === 'ordnance' && typeof mapActionOrdnanceSmallFallback === 'function' && mapActionOrdnanceSmallFallback(squad)); // ⚡ v13.271
            const actionAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, def.id, true);
            const reason = !pos ? 'не размещён' : phaseLocked ? 'фаза противника' : routed ? 'бежит' :
                meleeEngaged ? 'связан рукопашной' : !actionAllowed ? (__tacticalActionRefusal || 'запрещено') :
                cost != null && ap < cost ? `нужно ${fmtAp(cost)} ОД` : noAmmo ? 'нет снарядов' : '';
            const clickCall = def.id === 'vehicle' ? `if(mapAimClickSuppressed())return;mapAction('${def.id}')` : `mapAction('${def.id}')`;
            html += `<button onclick="${clickCall}" ${reason ? 'disabled' : ''}>${mapActionFormatActionLabel(def, squad)}${cost!=null ? (cost===0 ? ' ·0ОД' : ` ·${fmtAp(cost)}ОД`) : ''}${reason ? ` —${esc(reason)}` : ''}</button>`;
        });
    }

    // Кнопки ядра действий (подавление, гранаты, рукопашная) — для пехоты и техники-без-ствола.
    if (!isArmor) {
        MAP_ACTION_DEFS.forEach(def => {
            if (mapActionHasDedicatedThrowButton(def)) return;
            if (def.aiOnly || !['suppressiveFire','grenades','satchel','molotovThrow','melee'].includes(def.id)) return;
            if (TACTICAL_ACTION_BAR_CORE.indexOf(def.id) < 0) return;
            let show = false;
            try { show = def.show(squad); } catch (e) { show = false; }
            if (!show) return;
            if (def.id === 'satchel' && !mapActionArmorTargetNearby(pos, 3)) return;
            if (def.id === 'molotovThrow' && !mapActionArmorTargetNearby(pos, 3)) return;
            const cost = typeof attackPreviewCost === 'function' ? attackPreviewCost(squad,def.id) : null;
            const noGrenades = ['grenades','satchel'].includes(def.id) && !(Number(squad.grenades)>0);
            const actionAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, def.id, true);
            const reason = !pos ? 'не размещён' : phaseLocked ? 'фаза противника' : routed ? 'бежит' :
                meleeEngaged && def.id !== 'melee' ? 'связан рукопашной' : !actionAllowed ? (__tacticalActionRefusal || 'запрещено') :
                cost != null && ap < cost ? `нужно ${fmtAp(cost)} ОД` : noGrenades ? 'нет гранат' : '';
            const clickCall = def.id === 'vehicle' ? `if(mapAimClickSuppressed())return;mapAction('${def.id}')` : `mapAction('${def.id}')`;
            html += `<button onclick="${clickCall}" ${reason ? 'disabled' : ''}>${mapActionFormatActionLabel(def, squad)}${cost!=null ? (cost===0 ? ' ·0ОД' : ` ·${fmtAp(cost)}ОД`) : ''}${reason ? ` —${esc(reason)}` : ''}</button>`;
        });
    }

    // За БК, если есть выносливые бойцы.
    const ammoRunners = mapActionEligibleAmmoRunners(squad);
    const utilityAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'utility', true);
    const ammoRunDisabled = (routed || !pos || phaseLocked || meleeEngaged || !utilityAllowed || ap < 2) ? 'disabled' : '';
    if (ammoRunners.length > 0) {
        html += `<button onclick="mapBeginAmmoRun()" ${ammoRunDisabled} title="Случайный боец вернётся с максимальным количеством выбранного боеприпаса">📦 За боеприпасами ·2ОД</button>`;
    }
    html += mapSupplyPointRelocateMarkup(squad, ammoRunDisabled);

    // «⋯» — полная панель действий/редких возможностей выше.
    html += `<button onclick="document.getElementById('battleMapActionPanel').scrollIntoView({behavior:'smooth',block:'center'});try{document.getElementById('battleMapActionPanel').querySelector('details')&&(document.getElementById('battleMapActionPanel').querySelector('details').open=true);}catch(e){}" title="Полная панель действий и редких возможностей">⋯</button>`;
    html += '</div>';
    bar.innerHTML = html;
    bar.style.display = 'block';
    syncTacticalActionBarSpacer(bar);
}

var mapQuickMenuOutsideHandler = null;
function mapCloseQuickActionMenu() {
    if (typeof document === 'undefined') return;
    const menu = document.getElementById('mapQuickActionMenu');
    if (mapQuickMenuOutsideHandler) {
        document.removeEventListener('pointerdown', mapQuickMenuOutsideHandler, true);
        mapQuickMenuOutsideHandler = null;
    }
    if (menu && menu.parentNode) menu.parentNode.removeChild(menu);
}

function mapShowQuickActionMenu(idx, hexKey, clientX, clientY) {
    const squad = appData && appData.squads && appData.squads[idx];
    if (!squad || !appData.map) return;
    mapCloseQuickActionMenu();
    const ap = (typeof getAP === 'function') ? getAP(idx) : 0;
    const pos = getBattleSquadHex(appData.map.grid, idx, false);
    const routed = !!squad.isRouting;
    const phaseLocked = typeof getTacticalActiveSide === 'function' && getTacticalActiveSide() !== 'player';
    const meleeEngaged = typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad);
    const utilityAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'utility', true);
    const attackAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'attack', true);
    const meleeAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'melee', true);
    const disableBase = routed || !pos || phaseLocked;
    const esc = value => String(value || '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const button = (id, label, disabled, title) =>
        `<button type="button" data-map-quick-action="${id}" ${disabled ? 'disabled' : ''} ${title ? `title="${esc(title)}"` : ''} ` +
        `style="width:100%; padding:7px 9px; text-align:left; border:1px solid #52616b; border-radius:6px; background:${disabled ? '#444' : '#263743'}; color:#f2f4f5; opacity:${disabled ? '.58' : '1'};">${label}</button>`;
    let html = `<div style="font-weight:700; color:#f1c40f; margin-bottom:6px;">${esc(squad.name)}</div>`;
    html += `<div style="font-size:.78rem; color:#aeb9bf; margin-bottom:6px;">Гекс ${esc(hexKey || (pos && pos.key) || '')} · ОД ${typeof getAP === 'function' ? formatTacticalAP(getAP(idx)) : 0}</div>`;
    html += '<div style="display:grid; gap:4px; max-height:50vh; overflow-y:auto;">';
    let actionCount = 0;
    MAP_ACTION_DEFS.forEach(def => {
            if (mapActionHasDedicatedThrowButton(def)) return;
        // Player utility controls retain manual DOT-part / hex selection.
        if (def.aiOnly) return;
        let show = false;
        try { show = def.show(squad); } catch (e) { show = false; }
        if (!show) return;
        if (def.id === 'sniperDriver' && !mapActionVehicleTargetVisible()) return; // v13.238
        const isMelee = def.id === 'melee';
        // ⚡ v13.229: стрельба машины/ДОТа не зависит от ОД.
        const freeFire = !isMelee && typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire(squad);
        const disabled = disableBase || (ap <= 0 && !freeFire) || (meleeEngaged && !isMelee) ||
            !((isMelee ? meleeAllowed : attackAllowed));
        html += button(`attack:${def.id}`, mapActionFormatActionLabel(def, squad), disabled);
        actionCount++;
    });
    if (typeof isBicycleTacticalSquad === 'function' && (isBicycleTacticalSquad(squad) || (typeof isMotorcycleTacticalSquad === 'function' && isMotorcycleTacticalSquad(squad))) && !squad.dismounted) {
        html += button('dismount', '🚲 Спешиться', disableBase || meleeEngaged || !utilityAllowed);
        actionCount++;
    }
    if (meleeEngaged) {
        const allowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'retreatMelee', true);
        html += button('retreat-melee', '↩ Отступить из рукопашной', disableBase || !allowed);
        actionCount++;
    }
    const runnerCount = mapActionEligibleAmmoRunners(squad).length;
    if (runnerCount > 0) {
        html += button('ammo-run', `📦 За боеприпасами (${runnerCount} бойц.)`, disableBase || meleeEngaged || !utilityAllowed,
            'Боец вернётся с 30 патронами, 10 снарядами или 5 гранатами');
        actionCount++;
    }
    if (typeof tacticalCanCamouflage === 'function' && tacticalCanCamouflage(squad)) {
        html += button('camouflage', '🎭 Замаскироваться (1 ОД)', disableBase || ap < (typeof TACTICAL_CAMOUFLAGE_AP !== 'undefined' ? TACTICAL_CAMOUFLAGE_AP : 2) || meleeEngaged || !utilityAllowed,
            '1 ОД: только в первом раунде, если отряд в этой фазе не двигался и не стрелял, в лесу, на камнях или в кустах');
        actionCount++;
    }
    if (mapActionCanUseBinoculars(squad)) {
        html += button('binoculars', '<img src="images/btn_binoculars.png" alt="" style="width:20px;height:20px;vertical-align:middle;margin-right:4px;object-fit:contain;">Бинокль', disableBase || ap < 2 || meleeEngaged || !utilityAllowed, '1 ОД: выбрать гекс и обнаружить скрытые отряды');
        actionCount++;
    }
    if (Number(squad.flares) > 0) {
        const flareBlock = typeof tacticalFlareBlockReason === 'function' ? tacticalFlareBlockReason(squad) : '';
        html += button('flare', `🚀 Осветительная ракета (${Number(squad.flares)})${flareBlock ? ' — ' + esc(flareBlock) : ''}`, disableBase || ap < 2 || meleeEngaged || !utilityAllowed || !!flareBlock,
            flareBlock || 'Запустить ракету до конца текущего хода');
        actionCount++;
    }
    if ((squad.name || '').includes('ДОТ') && squad.crewInstances) {
        const cws = mapActionCrewWeapons(squad);
        squad.crewInstances.forEach((ci, ciIdx) => {
            if (!ci || ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded') return;
            const cw = cws.find(w => w.name === ci.weaponName);
            if (!cw || cw.type !== 'mg') return;
            const dotAllowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, 'shoot', true);
            const dotLeft = typeof getWeaponShotCount === 'function' ? Math.max(0, getWeaponMaxShots(cw) - getWeaponShotCount(squad, ci.uniqueKey)) : 2;
            html += button(`dotmg:${ciIdx}`, `🏰 Пулемёт ${ciIdx + 1}-й амбразуры · ${dotLeft}/${getWeaponMaxShots(cw)}`, disableBase || dotLeft <= 0 || meleeEngaged || !dotAllowed);
            actionCount++;
        });
    }
    if (!actionCount) html += '<span style="color:#aaa; padding:4px;">Дополнительных действий нет.</span>';
    html += '</div><button type="button" data-map-quick-action="close" style="width:100%; margin-top:7px; background:#555;">Закрыть</button>';

    const menu = document.createElement('div');
    menu.id = 'mapQuickActionMenu';
    menu.setAttribute('role', 'menu');
    menu.style.cssText = 'position:fixed; z-index:1200; width:min(300px, calc(100vw - 16px)); max-height:60vh; overflow:auto; padding:9px; background:rgba(18,25,31,.98); border:1px solid #607d8b; border-radius:9px; box-shadow:0 8px 28px rgba(0,0,0,.65); font-size:.88rem;';
    menu.innerHTML = html;
    menu.addEventListener('click', event => {
        const clicked = event.target && event.target.closest ? event.target.closest('[data-map-quick-action]') : null;
        if (!clicked || clicked.disabled) return;
        const action = clicked.getAttribute('data-map-quick-action') || '';
        mapCloseQuickActionMenu();
        if (action === 'close') return;
        if (action.startsWith('attack:')) { mapAction(action.slice(7)); return; }
        if (action.startsWith('dotmg:')) { mapAction('dotmg', Number(action.slice(6))); return; }
        if (action === 'ammo-run') { mapBeginAmmoRun(); return; }
        if (action === 'binoculars') { mapBeginBinoculars(); return; }
        if (action === 'camouflage') { if (typeof selectSquad === 'function') selectSquad(idx); if (typeof tacticalCamouflageSelectedSquad === 'function') tacticalCamouflageSelectedSquad(); renderMapActionPanel(); return; }
        if (action === 'flare') { mapFireFlare(idx); return; }
        if (action === 'dismount') {
            if (typeof selectSquad === 'function') selectSquad(idx);
            if (typeof dismountBicycle === 'function') dismountBicycle();
            renderMapActionPanel();
            return;
        }
        if (action === 'retreat-melee') {
            if (typeof selectSquad === 'function') selectSquad(idx);
            if (typeof retreatFromMelee === 'function') retreatFromMelee();
        }
    });
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const viewportWidth = (typeof window !== 'undefined' && window.innerWidth) || 1024;
    const viewportHeight = (typeof window !== 'undefined' && window.innerHeight) || 768;
    const left = Math.max(8, Math.min((Number(clientX) || 0) - rect.width / 2, viewportWidth - rect.width - 8));
    let top = (Number(clientY) || 0) - rect.height - 10;
    if (top < 8) top = Math.min(viewportHeight - rect.height - 8, (Number(clientY) || 0) + 10);
    menu.style.left = `${left}px`;
    menu.style.top = `${Math.max(8, top)}px`;
    mapQuickMenuOutsideHandler = event => {
        if (!menu.contains(event.target)) mapCloseQuickActionMenu();
    };
    document.addEventListener('pointerdown', mapQuickMenuOutsideHandler, true);
}

// ⚡ v13.226: «СНАЧАЛА ЦЕЛЬ». Если свой отряд выбран и игрок нажал на гекс с
//    обнаруженным противником, всплывает короткое меню атак по этой цели:
//    доступные действия активны, недоступные — серые с причиной (дальность,
//    дым, ОД…). Выбор сразу открывает обычный предпросмотр атаки (шанс и т.д.).
function mapTargetFirstOptions(idx, hexKey) {
    const squad = appData && appData.squads && appData.squads[idx];
    const hex = appData && appData.map && appData.map.grid && appData.map.grid[hexKey];
    if (!squad || !hex) return { enemies: [], options: [] };
    const enemies = (hex.enemySquadIds || []).filter(i => mapActionEnemyTargetable((appData.map.enemySquads || [])[i]));
    if (!enemies.length) return { enemies, options: [] };
    const ap = typeof getAP === 'function' ? getAP(idx) : 0;
    const meleeEngaged = typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad);
    const options = [];
    MAP_ACTION_DEFS.forEach(def => {
        if (def.aiOnly) return;
        let show = false;
        try { show = def.show(squad); } catch (e) { show = false; }
        if (!show) return;
        // ⚡ v13.238: «по мехводу» — только когда в гексе цели есть машина.
        if (def.id === 'sniperDriver' && !enemies.some(i => mapActionEnemyIsVehicle((appData.map.enemySquads || [])[i]))) return;
        const isMelee = def.id === 'melee';
        const allowed = typeof tacticalActionAllowed !== 'function' || tacticalActionAllowed(squad, isMelee ? 'melee' : 'attack', true);
        let reason = '';
        let target = null;
        if (squad.isRouting) reason = 'отряд бежит';
        else if (ap <= 0 && !(!isMelee && typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire(squad))) reason = 'нет ОД';
        else if (meleeEngaged && !isMelee) reason = 'связан рукопашной';
        else if (!allowed) reason = 'действие сейчас недоступно';
        else {
            for (const enemyIdx of enemies) {
                let ev = null;
                try { ev = mapActionEvalTarget(def, idx, enemyIdx, null); } catch (e) { ev = { ok: false, reason: e.message }; }
                if (ev && ev.ok) { target = enemyIdx; break; }
                if (!reason && ev) reason = ev.reason || 'цель недоступна';
            }
        }
        options.push({ def, ok: target !== null && !reason, target, reason: target !== null ? '' : (reason || 'цель недоступна') });
    });
    return { enemies, options };
}
function mapTargetFirstEligible(idx, hexKey) {
    if (!appData || !appData.map || appData.map.pendingMapAttack) return false;
    if (typeof getTacticalActiveSide === 'function' && getTacticalActiveSide() !== 'player') return false;
    if (typeof placementPendingReason === 'function' && placementPendingReason()) return false;
    const hex = appData.map.grid && appData.map.grid[hexKey];
    if (!hex || (hex.squadIds || []).length) return false;
    return mapTargetFirstOptions(idx, hexKey).enemies.length > 0;
}
function mapShowTargetFirstMenu(idx, hexKey, clientX, clientY) {
    const squad = appData && appData.squads && appData.squads[idx];
    if (!squad || typeof document === 'undefined') return false;
    const { enemies, options } = mapTargetFirstOptions(idx, hexKey);
    if (!enemies.length) return false;
    mapCloseQuickActionMenu();
    const foes = enemies.map(i => (appData.map.enemySquads || [])[i]).filter(Boolean);
    const menu = document.createElement('div');
    menu.id = 'mapQuickActionMenu';
    menu.className = 'map-target-first-menu';
    menu.dataset.targetHex = hexKey;
    menu.setAttribute('role', 'menu');
    menu.style.cssText = 'position:fixed; z-index:1200; width:min(300px, calc(100vw - 16px)); max-height:60vh; overflow:auto; padding:9px; background:rgba(18,25,31,.98); border:1px solid #c0392b; border-radius:9px; box-shadow:0 8px 28px rgba(0,0,0,.65); font-size:.88rem; color:#f2f4f5;';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:700; color:#ff8a80; margin-bottom:4px;';
    title.textContent = '🎯 Цель: ' + foes.map(e => e.name).join(', ');
    const sub = document.createElement('div');
    sub.style.cssText = 'font-size:.78rem; color:#aeb9bf; margin-bottom:6px;';
    sub.textContent = `${squad.name} · ОД ${typeof formatTacticalAP === 'function' && typeof getAP === 'function' ? formatTacticalAP(getAP(idx)) : ''}`;
    const list = document.createElement('div'); list.style.cssText = 'display:grid; gap:4px;';
    options.forEach(opt => {
        const b = document.createElement('button');
        b.type = 'button'; b.dataset.mapQuickAction = 'attack:' + opt.def.id; b.disabled = !opt.ok;
        b.style.cssText = `width:100%; padding:7px 9px; text-align:left; border:1px solid #52616b; border-radius:6px; background:${opt.ok ? '#263743' : '#444'}; color:#f2f4f5; opacity:${opt.ok ? '1' : '.58'};`;
        // ⚡ v13.266 (п.1): эмблема действия — картинка; пункт меню по-прежнему
        //    строится только текстовыми узлами и узлом img (без вставки разметки).
        const labelText = (typeof mapActionFormatActionLabel === 'function' ? mapActionFormatActionLabel(opt.def, squad) : opt.def.label);
        if (opt.def.icon && labelText === opt.def.label && typeof document !== 'undefined') {
            const emblem = document.createElement('img');
            emblem.src = opt.def.icon; emblem.alt = '';
            emblem.style.cssText = 'width:20px;height:20px;vertical-align:middle;margin-right:4px;object-fit:contain;';
            b.appendChild(emblem);
            b.appendChild(document.createTextNode((typeof mapActionEmblemText === 'function' ? mapActionEmblemText(opt.def.label) : opt.def.label) + (opt.ok ? '' : ' — ' + opt.reason)));
        } else {
            b.textContent = labelText + (opt.ok ? '' : ' — ' + opt.reason);
        }
        b.addEventListener('click', () => {
            if (b.disabled) return;
            mapCloseQuickActionMenu();
            mapAction(opt.def.id);
            if (appData.map.pendingMapAttack && appData.map.pendingMapAttack.type === opt.def.id) mapHexClickDuringAttack(hexKey);
        });
        list.append(b);
    });
    if (!options.length) { const none = document.createElement('span'); none.style.color = '#aaa'; none.textContent = 'У отряда нет атакующих действий.'; list.append(none); }
    const close = document.createElement('button');
    close.type = 'button'; close.dataset.mapQuickAction = 'close'; close.textContent = 'Закрыть';
    close.style.cssText = 'width:100%; margin-top:7px; background:#555;';
    close.addEventListener('click', mapCloseQuickActionMenu);
    menu.append(title, sub, list, close);
    document.body.appendChild(menu);
    const rect = menu.getBoundingClientRect();
    const vw = (typeof window !== 'undefined' && window.innerWidth) || 1024;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 768;
    const cx = Number(clientX) || vw / 2, cy = Number(clientY) || vh / 2;
    const left = Math.max(8, Math.min(cx - rect.width / 2, vw - rect.width - 8));
    let top = cy - rect.height - 10;
    if (top < 8) top = Math.min(vh - rect.height - 8, cy + 10);
    menu.style.left = `${left}px`; menu.style.top = `${Math.max(8, top)}px`;
    mapQuickMenuOutsideHandler = event => { if (!menu.contains(event.target)) mapCloseQuickActionMenu(); };
    document.addEventListener('pointerdown', mapQuickMenuOutsideHandler, true);
    mapActionInfo(`🎯 Цель выбрана: ${foes.map(e => e.name).join(', ')}. Выберите способ атаки.`);
    return true;
}

function mapActionInfo(msg, color) {
    try {
        const mi = document.getElementById('mapInfo');
        if (mi) { mi.innerHTML = safeLogHtml(msg); mi.style.color = color || '#f1c40f'; }
    } catch (e) {}
}

// Кнопка действия нажата — ждём выбор цели
function mapBeginInfantryThrow(type) {
    if (!['grenades', 'phosphorusGrenades', 'molotovBottles'].includes(String(type))) return false;
    const squad = typeof currentSquad !== 'undefined' ? currentSquad : null;
    let idx = squad && Array.isArray(appData.squads) ? appData.squads.indexOf(squad) : -1;
    if (idx < 0) idx = mapActionSelectedIdx();
    if (idx < 0 || !appData.squads[idx]) { mapActionInfo('⚠️ Сначала выберите свой отряд на карте.', '#e74c3c'); return false; }
    const own = appData.squads[idx];
    if (own.armor) { mapActionInfo('⛔ Техника не бросает пехотные гранаты.', '#e67e22'); return false; }
    if (type === 'grenades' && !(Number(own.grenades) > 0)) { mapActionInfo('Нет обычных гранат.', '#e67e22'); return false; }
    if (type === 'phosphorusGrenades' && !(Number(own.phosphorusGrenades) > 0)) { mapActionInfo('Нет фосфорных гранат.', '#e67e22'); return false; }
    if (type === 'molotovBottles' && !(typeof molotovBottlesStock === 'function' && molotovBottlesStock(own) > 0)) { mapActionInfo('Нет бутылок с зажигательной смесью.', '#e67e22'); return false; }
    appData.map.selectedMoveSquadIdx = idx;
    if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== idx && typeof selectSquad === 'function') selectSquad(idx);
    mapAction(type);
    return true;
}

function mapAction(type, extra) {
    // ⚡ v13.055 (R39#3): пока не завершено размещение — действий нет
    if (typeof placementPendingReason === 'function') {
        const pr = placementPendingReason();
        if (pr) { mapActionInfo(pr, '#e67e22'); return; }
    }
    const idx = mapActionSelectedIdx();
    if (idx < 0) { mapActionInfo('⚠️ Сначала выберите свой отряд на карте.', '#e74c3c'); return; }
    const squad = appData.squads[idx];
    const action = type === 'melee' ? 'melee' : 'attack';
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(squad, action)) { renderMapActionPanel(); return; }
    if (!getBattleSquadHex(appData.map.grid, idx, false)) { mapActionInfo('⚠️ Отряд не размещён на карте.', '#e74c3c'); return; }
    if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== idx && typeof selectSquad === 'function') selectSquad(idx);
    appData.map.pendingMapBinoculars = null;
    appData.map.pendingMapAttack = { type: type, extra: (extra === undefined ? null : extra), squadIdx: idx };
    const def = mapActionDefById(type);
    // ⚡ v13.238: выбранный прицел (долгое нажатие на кнопку выстрела) виден в подсказке.
    const aimText = typeof armorAimLabel === 'function' ? armorAimLabel(extra) : '';
    mapActionInfo(`🎯 ${def ? def.label : type}${aimText ? ` (${aimText})` : ''}: кликните по отряду противника на карте (или выберите в списке под картой).`);
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
}

function mapCancelAction() {
    if (appData && appData.map) {
        appData.map.pendingMapAttack = null;
        appData.map.pendingMapBinoculars = null;
        appData.map.pendingAmpulometSmoke = null;
        appData.map.pendingArtilleryCall = null;
        appData.map.pendingTargetHex = null;
        // ⚡ v13.215 (п.7): режим струи РОКС-3 тоже отменяется — раньше кнопка
        //    «✖ Отмена» не сбрасывала pendingFlamethrower, и режим «залипал».
        appData.map.pendingFlamethrower = null;
    }
    mapActionInfo('Действие отменено.', '#aaa');
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
}

// ⚡ v13.109 (п.1): дымовой снаряд ампуломёта — клик по гексу в пределах дальности.
function mapBeginAmpulometSmoke() {
    const idx = mapActionSelectedIdx();
    if (idx < 0) { mapActionInfo('⚠️ Сначала выберите свой отряд на карте.', '#e74c3c'); return; }
    if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== idx && typeof selectSquad === 'function') selectSquad(idx);
    if (typeof beginAmpulometSmoke === 'function') beginAmpulometSmoke();
}
function mapHexClickDuringAmpulometSmoke(key) {
    const pending = appData && appData.map && appData.map.pendingAmpulometSmoke;
    if (!pending) return false;
    if (typeof fireAmpulometSmokeShell === 'function') {
        if (typeof currentSquadIndex === 'undefined' || currentSquadIndex !== Number(pending.squadIdx)) {
            if (typeof selectSquad === 'function') selectSquad(Number(pending.squadIdx));
        }
        fireAmpulometSmokeShell(key);
    } else {
        appData.map.pendingAmpulometSmoke = null;
    }
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
    return true;
}

// ⚡ v13.109 (п.2): вызов артиллерийской поддержки — клик по гексу тактической карты.
function mapBeginArtilleryCall() {
    const idx = mapActionSelectedIdx();
    if (idx < 0) { mapActionInfo('⚠️ Сначала выберите свой отряд на карте.', '#e74c3c'); return; }
    if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== idx && typeof selectSquad === 'function') selectSquad(idx);
    if (typeof beginTacticalArtilleryCall === 'function') beginTacticalArtilleryCall();
}
function mapHexClickDuringArtilleryCall(key) {
    const pending = appData && appData.map && appData.map.pendingArtilleryCall;
    if (!pending) return false;
    if (typeof requestTacticalArtilleryStrike === 'function') {
        if (typeof currentSquadIndex === 'undefined' || currentSquadIndex !== Number(pending.squadIdx)) {
            if (typeof selectSquad === 'function') selectSquad(Number(pending.squadIdx));
        }
        requestTacticalArtilleryStrike(key);
    } else {
        appData.map.pendingArtilleryCall = null;
    }
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
    return true;
}

function mapDeselectSquad(options) {
    mapCloseQuickActionMenu();
    if (!appData || !appData.map) return;
    const had = mapActionSelectedIdx() >= 0;
    appData.map.pendingMapAttack = null;
    appData.map.pendingMapBinoculars = null;
    appData.map.pendingFlamethrower = null;   // ⚡ v13.143 (п.5)
    // ⚡ v13.243: снятие выбора сбрасывает и все режимы «ждём гекс», чтобы следующий клик
    //    по карте только выбирал отряд, а не стрелял/двигал прежний.
    appData.map.pendingAmpulometSmoke = null;
    appData.map.pendingArtilleryCall = null;
    appData.map.pendingTargetHex = null;
    appData.map.selectedMoveSquadIdx = null;
    appData.map.reachableHexes = [];
    appData.map.reachableCosts = null;
    appData.map.reachablePrevious = {};
    appData.map.reachableRouteStates = {};
    try { if (typeof closeTacticalSquadSummary === 'function') closeTacticalSquadSummary(); } catch (e) {}
    if (had && !(options && options.silent)) mapActionInfo('✖ Выбор снят — нажмите на любой свой отряд, чтобы выбрать его.', '#aaa');
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
}

// ⚡ v13.296 (п.8): переезд пункта боепитания взвода в гекс выбранного отряда
//    за ОД (1 раз за ход на взвод). Пункт закрепляется за взводом — отряд просто
//    «привозит» обоз туда, где стоит сам; раньше пункт навсегда оставался в
//    гексе первого размещения штаба и в наступлении/отступлении оказывался далеко.
// ⚡ v13.309 (п.7): кнопка больше НЕ переносит пункт мгновенно — она отдаёт
//    обозу приказ выдвинуться в гекс выбранного отряда; обоз едет до 4 гексов
//    за фазу своей стороны (а без приказа сам следует за живым штабом).
function mapSupplyPointRelocateMarkup(squad, disabledAttr) {
    try {
        if (!squad || squad.armor || squad.isVehicle) return '';
        const info = (typeof supplyPointRelocationInfo === 'function') ? supplyPointRelocationInfo(squad, 'player') : null;
        if (!info || !info.canMove) return '';
        const esc = (typeof escapeCardHtml === 'function') ? escapeCardHtml : (s => String(s));
        return `<button onclick="mapRelocateSupplyPoint()" ${disabledAttr || ''} title="${esc(info.title)}">📦 Обоз: выдвинуться к пункту ·2ОД</button>`;
    } catch (e) { return ''; }
}
function mapRelocateSupplyPoint() {
    if (typeof placementPendingReason === 'function') {
        const reason = placementPendingReason();
        if (reason) { mapActionInfo(reason, '#e67e22'); return; }
    }
    const idx = mapActionSelectedIdx();
    if (idx < 0) { mapActionInfo('⚠️ Сначала выберите свой отряд на карте.', '#e74c3c'); return; }
    const squad = appData.squads[idx];
    if (!squad) return;
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(squad, 'utility')) return;
    if (typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad)) {
        mapActionInfo('⛔ Нельзя перемещать пункт во время рукопашной.', '#e67e22');
        return;
    }
    const info = (typeof supplyPointRelocationInfo === 'function') ? supplyPointRelocationInfo(squad, 'player') : null;
    if (!info || !info.canMove) {
        mapActionInfo('📦 ' + ((info && info.reason) || 'пункт сейчас переместить нельзя'), '#e67e22');
        return;
    }
    const cost = 2; // как «За боеприпасами» (кнопка подписана ·2ОД)
    if (!spendAP(idx, cost, 'special')) { mapActionInfo('⛔ Недостаточно ОД для перемещения пункта.', '#e74c3c'); return; }
    if (typeof syncLiveMapSupplyPoints === 'function') syncLiveMapSupplyPoints();
    const res = (typeof relocateSupplyPointOnGrid === 'function')
        ? relocateSupplyPointOnGrid(appData.map, appData.squads, 'squadIds', 'player', squad, currentTurn) : null;
    if (!res || !res.ok) {
        mapActionInfo('📦 ' + ((res && res.reason) || 'пункт переместить не удалось'), '#e74c3c');
        return;
    }
    log(`📦 Обозу пункта боепитания взвода «${res.unitName || ''}» получил приказ выдвинуться: ${res.from || '?'} → ${res.target || res.to} (до 4 гексов за свою фазу; затрачено ${cost} ОД). Бойцы пополняют БК, когда обоз прибудет.`);
    try { saveData(); } catch (e) {}
    try { if (typeof onlineScheduleBattlePush === 'function') onlineScheduleBattlePush(60); } catch (e) {}
    try { updateUI(); } catch (e) {}
    try { redrawMap(); } catch (e) {}
    try { renderMapActionPanel(); } catch (e) {}
}
function mapBeginAmmoRun() {
    if (typeof placementPendingReason === 'function') {
        const reason = placementPendingReason();
        if (reason) { mapActionInfo(reason, '#e67e22'); return; }
    }
    const idx = mapActionSelectedIdx();
    if (idx < 0) { mapActionInfo('⚠️ Сначала выберите свой отряд на карте.', '#e74c3c'); return; }
    const squad = appData.squads[idx];
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(squad, 'utility')) return;
    if (!getBattleSquadHex(appData.map.grid, idx, false)) { mapActionInfo('⚠️ Отряд не размещён на карте.', '#e74c3c'); return; }
    if (typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad)) {
        mapActionInfo('⛔ Нельзя отправить бойца за боеприпасами во время рукопашной.', '#e67e22');
        return;
    }
    const runners = mapActionEligibleAmmoRunners(squad);
    if (!runners.length) { mapActionInfo('Нет свободного живого бойца (кроме командира и наводчика пулемёта), который может идти за боеприпасами.', '#e67e22'); return; }
    if (typeof syncLiveMapSupplyPoints === 'function') syncLiveMapSupplyPoints();
    const pos = getBattleSquadHex(appData.map.grid, idx, false);
    const supplyKeys = typeof activeSupplyPointKeys === 'function'
        ? activeSupplyPointKeys(appData.map, 'player') : [];
    if (!supplyKeys.length) {
        mapActionInfo('⛔ Нет действующего пункта боепитания — отправка за БК запрещена.', '#e74c3c');
        return;
    }
    const turns = (pos && typeof estimateAmmoDeliveryTurns === 'function')
        ? estimateAmmoDeliveryTurns(appData.map, pos.key, 'player') : null;
    if (!Number.isInteger(turns) || turns <= 0) {
        mapActionInfo('⛔ Не удалось рассчитать маршрут до пункта боепитания.', '#e74c3c');
        return;
    }
    const type = prompt('Что принести?\n1 — Патроны (до 30)\n2 — Снаряды (до 10)\n3 — Гранаты (до 5)', '1');
    if (type === null) return;
    if (!['1', '2', '3'].includes(String(type).trim())) { mapActionInfo('Выберите тип боеприпаса: 1, 2 или 3.', '#e67e22'); return; }
    const runner = runners[Math.floor(Math.random() * runners.length)].fighter;
    const supply = nearestSupplyPoint(appData.map,pos.key,'player');
    if (!supply) {mapActionInfo('⛔ Действующий пункт боепитания недостижим.','#e74c3c');return;}
    if (!tacticalDispatchAmmoRunner(squad,runner,'player',pos,supply,String(type).trim())) {
        mapActionInfo('⛔ В общем запасе этого взвода нет нужных боеприпасов либо отделение уже обеспечено.','#e74c3c');
        return;
    }
    const ammoName = (runner.ammoType === '1' ? 'патронами' : runner.ammoType === '2' ? 'снарядами' : 'гранатами') + ` (+${runner.ammoCargo.amount} из запаса взвода)`;
    const message = `📦 ${runner.name} из отряда «${squad.name}» отправился за ${ammoName} к пункту ${runner.ammoSupplyHex}; ETA ${turns} собственных ход(а) / ${turns * 2} мин.`;
    if (typeof log === 'function') log(message);
    mapActionInfo(message, '#27ae60');
    if (typeof updateUI === 'function') updateUI();
    if (typeof saveData === 'function') saveData();
    renderMapActionPanel();
}

// Следующий свой отряд, стоящий на карте (по кругу)
function mapSelectNextSquad() {
    const n = (appData.squads || []).length;
    if (!n) return;
    const cur = mapActionSelectedIdx();
    for (let step = 1; step <= n; step++) {
        const i = ((cur < 0 ? -1 : cur) + step) % n;
        const s = appData.squads[i];
        if (!s || s.hidden) continue;
        const pos = getBattleSquadHex(appData.map.grid, i, false);
        if (!pos) continue;
        mapSelectSquadOnMap(i, pos.key);
        return;
    }
    mapActionInfo('Нет других размещённых отрядов.', '#aaa');
}

// Выбрать свой отряд на карте (режим движения + подсветка + панель)
function mapSelectSquadOnMap(i, key) {
    appData.map.pendingMapAttack = null;
    appData.map.pendingMapBinoculars = null;
    if (appData.map.mode !== 'move') {
        appData.map.mode = 'move';
        try { const cl = document.getElementById('crouchLabel'); if (cl) cl.style.display = 'inline-block'; } catch (e) {}
    }
    appData.map.selectedMoveSquadIdx = i;
    if (!appData.squads[i].hexPos) appData.squads[i].hexPos = key.split(',').map(Number);
    // Never reuse routes belonging to the previous selection after a failure.
    appData.map.reachableHexes = [];
    appData.map.reachableCosts = {};
    appData.map.reachablePrevious = {};
    appData.map.reachableRouteStates = {};
    try {
        if (typeof recalcReachable !== 'function') throw new Error('Расчёт маршрута недоступен');
        recalcReachable(appData.squads[i], key);
    } catch (error) {
        appData.map.reachableHexes = [];
        appData.map.reachableCosts = {};
        appData.map.reachablePrevious = {};
        appData.map.reachableRouteStates = {};
        console.error('recalcReachable failed', {index:i, key, error});
        mapActionsOnSelect(i);
        mapActionInfo('Не удалось рассчитать маршрут. Выберите отряд повторно; если ошибка повторяется, экспортируйте сохранение.', '#e74c3c');
        if (typeof redrawMap === 'function') redrawMap();
        return false;
    }
    mapActionInfo(`Выбран отряд «${appData.squads[i].name}» (гекс ${key}). Кликните по гексу для перемещения или выберите действие под картой.`);
    // ⚡ v13.132 (п.4): краткая сводка по юниту при клике на него на тактической карте
    try { if (typeof showTacticalSquadSummary === 'function') showTacticalSquadSummary(appData.squads[i]); } catch (e) {}
    mapActionsOnSelect(i);
    if (typeof redrawMap === 'function') redrawMap();
}

// Non-interactive binocular use for the offline tactical AI. Shares the same
// visibility, smoke, AP and detection rules as the map-click action below.
function mapActionUseBinocularsForSide(idx, key, side) {
    side = side === 'enemy' ? 'enemy' : 'player';
    const map = appData && appData.map;
    const squads = side === 'enemy' ? (map && map.enemySquads || []) : (appData && appData.squads || []);
    const targets = side === 'enemy' ? (appData && appData.squads || []) : (map && map.enemySquads || []);
    const squad = squads[Number(idx)];
    if (!map || !map.grid || !squad || !mapActionCanUseBinoculars(squad) || !map.grid[String(key)]) return false;
    const context = { side, ai: side === 'enemy', index: Number(idx), squad };
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(squad, 'utility', true, context)) return false;
    const ap = side === 'enemy'
        ? (typeof getTacticalSideAP === 'function' ? getTacticalSideAP(squad, 'enemy') : Number(squad.tacticalAP) || 0)
        : (typeof getAP === 'function' ? getAP(Number(idx)) : 0);
    if (ap < 2) return false;
    const observer = getBattleSquadHex(map.grid, Number(idx), side === 'enemy');
    if (!observer) return false;
    if (typeof tacticalSmokeBlocksSight === 'function' && tacticalSmokeBlocksSight(observer.key, String(key), map)) return false;
    const [col, row] = String(key).split(',').map(Number);
    const sight = typeof tacticalHasLineOfSight === 'function' ? tacticalHasLineOfSight
        : (typeof window !== 'undefined' && window.tacticalHasLineOfSight);
    if (observer && typeof sight === 'function' && !sight({ col: observer.col, row: observer.row }, { col, row })) return false;
    const found = targets.filter(target => {
        if (!target || target.camouflaged || (typeof tacticalEnemyIsNeutralized === 'function' && tacticalEnemyIsNeutralized(target)) || mapActionEnemyAlive(target) <= 0) return false;
        const targetIndex = targets.indexOf(target);
        let pos = getBattleSquadHex(map.grid, targetIndex, side !== 'enemy');
        if (!pos && Array.isArray(target.hexPos)) pos = { key: target.hexPos.join(',') };
        return !!pos && String(pos.key) === String(key) && (target.hidden === true || target.detected !== true);
    });
    const paid = side === 'enemy'
        ? (typeof spendTacticalSideAP === 'function' && spendTacticalSideAP(squad, 2, 'utility', Object.assign({}, context, { observation: true })))
        : (typeof spendAP === 'function' && spendAP(Number(idx), 2, 'utility', { observation: true }));
    if (!paid) return false;
    found.forEach(target => { target.hidden = false; target.detected = true; target.noiseMarker = false; if (typeof tacticalClearArmoredNoise==='function') tacticalClearArmoredNoise(target); target.binocularsDetectedTurn = (typeof currentTurn !== 'undefined') ? currentTurn : 1; });
    // ⚡ v13.208 (п.4): бинокль ИИ (эта функция вызывается только со стороной
    //    'enemy') больше не пишет в общий reconRevealedHexes — те же гексы
    //    рисовались игроку жёлтой подсветкой «разведано игроком».
    if (side !== 'enemy') {
        map.reconRevealedHexes = Array.isArray(map.reconRevealedHexes) ? map.reconRevealedHexes : [];
        const turn = (typeof currentTurn !== 'undefined' ? Number(currentTurn) : 1) || 1;
        map.reconRevealedHexes = map.reconRevealedHexes.filter(item => item && Number(item.expiresTurn) >= turn && String(item.key) !== String(key));
        map.reconRevealedHexes.push({ key: String(key), expiresTurn: turn + 1 });
    }
    try { log(`🔭 Бинокль «${squad.name || 'отряд'}»: ${found.length ? `обнаружены ${found.map(x => x.name).join(', ')}` : `проверен гекс ${key}, скрытых целей нет`}.`); } catch (e) {}
    return true;
}

function mapBeginBinoculars() {
    const idx = mapActionSelectedIdx();
    if (idx < 0) { mapActionInfo('⚠️ Сначала выберите свой отряд на карте.', '#e74c3c'); return; }
    const squad = appData.squads[idx];
    if (!mapActionCanUseBinoculars(squad)) { mapActionInfo('🔭 Бинокль доступен штабам, разведчикам, ДОТам и снайперскому звену BeVe.', '#e74c3c'); return; }
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(squad, 'utility')) return;
    if (!getBattleSquadHex(appData.map.grid, idx, false)) { mapActionInfo('⚠️ Отряд не размещён на карте.', '#e74c3c'); return; }
    if ((typeof getAP === 'function' ? getAP(idx) : 0) < 2) { mapActionInfo('⛔ Для бинокля требуется 1 ОД.', '#e74c3c'); return; }
    appData.map.pendingMapAttack = null;
    appData.map.pendingMapBinoculars = { squadIdx: idx };
    mapActionInfo('🔭 Выберите гекс: бинокль подсветит зону по схеме наведения — день: 7 гексов, ночь: веер из 3 — и обнаружит скрытые отряды в ней.');
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
}

function mapHexClickDuringBinoculars(key) {
    const pending = appData && appData.map && appData.map.pendingMapBinoculars;
    if (!pending) return false;
    const idx = Number(pending.squadIdx);
    const squad = (appData.squads || [])[idx];
    if (!squad || !mapActionCanUseBinoculars(squad)) {
        mapCancelAction();
        mapActionInfo('🔭 Действие отменено: выбранный отряд больше не доступен.', '#e74c3c');
        return true;
    }
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(squad, 'utility')) {
        mapCancelAction();
        renderMapActionPanel();
        return true;
    }
    if (!getBattleSquadHex(appData.map.grid, idx, false)) {
        mapCancelAction();
        mapActionInfo('⚠️ Отряд не размещён на карте.', '#e74c3c');
        return true;
    }
    if (typeof getAP === 'function' && getAP(idx) < 2) {
        mapCancelAction();
        mapActionInfo('⛔ Для бинокля требуется 1 ОД.', '#e74c3c');
        renderMapActionPanel();
        return true;
    }
    if (!appData.map.grid[key]) {
        mapActionInfo(`⛔ Гекс ${key} не найден на карте.`, '#e74c3c');
        return true;
    }
    const observerPos = getBattleSquadHex(appData.map.grid, idx, false);
    if (observerPos && typeof tacticalSmokeBlocksSight === 'function' && tacticalSmokeBlocksSight(observerPos.key, key, appData.map)) {
        mapActionInfo('💨 Дымовая завеса закрывает линию обзора — цель не обнаружена.');
        return true;
    }
    const [targetCol, targetRow] = String(key).split(',').map(Number);
    if (observerPos) {
        const chk = mapActionLosCheck({ col: observerPos.col, row: observerPos.row }, { col: targetCol, row: targetRow });
        if (!chk.ok) {
            const txt = mapActionLosBlockText(chk.info);
            mapActionInfo(txt ? `⛰️ Обзор закрыт: ${txt} — цель не обнаружена.` : '⛰️ Лес или возвышенность закрывают обзор бинокля — цель не обнаружена.');
            return true;
        }
    }
    // ⚡ v13.271: зона бинокля по схеме зоны наведения техники — день: гекс+6
    //    соседей (7), ночь: веер из двух крыльев (3). Число гексов — от времени суток.
    const daylight = typeof tacticalDaylightNow === 'function' ? tacticalDaylightNow() : true;
    const zoneKeys = (typeof binocularAimZoneKeys === 'function')
        ? binocularAimZoneKeys(observerPos.key, key, !daylight, appData.map.grid, typeof TACTICAL_MAP_SIZE === 'number' ? TACTICAL_MAP_SIZE : 20)
        : [key];
    const zoneNote = `зона бинокля: ${zoneKeys.length} гекс${zoneKeys.length === 1 ? '' : (zoneKeys.length < 5 ? 'а' : 'ов')} (${daylight ? 'день' : 'ночь'})`;
    const enemies = appData.map.enemySquads || [];
    const found = [];
    enemies.forEach((enemy, enemyIdx) => {
        if (!enemy || enemy.camouflaged || (typeof tacticalEnemyIsNeutralized === 'function' && tacticalEnemyIsNeutralized(enemy)) || mapActionEnemyAlive(enemy) <= 0) return;
        let pos = getBattleSquadHex(appData.map.grid, enemyIdx, true);
        if (!pos && Array.isArray(enemy.hexPos)) pos = { key: enemy.hexPos.join(',') };
        if (!pos || !zoneKeys.includes(pos.key)) return;
        if (enemy.hidden === true || enemy.detected !== true) found.push(enemy);
    });
    if (typeof spendAP === 'function' && !spendAP(idx, 2, 'utility', { observation: true })) {
        mapCancelAction();
        mapActionInfo('⛔ Недостаточно ОД для бинокля.', '#e74c3c');
        renderMapActionPanel();
        return true;
    }
    found.forEach(enemy => {
        enemy.hidden = false;
        enemy.detected = true;
        enemy.binocularsDetectedTurn = (typeof currentTurn !== 'undefined') ? currentTurn : 1;
    });
    appData.map.reconRevealedHexes = Array.isArray(appData.map.reconRevealedHexes) ? appData.map.reconRevealedHexes : [];
    const reconTurn = (typeof currentTurn !== 'undefined' ? Number(currentTurn) : 1) || 1;
    appData.map.reconRevealedHexes = appData.map.reconRevealedHexes.filter(item => item && Number(item.expiresTurn) >= reconTurn && !zoneKeys.includes(String(item.key)));
    zoneKeys.forEach(zk => appData.map.reconRevealedHexes.push({ key: String(zk), expiresTurn: reconTurn + 1 }));
    // ⚡ v13.271: подсветка зоны бинокля тем же cyan-стилем, что и зона наведения.
    appData.map.binocularZone = { keys: zoneKeys.slice(), expiresTurn: reconTurn + 1 };
    appData.map.pendingMapBinoculars = null;
    if (found.length) {
        mapActionInfo(`🔭 ${zoneNote}. Обнаружены: ${found.map(e => e.name).join(', ')}.`, '#2ecc71');
        try { log(`🔭 Бинокль (${zoneNote}): обнаружены вражеские отряды: ${found.map(e => e.name).join(', ')}.`); } catch (e) {}
    } else {
        mapActionInfo(`🔭 ${zoneNote}. Скрытых вражеских отрядов нет.`, '#aaa');
        try { log(`🔭 Бинокль (${zoneNote}): скрытых вражеских отрядов нет.`); } catch (e) {}
    }
    try { saveData(); } catch (e) {}
    try { if (appData.campaign && appData.campaign.online && typeof onlinePushBattles === 'function') onlinePushBattles(true); } catch (e) {}
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
    return true;
}

function mapFireFlare(idx) {
    idx = Number.isInteger(Number(idx)) ? Number(idx) : mapActionSelectedIdx();
    const squad = (appData.squads || [])[idx];
    if (!squad || Number(squad.flares) <= 0) return;
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(squad, 'utility')) return;
    const flareBlock = typeof tacticalFlareBlockReason === 'function' ? tacticalFlareBlockReason(squad) : '';
    if (flareBlock) { mapActionInfo(`⛔ ${flareBlock}.`, '#e74c3c'); return; }
    if (typeof selectSquad === 'function' && currentSquadIndex !== idx) selectSquad(idx);
    if (typeof fireFlare === 'function') fireFlare();
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
}

// Клик по гексу карты, пока ждём цель. true — клик обработан
function mapHexClickDuringAttack(key) {
    const pa = appData.map.pendingMapAttack;
    if (!pa) return false;
    const hex = appData.map.grid[key];
    const ids = (hex && hex.enemySquadIds) ? hex.enemySquadIds.filter(i => mapActionEnemyTargetable((appData.map.enemySquads || [])[i])) : [];
    if (ids.length === 0) {
        if (pa.type === 'suppressiveFire' && hex && typeof suppressiveFire === 'function') {
            const shooterIdx = Number(pa.squadIdx);
            if (Number.isInteger(shooterIdx) && shooterIdx >= 0 && appData.squads[shooterIdx]) {
                if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== shooterIdx && typeof selectSquad === 'function') selectSquad(shooterIdx);
                appData.map.pendingMapAttack = null;
                appData.map.attackTargetEnemyIdx = null;
                suppressiveFire([String(key)]);
                mapActionInfo(`💫 Огонь на подавление по гексу ${key} выполнен.`, '#2ecc71');
                renderMapActionPanel();
                if (typeof redrawMap === 'function') redrawMap();
                return true;
            }
        }
        // ⚡ v13.318 (п.8): миномёт/САУ обстреливают ГЕКС целиком — в т.ч. по
        //    скрытым туманом войны отрядам на нём: клик по такому гексу ведёт
        //    в обычный превью-расчёт огня, а не в отказ «нет целей».
        if (pa.type === 'ordnance' && hex && Array.isArray(hex.enemySquadIds) && typeof mapPreviewTarget === 'function') {
            const rawIds = hex.enemySquadIds.filter(i => {
                const e = (appData.map.enemySquads || [])[i];
                return e && mapActionEnemyAlive(e) > 0 && !mapActionEnemyIsDot(e);
            });
            if (rawIds.length) { mapPreviewTarget(rawIds[0]); return true; }
        }
        // клик по своему отряду — переключаем выбор
        if (hex && hex.squadIds && hex.squadIds.length > 0) {
            mapSelectSquadOnMap(hex.squadIds[0], key);
            return true;
        }
        // ⚡ v13.319 (п.1): называем настоящую причину отказа вместо общей фразы.
        let emptyReason = 'На этом гексе нет обнаруженного противника.';
        {
            const rawEnemies = (hex && Array.isArray(hex.enemySquadIds))
                ? hex.enemySquadIds.map(i => (appData.map.enemySquads || [])[i]).filter(Boolean) : [];
            const aliveHidden = rawEnemies.filter(e => mapActionEnemyAlive(e) > 0 && (e.hidden === true || e.detected !== true));
            const shooterIdx = mapActionSelectedIdx();
            const shooter = shooterIdx >= 0 ? (appData.squads || [])[shooterIdx] : null;
            if (shooter && typeof tacticalSquadIsSuppressed === 'function' && tacticalSquadIsSuppressed(shooter)) {
                emptyReason = `Отряд подавлен и не может вести огонь сейчас (${shooter.name}).`;
            } else if (aliveHidden.length) {
                emptyReason = `На гексе ${key} противник есть, но он скрыт туманом войны (не обнаружен): нужен бинокль/разведка, а миномёт, САУ или подавление могут накрыть сам гекс.`;
            } else if (rawEnemies.length) {
                emptyReason = `На гексе ${key} отряды противника этим действием обстрелять нельзя (выведены из боя или ДОТ).`;
            } else {
                const pos = shooterIdx >= 0 ? getBattleSquadHex(appData.map.grid, shooterIdx, false) : null;
                const [tc, tr] = String(key).split(',').map(Number);
                const chk = pos ? mapActionLosCheck({ col: pos.col, row: pos.row }, { col: tc, row: tr }) : null;
                const txt = chk && !chk.ok ? mapActionLosBlockText(chk.info) : '';
                emptyReason = txt
                    ? `На гексе ${key} обнаруженного противника нет, а линию туда закрывает: ${txt}.`
                    : `На гексе ${key} обнаруженного противника нет. Для огня по площади возьмите «Подавить» или миномёт/САУ.`;
            }
        }
        mapActionInfo(`${emptyReason} Кликните по врагу или нажмите «✖ Отмена».`, '#e74c3c');
        return true;
    }
    if (ids.length === 1) { mapPreviewTarget(ids[0]); return true; }
    if (mapActionIsHexAreaAttackType(pa.type)) {
        const idx = mapActionSelectedIdx();
        const def = mapActionDefById(pa.type);
        const validId = ids.find(i => def && idx >= 0 && mapActionEvalTarget(def, idx, i, pa.extra).ok);
        mapPreviewTarget(validId !== undefined ? validId : ids[0]);
        return true;
    }
    appData.map.pendingTargetHex = key;
    mapActionInfo(`На гексе ${key} несколько отрядов — нажмите кнопку нужного под картой.`);
    renderMapActionPanel();
    return true;
}

function mapActionLastLogLine() {
    try {
        const d = document.getElementById('log');
        if (!d) return '';
        // ⚡ v13.215 (п.8): log() пишет каждую запись отдельным <div> (старый
        //    формат «строки через <br>» давно умер). Прежний split('<br>') ничего
        //    не делил и возвращал ВЕСЬ innerHTML журнала — тот целиком попадал в
        //    «Действие не выполнено: …» и ломал панель действия.
        const last = d.lastElementChild;
        const text = last ? (last.textContent || '') : String(d.textContent || '');
        const line = String(text).replace(/\s+/g, ' ').trim();
        return line ? line.slice(-300) : '';
    } catch (e) { return ''; }
}

// Цель выбрана → подставляем дистанцию/укрытие → выполняем действие вкладки «Бой»
function mapPickTarget(enemyIdx) {
    const pa = appData.map.pendingMapAttack;
    if (!pa) return;
    const idx = mapActionSelectedIdx();
    if (idx < 0) { mapCancelAction(); return; }
    const selectedSquad = appData.squads[idx];
    if (pa.type === 'coordinatedSuppressiveFollowup') {
        const def = mapActionDefById(pa.type);
        const ev = mapActionEvalTarget(def, idx, enemyIdx, pa.extra);
        if (!ev.ok) {
            mapActionInfo(`⛔ Вторая цель «${ev.enemy ? ev.enemy.name : enemyIdx}» недопустима: ${ev.reason}.`, '#e74c3c');
            renderMapActionPanel();
            return;
        }
        const enemy = ev.enemy;
        const supOccupants = mapActionAreaOccupantsAtTarget(enemyIdx).filter(u => !mapActionEnemyIsVehicle(u) && !mapActionEnemyIsDot(u) && mapActionEnemyAlive(u) > 0);
        const supTargets = supOccupants.length ? supOccupants : [enemy];
        // ⚡ v13.308 (п.2): вторая цель получает ТОТ ЖЕ залп, что и первая, —
        //    подавление + урон от попаданий первого обстрела (без новых ОД и
        //    патронов). Раньше ветка только ставила метку подавления и честно
        //    писала hits:0/damage:0 — враг не терял бойцов вообще.
        if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== idx && typeof selectSquad === 'function') selectSquad(idx);
        appData.map.attackTargetEnemyIdx = enemyIdx;
        const followRes = (typeof reportAttackOutcome === 'function')
            ? reportAttackOutcome('suppressiveFire', {
                hits: Number(pa.extra.firstHits) || 0,
                shots: Number(pa.extra.firstShots) || 0,
                suppressive: true, barrage: true, areaFire: supTargets.length > 1 })
            : null;
        appData.map.pendingMapAttack = null;
        appData.map.attackTargetEnemyIdx = null;
        if (followRes) {
            followRes.text = `💫 Скоординированный заградительный огонь — вторая цель (без новых ОД и патронов): ${followRes.text}`;
            appData.map.lastAttackOutcome = followRes;
            try { log(`🎯 ${followRes.text}`); } catch (e) {}
            mapActionInfo(followRes.text, '#2ecc71');
        } else {
            // Страховка на случай недоступности reportAttackOutcome: прежняя метка.
            supTargets.forEach(targetEnemy => {
                if (typeof markTacticalSuppressed === 'function') markTacticalSuppressed(targetEnemy, 'player');
                else {
                    targetEnemy.suppressed = true;
                    targetEnemy.suppressedTurn = (typeof currentTurn !== 'undefined') ? currentTurn : 1;
                    targetEnemy.suppressedBySide = 'player';
                }
                mapActionMarkSuppressOut(targetEnemy.name);
            });
            const targetLabel = supTargets.length > 1
                ? `гекс ${ev.hexKey || ''} (${supTargets.map(u => u.name).join(', ')})`.trim()
                : `«${enemy.name}»`;
            const text = `💫 Скоординированный заградительный огонь: вторая цель ${targetLabel} подавлена без дополнительных затрат ОД и боеприпасов.`;
            appData.map.lastAttackOutcome = { kind: 'coordinatedSuppressiveFire', target: supTargets.length > 1 ? targetLabel : enemy.name, hits: 0, damage: 0, notes: ['вторая цель подавлена'], text };
            try { log(`🎯 ${text}`); } catch (e) {}
            mapActionInfo(text, '#2ecc71');
        }
        try { saveData(); } catch (e) {}
        renderMapActionPanel();
        if (typeof redrawMap === 'function') redrawMap();
        return;
    }
    const action = pa.type === 'melee' ? 'melee' : 'attack';
    if (typeof tacticalActionAllowed === 'function' && !tacticalActionAllowed(selectedSquad, action)) {
        appData.map.pendingMapAttack = null;
        renderMapActionPanel();
        return;
    }
    const def = mapActionDefById(pa.type) || { targets: 'any' };
    const ev = mapActionEvalTarget(def, idx, enemyIdx, pa.extra);
    if (!ev.ok) {
        mapActionInfo(`⛔ Цель «${ev.enemy ? ev.enemy.name : enemyIdx}» недопустима: ${ev.reason}.`, '#e74c3c');
        renderMapActionPanel();
        return;
    }
    if (typeof currentSquadIndex !== 'undefined' && currentSquadIndex !== idx && typeof selectSquad === 'function') selectSquad(idx);
    // дистанция — как в модалке выбора цели (R34#3). ⚡ v13.281: поле «Укрытие»
    // удалено — порог попадания атака сама считает из местности цели
    // (tacticalAutoCoverThreshold); coverVal ниже нужен только для журнала.
    const coverVal = Math.min(10, 6 + ((ev.cover && ev.cover.mod) || 0));
    // ⚡ v13.281 (п.5а): дистанция — в объекте состояния атаки, не в DOM-поля.
    tacticalAttackState.distance = Math.max(1, ev.dist);
    appData.map.attackTargetEnemyIdx = enemyIdx;
    appData.map.lastAttackOutcome = null;
    const enemy = ev.enemy;
    try { log(`🎯 [карта] ${appData.squads[idx].name} → «${enemy.name}»: ${def.label || pa.type}, дистанция ${ev.dist}, сложность ${coverVal}` + ((ev.cover && ev.cover.mod) ? ` (укрытие: ${ev.cover.label})` : '')); } catch (e) {}
    let err = null;
    try {
        mapRunAttack(pa.type, pa.extra);
    } catch (e) {
        err = e;
        try { log('❌ Ошибка действия: ' + e.message); } catch (e2) {}
        console.warn('mapRunAttack:', e);
    }
    const firstOutcome = appData.map.lastAttackOutcome;
    const coordinatedFollowup = pa.type === 'suppressiveFire' &&
        mapActionCanUseCoordinatedBarrage(selectedSquad) && firstOutcome && firstOutcome.kind === 'suppressiveFire' &&
        (firstOutcome.notes || []).some(note => /цель подавлена/.test(String(note)));
    appData.map.pendingMapAttack = null;
    appData.map.attackTargetEnemyIdx = null;
    if (!appData.map.lastAttackOutcome) {
        const whyRaw = err ? err.message : (mapActionLastLogLine() || 'см. лог во вкладке «Отряды»');
        // ⚡ v13.215 (п.8): подстраховка — в панель действия попадает только текст
        const why = String(whyRaw).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() || 'см. лог во вкладке «Отряды»';
        appData.map.lastAttackOutcome = { text: `⚠️ Действие «${def.label || pa.type}» не выполнено: ${why}` };
        mapActionInfo(appData.map.lastAttackOutcome.text, '#e74c3c');
    }
    try { saveData(); } catch (e) {}
    // после действия отряд остаётся выбранным (можно двигаться / стрелять ещё)
    const pos = getBattleSquadHex(appData.map.grid, idx, false);
    if (pos && typeof recalcReachable === 'function') { try { recalcReachable(appData.squads[idx], pos.key); } catch (e) {} }
    if (coordinatedFollowup) {
        const secondTargets = (appData.map.enemySquads || []).map((enemy, targetIdx) => {
            if (targetIdx === Number(enemyIdx) || mapActionEnemyIsDot(enemy)) return null;
            const targetPos = getBattleSquadHex(appData.map.grid, targetIdx, true);
            const firstPos = getBattleSquadHex(appData.map.grid, enemyIdx, true);
            if (!targetPos || !firstPos || mapActionHexDistance(targetPos, firstPos) > 1) return null;
            const suppressDef = mapActionDefById('suppressiveFire');
            const candidate = mapActionEvalTarget(suppressDef, idx, targetIdx);
            return candidate.ok ? candidate : null;
        }).filter(Boolean);
        if (secondTargets.length) {
            // ⚡ v13.308 (п.2): второй цели достаётся тот же залп — сохраняем
            //    попадания/выстрелы первой цели для исхода второй.
            appData.map.pendingMapAttack = { type: 'coordinatedSuppressiveFollowup',
                extra: { firstTargetIdx: Number(enemyIdx), firstHits: Number(firstOutcome.hits) || 0, firstShots: Number(firstOutcome.shots) || Number(firstOutcome.hits) || 0 }, squadIdx: idx };
            mapActionInfo('💫 Выберите вторую цель на том же или смежном гексе с первой. Дополнительные ОД и патроны не расходуются.');
            renderMapActionPanel();
            if (typeof redrawMap === 'function') redrawMap();
            return;
        }
    }
    renderMapActionPanel();
    if (typeof redrawMap === 'function') redrawMap();
}

// «Орудия» по бронецели — это выстрел по броне (пробитие, локации), а не осколочный
// огонь по экипажу. ⚡ v13.231: правило действует и для ПТО/ДОТа, не только для машин:
// прогоны ИИ против ИИ показали, что расчёт ПТО «ранил экипаж» танка 1d6 мимо брони.
function mapResolvedAttackType(type, squad, target, extra) {
    if (type !== 'ordnance' || !squad || !target || !(target.armor || target.isVehicle)) return type;
    const lib = getFactionCrewWeapons(squad.faction) || [];
    const key = squad.armor ? (extra && extra.vehicleWeaponKey || appData.map.selectedVehicleFireWeaponKey) : null;
    const gun = (squad.crewInstances || []).some(ci => ci && (squad.armor || ci.active !== false) && (!key || ci.uniqueKey === key) &&
        lib.some(w => w.name === ci.weaponName && ['at_gun','tank_gun'].includes(w.type)));
    return gun ? 'vehicle' : type;
}
// ⚡ v13.240: стрелявший отряд выдаёт себя сразу — вспышки и звук выстрелов. Противник
//    игрока становится видимым даже в тумане войны: его гекс открыт до конца следующей
//    фазы игрока (reconRevealedHexes). Отряд игрока сразу отмечается обнаруженным для ИИ.
function mapActionShotFingerprint(squad) {
    if (!squad) return '';
    return [JSON.stringify(squad.actionsThisTurn || {}), squad.ammoSmall, squad.ammoOrdnance, squad.grenades,
        squad.firedThisTurn ? 1 : 0].join('|');
}
function tacticalRevealShooterByFire(shooter) {
    const map = typeof appData !== 'undefined' && appData && appData.map;
    if (!map || !map.grid || !shooter) return false;
    if (typeof tacticalSquadIsAboardCarrier === 'function' && tacticalSquadIsAboardCarrier(shooter)) return false;
    const enemySide = (map.enemySquads || []).includes(shooter);
    const list = enemySide ? map.enemySquads : (appData.squads || []);
    const pos = getBattleSquadHex(map.grid, list.indexOf(shooter), enemySide);
    if (!pos) return false;
    // ⚡ v13.241: выстрел всегда снимает маскировку — у обеих сторон и любым оружием.
    if (shooter.camouflaged && typeof tacticalBreakCamouflage === 'function') { try { tacticalBreakCamouflage(shooter, 'стрельба'); } catch (e) {} }
    const wasHidden = !shooter.detected || !!shooter.hidden;
    shooter.detected = true;
    shooter.hidden = false;
    shooter.noiseMarker = false;
    shooter.detectedTurn = typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1;
    if (typeof tacticalClearArmoredNoise === 'function') { try { tacticalClearArmoredNoise(shooter); } catch (e) {} }
    if (!enemySide) return wasHidden;
    const turn = typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1;
    const key = String(pos.key);
    const alreadyVisible = typeof window !== 'undefined' && typeof window.tacticalEnemyHexVisibleNow === 'function' && window.tacticalEnemyHexVisibleNow(key);
    map.reconRevealedHexes = (Array.isArray(map.reconRevealedHexes) ? map.reconRevealedHexes : [])
        .filter(item => item && Number(item.expiresTurn) >= turn && !(String(item.key) === key && item.byFire));
    map.reconRevealedHexes.push({ key, expiresTurn: turn + 1, byFire: true });
    if (!alreadyVisible || wasHidden) {
        try { if (typeof mapShowFieldNotice === 'function') mapShowFieldNotice(`Обнаружен огнём: ${shooter.name || 'отряд противника'}`, 'warn'); } catch (e) {}
        try { log(`💥 Вспышки выстрелов выдали «${shooter.name || 'отряд противника'}» (гекс ${key}) — виден до конца вашей следующей фазы.`); } catch (e) {}
    }
    return true;
}
function mapRunAttack(type, extra) {
    // ⚡ v13.301 (п.4): любая атака с карты — стрельба/бросок/рукопашная с броском:
    //    её результат отменять нельзя (снимок отмены помечается blockUndo).
    try { if (typeof window !== 'undefined') window.__tacticalUndoBlockArmed = true; } catch (e) {}
    const shooter = typeof currentSquad !== 'undefined' ? currentSquad : null;
    const before = mapActionShotFingerprint(shooter);
    try { return mapRunAttackResolve(type, extra); }
    finally {
        if (shooter && mapActionShotFingerprint(shooter) !== before) {
            if (type !== 'melee') {
                try { tacticalRevealShooterByFire(shooter); } catch (e) { console.warn('fire reveal:', e && e.message); }
            } else if (shooter.camouflaged && typeof tacticalBreakCamouflage === 'function') {
                try { tacticalBreakCamouflage(shooter, 'атака'); } catch (e) {}
            }
        }
    }
}
function mapRunAttackResolve(type, extra) {
    if (currentSquad && currentSquad.armor && extra && extra.vehicleWeaponKey) appData.map.selectedVehicleFireWeaponKey = extra.vehicleWeaponKey;
    // ⚡ v13.271: главный калибр (at_gun/tank_gun) и спаренный пулемёт (coax) стреляют
    //    ТОЛЬКО по зоне наведения — проверка в точке выстрела, когда цель уже выбрана.
    if (currentSquad && currentSquad.armor && typeof tacticalWeaponNeedsAimZone === 'function' && typeof tacticalVehicleAimZoneCovers === 'function') {
        const __rk = (extra && extra.vehicleWeaponKey) || appData.map.selectedVehicleFireWeaponKey;
        const __rc = (currentSquad.crewInstances || []).find(ci => ci && ci.uniqueKey === __rk);
        const __rw = __rc ? (getFactionCrewWeapons(currentSquad.faction) || []).find(w => w.name === __rc.weaponName) : null;
        if (__rw) {
            const __rspec = typeof vehicleWeaponSectorSpec === 'function' ? vehicleWeaponSectorSpec(currentSquad, __rc.weaponName, __rw.type, __rc) : null;
            if (tacticalWeaponNeedsAimZone(__rw.type, __rspec)) {
                const __rIdx = appData.map.attackTargetEnemyIdx;
                const __rEnemySide = typeof mapActionSideOfSquad === 'function' && mapActionSideOfSquad(currentSquad) === 'enemy';
                const __rPos = Number.isInteger(__rIdx) ? getBattleSquadHex(appData.map.grid, __rIdx, !__rEnemySide) : null;
                if (!__rPos || !tacticalVehicleAimZoneCovers(currentSquad, __rPos.key)) {
                    log('⛔ Орудие/спаренный пулемёт: цель вне зоны наведения — используйте «Остановка/наведение» (3 ОД).');
                    const __rMi = document.getElementById('mapInfo');
                    if (__rMi) { __rMi.textContent = '⛔ Цель вне зоны наведения — наведите орудие («Остановка/наведение»).'; __rMi.style.color = '#e74c3c'; }
                    return false;
                }
            }
        }
    }
    const side = mapActionSideOfSquad(currentSquad);
    const targets = side === 'enemy' ? appData.squads : appData.map.enemySquads;
    type = mapResolvedAttackType(type,currentSquad,targets[appData.map.attackTargetEnemyIdx],extra);
    switch (type) {
        case 'thermite': {
            const target = thermiteEligibleTargets(currentSquad).find(item => item.index === appData.map.attackTargetEnemyIdx);
            if (!target) return false;
            const part = target.kind === 'dot' ? target.parts.find(p => !p.disabled && p.kind === 'embrasure') || target.parts.find(p => !p.disabled) : {kind:'vehicle'};
            return thermiteCommitChoice(target.index,part.kind,part.embrasureIndex);
        }
        case 'flamethrower': {
            const enemySide = mapActionSideOfSquad(currentSquad) === 'enemy';
            const pos = getBattleSquadHex(appData.map.grid,appData.map.attackTargetEnemyIdx,!enemySide);
            if (!pos) return false;
            appData.map.pendingFlamethrower = {squadIdx:currentSquadIndex,side:enemySide?'enemy':'player'};
            return flamethrowerStrikeAtHex(pos.key);
        }
        case 'panzerblinde': return tacticalPanzerblindeAttack();
        case 'smallArms': return attackSmallArms();
        case 'ordnance':
            // ⚡ v13.271: снаряды кончились — расчёт стреляет из личного оружия.
            if (typeof mapActionOrdnanceSmallFallback === 'function' && mapActionOrdnanceSmallFallback(currentSquad)) {
                log('🧨 Снаряды кончились — расчёт открывает огонь из личного оружия.');
                return attackSmallArms();
            }
            return attackOrdnance();
        case 'vehicle': return attackVehicle(extra);
        case 'sniper': return sniperShot();
        case 'sniperDriver': return sniperDriverShot();
        case 'molotovCrew': return attackMolotovCrew();
        case 'molotovThrow': return throwMolotovAtVehicle();
        case 'ampulomet': {
            if (typeof attackAmpulometAtVehicle === 'function') return attackAmpulometAtVehicle();
            // ⚡ v13.303 (п.4): расчёт ампуломёта вложен в executeAttack (index.html)
            //    и из этого файла недоступен — ведём его тем же путём, что и
            //    кнопку боя, с уже выбранной целью карты.
            const ampSel = document.getElementById('modalTargetSelect');
            if (ampSel && appData.map && Number.isInteger(appData.map.attackTargetEnemyIdx)) {
                const ampIdx = appData.map.attackTargetEnemyIdx;
                // executeAttack перечитывает цель из селекта (индекс может молча
                // потеряться, если опции устарели) — гарантируем наличие опции.
                if (![...ampSel.options].some(o => o.value === String(ampIdx))) {
                    const o = document.createElement('option');
                    o.value = String(ampIdx);
                    const ampTgt = (appData.map.enemySquads || [])[ampIdx];
                    o.textContent = ampTgt ? String(ampTgt.name || ampIdx) : String(ampIdx);
                    ampSel.appendChild(o);
                }
                ampSel.value = String(ampIdx);
            }
            pendingAttack = 'ampulomet';
            return executeAttack();
        }
        case 'atGrenade': return useATGrenade();
        case 'suppressiveFire': return suppressiveFire();
        case 'grenades': return throwGrenades();
        case 'phosphorusGrenades': return throwPhosphorusGrenades();
        case 'molotovBottles': return throwMolotovBottles();
        case 'satchel': return satchelCharge(extra);
        case 'melee': return meleeAttack();
        case 'dotmg': return fireDOTMG(extra);
        default: throw new Error('неизвестное действие ' + type);
    }
}

// ───────────────────── ПРИМЕНЕНИЕ РЕЗУЛЬТАТА К ЦЕЛИ ─────────────────────

function mapActionTacticalSide(squad) {
    return mapActionSideOfSquad(squad) || 'enemy';
}

// Урон «по единице» случайным живым бойцам отряда противника
function applyDamagePointsToEnemy(enemy, points, res, options) {
    options = options || {};
    let applied = 0;
    const side = mapActionTacticalSide(enemy);
    // ⚡ v13.216 (п.12): расчёт ДОТа не получает урон от стрелкового оружия и
    //    артиллерии — бетон укрывает расчёт. Потери расчёту наносят только
    //    действия после подрыва двери (рукопашная, гранаты, связка) — для них
    //    вызывающий код передаёт options.dotCrewVulnerable.
    const dotCrewShielded = (typeof mapActionEnemyIsDot === 'function') &&
        mapActionEnemyIsDot(enemy) && !enemy.dotDoorDestroyed && !options.dotCrewVulnerable;
    if (dotCrewShielded) {
        if (!options.silent) { try { log(`🏰 «${enemy.name}»: расчёт укрыт за бетоном — огонь не наносит потерь расчёту.`); } catch (e) {} }
        return 0;
    }
    for (let i = 0; i < points; i++) {
        const alive = (enemy.fighters || []).filter(f => f && f.hp > 0);
        if (alive.length === 0) break;
        // Sniper damage can be pinned to one random fighter; if that fighter
        // drops, the remaining points of this shot must not spill to the squad.
        const f = options.targetFighter
            ? (alive.includes(options.targetFighter) ? options.targetFighter : null)
            : alive[Math.floor(Math.random() * alive.length)];
        if (!f) break;
        f.hp = Math.max(0, (f.hp || 0) - 1);
        applied++;
        // ⚡ v13.132 (п.7): фосфорные гранаты — горение у бойцов, получивших урон:
        //    ещё 1 ед. урона ровно в следующем ходу (однократно).
        if (f.hp > 0 && options.phosphorusBurn) {
            const battle = typeof getTacticalBattleRecord === 'function' ? getTacticalBattleRecord() : null;
            const delegatedOnline = battle && typeof onlineRecordPhosphorusBurn === 'function' &&
                onlineRecordPhosphorusBurn(battle, enemy, f);
            if (!delegatedOnline) f.phosphorusBurn = { dueTurn: ((typeof currentTurn !== 'undefined' && currentTurn) || 1) + 1 };
        }
        if (f.hp === 0) {
            res.killed.push(f.name || 'боец');
            if (typeof tacticalApplyFighterMoraleLoss === 'function') {
                tacticalApplyFighterMoraleLoss(enemy, f, side);
            } else {
                const loss = f.isCommander ? 2 : 1;
                if (typeof tacticalChangeMorale === 'function') tacticalChangeMorale(enemy, -loss);
                else {
                    const scale = Math.max(1, Number(enemy.tacticalMoraleLegacyScale) || Number(enemy.tacticalMoraleMax) || Number(enemy.baseMorale) || 1);
                    const m = (enemy.currentMorale !== undefined && enemy.currentMorale !== null) ? enemy.currentMorale : (enemy.baseMorale || 5);
                    enemy.currentMorale = Math.max(0, m - loss * 100 / scale);
                }
            }
            if (!options.silent) { try { log(`   ☠️ «${enemy.name}»: ${f.name || 'боец'} погиб`); } catch (e) {} }
        } else {
            if (!options.silent && res.wounded.indexOf(f.name || 'боец') < 0) res.wounded.push(f.name || 'боец');
            if (!options.silent) { try { log(`   🔻 «${enemy.name}»: ${f.name || 'боец'} ранен (${f.hp}/${f.maxHp || f.hp})`); } catch (e) {} }
        }
    }
    if (typeof tacticalResolvePtoCrewLosses === 'function') {
        try { tacticalResolvePtoCrewLosses(enemy); } catch (e) {}
    }
    // ⚡ v13.215 (п.11): расчёт взаимозаменяем — при гибели наводчика через ЛЮБОЙ
    //    путь урона заряжающий (или другой живой номер) принимает орудие/миномёт/
    //    бутылкомет/ампуломёт на себя (иначе замена срабатывала не на всех путях).
    if (typeof syncTacticalCrewSuccession === 'function' && enemy && enemy.crewInstances) {
        try { syncTacticalCrewSuccession(enemy); } catch (e) {}
    }
    res.damage += applied;
    if (mapActionEnemyAlive(enemy) === 0 && (enemy.fighters || []).length > 0) {
        enemy.isDestroyed = true;
        enemy.status = 'destroyed';
        if (typeof tacticalResolveLastBreath === 'function') tacticalResolveLastBreath(enemy);
        try {
            if (typeof tacticalApplyHeadquartersLossMoralePenalty === 'function') tacticalApplyHeadquartersLossMoralePenalty(enemy, side);
        } catch (e) {}
        res.notes.push(side === 'enemy' ? '💀 отряд противника уничтожен' : '💀 отряд игрока уничтожен');
        try { log(`💀 Отряд ${side === 'enemy' ? 'противника' : 'игрока'} «${enemy.name}» уничтожен!`); } catch (e) {}
    }
    return applied;
}

function mapActionAreaOccupantsAtTarget(targetIndex) {
    if (typeof tacticalAreaOccupantsAtTarget === 'function') {
        const list = tacticalAreaOccupantsAtTarget(typeof currentSquad !== 'undefined' ? currentSquad : null, targetIndex);
        if (Array.isArray(list) && list.length) return list;
    }
    if (!appData || !appData.map || !appData.map.grid || !Number.isInteger(targetIndex) || targetIndex < 0) return [];
    const enemies = appData.map.enemySquads || [];
    const targetPos = (typeof getBattleSquadHex === 'function') ? getBattleSquadHex(appData.map.grid, targetIndex, true) : null;
    if (!targetPos) return enemies[targetIndex] ? [enemies[targetIndex]] : [];
    return enemies.filter((sq, i) => {
        if (!sq || sq.isDestroyed || sq.isRetreated || sq.isSurrendered) return false;
        const pos = getBattleSquadHex(appData.map.grid, i, true);
        return pos && pos.key === targetPos.key;
    });
}

function mapActionApplyAreaDamage(targetIndex, damage, res, options) {
    options = options || {};
    const allOccupants = mapActionAreaOccupantsAtTarget(targetIndex)
        // ⚡ v13.243: осколочные снаряды орудий/миномётов ДОТ не берут — урон делится между остальными.
        .filter(u => !(options.ordnance && mapOrdnanceSkipsDot(u)));
    let occupants = options.mortar
        ? allOccupants.filter(u => !mapActionEnemyIsVehicle(u)) : allOccupants;
    if (options.infantryOnly) occupants = occupants.filter(mapActionInfantryAreaTargetEligible);
    const living = occupants.filter(u => mapActionEnemyAlive(u) > 0);
    if (!living.length) return false;
    const totalPoints = Math.max(0, Math.floor(Number(damage) || 0));
    // ⚡ v13.302: учёт фактически полученного урона по каждому отряду гекса —
    //    итог показывает разбивку по отрядам, а не только общий результат.
    const perSquad = new Map(occupants.map(u => [u, { name: u.name, damage: 0, killed: 0, wounded: new Set(), concealed: u.hidden === true }]));
    let rrIndex = 0;
    for (let point = 0; point < totalPoints && living.length; point++) {
        const victimIndex = rrIndex % living.length;
        const victim = living[victimIndex];
        const concealed = victim.hidden === true;
        const one = { damage: 0, killed: [], wounded: [], notes: [] };
        applyDamagePointsToEnemy(victim, 1, one, { silent: concealed, phosphorusBurn: options && options.phosphorusBurn });
        if (!concealed) {
            res.damage += one.damage;
            res.killed.push(...one.killed);
            res.wounded.push(...one.wounded);
            res.notes.push(...one.notes);
            const entry = perSquad.get(victim);
            if (entry) {
                entry.damage += one.damage;
                entry.killed += one.killed.length;
                one.wounded.forEach(n => entry.wounded.add(n));
            }
        }
        if (mapActionEnemyAlive(victim) <= 0) {
            living.splice(victimIndex, 1);
            if (living.length) rrIndex = victimIndex % living.length;
        } else {
            rrIndex = (victimIndex + 1) % living.length;
        }
    }
    res.areaFire = true;
    const targetPos = (appData && appData.map && appData.map.grid && typeof getBattleSquadHex === 'function')
        ? getBattleSquadHex(appData.map.grid, targetIndex, true) : null;
    const hexKey = (typeof tacticalSelectedTargetHexKey === 'function' ? tacticalSelectedTargetHexKey(typeof currentSquad !== 'undefined' ? currentSquad : null) : null) || (targetPos && targetPos.key) || '';
    res.target = `гекс ${hexKey} (${occupants.map(u => u.name).join(', ')})`.trim();
    res.affectedSquads = occupants;
    // ⚡ v13.302: результат по каждому отряду гекса (урон/погибло/ранено/осталось).
    res.areaSquadResults = occupants.map(u => {
        const entry = perSquad.get(u) || { name: u.name, damage: 0, killed: 0, wounded: new Set(), concealed: u.hidden === true };
        const aliveAfter = mapActionEnemyAlive(u);
        return { name: entry.name, damage: entry.damage, killed: entry.killed, wounded: entry.wounded.size,
            concealed: entry.concealed, alive: aliveAfter, total: (u.fighters || []).length,
            destroyed: entry.damage > 0 && aliveAfter <= 0 && (u.fighters || []).length > 0 };
    });
    res.notes.push('🎯 площадной огонь: попадания распределялись по гексу');
    return true;
}

// Пробитие техники: локация d6 (1..6) и пробитие в мм → модули/экипаж (processVehicleHit)
function applyVehicleHitToEnemy(enemy, loc, penMM, res, shooterName, aim) {
    const li = Math.max(1, Math.min(6, parseInt(loc, 10) || 1)) - 1;
    const key = MAP_ACTION_LOC_KEYS[li];
    if (!mapActionEnemyIsVehicle(enemy)) {
        // ⚡ v13.243: орудийный снаряд ДОТ и его расчёт не берёт (связку/термит считают отдельно).
        if (mapOrdnanceSkipsDot(enemy) && (!res || !res.kind || res.kind === 'vehicle')) return;
        // по пехоте пробитие смысла не имеет — 1 урон за попадание корпусной болванкой
        if (key !== 'ricochet') applyDamagePointsToEnemy(enemy, 1, res);
        return;
    }
    const a = enemy.armor || {};
    // ⚡ v13.099 (п.30): броня зависит от борта, которым машина повёрнута к стрелку
    //    (лоб/борт/корма); башня — всегда значение «Башня».
    const aspectInfo = (typeof vehicleAspectArmorVsShooter === 'function')
        ? vehicleAspectArmorVsShooter(enemy, (typeof currentSquad !== 'undefined') ? currentSquad : null)
        : null;
    let armorValue;
    switch (key) {
        case 'hull': armorValue = aspectInfo ? aspectInfo.value : (a.front || 20); break;
        case 'suspension': armorValue = 5; break;
        case 'turret': armorValue = (a.turret !== null && a.turret !== undefined) ? a.turret : (a.front || 20); break;
        case 'engine': case 'ammo': armorValue = aspectInfo ? aspectInfo.value : (a.side || a.rear || 15); break;
        default: armorValue = aspectInfo ? aspectInfo.value : (a.front || 20);
    }
    // Заметка о борте — только для локаций, где броня берётся по курсу
    // (башня всегда «Башня», гусеницы всегда 5 мм).
    if (aspectInfo && (key === 'hull' || key === 'engine' || key === 'ammo')) {
        res.notes.push(`машина повёрнута к стрелку: ${(typeof vehicleAspectLabel === 'function' ? vehicleAspectLabel(aspectInfo.aspect) : aspectInfo.aspect)} ${aspectInfo.value} мм`);
    }
    const crewHpBefore = new Map((enemy.fighters || []).map(f => [f, Number(f && f.hp) || 0]));
    let r;
    if (typeof processVehicleHit === 'function') {
        r = processVehicleHit(enemy, key, penMM, armorValue, shooterName || '', aim ? { aim: aim } : undefined);
    } else {
        r = { result: (penMM > armorValue) ? 'penetrated' : 'no_penetration', message: (penMM > armorValue) ? 'пробитие' : 'броня выдержала' };
        if (penMM > armorValue && (key === 'engine' || key === 'ammo')) enemy.isDestroyed = true;
    }
    res.vehicleResults.push(`${MAP_ACTION_LOC_NAMES[li]} (${penMM} мм против ${armorValue} мм): ${r.message || r.result}`);
    try { log(`   🛡️ «${enemy.name}»: ${r.message || r.result}`); } catch (e) {}
    if (r.result === 'crew_killed') res.killed.push('член экипажа');
    if (enemy.isDestroyed) {
        // Машина уничтожена — экипаж выбывает, а каждый погибший боец учитывает мораль.
        (enemy.fighters || []).forEach(f => { if (f && f.hp > 0) { f.hp = 0; res.killed.push(f.name || 'экипаж'); } });
        res.notes.push('💀 техника уничтожена');
    }
    if (typeof tacticalApplyFighterMoraleLoss === 'function') {
        const side = mapActionTacticalSide(enemy);
        (enemy.fighters || []).forEach(f => {
            if (f && (crewHpBefore.get(f) || 0) > 0 && Number(f.hp) <= 0) tacticalApplyFighterMoraleLoss(enemy, f, side);
        });
    }
}

// Вызывается из функций атаки вкладки «Отряды» (после подсчёта результата).
// Без выбранной цели (attackTargetEnemyIdx) — ничего не делает (старый порядок).
// ⚡ v13.232: осколочный выстрел (орудие, миномёт, танковая пушка) по расчёту ПТО:
//    каждое попадание с шансом 1 из 10 (d10 = 10) выводит из строя само орудие,
//    даже если расчёт уцелел. ДОТ (бронированная амбразура) и техника не затрагиваются.
const MAP_HE_GUN_KNOCKOUT_ROLL = 10;
function mapActionHeGunKnockout(enemy, hits, res, shooterSide) {
    if (!enemy || !(hits > 0) || mapActionEnemyIsVehicle(enemy) || mapActionEnemyIsDot(enemy)) return null;
    const weapons = typeof getFactionCrewWeapons === 'function' ? (getFactionCrewWeapons(enemy.faction) || []) : [];
    const fighters = enemy.fighters || [];
    const index = (enemy.crewInstances || []).findIndex(ci => {
        if (!ci || ci.active === false || ci.status === 'destroyed' || ci.deployed === false) return false;
        const weapon = weapons.find(w => w && w.name === ci.weaponName);
        return !!(weapon && weapon.type === 'at_gun' &&
            (ci.fighterIndices || []).some(i => fighters[i] && Number(fighters[i].hp) > 0));
    });
    if (index < 0) return null;
    const rolls = [];
    for (let h = 0; h < hits; h++) {
        const roll = typeof rollD10 === 'function' ? rollD10() : 1 + Math.floor(Math.random() * 10);
        rolls.push(roll);
        if (roll < MAP_HE_GUN_KNOCKOUT_ROLL) continue;
        const ci = enemy.crewInstances[index];
        ci.active = false;
        ci.status = 'destroyed';
        ci.destroyedByHe = true;
        const note = `💥 орудие «${ci.weaponName}» выведено из строя осколочным снарядом (d10=${roll})`;
        if (res && Array.isArray(res.notes)) res.notes.push(note);
        try { log(`💥 «${enemy.name}»: ${note.replace('💥 ', '')}.`); } catch (e) {}
        // Онлайн: орудие соперника выбито у нас — сообщаем владельцу отряда.
        if (shooterSide === 'player') {
            const battle = typeof getTacticalBattleRecord === 'function' ? getTacticalBattleRecord() : null;
            if (battle) {
                battle.onlineCrewOut = battle.onlineCrewOut || {};
                const list = battle.onlineCrewOut[enemy.name] || (battle.onlineCrewOut[enemy.name] = []);
                if (!list.some(x => x && x.i === index)) list.push({ i: index, w: ci.weaponName });
            }
        }
        return { index, roll, rolls };
    }
    try { log(`🎲 Осколочные по орудию «${enemy.crewInstances[index].weaponName}»: d10=${rolls.join(', ')} — орудие цело (нужно ${MAP_HE_GUN_KNOCKOUT_ROLL}).`); } catch (e) {}
    return { index: -1, rolls };
}
// ⚡ v13.233: попадания по машине с открытой рубкой могут задеть экипаж и десант.
function mapActionOpenTopStrike(enemy, source, hits, res) {
    if (!(hits > 0) || !(enemy && (enemy.armor || enemy.isVehicle))) return null;
    if (typeof armorIsOpenTop === 'function' && armorIsOpenTop(enemy) && typeof armorOpenTopCabinStrike === 'function') {
        return armorOpenTopCabinStrike(enemy, source, hits, res);
    }
    if (res && Array.isArray(res.notes)) res.notes.push('закрытая машина — экипаж не задет');
    return null;
}
function mapShowFieldNotice(text, tone) {
    if (typeof document === 'undefined' || !document.body || !text) return;
    let root = document.getElementById('tacticalFieldNotices');
    if (!root) {
        root = document.createElement('div'); root.id = 'tacticalFieldNotices'; root.setAttribute('aria-live', 'polite');
        root.style.cssText = 'position:fixed;z-index:10005;right:10px;top:calc(env(safe-area-inset-top,0px) + 82px);width:min(300px,72vw);display:flex;flex-direction:column;gap:6px;pointer-events:none';
        document.body.appendChild(root);
    }
    // Lightweight VM/test DOM stubs may expose createElement/appendChild without
    // an actual child collection; skip presentation there instead of throwing.
    if (!root.children || typeof root.children.length !== 'number') return;
    const item = document.createElement('div');
    item.textContent = text;
    item.style.cssText = `padding:7px 10px;border-left:3px solid ${tone === 'loss' ? '#e85d50' : '#e3b84d'};border-radius:4px;background:rgba(18,22,25,.9);color:#fff;font:600 12px/1.35 system-ui,sans-serif;box-shadow:0 3px 12px #0007;opacity:0;transform:translateX(8px);transition:opacity .16s,transform .16s`;
    root.appendChild(item);
    const reveal = () => { item.style.opacity = '1'; item.style.transform = 'translateX(0)'; };
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(reveal); else reveal();
    while (root.children.length > 3) root.firstElementChild.remove();
    setTimeout(() => { item.style.opacity = '0'; item.style.transform = 'translateX(8px)'; setTimeout(() => item.remove(), 220); }, 2600);
}

function reportAttackOutcome(kind, data) {
    data = data || {};
    if (!appData || !appData.map) return null;
    const idx = appData.map.attackTargetEnemyIdx;
    if (!Number.isInteger(idx) || idx < 0) return null;
    const shooter = (typeof currentSquad !== 'undefined' && currentSquad) ? currentSquad : null;
    const shooterSide = shooter ? mapActionTacticalSide(shooter) : 'player';
    const targetSide = shooterSide === 'enemy' ? 'player' : 'enemy';
    const targets = targetSide === 'player' ? (appData.squads || []) : (appData.map.enemySquads || []);
    const enemy = targets[idx];
    if (!enemy) return null;
    try {
        if (shooter && typeof window !== 'undefined' && typeof window.recordTacticalShotLine === 'function') {
            window.recordTacticalShotLine(shooter, enemy, currentSquadIndex, idx, shooterSide);
        }
    } catch (e) {}
    // ⚡ v13.267 (фаза4): боевые эффекты на канве — вспышка выстрела у стрелка,
    //    всплыш попадания у цели и всплывающий результат (урон/убийства/попадания).
    try {
        if (typeof spawnTacticalCombatFx === 'function' && shooter && enemy &&
            !((data && data.visualKind === 'molotovCrew') && !(Number(data.hits) > 0))) {
            const d = data || {};
            const visualKind = d.visualKind || kind;
            const dmg = Math.round(Number(d.damage ?? d.dmg ?? 0));
            const kills = Math.round(Number(d.kills ?? d.killed ?? 0));
            const hits = Math.round(Number(d.hits ?? d.vehicleHits ?? 0));
            let label = '';
            if (dmg > 0) label = '-' + dmg;           // урон
            else if (kills > 0) label = 'x' + kills;  // убито
            else if (hits > 0) label = '-' + hits;    // ⚡ v13.271: всегда «−» — цифра над целью это урон, а не лечение
            spawnTacticalCombatFx(shooter, enemy, {
                kind: String(visualKind || ''),
                side: shooterSide === 'enemy' ? 'enemy' : 'player',
                label: label,
                tone: label ? 'hit' : 'miss',
                burst: Number(d.shots) > 1 ? Math.min(8, Number(d.shots)) : 1,
                vehicleImpact: Array.isArray(d.vehicleHits) ? d.vehicleHits.map(h => h && (h.loc || h.location || h.result) || '').join('|') : '',
                phosphorus: d.phosphorusBurn === true && hits > 0 // фосфор зажигает гекс при попадании
            });
        }
    } catch (e) {}
    // Общая проверка дыма для обоих направлений огня.
    let smokeBlocked = false;
    const shooterPos = shooter && typeof getBattleSquadHex === 'function'
        ? getBattleSquadHex(appData.map.grid, currentSquadIndex, shooterSide === 'enemy') : null;
    const targetPos = typeof getBattleSquadHex === 'function'
        ? getBattleSquadHex(appData.map.grid, idx, targetSide === 'enemy') : null;
    if (kind !== 'melee' && shooterPos && targetPos && typeof tacticalSmokeBlocksSight === 'function' &&
        tacticalSmokeBlocksSight(shooterPos.key, targetPos.key, appData.map)) {
        smokeBlocked = true;
        const blockedShots = Number(data.shots || 0) || Number(data.hits || 0);
        const partial = blockedShots > 0 ? Math.max(1, Math.floor(blockedShots / 2)) : 0;
        if (partial > 0) {
            try { log(`🌫️ Дымовая завеса: цель не видна — в завесу выпущено ${blockedShots} выстр., попаданий вслепую ${partial}.`); } catch (e) {}
            if (Array.isArray(data.vehicleHits)) data.vehicleHits = data.vehicleHits.slice(0, partial);
            data.hits = partial;
            data.heavyHits = 0; // вслепую — без усиленных попаданий
        } else {
            try { log('⛔ Дымовая завеса блокирует обнаружение и обстрел цели.'); } catch (e) {}
            return { blocked: true, target: enemy.name, damage: 0 };
        }
    }
    const shooterName = (typeof currentSquad !== 'undefined' && currentSquad) ? currentSquad.name : '';
    const res = { kind, target: enemy.name, hits: data.hits || 0, damage: 0, killed: [], wounded: [], notes: [], vehicleResults: [] };
    if (smokeBlocked) res.notes.push('🌫️ огонь сквозь дымовую завесу — попадания вслепую');
    const before = mapActionEnemyAlive(enemy);
    switch (kind) {
        case 'smallArms':
            if (mapActionEnemyIsVehicle(enemy)) {res.notes.push('Броня защищает экипаж от стрелкового огня.');break;}
            {
                // ⚡ v13.236: очередь 10 и меткость 10 — 2 урона вместо 1 (armorVehicleMgHitDamage).
                const hits = Number(data.hits) || 0;
                const heavy = Math.min(hits, Math.max(0, Number(data.heavyHits) || 0));
                if (heavy) res.notes.push(`пулемёт машины: ${heavy} попад. (очередь 10, меткость 10) — по 2 урона`);
                applyDamagePointsToEnemy(enemy, hits + heavy, res);
            }
            break;
        case 'panzerblinde':
            if (data.hits > 0) res.notes.push('экипаж ослеплён на две собственные фазы');
            break;
        case 'dotmg':
            if (mapActionEnemyIsVehicle(enemy)) res.notes.push('пулемёт ДОТа не наносит урон бронетехнике');
            else applyDamagePointsToEnemy(enemy, data.hits || 0, res);
            break;
        case 'sniperDriver': {
            // ⚡ v13.238: 5 % — механик-водитель выбит, машина обездвижена.
            if (!mapActionEnemyIsVehicle(enemy) || !(data.hits > 0) || typeof armorSniperDriverApply !== 'function') break;
            const driverIdx = typeof armorDriverIndex === 'function' ? armorDriverIndex(enemy) : -1;
            const driver = driverIdx >= 0 ? enemy.fighters[driverIdx] : null;
            const wasAlive = !!(driver && Number(driver.hp) > 0);
            if (armorSniperDriverApply(enemy, res) && wasAlive && typeof tacticalApplyFighterMoraleLoss === 'function') {
                tacticalApplyFighterMoraleLoss(enemy, driver, mapActionTacticalSide(enemy));
            }
            break;
        }
        case 'sniper': {
            // ⚡ v13.238: обычный снайперский выстрел по технике (в т.ч. в открытую рубку) запрещён.
            if (mapActionEnemyIsVehicle(enemy)) break;
            if (!(data.hits > 0)) break;
            const livingFighters = (enemy.fighters || []).filter(f => f && f.hp > 0);
            const selectedFighter = livingFighters[Math.floor(Math.random() * livingFighters.length)];
            if (selectedFighter) applyDamagePointsToEnemy(enemy, Number(data.damage) || 0, res, { targetFighter: selectedFighter });
            break;
        }
        case 'grenades':
        case 'molotovBottles': {
            const infantryOnly = kind === 'grenades' || kind === 'molotovBottles' || data.source === 'phosphorus';
            const hexOccupants = mapActionAreaOccupantsAtTarget(idx).filter(u => mapActionEnemyAlive(u) > 0 &&
                (!infantryOnly || mapActionInfantryAreaTargetEligible(u)));
            const appliedArea = (data.areaFire === true || hexOccupants.length > 1) && mapActionApplyAreaDamage(idx, data.damage, res, {
                mortar: false,
                phosphorusBurn: data.phosphorusBurn,
                infantryOnly
            });
            // Даже при ошибочном прямом вызове пехотный бросок не должен
            // попасть в технику через vehicle-путь.
            if (!appliedArea && (!infantryOnly || mapActionInfantryAreaTargetEligible(enemy))) {
                applyDamagePointsToEnemy(enemy, data.damage || 0, res, { phosphorusBurn: data.phosphorusBurn });
            }
            break;
        }
        case 'ordnance': {
            const isMortar = data.areaMortar === true || !!(typeof currentSquad !== 'undefined' && currentSquad && /миномет|миномёт/i.test(String(currentSquad.name || '')));
            const hexOccupants = mapActionAreaOccupantsAtTarget(idx).filter(u => (!isMortar || !mapActionEnemyIsVehicle(u)) && !mapOrdnanceSkipsDot(u) && mapActionEnemyAlive(u) > 0);
            const appliedArea = (data.areaFire === true || hexOccupants.length > 1) && hexOccupants.length > 0 &&
                mapActionApplyAreaDamage(idx, data.damage, res, { mortar: isMortar, ordnance: true });
            if (!appliedArea) {
                // ⚡ v13.243: по ДОТу (даже с подорванной дверью) орудия и миномёты урона не наносят;
                //    САУ может вывести амбразуры (расчёт цел).
                if (mapOrdnanceSkipsDot(enemy) && mapOrdnanceCanStrikeDot(shooter)) {
                    mapSauStrikeDotEmbrasures(enemy, data.hits || 0, res, shooterName);
                } else if (mapOrdnanceSkipsDot(enemy)) {
                    res.notes.push('🏰 ' + MAP_ORDNANCE_DOT_IMMUNE_REASON);
                    try { log(`🏰 «${enemy.name}»: ${MAP_ORDNANCE_DOT_IMMUNE_REASON} — снаряды не причинили вреда.`); } catch (e) {}
                } else applyDamagePointsToEnemy(enemy, data.damage || 0, res);
            }
            mapActionHeGunKnockout(enemy, data.hits || 0, res, shooterSide);
            break;
        }
        case 'ampulomet':
            // ⚡ v13.153 (п.32): поджог ампуломётом — машина горит, дальше пожар
            //    живёт сам (ослепление экипажа, огонь в двигателе).
            if (data.fires) {
                if (typeof tacticalIgniteVehicle === 'function') tacticalIgniteVehicle(enemy, 'ампуломёт');
                else enemy.burning = true;
                res.notes.push('🔥 техника горит');
            }
            // ⚡ v13.233: экипаж бронемашины огонь достаёт только через открытую рубку
            //    (БТР Llanero, САУ Brugge); закрытую машину ампуломёт только поджигает.
            if (enemy.armor || enemy.isVehicle) mapActionOpenTopStrike(enemy, 'ampulomet', data.hits || 0, res);
            else applyDamagePointsToEnemy(enemy, data.damage || 0, res);
            break;
        case 'melee': {
            applyDamagePointsToEnemy(enemy, data.damage || 0, res);
            if (typeof tacticalChangeMorale === 'function') tacticalChangeMorale(enemy, -1);
            else {
                const scale = Math.max(1, Number(enemy.tacticalMoraleLegacyScale) || Number(enemy.tacticalMoraleMax) || Number(enemy.baseMorale) || 1);
                const m = (enemy.currentMorale !== undefined && enemy.currentMorale !== null) ? enemy.currentMorale : (enemy.baseMorale || 5);
                enemy.currentMorale = Math.max(0, m - 100 / scale);
            }
            const battle = typeof getTacticalBattleRecord === 'function' ? getTacticalBattleRecord() : null;
            if (battle && shooterSide === 'player') { battle.onlineMoraleOut = battle.onlineMoraleOut || {}; battle.onlineMoraleOut[enemy.name] = (battle.onlineMoraleOut[enemy.name] || 0) + 1; }
            if (mapActionEnemyAlive(enemy) > 0 && typeof currentSquad !== 'undefined' && currentSquad) {
                currentSquad.meleeOpponentName = enemy.name;
                currentSquad.meleeOpponentEnemyIdx = idx;
                enemy.meleeOpponentName = currentSquad.name;
                enemy.meleeOpponentSquadIdx = currentSquadIndex;
            } else if (typeof tacticalClearMeleeEngagement === 'function') {
                tacticalClearMeleeEngagement(enemy);
            }
            res.notes.push('дух противника −1');
            break;
        }
        case 'suppressiveFire':
            if (mapActionEnemyIsDot(enemy)) {
                res.notes.push('⛔ подавление ДОТа недоступно');
                break;
            }
            if ((data.hits || 0) > 0 || (data.shots || 0) > 0) {
                const supOccupants = mapActionAreaOccupantsAtTarget(idx).filter(u => !mapActionEnemyIsVehicle(u) && !mapActionEnemyIsDot(u) && mapActionEnemyAlive(u) > 0);
                const supTargets = supOccupants.length ? supOccupants : (!mapActionEnemyIsVehicle(enemy) && !mapActionEnemyIsDot(enemy) ? [enemy] : []);
                supTargets.forEach(targetEnemy => {
                    if (typeof markTacticalSuppressed === 'function') markTacticalSuppressed(targetEnemy, shooterSide);
                    else {
                        targetEnemy.suppressed = true;
                        targetEnemy.suppressedTurn = (typeof currentTurn !== 'undefined') ? currentTurn : 1;
                        targetEnemy.suppressedBySide = shooterSide;
                    }
                    mapActionMarkSuppressOut(targetEnemy.name);
                });
                // ⚡ v13.308 (п.2) / v13.308: огонь на подавление — НАСТОЯЩИЙ обстрел:
                //    попадания ранят и убивают, как у стрелкового огня (раньше
                //    попадания испарялись в лог, а цель получала только метку
                //    подавления). В v13.308 урон включён и для обычного
                //    «Подавить» (в v13.308 — только для заградительного, data.barrage).
                const barrageBySquad = new Map();
                if (supTargets.length && (data.hits || 0) > 0) {
                    const shares = supTargets.map(() => 0);
                    let pool = Math.floor(Number(data.hits) || 0), turn = 0;
                    while (pool > 0) { shares[turn % supTargets.length]++; pool--; turn++; }
                    supTargets.forEach((u, ui) => {
                        const k0 = res.killed.length, w0 = res.wounded.length;
                        const aliveBefore = mapActionEnemyAlive(u);
                        if (shares[ui] > 0) applyDamagePointsToEnemy(u, shares[ui], res);
                        barrageBySquad.set(u, { damage: aliveBefore - mapActionEnemyAlive(u),
                            killed: res.killed.length - k0, wounded: res.wounded.length - w0 });
                    });
                    res.notes.push(data.barrage ? '💥 заградительный огонь: попадания наносят урон' : '💥 огонь на подавление: попадания наносят урон');
                }
                if (supTargets.length > 1) {
                    const targetPos = (appData && appData.map && appData.map.grid && typeof getBattleSquadHex === 'function')
                        ? getBattleSquadHex(appData.map.grid, idx, targetSide === 'enemy') : null;
                    const hexKey = (typeof tacticalSelectedTargetHexKey === 'function' ? tacticalSelectedTargetHexKey(typeof currentSquad !== 'undefined' ? currentSquad : null) : null) || (targetPos && targetPos.key) || '';
                    res.areaFire = true;
                    res.target = `гекс ${hexKey} (${supTargets.map(u => u.name).join(', ')})`.trim();
                    res.affectedSquads = supTargets;
                    // ⚡ v13.302: подавление тоже показывается по каждому отряду гекса отдельно.
                    // ⚡ v13.308/v13.308: попадания наносят реальный урон по каждому отряду гекса.
                    res.areaSquadResults = supTargets.map(u => { const b = barrageBySquad.get(u) || {};
                        return { name: u.name, suppressed: true,
                        damage: b.damage || 0, killed: b.killed || 0, wounded: b.wounded || 0, concealed: false, destroyed: mapActionEnemyAlive(u) === 0,
                        alive: mapActionEnemyAlive(u), total: (u.fighters || []).length }; });
                    res.notes.push('💫 цель подавлена: все отряды в гексе подавлены; перемещение запрещено в следующей фазе');
                } else if (supTargets.length === 1) {
                    res.notes.push('💫 цель подавлена; перемещение запрещено в следующей фазе');
                }
            }
            break;
        case 'vehicle':
        case 'satchel':
        case 'atGrenade':
            (data.vehicleHits || []).forEach(h => applyVehicleHitToEnemy(enemy, h.loc, h.pen, res, shooterName, h.aim || null));
            res.hits = (data.vehicleHits || []).length;
            // ⚡ v13.233: связка гранат в открытую рубку — шанс ранить экипаж и десант.
            if (kind === 'satchel') mapActionOpenTopStrike(enemy, 'satchel', res.hits, res);
            break;
        case 'molotovCrew':
            // ⚡ v13.153 (п.32): бутылкомёт поджигает машину; ослепление — тоже
            //    следствие пожара (30 % за фазу), а не мгновенный эффект.
            if (data.fires) {
                if (typeof tacticalIgniteVehicle === 'function') tacticalIgniteVehicle(enemy, 'бутылкомёт');
                else enemy.burning = true;
                res.notes.push('🔥 техника горит');
            }
            if (data.blinds) { enemy.blinded = true; res.notes.push('👁️ экипаж ослеплён пламенем'); }
            // ⚡ v13.233: горящая смесь в открытой рубке — шанс урона экипажу и десанту.
            mapActionOpenTopStrike(enemy, data.source === 'molotov' ? 'molotov' : 'molotovCrew', data.hits || 0, res);
            break;
        default:
            break;
    }
    const affectedList = (Array.isArray(res.affectedSquads) && res.affectedSquads.length) ? res.affectedSquads : [enemy];
    affectedList.forEach(targetSquad => {
        if (!targetSquad) return;
        const targetIdxInMap = targets.indexOf(targetSquad);
        if (targetSquad.isDestroyed) {
            if (typeof tacticalClearMeleeEngagement === 'function') tacticalClearMeleeEngagement(targetSquad);
        } else if (typeof tacticalMaybeAutoRetreat === 'function') {
            const retreated = tacticalMaybeAutoRetreat(targetSquad, targetSide, targetIdxInMap >= 0 ? targetIdxInMap : idx);
            if (retreated) res.notes.push(targetSide === 'enemy'
                ? '🏳️ противник автоматически отступил из-за низкого боевого духа'
                : '🏳️ свои автоматически отступили из-за низкого боевого духа');
        }
    });
    const after = mapActionEnemyAlive(enemy);
    if (shooterSide === 'player' && typeof currentSquad !== 'undefined' && currentSquad) {
        if (typeof recordTacticalAwardCombatEvent === 'function' && (kind === 'melee' || kind === 'grenades')) {
            recordTacticalAwardCombatEvent(currentSquad, kind, enemy);
        }
        affectedList.forEach(targetSquad => {
            if (!targetSquad) return;
            targetSquad.lastAwardAttackerSquadName = currentSquad.name;
            targetSquad.lastAwardAttackerSquadIdx = (typeof currentSquadIndex === 'number') ? currentSquadIndex : null;
        });
        if (before > 0 && after === 0 && typeof recordTacticalAwardEnemyDefeat === 'function') {
            recordTacticalAwardEnemyDefeat(currentSquad, enemy, idx);
        }
    }
    // ⚡ v13.234: vehicle-бросок идёт через 'molotovCrew', но подписывается своим действием.
    let label = (mapActionDefById(kind === 'molotovCrew' && data.source === 'molotov' ? 'molotovThrow' : kind) || { label: kind }).label;
    // Пехотный бросок имеет отдельный outcome-kind; не используем label
    // vehicle-действия «molotovThrow» для него.
    if (kind === 'molotovBottles') label = '🍾 Бутылки КС (пехота до 1 гекса)';
    let text = `${label} → ${res.areaFire ? res.target : `«${enemy.name}»`}: попаданий ${res.hits}`;
    if (res.damage) text += `, урон ${res.damage}`;
    if (res.killed.length) text += `, погибло ${res.killed.length}`;
    if (res.wounded.length) text += `, ранено ${res.wounded.length}`;
    if (res.vehicleResults.length) text += `; ${res.vehicleResults.join('; ')}`;
    if (res.notes.length) text += `; ${res.notes.join(', ')}`;
    if (res.areaFire && affectedList.length > 1) {
        if (Array.isArray(res.areaSquadResults) && res.areaSquadResults.length > 1) {
            // ⚡ v13.302: площадной огонь/подавление по гексу с несколькими отрядами —
            //    урон (или подавление) показан по каждому отряду отдельно.
            text += `. По отрядам: ${res.areaSquadResults.map(e => {
                if (e.concealed) return `«${e.name}» — скрыт`;
                if (e.suppressed) return `«${e.name}» — подавлен (осталось ${e.alive}/${e.total})`;
                let part = `«${e.name}»: урон ${e.damage}`;
                if (e.killed) part += `, погибло ${e.killed}`;
                if (e.wounded) part += `, ранено ${e.wounded}`;
                part += e.destroyed ? ' — уничтожен' : `, осталось ${e.alive}/${e.total}`;
                return part;
            }).join('; ')}`;
        } else {
            text += `. Осталось бойцов: ${affectedList.map(u => `«${u.name}» ${mapActionEnemyAlive(u)}/${(u.fighters || []).length}`).join(', ')}`;
        }
    } else {
        text += `. Осталось бойцов: ${after}/${(enemy.fighters || []).length}` + (after !== before ? ` (было ${before})` : '');
    }
    res.text = text;
    appData.map.lastAttackOutcome = res;
    try { log(`🎯 Итог: ${text}`); } catch (e) {}
    mapActionInfo(text, res.killed.length || res.damage ? '#2ecc71' : '#f1c40f');
    if (typeof mapShowFieldNotice === 'function') {
        if (res.killed.length) mapShowFieldNotice(`Потери: ${enemy.name} — ${res.killed.length} бойц.`, 'loss');
        else if (res.wounded.length) mapShowFieldNotice(`Раненые: ${enemy.name} — ${res.wounded.length}`, 'loss');
        if (kind === 'suppressiveFire' && res.hits > 0) mapShowFieldNotice(`Подавлен: ${enemy.name}`, 'warn');
    }
    if (shooterSide === 'player' && typeof recordCombatFeedback === 'function') recordCombatFeedback(label, {text, shooterName:shooter && shooter.name, targets:enemy.name, distance:shooterPos && targetPos ? mapActionHexDistance(shooterPos,targetPos) : null, shots:data.shots, hits:res.hits, damage:res.damage, killed:res.killed.length, wounded:res.wounded.length, notes:res.notes, vehicleResults:res.vehicleResults}, {alreadyLogged:true});
    return res;
}

// Онлайн: подавление цели — отдельным полем снапшота (у оппонента отряд получит «Подавлен»)
function mapActionMarkSuppressOut(name) {
    try {
        if (!appData.campaign || !appData.campaign.online || !appData.currentBattleId) return;
        const b = (appData.campaign.activeBattles || []).find(x => x && x.id === appData.currentBattleId);
        if (!b) return;
        if (!b.onlineSupOut) b.onlineSupOut = {};
        b.onlineSupOut[name] = Date.now();
    } catch (e) {}
}

// Подсветка целей на карте (вызывается из redrawMap после отрисовки врагов)
function drawMapActionTargetHighlights(ctx, size) {
    if (!appData || !appData.map || !appData.map.pendingMapAttack) return;
    const idx = mapActionSelectedIdx();
    if (idx < 0) return;
    const pending = appData.map.pendingMapAttack;
    const def = mapActionDefById(pending.type) || { targets: 'any' };
    const enemies = appData.map.enemySquads || [];
    ctx.save();
    enemies.forEach((e, i) => {
        if (!mapActionEnemyTargetable(e)) return;
        const pos = getBattleSquadHex(appData.map.grid, i, true);
        if (!pos) return;
        const c = (appData.map.centers || []).find(cc => cc.key === pos.key);
        if (!c) return;
        const ev = mapActionEvalTarget(def, idx, i, pending.extra);
        ctx.beginPath();
        ctx.arc(c.x, c.y, size * 0.75, 0, Math.PI * 2);
        ctx.lineWidth = Math.max(3, size * 0.08);
        ctx.strokeStyle = ev.ok ? '#ff3b30' : 'rgba(255,255,255,0.35)';
        ctx.setLineDash(ev.ok ? [] : [6, 6]);
        ctx.stroke();
        if (ev.dist !== null) {
            ctx.setLineDash([]);
            ctx.fillStyle = ev.ok ? '#ff3b30' : '#aaa';
            ctx.font = 'bold ' + (size * 0.28) + 'px Arial';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'top';
            ctx.fillText(ev.dist + ' гекс', c.x, c.y + size * 0.62);
        }
    });
    ctx.restore();
}

// Both the battle tab and the map expose real mounts, never an aggregate
// 'small arms' action that can silently choose another weapon on this vehicle.
// ═══════════════ ⚡ v13.238: МЕНЮ ПРИЦЕЛА (долгое нажатие / правый клик) ═══════════════
// Без лишних кнопок: обычный клик по кнопке выстрела — «Авто» (локация d6);
// долгое нажатие (сенсор) или правый клик (ПК) открывает маленькое меню
// «Авто / Башня −1 / Корпус −1 / Ходовая −2».
var MAP_AIM_LONG_PRESS_MS = 500;
var __mapAimPress = null;
var __mapAimSuppressUntil = 0;
function mapAimButtonAttrs(target) {
    const esc = value => String(value === undefined || value === null ? '' : value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const hint = typeof ARMOR_AIM_HINT !== 'undefined' ? ARMOR_AIM_HINT : 'Долгое нажатие — прицел';
    const data = `data-aim-kind="${esc(target.kind)}"` +
        (target.kind === 'gun' ? ` data-aim-squad="${esc(target.squad)}" data-aim-key="${esc(target.key)}" data-aim-type="${esc(target.type)}"` : '');
    return `${data} data-aim-menu="1" title="${esc(hint)}" style="-webkit-touch-callout:none; user-select:none;" ` +
        `oncontextmenu="return mapAimContextMenu(event,this)" onpointerdown="mapAimPressStart(event,this)" ` +
        `onpointerup="mapAimPressCancel()" onpointerleave="mapAimPressCancel()" onpointercancel="mapAimPressCancel()"`;
}
function mapAimTargetFromButton(btn) {
    const ds = (btn && btn.dataset) || {};
    return ds.aimKind === 'gun'
        ? { kind: 'gun', squad: Number(ds.aimSquad), key: ds.aimKey, type: ds.aimType }
        : { kind: 'vehicle' };
}
function mapAimClickSuppressed() {
    return Date.now() < __mapAimSuppressUntil;
}
function mapAimPressStart(event, btn) {
    mapAimPressCancel();
    // Мышь: удержание левой кнопки тоже открывает меню; правый клик — через contextmenu.
    if (!event || (event.pointerType === 'mouse' && event.button !== 0) || (btn && btn.disabled)) return;
    const x = event.clientX, y = event.clientY;
    const target = mapAimTargetFromButton(btn);
    __mapAimPress = setTimeout(() => {
        __mapAimPress = null;
        __mapAimSuppressUntil = Date.now() + 800;
        mapShowAimMenu(target, x, y);
    }, MAP_AIM_LONG_PRESS_MS);
}
function mapAimPressCancel() {
    if (__mapAimPress) { clearTimeout(__mapAimPress); __mapAimPress = null; }
}
function mapAimContextMenu(event, btn) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault();
    mapAimPressCancel();
    if (btn && btn.disabled) return false;
    __mapAimSuppressUntil = Date.now() + 800;
    mapShowAimMenu(mapAimTargetFromButton(btn), event && event.clientX, event && event.clientY);
    return false;
}
function mapCloseAimMenu() {
    if (typeof document === 'undefined') return;
    const old = document.getElementById('mapAimMenu');
    if (old && old.parentNode) old.parentNode.removeChild(old);
}
// Выстрел с выбранным прицелом: 'auto' | 'turret' | 'hull' | 'track'.
function mapAimFire(target, aimId) {
    mapCloseAimMenu();
    const aimLoc = aimId && aimId !== 'auto' ? aimId : null;
    if (target && target.kind === 'gun') {
        if (typeof selectSquad === 'function' && Number.isInteger(target.squad)) selectSquad(target.squad);
        if (typeof prepareTacticalVehicleWeaponAndFire === 'function') prepareTacticalVehicleWeaponAndFire(target.key, target.type, aimLoc);
        return true;
    }
    mapAction('vehicle', aimLoc ? { aimLoc } : undefined);
    return true;
}
function mapShowAimMenu(target, clientX, clientY) {
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return false;
    mapCloseAimMenu();
    const spots = typeof ARMOR_AIM_ORDER !== 'undefined' ? ARMOR_AIM_ORDER.map(id => ARMOR_AIM_SPOTS[id]) : [];
    if (!spots.length) return false;
    const menu = document.createElement('div');
    menu.id = 'mapAimMenu';
    menu.className = 'map-aim-menu';
    menu.setAttribute('role', 'menu');
    const vw = (typeof window !== 'undefined' && window.innerWidth) || 360;
    const vh = (typeof window !== 'undefined' && window.innerHeight) || 640;
    const left = Math.max(8, Math.min(vw - 228, Number(clientX) || 16));
    const top = Math.max(8, Math.min(vh - 220, (Number(clientY) || 80) - 10));
    menu.style.cssText = `position:fixed; z-index:1300; left:${left}px; top:${top}px; width:220px; padding:8px; background:rgba(18,25,31,.98); ` +
        'border:1px solid #f1c40f; border-radius:9px; box-shadow:0 8px 28px rgba(0,0,0,.65); font-size:.88rem; color:#f2f4f5;';
    const title = document.createElement('div');
    title.style.cssText = 'font-weight:700; color:#f1c40f; margin-bottom:6px;';
    title.textContent = '🎯 Прицел по технике';
    menu.appendChild(title);
    spots.forEach(spot => {
        const b = document.createElement('button');
        b.type = 'button';
        b.dataset.aim = spot.id;
        b.style.cssText = 'display:block; width:100%; text-align:left; margin:3px 0; padding:6px 8px; background:#263743; color:#f2f4f5; border:1px solid #52616b; border-radius:6px;';
        b.textContent = `${spot.icon} ${spot.label}${spot.penalty ? ` (${spot.penalty < 0 ? '−' + Math.abs(spot.penalty) : '+' + spot.penalty})` : ''} — ${spot.hint}`;
        b.addEventListener('click', ev => { ev.stopPropagation(); mapAimFire(target, spot.id); });
        menu.appendChild(b);
    });
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.dataset.aim = 'cancel';
    cancel.style.cssText = 'display:block; width:100%; margin-top:4px; padding:5px 8px; background:#555; color:#fff; border:0; border-radius:6px;';
    cancel.textContent = '✖ Отмена';
    cancel.addEventListener('click', ev => { ev.stopPropagation(); mapCloseAimMenu(); });
    menu.appendChild(cancel);
    (document.body || document.documentElement).appendChild(menu);
    // Клик мимо меню — закрыть.
    setTimeout(() => {
        const away = ev => {
            const m = document.getElementById('mapAimMenu');
            if (!m) { document.removeEventListener('pointerdown', away, true); return; }
            if (!m.contains(ev.target)) { mapCloseAimMenu(); document.removeEventListener('pointerdown', away, true); }
        };
        document.addEventListener('pointerdown', away, true);
    }, 0);
    return true;
}
// ⚡ v13.240: кнопка «↪️ Маневрирование» в основной панели действий машины. Раньше она
//    попадала только в свёрнутый блок «Дополнительные действия», и игрок её не находил.
//    Причина недоступности видна прямо на кнопке.
function mapVehicleManeuverButton(squad, index, state) {
    if (!squad || !squad.armor || typeof setTacticalVehicleManeuvering !== 'function') return '';
    if (/ДОТ/.test(String(squad.name || ''))) return '';
    state = state || {};
    const on = !!squad.tacticalManeuveringThisPhase;
    const penalty = typeof armorManeuverPenaltyText === 'function' ? armorManeuverPenaltyText() : '−3';
    const immobile = !!(squad.isImmobilized || (typeof armorDriverDown === 'function' && armorDriverDown(squad)));
    const reason = !state.pos ? 'сначала разместите машину' : state.phaseLocked ? 'фаза противника' :
        state.routed ? 'экипаж бежит' : state.meleeEngaged ? 'связан рукопашной' : immobile ? 'машина обездвижена' :
        (!on && squad.movedThisTurn) ? 'только до начала движения' : (!on && !(Number(state.ap) > 0)) ? 'ОД хода закончились' : '';
    const label = on ? `↪️ Маневрирование: ВКЛ (орудия врага ${penalty}) — выключить` : `↪️ Маневрирование (ход ×1,5, орудия врага ${penalty})`;
    const tip = `Зигзаг и смена скорости: ход ×1,5 ОД (≈ 2/3 дальности), вражеские орудия попадают 5+ и ${penalty}. Включается до начала движения; остановка прерывает манёвр.`;
    const esc = value => String(value || '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    return `<button class="map-maneuver-btn${on ? ' is-on' : ''}" data-map-maneuver="${on ? 'on' : 'off'}" aria-pressed="${on}" ${reason ? 'disabled' : ''} ` +
        `onclick="selectSquad(${Number(index)});setTacticalVehicleManeuvering(${!on});if(typeof renderMapActionPanel==='function')renderMapActionPanel();" ` +
        `title="${esc(tip)}" style="background:${on ? '#8e44ad' : '#3d3350'};border:2px solid ${on ? '#d7a4ff' : '#8e44ad'};font-weight:700;">` +
        `${esc(label)}${reason ? ` — ${esc(reason)}` : ''}</button>`;
}

function mapVehicleFireButtons(squad,index,locked) {
    const weapons=mapActionCrewWeapons(squad);
    const esc=value=>String(value || '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    return (squad.crewInstances || []).map(ci=>{
        const weapon=weapons.find(w=>w && w.name===ci.weaponName);
        if (!weapon || !['mg','at_gun','tank_gun','mortar'].includes(weapon.type)) return '';
        // ⚡ v13.229: готовность ствола — свой расчёт, БК, лимит фазы, общая башня орудия
        //    и спаренного пулемёта; причина видна прямо на кнопке.
        const ready=typeof tacticalCrewStationReady==='function' ? tacticalCrewStationReady(squad,ci,weapon) : null;
        const alive=ready ? true : (ci.fighterIndices || []).some(i=>squad.fighters[i]?.hp>0 && !squad.fighters[i].isAway);
        const ammo=Number(squad[weapon.type==='mg'?'ammoSmall':'ammoOrdnance'])>0;
        const shots=typeof getWeaponShotCount!=='function' || getWeaponShotCount(squad,ci.uniqueKey)<getWeaponMaxShots(weapon);
        const allowed=typeof tacticalActionAllowed!=='function' || tacticalActionAllowed(squad,'shoot',true);
        const disabled=locked || !allowed || (ready ? !ready.ok : (!alive || !ammo || !shots || ci.active===false || ci.deployed===false ||
            ['destroyed','blinded'].includes(ci.status) || !tacticalBtrCanFire(squad)));
        const sector=tacticalVehicleWeaponSectorLabel(squad,weapon.name,weapon.type,ci);
        const left=typeof getWeaponShotCount==='function' ? Math.max(0,getWeaponMaxShots(weapon)-getWeaponShotCount(squad,ci.uniqueKey)) : null;
        const note=ready && !ready.ok ? ` — ${ready.reason}` : (left!=null && weapon.type==='mg' ? ` · ${left}/${getWeaponMaxShots(weapon)}` : '');
        // ⚡ v13.238: орудие машины — обычный клик «авто», долгое нажатие / правый клик — прицел.
        const gun=['at_gun','tank_gun'].includes(weapon.type);
        const call=(gun?'if(mapAimClickSuppressed())return;':'')+`selectSquad(${index});prepareTacticalVehicleWeaponAndFire(${JSON.stringify(ci.uniqueKey)},${JSON.stringify(weapon.type)})`;
        const aimAttrs=gun && !disabled ? mapAimButtonAttrs({kind:'gun',squad:index,key:ci.uniqueKey,type:weapon.type}) : '';
        return `<button ${disabled?'disabled':`onclick="${esc(call)}"`} ${aimAttrs}>${esc(weapon.name)} · ${esc(sector)}${esc(note)}</button>`;
    }).join('');
}


// ═══════════════ ⚡ v13.243: СНЯТЬ ВЫБОР С ОТРЯДА ═══════════════
// Пока отряд выбран, нажатие на подсвеченный гекс двигает его — даже если там стоит
// другой свой отряд. Чтобы спокойно выбрать другой отряд, выбор можно снять:
//  • плашка «✖ Снять выбор» внизу видимой части карты (видна, пока отряд выбран);
//  • «✖» в шапке панели отряда и «Снять выделение» внизу панели;
//  • повторное нажатие на выбранный отряд на карте;
//  • клавиша Esc (сначала отменяет режим выбора цели, затем снимает выбор).
function mapSelectionChipVisible() {
    if (typeof appData === 'undefined' || !appData || !appData.map || !appData.map.grid) return false;
    if (typeof hexEditorState !== 'undefined' && hexEditorState) return false;
    if (typeof standaloneWizardActive === 'function' && standaloneWizardActive()) return false;
    const inBattle = (appData.currentBattleId !== undefined && appData.currentBattleId !== null) ||
        (typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle);
    if (!inBattle) return false;
    return mapActionSelectedIdx() >= 0 && ['move', 'view'].includes(appData.map.mode || 'view');
}
function mapSelectionChipSync() {
    if (typeof document === 'undefined') return null;
    const container = document.getElementById('mapContainer');
    if (!container) return null;
    let chip = document.getElementById('tacticalSelectionChip');
    const show = mapSelectionChipVisible();
    if (!chip) {
        if (!show) return null;
        chip = document.createElement('div');
        chip.id = 'tacticalSelectionChip';
        chip.className = 'tactical-selection-chip';
        chip.innerHTML = '<button type="button" class="tactical-deselect-btn" onclick="mapDeselectSquad()" title="Снять выбор с отряда (Esc): следующее нажатие на карту только выберет отряд">' +
            '✖ Снять выбор<span class="tactical-deselect-name"></span></button>';
        container.appendChild(chip);
    }
    chip.hidden = !show;
    if (show) {
        const squad = appData.squads[mapActionSelectedIdx()];
        const name = String((squad && squad.name) || '').replace(/\s*·\s*\d+$/, '');
        const label = chip.querySelector('.tactical-deselect-name');
        if (label && label.textContent !== (name ? ' · ' + name : '')) label.textContent = name ? ' · ' + name : '';
    }
    return chip;
}
function mapSelectionEscape(event) {
    if (!event || event.key !== 'Escape' || event.defaultPrevented) return false;
    if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return false;
    const target = event.target;
    if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName || '')) return false;
    if (!mapSelectionChipVisible()) return false;
    const map = appData.map;
    if (map.pendingMapAttack || map.pendingMapBinoculars || map.pendingFlamethrower || map.pendingAmpulometSmoke || map.pendingArtilleryCall) {
        mapCancelAction();
    } else {
        mapDeselectSquad();
    }
    try { event.preventDefault(); } catch (e) {}
    return true;
}
if (typeof document !== 'undefined' && document.addEventListener) {
    document.addEventListener('keydown', mapSelectionEscape);
}
