// ⚡ BUILD-МАРКЕР: v13.313
// ЯДРО: стрелковые атаки тактического боя (вынесены из index.html, п.5б).
// Группа: снайперский выстрел, огонь на подавление, стрелковая атака.
// Общая точность считается через tacticalShotBaseAccuracy (js/tactical_rules.js).

function sniperShot() {
  if (!currentSquad || !tacticalActionAllowed(currentSquad, 'shoot')) return;
  // ⚡ v13.238: обычный снайперский выстрел по технике запрещён — и в открытую рубку тоже.
  //    По машине снайпер стреляет только отдельным действием «🎯 Снайпер: по мехводу».
  { const __t = tacticalSniperSelectedTarget();
    if (__t && (__t.armor || __t.isVehicle)) { log('⛔ Снайпер не стреляет в рубку и по экипажу машины — используйте «🎯 Снайпер: по мехводу» (5 %).'); return; } }
  // ⚡ v13.049 (R34#3): цель в лесу глубже 2 гексов — стрелковым оружием нельзя
  { const __fb = (typeof checkSmallArmsForestBlock === 'function') ? checkSmallArmsForestBlock() : null;
    if (__fb) { reportForestBlock(__fb); return; } }


  // Найти снайпера с подходящим оружием
  const sniper = currentSquad.fighters.find(f => {
    if (f.hp <= 0 || f.isAway) return false;
    const w = getFactionWeapons(currentSquad.faction).find(w => w.name === f.weapon);
    return w && w.sniper;
  });
  if (!sniper) {
    log('Нет боеспособного снайпера.');
    return;
  }

  const sniperWeapon = getFactionWeapons(currentSquad.faction).find(w => w.name === sniper.weapon);
  if (!sniperWeapon || !sniperWeapon.sniper) {
    log('У снайпера нет снайперской винтовки.');
    return;
  }

  // Проверяем боеприпасы ДО ОД: пустой выстрел не должен расходовать действие.
  if (Number(currentSquad.ammoSmall) <= 0) {
    log('Нет патронов — снайперский выстрел невозможен, ОД не потрачены.');
    return;
  }
  // Проверка ОД (2 полу-ОД = 1 ОД)
  // ⚡ v13.301 (п.4): выстрел отменить нельзя — снимок помечается blockUndo.
  try { if (typeof window !== 'undefined') window.__tacticalUndoBlockArmed = true; } catch (e) {}
  if (!spendAP(currentSquadIndex, 2)) {
    log('Недостаточно ОД для снайперского выстрела (требуется 1 ОД).');
    return;
  }

  // Тратим 1 патрон
  spendTacticalAmmo(currentSquad, 'ammoSmall', 1);

  const dist = getTacticalTargetDistance(5);
  const cover = tacticalAutoCoverThreshold(); // ⚡ v13.281: порог из местности цели, ввода нет
  const isSuppressed = tacticalMoraleIsSuppressed(currentSquad);
  // ⚡ v13.281 (п.4): точность — общий хелпер (оружие + ракета + фланг, подавление).
  const __shotBase = tacticalShotBaseAccuracy(currentSquad, 'sniper', { weapon: sniperWeapon });
  const effectiveAccMod = __shotBase.acc;
  const damage = 3; // Один снайперский выстрел всегда даёт 3 урона одному выбранному бойцу.

  const roll = rollD10();
  let effRoll = roll + effectiveAccMod;
  if (isSuppressed) effRoll -= 1;
  effRoll -= tacticalDistancePenalty(dist, sniperWeapon.effectiveRange);
  if (__shotBase.parts.length) log(`🎯 Модификаторы: ${__shotBase.parts.join(', ')}`);

  log(`=== СНАЙПЕРСКИЙ ВЫСТРЕЛ (${sniper.name}) ===`);
  if (effRoll >= cover) {
    log(`🎯 Попадание! d10=${roll}+${effectiveAccMod} = ${effRoll}, урон: ${damage}`);
  } else {
    log(`❌ Промах (d10=${roll}+${effectiveAccMod}=${effRoll}).`);
  }
  // ⚡ v13.054 (R39#4): цель выбрана на карте/в модалке — применяем результат к ней
  if (typeof reportAttackOutcome === 'function') reportAttackOutcome('sniper', { hits: (effRoll >= cover) ? 1 : 0, damage: damage });

  saveData();
  updateUI();
}

