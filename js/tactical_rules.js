// ⚡ BUILD-МАРКЕР: v13.292
// Shared rule helpers: placement geometry, meeting entries, directional sight.
function tacticalRuleNeighbors(key, size) {
  const [c,r] = String(key).split(',').map(Number);
  const offsets = r % 2 ? [[1,0],[1,1],[0,1],[-1,0],[0,-1],[1,-1]] : [[1,0],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1]];
  return offsets.map(([dc,dr]) => [c+dc,r+dr]).filter(([x,y]) => x>=0 && y>=0 && x<size && y<size).map(p => p.join(','));
}
const tacticalEdgeDistanceCache = new Map();
function tacticalEdgeDistances(size) {
  if (tacticalEdgeDistanceCache.has(size)) return tacticalEdgeDistanceCache.get(size);
  const distances = new Map(), queue = [];
  for (let r=0;r<size;r++) for(let c=0;c<size;c++) if(c===0||r===0||c===size-1||r===size-1) {
    const key=c+','+r; distances.set(key,0);queue.push(key);
  }
  for(let i=0;i<queue.length;i++) for(const key of tacticalRuleNeighbors(queue[i],size)) if(!distances.has(key)) {
    distances.set(key,distances.get(queue[i])+1);queue.push(key);
  }
  tacticalEdgeDistanceCache.set(size,distances);return distances;
}
function tacticalDefenderZoneKeys(size) {
  return [...tacticalEdgeDistances(size)].filter(([,distance]) => distance>3).map(([key]) => key);
}
function tacticalMeetingEntry(players, enemies, hexKey, turn, rng) {
  const [col,row] = String(hexKey).split(',').map(Number);
  const entrant = units => (units || []).find(u => u && Number(u.col)===col && Number(u.row)===row &&
    Number(u.opLastMoveTurn)===Number(turn) && Number.isFinite(u.prevCol) && Number.isFinite(u.prevRow) &&
    (u.prevCol!==col || u.prevRow!==row));
  const player=entrant(players), enemy=entrant(enemies);
  if(!player || !enemy) return null;
  return {battleMode:'meeting', firstSide:(rng || Math.random)()<0.5?'player':'enemy',
    entryDirs:{player:opDirectionBetween(col,row,player.prevCol,player.prevRow),enemy:opDirectionBetween(col,row,enemy.prevCol,enemy.prevRow)}};
}
function tacticalIsEngineer(unit) {
  return !!(unit && (unit.type==='engineer_platoon' || /сап[её]р/i.test(`${unit.name || ''} ${unit.opUnitName || ''}`) ||
    (unit.squads || []).some(s => /сап[её]р/i.test(String(s && s.name || '')))));
}
function tacticalRulePixel(key) {
  const [c,r]=String(key).split(',').map(Number);
  return {x:Math.sqrt(3)*(c+(r%2)/2),y:r*1.5};
}
function tacticalRuleAngle(fromKey,toKey) {
  const from=tacticalRulePixel(fromKey),to=tacticalRulePixel(toKey);
  return Math.atan2(to.y-from.y,to.x-from.x);
}
function tacticalAimZoneKeys(squad, fromKey, night, grid, size) {
  const aim=squad && squad.vehicleAim;
  if(!aim || !aim.hexKey || aim.fromKey!==String(fromKey) || !grid[aim.hexKey]) return [];
  const neighbors=tacticalRuleNeighbors(aim.hexKey,size).filter(key => grid[key]);
  if(!night) return [aim.hexKey,...neighbors];
  const axis=tacticalRuleAngle(fromKey,aim.hexKey);
  // Two wings, not the straight continuation: quantize the viewing axis and
  // select its two flanking forward neighbors (a symmetric night fan).
  const direction=Math.round(axis/(Math.PI/3));
  const angleError=(a,b) => Math.abs(Math.atan2(Math.sin(a-b),Math.cos(a-b)));
  const wings=[direction-1,direction+1].map(d => {
    const wanted=d*Math.PI/3;
    return neighbors.slice().sort((a,b) => angleError(tacticalRuleAngle(aim.hexKey,a),wanted)-angleError(tacticalRuleAngle(aim.hexKey,b),wanted))[0];
  }).filter(Boolean);
  return [...new Set([aim.hexKey,...wings])];
}
// ⚡ v13.271: главный калибр (at_gun/tank_gun) и спаренный пулемёт (coax)
//    бронемашины стреляют ТОЛЬКО по зоне наведения (см. tacticalAimZoneKeys).
function tacticalWeaponNeedsAimZone(weaponType, spec) {
  return weaponType === 'at_gun' || weaponType === 'tank_gun' ||
    !!(weaponType === 'mg' && spec && spec.role === 'coax');
}
function tacticalVehicleAimZoneCovers(squad, targetKey) {
  if (!squad || !targetKey) return true;
  if (typeof vehicleIsArmored === 'function' && !vehicleIsArmored(squad)) return true;
  if (typeof tacticalIsDotSquad === 'function' && tacticalIsDotSquad(squad)) return true;
  if (squad.fixedTacticalPosition) return true;
  const pos = typeof tacticalSquadHexPosition === 'function' ? tacticalSquadHexPosition(squad) : null;
  if (!pos || !pos.key) return true;
  const night = typeof isNightTime === 'function' && isNightTime() &&
    !(typeof tacticalIlluminationActive === 'function' && tacticalIlluminationActive());
  const keys = tacticalAimZoneKeys(squad, pos.key, night, appData.map.grid,
    typeof TACTICAL_MAP_SIZE === 'number' ? TACTICAL_MAP_SIZE : 20);
  return keys.includes(String(targetKey));
}
// ⚡ v13.271: навести машину на гекс цели — зона = гекс+соседи (день) или веер (ночь).
function tacticalAimVehicleAtTarget(squad, targetKey) {
  if (!squad || !targetKey) return false;
  const pos = typeof tacticalSquadHexPosition === 'function' ? tacticalSquadHexPosition(squad) : null;
  if (!pos || !pos.key) return false;
  squad.vehicleAim = { hexKey: String(targetKey), fromKey: String(pos.key), bonus: 1 };
  return true;
}
// ⚡ v13.271: расчёты орудий/миномётов/ПТО в укрытии (лес, кусты, окоп)
//    автоматически маскируются, пока не сдвинутся и не откроют огонь.
//    Станковые пулемёты и другое стрелковое оружие — не считаются.
function tacticalEmplacedGunCrew(squad) {
  if (!squad || squad.armor) return false;
  if (typeof mapActionHasCrewType !== 'function') return false;
  try { return !!mapActionHasCrewType(squad, ['at_gun', 'mortar', 'tank_gun']); }
  catch (e) { return false; }
}
function tacticalEmplacedCoverCell(cell) {
  if (!cell) return false;
  const hay = [String(cell.type || ''), ...(Array.isArray(cell.markers) ? cell.markers : [])].join(' ').toLowerCase();
  return /forest|bush|trench/.test(hay);
}
function tacticalRefreshEmplacedCamouflage() {
  const map = appData && appData.map;
  if (!map || !map.grid) return 0;
  let placed = 0;
  [(appData.squads || []), (map.enemySquads || [])].forEach(list => list.forEach(s => {
    if (!s || s.camouflaged || s.isDestroyed || s.isRetreated || s.isSurrendered) return;
    if (!tacticalEmplacedGunCrew(s)) return;
    if (s.movedThisTurn) return;
    if (typeof tacticalSquadHasFired === 'function' && tacticalSquadHasFired(s)) return;
    const pos = typeof tacticalSquadHexPosition === 'function' ? tacticalSquadHexPosition(s) : null;
    if (!pos || !tacticalEmplacedCoverCell(map.grid[pos.key])) return;
    s.camouflaged = true;
    s.detected = false;
    s.camouflagedAt = { turn: Number(currentTurn) || 1, hex: pos.key, emplaced: true };
    placed++;
  }));
  if (placed && typeof log === 'function') {
    try { log(`🎭 Расчёты орудий в укрытии (лес/кусты/окоп) замаскированы: ${placed}. Маскировка снимается при движении или стрельбе.`); } catch (e) {}
  }
  return placed;
}
// ⚡ v13.271: зона бинокля — та же схема, что и зона наведения техники:
//    день — гекс прицеливания + 6 соседей (7 гексов), ночь — веер из двух
//    крыльев относительно оси «наблюдатель → выбранный гекс» (3 гекса).
function binocularAimZoneKeys(fromKey, aimKey, night, grid, size) {
  if (!grid || !grid[aimKey]) return [];
  const neighbors = tacticalRuleNeighbors(aimKey, size).filter(key => grid[key]);
  if (!night) return [aimKey, ...neighbors];
  const axis = tacticalRuleAngle(fromKey, aimKey);
  const direction = Math.round(axis / (Math.PI / 3));
  const angleError = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
  const wings = [direction - 1, direction + 1].map(d => {
    const wanted = d * Math.PI / 3;
    return neighbors.slice().sort((a, b) =>
      angleError(tacticalRuleAngle(aimKey, a), wanted) - angleError(tacticalRuleAngle(aimKey, b), wanted))[0];
  }).filter(Boolean);
  return [...new Set([aimKey, ...wings])];
}
function tacticalVehicleHasRearMG(squad) {
  const weapons=typeof getFactionCrewWeapons==='function'?getFactionCrewWeapons(squad.faction)||[]:[];
  return (squad.crewInstances || []).some(ci => {
    if(!ci || ci.active===false || ci.status==='destroyed' || ci.status==='blinded')return false;
    const weapon=weapons.find(w => w.name===ci.weaponName);
    if(!weapon || weapon.type!=='mg')return false;
    const spec=typeof vehicleWeaponSectorSpec==='function'?vehicleWeaponSectorSpec(squad,ci.weaponName,'mg',ci):null;
    return (ci.sectorRole==='rear' || spec && spec.role==='rear') &&
      (ci.fighterIndices || []).some(i => squad.fighters && squad.fighters[i] && squad.fighters[i].hp>0 && !squad.fighters[i].isAway);
  });
}
function tacticalObserverCanSeeHex(squad, fromKey, targetKey, night, mapLike) {
  const map=mapLike || appData.map;
  const [c,r]=String(fromKey).split(',').map(Number),[tc,tr]=String(targetKey).split(',').map(Number);
  const distance=hexGridDistance(c,r,tc,tr);
  const vehicle=!!(squad.armor || squad.isVehicle || typeof vehicleFamilyFor==='function' && vehicleFamilyFor(squad));
  if(vehicle) {
    const index=['e','se','sw','w','nw','ne'].indexOf(vehicleFacingDir(squad));
    const axis=Math.max(0,index)*Math.PI/3;
    const relative=Math.abs(Math.atan2(Math.sin(tacticalRuleAngle(fromKey,targetKey)-axis),Math.cos(tacticalRuleAngle(fromKey,targetKey)-axis)));
    // Front and rear each cover a 120-degree arc, remaining directions are flanks.
    const front=relative<=Math.PI/3+1e-9, rear=relative>=2*Math.PI/3-1e-9;
    const range=front || rear && tacticalVehicleHasRearMG(squad) ? (night?3:5) : (night?1:2);
    const aimed=tacticalAimZoneKeys(squad,fromKey,night,map.grid,typeof TACTICAL_MAP_SIZE==='number'?TACTICAL_MAP_SIZE:20).includes(String(targetKey));
    if(distance>range && !aimed)return false;
  } else {
    const base=Math.max(1,Number(squad.visionRange)||6);
    if(distance>(night?Math.max(1,Math.floor(base/2)):base))return false;
  }
  if(typeof tacticalSmokeBlocksSight==='function' && tacticalSmokeBlocksSight(fromKey,targetKey,map))return false;
  return typeof tacticalHasLineOfSight!=='function' || tacticalHasLineOfSight({col:c,row:r},{col:tc,row:tr});
}
function tacticalTurretWeapon(squad, crew, weapon) {
  if(!squad || !squad.armor || !crew || !weapon || !Number(squad.armor.turret))return false;
  const spec=typeof vehicleWeaponSectorSpec==='function'?vehicleWeaponSectorSpec(squad,crew.weaponName,weapon.type,crew):null;
  const role=crew.sectorRole || spec && spec.role;
  if(['bow','rear','parallel'].includes(role))return false;
  return role==='coax' || ['at_gun','tank_gun'].includes(weapon.type);
}
function tacticalAimedWeaponBonus(squad, crew, weapon, targetKey) {
  if(!tacticalTurretWeapon(squad,crew,weapon) || !targetKey)return 0;
  // ⚡ v13.229: +1 за наведение — только у машины, которая в этой фазе стоит.
  //    После движения «Остановка/наведение» даёт огонь с короткой остановки (−1).
  if(squad.movedThisTurn)return 0;
  const pos=tacticalSquadHexPosition(squad);
  if(!pos)return 0;
  const night=typeof isNightTime==='function' && isNightTime() && !(typeof tacticalIlluminationActive==='function' && tacticalIlluminationActive());
  return tacticalAimZoneKeys(squad,pos.key,night,appData.map.grid,TACTICAL_MAP_SIZE).includes(String(targetKey)) &&
    tacticalObserverCanSeeHex(squad,pos.key,targetKey,night,appData.map)?1:0;
}
// ⚡ v13.227: зоны наведения ВСЕХ своих машин остаются подсвеченными, пока машина
//    не двинулась и не навелась заново (выбранная машина — ярче, остальные — бледнее).
function tacticalAimOverlayZones() {
  const map=appData && appData.map;
  if(!map || !map.grid)return [];
  const index=map.selectedMoveSquadIdx;
  const selected=(appData.squads || [])[index!=null?index:(typeof currentSquadIndex!=='undefined'?currentSquadIndex:-1)];
  const night=typeof isNightTime==='function' && isNightTime() && !(typeof tacticalIlluminationActive==='function' && tacticalIlluminationActive());
  const zones=[];
  (appData.squads || []).forEach(squad => {
    if(!squad || !squad.vehicleAim || squad.isDestroyed || squad.isRetreated)return;
    const pos=tacticalSquadHexPosition(squad);
    const keys=pos?tacticalAimZoneKeys(squad,pos.key,night,map.grid,typeof TACTICAL_MAP_SIZE==='number'?TACTICAL_MAP_SIZE:20):[];
    if(keys.length)zones.push({squad,keys,selected:squad===selected});
  });
  // ⚡ v13.271: подсветка зоны бинокля — та же схема, что и зона наведения.
  const __bz = map.binocularZone;
  if (__bz && Array.isArray(__bz.keys) && Number(__bz.expiresTurn) >= ((typeof currentTurn === 'number' && currentTurn) || 1)) {
    const __bKeys = __bz.keys.filter(k => map.grid[k]);
    if (__bKeys.length) zones.push({ squad: null, keys: __bKeys, selected: true });
  }
  return zones.sort((a,b)=>Number(a.selected)-Number(b.selected));
}
function drawTacticalAimOverlay(ctx,size) {
  const map=appData.map;
  const zones=tacticalAimOverlayZones();
  if(!zones.length)return;
  ctx.save();
  zones.forEach(zone => {
    const keys=new Set(zone.keys);
    ctx.fillStyle=zone.selected?'rgba(75,195,255,.25)':'rgba(75,195,255,.12)';
    ctx.strokeStyle=zone.selected?'#4bc3ff':'rgba(75,195,255,.65)';ctx.lineWidth=zone.selected?2:1.5;
    for(const center of map.centers || []) if(keys.has(center.key)) {
      ctx.beginPath();for(let i=0;i<6;i++) {const a=(60*i-30)*Math.PI/180;const x=center.x+size*Math.cos(a),y=center.y+size*Math.sin(a);if(i)ctx.lineTo(x,y);else ctx.moveTo(x,y);}
      ctx.closePath();ctx.fill();ctx.stroke();
    }
  });
  ctx.restore();
}

