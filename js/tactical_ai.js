// ⚡ BUILD-МАРКЕР: v13.319
// Offline tactical opponent AI. Uses the shared tactical target evaluator,
// action authorization, AP accounting and existing combat routines.
(function (root) {
  'use strict';

  const MAX_ACTIONS_PER_SQUAD = 3;
  // ⚡ v13.257: минимум ОД на разведочный заход (шаг вперёд + отход).
  const AI_PROBE_MIN_AP = 2;
  const AI_ACTIONS = ['smallArms', 'ordnance', 'vehicle', 'sniper', 'suppressiveFire', 'dotmg'];
  let phaseRunning = false;
  let phaseToken = 0;
  let activePhasePlan = null;
  // ⚡ v13.257 (п.4): доктрина, выбранная для отряда в этой фазе. Раньше
  //    chooseDoctrine вызывался 7 раз за ход отряда (buildPhasePlan,
  //    localDoctrineForHarass ×2 внутри одного вызова, движение, рывок и т. д.) —
  //    уже ПОСЛЕ того, как отряд походил и расстрелял БК, поэтому «стой» и
  //    «отходи» могли относиться к двум разным решениям в одной и той же фазе.
  //    Теперь решение принимается один раз и переиспользуется; сбрасывается
  //    на смене хода, смене строя и вместе с планом фазы.
  let activeDoctrine = null;
  function tacticalDoctrineCacheKey() {
    return `${tacticalEngineCurrentTurn() || 0}|${battleIsAttacker() ? 'a' : 'd'}`;
  }
  function forgetDoctrineCache() {
    activeDoctrine = null;
  }

  function liveSquads(side) {
    return side === 'enemy' ? tacticalEngineEnemySquads() : tacticalEnginePlayerSquads();
  }
  function alive(squad) {
    return !!(squad && !squad.isDestroyed && !squad.isSurrendered && !squad.isRetreated &&
      !squad.isRouting && squad.status !== 'destroyed' && squad.status !== 'surrendered' && squad.status !== 'retreated' &&
      (squad.fighters || []).some(f => f && Number(f.hp) > 0));
  }
  function position(squad, side) {
    if (!squad) return null;
    const index = liveSquads(side).indexOf(squad);
    if (index < 0) return null;
    const grid = tacticalEngineGrid();
    if (!grid || typeof getBattleSquadHex !== 'function') return null;
    try { return getBattleSquadHex(grid, index, side === 'enemy'); } catch (e) { return null; }
  }
  function targetVisible(squad) {
    return !!(squad && squad.detected && squad.hidden !== true && !squad.camouflaged && alive(squad));
  }
  // ⚡ v13.257 (итерация 10, улучшение ИИ №5): ТАКТИЧЕСКАЯ ПАМЯТЬ КОНТАКТОВ.
  //    На оперативном уровне такой журнал уже есть
  //    (operationalAIUpdateKnownContacts / operationalAIKnownContactHexes). В тактике
  //    было только «вижу прямо сейча» (targetVisible): как только
  //    противник пропадал из видимости (затаился, ушёл в лес, поставил дым),
  //    ИИ терял цель и начинал метаться (probe/stealth/encircle по кругу).
  //    Теперь штаб помнит: где и когда видел отряд и каким он был. Память —
  //    это НЕ видение: по последнему месту не стреляют и не выбирают целью
  //    (стрельба по-прежнему только по targetVisible), по нему ИИ шёл проверить:
  //    пусто — точка закрыта, стоит — отряд будет обнаружен обычной
  //    проверкой при сближении.
  const TACTICAL_AI_CONTACT_MEMORY_PHASES = 6;
  let tacticalContactRegistry = null;
  function resetTacticalContactMemory() {
    tacticalContactRegistry = null;
    if (appData && tacticalEngineMap()) delete tacticalEngineMap().tacticalAIKnownContacts;
  }

  function tacticalContactKey(squad, index) {
    const idx = Number.isInteger(index) ? index : tacticalEnginePlayerSquads().indexOf(squad);
    const name = String((squad && squad.name) || '').trim();
    return name ? `n:${name}` : (idx >= 0 ? `i:${idx}` : null);
  }
  function tacticalContactRegistryRef() {
    const map = tacticalEngineMap();
    if (!map) return null;
    if (tacticalContactRegistry
        && tacticalContactRegistry.map === map
        && tacticalContactRegistry.registry === map.tacticalAIKnownContacts) return map.tacticalAIKnownContacts;
    let registry = map.tacticalAIKnownContacts;
    if (!registry || registry.version !== 1) registry = map.tacticalAIKnownContacts = { version: 1, records: {} };
    if (!registry.records || typeof registry.records !== 'object') registry.records = {};
    tacticalContactRegistry = { map, registry };
    return registry;
  }
  // Фаза (тактический раунд × фазы в раунде): возраст считается в фазах ИИ,
  //    чтобы память не старела за один раунд.
  // ⚡ v13.257 (итерация 13): номер фазы для одноразовых отметок (высадка).
  //    Считается от номера раунда так же, как журнал контактов, чтобы отметки
  //    не совпадали между фазами.
  function tacticalRunningPhase() {
    const round = tacticalEngineRoundNumber();
    return (Number.isFinite(round) ? round : 1) * 4 + 1;
  }
  function tacticalAIPhaseClock() {
    const round = Math.max(1, Number(tacticalEngineRoundNumber()) || 1);
    return round * 4 + (round >= 1 ? 1 : 0);
  }
  function tacticalContactSnapshot(squad, index, phase) {
    let role = 'rifle';
    try { role = squadRole(squad); } catch (e) { role = 'rifle'; }
    const fighters = (squad.fighters || []).filter(f => f && Number(f.hp) > 0).length;
    const own = position(squad, 'player');
    return {
      id: tacticalContactKey(squad, index),
      name: String(squad.name || 'отряд'),
      role,
      armored: !!(squad.armor || squad.isVehicle),
      strength: fighters,
      lastHex: own ? { col: own.col, row: own.row, key: own.key } : null,
      lastPhase: phase,
      state: 'visible',
      seenCount: 1
    };
  }
  // Запись по итогам фазы: увиденное пишется, покинутое помечается
  // «потерянным», уничтоженное и старое вычищается.
  function updateTacticalKnownContacts() {
    const registry = tacticalContactRegistryRef();
    if (!registry) return null;
    const phase = tacticalAIPhaseClock();
    const players = tacticalEnginePlayerSquads();
    const seen = new Set();
    players.forEach((squad, index) => {
      if (!targetVisible(squad)) return;
      const snapshot = tacticalContactSnapshot(squad, index, phase);
      if (!snapshot.id) return;
      seen.add(snapshot.id);
      const previous = registry.records[snapshot.id];
      registry.records[snapshot.id] = {
        ...snapshot,
        seenCount: previous ? Math.max(1, Number(previous.seenCount) || 1) + 1 : 1,
        firstPhase: previous && previous.firstPhase ? previous.firstPhase : phase
      };
    });
    Object.keys(registry.records).forEach(id => {
      const record = registry.records[id];
      if (!record) { delete registry.records[id]; return; }
      if (!seen.has(id) && record.state === 'visible') record.state = 'lost';
      const source = players.find((squad, index) => tacticalContactKey(squad, index) === id);
      if (source && (!alive(source) || source.isRetreated || source.status === 'retreated')) { delete registry.records[id]; return; }
      if (phase - (Number(record.lastPhase) || 0) > TACTICAL_AI_CONTACT_MEMORY_PHASES) delete registry.records[id];
    });
    const ids = Object.keys(registry.records);
    return { records: ids.length, lost: ids.filter(id => registry.records[id].state === 'lost').length };
  }
  // Живые потерянные контакты: свежие и сильные — первыми.
  function tacticalRememberedContacts(maxAge) {
    const registry = tacticalContactRegistryRef();
    if (!registry) return [];
    const phase = tacticalAIPhaseClock();
    const age = Math.max(1, Number(maxAge) || TACTICAL_AI_CONTACT_MEMORY_PHASES);
    return Object.keys(registry.records).map(id => {
      const record = registry.records[id];
      if (!record || record.state !== 'lost' || !record.lastHex) return null;
      const live = Math.max(0, phase - (Number(record.lastPhase) || 0));
      if (live > age) return null;
      const col = Number(record.lastHex.col), row = Number(record.lastHex.row);
      if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
      return { contactId: id, key: `${col},${row}`, col, row, age: live,
        strength: Number(record.strength) || 0, role: record.role || 'rifle',
        armored: !!record.armored, name: record.name || 'отряд', lastPhase: Number(record.lastPhase) || 0 };
    }).filter(Boolean).sort((a, b) => b.strength - a.strength || a.age - b.age);
  }
  // Где именно стоит прочёсывать: гекс последнего контакта или соседний,
  // если там стоят свои или проход закрыт. Доступность пути и цену шага
  // считает штатный movementPlan — здесь только выбор гекса.
  function tacticalSweepGoalHex(squad, index, record) {
    if (!record || !appData || !tacticalEngineMap() || !tacticalEngineGrid()) return null;
    const key = record.key;
    if (!tacticalEngineGrid()[key]) return null;
    const blocked = (cellKey) => {
      const cell = tacticalEngineGrid()[cellKey] || {};
      if ((cell.squadIds || []).some(i => i !== index && alive(tacticalEnginePlayerSquads()[i]))) return true;
      if ((cell.enemySquadIds || []).some(i => i !== index && alive(tacticalEngineEnemySquads()[i]))) return true;
      return false;
    };
    if (!blocked(key)) return { key, col: record.col, row: record.row, neighbor: false };
    const neighbors = typeof getHexNeighbors === 'function' ? (getHexNeighbors(key) || []) : [];
    const free = neighbors.filter(cellKey => tacticalEngineGrid()[cellKey] && !blocked(cellKey))
      .map(cellKey => {
        const [col, row] = cellKey.split(',').map(Number);
        return { key: cellKey, col, row, neighbor: true };
      })
      .sort((a, b) => {
        const own = position(squad, 'enemy');
        const da = own ? hexGridDistance(own.col, own.row, a.col, a.row) : 0;
        const db = own ? hexGridDistance(own.col, own.row, b.col, b.row) : 0;
        return da - db;
      });
    return free[0] || null;
  }
  // ⚡ v13.228: когда БТР высаживает десант. Раньше — только если обнаруженный
  //    противник уже в 2 гексах; без обнаруженных целей десант не выходил никогда.
  //    Теперь десант выходит: в 2 гексах от обнаруженного противника; у объекта
  //    атаки (2 гекса), если противник не обнаружен; когда БТР обездвижен/не может
  //    ехать дальше; с 5-го раунда — в любом случае, чтобы пехота не «каталась» весь бой.
  function transportShouldDismount(carrier, pos, options) {
    options = options || {};
    if (options.force) return true;
    const visible = tacticalEnginePlayerSquads().map(target => targetVisible(target) && position(target, 'player')).filter(Boolean);
    if (visible.some(t => hexGridDistance(pos.col, pos.row, t.col, t.row) <= 2)) return true;
    if (carrier.isImmobilized) return true;
    const round = typeof tacticalRoundNumber === 'function' ? Number(tacticalRoundNumber()) || 1
      : (typeof currentTurn !== 'undefined' ? Math.ceil((Number(currentTurn) || 1) / 2) : 1);
    if (round >= 5) return true;
    if (!visible.length) {
      const goal = aiAdvanceObjective([], pos);
      if (goal && hexGridDistance(pos.col, pos.row, goal.col, goal.row) <= 2) return true;
    }
    return false;
  }
  function disembarkBtrPassengerWhenUseful(carrier, options) {
    if (!carrier || !/БТР|BTR/i.test(String(carrier.name || '')) || carrier.embarkedSquadIndex == null) return false;
    const map = appData && tacticalEngineMap();
    const carrierIndex = (map && map.enemySquads || []).indexOf(carrier);
    const passengerIndex = Number(carrier.embarkedSquadIndex);
    const passenger = (map && map.enemySquads || [])[passengerIndex];
    const pos = carrierIndex >= 0 ? position(carrier, 'enemy') : null;
    if (!map || !map.grid || !passenger || !pos || !alive(passenger)) return false;
    if (!transportShouldDismount(carrier, pos, options)) return false;
    const cost = typeof getActionCost === 'function' ? getActionCost(carrier, 'load') : 1;
    const ap = getTacticalSideAP(carrier, 'enemy');
    if (!(cost > 0) || ap < cost) return false;
    const cell = map.grid[pos.key];
    if (!cell) return false;
    // ⚡ v13.257 (итерация 13): ВЫСАДКА В СТОРОНУ БОЯ.
    //    Десант выходил ровно на гекс машины — иногда это гекс в стороне от цели,
    //    и пехота теряла фазу, шагая обратно к бою. Берём свободный соседний
    //    гекс, если он ближе к видимой цели; иначе остаёмся гекс машины.
    //    Правило то же, что у выбора гекса подхода: свои и чужие не считаются свободными.
    let landingKey = pos.key;
    if (typeof getHexNeighbors === 'function') {
      const targets = tacticalEnginePlayerSquads().map(target => targetVisible(target) ? position(target, 'player') : null).filter(Boolean);
      const nearestTo = key => {
        const [col, row] = String(key).split(',').map(Number);
        return targets.length ? Math.min(...targets.map(t => hexGridDistance(col, row, t.col, t.row))) : Infinity;
      };
      const occupied = key => {
        const hex = map.grid[key];
        if (!hex) return true;
        const mates = (hex.enemySquadIds || []).some(i => alive((map.enemySquads || [])[i]));
        const foes = (hex.squadIds || []).some(i => alive(tacticalEnginePlayerSquads()[i]));
        return mates || foes;
      };
      const current = nearestTo(pos.key);
      // Если машина уже в ближнем бою (≤2 гекса), десант выходит на её гекс:
      //    сдвигать пехоту ради сдвига незачем. Смещение нужно только когда
      //    БТР встал вдали от цели и сам десант должен приблизиться.
      const nearEnough = current <= 2;
      if (!nearEnough) getHexNeighbors(pos.key).forEach(key => {
        if (!map.grid[key] || occupied(key)) return;
        if (nearestTo(key) < nearestTo(landingKey)) landingKey = key;
      });
      if (landingKey !== pos.key && nearestTo(landingKey) >= current) landingKey = pos.key;
      // БТР мог встать за два гекса от боя и упереться в занятые соседи.
      //    Тогда остаётся любой свободный сосед в сторону цели: выйти на гекс машины
      //    бесполезно — пехота теряет фазу на шаг обратно.
      if (!nearEnough && landingKey === pos.key && targets.length) {
        const near = getHexNeighbors(pos.key).filter(key => map.grid[key] && !occupied(key))
          .sort((a, b) => nearestTo(a) - nearestTo(b));
        if (near.length && nearestTo(near[0]) < current) landingKey = near[0];
      }
    }
    const landing = map.grid[landingKey] || cell;
    const context = { side: 'enemy', ai: true, squad: carrier, index: carrierIndex };
    if (typeof spendTacticalSideAP !== 'function' || !spendTacticalSideAP(carrier, cost, 'utility', context)) return false;
    const indices = typeof tacticalBtrPassengerIndices === 'function' ? tacticalBtrPassengerIndices(carrier) : [passengerIndex];
    indices.forEach(index => {
      const squad=map.enemySquads[index]; if (!squad) return;
      Object.values(map.grid).forEach(hex=>{ if (Array.isArray(hex.enemySquadIds)) hex.enemySquadIds=hex.enemySquadIds.filter(i=>i!==index); });
      if (!Array.isArray(landing.enemySquadIds)) landing.enemySquadIds=[];
      if (!landing.enemySquadIds.includes(index)) landing.enemySquadIds.push(index);
      const [landingCol, landingRow] = String(landingKey).split(',').map(Number);
      squad.hexPos=[landingCol,landingRow]; squad.hidden=false; delete squad.embarkedInBtr;
      // ⚡ v13.301 (п.2): высаженный десант в этот ход действует с 2 ОД, как у игрока.
      try {
        const curAp = (squad.tacticalAP === undefined || squad.tacticalAP === null)
          ? (typeof getMaxAP === 'function' ? getMaxAP(squad) : 4) : Number(squad.tacticalAP);
        squad.tacticalAP = Math.min(Number.isFinite(curAp) ? curAp : 4, 4);
      } catch (e) {}
      // ⚡ v13.257 (итерация 13): фаза высадки — это фаза входа в бой, а не бегства:
      //    только что вышедший отряд делает шаг к цели, даже если стоит под огнём.
      squad.tacticalAIJustLandedPhase = tacticalRunningPhase ? tacticalRunningPhase() : 0;
      log(`🚌 Тактический ИИ высадил десант «${squad.name}» из ${carrier.name} у противника.`);
    });
    carrier.embarkedSquadIndex = null;
    delete carrier.embarkedSquadName; delete carrier.embarkedSquadOwner; delete carrier.embarkedAdditionalPassengers;
    return true;
  }
  function canEnterMeleeHex(key) {
    const grid = appData && tacticalEngineMap() && tacticalEngineGrid();
    const cell = grid && grid[key];
    if (!cell) return false;
    const occupants = (cell.squadIds || []).map(i => tacticalEnginePlayerSquads()[i]).filter(alive);
    return occupants.length === 1 && targetVisible(occupants[0]) && !occupants[0].armor && !occupants[0].isVehicle;
  }
  // ⚡ v13.231: гусеничная машина ИИ утюжит окоп с видимой пехотой игрока
  //    (−20 духа), когда та уже надломлена (дух ≤ 50%) — утюжка её добивает, — и
  //    рядом нет противотанковых средств. Свежую пехоту с гранатами не утюжит:
  //    связка гранат в упор уничтожает лёгкий танк.
  function overrunBonus(squad, key) {
    if (!squad || !squad.armor || typeof armorMobilityClass !== 'function' || armorMobilityClass(squad) !== 'tracked') return 0;
    const grid = appData && tacticalEngineMap() && tacticalEngineGrid();
    const cell = grid && grid[key];
    if (!cell || cell.type !== 'trenches' || !canEnterMeleeHex(key)) return 0;
    const occupant = (cell.squadIds || []).map(i => tacticalEnginePlayerSquads()[i]).find(alive);
    const scale = occupant && typeof tacticalMoraleScale === 'function' ? Number(tacticalMoraleScale(occupant)) || 0 : 0;
    const morale = occupant ? Number(occupant.currentMorale) : NaN;
    if (!(scale > 0) || !Number.isFinite(morale) || morale / scale > 0.5) return 0;
    const [col, row] = key.split(',').map(Number);
    const antiTankNear = tacticalEnginePlayerSquads().some(s => {
      if (!alive(s) || !targetVisible(s)) return false;
      const pos = position(s, 'player');
      if (!pos || hexGridDistance(col, row, pos.col, pos.row) > 1) return false;
      return weaponCrewEntries(s, ['at_gun', 'tank_gun']).length > 0 || Number(s.panzerblindeCharges) > 0 || Number(s.thermiteCharges) > 0;
    });
    return antiTankNear ? 0 : 3;
  }
  // ⚡ v13.231: дистанция техники ИИ до видимой пехоты игрока с ближними ПТ-средствами
  //    (связка гранат и кумулятивная граната — 1 гекс, бутылка КС — 2 гекса).
  //    Прогоны ИИ против ИИ (tools/ai_duel.cjs): танк, подъехавший к пехоте вплотную,
  //    в 4 из 5 боёв погибал от связки гранат, не нанеся заметных потерь.
  function closeAssaultDistance(squad, col, row) {
    if (!squad || !(squad.armor || squad.isVehicle)) return 99;
    // БТР с десантом обязан довезти пехоту до рубежа (высадка в 2 гексах от цели).
    if (typeof tacticalBtrPassengerIndices === 'function' && tacticalBtrPassengerIndices(squad).length) return 99;
    let nearest = 99;
    tacticalEnginePlayerSquads().forEach(s => {
      if (!alive(s) || !targetVisible(s) || s.armor || s.isVehicle) return;
      if (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(s)) return;
      const closeAT = Number(s.grenades) > 0 || Number(s.atRifleGrenades) > 0 || Number(s.panzerblindeCharges) > 0 ||
        Number(s.thermiteCharges) > 0 || /молотов|бутыл|КС/i.test(JSON.stringify(s.appliedCards || []));
      if (!closeAT) return;
      const pos = position(s, 'player');
      if (pos) nearest = Math.min(nearest, hexGridDistance(col, row, pos.col, pos.row));
    });
    return nearest;
  }
  // ⚡ v13.267 (доктрина бронетехники ИИ): что из ЗАМЕЧЕННОГО противника чем
  //    угрожает. atGuns — ПТО/пушки (at_gun, tank_gun); armor — бронетехника;
  //    closeAT — пехота с гранатами/кумулятивными/бутылками (дистанция броска);
  //    infantry — пехота без ПТ-средств. Считаются только видимые цели: броня
  //    без пехоты слепа и должна сначала засечь противника наведением.
  function aiVisibleEnemyThreat(shooter) {
    const out = { atGuns: false, armor: false, closeAT: false, infantry: false, any: false, atGunDist: Infinity };
    const map = appData && appData.map;
    const grid = map && map.grid;
    const ownIdx = shooter && map && Array.isArray(map.enemySquads) ? map.enemySquads.indexOf(shooter) : -1;
    const ownHex = ownIdx >= 0 && typeof getBattleSquadHex === 'function'
      ? getBattleSquadHex(grid, ownIdx, true) : null;
    tacticalEnginePlayerSquads().forEach(t => {
      if (!alive(t) || !targetVisible(t)) return;
      out.any = true;
      if (weaponCrewEntries(t, ['at_gun', 'tank_gun']).length) {
        out.atGuns = true;
        // ⚡ v13.267: дистанция до ближайшего ПТО — нужна для решения «штурмовать
        //    или обстреливать»: вблизи орудие быстрее и надёжнее раздавить.
        if (ownHex && typeof getBattleSquadHex === 'function' && map && Array.isArray(map.squads)) {
          const tIdx = map.squads.indexOf(t);
          const tHex = tIdx >= 0 ? getBattleSquadHex(grid, tIdx, false) : null;
          if (tHex && typeof hexGridDistance === 'function') {
            out.atGunDist = Math.min(out.atGunDist, hexGridDistance(ownHex.col, ownHex.row, tHex.col, tHex.row));
          }
        }
      }
      if (t.armor || t.isVehicle) { out.armor = true; return; }
      out.infantry = true;
      const close = Number(t.grenades) > 0 || Number(t.atRifleGrenades) > 0 ||
        Number(t.panzerblindeCharges) > 0 || Number(t.thermiteCharges) > 0 ||
        /молотов|бутыл|КС/i.test(JSON.stringify(t.appliedCards || [])) ||
        (t.squads || []).some(s => s && (Number(s.grenades) > 0 || Number(s.atRifleGrenades) > 0));
      if (close) out.closeAT = true;
    });
    return out;
  }
  // ⚡ v13.267: хватает ли пробития моего орудия на этой дистанции, чтобы
  //    пробить лоб/башню цели (таблица penetration, мм).
  function aiArmorPenetrationEnough(shooter, target, dist) {
    if (!shooter || !target) return false;
    const guns = weaponCrewEntries(shooter, ['at_gun', 'tank_gun']);
    if (!guns.length) return false;
    if (typeof tacticalPenetrationAtDistance !== 'function') return false;
    const armorData = target.armor || ((target.squads || []).find(s => s && s.armor) || {}).armor;
    const armorValue = Number(armorData && (armorData.front || armorData.turret)) || 0;
    if (!(armorValue > 0)) return true; // данных о броне нет — считаем пробиваемым
    const d = Math.max(0, Math.min(30, Math.round(Number(dist) || 0)));
    return guns.some(x => {
      const pen = Number(tacticalPenetrationAtDistance(x.weapon, d)) || 0;
      return pen >= armorValue;
    });
  }
  function weaponCrewEntries(squad, types) {
    const lib = (typeof getFactionCrewWeapons === 'function') ? getFactionCrewWeapons(squad.faction) || [] : [];
    return (squad.crewInstances || []).map((ci, index) => ({ ci, index, weapon: ci && lib.find(w => w && w.name === ci.weaponName) }))
      .filter(x => x.ci && x.ci.active !== false && x.ci.deployed !== false && x.ci.status !== 'destroyed' &&
        x.ci.status !== 'blinded' && x.weapon && types.includes(x.weapon.type) &&
        (x.ci.fighterIndices || []).some(i => squad.fighters[i] && squad.fighters[i].hp > 0 && !squad.fighters[i].isAway));
  }
  function squadRole(squad) {
    if (!squad) return 'rifle';
    if (/развед/i.test(`${squad.name || ''} ${squad.opUnitName || ''}`)) return 'recon';
    if (tacticalIsEngineer(squad)) return 'sapper';
    if (typeof tacticalIsHeadquartersSquad === 'function' && tacticalIsHeadquartersSquad(squad)) return 'headquarters';
    if (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(squad)) return 'fortification';
    if (squad.embarkedSquadIndex != null && /БТР|BTR/i.test(String(squad.name || ''))) return 'transport';
    if (squad.armor || squad.isVehicle) return 'vehicle';
    const name = String(squad.name || '');
    if (/снайпер/i.test(name) || (typeof mapActionHasSniper === 'function' && mapActionHasSniper(squad))) return 'sniper';
    const weapons = weaponCrewEntries(squad, ['mg', 'mortar', 'at_gun', 'tank_gun']);
    if (weapons.some(x => x.weapon.type === 'mortar')) return 'mortar';
    if (weapons.some(x => x.weapon.type === 'at_gun' || x.weapon.type === 'tank_gun') || /пто|противотанк|орудийн|артиллер/i.test(name)) return 'antiArmor';
    if (weapons.some(x => x.weapon.type === 'mg') || /пулем[её]т|отделение поддержки/i.test(name)) return 'machineGun';
    return 'rifle';
  }
  function battleIsAttacker() { return tacticalEngineIsAttacker(); }
  function camouflageCost() {
    return typeof TACTICAL_CAMOUFLAGE_AP !== 'undefined' ? Number(TACTICAL_CAMOUFLAGE_AP) || 2 : 2;
  }
  function stealthPreparationAvailable(squad) {
    const map = appData && tacticalEngineMap();
    const pos = position(squad, 'enemy');
    const role = squadRole(squad);
    const round = typeof tacticalRoundNumber === 'function' ? Number(tacticalRoundNumber())
      : (typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1);
    if (!battleIsAttacker() || !['rifle', 'sniper'].includes(role) || !map || !pos || round !== 1 ||
        squad.camouflaged || squad.movedThisTurn || squad.firedThisTurn ||
        (squad.actionsThisTurn && (Number(squad.actionsThisTurn.shots) > 0 || squad.actionsThisTurn.attacks))) return false;
    const terrain = String((map.grid[pos.key] || {}).type || '').toLowerCase();
    if (!['forest', 'shelled_forest', 'rocks', 'bushes', 'rock', 'bush'].includes(terrain)) return false;
    const visibleTargets = tacticalEnginePlayerSquads().some(target => targetVisible(target));
    // ⚡ v13.241: маскировка — 1 ОД, как у игрока; после движения/стрельбы в фазе — нельзя.
    return !visibleTargets && getTacticalSideAP(squad, 'enemy') >= camouflageCost();
  }
  function prepareStealthManeuver(squad, index) {
    if (!stealthPreparationAvailable(squad) || !tacticalActionAllowed(squad, 'utility', true,
        { side: 'enemy', ai: true, squad, index })) return false;
    const pos = position(squad, 'enemy');
    if (!pos || !spendTacticalSideAP(squad, camouflageCost(), 'utility', { side: 'enemy', ai: true, squad, index })) return false;
    squad.camouflaged = true;
    squad.hidden = false;
    squad.detected = false;
    squad.camouflagedAt = { turn: Number(currentTurn) || 1, hex: pos.key };
    log(`🎭 «${squad.name}» занял скрытую позицию для манёвра и не раскрывает себя до появления цели.`);
    return true;
  }
  // ⚡ v13.257: разведочный заход доступен, пока в бою нет ни одной
  //    обнаруженной цели игрока и у отряда есть ОД на манёвр. Отход после
  //    раскрытия — обычный шаг назад в укрытие, а не телепорт.
  function aiReconProbeAvailable(squad) {
    if (!squad || squad.tacticalAIProbeDoneTurn === (Number(currentTurn) || 1)) return false;
    const visible = tacticalEnginePlayerSquads().some(target => targetVisible(target));
    if (visible) return false;
    return getTacticalSideAP(squad, 'enemy') >= AI_PROBE_MIN_AP;
  }
  // ⚡ v13.257 (итерация 10): почему стоит идти прочёсывать последнее
  //    известное место: целей не видно, а контакт недавно был — или
  //    отряд уже идёт туда (не метается между фазами). Сила контакта и его возраст
  //    влияют: свежий и крупный — важнее.
  function tacticalSweepCandidate(squad) {
    if (!squad || squad.tacticalAISweepDonePhase === tacticalAIPhaseClock()) return null;
    const registry = tacticalContactRegistryRef();
    if (!registry) return null;
    // Есть что стрелять прямо сейчас — прочёсывать нечего.
    if (tacticalEnginePlayerSquads().some(targetVisible)) return null;
    if (getTacticalSideAP(squad, 'enemy') < 1) return null;
    const records = tacticalRememberedContacts();
    if (!records.length) return null;
    const own = position(squad, 'enemy');
    if (!own) return null;
    const current = (typeof tacticalEnemyAI !== 'undefined' && tacticalEnemyAI && activePhasePlan
      && activePhasePlan.sweepGoals) ? activePhasePlan.sweepGoals.get(squad) : null;
    const currentRecord = current ? records.find(record => record.key === current) : null;
    if (currentRecord) return currentRecord;
    // Ближайший по маршруту из свежих контактов.
    return records
      .map(record => ({ record, d: hexGridDistance(own.col, own.row, record.col, record.row) }))
      .sort((a, b) => (a.d - a.record.strength * 0.3) - (b.d - b.record.strength * 0.3))[0].record;
  }
  function squadStrength(squad) {
    const fighters = (squad && squad.fighters || []).filter(f => f && Number(f.hp) > 0);
    const original = Math.max(fighters.length, Number(squad && squad.tacticalOriginalRosterSize) || 0);
    return original ? fighters.length / original : 1;
  }
  function squadMoraleRatio(squad) {
    const max = Math.max(1, Number(squad && (squad.tacticalMoraleMax || squad.baseMorale)) || 100);
    const value = squad && squad.currentMorale !== undefined && squad.currentMorale !== null
      ? Number(squad.currentMorale) : max;
    return Math.max(0, Number.isFinite(value) ? value : max) / max;
  }
  // ⚡ v13.257 (п.1): соотношение сил в 6 гексах — по БОЕВОЙ СИЛЕ отряда, а не
  //    по числу живых бойцов. Раньше танк и ПТО «весили» как стрелковое
  //    отделение: 3 отделения без техники объявляли себя сильнее 2 отделений с
  //    танком и лезли в лоб, а танк с пехотой уходил в 'delay' против 5 отделений.
  //    Считаем как в оперативном расчёте (operationalAIUnitStrength): боец = его
  //    HP; бронированная единица дополнительно ×1.5 и +8 «за броню» — экипаж
  //    защищён, а чтобы его выбить, нужны ПТО/связки, которых не у всякого
  //    отделения достаточно; орудие/миномёт — половина расчёта сверху (оружие
  //    ценно, но расчёт уязвим), штаб — 3.
  //    Дух и БК учитываются коэффициентом к силе отряда, а не отдельными
  //    слагаемыми: подавленное и снарядное отделение слабее, пусть и полное.
  function aiUnitCombatPower(unit) {
    if (!unit || !alive(unit)) return 0;
    const fighters = (unit.fighters || []).filter(f => f && Number(f.hp) > 0);
    let power = fighters.length;
    fighters.forEach(f => { const hp = Number(f.hp); if (Number.isFinite(hp)) power += Math.max(0, hp - 1); });
    const armored = !!(unit.armor || unit.isVehicle);
    if (armored) power = power * 1.5 + 8;
    const role = squadRole(unit);
    if (!armored && ['antiArmor', 'mortar'].includes(role)) power += fighters.length * 0.5;
    if (role === 'headquarters') power += 3;
    // Дух: ниже 50 % — отряд «почти не боец» (тот же порог, что у подавления).
    const morale = squadMoraleRatio(unit);
    if (morale < 1) power *= 0.6 + 0.4 * Math.max(0, morale);
    // БК: пустое отделение ещё держит гекс, но не выигрывает перестрелку.
    const smallArms = Number(unit.ammoSmall);
    if (Number.isFinite(smallArms)) power *= smallArms > 10 ? 1 : (smallArms > 0 ? 0.9 : 0.7);
    return power;
  }
  // ⚡ v13.257 (п.1): соотношение сил ИИ и игрока в 6 гексах вокруг отряда.
  function aiLocalBalance(squad) {
    const own = position(squad, 'enemy');
    if (!own) return { ours: 0, theirs: 0, oursUnits: 0, theirsUnits: 0 };
    const inRadius = (other, side) => {
      const pos = position(other, side);
      return !!pos && hexGridDistance(own.col, own.row, pos.col, pos.row) <= 6;
    };
    const oursUnits = (tacticalEngineEnemySquads())
      .filter(other => other && inRadius(other, 'enemy'));
    // Обнаруженное иначе не цель: невидимую силу в баланс не заносим — это
    // оценка того, что ИИ РЕАЛЬНО видит, а не подглядывание за игроком.
    const theirsUnits = tacticalEnginePlayerSquads().filter(other => targetVisible(other) && inRadius(other, 'player'));
    const ours = oursUnits.reduce((sum, other) => sum + aiUnitCombatPower(other), 0);
    const theirs = theirsUnits.reduce((sum, other) => sum + aiUnitCombatPower(other), 0);
    return { ours, theirs, oursUnits: oursUnits.length, theirsUnits: theirsUnits.length };
  }
  // ⚡ v13.257 (п.4): решение, уже принятое общим планом фазы для этого отряда.
  function plannedDoctrineFor(squad) {
    if (!squad || !activePhasePlan || !(activePhasePlan.doctrines instanceof Map)) return null;
    const index = liveSquads('enemy').indexOf(squad);
    if (index < 0) return null;
    const planned = activePhasePlan.doctrines.get(index);
    return planned || null;
  }
  function chooseDoctrine(squad) {
    if (!squad) return 'hold';
    const planned = plannedDoctrineFor(squad);
    if (planned) return planned;
    const key = tacticalDoctrineCacheKey();
    const cached = activeDoctrine && activeDoctrine.squad === squad && activeDoctrine.key === key
      ? activeDoctrine : null;
    if (cached) return cached.doctrine;
    const doctrine = chooseDoctrineNow(squad);
    // ⚡ v13.257 (п.4): запоминаем только для отрядов, чей ход сейчас идёт:
    //    план смешивает индексы сторон, поэтому на списках из buildPhasePlan
    //    кэш не включается (см. beginDoctrineTurn).
    if (doctrineTurnSquad && doctrineTurnSquad === squad) {
      activeDoctrine = { squad, key, doctrine };
    }
    return doctrine;
  }
  let doctrineTurnSquad = null;
  function beginDoctrineTurn(squad) {
    doctrineTurnSquad = squad || null;
    if (activeDoctrine && activeDoctrine.squad !== doctrineTurnSquad) activeDoctrine = null;
  }
  // ⚡ v13.257 (итерация 9): ОПЕРАТИВНАЯ ДОКТРИНА В ТАКТИКЕ.
  //    Оперативный уровень выбирает осторожное или решительное
  //    наступление и кладёт режим в варианты входа боя (operationalAIBattleEntry).
  //    Досих пор тактика этот режим не читала: обе доктрины играли одинаково.
  function tacticalBattleMode() {
    let battle = null;
    try { battle = typeof getTacticalBattleRecord === 'function' ? getTacticalBattleRecord() : null; } catch (e) { battle = null; }
    const mode = String((battle && battle.battleMode) ||
      (battle && battle.placement && battle.placement.battleMode) || 'normal');
    return mode === 'cautious' || mode === 'decisive' ? mode : 'normal';
  }
  // ⚡ v13.257 (п.7): СРАВНЕНИЕ ДОКТРИН ПО СЧЁТУ.
  //    До сих пор доктрина выбиралась цепочкой «первое совпавшее условие»:
  //    порядок веток и был скрытой иерархией ценностей. Отсюда баги вида
  //    «пулемётчик ушёл в общий отход» и «проба перехватила прочёсывание»: стоило
  //    поставить новую ветку не там — и поведение менялось молча.
  //    Теперь у каждого варианта есть цена по четырём осям (продвижение, живучесть,
  //    огонь, удержание гекса) и набор поправок по обстановке. Выбирается
  //    наибольшая сумма, а не первая совпавшая ветка. При равенстве выигрывает
  //    тот, кто раньше в списке: порядок задан явно и не зависит от порядка
  //    проверок в функции.
  const TACTICAL_DOCTRINE_PROFILE = {
    // ось 0..1: advance — идёт к цели; survive — бережёт отряд;
    //            fire — реализует огонь;         hold — удерживает гекс
    assault: { advance: 1.0, survive: 0.15, fire: 0.35, hold: 0.0 },
    encircle: { advance: 0.9, survive: 0.25, fire: 0.45, hold: 0.05 },
    probe: { advance: 1.05, survive: 0.5, fire: 0.2, hold: 0.0 },
    sweep: { advance: 1.1, survive: 0.4, fire: 0.25, hold: 0.0 },
    counterattack: { advance: 0.55, survive: 0.35, fire: 0.8, hold: 0.15 },
    harass: { advance: 0.2, survive: 0.5, fire: 0.6, hold: 0.2 },
    support: { advance: 0.0, survive: 0.65, fire: 0.9, hold: 0.7 },
    hold: { advance: 0.0, survive: 0.6, fire: 0.45, hold: 0.85 },
    delay: { advance: 0.3, survive: 0.95, fire: 0.35, hold: 0.2 },
    fallback: { advance: 0.05, survive: 1.0, fire: 0.1, hold: 0.0 }
  };
  // Ролевые поправки: пулемётчик держит огнём, а не уходит; расчёты
  // поддержки работают из глубины. Отрицательная поправка — запрет по сути.
  const TACTICAL_DOCTRINE_ROLE_BONUS = {
    machineGun: { harass: 0.45, support: 0.55, assault: -0.5, fallback: -0.5, delay: -0.2 },
    mortar: { support: 0.5, assault: -0.6, encircle: -0.6 },
    antiArmor: { support: 0.5, assault: -0.5, encircle: -0.5 },
    sniper: { support: 0.45, assault: -0.6, encircle: -0.6 },
    headquarters: { support: 0.6, assault: -1.0, encircle: -1.0 },
    fortification: { support: 0.6, assault: -1.0, encircle: -1.0, fallback: -0.8 },
    rifle: { counterattack: 0.2, assault: 0.1 },
    recon: { probe: 0.2, sweep: 0.35 },
    vehicle: { assault: 0.15, encircle: 0.15 },
    sapper: { assault: 0.35 }
  };
  // Веса осей: оборона дорожит гексом и живучестью, наступление —
  // продвижением. Режим оперативной доктрины сдвигает эти веса,
  // а не переключает ветки вручную (итерация 9).
  function tacticalDoctrineWeights() {
    const attacking = battleIsAttacker();
    const mode = typeof tacticalBattleMode === 'function' ? tacticalBattleMode() : 'normal';
    const w = attacking
      ? { advance: 1.2, survive: 0.8, fire: 1.0, hold: 0.15 }
      : { advance: 0.45, survive: 1.2, fire: 1.0, hold: 1.0 };
    if (mode === 'decisive') { w.advance *= 1.35; w.survive *= 0.8; }
    if (mode === 'cautious') { w.survive *= 1.35; w.advance *= 0.75; }
    return w;
  }
  function tacticalDoctrineScore(squad, doctrine, ctx) {
    const profile = TACTICAL_DOCTRINE_PROFILE[doctrine];
    if (!profile) return null;
    const weights = tacticalDoctrineWeights();
    let score = profile.advance * weights.advance + profile.survive * weights.survive +
      profile.fire * weights.fire + profile.hold * weights.hold;
    const role = ctx && ctx.role || squadRole(squad);
    const bonus = TACTICAL_DOCTRINE_ROLE_BONUS[role] || {};
    score += Number(bonus[doctrine]) || 0;
    const strength = ctx && Number.isFinite(ctx.strength) ? ctx.strength : squadStrength(squad);
    const morale = ctx && Number.isFinite(ctx.morale) ? ctx.morale : squadMoraleRatio(squad);
    const threatened = !!(ctx && ctx.threatened);
    const outnumbered = !!(ctx && ctx.outnumbered);
    const superiority = !!(ctx && ctx.superiority);
    const dry = !!(ctx && ctx.dry);
    // Обстановка меняет цену варианта, но не отменяет его: даже слабый
    // отряд может выбрать атаку, если она остаётся лучшим шансом.
    if (threatened) {
      if (doctrine === 'harass') score *= 1.2;
      else if (doctrine === 'counterattack') score *= 1.25;
      else if (doctrine === 'fallback') score *= 1.1;
      else if (doctrine === 'hold') score *= 0.75;
      else if (doctrine === 'assault' || doctrine === 'encircle') score *= 0.75;
      else if (doctrine === 'support') score *= 0.9;
    } else {
      if (doctrine === 'fallback') score *= 0.6;
      if (doctrine === 'delay') score *= 0.85;
      if (doctrine === 'assault') score *= 1.1;
      if (doctrine === 'encircle') score *= 1.05;
    }
    if (outnumbered) {
      // Превосходство противника не делает стойку привлекательной: в таком
      // бою отряд либо сдерживает с отходом (delay), либо выходит (fallback).
      // ⚡ v13.258 (тактика п.10): атака в меньшинстве задерживается вдвое
      //    жёстче — «суицидальный» штурм проигрывает сдерживанию по счёту.
      if (doctrine === 'delay') score *= 1.6;
      else if (doctrine === 'fallback') score *= 1.3;
      else if (doctrine === 'hold') score *= 0.7;
      else if (doctrine === 'assault' || doctrine === 'encircle') score *= 0.5;
      else if (doctrine === 'counterattack') score *= 0.8;
      else if (doctrine === 'sweep' || doctrine === 'probe') score *= 0.7;
    }
    if (superiority) {
      if (doctrine === 'assault' || doctrine === 'encircle') score *= 1.3;
      else if (doctrine === 'counterattack') score *= 1.2;
      else if (doctrine === 'delay') score *= 0.7;
      else if (doctrine === 'fallback') score *= 0.85;
    }
    if (strength < 0.55) {
      if (doctrine === 'fallback') score *= 1.3;
      else if (doctrine === 'delay') score *= 1.1;
      else if (doctrine === 'counterattack') score *= 0.6;
      else if (doctrine === 'assault' || doctrine === 'encircle') score *= 0.65;
      else if (doctrine === 'hold') score *= 0.9;
    } else if (strength > 0.8) {
      if (doctrine === 'hold') score *= 1.1;
      if (doctrine === 'assault' || doctrine === 'encircle') score *= 1.1;
      if (doctrine === 'fallback') score *= 0.85;
    }
    if (morale < 0.45) {
      // Сломленный отряд не удерживает гекс и не идёт в ближний бой: дух важнее
      // геометрии. Иначе stronghold-стойка перевешивала бы всё.
      if (doctrine === 'fallback') score *= 1.5;
      // ⚡ v13.258 (тактика п.10): сломленный не «сдерживается с отходом» —
      //    при духе ниже 45 % отряд ВЫХОДИТ из боя (fallback), а не тянет delay.
      else if (doctrine === 'delay') score *= 0.7;
      else if (doctrine === 'hold') score *= 0.65;
      else if (doctrine === 'counterattack') score *= 0.7;
      else if (doctrine === 'assault' || doctrine === 'encircle') score *= 0.8;
    }
    if (dry) {
      // Нечем стрелять — огневые доктрины теряют смысл, но не становятся невозможными.
      if (doctrine === 'harass' || doctrine === 'support') score *= 0.6;
      if (doctrine === 'assault' || doctrine === 'encircle') score *= 0.85;
      // ⚡ v13.264 (п.4 R2): танк без БП («сухой») отступает — fallback
      //    становится лучшим вариантом, а не одним из равных.
      if (role === 'vehicle' && doctrine === 'fallback') score *= 1.6;
    }
    return Math.round(score * 1000) / 1000;
  }
  // Возвращает все варианты с ценами — это журнал решения, по нему же
  // строятся тесты: видно, ПОЧЕМУ выбрана доктрина, а не только что.
  function tacticalDoctrineOptions(squad, ctx) {
    const role = ctx.role;
    const candidates = [];
    const add = id => { if (!candidates.includes(id)) candidates.push(id); };
    if (battleIsAttacker()) {
      add('assault');
      if (ctx.attackersNear) add('encircle');
      // ⚡ v13.257 (п.7): контратака — доктрина ОБОРОНЫ (вернуть гекс), а не наступления.
      //    Наступающий под огнём сближается (атака/обход), иначе он замирает
      //    в двух гексах и никогда не доходит до штыкового боя.
      if (ctx.dry) { add('hold'); // ⚡ v13.264 (п.4 R2): танк без БП отступает, а не держится.
        if (role === 'vehicle') add('fallback'); }
      if (ctx.sweep) add('sweep');
      // Проба ведёт только тот, кто способен на разведку; для остальных
      // это не варианты, иначе стрелки без контакта шли бы в штурм слепо.
      if (ctx.probe && ['recon', 'sniper'].includes(role)) add('probe');
      if (['headquarters', 'fortification', 'mortar', 'antiArmor', 'sniper', 'machineGun'].includes(role)) add('support');
      // ⚡ v13.258 (тактика п.10): АТАКУЮЩИЙ В МЕНЬШИНСТВЕ не идёт лобом.
      //    Раньше у атакующего в вариантах не было НИ ОДНОГО отходного
      //    статуса — только штурм/обход/поддержка, и «превосходство противника»
      //    лишь снижало цену штурма. Теперь при подавляющем превосходстве
      //    игрока в сравнение входят delay (сдерживание с отходом — уйти с
      //    подхода и ждать подкреплений) и fallback (выход из-под удара).
      //    Обе доктрины главнее планового «assault» при движении (см.
      //    movementPlan: fallback/breakthrough/delay перекрывают назначение).
      if (ctx.outnumbered && !ctx.pinned) { add('delay'); add('fallback'); }
    } else {
      add('hold');
      // ⚡ v13.264 (п.4 R2): сухой танк (нет БП) в обороне тоже уходит.
      if (ctx.dry && role === 'vehicle') add('fallback');
      if (ctx.threatened) { add('fallback'); add('harass'); }
      if (ctx.threatened && role === 'rifle') add('counterattack');
      if (ctx.outnumbered && !ctx.pinned) add('delay');
      if (ctx.sweep) add('sweep');
      // В обороне штаб, ДОТ и расчёты удерживают гекс (hold), а не «поддерживают»:
      // support — роль наступающего замысла (второй эшелон за штурмовыми).
    }
    return candidates.map(id => ({ id, score: tacticalDoctrineScore(squad, id, ctx) || 0 }));
  }
  // Выбор по максимуму счёта. Сортировка стабильная: при равенстве
  // остаётся тот, кто раньше в списке вариантов.
  function tacticalPickDoctrine(squad, ctx) {
    const options = tacticalDoctrineOptions(squad, ctx);
    if (!options.length) return { doctrine: battleIsAttacker() ? 'assault' : 'hold', options };
    let best = options[0];
    for (let i = 1; i < options.length; i++) if (options[i].score > best.score) best = options[i];
    return { doctrine: best.id, options };
  }
  function chooseDoctrineNow(squad) {
    const role = squadRole(squad);
    const enemy = tacticalEnginePlayerSquads().filter(alive).map(target => ({ target, pos: position(target, 'player') }))
      .filter(x => x.pos);
    const own = position(squad, 'enemy');
    const nearest = own && enemy.length ? Math.min(...enemy.map(x => hexGridDistance(own.col, own.row, x.pos.col, x.pos.row))) : Infinity;
    const threatened = nearest <= 2;
    // A badly mauled forward unit may break contact and leave by the safest map edge.
    // This is a survival choice, not a free battle victory.
    const moraleAllowsWithdrawal = squadMoraleRatio(squad) >= 0.3 && squadMoraleRatio(squad) <= 0.4;
    const pinnedByStubbornness = typeof tacticalStubbornAtStartingHex === 'function' && tacticalStubbornAtStartingHex(squad);
    // ⚡ v13.257: окружённый не прячется. Кольцо/блокада снимается только
    //    боем или выходом к краю карты: сидим — теряем по 5 духа за фазу.
    if (squad.tacticalEncircled && !pinnedByStubbornness && role !== 'headquarters' && role !== 'fortification') {
      if (squadStrength(squad) < 0.6 || squadMoraleRatio(squad) < 0.5) return 'breakthrough';
      return 'assault';
    }
    // ⚡ v13.257: превосходство противника. Оборонительный бой без шансов —
    //    не «сидеть и прятаться», а сдерживать (harass) и отходить (delay).
    const balance = aiLocalBalance(squad);
    // ⚡ v13.257 (п.1): порог считается в единицах боевой силы. «Не менее двух
    //    отделений» — это 2 единицы по старой шкале, теперь примерно 2 авто-
    //    матчика-силы: один танк (9 единиц) на гексе больше не «копейка» и сам
    //    по себе включает осторожный режим, а два отделения пехоты — нет.
    // ⚡ v13.258 (тактика п.10): порог снижен 1.6 → 1.4 — «игрок превосходит по
    //    количеству» (3 отделения против 2) уже считается превосходством:
    //    атакующий в меньшинстве уходит с подхода, а не идёт лобом.
    const outnumbered = balance.theirs >= Math.max(2, balance.ours * 1.4);
    // ⚡ v13.257: после разведки боем отряд отходит в укрытие, а не остаётся
    //    стоять на вскрытом гексе под огнём.
    if (squad.tacticalAIProbeRevealed && !pinnedByStubbornness && role !== 'headquarters' &&
        role !== 'fortification' && threatened) {
      squad.tacticalAIProbeRevealed = false;
      return 'fallback';
    }
    if (battleIsAttacker() && !pinnedByStubbornness && role !== 'headquarters' && role !== 'fortification' &&
        (squadStrength(squad) <= 0.25 || moraleAllowsWithdrawal) && threatened) return 'breakthrough';
    if (role === 'sapper' && tacticalEnginePlayerSquads().some(t => targetVisible(t) && tacticalFortifiedTarget(t))) return 'assault';
    if (role === 'transport') return 'assault';
    // ⚡ v13.257 (п.7): ВЫБОР ДОКТРИНЫ ПО СЧЁТУ, А НЕ ПЕРВЫМ СОВПАВШИМ УСЛОВИЕМ.
    //    Что было: цепочка if-ов, где порядок веток и был скрытой
    //    иерархией, а режим оперативной доктрины переключал ветки вручную.
    //    Что стало: обстановка считается ОДИН раз (сила, дух, угроза,
    //    превосходство, наличие боеприпасов), а варианты сравниваются
    //    по счёту. Жёсткие охранники выше (окружение, выход из боя, разведка с отходом)
    //    остаются охранниками: это выживание, а не замысел.
    const attackersNear = (tacticalEngineEnemySquads()).filter(other => other !== squad && alive(other))
      .some(other => { const pos = position(other, 'enemy'); return pos && enemy.some(x => hexGridDistance(pos.col, pos.row, x.pos.col, x.pos.row) <= 2); });
    const visibleTargets = tacticalEnginePlayerSquads().some(targetVisible);
    const round = typeof tacticalRoundNumber === 'function' ? Number(tacticalRoundNumber())
      : (typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1);
    // Маскировка — короткая пауза перед манёвром (до 2-го раунда), а не
    // бессрочное ожидание (⚡ v13.227). Подготовка манёвра — не выбор стойки,
    // поэтому остаётся перед счётом.
    if (squad.camouflaged && !visibleTargets && round <= 2) return 'stealth';
    if (stealthPreparationAvailable(squad)) return 'stealth';
    // Наличие боеприпасов: нечем стрелять — огневые доктрины теряют смысл.
    let dry = false;
    try { dry = typeof actionOptions === 'function' && actionOptions(squad).length === 0; } catch (e) { dry = false; }
    // ⚡ v13.264 (п.4 R2): танк без БП — отступать. ЖЁСТКОЕ правило, как
    //    окружение или вскрытая разведка боем: сухая машина не «держится» и
    //    не «штурмует» — она уходит из боя (fallback → выход к краю карты).
    //    Транспорт (роль transport) выше по коду — довозит десант, не уходит.
    if (role === 'vehicle' && dry && !pinnedByStubbornness &&
        !/БТР|BTR|Llanero/i.test(String(squad.name || '')) &&
        !(typeof tacticalBtrPassengerIndices === 'function' && (tacticalBtrPassengerIndices(squad) || []).length)) return 'fallback';
    const ours = Number(balance && balance.ours) || 0;
    const theirs = Number(balance && balance.theirs) || 0;
    const ctx = {
      role, threatened, outnumbered, dry, attackersNear,
      pinned: pinnedByStubbornness,
      strength: squadStrength(squad),
      morale: squadMoraleRatio(squad),
      superiority: theirs > 0 && ours >= theirs * 1.25
    };
    // Разведка боем и прочёсывание добавляются как ВАРІАНТЫ, а не как ранние
    // выходы: иначе они перехватывали бы штурм там, где он выгоднее.
    if (!threatened && ['recon', 'rifle', 'vehicle'].includes(role) && tacticalSweepCandidate(squad)) ctx.sweep = true;
    if (battleIsAttacker() && !threatened && ['recon', 'sniper'].includes(role) && aiReconProbeAvailable(squad)) ctx.probe = true;
    // ⚡ v13.257 (итерация 9, сохранено): режим оперативной доктрины —
    //    приказ на бой, а не один из вариантов выбора: он определяет смелость всех
    //    решений сразу (см. tacticalDoctrineWeights). Две жёсткие ветки остаются: решительное
    //    наступление без угрозы идёт вперёд, осторожное под угрозой — отходит.
    // ⚡ v13.257 (итерация 13): десант выполняет задачу, а не отступает.
    //    Машина довезла пехоту к рубежу — её работа с этого момента начинается, а не
    //    заканчивается: отход по осторожному режиму отправлял высадившиеся отряды
    //    обратно, встречным курсом к машинам. Поэтому, как и до перехода на счёт,
    //    транспорт не подчиняется режиму оперативной доктрины.
    // Только что высаженный отряд в эту фазу выполняет задачу высадки (cautious не уводит его в тыл).
    const justLanded = Number(squad.tacticalAIJustLandedPhase) === tacticalRunningPhase();
    const battleMode = role === 'transport' || justLanded ? 'normal'
      : (typeof tacticalBattleMode === 'function' ? tacticalBattleMode() : 'normal');
    if (battleMode !== 'normal' && battleIsAttacker() && ['rifle', 'sapper', 'vehicle', 'recon'].includes(role)) {
      if (battleMode === 'decisive' && !threatened) return 'assault';
      if (battleMode === 'cautious' && threatened) return 'fallback';
    }
    const picked = tacticalPickDoctrine(squad, ctx);
    // ⚡ v13.257 (итерация 13): в фазу высадки отряд ещё не «поддержка» на своих
    //    позициях, а пехота, вышедшая из машин: он входит в бой, а не занимает
    //    тыловой гекс в трёх шагах позади штурмующих.
    //    Если до цели ещё дальше двух гексов — задача одна для всех ролей: сблизиться.
    //    Ролевые стойки (support для штаба и расчётов) начинают действовать с рубежа, а не с места высадки.
    if (justLanded && battleIsAttacker() && Number.isFinite(nearest) && nearest > 2) return 'assault';
    // Журнал решения: почему выбрана эта доктрина и с каким отрывом.
    // Храним на отряде для диагностики и тестов: разница между вариантами
    // показывает, насколько решение было близким.
    squad.tacticalDoctrineDebug = { chosen: picked.doctrine, options: picked.options.map(o => ({ id: o.id, score: o.score })) };
    return picked.doctrine;
  }
  function actionOptions(squad) {
    const out = [];
    if (!squad.armor && Number(squad.panzerblindeCharges)>0) out.push({id:'panzerblinde',reserve:Number(squad.panzerblindeCharges)});
    if (Number(squad.thermiteCharges)>0) out.push({id:'thermite', reserve:Number(squad.thermiteCharges)});
    if (squad.effects && squad.effects.flamethrower && squad.effects.flamethrower.charges>0) out.push({id:'flamethrower',reserve:squad.effects.flamethrower.charges});
    const dot = typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(squad);
    if (dot) {
      weaponCrewEntries(squad, ['mg']).forEach(x => {
        // ⚡ v13.229: амбразура стреляет без ОД — 2 очереди за фазу.
        const used = typeof getWeaponShotCount === 'function' ? getWeaponShotCount(squad, x.ci.uniqueKey) : 0;
        const max = typeof getWeaponMaxShots === 'function' ? getWeaponMaxShots(x.weapon) : 2;
        if (Number(squad.ammoSmall) > 0 && used < max) out.push({ id: 'dotmg', extra: x.index, reserve: Number(squad.ammoSmall) });
      });
    } else {
      if (!squad.armor && Number(squad.grenades) > 0) {
        out.push({ id: 'grenades', reserve: Number(squad.grenades) });
        out.push({ id: 'satchel', reserve: Number(squad.grenades) });
      }
      // ⚡ v13.227: бутылки КС (карта «Коктейль Молотова») — против техники до 2 гексов.
      // ⚡ v13.272: бутылки — отдельный запас; в рантайм-фикстурах поля нет —
      //    инициализируем лениво (vm-контексты теста не видят хеллер из index.html).
      if (!squad.armor && squad.effects && squad.effects.molotov) {
        if (squad.molotovBottles === undefined || squad.molotovBottles === null) {
          squad.molotovBottles = Math.max(0, (squad.fighters || []).filter(f => f && Number(f.hp) > 0).length);
        }
        if (Number(squad.molotovBottles) > 0) out.push({ id: 'molotovThrow', reserve: Number(squad.molotovBottles) });
      }
      if (!squad.armor && Number(squad.atRifleGrenades) > 0) out.push({ id: 'atGrenade', reserve: Number(squad.atRifleGrenades) });
      if (!squad.armor) out.push({ id: 'melee', reserve: 0 });
      if (squad.armor && Number(squad.ammoSmall)>0 && tacticalBtrCanFire(squad)) {
        weaponCrewEntries(squad,['mg']).forEach(x=>{
          // ⚡ v13.229: свой стрелок у каждого пулемёта, общая башня орудия и спаренного.
          if (typeof tacticalCrewStationReady === 'function') {
            if (tacticalCrewStationReady(squad, x.ci, x.weapon).ok) out.push({id:'smallArms',extra:{vehicleWeaponKey:x.ci.uniqueKey},reserve:Number(squad.ammoSmall)});
            return;
          }
          const used=typeof getWeaponShotCount==='function'?getWeaponShotCount(squad,x.ci.uniqueKey):0;
          const max=typeof getWeaponMaxShots==='function'?getWeaponMaxShots(x.weapon):1;
          if (used<max) out.push({id:'smallArms',extra:{vehicleWeaponKey:x.ci.uniqueKey},reserve:Number(squad.ammoSmall)});
        });
      }
      if (!squad.armor && Number(squad.ammoSmall) > 0) {
        out.push({ id: 'smallArms', reserve: Number(squad.ammoSmall) });
        out.push({ id: 'suppressiveFire', reserve: Number(squad.ammoSmall) });
      }
      if (weaponCrewEntries(squad, ['at_gun', 'mortar', 'tank_gun']).length && Number(squad.ammoOrdnance) > 0) {
        out.push({ id: 'ordnance', reserve: Number(squad.ammoOrdnance) });
      }
      if (weaponCrewEntries(squad, ['at_gun', 'tank_gun']).length && Number(squad.ammoOrdnance) > 0) {
        out.push({ id: 'vehicle', reserve: Number(squad.ammoOrdnance) });
      }
      if (weaponCrewEntries(squad, ['mortar']).some(x => x.weapon.isMolotov) && Number(squad.ammoOrdnance) > 0) {
        out.push({ id: 'molotovCrew', reserve: Number(squad.ammoOrdnance) });
      }
      if (weaponCrewEntries(squad, ['mortar']).some(x => x.weapon.isAmpulomet) && Number(squad.ammoOrdnance) > 0) {
        out.push({ id: 'ampulomet', reserve: Number(squad.ammoOrdnance) });
      }
      const hasSniper = typeof mapActionHasSniper === 'function' ? mapActionHasSniper(squad) : false;
      if (hasSniper && Number(squad.ammoSmall) > 0) out.push({ id: 'sniper', reserve: Number(squad.ammoSmall) });
    }
    return out;
  }
  function gunTargetMotionBonus(target) {
    const motion = typeof tacticalArmorTargetMotion === 'function' ? tacticalArmorTargetMotion(target) : null;
    if (!motion) return 0;
    const immobilized = !!(target.isImmobilized || (typeof armorDriverDown === 'function' && armorDriverDown(target)));
    if (motion.id === 'stationary') return immobilized ? 2 : 1.5;
    return motion.id === 'maneuvering' ? -1.5 : 0;
  }
  // Пригодность осколочного выстрела по цели без брони. Танк, САУ и миномёт бьют
  // осколочными охотно (2,5 — чуть выше пулемёта); расчёт ПТО и ДОТ берегут орудие
  // для техники и по обычной пехоте стреляют из винтовок (1,5), но по расчётам — да.
  // ⚡ v13.257 (тактика п.3): ДОТ с целой дверью нельзя расстрелять:
  //    бетон держит, а расчёт не теряет бойцов. Его вскрывают связкой гранат
  //    (амбразура/дверь) или термитным зарядом, поэтому пехота с гранатами
  //    идёт на сближение, а в оценке цели подрыв стоит выше всего.
  function aiDotNeedsSabotage(target) {
    if (typeof tacticalIsDotSquad !== 'function' || !tacticalIsDotSquad(target)) return false;
    if (target.dotDoorDestroyed) return false;
    const parts = typeof thermiteDotParts === 'function' ? thermiteDotParts(target) : [];
    return !parts.length || parts.some(part => !part.disabled);
  }
  function aiSquadCanSabotageDot(squad) {
    if (!squad || squad.armor) return false;
    const need = typeof DOT_SABOTAGE_GRENADES !== 'undefined' ? DOT_SABOTAGE_GRENADES : 10;
    return Number(squad.thermiteCharges) > 0 || Number(squad.grenades) >= need ||
      Number(squad.ammoOrdnance) > 0 && weaponCrewEntries(squad, ['at_gun', 'tank_gun']).length > 0;
  }
  function aiDotSabotageBonus(shooter, target, actionId) {
    if (!aiDotNeedsSabotage(target)) return 0;
    if (actionId === 'thermite') return 12;
    if (actionId === 'satchel') return 8;
    // САУ единственная из орудий может вывести амбразуру.
    if (actionId === 'ordnance' && typeof mapOrdnanceCanStrikeDot === 'function' && mapOrdnanceCanStrikeDot(shooter)) return 3;
    return 0;
  }
  function heTargetBonus(shooter, target) {
    if (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(target)) return 2;
    const shooterGuns = weaponCrewEntries(shooter, ['at_gun', 'tank_gun', 'mortar']);
    const base = shooter.armor || shooter.isVehicle || (shooterGuns.length && shooterGuns.every(x => x.weapon.type === 'mortar')) ? 2.5 : 1.5;
    const crew = weaponCrewEntries(target, ['at_gun', 'mg', 'mortar']);
    const gun = crew.some(x => x.weapon.type === 'at_gun');
    const support = crew.some(x => x.weapon.type === 'mg' || x.weapon.type === 'mortar');
    return base + (gun ? 2 : support ? 1 : 0);
  }
  function openTopTargetBonus(target, actionId) {
    if (!['molotovThrow', 'molotovCrew', 'ampulomet', 'satchel', 'flamethrower'].includes(actionId)) return 0;
    if (!(target && (target.armor || target.isVehicle)) || typeof armorIsOpenTop !== 'function' || !armorIsOpenTop(target)) return 0;
    const inside = typeof armorOpenTopOccupants === 'function' ? armorOpenTopOccupants(target).length : 1;
    // огнемёт по технике вне назначения (−2) — открытой рубке он как раз опасен
    return (actionId === 'flamethrower' ? 4 : 2) + Math.min(3, inside) * 0.5;
  }
  function targetPriority(shooter, target, dist, actionId) {
    const initial = Math.max(1, (target.fighters || []).length);
    const remaining = (target.fighters || []).filter(f => f && Number(f.hp) > 0).length;
    const attrition = 1 - remaining / initial;
    const vehicle = !!(target.armor || target.isVehicle);
    const antiArmor = ['vehicle', 'ordnance', 'satchel', 'atGrenade', 'molotovCrew', 'molotovThrow', 'ampulomet', 'panzerblinde'].includes(actionId);
    const headquarters = typeof tacticalIsHeadquartersSquad === 'function' && tacticalIsHeadquartersSquad(target);
    const threatened = typeof tacticalSquadsDistance === 'function'
      ? (tacticalSquadsDistance(target, shooter) ?? 99) : 99;
    // Concentrate fire on dangerous, already damaged and nearby enemies while
    // assigning anti-armour weapons to vehicles.
    const sapperBonus = squadRole(shooter) === 'sapper' && tacticalFortifiedTarget(target) ? 15 : 0;
    // ⚡ v13.227: пехота рядом с техникой предпочитает связку/бутылку/кумулятивную гранату.
    const closeAntiArmor = vehicle && ['satchel', 'molotovThrow', 'atGrenade'].includes(actionId)
      ? (actionId === 'satchel' ? 4 : 3) : 0;
    const specialBonus = (actionId === 'panzerblinde' ? 25 : actionId === 'thermite' ? 20 : actionId === 'flamethrower' ? 10 : 0) + closeAntiArmor;
    // ⚡ v13.231: орудия бьют сначала по стоящей технике (4+), маневрирующую (5+ и −2)
    //    оставляют напоследок; обездвиженная машина — лёгкая цель.
    const motionBonus = vehicle && ['vehicle', 'ordnance'].includes(actionId) ? gunTargetMotionBonus(target) : 0;
    // ⚡ v13.232: осколочные по пехоте и расчётам. Раньше «Орудия» по пехоте шли
    //    как противотанковое действие не по назначению (0 вместо +2), и танк ИИ
    //    всегда предпочитал спаренный пулемёт, а пушка (общая башня) молчала.
    //    Осколочный по расчёту ПТО ещё и может вывести орудие из строя.
    const heBonus = actionId === 'ordnance' && !vehicle ? heTargetBonus(shooter, target) : null;
    // Бронебойный выстрел по технике (+1) остаётся главной задачей орудия.
    const roleFit = heBonus !== null ? heBonus : (vehicle === antiArmor ? (vehicle && actionId === 'vehicle' ? 3 : 2) : (vehicle ? -2 : 0));
    // ⚡ v13.234: открытая рубка (БТР Llanero, САУ Brugge) — бутылки, бутылкомёт,
    //    ампуломёт, связка и огнемёт ранят экипаж и десант: такие машины — цель первой очереди.
    const openTopBonus = openTopTargetBonus(target, actionId);
    // ⚡ v13.257 (тактика п.3): подрыв ДОТа — главная задача пехоты с гранатами.
    const dotBonus = aiDotSabotageBonus(shooter, target, actionId);
    return 5 + sapperBonus + specialBonus + motionBonus + openTopBonus + dotBonus + Math.min(remaining, 10) * 0.25 + attrition * 2 +
      (headquarters ? 1.5 : 0) + roleFit -
      dist * 0.18 - threatened * 0.04 - Math.max(0, Number(actionId === 'smallArms' || actionId === 'sniper' ? shooter.ammoSmall : shooter.ammoOrdnance) < 4 ? 1 : 0);
  }
  function actionCanReachTarget(shooter, target, action, dist) {
    if (action.extra?.vehicleWeaponKey) {
      const crew=(shooter.crewInstances || []).find(c=>c.uniqueKey===action.extra.vehicleWeaponKey);
      const weapon=crew && (getFactionCrewWeapons(shooter.faction) || []).find(w=>w.name===crew.weaponName);
      const pos=position(target,'player');
      if (!crew || !weapon || !pos || !tacticalVehicleWeaponCanTarget(shooter,weapon.name,weapon.type,pos.key,crew)) return false;
    }
    if (['panzerblinde','thermite','flamethrower'].includes(action.id)) return dist <= 1;
    // ⚡ v13.228: «по технике» тоже требует готового орудия (лимит выстрелов, дальность).
    //    Раньше у машины ИИ это действие считалось доступным всегда: после выстрела
    //    пушки ИИ выбирал его снова, получал отказ и прекращал ход — танк не стрелял
    //    и не ехал дальше.
    if (action.id === 'ordnance' || action.id === 'vehicle') {
      const types = action.id === 'vehicle' ? ['at_gun', 'tank_gun'] : ['at_gun', 'mortar', 'tank_gun'];
      const usable = weaponCrewEntries(shooter, types).filter(x => {
        if (x.weapon.type === 'mortar' && (target.armor || target.isVehicle)) return false;
        const maxRange = typeof getTacticalCrewWeaponRange === 'function'
          ? getTacticalCrewWeaponRange(x.weapon, shooter) : Number(x.weapon.effectiveRange || 99);
        // ⚡ v13.258 (тактика п.6): у Bohler дальность не ограничена, но таблица
        //    пробития кончается на 30 гексах — ИИ не бьёт дальше бесполезно.
        const reachCap = Number.isFinite(maxRange) ? maxRange : 30;
        const used = typeof getWeaponShotCount === 'function' ? getWeaponShotCount(shooter, x.ci.uniqueKey) : 0;
        const shots = typeof tacticalWeaponMaxAttacks === 'function' ? tacticalWeaponMaxAttacks(shooter, x.weapon) : (typeof getWeaponMaxShots === 'function' ? getWeaponMaxShots(x.weapon) : 1);
        const shared = shooter.armor && typeof tacticalTurretShareBlock === 'function' && tacticalTurretShareBlock(shooter, x.ci, x.weapon);
        return dist <= reachCap && used < shots && !shared;
      });
      return usable.length > 0;
    }
    if (action.id === 'dotmg') return dist <= 8;
    if (action.id === 'molotovCrew' || action.id === 'ampulomet') {
      const flag = action.id === 'molotovCrew' ? 'isMolotov' : 'isAmpulomet';
      return weaponCrewEntries(shooter, ['mortar'])
        .some(x => x.weapon[flag] && dist <= Number(x.weapon.effectiveRange || 3));
    }
    if (action.id === 'grenades' || action.id === 'satchel') return dist <= 1;
    if (action.id === 'atGrenade') return dist <= 2;
    if (action.id === 'molotovThrow') return dist <= 2 && !!(target.armor || target.isVehicle);
    if (action.id === 'melee') return dist === 0;
    if (action.id === 'sniper') {
      const weapons = typeof getFactionWeapons === 'function' ? getFactionWeapons(shooter.faction) || [] : [];
      return weapons.some(w => w && w.sniper && dist <= Number(w.effectiveRange || 99));
    }
    return dist <= 8;
  }
  function localDoctrineForHarass(squad) {
    // ⚡ v13.257 (п.4): раньше здесь было два вызова chooseDoctrine подряд —
    //    на отряде, который уже израсходовал ОД и БК, они могли разойтись.
    try { const doctrine = chooseDoctrine(squad); return doctrine === 'harass' || doctrine === 'delay'; } catch (e) { return false; }
  }
  function shotKey(action) { return `${action.id}|${JSON.stringify(action.extra ?? null)}`; }
  function selectShot(squad, shooterIndex, exclude) {
    // ⚡ v13.257 (итерация 18, тактика п.6): ОРУДИЕ СТРЕЛЯЕТ, А НЕ ПОДАВЛЯЕТ.
    //    У расчёта ПТО/орудия/миномёта с боекомплектом выстрел из орудия был всегда
    //    не лучше заградительного огня из винтовок: по оценке цели подавление выигрывало
    //    (10,6 против 9,6 у танка), и орудие молчало весь бой. Теперь при наличии
    //    снарядов и живого расчёта оставляем только огонь из орудия, а винтовки/подавление —
    //    когда ствол уже отстрелялся в этой фазе или снарядов нет.
    const mainGuns = weaponCrewEntries(squad, ['at_gun', 'mortar', 'tank_gun']);
    const gunReady = mainGuns.some(x => {
      const used = typeof getWeaponShotCount === 'function' ? getWeaponShotCount(squad, x.ci.uniqueKey) : 0;
      const max = typeof tacticalWeaponMaxAttacks === 'function' ? tacticalWeaponMaxAttacks(squad, x.weapon) : (typeof getWeaponMaxShots === 'function' ? getWeaponMaxShots(x.weapon) : 1);
      const shared = !!squad.armor && typeof tacticalTurretShareBlock === 'function' && tacticalTurretShareBlock(squad, x.ci, x.weapon);
      return used < max && !shared && Number(squad.ammoOrdnance) > 0;
    });
    const gunOnly = gunReady && !(squad.armor || squad.isVehicle);
    // ⚡ v13.257 (тактика п.5): пока идёт перебор действий этого отряда, наборы
    //    законных целей кешируются — иначе каждое действие заново перебирало
    //    всю карту и всех противников (40 отрядов — 7.7 тыс. проверок за фазу).
    const beginShooterCache = (typeof mapActionBeginShooterCache === 'function')
      ? mapActionBeginShooterCache : null;
    const options = actionOptions(squad).filter(action => {
      if (exclude && exclude.has(shotKey(action))) return false;
      if (gunOnly && ['suppressiveFire', 'smallArms'].includes(action.id)) return false;
      return true;
    });
    const candidates = [];
    // ⚡ v13.257 (тактика п.5): кеш набора целей действует только на время обхода.
    const restoreShooterCache = beginShooterCache ? beginShooterCache(shooterIndex, 'enemy') : null;
    try {
    options.forEach(action => {
      let available = [];
      try { available = mapActionAvailableTargetsForSide(shooterIndex, action.id, action.extra, 'enemy'); } catch (e) {}
      available.forEach(item => {
        if (!targetVisible(item.squad)) return;
        const distance = Number(item.evaluation && item.evaluation.dist);
        if (!Number.isFinite(distance) || !actionCanReachTarget(squad, item.squad, action, distance)) return;
        if (action.id === 'suppressiveFire' && item.squad.suppressed) return;
        const assignment = activePhasePlan && activePhasePlan.assignments[shooterIndex];
        const sharedFocus = assignment && Number.isInteger(assignment.targetIndex)
          ? assignment.targetIndex : (activePhasePlan && activePhasePlan.focusTargetIndex);
        const focusBonus = Number.isInteger(sharedFocus) && item.idx === sharedFocus ? 1.25 : 0;
        // ⚡ v13.257: сдерживание — приоритет заградительному огню: подавленный
        //    противник теряет темп, а не только бойцов.
        const harassBonus = action.id === 'suppressiveFire' && localDoctrineForHarass(squad) ? 2.4 : 0;
        // ⚡ v13.257: добивание. Подавленный, обескровленный или окружённый
        //    противник в одном гексе не «перестреливается» издалека — его
        //    добивают гранатой и штыком: ближний бой решает быстрее.
        const finisherBonus = ['grenades', 'melee', 'satchel'].includes(action.id) &&
          (item.squad.suppressed || item.squad.tacticalEncircled || squadStrength(item.squad) <= 0.4) ? 2.2 : 0;
        // ⚡ v13.317 (тактический ИИ п.6): по окопавшемуся/ДОТу на дистанции
        //    броска гранаты и связка ценнее винтовок — они для этого и нужны.
        const fortifiedBonus = ['grenades', 'satchel'].includes(action.id) &&
          typeof tacticalFortifiedTarget === 'function' && tacticalFortifiedTarget(item.squad) ? 2.6 : 0;
        const finisher = finisherBonus;
        // ⚡ v13.257 (тактика п.6): основной ствол с боекомплектом — приоритет,
        //    чтобы расчёт ПТО не берег снаряды до конца боя.
        const gunBonus = gunReady && ['ordnance', 'vehicle'].includes(action.id) ? 1.6 : 0;
        const score = targetPriority(squad, item.squad, distance, action.id) +
          (action.id === 'smallArms' ? 0.35 : 0) + focusBonus + harassBonus + finisher + gunBonus + fortifiedBonus;
        let extra = action.extra;
        // ⚡ v13.238: по ДОТу связка фиксирована (10 гранат, 60 %) — часть выберет satchelCharge.
        if (action.id === 'satchel' && typeof mapActionEnemyIsDot === 'function' && mapActionEnemyIsDot(item.squad)) {
          extra = null;
        } else if (action.id === 'satchel') {
          // ⚡ v13.303 (п.2): связка ИИ — нужное для пробития самой крепкой брони + 1 граната.
          const armor = item.squad.armor || {};
          const estimate = Math.max(Number(armor.front) || 20, Number(armor.side) || 15, Number(armor.rear) || 15, Number(armor.turret) || 20);
          extra = Math.min(Number(squad.grenades) || 1, Math.max(1, Math.ceil((estimate + 1) / 7) + 1));
        }
        candidates.push({ ...action, extra, key: shotKey(action), target: item.squad, targetIndex: item.idx, distance, score });
      });
    });
    } finally {
      if (restoreShooterCache) restoreShooterCache();
    }
    candidates.sort((a, b) => b.score - a.score);
    // Отладка/тесты: последние рассмотренные варианты с оценками.
    selectShot.lastCandidates = candidates.slice(0, 8)
      .map(c => ({ id: c.id, score: Math.round(c.score * 100) / 100, target: c.targetIndex, distance: c.distance }));
    return candidates[0] || null;
  }
  function phasePlanApproachCells(target, radius, side) {
    const map = appData && tacticalEngineMap();
    const targetPos = position(target, side);
    if (!map || !map.grid || !targetPos || typeof getHexNeighbors !== 'function') return [];
    const seen = new Set([targetPos.key]);
    let frontier = [targetPos.key];
    for (let step = 0; step < radius; step++) {
      const nextFrontier = [];
      frontier.forEach(key => getHexNeighbors(key).forEach(next => {
        if (map.grid[next] && !seen.has(next)) { seen.add(next); nextFrontier.push(next); }
      }));
      frontier = nextFrontier;
    }
    const enemy = (map.enemySquads || []).map(s => ({ squad: s, pos: position(s, 'enemy') })).filter(x => alive(x.squad) && x.pos);
    const players = tacticalEnginePlayerSquads().map(s => ({ squad: s, pos: position(s, 'player') })).filter(x => alive(x.squad) && x.pos);
    return Array.from(seen).filter(key => key !== targetPos.key).filter(key => {
      const [col, row] = key.split(',').map(Number);
      return hexGridDistance(col, row, targetPos.col, targetPos.row) === radius;
    }).map(key => {
      const cell = map.grid[key] || {};
      const occupiedByEnemy = (cell.enemySquadIds || []).some(i => alive((map.enemySquads || [])[i]));
      const occupiedByPlayer = (cell.squadIds || []).some(i => alive(tacticalEnginePlayerSquads()[i]));
      const [col, row] = key.split(',').map(Number);
      const defenders = players.filter(x => x.squad !== target && hexGridDistance(col, row, x.pos.col, x.pos.row) <= 2).length;
      const allies = enemy.filter(x => hexGridDistance(col, row, x.pos.col, x.pos.row) <= 1).length;
      const cover = typeof getTacticalCoverMod === 'function' ? getTacticalCoverMod(cell.type) : 0;
      const height = Math.min(2, Number(cell.level) || 0);
      return { key, col, row, blocked: occupiedByEnemy || occupiedByPlayer,
        terrainScore: cover * 0.55 + height * 0.2 - defenders * 0.72 - allies * 0.3 };
    }).filter(x => !x.blocked);
  }
  function buildPhasePlan(squads) {
    const rawUnits = (squads || tacticalEngineEnemySquads()).map((squad, index) => ({ squad, index, pos: position(squad, 'enemy'), role: squadRole(squad) }));
    // ⚡ v13.257 (итерация 13): десант в машинах — тоже участники фазы.
    //    Гекса у них нет (едут в БТР), и раньше они выпадали из
    //    плана: высадившись, отряд не знал задачи и брал стойку по общему счёту
    //    — в осторожном режиме это значило отход сразу после высадки.
    //    Задача у них та же, что у машины-носителя (или перешибка пехоты).
    const raw = squads || tacticalEngineEnemySquads();
    const riderGoal = (squad) => {
      if (!squad || squad.hexPos || typeof tacticalBtrPassengerIndices !== 'function') return null;
      const host = raw.find(carrier => carrier && carrier.hexPos &&
        tacticalBtrPassengerIndices(carrier).includes(raw.indexOf(squad)));
      const hostPos = host ? position(host, 'enemy') : null;
      return hostPos ? { pos: hostPos, role: 'rifle' } : null;
    };
    const units = rawUnits.map(unit => {
      if (unit.pos) return unit;
      const goal = riderGoal(unit.squad);
      return goal ? { ...unit, pos: goal.pos, role: goal.role, rider: true } : unit;
    })
      .filter(x => alive(x.squad) && x.pos && !x.squad.retreatToHQ);
    const targets = tacticalEnginePlayerSquads().map((squad, index) => ({ squad, index, pos: position(squad, 'player') }))
      .filter(x => targetVisible(x.squad) && x.pos);
    const attacking = battleIsAttacker();
    const assignments = {};
    const supportRoles = new Set(['headquarters', 'fortification', 'machineGun', 'mortar', 'antiArmor', 'sniper', 'vehicle']);
    let focus = null;
    if (attacking && targets.length) {
      const representative = units.find(x => !supportRoles.has(x.role))?.squad || units[0]?.squad || {};
      focus = targets.map(item => {
        const distance = units.length ? Math.min(...units.map(x => hexGridDistance(x.pos.col, x.pos.row, item.pos.col, item.pos.row))) : 99;
        const score = targetPriority(representative, item.squad, distance, 'smallArms') +
          (item.squad.armor || item.squad.isVehicle ? 0.35 : 0) + (item.squad.suppressed ? 0.25 : 0);
        return { ...item, score };
      }).sort((a, b) => b.score - a.score)[0];
      const mobile = units.filter(x => !supportRoles.has(x.role) && x.role !== 'fortification')
        .sort((a, b) => hexGridDistance(a.pos.col, a.pos.row, focus.pos.col, focus.pos.row) - hexGridDistance(b.pos.col, b.pos.row, focus.pos.col, focus.pos.row));
      // ⚡ v13.257 (тактика п.1): АТАКА НЕ ОДНОЙ ТОЛПОЙ.
      //    Раньше все подвижные отряды получали одну и ту же главную цель, а
      //    «занятый» гекс подхода стоил всего −2.5 к оценке — укрытие и близость
      //    перевешивали, и весь батальон шёл в один-два гекса с одной стороны.
      //    Теперь: (1) гекс подхода не назначается дважды — соседние гексы
      //    своей оси берут по очереди, а не все разом; (2) половина отрядов
      //    нацелена на ВТОРУЮ цель из списка (если рядом есть ещё отряд игрока),
      //    чтобы бой шёл на нескольких направлениях; (3) при недостатке гексов
      //    подхода расширяется радиус, а не уплотняется толпа.
      const usedGoals = new Set();
      const usedTargets = new Map();
      const targetPool = targets
        .map(item => ({ ...item, score: targetPriority(representative, item.squad,
          Math.min(...units.map(x => hexGridDistance(x.pos.col, x.pos.row, item.pos.col, item.pos.row))), 'smallArms') }))
        .sort((a, b) => b.score - a.score);
      // Цели берём только те, до которых вся группа может дойти без «прыжка»
      // через полкарты: сначала главная, затем соседние с ней (та же схватка).
      const secondary = targetPool.filter(item => item.index !== focus.index &&
        hexGridDistance(item.pos.col, item.pos.row, focus.pos.col, focus.pos.row) <= 4);
      mobile.forEach((unit, index) => {
        const unitDistance = hexGridDistance(unit.pos.col, unit.pos.row, focus.pos.col, focus.pos.row);
        // Первая половина бьёт по главной цели впрямую, вторая обходит (второй эшелон —
        // шире). Если рядом есть второй отряд игрока и он ещё не «перегружен»,
        // часть обходящих берёт его: бой идёт на двух направлениях.
        const flankGroup = mobile.length > 1 && index >= Math.ceil(mobile.length / 2);
        let target = focus;
        if (flankGroup && secondary.length) {
          const candidate = secondary.find(item => (usedTargets.get(item.index) || 0) <
            Math.ceil(mobile.length / 2) - 1);
          if (candidate) target = candidate;
        }
        const doctrine = flankGroup ? 'encircle' : 'assault';
        usedTargets.set(target.index, (usedTargets.get(target.index) || 0) + 1);
        const radius = flankGroup && unitDistance > 2 ? 2 : 1;
        const approach = (r) => {
          const cells = phasePlanApproachCells(target.squad, r, 'player');
          return cells.length ? cells : (r > 1 ? approach(r - 1) : []);
        };
        let candidates = approach(radius);
        let free = candidates.filter(candidate => !usedGoals.has(candidate.key));
        if (!free.length && radius < 3) {
          const wider = approach(3).filter(candidate => !usedGoals.has(candidate.key));
          if (wider.length) free = wider;
        }
        const pool = free.length ? free : candidates;
        const ranked = pool.map(candidate => {
          const distance = hexGridDistance(unit.pos.col, unit.pos.row, candidate.col, candidate.row);
          const laneSeparation = usedGoals.size
            ? Math.min(...Array.from(usedGoals, key => hexGridDistance(candidate.col, candidate.row, ...key.split(',').map(Number)))) : 0;
          const score = flankGroup
            ? candidate.terrainScore * 1.1 - distance * 0.25 + laneSeparation * 0.45
            : candidate.terrainScore * 0.35 - distance + laneSeparation * 0.25;
          return { ...candidate, score };
        }).sort((a, b) => b.score - a.score);
        const goal = ranked[0] || null;
        if (goal) usedGoals.add(goal.key);
        assignments[unit.index] = { doctrine, targetIndex: target.index, goalKey: goal && goal.key || null,
          assaultAxis: flankGroup ? 'flank' : 'frontal' };
      });
      units.filter(x => supportRoles.has(x.role)).forEach(unit => {
        // ⚡ v13.257 (итерация 13): только что высаженный расчёт или штаб
        //    ещё не на рубеже: для него эта фаза — выдвижение к бою, а не поддержка
        //    с места высадки. Иначе расчёт остаётся в трёх гексах позади.
        assignments[unit.index] = { doctrine: unit.rider ? 'assault' : 'support', targetIndex: focus.index, goalKey: null };
      });
    } else {
      // Defenders hold their sectors. A local danger response may still override
      // this assignment later (fallback or a bounded counterattack).
      // ⚡ v13.227: атакующий без обнаруженных целей не «держит» стартовую полосу,
      //    а продвигается к объекту атаки (стрелки — впереди, поддержка — следом).
      units.forEach(unit => {
        const doctrine = attacking ? (supportRoles.has(unit.role) ? 'support' : 'assault') : 'hold';
        assignments[unit.index] = { doctrine, targetIndex: null, goalKey: null };
      });
      if (!attacking && targets.length) {
        const mobile = units.filter(x => !supportRoles.has(x.role));
        const allocations = new Map();
        mobile.forEach(unit => {
          const target = targets.map(item => {
            const distance = hexGridDistance(unit.pos.col, unit.pos.row, item.pos.col, item.pos.row);
            return { ...item, distance, score: targetPriority(unit.squad, item.squad, distance, 'smallArms') - (allocations.get(item.index) || 0) * 1.4 };
          }).sort((a, b) => b.score - a.score)[0];
          if (!target) return;
          allocations.set(target.index, (allocations.get(target.index) || 0) + 1);
          const goal = target.distance <= 4
            ? phasePlanApproachCells(target.squad, 2, 'player').sort((a, b) => {
              const da = hexGridDistance(unit.pos.col, unit.pos.row, a.col, a.row) - a.terrainScore * 0.25;
              const db = hexGridDistance(unit.pos.col, unit.pos.row, b.col, b.row) - b.terrainScore * 0.25;
              return da - db;
            })[0] : null;
          assignments[unit.index] = { doctrine: goal && target.distance <= 3 ? 'counterattack' : 'hold',
            targetIndex: target.index, goalKey: goal && goal.key || null };
        });
      }
      // ⚡ v13.257: ПРОТИВНИК НЕ ДАЁТ СПРЯТАТЬСЯ. Если отряды игрока не
      //    обнаружены (затаились, не ведут огня), три из четырёх зон отхода
      //    перекрываются: скрытая сторона попадает в блокаду и теряет дух
      //    (−10 сразу, −5 за фазу) — то же правило, что у игрока.
      if (!attacking && !targets.length && units.length >= 2) {
        // Зоны определяем локально: тактика не должна зависеть от порядка
        // загрузки index.html и от глобальных помощников.
        const zones = [{ id: 'north' }, { id: 'east' }, { id: 'south' }, { id: 'west' }];
        const mapSize = Number(tacticalEngineMap() && tacticalEngineMap().mapSize) || 20;
        const edgeLimit = Math.max(1, mapSize - 1);
        const siegeZoneOf = (key) => {
          const [col, row] = String(key).split(',').map(Number);
          if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
          if (!(col === 0 || row === 0 || col >= edgeLimit || row >= edgeLimit)) return null;
          if (row <= edgeLimit * 0.34) return 'north';
          if (row >= edgeLimit * 0.66) return 'south';
          if (col <= edgeLimit * 0.34) return 'west';
          if (col >= edgeLimit * 0.66) return 'east';
          const vertical = Math.abs(row) >= Math.abs(col);
          return vertical ? (row < edgeLimit / 2 ? 'north' : 'south') : (col < edgeLimit / 2 ? 'west' : 'east');
        };
        const zoneKeys = {};
        Object.keys((tacticalEngineMap() && tacticalEngineGrid()) || {}).forEach(key => {
          const zone = siegeZoneOf(key);
          if (!zone) return;
          (zoneKeys[zone] = zoneKeys[zone] || []).push(key);
        });
        const mobileToSiege = units.filter(x => !supportRoles.has(x.role) && x.role !== 'fortification')
          .sort((a, b) => hexGridDistance(a.pos.col, a.pos.row, 0, 0) - hexGridDistance(b.pos.col, b.pos.row, 0, 0));
        const targetZones = zones
          .map(zone => ({ zone: zone.id, keys: zoneKeys[zone.id] || [] }))
          .filter(entry => entry.keys.length)
          // Берём зоны, где уже стоит хотя бы один наш взвод (его выход) или
          // которые ещё никем не заняты. Уже перекрытая зона не в счёт.
          .filter(entry => !(entry.keys.every(key => {
            const cell = (tacticalEngineGrid()[key] || {});
            return (cell.enemySquadIds || []).some(i => alive(tacticalEngineEnemySquads()[i]));
          })));
        if (targetZones.length && tacticalEngineMap().tacticalSiegeNoticeTurn !== currentTurn) {
          tacticalEngineMap().tacticalSiegeNoticeTurn = currentTurn;
          try { log('🚧 Противник перекрывает зоны отхода: игрок затаился — его выходы занимают.'); } catch (e) {}
        }
        mobileToSiege.forEach((unit, position) => {
          const entry = targetZones[position % Math.max(1, targetZones.length)];
          if (!entry) return;
          const goal = entry.keys
            .map(key => {
              const [col, row] = key.split(',').map(Number);
              const cell = tacticalEngineGrid()[key] || {};
              const cover = typeof getTacticalCoverMod === 'function' ? getTacticalCoverMod(cell.type) : 0;
              const blocked = (cell.squadIds || []).some(i => alive(tacticalEnginePlayerSquads()[i])) ||
                (cell.enemySquadIds || []).some(i => alive(tacticalEngineEnemySquads()[i]));
              return { key, col, row, score: (blocked ? -20 : 0) + cover * 0.4 - hexGridDistance(unit.pos.col, unit.pos.row, col, row) * 0.3 };
            }).sort((a, b) => b.score - a.score)[0];
          if (!goal) return;
          assignments[unit.index] = { doctrine: 'siege', targetIndex: null, goalKey: goal.key, siegeZone: entry.zone };
        });
      }
      // ⚡ v13.209 (п.6): ИИ охраняет свои ПТО, миномёты и ДОТы. Когда обнаруженный
      //    противник подходит к охраняемому активу ближе 4 гексов, до двух ближайших
      //    свободных пехотных отрядов выдвигаются навстречу (doctrine 'guard'),
      //    вставая между угрозой и активом в 2 гексах от неё.
      if (!attacking && targets.length) {
        const guardAssetRoles = new Set(['mortar', 'antiArmor', 'fortification']);
        const assets = units.filter(x => guardAssetRoles.has(x.role) && x.pos);
        const usedGuards = new Set();
        assets.forEach(asset => {
          const assetThreats = targets.filter(t => hexGridDistance(asset.pos.col, asset.pos.row, t.pos.col, t.pos.row) <= 4);
          if (!assetThreats.length) return;
          const guards = units
            .filter(u => u.pos && !guardAssetRoles.has(u.role) && !usedGuards.has(u.index) &&
              assignments[u.index] && assignments[u.index].doctrine === 'hold')
            .sort((a, b) => hexGridDistance(a.pos.col, a.pos.row, asset.pos.col, asset.pos.row) -
              hexGridDistance(b.pos.col, b.pos.row, asset.pos.col, asset.pos.row))
            .slice(0, Math.min(2, assetThreats.length));
          guards.forEach(guard => {
            usedGuards.add(guard.index);
            const threat = assetThreats
              .map(t => ({ ...t, d: hexGridDistance(guard.pos.col, guard.pos.row, t.pos.col, t.pos.row) }))
              .sort((a, b) => a.d - b.d)[0];
            const goal = phasePlanApproachCells(threat.squad, 2, 'player')
              .map(cell => ({ ...cell, assetDist: hexGridDistance(cell.col, cell.row, asset.pos.col, asset.pos.row) }))
              .sort((a, b) => (a.assetDist - a.terrainScore * 0.3) - (b.assetDist - b.terrainScore * 0.3))[0] || null;
            assignments[guard.index] = { doctrine: 'guard', targetIndex: threat.index,
              goalKey: goal && goal.key || null, guardFor: asset.squad.name || 'огневая позиция' };
          });
        });
      }
    }
    const mobileCount = units.filter(x => !supportRoles.has(x.role)).length;
    // ⚡ v13.257 (п.4): доктрины отрядов считаются ЗДЕСЬ и один раз за фазу:
    //    общий план уже знает, кто атакует, кто держит; движение и стрельба
    //    той же фазы берут решение отсюда, а не пересчитывают его после
    //    расхода БК и ОД. Локальные ветки (fallback/breakthrough/delay/standoff/
    //    evasive) по-прежнему главнее плана — они про выживание, а не про замысел.
    const doctrines = new Map();
    // Предыдущий план на время расчёта убираем: иначе chooseDoctrine вернул бы
    // доктрину ИЗ СТАРОГО плана и новый план унаследовал бы её как «свежую».
    const previousPlan = activePhasePlan;
    activePhasePlan = null;
    try {
      units.forEach(unit => {
        const previous = doctrineTurnSquad;
        doctrineTurnSquad = unit.squad;
        try { doctrines.set(unit.index, chooseDoctrine(unit.squad)); }
        finally { doctrineTurnSquad = previous; }
      });
    } finally {
      activePhasePlan = previousPlan;
    }
    const plan = { attacking, focusTargetIndex: focus ? focus.index : null,
      focusTargetName: focus && focus.squad.name || null, assignments, doctrines,
      maneuver: !attacking ? (Object.values(assignments).some(a => a && a.doctrine === 'siege') ? 'siege' : 'defend')
        : (!focus ? 'probe' : (mobileCount > 1 ? 'assault-and-flank' : 'assault')) };
    activePhasePlan = plan;
    activeDoctrine = null;
    return plan;
  }
  function ensurePhasePlan(squads) {
    const focusIndex = activePhasePlan && activePhasePlan.focusTargetIndex;
    const focusTarget = Number.isInteger(focusIndex) ? tacticalEnginePlayerSquads()[focusIndex] : null;
    const staleAssignment = activePhasePlan && Object.values(activePhasePlan.assignments || {}).some(assignment =>
      Number.isInteger(assignment && assignment.targetIndex) && !targetVisible(tacticalEnginePlayerSquads()[assignment.targetIndex]));
    if (!activePhasePlan || activePhasePlan.attacking !== battleIsAttacker() || staleAssignment ||
        (Number.isInteger(focusIndex) && (!focusTarget || !targetVisible(focusTarget)))) return buildPhasePlan(squads);
    return activePhasePlan;
  }
  function applyCoordinatedSuppression(squad, firstTarget) {
    if (!firstTarget || !firstTarget.suppressed || typeof mapActionCanUseCoordinatedBarrage !== 'function' ||
        !mapActionCanUseCoordinatedBarrage(squad) || (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(firstTarget))) return false;
    const firstPos = position(firstTarget, 'player');
    if (!firstPos) return false;
    const second = tacticalEnginePlayerSquads().map((target, idx) => ({ target, idx, pos: position(target, 'player') }))
      .filter(x => x.target !== firstTarget && targetVisible(x.target) && !x.target.suppressed && !x.target.armor && !x.target.isVehicle &&
        !(typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(x.target)) && x.pos &&
        hexGridDistance(firstPos.col, firstPos.row, x.pos.col, x.pos.row) <= 1)
      .sort((a, b) => targetPriority(squad, b.target, 1, 'suppressiveFire') - targetPriority(squad, a.target, 1, 'suppressiveFire'))[0];
    if (!second) return false;
    if (typeof markTacticalSuppressed === 'function') markTacticalSuppressed(second.target, 'enemy');
    else {
      second.target.suppressed = true;
      second.target.suppressedTurn = (typeof currentTurn !== 'undefined') ? currentTurn : 1;
      second.target.suppressedBySide = 'enemy';
    }
    try { log(`💫 Карта «Скоординированный заградительный огонь»: «${second.target.name}» подавлен вслед за первой целью.`); } catch (e) {}
    return true;
  }
  // ---------- v13.227: позиционное поведение без видимой цели ----------
  function aiCoverScore(cell) {
    const layers = [cell && cell.type, ...((cell && cell.markers) || [])].map(x => String(x || '').toLowerCase());
    let score = 0;
    if (layers.includes('trenches')) score += 6;
    if (layers.includes('building')) score += 5;
    if (layers.some(x => /forest|shelter|ruin/.test(x))) score += 4;
    if (layers.some(x => /rocks|bushes|crater/.test(x))) score += 2;
    if (Number(cell && cell.level) > 0 || /hill/.test(layers[0] || '')) score += 1;
    return score;
  }
  // ⚡ v13.257 (итерация 16): СКУЧЕННОСТЬ СВОИХ — НЕ ЗАПРЕТ ПРОХОДА.
  //    Друг на друга отряды не блокируют: если нужно пройти через гекс со своими,
  //    обходить их по кругу — глупо. Число своих на гексе учитывается ценой
  //    (артобстрел бьёт плотно), а не запретом войти. Противник по-прежнему
  //    блокирует гекс: туда входят только через атаку вблизи.
  function aiAllyCountOnCell(key, selfIndex) {
    const cell = tacticalEngineGrid()[key] || {};
    return (cell.enemySquadIds || []).filter(i => i !== selfIndex && alive(tacticalEngineEnemySquads()[i])).length;
  }
  function aiCellOccupied(key, selfIndex) {
    const cell = tacticalEngineGrid()[key] || {};
    return (cell.squadIds || []).some(i => alive(tacticalEnginePlayerSquads()[i])) ||
      (cell.enemySquadIds || []).some(i => i !== selfIndex && alive(tacticalEngineEnemySquads()[i]));
  }
  function aiCanStand(squad, key) {
    try {
      const probe = Object.assign({}, squad, { isImmobilized: false });
      return Number.isFinite(Number(getMovementCost(probe, key, key, false, 99)));
    } catch (e) { return false; }
  }
  function aiReservedGoals(selfIndex) {
    const reserved = new Set();
    tacticalEngineEnemySquads().forEach((other, i) => {
      if (i !== selfIndex && alive(other) && other.tacticalAIPositionGoal) reserved.add(other.tacticalAIPositionGoal);
    });
    return reserved;
  }
  // Лучшая оборонительная позиция в радиусе 6 гексов: окопы > здания > лес > камни/кусты, плюс высота.
  function aiDefensiveGoal(squad, selfIndex, start) {
    const map = tacticalEngineMap();
    const startCover = aiCoverScore(map.grid[start.key]);
    if (squad.tacticalAIPositionGoal === start.key) return null; // уже на месте
    if (startCover >= 6) return null; // окоп — лучше не бывает
    const reserved = aiReservedGoals(selfIndex);
    const threats = tacticalEnginePlayerSquads().filter(targetVisible).map(t => position(t, 'player')).filter(Boolean);
    const keep = squad.tacticalAIPositionGoal && map.grid[squad.tacticalAIPositionGoal] && !reserved.has(squad.tacticalAIPositionGoal) &&
      !aiCellOccupied(squad.tacticalAIPositionGoal, selfIndex) ? squad.tacticalAIPositionGoal : null;
    const candidates = (keep ? [keep] : Object.keys(map.grid)).map(key => {
      const [col, row] = key.split(',').map(Number);
      const dist = hexGridDistance(start.col, start.row, col, row);
      if (dist > 6 || reserved.has(key) || aiCellOccupied(key, selfIndex) || !aiCanStand(squad, key)) return null;
      const cover = aiCoverScore(map.grid[key]);
      if (!keep && cover < startCover + 2) return null;
      // не выбегаем навстречу видимому противнику
      const nearThreat = threats.length ? Math.min(...threats.map(t => hexGridDistance(col, row, t.col, t.row))) : 99;
      if (nearThreat < 2) return null;
      return { key, col, row, score: cover * 1.6 + Math.min(Number(map.grid[key].level) || 0, 2) * 0.6 - dist * 0.55 - (nearThreat <= 3 ? 1.5 : 0) };
    }).filter(Boolean).sort((a, b) => b.score - a.score || a.key.localeCompare(b.key));
    const goal = candidates[0] || null;
    if (!goal) { delete squad.tacticalAIPositionGoal; return null; }
    squad.tacticalAIPositionGoal = goal.key;
    return goal;
  }
  // Куда наступает атакующий: к ближайшей видимой цели, иначе через центр карты
  // на противоположную сторону от исходного построения ИИ.
  function aiAdvanceObjective(visibleTargets, start) {
    const map = tacticalEngineMap();
    if (visibleTargets && visibleTargets.length) {
      const nearest = visibleTargets.map(x => ({ x, d: hexGridDistance(start.col, start.row, x.pos.col, x.pos.row) })).sort((a, b) => a.d - b.d)[0];
      return { key: nearest.x.pos.key, col: nearest.x.pos.col, row: nearest.x.pos.row };
    }
    if (!map.tacticalAIObjectiveKey || !map.grid[map.tacticalAIObjectiveKey]) {
      const keys = Object.keys(map.grid).filter(k => /^\d+,\d+$/.test(k));
      const coords = keys.map(k => k.split(',').map(Number));
      const maxC = Math.max(...coords.map(c => c[0])), maxR = Math.max(...coords.map(c => c[1]));
      const own = (map.enemySquads || []).map(s => alive(s) && position(s, 'enemy')).filter(Boolean);
      const cx = own.length ? own.reduce((n, p) => n + p.col, 0) / own.length : maxC / 2;
      const cy = own.length ? own.reduce((n, p) => n + p.row, 0) / own.length : maxR / 2;
      // отражение центра своего построения через центр карты (с запасом от самого края)
      const tx = Math.max(1, Math.min(maxC - 1, Math.round(maxC - cx)));
      const ty = Math.max(1, Math.min(maxR - 1, Math.round(maxR - cy)));
      map.tacticalAIObjectiveKey = map.grid[`${tx},${ty}`] ? `${tx},${ty}` : `${Math.round(maxC / 2)},${Math.round(maxR / 2)}`;
    }
    const [col, row] = map.tacticalAIObjectiveKey.split(',').map(Number);
    return { key: map.tacticalAIObjectiveKey, col, row };
  }
  function aiPositionalScore(mode, goal, squad, selfIndex, start, key, col, row, cell, spent, role) {
    const cover = aiCoverScore(cell);
    const height = Math.min(Number(cell.level) || 0, 2);
    const startGoal = hexGridDistance(start.col, start.row, goal.col, goal.row);
    const goalDist = hexGridDistance(col, row, goal.col, goal.row);
    if (mode === 'occupy') {
      if (goalDist >= startGoal) return null;
      return -goalDist * 2 + cover * 0.5 + height * 0.2 - spent * 0.05;
    }
    const progress = startGoal - goalDist;
    if (progress < 1) return null;
    const threats = tacticalEnginePlayerSquads().filter(targetVisible).map(t => position(t, 'player')).filter(Boolean);
    const nearThreat = threats.length ? Math.min(...threats.map(t => hexGridDistance(col, row, t.col, t.row))) : 99;
    if (mode === 'transport') {
      if (nearThreat < 2) return null;
      const exposedToGuns = tacticalEnginePlayerSquads().filter(t => targetVisible(t) &&
        (weaponCrewEntries(t, ['at_gun', 'tank_gun']).length || t.armor)).map(t => position(t, 'player')).filter(Boolean)
        .filter(t => hexGridDistance(col, row, t.col, t.row) <= 4).length;
      return progress * 1.0 + cover * 0.35 - exposedToGuns * 0.8 - spent * 0.02;
    }
    if (mode === 'advance-support') {
      // огневая поддержка идёт за стрелками и останавливается на дистанции огня
      const riflemen = tacticalEngineEnemySquads().filter((s, i) => i !== selfIndex && alive(s) && ['rifle', 'sapper', 'recon'].includes(squadRole(s)))
        .map(s => position(s, 'enemy')).filter(Boolean);
      const lead = riflemen.length ? Math.min(...riflemen.map(p => hexGridDistance(p.col, p.row, goal.col, goal.row))) : 0;
      if (role === 'vehicle' ? goalDist < lead - 1 : goalDist < lead + 1) return null; // техника — вровень со стрелками, не в одиночку
      if (nearThreat < 3) return null;
    }
    const allies = tacticalEngineEnemySquads().filter((s, i) => i !== selfIndex && alive(s)).map(s => position(s, 'enemy')).filter(Boolean);
    const crowd = allies.filter(p => hexGridDistance(col, row, p.col, p.row) <= 0).length;
    // от укрытия к укрытию: укрытие ценится почти как гекс продвижения
    return progress * 1.0 + cover * 0.45 + height * 0.25 - crowd * 2 - spent * 0.04 - (nearThreat <= 1 ? 1.5 : 0);
  }
  function movementPlan(squad, shooterIndex, forced) {
    const map = appData && tacticalEngineMap();
    const start = position(squad, 'enemy');
    if (!map || !map.grid || !start || typeof getMovementCost !== 'function' || typeof getHexNeighbors !== 'function') return null;
    const ap = getTacticalSideAP(squad, 'enemy');
    if (!(ap > 0) || !tacticalActionAllowed(squad, 'move', true, { side: 'enemy', ai: true, index: shooterIndex, squad })) return null;
    const role = squadRole(squad);
    // ⚡ v13.257 (п.4): доктрина фазы из плана; chooseDoctrine — только если
    //    плана нет (например, отряд двигается вне общей фазы).
    const plannedDoctrine = activePhasePlan && activePhasePlan.doctrines && activePhasePlan.doctrines.get(shooterIndex);
    const localDoctrine = plannedDoctrine || chooseDoctrine(squad);
    const assignment = activePhasePlan && activePhasePlan.assignments[shooterIndex];
    let doctrine = ['fallback', 'breakthrough', 'delay'].includes(localDoctrine)
      ? localDoctrine : ((assignment && assignment.doctrine) || localDoctrine);
    const allVisibleTargets = tacticalEnginePlayerSquads().map((target, idx) => ({ target, idx, pos: position(target, 'player') }))
      .filter(x => targetVisible(x.target) && x.pos);
    const assignedTarget = assignment && Number.isInteger(assignment.targetIndex)
      ? allVisibleTargets.find(x => x.idx === assignment.targetIndex) : null;
    // ⚡ v13.257 (тактика п.1): у атакующего есть назначенный рубеж — идём к нему,
    //    даже если цель плана скрылась. Иначе отряд бросает рубеж и бежит к
    //    случайной видимой цели, и общий замысел рассыпается на толпу.
    const planGoal = assignment && assignment.goalKey && map.grid[assignment.goalKey] ? assignment.goalKey : null;
    const fortified = ['sapper','transport'].includes(role) ? allVisibleTargets.filter(x => tacticalFortifiedTarget(x.target)) : [];
    let targetList = fortified.length ? fortified : assignedTarget ? [assignedTarget] : allVisibleTargets;
    // ⚡ v13.227: «охота на танки» — пехота со связкой/бутылками/кумулятивными
    //    гранатами сближается с видимой техникой (до 4 гексов) на дистанцию броска.
    const closeAntiArmor = !squad.armor && ['rifle', 'sapper', 'recon', 'headquarters'].includes(role) &&
      (Number(squad.grenades) > 0 || Number(squad.atRifleGrenades) > 0);
    // ⚡ v13.257 (тактика п.3): видимый ДОТ с целой дверью — такая же цель сближения:
    //    его не расстрелять нужно, а подрывать. Без средств подрыва отряд
    //    по-прежнему ищет другие цели: гибнуть под амбразурами без гранат — не тактика.
    const dotPrey = (closeAntiArmor || aiSquadCanSabotageDot(squad)) && !squad.armor
      ? allVisibleTargets.filter(x => aiDotNeedsSabotage(x.target) && aiSquadCanSabotageDot(squad) &&
          hexGridDistance(start.col, start.row, x.pos.col, x.pos.row) <= 5) : [];
    const prey = closeAntiArmor ? allVisibleTargets.filter(x => ((x.target.armor || x.target.isVehicle) &&
      hexGridDistance(start.col, start.row, x.pos.col, x.pos.row) <= 4) ||
      dotPrey.some(item => item.idx === x.idx)) : dotPrey;
    const hunting = prey.length > 0 && role !== 'headquarters' && !['fallback', 'breakthrough'].includes(localDoctrine);
    if (hunting) {
      const preyDist = Math.min(...prey.map(x => hexGridDistance(start.col, start.row, x.pos.col, x.pos.row)));
      if (preyDist <= 1) return null; // уже на дистанции связки — атакует, а не ходит
      targetList = prey;
      // ⚡ v13.257 (тактика п.1): охота за техникой не отменяет общий рубеж фазы:
      //    отряд, которому назначен гекс подхода, выходит на него (там его место
      //    в строю), а связку бросает уже с рубежа.
      if (!planGoal) return null;
    }
    const allThreats = tacticalEnginePlayerSquads().map(target => ({ target, pos: position(target, 'player') }))
      .filter(x => alive(x.target) && x.pos);
    // ⚡ v13.231: машина, к которой вплотную подошла пехота со связками гранат,
    //    отъезжает подальше (пехота за фазу проходит 2–3 гекса и бросает связку) (огонь она уже открыла — стрельба в фазе идёт до хода).
    //    Прогоны ИИ против ИИ: стоявший на месте танк гиб от связок в 4 боях из 5.
    const standoff = !['fallback', 'breakthrough'].includes(localDoctrine) && closeAssaultDistance(squad, start.col, start.row) <= 1;
    if (standoff) doctrine = 'standoff';
    // ⚡ v13.232: машина под огнём видимого орудия не стоит на месте (стоящую ПТО
    //    бьёт с пристрелкой +2, ~90%) — сдвигается в укрытие или из-под линии огня.
    const evasive = !standoff && forced === 'evasive' && !!(squad.armor || squad.isVehicle);
    if (evasive) doctrine = 'evasive';
    // ⚡ v13.257 (итерация 10): прочёсывание последнего известного места.
    //    Гекс выбирается один раз на фазу и лежит в плане,
    //    чтобы отряд не метался между двумя контактами и не пересчитывал
    //    цель после каждого шага.
    let sweepGoal = null;
    // ⚡ v13.257 (итерация 10): факт выхода на прочёсывание сообщается один раз за фазу.
    if (doctrine === 'sweep' && activePhasePlan && activePhasePlan.sweepNoticePhase !== tacticalAIPhaseClock()) {
      const record = tacticalSweepCandidate(squad);
      if (record) {
        activePhasePlan.sweepNoticePhase = tacticalAIPhaseClock();
        try { log(`🔎 Противник не нашёл целей и идёт проверить последнее известное место «${record.name}» (${record.key}).`); } catch (e) {}
      }
    }
    if (doctrine === 'sweep') {
      const record = tacticalSweepCandidate(squad);
      sweepGoal = record ? tacticalSweepGoalHex(squad, shooterIndex, record) : null;
      if (!sweepGoal) doctrine = (assignment && assignment.doctrine && assignment.doctrine !== 'sweep')
        ? assignment.doctrine : (battleIsAttacker() ? 'assault' : 'hold');
    }
    const exits = (typeof tacticalMapEdgeHexKeys === 'function' ? tacticalMapEdgeHexKeys(map) : []);
    let exitKey = null;
    if (doctrine === 'breakthrough' && exits.length) {
      // ⚡ v13.257 (итерация 16): выход, занятый своими, больше не отбрасывается:
      //    весь батальон прорывается одним гексом, и второй, третий отряд шли в обход
      //    через весь бой. Теперь такой выход получает штраф за толпу (залп бьёт плотно),
      //    но остаётся в списке. Противник по-прежнему делает гекс непригодным.
      const exitScores = exits.filter(key => {
        const cell = map.grid[key] || {};
        return !(cell.squadIds || []).some(i => alive(tacticalEnginePlayerSquads()[i]));
      }).map(key => {
        const [col, row] = key.split(',').map(Number);
        const clearance = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row))) : 99;
        const distance = hexGridDistance(start.col, start.row, col, row);
        return { key, score: clearance * 1.5 - distance * 0.2 - aiAllyCountOnCell(key, shooterIndex) * 4 };
      }).sort((a, b) => b.score - a.score);
      exitKey = squad.tacticalAIBreakthroughExit && exitScores.some(x => x.key === squad.tacticalAIBreakthroughExit)
        ? squad.tacticalAIBreakthroughExit : (exitScores[0] && exitScores[0].key);
      if (exitKey) squad.tacticalAIBreakthroughExit = exitKey;
    }
    // Defensive support crews and command units keep their firing position unless
    // immediate danger makes a bounded withdrawal necessary.
    const supportRole = ['headquarters', 'fortification', 'machineGun', 'mortar', 'antiArmor', 'sniper', 'vehicle'].includes(role);
    if ((doctrine === 'fallback' || doctrine === 'delay') &&
        !allThreats.some(x => hexGridDistance(start.col, start.row, x.pos.col, x.pos.row) <= 3)) return null;
    // Only defensive support crews and HQs keep their established firing position.
    // In an attack they must use the advance-support branch below, including vehicles.
    if (!battleIsAttacker() && supportRole && ['hold', 'support'].includes(doctrine) &&
        !allThreats.some(x => hexGridDistance(start.col, start.row, x.pos.col, x.pos.row) <= 3)) return null;
    if (doctrine === 'breakthrough' && !exitKey) return null;
    // ⚡ v13.227: без видимой цели ИИ больше не стоит у края карты.
    //    • Атакующий выдвигается к объекту атаки от укрытия к укрытию
    //      (поддержка — следом за стрелками, не впереди них).
    //    • Обороняющийся занимает окопы, здания, лес и высоты рядом со своим рубежом.
    let positional = null;
    const aiAttacking = battleIsAttacker();
    if (doctrine === 'siege') { /* блокада выходов: цель — краевой гекс своей зоны, ветка оценки ниже */ }
    else if (doctrine === 'probe') { /* разведка боем: короткий шаг вперёд, затем отход — ветка ниже */ }
    else if (standoff || evasive) { /* отъезд от пехоты с гранатами / уход из-под орудия — свои ветки оценки ниже */ }
    else if (hunting) doctrine = 'assault'; // сближение с техникой — обычная ветка «assault» ниже
    else if (role === 'transport' && doctrine !== 'fallback' && doctrine !== 'breakthrough') {
      // ⚡ v13.228: БТР с десантом везёт пехоту к рубежу высадки (2 гекса от
      //    обнаруженного противника), а не врезается в его позиции.
      positional = 'transport';
    } else if (doctrine === 'support') {
      if (aiAttacking && !selectShot(squad, shooterIndex)) positional = 'advance-support';
      else return null;
    } else if (doctrine === 'harass' && !threatenedEnoughForHarassHold(start)) {
      positional = 'occupy';
    } else if (doctrine === 'hold' || doctrine === 'harass' || (doctrine === 'counterattack' && supportRole)) {
      positional = 'occupy';
    } else if (doctrine !== 'fallback' && doctrine !== 'breakthrough' && !targetList.length) {
      positional = aiAttacking ? 'advance' : 'occupy';
    }
    if (positional && (role === 'fortification' || role === 'transport' && positional === 'occupy')) return null;
    if (positional === 'occupy' && role === 'vehicle') return null;
    let positionalGoal = null;
    if (positional === 'occupy') {
      positionalGoal = aiDefensiveGoal(squad, shooterIndex, start);
      if (!positionalGoal) return null;
    } else if (positional) {
      positionalGoal = aiAdvanceObjective(allVisibleTargets, start);
      if (!positionalGoal) return null;
    }

    const enemyIds = new Set();
    Object.keys(map.grid).forEach(key => (map.grid[key].enemySquadIds || []).forEach(i => { if (i !== shooterIndex && alive((map.enemySquads || [])[i])) enemyIds.add(key); }));
    const playerIds = new Set();
    Object.keys(map.grid).forEach(key => (map.grid[key].squadIds || []).forEach(i => { if (alive(tacticalEnginePlayerSquads()[i])) playerIds.add(key); }));
    const best = new Map([[start.key, 0]]), previous = new Map(), queue = [{ key: start.key, cost: 0 }];
    while (queue.length) {
      queue.sort((a, b) => a.cost - b.cost);
      const current = queue.shift();
      if (current.cost !== best.get(current.key)) continue;
      for (const next of getHexNeighbors(current.key)) {
        if (!map.grid[next] || enemyIds.has(next) || (playerIds.has(next) && !canEnterMeleeHex(next))) continue;
        const remaining = Math.max(0, ap - current.cost);
        const stepCost = getMovementCost(squad, current.key, next, false, remaining);
        if (!Number.isFinite(stepCost)) continue;
        // ⚡ v13.257 (итерация 16): проход через гекс со своими — это лишние шаги,
        //    но не стена: штраф 0.45 меньше цены любого обхода (по кругу — 2–4 гекса).
        //    Остаться на таком гексе дороже: там ещё штраф за толпу в оценке гекса.
        const cost = stepCost + aiAllyCountOnCell(next, shooterIndex) * 0.45;
        const total = current.cost + cost;
        if (total > ap || total >= (best.get(next) ?? Infinity)) continue;
        best.set(next, total);
        previous.set(next, current.key);
        queue.push({ key: next, cost: total });
      }
    }
    const aiAttacks = battleIsAttacker();
    let chosen = null;
    best.forEach((spent, key) => {
      if (key === start.key) return;
      const [col, row] = key.split(',').map(Number);
      const cell = map.grid[key] || {};
      const cover = typeof getTacticalCoverMod === 'function' ? getTacticalCoverMod(cell.type) : 0;
      const height = Math.min(Number(cell.level) || 0, 2);
      let score = 0;
      // ⚡ v13.231: техника не подъезжает к пехоте с гранатами вплотную (кроме утюжки
      //    надломленного отряда); отход и прорыв — без ограничения.
      const assaultDist = doctrine === 'fallback' || doctrine === 'breakthrough' ? 99 : closeAssaultDistance(squad, col, row);
      const overrun = overrunBonus(squad, key);
      if (assaultDist <= 1 && !overrun) return;
      if (positional) {
        const scored = aiPositionalScore(positional, positionalGoal, squad, shooterIndex, start, key, col, row, cell, spent, role);
        if (scored === null) return;
        score = scored;
      } else if (doctrine === 'fallback' || doctrine === 'delay') {
        const before = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(start.col, start.row, x.pos.col, x.pos.row))) : 0;
        const after = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row))) : 0;
        if (after <= before) return;
        const friendlySupport = ((map.enemySquads || [])).filter(other => other !== squad && alive(other)).filter(other => {
          const pos = position(other, 'enemy'); return pos && hexGridDistance(col, row, pos.col, pos.row) <= 2;
        }).length;
        score = (after - before) * 2 + cover * 0.65 + height * 0.2 + Math.min(friendlySupport, 3) * 0.3 - spent * 0.08;
      } else if (doctrine === 'sweep') {
        // Прочёсывание: идём к гексу последнего контакта, держимся укрытий и не
        // подходим вплотную к уже известным угрозам. Путь считается штатно.
        const gd = hexGridDistance(col, row, sweepGoal.col, sweepGoal.row);
        const beforeSweep = hexGridDistance(start.col, start.row, sweepGoal.col, sweepGoal.row);
        const threatNear = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row))) : 99;
        if (threatNear < 2) return;
        score = (beforeSweep - gd) * 2.4 + cover * 0.35 + height * 0.15 - spent * 0.07;
      } else if (doctrine === 'standoff') {
        const nearestTarget = allVisibleTargets.length ? Math.min(...allVisibleTargets.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row))) : 0;
        score = Math.min(assaultDist, 5) * 2 - Math.max(0, nearestTarget - 5) * 0.4 + cover * 0.2 - spent * 0.05;
      } else if (doctrine === 'probe') {
        // Разведка боем: короткий шаг вперёд по укрытиям, но не вплотную к
        // противнику и не под его прямые линии огня. Сидим в кустах/лесу/руинах.
        const nearestThreat = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row))) : 99;
        if (nearestThreat < 3) return;
        const before = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(start.col, start.row, x.pos.col, x.pos.row))) : 99;
        score = (before - nearestThreat) * 2.2 + cover * 0.6 + height * 0.2 - spent * 0.08;
      } else if (doctrine === 'evasive') {
        const guns = visibleGunThreats();
        let exposed = 0, nearestGun = 99;
        guns.forEach(g => {
          const d = hexGridDistance(col, row, g.pos.col, g.pos.row);
          nearestGun = Math.min(nearestGun, d);
          const sight = typeof tacticalHasLineOfSight !== 'function' || tacticalHasLineOfSight({ col: g.pos.col, row: g.pos.row }, { col, row });
          if (d <= g.reach && sight) exposed++;
        });
        const near = (c, r) => allVisibleTargets.length ? Math.min(...allVisibleTargets.map(x => hexGridDistance(c, r, x.pos.col, x.pos.row))) : 0;
        const drift = Math.max(0, near(col, row) - near(start.col, start.row));
        score = -exposed * 3 + cover * 0.4 + Math.min(nearestGun, 6) * 0.15 + Math.min(assaultDist, 4) * 0.4 - drift * 0.4 - spent * 0.05;
      } else if (doctrine === 'breakthrough') {
        const [exitCol, exitRow] = exitKey.split(',').map(Number);
        const exitDistance = hexGridDistance(col, row, exitCol, exitRow);
        const clearance = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row))) : 99;
        score = -exitDistance * 2 + clearance * 0.25 + cover * 0.1 - spent * 0.04;
      } else if (!hunting && !fortified.length && planGoal &&
                 ['assault', 'encircle', 'counterattack', 'guard', 'siege'].includes(doctrine)) {
        // ⚡ v13.257 (тактика п.1): рубеж из плана фазы — общий для отряда, даже
        //    если назначенная цель скрылась: отряд не бросает ось атаки.
        const [goalCol, goalRow] = planGoal.split(',').map(Number);
        const startDistance = hexGridDistance(start.col, start.row, goalCol, goalRow);
        const goalDistance = hexGridDistance(col, row, goalCol, goalRow);
        if (goalDistance >= startDistance) return;
        const nearestThreat = allThreats.length ? Math.min(...allThreats.map(x => hexGridDistance(col, row, x.pos.col, x.pos.row))) : 99;
        if (doctrine === 'counterattack' && nearestThreat < 2) return;
        // ⚡ v13.209 (п.6): охрана держит кордон — не подходит к угрозе ближе 2 гексов.
        if (doctrine === 'guard' && nearestThreat < 2) return;
        const exposure = allThreats.filter(x => hexGridDistance(col, row, x.pos.col, x.pos.row) <= 2).length;
        score = -goalDistance * 1.8 - exposure * (doctrine === 'encircle' ? 0.5 : 0.25) + cover * 0.42 + height * 0.16 - spent * 0.06;
        // Блокада: стоит дойти до краевого гекса своей зоны и держать выход.
        if (doctrine === 'siege') score = -goalDistance * 2.4 + cover * 0.3 - exposure * 0.2 - spent * 0.05;
      } else {
        const targetDistances = targetList.map(x => ({ target: x.target, dist: hexGridDistance(col, row, x.pos.col, x.pos.row) }));
        const nearest = Math.min(...targetDistances.map(x => x.dist));
        const before = Math.min(...targetList.map(x => hexGridDistance(start.col, start.row, x.pos.col, x.pos.row)));
        if (doctrine === 'counterattack' && (nearest < 2 || nearest >= before)) return;
        if (doctrine === 'guard' && nearest < 2) return;
        if (nearest >= before) return;
        const nearbyDefenders = allThreats.filter(x => hexGridDistance(col, row, x.pos.col, x.pos.row) <= 2).length;
        // Flank/encirclement seeks an approach lane with fewer supporting defenders,
        // while still closing distance and preferring useful terrain.
        const exposurePenalty = nearbyDefenders * (doctrine === 'encircle' ? 0.55 : 0.28);
        score = -nearest * (aiAttacks ? 1.25 : 0.8) - exposurePenalty + cover * (role === 'rifle' ? 0.42 : 0.55) + height * 0.16 - spent * 0.06;
        if (doctrine === 'counterattack' && nearest <= 2) score -= 2;
        score += overrun;
      }
      if (!overrun && doctrine !== 'standoff') score -= assaultDist === 2 ? 2.5 : assaultDist === 3 ? 1 : 0;
      // ⚡ v13.257 (итерация 16): скученность — рекомендация, а не запрет.
      //    Залп бьёт по гексу тем сильнее, чем больше там отрядов, поэтому
      //    стоять вторым-третьим на гексе невыгодно, но когда позиция того стоит
      //    (окоп, высота, рядом ПТО) — встаём. Проход через такой гекс не запрещён вовсе.
      if (key !== start.key) score -= aiAllyCountOnCell(key, shooterIndex) * 1.1;
      if (!chosen || score > chosen.score) chosen = { key, score, cost: spent };
    });
    if (!chosen || !previous.has(chosen.key)) return null;
    const path = [];
    for (let key = chosen.key; key !== start.key; key = previous.get(key)) {
      if (!previous.has(key)) return null;
      path.unshift(key);
    }
    if (positional === 'occupy' && positionalGoal) squad.tacticalAIPositionGoal = positionalGoal.key;
    // ⚡ v13.257 (итерация 10): цель прочёсывания запоминается на фазу,
    //    чтобы отряд не пересчитывал цель на каждом шаге.
    if (sweepGoal && activePhasePlan) {
      activePhasePlan.sweepGoals = activePhasePlan.sweepGoals || new Map();
      activePhasePlan.sweepGoals.set(squad, sweepGoal.key);
    }
    return { start: start.key, path, destination: chosen.key, apCost: chosen.cost, doctrine: positional || doctrine, positional, probe: doctrine === 'probe', sweepKey: sweepGoal ? sweepGoal.key : null,
      exitKey: doctrine === 'breakthrough' ? exitKey : null,
      guardFor: doctrine === 'guard' && assignment ? assignment.guardFor : null };
  }
  // Видимые орудия игрока (ПТО, танковые пушки, ДОТ) и их досягаемость.
  // ⚡ v13.232: досягаемость — дальность орудия, но не дальше 10 гексов (раньше 5).
  function visibleGunThreats() {
    return tacticalEnginePlayerSquads().filter(target => alive(target) && targetVisible(target)).map(target => {
      const guns = weaponCrewEntries(target, ['at_gun', 'tank_gun']);
      const pos = position(target, 'player');
      if (!guns.length || !pos) return null;
      const reach = Math.max(5, Math.min(10, ...guns.map(x =>
        typeof getTacticalCrewWeaponRange === 'function' ? Number(getTacticalCrewWeaponRange(x.weapon, target)) || 5 : Number(x.weapon.effectiveRange) || 5)));
      return { target, pos, reach };
    }).filter(Boolean);
  }
  function aiShouldUseVehicleManeuvering(squad) {
    // ⚡ v13.230: манёвр включается только до начала движения.
    if (!squad || !squad.armor || squad.movedThisTurn) return false;
    const pos = position(squad, 'enemy');
    if (!pos) return false;
    return visibleGunThreats().some(g => hexGridDistance(pos.col, pos.row, g.pos.col, g.pos.row) <= g.reach);
  }
  // ⚡ v13.257: сдерживающий огонь не отходит, пока противник дальше 3 гексов.
  function threatenedEnoughForHarassHold(start) {
    return tacticalEnginePlayerSquads().some(target => {
      if (!targetVisible(target)) return false;
      const pos = position(target, 'player');
      return pos && hexGridDistance(start.col, start.row, pos.col, pos.row) <= 2;
    });
  }
  // ⚡ v13.257: дым не только при отходе. Наступление без превосходства идёт
  //    под завесой: подразделение, которое видят и по которому стреляют с 3–5
  //    гексов, ставит дым перед рывком к рубежу (стоимость и правила те же,
  //    что у игрока: 3 гранаты, 1 ОД, ветер).
  function deployAssaultSmoke(squad, index) {
    const pos = position(squad, 'enemy');
    const map = appData && tacticalEngineMap();
    const turn = typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1;
    if (!pos || !map || squad.armor || (Number(squad.smokeGrenades) || 0) < 3 ||
        squad.tacticalAIAssaultSmokeTurn === turn ||
        typeof tacticalCreateSmokeCloud !== 'function' || typeof tacticalSmokeWindDestination !== 'function' ||
        typeof rollD12 !== 'function' || getTacticalSideAP(squad, 'enemy') < 1) return false;
    // ⚡ v13.281: местность при выборе дыма не проверяется — дымовая завеса
    //    скрывает юниты на гексах распространения на ЛЮБОЙ местности (и у игрока
    //    terrain-ограничения нет). Старое условие «cover >= 3 — дым не нужен»
    //    не могло сработать (максимум укрытия — 2) и противоречило правилу.
    const shooters = tacticalEnginePlayerSquads().filter(target => {
      if (!targetVisible(target)) return false;
      const targetPos = position(target, 'player');
      if (!targetPos) return false;
      const distance = hexGridDistance(pos.col, pos.row, targetPos.col, targetPos.row);
      return distance >= 3 && distance <= 5;
    });
    if (!shooters.length) return false;
    const context = { side: 'enemy', ai: true, index, squad };
    if (!tacticalActionAllowed(squad, 'utility', true, context)) return false;
    if (!spendTacticalSideAP(squad, 1, 'utility', context)) return false;
    squad.smokeGrenades -= 3;
    const wind = rollD12();
    const center = pos.key;
    const cloud = tacticalCreateSmokeCloud(center, 'enemy', false, wind);
    if (!cloud) {
      squad.smokeGrenades += 3;
      squad.tacticalAP = (Number(squad.tacticalAP) || 0) + 1;
      return false;
    }
    squad.tacticalAIAssaultSmokeTurn = turn;
    try { log(`💨 «${squad.name}» ставит дымовую завесу перед рывком к рубежу.`); } catch (e) {}
    return true;
  }
  function deployDefensiveSmoke(squad, index) {
    const pos = position(squad, 'enemy');
    const map = appData && tacticalEngineMap();
    const turn = typeof currentTurn !== 'undefined' ? Number(currentTurn) || 1 : 1;
    if (!pos || !map || squad.armor || (Number(squad.smokeGrenades) || 0) < 3 || squad.tacticalAISmokeTurn === turn ||
        typeof tacticalCreateSmokeCloud !== 'function' || typeof tacticalSmokeWindDestination !== 'function' ||
        typeof rollD12 !== 'function' || getTacticalSideAP(squad, 'enemy') < 3) return false;
    const danger = tacticalEnginePlayerSquads().some(target => {
      if (!targetVisible(target)) return false;
      const targetPos = position(target, 'player');
      return targetPos && hexGridDistance(pos.col, pos.row, targetPos.col, targetPos.row) <= 3;
    });
    if (!danger || !tacticalActionAllowed(squad, 'utility', true, { side: 'enemy', ai: true, index, squad })) return false;
    const context = { side: 'enemy', ai: true, index, squad };
    if (!spendTacticalSideAP(squad, 1, 'utility', context)) return false;
    squad.smokeGrenades -= 3;
    const wind = rollD12();
    const center = pos.key;
    const cloud = tacticalCreateSmokeCloud(center, 'enemy', false, wind);
    if (!cloud) {
      squad.smokeGrenades += 3;
      squad.tacticalAP = (Number(squad.tacticalAP) || 0) + 1;
      return false;
    }
    squad.tacticalAISmokeTurn = turn;
    log(`💨 «${squad.name}» поставил дымовую завесу при отходе.`);
    return true;
  }
  function moveSquad(squad, shooterIndex, plan) {
    if (!plan || !plan.path.length) return false;
    // movementPlan и spendTacticalSideAP уже проверяют разрешение, но
    // moveSquad экспортируется для фазы/адреналина и может получить старый план.
    // Нижний гейт не даёт такому плану протолкнуть подавленный отряд.
    if (typeof tacticalSquadIsSuppressed === 'function' && tacticalSquadIsSuppressed(squad)) return false;
    const map = tacticalEngineMap();
    const field = 'enemySquadIds';
    const context = { side: 'enemy', ai: true, squad, index: shooterIndex };
    let moved = 0;
    for (const next of plan.path) {
      const from = position(squad, 'enemy');
      if (!from || !getHexNeighbors(from.key).includes(next)) break;
      const cell = map.grid[next];
      if (!cell || ((cell.squadIds || []).some(i => alive(tacticalEnginePlayerSquads()[i])) && !canEnterMeleeHex(next)) ||
          (cell.enemySquadIds || []).some(i => i !== shooterIndex && alive((map.enemySquads || [])[i]))) break;
      if (disembarkBtrPassengerWhenUseful(squad)) break;
      const cost = getMovementCost(squad, from.key, next, false, getTacticalSideAP(squad, 'enemy'));
      const unloadReserve = squadRole(squad) === 'transport' ? getActionCost(squad, 'load') : 0;
      const freeDash=!!plan.adrenaline && moved===0 && tacticalAdrenalineAvailable(squad) && Number.isFinite(cost);
      if (!Number.isFinite(cost) || (!freeDash && getTacticalSideAP(squad, 'enemy') < cost + unloadReserve) || !spendTacticalSideAP(squad, freeDash ? 0 : cost, 'move', context)) break;
      if (freeDash) {
        squad.adrenalineUsedBattleKey=tacticalAdrenalineBattleKey();
        squad.adrenalineApPenaltyPending=true;
        log(`💉 ИИ: «${squad.name}» совершает рывок; в следующей своей фазе −2 ОД.`);
      }
      const fromCell = map.grid[from.key];
      fromCell.enemySquadIds = (fromCell.enemySquadIds || []).filter(i => i !== shooterIndex);
      if (!Array.isArray(cell.enemySquadIds)) cell.enemySquadIds = [];
      if (!cell.enemySquadIds.includes(shooterIndex)) cell.enemySquadIds.push(shooterIndex);
      squad.hexPos = next.split(',').map(Number);
      if (typeof tacticalResolveArmoredWeaponContact === 'function') {
        try { tacticalResolveArmoredWeaponContact(squad, 'enemy', next, map); } catch (e) {}
        try { if (typeof tacticalResolveTrenchOverrun === 'function') tacticalResolveTrenchOverrun(squad, 'enemy', next, map); } catch (e) {}
      }
      if (typeof tacticalMarkSquadMoved === 'function') tacticalMarkSquadMoved(squad);
      else squad.movedThisTurn = true;
      moved++;
      try { if (typeof tacticalUpdateVehicleFacingOnMove === 'function') tacticalUpdateVehicleFacingOnMove(squad, from.key, next); } catch (e) {}
      try { if (typeof tacticalBreakCamouflage === 'function') tacticalBreakCamouflage(squad, 'движение'); } catch (e) {}
      if (typeof tacticalMovementContactChecks === 'function') tacticalMovementContactChecks(squad);
      let fieldResult = null;
      try { if (typeof tacticalMaybeTriggerFireField === 'function') fieldResult = tacticalMaybeTriggerFireField(squad, 'enemy', from.key, next, map); } catch (e) {}
      try { if (typeof tacticalCheckMaraudingOnEntry === 'function') tacticalCheckMaraudingOnEntry(squad, next, 'enemy', map); } catch (e) {}
      try { if (typeof tacticalMarkTacticalHexOccupied === 'function') tacticalMarkTacticalHexOccupied(next, 'enemy', map); } catch (e) {}
      try { if (typeof tacticalAutoEngageMelee === 'function') tacticalAutoEngageMelee(squad); } catch (e) {}
      if (plan.doctrine === 'breakthrough' && next === plan.exitKey) {
        let exited = false;
        if (typeof tacticalRetreatUnit === 'function') exited = !!tacticalRetreatUnit(squad, 'enemy', shooterIndex, 'breakthrough');
        else {
          squad.isRetreated = true;
          squad.status = 'retreated';
          squad.retreatReason = 'breakthrough';
          const exitField = map.grid[next];
          if (exitField && Array.isArray(exitField.enemySquadIds)) exitField.enemySquadIds = exitField.enemySquadIds.filter(i => i !== shooterIndex);
          exited = true;
        }
        if (exited) {
          squad.tacticalAIBreakthroughExited = true;
          log(`🏃 «${squad.name}» прорвался за край карты и вышел из боя.`);
        }
        break;
      }
      if (disembarkBtrPassengerWhenUseful(squad)) break;
      if ((fieldResult && fieldResult.maraudingTriggered) || !alive(squad) || tacticalIsMeleeEngaged(squad)) break;
    }
    if (moved) {
      log(plan.doctrine === 'guard' && plan.guardFor
        ? `🛡️ Тактический ИИ: «${squad.name}» выдвинулся на охрану «${plan.guardFor}», осталось ${getTacticalSideAP(squad, 'enemy')} ОД.`
        : plan.positional === 'occupy'
        ? `🪖 Тактический ИИ: «${squad.name}» занимает позицию в укрытии (${moved} гекс.), осталось ${getTacticalSideAP(squad, 'enemy')} ОД.`
        : `🚶 Тактический ИИ: «${squad.name}» переместился на ${moved} гекс(а), осталось ${getTacticalSideAP(squad, 'enemy')} ОД.`);
      return true;
    }
    return false;
  }
  function tryAdrenalineStep(squad,index,stats) {
    if (!tacticalAdrenalineAvailable(squad) || tacticalIsMeleeEngaged(squad)) return false;
    const origin=position(squad,'enemy'), ap=getTacticalSideAP(squad,'enemy');
    if (!origin || !tacticalActionAllowed(squad,'move',true,{side:'enemy',ai:true,squad,index})) return false;
    const threats=tacticalEnginePlayerSquads().filter(targetVisible).map(s=>({s,pos:position(s,'player')})).filter(x=>x.pos);
    if (!threats.length) return false;
    const nearest=pos=>Math.min(...threats.map(x=>hexGridDistance(pos.col,pos.row,x.pos.col,x.pos.row)));
    const before=nearest(origin), fallback=chooseDoctrine(squad)==='fallback';
    const choices=getHexNeighbors(origin.key).filter(key=>{
      const cell=tacticalEngineGrid()[key];
      if (!cell || (cell.enemySquadIds || []).some(i=>i!==index && alive(tacticalEngineMap().enemySquads[i])) || (cell.squadIds || []).some(i=>alive(tacticalEnginePlayerSquads()[i]))) return false;
      const cost=getMovementCost(squad,origin.key,key,false,ap);
      return Number.isFinite(cost) && cost>ap;
    }).map(key=>{const [col,row]=key.split(',').map(Number);return {key,distance:nearest({col,row})};})
      .filter(x=>fallback ? before<=2 && x.distance>before : before===2 && x.distance===1)
      .sort((a,b)=>fallback ? b.distance-a.distance : a.distance-b.distance);
    if (!choices.length) return false;
    if (!moveSquad(squad,index,{path:[choices[0].key],adrenaline:true,doctrine:fallback?'fallback':'assault'})) return false;
    stats.moves++; stats.dashes=(stats.dashes||0)+1;return true;
  }
  function takeSquadTurn(squad, index, stats) {
    const squadPos = position(squad, 'enemy');
    if (!alive(squad) || !squadPos) return;
    // ⚡ v13.317 (тактический ИИ п.6): скрытый (ещё не обнаруженный игроком)
    //    отряд не «мёрзнет» на месте до своего раскрытия — он маневрирует к
    //    рубежу фазы/последнему контакту по обычному movementPlan, но не
    //    стреляет: огонь раскрыл бы его раньше времени. Подавленный скрытый
    //    отряд, по правилам подавления, по-прежнему неподвижен.
    if (squad.hidden) {
      if (!squad._trainingImmobile && !tacticalIsMeleeEngaged(squad) &&
          !(typeof tacticalSquadIsSuppressed === 'function' && tacticalSquadIsSuppressed(squad))) {
        const plan = movementPlan(squad, index);
        if (plan && moveSquad(squad, index, plan)) stats.moves++;
      }
      return;
    }
    // Mounted bicycle/motorcycle infantry cannot use its weapons. The player
    // has an explicit dismount action; AI must perform the same state change
    // before selecting fire or the squad can spend the entire duel retreating.
    if (!squad.dismounted && typeof isBicycleTacticalSquad === 'function' &&
        (isBicycleTacticalSquad(squad) || (typeof isMotorcycleTacticalSquad === 'function' && isMotorcycleTacticalSquad(squad))) &&
        tacticalActionAllowed(squad, 'utility', true, { side: 'enemy', ai: true, index, squad })) {
      squad.dismounted = true;
      const cell = tacticalEngineMap().grid[squadPos.key];
      if (cell) {
        if (!Array.isArray(cell.markers)) cell.markers = [];
        if (!cell.markers.includes('bicyclePark')) cell.markers.push('bicyclePark');
      }
      try { log(`🚲 «${squad.name}» спешился для ведения огня.`); } catch (e) {}
    }
    disembarkBtrPassengerWhenUseful(squad);
    ensurePhasePlan(tacticalEngineEnemySquads());
    // ⚡ v13.257 (п.4): с этого места и до конца хода отряда действует ОДНА
    //    доктрина — та, что выбрана в начале хода, а не пересчитанная после
    //    расхода ОД и БК (см. chooseDoctrine).
    beginDoctrineTurn(squad);
    if (squad.retreatToHQ || squad.isRouting || squad.isRetreated || squad.isSurrendered ||
        (typeof tacticalMaraudingBlocksAction === 'function' && tacticalMaraudingBlocksAction(squad))) return;
    if (typeof tacticalUseFighterIPP === 'function') {
      (squad.fighters || []).forEach((f, i) => {
        if (tacticalUseFighterIPP(squad, i, { side: 'enemy', ai: true, squad, index })) stats.heals = (stats.heals || 0) + 1;
      });
    }
    const cardContext = { side:'enemy', ai:true, squad, index };
    if (typeof tacticalIPPSquadStatus === 'function') {
      const healing=tacticalIPPSquadStatus(squad);
      const benefit=healing.ok ? healing.wounded.reduce((n,f)=>n+Math.min(2,f.maxHp-f.hp),0) : 0;
      // Spend 2 OD only for a worthwhile recovery, retaining individual packets first.
      if (benefit>=2 && getTacticalSideAP(squad,'enemy')>=4 && tacticalUseIPPSquad(squad,cardContext)) stats.heals=(stats.heals||0)+1;
    }
    if (typeof tacticalGeenDuibreedStatus==='function' && tacticalGeenDuibreedStatus(squad).ok &&
        tacticalEngineEnemySquads().some(ally=>alive(ally) && !ally.hidden && Number(ally.currentMorale)<80)) {
      if (tacticalGeenDuibreedUse(squad,cardContext)) stats.morale=(stats.morale||0)+1;
    }
    if (chooseDoctrine(squad) === 'breakthrough' && typeof tacticalMapEdgeHexKeys === 'function' &&
        tacticalMapEdgeHexKeys(tacticalEngineMap()).includes(squadPos.key)) {
      const exited = typeof tacticalRetreatUnit === 'function'
        ? !!tacticalRetreatUnit(squad, 'enemy', index, 'breakthrough') : false;
      if (exited) {
        squad.tacticalAIBreakthroughExited = true;
        log(`🏃 «${squad.name}» прорвался за край карты и вышел из боя.`);
      }
      return;
    }
    // ⚡ v13.264 (п.4 R3): пушка без снарядов («бронебойных БП нет», пули
    //    остались) — наведение для разведки: зона наведения расширяется
    //    (tacticalRevealVehicleAimZone), башня +1, вместо бесполезной пальбы.
    const reconGun = squad.armor && weaponCrewEntries(squad, ['at_gun', 'tank_gun']).length > 0;
    // ⚡ v13.267 (доктрина): броня без пехоты слепа — наводимся не только когда
    //    кончились снаряды, но и когда противник вообще не виден: зона наведения
    //    расширяет обзор (tacticalRevealVehicleAimZone) и «засекает» юниты.
    const blindArmor = squad.armor && !tacticalEnginePlayerSquads().some(t => alive(t) && targetVisible(t));
    if (reconGun && ((Number(squad.ammoOrdnance || 0) <= 0 && Number(squad.ammoSmall || 0) > 0) || blindArmor)) {
      if (aiVehicleAimRecon(squad, index)) stats.recon = (stats.recon || 0) + 1;
    }
    if (typeof tacticalAISupplyAction==='function' && tacticalAISupplyAction(squad,index)) stats.supply++;
    if (typeof tacticalAIReconAction==='function' && tacticalAIReconAction(squad,index)) stats.recon++;
    // ⚡ v13.257: радист с рацией и связью со штабом вызывает налёт по
    //    скоплению/окопу/брони игрока. Батарея должна быть свободна —
    //    правило то же, что у игрока (см. tacticalBatteryBusyReason).
    if (typeof tacticalAICallArtillery === 'function' &&
        tacticalAICallArtillery(squad, index, { side:'enemy', ai:true, squad, index })) stats.artillery=(stats.artillery||0)+1;
    // Стационарный ДОТ не может выполнять скрытный манёвр; не позволяем
    // доктрине «stealth» завершить его ход до выбора огневой цели.
    if (chooseDoctrine(squad) === 'stealth' && !(typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(squad))) {
      prepareStealthManeuver(squad, index);
      return;
    }
    // A loaded carrier's task is delivery, not spending its movement AP on MG fire.
    const delivering = squadRole(squad) === 'transport';
    let fired = 0;
    // Отказ одного действия (лимит ствола, сектор, БК) не завершает ход отряда:
    // это действие исключается, и ИИ пробует следующее лучшее.
    const refused = new Set();
    // ⚡ v13.264 (п.4 R1): танк наступления стреляет издали ОДИН раз за ход —
    //    дальше сближается (максимально), а не ведёт позиционную перестрелку.
    let distantArmorShots = 0;
    // ⚡ v13.229: машина и ДОТ стреляют без ОД — каждое оружие своим расчётом; лимит —
    //    готовность станций (1 атака орудия, 2 очереди пулемёта за фазу).
    const freeFire = typeof tacticalFreeStationFire === 'function' && tacticalFreeStationFire(squad);
    const maxActions = freeFire ? 8 : MAX_ACTIONS_PER_SQUAD;
    const canAct = () => freeFire || getTacticalSideAP(squad, 'enemy') > 0;
    while (!delivering && fired < maxActions && canAct() && !tacticalIsMeleeEngaged(squad)) {
      const shot = selectShot(squad, index, refused);
      if (!shot) break;
      // Стоящая машина обороны с запасом ОД сначала наводится (+1 башенному оружию).
      if (freeFire && squad.armor && !squad.movedThisTurn && chooseDoctrine(squad) === 'hold') aiVehicleHalt(squad, index, shot);
      // An attacking maneuver unit must not spend its last movement AP on
      // repeated distant volleys. Keep one legal approach step, then fire again.
      // ⚡ v13.257 (тактика п.1): ИИ НЕ РАССТРЕЛИВАЕТ ОД С ДИСТАНЦИИ.
      //    Раньше резерв на шаг сближения держался только при выстреле дальше
      //    3 гексов. Винтовочный залп с 7–8 гексов стоит 2 ОД и почти не попадает,
      //    но ИИ тратил на такие залпы все 6 ОД и весь бой стоял на месте —
      //    «толпа» была не в гексе, а в застывшем строю. Теперь резерв на шаг
      //    к своему рубежу держится всегда, пока отряд не дошёл до назначенного
      //    гекса подхода: сначала сближение, потом огонь с дистанции боя.
      if (battleIsAttacker() && ['rifle','sapper','recon','vehicle','transport'].includes(squadRole(squad))) {
        const plan = movementPlan(squad,index);
        const from = position(squad,'enemy');
        const goalKey = activePhasePlan && activePhasePlan.assignments &&
          activePhasePlan.assignments[index] && activePhasePlan.assignments[index].goalKey;
        const notAtGoal = !goalKey || from && from.key !== goalKey;
        if (plan && plan.path.length && from && notAtGoal) {
          const step = getMovementCost(squad,from.key,plan.path[0],false,getTacticalSideAP(squad,'enemy'));
          const shotCost = typeof attackPreviewCost === 'function' ? (attackPreviewCost(squad,shot.id) ?? 2) : 2;
          // ⚡ v13.264 (п.4 R1): бронированная машина — один дальний выстрел
          //    (≥4 гекса) на ход, затем сближение; остальным — резерв шага.
          const targetPos = shot.target ? position(shot.target, 'player') : null;
          const dist = from && targetPos ? hexGridDistance(from.col, from.row, targetPos.col, targetPos.row) : 0;
          if (squad.armor && dist >= 4) {
            // ⚡ v13.267 (доктрина бронетехники ИИ):
            //    • у противника не замечено ПТО/брони/гранат — держим дистанцию
            //      и обстреливаем пехоту издали, НЕ подпуская её на дистанцию
            //      броска гранат и кумулятивных ракет;
            //    • есть бронетехника — сближаемся ТОЛЬКО если пробития не хватает,
            //      иначе маневрируем/занимаем укрытие, оставаясь на дистанции;
            //    • замечено ПТО — при снарядах бьём расчёт издали (вариант 1),
            //      без снарядов — штурмуем орудие (вариант 2).
            const threat = aiVisibleEnemyThreat(squad);
            let maxDistant = 3;
            if (threat.armor && !aiArmorPenetrationEnough(squad, shot.target, dist)) maxDistant = 1;
            else if (threat.atGuns) {
              // Вблизи орудие быстрее и надёжнее раздавить, чем обстреливать его
              // на дистанции с переменным успехом — иногда идём на штурм, даже
              // когда снаряды есть (дистанция до ПТО невелика).
              const closeGun = Number.isFinite(threat.atGunDist) && threat.atGunDist <= 2;
              const stormChance = closeGun ? 0.35 : 0;
              if (Number(squad.ammoOrdnance || 0) <= 0 || (closeGun && Math.random() < stormChance)) maxDistant = 1;
            }
            if (distantArmorShots >= maxDistant) break; // хватит — манёвр/сближение
            distantArmorShots++;
          } else if (getTacticalSideAP(squad,'enemy') - shotCost < step) break;
        }
      }
      const result = runTacticalAIAction(squad, shot.targetIndex, shot.id, shot.extra);
      if (!result || !result.ok) {
        refused.add(shot.key);
        if (refused.size >= 4) break;
        continue;
      }
      stats.attacks++;
      fired++;
      if (shot.id === 'suppressiveFire') applyCoordinatedSuppression(squad, shot.target);
      if (!result.spentAP && !freeFire) break;
      if (!alive(squad) || tacticalIsMeleeEngaged(squad)) break;
    }
    if (alive(squad) && !tacticalIsMeleeEngaged(squad)) {
      // ⚡ v13.249 (замечание 2): враги обучения одиночного боя неподвижны —
      //    пропускаем движение (movementPlan/moveSquad/адреналин), но оставляем
      //    огонь (fire loop и followup-обстрел уже произошли/произойдут).
      const immobile = !!squad._trainingImmobile;
      const underGun = !immobile && aiShouldUseVehicleManeuvering(squad);
      let movedNow = false;
      if (!immobile) {
        if (underGun) squad.tacticalManeuveringThisPhase = true;
        let plan = movementPlan(squad, index);
        if (!plan && underGun) plan = movementPlan(squad, index, 'evasive');
        if (plan && plan.doctrine === 'fallback' && deployDefensiveSmoke(squad, index)) {
          stats.smoke++;
          plan = movementPlan(squad, index);
        }
        // ⚡ v13.257: наступление без превосходства — под дымом.
        if (plan && ['assault', 'encircle'].includes(plan.doctrine) && deployAssaultSmoke(squad, index)) stats.smoke++;
        movedNow = !!(plan && moveSquad(squad, index, plan));
        if (movedNow) stats.moves++;
        // ⚡ v13.257: разведка боем сработала — цель вскрыта. Отряд отходит:
        //    следующий шаг планируется как отход, а не как продолжение атаки.
        if (movedNow && plan.probe) {
          squad.tacticalAIProbeDoneTurn = Number(currentTurn) || 1;
          const revealed = tacticalEnginePlayerSquads().some(target => targetVisible(target)) ||
            tacticalEngineEnemySquads().some(other => other && other !== squad && other.detected === true);
          if (revealed) {
            squad.tacticalAIProbeRevealed = true;
            stats.recon = (stats.recon || 0) + 1;
            try { log(`👁️ «${squad.name}» провёл разведку боем — цель вскрыта, отряд отходит.`); } catch (e) {}
          }
        }
        tryAdrenalineStep(squad,index,stats);
        // БТР, который больше не может продвинуться к рубежу, высаживает десант на месте.
        disembarkBtrPassengerWhenUseful(squad, { force: delivering && !movedNow });
      }
      let followup = 0;
      while (followup < (freeFire ? 8 : 2) && canAct() && !tacticalIsMeleeEngaged(squad)) {
        const shot = selectShot(squad, index, refused);
        if (!shot) break;
        // ⚡ v13.229: после движения машина делает короткую остановку (3 ОД):
        //    огонь с −1 вместо −3 «с ходу». ⚡ v13.264 (п.4 R4): ПРОРЫВ —
        //    огонь без остановок: не тратим ход на наведение, бьём «с ходу».
        if (freeFire && squad.armor && squad.movedThisTurn && chooseDoctrine(squad) !== 'breakthrough') aiVehicleHalt(squad, index, shot);
        const result = runTacticalAIAction(squad, shot.targetIndex, shot.id, shot.extra);
        if (!result || !result.ok) { refused.add(shot.key); if (refused.size >= 4) break; continue; }
        if (!result.spentAP && !freeFire) break;
        stats.attacks++;
        if (shot.id === 'suppressiveFire') applyCoordinatedSuppression(squad, shot.target);
        followup++;
      }
      faceArmorThreat(squad, index);
    }
  }
  // ⚡ v13.229: «Остановка/наведение» машины ИИ (3 ОД хода) по гексу цели, если
  //    наведения на эту цель ещё нет и ОД хватает.
  function aiVehicleHalt(squad, index, shot) {
    if (!squad || !squad.armor || !shot || !shot.target || typeof tacticalVehicleHaltAt !== 'function') return false;
    // ⚡ v13.230: маневрирующая под огнём орудий машина не останавливается — стреляет с ходу.
    if (squad.movedThisTurn && squad.tacticalManeuveringThisPhase) return false;
    const cost = typeof VEHICLE_AIM_AP_COST !== 'undefined' ? VEHICLE_AIM_AP_COST : 6;
    if (getTacticalSideAP(squad, 'enemy') < cost) return false;
    const target = position(shot.target, 'player');
    const own = position(squad, 'enemy');
    if (!target || !own) return false;
    const aim = squad.vehicleAim;
    if (aim && aim.fromKey === own.key && typeof tacticalAimZoneKeys === 'function') {
      const night = typeof isNightTime === 'function' && isNightTime();
      if (tacticalAimZoneKeys(squad, own.key, night, tacticalEngineGrid(), typeof TACTICAL_MAP_SIZE === 'number' ? TACTICAL_MAP_SIZE : 20).includes(target.key)) return false;
    }
    const context = { side: 'enemy', ai: true, squad, index };
    if (!tacticalActionAllowed(squad, 'utility', true, context)) return false;
    return !!tacticalVehicleHaltAt(squad, target.key, context).ok;
  }
  // ⚡ v13.264 (п.4 R3): «наведение для разведки» — машина без орудийных
  //    снарядов наводится по ближайшей известной цели (видимый враг или свежий
  //    контакт), расширяя обзор зоны наведения. То же правило, что у
  //    aiVehicleHalt, но цель — РАЗВЕДКА, а не подготовка выстрела.
  function aiVehicleAimRecon(squad, index) {
    if (!squad || !squad.armor || squad.movedThisTurn) return false;
    const cost = typeof VEHICLE_AIM_AP_COST !== 'undefined' ? VEHICLE_AIM_AP_COST : 6;
    if (getTacticalSideAP(squad, 'enemy') < cost) return false;
    const own = position(squad, 'enemy');
    if (!own) return false;
    // Цель наведения: ближайший видимый противник, иначе ближайший свежий контакт.
    let hexKey = null;
    const visible = tacticalEnginePlayerSquads().filter(alive).map(t => ({ t, pos: position(t, 'player') })).filter(x => x.pos);
    if (visible.length) {
      visible.sort((a, b) => hexGridDistance(own.col, own.row, a.pos.col, a.pos.row) - hexGridDistance(own.col, own.row, b.pos.col, b.pos.row));
      hexKey = visible[0].pos.key;
    } else {
      const records = typeof tacticalRememberedContacts === 'function' ? tacticalRememberedContacts() : [];
      if (records.length) {
        records.sort((a, b) => hexGridDistance(own.col, own.row, a.col, a.row) - hexGridDistance(own.col, own.row, b.col, b.row));
        hexKey = records[0].key;
      }
    }
    if (!hexKey) {
      // ⚡ v13.267 (доктрина): совсем слепая машина наводится вперёд — к рубежу
      //    фазы, чтобы зоной наведения прочесать туман войны и засечь противника.
      const goalKey = activePhasePlan && activePhasePlan.assignments &&
        activePhasePlan.assignments[index] && activePhasePlan.assignments[index].goalKey;
      const grid = typeof tacticalEngineGrid === 'function' ? tacticalEngineGrid() : null;
      if (goalKey && goalKey !== own.key && (!grid || grid[goalKey])) hexKey = goalKey;
    }
    if (!hexKey) return false;
    // Наведение уже стоит на этом гексе — не тратим ОД повторно.
    const aim = squad.vehicleAim;
    if (aim && aim.fromKey === own.key && aim.hexKey === String(hexKey)) return false;
    if (aim && aim.fromKey === own.key && typeof tacticalAimZoneKeys === 'function') {
      const night = typeof isNightTime === 'function' && isNightTime();
      const zone = tacticalAimZoneKeys(squad, own.key, night, tacticalEngineGrid(), typeof TACTICAL_MAP_SIZE === 'number' ? TACTICAL_MAP_SIZE : 20);
      if (zone.includes(hexKey)) return false; // цель уже в зоне наведения — разведка состоялась
    }
    const context = { side: 'enemy', ai: true, squad, index };
    if (!tacticalActionAllowed(squad, 'utility', true, context)) return false;
    const res = tacticalVehicleHaltAt(squad, hexKey, context);
    return !!(res && res.ok);
  }
  // ⚡ v13.228: машина ИИ с остатком ОД разворачивается лбом к ближайшей
  //    обнаруженной противотанковой угрозе (орудие, ПТО, техника с пушкой),
  //    а не подставляет борт или корму, как раньше.
  function faceArmorThreat(squad, index) {
    if (!squad || !squad.armor || !alive(squad) || squad.isImmobilized ||
        typeof vehicleSetFacing !== 'function' || typeof tacticalHexInFireSector !== 'function' ||
        typeof TACTICAL_FIRE_SECTOR_OPTIONS === 'undefined') return false;
    const pos = position(squad, 'enemy');
    if (!pos) return false;
    const cost = typeof getActionCost === 'function' ? getActionCost(squad, 'turn') : 2;
    if (getTacticalSideAP(squad, 'enemy') < cost) return false;
    const threat = tacticalEnginePlayerSquads().map(t => ({ t, pos: targetVisible(t) && position(t, 'player') }))
      .filter(x => x.pos && weaponCrewEntries(x.t, ['at_gun', 'tank_gun']).length)
      .map(x => ({ ...x, d: hexGridDistance(pos.col, pos.row, x.pos.col, x.pos.row) }))
      .filter(x => x.d >= 1 && x.d <= 10).sort((a, b) => a.d - b.d)[0];
    if (!threat) return false;
    const facing = typeof vehicleFacingDir === 'function' ? vehicleFacingDir(squad) : squad.facing;
    if (facing && tacticalHexInFireSector(pos.key, threat.pos.key, facing, 120)) return false;
    const dir = TACTICAL_FIRE_SECTOR_OPTIONS.find(o => tacticalHexInFireSector(pos.key, threat.pos.key, o.id, 60)) ||
      TACTICAL_FIRE_SECTOR_OPTIONS.find(o => tacticalHexInFireSector(pos.key, threat.pos.key, o.id, 120));
    if (!dir || dir.id === facing) return false;
    const context = { side: 'enemy', ai: true, squad, index };
    if (!tacticalActionAllowed(squad, 'utility', true, context) || !spendTacticalSideAP(squad, cost, 'utility', context)) return false;
    vehicleSetFacing(squad, dir.id);
    log(`🧭 «${squad.name}» развернулся лбом к «${threat.t.name}».`);
    return true;
  }
  function considerEnemyFlare() {
    if (!appData || !appData.enemyFlareAvailable || Number(appData.enemyFlareTurn) !== (Number(currentTurn) || 1) ||
        typeof enemyFlare !== 'function') return false;
    const night = (typeof isNightTime==='function' && isNightTime()) || (appData.modifiers || []).some(m => m && m.active && /ночь/i.test(String(m.name || '')));
    const hasHeadquarters = (tacticalEngineEnemySquads()).some(s => alive(s) && squadRole(s) === 'headquarters');
    if (!night || !hasHeadquarters) return false;
    const stealthImportant = (tacticalEngineEnemySquads()).some(s => alive(s) && (s.hidden || s.camouflaged));
    if (stealthImportant) return false;
    const enemyPositions = (tacticalEngineEnemySquads()).filter(alive).map(s => position(s, 'enemy')).filter(Boolean);
    const evidence=(tacticalEngineMap().tacticalNoiseMarkers || []).some(m=>m && m.viewerSide==='enemy' && Number(m.expiresTurn)>=Number(currentTurn));
    const searchNeeded=!tacticalEnginePlayerSquads().some(targetVisible) && enemyPositions.length>0;
    if (!evidence && !searchNeeded) return false;
    try { enemyFlare(); return true; } catch (e) { return false; }
  }
  function runEnemyPhase() {
    if (!appData || !tacticalEngineMap() || !tacticalEngineGrid() || (appData.campaign && appData.campaign.online) ||
        getTacticalActiveSide() !== 'enemy') return { skipped: true };
    if (appData.currentBattleId && typeof placementPendingReason === 'function' && placementPendingReason()) {
      log('📍 Тактический ИИ ждёт завершения расстановки.');
      return { skipped: true };
    }
    const stats = { attacks: 0, moves: 0, recon: 0, flares: 0, smoke: 0, supply: 0 };
    // ⚡ v13.257 (итерация 10): журнал контактов обновляется в НАЧАЛЕ фазы:
    //    увиденное записывается, покинутое помечается потерянным.
    //    План фазы уже видит актуальные потери и может назначить прочёсывание.
    try {
      const known = updateTacticalKnownContacts();
      if (known) { stats.contacts = known.records; stats.contactsLost = known.lost; }
    } catch (e) { console.warn('Tactical AI contacts:', e && e.message); }
    if (considerEnemyFlare()) stats.flares++;
    if (typeof syncLiveMapSupplyPoints==='function') syncLiveMapSupplyPoints();
    const squads = tacticalEngineEnemySquads().slice();
    // ⚡ v13.231: ДОТ ночью пускает свою осветительную ракету (до бинокля — свет помогает обзору).
    if (!stats.flares) squads.some((s,i)=>alive(s) && typeof tacticalDotAIFlare==='function' && tacticalDotAIFlare(s,i) && ++stats.flares);
    // Reconnaissance benefits the whole side, even rifle squads processed before HQ.
    squads.forEach((s,i)=>{if (alive(s) && typeof tacticalAIReconAction==='function' && tacticalAIReconAction(s,i)) stats.recon++;});
    // ⚡ v13.257 (итерация 9): режим боя объявляется один раз за бой.
    try {
      const mode = tacticalBattleMode();
      const battleId = appData.currentBattleId || 'single';
      if (mode !== 'normal' && tacticalEngineMap() && tacticalEngineMap().tacticalDoctrineModeNotice !== battleId) {
        tacticalEngineMap().tacticalDoctrineModeNotice = battleId;
        log(mode === 'decisive'
          ? '🎯 Противник атакует решительно: давление без пауз и разведки боем.'
          : '🎯 Противник атакует осторожно: держит дистанцию и отходит при угрозе.');
      }
    } catch (e) {}
    const plan = buildPhasePlan(squads);
    log(`🤖 Тактический ИИ начинает фазу: общий план «${plan.maneuver}»${plan.focusTargetName ? `, главная цель — «${plan.focusTargetName}»` : ', обнаруженных целей нет'}.`);
    try {
      squads.forEach((squad, index) => {
        try { takeSquadTurn(squad, index, stats); }
        catch (error) { console.warn('Tactical AI squad turn:', squad && squad.name, error); log(`⚠️ Тактический ИИ: действие «${squad && squad.name || 'отряд'}» не удалось (${error.message || error}).`); }
      });
    } finally {
      activePhasePlan = null;
      // Ход отряда закончен — доктрина фазы больше не «его»: следующий отряд
      // считает свою, и никто не наследует чужое решение.
      beginDoctrineTurn(null);
    }
    log(`🤖 Фаза тактического ИИ завершена: действий огня ${stats.attacks}, перемещений ${stats.moves}, разведывательных действий ${stats.recon}, отправок за БК ${stats.supply}, перевязок ${stats.heals || 0}, подъёмов духа ${stats.morale || 0}, рывков ${stats.dashes || 0}, дымовых завес ${stats.smoke}, осветительных ракет ${stats.flares}.`);
    // ⚡ v13.216 (п.9): учёт бездействия — патовые бои завершаются отходом врага.
    try { if (typeof tacticalEnemyStalemateUpdate === 'function') tacticalEnemyStalemateUpdate(stats); } catch (e) { console.warn('stalemate update:', e && e.message); }
    try { saveData(); } catch (e) {}
    try { updateUI(); redrawMap(); } catch (e) {}
    return stats;
  }
  function scheduleEnemyPhase() {
    if (phaseRunning || !appData || !tacticalEngineMap() || (appData.campaign && appData.campaign.online) ||
        getTacticalActiveSide() !== 'enemy') return false;
    phaseRunning = true;
    const token = ++phaseToken;
    const battleId = appData.currentBattleId;
    const turn = Number(currentTurn) || 1;
    setTimeout(() => {
      if (token !== phaseToken) return;
      if (!appData || !tacticalEngineMap() || appData.currentBattleId !== battleId ||
          getTacticalActiveSide() !== 'enemy' || Number(currentTurn) !== turn ||
          (appData.campaign && appData.campaign.online)) {
        phaseRunning = false;
        return;
      }
      runEnemyPhase();
      phaseRunning = false;
      if (appData && tacticalEngineMap() && getTacticalActiveSide() === 'enemy' &&
          !(getTacticalBattleRecord() || {}).pausedForOrders) {
        nextTurn();
      }
    }, 40);
    return true;
  }
  function isPhaseRunning() { return phaseRunning; }

  root.tacticalEnemyAI = {
    runPhase: runEnemyPhase,
    // ⚡ v13.257 (итерация 13): высадка десанта публикуется для регрессии:
    //    правило «выход в сторону боя» проверяется поведением, а не по тексту кода.
    disembarkBtrPassengerWhenUseful,
    transportShouldDismount,
    schedulePhase: scheduleEnemyPhase,
    isPhaseRunning,
    selectShot,
    movementPlan,
    tryAdrenalineStep,
    buildPhasePlan,
    squadRole,
    chooseDoctrine,
    // ⚡ v13.257 (п.1/п.4): наружу — оценка боевой силы и выбор доктрины в
    //    обход кэша фазы, чтобы это можно было проверить поведенческим тестом.
    unitCombatPower: aiUnitCombatPower,
    localBalance: aiLocalBalance,
    chooseDoctrineNow,
    tacticalBattleMode,
    // ⚡ v13.257 (итерация 10): наружу — тактический журнал контактов.
    updateTacticalKnownContacts,
    tacticalRememberedContacts,
    tacticalSweepCandidate,
    tacticalSweepGoalHex,
    resetTacticalContactMemory,
    prepareStealthManeuver,
    deployDefensiveSmoke,
    faceArmorThreat,
    actionOptions,
    moveSquad,
    applyCoordinatedSuppression,
    considerEnemyFlare
  };
})(typeof window !== 'undefined' ? window : globalThis);
