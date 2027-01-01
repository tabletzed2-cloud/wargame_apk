// ⚡ BUILD-МАРКЕР: v13.318
// Read-only presentation of known consequences. Never roll dice or simulate combat.
function attackPreviewCost(squad, type) {
    // ⚡ v13.229: оружие машины и амбразуры ДОТа стреляют без ОД — у каждого свой расчёт.
    if (['smallArms', 'ordnance', 'vehicle', 'dotmg'].includes(type) && typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire(squad)) return 0;
    if (['smallArms', 'sniper', 'sniperDriver', 'dotmg'].includes(type)) return 2;
    if (type === 'suppressiveFire') return tacticalSuppressiveFireCost(squad);
    if (['grenades', 'satchel', 'atGrenade', 'panzerblinde', 'molotovThrow'].includes(type)) return getActionCost(squad, 'special');
    if (type === 'ordnance' && /ДОТ|САУ/.test(squad.name || '')) return 4;
    if (type === 'vehicle' && /ДОТ/.test(squad.name || '')) return 4;
    // ⚡ v13.301: пешее ПТО — 1.5 ОД за выстрел, выстрелов вдвое меньше (мин. 1)
    if (['ordnance', 'vehicle'].includes(type) && typeof tacticalAtGunSplitPlannedCost === 'function') {
        const splitCost = tacticalAtGunSplitPlannedCost(squad);
        if (splitCost > 0) return splitCost;
    }
    if (['ordnance', 'vehicle', 'molotovCrew', 'ampulomet'].includes(type)) return getActionCost(squad, 'shoot');
    if (['melee', 'coordinatedSuppressiveFollowup'].includes(type)) return 0;
    return null;
}

