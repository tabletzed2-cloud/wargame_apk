'use strict';
// ⚡ v13.257 (итерация 13): два дефекта, найденные прогоном браузерного набора
// после переделки выбора доктрины (п.7). Оба воспроизводились на реальном
// движке и оба ломали поведение ИИ на карте, а не только тест.
//
//   1. Правило скученности (не больше 2–3 взводов на гекс) применялось к
//      ПОДБОРУ ДЕСАНТА, а не к маршу. Пункт сбора пехоты переполнен по
//      определению, поэтому БТР никогда не подъезжал и никого не сажал:
//      вся механизированная пехота противника оставалась без транспорта.
//   2. Десант высаживался ровно на гекс машины. Если БТР вставал сбоку от
//      цели, пехота теряла фазу на шаг обратно к бою.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const failed = [];
function test(name, fn) {
  try { fn(); pass++; console.log('✓', name); }
  catch (e) { failed.push(`${name}: ${e.message}`); console.log('✗', name, '-', e.message); }
}


// Срез функции по имени (файл грузится строкой, а не через extract.js).
function sliceFunctionText(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start > 0, `${name} не найдена`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${name}: нет закрывающей скобки`);
}

// ── песочница оперативного уровня ──
function operationalContext({ units, enemies }) {
  const campaign = {
    active: true, online: false, currentTurn: 3, opMapGrid: {},
    opUnits: [], enemyOpUnits: units,
    enemyAIDoctrine: { version: 1, faction: 'A.I.R.F.', strategyId: 'test', mode: 'defense', plan: {} }
  };
  const moved = [];
  const ctx = {
    console, appData: { campaign },
    OP_MAP_COLS: 20, OP_MAP_ROWS: 15,
    isOfflineCampaignAIEnabled: () => true,
    getOpHexDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    getOpPlannedMoveCost: () => 1,
    // Маршрут идёт сначала по строке, потом по колонке: так цель (3,12) не
    // даёт промежуточного гекса 3,11, который сам по себе «занят».
    getRouteToTarget: (col, row, toCol, toRow) => {
      const route = [];
      let c = col, r = row;
      while (c !== toCol || r !== toRow) {
        if (r !== toRow) r += r < toRow ? 1 : -1;
        else c += c < toCol ? 1 : -1;
        route.push({ col: c, row: r });
      }
      return route;
    },
    operationalAIMove: (unit, route) => {
      moved.push({ unit: unit.name, route: route.map(h => `${h.col},${h.row}`) });
      // ⚡ v13.257 (итерация 15): скученность больше не запрет — заезд к пункту сбора
      //    блокирует только реальная угроза (гекс под залпом).
      for (const hex of route) {
        // В песочнице функция живёт на глобальном объекте, а не в замыкании заглушки.
        const verdict = ctx.operationalAIHexAcceptable(unit, hex.col, hex.row);
        if (!verdict.ok) { moved[moved.length - 1].blocked = verdict.reason; return 0; }
        unit.col = hex.col; unit.row = hex.row;
      }
      return route.length;
    },
    operationalAIHexAcceptable: () => ({ ok: true, reason: '' }),
    operationalUnitInTacticalBattle: () => false,
    isOpUnitWipedOut: () => false,
    getFactionCrewWeapons: () => [],
    tacticalPackBtrPassengers: () => true,
    log: () => {}, saveData: () => {}, redrawOperationalMap: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const src = fs.readFileSync(path.join(ROOT, 'js', 'operational_ai.js'), 'utf8');
  // Загружаем только функцию транспорта: остальной модуль требует UI.
  // ⚡ v13.257 (итерация 18, оп.п.3): высадка десанта — отдельная функция.
  vm.runInContext(sliceFunctionText(src, 'operationalAIDisembarkPassenger'), ctx);
  const start = src.indexOf('function operationalAIProcessBtrTransports(');
  assert.ok(start > 0, 'operationalAIProcessBtrTransports не найдена');
  let depth = 0, end = start;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
  }
  vm.runInContext(src.slice(start, end), ctx);
  return { ctx, campaign, moved };
}

const passenger = (name, col, row) => ({ name, type: 'infantry_platoon', faction: 'A.I.R.F.',
  col, row, ap: 4, squads: [{ name: 'отделение', faction: 'A.I.R.F.', fighters: [{ hp: 3 }, { hp: 3 }] }] });
const carrier = (col, row) => ({ name: 'Отряд БТР (5шт)', type: 'btr_platoon', faction: 'A.I.R.F.',
  col, row, ap: 4, isGroup: true, vehicleList: [1, 2, 3, 4, 5].map(i => ({ name: `БТР №${i}`, fighters: [{ hp: 2 }] })) });

test('погрузка: переполненный гекс сбора не блокирует заезд БТР', () => {
  // Четыре своих на одном гексе — предел доктрины (2–3) превышен вдвое.
  const units = [carrier(1, 11), passenger('1-й взвод', 3, 12), passenger('2-й взвод', 3, 12),
    passenger('3-й взвод', 3, 12), passenger('4-й взвод', 3, 12)];
  const { ctx, campaign } = operationalContext({ units });
  ctx.operationalAIProcessBtrTransports();
  const btr = campaign.enemyOpUnits[0];
  assert.equal(`${btr.col},${btr.row}`, '3,12', 'БТР обязан подъехать к десанту, несмотря на скученность');
  assert.ok(btr.embarkedUnit, 'после заезда десант садится в машину');
});

test('погрузка не игнорирует артобстрел: под залпом БТР не едет', () => {
  // Пункт сбора накрыт огнём игрока — это не скученность, а смерть.
  const units = [carrier(1, 11), passenger('1-й взвод', 3, 12)];
  const { ctx, campaign } = operationalContext({ units });
  ctx.operationalAIHexAcceptable = () => ({ ok: false, reason: 'shelled' });
  ctx.operationalAIProcessBtrTransports();
  const btr = campaign.enemyOpUnits[0];
  assert.equal(`${btr.col},${btr.row}`, '1,11', 'машина остаётся вне накрытого гекса');
  assert.equal(btr.embarkedUnit, undefined, 'и никого не сажает под огнём');
});

test('десант садится только когда машина на том же гексе', () => {
  const own = carrier(3, 12);
  const foot = passenger('1-й взвод', 3, 12);
  const { ctx, campaign } = operationalContext({ units: [own, foot] });
  ctx.operationalAIProcessBtrTransports();
  const btr = campaign.enemyOpUnits[0];
  assert.equal(btr.embarkedUnit, '1-й взвод');
  assert.equal(campaign.enemyOpUnits[1].embarkedInBtr, true);
  assert.equal(campaign.enemyOpUnits[1].col, null, 'севший десант уходит с карты');
});

// ── песочница марша: реальные operationalAIMove + operationalAIHexAcceptable ──
// Правило скученности не должно быть строгим для ТРАНЗИТА: взвод идёт мимо
// занятого своего гекса, а не обходит его по кругу. На конечной точке маршрута
// (там отряд остаётся) лимит доктрины действует как раньше.
function marchContext({ stackAt, stackCol = 1, mode = 'defense', stackNames = null }) {
  const unit = { name: '1-й взвод', type: 'infantry_platoon', faction: 'A.I.R.F.', col: 0, row: 5, ap: 20,
    squads: [{ name: 'отделение', faction: 'A.I.R.F.', fighters: [{ hp: 3 }] }] };
  const crowd = Array.from({ length: stackAt }, (_, i) => ({
    name: (stackNames && stackNames[i]) || `свои ${i}`, type: 'infantry_platoon', faction: 'A.I.R.F.', col: stackCol, row: 5, ap: 4,
    squads: [{ name: 'отделение', faction: 'A.I.R.F.', fighters: [{ hp: 3 }] }] }));
  const campaign = {
    active: true, online: false, currentTurn: 3, opMapGrid: {}, opUnits: [],
    enemyOpUnits: [unit, ...crowd],
    enemyAIDoctrine: { version: 1, faction: 'A.I.R.F.', strategyId: 'test', mode, plan: {} }
  };
  const logs = [];
  const ctx = {
    console, appData: { campaign },
    isOfflineCampaignAIEnabled: () => true,
    getOpHexDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    getOpPlannedMoveCost: () => 1,
    operationalUnitInTacticalBattle: () => false,
    isStaticOpUnit: () => false,
    getOpMoveCost: () => 1,
    isOpUnitWipedOut: () => false,
    getFactionCrewWeapons: () => [],
    checkPhoneLineCrossing: () => {},
    startTacticalBattle: () => {},
    log: message => logs.push(message)
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  const src = fs.readFileSync(path.join(ROOT, 'js', 'operational_ai.js'), 'utf8');
  // берём реальные функции модуля: доктрину, подсчёт своих, проверку гекса и марш
  vm.runInContext('var OPERATIONAL_AI_CROWD_SOFT=2,OPERATIONAL_AI_CROWD_HEAVY=4;' +
    'var OPERATIONAL_AI_ARMOR_STANDOFF=3;' +
    'var OPERATIONAL_AI_CONTACT_MEMORY_TURNS=4,OPERATIONAL_AI_CONTACT_RECON_PRIORITY=8,' +
    'OPERATIONAL_AI_CONTACT_LINE_PRIORITY=4;', ctx);
  const slice = name => {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start > 0, `${name} не найдена`);
    let depth = 0, end = start;
    for (let i = src.indexOf('{', start); i < src.length; i++) {
      if (src[i] === '{') depth++;
      else if (src[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    return src.slice(start, end);
  };
  ctx.getOpHexNeighbors = (col, row) => [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]]
    .map(([dc, dr]) => ({ col: Number(col) + dc, row: Number(row) + dr }));
  ctx.operationalAIEnsureStrategy = () => campaign.enemyAIDoctrine;
  ['operationalAIDoctrineStance', 'operationalAIHexFriendlyCount', 'operationalAIHexUnderPlayerFire',
    'operationalAIHexUnderPlayerGuns', 'operationalAIHexAcceptable', 'operationalAIMarchSideStep',
    'operationalAIMove'].forEach(name => vm.runInContext(slice(name), ctx));
  return { ctx, campaign, unit, crowd, logs };
}

test('транзит: взвод проходит мимо скопления своих, а не обходит по кругу', () => {
  // На промежуточном гексе стоят три своих — доктринальный предел (2) превышен,
  // но это проход, а не занятие гекса.
  const { ctx, campaign, unit } = marchContext({ stackAt: 3 });
  const moved = ctx.operationalAIMove(unit, [{ col: 1, row: 5 }, { col: 2, row: 5 }, { col: 3, row: 5 }]);
  assert.equal(moved, 3, 'марш через занятый гекс не останавливается');
  assert.equal(`${unit.col},${unit.row}`, '3,5', 'взвод дошёл до конца маршрута');
});

test('транзит: никаких лимитов — проход всегда разрешён', () => {
  // Шесть своих на гексе — ни доктринального, ни «физического» предела нет:
  //    скученность — риск артобстрела, а не запрет прохода.
  const { ctx, campaign, unit } = marchContext({ stackAt: 6 });
  const moved = ctx.operationalAIMove(unit, [{ col: 1, row: 5 }, { col: 2, row: 5 }]);
  assert.equal(moved, 2, 'марш проходит через любое число своих');
  assert.equal(`${unit.col},${unit.row}`, '2,5');
});

test('колонна не сбивается в один гекс: шаг вбок, если впереди плотно', () => {
  const { ctx, unit, logs } = marchContext({ stackAt: 3 });
  const moved = ctx.operationalAIMove(unit, [{ col: 1, row: 5 }, { col: 2, row: 5 }, { col: 3, row: 5 }]);
  assert.equal(moved, 3, 'марш завершён');
  // Промежуточный гекс 1,5 плотный — взвод обходит его боком, а не встаёт третьим.
  const visited = logs.filter(line => /обход сбоку/.test(line));
  assert.ok(visited.length >= 1, 'в журнале виден обход плотного гекса');
});

test('оборонительный гекс составом ПТО + ДОТ + 2 взвода доступен целиком', () => {
  // Ресурс игрока: на одном гексе 1 ПТО, 1 ДОТ и 2 взвода пехоты.
  //    Третий взвод должен иметь возможность встать туд же — это нормальная позиция,
  //    а не нарушение правил.
  const { ctx, unit } = marchContext({ stackAt: 5, stackNames: ['ПТО', 'ДОТ', 'пехота 1', 'пехота 2', 'пехота 3'] });
  const moved = ctx.operationalAIMove(unit, [{ col: 1, row: 5 }]);
  assert.equal(moved, 1, 'взвод входит на оборонительный гекс');
  assert.equal(`${unit.col},${unit.row}`, '1,5');
});

// ── оп.п.3: БТР высаживает десант у цели ──
test('десант сходит у цели: пехота выходит на карту, машина остаётся позади', () => {
  const own = carrier(3, 5);
  const foot = passenger('1-й взвод', 3, 5);
  foot.embarkedInBtr = true; foot.hidden = true; foot.col = null; foot.row = null;
  own.embarkedUnit = foot.name; own.embarkedUnitId = 1;
  // Цель соседняя — машина довезла десант и остановилась в гексе от неё.
  foot.enemyAI = { planTarget: { col: 4, row: 5, id: 'obj' }, objectiveId: 'obj' };
  own.enemyAI = { planTarget: { col: 4, row: 5, id: 'obj', carried: true }, objectiveId: 'obj' };
  const { ctx, campaign } = operationalContext({ units: [own, foot] });
  ctx.appData.campaign.opUnits = [{ name: 'Занято', col: 9, row: 9, detected: true }];
  ctx.operationalAIProcessBtrTransports();
  assert.equal(campaign.enemyOpUnits[1].embarkedInBtr, false, 'у цели десант сходит с машины');
  assert.equal(campaign.enemyOpUnits[1].hidden, false, 'высаженный взвод снова на карте');
  assert.equal(`${campaign.enemyOpUnits[1].col},${campaign.enemyOpUnits[1].row}`, '3,5', 'пехота стоит на гексе высадки');
  assert.equal(campaign.enemyOpUnits[0].embarkedUnit, undefined, 'машина свободна для следующего десанта');
});

test('десант не сходит посреди марша, если цели ещё нет и боя не видно', () => {
  const own = carrier(1, 11);
  const foot = passenger('1-й взвод', 1, 11);
  foot.embarkedInBtr = true; foot.hidden = true; foot.col = null; foot.row = null;
  own.embarkedUnit = foot.name; own.embarkedUnitId = 1;
  foot.enemyAI = { planTarget: { col: 18, row: 2, id: 'far' }, objectiveId: 'far' };
  own.enemyAI = { planTarget: { col: 18, row: 2, id: 'far', carried: true }, objectiveId: 'far' };
  const { ctx, campaign } = operationalContext({ units: [own, foot] });
  ctx.operationalAIProcessBtrTransports();
  assert.equal(campaign.enemyOpUnits[1].embarkedInBtr, true, 'десант остаётся в машине до подхода к цели');
});

// ── песочница тактического уровня: высадка ──
function tacticalContext({ carrierAt, targetAt, neighbours, occupied = [], round = 3 }) {
  const grid = {};
  const all = [carrierAt, targetAt, ...occupied];
  // Открытая карта 20×20: высадке нужен свободный соседний гекс.
  for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) {
    grid[`${c},${r}`] = { type: 'grass', level: 0, squadIds: [], enemySquadIds: [] };
  }
  const enemy = [{ name: 'БТР Llanero', hexPos: carrierAt, fighters: [{ hp: 2 }], tacticalAP: 8,
    embarkedSquadIndex: 1 }];
  const rider = { name: 'Стрелковое отделение', fighters: [{ hp: 2 }, { hp: 2 }], tacticalAP: 4 };
  enemy.push(rider);
  const players = [{ name: 'Пехота игрока', hexPos: targetAt, detected: true, fighters: [{ hp: 1000 }] }];
  grid[carrierAt.join(',')].enemySquadIds = [0];
  grid[targetAt.join(',')].squadIds = [0];
  const ctx = {
    console, appData: { squads: players, map: { grid, enemySquads: enemy, mapSize: 20 } }, currentTurn: 3,
    getBattleSquadHex: (g, index, isEnemy) => {
      const squad = (isEnemy ? enemy : players)[index];
      return squad && Array.isArray(squad.hexPos)
        ? { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] } : null;
    },
    getHexNeighbors: neighbours || (key => {
      const [c, r] = String(key).split(',').map(Number);
      return [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1], [c + 1, r - 1], [c - 1, r + 1]]
        .map(([x, y]) => `${x},${y}`);
    }),
    hexGridDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    getTacticalSideAP: squad => Number(squad.tacticalAP) || 0,
    getActionCost: () => 1,
    spendTacticalSideAP: (squad, cost) => { squad.tacticalAP -= cost; return true; },
    tacticalRoundNumber: () => round,
    tacticalBtrPassengerIndices: host => {
      const indices = [];
      const idx = Number(host.embarkedSquadIndex);
      if (Number.isFinite(idx)) indices.push(idx);
      return indices;
    },
    tacticalActionAllowed: () => true,
    log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'tactical_engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js', 'tactical_ai.js'), 'utf8'), ctx);
  return { ctx, enemy, rider, players };
}

test('высадка идёт в сторону боя, а не на гекс машины', () => {
  // Машина вдали от боя (цель в 4 гексах), но раунд поздний — пора высаживаться.
  const { ctx, enemy, rider } = tacticalContext({ carrierAt: [3, 5], targetAt: [7, 5], round: 6 });
  ctx.tacticalEnemyAI.disembarkBtrPassengerWhenUseful(enemy[0]);
  assert.equal(rider.hidden, false, 'десант высажен');
  const [col] = rider.hexPos;
  assert.ok(col > 3, `десант вышел на гекс ближе к цели (${rider.hexPos}), а не остался на 3,5`);
});

test('высадка не двигает пехоту, если машина уже в ближнем бою', () => {
  // БТР в 2 гексах от цели: сдвигать пехоту ради сдвига незачем.
  const { ctx, enemy, rider } = tacticalContext({ carrierAt: [4, 5], targetAt: [6, 5] });
  ctx.tacticalEnemyAI.disembarkBtrPassengerWhenUseful(enemy[0]);
  assert.equal(`${rider.hexPos}`, '4,5', 'в двух гексах от цели десант выходит на гексе машины');
});

test('высадка упирается в занятые соседи — выходит на гексе машины', () => {
  // Все соседи заняты своими: выбирать не из чего, отряд встаёт где стоит.
  // Поздний раунд — высадка решается, но все соседи машины заняты своими.
  const { ctx, enemy, rider } = tacticalContext({ carrierAt: [4, 5], targetAt: [8, 5], round: 6 });
  ['5,5', '3,5', '4,6', '4,4', '5,4', '3,6'].forEach((key, i) => {
    const index = 100 + i;
    ctx.appData.map.enemySquads[index] = { name: `свои ${i}`, hexPos: key.split(',').map(Number), fighters: [{ hp: 1 }] };
    ctx.appData.map.grid[key].enemySquadIds = [index];
  });
  ctx.tacticalEnemyAI.disembarkBtrPassengerWhenUseful(enemy[0]);
  assert.equal(!!rider.hidden, false, 'десант всё равно высаживается');
  assert.equal(`${rider.hexPos}`, '4,5', 'без свободного соседа остаётся на гексе машины');
});

console.log(`\nv13.257 высадка и погрузка десанта: ${pass} passed, ${failed.length} failed`);
if (failed.length) {
  failed.forEach(line => console.error(' -', line));
  process.exitCode = 1;
}
