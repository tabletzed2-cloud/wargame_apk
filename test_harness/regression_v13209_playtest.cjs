'use strict';
// ⚡ v13.209: регрессии на замечания плейтеста (п.1, 3, 4, 5, 7, 9 + уточнение п.12).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, SRC, sliceFunction, ROOT } = require('./extract.js');

const OPERATIONAL_AI = fs.readFileSync(ROOT + '/js/operational_ai.js', 'utf8');

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log(`✓ ${label}`); };

// ───────────── п.4: танки/САУ/БА стреляют на ходу без приказа ─────────────
{
  const ctx = {
    console,
    appData: { campaign: { opUnits: [{ name: 'Танковый взвод CL/39' }] } },
    hardMode: { orders: [] },
    opMovingFireOrderFor: () => null,
  };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'opMovingFireAllowed'), ctx);
  ok(ctx.run(`opMovingFireAllowed({ type: 'tank_platoon', name: 'Легкий танк CL/39 №1' })`) === true,
    'п.4: танк стреляет на ходу после движения без приказа «огонь на ходу»');
  ok(ctx.run(`opMovingFireAllowed({ isVehicle: true, name: 'Бронеавтомобиль Landsverk 183' })`) === true,
    'п.4: бронеавтомобиль стреляет на ходу без приказа');
  ok(ctx.run(`opMovingFireAllowed({ type: 'btr_platoon', name: 'БТР Llanero группа' })`) === false,
    'п.8-сохранено: БТР без десанта на ходу не стреляет');
  ok(ctx.run(`opMovingFireAllowed({ type: 'btr_platoon', name: 'БТР Llanero группа', embarkedUnit: 'Пехотный взвод №1' })`) === true,
    'п.8-сохранено: БТР с десантом на борту стреляет на ходу');
  ok(ctx.run(`opMovingFireAllowed({ name: 'Стрелковое отделение №1' })`) === false,
    'п.4: пехота без приказа на ходу не стреляет');
  ctx.hardMode.orders = [{ status: 'active', toUnitId: 0, behavior: 'assault' }];
  ok(ctx.run(`opMovingFireAllowed(appData.campaign.opUnits[0])`) === true,
    'п.4: с подприказом «штурмовать» огонь на ходу разрешён как раньше');
}

// ───────────── п.5: ремонт 30–40 минут + метка на карте ─────────────
{
  ok(/unit\.vehicleRepairTurns = 3 \+ \(roll\(\) < 0\.5 \? 0 : 1\);/.test(HTML) &&
     /unit\.vehicleRepairTurns = Number\(unit\.vehicleRepairTurns\) - 1;/.test(HTML) &&
     /nearSupply \|\| Number\(unit\.vehicleRepairTurns\) <= 1/.test(HTML),
    'п.5: ремонт сломанной машины — таймер 3–4 хода (30–40 мин) или сразу у снабжения');
  ok(/function drawVehicleBreakdownBadge/.test(HTML) &&
     (HTML.match(/drawVehicleBreakdownBadge\(unit, isEnemy, drawX, drawY, radius\);/g) || []).length === 2,
    'п.5: застрявшая/сломанная техника помечена 🪤/🔧 на оперативной карте');
  ok(/осталось ~\$\{turnsLeft \* 10\} мин/.test(HTML),
    'п.5: в карточке юнита виден остаток ремонта в минутах');
}

