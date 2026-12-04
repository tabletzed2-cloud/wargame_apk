// ⚡ BUILD-МАРКЕР: v13.230 — синхронизируется с APP_VERSION (см. index.html, самопроверка сборки)
// ═══════════════════════════════════════════════════════════════════════════
// v13.229: БРОНЕТЕХНИКА И ДОТЫ — ХОД, ЭКИПАЖ, РЕЖИМЫ ОГНЯ
//
//  • ОД бронетехники — только «ОД хода»: движение, развороты, остановка и
//    наведение, посадка и высадка десанта. ОД зависят от типа машины, а не от
//    числа экипажа. Огонь из оружия ОД не тратит.
//  • Каждое оружие обслуживает свой член экипажа (crewInstances.fighterIndices).
//    За фазу орудие делает 1 атаку, каждый пулемёт — 2 очереди. Орудие и
//    спаренный пулемёт делят одну башню: за фазу стреляет одно из двух.
//    Выбит один из двух человек расчёта орудия — выстрелов за атаку вдвое меньше
//    (shotsReduced1), выбиты оба — орудие молчит. Выбит стрелок-радист — молчит
//    курсовой пулемёт. Выбит механик-водитель — машина обездвижена.
//    У БТР штатно только механик-водитель; пулемёт работает, пока внутри есть
//    десант.
//  • Режим огня зависит от того, что машина делала в своей фазе:
//    стоя — 0 (наведение даёт +1 башенному оружию в зоне наведения);
//    с короткой остановки (после движения сделана «Остановка/наведение») — −1;
//    с ходу — орудие −3, башенный/спаренный пулемёт −2, курсовой/кормовой −3.
//    «Остановка/наведение» стоит 3 ОД хода; после неё машина может ехать дальше
//    (новое движение снова переводит её в режим «с ходу»).
//  • Местность: колёсные бронеавтомобили — дорога 1 ОД, поле 2 ОД, в лес и окопы
//    не заезжают. Гусеничные (танки, БТР, САУ) — дорога 1 ОД, поле 1.5 ОД, в лес
//    только на 1 гекс вглубь (с опушки), окопы проходят; въезд на окоп с пехотой
//    противника — этот отряд теряет 20 духа. На высоту — только уровень 1
//    (талреп-якорь A.I.R.F. — уровень 2).
//  • ДОТ не перемещается и ОД не имеет: каждая амбразура стреляет сама —
//    орудие 1 атака, пулемёт 2 очереди за фазу.
// ═══════════════════════════════════════════════════════════════════════════

// Стоимости — в полу-ОД (как во всём тактическом бою): 2 = 1 ОД.
const ARMOR_MOBILITY_CLASSES = {
  wheeled: {
    id: 'wheeled', label: 'колёсная',
    costs: { road: 2, grass: 4, bushes: 6, hill: 6 },
    climb: 2
  },
  tracked: {
    id: 'tracked', label: 'гусеничная',
    costs: { road: 2, grass: 3, bushes: 4, trenches: 4, hill: 5, forest: 6, shelled_forest: 6, fallen_forest: 6 },
    climb: 2
  }
};
// ОД хода по семействам машин (полу-ОД). Колёсный Landsverk — 10 гексов по дороге
// и 5 по полю; танк и БТР — 9 по дороге и 6 по полю; САУ — 7 и 4.
const ARMOR_HULL_AP = { landsverk: 20, cl39: 18, llanero: 18, brugge: 14 };
const ARMOR_DEFAULT_HULL_AP = { wheeled: 20, tracked: 16 };
const ARMOR_FOREST_TYPES = ['forest', 'shelled_forest', 'fallen_forest'];
const ARMOR_TRENCH_OVERRUN_MORALE = 20;
// ⚡ v13.230: маневрирование (зигзаг, смена скорости): ход ×1,5 ОД, вражеские орудия
//    −2 к меткости поверх штрафа «цель движется». Включается до начала движения;
//    короткая остановка прерывает манёвр.
const ARMOR_MANEUVER_COST_FACTOR = 1.5;
const ARMOR_MANEUVER_TARGET_PENALTY = -2;
const VEHICLE_FIRE_MODE_LABELS = {
  stationary: 'Стоя',
  halt: 'С короткой остановки',
  moving: 'С ходу'
};