function buildMapAttackPreview(shooterIdx, enemyIdx, type, extra) {
    const model = { ok: false, title: 'Предпросмотр атаки', facts: [], warnings: [], reasons: [], cost: null };
    const map = appData && appData.map;
    const squad = appData && (appData.squads || [])[shooterIdx];
    const target = map && (map.enemySquads || [])[enemyIdx];
    const def = mapActionDefById(type);
    // Check FoW BEFORE reading names, cover, occupants or target stats. No hidden stack count.
    if (!map || !squad || !def || def.aiOnly || !mapActionEnemyTargetable(target)) {
        model.reasons.push('Цель больше недоступна. Выберите видимую цель заново.'); return model;
    }
    const ev = mapActionEvalTarget(def, shooterIdx, enemyIdx, extra);
    if (!ev.ok) { model.reasons.push(ev.reason || 'Атака недоступна.'); return model; }
    const battle = getTacticalBattleRecord();
    // getTacticalActiveSide initializes legacy state; preview must not do that.
    const activeSide = (battle && battle.activeSide) || map.activeSide ||
        (battle && battle.placement && (battle.placement.firstSide || battle.placement.attackerSide)) || map.attackerSide || 'player';
    const pending = placementPendingReason(battle);
    if (pending) model.reasons.push(pending);
    if (activeSide !== 'player') model.reasons.push('Сейчас фаза противника — дождитесь своей очереди.');
    if (battle && battle.pausedForOrders) model.reasons.push('Бой приостановлен до завершения оперативного хода.');
    if (squad.isDestroyed || squad.isRetreated || squad.isRouting || squad.isSurrendered ||
        !(squad.fighters || []).some(f => f && f.hp > 0 && !f.isAway)) model.reasons.push('Нет доступного боеспособного отряда.');
    if (squad.retreatToHQ) model.reasons.push('Отряд отходит к штабу и не атакует.');
    if (Number(squad.panzerblindePhasesRemaining) > 0) model.reasons.push('Panzerblinde: экипаж ослеплён, движение и огонь недоступны ещё ' + squad.panzerblindePhasesRemaining + ' собственные фазы.');
    if (tacticalIsMeleeEngaged(squad) && type !== 'melee') model.reasons.push('Отряд связан рукопашной: огонь недоступен.');
    if ((isBicycleTacticalSquad(squad) || isMotorcycleTacticalSquad(squad)) && !squad.dismounted) model.reasons.push('Перед атакой необходимо спешиться.');
    if (type === 'suppressiveFire' && squad.suppressed) model.reasons.push('Подавленный отряд не может вести огонь на подавление.');
    if (type === 'melee' && ((mapActionEnemyIsDot(target) && !target.dotDoorDestroyed) || (mapActionEnemyIsDot(squad) && !squad.dotDoorDestroyed))) model.reasons.push('Дверь ДОТа цела: сначала её нужно подорвать.');
    if (type === 'smallArms' && !(squad.crewInstances || []).length &&
        (Number(squad.actionsThisTurn && squad.actionsThisTurn.shots) || 0) >= getMaxShots(squad)) model.reasons.push('Лимит выстрелов отряда исчерпан.');
    if (['ordnance', 'vehicle', 'dotmg'].includes(type) || (type === 'smallArms' && (squad.crewInstances || []).length)) {
        const cws = mapActionCrewWeapons(squad);
        const types = ['smallArms', 'dotmg'].includes(type) ? ['mg'] : type === 'vehicle' ? ['at_gun', 'tank_gun'] : ['at_gun', 'tank_gun', 'mortar'];
        // ⚡ v13.258 (тактика п.6/7): ДАЛЬНОСТЬ НЕ БЛОКИРУЕТ ОГОНЬ — только штраф
        //    (как у стрелкового оружия). Причина отказа теперь называется точно,
        //    а не одной строкой «проверьте расчёт, развёртывание, дальность…».
        const blockers = [];
        const usable = (squad.crewInstances || []).some((ci, ciIndex) => {
            if (!ci || ci.active === false || ['destroyed', 'blinded'].includes(ci.status)) { blockers.push('расчёт выведен из строя'); return false; }
            if (type === 'dotmg' && ciIndex !== Number(extra)) return false;
            if (squad.armor && map.selectedVehicleFireWeaponKey && ci.uniqueKey !== map.selectedVehicleFireWeaponKey) return false;
            const cw = cws.find(w => w.name === ci.weaponName);
            if (!cw || !types.includes(cw.type)) { blockers.push('нет оружия нужного типа'); return false; }
            if (type === 'ordnance' && ci.deployed === false) { blockers.push('орудие не развёрнуто'); return false; }
            // ⚡ v13.229: у машины — расчёт своего оружия (у БТР — десант) и общая башня.
            if (squad.armor && typeof tacticalCrewStationAlive === 'function') {
                if (!tacticalCrewStationAlive(squad, ci)) { blockers.push('расчёт станции не жив'); return false; }
                if (typeof tacticalTurretShareBlock === 'function' && tacticalTurretShareBlock(squad, ci, cw)) { blockers.push('башня занята орудием'); return false; }
            } else
            if (!(ci.fighterIndices || []).some(i => squad.fighters[i] && squad.fighters[i].hp > 0 && !squad.fighters[i].isAway)) { blockers.push('расчёт выбит'); return false; }
            const used = Number(squad.actionsThisTurn && squad.actionsThisTurn.shotCounts && squad.actionsThisTurn.shotCounts[ci.uniqueKey]) || 0;
            const maxAttacks = (typeof tacticalWeaponMaxAttacks === 'function') ? tacticalWeaponMaxAttacks(squad, cw) : getWeaponMaxShots(cw);
            if (used >= maxAttacks) { blockers.push(`${cw.name}: лимит выстрелов исчерпан`); return false; }
            return true;
        });
        if (!usable) {
            const unique = [...new Set(blockers)];
            model.reasons.push(unique.length
                ? `Нет доступного оружия: ${unique.join('; ')}.`
                : 'Нет доступного оружия: проверьте расчёт и лимит выстрелов.');
        }
    }
    model.title = def.label; // Plain text, unlike the map button label which may contain card-icon HTML.
    model.facts.push(`${squad.name} → ${target.name}`, `Гекс ${ev.hexKey} · дистанция ${ev.dist} гекс(ов)`);
    if (['smallArms', 'sniper', 'dotmg', 'ordnance', 'suppressiveFire'].includes(type)) {
        // ⚡ v13.281 (п.4): порог по типу атаки (орудия — 7, не 6+укрытие) плюс
        //    «Модификаторы → нужен d10 ≥ N» из того же хелпера, что и атака.
        const mod = Number(ev.cover && ev.cover.mod) || 0;
        if (type === 'ordnance') {
            model.facts.push(mod
                ? `Порог попадания: 7 — орудия/миномёты (укрытие цели «${ev.cover.label}» +${mod} не учитывается)`
                : 'Порог попадания: 7 — орудия/миномёты (укрытие не учитывается)');
        } else {
            const t = Math.min(10, 6 + mod);
            model.facts.push(mod
                ? `Порог попадания: ${t} = 6 + укрытие ${mod} («${ev.cover.label}»)`
                : 'Порог попадания: 6 — открытая местность');
            if (typeof tacticalShotBreakdownText === 'function') {
                const breakdown = tacticalShotBreakdownText(type, squad, { threshold: t });
                if (breakdown) model.facts.push(breakdown);
            }
        }
    }
    if (typeof combatDistanceFacts === 'function') model.facts.push(...combatDistanceFacts(squad,target,type,ev.dist,extra));
    // ⚡ v13.229: режим огня машины — «стоя / с короткой остановки / с ходу».
    if (squad.armor && ['smallArms', 'ordnance', 'vehicle'].includes(type) && typeof tacticalVehicleFireMode === 'function') {
        const mode = tacticalVehicleFireMode(squad);
        if (mode) model.facts.push(`Режим огня: ${mode.label}` + (mode.id === 'stationary' ? ' — без штрафа' : mode.id === 'halt' ? ' — −1' : ' — орудие −3, башенный пулемёт −2, курсовой/кормовой −3'));
    }
    // ⚡ v13.234: открытая рубка — шанс ранить экипаж и десант (или «закрытая машина»).
    if (['molotovThrow', 'molotovCrew', 'ampulomet', 'satchel'].includes(type) && typeof armorOpenTopPreviewText === 'function') {
        const cabinText = armorOpenTopPreviewText(target, type);
        if (cabinText) model.facts.push(cabinText);
    }
    // ⚡ v13.230: состояние бронецели для орудий — стоит / движется / маневрирует.
    if (['ordnance', 'vehicle'].includes(type) && (target.armor || target.isVehicle) && typeof tacticalArmorTargetMotionText === 'function') {
        const motionText = tacticalArmorTargetMotionText(target);
        if (motionText) model.facts.push(motionText);
    }
    model.cost = attackPreviewCost(squad, typeof mapResolvedAttackType === 'function' ? mapResolvedAttackType(type,squad,target,extra) : type);
    const ap = getAP(shooterIdx);
    if (model.cost != null) {
        model.facts.push(`Стоимость: ${formatTacticalAP(model.cost)} ОД · сейчас ${formatTacticalAP(ap)} · после ${ap >= model.cost ? formatTacticalAP(ap - model.cost) : '—'}`);
        if (ap < model.cost) model.reasons.push('Недостаточно ОД для этого действия.');
    }
    const smallAmmo = ['smallArms', 'sniper', 'sniperDriver', 'dotmg', 'suppressiveFire'].includes(type);
    const ordnanceAmmo = ['ordnance', 'vehicle', 'molotovCrew', 'ampulomet'].includes(type);
    if (smallAmmo || ordnanceAmmo) {
        const available = Number(squad[smallAmmo ? 'ammoSmall' : 'ammoOrdnance']) || 0;
        model.facts.push(`Запас: ${available} ${smallAmmo ? 'патронов' : 'снарядов'}; ${['sniper', 'sniperDriver'].includes(type) ? 'базовый расход 1 патрон (до карточной экономии)' : 'расход зависит от действующего оружия и бросков'}.`);
        // ⚡ v13.271: у расчёта орудий без снарядов — огонь из личного оружия.
        const ordnanceFallback = type === 'ordnance' && available <= 0 &&
            typeof mapActionOrdnanceSmallFallback === 'function' && mapActionOrdnanceSmallFallback(squad);
        if (ordnanceFallback) {
            model.facts.push(`Снаряды кончились — расчёт стреляет из личного оружия (патронов: ${Number(squad.ammoSmall) || 0}).`);
        } else if (available <= 0 && !(type === 'smallArms' && squad.effects && squad.effects.desperateSalvo)) model.reasons.push('Нет боеприпасов.');
    }
    if (type === 'grenades') {
        const count = Math.min(Number(squad.grenades) || 0, (squad.fighters || []).filter(f => f && f.hp !== 0).length);
        model.facts.push(`Расход: до ${Math.max(0, count)} гранат (по одной на бросающего).`);
        if (count <= 0) model.reasons.push('Нет гранат.');
        if (squad.effects && squad.effects.dynamic && squad.effects.dynamic.active) model.warnings.push('Динамит может ранить и убить собственного бойца.');
    }
    if (type === 'satchel' && mapActionEnemyIsDot(target)) {
        // ⚡ v13.238: связка по ДОТу — фиксированно 10 гранат, 60 %, часть выбирается в окне.
        const need = typeof DOT_SABOTAGE_GRENADES !== 'undefined' ? DOT_SABOTAGE_GRENADES : 10;
        model.facts.push(`Связка по ДОТу: ${need} гранат, успех 60 % (d10 5+). Амбразуру или дверь выберете в следующем окне. Промах — гранаты потрачены, ДОТ цел. Термит надёжнее.`);
        if ((Number(squad.grenades) || 0) < need) model.reasons.push(`Нужно ${need} гранат.`);
    } else if (type === 'satchel') {
        const count = extra == null ? 1 : Number(extra);
        if (!Number.isInteger(count) || count < 1 || count > (Number(squad.grenades) || 0)) model.reasons.push('Укажите доступное целое число гранат в связке.');
        else model.facts.push(`Базовый расход: ${count} гранат (до карточной экономии) · ${mapActionEnemyIsDot(target) ? count >= 3 ? 'подрыв двери ДОТа' : 'вывод амбразуры ДОТа' : `пробитие ${count * 7} мм при попадании`}.`);
    }
    if (type === 'molotovThrow') {
        model.facts.push('Расход: 1 бутылка КС. Попадание 5+, поджог техники 7+, ослепление 5–6; дальше 3 гексов — штраф.');
        if (!(typeof molotovBottlesStock === 'function' && molotovBottlesStock(squad) > 0)) model.reasons.push('Нет бутылок КС.');
    }
    // ⚡ v13.238: прицельный выстрел орудия по технике (долгое нажатие на кнопку).
    if (['ordnance', 'vehicle'].includes(type) && (target.armor || target.isVehicle) && typeof armorAimSpot === 'function') {
        const spot = armorAimSpot(extra);
        model.facts.push(spot.id === 'auto'
            ? 'Прицел: авто — локация попадания d6. Долгое нажатие на кнопку выстрела — башня/корпус/ходовая.'
            : `Прицел: ${spot.label.toLowerCase()} ${spot.penalty} к броску — ${spot.hint}.`);
    }
    if (type === 'sniperDriver' && typeof armorSniperDriverChanceText === 'function') {
        model.facts.push(`Выстрел по мехводу: ${armorSniperDriverChanceText()} — механик-водитель выбит, машина обездвижена.`);
    }
    if (type === 'panzerblinde') model.facts.push('Расход: 1 ослепляющая граната. d10 ≥ 6: техника не двигается и не стреляет две собственные фазы.');
    if (type === 'atGrenade') {
        model.facts.push('Расход: 1 кумулятивная винтовочная граната.');
        if (!(Number(squad.atRifleGrenades) > 0)) model.reasons.push('Нет кумулятивных винтовочных гранат.');
    }
    const effects = {
        smallArms: 'Попадания наносят урон пехоте; итог зависит от бросков, оружия и модификаторов.',
        sniper: 'Попадание: 3 урона одному бойцу; промах не наносит урона.',
        sniperDriver: 'Шанс 5 %: механик-водитель выбит, машина обездвижена; иначе патрон потрачен впустую.',
        suppressiveFire: 'Огонь на подавление: результат и потери определяются действующими правилами атаки.',
        coordinatedSuppressiveFollowup: 'Вторая цель подавляется без дополнительных затрат ОД и патронов.',
        melee: 'Вступление в рукопашную. Потери обеих сторон рассчитываются в конце хода.',
        ordnance: 'Урон от орудий/миномётов определяется оружием, бросками и типом цели.',
        vehicle: 'Попадание не гарантирует пробитие: учитываются локация, броня и оружие.'
    };
    if (effects[type]) model.facts.push(effects[type]);
    if (mapActionIsHexAreaAttackType(type)) model.warnings.push('Площадное действие может затронуть несколько отрядов в целевом гексе; скрытый состав не показывается.');
    if (mapActionEnemyIsDot(target)) model.warnings.push('Бетон защищает расчёт ДОТа. Результат зависит от амбразур, двери и выбранного средства атаки.');
    if (squad.camouflaged || squad.hidden) model.warnings.push('Атака может раскрыть вашу позицию.');
    if (squad.suppressed) model.warnings.push('Подавление/низкий дух ухудшают атаку.');
    if (smallAmmo || ordnanceAmmo) model.warnings.push('Лимиты выстрелов, состояние расчёта, дух и карточки повторно проверяются при выполнении.');
    model.warnings.push('Броски не выполнены. Точные попадания, потери и вероятность уничтожения здесь не рассчитываются.');
    model.ok = model.reasons.length === 0;
    return model;
}

