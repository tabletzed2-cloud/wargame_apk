'use strict';
// ⚡ v13.257: доктрины ИИ. Тест фиксирует правила, которые поставлены в код:
//   оперативный уровень — скученность, накрытые залпом гексы, зона ПТО,
//   огонь по готовности у артиллерии ИИ; тактический — сдерживание/отход,
//   блокада выходов, вызов артиллерии через радиста.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { HTML, ROOT, sliceFunction, sliceConst } = require('./extract');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0, fail = 0;
function ok(value, name) {
  if (value) { pass++; console.log('✓ ' + name); }
  else { fail++; console.error('✗ ' + name); }
}

// ───────────────────────── оперативный уровень ─────────────────────────
function operationalContext() {
  const ctx = {
    console,
    appData: { campaign: { currentTurn: 3, opUnits: [], enemyOpUnits: [], opMapGrid: {}, enemyAIDoctrine: { mode: 'concealed_flank' } } },
    log: () => {}, saveData: () => {}, redrawOperationalMap: () => {},
    isStaticOpUnit: () => false,
    getOpHexDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    isArmoredUnit: unit => !!(unit && unit.armor),
    hasAtGunWeapons: unit => !!(unit && unit.atGun),
    operationalUnitInTacticalBattle: () => false,
    opLineOfSightBlocked: () => false,
    getOpPlannedMoveCost: () => 1,
    isHexInPlayableArea: () => true,
    getRouteToTarget: (a, b, c, d) => (a === c && b === d ? [] : [{ col: c, row: d }])
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const src = read('js/operational_ai.js');
  // Только доктринные функции: остальная часть модуля зависит от UI.
  ['operationalAIDoctrineStance', 'operationalAIHexFriendlyCount', 'operationalAIAdjacentFriendlyCount',
    'operationalAIHexUnderPlayerFire', 'operationalAIHexUnderPlayerGuns', 'operationalAIHexAcceptable',
    'operationalAIMarchSideStep', 'operationalAIEnsureStrategy',
    'operationalAIMove', 'operationalAIArtilleryFire', 'operationalAIUnitDistance',
    'operationalAIAmmoAllowsShot'].forEach(name => {
    try { vm.runInContext(sliceFunction(src, name), ctx); } catch (e) { console.error('load', name, e.message); }
  });
  vm.runInContext(sliceConst(src, 'OPERATIONAL_AI_CROWD_SOFT'), ctx);
  vm.runInContext(sliceConst(src, 'OPERATIONAL_AI_CROWD_HEAVY'), ctx);
  vm.runInContext(sliceConst(src, 'OPERATIONAL_AI_ARMOR_STANDOFF'), ctx);
  vm.runInContext('var opShootingState = { active: false };', ctx);
  return ctx;
}

{
  const ctx = operationalContext();
  const run = code => vm.runInContext(code, ctx);

  ok(run("operationalAIDoctrineStance({mode:'concealed_flank'}).stackComfort") === 2,
    'осторожное наступление: комфорт — 2 отряда на гексе (не запрет)');
  ok(run("operationalAIDoctrineStance({mode:'main_breakthrough'}).stackComfort") === 4,
    'решительное наступление: допускает плотный гекс');
  ok(run("operationalAIDoctrineStance({mode:'concealed_flank'}).stealth") === true,
    'осторожное наступление идёт скрытно');
  ok(run("operationalAIDoctrineStance({mode:'main_breakthrough'}).stealth") === false,
    'решительное наступление — параллельными маршрутами, без скрытности');

  // Скученность: два своих на гексе при осторожной доктрине — гекс закрыт.
  run("appData.campaign.enemyOpUnits=[{name:'A',col:5,row:5},{name:'B',col:5,row:5}]");
  ok(run("operationalAIHexAcceptable({name:'C'},5,5).ok") === true,
    'скученность больше не запрещает гекс: третий взвод может встать к своим');
  run("appData.campaign.enemyAIDoctrine={mode:'main_breakthrough'}");
  ok(run("operationalAIHexAcceptable({name:'C'},5,5).ok") === true,
    'решительная доктрина тоже не запрещает');

  // Гекс под залпом игрока — не цель марша.
  run("appData.campaign.enemyAIDoctrine={mode:'concealed_flank'};appData.campaign.enemyOpUnits=[];appData.campaign.opMapGrid['6,5']={types:['grass'],markers:[],areaFire:{owner:'player'}};");
  ok(run("operationalAIHexAcceptable({name:'C'},6,5).reason") === 'shelled',
    'накрытый артиллерией гекс не занимают');

  // Броня не подставляется под ПТО; пехота — может.
  run("appData.campaign.opMapGrid={};appData.campaign.opUnits=[{name:'ПТО',col:7,row:5,detected:true,atGun:true}];");
  ok(run("operationalAIHexAcceptable({name:'Танк',armor:{front:5}},8,5).reason") === 'guns',
    'танк не входит в зону ПТО (3 гекса)');
  ok(run("operationalAIHexAcceptable({name:'Танк',armor:{front:5}},12,5).ok") === true,
    'вне зоны ПТО танк идёт свободно');
  ok(run("operationalAIHexAcceptable({name:'Пехота'},8,5).ok") === true,
    'пехота под ПТО проходит — её задача подавить/обойти');
  run("appData.campaign.opUnits[0].detected=false;");
  ok(run("operationalAIHexAcceptable({name:'Танк',armor:{front:5}},8,5).ok") === true,
    'необнаруженное ПТО не сковывает танки');

  // Марш ИИ останавливается перед закрытым гексом.
  run(`
    appData.campaign.opUnits=[];
    var mover={name:'Танк',armor:{front:5},col:0,row:0,ap:9,type:'tank_platoon'};
    appData.campaign.enemyOpUnits=[mover,{name:'Свой',col:6,row:0},{name:'Свой2',col:6,row:0}];
    appData.campaign.enemyAIDoctrine={mode:'concealed_flank'};
    var moved = operationalAIMove(mover, [{col:5,row:0},{col:6,row:0}], {silent:true});
  `);
  ok(run('moved') === 2, 'марш проходит и на гекс со своими (там нет залпа)');
  // v13.257 (итерация 14): тот же гекс, но ПРОХОДОМ (6,0 — промежуточный).
  run(`
    var throughMove={name:'Танк',armor:{front:5},col:0,row:0,ap:9,type:'tank_platoon'};
    appData.campaign.enemyOpUnits=[throughMove,{name:'Свой',col:6,row:0},{name:'Свой2',col:6,row:0}];
    var throughSteps=operationalAIMove(throughMove, [{col:6,row:0},{col:7,row:0},{col:8,row:0}], {silent:true});
  `);
  ok(run('throughSteps') === 3 && run('throughMove.col') === 8,
    'через занятый своими гекс взвод ПРОХОДИТ, а не обходит его по кругу');
  ok(run('mover.col') === 6, 'взвод встаёт к своим, а не топчется рядом');
  run("var kept=operationalAIMove(mover, [{col:6,row:0}], {ignoreDoctrine:true});");
  ok(run('kept') === 1 && run('mover.col') === 6,
    'отступление/выход из боя идёт без ограничения на скученность');
}

{
  // Огонь по готовности артиллерии ИИ — только зона видимости и прямая видимость.
  const ctx = operationalContext();
  const run = code => vm.runInContext(code, ctx);
  run("function operationalFireAtWillRange(){return 3;}");
  run("function isMortarUnit(u){return /мином/i.test(String(u.name||''));}");
  run("function isMediumArtillery(u){return /мином|САУ/i.test(String(u.name||''));}");
  run("function hasAtGunWeapons(){return false;}");
  run("function mortarRoundsForUnit(u,n){return n;}");
  run('var salvoes=[];');
  run("function executeMortarSalvo(unit,targets,distance,rounds){ salvoes.push({target:targets[0].name,distance}); }");
  run("var art={name:'82-мм миномётная батарея',type:'mortar_battery',col:0,row:0};");
  ok(run("operationalAIArtilleryFire(art,[{name:'Цель 4',col:4,row:0,detected:true,fighters:[{hp:1}]}])") === false,
    'артиллерия ИИ не ведёт огонь по готовности на 4 гекса');
  ok(run("operationalAIArtilleryFire(art,[{name:'Цель 2',col:2,row:0,detected:true,fighters:[{hp:1}]}])") === true,
    'артиллерия ИИ бьёт по видимой цели в 3 гексах');
  ok(run('salvoes.length') === 1 && run("salvoes[0].target") === 'Цель 2', 'залп ушёл по ближней цели');
  run("art.firedThisTurn=false;opLineOfSightBlocked=f=>true;");
  ok(run("operationalAIArtilleryFire(art,[{name:'За дымом',col:1,row:0,detected:true,fighters:[{hp:1}]}])") === false,
    'без линии видимости артиллерия ИИ не стреляет');
}

// ───────────────────────── тактический уровень ─────────────────────────
function tacticalContext() {
  const ctx = {
    console,
    appData: { squads: [], map: { grid: {}, enemySquads: [], mapSize: 20 }, campaign: { active: true, opUnits: [], enemyOpUnits: [] } },
    currentTurn: 3,
    log: () => {},
    getTacticalSideAP: squad => Number(squad.tacticalAP) || 0,
    // Модуль берёт позицию через движок карты — стаб нужен и для поведенческих проверок.
    getBattleSquadHex: (grid, index, enemy) => {
      const squad = (enemy ? ctx.appData.map.enemySquads : ctx.appData.squads)[index];
      return squad && Array.isArray(squad.hexPos)
        ? { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] } : null;
    },
    getHexNeighbors: key => {
      const [c, r] = String(key).split(',').map(Number);
      return [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1], [c + 1, r - 1], [c - 1, r + 1]]
        .map(([x, y]) => `${x},${y}`);
    },
    tacticalActionAllowed: () => true,
    tacticalIsMeleeEngaged: () => false,
    tacticalIsDotSquad: () => false,
    tacticalIsEngineer: () => false,
    tacticalIsHeadquartersSquad: () => false,
    tacticalFortifiedTarget: () => false,
    tacticalStubbornAtStartingHex: () => false,
    getFactionCrewWeapons: () => [],
    hexGridDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    tacticalMapEdgeHexKeys: () => [],
    getTacticalCoverMod: () => 0,
    tacticalCreateSmokeCloud: () => ({ id: 'smoke' }),
    tacticalSmokeWindDestination: () => '3,3',
    rollD12: () => 5,
    tacticalRoundNumber: () => 2,
    getTacticalBattleRecord: () => ({ placement: { attackerSide: 'enemy' } })
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const src = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
  // Внутренние функции модуля живут в замыкании: подтягиваем выборочно.
  const expose = ['squadRole', 'squadStrength', 'squadMoraleRatio', 'aiLocalBalance', 'chooseDoctrine',
    'threatenedEnoughForHarassHold', 'deployAssaultSmoke', 'position', 'alive', 'targetVisible'];
  // ⚡ v13.257 (п.7): стойка теперь выбирается счётом, а не порядком if-ов.
  // Поэтому правила проверяются ПОВЕДЕНИЕМ: грузим настоящий модуль
  // целиком и спрашиваем доктрину у него. Регэкспы по тексту кода не годятся:
  // они падают при любой законной перестановке и не говорят, что ИИ делает.
  try { vm.runInContext(src, ctx); } catch (e) { console.error('load tactical_ai', e.message); }
  return { ctx, src, run: code => vm.runInContext(code, ctx) };
}
function tacticalUnit(name, coords, extra = {}) {
  return { name, hexPos: coords, detected: true, tacticalAP: 4, ammoSmall: 20,
    fighters: [{ hp: 2 }, { hp: 2 }], ...extra };
}
function tacticalScenario({ own, players, attackerSide = 'enemy', grid = {} }) {
  const { ctx, run } = tacticalContext();
  ctx.appData.map.attackerSide = attackerSide;
  // Сторону атаки модуль читает из записи боя — задаём её там же,
  // иначе сценарий обороны считался бы наступлением.
  ctx.getTacticalBattleRecord = () => ({ battleMode: 'normal', placement: { attackerSide } });
  ctx.appData.map.grid = grid;
  ctx.appData.map.enemySquads = [own];
  ctx.appData.squads = players;
  ctx.appData.map.mapSize = 20;
  return { ctx, run };
}

