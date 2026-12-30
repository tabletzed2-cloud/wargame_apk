// ⚡ BUILD-МАРКЕР: v13.309
// TACTICAL RUN — СЧЁТ РАУНДОВ И ФАЗ ТАКТИЧЕСКОГО БОЯ (вынесено из index.html).
//
// Зачем: логика счётчика раундов (1/5 … 5/5), окна оперативного хода и
// проверки «нельзя завершить оперативный ход» жила инлайном в index.html
// (~57 тыс. строк) и была доступна тестам только через нарезку функций из
// разметки. Этот файл — модуль с этими функциями: он грузится ДО инлайн-скрипта,
// поэтому функции остаются глобальными и вызываются по прежним именам — без
// правки мест вызова.
//
// Правила файла:
//   • код перенесён из index.html БЕЗ изменений логики (поведение сохранено);
//   • функции ссылаются на appData / getTacticalBattleRecord как раньше —
//     вызывающий контекст (браузер или тестовая песочница) обязан их дать;
//   • тесты нарезают эти функции через test_harness/extract.js, который ищет
//     их и в index.html, и в этом файле.

// ⚡ v13.099 (п.9): РАУНД — это ФАЗА АТАКУЮЩЕГО + ФАЗА ОБОРОНЯЮЩЕГОСЯ (2 фазы),
//   а не одна фаза. Тактический счётчик показывает раунды 1/5 … 5/5; когда
//   набрано 5/5, оперативный ход необходимо завершить (см. endOperationalTurn).
const TACTICAL_PHASES_PER_ROUND = 2;
const TACTICAL_ROUNDS_PER_OPERATIONAL_TURN = 5;
// Значения с запасными числами: функции переиспользуются в тестовых песочницах,
// куда константы не попадают (иначе — ReferenceError).
// ⚡ v13.099 (п.9): сколько фаз в окне оперативного хода (с запасными числами —
//    функции переиспользуются в тестовых песочницах, где констант нет).
function RPTX_PHASES_PER_WINDOW() {
  if (typeof appData !== 'undefined' && appData.campaign && appData.campaign.standaloneOnline) return Infinity;
  const PPR = (typeof TACTICAL_PHASES_PER_ROUND === 'number' && TACTICAL_PHASES_PER_ROUND > 0) ? TACTICAL_PHASES_PER_ROUND : 2;
  const RPT = (typeof TACTICAL_ROUNDS_PER_OPERATIONAL_TURN === 'number' && TACTICAL_ROUNDS_PER_OPERATIONAL_TURN > 0) ? TACTICAL_ROUNDS_PER_OPERATIONAL_TURN : 5;
  return RPT * PPR;
}
// Короткая фазовая заставка без блокировки управления и без перекрытия панели.
function tacticalShowPhaseCard(side) {
  if (typeof document === 'undefined' || !document.body) return;
  let el = document.getElementById('tacticalPhaseCard');
  if (!el) {
    el = document.createElement('div'); el.id = 'tacticalPhaseCard'; el.setAttribute('aria-live', 'polite');
    el.style.cssText = 'position:fixed;z-index:10010;top:calc(env(safe-area-inset-top,0px) + 72px);left:50%;transform:translate(-50%,-8px);opacity:0;pointer-events:none;padding:10px 18px;border:1px solid #d7b765;border-radius:8px;background:rgba(20,25,28,.94);color:#fff;font:700 14px system-ui,sans-serif;letter-spacing:.06em;box-shadow:0 5px 22px #0009;transition:opacity .18s ease,transform .18s ease;text-align:center;white-space:nowrap';
    document.body.appendChild(el);
  }
  const player = side !== 'enemy';
  const round = typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1;
  el.textContent = `${player ? 'ВАША ФАЗА' : 'ФАЗА ПРОТИВНИКА'} · РАУНД ${round}`;
  el.style.borderColor = player ? '#57bd79' : '#e29b56';
  el.style.opacity = '1'; el.style.transform = 'translate(-50%,0)';
  clearTimeout(el._hideTimer);
  el._hideTimer = setTimeout(() => { if (!el.isConnected) return; el.style.opacity = '0'; el.style.transform = 'translate(-50%,-8px)'; }, 1150);
}
function tacticalPhasesPerRound() {
  return (typeof TACTICAL_PHASES_PER_ROUND === 'number' && TACTICAL_PHASES_PER_ROUND > 0) ? TACTICAL_PHASES_PER_ROUND : 2;
}
function tacticalRoundsPerOperationalTurn() {
  return (typeof TACTICAL_ROUNDS_PER_OPERATIONAL_TURN === 'number' && TACTICAL_ROUNDS_PER_OPERATIONAL_TURN > 0) ? TACTICAL_ROUNDS_PER_OPERATIONAL_TURN : 5;
}
function tacticalRoundsWindowPhases() {
  return tacticalRoundsPerOperationalTurn() * tacticalPhasesPerRound();
}
// ⚡ v13.143 (п.7): сколько фаз окна оперативного хода уже сыграно.
//    Один источник истины для счётчика раундов, для паузы 5/5 и для проверки
//    «нельзя завершить оперативный ход» — раньше три места считали по-разному
//    и бой показывал «Раунд 5/5», оставаясь при этом незавершённым.
function tacticalWindowPhasesPlayed(battle) {
  if (!battle) {
    return Math.max(0, Math.floor(Number(typeof appData !== 'undefined' && appData && appData._standaloneTacticalPhasesCompleted) || 0));
  }
  const direct = Number(battle.tacticalPhasesCompleted);
  const mapPhases = Number(battle.tacticalMap && battle.tacticalMap.tacticalPhasesCompleted);
  const winStart = Number(battle.windowStartTurn);
  const curTurn = Number(battle.currentTurn);
  if (Number.isFinite(direct) && direct >= 0) return Math.floor(direct);
  if (Number.isFinite(mapPhases) && mapPhases >= 0) return Math.floor(mapPhases);
  if (Number.isFinite(curTurn) && curTurn > 1) {
    return Math.max(0, Math.floor(curTurn - (Number.isFinite(winStart) && winStart >= 1 ? winStart : 1)));
  }
  return 0;
}
// Окно почти закрыто: не хватает одной фазы (второй половины раунда). Такой бой
// не должен блокировать завершение оперативного хода — эта фаза доигрывается
// уже в следующем окне.
function tacticalWindowNearlyComplete(battle) {
  const need = (typeof tacticalRoundsWindowPhases === 'function') ? tacticalRoundsWindowPhases() : 10;
  const phases = tacticalWindowPhasesPlayed(battle);
  return Number.isFinite(phases) && phases >= Math.max(1, need - 1);
}
function tacticalRoundsCompletedForBattle(battle) {
  const PPR = (typeof TACTICAL_PHASES_PER_ROUND === 'number' && TACTICAL_PHASES_PER_ROUND > 0) ? TACTICAL_PHASES_PER_ROUND : 2;
  return Math.floor(tacticalWindowPhasesPlayed(battle) / PPR);
}
function getTacticalRoundProgress(battle) {
  battle = battle || getTacticalBattleRecord();
  const PPR = (typeof TACTICAL_PHASES_PER_ROUND === 'number' && TACTICAL_PHASES_PER_ROUND > 0) ? TACTICAL_PHASES_PER_ROUND : 2;
  const RPT = (typeof TACTICAL_ROUNDS_PER_OPERATIONAL_TURN === 'number' && TACTICAL_ROUNDS_PER_OPERATIONAL_TURN > 0) ? TACTICAL_ROUNDS_PER_OPERATIONAL_TURN : 5;
  let phases = 0;
  if (!battle) {
    phases = Math.max(0, Math.floor(Number(typeof appData !== 'undefined' && appData && appData._standaloneTacticalPhasesCompleted) || 0));
  } else {
    const direct = Number(battle.tacticalPhasesCompleted);
    const mapPhases = Number(battle.tacticalMap && battle.tacticalMap.tacticalPhasesCompleted);
    const winStart = Number(battle.windowStartTurn);
    const curTurn = Number(battle.currentTurn);
    if (Number.isFinite(direct) && direct >= 0) phases = Math.floor(direct);
    else if (Number.isFinite(mapPhases) && mapPhases >= 0) phases = Math.floor(mapPhases);
    else if (Number.isFinite(curTurn) && curTurn > 1) phases = Math.max(0, Math.floor(curTurn - (Number.isFinite(winStart) && winStart >= 1 ? winStart : 1)));
  }
  const roundsDone = Math.floor(phases / PPR);
  if (battle && battle.standaloneOnline) return {round:roundsDone+1,completed:phases,roundsDone,roundsPerTurn:Infinity,windowRound:roundsDone+1,windowComplete:false,paused:false};
  const round = Math.min(RPT, roundsDone + 1);
  return {
    round,
    completed: phases,
    roundsDone,
    roundsPerTurn: RPT,
    windowRound: round,
    windowComplete: roundsDone >= RPT,
    paused: !!(battle && battle.pausedForOrders)
  };
}
// Идёт ли в этом бою живой тактический бой (есть кому воевать).
function tacticalBattleStillFought(battle) {
  if (!battle) return false;
  const alive = list => (list || []).some(sq => sq && !sq.isDestroyed && !sq.isSurrendered &&
    sq.status !== 'surrendered' && sq.status !== 'retreated' && !sq.isRetreated &&
    (sq.fighters || []).some(f => f && Number(f.hp) > 0));
  const playerAlive = alive(battle.playerSquads);
  const enemyAlive = alive((battle.tacticalMap && battle.tacticalMap.enemySquads) || battle.enemySquads);
  return playerAlive && enemyAlive;
}
// Бой, из-за которого нельзя завершить оперативный ход: раундов сыграно меньше 5/5.
function tacticalBattleBlockingOperationalTurn() {
  const camp = appData && appData.campaign;
  if (!camp || !Array.isArray(camp.activeBattles)) return null;
  const RPT = (typeof TACTICAL_ROUNDS_PER_OPERATIONAL_TURN === 'number' && TACTICAL_ROUNDS_PER_OPERATIONAL_TURN > 0) ? TACTICAL_ROUNDS_PER_OPERATIONAL_TURN : 5;
  // ⚡ v13.143 (п.7): бой, в котором не хватает одной последней фазы, не блокирует
  //    завершение оперативного хода (эта фаза перейдёт в следующее окно).
  return camp.activeBattles.find(b => b && !b.pausedForOrders && tacticalBattleStillFought(b) &&
    tacticalRoundsCompletedForBattle(b) < RPT && !tacticalWindowNearlyComplete(b)) || null;
}
function tacticalBattleProgressLabel(battle) {
  const p = getTacticalRoundProgress(battle);
  return `${Math.min(p.roundsDone, p.roundsPerTurn)}/${p.roundsPerTurn}`;
}

