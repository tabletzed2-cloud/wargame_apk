// ⚡ BUILD-МАРКЕР: v13.310
// Standalone preparation only. Campaign rosters are never reused as draft storage.
function standaloneMapEditable() {
    if (typeof onlineStandaloneSession === 'function' && onlineStandaloneSession()) return onlineStandaloneCanDraft() && ONLINE.role === 'p1';
    return typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle && !appData.currentBattleId &&
        !(appData.campaign && appData.campaign.online) && standaloneRosterEditable();
}
function standaloneApplyTerrain(grid, file, baseHexSize, zoomLevel) {
    if (!standaloneMapEditable()) return false;
    const entries = Object.entries(grid || {});
    if (!entries.length || entries.some(([key,cell]) => !/^\d+,\d+$/.test(key) || !cell || typeof cell !== 'object')) throw Error('Некорректная сетка карты');
    const extent = Math.max(...entries.flatMap(([key]) => key.split(',').map(Number))) + 1;
    if (extent > 60) throw Error('Карта слишком большая (максимум 60×60)');
    const occupied = Object.values(appData.map.grid || {}).some(cell => (cell.squadIds || []).length || (cell.enemySquadIds || []).length);
    if (occupied && !confirm('Заменить местность? Состав сторон сохранится, но отряды потребуется расставить заново.')) return false;
    // Terrain exports may contain foreign rosters and stale tactical contact history.
    const clean = {};
    entries.forEach(([key,cell]) => {
        clean[key] = {};
        ['type','types','level','variant','rotation','road','roads','markers'].forEach(field => {
            if (cell[field] !== undefined) clean[key][field] = deepCloneGameData(cell[field]);
        });
        clean[key].squadIds = []; clean[key].enemySquadIds = [];
    });
    const enemies = appData.map.enemySquads || [];
    appData.map = {grid:clean, enemySquads:enemies, centers:[], mode:'view', baseHexSize:Number(baseHexSize)>0?Number(baseHexSize):45,
        zoomLevel:Number(zoomLevel)>0?Number(zoomLevel):1, mapSize:extent, terrainFile:file};
    TACTICAL_MAP_SIZE = extent;
    [...appData.squads,...enemies].forEach(squad => { delete squad.hexPos; });
    initMap(); saveData(); redrawMap();
    if (typeof onlineStandaloneTerrainChanged === 'function') onlineStandaloneTerrainChanged();
    document.getElementById('mapInfo').textContent = `Карта «${file}» загружена. Состав сохранён; разместите отряды.`;
    return true;
}
function repairAirfMortarIcons(data) {
    const seen = new WeakSet(); let changed = 0;
    const visit = value => {
        if (!value || typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        if (value.faction === 'A.I.R.F.' && /Мином[её]т.*82/i.test(String(value.templateName || value.name || '')) &&
            ['images/штаб1.jpg','images/мин аирф 82.png'].includes(value.icon)) {
            const match = String(value.templateName || value.name).match(/№\s*([123])/);
            if (match) { value.icon = `images/мин аирф 82 ${match[1]}.png`; changed++; }
        }
        Object.values(value).forEach(visit);
    };
    visit(data); return changed;
}
// ⚡ v13.295 (п.4): в старых сохранениях «Пулемётный расчёт №5» голландцев
//    (2-й взвод 2-й пехотной роты) носит иконку шаблона «Пулеметный расчёт
//    №2» (mg-team-2.png): собственная иконка пресета «отделение пуль2.jpg»
//    раньше не применялась. Лечим совпадение по имени+шаблону+старой иконке.
function repairDutchMg5Icon(data) {
    const seen = new WeakSet(); let changed = 0;
    const visit = value => {
        if (!value || typeof value !== 'object' || seen.has(value)) return;
        seen.add(value);
        if (value.faction === 'BeVe' && value.name === 'Пулемётный расчёт №5' &&
            value.templateName === 'Пулеметный расчёт №2' &&
            value.icon === 'images/BeVe/mg-team-2.png') {
            value.icon = 'images/BeVe/отделение пуль2.jpg'; changed++;
        }
        Object.values(value).forEach(visit);
    };
    visit(data); return changed;
}
function battleBuilderUnits(side) {
    const draft = appData._battleBuilder ||= {player:[],enemy:[],serial:0};
    const roster = side === 'enemy' ? (appData.map.enemySquads || []) : appData.squads;
    const units = draft[side] ||= [];
    units.forEach(unit => { unit.squads = roster.filter(s => s.opUnitName === unit.name); });
    return units.filter(unit => unit.squads.length);
}
var battleBuilderCatalogCache = {};
function battleBuilderCatalog(faction) {
    const signature = JSON.stringify([BATTALION_PRESETS[faction],appData.templates]);
    if (battleBuilderCatalogCache[faction]?.signature === signature) return battleBuilderCatalogCache[faction].units;
    const supports = (BATTALION_PRESETS[faction]?.supportOptions || []).map(option => option.id);
    const battalion = generateBattalion(faction,supports);
    const out = [];
    (battalion?.units || []).forEach(unit => {
        if (unit.platoons) {
            unit.platoons.forEach(platoon => battleBuilderSplitsIntoSingles(platoon) ? out.push(...battleBuilderSingles(platoon)) : out.push(platoon));
            if (unit.hq) out.push({name:unit.hq.name,type:'hq',squads:[unit.hq]});
        }
        else if (battleBuilderSplitsIntoSingles(unit)) out.push(...battleBuilderSingles(unit));
        else if (unit.squads?.length) out.push(unit);
    });
    battleBuilderCatalogCache[faction] = {signature,units:out};
    return out;
}
// ⚡ v13.227: расчёты ДОТов, ПТО, 82-мм миномётов и бронетехника выбираются
//    поштучно — каждая позиция каталога = один расчёт / одна машина.
const BATTLE_BUILDER_SINGLE_TYPES = new Set(['dots','at_battery','mortar_battery','sau_battery','armored_vehicle_platoon','tank_platoon','btr_platoon']);
function battleBuilderIsArmorSquad(squad) {
    return !!(squad && (squad.armor || squad.isVehicle));
}
function battleBuilderSplitsIntoSingles(unit) {
    const squads = unit?.squads || [];
    if (!squads.length) return false;
    return BATTLE_BUILDER_SINGLE_TYPES.has(unit.type) || squads.every(battleBuilderIsArmorSquad);
}
function battleBuilderSingles(unit) {
    return (unit.squads || []).map(squad => ({name:squad.name,type:unit.type,squads:[squad],single:true,groupName:unit.name}));
}
function battleBuilderCategory(unit) {
    if (unit.squads.some(s => /ДОТ/.test(s.name))) return 'Укрепления';
    if (unit.squads.some(s => s.armor || s.isVehicle)) return 'Техника';
    if (isCardSelectableOpUnit(unit)) return 'Пехота';
    if (/hq/.test(unit.type)) return 'Штабы / снабжение';
    return 'Огневая поддержка';
}
function battleBuilderAdd(unit, side) {
    if (!standaloneRosterEditable() || !['player','enemy'].includes(side)) return false;
    if (typeof onlineStandaloneSession === 'function' && onlineStandaloneSession() && (side !== 'player' || unit.squads?.some(s=>s.faction !== onlineMe()?.faction))) return false;
    const draft = appData._battleBuilder ||= {player:[],enemy:[],serial:0};
    // ⚡ v13.295 (п.2): один и тот же юнит каталога нельзя брать дважды —
    //    повторное взятие того же взвода/расчёта под новым номером запрещено
    //    (напр., взятый 1-й взвод голландцев второй раз не добавляется).
    if (battleBuilderAddedCount(unit, side) > 0) {
        battleBuilderView.status = `⚠️ «${unit.name}» уже в составе — один и тот же юнит нельзя брать дважды.`;
        battleBuilderRefresh(); return false;
    }
    // ⚡ v13.302: тот же юнит, ранее добавленный песочницей из шаблонов
    //    (standaloneAddEnemyTemplate), билдером повторно не берётся.
    const sandboxKeys = new Set(((side === 'enemy' ? appData.map?.enemySquads : appData.squads) || [])
        .filter(s => s && s.sandboxTemplateKey).map(s => s.sandboxTemplateKey));
    if (sandboxKeys.size && (unit.squads || []).some(sq => sandboxKeys.has(`${sq.faction || ''}|${sq.templateName || sq.name || ''}`))) {
        battleBuilderView.status = `⚠️ «${unit.name}» уже в составе (добавлен из шаблонов) — один и тот же юнит нельзя брать дважды.`;
        battleBuilderRefresh(); return false;
    }
    const copy = deepCloneGameData(unit); copy.faction = copy.squads[0]?.faction;
    if (!copy.squads?.length) return false;
    if (!draft[side].length && side === 'player') selectedFaction = copy.faction;
    copy.name = `${unit.name} · ${side === 'enemy'?'П':'И'}${++draft.serial}`;
    delete copy.cardSelection;
    copy.catalogName = unit.name;
    copy.squads.forEach(squad => {
        squad.name += ` · ${draft.serial}`; squad.opUnitName = copy.name; squad.opSide = side;
        delete squad.hexPos; assignUniqueCrewKeys(squad);
        tacticalInitializeSquadMorale(squad,appData._tacticalMoraleStandaloneBattleId);
    });
    (draft[side] ||= []).push(copy);
    const roster = side === 'enemy' ? (appData.map.enemySquads ||= []) : appData.squads;
    roster.push(...copy.squads);
    if (side === 'player') copy.squads.forEach(squad => ensureAP(appData.squads.indexOf(squad)));
    // ⚡ v13.239: видимый отклик кнопки «Добавить» переживает перерисовку каталога.
    battleBuilderView.flash = {name: unit.name, side, until: Date.now() + 1600};
    battleBuilderView.status = `✓ Добавлено: «${unit.name}» → ${side === 'enemy' ? 'состав противника' : 'ваш состав'}`;
    battleBuilderRefresh(); return true;
}
function battleBuilderRemove(unit, side) {
    if (typeof onlineStandaloneSession === 'function' && onlineStandaloneSession() && side !== 'player') return false;
    if (!standaloneRosterEditable()) return false;
    const roster = side === 'enemy' ? appData.map.enemySquads : appData.squads;
    const indices = new Set(roster.flatMap((s,i) => s.opUnitName === unit.name ? [i] : []));
    // Do not remove an occupied carrier or its passenger during preparation.
    if (roster.some((squad,index) => {
        const passengers = [squad.embarkedSquadIndex,...(squad.embarkedAdditionalPassengers || [])].filter(Number.isInteger);
        return passengers.some(i => indices.has(i)) || (indices.has(index) && (squad.embarkedInBtr || passengers.length));
    })) { log('Сначала высадите десант из удаляемой группы.'); return false; }
    const reindex = new Map(); let next = 0;
    roster.forEach((s,i) => { if (!indices.has(i)) reindex.set(i,next++); });
    roster.forEach(squad => {
        if (Number.isInteger(squad.embarkedSquadIndex) && reindex.has(squad.embarkedSquadIndex)) squad.embarkedSquadIndex = reindex.get(squad.embarkedSquadIndex);
        if (Array.isArray(squad.btrIds)) squad.btrIds = squad.btrIds.filter(i=>reindex.has(i)).map(i=>reindex.get(i));
        if (Array.isArray(squad.embarkedAdditionalPassengers)) squad.embarkedAdditionalPassengers = squad.embarkedAdditionalPassengers.filter(i=>reindex.has(i)).map(i=>reindex.get(i));
    });
    const field = side === 'enemy' ? 'enemySquadIds':'squadIds';
    Object.values(appData.map.grid || {}).forEach(cell => { cell[field] = (cell[field] || []).filter(i => reindex.has(i)).map(i => reindex.get(i)); });
    if (side === 'enemy') { appData.map.enemySquads = roster.filter((s,i) => !indices.has(i)); appData.map.selectedEnemyMoveIdx = null; }
    else {
        appData.squads = roster.filter((s,i) => !indices.has(i));
        const old = actionPoints; actionPoints = {}; reindex.forEach((to,from) => { if (old[from]) actionPoints[to] = old[from]; });
        currentSquad = null; currentSquadIndex = -1; appData.map.selectedMoveSquadIdx = null;
    }
    appData.activeCards = (appData.activeCards || []).filter(c => !(c.opUnitName === unit.name && (c.opSide || 'player') === side));
    battleBuilderRefresh(); return true;
}
function battleBuilderRefresh() {
    renderBattleBuilder(); renderSquadSelector(); updateEnemySquadDropdown(); refreshSquadToPlaceDropdown();
    saveData(); updateUI(); redrawMap();
}
// Draft validation is pure with respect to roster/card effects; shared by the UI and tests.
function battleBuilderValidateCards(unit, side, names) {
    if (typeof onlineStandaloneSession === 'function' && onlineStandaloneSession() && side !== 'player') throw Error('Карточки противника выбирает его игрок');
    if (!standaloneRosterEditable() || !battleBuilderUnits(side).includes(unit) || unit.cardSelection?.done || !isCardSelectableOpUnit(unit)) throw Error('Выбор карт этого взвода закрыт');
    if (new Set(names).size !== names.length) throw Error('Карта выбрана дважды');
    const entries = getFactionScopedCardEntries(getUnitCardFactionContext(unit));
    const selected = names.map(name => entries.find(item => item.card.name === name));
    if (selected.some(item => !item || (item.card.type || 'bonus') !== 'bonus' || !isCardAvailableToUnit(item.card,unit,unit.squads))) throw Error('Недоступная карта');
    if (selected.some(item => typeof isCardPlayableInTacticalBattle === 'function' && !isCardPlayableInTacticalBattle(item.card))) throw Error('Карта без тактического эффекта недоступна');
    if (selected.length > cardDraftBonusLimit(names,unit)) throw Error('Превышен лимит карт взвода');
    const counts = new Map();
    battleBuilderUnits(side).forEach(other => (other.cardSelection?.cards || []).forEach(card => {
        if (card.type !== 'negative') counts.set(card.name,(counts.get(card.name)||0)+1);
    }));
    if (names.some(name => (counts.get(name)||0)>=3)) throw Error('Лимит стороны: три экземпляра бонусной карты');
    return {selected,counts};
}
async function battleBuilderCommitCards(unit, side, names) {
    const {selected,counts} = battleBuilderValidateCards(unit,side,names);
    const targets = {};
    for (const item of selected) {
        const spec = getCardTargetSpec(item.card.name);
        if (!spec) continue;
        const candidates = getCardTargetCandidates(item.card.name,unit.squads);
        if (candidates.length < spec.count) throw Error('Недостаточно целей карты');
        const choice = await showCardTargetDialog(item.card,candidates,spec.count);
        if (!choice) return false;
        targets[item.card.name] = choice;
    }
    // Revalidate after asynchronous target choices; no half-applied resource changes.
    battleBuilderValidateCards(unit,side,names);
    const assigned = selected.slice();
    if (cardSelectionNeedsDebuff(selected.length,selected,unit)) {
        const extra = getRandomFourthCardForUnit(unit,unit.squads,names,counts);
        if (!extra) throw Error('Нет доступной случайной карты');
        assigned.push({...extra,automaticFourthCard:true});
    }
    const live = unit.squads.slice(), roster = side === 'enemy' ? appData.map.enemySquads : appData.squads;
    assigned.forEach(item => applyCardToPlatoon(item.card,item.faction,unit,live,targets[item.card.name] || [],{initial:true,side}));
    live.forEach(squad => {
        squad.opUnitName = unit.name; squad.opSide = side;
        if (!roster.includes(squad)) { squad.name += ` · ${unit.name}`; roster.push(squad); if (side === 'player') ensureAP(roster.length-1); }
    });
    unit.cardSelection = {done:true,version:1,cards:assigned.map(item => ({name:item.card.name,faction:item.faction,type:item.card.type || 'bonus',automaticFourthCard:!!item.automaticFourthCard})),targets};
    assigned.forEach(item => appData.activeCards.push({...deepCloneGameData(item.card),faction:item.faction,opUnitName:unit.name,opSide:side,active:true}));
    battleBuilderRefresh(); return true;
}
// ⚡ v13.226: выбор карт взвода в одиночном бою выглядит как в кампании —
//    карточки с изображением, бейджем типа, описанием и эффектом; выбранные
//    подсвечиваются золотом (.card-item.selected). Внутри каждой карточки —
//    настоящий (визуально скрытый) чекбокс: клавиатура и скринридеры работают,
//    а проверка лимитов осталась в battleBuilderValidateCards().
function battleBuilderSideCardCounts(side, exceptUnit) {
    const counts = new Map();
    battleBuilderUnits(side).forEach(other => {
        if (other === exceptUnit) return;
        (other.cardSelection?.cards || []).forEach(card => {
            if (card.type !== 'negative') counts.set(card.name,(counts.get(card.name)||0)+1);
        });
    });
    return counts;
}
function battleBuilderCardEntries(unit) {
    return getFactionScopedCardEntries(getUnitCardFactionContext(unit)).filter(item =>
        (item.card.type || 'bonus') === 'bonus' && isCardAvailableToUnit(item.card,unit,unit.squads) &&
        !(typeof isCardPlayableInTacticalBattle === 'function' && !isCardPlayableInTacticalBattle(item.card)));
}
function battleBuilderCardElement(item, sideLimitReached) {
    const card = item.card;
    const label = document.createElement('label');
    label.className = 'card-item selectable battle-builder-card' + (sideLimitReached ? ' not-selectable' : '');
    label.dataset.name = card.name; label.dataset.cardType = 'bonus';
    const check = document.createElement('input'); check.type = 'checkbox'; check.value = card.name;
    check.className = 'battle-builder-card-check'; check.disabled = !!sideLimitReached;
    label.append(check);
    if (card.icon) {
        const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
        img.src = typeof safeImageUrl === 'function' ? safeImageUrl(card.icon) : String(card.icon);
        img.addEventListener('error', () => { img.style.display = 'none'; });
        label.append(img);
    }
    const info = document.createElement('div'); info.className = 'card-info';
    const h4 = document.createElement('h4');
    const badge = document.createElement('span'); badge.className = 'card-type-badge bonus'; badge.textContent = 'Бонус';
    const small = document.createElement('small'); small.textContent = ` [${item.faction === '_global' ? 'Общие' : item.faction}]`;
    h4.append(badge, document.createTextNode(' ' + card.name), small);
    info.append(h4);
    if (card.desc) { const desc = document.createElement('div'); desc.className = 'desc'; desc.textContent = card.desc; info.append(desc); }
    if (card.effect) { const eff = document.createElement('div'); eff.className = 'effect'; eff.textContent = 'Эффект: ' + card.effect; info.append(eff); }
    if (sideLimitReached) { const n = document.createElement('div'); n.className = 'battle-builder-card-note'; n.textContent = 'Лимит стороны исчерпан (3 экземпляра)'; info.append(n); }
    const mark = document.createElement('span'); mark.className = 'battle-builder-card-mark'; mark.setAttribute('aria-hidden','true'); mark.textContent = '✓';
    label.append(info, mark);
    return {label, check};
}
async function battleBuilderCards(unit,side) {
    const dialog = document.createElement('dialog'); dialog.className = 'battle-builder-dialog battle-builder-card-dialog';
    const heading = document.createElement('h3'); heading.textContent = '🃏 Карточки · '+unit.name; dialog.append(heading);
    const info = document.createElement('p'); info.className = 'battle-builder-card-help';
    info.textContent = `Нажмите на карточку, чтобы выбрать её. До ${cardDraftBonusLimit([],unit)} бонусов; полный выбор добавляет случайную карту. «Комиссар» / «Торговый дух» изменяют лимит. Не более трёх экземпляров бонуса на сторону. Выбор закрепляется за взводом до конца боя.`;
    dialog.append(info);
    const counter = document.createElement('p'); counter.className = 'battle-builder-card-counter'; counter.setAttribute('aria-live','polite'); dialog.append(counter);
    const list = document.createElement('div'); list.className = 'battle-builder-card-list'; dialog.append(list);
    const sideCounts = battleBuilderSideCardCounts(side, unit);
    const checks = [];
    const entries = battleBuilderCardEntries(unit);
    entries.forEach(item => {
        const {label, check} = battleBuilderCardElement(item, (sideCounts.get(item.card.name)||0) >= 3);
        list.append(label); checks.push(check);
    });
    if (!entries.length) { const none = document.createElement('p'); none.textContent = 'Для этого взвода нет доступных бонусных карт.'; list.append(none); }
    const error = document.createElement('p'); error.setAttribute('role','status'); error.className = 'battle-builder-card-error';
    const selectedNames = () => checks.filter(c=>c.checked).map(c=>c.value);
    const sync = () => {
        const names = selectedNames(), limit = cardDraftBonusLimit(names,unit);
        checks.forEach(c => c.closest('.card-item').classList.toggle('selected', c.checked));
        const bonus = names.length >= limit && !names.includes('Торговый дух') ? ' + случайная карта' : '';
        counter.textContent = `Выбрано: ${names.length} из ${limit}${bonus}`;
    };
    checks.forEach(check => check.addEventListener('change', () => {
        const names = selectedNames();
        if (check.checked && names.length > cardDraftBonusLimit(names,unit)) {
            check.checked = false;
            error.textContent = `Лимит взвода — ${cardDraftBonusLimit(selectedNames(),unit)} карт(ы). Снимите выбор с другой карточки.`;
        } else if (!check.checked && selectedNames().length > cardDraftBonusLimit(selectedNames(),unit)) {
            // Снятие «Комиссара»/«Торгового духа» уменьшает лимит — лишний выбор снимаем с конца.
            while (selectedNames().length > cardDraftBonusLimit(selectedNames(),unit)) {
                const last = checks.filter(c=>c.checked).pop(); if (!last) break; last.checked = false;
            }
            error.textContent = 'Лимит уменьшился — лишняя карточка снята.';
        } else error.textContent = '';
        sync();
    }));
    sync();
    dialog.append(error);
    const actions = document.createElement('div'); actions.className = 'battle-builder-card-actions';
    const apply = document.createElement('button'); apply.textContent = 'Закрепить карты'; apply.type = 'button'; apply.className = 'battle-builder-card-apply';
    apply.onclick = async () => {
        apply.disabled = true;
        try {
            // Target picker uses its own native dialog. Close this one first.
            dialog.close();
            if (await battleBuilderCommitCards(unit,side,selectedNames())) dialog.remove();
            else dialog.showModal();
        } catch(e) { error.textContent = e.message; dialog.showModal(); }
        finally { apply.disabled = false; }
    };
    const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Отмена'; cancel.onclick = () => {dialog.close();dialog.remove();};
    actions.append(apply,cancel); dialog.append(actions); document.body.append(dialog); dialog.showModal();
}
var battleBuilderView = {side:'player',faction:null,category:'Все',search:'',pane:'catalog'};
function battleBuilderDefaultFaction(side) {
    const own = selectedFaction === 'A.I.R.F.' ? 'A.I.R.F.' : 'BeVe';
    return side === 'enemy' ? (own === 'BeVe' ? 'A.I.R.F.' : 'BeVe') : own;
}
function renderBattleBuilder() {
    const root = document.getElementById('battleBuilder');
    if (!root) return;
    root.hidden = !standaloneRosterEditable();
    if (root.hidden) return;
    const view = battleBuilderView;
    const online = typeof onlineStandaloneSession === 'function' && onlineStandaloneSession();
    if (online) {view.side='player';view.faction=onlineMe()?.faction;}
    if (!view.faction) view.faction = selectedFaction === 'A.I.R.F.' ? 'A.I.R.F.':'BeVe';
    // Keep inputs and scroll position stable while filtering/adding repeated groups.
    if (!root.firstChild) {
        const title=document.createElement('h3');title.textContent='Конструктор сторон — взводы; ДОТы, ПТО, миномёты 82 мм и техника — поштучно';root.append(title);
        const controls=document.createElement('div');controls.className='battle-builder-controls';root.append(controls);
        const select=(id,label,options,fn)=>{
            const wrap=document.createElement('label');wrap.textContent=label+' ';
            const el=document.createElement('select');el.id=id;options.forEach(([value,text])=>{const opt=document.createElement('option');opt.value=value;opt.textContent=text;el.append(opt);});
            el.onchange=()=>fn(el.value);wrap.append(el);controls.append(wrap);return el;
        };
        select('battleBuilderSide','Сторона',[['player','Игрок'],['enemy','Противник']],value=>{
            // ⚡ v13.239: в мастере одиночного боя «Сторона» = шаг 1 (свои) / шаг 2 (противник).
            if(typeof standaloneWizardActive==='function' && standaloneWizardActive()){if(!standaloneWizardGo(value))document.getElementById('battleBuilderSide').value=view.side;return;}
            view.side=value;view.faction=battleBuilderDefaultFaction(value);renderBattleBuilder();});
        select('battleBuilderFaction','Фракция',[['BeVe','BeVe'],['A.I.R.F.','A.I.R.F.']],value=>{view.faction=value;renderBattleBuilder();});
        select('battleBuilderCategory','Категория',['Все','Пехота','Техника','Огневая поддержка','Укрепления','Штабы / снабжение'].map(x=>[x,x]),value=>{view.category=value;renderBattleBuilder();});
        const search=document.createElement('input');search.type='search';search.id='battleBuilderSearch';search.placeholder='Поиск взвода, расчёта или машины';search.setAttribute('aria-label','Поиск подразделения');search.oninput=()=>{view.search=search.value;renderBattleBuilder();};controls.append(search);
        const panes=document.createElement('div');panes.className='battle-builder-pane-buttons';
        [['catalog','Каталог'],['force','Выбранный состав']].forEach(([pane,text])=>{
            const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=()=>{view.pane=pane;renderBattleBuilder();};b.dataset.pane=pane;panes.append(b);
        });root.append(panes);
        const columns=document.createElement('div');columns.className='battle-builder-columns';
        for(const id of ['battleBuilderCatalog','battleBuilderForce']){const el=document.createElement('section');el.id=id;columns.append(el);}root.append(columns);
    }
    root.dataset.pane=view.pane;
    root.querySelectorAll('[data-pane] button, button[data-pane]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.pane===view.pane)));
    document.getElementById('battleBuilderSide').disabled=online;document.getElementById('battleBuilderFaction').disabled=online;
    document.getElementById('battleBuilderSide').value=view.side;document.getElementById('battleBuilderFaction').value=view.faction;
    const catalog=document.getElementById('battleBuilderCatalog'),force=document.getElementById('battleBuilderForce');const scroll=catalog.scrollTop;catalog.replaceChildren();force.replaceChildren();
    const addButton=(parent,text,fn)=>{const b=document.createElement('button');b.type='button';b.textContent=text;b.onclick=fn;parent.append(b);return b;};
    const units=battleBuilderUnits(view.side),roster=view.side==='enemy'?appData.map.enemySquads:appData.squads;
    const catalogUnits=battleBuilderCatalog(view.faction).filter(unit=>(view.category==='Все' || battleBuilderCategory(unit)===view.category) && (unit.name+' '+unit.squads.map(s=>s.name).join(' ')).toLocaleLowerCase().includes(view.search.toLocaleLowerCase()));
    const flash=view.flash && view.flash.until>Date.now() && view.flash.side===view.side ? view.flash.name : null;
    catalogUnits.forEach(unit=>{
        const row=document.createElement('article');row.className='battle-builder-row';
        const head=document.createElement('div');head.className='battle-builder-row-head';
        head.append(battleBuilderIcon(unit));
        const titleBox=document.createElement('div');titleBox.className='battle-builder-row-title';
        const name=document.createElement('strong');name.textContent=unit.name;titleBox.append(name);
        const count=document.createElement('p');
        if(unit.single){row.classList.add('battle-builder-single');count.textContent=`${battleBuilderIsArmorSquad(unit.squads[0])?'1 машина':'1 расчёт'} · ${unit.squads[0].fighters.length} бойцов · ${battleBuilderCategory(unit)} · из «${unit.groupName}»`;}
        else count.textContent=`${unit.squads.length} отр. · ${unit.squads.reduce((n,s)=>n+s.fighters.length,0)} бойцов · ${battleBuilderCategory(unit)}`;
        titleBox.append(count);
        const added=battleBuilderAddedCount(unit,view.side);
        if(added){const badge=document.createElement('span');badge.className='battle-builder-added-badge';badge.textContent=`✓ В составе: ${added}`;titleBox.append(badge);row.classList.add('is-in-force');}
        head.append(titleBox);row.append(head);
        if(!unit.single)row.append(battleBuilderSquadDetails(unit,'Состав'));
        const add=addButton(row,unit.single?'Добавить (поштучно)':'Добавить взвод / группу',event=>{
            const button=event&&event.currentTarget;
            if(button){button.classList.add('is-pressed');}
            battleBuilderAdd(unit,view.side);
        });
        add.className='battle-builder-add';
        // ⚡ v13.295 (п.2): уже взятый юнит повторно не добавляется — кнопка недоступна.
        if(added){add.disabled=true;add.title='Этот юнит уже в составе — повторно взять его нельзя';if(flash!==unit.name)add.textContent='✓ Уже в составе';}
        if(flash===unit.name){add.classList.add('is-added');add.textContent=`✓ Добавлено (${added})`;add.setAttribute('aria-label',(unit.single?'Добавить (поштучно)':'Добавить взвод / группу')+' — уже добавлено '+added);}
        catalog.append(row);
    });
    if(!catalogUnits.length)catalog.textContent='Нет подразделений по этим фильтрам.';
    if(flash){clearTimeout(battleBuilderView.flashTimer);battleBuilderView.flashTimer=setTimeout(()=>{if(battleBuilderView.flash && battleBuilderView.flash.until<=Date.now()+50){battleBuilderView.flash=null;renderBattleBuilder();}},Math.max(0,view.flash.until-Date.now())+60);}
    const summary=document.createElement('h4');summary.textContent=`${view.side==='enemy'?'Противник':'Ваш состав'}: ${units.length} групп · ${roster.length} отрядов`;force.append(summary);
    units.forEach(unit=>{
        const row=document.createElement('article');row.className='battle-builder-row';
        const head=document.createElement('div');head.className='battle-builder-row-head';head.append(battleBuilderIcon(unit));
        const name=document.createElement('strong');name.textContent=unit.name;head.append(name);row.append(head);
        row.append(battleBuilderSquadDetails(unit,`Состав · ${unit.squads.length} отр.`));
        if(unit.cardSelection?.done){const text=document.createElement('p');text.textContent='Карты: '+(unit.cardSelection.cards.map(c=>c.name).join(', ')||'без карт');row.append(text);}
        else if(isCardSelectableOpUnit(unit))addButton(row,'Выбрать карты взвода',()=>battleBuilderCards(unit,view.side)).className='battle-builder-cards-btn';
        addButton(row,unit.squads.length===1?'Убрать':'Убрать группу',()=>battleBuilderRemove(unit,view.side));force.append(row);
    });
    if(!units.length){const empty=document.createElement('p');empty.className='battle-builder-empty';empty.textContent=view.side==='enemy'?'Добавьте подразделения противника из каталога слева.':'Добавьте свои подразделения из каталога слева.';force.append(empty);}
    if(roster.some(s=>!units.some(u=>u.name===s.opUnitName))){const note=document.createElement('p');note.textContent='Есть ранее добавленные отдельные отряды; они сохранены. Поштучный список доступен ниже / в настройке противника.';force.append(note);}
    const forcePane=root.querySelector('button[data-pane="force"]');if(forcePane)forcePane.textContent=`Выбранный состав (${units.length})`;
    let status=document.getElementById('battleBuilderStatus');
    if(!status){status=document.createElement('p');status.id='battleBuilderStatus';status.setAttribute('role','status');status.setAttribute('aria-live','polite');root.querySelector('.battle-builder-columns').before(status);}
    status.textContent=view.status||'';status.hidden=!view.status;
    catalog.scrollTop=scroll;
    if (typeof standaloneWizardRender === 'function') standaloneWizardRender();
}
// ⚡ v13.239: иконка подразделения в каталоге и составе (своя картинка взвода или первого отряда).
function battleBuilderIconUrl(unit) {
    const raw = unit && (unit.icon || (unit.squads || []).map(s => s && s.icon).find(Boolean));
    if (!raw) return '';
    return typeof safeImageUrl === 'function' ? safeImageUrl(raw) : String(raw);
}
function battleBuilderFallbackEmoji(unit) {
    const cat = battleBuilderCategory(unit);
    return cat === 'Техника' ? '🛡️' : cat === 'Укрепления' ? '🏰' : cat === 'Пехота' ? '🪖' : cat === 'Штабы / снабжение' ? '📦' : '💣';
}
function battleBuilderIcon(unit) {
    const box = document.createElement('span'); box.className = 'battle-builder-icon'; box.setAttribute('aria-hidden', 'true');
    const url = battleBuilderIconUrl(unit);
    const fallback = () => { box.replaceChildren(); box.textContent = battleBuilderFallbackEmoji(unit); box.classList.add('is-fallback'); };
    if (url) {
        const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async'; img.src = url;
        img.addEventListener('error', fallback, { once: true });
        box.append(img);
    } else fallback();
    return box;
}
function battleBuilderSquadDetails(unit, label) {
    const details = document.createElement('details'), summary = document.createElement('summary');
    summary.textContent = label; details.append(summary);
    unit.squads.forEach(s => {
        const line = document.createElement('div'); line.className = 'battle-builder-squad-line';
        if (s.icon) {
            const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy';
            img.src = typeof safeImageUrl === 'function' ? safeImageUrl(s.icon) : String(s.icon);
            img.addEventListener('error', () => { img.remove(); }, { once: true });
            line.append(img);
        }
        line.append(document.createTextNode(s.name)); details.append(line);
    });
    return details;
}
function battleBuilderAddedCount(unit, side) {
    return battleBuilderUnits(side).filter(u => u.catalogName ? u.catalogName === unit.name : String(u.name).startsWith(unit.name + ' · ')).length;
}
if (typeof appData !== 'undefined' && (repairAirfMortarIcons(appData) || repairDutchMg5Icon(appData))) saveData();

// ==================== v13.227: ПОБЕДА В ОДИНОЧНОМ БОЮ ====================
// Когда все отряды противника уничтожены, сдались или ушли с карты, игрок сразу
// получает уведомление (один раз) и кнопку «🏆 Завершить бой» на панели боя.
function standaloneVictoryApplicable() {
    if (typeof inStandaloneBattle === 'undefined' || !inStandaloneBattle) return false;
    if (!appData || appData.currentBattleId) return false;
    if (appData.campaign && appData.campaign.standaloneOnline) return false;
    if (!(appData._standaloneSetup && appData._standaloneSetup.started)) return false;
    return ((appData.map && appData.map.enemySquads) || []).length > 0;
}
function standaloneVictoryAchieved() {
    if (!standaloneVictoryApplicable() || typeof tacticalUnresolvedEnemies !== 'function') return false;
    return tacticalUnresolvedEnemies().length === 0;
}
function standaloneVictorySummary() {
    const enemies = (appData.map && appData.map.enemySquads) || [];
    const out = { destroyed: 0, surrendered: 0, fled: 0, total: enemies.length, enemiesLeft: 0, ownSquads: 0, ownLost: 0, ownFighters: 0, ownFightersLost: 0 };
    enemies.forEach(e => {
        if (!e) return;
        if (e.isSurrendered || e.status === 'surrendered') out.surrendered++;
        else if (e.isRetreated || e.status === 'retreated') out.fled++;
        else out.destroyed++;
    });
    out.enemiesLeft = (typeof tacticalUnresolvedEnemies === 'function') ? tacticalUnresolvedEnemies().length : 0;
    (appData.squads || []).forEach(s => {
        if (!s) return;
        out.ownSquads++;
        const fighters = (s.fighters || []).filter(Boolean);
        const dead = fighters.filter(f => Number(f.hp) <= 0).length;
        out.ownFighters += fighters.length; out.ownFightersLost += dead;
        if (s.isDestroyed || (fighters.length && dead === fighters.length)) out.ownLost++;
    });
    return out;
}
function standaloneSyncVictoryButton() {
    const btn = document.getElementById('btnFinishStandaloneBattle');
    if (btn) btn.style.display = (standaloneVictoryAchieved() || standaloneDefeatAchieved()) ? 'inline-block' : 'none';
}
// Вызывается из updateTacticalTurnUI(): после каждой атаки, хода ИИ и смены фазы.
function standaloneCheckVictory() {
    standaloneSyncVictoryButton();
    if (!standaloneVictoryAchieved()) return false;
    const map = appData.map;
    if (map.standaloneVictoryShown) return true;
    map.standaloneVictoryShown = true;
    map.standaloneResult = 'victory';
    const sum = standaloneVictorySummary();
    try { log(`🏆 ПОБЕДА! Противник разгромлен: уничтожено ${sum.destroyed}, сдалось ${sum.surrendered}, бежало ${sum.fled}.`); } catch (e) {}
    try { if (typeof saveData === 'function') saveData(); } catch (e) {}
    showStandaloneVictoryDialog(sum);
    return true;
}
// ⚡ v13.308: зеркало победы — поражение в одиночном бою с ботом.
//    Когда все свои отряды выведены из боя (уничтожены/сдались/ушли с карты),
//    бой завершается поражением, а не висит бесконечно: раньше проверки
//    поражения не существовало — после разгрома своих оставался только
//    бесконечный цикл пустых фаз противника.
function standaloneDefeatAchieved() {
    if (!standaloneVictoryApplicable()) return false;
    const own = appData.squads || [];
    if (!own.length || typeof tacticalUnresolvedOwnSquads !== 'function') return false;
    if (tacticalUnresolvedOwnSquads().length > 0) return false;
    // ⚡ v13.308: командный ретрит живого отряда — не поражение (бой завершает ретрит-флоу).
    if (typeof tacticalOwnCommandRetreatedAlive === 'function' && tacticalOwnCommandRetreatedAlive()) return false;
    // Одновременное взаимное уничтожение уже засчитано как победа выше.
    return typeof tacticalUnresolvedEnemies !== 'function' || tacticalUnresolvedEnemies().length > 0;
}
function standaloneCheckDefeat() {
    standaloneSyncVictoryButton();
    if (!standaloneDefeatAchieved()) return false;
    const map = appData.map;
    if (map.standaloneVictoryShown || map.standaloneDefeatShown) return true;
    map.standaloneDefeatShown = true;
    map.standaloneResult = 'defeat';
    const sum = standaloneVictorySummary();
    try { log(`💀 ПОРАЖЕНИЕ! Все ваши отряды выведены из боя — противник удержал поле боя (осталось отрядов врага: ${sum.enemiesLeft}).`); } catch (e) {}
    try { if (typeof saveData === 'function') saveData(); } catch (e) {}
    showStandaloneVictoryDialog(sum, true);
    return true;
}
function showStandaloneVictoryDialog(sum, defeated) {
    if (typeof document === 'undefined') return null;
    sum = sum || standaloneVictorySummary();
    let dlg = document.getElementById('standaloneVictoryDialog');
    if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'standaloneVictoryDialog';
        dlg.setAttribute('aria-labelledby', 'standaloneVictoryTitle');
        document.body.append(dlg);
    }
    dlg.replaceChildren();
    const h = document.createElement('h2'); h.id = 'standaloneVictoryTitle'; h.textContent = defeated ? '💀 Поражение!' : '🏆 Победа!'; dlg.append(h);
    const lead = document.createElement('p'); lead.textContent = defeated
        ? 'Все ваши отряды уничтожены, сдались или бежали с поля боя.'
        : 'Все отряды противника уничтожены, сдались или бежали с поля боя.'; dlg.append(lead);
    const list = document.createElement('ul');
    [
        defeated
            ? `Противник удержал поле боя: осталось ${sum.enemiesLeft} отр. из ${sum.total} (уничтожено ${sum.destroyed}, сдалось ${sum.surrendered}, бежало ${sum.fled}).`
            : `Противник: ${sum.total} отр. — уничтожено ${sum.destroyed}, сдалось ${sum.surrendered}, бежало ${sum.fled}.`,
        `Ваши потери: ${sum.ownFightersLost} из ${sum.ownFighters} бойцов; отрядов потеряно ${sum.ownLost} из ${sum.ownSquads}.`,
        `Ход боя: ${appData.currentTurn || (typeof currentTurn !== 'undefined' ? currentTurn : 1)}.`
    ].forEach(text => { const li = document.createElement('li'); li.textContent = text; list.append(li); });
    dlg.append(list);
    // ⚡ v13.304 (замечание 4): полная сводка потерь обеих сторон — выжило /
    //    погибло / сдалось / бежало и уничтоженная техника.
    if (typeof battleLossesSummaryForSquads === 'function' && typeof battleLossesSideHtml === 'function') {
        const wrap = document.createElement('div');
        const ownLosses = battleLossesSummaryForSquads(appData.squads || []);
        const foeLosses = battleLossesSummaryForSquads(((appData.map && appData.map.enemySquads) || []));
        wrap.innerHTML = '<h3>Потери сторон</h3>' +
            '<div><b>Вы:</b>' + battleLossesSideHtml(ownLosses) + '</div>' +
            '<div style="margin-top:6px"><b>Противник:</b>' + battleLossesSideHtml(foeLosses) + '</div>';
        dlg.append(wrap);
    }
    const actions = document.createElement('div'); actions.className = 'attack-preview-actions';
    const finish = document.createElement('button'); finish.type = 'button'; finish.id = 'standaloneVictoryFinish'; finish.textContent = '🏁 Завершить бой и выйти в меню';
    finish.onclick = () => standaloneFinishBattle();
    const stay = document.createElement('button'); stay.type = 'button'; stay.id = 'standaloneVictoryStay'; stay.textContent = '🗺️ Остаться на карте';
    stay.onclick = () => { try { dlg.close(); } catch (e) { dlg.removeAttribute('open'); } standaloneSyncVictoryButton(); };
    actions.append(finish, stay); dlg.append(actions);
    try { if (!dlg.open) dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); }
    try { finish.focus(); } catch (e) {}
    return dlg;
}
function standaloneFinishBattle() {
    // ⚡ v13.250 (замечания 4/9): в обучении бой не завершается, пока не
    //    пройдены все шаги обучения. Окно итогов боя в обучении не
    //    показывается — только сообщение «обучение завершено».
    if (appData && appData._trainingMode && trainingGuide) {
        const lastIdx = (typeof TRAINING_STEPS !== 'undefined' ? TRAINING_STEPS.length : 1) - 1;
        if (trainingGuide.idx < lastIdx) {
            const remaining = (typeof TRAINING_STEPS !== 'undefined' ? TRAINING_STEPS.length : 1) - trainingGuide.idx;
            const msg = `🎓 Обучение ещё не завершено: осталось пройти ${remaining} шаг(ов) обучения. Пройдите все шаги гидa, прежде чем бой завершится.`;
            try { log(msg); } catch (e) {}
            return false;
        }
        // Все шаги пройдены/пропущены и враги уничтожены — завершаем
        //    обучение: сообщение, сброс гидa и выход в меню (без окна итогов).
        try {
            if (typeof renderTrainingGuide === 'function') {
                trainingGuide.idx = (typeof TRAINING_STEPS !== 'undefined' ? TRAINING_STEPS.length : 1) - 1;
                renderTrainingGuide();
            }
            log('🎓 Обучение завершено: пройдены все шаги и все враги уничтожены. Бой окончен.');
        } catch (e) { console.warn('training completion:', e); }
        try { if (typeof closeTraining === 'function') closeTraining(); } catch (e) {}
        if (appData) appData.lastSession = null;
        const btn = document.getElementById('btnFinishStandaloneBattle');
        if (btn) btn.style.display = 'none';
        if (typeof exitToMainMenu === 'function') exitToMainMenu();
        return true;
    }
    // ⚡ v13.308: завершить можно и после поражения (все свои выведены) —
    //    раньше кнопка упиралась в проверку только победы и бой не закрывался.
    if (!standaloneVictoryAchieved() && !standaloneDefeatAchieved()) {
        const left = typeof tacticalUnresolvedEnemies === 'function' ? tacticalUnresolvedEnemies().length : 0;
        try { log(`⛔ Бой продолжается: осталось противников ${left}, ваши отряды ещё в строю.`); } catch (e) {}
        return false;
    }
    const dlg = document.getElementById('standaloneVictoryDialog');
    if (dlg) { try { dlg.close(); } catch (e) { dlg.removeAttribute('open'); } }
    // Завершённый бой не предлагается в «▶ Продолжить»: состояние очищается.
    if (typeof clearStandaloneBattleState === 'function') clearStandaloneBattleState();
    if (appData) appData.lastSession = null;
    const btn = document.getElementById('btnFinishStandaloneBattle');
    if (btn) btn.style.display = 'none';
    if (typeof exitToMainMenu === 'function') exitToMainMenu();
    return true;
}

