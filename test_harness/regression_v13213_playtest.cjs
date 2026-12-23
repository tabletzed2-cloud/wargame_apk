'use strict';
// ⚡ v13.213: переработка карты «Анархисты» (автономные отряды без «Комиссара»)
// + проверка: тактический ИИ использует гранаты/связку гранат против бронетехники.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, SRC, sliceFunction, sliceConst, ROOT } = require('./extract.js');

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log(`✓ ${label}`); };

// ───────────── статические проверки ─────────────
{
  ok(/function tacticalSquadIsAnarchist/.test(SRC) && /function anarchistPlatoonTookCommissar/.test(SRC),
    'анархисты: определены проверка эффекта и проверка «Комиссара» во взводе');
  ok(/const count = Math\.min\(candidates\.length, 1 \+ \(candidates\.length > 1 && Math\.random\(\) < 0\.5 \? 1 : 0\)\);/.test(HTML) &&
     /const count = Math\.min\(allAIRF\.length, 1 \+ \(allAIRF\.length > 1 && Math\.random\(\) < 0\.5 \? 1 : 0\)\);/.test(HTML),
    'анархисты: эффект даёт 1–2 отряда (а не 20 % округлением)');
  ok(!/const count = Math\.ceil\((candidates|allAIRF)\.length \* 0\.2\);/.test(HTML),
    'анархисты: прежнее «20 % отрядов» убрано');
  ok((HTML.match(/штаб\|командир\|управлен/g) || []).length >= 2,
    'анархисты: штабы исключаются в обоих путях назначения карты');
  ok(/s\.anarchistAutonomous = true;/.test(HTML),
    'анархисты: автономные отряды помечаются флагом');
  ok(/1–2 отряда взвода \(кроме штаба\) становятся автономными/.test(fs.readFileSync(ROOT + '/js/cards.js', 'utf8')),
    'анархисты: описание карты обновлено (автономия, спецдействия, комиссар)');
  ok(!/function resolveAnarchistWildFire/.test(HTML),
    'анархисты: старый «хаотичный огонь 50 %» убран');
  ok(/__anxManual && \(\['move', 'shoot', 'melee'\]\.includes\(String\(action\)\)/.test(HTML) &&
     /String\(action\) === 'attack' && \(squad\.armor \|\| squad\.isVehicle\)/.test(HTML),
    'анархисты: игроку запрещены движение/стрельба/рукопашная (и орудие бронетехники)');
  ok(/Доступны только спецдействия \(гранаты, дымы\)\./.test(HTML),
    'анархисты: в отказе объяснено, что доступны спецдействия');
  ok(/const onlineStandalone = typeof onlineStandaloneSession === 'function' && onlineStandaloneSession\(\);[\s\S]{0,180}appData\.campaign\.online && !onlineStandalone/.test(SRC),
    'анархисты: автономия разрешена в отдельном онлайн-бою, но отключена в онлайн-кампании');
  ok(/function runAnarchistAction/.test(SRC) && /function runAnarchistMovement/.test(SRC) &&
     /function runAnarchistSquadTurn/.test(SRC) && /function anarchistActionOptions/.test(SRC),
    'анархисты: автономный ход (огонь → движение → огонь) реализован');
  ok(/function anarchistPlayerIsDefender/.test(SRC) && /сохраняя дистанцию для отражения атаки/.test(SRC),
    'анархисты: атакующие сближаются, защитники занимают укрытия и огневые позиции');
  ok(/if \(hasCommissioner\)[\s\S]*delete s\.effects\.anarchists/.test(HTML),
    'карта «Комиссар» отменяет «Анархистов» независимо от порядка применения карт');
  const cancelCtx = { console, Math, log: () => {} };
  vm.createContext(cancelCtx);
  vm.runInContext(sliceFunction(HTML, 'applyCardToPlatoon'), cancelCtx);
  const anarchist = { name: 'Стрелковое отделение', faction: 'A.I.R.F.', effects: { anarchists: true }, fighters: [{ hp: 3 }] };
  cancelCtx.unit = { name: 'AIRF 1-й взвод', cardSelection: { cards: [{ name: 'Комиссар' }, { name: 'Анархисты' }] } };
  cancelCtx.live = anarchist;
  vm.runInContext("applyCardToPlatoon({name:'Анархисты'},'A.I.R.F.',unit,[live],[],{})", cancelCtx);
  assert.equal(anarchist.effects.anarchists, undefined, 'если комиссар выбран, карта анархистов не должна назначать автономию');
  const dataSource = fs.readFileSync(ROOT + '/js/data.js', 'utf8');
  ok(/Пулемётный расчёт №5", templateName: "Пулеметный расчёт №2", icon: "images\/BeVe\/отделение пуль2\.jpg"/.test(dataSource),
    'у пулемётного отделения 2-го голландского взвода задана новая иконка');
}

// ───────────── живой тест: автономный ход + шлюз приказов игрока ─────────────
{
  const elements = {};
  const mkEl = id => (elements[id] = elements[id] || { id, value: '', style: {}, textContent: '', color: '' });
  const ctx = {
    tacticalAttackState: { distance: 5 },
    console: { log: () => {}, warn: () => {} },
    logs: [],
    log: s => ctx.logs.push(String(s)),
    document: { getElementById: id => mkEl(id) },
    updateUI: () => {}, saveData: () => {}, redrawMap: () => {},
    morale: 50, moraleSourceIdx: -1,
    __tacticalAIActionContext: null, __tacticalActionRefusal: null, __tacticalMovement: null,
    currentSquad: null, currentSquadIndex: 0,
    actionPoints: [{ ap: 6, maxAp: 6 }],
    getAP: () => 6,
    getTacticalActiveSide: () => 'player',
    getTacticalSideAP: () => 6,
    tacticalMaraudingBlocksAction: () => false,
    releaseStaleTacticalMovementLock: () => {},
    placementPendingReason: () => null,
    tacticalMoraleIsSuppressed: () => false,
    tacticalSquadIsSuppressed: () => false,
    tacticalIsMeleeEngaged: () => false,
    tacticalTargetInCurrentBattle: () => true,
    tacticalEnemyIsNeutralized: () => false,
    isBicycleTacticalSquad: () => false,
    isMotorcycleTacticalSquad: () => false,
    tacticalMeleeTarget: () => null,
    mapActionHasSniper: () => false,
    tacticalBtrCanFire: () => true,
    getFactionCrewWeapons: () => [],
    runAnarchistMovement: () => false,
  };
  vm.createContext(ctx);
  ['tacticalSquadIsAnarchist', 'anarchistPlatoonTookCommissar', 'anarchistActionOptions',
   'anarchistActionScore', 'anarchistSatchelExtra', 'runAnarchistAction', 'runAnarchistSquadTurn',
   'resolveAnarchistsAtTurnStart'].forEach(name => vm.runInContext(sliceFunction(HTML, name), ctx));
  vm.runInContext(sliceFunction(HTML, 'tacticalActionAllowed'), ctx);
  ctx.appData = {
    campaign: { online: false, opUnits: [{ name: 'Пехотный взвод АИРФ' }] },
    map: { grid: { '0,0': { squadIds: [0] }, '2,0': { enemySquadIds: [0] } },
      enemySquads: [{ name: 'Пехота BeVe', detected: true, fighters: [{ hp: 3 }], armor: null }] },
    squads: [{ name: 'Анархисты №1', effects: { anarchists: true }, opUnitName: 'Пехотный взвод АИРФ',
      faction: 'A.I.R.F.', ammoSmall: 4, grenades: 6, fighters: [{ hp: 3 }], actionsThisTurn: {}, detected: true }],
  };
  const shots = [];
  ctx.shots = shots;
  vm.runInContext(`
    var shots = shots;
    function mapActionAvailableTargetsForSide(idx, actionId, extra, side) {
      // как в игре: цели фильтруются по типу действия и дальности
      if (side !== 'player') return [];
      const def = mapActionDefById(actionId);
      if (!def) return [];
      const target = appData.map.enemySquads[0];
      const isVeh = !!(target && (target.armor || target.isVehicle));
      if (def.targets === 'vehicle' && !isVeh) return [];
      if (def.targets === 'infantry' && isVeh) return [];
      const dist = 2;
      if (def.maxDist !== undefined && dist > def.maxDist) return [];
      return [{ squad: target, idx: 0, evaluation: { ok: true, dist, cover: { mod: 0 } } }];
    }
    function mapActionDefById(id) {
      // зеркала MAP_ACTION_DEFS: цели и дальности как в игре
      const defs = {
        smallArms: { id: 'smallArms', targets: 'infantry' },
        suppressiveFire: { id: 'suppressiveFire', targets: 'infantry', maxDist: 8 },
        grenades: { id: 'grenades', targets: 'infantry', maxDist: 1 },
        satchel: { id: 'satchel', targets: 'vehicle', maxDist: 1 },
        atGrenade: { id: 'atGrenade', targets: 'vehicle', maxDist: 2 },
        melee: { id: 'melee', targets: 'infantry', maxDist: 0 },
      };
      return defs[id] || null;
    }
    function mapActionEvalTarget(def, shooterIdx, targetIdx, extra, side) {
      if (!def) return { ok: false, reason: 'нет действия' };
      const target = appData.map.enemySquads[targetIdx];
      const isVeh = !!(target && (target.armor || target.isVehicle));
      if (def.targets === 'vehicle' && !isVeh) return { ok: false, reason: 'цель — не техника' };
      if (def.targets === 'infantry' && isVeh) return { ok: false, reason: 'по технике так нельзя' };
      const dist = 2;
      if (def.maxDist !== undefined && dist > def.maxDist) return { ok: false, reason: 'далеко' };
      return { ok: true, dist, cover: { mod: 0 } };
    }
    function mapRunAttack(actionId, extra) {
      appData.map.lastAttackOutcome = { kind: 'smallArms', target: 'Пехота BeVe' };
      shots.push({ idx: currentSquadIndex, target: appData.map.attackTargetEnemyIdx, action: actionId });
    }
    getBattleSquadHex = (grid, index, isEnemy) => isEnemy ? { key: '2,0', col: 2, row: 0 } : { key: '0,0', col: 0, row: 0 };
  `, ctx);

  vm.runInContext('resolveAnarchistsAtTurnStart()', ctx);
  ok(ctx.shots.length >= 1 && ctx.shots[0].action === 'smallArms' && ctx.shots[0].target === 0,
    'анархисты: автономный отряд сам открыл огонь по видимой цели');
  ok(ctx.logs.some(l => l.includes('не подчиняется приказам и действует сам')),
    'анархисты: в журнале сообщено о самовольном действии отряда');

  // Шлюз приказов игрока (реальный tacticalActionAllowed)
  ctx.appData.map.attackTargetEnemyIdx = 0;
  const gate = expr => vm.runInContext(expr, ctx);
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'move', true)`) === false,
    'анархисты: движение игроком запрещено');
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'shoot', true)`) === false,
    'анархисты: обычная стрельба игроком запрещена');
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'melee', true)`) === false,
    'анархисты: рукопашная игроком запрещена');
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'utility', true)`) === true,
    'анархисты: спецдействие (дымы) игроку доступно');
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'attack', true)`) === true,
    'анархисты: гранаты/ПТ-гранаты игроку доступны (attack без брони)');
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'move', true, { side: 'player', ai: true })`) === true,
    'анархисты: собственная автономия (ИИ-контекст) шлюз не проходит');
  // Автономное движение по локу не блокируется
  vm.runInContext(`__tacticalMovement = { squadIndex: 0, internalSpend: true };`, ctx);
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'move', true)`) === true,
    'анархисты: самовольное движение по своему локу выполняется');
  vm.runInContext(`__tacticalMovement = null;`, ctx);

  // «Комиссар» во взводе отключает автономию
  ctx.appData.campaign.opUnits[0].cardSelection = { cards: [{ name: 'Комиссар' }] };
  const shotsBefore = ctx.shots.length;
  vm.runInContext('resolveAnarchistsAtTurnStart()', ctx);
  ok(ctx.shots.length === shotsBefore && !ctx.appData.squads[0].effects.anarchists && !ctx.appData.squads[0].anarchistAutonomous,
    'анархисты: «Комиссар» отменяет эффект, а не только отключает автономный ход');
  ok(gate(`tacticalActionAllowed(appData.squads[0], 'move', true)`) === true,
    'анархисты: после отмены эффекта игрок снова может отдавать обычные приказы');
}

// ───────────── атакующий анархист сближается, защитник занимает укрытие ─────────────
{
  const moved = [];
  const squad = { name: 'Анархисты', effects: { anarchists: true }, hexPos: [0, 0], fighters: [{ hp: 3 }] };
  const enemy = { name: 'Противник', detected: true, hexPos: [3, 0], fighters: [{ hp: 3 }] };
  const grid = { '0,0': { type: 'grass' }, '1,0': { type: 'grass' }, '0,1': { type: 'trenches' }, '3,0': { type: 'grass' } };
  const battle = { placement: { attackerSide: 'enemy' } };
  const ctx = { console, appData: { squads: [squad], map: { grid, enemySquads: [enemy], attackerSide: 'enemy' } },
    getTacticalBattleRecord: () => battle, getAP: () => 3,
    getBattleSquadHex: (g, i, isEnemy) => { const p = (isEnemy ? ctx.appData.map.enemySquads[i] : ctx.appData.squads[i]).hexPos; return { key: p.join(','), col: p[0], row: p[1] }; },
    getMovementCost: () => 1, getHexNeighbors: key => key === '0,0' ? ['1,0', '0,1'] : [],
    hexGridDistance: (a,b,c,d) => Math.max(Math.abs(a-c), Math.abs(b-d), Math.abs((a+b)-(c+d))),
    getTacticalCoverMod: type => type === 'trenches' ? 2 : 0,
    tacticalMoveAlongPath: (_i, path) => { moved.push(path[path.length - 1]); return true; },
    log: () => {}, __tacticalAIActionContext: null };
  vm.createContext(ctx);
  for (const name of ['anarchistPlayerIsDefender', 'runAnarchistMovement']) vm.runInContext(sliceFunction(SRC, name), ctx);
  assert.equal(ctx.anarchistPlayerIsDefender(), true);
  assert.equal(ctx.runAnarchistMovement(squad, 0), true);
  assert.equal(moved.pop(), '0,1', 'защитник выбирает окоп, а не сближается по открытой траве');
  battle.placement.attackerSide = 'player'; ctx.appData.map.attackerSide = 'player';
  assert.equal(ctx.anarchistPlayerIsDefender(), false);
  assert.equal(ctx.runAnarchistMovement(squad, 0), true);
  assert.equal(moved.pop(), '1,0', 'атакующий выбирает сближение с противником');
  console.log('✓ анархисты: атакующий движется к врагу, обороняющийся занимает укрытие');
}

// ───────────── проверка: ИИ использует гранаты/связку против бронетехники ─────────────
{
  const MA = fs.readFileSync(ROOT + '/js/map_actions.js', 'utf8');
  const N = 8;
  const neighbors = (c, r) => [[c+1,r],[c-1,r],[c,r+1],[c,r-1],[c+1,r-1],[c-1,r+1]]
    .map(([nc, nr]) => `${nc},${nr}`);
  const hexDist = (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y), Math.abs((a + b) - (x + y)));
  const mkCtx = ({ tankHex, infHex, grenades = 12, atRifle = 0, tankArmor = { side: 14, front: 14, rear: 8 } }) => {
    const tank = { name: 'Танк BeVe №1', faction: 'BeVe', detected: true, armor: tankArmor, isVehicle: true,
      fighters: [{ hp: 3 }], hexPos: tankHex.split(',').map(Number), actionsThisTurn: {} };
    const inf = { name: 'Пехотное отделение A.I.R.F.', faction: 'A.I.R.F.', detected: false,
      fighters: [{ hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }], hexPos: infHex.split(',').map(Number),
      grenades, atRifleGrenades: atRifle, ammoSmall: 0, ammoOrdnance: 0, actionsThisTurn: {}, tacticalAP: 2 };
    const grid = {};
    for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) grid[`${c},${r}`] = { type: 'grass' };
    grid[infHex] = { type: 'grass', enemySquadIds: [0] };
    grid[tankHex] = { type: 'grass', squadIds: [0] };
    const ctx = {
      console: { log: () => {}, warn: () => {} }, log: () => {},
      appData: { squads: [tank], map: { grid, enemySquads: [inf], attackerSide: 'player' },
        campaign: { online: false } },
      currentTurn: 1,
      getBattleSquadHex: (gridArg, index, isEnemy) => {
        const squad = (isEnemy ? ctx.appData.map.enemySquads : ctx.appData.squads)[index];
        return squad && { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] };
      },
      hexGridDistance: hexDist,
      getHexNeighbors: key => { const [c, r] = key.split(',').map(Number); return neighbors(c, r); },
      getMovementCost: () => 1,
      getTacticalCoverInfoForEnemy: () => ({ mod: 0 }),
      getTacticalCoverInfoForSquad: () => ({ mod: 0 }),
      getTacticalCoverMod: () => 0,
      tacticalBtrCanFire: () => true,
      tacticalIsMeleeEngaged: () => false,
      getTacticalSideAP: squad => Number(squad.tacticalAP) || 0,
      tacticalActionAllowed: () => true,
      spendTacticalSideAP: (squad, amount) => { if (squad.tacticalAP < amount) return false; squad.tacticalAP -= amount; return true; },
      getTacticalBattleRecord: () => null,
      mapActionHasSniper: () => false,
      mapActionCanUseCoordinatedBarrage: () => false,
      tacticalIsHeadquartersSquad: () => false,
      tacticalIsDotSquad: () => false,
      tacticalIsEngineer: () => false,
      tacticalStubbornAtStartingHex: () => false,
      tacticalFortifiedTarget: () => false,
      mapActionEnemyAlive: e => (e.fighters || []).filter(f => f && f.hp > 0).length,
      mapActionEnemyIsVehicle: e => !!(e.armor || e.isVehicle),
      mapActionEnemyIsDot: e => /дот|дзот|бункер/i.test(String(e.name || '')),
      mapActionHexDistance: (p1, p2) => hexDist(p1.col, p1.row, p2.col, p2.row),
      getFactionCrewWeapons: () => [],
      getWeaponShotCount: () => 0,
      getWeaponMaxShots: () => 1,
      getTacticalCrewWeaponRange: w => Number(w.effectiveRange || 99),
      tacticalSquadsDistance: (a, b) => hexDist(a.hexPos[0], a.hexPos[1], b.hexPos[0], b.hexPos[1]),
      tacticalRoundNumber: () => 1,
    };
    vm.createContext(ctx);
    vm.runInContext(MA.slice(MA.indexOf('var MAP_ACTION_DEFS = ['), MA.indexOf('function mapUndoButtonMarkup')), ctx);
    ['mapActionDefById', 'mapActionEvalTarget', 'mapActionAvailableTargetsForSide',
      'mapActionShooterCacheKey', 'mapActionBeginShooterCache', 'mapActionClearTargetCache']
      .forEach(name => vm.runInContext(sliceFunction(MA, name), ctx));
    // ⚡ кеш набора целей (тактика п.5) требует индекс гексов боя.
    const HEXSRC = fs.readFileSync(ROOT + '/js/hexmaps.js', 'utf8');
    vm.runInContext('var battleSquadHexIndexCache = new WeakMap();', ctx);
    ['battleSquadHexGridSignature', 'battleSquadHexIndex', 'getBattleSquadHex']
      .forEach(name => vm.runInContext(sliceFunction(HEXSRC, name), ctx));
    vm.runInContext(fs.readFileSync(ROOT + '/js/tactical_engine.js', 'utf8') + '\n' + fs.readFileSync(ROOT + '/js/tactical_ai.js', 'utf8'), ctx);
    return ctx;
  };
  const run = (ctx, expr) => vm.runInContext(expr, ctx);

  // Связка гранат по танку в соседнем гексе
  {
    const ctx = mkCtx({ tankHex: '2,0', infHex: '2,1' });
    const shot = run(ctx, `tacticalEnemyAI.selectShot(appData.map.enemySquads[0], 0)`);
    ok(shot && shot.id === 'satchel' && shot.targetIndex === 0,
      `ИИ-гранаты: против танка в соседнем гексе выбрана связка гранат (получено: ${shot && shot.id})`);
    ok(shot && Number(shot.extra) >= 2,
      `ИИ-гранаты: в связке несколько гранат по броне (extra=${shot && shot.extra})`);
  }
  // ПТ-граната (кумулятивная) по танку на дистанции 2
  {
    const ctx = mkCtx({ tankHex: '2,0', infHex: '2,2', grenades: 0, atRifle: 2 });
    const shot = run(ctx, `tacticalEnemyAI.selectShot(appData.map.enemySquads[0], 0)`);
    ok(shot && shot.id === 'atGrenade' && shot.targetIndex === 0,
      `ИИ-гранаты: кумулятивная винтовочная граната бьёт танк с 2 гексов (получено: ${shot && shot.id})`);
  }
  // Без гранат — связки нет; против пехоты ИИ гранаты бьёт по пехоте
  {
    const ctx = mkCtx({ tankHex: '2,0', infHex: '2,1', grenades: 0, atRifle: 0 });
    const shot = run(ctx, `tacticalEnemyAI.selectShot(appData.map.enemySquads[0], 0)`);
    ok(shot === null,
      'ИИ-гранаты: без гранат и ПТ-гранат против танка действие не выбирается (нет «пустого» штурма)');
  }
  // Шаблоны: у всех отрядов A.I.R.F. есть гранаты (потенциал связок)
  {
    const T = fs.readFileSync(ROOT + '/js/templates.js', 'utf8');
    const lines = T.split('\n').filter(l => l.includes('"A.I.R.F."') && /отделение|взвод/.test(l));
    const withG = lines.filter(l => /"grenades"\s*:\s*[1-9]/.test(l)).length;
    ok(lines.length > 0 && withG === lines.length,
      `ИИ-гранаты: у всех шаблонов отрядов A.I.R.F. есть гранаты (${withG}/${lines.length})`);
  }
}

console.log(`\nv13.213 anarchists + AI grenades regressions: ${passed} passed`);