// ==== RUN-PHASE CORE: nextTurn (extracted verbatim from index.html) ====
function nextTurn() {
  if (typeof onlineStandaloneSession === 'function' && onlineStandaloneSession() && (!appData.currentBattleId || !ONLINE.match || !['placing','playing'].includes(ONLINE.match.status))) {
    // ⚡ v13.296 (п.7): конец фазы молча не срабатывал, пока снимок комнаты не
    //    дошёл после восстановления. Объясняем игроку, что происходит.
    try { log('⏳ Отдельный онлайн-бой: снимок комнаты ещё не получен — завершение фазы недоступно. Подождите пару секунд.'); } catch (e) {}
    const mi = document.getElementById('mapInfo');
    if (mi) { mi.textContent = '🌐 Комната онлайн-боя ещё не подключена — подождите снимок комнаты.'; mi.style.color = '#e67e22'; }
    return false;
  }
  if (typeof window !== 'undefined' && window.tacticalEnemyAI && window.tacticalEnemyAI.isPhaseRunning()) {
    try { log('🤖 Тактический ИИ выполняет фазу противника — дождитесь её завершения.'); } catch (e) {}
    return;
  }
  const tacticalBattle = getTacticalBattleRecord();
  const completedSide = getTacticalActiveSide(tacticalBattle);
  if (tacticalBattle && tacticalBattle.pausedForOrders) {
    showTacticalOrdersPauseNotice(true);
    try { log('⏸ ' + tacticalOrdersPauseMessage()); } catch (e) {}
    return;
  }
  // ⚡ v13.061: в онлайн-бою ход переключает только активная сторона.
  if (appData.campaign && appData.campaign.online && tacticalBattle && completedSide !== 'player') {
    const msg = '⏳ Сейчас ход противника. Передача хода произойдёт после завершения его фазы.';
    try { alert(msg); } catch (e) {}
    log(msg);
    return;
  }
  // ⚡ v13.055 (R39#3): пока не завершено размещение — ход не завершить
  if (typeof placementPendingReason === 'function') {
    const pr = placementPendingReason();
    if (pr) { try { alert(pr); } catch (e) {} log(pr); return; }
  }
  if (typeof tacticalAdvanceStationaryPhase === 'function') tacticalAdvanceStationaryPhase(completedSide);
  try { resolveTacticalMeleesForTurn(completedSide); } catch (e) {console.warn('melee resolution:',e);}
  try { autoTacticalDetectionForTurn(completedSide); } catch (e) {}
  processTacticalRouts(completedSide);
  // Подавление действует весь следующий ход самого отряда; снимаем только
  // после завершения именно его фазы, а не при передаче хода от атакующего.
  try { clearTacticalSuppressionForSide(completedSide, tacticalBattle); } catch (e) {}
  // ⚡ v13.147 (п.D3): на границе фаз пересчитываем кольца окружения на
  //    тактической карте. Окружённые отряды ЗАВЕРШИВШЕЙ фазу стороны теряют
  //    дух: первый раз −10, дальше −5 за каждую свою завершённую фазу.
  try {
    if (typeof updateTacticalEncirclement === 'function') {
      updateTacticalEncirclement({ redraw: false, phaseSide: completedSide });
    }
  } catch (e) { console.warn('tactical encirclement:', e.message); }
  appData.enemyFlareAvailable = false;
  currentTurn++;
  if (appData.map && Array.isArray(appData.map.reconRevealedHexes)) appData.map.reconRevealedHexes = appData.map.reconRevealedHexes.filter(item => item && Number(item.expiresTurn) >= Number(currentTurn));
  if (!tacticalIlluminationActive(currentTurn)) { appData.flareActive = false; appData.flareExpiresTurn = 0; }
  // ⚡ v13.132 (п.7): горение от фосфорных гранат — 1 ед. урона пострадавшим
  //    бойцам ровно в следующем ходу (однократно).
  try { applyPhosphorusBurnDamage(); } catch (e) {}
  // ⚡ v13.153 (п.32): пожар на бронетехнике — ослепление экипажа, огонь в двигателе, затухание
  try { processBurningVehicles(); } catch (e) { console.warn('burning vehicles:', e.message); }
  // ⚡ v13.054 (R39#4): подавление отрядов противника (поставленное с карты) — на один ход
  try {
    (appData.map && appData.map.enemySquads || []).forEach(e => {
      if (e && e.blinded) delete e.blinded;
    });
    if (appData.map) {
      appData.map.pendingMapAttack = null;
      appData.map.pendingMapBinoculars = null;
      appData.map.pendingAmpulometSmoke = null;
      appData.map.pendingArtilleryCall = null;
      // ⚡ v13.148 (п.2): незавершённый выбор гекса для рывка не переносится в фазу противника
      appData.map.pendingAdrenalineDash = null;
      // ⚡ v13.153 (п.24): недособранное скоординированное подавление тоже
      appData.map.pendingCoordinatedSuppression = null;
    }
  } catch (e) {}
    // сброс флагов лечения
  appData.squads.forEach(s => s.fighters.forEach(f => { f.healedThisTurn = false; }));
    appData.currentTurn = currentTurn;
  try { if (typeof tacticalExpireSmoke === 'function') tacticalExpireSmoke(currentTurn); } catch (e) {}
  try { if (typeof tacticalExpireFireFields === 'function') tacticalExpireFireFields(currentTurn); } catch (e) {}
  // ⚡ v13.099 (п.9): кампанейское время идёт по +2 минуты за завершённый РАУНД
  //    (фаза атакующего + фаза обороняющегося), а не за каждую фазу: окно
  //    5 раундов = 10 минут = ровно один оперативный ход, и часы не
  //    «откатываются» при завершении оперативного хода.
  {
    const phasesBefore = Number(tacticalBattle && tacticalBattle.tacticalPhasesCompleted);
    const upcomingPhase = (Number.isFinite(phasesBefore) && phasesBefore >= 0)
      ? phasesBefore + 1
      : Math.max(0, (Number(tacticalBattle && tacticalBattle.currentTurn) || 1) - 1);
    if (!tacticalBattle || upcomingPhase % tacticalPhasesPerRound() === 0) {
      advanceTacticalClock(2, !!tacticalBattle);
    }
  }
checkNightTime();
  try { if (typeof updateOperationalTimeDisplay === 'function') updateOperationalTimeDisplay(); } catch (e) {}
  // ⚡ v13.148 (п.5): санитар карточки «Санитар» лечит ОДНОГО раненого за фазу
  //    игрока (убитых не оживляет). Раньше лечение происходило на каждой границе
  //    хода, в том числе в фазу противника.
  if (completedSide !== 'player') {
    try { if (typeof tacticalMedicHealPhase === 'function') tacticalMedicHealPhase(); } catch (e) { console.warn('medic phase heal:', e); }
  }
  processTacticalAmmoRunners(completedSide);
  // ⚡ v13.258 (тактика п.11/12): подошёл к гексу склада — выкладка (и ракеты
  //    штаба-носителя) пополняются на границе фаз для ОБЕИХ сторон: подход
  //    мог произойти и в чужой фазе.
  try {
    if (typeof tacticalAutoRefillAtDepots === 'function') {
      tacticalAutoRefillAtDepots('player');
      tacticalAutoRefillAtDepots('enemy');
    }
  } catch (e) { console.warn('auto refill at depots:', e); }
  // ⚡ v13.249 (замечание 4): на границе фаз — поддержка штаба взвода: в радиусе
  //    2 гексов боевой дух отрядов, входящих в штаб, поднимается на 15 (не суммируется).
  try { if (typeof tacticalApplyPlatoonHqMoraleBoost === 'function') tacticalApplyPlatoonHqMoraleBoost(); } catch (e) { console.warn('platoon hq morale boost:', e && e.message); }

    // Обработка эффекта "Por la revolución!" – штраф ОД на этот ход
  const playerPhaseStartsNow = completedSide !== 'player';
  appData.squads.forEach(s => {
    // сбрасываем предыдущее временное уменьшение
    s._tempAPReduction = 0;
    if (s.effects?.porLaRevolucion?.active && !s.effects.porLaRevolucion.used) {
      s._tempAPReduction = 2;   // -1 ОД = -2 полу-ОД
      s.effects.porLaRevolucion.used = true;
      log(`Отряд "${s.name}" теряет 1 ОД в этом ходу (Por la revolución!)`);
      }
    // ⚡ v13.148 (п.2): «Адреналин» — рывок был в прошлой фазе игрока, значит
    //    теперь отряд начинает свою фазу с −2 ОД (однократно).
    if (s.adrenalineApPenaltyPending && playerPhaseStartsNow) {
      s._tempAPReduction = (Number(s._tempAPReduction) || 0) + (typeof ADRENALINE_AP_PENALTY !== 'undefined' ? ADRENALINE_AP_PENALTY : 4);
      s.adrenalineApPenaltyPending = false;
      log(`💉 «${s.name}»: последствия рывка — −2 ОД в этой фазе.`);
    }
    // ⚡ v13.254: языковой вопрос — 15% шанс, что отряд теряет все ОД на фазу
    if (playerPhaseStartsNow && s.effects && s.effects.taalkwetieTarget) {
      try { tacticalApplyTaalkwetiePhasePenalty(s); } catch (e) { console.warn('taalkwetie phase penalty:', e && e.message); }
    }
  });
  resetAP();
  // Эффекты «Анархистов» применяются после переключения на фазу игрока
  // (см. resolveAnarchistsAtTurnStart ниже), чтобы хаотичный огонь мог
  // использовать штатное разрешение выстрела и нанести урон цели.
  // Сброс счётчиков действий (для лимита выстрелов)
  appData.squads.forEach(s => { s.actionsThisTurn = {}; });
  appData.squads.forEach(s => { s.movedThisTurn = false; });
// ⚡ v13.069 (R48#4): у вражеских отрядов флаг «двигался» тоже сбрасывается на новом ходу
(appData.map && appData.map.enemySquads || []).forEach(s => { s.movedThisTurn = false; });
// ⚡ v13.271: расчёты орудий в укрытии снова замаскированы на новом ходу
//    (движение и стрельба в течение хода снимают маскировку — см. tacticalBreakCamouflage).
try { if (typeof tacticalRefreshEmplacedCamouflage === 'function') tacticalRefreshEmplacedCamouflage(); } catch (e) {}
  appData.squads.forEach(s => {
  if (s.noiseMarker) {
    s.noiseMarker = false;
    s.detected = false; // отряд снова скрыт
  }
});
appData.squads.forEach(s => {
  if (s.mortarStrike) {
    const ms = s.mortarStrike;
    if (currentTurn === ms.startTurn) {
      // первый день обстрела
      log(`--- МИНОМЕТНЫЙ ОБСТРЕЛ ГЕКСА ${ms.hex} ---`);
      for (let i = 0; i < ms.shotsPerTurn; i++) {
        const roll = rollD12();
        let targetHex = ms.hex;
        if (roll === 1) targetHex = 'выше';
        else if (roll >= 2 && roll <= 6) {
          const directions = ['правый верхний', 'правый', 'правый нижний', 'нижний', 'левый нижний', 'левый'];
          targetHex = directions[roll - 2] + ' от ' + ms.hex;
        }
        const hit = roll >= 7 && roll <= 12;
        const dmg = rollD10();
        log(`Выстрел ${i+1}: d12=${roll} ${hit ? 'попадание в гекс ' + ms.hex : 'сместился на ' + targetHex}, урон ${dmg}`);
      }
      ms.duration--;
    } else if (currentTurn === ms.startTurn + 1 && ms.duration > 0) {
      log(`--- МИНОМЕТНЫЙ ОБСТРЕЛ ГЕКСА ${ms.hex} (второй день) ---`);
      for (let i = 0; i < ms.shotsPerTurn; i++) {
        const roll = rollD12();
        let targetHex = ms.hex;
        if (roll === 1) targetHex = 'выше';
        else if (roll >= 2 && roll <= 6) {
          const directions = ['правый верхний', 'правый', 'правый нижний', 'нижний', 'левый нижний', 'левый'];
          targetHex = directions[roll - 2] + ' от ' + ms.hex;
        }
        const hit = roll >= 7 && roll <= 12;
        const dmg = rollD10();
        log(`Выстрел ${i+1}: d12=${roll} ${hit ? 'попадание в гекс ' + ms.hex : 'сместился на ' + targetHex}, урон ${dmg}`);
      }
      ms.duration--;
      if (ms.duration === 0) delete s.mortarStrike;
    } else if (currentTurn < ms.startTurn) {
      log(`До минометного обстрела гекса ${ms.hex} осталось ${ms.startTurn - currentTurn} ходов.`);
    }
  }
});
 // Синхронизация потерь с батальоном (обновление вкладки «Батальон» в реальном времени)
if (appData.currentBattleId) {
    syncBattleLossesToCampaign(appData.currentBattleId);
}
  // Фазы строго чередуются: атакующий → обороняющийся → атакующий.
  // ⚡ v13.143 (п.3): в новой фазе темп движения выбирается заново
  try { if (typeof resetTacticalMovePaceForNewPhase === 'function') resetTacticalMovePaceForNewPhase(); } catch (e) {}
  expireTacticalPanzerblinde(completedSide);
  const nextSide = completedSide === 'player' ? 'enemy' : 'player';
  // Start each opponent phase with a fresh tactical shot journal; those lines
  // remain as a phase recap during the following player phase.
  if (nextSide === 'enemy' && appData && appData.map) appData.map.tacticalShotLines = [];
  if (typeof tacticalClearManeuveringForSide === 'function') tacticalClearManeuveringForSide(nextSide);
  setTacticalActiveSide(nextSide, tacticalBattle);
  try { tacticalShowPhaseCard(nextSide); } catch (e) {}
  if (nextSide === 'player') {
    tacticalBeginPlayerTurn();
    resolveAnarchistsAtTurnStart();
    // ⚡ v13.129 (п.7): фаза противника завершена — уведомляем (если боёв несколько)
    try { notifyEnemyPhaseComplete(tacticalBattle, 'nextTurn'); } catch (e) {}
  }
  if (nextSide === 'enemy') resetTacticalEnemyPhaseAP();
  if (tacticalBattle) {
    tacticalBattle.currentTurn = currentTurn;
    tacticalBattle.phaseRevision = (tacticalBattle.phaseRevision || 0) + 1;
  }
  if (appData.map) appData.map.activeSide = getTacticalActiveSide(tacticalBattle);
  appData.currentTurn = currentTurn;
  const tacticalPhasesCompleted = registerCompletedTacticalPhase(tacticalBattle);
  // ⚡ v13.100 (п.6): подавление живёт 1 раунд — по его истечении статус гаснет
  try { if (typeof expireTacticalSuppression === 'function') expireTacticalSuppression(tacticalBattle); } catch (e) {}
  updateUI();
  updateTacticalRoundUI(tacticalBattle);
  log(`=== ХОД ${currentTurn}: ${getTacticalActiveSide(tacticalBattle) === 'player' ? 'своя' : 'противника'} фаза ===`);
  // ⚡ v13.109 (п.2): вызванная по рации артподдержка приходит в начале СВОЕГО хода
  if (getTacticalActiveSide(tacticalBattle) === 'player') {
    try { if (typeof resolveTacticalArtilleryCalls === 'function') resolveTacticalArtilleryCalls(); } catch (e) { console.warn('resolveTacticalArtilleryCalls:', e && e.message); }
  }
  if (tacticalBattle && appData.squads.length && appData.squads.every(tacticalEnemyIsNeutralized)) { retreatFromBattle(true); return; }
  // ⚡ v13.099 (п.9): окно оперативного хода — 5 РАУНДОВ = 10 фаз.
  if (tacticalBattle && tacticalPhasesCompleted >= RPTX_PHASES_PER_WINDOW()) {
    pauseCampaignTacticalBattlesForOrders(tacticalBattle);
    if (appData.campaign.online && typeof onlinePublishTacticalBattlePause === 'function') {
        try { onlinePublishTacticalBattlePause(appData.campaign.tacticalOrdersBarrier); } catch (e) {}
    }
    const pausedCount = (appData.campaign.activeBattles || []).filter(b => b && b.pausedForOrders).length;
    const msg = `⏸ Сыграно 5/5 раундов текущего оперативного хода. Приостановлено боёв: ${pausedCount}. Завершите оперативный ход на оперативной карте, чтобы продолжить тактический бой в следующем оперативном ходу.`;
    log(msg);
    updateTacticalTurnUI();
    showTacticalOrdersPauseNotice();
    saveCurrentBattleState();
    // ⚡ v13.108: подкрепление ещё не расставлено — не выкидываем игрока из боя.
    //    Иначе «действие → вылет на карту кампании → вернуться в бой → действие…»
    //    превращалось в бесконечный цикл: новый отряд так и оставался неразмещённым.
    if (typeof tacticalUnplacedPlayerSquads === 'function' && tacticalUnplacedPlayerSquads().length > 0) {
      log('📍 В бою есть неразмещённые отряды подкрепления — разместите их (режим «🏷️ Разместить»), затем вернитесь на оперативную карту кнопкой «↩️ В кампанию».');
      try { if (typeof setMapMode === 'function') setMapMode('place'); } catch (e) {}
      try { if (typeof activateBattleTab === 'function') activateBattleTab(); } catch (e) {}
      return;
    }
    // ⚡ v13.147 (п.15): при НЕСКОЛЬКИХ идущих боях фаза заканчивается не «вылетом»
    //    на карту кампании, а приглашением продолжить другой бой. Игрока выбрасывает
    //    из боя только если он единственный.
    const otherBattles = (appData.campaign.activeBattles || []).filter(b =>
      b && !b.pausedForOrders && b.id !== (tacticalBattle && tacticalBattle.id) && tacticalBattleStillFought(b));
    if (otherBattles.length > 0) {
      log('⚔️ Фаза завершена. Идут ещё бои: ' + otherBattles.map(b => `гекс (${b.hexKey || '?,?'})`).join(', ') +
          ' — выберите бой в списке активных боёв или нажмите «↩️ В кампанию».');
      try { if (typeof renderActiveBattlesList === 'function') renderActiveBattlesList(); } catch (e) {}
      try { saveData(); } catch (e) {}
      return;
    }
    returnToCampaign();
    return;
  }
  saveData();
  if (tacticalBattle && appData.campaign && appData.campaign.online && typeof onlinePushBattles === 'function') {
    try { onlinePushBattles(true); } catch (e) {}
  }
  if (nextSide === 'enemy' && !(appData.campaign && appData.campaign.online) &&
      !(tacticalBattle && tacticalBattle.pausedForOrders) && typeof window !== 'undefined' &&
      window.tacticalEnemyAI && typeof window.tacticalEnemyAI.schedulePhase === 'function') {
    try { window.tacticalEnemyAI.schedulePhase(); } catch (e) { console.warn('schedule tactical AI:', e); }
  }
}