{
  const { src } = tacticalContext();
  {
    // Оборона, три отделения против одного нашего: превосходство видно,
    // и отряд выбирает сдерживание с отходом, а не героическую стойку.
    const own = tacticalUnit('Стрелковое отделение', [8, 8]);
    const { run } = tacticalScenario({ own, attackerSide: 'player', grid: { '8,8': { enemySquadIds: [0] } },
      players: [
        tacticalUnit('Пехота 1', [5, 5]), tacticalUnit('Пехота 2', [6, 6]),
        tacticalUnit('Пехота 3', [7, 7]), tacticalUnit('Танк 4', [7, 8])
      ] });
    ok(run('tacticalEnemyAI.chooseDoctrineNow(appData.map.enemySquads[0])') === 'delay',
      'обороняющийся при превосходстве противника сдерживает и отходит (delay)');
  }
  ok(/if \(squad\.tacticalEncircled && !pinnedByStubbornness/.test(src),
    'окружённый не прячется: прорыв или бой');
  ok(/return 'breakthrough';\n      return 'assault';/.test(src),
    'окружённый с потерями прорывается к краю карты');
  {
    // Пулемётчик под угрозой не уходит в общий отход (это был баг до итерации 2),
    // а держит наступающих огнём с места.
    const mg = tacticalUnit('Пулемётный расчёт', [5, 5]);
    const { run } = tacticalScenario({ own: mg, attackerSide: 'player', grid: { '5,5': { enemySquadIds: [0] }, '6,5': { squadIds: [0] } },
      players: [tacticalUnit('Пехота игрока', [6, 5])] });
    ok(run('tacticalEnemyAI.squadRole(appData.map.enemySquads[0])') === 'machineGun', 'роль расчёта определена как пулемётная');
    ok(run('tacticalEnemyAI.chooseDoctrineNow(appData.map.enemySquads[0])') === 'harass',
      'пулемёт придерживает наступающих огнём (harass) и не уходит в общий отход');
  }
  ok(/const harassBonus = action\.id === 'suppressiveFire' && localDoctrineForHarass\(squad\) \? 2\.4 : 0;/.test(src),
    'сдерживание предпочитает заградительный огонь');
  ok(/const finisherBonus = \['grenades', 'melee', 'satchel'\]\.includes\(action\.id\)/.test(src),
    'добивание: граната и штык по подавленному/окружённому противнику');
  ok(/function deployAssaultSmoke\(squad, index\)/.test(src) &&
    /if \(plan && \['assault', 'encircle'\]\.includes\(plan\.doctrine\) && deployAssaultSmoke\(squad, index\)\) stats\.smoke\+\+;/.test(src),
    'наступление без превосходства идёт под дымовой завесой');
  ok(/assignments\[unit\.index\] = \{ doctrine: 'siege', targetIndex: null, goalKey: goal\.key, siegeZone: entry\.zone \};/.test(src),
    'если игрок спрятался — ИИ перекрывает зоны отхода (siege)');
  ok(/const siegeZoneOf = \(key\) =>/.test(src),
    'зоны для блокады считаются внутри планировщика (без зависимости от порядка загрузки)');
  ok(/if \(doctrine === 'siege'\) score = -goalDistance \* 2\.4/.test(src),
    'блокада выводит отряды на краевые гексы своих зон');
  ok(/if \(typeof tacticalAICallArtillery === 'function' &&\n        tacticalAICallArtillery\(squad, index/.test(src),
    'тактический ИИ вызывает артиллерию через радиста');
  {
    // Цели не вскрыты — разведчик идёт пробным заходом, а не в штурм вслепую.
    const recon = tacticalUnit('Разведвзвод', [2, 2]);
    const { run } = tacticalScenario({ own: recon, grid: { '2,2': { enemySquadIds: [0] }, '9,9': { squadIds: [0] } },
      players: [tacticalUnit('Пехота игрока', [9, 9], { detected: false, hidden: true })] });
    ok(run('tacticalEnemyAI.squadRole(appData.map.enemySquads[0])') === 'recon', 'роль разведчика определена');
    ok(run('tacticalEnemyAI.chooseDoctrineNow(appData.map.enemySquads[0])') === 'probe',
      'разведка боем: пока цели не вскрыты, разведчик идёт пробным заходом (probe)');
  }
  ok(/if \(nearestThreat < 3\) return;\n        const before = allThreats.length/.test(src),
    'разведка боем не подходит к противнику ближе 3 гексов');
  ok(/squad\.tacticalAIProbeRevealed = true;/.test(src) && /if \(squad\.tacticalAIProbeRevealed && !pinnedByStubbornness/.test(src),
    'после вскрытия цели отряд отходит (fallback), а не стоит под огнём');
}

{
  // Блокада выходов на оперативно-тактическом стыке: 3 из 4 зон — окружение.
  const ctx = { console, appData: { squads: [], map: { grid: {}, enemySquads: [], mapSize: 20 }, campaign: {} }, log: () => {} };
  ctx.window = ctx;
  vm.createContext(ctx);
  const html = HTML;
  ['TACTICAL_SIEGE_ZONES', 'TACTICAL_SIEGE_ZONES_TO_ENCIRCLE'].forEach(name => vm.runInContext(sliceConst(html, name), ctx));
  ['tacticalSquadIsCombatCapable', 'tacticalLiveEncirclementContext', 'tacticalSiegeSectorOf',
    'tacticalSiegeEdgeZoneOf', 'tacticalSiegeBlockedZones', 'tacticalSideIsHiding',
    'tacticalSiegeEncirclementForSide'].forEach(name => {
    try { vm.runInContext(sliceFunction(html, name), ctx); } catch (e) { console.error('load', name, e.message); }
  });
  const grid = {};
  ctx.appData.squads = [{ name: 'Скрытый', hexPos: [5, 5], detected: false, fighters: [{ hp: 1 }] }];
  ctx.appData.map.enemySquads = [
    { name: 'Север', hexPos: [2, 0], detected: true, fighters: [{ hp: 1 }] },
    { name: 'Восток', hexPos: [19, 9], detected: true, fighters: [{ hp: 1 }] },
    { name: 'Юг', hexPos: [9, 19], detected: true, fighters: [{ hp: 1 }] }
  ];
  const place = (list, side) => list.forEach((squad, idx) => {
    const key = squad.hexPos.join(',');
    const cell = grid[key] || (grid[key] = {});
    (cell[side === 'enemy' ? 'enemySquadIds' : 'squadIds'] = cell[side === 'enemy' ? 'enemySquadIds' : 'squadIds'] || []).push(idx);
  });
  place(ctx.appData.squads, 'player');
  place(ctx.appData.map.enemySquads, 'enemy');
  ctx.appData.map.grid = grid;
  ctx.getBattleSquadHex = (g, index, enemy) => {
    const squad = (enemy ? ctx.appData.map.enemySquads : ctx.appData.squads)[index];
    return squad && { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] };
  };
  vm.runInContext('function getHexNeighbors(){return [];}', ctx);
  ok(vm.runInContext('tacticalSiegeEncirclementForSide("player").size', ctx) === 1,
    'скрытый отряд в блокировке при 3 из 4 перекрытых выходов');
  ctx.appData.map.enemySquads.pop();
  ok(vm.runInContext('tacticalSiegeEncirclementForSide("player").size', ctx) === 0,
    '2 из 4 перекрытых выходов — ещё не окружение');
}

// ───────────────────────── память об огне ─────────────────────────
{
  const vmCtx = { console, appData: { campaign: { currentTurn: 5, opUnits: [], enemyOpUnits: [] } },
    log: () => {}, getOpHexDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)) };
  vmCtx.window = vmCtx;
  vm.createContext(vmCtx);
  // ⚡ v13.257 (п.1 обзора): память об огне вынесена в js/operational_memory.js.
  const MEMORY = fs.readFileSync(path.join(ROOT, 'js/operational_memory.js'), 'utf8');
  vm.runInContext(sliceConst(MEMORY, 'OP_FIRE_MEMORY_TURNS'), vmCtx);
  ['noteEnemyAIFireMemory', 'enemyAIFireMemoryHexes', 'operationalAIHexNearRememberedFire']
    .forEach(name => vm.runInContext(sliceFunction(MEMORY, name), vmCtx));
  vm.runInContext(sliceFunction(HTML, 'opShotLinesCurrent'), vmCtx);
  const run = code => vm.runInContext(code, vmCtx);
  run("noteEnemyAIFireMemory({name:'ПТО', col:7, row:4});");
  ok(run('enemyAIFireMemoryHexes(4).length') === 1 && run("enemyAIFireMemoryHexes(4)[0].key") === '7,4',
    'огонь игрока запоминается как огневая точка');
  ok(run('operationalAIHexNearRememberedFire(8,4,2,3)') === true,
    'броня видит подозрительную огневую точку рядом');
  ok(run('operationalAIHexNearRememberedFire(15,4,2,3)') === false,
    'далеко от памяти об огне гекс считается спокойным');
  run("appData.campaign.currentTurn = 12;");
  ok(run('enemyAIFireMemoryHexes(4).length') === 0,
    'память об огне стареет и не висит вечно');
  run("appData.campaign.currentTurn = 5; noteEnemyAIFireMemory({name:'ПТО', col:7, row:4});");
  ok(run('OP_FIRE_MEMORY_TURNS') === 4, 'срок памяти — 4 оперативных хода');
}

// ── операционка п.2 (итерация 18): рассредоточенный подход к цели ──
{
  const ctx = operationalContext();
  ctx.getOpHexNeighbors = (col, row) => [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]
    .map(([dc, dr]) => ({ col: Number(col) + dc, row: Number(row) + dr }));
  ctx.operationalAIEnsureStrategy = () => ({ mode: 'concealed_flank' });
  ctx.getRouteToTarget = (a, b, c, d) => (a === c && b === d ? [] : [{ col: c, row: d }]);
  const run = code => vm.runInContext(code, ctx);
  ctx.operationalAIRoleCanAdvance = () => true;
  ctx.isArmoredUnit = () => false;
  vm.runInContext(sliceFunction(read('js/operational_ai.js'), 'operationalAISpreadDestinations'), ctx);
  vm.runInContext(sliceFunction(read('js/operational_ai.js'), 'operationalAIChooseTarget'), ctx);
  // Взводы планируются ПО ОЧЕРЕДИ и занимают выбранный гекс, как в бою:
  //    следующий видит, что место занято, и берёт соседнее.
  const plan = units => {
    run(`appData.campaign.enemyOpUnits = ${JSON.stringify(units)};`);
    return units.map((unit, i) => {
      const choice = JSON.parse(vm.runInContext(
        `JSON.stringify(operationalAIChooseTarget(appData.campaign.enemyOpUnits[${i}], {visible:[{name:'Цель',col:8,row:5,detected:true,isDestroyed:false}],objectives:[],remembered:[]}, {role:'infantry',objectiveId:'main-0'}))`,
        ctx));
      if (!choice) return null;
      run(`appData.campaign.enemyOpUnits[${i}].col = ${Number(choice.destCol)}; appData.campaign.enemyOpUnits[${i}].row = ${Number(choice.destRow)};`);
      return { unit: unit.name, dest: `${choice.destCol},${choice.destRow}`, ring: choice.destRing };
    });
  };
  // Шесть взводов на одном гексе получают РАЗНЫЕ гексы: цель и её окружение.
  const units = Array.from({ length: 6 }, (_, i) => ({ name: 'Взвод ' + i, col: 2, row: 5, type: 'infantry_platoon', ap: 9 }));
  const placed = plan(units);
  const spots = new Set(placed.map(p => p && p.dest));
  ok(placed.every(Boolean), 'у каждого взвода есть куда идти');
  ok(spots.size >= 3, `подход рассредоточен: ${spots.size} разных гекса вместо одной точки (${[...spots].join(' | ')})`);
  ok(placed.filter(p => p.dest === '8,5').length <= 1, 'на гекс цели приходит один взвод, остальные — на соседние');
  ok(placed.some(p => p.ring === 1), 'соседние гексы цели используются как места подхода');
  // Скученность на самом гексе цели: второй взвод идёт в окружение.
  const one = plan([{ name: 'Взвод A', col: 7, row: 5, type: 'infantry_platoon', ap: 9 },
    { name: 'Взвод B', col: 7, row: 4, type: 'infantry_platoon', ap: 9 },
    { name: 'Взвод C', col: 7, row: 6, type: 'infantry_platoon', ap: 9 },
    { name: 'Свой на цели', col: 8, row: 5, type: 'infantry_platoon', ap: 0 }]);
  ok(one[0].dest !== '8,5', 'занятый своим гекс цели больше не выбирается всеми подряд');
}

console.log(`\nv13.257 AI doctrines: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