function tacticalFortifiedTarget(squad) {
  if(!squad)return false;
  if(squad.fixedTacticalPosition || squad.isDugIn || squad.inTrench || typeof tacticalIsDotSquad==='function' && tacticalIsDotSquad(squad))return true;
  const pos=typeof tacticalSquadHexPosition==='function'?tacticalSquadHexPosition(squad):null;
  const cell=pos && appData.map.grid[pos.key];
  return !!(cell && [cell.type,...cell.markers || []].some(value => /trenches|fortification|bunker/.test(String(value))));
}
function tacticalEngineerCardPriority(card) {
  const name=String(card && card.name || '');
  return /Термит/.test(name)?100:/РОКС/.test(name)?90:/Дымовые гранаты|Двойной БК/i.test(name)?20:0;
}

// Наведение раскрывает только наблюдаемую часть подсвеченной зоны. LOS/дым и
// маскировка остаются обязательными, как для обычного зрительного контакта.
// ⚡ v13.227: наведение действует, пока машина стоит на гексе, с которого навелась.
function tacticalVehicleAimActive(squad) {
  if(!squad || !squad.vehicleAim) return false;
  const pos=tacticalSquadHexPosition(squad);
  return !!(pos && squad.vehicleAim.fromKey===String(pos.key));
}
function tacticalRevealVehicleAimZone(squad) {
  const map = appData && appData.map, pos = squad && tacticalSquadHexPosition(squad);
  if (!map || !pos || !(appData.squads || []).includes(squad)) return [];
  const night = typeof isNightTime === 'function' && isNightTime() &&
    !(typeof tacticalIlluminationActive === 'function' && tacticalIlluminationActive());
  const keys = tacticalAimZoneKeys(squad,pos.key,night,map.grid,TACTICAL_MAP_SIZE)
    .filter(key => tacticalObserverCanSeeHex(squad,pos.key,key,night,map));
  const turn = (typeof currentTurn === 'number' && currentTurn) || 1;
  map.reconRevealedHexes = (map.reconRevealedHexes || []).filter(item => item && Number(item.expiresTurn) >= turn && !keys.includes(String(item.key)));
  keys.forEach(key => map.reconRevealedHexes.push({key,expiresTurn:turn+1}));
  const found = [];
  (map.enemySquads || []).forEach((enemy,index) => {
    if (!enemy || enemy.camouflaged || enemy.isDestroyed || enemy.isRetreated || enemy.isSurrendered ||
        ['destroyed','retreated','surrendered'].includes(enemy.status) || !(enemy.fighters || []).some(f => f && Number(f.hp)>0)) return;
    const target = getBattleSquadHex(map.grid,index,true);
    if (!target || !keys.includes(target.key)) return;
    enemy.hidden = false; enemy.detected = true; enemy.noiseMarker = false;
    if (typeof tacticalClearArmoredNoise === 'function') tacticalClearArmoredNoise(enemy);
    enemy.binocularsDetectedTurn = turn; found.push(index);
  });
  return found;
}