// ==== ROUND/PHASE PROGRESSION + ORDERS-PAUSE (extracted verbatim from index.html) ====
// ⚡ v13.129 (п.7): при нескольких одновременных тактических боях уведомляем,
//    что фаза противника в конкретном бою завершена — можно переключиться
//    на этот бой и продолжить своим ходом.
function notifyEnemyPhaseComplete(battle, source) {
  if (!battle) return;
  // ⚡ v13.295 (п.5): отдельный онлайн-бой — уведомление о начале своего хода
  //    и при одном бое (раньше порог «≥2 боёв» его глушил: в отдельном бою
  //    всегда ровно один бой). Вызывается при принятии завершённой фазы
  //    противника (online_battles) и при локальном переходе к фазе игрока.
  if (battle.standaloneOnline && appData && appData.campaign && appData.campaign.standaloneOnline) {
    const msg = '🌐 Отдельный онлайн-бой: противник завершил свой ход — ваш ход начался.';
    try { log(msg); } catch (e) {}
    try { if (typeof window.toast === 'function') window.toast(msg, 'info'); } catch (e) {}
    return;
  }
  const list = ((appData && appData.campaign && appData.campaign.activeBattles) || [])
    .filter(b => b && !b.pausedForOrders && tacticalBattleStillFought(b));
  if (list.length < 2) return;
  const hex = String(battle.hexKey || '?,?');
  const msg = `⚔️ Бой на гексе (${hex}): фаза противника завершена — ваш ход. Можно переключиться на этот бой (список активных боёв).`;
  try { log(msg); } catch (e) {}
  try { if (typeof window.toast === 'function') window.toast(msg, 'info'); } catch (e) {}
  try { renderActiveBattlesList(); } catch (e) {}
}
// Уведомления о боях, где противник уже отыграл, а игрок ещё не ходил.
function notifyPendingEnemyPhases(excludeBattleId) {
  const list = ((appData && appData.campaign && appData.campaign.activeBattles) || [])
    .filter(b => b && !b.pausedForOrders && tacticalBattleStillFought(b));
  if (list.length < 2) return;
  list.forEach(b => {
    if (String(b.id) === String(excludeBattleId)) return;
    let side = null;
    try { side = getTacticalActiveSide(b); } catch (e) { side = b.activeSide; }
    if (side !== 'player') return;
    notifyEnemyPhaseComplete(b, 'switch');
  });
}
function updateTacticalRoundUI(battle) {
  battle = battle || getTacticalBattleRecord();
  // ⚡ v13.301 (п.1): подпись «ВАШ ХОД»/«ХОД ПРОТИВНИКА» в полосе раунда
  //    обновляем ДО standalone-ветки: раньше ранний return уводил вызов в
  //    onlineStandaloneUpdateBattleUI, и подпись навсегда оставалась
  //    дефолтной («ВАШ ХОД»), даже когда ходил противник.
  {
    const __sideEl0 = document.getElementById('tacticalRoundSide');
    if (__sideEl0) {
      const __side0 = getTacticalActiveSide(battle);
      const __paused0 = !!(battle && battle.pausedForOrders);
      __sideEl0.textContent = __paused0 ? 'БОЙ НА ПАУЗЕ' : __side0 === 'player' ? 'ВАШ ХОД' : 'ХОД ПРОТИВНИКА';
      __sideEl0.style.color = __paused0 ? '#f1c40f' : __side0 === 'player' ? '#2ecc71' : '#e67e22';
    }
  }
  if (typeof onlineStandaloneUpdateBattleUI === 'function' && appData.campaign && appData.campaign.standaloneOnline) { onlineStandaloneUpdateBattleUI(); return; }
  const progress = getTacticalRoundProgress(battle);
  const activeSideHead = battle ? getTacticalActiveSide(battle) : 'player';
  const attackerSideHead = (battle && battle.placement && battle.placement.attackerSide) ||
    ((appData && appData.map && appData.map.attackerSide) || 'player');
  const phaseSuffix = battle
    ? `· фаза ${battle.battleMode === 'meeting' ? 'встречного боя: ' + (activeSideHead === 'player' ? 'ваша' : 'противника') : activeSideHead === attackerSideHead ? 'атакующего' : 'обороняющегося'}`
    : '';
  // ⚡ v13.108 (п.3): номер раунда в шапке (#turnCounter) и на тактической карте (#turnCounterMap)
  //    всегда отражает прогресс раундов 1/5 во всех режимах (кампания, онлайн, одиночный бой).
  {
    const counterEl = document.getElementById('turnCounter');
    const maxEl = document.getElementById('turnCounterMax');
    const phaseEl = document.getElementById('turnPhaseLabel');
    // ⚡ v13.143 (п.7): в шапке — номер текущего раунда, а в подписи тактической
    //    карты дополнительно — сколько раундов уже сыграно. Так игрок видит и
    //    «идёт 5-й раунд», и «сыграно 4 из 5» — без путаницы «раунд не закончен».
    const playedRounds = progress ? Math.min(progress.roundsDone, progress.roundsPerTurn) : 0;
    if (counterEl) counterEl.innerText = progress
      ? Math.min(progress.roundsPerTurn, progress.roundsDone + 1) : 1;
    if (maxEl) maxEl.innerText = progress ? progress.roundsPerTurn : 5;
    if (phaseEl) phaseEl.innerText = phaseSuffix;
    const mapCounterEl = document.getElementById('turnCounterMap');
    if (mapCounterEl) {
      // ⚡ v13.208 (п.5): в меню тактического боя всегда виден оперативный гекс,
      //    на котором происходит бой (взводам «гекс (c,r)» вместо догадок).
      const battleHexKey = battle && battle.hexKey ? String(battle.hexKey) :
        (appData && appData.map && appData.map.hexKey ? String(appData.map.hexKey) : null);
      const hexSuffix = battleHexKey ? ` · гекс (${battleHexKey})` : '';
      mapCounterEl.textContent = progress.windowComplete
        ? `Сыграно раундов: ${progress.roundsPerTurn}/${progress.roundsPerTurn} — завершите оперативный ход${hexSuffix}`
        : `Сыграно раундов: ${playedRounds}/${progress.roundsPerTurn} · идёт раунд ${Math.min(progress.roundsPerTurn, progress.roundsDone + 1)}${phaseSuffix ? ' ' + phaseSuffix : ''}${hexSuffix}`;
    }
  }
  const bar = document.getElementById('tacticalRoundBar');
  if (!bar) return;
  if ((appData.mapEditor && appData.mapEditor.active) ||
      (typeof hexEditorState !== 'undefined' && hexEditorState)) { bar.style.display = 'none'; return; }
  // ⚡ v13.301: полоса раунда — только когда бой действительно идёт (есть запись
  //    боя или одиночный бой стартовал). На подготовке (мастер одиночного боя,
  //    лобби) полоса и её кнопки скрыты: раньше здесь всегда стоял 'flex', а
  //    «✅ Завершить бой» оставалась висеть поверх подготовки ещё от прошлого боя.
  const battleRunning = !!(battle || (appData._standaloneSetup && appData._standaloneSetup.started));
  bar.style.display = battleRunning ? 'flex' : 'none';
  if (!battleRunning) {
    ['btnFinishBattle', 'btnFinishStandaloneBattle', 'btnReturnToCampaign', 'btnForceFinishBattleAsDraw', 'btnRetreatBattle', 'btnFinishBattleBySuperiority'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.style.display = 'none';
    });
  }
  const label = document.getElementById('tacticalRoundLabel');
  // ⚡ v13.099 (п.9): счётчик — РАУНДЫ: «Раунд X/5». Раунд закрывается, когда
  //    отыграли обе фазы (атакующего и обороняющегося).
  const playedRoundsLabel = Math.min(progress.roundsDone, progress.roundsPerTurn);
  // ⚡ v13.143 (п.7): «Раунд X/5» — текущий раунд, а сыгранные раунды и фаза
  //    показываются рядом, поэтому «5/5» больше не означает «всё закончено».
  if (label) label.textContent = progress.windowComplete
    ? `Раунд ${progress.roundsPerTurn}/${progress.roundsPerTurn} — завершён`
    : `Раунд ${Math.min(progress.roundsPerTurn, progress.roundsDone + 1)}/${progress.roundsPerTurn}`;
  const windowLabel = document.getElementById('tacticalRoundProgress');
  if (windowLabel) windowLabel.textContent = progress.paused
    ? '⏸ Окно 5 раундов закрыто — завершите оперативный ход'
    : `Сыграно ${playedRoundsLabel}/${progress.roundsPerTurn} раундов` + (progress.round < progress.roundsPerTurn ? ` (в этом раунде — фаза ${(progress.completed % 2) + 1}/2)` : '');
  const sideLabel = document.getElementById('tacticalRoundSide');
  if (sideLabel) {
    const side = getTacticalActiveSide(battle);
    sideLabel.textContent = progress.paused ? 'БОЙ НА ПАУЗЕ' : side === 'player' ? 'ВАШ ХОД' : 'ХОД ПРОТИВНИКА';
    sideLabel.style.color = progress.paused ? '#f1c40f' : side === 'player' ? '#2ecc71' : '#e67e22';
  }
}
function tacticalOrdersPauseMessage() {
  const online = !!(appData.campaign && appData.campaign.online);
  return 'Сыграно 5/5 тактических раундов оперативного хода — бои приостановлены. Чтобы продолжить тактический бой в следующем оперативном ходу, завершите оперативный ход кнопкой «⏭️ Завершить ход» на оперативной карте.' +
    (online ? ' В онлайн-игре это должны сделать оба игрока.' : '');
}
function renderTacticalOrdersPauseBanner() {
  const banner = document.getElementById('tacticalOrdersPauseBanner');
  if (!banner) return;
  const campaign = appData && appData.campaign;
  const paused = !!(campaign && (campaign.tacticalOrdersBarrier ||
    (campaign.activeBattles || []).some(battle => battle && battle.pausedForOrders)));
  banner.style.display = paused ? 'block' : 'none';
  banner.textContent = paused ? '⏸ ' + tacticalOrdersPauseMessage() : '';
  if (!paused) window.__tacticalOrdersPauseNoticeKey = null;
}
function showTacticalOrdersPauseNotice(force) {
  const campaign = appData && appData.campaign;
  const battle = campaign && (campaign.activeBattles || []).find(item => item && item.pausedForOrders);
  if (!campaign || (!campaign.tacticalOrdersBarrier && !battle)) return false;
  renderTacticalOrdersPauseBanner();
  const barrier = campaign.tacticalOrdersBarrier || battle;
  const key = `${barrier.pausedAtOperationalTurn ?? campaign.currentTurn}:${barrier.pausedCampaignTime ?? campaign.currentTime}`;
  if (!force && window.__tacticalOrdersPauseNoticeKey === key) return false;
  const overlay = document.getElementById('tacticalOrdersPauseOverlay');
  if (!overlay) return false;
  const text = document.getElementById('tacticalOrdersPauseText');
  if (text) text.textContent = tacticalOrdersPauseMessage();
  window.__tacticalOrdersPauseNoticeKey = key;
  overlay.style.display = 'flex';
  const acknowledge = document.getElementById('tacticalOrdersPauseAcknowledge');
  if (acknowledge && typeof acknowledge.focus === 'function') acknowledge.focus();
  return true;
}
function closeTacticalOrdersPauseNotice(returnToOrders) {
  const overlay = document.getElementById('tacticalOrdersPauseOverlay');
  if (overlay) overlay.style.display = 'none';
  if (returnToOrders && appData.currentBattleId &&
      typeof returnToCampaign === 'function') returnToCampaign();
  renderTacticalOrdersPauseBanner();
}