function armorFamilyId(squad) {
  const family = typeof vehicleFamilyFor === 'function' ? vehicleFamilyFor(squad) : null;
  return family ? family.id : null;
}
function armorIsTacticalArmor(squad) {
  return !!(squad && squad.armor && typeof squad.armor === 'object');
}
function armorMobilityClass(squad) {
  if (!armorIsTacticalArmor(squad)) return null;
  if (squad.mobilityClass && ARMOR_MOBILITY_CLASSES[squad.mobilityClass]) return squad.mobilityClass;
  const family = armorFamilyId(squad);
  if (family === 'landsverk') return 'wheeled';
  if (family) return 'tracked';
  return /бронеавтомобил|броневик|\bБА\b/i.test(String(squad.name || '')) ? 'wheeled' : 'tracked';
}
function armorHullAP(squad) {
  const family = armorFamilyId(squad);
  if (family && ARMOR_HULL_AP[family]) return ARMOR_HULL_AP[family];
  return ARMOR_DEFAULT_HULL_AP[armorMobilityClass(squad)] || 16;
}

// ─────────────────────────── экипаж ───────────────────────────
function armorFighterAlive(squad, index) {
  const fighter = squad && squad.fighters && squad.fighters[index];
  return !!(fighter && Number(fighter.hp) > 0 && !fighter.isAway);
}
function armorDriverIndex(squad) {
  if (!armorIsTacticalArmor(squad) || !Array.isArray(squad.fighters)) return -1;
  return squad.fighters.findIndex(f => f && /механик|водител/i.test(String(f.name || '')));
}
function armorDriverDown(squad) {
  const index = armorDriverIndex(squad);
  return index >= 0 && !armorFighterAlive(squad, index);
}
// Выбит механик-водитель — машина обездвижена (огонь сохраняется).
function armorSyncCrewLosses(squad) {
  if (!armorIsTacticalArmor(squad) || !armorDriverDown(squad) || squad.immobilizedByDriverLoss) return false;
  squad.isImmobilized = true;
  squad.immobilizedByDriverLoss = true;
  try { log(`🛞 «${squad.name}»: механик-водитель выбит — машина обездвижена, оружие продолжает стрелять.`); } catch (e) {}
  return true;
}
function armorIsBtr(squad) {
  return !!(armorIsTacticalArmor(squad) && /БТР|BTR|Llanero/i.test(String(squad.name || '')));
}
function armorWeaponFor(squad, crew) {
  if (!squad || !crew || typeof getFactionCrewWeapons !== 'function') return null;
  let library = [];
  try { library = getFactionCrewWeapons(squad.faction) || []; } catch (e) {}
  return library.find(w => w && w.name === crew.weaponName) || null;
}
function armorWeaponRole(squad, crew, weapon) {
  if (!crew) return null;
  if (crew.sectorRole) return crew.sectorRole;
  const spec = typeof vehicleWeaponSectorSpec === 'function' && weapon
    ? vehicleWeaponSectorSpec(squad, weapon.name, weapon.type, crew) : null;
  return (spec && spec.role) || null;
}
function armorIsGunWeapon(weapon) {
  return !!(weapon && ['at_gun', 'tank_gun'].includes(weapon.type));
}
// Сколько человек расчёта у этого оружия живы. Пулемёт БТР обслуживает десант.
function tacticalCrewStationAlive(squad, crew) {
  if (!squad || !crew) return 0;
  if (armorIsBtr(squad)) {
    const weapon = armorWeaponFor(squad, crew);
    if (weapon && weapon.type === 'mg') return typeof tacticalBtrCanFire === 'function' && tacticalBtrCanFire(squad) ? 1 : 0;
  }
  return (crew.fighterIndices || []).filter(index => armorFighterAlive(squad, index)).length;
}
// Орудие и спаренный пулемёт — одна башня: за фазу стреляет что-то одно.
function tacticalTurretShareBlock(squad, crew, weapon) {
  if (!armorIsTacticalArmor(squad) || !crew) return null;
  weapon = weapon || armorWeaponFor(squad, crew);
  if (!weapon) return null;
  const gun = armorIsGunWeapon(weapon);
  const coax = weapon.type === 'mg' && armorWeaponRole(squad, crew, weapon) === 'coax';
  if (!gun && !coax) return null;
  const counts = (squad.actionsThisTurn && squad.actionsThisTurn.shotCounts) || {};
  const partnerFired = (squad.crewInstances || []).some(other => {
    if (!other || other === crew || !(Number(counts[other.uniqueKey]) > 0)) return false;
    const otherWeapon = armorWeaponFor(squad, other);
    if (!otherWeapon) return false;
    return gun ? (otherWeapon.type === 'mg' && armorWeaponRole(squad, other, otherWeapon) === 'coax') : armorIsGunWeapon(otherWeapon);
  });
  if (!partnerFired) return null;
  return gun ? 'в этой фазе стрелял спаренный пулемёт — орудие ждёт следующей фазы'
    : 'в этой фазе стреляло орудие — спаренный пулемёт ждёт следующей фазы';
}
// Готово ли оружие к выстрелу: расчёт, БК, лимит фазы, общая башня.
function tacticalCrewStationReady(squad, crew, weapon) {
  if (!squad || !crew) return { ok: false, reason: 'нет оружия' };
  weapon = weapon || armorWeaponFor(squad, crew);
  if (!weapon) return { ok: false, reason: 'нет оружия' };
  if (crew.active === false || ['destroyed', 'blinded'].includes(crew.status)) return { ok: false, reason: crew.status === 'blinded' ? 'ослеплено' : 'выведено из строя' };
  if (crew.deployed === false) return { ok: false, reason: 'не развёрнуто' };
  if (armorIsBtr(squad) && weapon.type === 'mg' && !tacticalCrewStationAlive(squad, crew)) return { ok: false, reason: 'нет десанта у пулемёта' };
  if (!tacticalCrewStationAlive(squad, crew)) return { ok: false, reason: 'расчёт выбит' };
  const ammoKey = weapon.type === 'mg' ? 'ammoSmall' : 'ammoOrdnance';
  if (!(Number(squad[ammoKey]) > 0)) return { ok: false, reason: weapon.type === 'mg' ? 'нет патронов' : 'нет снарядов' };
  const used = typeof getWeaponShotCount === 'function' ? getWeaponShotCount(squad, crew.uniqueKey) : 0;
  const max = typeof getWeaponMaxShots === 'function' ? getWeaponMaxShots(weapon) : 1;
  if (used >= max) return { ok: false, reason: 'уже стреляло в этой фазе' };
  const share = tacticalTurretShareBlock(squad, crew, weapon);
  if (share) return { ok: false, reason: share };
  return { ok: true, reason: '', used, max };
}
// Огонь без ОД: бронетехника (каждый член экипажа у своего оружия) и ДОТ.
function tacticalFreeStationFire(squad) {
  if (!squad) return false;
  if (armorIsTacticalArmor(squad) && Array.isArray(squad.crewInstances) && squad.crewInstances.length) return true;
  return /ДОТ/.test(String(squad.name || ''));
}
// Штатное закрепление экипажа за оружием (старые сохранения и шаблоны):
//  • курсовой пулемёт — у стрелка-радиста (у Landsverk раньше был у водителя);
//  • у CL/39 есть курсовой пулемёт стрелка-радиста.
function tacticalNormalizeVehicleCrewStations(squad) {
  if (!armorIsTacticalArmor(squad) || !Array.isArray(squad.fighters) || !Array.isArray(squad.crewInstances)) return false;
  const radio = squad.fighters.findIndex(f => f && /радист/i.test(String(f.name || '')));
  if (radio < 0) return false;
  let changed = false;
  const bow = squad.crewInstances.find(ci => ci && ci.sectorRole === 'bow');
  if (bow && !(bow.fighterIndices || []).includes(radio)) {
    bow.fighterIndices = [radio];
    changed = true;
  }
  if (!bow && armorFamilyId(squad) === 'cl39') {
    const mg = squad.crewInstances.find(ci => ci && ci.sectorRole === 'coax');
    squad.crewInstances.push({ weaponName: mg ? mg.weaponName : 'Пулемёт Hotchkiss танковый', sectorRole: 'bow', fighterIndices: [radio], active: true });
    changed = true;
  }
  return changed;
}

