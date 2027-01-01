// ⚡ BUILD-МАРКЕР: v13.319
// Метки состояния над иконками отрядов на тактической карте.
// Модуль только ЧИТАЕТ состояние отряда: никаких записей в appData, бросков и
// побочных эффектов (вместимость БК считается без supplySquadCapacity(), которая
// дописывает *Full-поля). Правила боя не меняются.
(function (global) {
  'use strict';

  // Порядок = приоритет показа (сверху вниз в колонке у иконки).
  const SQUAD_STATUS_DEFS = {
    // ⚡ v13.250 (замечание 7): значок глазка 👁️ теперь означает НЕобнаруженный
    //    (скрыт) отряд; значок 🥷 — обнаруженный. Раньше наоборот, что
    //    сбивало с толку: отряд в лесу показывал «обнаружен».
    detected:    { icon: 'images/status/hidden.png',      fallback: '🥷', label: 'Обнаружен',
                   hint: 'Противник видит этот отряд.' },
    hidden:      { icon: 'images/status/detected.png',    fallback: '👁️', label: 'Скрыт',
                   hint: 'Отряд не обнаружен: противник его не видит. Движение и стрельба могут раскрыть позицию.' },
    surrendered: { icon: 'images/status/surrendered.png', fallback: '🏳️', label: 'Сдался',
                   hint: 'Отряд сдался и больше не участвует в бою.' },
    routing:     { icon: 'images/status/routing.png',     fallback: '🏃', label: 'Бегство',
                   hint: 'Дух сломлен: отряд бежит к краю карты и не выполняет приказы.' },
    withdrawing: { icon: 'images/status/withdrawing.png', fallback: '↩️', label: 'Отход по приказу',
                   hint: 'Отряд организованно выходит из боя к краю карты.' },
    immobilized: { icon: 'images/status/immobilized.png', fallback: '🚫', label: 'Обездвижен',
                   hint: 'Ходовая или водитель выведены из строя: машина не может двигаться, но может стрелять.' },
    ammo_out:    { icon: 'images/status/ammo_out.png',    fallback: '⛔', label: 'Нет боеприпасов',
                   hint: 'Основное оружие молчит. Отправьте бойца за боеприпасами («📦 За боеприпасами»).' },
    ammo_low:    { icon: 'images/status/ammo_low.png',    fallback: '⚠️', label: 'Мало боеприпасов',
                   hint: 'Осталось 20 % боекомплекта или меньше — пора пополнить.' },
    suppressed:  { icon: 'images/status/suppressed.png',  fallback: '💫', label: 'Подавлен',
                   hint: 'Отряд прижат к земле: не двигается, стреляет хуже.' },
    // v13.244 (§6): значок «связан рукопашной». «Нет ОД» не показываем —
    //    достаточно бледнения иконки (tacticalSquadDimmedForNoAP).
    melee_locked: { icon: 'images/status/melee_locked.png', fallback: '⚔️', label: 'Связан рукопашной',
                   hint: 'Отряд в рукопашной: может только атаковать или отступить из боя.' },
    // ⚡ v13.264 (п.13): ДОТ без живых амбразур не может стрелять — метка урона.
    dot_damaged:  { icon: 'images/status/dot_damaged.png', fallback: '🏰', label: 'Амбразуры повреждены',
                   hint: 'Все амбразуры ДОТа выведены из строя — ДОТ не может стрелять.' },
    // ⚡ v13.303 (п.6): повреждения модулей машины — буква модуля (Б/К/Х),
    //    цвет по тяжести (жёлтый — повреждена, красный — уничтожена). Раньше
    //    на карте был только бейдж «обездвижена», а что именно повреждено —
    //    не читалось никак.
    module_turret:     { icon: 'images/status/module_turret.png', fallback: 'Б', label: 'Башня', hint: 'Модуль башни машины повреждён/уничтожен.' },
    module_hull:       { icon: 'images/status/module_hull.png', fallback: 'К', label: 'Корпус', hint: 'Корпус машины повреждён/уничтожен.' },
    module_suspension: { icon: 'images/status/module_suspension.png', fallback: 'Х', label: 'Ходовая', hint: 'Ходовая машины повреждена/уничтожена.' }
  };
  const AMMO_LABELS = { ammoSmall: 'патроны', ammoOrdnance: 'снаряды' };
  const INFANTRY_AMMO_PER_MAN = 15; // как в initializeInfantryAmmo()

  const fn = name => (typeof global[name] === 'function' ? global[name] : null);
  const call = (name, ...args) => { const f = fn(name); if (!f) return undefined; try { return f(...args); } catch (e) { return undefined; } };
  const num = value => { const n = Number(value); return Number.isFinite(n) ? n : 0; };
  const aliveCount = squad => (squad.fighters || []).filter(f => f && Number(f.hp) > 0).length;

  function lowRatio() {
    // Тот же порог, что у запросов снабжения ИИ и оперативного «подходят к концу».
    try { if (typeof PLATOON_AMMO_LOW_RATIO === 'number' && PLATOON_AMMO_LOW_RATIO > 0) return PLATOON_AMMO_LOW_RATIO; } catch (e) {}
    return 0.2;
  }
  function isDot(squad) {
    const byRule = call('tacticalIsDotSquad', squad);
    if (byRule !== undefined) return !!byRule;
    return /ДОТ|дзот|бункер/i.test(String(squad && squad.name || ''));
  }
  function isVehicle(squad) {
    if (!squad || isDot(squad)) return false;
    return !!(squad.armor || squad.isVehicle || squad.mobilityType === 'vehicle' || squad.mobility === 'vehicle');
  }
  function isOut(squad) {
    if (!squad) return true;
    if (squad.isDestroyed) return true;
    return (squad.fighters || []).length > 0 && aliveCount(squad) === 0;
  }
  function hasCrew(squad, types) {
    const r = call('mapActionHasCrewType', squad, types);
    return r === undefined ? false : !!r;
  }
  function hasCrewFlag(squad, flag) {
    const r = call('mapActionHasCrewFlag', squad, flag);
    return r === undefined ? false : !!r;
  }

  // Полный боекомплект канала без побочных эффектов. 0 — канал не отслеживается.
  function ammoCapacity(squad, field) {
    const full = num(squad[field + 'Full']);
    if (full > 0) return full;
    if (field === 'ammoSmall' && fn('infantryAmmoEligible') && call('infantryAmmoEligible', squad)) {
      return Math.max(num(squad.ammoSmall), INFANTRY_AMMO_PER_MAN * aliveCount(squad));
    }
    return 0;
  }

  // Состояние основного оружия: { state: 'ok'|'low'|'out', field, current, full, detail } либо null.
  function tacticalSquadAmmoState(squad) {
    if (!squad || isOut(squad) || squad.isSurrendered || squad.status === 'surrendered') return null;
    const channels = ['ammoSmall', 'ammoOrdnance']
      .map(field => ({ field, current: Math.max(0, num(squad[field])), full: ammoCapacity(squad, field) }))
      .filter(ch => ch.full > 0);
    if (!channels.length) return null;
    const usesOrdnance = hasCrew(squad, ['at_gun', 'mortar', 'tank_gun']) || hasCrewFlag(squad, 'isMolotov') ||
      hasCrewFlag(squad, 'isAmpulomet') || (isVehicle(squad) && num(squad.ammoOrdnanceFull) > 0);
    const preferred = usesOrdnance && !isDot(squad) ? 'ammoOrdnance' : 'ammoSmall';
    const primary = channels.find(ch => ch.field === preferred) || channels[0];
    const ratio = lowRatio();
    let state = 'ok';
    if (primary.current <= 0) state = 'out';
    else if (primary.current <= primary.full * ratio) state = 'low';
    // Отдельный «пустой» второй канал (например, у танка кончились патроны к пулемёту)
    // тоже повод пополниться, но не причина считать оружие молчащим.
    const emptySecondary = channels.find(ch => ch !== primary && ch.current <= 0);
    if (state === 'ok' && emptySecondary) state = 'low';
    const shown = state === 'ok' ? primary : (state === 'low' && primary.current > primary.full * ratio ? emptySecondary : primary);
    const detail = `${AMMO_LABELS[shown.field] || shown.field}: ${shown.current}/${shown.full}`;
    return { state, field: shown.field, current: shown.current, full: shown.full, detail };
  }

  function tacticalSquadIsImmobilized(squad) {
    if (!isVehicle(squad) || isOut(squad)) return false;
    const suspension = squad.modules && squad.modules.suspension && squad.modules.suspension.status;
    return !!(squad.isImmobilized || suspension === 'destroyed' || num(squad.stuckTurns) > 0 || squad.brokenDown);
  }

  function suppressionDetail(squad) {
    if (squad.suppressed) return 'огнём: без движения, стрельба −2';
    if (call('tacticalMoraleIsSuppressed', squad)) return 'низкий дух: без движения, меткость −1';
    return '';
  }

  // Список меток. side: 'player' — свои (видно всё), 'enemy' — только то,
  // что игрок наблюдает со стороны: бегство, сдача, подавление, обездвиживание.
  // Боезапас противника не раскрывается (туман войны).
  function tacticalSquadStatusList(squad, side) {
    if (!squad || isOut(squad)) return [];
    const own = side !== 'enemy';
    const out = [];
    const push = (id, detail, tone) => out.push({ id, detail: detail || '', tone: tone || '' });
    if (own) push(squad.detected ? 'detected' : 'hidden');
    if (squad.isSurrendered || squad.status === 'surrendered') { push('surrendered'); return out; }
    const leaving = squad.isRouting || squad.isRetreated || squad.status === 'retreated';
    if (leaving) push(squad.retreatReason === 'command' ? 'withdrawing' : 'routing');
    if (tacticalSquadIsImmobilized(squad)) push('immobilized');
    // ⚡ v13.303 (п.6): бейджи повреждений модулей — видны обеим сторонам
    //    (повреждение наблюдаемо со стороны: башня не поворачивается, машина стоит).
    if (isVehicle(squad) && squad.modules) {
      [['turret', 'module_turret', 'повреждена', 'уничтожена'],
       ['hull', 'module_hull', 'повреждён', 'уничтожен'],
       ['suspension', 'module_suspension', 'повреждена', 'уничтожена']].forEach(([key, id, dWord, xWord]) => {
        const st = squad.modules[key] && squad.modules[key].status;
        if (st === 'destroyed') push(id, xWord, 'destroyed');
        else if (st === 'damaged') push(id, dWord, 'damaged');
      });
    }
    if (own) {
      const ammo = tacticalSquadAmmoState(squad);
      if (ammo && ammo.state === 'out') push('ammo_out', ammo.detail);
      else if (ammo && ammo.state === 'low') push('ammo_low', ammo.detail);
    }
    const suppressed = fn('tacticalSquadIsSuppressed') ? call('tacticalSquadIsSuppressed', squad) : squad.suppressed;
    if (suppressed) push('suppressed', suppressionDetail(squad));
    // v13.244 (§6): значок «связан рукопашной» (видно обеим сторонам).
    //    «Нет ОД» не показываем: иконка бледнеет, и этого достаточно.
    if (fn('tacticalIsMeleeEngaged') && call('tacticalIsMeleeEngaged', squad)) push('melee_locked', 'в рукопашной');
    // ⚡ v13.264 (п.13): повреждение амбразур ДОТа видно обеим сторонам —
    //    ДОТ не может стрелять (метка урона, а не дым).
    if (isDot(squad) && fn('tacticalDotEmbrasuresOut') && call('tacticalDotEmbrasuresOut', squad)) {
        push('dot_damaged', 'не может стрелять');
    }
    return out;
  }

  function drawIcon(ctx, id, x, y, size, tone) {
    const def = SQUAD_STATUS_DEFS[id];
    if (!def) return;
    // ⚡ v13.303 (п.6): модуль — жирная буква с цветом тяжести и тёмной окантовкой.
    if (id.indexOf('module_') === 0) {
      ctx.save();
      ctx.font = `bold ${Math.round(size * 0.95)}px Arial`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.strokeStyle = 'rgba(0,0,0,.9)'; ctx.lineWidth = Math.max(2, size * 0.14);
      ctx.strokeText(def.fallback, x, y);
      ctx.fillStyle = tone === 'destroyed' ? '#ff5a4d' : '#ffb020';
      ctx.fillText(def.fallback, x, y);
      ctx.restore();
      return;
    }
    if (fn('drawTacticalStatusIcon') && global.drawTacticalStatusIcon(ctx, id, x, y, size, def.fallback, (size * 0.9) + 'px Arial')) return;
    ctx.save(); ctx.font = (size * 0.9) + 'px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(def.fallback, x, y); ctx.restore();
  }

  // Колонка меток у правого края иконки; при нехватке высоты — следующая колонка.
  function drawTacticalSquadStatusBadges(ctx, squad, side, cx, cy, iconSize, hexSize) {
    const list = tacticalSquadStatusList(squad, side);
    if (!list.length || !ctx) return 0;
    const badge = Math.max(13, Math.round(Math.max(num(hexSize) * 0.3, num(iconSize) * 0.4)));
    const gap = 1;
    const perColumn = Math.max(1, Math.floor((iconSize + badge * 0.6) / (badge + gap)));
    const x0 = cx + iconSize / 2 + badge * 0.3;
    const y0 = cy - iconSize / 2 + badge * 0.2;
    list.forEach((item, i) => {
      const col = Math.floor(i / perColumn), row = i % perColumn;
      drawIcon(ctx, item.id, x0 + col * (badge + gap), y0 + row * (badge + gap), badge, item.tone);
    });
    return list.length;
  }

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }
  function chipHtml(id, detail) {
    const def = SQUAD_STATUS_DEFS[id];
    if (!def) return '';
    const text = def.label + (detail ? ` (${detail})` : '');
    // ⚡ v13.303 (п.6): у модулей вместо картинки — буква (файла иконки пока нет).
    const iconHtml = id.indexOf('module_') === 0
      ? `<span style="display:inline-block;min-width:14px;text-align:center;font-weight:800;color:${/^уничтож/.test(detail || '') ? '#ff5a4d' : '#ffb020'};">${esc(def.fallback)}</span>`
      : `<img src="${esc(def.icon)}" alt="">`;
    return `<span class="squad-status-chip status-${id}" title="${esc(def.hint)}">${iconHtml}${esc(text)}</span>`;
  }
  // Подписи меток для карточки выбранного отряда: те же значки, что на карте.
  function tacticalSquadStatusChipsHtml(squad, side) {
    const list = tacticalSquadStatusList(squad, side).filter(item => item.id !== 'detected' && item.id !== 'hidden');
    if (!list.length) return '';
    return `<div class="squad-status-chips">${list.map(item => chipHtml(item.id, item.detail)).join('')}</div>`;
  }
  // Справка «Что означают значки» для новичков.
  function tacticalStatusLegendHtml() {
    return Object.keys(SQUAD_STATUS_DEFS).map(id => {
      const def = SQUAD_STATUS_DEFS[id];
      // ⚡ v13.308: без иконки — буква-глиф, а не битая картинка <img src="">.
      const iconHtml = def.icon
        ? `<img src="${esc(def.icon)}" alt="">`
        : `<span style="display:inline-block;min-width:14px;text-align:center;font-weight:800;color:#ffb020;">${esc(def.fallback)}</span>`;
      return `<li>${iconHtml}<span><b>${esc(def.label)}</b> — ${esc(def.hint)}</span></li>`;
    }).join('');
  }

  // ⚡ v13.244: наглядные шкалы статов отряда. Одна коллекция для панели
  //    действий и для всплывающей сводки — статы не дублируются.
  function statColor(pct, suppressed) {
    if (suppressed) return '#e67e22';
    return pct > 0.5 ? '#2ecc71' : pct > 0.25 ? '#f1c40f' : '#e74c3c';
  }
  function statBar(label, icon, current, full, color) {
    const cur = Math.max(0, Math.round(current || 0));
    const hasBar = full > 0;
    const pct = hasBar ? Math.max(0, Math.min(1, cur / full)) : 0;
    const track = hasBar
      ? `<div class="stat-track"><div class="stat-fill" style="width:${Math.round(pct * 100)}%;background:${color}"></div></div>`
      : '';
    const val = hasBar ? `${cur}/${Math.round(full)}` : String(cur);
    return `<div class="stat-bar"><span class="stat-label">${icon} ${esc(label)}</span>${track}<span class="stat-val">${val}</span></div>`;
  }
  function tacticalSquadStatBarsHtml(squad) {
    if (!squad || isOut(squad)) return '';
    const alive = aliveCount(squad), total = (squad.fighters || []).length;
    // Дух.
    const mMax = Math.max(1, Number(squad.tacticalMoraleMax) || Number(squad.baseMorale) || 100);
    const mNow = Number.isFinite(Number(squad.currentMorale)) ? Number(squad.currentMorale) : mMax;
    const mPct = Math.max(0, Math.min(100, mNow / mMax * 100));
    const suppressed = !!(call('tacticalMoraleIsSuppressed', squad) || squad.suppressed);
    // Боезапас: capacity чисто из ammoCapacity (без side-effectов).
    const ammoFull = ammoCapacity(squad, 'ammoSmall');
    const grenFull = ammoCapacity(squad, 'grenades');
    const ordFull = ammoCapacity(squad, 'ammoOrdnance');
    const bars = [
      statBar('Дух', '🫡', mNow, mMax, statColor(mPct / 100, suppressed)),
      statBar('В строю', '👥', alive, total, statColor(total > 0 ? alive / total : 0, false)),
      statBar('Патроны', '<img src="images/btn_small_arms.png" alt="" style="width:13px;height:13px;vertical-align:-2px;object-fit:contain;">', Number(squad.ammoSmall) || 0, ammoFull, statColor(ammoFull > 0 ? (Number(squad.ammoSmall) || 0) / ammoFull : 0, false)),
      statBar('Гранаты', '<img src="images/btn_grenades.png" alt="" style="width:13px;height:13px;vertical-align:-2px;object-fit:contain;">', Number(squad.grenades) || 0, grenFull, statColor(grenFull > 0 ? (Number(squad.grenades) || 0) / grenFull : 0, false))
    ];
    if (ordFull > 0) bars.push(statBar('Снаряды', '🚀', Number(squad.ammoOrdnance) || 0, ordFull, statColor((Number(squad.ammoOrdnance) || 0) / ordFull, false)));
    // ⚡ v13.319 (п.3): запас осветительных ракет виден в панели отряда —
    //    носитель (штаб/ДОТ) показывает полосу «Ракеты N/6», у прочих — нет.
    // Норма носителя — 6: штаб (tacticalHQFlareOwnerKey) или ДОТ. Считаем
    // локально, без внешних capacity-хелперов (модуль только читает).
    const flareCap = (call('tacticalHQFlareOwnerKey', squad) || isDot(squad)) ? 6 : 0;
    const flareNow = Number(squad.flares) || 0;
    if (flareCap > 0 || flareNow > 0) {
      bars.push(statBar('Ракеты', '🔆', flareNow, Math.max(flareCap, flareNow, 1), statColor(flareCap > 0 ? flareNow / flareCap : 1, false)));
    }
    return `<div class="squad-stat-bars">${bars.join('')}</div>`;
  }

  global.SQUAD_STATUS_DEFS = SQUAD_STATUS_DEFS;
  global.tacticalSquadAmmoState = tacticalSquadAmmoState;
  global.tacticalSquadIsImmobilized = tacticalSquadIsImmobilized;
  global.tacticalSquadStatusList = tacticalSquadStatusList;
  global.drawTacticalSquadStatusBadges = drawTacticalSquadStatusBadges;
  global.tacticalSquadStatusChipsHtml = tacticalSquadStatusChipsHtml;
  global.tacticalStatusLegendHtml = tacticalStatusLegendHtml;
  global.tacticalSquadStatBarsHtml = tacticalSquadStatBarsHtml;
})(typeof window !== 'undefined' ? window : globalThis);