function registerCompletedTacticalPhase(battle) {
  if (!battle) {
    if (appData) {
      appData._standaloneTacticalPhasesCompleted = Math.max(0, Math.floor(Number(appData._standaloneTacticalPhasesCompleted) || 0)) + 1;
      if (appData.map) appData.map.tacticalPhasesCompleted = appData._standaloneTacticalPhasesCompleted;
      return appData._standaloneTacticalPhasesCompleted;
    }
    return 0;
  }
  const existing = Number(battle.tacticalPhasesCompleted);
  if (Number.isFinite(existing) && existing >= 0) {
    battle.tacticalPhasesCompleted = Math.floor(existing) + 1;
  } else {
    // Однократно восстанавливаем счётчик старых сохранений, у которых поля ещё нет.
    battle.tacticalPhasesCompleted = Math.max(0, (Number(battle.currentTurn) || 1) - (Number(battle.windowStartTurn) || 1));
  }
  if (battle.tacticalMap) battle.tacticalMap.tacticalPhasesCompleted = battle.tacticalPhasesCompleted;
  if (appData && appData.map && String(appData.currentBattleId || '') === String(battle.id || '')) {
    appData.map.tacticalPhasesCompleted = battle.tacticalPhasesCompleted;
  }
  return battle.tacticalPhasesCompleted;
}

function pauseCampaignTacticalBattlesForOrders(sourceBattle, pauseInfo) {
  if (appData.campaign && appData.campaign.standaloneOnline) return false;
  const campaign = appData.campaign || (appData.campaign = {});
  pauseInfo = pauseInfo || {};
  const finiteField = (value, fallback) => {
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  };
  const onlineTurn = campaign.online && typeof ONLINE !== 'undefined' && ONLINE.match
    ? finiteField(ONLINE.match.turn, campaign.currentTurn || 1) : (campaign.currentTurn || 1);
  const pausedAtOperationalTurn = finiteField(pauseInfo.pausedAtOperationalTurn, onlineTurn);
  const pausedCampaignTime = finiteField(pauseInfo.pausedCampaignTime, Number(appData.currentTime ?? campaign.currentTime ?? 0));
  const pausedCampaignTurn = finiteField(pauseInfo.pausedCampaignTurn, Number(campaign.currentTurn || 1));
  const sourceId = pauseInfo.pauseSourceBattleId || (sourceBattle && sourceBattle.id) || null;
  campaign.tacticalOrdersBarrier = {
    pausedAtOperationalTurn,
    pausedCampaignTime,
    pausedCampaignTurn,
    sourceBattleId: sourceId,
    requiredReadyPlayers: campaign.online ? 2 : 1
  };
  // ⚡ fix 2 бои: паузим только бои достигшие 5/5 раундов, остальные продолжают идти
  const RPT = (typeof TACTICAL_ROUNDS_PER_OPERATIONAL_TURN === 'number' ? TACTICAL_ROUNDS_PER_OPERATIONAL_TURN : 5);
  let pausedCount = 0;
  (campaign.activeBattles || []).forEach(battle => {
    if (!battle) return;
    const roundsDone = (typeof tacticalRoundsCompletedForBattle === 'function') ? tacticalRoundsCompletedForBattle(battle) : 0;
    // ⚡ v13.143 (п.7): бой останавливаем и за одну фазу до конца окна — иначе он
    //    «висит» с показанным 5/5 и мешает завершить оперативный ход.
    const nearComplete = (typeof tacticalWindowNearlyComplete === 'function') ? tacticalWindowNearlyComplete(battle) : false;
    const isCompleted = roundsDone >= RPT || nearComplete || (battle.tacticalPhasesCompleted !== undefined && Number(battle.tacticalPhasesCompleted) >= (typeof tacticalRoundsWindowPhases === 'function' ? tacticalRoundsWindowPhases() : 10));
    // если бой ещё не доигран до 5/5 — не трогаем, он остаётся активным
    if (!isCompleted && String(battle.id) !== String(sourceId)) {
      return;
    }
    battle.pausedForOrders = true;
    battle.pausedAtOperationalTurn = pausedAtOperationalTurn;
    battle.pausedCampaignTime = pausedCampaignTime;
    battle.pausedCampaignTurn = pausedCampaignTurn;
    battle.pauseSourceBattleId = sourceId;
    if (!Number.isFinite(Number(battle.tacticalPhasesCompleted))) {
      battle.tacticalPhasesCompleted = Math.max(0, (Number(battle.currentTurn) || 1) - (Number(battle.windowStartTurn) || 1));
    }
    if (battle.tacticalMap) {
      battle.tacticalMap.pausedForOrders = true;
      battle.tacticalMap.tacticalPhasesCompleted = battle.tacticalPhasesCompleted;
    }
    pausedCount++;
  });
  // текущий открытый бой тоже паузим только если он завершил окно
  const curBattle = appData.currentBattleId ? (campaign.activeBattles || []).find(b => String(b.id) === String(appData.currentBattleId)) : null;
  if (curBattle && curBattle.pausedForOrders) {
    if (appData.map) appData.map.pausedForOrders = true;
  } else if (appData.map) {
    // если текущий бой не достиг 5/5 — не ставим паузу на карту
    if (appData.map.pausedForOrders && pausedCount === 0) delete appData.map.pausedForOrders;
  }
  appData.currentTime = pausedCampaignTime;
  campaign.currentTime = pausedCampaignTime;
  campaign.currentTurn = pausedCampaignTurn;
  appData.currentTurn = pausedCampaignTurn;
  if (appData.currentBattleId && typeof updateTacticalTurnUI === 'function') updateTacticalTurnUI();
  return (campaign.activeBattles || []).length;
}

function resumePausedCampaignBattlesAfterOrders(operationalTurn, allowOffline) {
  const campaign = appData && appData.campaign;
  if (!campaign) return false;
  const paused = (campaign.activeBattles || []).filter(b => b && b.pausedForOrders);
  const barrier = campaign.tacticalOrdersBarrier;
  if (!paused.length && !barrier) return false;
  const online = !!(campaign.online && typeof ONLINE !== 'undefined' && ONLINE.started);
  if (online) {
    const turnNo = Number(operationalTurn ?? (ONLINE.match && ONLINE.match.turn));
    const pausedAt = Number(barrier && barrier.pausedAtOperationalTurn);
    if (!Number.isFinite(turnNo) ||
        (Number.isFinite(pausedAt) && turnNo <= pausedAt) ||
        paused.some(b => turnNo <= Number(b.pausedAtOperationalTurn || 0))) return false;
    if (ONLINE.match && Number.isFinite(Number(ONLINE.match.time))) {
      campaign.currentTime = Number(ONLINE.match.time);
      campaign.opTurnStartTime = Number(ONLINE.match.time);
      appData.currentTime = Number(ONLINE.match.time);
    }
    campaign.currentTurn = turnNo;
  } else if (!allowOffline) {
    return false;
  }
  paused.forEach(b => {
    b.pausedForOrders = false;
    // Начинается новый десятиминутный tactical window после приказов: счётчик
    // раундов нового оперативного хода снова 0/5 (v13.099 п.9).
    b.tacticalPhasesCompleted = 0;
    // ⚡ v13.143 (п.3): счётчик обнулился — разрешаем принять фазу оппонента
    //    с тем же номером счётчика в новом окне.
    b.lastAcceptedOppPhase = null;
    b.windowStartTurn = Number(b.currentTurn) || 1;
    delete b.pausedAtOperationalTurn;
    delete b.pausedCampaignTime;
    delete b.pausedCampaignTurn;
    delete b.pauseSourceBattleId;
    if (b.tacticalMap) {
      b.tacticalMap.pausedForOrders = false;
      b.tacticalMap.tacticalPhasesCompleted = 0;
    }
  });
  campaign.tacticalOrdersBarrier = null;
  if (appData.map) {
    appData.map.pausedForOrders = false;
    appData.map.tacticalPhasesCompleted = 0;
  }
  if (typeof closeTacticalOrdersPauseNotice === 'function') closeTacticalOrdersPauseNotice();
  if (typeof updateTacticalRoundUI === 'function') updateTacticalRoundUI();
  try { if (typeof renderActiveBattlesList === 'function') renderActiveBattlesList(); } catch (e) {}
  try { if (typeof saveData === 'function') saveData(); } catch (e) {}
  if (online && typeof onlinePushBattles === 'function') {
    try { onlinePushBattles(true); } catch (e) {}
  }
  return true;
}

// ==== ANARCHIST SQUAD AI (extracted verbatim from index.html) ====
// ═══════════════════════════════════════════════════════════════════════════
// ⚡ v13.213: ПЕРЕРАБОТКА КАРТЫ «АНАРХИСТЫ».
//    Отряд с эффектом «Анархисты» (и без «Комиссара» во взводе) действует
//    САМ, как тактический ИИ: в начале фазы игрока он сам стреляет и сам
//    двигается. Приказы игрока этому отряду не подчиняются — движение и
//    огонь игроком не командуются, но СПЕЦДЕЙСТВИЯ игрок прожимать может
//    (гранаты, связка, ПТ-гранаты, дымы, огнемёт, термит).
// ═══════════════════════════════════════════════════════════════════════════
function tacticalSquadIsAnarchist(squad) {
  return !!(squad && squad.effects && squad.effects.anarchists);
}

// Взвод взял «Комиссар» → автономия анархистов отключается (карта отменяется).
function anarchistPlatoonTookCommissar(squad) {
  const hasCard = (u) => !!u && (
    (u.cardSelection && Array.isArray(u.cardSelection.cards) &&
      u.cardSelection.cards.some(c => c && (c === 'Комиссар' || c.name === 'Комиссар'))) ||
    ((u.appliedCards || []).includes('Комиссар')) ||
    ((u.squads || []).some(s => s && (s.appliedCards || []).includes('Комиссар'))));
  const camp = appData && appData.campaign;
  const owner = (camp && squad && squad.opUnitName)
    ? (camp.opUnits || []).find(u => u && u.name === squad.opUnitName) : null;
  return hasCard(owner) || hasCard(squad);
}