// ─────────── АВТОМАТИЧЕСКИЙ ПОРОГ УКРЫТИЯ (v13.281) ───────────
//
// Раньше порог попадания задавался полем ввода «Укрытие» (coverTarget/modalCover,
// 2–10): карта и модалка подставляли туда 6 + модификатор местности гекса цели,
// но игрок мог вручную выставить 2 и почти гарантированно попасть. С v13.281
// ручного ввода больше нет: порог всегда считается из текущей цели — база 6
// плюс укрытие её гекса (getTacticalCoverInfoForSquad), максимум 10.
// Формула совпадает с прежней авто-подстановкой карты/модалки и с расчётом ИИ.

// Инфо о цели текущей атаки: { mod, label, threshold } либо null, если цели нет.
function tacticalCoverTargetInfo() {
  try {
    const data = (typeof appData !== 'undefined' && appData) ? appData : null;
    const map = data && data.map;
    const grid = map && map.grid;
    if (!grid) return null;
    let targetIdx = -1;
    let targetSide = 'enemy'; // сторона ЦЕЛИ (не стреляющего)
    const mapIdx = map.attackTargetEnemyIdx;
    if (Number.isInteger(mapIdx) && mapIdx >= 0) {
      // Индекс относится к списку противника стреляющего отряда.
      targetIdx = mapIdx;
      let shooterSide = null;
      if (typeof mapActionSideOfSquad === 'function' && typeof currentSquad !== 'undefined' && currentSquad) {
        shooterSide = mapActionSideOfSquad(currentSquad);
      }
      if (!shooterSide && typeof currentSquad !== 'undefined' && currentSquad) {
        if (Array.isArray(data.squads) && data.squads.indexOf(currentSquad) >= 0) shooterSide = 'player';
        else if (Array.isArray(map.enemySquads) && map.enemySquads.indexOf(currentSquad) >= 0) shooterSide = 'enemy';
      }
      targetSide = shooterSide === 'enemy' ? 'player' : 'enemy';
    } else if (typeof document !== 'undefined' && document.getElementById) {
      // Модалка стрельбы: цель выбрана в списке (индекс в enemySquads).
      const sel = document.getElementById('modalTargetSelect');
      const v = sel ? parseInt(sel.value, 10) : NaN;
      if (Number.isInteger(v) && v >= 0) { targetIdx = v; targetSide = 'enemy'; }
    }
    if (targetIdx < 0 || typeof getTacticalCoverInfoForSquad !== 'function') return null;
    const info = getTacticalCoverInfoForSquad(grid, targetIdx, targetSide);
    if (!info) return null;
    const raw = Number(info.mod);
    const mod = Number.isFinite(raw) ? raw : 0;
    return { mod, label: info.label || '', threshold: Math.min(10, Math.max(2, 6 + mod)) };
  } catch (e) { return null; }
}