// ───────────── п.3: одно короткое уведомление о начале боя ─────────────
{
  ok(/function announceBattleStart/.test(HTML) &&
     /Бой начался на гексе \(\$\{hexKey\}\): \$\{ours\} против \$\{theirs\}\./.test(HTML) &&
     /if \(!silentStart\) announceBattleStart\(hexKey, playerUnits, enemyUnits\);/.test(HTML),
    'п.3: начало боя — одна строка «Бой начался на гексе (c,r): X против Y»');
  ok(!/Встретил врага на гексе \(\$\{unit\.col\},\$\{unit\.row\}\)!/.test(HTML) &&
     !/Вступил в бой с врагом!/.test(HTML) &&
     !/Встретил врага на пути!/.test(HTML) &&
     !/в бою участвуют только охрана склада/.test(HTML) &&
     !/Противник \(\$\{unit\.name\}\) вступил в бой с/.test(HTML),
    'п.3: прежние дублирующие уведомления при контакте и сборе боя убраны');
  ok(!/Противник автоматически разместил \$\{placed\.length\}/.test(OPERATIONAL_AI),
    'п.3: журнал больше не засоряется развёртыванием ИИ');
}

// ───────────── п.9: приблизительная численность противника в подсказке ─────────────
{
  const ctx = {
    console,
    appData: {
      campaign: { enemyOpUnits: [{ name: 'Стрелковый взвод АИРФ', detected: true, isDestroyed: false },
                                  { name: 'БА Landsverk группа', detected: false, isDestroyed: false }] },
      map: { enemySquads: [
        { opUnitName: 'Стрелковый взвод АИРФ', fighters: [{ hp: 3 }, { hp: 3 }, { hp: 0 }] },
        { opUnitName: 'БА Landsverk группа', fighters: [{ hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }] },
        { opUnitName: 'Неизвестный юнит', fighters: [{ hp: 3 }] },
      ] },
    },
  };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalApproxEnemyStrength'), ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalEnemyStrengthHint'), ctx);
  const res = ctx.run(`tacticalApproxEnemyStrength()`);
  ok(res.known === true && res.exact === 2 && res.approx === 5,
    'п.9: считаются только обнаруженные подразделения (2 бойца → ~5)');
  ctx.appData.campaign.enemyOpUnits[0].detected = false;
  const hidden = ctx.run(`tacticalApproxEnemyStrength()`);
  ok(hidden.known === false && /не обнаружены/.test(ctx.run(`tacticalEnemyStrengthHint()`)),
    'п.9: необнаруженный противник — численность неизвестна');
  ctx.appData.campaign.enemyOpUnits[0].detected = true;
  ctx.appData.map.enemySquads.push({ name: 'Пехотное отделение №1', fighters: [{ hp: 3 }, { hp: 3 }] });
  ctx.appData.campaign.enemyOpUnits[0].squads = [{ name: 'Пехотное отделение №1' }];
  const byMembership = ctx.run(`tacticalApproxEnemyStrength()`);
  ok(byMembership.known === true && byMembership.exact === 4 && byMembership.approx === 5,
    'п.9: отряды без opUnitName привязываются к обнаруженному подразделению по имени отряда');
  const idxTitle = SRC.indexOf('superiorityBtn.title');
  const idxMsg = SRC.indexOf('const message = `У всех оставшихся');
  ok(idxTitle > 0 && idxMsg > 0 &&
     SRC.slice(idxTitle, idxTitle + 300).includes('tacticalEnemyStrengthHint()') &&
     SRC.slice(idxMsg, idxMsg + 400).includes('tacticalEnemyStrengthHint()'),
    'п.9: подсказка кнопки капитуляции и confirm используют приблизительную оценку');
}