// Доступные автономному отряду действия (зеркало actionOptions тактического ИИ).
function anarchistActionOptions(squad) {
  const out = [];
  if (!squad.armor) {
    if (Number(squad.grenades) > 0) { out.push({ id: 'satchel' }); out.push({ id: 'grenades' }); }
    if (squad.effects && squad.effects.molotov && typeof molotovBottlesStock === 'function' && molotovBottlesStock(squad) > 0) out.push({ id: 'molotovThrow' });
    if (Number(squad.atRifleGrenades) > 0) out.push({ id: 'atGrenade' });
    if (Number(squad.ammoSmall) > 0) { out.push({ id: 'smallArms' }); out.push({ id: 'suppressiveFire' }); }
    if (Number(squad.ammoOrdnance) > 0) out.push({ id: 'ordnance' });
    if (typeof mapActionHasSniper === 'function' && mapActionHasSniper(squad) && Number(squad.ammoSmall) > 0) out.push({ id: 'sniper' });
    out.push({ id: 'melee' });
  } else {
    const lib = (typeof getFactionCrewWeapons === 'function') ? (getFactionCrewWeapons(squad.faction) || []) : [];
    (squad.crewInstances || []).forEach(ci => {
      const weapon = ci && lib.find(w => w && w.name === ci.weaponName);
      if (!ci || ci.active === false || ci.deployed === false || ci.status === 'destroyed' || ci.status === 'blinded' || !weapon) return;
      if (!(ci.fighterIndices || []).some(i => squad.fighters[i] && squad.fighters[i].hp > 0 && !squad.fighters[i].isAway)) return;
      if (weapon.type === 'mg' && Number(squad.ammoSmall) > 0 &&
          (typeof tacticalBtrCanFire !== 'function' || tacticalBtrCanFire(squad))) {
        out.push({ id: 'smallArms', extra: { vehicleWeaponKey: ci.uniqueKey } });
      }
      if (['at_gun', 'tank_gun'].includes(weapon.type) && Number(squad.ammoOrdnance) > 0) {
        out.push({ id: 'vehicle', extra: { vehicleWeaponKey: ci.uniqueKey } });
      }
      if (['at_gun', 'tank_gun', 'mortar'].includes(weapon.type) && Number(squad.ammoOrdnance) > 0) {
        out.push({ id: 'ordnance', extra: { vehicleWeaponKey: ci.uniqueKey } });
      }
    });
  }
  const lib2 = (typeof getFactionCrewWeapons === 'function') ? (getFactionCrewWeapons(squad.faction) || []) : [];
  const molotov = lib2.find(w => w && w.type === 'mortar' && w.isMolotov);
  if (molotov && (squad.crewInstances || []).some(ci => ci && ci.weaponName === molotov.name &&
      ci.active !== false && Number(squad.ammoOrdnance) > 0)) out.push({ id: 'molotovCrew' });
  const amp = lib2.find(w => w && w.type === 'mortar' && w.isAmpulomet);
  if (amp && (squad.crewInstances || []).some(ci => ci && ci.weaponName === amp.name &&
      ci.active !== false && Number(squad.ammoOrdnance) > 0)) out.push({ id: 'ampulomet' });
  if (Number(squad.thermiteCharges) > 0) out.push({ id: 'thermite' });
  if (squad.effects && squad.effects.flamethrower && squad.effects.flamethrower.charges > 0) out.push({ id: 'flamethrower' });
  return out;
}

// Приоритет цели: против техники — ПТ-действия, против пехоты — общий огонь.
function anarchistActionScore(squad, item, actionId) {
  const target = item.squad;
  const dist = Number(item.evaluation && item.evaluation.dist) || 0;
  const vehicle = !!(target.armor || target.isVehicle);
  const remaining = (target.fighters || []).filter(f => f && Number(f.hp) > 0).length;
  const antiArmor = ['satchel', 'atGrenade', 'molotovCrew', 'molotovThrow', 'ampulomet', 'vehicle', 'ordnance'].includes(actionId);
  let score = 5 + Math.min(remaining, 10) * 0.25 + (vehicle === antiArmor ? 2.5 : (vehicle ? -3 : 0)) - dist * 0.2;
  if (actionId === 'satchel') score += 2.5;   // связка гранат — главный ПТ инструмент
  if (actionId === 'grenades' && vehicle) score -= 5;
  if (actionId === 'melee' && vehicle) score -= 6;
  return score;
}

// Сколько гранат в связке — как у тактического ИИ (по броне цели).
function anarchistSatchelExtra(squad, target) {
  const armor = (target && target.armor) || {};
  const estimate = Number(armor.side ?? armor.front ?? armor.rear) || 10;
  return Math.min(Number(squad.grenades) || 1, Math.max(1, Math.ceil(estimate / 7) + 1));
}

// Автономное действие отряда игрока: тот же общий диспетчер (mapRunAttack),
// но стрелок — из appData.squads, цель — из enemySquads.
function runAnarchistAction(squad, squadIndex, targetIndex, actionId, extra) {
  const onlineStandalone = typeof onlineStandaloneSession === 'function' && onlineStandaloneSession();
  if (!appData || !appData.map || !appData.map.grid || (appData.campaign && appData.campaign.online && !onlineStandalone) ||
      getTacticalActiveSide() !== 'player' || !Array.isArray(appData.squads)) {
    return { ok: false, reason: 'Автономное действие анархистов доступно только в офлайн-фазе игрока.' };
  }
  const allowed = ['smallArms', 'ordnance', 'vehicle', 'sniper', 'suppressiveFire', 'grenades', 'satchel',
    'atGrenade', 'melee', 'molotovCrew', 'molotovThrow', 'ampulomet', 'thermite', 'flamethrower'];
  if (!Number.isInteger(targetIndex) || !allowed.includes(String(actionId))) {
    return { ok: false, reason: 'Недопустимое действие анархистов.' };
  }
  if (typeof mapActionDefById !== 'function' || typeof mapActionEvalTarget !== 'function' || typeof mapRunAttack !== 'function') {
    return { ok: false, reason: 'Общий диспетчер тактических действий не загружен.' };
  }
  const target = (appData.map.enemySquads || [])[targetIndex];
  const def = mapActionDefById(actionId);
  if (!target || !def) return { ok: false, reason: 'Цель отсутствует.' };
  const evalResult = mapActionEvalTarget(def, squadIndex, targetIndex, extra, 'player');
  if (!evalResult.ok) return { ok: false, reason: evalResult.reason || 'Цель недопустима.' };
  const action = actionId === 'melee' ? 'melee' : 'attack';
  const context = { side: 'player', ai: true, anarchist: true, squad, index: squadIndex, targetIndex, targetSquad: target, extra };
  if (!tacticalActionAllowed(squad, action, true, context)) {
    return { ok: false, reason: __tacticalActionRefusal || 'Действие запрещено.' };
  }
  const oldSquad = currentSquad, oldIndex = currentSquadIndex;
  const oldTarget = appData.map.attackTargetEnemyIdx;
  const oldAreaMode = appData.map.tacticalAreaFireMode;
  const oldVehicleWeapon = appData.map.selectedVehicleFireWeaponKey;
  const oldMorale = morale, oldMoraleSource = moraleSourceIdx;
  const oldAttackDistance = tacticalAttackState.distance;
  const oldContext = __tacticalAIActionContext;
  const apBefore = getTacticalSideAP(squad, 'player');
  let thrownError = null;
  try {
    currentSquad = squad;
    currentSquadIndex = squadIndex;
    __tacticalAIActionContext = context;
    appData.map.attackTargetEnemyIdx = targetIndex;
    appData.map.tacticalAreaFireMode = false;
    appData.map.selectedVehicleFireWeaponKey = extra && typeof extra === 'object' ? extra.vehicleWeaponKey || null : null;
    appData.map.lastAttackOutcome = null;
    // ⚡ v13.281 (п.5а): дистанция пишется в объект состояния атаки (не в DOM).
    tacticalAttackState.distance = Math.max(1, evalResult.dist);
    mapRunAttack(actionId, extra);
  } catch (error) {
    thrownError = error;
    try { console.warn('runAnarchistAction:', error); } catch (e) {}
  } finally {
    currentSquad = oldSquad;
    currentSquadIndex = oldIndex;
    __tacticalAIActionContext = oldContext;
    appData.map.attackTargetEnemyIdx = oldTarget;
    appData.map.tacticalAreaFireMode = oldAreaMode;
    appData.map.selectedVehicleFireWeaponKey = oldVehicleWeapon;
    morale = oldMorale;
    moraleSourceIdx = oldMoraleSource;
    tacticalAttackState.distance = oldAttackDistance;
    try { updateUI(); } catch (e) {}
    try { saveData(); } catch (e) {}
  }
  const apAfter = getTacticalSideAP(squad, 'player');
  const outcome = appData.map.lastAttackOutcome || null;
  const spent = apBefore - apAfter;
  if (thrownError) return { ok: false, reason: thrownError.message || 'Ошибка при выполнении атаки.', spentAP: spent, outcome };
  if (actionId === 'melee' && typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad)) {
    return { ok: true, spentAP: spent, outcome: outcome || { kind: 'meleeEngagement', target: target.name } };
  }
  if (spent <= 0 && !outcome) return { ok: false, reason: 'Действие не прошло проверку оружия, боеприпасов или ОД.', spentAP: 0, outcome: null };
  return { ok: true, spentAP: spent, outcome };
}

function anarchistPlayerIsDefender() {
  const map = appData && appData.map;
  const battle = typeof getTacticalBattleRecord === 'function' ? getTacticalBattleRecord() : null;
  if ((battle && (battle.battleMode === 'meeting' || (battle.placement && battle.placement.battleMode === 'meeting'))) ||
      (map && map.battleMode === 'meeting')) return false;
  const attacker = (battle && battle.placement && battle.placement.attackerSide) ||
    (battle && battle.tacticalMap && battle.tacticalMap.attackerSide) || (map && map.attackerSide) || 'player';
  return attacker !== 'player';
}

// Самовольное движение: атакующие сближаются с противником, обороняющиеся
// занимают укрытия и огневые позиции, сохраняя дистанцию для отражения атаки.
function runAnarchistMovement(squad, squadIndex) {
  const map = appData && appData.map;
  if (!map || !map.grid || typeof getMovementCost !== 'function' || typeof getHexNeighbors !== 'function') return false;
  const start = (typeof getBattleSquadHex === 'function') ? getBattleSquadHex(map.grid, squadIndex, false) : null;
  if (!start) return false;
  const ap = (typeof getAP === 'function') ? getAP(squadIndex) : 0;
  if (!(ap > 0)) return false;
  const defending = anarchistPlayerIsDefender();
  const targets = (map.enemySquads || []).map((e, i) => ({ e, pos: getBattleSquadHex(map.grid, i, true) }))
    .filter(x => x.pos && x.e && !x.e.isDestroyed && !x.e.isRetreated && !x.e.isSurrendered &&
      x.e.detected && !x.e.hidden && !x.e.camouflaged);
  const occupiedOwn = new Set();
  (appData.squads || []).forEach((s, i) => {
    if (i !== squadIndex && s && !s.isDestroyed && !s.isRetreated) {
      const p = getBattleSquadHex(map.grid, i, false);
      if (p) occupiedOwn.add(p.key);
    }
  });
  const occupiedEnemy = new Set();
  (map.enemySquads || []).forEach((e, i) => {
    const p = getBattleSquadHex(map.grid, i, true);
    if (p) occupiedEnemy.add(p.key);
  });
  const best = new Map([[start.key, 0]]);
  const previous = new Map();
  const queue = [{ key: start.key, cost: 0 }];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    if (cur.cost !== best.get(cur.key)) continue;
    for (const next of getHexNeighbors(cur.key)) {
      if (!map.grid[next] || occupiedOwn.has(next) || occupiedEnemy.has(next)) continue;
      const remaining = Math.max(0, ap - cur.cost);
      const cost = getMovementCost(squad, cur.key, next, false, remaining);
      if (!Number.isFinite(cost)) continue;
      const total = cur.cost + cost;
      if (total > ap || total >= (best.get(next) ?? Infinity)) continue;
      best.set(next, total);
      previous.set(next, cur.key);
      queue.push({ key: next, cost: total });
    }
  }
  let chosen = null;
  best.forEach((spent, key) => {
    if (key === start.key) return;
    const [col, row] = key.split(',').map(Number);
    const cell = map.grid[key] || {};
    const cover = (typeof getTacticalCoverMod === 'function') ? getTacticalCoverMod(cell.type) : 0;
    const height = Math.min(2, Number(cell.level) || 0);
    let score = cover * 0.55 + height * 0.2 - spent * 0.06;
    if (targets.length) {
      const nearest = Math.min(...targets.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row)));
      const before = Math.min(...targets.map(x => hexGridDistance(start.col, start.row, x.pos.col, x.pos.row)));
      if (defending) {
        // Защитник выбирает укрытие в разумной близости от противника, но не
        // сближается агрессивно: предпочтительная огневая дистанция 2–4 гекса.
        if (nearest > 6) return;
        score += Math.max(-1.5, 1.4 - Math.abs(nearest - 3) * 0.45);
        if (nearest < 2) score -= 1.5;
      } else {
        if (nearest >= before) return;
        score += (before - nearest) * 1.2;
      }
    } else if (!defending) {
      score -= 0.3; // атакующий без видимой цели предпочитает укрытие на месте
    }
    if (defending) {
      const current = map.grid[start.key] || {};
      const currentCover = (typeof getTacticalCoverMod === 'function') ? getTacticalCoverMod(current.type) : 0;
      const currentHeight = Math.min(2, Number(current.level) || 0);
      const currentScore = currentCover * 0.55 + currentHeight * 0.2;
      if (score <= currentScore + 0.15) return; // не покидать уже подходящую позицию
    }
    if (!chosen || score > chosen.score) chosen = { key, score, spent };
  });
  if (!chosen || !previous.has(chosen.key)) return false;
  const path = [];
  for (let key = chosen.key; key !== start.key; key = previous.get(key)) {
    if (!previous.has(key)) return false;
    path.unshift(key);
  }
  log(`🌀 Анархисты: «${squad.name}» двигается самовольно — к (${chosen.key}).`);
  const oldContext = __tacticalAIActionContext;
  let moved = false;
  try {
    __tacticalAIActionContext = { side: 'player', ai: true, anarchist: true, squad, index: squadIndex };
    moved = !!tacticalMoveAlongPath(squadIndex, path, chosen.key);
  } finally {
    __tacticalAIActionContext = oldContext;
  }
  return moved;
}