// Порог попадания d10 по текущей цели: 6 + укрытие гекса цели (2–10).
// Без выбранной цели (настольный порядок) — 6, как прежнее значение по умолчанию.
function tacticalAutoCoverThreshold() {
  const info = tacticalCoverTargetInfo();
  return info ? info.threshold : 6;
}

// Строка порога в модалке стрельбы (только чтение, ввода нет).
// ⚡ v13.281 (п.4): тип-осознанная строка — «Порог попадания: N = 6 + укрытие…»
//    для стрелкового семейства (плюс «Модификаторы → нужен d10 ≥ …»), фиксированные
//    пороги для орудий/рукопашной/зажигательного/ПТО; без типа — прежний текст.
//    Тип берётся из pendingAttack (глобал открытия модалки).
function tacticalCoverViewText(type) {
  if (type === undefined) type = (typeof pendingAttack !== 'undefined' && pendingAttack) || '';
  const info = tacticalCoverTargetInfo();
  const head = tacticalThresholdView(type, info);
  const breakdown = tacticalShotBreakdownText(type, null, info ? { info } : {});
  return breakdown ? `${head} · ${breakdown}` : head;
}

function updateModalCoverView() {
  try {
    if (typeof document === 'undefined' || !document.getElementById) return;
    const el = document.getElementById('modalCoverView');
    if (el) el.textContent = tacticalCoverViewText();
  } catch (e) {}
}