// All preview-only state stays outside appData/saves and AI dispatch.
var playerAttackPreview = null;
function closeMapAttackPreview() {
    const dialog = document.getElementById('attackPreviewDialog');
    const old = playerAttackPreview; playerAttackPreview = null;
    if (dialog && dialog.open) dialog.close();
    if (old && old.returnFocus && old.returnFocus.isConnected) old.returnFocus.focus({ preventScroll: true });
}
// ⚡ v13.227: атака выполняется сразу по выбору цели — без окна «Перед атакой».
//    Окно показывается, только если атака сейчас невозможна (с причиной) или если
//    игрок сам включил «Подтверждать каждую атаку» в меню «☰ Ещё».
var ATTACK_CONFIRM_STORAGE_KEY = 'wargame.attackConfirm';
function attackConfirmEnabled() {
    try { return typeof localStorage !== 'undefined' && localStorage.getItem(ATTACK_CONFIRM_STORAGE_KEY) === '1'; } catch (e) { return false; }
}
function setAttackConfirmEnabled(enabled) {
    try {
        if (enabled) localStorage.setItem(ATTACK_CONFIRM_STORAGE_KEY, '1');
        else localStorage.removeItem(ATTACK_CONFIRM_STORAGE_KEY);
    } catch (e) {}
    syncAttackConfirmToggle();
    return attackConfirmEnabled();
}
function syncAttackConfirmToggle() {
    try {
        const enabled = attackConfirmEnabled();
        const menu = typeof document !== 'undefined' && document.getElementById ? document.getElementById('attackConfirmToggle') : null;
        if (menu) menu.checked = enabled;
        // ⚡ v13.244: синхронизируем переключатели, включая те, что в бою.
        document.querySelectorAll('[data-attack-confirm-toggle]').forEach(el => { el.checked = enabled; });
    } catch (e) {}
}
// Сколько гранат нужно в связке, чтобы пробить известную броню (7 мм за гранату).
function mapRecommendedSatchelCount(shooter, target) {
    const available = Math.max(0, Math.floor(Number(shooter && shooter.grenades) || 0));
    if (available < 1) return 1;
    if (target && typeof mapActionEnemyIsDot === 'function' && mapActionEnemyIsDot(target)) return Math.min(available, 3);
    const armor = (target && target.armor) || {};
    const plate = Number(armor.side ?? armor.front ?? armor.rear ?? armor.hull) || 0;
    const needed = plate > 0 ? Math.floor(plate / 7) + 1 : 1;
    return Math.max(1, Math.min(available, needed));
}
function mapPreviewTarget(enemyIdx) {
    const map = appData && appData.map;
    const pa = map && map.pendingMapAttack;
    const idx = mapActionSelectedIdx();
    if (!pa || idx < 0) return;
    closeMapAttackPreview();
    const shooter = appData.squads[idx], target = (map.enemySquads || [])[enemyIdx];
    const extra = pa.type === 'satchel' && pa.extra == null ? mapRecommendedSatchelCount(shooter, target) : pa.extra;
    // These are direct hex throws: the clicked enemy squad is the target. Never
    // interrupt them with the generic confirmation dialog / target-picker UI.
    if (['phosphorusGrenades', 'molotovBottles'].includes(pa.type)) {
        mapPickTarget(enemyIdx);
        return;
    }
    if (!attackConfirmEnabled()) {
        const model = buildMapAttackPreview(idx, enemyIdx, pa.type, extra);
        if (model.ok) {
            if (pa.type === 'satchel') {
                pa.extra = extra;
                try { log(`🧨 Связка: ${extra} гранат(ы) — подобрано по броне цели.`); } catch (e) {}
            }
            mapPickTarget(enemyIdx);
            return;
        }
    }
    playerAttackPreview = { map, pending: pa, shooter, target,
        pendingKey: JSON.stringify({type:pa.type,extra:pa.extra}), battleId: appData.currentBattleId, turn: typeof currentTurn !== 'undefined' ? currentTurn : null,
        weapon: map.selectedVehicleFireWeaponKey, idx, enemyIdx, extra, returnFocus: document.activeElement };
    renderMapAttackPreview();
}
try {
    if (typeof document !== 'undefined' && document) {
        if (document.readyState === 'loading' && typeof document.addEventListener === 'function') document.addEventListener('DOMContentLoaded', syncAttackConfirmToggle);
        else syncAttackConfirmToggle();
    }
} catch (e) {}
function renderMapAttackPreview(notice) {
    const state = playerAttackPreview; if (!state) return;
    let dialog = document.getElementById('attackPreviewDialog');
    if (!dialog) {
        dialog = document.createElement('dialog'); dialog.id = 'attackPreviewDialog';
        dialog.setAttribute('aria-labelledby', 'attackPreviewTitle');
        dialog.addEventListener('close', () => {
            if (dialog.open) return; // A previous close event can arrive after a new preview opened.
            const old = playerAttackPreview; playerAttackPreview = null;
            if (old && old.returnFocus && old.returnFocus.isConnected) old.returnFocus.focus({ preventScroll: true });
        });
        // ⚡ v13.267: нативный Escape шлёт cancel ДО blur/change числового инпута
        //    превью — без этой чистки change-обработчик успевал переоткрыть диалог
        //    с устаревшим state (гонка: диалог закрыт, но playerAttackPreview жив).
        dialog.addEventListener('cancel', () => {
            try { closeMapAttackPreview(); } catch (e) {}
        });
        document.body.appendChild(dialog);
    }
    const model = buildMapAttackPreview(state.idx, state.enemyIdx, state.pending.type, state.extra);
    state.signature = JSON.stringify({ model, own: state.shooter, modifiers: appData.modifiers });
    const add = (tag, text, parent = dialog) => { const el = document.createElement(tag); el.textContent = text; parent.appendChild(el); return el; };
    // Keep focused form controls alive: removing a number input during its change/
    // blur handler can synchronously re-enter rendering in Chromium/WebView.
    if (dialog.previewState !== state) {
        dialog.previewState = state; dialog.replaceChildren();
        add('h2', 'Перед атакой').id = 'attackPreviewTitle';
        add('h3', '').id = 'attackPreviewAction';
        add('p', '').id = 'attackPreviewNotice';
        add('ul', '').id = 'attackPreviewFacts';
        if (state.pending.type === 'satchel') {
            const label = add('label', 'Гранат в связке: ');
            const input = document.createElement('input'); input.type = 'number'; input.min = '1'; input.max = String(state.shooter.grenades || 0); input.value = String(state.extra);
            input.id = 'attackPreviewGrenades'; label.htmlFor = input.id; label.append(input);
            input.addEventListener('change', () => {
                if (playerAttackPreview !== state) return;
                state.extra = Number(input.value); renderMapAttackPreview();
            });
        }
        const warnings = add('ul', ''); warnings.id = 'attackPreviewWarnings'; warnings.className = 'attack-preview-warnings';
        const blocked = add('div', ''); blocked.id = 'attackPreviewReasons'; blocked.setAttribute('role', 'status');
        const actions = add('div', ''); actions.className = 'attack-preview-actions';
        const cancel = add('button', 'Назад к выбору цели', actions); cancel.type = 'button'; cancel.id = 'attackPreviewCancel'; cancel.addEventListener('click', closeMapAttackPreview);
        const confirm = add('button', 'Подтвердить атаку', actions); confirm.type = 'button'; confirm.id = 'attackPreviewConfirm';
        confirm.addEventListener('click', confirmMapAttackPreview);
    }
    // ⚡ v13.266 (п.1): эмблема действия картинкой (приложенные иконки),
    //    текст заголовка — def.label без ведущего emoji.
    const actionTitle = dialog.querySelector('#attackPreviewAction');
    const previewDef = typeof mapActionDefById === 'function' ? mapActionDefById(state.pending.type) : null;
    if (previewDef && typeof mapActionLabelHtml === 'function') actionTitle.innerHTML = mapActionLabelHtml(previewDef, state.shooter) || model.title;
    else actionTitle.textContent = model.title;
    const note = dialog.querySelector('#attackPreviewNotice'); note.textContent = notice || ''; note.hidden = !notice; note.setAttribute('role', 'status');
    [['attackPreviewFacts', model.facts], ['attackPreviewWarnings', model.warnings], ['attackPreviewReasons', model.reasons]].forEach(([id, lines]) => {
        const parent = dialog.querySelector('#' + id); parent.replaceChildren();
        lines.forEach(line => add(id === 'attackPreviewReasons' ? 'p' : 'li', line, parent));
    });
    dialog.querySelector('#attackPreviewConfirm').disabled = !model.ok;
    if (!dialog.open) { dialog.showModal(); dialog.querySelector('#attackPreviewCancel').focus(); }
}
function confirmMapAttackPreview() {
    const state = playerAttackPreview; if (!state) return;
    const map = appData && appData.map;
    // Identity checks prevent a stale preview from applying to a new battle/selection.
    if (map !== state.map || map.pendingMapAttack !== state.pending || JSON.stringify({type:state.pending.type,extra:state.pending.extra}) !== state.pendingKey || mapActionSelectedIdx() !== state.idx ||
        appData.squads[state.idx] !== state.shooter || map.enemySquads[state.enemyIdx] !== state.target ||
        map.selectedVehicleFireWeaponKey !== state.weapon || appData.currentBattleId !== state.battleId || (typeof currentTurn !== 'undefined' ? currentTurn : null) !== state.turn) {
        closeMapAttackPreview(); mapActionInfo('Обстановка изменилась. Выберите действие и цель заново.', '#e67e22'); return;
    }
    const fresh = buildMapAttackPreview(state.idx, state.enemyIdx, state.pending.type, state.extra);
    if (!fresh.ok || JSON.stringify({ model: fresh, own: state.shooter, modifiers: appData.modifiers }) !== state.signature) {
        renderMapAttackPreview('Обстановка изменилась — проверьте обновлённые данные перед подтверждением.'); return;
    }
    if (state.pending.type === 'satchel') state.pending.extra = state.extra;
    closeMapAttackPreview();
    // Existing execution path performs all gameplay/resource checks again.
    mapPickTarget(state.enemyIdx);
}