// Ход автономного анархиста: огонь → движение → огонь.
function runAnarchistSquadTurn(squad, squadIndex) {
  const map = appData && appData.map;
  if (!map || !map.grid) return;
  let fired = 0;
  const tryFire = () => {
    if (fired >= 3) return false;
    const options = anarchistActionOptions(squad);
    const candidates = [];
    options.forEach(action => {
      let available = [];
      try { available = mapActionAvailableTargetsForSide(squadIndex, action.id, action.extra, 'player'); } catch (e) {}
      available.forEach(item => {
        if (!item || !item.squad) return;
        const dist = Number(item.evaluation && item.evaluation.dist);
        if (!Number.isFinite(dist)) return;
        const extra = action.id === 'satchel' ? anarchistSatchelExtra(squad, item.squad) : action.extra;
        candidates.push({ id: action.id, extra, targetIndex: item.idx, score: anarchistActionScore(squad, item, action.id) });
      });
    });
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    if (!best) return false;
    const result = runAnarchistAction(squad, squadIndex, best.targetIndex, best.id, best.extra);
    if (!result || !result.ok) return false;
    fired++;
    return true;
  };
  const ap = () => ((typeof getAP === 'function') ? getAP(squadIndex) : 0);
  while (getTacticalActiveSide() === 'player' && ap() > 0 && !squad.isDestroyed && tryFire()) { /* ещё выстрел */ }
  if (typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad)) {
    while (fired < 5 && ap() > 0 && !squad.isDestroyed && tryFire()) { /* рукопашная */ }
    return;
  }
  runAnarchistMovement(squad, squadIndex);
  while (fired < 5 && getTacticalActiveSide() === 'player' && ap() > 0 && !squad.isDestroyed && tryFire()) { /* добор */ }
}

// ⚡ v13.213: в начале фазы игрока отряды-анархисты (без «Комиссара» во взводе)
//    действуют автономно — сами стреляют и сами двигаются.
function resolveAnarchistsAtTurnStart() {
  const onlineStandalone = typeof onlineStandaloneSession === 'function' && onlineStandaloneSession();
  if (appData && appData.campaign && appData.campaign.online && !onlineStandalone) return; // кампания онлайн сохраняет автономные ходы игроков
  (appData && appData.squads || []).forEach(squad => {
    if (!tacticalSquadIsAnarchist(squad) || squad.isDestroyed || squad.isRetreated || squad.isSurrendered || squad.isRouting) return;
    if (anarchistPlatoonTookCommissar(squad)) {
      delete squad.effects.anarchists;
      delete squad.anarchistAutonomous;
      try { log(`🫡 «Комиссар» отменяет эффект «Анархисты» у «${squad.name}».`); } catch (e) {}
      return;
    }
    const idx = appData.squads.indexOf(squad);
    if (!(typeof getAP === 'function' && getAP(idx) > 0)) return;
    log(`🌀 Анархисты: «${squad.name}» не подчиняется приказам и действует сам.`);
    try { runAnarchistSquadTurn(squad, idx); } catch (error) {
      try { console.warn('anarchist autonomous turn:', error); } catch (e) {}
    }
  });
}


// ==== AI ACTION DISPATCH + WEAPON SHOT LIMITS (extracted verbatim from index.html) ====
// Выполняет выбранную ИИ атаку штатной функцией боя: подготовка цели/дальности/
// укрытия едина с картой игрока, а вся стрельба, боеприпасы и лимиты остаются
// внутри существующих attack* функций.
function runTacticalAIAction(squad, targetIndex, actionId, extra) {
  if (!appData || !appData.map || !appData.map.grid || (appData.campaign && appData.campaign.online) ||
      getTacticalActiveSide() !== 'enemy' || !Array.isArray(appData.map.enemySquads)) {
    return { ok: false, reason: 'Тактический ИИ доступен только в офлайн-фазе противника.' };
  }
  const shooterIndex = appData.map.enemySquads.indexOf(squad);
  if (shooterIndex < 0 || !Number.isInteger(targetIndex) ||
      !['smallArms', 'ordnance', 'vehicle', 'sniper', 'suppressiveFire', 'dotmg', 'grenades', 'satchel', 'atGrenade', 'melee', 'molotovCrew', 'molotovThrow', 'ampulomet', 'thermite', 'flamethrower', 'panzerblinde'].includes(String(actionId))) {
    return { ok: false, reason: 'Недопустимый отряд, цель или тип действия ИИ.' };
  }
  if (typeof mapActionDefById !== 'function' || typeof mapActionEvalTarget !== 'function' || typeof mapRunAttack !== 'function') {
    return { ok: false, reason: 'Общий диспетчер тактических действий не загружен.' };
  }
  const opposingSquads = appData.squads || [];
  const target = opposingSquads[targetIndex];
  const def = mapActionDefById(actionId);
  if (!target || !def) return { ok: false, reason: 'Цель отсутствует.' };
  const evalResult = mapActionEvalTarget(def, shooterIndex, targetIndex, extra, 'enemy');
  if (!evalResult.ok) return { ok: false, reason: evalResult.reason || 'Цель недопустима.' };
  const action = actionId === 'melee' ? 'melee' : 'attack';
  const context = { side: 'enemy', ai: true, squad, index: shooterIndex, targetIndex, targetSquad: target, extra };
  if (!tacticalActionAllowed(squad, action, true, context)) {
    return { ok: false, reason: __tacticalActionRefusal || 'Действие запрещено.' };
  }
  const oldSquad = currentSquad, oldIndex = currentSquadIndex;
  const oldTarget = appData.map.attackTargetEnemyIdx;
  const oldAreaMode = appData.map.tacticalAreaFireMode;
  const oldVehicleWeapon = appData.map.selectedVehicleFireWeaponKey;
  const oldMorale = morale, oldMoraleSource = moraleSourceIdx;
  const oldAttackDistance = tacticalAttackState.distance;
  const oldContext = __tacticalAIActionContext;
  const apBefore = getTacticalSideAP(squad, 'enemy');
  let thrownError = null;
  try {
    currentSquad = squad;
    currentSquadIndex = shooterIndex;
    __tacticalAIActionContext = context;
    appData.map.attackTargetEnemyIdx = targetIndex;
    appData.map.tacticalAreaFireMode = false;
    appData.map.selectedVehicleFireWeaponKey = extra && typeof extra === 'object' ? extra.vehicleWeaponKey || null : null;
    appData.map.lastAttackOutcome = null;
    // ⚡ v13.275 (замечание: «бот бронетехникой ведёт себя странно, не сделал
    //    ни одного выстрела по моим танкам»): с v13.271 главный калибр и спаренный
    //    пулемёт стреляют только по зоне наведения, а ИИ перед выстрелом раньше
    //    не наводился (наводка была лишь «для разведки» при пустом БК) — каждый
    //    выстрел орудия отказывал «вне зоны наведения», и танк молча кружил без
    //    стрельбы. Перед атакой орудием/ПТО ИИ мгновенно наводится на гекс цели
    //    (та же зона, что у игрока, но без паузы «Остановка/наведение»).
    if ((actionId === 'ordnance' || actionId === 'vehicle') &&
        squad && squad.armor && typeof tacticalAimVehicleAtTarget === 'function') {
      try {
        const __aiAimHex = typeof getBattleSquadHex === 'function'
          ? getBattleSquadHex(appData.map.grid, targetIndex, false) : null;
        if (__aiAimHex) tacticalAimVehicleAtTarget(squad, __aiAimHex.key);
      } catch (e) {}
    }
    // ⚡ v13.281 (п.5а): дистанция пишется в объект состояния атаки (не в DOM).
    tacticalAttackState.distance = Math.max(1, evalResult.dist);
    mapRunAttack(actionId, extra);
  } catch (error) {
    thrownError = error;
    try { console.warn('runTacticalAIAction:', error); } catch (e) {}
  } finally {
    currentSquad = oldSquad;
    currentSquadIndex = oldIndex;
    __tacticalAIActionContext = oldContext;
    appData.map.attackTargetEnemyIdx = oldTarget;
    appData.map.tacticalAreaFireMode = oldAreaMode;
    appData.map.selectedVehicleFireWeaponKey = oldVehicleWeapon;
    morale = oldMorale;
    moraleSourceIdx = oldMoraleSource;
    tacticalAttackState.distance = oldAttackDistance;
    try { updateUI(); } catch (e) {}
    try { saveData(); } catch (e) {}
  }
  const apAfter = getTacticalSideAP(squad, 'enemy');
  const outcome = appData.map.lastAttackOutcome || null;
  const spent = apBefore - apAfter;
  if (thrownError) return { ok: false, reason: thrownError.message || 'Ошибка при выполнении атаки.', spentAP: spent, outcome };
  if (actionId === 'melee' && typeof tacticalIsMeleeEngaged === 'function' && tacticalIsMeleeEngaged(squad)) {
    return { ok: true, spentAP: spent, outcome: outcome || { kind: 'meleeEngagement', target: target.name } };
  }
  if (spent <= 0 && !outcome) return { ok: false, reason: 'Действие не прошло проверку оружия, боеприпасов или ОД.', spentAP: 0, outcome: null };
  return { ok: true, spentAP: spent, outcome };
}
    function resetAP() {
  // ⚡ v13.231: ДОТ получает осветительные ракеты один раз за бой.
  if (typeof tacticalDotEnsureFlares === 'function') appData.squads.forEach(s => { try { tacticalDotEnsureFlares(s); } catch (e) {} });
  appData.squads.forEach((s, idx) => {
    // ⚡ v13.227: наведение (подсветка зоны и +1 башенному оружию) не спадает в новой
    //    фазе — его снимает только новое наведение или начало движения машины.
    const penalty = s && s.adrenalineApPenaltyPending ? ADRENALINE_AP_PENALTY : 0;
    if (penalty) s.adrenalineApPenaltyPending = false;
    actionPoints[idx] = {
      ap: Math.max(0, getMaxAP(s) - penalty),
      maxAp: getMaxAP(s)
    };
  });
  // Сохранённое наведение продолжает просматривать свою зону и в новой фазе.
  appData.squads.forEach(s => {
    if (s && s.vehicleAim && typeof tacticalRevealVehicleAimZone === 'function') {
      try { tacticalRevealVehicleAimZone(s); } catch (e) {}
    }
  });
  // Подавление снимается только после завершения фазы подавленного отряда.
}
// ⚡ v13.147 (п.4): у БРОНЕТЕХНИКИ лимит выстрелов свой у КАЖДОГО ствола
//    (орудие 1, каждый пулемёт 2). Раньше «израсходованные выстрелы» брались из
//    общего счётчика отряда, а лимит с орудием был равен 1 — после первого же
//    выстрела (например, из курсового пулемёта) кнопки стрельбы блокировались
//    до конца хода, и игрок видел «нет доступных орудий/экипажа».
function squadUsesPerWeaponShotLimits(squad) {
  return !!(squad && squad.armor && Array.isArray(squad.crewInstances) && squad.crewInstances.length);
}
function getShotsUsed(squad) {
  if (squadUsesPerWeaponShotLimits(squad)) {
    return squad.crewInstances.reduce((sum, ci) =>
      sum + ((typeof getWeaponShotCount === 'function') ? getWeaponShotCount(squad, ci.uniqueKey) : 0), 0);
  }
  return (squad.actionsThisTurn && squad.actionsThisTurn.shots) ? squad.actionsThisTurn.shots : 0;
}

