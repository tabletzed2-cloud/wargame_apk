// ⚡ BUILD-МАРКЕР: v13.230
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
    const copy = deepCloneGameData(unit); copy.faction = copy.squads[0]?.faction;
    if (!copy.squads?.length) return false;
    if (!draft[side].length && side === 'player') selectedFaction = copy.faction;
    copy.name = `${unit.name} · ${side === 'enemy'?'П':'И'}${++draft.serial}`;
    delete copy.cardSelection;
    copy.squads.forEach(squad => {
        squad.name += ` · ${draft.serial}`; squad.opUnitName = copy.name; squad.opSide = side;
        delete squad.hexPos; assignUniqueCrewKeys(squad);
        tacticalInitializeSquadMorale(squad,appData._tacticalMoraleStandaloneBattleId);
    });
    (draft[side] ||= []).push(copy);
    const roster = side === 'enemy' ? (appData.map.enemySquads ||= []) : appData.squads;
    roster.push(...copy.squads);
    if (side === 'player') copy.squads.forEach(squad => ensureAP(appData.squads.indexOf(squad)));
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
        select('battleBuilderSide','Сторона',[['player','Игрок'],['enemy','Противник']],value=>{view.side=value;view.faction=value==='enemy'?(selectedFaction==='BeVe'?'A.I.R.F.':'BeVe'):(selectedFaction==='A.I.R.F.'?'A.I.R.F.':'BeVe');renderBattleBuilder();});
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
    const catalogUnits=battleBuilderCatalog(view.faction).filter(unit=>(view.category==='Все' || battleBuilderCategory(unit)===view.category) && (unit.name+' '+unit.squads.map(s=>s.name).join(' ')).toLocaleLowerCase().includes(view.search.toLocaleLowerCase()));
    catalogUnits.forEach(unit=>{
        const row=document.createElement('article');const name=document.createElement('strong');name.textContent=unit.name;row.append(name);
        const count=document.createElement('p');
        if(unit.single){row.classList.add('battle-builder-single');count.textContent=`${battleBuilderIsArmorSquad(unit.squads[0])?'1 машина':'1 расчёт'} · ${unit.squads[0].fighters.length} бойцов · ${battleBuilderCategory(unit)} · из «${unit.groupName}»`;row.append(count);}
        else{count.textContent=`${unit.squads.length} отр. · ${unit.squads.reduce((n,s)=>n+s.fighters.length,0)} бойцов · ${battleBuilderCategory(unit)}`;row.append(count);
        const details=document.createElement('details'),summary=document.createElement('summary');summary.textContent='Состав';details.append(summary);
        unit.squads.forEach(s=>{const line=document.createElement('div');line.textContent=s.name;details.append(line);});row.append(details);}
        addButton(row,unit.single?'Добавить (поштучно)':'Добавить взвод / группу',()=>battleBuilderAdd(unit,view.side));catalog.append(row);
    });
    if(!catalogUnits.length)catalog.textContent='Нет подразделений по этим фильтрам.';
    const units=battleBuilderUnits(view.side),roster=view.side==='enemy'?appData.map.enemySquads:appData.squads;
    const summary=document.createElement('h4');summary.textContent=`Выбрано: ${units.length} групп · ${roster.length} отрядов`;force.append(summary);
    units.forEach(unit=>{
        const row=document.createElement('article'),name=document.createElement('strong');name.textContent=unit.name;row.append(name);
        const details=document.createElement('details'),label=document.createElement('summary');label.textContent=`Состав · ${unit.squads.length} отр.`;details.append(label);
        unit.squads.forEach(s=>{const line=document.createElement('div');line.textContent=s.name;details.append(line);});row.append(details);
        if(unit.cardSelection?.done){const text=document.createElement('p');text.textContent='Карты: '+(unit.cardSelection.cards.map(c=>c.name).join(', ')||'без карт');row.append(text);}
        else if(isCardSelectableOpUnit(unit))addButton(row,'Выбрать карты взвода',()=>battleBuilderCards(unit,view.side));
        addButton(row,unit.squads.length===1?'Убрать':'Убрать группу',()=>battleBuilderRemove(unit,view.side));force.append(row);
    });
    if(roster.some(s=>!units.some(u=>u.name===s.opUnitName))){const note=document.createElement('p');note.textContent='Есть ранее добавленные отдельные отряды; они сохранены. Поштучный список доступен ниже / в настройке противника.';force.append(note);}
    catalog.scrollTop=scroll;
}
if (typeof appData !== 'undefined' && repairAirfMortarIcons(appData)) saveData();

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
    const out = { destroyed: 0, surrendered: 0, fled: 0, total: enemies.length, ownSquads: 0, ownLost: 0, ownFighters: 0, ownFightersLost: 0 };
    enemies.forEach(e => {
        if (!e) return;
        if (e.isSurrendered || e.status === 'surrendered') out.surrendered++;
        else if (e.isRetreated || e.status === 'retreated') out.fled++;
        else out.destroyed++;
    });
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
    if (btn) btn.style.display = standaloneVictoryAchieved() ? 'inline-block' : 'none';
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
function showStandaloneVictoryDialog(sum) {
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
    const h = document.createElement('h2'); h.id = 'standaloneVictoryTitle'; h.textContent = '🏆 Победа!'; dlg.append(h);
    const lead = document.createElement('p'); lead.textContent = 'Все отряды противника уничтожены, сдались или бежали с поля боя.'; dlg.append(lead);
    const list = document.createElement('ul');
    [
        `Противник: ${sum.total} отр. — уничтожено ${sum.destroyed}, сдалось ${sum.surrendered}, бежало ${sum.fled}.`,
        `Ваши потери: ${sum.ownFightersLost} из ${sum.ownFighters} бойцов; отрядов потеряно ${sum.ownLost} из ${sum.ownSquads}.`,
        `Ход боя: ${appData.currentTurn || (typeof currentTurn !== 'undefined' ? currentTurn : 1)}.`
    ].forEach(text => { const li = document.createElement('li'); li.textContent = text; list.append(li); });
    dlg.append(list);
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
    if (!standaloneVictoryAchieved()) {
        const left = typeof tacticalUnresolvedEnemies === 'function' ? tacticalUnresolvedEnemies().length : 0;
        try { log(`⛔ Бой продолжается: осталось противников ${left}.`); } catch (e) {}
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