// ───────────── п.7: маршрут всех приказов отряда ─────────────
{
  ok(/приказы с целевым гексом без массива waypoints/.test(HTML) &&
     /\['move', 'attack', 'retreat', 'escort', 'ambush', 'recon_move'\]\.includes\(orderType\)/.test(HTML),
    'п.7: приказы с целевым гексом (штурм/атака/отход/засада) рисуются линией к цели');
  ok(/let waypoints = \(Array\.isArray\(order\.waypoints\)/.test(HTML),
    'п.7: маршруты приказов собираются с синтезом пути из целевого гекса');
}

// ───────────── п.1: понятная сводка марша за ход ─────────────
{
  ok(/марш до \(\$\{targetCol\},\$\{targetRow\}\): пройдено \$\{stepsTaken\} гекс\(ов\), осталось \$\{left\}, ОД/.test(HTML),
    'п.1: сводка марша за ход: пройдено/осталось/ОД');
}

// ───────────── п.12 (уточнение): лес только для лесопроходимой техники ─────────────
{
  ok(/Лес разрешён[\s\S]{0,80}которая умеет по нему ехать/.test(fs.readFileSync(ROOT + '/js/placement.js', 'utf8')) &&
     !/ИИ не разворачивает бронетехнику в лесу/.test(fs.readFileSync(ROOT + '/js/placement.js', 'utf8')),
    'п.12: запрет техники в лесу заменён проверкой проходимости самой машины');
  ok(/getMovementCost\(probe, String\(key\), String\(key\), false, 99\)/.test(fs.readFileSync(ROOT + '/js/placement.js', 'utf8')),
    'п.12: проходимость решает правило движения машины (getMovementCost)');
}

// ───────────── п.6: ИИ охраняет ПТО/миномёты и ДОТы ─────────────
{
  const TAI = fs.readFileSync(ROOT + '/js/tactical_engine.js', 'utf8') + '\n' + fs.readFileSync(ROOT + '/js/tactical_ai.js', 'utf8');
  const N = 8;
  const aiUnit = (name, coords, extra = {}) => ({ name, hexPos: coords, detected: true, tacticalAP: 2,
    fighters: [{ hp: 1 }, { hp: 1 }, { hp: 1 }, { hp: 1 }], ...extra });
  const makeGrid = cells => {
    const grid = {};
    for (let c = 0; c < N; c++) for (let r = 0; r < N; r++) grid[`${c},${r}`] = { type: 'grass' };
    Object.entries(cells).forEach(([key, patch]) => Object.assign(grid[key], patch));
    return grid;
  };
  const neighborsOf = key => {
    const [c, r] = key.split(',').map(Number);
    return [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1], [c + 1, r - 1], [c - 1, r + 1]]
      .map(([nc, nr]) => `${nc},${nr}`).filter(k => {
        const [nc, nr] = k.split(',').map(Number);
        return nc >= 0 && nr >= 0 && nc < N && nr < N;
      });
  };
  const makeAIContext = ({ enemy, players, grid }) => {
    const appData = { squads: players, map: { attackerSide: 'player', grid, enemySquads: enemy, mapSize: N },
      campaign: { online: false } };
    const ctx = { appData, currentTurn: 1, console, log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {} };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(ROOT + '/js/tactical_rules.js', 'utf8'), ctx);
    vm.runInContext(fs.readFileSync(ROOT + '/js/playtest_rules.js', 'utf8'), ctx);
    vm.runInContext(TAI, ctx);
    Object.assign(ctx, {
      getBattleSquadHex: (_g, index, enemySide) => {
        const squad = (enemySide ? appData.map.enemySquads : appData.squads)[index];
        return squad && { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] };
      },
      getTacticalBattleRecord: () => null,
      hexGridDistance: (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y)),
      getHexNeighbors: neighborsOf,
      getTacticalSideAP: squad => Number(squad.tacticalAP) || 0,
      tacticalActionAllowed: () => true,
      spendTacticalSideAP: (squad, amount) => { if (squad.tacticalAP < amount) return false; squad.tacticalAP -= amount; return true; },
      getMovementCost: () => 1,
      getTacticalCoverMod: () => 0,
      tacticalIsHeadquartersSquad: squad => /штаб/i.test(squad.name || ''),
      tacticalIsDotSquad: squad => /дот|дзот|бункер/i.test(squad.name || ''),
      tacticalIsMeleeEngaged: () => false,
      mapActionHasSniper: () => false,
      mapActionAvailableTargetsForSide: () => [],
      getFactionCrewWeapons: () => [],
    });
    return ctx;
  };
  const run = (ctx, expr) => vm.runInContext(expr, ctx);

  // 2 пехотных взвода подходят к ПТО → пехотный отряд ИИ выдвигается на охрану
  {
    const enemy = [aiUnit('ПТО расчёт', [0, 3], { ammoSmall: 4, ammoOrdnance: 4 }),
                   aiUnit('Стрелковое отделение №1', [0, 7])];
    const players = [aiUnit('Пехотный взвод №1', [2, 3]), aiUnit('Пехотный взвод №2', [3, 3])];
    const ctx = makeAIContext({ enemy, players, grid: makeGrid({
      '0,3': { enemySquadIds: [0] }, '0,7': { enemySquadIds: [1] },
      '2,3': { squadIds: [0] }, '3,3': { squadIds: [1] } }) });
    const plan = run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
    ok(plan && plan.assignments[1] && plan.assignments[1].doctrine === 'guard',
      'п.6: пехота ИИ получает приказ «охрана» при подходе противника к ПТО');
    ok(plan.assignments[1].guardFor === 'ПТО расчёт',
      'п.6: в приказе охраны указано имя прикрываемого актива');
    const goal = plan.assignments[1].goalKey;
    ok(typeof goal === 'string' && (() => {
      const [gc, gr] = goal.split(',').map(Number);
      return Math.max(Math.abs(gc - 2), Math.abs(gr - 3)) === 2; // 2 гекса от угрозы
    })(),
      'п.6: цель охраны — гекс подхода в 2 гексах от угрозы');
    ok(plan.assignments[0].doctrine === 'hold',
      'п.6: сам расчёт ПТО держит позицию (hold)');
    const mv = run(ctx, 'tacticalEnemyAI.movementPlan(appData.map.enemySquads[1], 1)');
    ok(mv && mv.doctrine === 'guard' && mv.guardFor === 'ПТО расчёт' && mv.path.length >= 1,
      'п.6: движение по приказу «охрана» ведёт отряд к активу');
  }

  // 2 взвода к ДОТ → до двух пехотных отрядов на охрану
  {
    const enemy = [aiUnit('ДОТ №1', [0, 3]),
                   aiUnit('Стрелковое отделение №1', [0, 7]),
                   aiUnit('Стрелковое отделение №2', [1, 7])];
    const players = [aiUnit('Пехотный взвод №1', [2, 3]), aiUnit('Пехотный взвод №2', [3, 3])];
    const ctx = makeAIContext({ enemy, players, grid: makeGrid({
      '0,3': { enemySquadIds: [0] }, '0,7': { enemySquadIds: [1] }, '1,7': { enemySquadIds: [2] },
      '2,3': { squadIds: [0] }, '3,3': { squadIds: [1] } }) });
    const plan = run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
    ok(plan.assignments[1] && plan.assignments[1].doctrine === 'guard' &&
       plan.assignments[2] && plan.assignments[2].doctrine === 'guard',
      'п.6: два взвода у ДОТа — два пехотных отряда выдвинуты на охрану');
    ok(plan.assignments[1].guardFor === 'ДОТ №1' && plan.assignments[2].guardFor === 'ДОТ №1',
      'п.6: охрана прикрывает именно ДОТ');
  }

  // Нет угрозы в 4 гексах — охрана не выдвигается
  {
    const enemy = [aiUnit('ПТО расчёт', [0, 3], { ammoSmall: 4, ammoOrdnance: 4 }),
                   aiUnit('Стрелковое отделение №1', [0, 7])];
    const players = [aiUnit('Пехотный взвод №1', [6, 6])];
    const ctx = makeAIContext({ enemy, players, grid: makeGrid({
      '0,3': { enemySquadIds: [0] }, '0,7': { enemySquadIds: [1] }, '6,6': { squadIds: [0] } }) });
    const plan = run(ctx, 'tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)');
    ok(plan.assignments[1] && plan.assignments[1].doctrine === 'hold',
      'п.6: при отсутствии угрозы охрана не выдвигается (hold)');
  }
}

console.log(`\nv13.209 playtest regressions: ${passed} passed`);