function getMaxShots(squad) {
  // ⚡ v13.100 (п.4): лимит выстрелов ДОТа — по его амбразурам (Van Hees: 2).
  if (squad.name.includes('ДОТ')) {
    return (typeof dotEmbrasureShots === 'function') ? dotEmbrasureShots(squad) : 5;
  }
  // ⚡ v13.229: САУ тоже считает по своим стволам (орудие 1 или спаренный 2 + курсовой 2).
  if (squad.name.includes('САУ') && !squadUsesPerWeaponShotLimits(squad)) return 3;   // орудие(1) + пулемёт(2)
  // ⚡ v13.147 (п.4): лимит бронетехники = сумма лимитов её активных стволов.
  if (squadUsesPerWeaponShotLimits(squad)) {
    const crewWeapons = (typeof getFactionCrewWeapons === 'function') ? getFactionCrewWeapons(squad.faction) : [];
    let total = 0;
    squad.crewInstances.forEach(ci => {
      if (!ci || ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded') return;
      const cw = crewWeapons.find(w => w && w.name === ci.weaponName);
      if (!cw) return;
      const alive = squad.armor && typeof tacticalCrewStationAlive === 'function' ? tacticalCrewStationAlive(squad, ci)
        : (ci.fighterIndices || []).filter(idx => squad.fighters && squad.fighters[idx] && squad.fighters[idx].hp > 0).length;
      if (!alive) return;
      total += getWeaponMaxShots(cw);
    });
    return Math.max(1, total);
  }
  if (squad.armor) {
    const hasGun = squad.crewInstances && squad.crewInstances.some(ci => {
      const cw = getFactionCrewWeapons(squad.faction).find(w => w.name === ci.weaponName);
      return cw && (cw.type === 'at_gun' || cw.type === 'mortar' || cw.type === 'tank_gun');
    });
    return hasGun ? 1 : 2;
  } else if (squad.crewInstances && squad.crewInstances.some(ci => {
    const cw = getFactionCrewWeapons(squad.faction).find(w => w.name === ci.weaponName);
    return cw && (cw.type === 'mortar' || cw.type === 'at_gun');
  })) {
    // ⚡ v13.301: у пешего ПТО — до двух атак за ход (выстрелов вдвое меньше, 1.5 ОД/выстрел)
    if (typeof tacticalAtGunSplitApplies === 'function' && typeof getFactionCrewWeapons === 'function') {
      const lib = getFactionCrewWeapons(squad.faction) || [];
      if ((squad.crewInstances || []).some(ci => tacticalAtGunSplitApplies(squad, lib.find(w => w && w.name === ci.weaponName)))) return 2;
    }
    return 1;
  } else {
    return 2;
  }
}

function getWeaponShotCount(squad, weaponKey) {
  if (!squad.actionsThisTurn) squad.actionsThisTurn = {};
  if (!squad.actionsThisTurn.shotCounts) squad.actionsThisTurn.shotCounts = {};
  return squad.actionsThisTurn.shotCounts[weaponKey] || 0;
}

function incrementWeaponShotCount(squad, weaponKey) {
  if (!squad.actionsThisTurn) squad.actionsThisTurn = {};
  if (!squad.actionsThisTurn.shotCounts) squad.actionsThisTurn.shotCounts = {};
  squad.actionsThisTurn.shotCounts[weaponKey] = (squad.actionsThisTurn.shotCounts[weaponKey] || 0) + 1;
}

function getWeaponMaxShots(crewWeapon) {
  // mg – 2, всё остальное (ПТО, миномёт, орудие) – 1
  if (crewWeapon.type === 'mg') return 2;
  return 1;
}

// ⚡ v13.301: пешее ПТО в тактическом бою — до двух атак за ход: выстрелов за атаку
//    вдвое меньше (но не меньше одного), каждый выстрел стоит 1.5 ОД (3 полу-ОД).
//    Машинные пушки, САУ и ДОТ — прежние правила (бесплатный огонь станций / плоская цена).
const TACTICAL_ATGUN_AP_PER_SHOT = 3; // полу-ОД: 1 выстрел пешего ПТО = 1.5 ОД
function tacticalAtGunSplitApplies(squad, crewWeapon) {
  return !!(squad && crewWeapon && crewWeapon.type === 'at_gun' && crewWeapon.shotRule === 'fixed_per_crew' &&
    !squad.armor && !/ДОТ/i.test(String(squad.name || '')) &&
    !(typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire(squad)));
}
function tacticalWeaponMaxAttacks(squad, crewWeapon) {
  return tacticalAtGunSplitApplies(squad, crewWeapon) ? 2 : getWeaponMaxShots(crewWeapon);
}
function tacticalAtGunSplitShots(baseShots) {
  return Math.max(1, Math.floor((Number(baseShots) || 0) / 2));
}
// Плановая цена одной атаки пешего ПТО в полу-ОД (для превью, кнопок и планирования ИИ):
// по наибольшему живому расчёту ПТО; 0, если таких расчётов нет.
function tacticalAtGunSplitPlannedCost(squad) {
  if (!squad || squad.armor || typeof getFactionCrewWeapons !== 'function') return 0;
  const lib = getFactionCrewWeapons(squad.faction) || [];
  let best = 0;
  (squad.crewInstances || []).forEach(ci => {
    if (!ci || ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded' || ci.deployed === false) return;
    const cw = lib.find(w => w && w.name === ci.weaponName);
    if (!tacticalAtGunSplitApplies(squad, cw)) return;
    const alive = (ci.fighterIndices || []).filter(idx => squad.fighters && squad.fighters[idx] && squad.fighters[idx].hp > 0 && !squad.fighters[idx].isAway).length;
    if (!alive) return;
    const base = alive >= (cw.crewSize || 3) ? (cw.shotsFull || 3) : alive >= 2 ? (cw.shotsReduced2 || 2) : (cw.shotsReduced1 || 1);
    best = Math.max(best, tacticalAtGunSplitShots(base));
  });
  return best > 0 ? best * TACTICAL_ATGUN_AP_PER_SHOT : 0;
}

function canShoot(squad) {
  return getShotsUsed(squad) < getMaxShots(squad);
}


// ==== CAMPAIGN CLOCK: snapCampaignTimeToGrid + advanceTacticalClock (extracted from index.html) ====
// ⚡ v13.157 (п.1 доп. правок): ОБЩЕЕ ВРЕМЯ КАМПАНИИ — ВСЕГДА КРАТНО 10 МИНУТАМ.
//    Раньше каждая тактическая фаза прибавляла к общему времени 2 минуты, и
//    кампания «уезжала» с сетки: 01:20 → 01:22 → 01:24 → 01:26. Теперь
//    тактический бой общее время НЕ меняет: оно сдвигается только на
//    операционный ход (ровно +10 минут), а тактические минуты копятся
//    отдельно (campaign.tacticalClockMin) — на случай, если по ним нужно
//    доиграть переход операционного хода (deferOperationalTurnAdvance = false).
function snapCampaignTimeToGrid() {
  const c = (typeof appData !== 'undefined' && appData) ? appData.campaign : null;
  if (!c) return false;
  // Отдельный онлайн-бой идёт по минутам тактических раундов и не имеет
  // оперативного хода. Округление до 10 минут здесь только сдвигало бы
  // часы одного клиента относительно другого (в т.ч. на границе 00:00).
  if (c.standaloneOnline) return false;
  const snap = value => {
    const n = Number(value);
    if (!Number.isFinite(n)) return value;
    const wrapped = ((n % 1440) + 1440) % 1440;
    return Math.floor(wrapped / 10) * 10;
  };
  let changed = false;
  if (c.currentTime !== undefined && c.currentTime !== null) {
    const snapped = snap(c.currentTime);
    if (snapped !== Number(c.currentTime)) { c.currentTime = snapped; changed = true; }
    if (appData.currentTime !== c.currentTime) { appData.currentTime = c.currentTime; changed = true; }
  }
  if (c.opTurnStartTime !== undefined && c.opTurnStartTime !== null) {
    const snappedStart = snap(c.opTurnStartTime);
    if (snappedStart !== Number(c.opTurnStartTime)) { c.opTurnStartTime = snappedStart; changed = true; }
  }
  return changed;
}
function advanceTacticalClock(minutes, deferOperationalTurnAdvance) {
  const c = appData.campaign || (appData.campaign = {});
  const step = Number(minutes);
  const add = Number.isFinite(step) ? step : 0;
  // тактические минуты копятся отдельно от общего времени кампании
  c.tacticalClockMin = (Number(c.tacticalClockMin) || 0) + add;
  if (c.opTurnStartTime === undefined || c.opTurnStartTime === null) {
    c.opTurnStartTime = Number.isFinite(Number(c.currentTime)) ? Number(c.currentTime) : 0;
  }
  const start = Number(c.opTurnStartTime) || 0;
  // Отдельный онлайн-бой не имеет оперативных ходов и пауз: его часы —
  // единственный источник дня/ночи для обоих клиентов. Накопленные минуты
  // сразу переносим в currentTime с переходом через полночь, а не оставляем
  // на стартовом времени до бесконечного tacticalClockMin.
  if (c.standaloneOnline) {
    const total = ((start + (Number(c.tacticalClockMin) || 0)) % 1440 + 1440) % 1440;
    c.opTurnStartTime = total;
    c.tacticalClockMin = 0;
    c.currentTime = total;
    appData.currentTime = total;
    return total;
  }
  // общее время кампании держим ровно на десятиминутной сетке
  c.currentTime = start;
  appData.currentTime = start;
  if (!deferOperationalTurnAdvance) {
    const turns = Math.floor((Number(c.tacticalClockMin) || 0) / 10);
    if (turns > 0) {
      c.opTurnStartTime = (start + turns * 10) % 1440;
      c.tacticalClockMin = (Number(c.tacticalClockMin) || 0) - turns * 10;
      c.currentTurn = (c.currentTurn || 1) + turns;
      [c.opUnits || [], c.enemyOpUnits || []].forEach(units => units.forEach(u => { u.ap = isStaticOpUnit(u) ? 0 : u.maxAp; }));
      c.currentTime = c.opTurnStartTime;
      appData.currentTime = c.currentTime;
    }
  }
  return c.currentTime;
}

// ==== UNPLACED REINFORCEMENTS: tacticalUnplacedPlayerSquads (extracted from index.html) ====
// ⚡ v13.108: свои отряды боя, которых ещё НЕТ на тактической карте
//    (подкрепление, только что вступившее в идущий бой). Скрытый десант внутри
//    машины не считается — он высаживается вместе с ней.
function tacticalUnplacedPlayerSquads() {
  const squads = (typeof appData !== 'undefined' && Array.isArray(appData.squads)) ? appData.squads : [];
  const grid = (appData && appData.map && appData.map.grid) || null;
  if (!grid) return [];
  return squads.filter((s, i) => {
    if (!s || s.hidden || s.isDestroyed || s.isRetreated || s.isSurrendered ||
        s.status === 'retreated' || s.status === 'surrendered' || s.status === 'destroyed') return false;
    if (!(s.fighters || []).some(f => f && Number(f.hp) > 0)) return false;
    return !Object.keys(grid).some(key => grid[key] && Array.isArray(grid[key].squadIds) && grid[key].squadIds.includes(i));
  });
}

// ==== TURN UI: updateTacticalTurnUI (extracted from index.html) ====
function updateTacticalTurnUI() {
  try { syncTacticalEnemyPlacementPanel(); } catch (e) {}
  const battle = getTacticalBattleRecord();
  const activeSide = getTacticalActiveSide(battle);
  const attackerSide = battle && battle.placement ? battle.placement.attackerSide :
    ((appData && appData.map && appData.map.attackerSide) || 'player');
  const activeIsAttacker = activeSide === attackerSide;
  const online = !!(appData && appData.campaign && appData.campaign.online && battle);
  const paused = !!(battle && battle.pausedForOrders);
  if (typeof updateTacticalRoundUI === 'function') updateTacticalRoundUI(battle);
  const status = document.getElementById('tacticalTurnStatus');
  if (status) {
    status.textContent = paused ? 'ПАУЗА — ЗАВЕРШИТЕ ОПЕРАТИВНЫЙ ХОД' : activeSide === 'player' ? 'СЕЙЧАС ВАШ ХОД' : 'ХОД ПРОТИВНИКА';
    status.style.color = paused ? '#f1c40f' : activeSide === 'player' ? '#2ecc71' : '#e67e22';
    status.style.fontSize = '1.05rem';
  }
  try {
    document.querySelectorAll('button[onclick^="nextTurn"]').forEach(button => {
      const waiting = online && activeSide !== 'player';
      button.disabled = waiting || paused;
      button.title = paused ? 'Завершите оперативный ход на оперативной карте, чтобы продолжить бой.' :
        waiting ? 'Ход противника — переключение доступно после его фазы.' : 'Завершить текущую фазу и передать ход следующей стороне.';
      button.textContent = paused ? '⏸ Ждём оперативный ход' : waiting ? '⏳ Ход оппонента' : `⏭️ Завершить фазу ${battle && battle.battleMode === 'meeting' ? 'встречного боя' : activeIsAttacker ? 'атакующего' : 'обороняющегося'}`;
    });
  } catch (e) {}
  const finish = document.getElementById('btnFinishBattle');
  if (finish) {
    const unresolved = tacticalUnresolvedEnemies();
    const oppDone = !!(battle && battle.onlineOppFinished);
    // ⚡ v13.308: при полном поражении своих кнопка завершения не блокируется.
    const ownWipedBtn = battle && typeof tacticalUnresolvedOwnSquads === 'function' &&
      (appData.squads || []).length > 0 && tacticalUnresolvedOwnSquads().length === 0 &&
      !(typeof tacticalOwnCommandRetreatedAlive === 'function' && tacticalOwnCommandRetreatedAlive());
    finish.disabled = !!(battle && unresolved.length > 0 && !oppDone && !ownWipedBtn);
    finish.title = oppDone ? 'Opponent left — finish battle.' :
      (unresolved.length ? `Бой продолжается: осталось противников ${unresolved.length}.` : 'Все противники уничтожены или отступили.');
  }
  try { updateTacticalBattleRetreatButton(); } catch (e) {}
  // ⚡ v13.227: одиночный бой — уведомление о победе, как только противник разгромлен.
  try { if (typeof standaloneCheckVictory === 'function') standaloneCheckVictory(); } catch (e) { console.warn('standalone victory:', e && e.message); }
  // ⚡ v13.308: поражение — свои полностью выведены из боя.
  //    Одиночный бой с ботом: диалог поражения (standaloneCheckDefeat).
  //    Кампания/онлайн-кампания: авто-завершение finishBattle с результатом
  //    defeat (кнопка «Завершить» была заблокирована оставшимися врагами).
  //    Отдельный онлайн-бой: автоматическая сдача один раз на бой.
  try { if (typeof standaloneCheckDefeat === 'function') standaloneCheckDefeat(); } catch (e) { console.warn('standalone defeat:', e && e.message); }
  try {
    const ownWiped = (appData && appData.squads || []).length > 0 &&
      typeof tacticalUnresolvedOwnSquads === 'function' && tacticalUnresolvedOwnSquads().length === 0 &&
      !(typeof tacticalOwnCommandRetreatedAlive === 'function' && tacticalOwnCommandRetreatedAlive());
    if (ownWiped && !(appData && appData._trainingMode)) {
      if (appData.campaign && appData.campaign.standaloneOnline) {
        const mp = appData.map;
        if (mp && !mp.onlineDefeatSent && typeof onlineStandaloneFinish === 'function') {
          mp.onlineDefeatSent = true;
          onlineStandaloneFinish('surrender', true);
        }
      } else if (battle && !battle.result && typeof finishBattle === 'function') {
        finishBattle();
      }
    }
  } catch (e) { console.warn('auto defeat finish:', e && e.message); }
  const superiorityBtn = document.getElementById('btnFinishBattleBySuperiority');
  if (superiorityBtn) {
    const unresolved = tacticalUnresolvedEnemies();
    const available = tacticalCanFinishByNumericalSuperiority();
    const counts = tacticalNumericalSuperiority();
    superiorityBtn.style.display = battle && unresolved.length > 0 && !(appData.campaign && appData.campaign.online) ? 'inline-block' : 'none';
    superiorityBtn.disabled = !available;
    // ⚡ v13.209 (п.9): в подсказке наша численность точная, противника — только
    //    приблизительная и только по обнаруженным на оперативной карте юнитам.
    superiorityBtn.title = available
      ? `Противник готов сдаться: у вас ${counts.playerCount} бойцов; ${tacticalEnemyStrengthHint()}.`
      : `Нужно как минимум двукратное превосходство и перевес не менее 4 бойцов (сейчас у вас ${counts.playerCount}; ${tacticalEnemyStrengthHint()}).`;
  }
  const retreat = document.getElementById('retreatSelectedEnemyBtn');
  if (retreat) {
    const idx = appData && appData.map ? appData.map.selectedEnemyMoveIdx : null;
    const target = appData && appData.map && appData.map.enemySquads ? appData.map.enemySquads[idx] : null;
    const onlineEnemyControlled = !!(appData && appData.campaign && appData.campaign.online);
    retreat.disabled = onlineEnemyControlled || activeSide !== 'enemy' || !target || tacticalEnemyIsNeutralized(target) || !!placementPendingReason();
    retreat.title = onlineEnemyControlled ? 'В онлайн-бою отступлением противника управляет его игрок.' :
      (activeSide !== 'enemy' ? 'Доступно в фазу противника/обороняющегося.' : 'Отдать команду выбранному вражескому отряду отступить.');
  }
}

// ==== PHASE START: tacticalBeginPlayerTurn (extracted from index.html) ====
function tacticalBeginPlayerTurn(squads) {
  const units = Array.isArray(squads) ? squads : ((appData && appData.squads) || []);
  units.forEach(squad => {
    if (!squad) return;
    squad.lossesAtTurnStart = Math.max(0, Math.floor(Number(squad.pendingCombatLosses) || 0));
    squad.pendingCombatLosses = 0;
  });
}

// ==== BATTLE RETREAT: retreatFromBattle (extracted from index.html) ====
function retreatFromBattle(automatic, exitDir, allowEnemyOccupiedExit) {
    if (appData.campaign && appData.campaign.standaloneOnline) return onlineStandaloneFinish('surrender', automatic);
    if (!automatic && getTacticalActiveSide() !== 'player') { log('Отступление возможно только в свою фазу.'); return; }
    const battleId = appData.currentBattleId;
    if (!battleId) return;
    const battle = appData.campaign.activeBattles.find(b => b.id === battleId);
    if (!battle) return;
    if (exitDir) battle.retreatExitDir = exitDir;
    // Атакующий отступает туда, откуда пришёл, если игрок не выбрал зону вручную
    if (!battle.retreatExitDir && battle.placement && battle.placement.entryDir && typeof placementOppositeDir === 'function') {
        const rev = placementOppositeDir(battle.placement.entryDir);
        if (rev) battle.retreatExitDir = rev;
    }
    battle.retreatAllowEnemyOccupiedExit = !!(!automatic && allowEnemyOccupiedExit);

    if (typeof updateTacticalBattleRetreatButton === 'function') updateTacticalBattleRetreatButton();

    // Stubborn platoon units remain in this battle; only non-Stubborn living
    // squads withdraw. Keep the battle record and its tactical map alive.
    const activePlayerSquads = tacticalPlayerRetreatSquads();
    const stubbornSquads = activePlayerSquads.filter(tacticalSquadHasStubbornCard);
    if (stubbornSquads.length) {
        const retreatingSquads = activePlayerSquads.filter(s => !tacticalSquadHasStubbornCard(s));
        if (!retreatingSquads.length) {
            log('🛡️ Все оставшиеся подразделения имеют «Упрямство» и остаются в активном бою.');
            return false;
        }
        const queued = queueTacticalWithdrawal(battle, retreatingSquads, exitDir);
        if (queued) log(`🛡️ ${stubbornSquads.length} упрямых подразделений остаются в бою, пока остальные отходят.`);
        return queued;
    }

    // Отход игрока выполняется по тактической карте к выбранному краю; бой остаётся активным для преследования.
    if (!automatic) return queueTacticalWithdrawal(battle, activePlayerSquads, exitDir);

    // v13.062: opponent receives real retreat states, not just a closed window.
    appData.squads.forEach((s, i) => { if (!tacticalEnemyIsNeutralized(s)) tacticalRetreatUnit(s, 'player', i, 'command'); });
    try {
        if (battle.beveFirstTankAttack) resolveFirstBeVeTankBattle(battle, false, true);
        if (!battle.onlineMirror) checkAndGrantTacticalAwards(battle, appData.squads, false);
        updateCampaignObjectives(false);
    } catch (e) { console.warn('retreat award/objective resolution:', e); }
    // Сохраняем состояние боя
    battle.playerSquads = appData.squads.map(s => JSON.parse(JSON.stringify(s)));
    battle.enemySquads = appData.map.enemySquads.map(e => JSON.parse(JSON.stringify(e)));
    battle.actionPoints = JSON.parse(JSON.stringify(actionPoints));
    battle.currentTurn = currentTurn;
    battle.activeSide = getTacticalActiveSide(battle);

    // Синхронизируем потери (уничтоженные удалятся)
    syncBattleLossesToCampaign(battleId, { finalize: true });
    // ⚡ v13.095 (п.3): отступившие в бою отряды — отмена приказов и отход на 3 гекса
    try { applyTacticalRetreatConsequences(battle); } catch (e) { console.warn('tactical retreat consequences:', e); }

    if (typeof onlineBattleFinished === 'function') onlineBattleFinished(battle);
    const retreatingNames = new Set(battle.playerUnitNames || []);
    const opposingNames = new Set(battle.enemyUnitNames || []);
    // ====== ОТСТУПЛЕНИЕ ВЫЖИВШИХ ОТРЯДОВ ======
    if (appData.campaign.opUnits) {
        // Находим гекс боя
        const [battleCol, battleRow] = battle.hexKey.split(',').map(Number);

        // Для каждого выжившего юнита игрока на гексе боя - отступаем
        appData.campaign.opUnits.forEach(unit => {
            if (unit.isDestroyed || !retreatingNames.has(unit.name) || isStaticOpUnit(unit)) return;
            if (unit.operationalRouted) { unit.isInBattle = false; unit.inBattleId = null; return; }
            if (unit.col === battleCol && unit.row === battleRow) {
                // Находим ближайший свой отряд (не на гексе боя)
                const retreatHex = findRetreatHex(unit, battleCol, battleRow, battle.retreatExitDir || null, !!battle.retreatAllowEnemyOccupiedExit);
                if (retreatHex) {
                    opRecordPrevPos(unit); // ⚡ v13.055: откуда вошёл
                    unit.col = retreatHex.col;
                    unit.row = retreatHex.row;
                    const enemyOccupiesRetreatHex = (appData.campaign.enemyOpUnits || []).some(e => e && !e.isDestroyed && e.col === retreatHex.col && e.row === retreatHex.row);
                    if (enemyOccupiesRetreatHex) unit.cantMoveThisTurn = true;
                    log(`🏃 Отряд "${unit.name}" отступил на гекс (${retreatHex.col},${retreatHex.row})${enemyOccupiesRetreatHex ? ' ⚠️ Гекс занят противником; возможен новый бой.' : ''}`);
                    // ⚡ v13.216 (п.6): в гексе отступления уже идёт бой — отступивший
                    //    юнит появляется в нём как подкрепление со стороны подхода.
                    try {
                        const retreatBattle = (appData.campaign.activeBattles || []).find(b => b &&
                            String(b.hexKey || '') === `${retreatHex.col},${retreatHex.row}`);
                        const enemiesAtRetreat = (appData.campaign.enemyOpUnits || []).filter(e => e && !e.isDestroyed &&
                            e.col === retreatHex.col && e.row === retreatHex.row);
                        if (retreatBattle && enemiesAtRetreat.length && typeof startTacticalBattle === 'function') {
                            startTacticalBattle([unit], enemiesAtRetreat, { battleHexKey: `${retreatHex.col},${retreatHex.row}` });
                        }
                    } catch (e) { console.warn('retreat join battle:', e && e.message); }
                } else {
                    markOpUnitSurrendered(unit, 'surrenderedFriendly', 'retreat_blocked');
                    log(`🏳️‍⚧️ ${unit.name}: безопасный путь отхода с гекса боя перекрыт — отряд сдался.`);
                }
            }
        });
    }

    // Удаляем бой из списка активных
    const battleIndex = appData.campaign.activeBattles.findIndex(b => b.id === battleId);
    if (battleIndex !== -1) {
        appData.campaign.activeBattles.splice(battleIndex, 1);
    }

    // ⚡ v13.020: БОЙ ОКОНЧЕН — СНИМАЕМ ОТМЕТКУ "В БОЮ" СО ВСЕХ ЮНИТОВ.
    //    Без этого отступившие танки/отряды навсегда оставались "в тактическом
    //    бою" и отказывались принимать приказы.
    if (appData.campaign.opUnits) {
        appData.campaign.opUnits.forEach(u => { if (retreatingNames.has(u.name)) { u.isInBattle = false; u.inBattleId = null; } });
    }
    if (appData.campaign.enemyOpUnits) {
        appData.campaign.enemyOpUnits.forEach(u => { if (opposingNames.has(u.name)) { u.isInBattle = false; u.inBattleId = null; } });
    }

    // Очищаем тактические данные
    appData.squads = [];
    appData.map = { grid: {}, baseHexSize: 45, zoomLevel: 1, mode: 'view', enemySquads: [], selectedMoveSquadIdx: null, selectedEnemyMoveIdx: null, reachableHexes: [], isCrouchMode: false };
    appData.currentBattleId = null;
    syncCampaignBattleTabVisibility();

    showOnlyAppScreen('campaignApp');
    document.getElementById('campaignMapScreen').style.display = 'block';
    document.getElementById('btnReturnToCampaign').style.display = 'none';
    document.getElementById('btnFinishBattle').style.display = 'none';
    document.getElementById('btnRetreatBattle').style.display = 'none';

    initOperationalMap();
    renderActiveBattlesList();
    saveData();
    alert('Вы отступили с поля боя. Выжившие отряды отошли назад.');
}