// ==================== v13.239: МАСТЕР ОДИНОЧНОГО БОЯ ====================
// Строгий порядок подготовки: 1) свой состав → 2) противник и его карточки →
// 3) карта (можно править) → 4) расстановка своих и противника → 5) бой.
// До «⚔️ Начать бой» можно вернуться на любой пройденный шаг и поменять карту
// или состав. Мастер только переключает существующие экраны (каталог, поле боя,
// панель подготовки) — игровые правила и данные не дублируются.
var STANDALONE_WIZARD_STEPS = [
    {id:'player', title:'Ваш состав', short:'Свои', hint:'Добавьте свои взводы, расчёты и технику из каталога. Карточки взвода назначаются кнопкой «Выбрать карты взвода» в выбранном составе.'},
    {id:'enemy', title:'Противник и его карточки', short:'Противник', hint:'Соберите силы противника и назначьте его взводам карточки («Выбрать карты взвода»). Карточки не обязательны.'},
    {id:'map', title:'Карта боя', short:'Карта', hint:'Выберите карту из библиотеки или оставьте текущее поле. Рельеф можно поправить редактором.'},
    {id:'placement', title:'Расстановка', short:'Расстановка', hint:'Выберите атакующего, затем расставьте свои отряды и отряды противника: нажмите значок отряда и гекс или перетащите значок на карту.'},
    {id:'battle', title:'Бой', short:'Бой', hint:''}
];
var standaloneWizardSwitching = false;
function standaloneWizardActive() {
    if (typeof inStandaloneBattle === 'undefined' || !inStandaloneBattle) return false;
    if (typeof appData === 'undefined' || !appData || appData.currentBattleId) return false;
    if (appData.campaign && appData.campaign.online) return false;
    if (typeof onlineStandaloneSession === 'function' && onlineStandaloneSession()) return false;
    return !(appData._standaloneSetup && appData._standaloneSetup.started);
}
// 'setup' — идёт подготовка, 'live' — одиночный бой начат, '' — другой режим.
function standaloneUiPhase() {
    if (standaloneWizardActive()) return 'setup';
    // ⚡ v13.278: подготовка отдельного онлайн-боя (настройки → юниты → карта →
    //    расстановка) использует тот же CSS-режим, что и мастер одиночного:
    //    без лишних вкладок и игровых кнопок; 'live' — когда бой идёт.
    try {
        if (typeof onlineStandaloneSession === 'function' && onlineStandaloneSession() && typeof ONLINE !== 'undefined' && ONLINE && ONLINE.match) {
            const s = ONLINE.match.status;
            if (s === 'lobby' || s === 'selecting') return 'setup';
            if (s === 'placing') {
                // ⚡ v13.281: комната standalone-боя могла навсегда остаться в
                //    'placing' (переход в 'playing' не был реализован) — бой
                //    визуально оставался «расстановкой»: кнопка «Завершить фазу»
                //    скрыта CSS standalone-setup. Когда размещение завершено —
                //    это уже бой, а не подготовка.
                try {
                    const b = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null;
                    if (b && b.placement && b.placement.phase === 'done') return 'live';
                } catch (e) {}
                return 'setup';
            }
            if (s === 'playing' || s === 'finished') return 'live';
        }
    } catch (e) {}
    if (typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle && typeof appData !== 'undefined' && appData &&
        !appData.currentBattleId && !(appData.campaign && appData.campaign.online) &&
        !(typeof onlineStandaloneSession === 'function' && onlineStandaloneSession()) &&
        appData._standaloneSetup && appData._standaloneSetup.started) return 'live';
    return '';
}
function standaloneWizardStep() {
    const setup = standaloneSetupState();
    return ['player','enemy','map','placement'].includes(setup.step) ? setup.step : 'player';
}
function standaloneWizardStepIndex(step) { return STANDALONE_WIZARD_STEPS.findIndex(s => s.id === step); }
function standaloneWizardBlock(step) {
    const own = (appData.squads || []).length, foe = ((appData.map && appData.map.enemySquads) || []).length;
    if (step === 'player') return '';
    if (!own) return 'Сначала добавьте хотя бы одно своё подразделение.';
    if (step === 'enemy') return '';
    if (!foe) return 'Сначала добавьте хотя бы одно подразделение противника.';
    return '';
}
function standaloneWizardNotify(message, kind) {
    try { if (typeof window !== 'undefined' && typeof window.toast === 'function') window.toast(message, kind || 'info'); } catch (e) {}
    try { const info = document.getElementById('mapInfo'); if (info) { info.textContent = message; info.style.color = kind === 'warn' ? '#f39c12' : '#f1c40f'; } } catch (e) {}
}
function standaloneWizardOpenTab(tab) {
    standaloneWizardSwitching = true;
    try { openTab(null, tab); } finally { standaloneWizardSwitching = false; }
}
function standaloneWizardGo(step) {
    if (!standaloneWizardActive()) return false;
    if (step === 'battle') return standaloneWizardStart();
    if (!['player','enemy','map','placement'].includes(step)) return false;
    const block = standaloneWizardBlock(step);
    if (block) { standaloneWizardNotify(block, 'warn'); standaloneWizardRender(); return false; }
    const setup = standaloneSetupState();
    setup.step = step;
    const mode = appData.map && appData.map.mode;
    const leaveMode = modes => { if (modes.includes(mode)) { try { setMapMode('view'); } catch (e) {} } };
    if (step === 'player' || step === 'enemy') {
        const view = battleBuilderView;
        view.factionBySide = view.factionBySide || {};
        if (view.side !== step) {
            if (view.faction) view.factionBySide[view.side] = view.faction;
            view.side = step; view.faction = view.factionBySide[step] || battleBuilderDefaultFaction(step);
            view.status = ''; view.pane = 'catalog'; view.flash = null;
        }
        leaveMode(['edit','place','placeEnemy']);
        standaloneWizardOpenTab('battleTab');
        renderBattleBuilder();
    } else {
        standaloneWizardOpenTab('mapTab');
        if (step === 'map') leaveMode(['place','placeEnemy']);
        else { leaveMode(['edit']); standaloneWizardSelectNext(); }
        renderStandaloneSetupPanel();
        try { if (typeof refreshMapMoveButton === 'function') refreshMapMoveButton(); } catch (e) {}
        try { if (typeof refreshPlayerInterface === 'function') refreshPlayerInterface(); } catch (e) {}
        // На телефоне панель подготовки — под картой: раскрываем её.
        try {
            const sidebar = document.getElementById('playerTacticalSidebar');
            if (sidebar) { sidebar.classList.remove('is-collapsed'); document.getElementById('playerTacticalSidebarToggle')?.setAttribute('aria-expanded','true'); }
        } catch (e) {}
    }
    try { saveData(); } catch (e) {}
    standaloneWizardRender();
    try { window.scrollTo(0, 0); } catch (e) {}
    return true;
}
// Ручное переключение вкладок (песочница/тесты) не ломает порядок шагов.
function standaloneWizardOnTab(tab) {
    if (standaloneWizardSwitching || !standaloneWizardActive()) return;
    const setup = standaloneSetupState(), step = standaloneWizardStep();
    if (tab === 'mapTab' && (step === 'player' || step === 'enemy') && !standaloneWizardBlock('placement')) setup.step = 'placement';
    else if (tab === 'battleTab' && (step === 'map' || step === 'placement')) setup.step = battleBuilderView.side === 'enemy' ? 'enemy' : 'player';
    else return;
    standaloneWizardRender();
}
function standaloneOwnHexKey(index) {
    const grid = (appData.map && appData.map.grid) || {};
    return Object.keys(grid).find(k => grid[k] && (grid[k].squadIds || []).includes(index)) || null;
}
function standaloneWizardNeedsHex(squad) { return !!squad && !squad.embarkedInBtr && !squad.isDestroyed; }
function standaloneWizardToggleDismount(side, index) {
    const list = side === 'enemy' ? ((appData.map && appData.map.enemySquads) || []) : (appData.squads || []);
    const squad = list[index];
    if (!squad || !['bicycle', 'motorcycle'].includes(String(squad.mobilityType || squad.mobility || '').toLowerCase())) return false;
    squad.dismounted = !squad.dismounted;
    if (squad.dismounted) squad.dismountedFromMobility = squad.mobilityType || squad.mobility;
    else delete squad.dismountedFromMobility;
    const grid = appData.map && appData.map.grid;
    const field = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
    if (grid) {
        const key = Object.keys(grid).find(k => Array.isArray(grid[k] && grid[k][field]) && grid[k][field].includes(Number(index)));
        const cell = key && grid[key];
        if (cell) {
            cell.markers = Array.isArray(cell.markers) ? cell.markers : [];
            if (squad.dismounted && !cell.markers.includes('bicyclePark')) cell.markers.push('bicyclePark');
            if (!squad.dismounted) {
                const occupants = field === 'enemySquadIds' ? ((appData.map.enemySquads || [])) : (appData.squads || []);
                const anotherDismounted = (cell[field] || []).some(i => Number(i) !== Number(index) && occupants[Number(i)] && occupants[Number(i)].dismounted && ['bicycle', 'motorcycle'].includes(String(occupants[Number(i)].mobilityType || occupants[Number(i)].mobility || '').toLowerCase()));
                if (!anotherDismounted) cell.markers = cell.markers.filter(m => m !== 'bicyclePark');
            }
        }
    }
    if (typeof saveData === 'function') saveData();
    try { renderStandaloneSetupPanel(); renderStandaloneEnemyRoster(); standaloneWizardRenderOwnTray(); } catch (e) {}
    return true;
}
function standaloneWizardUnplaced(side) {
    const list = side === 'enemy' ? ((appData.map && appData.map.enemySquads) || []) : (appData.squads || []);
    const keyOf = side === 'enemy' ? standaloneEnemyHexKey : standaloneOwnHexKey;
    return list.map((s, i) => ({s, i})).filter(x => standaloneWizardNeedsHex(x.s) && !keyOf(x.i));
}
// Следующий неразмещённый отряд: сначала свои, затем противник; всё расставлено — просмотр.
function standaloneWizardSelectNext() {
    if (!standaloneWizardActive() || standaloneWizardStep() !== 'placement') return null;
    const info = document.getElementById('mapInfo');
    const own = standaloneWizardUnplaced('player')[0];
    if (own) {
        try { setMapMode('place'); } catch (e) {}
        appData.map.placementSquadIdx = own.i;
        const select = document.getElementById('squadToPlace');
        if (select && [...select.options].some(o => o.value === String(own.i))) select.value = String(own.i);
        if (info) { info.textContent = `📍 Ваш отряд «${own.s.name}»: нажмите гекс на карте или перетащите значок из панели.`; info.style.color = '#f1c40f'; }
        return {side:'player', idx:own.i};
    }
    const foe = standaloneWizardUnplaced('enemy')[0];
    if (foe) {
        standaloneSelectEnemyToPlace(foe.i);
        if (info) { info.textContent = `📍 Теперь противник «${foe.s.name}»: нажмите гекс на карте.`; info.style.color = '#f1c40f'; }
        return {side:'enemy', idx:foe.i};
    }
    try { if (['place','placeEnemy'].includes(appData.map.mode)) setMapMode('view'); } catch (e) {}
    if (info) { info.textContent = '✅ Все отряды расставлены. Перетащите отряд, чтобы поправить, или нажмите «⚔️ Начать бой».'; info.style.color = '#2ecc71'; }
    return null;
}
// Вызывается после размещения кликом/перетаскиванием (handleHexAction).
function standaloneWizardAfterPlace(side) {
    if (!standaloneWizardActive() || standaloneWizardStep() !== 'placement') return;
    if (side === 'player' || !standaloneWizardUnplaced('enemy').length) standaloneWizardSelectNext();
    try { renderStandaloneSetupPanel(); } catch (e) {}
}
function standaloneWizardStart() {
    if (!standaloneWizardActive()) return false;
    const block = standaloneWizardBlock('placement');
    if (block) { standaloneWizardNotify(block, 'warn'); return false; }
    const left = standaloneWizardUnplaced('player').length + standaloneWizardUnplaced('enemy').length;
    try { if (['place','placeEnemy','edit'].includes(appData.map.mode)) setMapMode('view'); } catch (e) {}
    if (!standaloneStartBattle()) return false;
    standaloneWizardRender();
    try { if (typeof refreshPlayerInterface === 'function') refreshPlayerInterface(); } catch (e) {}
    standaloneWizardNotify(`⚔️ Бой начался${left ? ` — неразмещённые отряды (${left}) расставил ИИ` : ''}.`, 'success');
    return true;
}
function standaloneWizardButton(text, fn, className) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = text;
    if (className) b.className = className;
    b.addEventListener('click', fn); return b;
}
function standaloneWizardStepper() {
    const current = standaloneWizardStep(), currentIndex = standaloneWizardStepIndex(current);
    const ol = document.createElement('ol'); ol.className = 'standalone-stepper'; ol.setAttribute('aria-label', 'Этапы подготовки одиночного боя');
    STANDALONE_WIZARD_STEPS.forEach((step, index) => {
        const li = document.createElement('li');
        const state = index < currentIndex ? 'done' : index === currentIndex ? 'current' : 'todo';
        li.className = 'is-' + state;
        const allowed = index <= currentIndex || (index === currentIndex + 1 && !standaloneWizardBlock(step.id === 'battle' ? 'placement' : step.id));
        const b = standaloneWizardButton(`${index < currentIndex ? '✓' : index + 1} ${step.short}`, () => standaloneWizardGo(step.id));
        b.dataset.wizardStep = step.id; b.disabled = !allowed || index === currentIndex;
        if (index === currentIndex) b.setAttribute('aria-current', 'step');
        b.title = step.title;
        li.append(b); ol.append(li);
    });
    return ol;
}
function standaloneWizardHead(step) {
    const index = standaloneWizardStepIndex(step), def = STANDALONE_WIZARD_STEPS[index];
    const head = document.createElement('div'); head.className = 'standalone-step-head';
    const title = document.createElement('b'); title.textContent = `Шаг ${index + 1} из ${STANDALONE_WIZARD_STEPS.length} · ${def.title}`;
    const hint = document.createElement('span'); hint.textContent = def.hint;
    head.append(title, hint); return head;
}
function standaloneWizardNav(step) {
    const nav = document.createElement('div'); nav.className = 'standalone-wizard-nav';
    const plan = {
        player: {back:null, next:'enemy', label:'Далее: состав противника →'},
        enemy: {back:['player','← Ваш состав'], next:'map', label:'Далее: карта боя →'},
        map: {back:['enemy','← Противник'], next:'placement', label:'Приступить к расстановке →'},
        placement: {back:['map','← Карта'], next:'battle', label:'⚔️ Начать бой'}
    }[step];
    if (plan.back) nav.append(standaloneWizardButton(plan.back[1], () => standaloneWizardGo(plan.back[0]), 'standalone-wizard-back'));
    const block = standaloneWizardBlock(plan.next === 'battle' ? 'placement' : plan.next);
    const next = standaloneWizardButton(plan.label, () => standaloneWizardGo(plan.next), 'standalone-wizard-next');
    next.dataset.wizardNext = plan.next; next.disabled = !!block; if (block) next.title = block;
    nav.append(next);
    const note = document.createElement('span'); note.className = 'standalone-wizard-note';
    if (block) note.textContent = block;
    else if (step === 'placement') {
        const left = standaloneWizardUnplaced('player').length + standaloneWizardUnplaced('enemy').length;
        note.textContent = left ? `Не расставлено: ${left} — при старте их расставит ИИ.` : 'Все отряды расставлены.';
    }
    if (note.textContent) nav.append(note);
    return nav;
}
// Шапка мастера на экране подготовки состава (шаги 1–2).
function standaloneWizardRender() {
    const active = standaloneWizardActive();
    const phase = standaloneUiPhase();
    try { document.body.classList.toggle('standalone-setup', phase === 'setup'); document.body.classList.toggle('standalone-live', phase === 'live'); } catch (e) {}
    const prep = document.getElementById('standalonePrepPanel'), builder = document.getElementById('battleBuilder');
    if (!prep || !builder) return;
    let bar = document.getElementById('standaloneWizardBar'), nav = document.getElementById('standaloneWizardNavPrep');
    if (!bar) { bar = document.createElement('div'); bar.id = 'standaloneWizardBar'; builder.before(bar); }
    if (!nav) { nav = document.createElement('div'); nav.id = 'standaloneWizardNavPrep'; builder.after(nav); }
    const step = active ? standaloneWizardStep() : null;
    const show = !!(active && (step === 'player' || step === 'enemy'));
    bar.hidden = nav.hidden = !show;
    if (!show) { bar.replaceChildren(); nav.replaceChildren(); return; }
    bar.replaceChildren(standaloneWizardStepper(), standaloneWizardHead(step));
    nav.replaceChildren(standaloneWizardNav(step));
    const side = document.getElementById('battleBuilderSide');
    if (side && side.value !== step) side.value = step;
}
function standaloneWizardMapName() {
    const file = appData.map && appData.map.terrainFile;
    if (!file) return 'стандартное поле (трава)';
    return String(file).split('/').pop().replace(/\.json$/i, '');
}
// Тело панели подготовки на поле боя (шаги 3–4).
function standaloneWizardRenderSetupPanel(panel) {
    const step = standaloneWizardStep();
    const repo = document.getElementById('repoMapLoadPanel');
    if (repo && panel.contains(repo)) panel.after(repo); // не уничтожать живую панель библиотеки карт при перерисовке
    panel.classList.add('standalone-wizard-panel');
    // Конструктор состава открывается, только когда панель подготовки видна (standaloneRosterEditable).
    if (typeof renderBattleBuilder === 'function') renderBattleBuilder();
    const body = document.createElement('div'); body.className = 'standalone-wizard-body';
    if (step === 'player' || step === 'enemy') {
        const p = document.createElement('p'); p.textContent = 'Составы собираются на экране подготовки.'; body.append(p);
        body.append(standaloneWizardButton('← Вернуться к составу', () => standaloneWizardGo(step), 'standalone-wizard-back'));
        panel.replaceChildren(standaloneWizardStepper(), standaloneWizardHead(step), body);
        return;
    }
    if (step === 'map') {
        const current = document.createElement('p'); current.className = 'standalone-map-current';
        current.textContent = `🗺️ Карта: «${standaloneWizardMapName()}» · ${TACTICAL_MAP_SIZE}×${TACTICAL_MAP_SIZE}`;
        const slot = document.createElement('div'); slot.id = 'standaloneWizardMapSlot';
        const editing = appData.map && appData.map.mode === 'edit';
        const edit = standaloneWizardButton(editing ? '✅ Закончить правку рельефа' : '✏️ Править рельеф', () => {
            try { setMapMode(editing ? 'view' : 'edit'); } catch (e) {}
            renderStandaloneSetupPanel();
        }, 'standalone-map-edit');
        edit.setAttribute('aria-pressed', String(!!editing));
        const editHint = document.createElement('p'); editHint.className = 'standalone-wizard-muted';
        editHint.textContent = editing ? 'Выберите тип местности и уровень в панели над картой и нажимайте гексы.' : 'Карта необязательна: можно сразу перейти к расстановке.';
        body.append(current, slot, edit, editHint);
        panel.replaceChildren(standaloneWizardStepper(), standaloneWizardHead(step), body, standaloneWizardNav(step));
        if (repo) slot.append(repo);
        return;
    }
    // step === 'placement'
    const setup = standaloneSetupState();
    const dirs = ['E','NE','NW','W','SW','SE'];
    const dirLabels = {E:'Восток', NE:'СВ', NW:'СЗ', W:'Запад', SW:'ЮЗ', SE:'ЮВ'};
    const roles = document.createElement('section'); roles.className = 'standalone-wizard-section';
    const rolesTitle = document.createElement('h4'); rolesTitle.textContent = 'Кто атакует'; roles.append(rolesTitle);
    const roleRow = document.createElement('div'); roleRow.className = 'standalone-wizard-row';
    [['player','⚔️ Я'],['enemy','⚔️ Противник']].forEach(([side, text]) => {
        const b = standaloneWizardButton(text, () => standaloneSetAttacker(side), 'standalone-choice');
        b.setAttribute('aria-pressed', String((setup.attackerSide === 'enemy') === (side === 'enemy'))); roleRow.append(b);
    });
    roles.append(roleRow);
    const dirTitle = document.createElement('p'); dirTitle.className = 'standalone-wizard-muted'; dirTitle.textContent = 'Стороны входа атакующего (можно несколько):';
    const dirRow = document.createElement('div'); dirRow.className = 'standalone-wizard-row';
    dirs.forEach(d => { const b = standaloneWizardButton(dirLabels[d], () => standaloneToggleEntryDir(d), 'standalone-choice small'); b.setAttribute('aria-pressed', String(setup.entryDirs.includes(d))); dirRow.append(b); });
    roles.append(dirTitle, dirRow);
    const own = document.createElement('section'); own.className = 'standalone-wizard-section'; own.id = 'standaloneWizardOwn';
    const foe = document.createElement('section'); foe.className = 'standalone-wizard-section standalone-wizard-enemy';
    const foeTitle = document.createElement('h4'); foeTitle.textContent = '② Противник';
    const foeRow = document.createElement('div'); foeRow.className = 'standalone-wizard-row';
    foeRow.append(
        standaloneWizardButton('📍 Расставить следующего', () => { const next = standaloneWizardUnplaced('enemy')[0]; if (next) standaloneSelectEnemyToPlace(next.i); else standaloneWizardNotify('Все отряды противника уже на карте — перетащите отряд, чтобы переставить.'); }, 'standalone-place-next-enemy'),
        standaloneWizardButton('🤖 Противника расставит ИИ', () => { standaloneAutoPlaceEnemy(); standaloneWizardSelectNext(); renderStandaloneSetupPanel(); }));
    const roster = document.createElement('div'); roster.id = 'standaloneEnemyRoster';
    foe.append(foeTitle, foeRow, roster);
    body.append(roles, own, foe);
    standaloneWizardRenderDotSectors(body); // ⚡ v13.242: сектора амбразур ДОТов
    panel.replaceChildren(standaloneWizardStepper(), standaloneWizardHead(step), body, standaloneWizardNav(step));
    standaloneWizardRenderOwnTray();
    renderStandaloneEnemyRoster();
}
function standaloneWizardRenderOwnTray() {
    const box = document.getElementById('standaloneWizardOwn');
    if (!box) return;
    const all = (appData.squads || []).filter(standaloneWizardNeedsHex).length;
    const unplaced = standaloneWizardUnplaced('player');
    box.replaceChildren();
    const title = document.createElement('h4'); title.textContent = `① Ваши отряды · расставлено ${all - unplaced.length} из ${all}`;
    const hint = document.createElement('p'); hint.className = 'standalone-wizard-muted';
    hint.textContent = unplaced.length ? 'Нажмите значок отряда, затем гекс — или перетащите значок на карту.' : 'Все ваши отряды на карте. Перетащите отряд по карте, чтобы переставить.';
    const tray = document.createElement('div'); tray.className = 'standalone-wizard-tray';
    tray.addEventListener('click', () => setTimeout(standaloneWizardRenderOwnTray, 0));
    if (unplaced.length && typeof placementTrayGroupsHtml === 'function') {
        tray.innerHTML = placementTrayGroupsHtml(unplaced); // escaped by placementEscape()
        tray.querySelectorAll('[data-battle-place-unit]').forEach(chip => {
            const selected = appData.map.mode === 'place' && Number(chip.getAttribute('data-battle-place-unit')) === appData.map.placementSquadIdx;
            chip.classList.toggle('is-selected', selected); chip.setAttribute('aria-pressed', String(selected));
        });
    }
    (appData.squads || []).forEach((s, i) => {
        if (!standaloneWizardNeedsHex(s) || !['bicycle', 'motorcycle'].includes(String(s.mobilityType || s.mobility || '').toLowerCase())) return;
        tray.append(standaloneWizardButton(`${s.dismounted ? '↗️ Посадить' : '🪖 Спешить'} · ${s.name}`, () => standaloneWizardToggleDismount('player', i), 'standalone-dismount-toggle'));
    });
    const row = document.createElement('div'); row.className = 'standalone-wizard-row';
    row.append(standaloneWizardButton('🤖 Расставить мои автоматически', () => { standaloneAutoPlacePlayer(); standaloneWizardSelectNext(); renderStandaloneSetupPanel(); }));
    box.append(title, hint, tray, row);
}