function suppressiveFire(hexKeys) {
  const coordinatedHexes = (Array.isArray(hexKeys) ? hexKeys : [])
    .map(String).filter(Boolean).slice(0, COORDINATED_SUPPRESSION_HEXES);
  const isCoordinated = coordinatedHexes.length > 1;
  const targetHex = coordinatedHexes.length === 1 ? coordinatedHexes[0] : null;
  if (!currentSquad || !tacticalActionAllowed(currentSquad, 'shoot')) return;
  if (isCoordinated && !tacticalCanUseCoordinatedSuppression(currentSquad)) {
    log('⛔ Скоординированное подавление требует карточку «Скоординированный заградительный огонь» (штаб, ДОТ и бронетехника его не ведут).');
    return;
  }
  if ((typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(currentSquad)) || currentSquad.name.includes('ДОТ')) {
    log('⛔ ДОТ не ведёт огонь на подавление.');
    return;
  }
  const supTargetIdx = !isCoordinated && appData.map && appData.map.attackTargetEnemyIdx;
  const __supShooterSide = (typeof mapActionSideOfSquad === 'function') ? mapActionSideOfSquad(currentSquad) : 'player';
  const __supTargets = __supShooterSide === 'enemy' ? (appData.squads || []) : ((appData.map && appData.map.enemySquads) || []);
  if (Number.isInteger(supTargetIdx) && supTargetIdx >= 0) {
    const supTarget = __supTargets[supTargetIdx];
    if (supTarget && ((typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(supTarget)) || /дот|дзот|бункер/i.test(String(supTarget.name || '')))) {
      log('⛔ Подавление недоступно против ДОТа.');
      return;
    }
  }
  // ⚡ v13.049 (R34#3): цель в лесу глубже 2 гексов — стрелковым оружием нельзя
  { const __fb = (!isCoordinated && typeof checkSmallArmsForestBlock === 'function') ? checkSmallArmsForestBlock() : null;
    if (__fb) { reportForestBlock(__fb); return; } }

  if (currentSquad.armor) { log('Техника не ведёт огонь на подавление.'); return; }
  // ⚡ v13.151 (п.25): подавленное подразделение не способно организовать подавление.
  if (currentSquad.suppressed || ((typeof tacticalMoraleIsSuppressed === 'function') && tacticalMoraleIsSuppressed(currentSquad))) {
    log('⛔ Отряд подавлен и не может вести огонь на подавление.');
    return;
  }
  if (currentSquad.ammoSmall <= 0) { log('Нет патронов!'); return; }

  // ⚡ v13.153 (п.24): подавление (в том числе скоординированное на два гекса)
  //    стоит 2,5 ОД; карточка даёт не скидку, а второй гекс.
  const suppressiveCost = (typeof tacticalSuppressiveFireCost === 'function')
    ? tacticalSuppressiveFireCost(currentSquad) : 5;
  // ⚡ v13.301 (п.4): огонь на подавление — тоже стрельба, отменять нельзя.
  try { if (typeof window !== 'undefined') window.__tacticalUndoBlockArmed = true; } catch (e) {}
  if (!spendAP(currentSquadIndex, suppressiveCost)) {
    log(`Недостаточно ОД (нужно ${tacticalOdLabel(suppressiveCost)}).`);
    return;
  }

  const dist = getTacticalTargetDistance(5);
  const cover = tacticalAutoCoverThreshold(); // ⚡ v13.281: порог из местности цели, ввода нет
  const weapons = getFactionWeapons(currentSquad.faction);
  // ⚡ v13.281 (п.4): точность — общий хелпер (см. tacticalShotBaseAccuracy).
  const __shotBase = tacticalShotBaseAccuracy(currentSquad, 'suppressiveFire');
  const shotMod = __shotBase.shot;
  const accMod = __shotBase.acc;

  // Лог модификаторов
  if (__shotBase.parts.length) log(`🎯 Модификаторы: ${__shotBase.parts.join(', ')}`);

  const isSuppressed = tacticalMoraleIsSuppressed(currentSquad);
  const crewMemberIndices = new Set();
  if (currentSquad.crewInstances) {
    currentSquad.crewInstances.forEach(ci => {
      if (ci.active !== false) ci.fighterIndices.forEach(idx => crewMemberIndices.add(idx));
    });
  }

  log('=== ОГОНЬ НА ПОДАВЛЕНИЕ ===');
  let totalShots = 0, totalHits = 0;

  // Перебираем бойцов
  const suppressionShooters = currentSquad.fighters.map((f,index)=>({f,index}));
  (currentSquad.crewInstances || []).forEach(ci => {
    if (!ci || ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded') return;
    const cw = getFactionCrewWeapons(currentSquad.faction).find(w=>w.name===ci.weaponName && w.type==='mg');
    const alive = (ci.fighterIndices || []).filter(i=>currentSquad.fighters[i] && currentSquad.fighters[i].hp>0 && !currentSquad.fighters[i].isAway).length;
    if (!cw || !alive) return;
    const dice = alive >= (cw.crewSize || 1) ? (cw.fullCrewDice || alive) : (cw.minCrewDice || 1);
    // ⚡ v13.233: пулемёт машины — очередь 1d10.
    const vehicleBurst = typeof armorVehicleMgBurst === 'function' ? armorVehicleMgBurst(currentSquad, cw) : null;
    const shots = vehicleBurst !== null ? vehicleBurst : Array.from({length:dice},()=>rollD6()).reduce((a,b)=>a+b,0);
    suppressionShooters.push({f:{name:cw.name,hp:1},index:-1,weapon:{...cw,values:Array(6).fill(shots),isAutomatic:true}});
  });
  suppressionShooters.forEach(({f,index,weapon}) => {
    if (f.hp <= 0 || f.isAway || crewMemberIndices.has(index)) return;
          if (f.healedThisTurn) {
        log(`${f.name} был вылечен санитаром и не может стрелять в этот ход.`);
        return;
      }
    const w = weapon || weapons.find(w => w.name === f.weapon);
    if (!w) return;
    const fighterAccMod = accMod + mountainHuntersAccuracyBonus(currentSquad, w);

    let shots = w.values[rollD6() - 1] + shotMod;
// Проверка на грязь/чистое оружие
if (w.isAutomatic) {
// Пулемёты всегда автоматические
if (getScopedActiveCardsForSquad(currentSquad).some(c => (c.name === 'Грязь' || c.name === 'Грязное оружие'))) shots -= 1;
if (getScopedActiveCardsForSquad(currentSquad).some(c => c.name === 'Чистое оружие')) shots += 1;
shots = Math.max(0, shots);
}
    if (shots <= 0) return;
    // Ограничение по оставшимся патронам (удвоенный расход будет учтён позже)
    const maxShotsPossible = Math.floor(currentSquad.ammoSmall / 2); // каждый выстрел стоит 2 патрона
    if (shots > maxShotsPossible) shots = maxShotsPossible;
    if (shots <= 0) return;

    // Тратим патроны (удвоенный расход)
    const ammoCost = shots * 2;
    spendTacticalAmmo(currentSquad, 'ammoSmall', ammoCost);
    totalShots += shots;

    // Броски на попадание для каждого выстрела бойца
    let fighterHits = 0;
    for (let i = 0; i < shots; i++) {
      let roll = rollD10();
      let effRoll = roll + fighterAccMod;
      if (isSuppressed) effRoll -= 1;
      effRoll -= tacticalDistancePenalty(dist, w.effectiveRange);
      if (effRoll >= cover) {
        fighterHits++;
        totalHits++;
        log(`${f.name}: выстрел ${i+1}/${shots} – попал (d10=${roll}+${fighterAccMod}=${effRoll})`);
      } else {
        log(`${f.name}: выстрел ${i+1}/${shots} – мимо (d10=${roll}+${fighterAccMod}=${effRoll})`);
      }
    }

    log(`${f.name}: скорострельность ${shots}, попаданий ${fighterHits}, потрачено патронов ${ammoCost}`);
  });

  if (totalShots === 0) {
    log('Нет активного стрелкового оружия или недостаточно патронов.');
    return;
  }

  log(`───────────────`);
    if (currentSquad.effects?.badPowder) {
    totalHits = Math.max(0, totalHits - 1);
  }
  log(`🔫 Всего выстрелов: ${totalShots}, попаданий: ${totalHits}`);
  log('Цель подавлена (противник должен включить состояние «Подавлен» на своём отряде).');
  const supAreaTargets = (Number.isInteger(supTargetIdx) && supTargetIdx >= 0 && typeof tacticalAreaOccupantsAtTarget === 'function')
    ? tacticalAreaOccupantsAtTarget(currentSquad, supTargetIdx).filter(s => s && !s.armor && !s.isVehicle && !(typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(s)) && !/дот|дзот|бункер/i.test(String(s.name || '')))
    : [];
  if (isCoordinated) {
    // ⚡ v13.153 (п.24): подавляем оба выбранных гекса.
    try { if (typeof tacticalSuppressCoordinatedHexes === 'function') tacticalSuppressCoordinatedHexes(coordinatedHexes, totalHits, totalShots); } catch (e) { console.warn('coordinated suppression:', e.message); }
  } else if (targetHex) {
    // Подавление по координате: действует и по пустому/задымлённому гексу;
    // если противник уже там — подавляем подходящую пехоту на месте.
    try { tacticalSuppressHexForSide(targetHex, __supShooterSide, totalHits, totalShots); } catch (e) { console.warn('hex suppression:', e); }
  } else if (typeof reportAttackOutcome === 'function') {
    // ⚡ v13.108 (п.5): при 2+ отрядах противника в гексе подавление идёт на весь гекс
    reportAttackOutcome('suppressiveFire', { hits: totalHits, shots: totalShots, suppressive: true, areaFire: supAreaTargets.length > 1 });
  }
  saveData();
  updateUI();
}

function attackSmallArms() {
  if (currentSquad && !tacticalBtrCanFire(currentSquad)) { log('⛔ Пулемёт БТР обслуживает десант: без десанта огонь невозможен.'); return; }
  if (!currentSquad || !tacticalActionAllowed(currentSquad, 'shoot')) return;
  // ⚡ v13.099 (п.30): по отряду, ворвавшемуся в гекс ДОТа, ДОТ не стреляет (и дым ослепляет его)
  if (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(currentSquad) && typeof tacticalDotFireRefusal === 'function') {
    const dotRefusal = tacticalDotFireRefusal(currentSquad,
      (typeof tacticalSelectedTargetHexKey === 'function') ? tacticalSelectedTargetHexKey(currentSquad) : null);
    if (dotRefusal) { log(dotRefusal); return; }
  }
  // ⚡ v13.049 (R34#3): цель в лесу глубже 2 гексов — стрелковым оружием нельзя
  { const __fb = (typeof checkSmallArmsForestBlock === 'function') ? checkSmallArmsForestBlock() : null;
    if (__fb) { reportForestBlock(__fb); return; } }

  if (!currentSquad.actionsThisTurn) currentSquad.actionsThisTurn = {};
  // ⚡ v13.281 (п.4): точность считает общий хелпер tacticalShotBaseAccuracy —
  //    тот же источник читают модалка и предпросмотр («нужен d10 ≥ …»).
  const __shotBase = tacticalShotBaseAccuracy(currentSquad, 'smallArms');
  const shotMod = __shotBase.shot;
  const accMod = __shotBase.acc;
  const noPasaranPending = !!__shotBase.flags.noPasaran;

  // ⚡ v13.229: штраф режима огня машины считается для каждого пулемёта отдельно (ниже).
  if (currentSquad.effects?.desperateSalvo && currentSquad.ammoSmall === 0) {
    log('Залп отчаяния! Все живые бойцы стреляют с скорострельностью 1.');
  }
  if (__shotBase.flags.calvinist) {
    log('Кальвинистская эффективность: +1 меткость (без движения)');
  }
  if (__shotBase.parts.length) log(`🎯 Модификаторы: ${__shotBase.parts.join(', ')}`);

  const dist = getTacticalTargetDistance(5);
  const cover = tacticalAutoCoverThreshold(); // ⚡ v13.281: порог из местности цели, ввода нет
  const weapons = getFactionWeapons(currentSquad.faction);
  const crewWeapons = getFactionCrewWeapons(currentSquad.faction);
  const isSuppressed = tacticalMoraleIsSuppressed(currentSquad);
  const isVehicle = !!currentSquad.armor;
  const crewMemberIndices = new Set();
  if (currentSquad.crewInstances) {
    currentSquad.crewInstances.forEach(ci => {
      if (ci.active !== false) ci.fighterIndices.forEach(idx => crewMemberIndices.add(idx));
    });
  }

  // ⚡ v13.271: флаг — расчёт стреляет из личного оружия (нет доступного пулемёта).
  let allowPersonalCrewArms = false;
  // Проверка лимита до траты ОД
  if (!currentSquad.crewInstances || currentSquad.crewInstances.length === 0) {
    if (!canShoot(currentSquad)) {
      log('Достигнут лимит выстрелов за ход (максимум 2).');
      return;
    }
  } else {
    // Для расчётов: проверяем, есть ли хотя бы один пулемёт с доступным лимитом
    let anyAvailable = false;
    currentSquad.crewInstances.forEach(ci => {
      if (ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded') return;
      if (isVehicle && appData.map && appData.map.selectedVehicleFireWeaponKey && ci.uniqueKey !== appData.map.selectedVehicleFireWeaponKey) return;
      const cw = crewWeapons.find(w => w.name === ci.weaponName);
      if (!cw || cw.type !== 'mg') return;
      // ⚡ v13.229: расчёт у своего пулемёта (у БТР — десант), общая башня с орудием.
      const alive = isVehicle && typeof tacticalCrewStationAlive === 'function' ? tacticalCrewStationAlive(currentSquad, ci)
        : ci.fighterIndices.filter(idx => currentSquad.fighters[idx]?.hp > 0 && !currentSquad.fighters[idx].isAway).length;
      if (alive === 0) return;
      if (isVehicle && typeof tacticalTurretShareBlock === 'function' && tacticalTurretShareBlock(currentSquad, ci, cw)) return;
      const curThis = getWeaponShotCount(currentSquad, ci.uniqueKey);
      const maxThis = getWeaponMaxShots(cw);
      if (curThis < maxThis) anyAvailable = true;
    });
    if (!anyAvailable) {
      const blocked = isVehicle && typeof tacticalTurretShareBlock === 'function' && currentSquad.crewInstances.map(ci => tacticalTurretShareBlock(currentSquad, ci)).find(Boolean);
      // ⚡ v13.271: у расчёта без доступного пулемёта — огонь из личного оружия.
      const canPersonal = !isVehicle && Number(currentSquad.ammoSmall) > 0 && !currentSquad.name.includes('ДОТ') &&
        (currentSquad.fighters || []).some(f => f && Number(f.hp) > 0 && !f.isAway && weapons.some(w => w.name === f.weapon));
      if (canPersonal) { allowPersonalCrewArms = true; }
      else {
        log(blocked ? `⛔ Спаренный пулемёт: ${blocked}.` : 'Все пулемёты исчерпали лимит выстрелов.');
        return;
      }
    }
  }

  // Боеприпасы проверяются ДО ОД: обычный огонь не должен оплачивать пустой выстрел.
  const desperateSalvoReady = !!(currentSquad.effects && currentSquad.effects.desperateSalvo && Number(currentSquad.ammoSmall) <= 0);
  if (Number(currentSquad.ammoSmall) <= 0 && !desperateSalvoReady) {
    log('🔫 Патроны закончились — стрелять нельзя, ОД не потрачены.');
    updateUI();
    return;
  }

  // Теперь тратим ОД (только если есть доступное оружие и боеприпасы).
  // ⚡ v13.229: пулемёты машины и ДОТа стреляют без ОД — у каждого свой стрелок.
  // ⚡ v13.301 (п.4): обычный выстрел отменить нельзя.
  try { if (typeof window !== 'undefined') window.__tacticalUndoBlockArmed = true; } catch (e) {}
  if (!spendAP(currentSquadIndex, typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire(currentSquad) ? 0 : 2)) {
    log('Недостаточно ОД для стрельбы.');
    return;
  }

  if (noPasaranPending) currentSquad.effects.noPasarán.used = true;

  // Обработка "Плохой порох"
  let badPowderTarget = null;
  if (currentSquad.effects?.badPowder) {
    const aliveFighters = currentSquad.fighters.map((f, idx) => f.hp > 0 ? idx : -1).filter(i => i >= 0);
    if (aliveFighters.length > 0) {
      badPowderTarget = aliveFighters[Math.floor(Math.random() * aliveFighters.length)];
    }
  }

  log('=== СТРЕЛКОВОЕ / ПУЛЕМЁТЫ ===');
  let totalShots = 0, totalHits = 0;
  let sniperHits = 0, sniperDamage = 0;
  let vehicleMgHeavyHits = 0; // ⚡ v13.236: попадания на 10 в очереди со скорострельностью 10

  const hasDesperateSalvo = currentSquad.effects?.desperateSalvo && currentSquad.ammoSmall === 0;
  if (hasDesperateSalvo) {
    log('=== ЗАЛП ОТЧАЯНИЯ ===');
    currentSquad.fighters.forEach((f, idx) => {
      if (f.hp === 0 || crewMemberIndices.has(idx)) return;
      const roll = rollD10();
      let effRoll = roll + accMod;
      if (isSuppressed) effRoll -= 1;
      if (effRoll >= cover) { totalHits++; log(`${f.name}: залп отчаяния d10=${roll} -> попал`); }
      else { log(`${f.name}: залп отчаяния d10=${roll} -> мимо`); }
    });
    delete currentSquad.effects.desperateSalvo;
    if (typeof reportAttackOutcome === 'function') reportAttackOutcome('smallArms', { hits: totalHits, shots: totalShots || 1 }); // ⚡ v13.054
    if (currentSquad.actionsThisTurn) {
      if (typeof tacticalBreakCamouflage === 'function') tacticalBreakCamouflage(currentSquad, 'стрельба');
    currentSquad.actionsThisTurn.shots = (currentSquad.actionsThisTurn.shots || 0) + 1;
    }
    saveData();
    updateUI();
    return;
  }

  // Личное оружие пехоты (⚡ v13.271: в режиме фолбэка из личного оружия стреляет и расчёт)
  if (!isVehicle && currentSquad.ammoSmall > 0 && !currentSquad.name.includes('ДОТ')) {
  currentSquad.fighters.forEach((f, index) => {
      if (f.hp === 0 || (crewMemberIndices.has(index) && !allowPersonalCrewArms)) return;
      const w = weapons.find(w => w.name === f.weapon);
      if (!w) return;
      let penalty = (badPowderTarget === index) ? 1 : 0;
      let personalAccBonus = (f.awards?.includes('interbrigade') ? 1 : 0) + mountainHuntersAccuracyBonus(currentSquad, w);
      let shots = Math.min(w.values[rollD6() - 1] + shotMod - penalty, currentSquad.ammoSmall);
 // Проверка на грязь/чистое оружие
if (w.isAutomatic) {
  if (getScopedActiveCardsForSquad(currentSquad).some(c => (c.name === 'Грязь' || c.name === 'Грязное оружие'))) shots -= 1;
  if (getScopedActiveCardsForSquad(currentSquad).some(c => c.name === 'Чистое оружие')) shots += 1;
}
shots = Math.max(0, shots); // не уходим в минус
      if (shots <= 0) return;
      spendTacticalAmmo(currentSquad, 'ammoSmall', shots);
      totalShots += shots;
      for (let i = 0; i < shots; i++) {
        let roll = rollD10();
        let effRoll = roll + accMod + personalAccBonus + (w.sniper ? w.accuracyBonus : 0);
        if (isSuppressed) effRoll -= 1;
        effRoll -= tacticalDistancePenalty(dist, w.effectiveRange);
        if (effRoll >= cover) { totalHits++; log(`${f.name}: d10=${roll} -> ${effRoll} Попал`); }
        else { log(`${f.name}: d10=${roll} -> ${effRoll} Мимо`); }
      }
    });
  }

  // Пулемёты расчётов
  if (currentSquad.crewInstances && currentSquad.ammoSmall > 0) {
    currentSquad.crewInstances.forEach(ci => {
      if (ci.active === false || ci.status === 'destroyed' || ci.status === 'blinded') return;
      const cw = crewWeapons.find(w => w.name === ci.weaponName);
      if (!cw || cw.type !== 'mg') return;
      if (ci.deployed === false) return;
      if (isVehicle) {
        const selectedWeaponKey = appData.map && appData.map.selectedVehicleFireWeaponKey;
        const sectorSpec = vehicleWeaponSectorSpec(currentSquad, cw.name, cw.type, ci);
        if (selectedWeaponKey && ci.uniqueKey !== selectedWeaponKey) return;
        if (!selectedWeaponKey && sectorSpec && sectorSpec.deg < 360) return;
      }
      // Курсовые/кормовые пулемёты стреляют после отдельного выбора оружия.
      if (isVehicle && typeof tacticalVehicleWeaponCanTarget === 'function') {
        const sectorTargetKey = (typeof tacticalSelectedTargetHexKey === 'function') ? tacticalSelectedTargetHexKey(currentSquad) : null;
        if (!tacticalVehicleWeaponCanTarget(currentSquad, cw.name, cw.type, sectorTargetKey, ci)) {
          const sectorLabel = (typeof tacticalVehicleWeaponSectorLabel === 'function')
            ? tacticalVehicleWeaponSectorLabel(currentSquad, cw.name, cw.type, ci) : 'сектор по курсу';
          log(`⛔ ${cw.name}: цель вне сектора (${sectorLabel}) — разверните машину.`);
          return;
        }
      }
      let alive = ci.fighterIndices.filter(idx => currentSquad.fighters[idx]?.hp > 0 && !currentSquad.fighters[idx].isAway).length;
      // ⚡ v13.229: у машины — свой стрелок у каждого пулемёта; пулемёт БТР — у десанта.
      if (isVehicle && typeof tacticalCrewStationAlive === 'function') alive = tacticalCrewStationAlive(currentSquad, ci);
      if (alive === 0) return;
      if (isVehicle && typeof tacticalTurretShareBlock === 'function') {
        const shareBlock = tacticalTurretShareBlock(currentSquad, ci, cw);
        if (shareBlock) { log(`⛔ ${cw.name}: ${shareBlock}.`); return; }
      }
      const stationPenalty = isVehicle ? tacticalVehicleMovementAccuracyPenalty(currentSquad, 'mg', ci) : 0;
      if (stationPenalty) log(`🚙 ${cw.name}: огонь «${tacticalVehicleFireMode(currentSquad).label.toLowerCase()}» ${stationPenalty}.`);
      const weaponKey = ci.uniqueKey;;
      const maxThis = getWeaponMaxShots(cw);
      const curThis = getWeaponShotCount(currentSquad, ci.uniqueKey);
      if (curThis >= maxThis) {
        log(`${cw.name}: лимит выстрелов исчерпан.`);
        return;
      }
      let shots = 0;
      // ⚡ v13.233: пулемёт машины — очередь 1d10 (v13.232: 1d6+2).
      const vehicleBurst = isVehicle && typeof armorVehicleMgBurst === 'function' ? armorVehicleMgBurst(currentSquad, cw) : null;
      if (vehicleBurst !== null) {
        shots = vehicleBurst;
        log(`🚙 ${cw.name}: очередь d10=${vehicleBurst}.`);
      } else if (cw.shotRule === 'sum_d6') {
        let dice = cw.fullCrewDice || 3;
        if (alive < (cw.crewSize || 5)) dice = Math.max(cw.minCrewDice || 1, Math.floor(alive / ((cw.crewSize || 5) / (cw.fullCrewDice || 3))));
        for (let i = 0; i < dice; i++) shots += rollD6();
      }
      shots = Math.max(0, shots + shotMod);
      // Пулемёты всегда автоматические
if (getScopedActiveCardsForSquad(currentSquad).some(c => (c.name === 'Грязь' || c.name === 'Грязное оружие'))) shots -= 1;
if (getScopedActiveCardsForSquad(currentSquad).some(c => c.name === 'Чистое оружие')) shots += 1;
shots = Math.max(0, shots);
      if (shots <= 0) return;
      shots = Math.min(shots, currentSquad.ammoSmall);
      incrementWeaponShotCount(currentSquad, ci.uniqueKey);
      spendTacticalAmmo(currentSquad, 'ammoSmall', shots);
      totalShots += shots;
      for (let i = 0; i < shots; i++) {
        let roll = rollD10();
        let effRoll = roll + accMod + stationPenalty + tacticalAimedWeaponBonus(currentSquad, ci, cw, tacticalSelectedTargetHexKey(currentSquad));
        if (isSuppressed) effRoll -= 1;
        effRoll -= tacticalDistancePenalty(dist, cw.effectiveRange);
        if (effRoll >= cover) {
          totalHits++;
          // ⚡ v13.236: очередь со скорострельностью 10 — выстрел с меткостью 10 даёт 2 урона.
          const heavyMg = vehicleBurst !== null && typeof armorVehicleMgHitDamage === 'function' && armorVehicleMgHitDamage(roll, vehicleBurst) > 1;
          if (heavyMg) vehicleMgHeavyHits++;
          log(`${cw.name}: d10=${roll} -> ${effRoll} Попал${heavyMg ? ` (очередь 10, меткость 10 — ${armorVehicleMgHitDamage(roll, vehicleBurst)} урона)` : ''}`);
        }
        else { log(`${cw.name}: d10=${roll} -> ${effRoll} Мимо`); }
      }
    });
  }

  if (sniperHits > 0) {
    log(`🎯 Снайпер: попаданий ${sniperHits}, урон ${sniperDamage}`);
  }

  if (totalShots === 0) {
    if (currentSquad.ammoSmall <= 0) log('🔫 Кончились патроны!');
    else log('Нет доступного стрелкового оружия или пулемётов.');
  } else {
    log(`───────────────`);
      if (currentSquad.effects?.badPowder) {
    totalHits = Math.max(0, totalHits - 1);
  }
    vehicleMgHeavyHits = Math.min(vehicleMgHeavyHits, totalHits);
    log(`🔫 Всего выстрелов: ${totalShots}, попаданий: ${totalHits}` + (vehicleMgHeavyHits ? ` (из них ${vehicleMgHeavyHits} — очередь 10 и меткость 10, по 2 урона)` : ''));
    log(`───────────────`);
  }
  // ⚡ v13.054 (R39#4): цель выбрана на карте/в модалке — применяем результат к ней
  if (typeof reportAttackOutcome === 'function') reportAttackOutcome('smallArms', { hits: totalHits, shots: totalShots, heavyHits: vehicleMgHeavyHits });

  // Увеличиваем общий счётчик атак
// Не увеличиваем общий счётчик для ДОТ/САУ, у них свои лимиты на каждое орудие
if (currentSquad.actionsThisTurn && !currentSquad.name.includes('ДОТ') && !currentSquad.name.includes('САУ')) {
    if (typeof tacticalBreakCamouflage === 'function') tacticalBreakCamouflage(currentSquad, 'стрельба');
    currentSquad.actionsThisTurn.shots = (currentSquad.actionsThisTurn.shots || 0) + 1;
}
  if (totalShots > 0 && currentSquad.armor) {
    if (consumeTacticalVehicleAim(currentSquad)) log('Бонус наведения (+1 к меткости) израсходован.');
    if (appData.map) appData.map.selectedVehicleFireWeaponKey = null;
  }
  saveData();
  updateUI();
}

