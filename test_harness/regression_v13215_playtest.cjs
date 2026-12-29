'use strict';
// ⚡ v13.215: волна плейтеста — 12 пунктов.
// 1 подрыв ДОТа в панели карты; 2 явный гекс контакта; 3 отступившие не в подкреплении;
// 4 мягче артиллерия; 5 разбитые взводы без иконок; 6 без ручного подавления;
// 7 отмена РОКС; 8 чистый текст отказа действия; 9 трупы не блокируют огонь;
// 10 разбитый враг не мешает ремонту линии; 11 расчёт взаимозаменяем на любом пути урона;
// 12 уведомление о выполненном приказе.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, SRC, sliceFunction, ROOT } = require('./extract.js');

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log(`✓ ${label}`); };
const MA = fs.readFileSync(ROOT + '/js/map_actions.js', 'utf8');
const PR = fs.readFileSync(ROOT + '/js/playtest_rules.js', 'utf8');
const PL = fs.readFileSync(ROOT + '/js/placement.js', 'utf8');

// ── (1) подрыв амбразуры/двери — кнопки в спецдействиях, панель карты их копирует ──
{
  ok(/onclick="sabotageDotEmbrasure\(\)"/.test(HTML) && /onclick="sabotageDotDoor\(\)"/.test(HTML),
    'п.1: кнопки «Подорвать амбразуру/дверь ДОТа» рендерятся в спецдействиях отряда');
  ok(/id="specialPanel"/.test(HTML) && /const specialDiv = document\.getElementById\('specialPanel'\);/.test(HTML),
    'п.1: кнопки попадают в панель #specialPanel');
  // ⚡ v13.304 (замечания 2–3): сводка «Дополнительные действия» как меню УБРАНА —
  //    кнопки из specialPanel и др. лежат плоско в основных действиях под картой.
  ok(/const sourceIds = \['shootingPanel', 'movementPanel', 'specialPanel', 'fieldVehiclePanel'\];/.test(MA) &&
     /map-action-extras/.test(MA) && !/Дополнительные действия и способности карт/.test(MA) &&
     !/createElement\('details'\)/.test(MA),
    'п.1/v13.304: панель «Поле боя» копирует кнопки из specialPanel плоско, без сворачиваемого меню');
  ok(/function sabotageDotEmbrasure\(\)/.test(HTML) && /function sabotageDotDoor\(\)/.test(HTML) &&
     /tacticalDisableDotEmbrasure\(/.test(HTML) && /dotDoorDestroyed/.test(HTML),
    'п.1: обработчики подрыва существуют и меняют состояние ДОТа');
}

// ── (2) явный battleHexKey на точках контакта ──
{
  const count = (SRC.match(/startTacticalBattle\(\[unit\], enemies[A-Za-z]*, \{ battleHexKey: `\$\{[^}]+\},\$\{[^}]+\}` \}\);/g) || []).length;
  // v13.216: +1 легитимная точка — отступившие вступают в бой на гексе отступления (п.6).
  ok(count === 11, `п.2: все точки контакта передают battleHexKey (10 прежних + 1 вход отступивших v13.216, найдено ${count})`);
  ok(!/startTacticalBattle\(\[unit\], enemies[A-Za-z]*\);/.test(HTML),
    'п.2: не осталось контактов без явного гекса');
  const anchor = sliceFunction(HTML, 'getTacticalBattleAnchor');
  ok(/const parts = requestedHexKey \? String\(requestedHexKey\)/.test(anchor),
    'п.2: якорь боя приоритизирует запрошенный гекс');
}

// ── (3) отступившие за край не попадают в лоток подкреплений ──
{
  const tray = sliceFunction(PL, 'placementTrayUnplacedSquads');
  ok(/!x\.s\.isRetreated && !x\.s\.isSurrendered && !x\.s\.isRouting/.test(tray) &&
     /x\.s\.status !== 'retreated' && x\.s\.status !== 'surrendered'/.test(tray),
    'п.3: лоток размещения исключает отступивших/сдавшихся/бегущих');
  // живой тест
  const ctx = { appData: { squads: [
    { name: 'Отступил за край', isRetreated: true, fighters: [{ hp: 2 }] },
    { name: 'Сдался', isSurrendered: true, fighters: [{ hp: 3 }] },
    { name: 'В строю на карте', fighters: [{ hp: 3 }] },
  ] } };
  ctx.placementBattleGrid = () => ({ '1,1': { squadIds: [2] } });
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(PL, 'placementTrayUnplacedSquads'), ctx);
  const trayList = vm.runInContext('placementTrayUnplacedSquads({}).map(x => x.s.name)', ctx);
  ok(Array.isArray(trayList) && trayList.length === 0,
    `п.3: отступившие/сдавшиеся отсутствуют в лотке, размещённый не дублируется (${JSON.stringify(trayList)})`);
}