// ⚡ v13.281 (п.5а): состояние текущей атаки вместо DOM-полей.
//    Раньше дистанция жила в скрытом input #targetDistance (и дублировалась в
//    #modalDistance): её писали карт-экшен и ИИ-диспетчер, читали атаки — DOM
//    был шиной состояния. Теперь источник истины — tacticalAttackState; поле
//    ввода осталось только в модалке (#modalDistance, для игрока), его значение
//    переносится сюда в executeAttack.
var tacticalAttackState = { distance: 5 };
function setTacticalAttackDistance(d) {
  const v = Number(d);
  tacticalAttackState.distance = Number.isFinite(v) && v >= 0 ? v : 5;
  try {
    if (typeof document !== 'undefined' && document.getElementById) {
      const el = document.getElementById('modalDistance');
      if (el) el.value = String(tacticalAttackState.distance);
    }
  } catch (e) {}
}

// ─────────── ТОЧНОСТЬ БРОСКА И ПОРОГ ПО ТИПУ АТАКИ (v13.281, п.4) ───────────
//
// tacticalShotBaseAccuracy — ЕДИНЫЙ расчёт точности броска: число, которое
// складывается с d10 ДО морального подавления (tacticalMoraleIsSuppressed) и
// штрафа за дальность (tacticalDistancePenalty). Раньше каждая атака считала
// сама (attackSmallArms, sniperShot, suppressiveFire, fireDOTMG) — теперь
// атаки и UI (модалка стрельбы, предпросмотр «Перед атакой») читают один
// источник и не могут разойтись.
//
// type: 'smallArms' | 'suppressiveFire' | 'dotmg' | 'sniper' (нужен ctx.weapon).
// Возвращает { acc, shot, parts, flags }:
//   acc   — точность броска (прибавляется к d10);
//   shot  — модификатор скорострельности (для залпа и лога);
//   parts — строки для лога «🎯 Модификаторы» (формат прежний);
//   flags — { noPasaran, calvinist, suppressedPenalty }.
// Подсветка: модификатор «Ночи» снимает getScopedActiveModifiersForSquad
// (accuracyMod: 0 на 2 фазы ракеты) — хелпер ночь не правит (иначе был бы
// двойной эффект +1 вместо 0). Снайпер scoped не использует, поэтому штраф
// ночи считает сам: −1 в темноте, 0 под ракетой (v13.281). Рукопашная
// (meleeAttack) ночного штрафа не получает — вне хелпера, «Ночь» не читает.
function tacticalShotBaseAccuracy(squad, type, ctx) {
  ctx = ctx || {};
  const parts = [];
  const flags = {};
  let acc = 0, shot = 0;

  if (type === 'sniper') {
    // Снайпер: точность = оружие + горные охотники + штраф ночи (+ фланг),
    // подавление −2. Ночь: −1 в темноте; подсветка снимает (тот же свет,
    // что обнуляет «Ночь» в getScoped) — рукопашная такого штрафа не имеет.
    const w = ctx.weapon || null;
    const base = ((w && w.accuracyBonus) || 0) +
      (typeof mountainHuntersAccuracyBonus === 'function' && w ? mountainHuntersAccuracyBonus(squad, w) : 0);
    const flank = typeof getBicycleBlitzFlankBonus === 'function' ? getBicycleBlitzFlankBonus(squad) : 0;
    let night = 0;
    const nightMod = (typeof appData !== 'undefined' && appData
      && (appData.modifiers || []).find(m => m && m.name === 'Ночь' && m.active)) || null;
    if (nightMod) {
      const illum = typeof tacticalIlluminationActive === 'function'
        && tacticalIlluminationActive(typeof currentTurn !== 'undefined' ? currentTurn : undefined);
      if (!illum) night = nightMod.accuracyMod;
    }
    acc = base + night + flank;
    if (squad && squad.suppressed) { acc -= 2; flags.suppressedPenalty = true; }
    if (base) parts.push(`точность ${base > 0 ? '+' + base : base}`);
    if (night) parts.push(`ночь ${night}`);
    if (flank) parts.push(`фланговая атака +${flank}`);
    return { acc, shot, parts, flags };
  }

  // Стрелковое семейство: smallArms / suppressiveFire / dotmg.
  let activeMods = [];
  try {
    if (typeof getScopedActiveModifiersForSquad === 'function' && squad) {
      activeMods = getScopedActiveModifiersForSquad(squad) || [];
    }
  } catch (e) { activeMods = []; }
  const noPasaran = !!(squad && squad.effects && squad.effects['noPasarán'] &&
    squad.effects['noPasarán'].active && !squad.effects['noPasarán'].used);
  shot = activeMods.reduce((s, m) => s + ((m && m.shotMod) || 0), 0);
  acc = activeMods.reduce((s, m) => s + ((m && m.accuracyMod) || 0), 0);
  if (type === 'smallArms' && noPasaran) { shot += 1; acc -= 1; flags.noPasaran = true; }
  // ⚡ v13.281 (решение по подсветке): «Ночь» обнуляет сам getScoped
  //    (accuracyMod: 0 под ракетой) — отдельной правки в атаке нет:
  //    раньше smallArms/suppressive вычитали её второй раз (+1 вместо 0),
  //    dotmg — нет, и типы расходились.
  if (type === 'smallArms' && squad && squad.effects && squad.effects.calvinistAccuracy) {
    acc += 1;
    flags.calvinist = true;
  }
  if (squad && squad.suppressed && (type !== 'smallArms' || !noPasaran)) {
    acc -= 2;
    flags.suppressedPenalty = true;
  }
  if (acc) parts.push(`точность ${acc > 0 ? '+' + acc : acc}`);
  if (shot) parts.push(`скорострельность ${shot > 0 ? '+' + shot : shot}`);
  return { acc, shot, parts, flags };
}