function operationalOrderConsequenceLines(unit, type, options) {
    const lines = [];
    if (options.targetHex) lines.push(`Целевой гекс: ${options.targetHex}.`);
    if (options.waypoints && options.waypoints.length) {
        lines.push(`Контрольных точек: ${options.waypoints.length}. Маршрут может измениться при новых препятствиях.`);
    }
    const behavior = { hold: 'закрепиться и ждать, огонь с 1 гекса', ignore: 'игнорировать', retreat: 'отойти на 3 гекса', engage: 'обстрелять', assault: 'штурмовать', skirmish: 'обходить, держать около 2 гексов' };
    if (options.behavior) lines.push(`При контакте: ${behavior[options.behavior] || options.behavior}.`);
    if (options.stealth) lines.push('Скрытное движение: темп ниже; незаметность не гарантирована.');
    if (options.startTimeMin != null) lines.push(`Назначенное время: ${formatOrderTime(options.startTimeMin)}. Выполнение начнётся не раньше доставки приказа.`);
    if (unit.embarkedInBtr && type !== 'disembark') lines.push('Выполнение ждёт отдельной высадки; приказ не высаживает десант автоматически.');
    if (['shoot', 'shoot_enemy', 'shoot_at', 'sector_fire', 'fire_at_will', 'attack', 'moving_fire'].includes(type)) lines.push('Дальность, видимость цели и боеприпасы проверяются при исполнении. Успех атаки не гарантирован.');
    if (type === 'artillery') lines.push('Обстрел расходует резерв артиллерийской поддержки; фактические попадания определяются при исполнении.');
    if (['dig_in', 'prep_positions', 'ambush'].includes(type)) lines.push('Подготовка позиций/размещение выполняются по действующим правилам после получения приказа.');
    lines.push('Оценка не учитывает скрытых противников, будущие бои и изменения связи. Отправка не означает немедленное исполнение.');
    return lines;
}