// ── (4) артиллерия мягче ──
{
  ok(/const OP_ARTILLERY_ARMOR_DAMAGE_CHANCE = 0\.03;/.test(HTML),
    'п.4: шанс повреждения машины снарядом САУ 3 % (было 5 %)');
  // живой тест распределения бойцов
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalArtilleryFightersHit'), ctx);
  let maxHit = 0, sum = 0, N = 4000;
  for (let i = 0; i < N; i++) { const v = vm.runInContext('tacticalArtilleryFightersHit(false)', ctx); maxHit = Math.max(maxHit, v); sum += v; }
  ok(maxHit <= 2, `п.4: один снаряд задевает максимум 2 бойцов (максимум в серии ${maxHit})`);
  const avg = sum / N;
  ok(avg > 1.1 && avg < 1.5, `п.4: среднее ~1.4 по new-правилу (получено ${avg.toFixed(2)})`);
  let maxTrench = 0;
  for (let i = 0; i < N; i++) maxTrench = Math.max(maxHit, maxTrench, vm.runInContext('tacticalArtilleryFightersHit(true)', ctx));
  ok(maxTrench <= 2, `п.4: в окопах снаряд тоже задевает максимум 2 бойцов (${maxTrench})`);
}

// ── (5) разбитые взводы без иконок ──
{
  const draw = sliceFunction(HTML, 'drawOperationalUnits');
  ok(/unit\.isSurrendered \|\| unit\.isRetreated \|\| unit\.status === 'retreated' \|\| unit\.status === 'surrendered'\) return;/.test(draw),
    'п.5: drawUnit не рисует отступившие/сдавшиеся взводы');
}

// ── (6) без ручного подавления ──
{
  ok(!/function toggleSuppression\(\)/.test(HTML),
    'п.6: функция toggleSuppression удалена');
  ok((HTML.match(/onclick="toggleSuppression\(\)"/g) || []).length === 0,
    'п.6: кнопок-переключателей подавления больше нет');
  ok(/Подавлен огнём<\/button>/.test(HTML) && /disabled title="Подавлен огнём/.test(HTML),
    'п.6: осталась только неактивная плашка-индикатор «Подавлен огнём»');
  ok(/onclick="openTargetModal\('suppressiveFire'\)"/.test(HTML),
    'п.6: подавляющий огонь ПО ВРАГУ (боевое действие) сохранён');
}

// ── (7) отмена РОКС ──
{
  const cancel = sliceFunction(MA, 'mapCancelAction');
  ok(/appData\.map\.pendingFlamethrower = null;/.test(cancel),
    'п.7: mapCancelAction сбрасывает pendingFlamethrower');
  ok(/onclick="mapCancelAction\(\)"/.test(MA),
    'п.7: кнопка «✖ Отмена» в баннере РОКС вызывает mapCancelAction');
  // живой тест
  const ctx = { appData: { map: { pendingMapAttack: { type: 'smallArms' }, pendingFlamethrower: { squadIdx: 3 } } },
    mapActionInfo: () => {}, renderMapActionPanel: () => {}, redrawMap: () => {} };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(MA, 'mapCancelAction'), ctx);
  vm.runInContext('mapCancelAction()', ctx);
  ok(ctx.appData.map.pendingFlamethrower === null && ctx.appData.map.pendingMapAttack === null,
    'п.7: после «Отмены» режим струи РОКС сброшен');
}

// ── (8) чистый текст отказа действия ──
{
  const last = sliceFunction(MA, 'mapActionLastLogLine');
  ok(/lastElementChild/.test(last) && /last\.textContent/.test(last),
    'п.8: mapActionLastLogLine берёт текст последней записи');
  ok(/replace\(\/<\[\^>\]\*>\/g, ' '\)/.test(MA),
    'п.8: текст отказа действия очищается от разметки');
  // живой тест: журнал на <div>-записях
  const entries = ['первая запись', 'вторая запись', '🎯 последняя запись'];
  const ctx = {
    document: { getElementById: () => ({
      lastElementChild: { textContent: entries[2] },
      textContent: entries.join(' '),
    }) },
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(MA, 'mapActionLastLogLine'), ctx);
  ok(vm.runInContext('mapActionLastLogLine()', ctx) === '🎯 последняя запись',
    'п.8: из <div>-журнала берётся ровно последняя запись');
}