// ─────────────────────────── режим огня ───────────────────────────
function tacticalVehicleFireMode(squad) {
  if (!armorIsTacticalArmor(squad)) return null;
  const id = !squad.movedThisTurn ? 'stationary' : (squad.vehicleAim ? 'halt' : 'moving');
  return { id, label: VEHICLE_FIRE_MODE_LABELS[id] };
}
function tacticalVehicleFirePenalty(squad, weapon, crew) {
  const mode = tacticalVehicleFireMode(squad);
  if (!mode || mode.id === 'stationary') return 0;
  if (mode.id === 'halt') return -1;
  if (!weapon || weapon.type !== 'mg') return -3;
  const role = armorWeaponRole(squad, crew, weapon);
  return (role === 'bow' || role === 'rear') ? -3 : -2;
}
function tacticalVehicleFireModeText(squad) {
  const mode = tacticalVehicleFireMode(squad);
  if (!mode) return '';
  if (mode.id === 'stationary') return '✅ Стоя: огонь без штрафа; наведение даёт +1 башенному оружию в зоне наведения.';
  if (mode.id === 'halt') return '🛑 С короткой остановки: −1 к меткости всего оружия. Можно ехать дальше — тогда огонь снова «с ходу».';
  return '⚠️ С ходу: орудие −3, башенный/спаренный пулемёт −2, курсовой и кормовой −3. «Остановка/наведение» (3 ОД) снижает штраф до −1.';
}
// Станции оружия машины для панели: «Орудие ✓ · Курсовой 2/2 · …».
function tacticalVehicleStationSummary(squad) {
  if (!squad || !Array.isArray(squad.crewInstances)) return [];
  return squad.crewInstances.map(crew => {
    const weapon = armorWeaponFor(squad, crew);
    if (!weapon || !['mg', 'at_gun', 'tank_gun', 'mortar'].includes(weapon.type)) return null;
    const role = armorWeaponRole(squad, crew, weapon);
    const label = armorIsGunWeapon(weapon) || weapon.type === 'mortar' ? 'Орудие'
      : role === 'coax' ? 'Спаренный' : role === 'bow' ? 'Курсовой' : role === 'rear' ? 'Кормовой' : 'Пулемёт';
    const ready = tacticalCrewStationReady(squad, crew, weapon);
    const used = typeof getWeaponShotCount === 'function' ? getWeaponShotCount(squad, crew.uniqueKey) : 0;
    const max = typeof getWeaponMaxShots === 'function' ? getWeaponMaxShots(weapon) : 1;
    return { crew, weapon, label, ready: ready.ok, reason: ready.reason, used, max, left: Math.max(0, max - used) };
  }).filter(Boolean);
}