// Порог попадания по типу атаки — ровно тот, что применяет сама атака.
// info — tacticalCoverTargetInfo() (для типа с автопорогом), иначе считается.
function tacticalThresholdView(type, info) {
  switch (type) {
    case 'ordnance':
      return 'Порог попадания: 7 — орудия/миномёты (укрытие не учитывается)';
    case 'melee':
      return 'Порог попадания: 5 — рукопашная (укрытие не учитывается)';
    case 'molotovCrew':
      return 'Порог: 5 попадание / 7 поджог — зажигательное (укрытие не учитывается)';
    case 'vehicle':
      return 'Порог ПТО: 4 открытая · +1 двигалась · +2 перекрытие → 6, оба условия → 7 (окоп против брони не считается)';
    case 'smallArms': case 'sniper': case 'suppressiveFire': case 'dotmg': {
      const cov = info || (typeof tacticalCoverTargetInfo === 'function' ? tacticalCoverTargetInfo() : null);
      if (!cov) return 'Порог попадания: 6 — цель не выбрана (открытая местность по умолчанию)';
      if (!cov.mod) return 'Порог попадания: 6 — открытая местность';
      return `Порог попадания: ${cov.threshold} = 6 + укрытие ${cov.mod} («${cov.label}»)`;
    }
    default: {
      // Прочие типы (vehicleAim и т.п.): прежний текст про укрытие цели.
      const cov = info || (typeof tacticalCoverTargetInfo === 'function' ? tacticalCoverTargetInfo() : null);
      if (!cov) return 'Укрытие цели: 6 — цель не выбрана (открытая местность по умолчанию)';
      if (!cov.mod) return `Укрытие цели: ${cov.threshold} — открытая местность`;
      return `Укрытие цели: ${cov.threshold} — «${cov.label}» +${cov.mod}`;
    }
  }
}

