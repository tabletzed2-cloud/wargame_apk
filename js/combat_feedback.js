// ⚡ BUILD-МАРКЕР: v13.308
// Presentation only: no dice, AP spending, target discovery or rule changes.
function combatDetailedReportsEnabled() {
    try { return localStorage.getItem('wargame.detailedCombatReports') === 'true'; } catch (e) { return false; }
}
function setCombatDetailedReports(enabled) {
    try { localStorage.setItem('wargame.detailedCombatReports', String(!!enabled)); } catch (e) {}
    document.querySelectorAll('[data-combat-detail-toggle]').forEach(el => { el.checked = !!enabled; });
}
function buildCombatFeedbackControls() {
    const box = document.createElement('section'); box.className = 'combat-feedback-controls';
    // ⚡ v13.244: переключатель подтверждения атаки доступен прямо в бою —
    //    чтобы игрок мог отключить окно «Перед атакой» в любой момент,
    //    а не только в главном меню «☰ Ещё». Синхронизируется с menu-toggle.
    const confirmLabel = document.createElement('label');
    const confirmInput = document.createElement('input');
    confirmInput.type = 'checkbox'; confirmInput.checked = attackConfirmEnabled(); confirmInput.dataset.attackConfirmToggle = '1';
    confirmInput.addEventListener('change', () => setAttackConfirmEnabled(confirmInput.checked));
    confirmLabel.append(confirmInput, document.createTextNode(' Подтверждать каждую атаку (окно «Перед атакой»)'));
    const label = document.createElement('label'), input = document.createElement('input');
    input.type = 'checkbox'; input.checked = combatDetailedReportsEnabled(); input.dataset.combatDetailToggle = '1';
    input.addEventListener('change', () => setCombatDetailedReports(input.checked));
    label.append(input, document.createTextNode(' Подробный отчёт после каждой моей атаки'));
    const history = document.createElement('button'); history.type = 'button'; history.textContent = 'Журнал атак / подробности';
    history.addEventListener('click', () => showCombatReportHistory());
    box.append(confirmLabel, label, history); return box;
}
// v13.244: глоссарий по механикам — новичку не надо искать правила, чтобы понять
//    термины. Свёрнутый блок в «Сводке/инструментах» боя и в «Ещё» на оперативной карте.
function buildMechanicsGlossary() {
    const box = document.createElement('details'); box.className = 'mechanics-glossary'; box.id = 'mechanicsGlossary';
    const sum = document.createElement('summary'); sum.textContent = '📘 Механики — что означает';
    const list = document.createElement('ul'); list.className = 'glossary-list';
    const items = [
        ['ОД', 'Действенные очки отряда на ход. Тратятся на движение и действия; огонь бронетехники и ДОТа — без ОД.'],
        ['Подавление', 'Состояние от огня: отряд не двигается, стрельба −2. Снимается автоматически.'],
        ['Пробитие', 'Способность орудия поразить броню. При меньшем пробитии снаряд не проникает в машину.'],
        ['Сектор амбразуры', 'Направление, в котором ДОТ может стрелять из пулемёта или орудия.'],
        ['Дух и ОЗ', 'Боевой дух влияет на подавление и меткость; у бойцов личное количество ОЗ.'],
        ['Туман войны', 'Противник скрыт, пока не обнаружен — его статы и состав не видны.'],
        ['Маскировка', 'Скрытность в лесу, кустах или на камнях; раскрывается движением или стрельбой.']
    ];
    items.forEach(([term, def]) => {
        const li = document.createElement('li');
        const b = document.createElement('b'); b.textContent = term;
        li.append(b, document.createTextNode(' — ' + def));
        list.append(li);
    });
    box.append(sum, list); return box;
}
function recordCombatFeedback(kind, result, options) {
    options = options || {};
    const text = result.text || `${kind}: ${result.shooterName || 'Отряд'} → ${result.targets || 'цель'} · попаданий ${result.hits || 0} · урон ${result.damage || 0}` +
        (kind === 'ПТО' ? ` · пробитий ${result.penetrations || 0} · уничтожено ${result.destroyed || 0}` : ` · погибло ${result.killed || 0}`);
    // Store only display data, not references to squads or whole maps. Bounded in saves.
    const report = { kind, text: String(text), turn: typeof currentTurn === 'number' ? currentTurn : 0,
        details: JSON.parse(JSON.stringify(result)), time: Date.now() };
    appData.combatReports = (appData.combatReports || []).concat(report).slice(-50);
    if (options.persist && typeof saveData === 'function') saveData();
    if (!options.alreadyLogged && typeof log === 'function') log(text);
    if (!options.silent && typeof toast === 'function') {
        const brief = String(text).length > 220 ? String(text).slice(0, 217) + '…' : String(text);
        const el = toast(brief, 'info');
        if (el) {
            const more = document.createElement('button'); more.type = 'button'; more.textContent = 'Подробнее';
            more.addEventListener('click', () => showCombatReportHistory(report)); el.append(more);
        }
    }
    if (!options.silent && combatDetailedReportsEnabled()) showCombatReportHistory(report);
    return report;
}
function showCombatReportHistory(selected) {
    let dialog = document.getElementById('combatReportDialog');
    if (!dialog) {
        dialog = document.createElement('dialog'); dialog.id = 'combatReportDialog';
        dialog.setAttribute('aria-label', 'Журнал атак'); document.body.append(dialog);
    }
    const focus = document.activeElement;
    dialog.replaceChildren();
    const title = document.createElement('h2'); title.textContent = selected ? 'Подробности атаки' : 'Последние 50 атак';
    const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Закрыть';
    close.onclick = () => dialog.close(); dialog.append(title, close);
    dialog.onclose = () => { if (focus && focus.isConnected) focus.focus({preventScroll:true}); };
    const names = { shooterName: 'Стрелок', targets: 'Цели', distance: 'Дистанция (гексы)', shots: 'Выстрелы', hits: 'Попадания', damage: 'Урон', killed: 'Погибло', wounded: 'Ранено', spentAP: 'Затраты ОД', penetrations: 'Пробития', penetration: 'Пробитие (мм)', destroyed: 'Уничтожено', details: 'Детали', notes: 'Примечания', vehicleResults: 'Техника' };
    const reports = selected ? [selected] : (appData.combatReports || []).slice().reverse();
    if (!reports.length) { const p = document.createElement('p'); p.textContent = 'Атак пока нет.'; dialog.append(p); }
    reports.forEach(report => {
        const section = document.createElement('section'), h = document.createElement('h3');
        h.textContent = report.text; section.append(h);
        Object.entries(names).forEach(([key, label]) => {
            const value = (report.details || {})[key]; if (value === undefined || value === null) return;
            const p = document.createElement('p');
            p.textContent = label + ': ' + (typeof value === 'object' ? JSON.stringify(value) : String(value)); section.append(p);
        });
        dialog.append(section);
    });
    if (!dialog.open) dialog.showModal(); close.focus();
}