// ─────────────────────────── местность ───────────────────────────
// Стоимость шага бронетехники (полу-ОД) или Infinity. Подъём проверяется
// отдельно в getMovementCost: только уровень 1, с талреп-якорем — уровень 2.
function armorTerrainStepCost(squad, fromHex, toHex) {
  const mobility = ARMOR_MOBILITY_CLASSES[armorMobilityClass(squad)];
  if (!mobility || !toHex) return Infinity;
  const type = toHex.type || 'grass';
  const cost = mobility.costs[type];
  if (!Number.isFinite(cost)) return Infinity;
  // Гусеничная машина заходит в лес только с опушки — на 1 гекс вглубь.
  if (ARMOR_FOREST_TYPES.includes(type) && fromHex && ARMOR_FOREST_TYPES.includes(fromHex.type)) return Infinity;
  const climb = (Number(toHex.level) || 0) > (Number(fromHex && fromHex.level) || 0) ? mobility.climb : 0;
  return cost + climb;
}

// Въезд гусеничной машины на окоп с пехотой противника: этот отряд теряет 20 духа.
function tacticalResolveTrenchOverrun(vehicle, side, hexKey, mapLike) {
  const map = mapLike || (typeof appData !== 'undefined' && appData && appData.map);
  if (!armorIsTacticalArmor(vehicle) || armorMobilityClass(vehicle) !== 'tracked' || !map || !map.grid) return 0;
  const cell = map.grid[hexKey];
  if (!cell || cell.type !== 'trenches') return 0;
  const ownSide = side === 'enemy' ? 'enemy' : 'player';
  const ids = ownSide === 'enemy' ? (cell.squadIds || []) : (cell.enemySquadIds || []);
  const targets = ownSide === 'enemy' ? (appData.squads || []) : (map.enemySquads || []);
  const phase = `${typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1}:${ownSide}`;
  if (!vehicle.tacticalOverrunHits || vehicle.tacticalOverrunHits.phase !== phase) vehicle.tacticalOverrunHits = { phase, keys: [] };
  let affected = 0;
  ids.forEach(index => {
    const target = targets[index];
    if (!target || target.armor || target.isVehicle || target.isDestroyed || target.isRetreated) return;
    if (/ДОТ/.test(String(target.name || ''))) return;
    if (!(target.fighters || []).some(f => f && Number(f.hp) > 0)) return;
    const key = `${hexKey}:${index}`;
    if (vehicle.tacticalOverrunHits.keys.includes(key)) return;
    vehicle.tacticalOverrunHits.keys.push(key);
    try { if (typeof tacticalMoraleScale === 'function') tacticalMoraleScale(target); } catch (e) {}
    const scale = typeof tacticalMoraleScale === 'function' ? (tacticalMoraleScale(target) || 100) : 100;
    const now = Number(target.currentMorale);
    target.currentMorale = Math.max(0, Math.min(scale, (Number.isFinite(now) ? now : scale) - ARMOR_TRENCH_OVERRUN_MORALE));
    affected++;
    try { log(`🚜 «${vehicle.name}» утюжит окоп: «${target.name}» теряет ${ARMOR_TRENCH_OVERRUN_MORALE} духа (сейчас ${target.currentMorale}).`); } catch (e) {}
    try { if (typeof tacticalMaybeAutoRetreat === 'function') tacticalMaybeAutoRetreat(target, ownSide === 'enemy' ? 'player' : 'enemy', index); } catch (e) {}
  });
  return affected;
}