// ── (9) уничтоженные свои не блокируют огонь ──
{
  const evalFn = sliceFunction(MA, 'mapActionEvalTarget');
  ok(/squad\.status === 'destroyed'\) return false;/.test(evalFn) &&
     /if \(!\(squad\.fighters \|\| \[\]\)\.some\(f => f && Number\(f\.hp\) > 0\)\) return false;/.test(evalFn),
    'п.9: проверка «своих» в гексе цели пропускает уничтоженные отряды');
  // живой тест: враг + уничтоженный свой в одном гексе
  const N = 4;
  const mkCtx = ({ ownAlive }) => {
    const shooter = { name: 'Миномётчики', faction: 'A.I.R.F.', hexPos: [0, 0], fighters: [{ hp: 3 }], ammoOrdnance: 3, grenades: 0, crewInstances: [] };
    const corpse = { name: 'Уничтоженный отряд', isDestroyed: false, hexPos: [2, 0], fighters: [{ hp: 0 }] };
    const enemy = { name: 'Пехота BeVe', faction: 'BeVe', detected: true, hexPos: [2, 0], fighters: [{ hp: 3 }], armor: null };
    const grid = {};
    for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) grid[`${c},${r}`] = { type: 'grass' };
    const ctx = {
      console: { log: () => {}, warn: () => {} },
      appData: { map: { grid, enemySquads: [enemy] }, squads: [shooter, corpse] },
      getBattleSquadHex: (g, idx, isEnemy) => {
        const squad = isEnemy ? ctx.appData.map.enemySquads[idx] : ctx.appData.squads[idx];
        return squad && squad.hexPos ? { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] } : null;
      },
      hexGridDistance: (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y), Math.abs((a + b) - (x + y))),
      tacticalSmokeBlocksSight: () => false,
      getTacticalCoverInfoForSquad: () => ({ mod: 0 }),
      getTacticalCoverInfoForEnemy: () => ({ mod: 0 }),
      tacticalBtrCanFire: () => true,
      tacticalHasLineOfSight: () => true,
      thermiteEligibleTargets: () => [],
      tacticalIsMeleeEngaged: () => false,
      mapActionEnemyAlive: e => (e.fighters || []).filter(f => f && f.hp > 0).length,
      mapActionEnemyIsVehicle: e => !!(e.armor || e.isVehicle),
      mapActionEnemyIsDot: () => false,
      mapActionHexDistance: (p1, p2) => Math.max(Math.abs(p1.col - p2.col), Math.abs(p1.row - p2.row)),
    };
    if (!ownAlive) corpse.fighters[0].hp = 0;
    vm.createContext(ctx);
    ['mapActionEvalTarget', 'mapActionEnemyAlive', 'mapActionEnemyIsVehicle', 'mapActionEnemyIsDot'].forEach(name =>
      vm.runInContext(sliceFunction(MA, name), ctx));
    return ctx;
  };
  {
    const ctx = mkCtx({});
    const res = vm.runInContext(`mapActionEvalTarget({ id: 'grenades', targets: 'infantry', maxDist: 1 }, 0, 0, undefined, 'player')`, ctx);
    // гранаты maxDist 1, дистанция 2 — но причина отказа НЕ «свои в гексе»
    ok(!/свои/.test(String(res.reason)), `п.9: уничтоженный свой не блокирует (причина: «${res.reason}»)`);
  }
  {
    const ctx = mkCtx({});
    const res = vm.runInContext(`mapActionEvalTarget({ id: 'smallArms', targets: 'infantry' }, 0, 0, undefined, 'player')`, ctx);
    ok(res.ok === true, `п.9: стрельба по врагу в гексе с «трупом» своего разрешена (ok=${res.ok}, reason=${res.reason})`);
  }
  // живой живой друг в гексе цели по-прежнему блокирует
  {
    const ctx = mkCtx({});
    ctx.appData.squads[1] = { name: 'Живой друг', hexPos: [2, 0], fighters: [{ hp: 3 }] };
    vm.runInContext(sliceFunction(MA, 'mapActionEvalTarget'), ctx);
    const res = vm.runInContext(`mapActionEvalTarget({ id: 'smallArms', targets: 'infantry' }, 0, 0, undefined, 'player')`, ctx);
    ok(res.ok === false && /свои/.test(String(res.reason)),
      'п.9: живой свой отряд в гексе цели по-прежнему запрещает огонь');
  }
}

