// ⚡ BUILD-МАРКЕР: v13.293 — синхронизируется с APP_VERSION (см. index.html, самопроверка сборки)
// ═══════════════════════════════════════════════════════════════════════════
// v13.229: БРОНЕТЕХНИКА И ДОТЫ — ХОД, ЭКИПАЖ, РЕЖИМЫ ОГНЯ
//
//  • ОД бронетехники — только «ОД хода»: движение, развороты, остановка и
//    наведение, посадка и высадка десанта. ОД зависят от типа машины, а не от
//    числа экипажа. Огонь из оружия ОД не тратит.
//  • Каждое оружие обслуживает свой член экипажа (crewInstances.fighterIndices).
//    За фазу орудие делает 1 атаку, каждый пулемёт — 2 очереди. Орудие и
//    спаренный пулемёт делят одну башню: за фазу стреляет одно из двух.
//    ⚡ v13.233: при полном расчёте орудия спаренный даёт ещё 1 очередь.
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
//  • ДОТ не перемещается; оружие ОД не тратит — каждая амбразура стреляет сама:
//    орудие 1 атака, пулемёт 2 очереди за фазу. ⚡ v13.231: у ДОТа 2 ОД только
//    на наблюдение — бинокль (1 ОД) и ночью осветительная ракета (1 ОД, 3 на бой).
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
// ⚡ v13.232: −3 вместо −2 — по просьбе игрока (ПТО выбивал маневрирующий танк
//    слишком уверенно): маневрирующая цель — 5+ и −3, около 30% против 40%.
const ARMOR_MANEUVER_TARGET_PENALTY = -3;
// ⚡ v13.233: пулемёты бронетехники — 1d10 выстрелов за очередь (v13.232: 1d6+2,
//    раньше 1d6). Решение игрока: скорострельность танкового пулемёта — d10.
const ARMOR_VEHICLE_MG_SHOT_DIE = 10;
// ⚡ v13.235 → v13.236: усиленная очередь. Только если скорострельность очереди
//    выпала 10 (d10 = 10), каждый выстрел этой очереди с броском меткости d10 = 10
//    (без модификаторов) наносит 2 урона; меткость ниже 10 — 1 урон. В очереди
//    меньше 10 выстрелов каждое попадание — 1 урон. Уточнение игрока к варианту 2.
const ARMOR_VEHICLE_MG_HEAVY_BURST = 10;
const ARMOR_VEHICLE_MG_HEAVY_ROLL = 10;
const ARMOR_VEHICLE_MG_HEAVY_DAMAGE = 2;
function armorVehicleMgHitDamage(roll, burst) {
  return Number(burst) >= ARMOR_VEHICLE_MG_HEAVY_BURST && Number(roll) >= ARMOR_VEHICLE_MG_HEAVY_ROLL
    ? ARMOR_VEHICLE_MG_HEAVY_DAMAGE : 1;
}
function armorVehicleMgDamageText() {
  return `Попадание — 1 урон. Если скорострельность очереди выпала ${ARMOR_VEHICLE_MG_HEAVY_BURST}, выстрел с меткостью ${ARMOR_VEHICLE_MG_HEAVY_ROLL} — ${ARMOR_VEHICLE_MG_HEAVY_DAMAGE} урона.`;
}
// ⚡ v13.233: дистанция стрельбы орудий по бронетехнике (к броску d10).
//    Вблизи (1–5 гексов) попасть проще, на дальней дистанции — труднее.
//    Заменяет прежний штраф «движущаяся цель на 4 и более гексов −1» (днём).
const ARMOR_GUN_RANGE_BANDS = [
  { max: 2, mod: 2, label: 'в упор' },
  { max: 5, mod: 1, label: 'близко' },
  { max: 8, mod: 0, label: 'средняя дистанция' },
  { max: 11, mod: -1, label: 'далеко' },
  { max: Infinity, mod: -2, label: 'очень далеко' }
];
// ⚡ v13.233: спаренный пулемёт может дать одну очередь в фазе, когда стреляло
//    орудие, — если весь расчёт орудия в башне жив (танк: командир и заряжающий;
//    САУ Brugge: командир, заряжающий и наводчик).
const ARMOR_COAX_BURSTS_WITH_GUN = 1;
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
// Расчёт главного орудия (у танка — командир и заряжающий, у САУ Brugge — командир,
// заряжающий и наводчик). Полный расчёт — все его номера живы.
function armorGunCrewInstance(squad) {
  return ((squad && squad.crewInstances) || []).find(crew => crew && armorIsGunWeapon(armorWeaponFor(squad, crew))) || null;
}
function armorTurretCrewFull(squad) {
  const gun = armorGunCrewInstance(squad);
  if (!gun || gun.active === false || gun.status === 'destroyed') return false;
  const indices = gun.fighterIndices || [];
  return indices.length > 0 && indices.every(index => armorFighterAlive(squad, index));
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
// Орудие и спаренный пулемёт — одна башня. ⚡ v13.233: при полном расчёте орудия
// за фазу стреляют оба, но спаренный — только одну очередь; при неполном — что-то одно.
function tacticalTurretShareBlock(squad, crew, weapon) {
  if (!armorIsTacticalArmor(squad) || !crew) return null;
  weapon = weapon || armorWeaponFor(squad, crew);
  if (!weapon) return null;
  const gun = armorIsGunWeapon(weapon);
  const coax = weapon.type === 'mg' && armorWeaponRole(squad, crew, weapon) === 'coax';
  if (!gun && !coax) return null;
  const counts = (squad.actionsThisTurn && squad.actionsThisTurn.shotCounts) || {};
  let gunShots = 0, coaxBursts = 0;
  (squad.crewInstances || []).forEach(other => {
    if (!other || other === crew) return;
    const used = Number(counts[other.uniqueKey]) || 0;
    if (!(used > 0)) return;
    const otherWeapon = armorWeaponFor(squad, other);
    if (!otherWeapon) return;
    if (armorIsGunWeapon(otherWeapon)) gunShots += used;
    else if (otherWeapon.type === 'mg' && armorWeaponRole(squad, other, otherWeapon) === 'coax') coaxBursts += used;
  });
  const ownUsed = Number(counts[crew.uniqueKey]) || 0;
  const full = armorTurretCrewFull(squad);
  if (gun) {
    if (!coaxBursts) return null;
    if (full && coaxBursts <= ARMOR_COAX_BURSTS_WITH_GUN) return null;
    return full ? 'спаренный пулемёт дал больше одной очереди — орудие ждёт следующей фазы'
      : 'в этой фазе стрелял спаренный пулемёт — орудие ждёт следующей фазы (расчёт башни неполный)';
  }
  if (!gunShots) return null;
  if (full && ownUsed < ARMOR_COAX_BURSTS_WITH_GUN) return null;
  return full ? 'при стрельбе орудия спаренный пулемёт даёт одну очередь за фазу — она уже дана'
    : 'в этой фазе стреляло орудие — спаренный пулемёт ждёт следующей фазы (расчёт башни неполный)';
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
// Сложность попадания (attackVehicle): стоит 4+, движется 5+, маневрирует — как
// «движется» и −3 к броску (ARMOR_MANEUVER_TARGET_PENALTY). ⚡ v13.233: дистанция —
// отдельный модификатор armorGunRangeModifier (вблизи +, вдали −); d10=1 — промах.
function tacticalArmorTargetMotion(target) {
  if (!target || !(target.armor || target.isVehicle)) return null;
  if (tacticalVehicleManeuverActive(target)) return { id: 'maneuvering', label: 'маневрирует', mod: ARMOR_MANEUVER_TARGET_PENALTY };
  if (armorMovedLastOwnPhase(target)) return { id: 'moving', label: 'движется', mod: 0 };
  return { id: 'stationary', label: 'стоит', mod: 0 };
}
function tacticalArmorTargetMotionText(target) {
  const motion = tacticalArmorTargetMotion(target);
  if (!motion) return '';
  if (motion.id === 'maneuvering') return `Цель маневрирует: попадание 5+ и ${String(ARMOR_MANEUVER_TARGET_PENALTY).replace('-', '−')} к броску`;
  if (motion.id === 'moving') return 'Цель движется: попадание 5+';
  return 'Цель стоит: попадание 4+';
}
// Шаг в режиме маневрирования дороже в 1,5 раза (≈ 2/3 обычной дальности).
function armorManeuverPenaltyText() {
  return String(ARMOR_MANEUVER_TARGET_PENALTY).replace('-', '−');
}
// Пулемёт машины (курсовой, спаренный, кормовой, БТР) стреляет очередью 1d10.
function armorVehicleMgUsesD10(squad, weapon) {
  return !!(squad && (squad.armor || squad.isVehicle) && weapon && weapon.type === 'mg');
}
function armorVehicleMgBurst(squad, weapon) {
  if (!armorVehicleMgUsesD10(squad, weapon)) return null;
  const roll = typeof rollD10 === 'function' ? rollD10() : 1 + Math.floor(Math.random() * ARMOR_VEHICLE_MG_SHOT_DIE);
  return Math.max(1, Number(roll) || 1);
}
// Модификатор дистанции для орудия по бронецели: в упор +2, 3–5 гексов +1,
// 6–8 — 0, 9–11 −1, дальше −2.
function armorGunRangeBand(distance) {
  const d = Math.max(0, Number(distance) || 0);
  return ARMOR_GUN_RANGE_BANDS.find(band => d <= band.max) || ARMOR_GUN_RANGE_BANDS[ARMOR_GUN_RANGE_BANDS.length - 1];
}
function armorGunRangeModifier(distance) {
  return armorGunRangeBand(distance).mod;
}
function armorGunRangeText(distance) {
  const band = armorGunRangeBand(distance);
  const mod = band.mod > 0 ? '+' + band.mod : band.mod < 0 ? '−' + Math.abs(band.mod) : '0';
  return `Дистанция ${Number(distance) || 0} гекс. (${band.label}): ${mod} к броску орудия`;
}
function armorManeuverStepCost(squad, cost) {
  if (!Number.isFinite(cost) || !squad || !squad.tacticalManeuveringThisPhase) return cost;
  return cost * ARMOR_MANEUVER_COST_FACTOR;
}

// ═══════════════════════════════════════════════════════════════════════════
// v13.233: ОТКРЫТАЯ РУБКА (БТР Llanero, САУ Brugge)
//  • Экипаж и десант сверху не прикрыты. Попадание бутылки КС, бутылкомёта,
//    ампуломёта или связки гранат по такой машине с шансом достаёт людей внутри:
//    на каждое попадание бросается d10 (бутылки и ампуломёт — 7+, 40 %;
//    связка — 6+, 50 %). Урон (d3 от бутылки/бутылкомёта, d4 от ампуломёта и
//    связки) распределяется по живым членам экипажа и десанту.
//    ⚡ v13.234: на 8+ — сильный удар: бутылки 2d3, ампуломёт 2d4, связка 3d4.
//  • Огнемёт по машине с открытой рубкой: 7 из 10 (d10 4+) — струя заливает
//    рубку: как по пехоте, поражено 50–90 % людей, каждому 2–3 урона.
//  • Закрытая машина (танк, бронеавтомобиль) экипаж от огня и связок не теряет:
//    им остаются поджог, ослепление и пробитие брони.
// ═══════════════════════════════════════════════════════════════════════════
const ARMOR_OPEN_TOP_FAMILIES = ['llanero', 'brugge'];
// ⚡ v13.234: на 8+ удар в рубку сильнее — бутылки/бутылкомёт 2d3, ампуломёт 2d4,
//    связка гранат 3d4 (решение игрока: на 8+ больше урона, связке — ещё больше).
const ARMOR_OPEN_TOP_CABIN_HITS = {
  molotov: { roll: 7, die: 3, label: 'бутылка КС', heavy: { roll: 8, dice: 2 } },
  molotovCrew: { roll: 7, die: 3, label: 'бутылкомёт', maxDamage: 9 },
  ampulomet: { roll: 7, die: 4, label: 'ампуломёт', maxDamage: 12 },
  satchel: { roll: 6, die: 4, label: 'связка гранат', heavy: { roll: 8, dice: 3 } },
  flamethrower: { roll: 4, flame: true, label: 'огнемёт' }
};
// Урон одного удара: один кубик; только записи с rule.heavy используют усиленный вариант.
function armorOpenTopCabinDice(rule, roll) {
  if (!rule || rule.flame) return 0;
  return rule.heavy && Number(roll) >= rule.heavy.roll ? rule.heavy.dice : 1;
}
function armorOpenTopCabinDamageText(rule, roll) {
  const dice = armorOpenTopCabinDice(rule, roll);
  return dice ? `${dice > 1 ? dice : ''}d${rule.die}` : '';
}
function armorIsOpenTop(squad) {
  if (!squad || !(squad.armor || squad.isVehicle)) return false;
  if (squad.openTop === true || squad.openTop === false) return squad.openTop;
  return ARMOR_OPEN_TOP_FAMILIES.includes(armorFamilyId(squad));
}
// Список той же стороны, где стоит машина (десант лежит в нём скрытыми отрядами).
function armorSideListOf(squad) {
  const data = typeof appData !== 'undefined' ? appData : null;
  if (!data) return [];
  const enemies = (data.map && data.map.enemySquads) || [];
  return enemies.includes(squad) ? enemies : (data.squads || []);
}
// Люди в открытой рубке: живой экипаж и десант внутри (скрытые пассажиры).
function armorOpenTopOccupants(vehicle) {
  const out = [];
  if (!vehicle) return out;
  (vehicle.fighters || []).forEach(f => { if (f && Number(f.hp) > 0 && !f.isAway) out.push({ squad: vehicle, fighter: f }); });
  const list = armorSideListOf(vehicle);
  const passengers = typeof tacticalBtrPassengerIndices === 'function' ? tacticalBtrPassengerIndices(vehicle) : [];
  passengers.forEach(index => {
    const p = list[index];
    if (!p || p === vehicle || !p.hidden || p.isDestroyed || p.isRetreated) return;
    (p.fighters || []).forEach(f => { if (f && Number(f.hp) > 0 && !f.isAway) out.push({ squad: p, fighter: f }); });
  });
  return out;
}
function armorCabinDamage(entry, points, res) {
  if (!entry || !(points > 0)) return 0;
  if (typeof applyDamagePointsToEnemy === 'function') {
    return applyDamagePointsToEnemy(entry.squad, points, res, { targetFighter: entry.fighter }) || 0;
  }
  const before = Number(entry.fighter.hp) || 0;
  entry.fighter.hp = Math.max(0, before - points);
  return before - entry.fighter.hp;
}
// Попадания hits оружием source по машине vehicle: бросок на поражение людей в рубке.
// Возвращает null, если машина закрытая или попаданий нет.
function armorOpenTopCabinStrike(vehicle, source, hits, res) {
  const rule = ARMOR_OPEN_TOP_CABIN_HITS[source];
  hits = Math.max(0, Number(hits) || 0);
  if (!rule || !hits || !armorIsOpenTop(vehicle)) return null;
  res = res || { killed: [], wounded: [], notes: [], damage: 0 };
  ['killed', 'wounded', 'notes'].forEach(k => { if (!Array.isArray(res[k])) res[k] = []; });
  if (!Number.isFinite(res.damage)) res.damage = 0;
  const d10 = () => (typeof rollD10 === 'function' ? rollD10() : 1 + Math.floor(Math.random() * 10));
  const rolls = [];
  let damage = 0, strikes = 0, heavy = 0;
  const damagedSquads = new Set();
  const details = [];
  for (let i = 0; i < hits; i++) {
    if (rule.maxDamage && damage >= rule.maxDamage) break;
    const roll = d10();
    rolls.push(roll);
    if (roll < rule.roll) continue;
    const occupants = armorOpenTopOccupants(vehicle);
    if (!occupants.length) break;
    strikes++;
    if (rule.flame) {
      const coverage = 0.5 + Math.random() * 0.4;
      const count = Math.min(occupants.length, Math.max(1, Math.ceil(occupants.length * coverage)));
      const order = occupants.slice();
      for (let j = order.length - 1; j > 0; j--) { const k = Math.floor(Math.random() * (j + 1)); [order[j], order[k]] = [order[k], order[j]]; }
      order.slice(0, count).forEach(entry => {
        const dealt = armorCabinDamage(entry, Math.random() < 0.5 ? 2 : 3, res);
        if (dealt) { damage += dealt; damagedSquads.add(entry.squad); }
      });
    } else {
      const dice = armorOpenTopCabinDice(rule, roll);
      if (dice > 1) heavy++;
      let points = 0;
      for (let j = 0; j < dice; j++) points += 1 + Math.floor(Math.random() * rule.die);
      details.push(`d10=${roll}: ${armorOpenTopCabinDamageText(rule, roll)}=${points}${dice > 1 ? ' (сильный удар)' : ''}`);
      for (let j = 0; j < points && (!rule.maxDamage || damage < rule.maxDamage); j++) {
        const left = armorOpenTopOccupants(vehicle);
        if (!left.length) break;
        const entry = left[Math.floor(Math.random() * left.length)];
        const dealt = armorCabinDamage(entry, 1, res);
        if (dealt) { damage += dealt; damagedSquads.add(entry.squad); }
      }
    }
  }
  const passengersHit = [...damagedSquads].filter(sq => sq !== vehicle).map(sq => sq.name);
  const summary = strikes
    ? `🔥 Открытая рубка «${vehicle.name}»: ${rule.label} достаёт людей внутри (d10=${rolls.join(', ')}; нужно ${rule.roll}+` +
      (rule.heavy ? `, на ${rule.heavy.roll}+ — ${rule.heavy.dice}d${rule.die}` : '') + `)` +
      (details.length ? ` [${details.join('; ')}]` : '') + ` — урон ${damage}` +
      (passengersHit.length ? `, задет десант: ${passengersHit.join(', ')}` : '') + '.'
    : `🛡️ Открытая рубка «${vehicle.name}»: ${rule.label} людей внутри не задел (d10=${rolls.join(', ')}; нужно ${rule.roll}+).`;
  try { log(summary); } catch (e) {}
  if (strikes) res.notes.push(`открытая рубка: урон экипажу/десанту ${damage}`);
  return { rolls, strikes, heavy, damage, passengers: passengersHit };
}

// ⚡ v13.234: справка по правилам бронетехники для панели машины (свёрнутый блок).
//    Все числа берутся из констант правил, чтобы справка не расходилась с игрой.
function armorRulesHelpRows(squad) {
  const sign = v => v > 0 ? '+' + v : v < 0 ? '−' + Math.abs(v) : '0';
  const bands = ARMOR_GUN_RANGE_BANDS.map((band, i) => {
    const from = i ? ARMOR_GUN_RANGE_BANDS[i - 1].max + 1 : 1;
    const to = Number.isFinite(band.max) ? (band.max === from ? String(from) : `${from}–${band.max}`) : `${from}+`;
    return `${to} — ${sign(band.mod)}`;
  }).join(', ');
  const rows = [
    ['Режим огня', 'стоя — без штрафа (наведение +1 башенному оружию в зоне); с короткой остановки (3 ОД) — −1; с ходу — орудие −3, башенный/спаренный пулемёт −2, курсовой/кормовой −3.'],
    ['Маневрирование', `включается до начала движения: ход ×${String(ARMOR_MANEUVER_COST_FACTOR).replace('.', ',')} ОД, вражеские орудия ${armorManeuverPenaltyText()} к броску; остановка прерывает манёвр.`],
    ['Попадание орудий по технике', `цель стоит — 4+, движется — 5+, маневрирует — 5+ и ${armorManeuverPenaltyText()}. Дистанция (гексы): ${bands}. Выпавшая 1 — промах.`],
    ['Пулемёты машины', `очередь 1d${ARMOR_VEHICLE_MG_SHOT_DIE}; каждый пулемёт — 2 очереди за фазу, огонь без ОД. ${armorVehicleMgDamageText()}`],
    ['Орудие и спаренный', `одна башня. Если жив весь расчёт орудия (танк — командир и заряжающий, САУ — ещё наводчик), спаренный даёт ${ARMOR_COAX_BURSTS_WITH_GUN} очередь и в фазе выстрела орудия; иначе за фазу стреляет что-то одно.`]
  ];
  if (squad && armorIsTacticalArmor(squad)) {
    const gun = armorGunCrewInstance(squad);
    if (gun) rows.push(['Расчёт башни сейчас', armorTurretCrewFull(squad) ? 'полный — орудие и 1 очередь спаренного за фазу' : 'неполный — орудие ИЛИ спаренный за фазу']);
  }
  const cabin = Object.values(ARMOR_OPEN_TOP_CABIN_HITS).map(rule => rule.flame
    ? `${rule.label} ${rule.roll}+ — струя в рубку (50–90 % людей, по 2–3 урона)`
    : `${rule.label} ${rule.roll}+ — d${rule.die}${rule.heavy ? `, на ${rule.heavy.roll}+ — ${rule.heavy.dice}d${rule.die}` : ''}${rule.maxDamage ? `, максимум ${rule.maxDamage} за атаку` : ''}`).join('; ');
  rows.push(['Открытая рубка (БТР Llanero, САУ Brugge)', (squad && armorIsOpenTop(squad) ? 'у этой машины рубка открыта: ' : 'у закрытых машин экипаж от огня и связок не страдает; у открытых: ') +
    `бросок d10 на каждое попадание — ${cabin}. Урон делится между экипажем и десантом. Снайпер в рубку не стреляет.`]);
  // ⚡ v13.238: прицельный выстрел орудия и снайпер по мехводу.
  if (typeof ARMOR_AIM_SPOTS !== 'undefined') {
    rows.push(['Прицельный выстрел орудия', 'обычный клик по кнопке выстрела — авто (локация d6); долгое нажатие или правый клик — меню прицела: ' +
      ARMOR_AIM_ORDER.filter(id => id !== 'auto').map(id => `${ARMOR_AIM_SPOTS[id].label.toLowerCase()} ${sign(ARMOR_AIM_SPOTS[id].penalty)} (${ARMOR_AIM_SPOTS[id].hint})`).join('; ') + '.']);
    rows.push(['Снайпер по мехводу', `отдельное действие снайпера: ${armorSniperDriverChanceText()} — механик-водитель выбит, машина обездвижена.`]);
  }
  return rows;
}
function armorRulesHelpHtml(squad) {
  const esc = v => String(v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  return `<details class="armor-rules-help" style="margin-top:6px"><summary style="cursor:pointer;color:#8ecbff">ℹ️ Правила бронетехники</summary>` +
    `<ul style="margin:4px 0 0 16px;padding:0;color:#d5dde2">` +
    armorRulesHelpRows(squad).map(([title, text]) => `<li style="margin:2px 0"><b>${esc(title)}:</b> ${esc(text)}</li>`).join('') +
    `</ul></details>`;
}
// ⚡ v13.234: всплывающие подсказки (title) на панели машины.
function armorFireModeTooltip() {
  return 'Режим огня машины в этой фазе. Стоя — без штрафа, наведение (3 ОД) даёт +1 башенному оружию по целям в зоне. ' +
    'С короткой остановки (3 ОД после движения) — −1 всему оружию, после неё можно ехать дальше. ' +
    'С ходу — орудие −3, башенный и спаренный пулемёт −2, курсовой и кормовой −3.';
}
function armorTargetMotionTooltip() {
  const bands = ARMOR_GUN_RANGE_BANDS.map((band, i) => {
    const from = i ? ARMOR_GUN_RANGE_BANDS[i - 1].max + 1 : 1;
    const to = Number.isFinite(band.max) ? (band.max === from ? String(from) : `${from}–${band.max}`) : `${from}+`;
    return `${to}: ${band.mod > 0 ? '+' + band.mod : band.mod < 0 ? '−' + Math.abs(band.mod) : '0'}`;
  }).join(', ');
  return `Как вражеские орудия попадают по этой машине: стоит — 4+, движется — 5+, маневрирует — 5+ и ${armorManeuverPenaltyText()}. ` +
    `Маневрирование включается до начала движения, ход стоит ×${String(ARMOR_MANEUVER_COST_FACTOR).replace('.', ',')} ОД, остановка прерывает манёвр. ` +
    `Дистанция в гексах: ${bands}. Выпавшая 1 — промах.`;
}
function armorStationTooltip(squad, station) {
  if (!station || !station.weapon) return '';
  const parts = [];
  if (station.weapon.type === 'mg') {
    parts.push(`Очередь 1d${ARMOR_VEHICLE_MG_SHOT_DIE} выстрелов, ${station.max || 2} очереди за фазу. ${armorVehicleMgDamageText()}`);
    if (/спар/i.test(String(station.label || ''))) parts.push(`Спаренный делит башню с орудием: при полном расчёте орудия даёт ${ARMOR_COAX_BURSTS_WITH_GUN} очередь и в фазе выстрела орудия, иначе за фазу стреляет что-то одно.`);
  } else if (station.label === 'Орудие') {
    parts.push('Один выстрел за фазу. По технике: стоящая цель 4+, движущаяся 5+, маневрирующая 5+ и ' + armorManeuverPenaltyText() + '; вблизи точнее, вдали хуже.');
  }
  if (!station.ready && station.reason) parts.push('Сейчас: ' + station.reason + '.');
  return parts.join(' ');
}
// Подсказка в предпросмотре атаки по машине с открытой рубкой.
function armorOpenTopPreviewText(target, actionId) {
  const source = actionId === 'molotovThrow' ? 'molotov' : actionId;
  const rule = ARMOR_OPEN_TOP_CABIN_HITS[source];
  if (!rule || !target || !(target.armor || target.isVehicle)) return '';
  if (!armorIsOpenTop(target)) return 'Закрытая машина: экипаж от этого оружия не страдает.';
  const inside = armorOpenTopOccupants(target).length;
  return rule.flame
    ? `Открытая рубка: на ${rule.roll}+ струя заливает рубку — в рубке ${inside} чел.`
    : `Открытая рубка: на каждое попадание d10 ${rule.roll}+ — урон d${rule.die} людям внутри${rule.heavy ? `, на ${rule.heavy.roll}+ — ${rule.heavy.dice}d${rule.die}` : ''}${rule.maxDamage ? `; максимум ${rule.maxDamage} за атаку` : ''} (в рубке ${inside} чел.)`;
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

// ═══════════════════════════════════════════════════════════════════════════
// v13.231: ДОТ — ОД НАБЛЮДЕНИЯ, БИНОКЛЬ И ОСВЕТИТЕЛЬНЫЕ РАКЕТЫ
//  • Огонь амбразур по-прежнему без ОД. Для наблюдения у ДОТа 2 ОД за фазу:
//    бинокль (1 ОД) и осветительная ракета (1 ОД). На другие действия эти ОД
//    не тратятся (ДОТ не маскируется, не двигается, не перевязывает за ОД).
//  • Каждый ДОТ получает 3 осветительные ракеты на бой; пускать их можно только
//    ночью и не больше одной за фазу (как у штаба).
// ═══════════════════════════════════════════════════════════════════════════
const DOT_OBSERVATION_AP = 4;          // полу-ОД: 2 ОД
const DOT_FLARES_PER_BATTLE = 3;
function tacticalDotObservationSquad(squad) {
  return !!squad && /ДОТ/.test(String(squad.name || ''));
}
// ОД ДОТа идут только на наблюдение (бинокль, ракета): такие вызовы передают
// options.observation. Нулевая стоимость (огонь амбразур) не блокируется.
function tacticalDotApBlocked(squad, cost, options) {
  if (!tacticalDotObservationSquad(squad) || !(Number(cost) > 0)) return false;
  return !(options && options.observation);
}
function tacticalBattleNightActive(squad) {
  try {
    const data = typeof appData !== 'undefined' ? appData : null;
    if (data && (data.modifiers || []).some(m => m && m.active && /^ночь$/i.test(String(m.name || '').trim()))) return true;
    if (squad && typeof getScopedActiveCardsForSquad === 'function' &&
        (getScopedActiveCardsForSquad(squad) || []).some(c => c && c.name === 'Ночь')) return true;
    return !!(typeof isNightTime === 'function' && isNightTime());
  } catch (e) { return false; }
}
function tacticalCurrentBattleKey() {
  const data = typeof appData !== 'undefined' ? appData : null;
  if (!data) return 'battle';
  return String(data.currentBattleId || data._tacticalMoraleStandaloneBattleId ||
    (data.onlineStandalone && data.onlineStandalone.battleId) || 'battle');
}
// Выдача ракет ДОТу — один раз за бой (повторный вызов в том же бою ничего не меняет).
function tacticalDotEnsureFlares(squad) {
  if (!tacticalDotObservationSquad(squad) || squad.isDestroyed) return false;
  const key = tacticalCurrentBattleKey();
  if (squad.dotFlareSupplyBattleKey === key) return false;
  squad.dotFlareSupplyBattleKey = key;
  squad.flares = Math.max(DOT_FLARES_PER_BATTLE, Number(squad.flares) || 0);
  return true;
}
// Причина, по которой отряд не может пустить ракету сейчас ('' — может).
function tacticalFlareBlockReason(squad) {
  if (!squad) return 'нет отряда';
  if (!(Number(squad.flares) > 0)) return 'ракеты закончились';
  if (tacticalDotObservationSquad(squad) && !tacticalBattleNightActive(squad)) return 'ДОТ пускает ракеты только ночью';
  return '';
}
// ИИ: вражеский ДОТ ночью пускает ракету, если есть шум/следы противника или
// противник не виден вовсе, а свет ещё не горит.
function tacticalDotAIFlare(squad, index) {
  const data = typeof appData !== 'undefined' ? appData : null;
  const map = data && data.map;
  if (!map || !tacticalDotObservationSquad(squad) || squad.isDestroyed) return false;
  if (!(map.enemySquads || []).includes(squad)) return false;
  tacticalDotEnsureFlares(squad);
  if (tacticalFlareBlockReason(squad)) return false;
  const turn = typeof currentTurn !== 'undefined' ? (Number(currentTurn) || 1) : 1;
  if (typeof tacticalIlluminationActive === 'function' && tacticalIlluminationActive(turn)) return false;
  const guard = typeof tacticalFlarePhaseGuard === 'function' ? tacticalFlarePhaseGuard(squad) : { ok: true };
  if (!guard.ok) return false;
  const aliveSquad = s => s && !s.isDestroyed && !s.isRetreated && !s.isSurrendered &&
    (s.fighters || []).some(f => f && Number(f.hp) > 0);
  const players = (data.squads || []).filter(aliveSquad);
  if (!players.length) return false;
  const noise = (map.tacticalNoiseMarkers || []).some(m => m && m.viewerSide === 'enemy' && Number(m.expiresTurn) >= turn);
  const anyVisible = players.some(s => s.detected && !s.hidden && !s.camouflaged);
  if (!noise && anyVisible) return false;
  // Свет раскрывает и своих: не жжём ракету, если рядом свои скрытые отряды.
  if ((map.enemySquads || []).some(s => s !== squad && aliveSquad(s) && (s.hidden || s.camouflaged))) return false;
  const context = { side: 'enemy', ai: true, squad, index, observation: true };
  if (typeof spendTacticalSideAP !== 'function' || !spendTacticalSideAP(squad, 2, 'utility', context)) return false;
  squad.flares = Math.max(0, Number(squad.flares) - 1);
  try {
    const battle = typeof tacticalArtilleryRecord === 'function' ? tacticalArtilleryRecord() : null;
    if (battle && guard.owner) {
      battle.flareUsedPhaseByOwner = battle.flareUsedPhaseByOwner || {};
      battle.flareUsedPhaseByOwner[guard.owner] = { turn: guard.turn };
    }
  } catch (e) {}
  if (typeof createTacticalFlareEvent === 'function') createTacticalFlareEvent('enemy');
  try { log(`🚀 «${squad.name}» пускает осветительную ракету: видимость повышена на две фазы (осталось ${squad.flares}).`); } catch (e) {}
  try { if (typeof tacticalFlareRecheckDetection === 'function') tacticalFlareRecheckDetection('enemy'); } catch (e) {}
  return true;
}

// ═══════════════════════════════════════════════════════════════════════════
// ⚡ v13.238: ПРИЦЕЛЬНЫЙ ОГОНЬ ОРУДИЙ/ПТО ПО ТЕХНИКЕ И СНАЙПЕР ПО МЕХВОДУ
//
//  • Обычный клик по кнопке выстрела — «Авто»: локация попадания d6, как раньше.
//  • Долгое нажатие (ПК — правый клик) по кнопке — меню прицела:
//      Башня −1 → при пробитии гибнет командир, наводчик или заряжающий;
//      Корпус −1 → при пробитии гибнет механик-водитель или курсовой пулемётчик;
//      Ходовая −2 → гусеницы/колёса (5 мм) — машина обездвижена (полезно, когда
//      пробития не хватает на корпус и башню).
//  • Снайпер по технике стреляет только по мехводу: 5 % (d20 = 20) — механик-водитель
//    выбит, машина обездвижена. В открытую рубку снайпер не стреляет.
// ═══════════════════════════════════════════════════════════════════════════
const ARMOR_AIM_SPOTS = {
  auto:   { id: 'auto',   label: 'Авто',    icon: '🎲', penalty: 0,  loc: null, hint: 'локация попадания d6' },
  turret: { id: 'turret', label: 'Башня',   icon: '🗼', penalty: -1, loc: 4,    hint: 'командир, наводчик или заряжающий' },
  hull:   { id: 'hull',   label: 'Корпус',  icon: '🛡️', penalty: -1, loc: 2,    hint: 'механик-водитель или курсовой пулемётчик' },
  track:  { id: 'track',  label: 'Ходовая', icon: '⚙️', penalty: -2, loc: 3,    hint: 'гусеницы/колёса 5 мм — обездвижить' }
};
const ARMOR_AIM_ORDER = ['auto', 'turret', 'hull', 'track'];
const ARMOR_SNIPER_DRIVER_DIE = 20;     // d20
const ARMOR_SNIPER_DRIVER_ROLL = 20;    // только 20 — 5 %
const ARMOR_AIM_HINT = 'Обычный клик — авто (локация d6). Долгое нажатие / правый клик — прицел: башня −1, корпус −1, ходовая −2.';

// Прицел из extra атаки: {aimLoc:'turret'} или строка. Неизвестное — «Авто».
function armorAimSpot(extra) {
  const id = extra && typeof extra === 'object' ? extra.aimLoc : extra;
  return ARMOR_AIM_SPOTS[String(id || 'auto')] || ARMOR_AIM_SPOTS.auto;
}
function armorAimSpotId(extra) {
  const spot = armorAimSpot(extra);
  return spot.id === 'auto' ? null : spot.id;
}
function armorAimLabel(extra) {
  const spot = armorAimSpot(extra);
  if (spot.id === 'auto') return '';
  return `прицел: ${spot.label.toLowerCase()} ${spot.penalty < 0 ? '−' + Math.abs(spot.penalty) : ''}`.trim();
}
// Кого может выбить прицельное пробитие: башня — расчёт башни, корпус — мехвод/курсовой.
function armorAimCrewPattern(spotId) {
  if (spotId === 'turret') return /командир|лейтенант|капитан|майор|наводчик|заряжающ/i;
  if (spotId === 'hull') return /механик|водител|радист|пулем[её]тчик/i;
  return null;
}
function armorAimCrewCandidates(vehicle, spotId) {
  const pattern = armorAimCrewPattern(spotId);
  if (!pattern || !vehicle || !Array.isArray(vehicle.fighters)) return [];
  return vehicle.fighters.filter(f => f && Number(f.hp) > 0 && !f.isAway && pattern.test(String(f.name || '')));
}
// Пробитие в выбранную локацию: гибнет один член экипажа из этой зоны.
// pick(n) — выбор индекса (для тестов); по умолчанию случайный.
function armorAimedCrewStrike(vehicle, spotId, pick) {
  const list = armorAimCrewCandidates(vehicle, spotId);
  if (!list.length) return null;
  const index = typeof pick === 'function' ? Math.max(0, Math.min(list.length - 1, pick(list.length))) : Math.floor(Math.random() * list.length);
  const victim = list[index];
  victim.hp = 0;
  const name = String(victim.name || 'член экипажа');
  let effect;
  if (/механик|водител/i.test(name)) {
    vehicle.isImmobilized = true;
    if (vehicle.modules && vehicle.modules.suspension) vehicle.modules.suspension.status = 'damaged';
    if (typeof armorSyncCrewLosses === 'function') { try { armorSyncCrewLosses(vehicle); } catch (e) {} }
    effect = 'машина обездвижена';
  } else if (/радист|пулем[её]тчик/i.test(name)) effect = 'курсовой пулемёт молчит';
  else if (/заряжающ/i.test(name)) effect = 'орудию не хватает заряжающего';
  else if (/наводчик/i.test(name)) effect = 'орудию не хватает наводчика';
  else effect = 'выбит командир машины';
  return { victim, name, effect };
}

// ── Снайпер по мехводу ──
function armorSniperDriverTarget(vehicle) {
  if (!vehicle || !(vehicle.armor || vehicle.isVehicle)) return { ok: false, reason: 'цель — не техника' };
  const index = armorDriverIndex(vehicle);
  if (index < 0 || !armorFighterAlive(vehicle, index)) return { ok: false, reason: 'механик-водитель уже выбит' };
  return { ok: true, index, fighter: vehicle.fighters[index] };
}
function armorSniperDriverChanceText() {
  return `${Math.round(100 * (ARMOR_SNIPER_DRIVER_DIE - ARMOR_SNIPER_DRIVER_ROLL + 1) / ARMOR_SNIPER_DRIVER_DIE)} % (d${ARMOR_SNIPER_DRIVER_DIE} = ${ARMOR_SNIPER_DRIVER_ROLL})`;
}
// Бросок выстрела по мехводу. roll — для тестов.
function armorSniperDriverRoll(roll) {
  const value = Number.isFinite(Number(roll)) && roll !== null && roll !== undefined
    ? Number(roll) : 1 + Math.floor(Math.random() * ARMOR_SNIPER_DRIVER_DIE);
  return { roll: value, hit: value >= ARMOR_SNIPER_DRIVER_ROLL };
}
// Применить попадание по мехводу к машине.
function armorSniperDriverApply(vehicle, res) {
  const target = armorSniperDriverTarget(vehicle);
  if (!target.ok) { if (res && res.notes) res.notes.push(target.reason); return false; }
  target.fighter.hp = 0;
  vehicle.isImmobilized = true;
  if (vehicle.modules && vehicle.modules.suspension) vehicle.modules.suspension.status = 'damaged';
  armorSyncCrewLosses(vehicle);
  if (res) {
    if (Array.isArray(res.killed)) res.killed.push(target.fighter.name || 'механик-водитель');
    if (Array.isArray(res.notes)) res.notes.push('🎯 снайпер выбил механика-водителя — машина обездвижена');
  }
  return true;
}