// ─────────────────────────── маневрирование ───────────────────────────
// Двигалась ли машина в свою последнюю фазу (по ней стреляют в фазе противника,
// когда movedThisTurn уже сброшен — поэтому опираемся на tacticalStationaryPhases).
function armorMovedLastOwnPhase(squad) {
  if (!squad) return false;
  const phases = Number(squad.tacticalStationaryPhases);
  return Number.isFinite(phases) ? phases < 1 : !!squad.movedThisTurn;
}
function tacticalVehicleManeuverActive(squad) {
  return !!(squad && (squad.armor || squad.isVehicle) && squad.tacticalManeuveringThisPhase && armorMovedLastOwnPhase(squad));
}
// Состояние бронецели для вражеских орудий: стоит / движется / маневрирует.
// Сложность попадания (attackVehicle): стоит 4+, движется 5+ (на 4+ гексах ещё +1),
// маневрирует — как «движется» и −2 к броску.
function tacticalArmorTargetMotion(target) {
  if (!target || !(target.armor || target.isVehicle)) return null;
  if (tacticalVehicleManeuverActive(target)) return { id: 'maneuvering', label: 'маневрирует', mod: ARMOR_MANEUVER_TARGET_PENALTY };
  if (armorMovedLastOwnPhase(target)) return { id: 'moving', label: 'движется', mod: 0 };
  return { id: 'stationary', label: 'стоит', mod: 0 };
}
function tacticalArmorTargetMotionText(target) {
  const motion = tacticalArmorTargetMotion(target);
  if (!motion) return '';
  if (motion.id === 'maneuvering') return 'Цель маневрирует: попадание 5+ и −2 к броску (на 4+ гексах ещё труднее)';
  if (motion.id === 'moving') return 'Цель движется: попадание 5+ (на 4+ гексах ещё +1)';
  return 'Цель стоит: попадание 4+';
}
// Шаг в режиме маневрирования дороже в 1,5 раза (≈ 2/3 обычной дальности).
function armorManeuverStepCost(squad, cost) {
  if (!Number.isFinite(cost) || !squad || !squad.tacticalManeuveringThisPhase) return cost;
  return cost * ARMOR_MANEUVER_COST_FACTOR;
}