// ── (10) разбитый враг не мешает ремонту телефонной линии ──
{
  const contact = sliceFunction(PR, 'signalRepairContact');
  ok(/enemy\.isRetreated \|\| enemy\.status === 'retreated' \|\| enemy\.status === 'surrendered'/.test(contact),
    'п.10: signalRepairContact игнорирует отступивших/сдавшихся');
  // живой тест: «застрявший» разбитый отряд у маршрута ремонта не останавливает связистов
  const ctx = {
    appData: { campaign: { currentTurn: 3, enemyOpUnits: [
      { name: 'Разбитый взвод', isRetreated: true, col: 2, row: 1 },
      { name: 'Боевой взвод', col: 5, row: 5 },
    ] } },
    getOpHexDistance: (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y)),
    opLineOfSightBlocked: () => false,
    rollD10: () => 10,
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(PR, 'signalRepairContact'), ctx);
  const seen = vm.runInContext(`signalRepairContact({ col: 2, row: 0 }, appData.campaign.enemyOpUnits, 2, 0)`, ctx);
  ok(seen === null, `п.10: разбитый отряд у разрыва не считается угрозой (получено: ${seen && seen.name})`);
}

// ── (11) расчёт взаимозаменяем на любом пути урона ──
{
  const dmg = sliceFunction(MA, 'applyDamagePointsToEnemy');
  ok(/syncTacticalCrewSuccession\(enemy\)/.test(dmg),
    'п.11: applyDamagePointsToEnemy вызывает замену расчёта');
  // живой тест: наводчик погиб от стрелкового огня → заряжающий принял орудие
  const squad = { name: 'Миномётное отделение', faction: 'A.I.R.F.', isEnemy: false,
    fighters: [
      { name: 'Наводчик', hp: 1, maxHp: 3 },
      { name: 'Заряжающий', hp: 9, maxHp: 9 },
    ],
    crewInstances: [{ weaponName: 'Миномёт 81mm', uniqueKey: 'Миномёт 81mm_0', fighterIndices: [0, 1], active: true, deployed: true }] };
  const ctx = {
    console: { log: (m) => ctx.logs.push(String(m)) }, logs: [],
    log: (s) => ctx.logs.push(String(s)),
    appData: { map: { enemySquads: [], grid: {} }, squads: [squad] },
    getFactionCrewWeapons: () => [{ name: 'Миномёт 81mm', type: 'mortar' }],
    tacticalResolvePtoCrewLosses: () => {},
    tacticalApplyHeadquartersLossMoralePenalty: () => {},
    tacticalResolveLastBreath: () => {},
  };
  vm.createContext(ctx);
  ctx.appData.squads = [squad];
  ['mapActionCrewWeapons', 'mapActionSideOfSquad', 'mapActionTacticalSide', 'mapActionEnemyAlive']
    .forEach(name => vm.runInContext(sliceFunction(MA, name), ctx));
  vm.runInContext(sliceFunction(MA, 'applyDamagePointsToEnemy'), ctx);
  vm.runInContext(sliceFunction(HTML, 'syncTacticalCrewSuccession'), ctx);
  // стрелковый огонь «добивает» наводчика (1 ОЗ): применяем урон точками,
  // пока наводчик не погибнет (заряжающий с 9 ОЗ переживёт любые попадания)
  vm.runInContext(`
    for (let i = 0; i < 30 && appData.squads[0].fighters[0].hp > 0; i++) {
      const res = { damage: 0, killed: [], wounded: [], notes: [], vehicleResults: [], dotSkipped: [] };
      applyDamagePointsToEnemy(appData.squads[0], 1, res, { silent: true });
    }
  `, ctx);
  const ci = squad.crewInstances[0];
  ok(squad.fighters[0].hp === 0, 'п.11: наводчик погиб от урона');
  ok(Number(ci.fighterIndices[0]) === 1 && ci.gunnerIndex === 1,
    `п.11: заряжающий принял орудие (fighterIndices=${JSON.stringify(ci.fighterIndices)}, gunnerIndex=${ci.gunnerIndex})`);
  ok(ci.status !== 'destroyed' && squad.fighters[1].hp > 0,
    'п.11: орудие НЕ выведено из строя — расчёт продолжает стрелять');
  ok(ctx.logs.some(l => l.includes('принята на себя')),
    'п.11: замена расчёта отражена в журнале');
}

// ── (12) уведомление о выполненном приказе ──
{
  // прямой вызов processOrders() остался ровно один — внутри самой обёртки
  ok(/function processOrdersWithNotifications\(\)/.test(HTML) &&
     (HTML.match(/processOrdersWithNotifications\(\);/g) || []).length >= 2 &&
     (HTML.match(/\bprocessOrders\(\);/g) || []).length === 1,
    'п.12: обёртка уведомлений добавлена и подключена к вызовам processOrders');
  ok(/window\.toast\(msg, 'success'\)/.test(HTML) && /📋 Приказ выполнен/.test(HTML),
    'п.12: уведомление через toast + журнал');
  ok(/getOrderTypeLabel\(type\)/.test(HTML),
    'п.12: в уведомлении человекочитаемый тип приказа');
}

console.log(`\nv13.215 playtest wave regressions: ${passed} passed`);