// Each entry corresponds to a live weapon; the range display never reads enemies.
function combatWeaponProfiles(squad, type, extra) {
    if (!squad) return [];
    const out = [], cws = getFactionCrewWeapons(squad.faction) || [];
    const selected = appData.map && appData.map.selectedVehicleFireWeaponKey;
    const crewIndices = new Set();
    (squad.crewInstances || []).forEach((ci, index) => {
        (ci.fighterIndices || []).forEach(i => crewIndices.add(i));
        if (ci.active === false || ['destroyed', 'blinded'].includes(ci.status) ||
            !(ci.fighterIndices || []).some(i => squad.fighters[i]?.hp > 0 && !squad.fighters[i].isAway)) return;
        if (squad.armor && selected && ci.uniqueKey !== selected && type) return;
        const w = cws.find(w => w.name === ci.weaponName); if (!w) return;
        if (type === 'dotmg' && index !== Number(extra)) return;
        if (type && !({smallArms:['mg'], sniper:[], dotmg:['mg'], suppressiveFire:['mg'], ordnance:['mortar','at_gun','tank_gun'], vehicle:['at_gun','tank_gun'], molotovCrew:['mortar'], ampulomet:['mortar']}[type] || []).includes(w.type)) return;
        if (type === 'molotovCrew' && !w.isMolotov || type === 'ampulomet' && !w.isAmpulomet) return;
        const incendiary = (!type || type === 'molotovCrew' || type === 'ampulomet') && !!(w.isMolotov || w.isAmpulomet);
        const maximum = ['mortar','at_gun','tank_gun'].includes(w.type) && !incendiary;
        out.push({key:'crew:'+index, weapon:w, ci, index, maximum,
            range: maximum ? getTacticalCrewWeaponRange(w, squad) : Number(w.effectiveRange) || (incendiary ? w.isAmpulomet ? 8 : 3 : 0),
            mode: incendiary ? 'incendiary' : 'small'});
    });
    if (!type || ['smallArms','sniper','suppressiveFire'].includes(type)) {
        const weapons = getFactionWeapons(squad.faction) || [];
        (squad.fighters || []).forEach((f,i) => {
            if (!f || f.hp <= 0 || f.isAway || crewIndices.has(i) || squad.armor || /ДОТ/.test(squad.name || '')) return;
            const w = weapons.find(w => w.name === f.weapon); if (!w || type === 'sniper' && !w.sniper) return;
            if (!out.some(p => p.weapon.name === w.name)) out.push({key:'personal:'+w.name,weapon:w,range:Number(w.effectiveRange)||0,mode:'small',maximum:false});
        });
    }
    return out;
}
function combatDistanceFacts(squad, target, type, distance, extra) {
    const resolved = typeof mapResolvedAttackType === 'function' ? mapResolvedAttackType(type,squad,target,extra) : type;
    return combatWeaponProfiles(squad,resolved,extra).map(p => {
        const name = p.weapon.name;
        if (resolved === 'vehicle') {
            const night=!tacticalIlluminationActive(currentTurn) && typeof getNightModifier==='function' && getNightModifier()<1;
            const penalty=tacticalArmoredRangePenalty(squad,target,distance,night);
            if (!tacticalPenetrationDistanceKnown(p.weapon,distance)) return `${name}: нет данных пробития на ${distance} гекс. — выстрел по броне недоступен.`;
            // ⚡ v13.233: дистанция по бронецели — вблизи +, вдали − (armorGunRangeModifier).
            const rangeMod=typeof armorGunRangeModifier==='function' ? armorGunRangeModifier(distance) : 0;
            const rangeText=rangeMod>0 ? '+'+rangeMod+' (близко)' : rangeMod<0 ? '−'+Math.abs(rangeMod)+' (далеко)' : '0';
            return `${name}: пробитие на ${distance} гекс. — ${tacticalPenetrationAtDistance(p.weapon,distance)} мм (по таблице); штраф за дальность ${rangeText}${penalty?'; ночью по движущейся цели −'+penalty:''}.`;
        }
        // ⚡ v13.258 (тактика п.6/7): орудие дальше эффективной дальности СТРЕЛЯЕТ,
        //    но с штрафом — строка «вне дальности» больше не вводит в заблуждение.
        if (p.maximum) {
            if (!Number.isFinite(p.range)) return `${name}: ограничений по дальности нет — бьёт по всей карте (пробитие падает с дистанцией по таблице).`;
            const pen = tacticalDistancePenalty(distance, p.range, p.mode);
            return `${name}: эффективная дальность ${p.range} гекс.${distance > p.range ? ` · цель дальше — штраф за дальность −${pen}` : ' · штраф за дальность 0'}.`;
        }
        const penalty = tacticalDistancePenalty(distance,p.range,p.mode);
        return `${name}: эффективная дальность ${p.range} гекс. · штраф за дальность ${penalty ? '−'+penalty : '0'}.`;
    });
}
var combatRangeSelection = { squad: null, key: null };
function selectedCombatRangeProfile(squad) {
    const pending = appData.map.pendingMapAttack;
    const profiles = combatWeaponProfiles(squad, pending && pending.type, pending && pending.extra);
    if (combatRangeSelection.squad === squad) {
        const chosen = profiles.find(p => p.key === combatRangeSelection.key); if (chosen) return chosen;
    }
    // ⚡ v13.296 (п.4): по умолчанию контур дальности строится по оружию с
    //    МАКСИМАЛЬНОЙ дальностью отряда (раньше — миномёт или первый в списке);
    //    вручную выбрать любое другое оружие можно как раньше (селект в панели).
    let best = null;
    profiles.forEach(p => { if (!best || (Number(p.range) || 0) > (Number(best.range) || 0)) best = p; });
    return best || profiles[0] || null;
}
function selectCombatRangeWeapon(key) {
    combatRangeSelection = {squad:appData.squads[mapActionSelectedIdx()],key};
    redrawMap();
}
function combatRangeControls(squad) {
    const pending=appData.map.pendingMapAttack, profiles=combatWeaponProfiles(squad,pending && pending.type,pending && pending.extra);
    const selected=selectedCombatRangeProfile(squad); if (!selected) return '';
    const esc=escapeCardHtml;
    // v13.244 (§2.4): по умолчанию показываем дальность оружия с максимальной
    //    дальностью отряда; выбор оружия прячем в маленький сворачиваемый
    //    элемент — не занимал треть колонки.
    const rangeLabel = selected.maximum ? 'максимальная' : 'эффективная';
    const rangeVal = Number.isFinite(selected.range) ? selected.range + ' гекс.' : 'вся карта';
    const hint = `Без заливки. Контур учитывает сектор, но не препятствия и видимость; ${selected.maximum?'проверяйте доступность цели':'за контуром возможен огонь со штрафом'}.`;
    const select = `<select aria-label="Оружие для контура дальности" onchange="selectCombatRangeWeapon(this.value)">${profiles.map(p=>`<option value="${esc(p.key)}" ${p.key===selected.key?'selected':''}>${esc(p.weapon.name)}</option>`).join('')}</select>`;
    return `<div class="combat-range-control">
      <span class="combat-range-main"><b>Пунктир дальности:</b> <span class="combat-range-weapon">${esc(selected.weapon.name)}</span> · ${rangeLabel}: <b>${rangeVal}</b></span>
      ${profiles.length > 1
        ? `<details class="combat-range-picker"><summary title="Сменить оружие для контура дальности">⇄ ${esc(selected.weapon.name)}</summary>${select}</details>`
        : select}
    </div><small class="combat-range-hint">${esc(hint)}</small>`;
}
function combatRangeHexes(squad, profile, origin) {
    const map=appData.map, keys=new Set();
    Object.keys(map.grid).forEach(key=>{
        const [col,row]=key.split(',').map(Number);
        if (hexGridDistance(origin.col,origin.row,col,row)>profile.range) return;
        if (profile.ci && !tacticalVehicleWeaponCanTarget(squad,profile.weapon.name,profile.weapon.type,key,profile.ci)) return;
        if (profile.ci && /ДОТ/i.test(squad.name || '') && typeof tacticalWeaponFireSector === 'function') {
            const sector=tacticalWeaponFireSector(squad,profile.index);
            if (sector && !tacticalHexInFireSector(origin.key,key,sector,dotSectorWidthDeg(squad,profile.index))) return;
        }
        keys.add(key);
    });
    return keys;
}
function drawSelectedWeaponRange(ctx,size) {
    const map=appData && appData.map;
    if (!map || map.mode==='hexEdit' || typeof hexEditorState!=='undefined' && hexEditorState || getTacticalActiveSide()!=='player') return;
    const idx=mapActionSelectedIdx(), squad=(appData.squads||[])[idx]; if (!squad || squad.hidden) return;
    const origin=getBattleSquadHex(map.grid,idx,false), profile=selectedCombatRangeProfile(squad); if (!origin || !profile) return;
    const keys=combatRangeHexes(squad,profile,origin);
    ctx.save(); ctx.strokeStyle='#60dcff'; ctx.lineWidth=Math.max(2,size*.06); ctx.setLineDash([size*.25,size*.16]); ctx.beginPath();
    (map.centers||[]).forEach(center=>{
        if (!keys.has(center.key)) return;
        const [c,r]=center.key.split(',').map(Number), offsets=r%2?[[1,0],[1,1],[0,1],[-1,0],[0,-1],[1,-1]]:[[1,0],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1]];
        const vertices=reliefHexVertices(center.x,center.y,size);
        offsets.forEach(([dc,dr],i)=>{
            if (keys.has((c+dc)+','+(r+dr))) return;
            const a=vertices[i],b=vertices[(i+1)%6];ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1]);
        });
    });
    ctx.stroke();ctx.restore(); // Deliberately never fill the range area.
}