// ─────────── ⚡ v13.242: СЕКТОРА АМБРАЗУР ДОТОВ В ОДИНОЧНОМ БОЮ ───────────
// При расстановке у каждого поставленного ДОТа (своего и противника) настраивается
// сектор обстрела каждой амбразуры: направление из шести или «🎯 на карте» — ось
// от ДОТа точно на нажатый гекс. Ширина — по типу ДОТа/оружия (dotSectorWidthDeg).
// Сектора лежат в squad.weaponSectors ({индекс расчёта: ось}) и действуют в бою
// так же, как сектора ДОТов кампании (tacticalDotCanFireAtTarget / tacticalDotWeaponCanTarget).
// Пока игрок не задал сектор, амбразура смотрит на противника (вход атакующего / его отряды).
function standaloneIsDotSquad(squad) {
    return !!squad && !squad.isDestroyed && (typeof tacticalIsDotSquad === 'function'
        ? tacticalIsDotSquad(squad) : /дот|дзот|бункер/i.test(String(squad.name || '')));
}
function standaloneDotSectorEntries(squad) {
    if (!squad || !Array.isArray(squad.crewInstances)) return [];
    if (typeof initialDotSectorCrewEntries === 'function') return initialDotSectorCrewEntries({ squad });
    return [];
}
function standaloneDotList(side) {
    const sides = side ? [side] : ['player', 'enemy'];
    const grid = (appData.map && appData.map.grid) || {};
    const out = [];
    sides.forEach(sd => {
        const list = sd === 'enemy' ? ((appData.map && appData.map.enemySquads) || []) : (appData.squads || []);
        list.forEach((squad, idx) => {
            if (!standaloneIsDotSquad(squad) || !standaloneDotSectorEntries(squad).length) return;
            const pos = typeof getBattleSquadHex === 'function' ? getBattleSquadHex(grid, idx, sd === 'enemy') : null;
            out.push({ side: sd, idx, squad, key: pos ? pos.key : null });
        });
    });
    return out;
}
function standaloneDotSquad(side, idx) {
    const list = side === 'enemy' ? ((appData.map && appData.map.enemySquads) || []) : (appData.squads || []);
    return list[Number(idx)] || null;
}
function standaloneDotHexKey(side, idx) {
    const pos = typeof getBattleSquadHex === 'function' ? getBattleSquadHex((appData.map && appData.map.grid) || {}, Number(idx), side === 'enemy') : null;
    return pos ? pos.key : null;
}
// Ось «на противника»: обороняющийся ДОТ — на стороны входа атакующего, иначе —
// на центр расставленных отрядов противника, иначе — на центр карты.
function standaloneDotDefaultAxis(side, idx) {
    const key = standaloneDotHexKey(side, idx);
    if (!key) return null;
    const grid = (appData.map && appData.map.grid) || {};
    const keys = Object.keys(grid).map(k => k.split(',').map(Number)).filter(p => p.length === 2 && p.every(Number.isFinite));
    if (!keys.length) return 'e';
    const maxCol = Math.max(...keys.map(p => p[0])), maxRow = Math.max(...keys.map(p => p[1]));
    const clampKey = (c, r) => `${Math.max(0, Math.min(maxCol, Math.round(c)))},${Math.max(0, Math.min(maxRow, Math.round(r)))}`;
    const setup = typeof standaloneSetupState === 'function' ? standaloneSetupState() : { attackerSide: 'player', entryDirs: ['W'] };
    const defender = (setup.attackerSide === 'enemy') === (side !== 'enemy');
    const candidates = [];
    if (defender) {
        const edge = { E: [maxCol, maxRow / 2], W: [0, maxRow / 2], NE: [maxCol * 0.75, 0], NW: [maxCol * 0.25, 0], SE: [maxCol * 0.75, maxRow], SW: [maxCol * 0.25, maxRow] };
        const pts = (setup.entryDirs || []).map(d => edge[String(d).toUpperCase()]).filter(Boolean);
        if (pts.length) candidates.push(clampKey(pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length));
    }
    const foes = side === 'enemy' ? (appData.squads || []) : ((appData.map && appData.map.enemySquads) || []);
    const foePts = foes.map((s, i) => typeof getBattleSquadHex === 'function' ? getBattleSquadHex(grid, i, side !== 'enemy') : null).filter(Boolean);
    if (foePts.length) candidates.push(clampKey(foePts.reduce((a, p) => a + p.col, 0) / foePts.length, foePts.reduce((a, p) => a + p.row, 0) / foePts.length));
    candidates.push(clampKey(maxCol / 2, maxRow / 2));
    const axis = candidates.find(k => k !== key && typeof dotSectorAxisVector === 'function' && dotSectorAxisVector(key, k));
    return axis || (side === 'enemy' ? 'w' : 'e');
}
// Недостающие сектора — «на противника». force=true — сбросить все.
function standaloneEnsureDotSectors(side, idx, force) {
    const squad = standaloneDotSquad(side, idx);
    if (!standaloneIsDotSquad(squad) || !standaloneDotHexKey(side, idx)) return false;
    const entries = standaloneDotSectorEntries(squad);
    if (!entries.length) return false;
    const sectors = Object.assign({}, (!force && squad.weaponSectors) || {});
    let axis = null, changed = !!force;
    entries.forEach(({ index }) => {
        const valid = typeof dotSectorAxisValid === 'function' && dotSectorAxisValid(sectors[String(index)]);
        if (valid) return;
        if (axis === null) axis = standaloneDotDefaultAxis(side, idx);
        if (axis) { sectors[String(index)] = axis; changed = true; }
    });
    if (changed) squad.weaponSectors = sectors;
    return changed;
}
function standaloneEnsureAllDotSectors() {
    let n = 0;
    standaloneDotList().forEach(d => { if (d.key && standaloneEnsureDotSectors(d.side, d.idx)) n++; });
    return n;
}
function standaloneDotSectorPickActive() {
    const pick = appData && appData.map && appData.map.dotSectorPick;
    let battle = null;
    try { battle = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null; } catch (e) {}
    const onlinePlacing = !!(appData?.campaign?.standaloneOnline && appData.currentBattleId &&
        battle?.placement?.phase === 'placing' && !battle?.placement?.playerReady);
    return !!(pick && ((standaloneWizardActive() && standaloneWizardStep() === 'placement') || onlinePlacing));
}
function standaloneDotSectorRefresh() {
    try { saveData(); } catch (e) {}
    try { redrawMap(); } catch (e) {}
    if (appData?.campaign?.standaloneOnline && appData.currentBattleId) {
        try { renderPlacementPanel(); } catch (e) {}
    } else {
        try { renderStandaloneSetupPanel(); } catch (e) {}
    }
}
function standaloneSetDotSector(side, idx, crewIndex, value) {
    const squad = standaloneDotSquad(side, idx);
    if (!standaloneIsDotSquad(squad) || typeof dotSectorAxisValid !== 'function' || !dotSectorAxisValid(value)) return false;
    const key = standaloneDotHexKey(side, idx);
    if (!key) return false;
    if (typeof dotSectorAxisVector === 'function' && !dotSectorAxisVector(key, value)) return false;
    standaloneEnsureDotSectors(side, idx);
    squad.weaponSectors = Object.assign({}, squad.weaponSectors || {}, { [String(crewIndex)]: value });
    appData.map.dotSectorHighlight = { side, idx: Number(idx), crew: Number(crewIndex) };
    standaloneDotSectorRefresh();
    return true;
}
function standaloneResetDotSectors(side, idx) {
    if (!standaloneEnsureDotSectors(side, idx, true)) return false;
    appData.map.dotSectorPick = null;
    standaloneDotSectorRefresh();
    return true;
}
function standaloneBeginDotSectorPick(side, idx, crewIndex) {
    const cur = appData.map.dotSectorPick;
    if (cur && cur.side === side && cur.idx === Number(idx) && cur.crew === Number(crewIndex)) {
        appData.map.dotSectorPick = null; // повторное нажатие — отмена
    } else {
        standaloneEnsureDotSectors(side, idx);
        appData.map.dotSectorPick = { side, idx: Number(idx), crew: Number(crewIndex) };
        appData.map.dotSectorHighlight = { side, idx: Number(idx), crew: Number(crewIndex) };
        try { if (['place', 'placeEnemy', 'edit'].includes(appData.map.mode)) setMapMode('view'); } catch (e) {}
        const info = document.getElementById('mapInfo');
        if (info) { info.textContent = '🎯 Нажмите гекс на карте — ось сектора амбразуры пойдёт от ДОТа точно на него.'; info.style.color = '#e67e22'; }
    }
    standaloneDotSectorRefresh();
    return true;
}
// Клик по карте в режиме выбора оси (handleHexAction). true — клик обработан.
function standaloneDotSectorPickApply(key) {
    if (!standaloneDotSectorPickActive()) return false;
    const pick = appData.map.dotSectorPick;
    const info = document.getElementById('mapInfo');
    const from = standaloneDotHexKey(pick.side, pick.idx);
    if (!from || String(key) === String(from)) {
        if (info) { info.textContent = '⛔ Нажмите другой гекс — ось идёт от гекса ДОТа к нажатому.'; info.style.color = '#e74c3c'; }
        return true;
    }
    appData.map.dotSectorPick = null;
    const squad = standaloneDotSquad(pick.side, pick.idx);
    if (!standaloneSetDotSector(pick.side, pick.idx, pick.crew, String(key))) return true;
    const width = typeof dotSectorWidthDeg === 'function' ? dotSectorWidthDeg(squad, pick.crew) : 60;
    if (info) { info.textContent = `🎯 «${squad.name}»: ось амбразуры на гекс ${key}, сектор ${width >= 360 ? '360° — круговой' : width + '°'}.`; info.style.color = '#2ecc71'; }
    return true;
}
function standaloneDotSectorLabel(squad, index, weapon, counters) {
    const isMg = weapon && weapon.type === 'mg';
    return `${isMg ? `Амбразура ${++counters.mg}` : `Орудие ${++counters.gun}`} — ${String((weapon && weapon.name) || '')}`;
}
function standaloneWizardRenderDotSectors(container) {
    const dots = standaloneDotList();
    if (!dots.length || !container) return null;
    const box = document.createElement('section'); box.className = 'standalone-wizard-section standalone-dot-sectors'; box.id = 'standaloneDotSectors';
    const title = document.createElement('h4'); title.textContent = '🏰 Сектора обстрела амбразур ДОТов'; box.append(title);
    const hint = document.createElement('p'); hint.className = 'standalone-wizard-muted';
    hint.textContent = 'ДОТ стреляет только по целям в секторе амбразуры. Выберите направление или «🎯 На карте» и нажмите гекс. Пока сектор не задан, амбразура смотрит на противника.';
    box.append(hint);
    const pick = appData.map.dotSectorPick, hl = appData.map.dotSectorHighlight;
    const options = typeof TACTICAL_FIRE_SECTOR_OPTIONS !== 'undefined' ? TACTICAL_FIRE_SECTOR_OPTIONS : [];
    dots.forEach(dot => {
        const card = document.createElement('div'); card.className = 'standalone-dot-card';
        card.dataset.dotSide = dot.side; card.dataset.dotIdx = String(dot.idx);
        const head = document.createElement('div'); head.className = 'standalone-dot-head';
        const name = document.createElement('b'); name.textContent = `${dot.side === 'enemy' ? '② ' : '① '}${dot.squad.name}${dot.side === 'enemy' ? ' (противник)' : ''}`;
        head.append(name);
        if (!dot.key) {
            const note = document.createElement('span'); note.className = 'standalone-wizard-muted'; note.textContent = ' — сначала поставьте ДОТ на карту.';
            head.append(note); card.append(head); box.append(card); return;
        }
        standaloneEnsureDotSectors(dot.side, dot.idx);
        const where = document.createElement('span'); where.className = 'standalone-wizard-muted'; where.textContent = ` · гекс ${dot.key}`;
        head.append(where, standaloneWizardButton('↺ На противника', () => standaloneResetDotSectors(dot.side, dot.idx), 'standalone-choice small standalone-dot-reset'));
        card.append(head);
        let weapons = [];
        try { weapons = getFactionCrewWeapons(dot.squad.faction) || []; } catch (e) {}
        const counters = { mg: 0, gun: 0 };
        standaloneDotSectorEntries(dot.squad).forEach(({ crew, index, weapon }) => {
            const row = document.createElement('div'); row.className = 'standalone-dot-row';
            row.dataset.dotCrew = String(index);
            const color = typeof initialDotSectorColor === 'function' ? initialDotSectorColor(index) : '#f1c40f';
            row.style.borderLeft = `4px solid ${color}`;
            const width = typeof dotSectorWidthDeg === 'function' ? dotSectorWidthDeg(dot.squad, index) : 60;
            const value = (dot.squad.weaponSectors || {})[String(index)];
            const label = document.createElement('span'); label.className = 'standalone-dot-label';
            label.textContent = `${standaloneDotSectorLabel(dot.squad, index, weapon || weapons.find(w => w && crew && w.name === crew.weaponName), counters)} · ${width >= 360 ? 'круговой 360°' : 'сектор ' + width + '°'}`;
            row.append(label);
            if (width >= 360) {
                const all = document.createElement('span'); all.className = 'standalone-wizard-muted'; all.textContent = ' — стреляет во все стороны, направление не нужно.';
                row.append(all); card.append(row); return;
            }
            const select = document.createElement('select'); select.className = 'standalone-dot-select';
            select.setAttribute('aria-label', `Направление: ${label.textContent}`);
            const axisKey = typeof dotSectorAxisHexKey === 'function' ? dotSectorAxisHexKey(value) : null;
            if (axisKey) { const o = document.createElement('option'); o.value = axisKey; o.textContent = `🎯 на гекс ${axisKey}`; o.selected = true; select.append(o); }
            options.forEach(opt => { const o = document.createElement('option'); o.value = opt.id; o.textContent = opt.label; o.selected = opt.id === value; select.append(o); });
            select.addEventListener('change', () => standaloneSetDotSector(dot.side, dot.idx, index, select.value));
            const picking = !!(pick && pick.side === dot.side && pick.idx === dot.idx && pick.crew === index);
            const pickBtn = standaloneWizardButton(picking ? '🎯 Нажмите гекс… (отмена)' : '🎯 На карте', () => standaloneBeginDotSectorPick(dot.side, dot.idx, index), 'standalone-choice small standalone-dot-pick');
            pickBtn.setAttribute('aria-pressed', String(picking));
            if (hl && hl.side === dot.side && hl.idx === dot.idx && hl.crew === index) row.classList.add('is-highlighted');
            row.append(select, pickBtn);
            card.append(row);
        });
        box.append(card);
    });
    container.append(box);
    return box;
}
// Верхний слой карты: веера секторов ДОТов одиночного боя.
//  • подготовка (шаг «Расстановка») — все поставленные ДОТы обеих сторон, выбранная
//    амбразура закрашена;
//  • бой — свои ДОТы (линии), выбранный свой ДОТ — с заливкой.
function drawStandaloneDotSectorOverlay(ctx, size) {
    const onlineStandalone = !!appData?.campaign?.standaloneOnline;
    if ((typeof inStandaloneBattle === 'undefined' || !inStandaloneBattle) && !onlineStandalone) return;
    if (!ctx || !appData.map || !appData.map.centers) return;
    if (typeof dotSectorAxisVector !== 'function' || typeof tacticalHexInFireSector !== 'function') return;
    const setup = appData._standaloneSetup || {};
    const onlineBattle = onlineStandalone && !!appData.currentBattleId ? getCurrentBattleRecord() : null;
    const preparing = (standaloneWizardActive() && standaloneWizardStep() === 'placement' && !setup.started) ||
        !!(onlineBattle?.placement && onlineBattle.placement.phase !== 'done');
    const live = !!setup.started || !!(onlineBattle?.placement && onlineBattle.placement.phase === 'done');
    if (!preparing && !live) return;
    const centers = appData.map.centers;
    const pick = appData.map.dotSectorPick, hl = pick || appData.map.dotSectorHighlight;
    const selectedOwn = typeof currentSquadIndex !== 'undefined' ? currentSquadIndex : null;
    standaloneDotList(live ? 'player' : null).forEach(dot => {
        if (!dot.key) return;
        const origin = centers.find(c => String(c.key) === String(dot.key));
        if (!origin) return;
        const sectors = dot.squad.weaponSectors || {};
        const reach = centers.reduce((m, c) => Math.max(m, Math.hypot(c.x - origin.x, c.y - origin.y) + size), size);
        standaloneDotSectorEntries(dot.squad).forEach(({ index, crew }) => {
            if (crew && (crew.active === false || crew.status === 'destroyed')) return;
            const axis = sectors[String(index)];
            const vec = dotSectorAxisVector(dot.key, axis);
            const width = typeof dotSectorWidthDeg === 'function' ? dotSectorWidthDeg(dot.squad, index) : 60;
            if (!vec && width < 360) return;
            const active = preparing ? !!(hl && hl.side === dot.side && hl.idx === dot.idx && hl.crew === index)
                : (dot.side === 'player' && dot.idx === selectedOwn);
            const color = typeof initialDotSectorColor === 'function' ? initialDotSectorColor(index) : '#f1c40f';
            ctx.save();
            if (active && width < 360) {
                ctx.fillStyle = color; ctx.globalAlpha = 0.2;
                centers.forEach(c => {
                    if (c.key === dot.key || !tacticalHexInFireSector(dot.key, c.key, axis, width)) return;
                    ctx.beginPath();
                    for (let i = 0; i < 6; i++) { const a = (60 * i - 30) * Math.PI / 180; const x = c.x + Math.cos(a) * size * 0.94, y = c.y + Math.sin(a) * size * 0.94; if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }
                    ctx.closePath(); ctx.fill();
                });
            }
            ctx.globalAlpha = active ? 0.95 : 0.55;
            ctx.strokeStyle = color; ctx.lineWidth = active ? 3.5 : 2; ctx.shadowColor = '#000'; ctx.shadowBlur = 4;
            if (width >= 360) {
                ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.arc(origin.x, origin.y, size * 0.72, 0, Math.PI * 2); ctx.stroke();
            } else {
                const angle = Math.atan2(vec.y, vec.x), half = width * Math.PI / 360;
                ctx.setLineDash([10, 6]);
                [-half, half].forEach(off => {
                    ctx.beginPath();
                    ctx.moveTo(origin.x + Math.cos(angle + off) * size * 0.65, origin.y + Math.sin(angle + off) * size * 0.65);
                    ctx.lineTo(origin.x + Math.cos(angle + off) * reach, origin.y + Math.sin(angle + off) * reach);
                    ctx.stroke();
                });
                ctx.setLineDash([]);
                ctx.beginPath();
                ctx.moveTo(origin.x + Math.cos(angle) * size * 0.65, origin.y + Math.sin(angle) * size * 0.65);
                ctx.lineTo(origin.x + Math.cos(angle) * size * 2.2, origin.y + Math.sin(angle) * size * 2.2);
                ctx.stroke();
            }
            ctx.restore();
        });
    });
}
// Перерисовать только раздел секторов (после размещения противника, перетаскивания и т. п.).
function standaloneWizardRefreshDotSectors() {
    if (!standaloneWizardActive() || standaloneWizardStep() !== 'placement') return;
    const old = document.getElementById('standaloneDotSectors');
    const body = old ? old.parentNode : document.querySelector('#standaloneSetupPanel .standalone-wizard-body');
    if (!body) return;
    const tmp = document.createElement('div');
    const box = standaloneWizardRenderDotSectors(tmp);
    if (old && box) old.replaceWith(box);
    else if (old) old.remove();
    else if (box) body.append(box);
}