// «Остановка/наведение» (3 ОД хода): после движения — огонь с короткой остановки
// (−1 вместо −3), без движения — наведение (+1 башенному оружию в зоне).
function tacticalVehicleHaltAt(squad, hexKey, options) {
  options = options || {};
  const map = typeof appData !== 'undefined' && appData && appData.map;
  if (!armorIsTacticalArmor(squad) || !map || !map.grid || !map.grid[hexKey]) return { ok: false, reason: 'Нет машины или гекса.' };
  const pos = typeof tacticalSquadHexPosition === 'function' ? tacticalSquadHexPosition(squad) : null;
  if (!pos) return { ok: false, reason: 'Машина не на карте.' };
  const cost = typeof VEHICLE_AIM_AP_COST !== 'undefined' ? VEHICLE_AIM_AP_COST : 6;
  const spent = options.side === 'enemy'
    ? (typeof spendTacticalSideAP === 'function' && spendTacticalSideAP(squad, cost, 'utility', options))
    : (typeof spendAP === 'function' && spendAP(options.index, cost, 'utility'));
  if (!spent) return { ok: false, reason: 'Недостаточно ОД для остановки/наведения (3 ОД).' };
  const afterMove = !!squad.movedThisTurn;
  // ⚡ v13.230: остановка прерывает манёвр — для вражеских орудий машина «движется».
  if (afterMove && squad.tacticalManeuveringThisPhase) {
    squad.tacticalManeuveringThisPhase = false;
    try { log(`↪️ «${squad.name}»: остановка прерывает маневрирование — вражеские орудия стреляют как по движущейся цели.`); } catch (e) {}
  }
  squad.vehicleAim = { hexKey: String(hexKey), fromKey: pos.key, bonus: 1, afterMove };
  if (typeof tacticalHexDirectionFromTo === 'function') squad.turretFacing = tacticalHexDirectionFromTo(pos.key, hexKey) || squad.turretFacing;
  if (typeof tacticalRevealVehicleAimZone === 'function') { try { tacticalRevealVehicleAimZone(squad); } catch (e) {} }
  try {
    log(afterMove
      ? `🛑 «${squad.name}»: короткая остановка и наведение — огонь с −1 вместо −3. Можно ехать дальше.`
      : `🎯 «${squad.name}»: наведение — башенное оружие +1 по целям в зоне наведения, обзор зоны расширен.`);
  } catch (e) {}
  return { ok: true, afterMove };
}