// Строка «Модификаторы: … → нужен d10 ≥ N» для модалки и предпросмотра.
// Порог/цель — из opts ({ threshold, info }); без них берётся текущая цель.
// Штраф за дальность НЕ входит (он зависит от оружия — его показывают отдельно).
function tacticalShotBreakdownText(type, squad, opts) {
  if (['smallArms', 'sniper', 'suppressiveFire', 'dotmg'].indexOf(type || '') < 0) return '';
  opts = opts || {};
  squad = squad || (typeof currentSquad !== 'undefined' ? currentSquad : null);
  if (!squad) return '';
  const ctx = {};
  if (type === 'sniper') {
    let weapon = null;
    try {
      const weapons = (typeof getFactionWeapons === 'function') ? (getFactionWeapons(squad.faction) || []) : [];
      const sniperF = (squad.fighters || []).find(f => f && f.hp > 0 && !f.isAway &&
        weapons.some(w => w.name === f.weapon && w.sniper));
      weapon = sniperF ? weapons.find(w => w.name === sniperF.weapon) : null;
    } catch (e) { weapon = null; }
    if (!weapon) return 'Снайпер: нет боеспособного снайпера с винтовкой — выстрел невозможен';
    ctx.weapon = weapon;
  }
  const threshold = opts.threshold || (opts.info && opts.info.threshold) ||
    (typeof tacticalAutoCoverThreshold === 'function' ? tacticalAutoCoverThreshold() : 6);
  const base = tacticalShotBaseAccuracy(squad, type, ctx);
  const morale = (typeof tacticalMoraleIsSuppressed === 'function' && tacticalMoraleIsSuppressed(squad)) ? 1 : 0;
  // effRoll = d10 + acc − мораль − дальность ≥ порог  →  d10 ≥ порог − acc + мораль.
  const need = threshold - base.acc + morale;
  const mods = base.parts.slice();
  if (morale) mods.push('мораль −1');
  const head = mods.length ? `Модификаторы: ${mods.join(', ')}` : 'Модификаторов нет';
  if (need > 10) return `${head} → нужен d10 ≥ ${need} — недостижимо`;
  if (need <= 1) return `${head} → попадание при любом броске (без штрафа за дальность)`;
  return `${head} → нужен d10 ≥ ${need} (без штрафа за дальность)`;
}
