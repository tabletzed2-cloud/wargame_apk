'use strict';
// ⚡ v13.211: подприказ «Не вступать в бой» — обход противника на марше,
// отход к исходному маршруту после незапланированного боя.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, sliceFunction, ROOT } = require('./extract.js');

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log(`✓ ${label}`); };
const logs_join = ctx => ctx.logs.join('\n');

const makeCtx = (extra = {}) => {
  const ctx = { console: { log: () => {} }, logs: [], log: s => ctx.logs.push(String(s)), ...extra };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  return ctx;
};

// ───────────── статические проверки ─────────────
{
  const sel = HTML.slice(HTML.indexOf('<select id="orderBehavior"'), HTML.indexOf('</select>', HTML.indexOf('<select id="orderBehavior"')));
  ok(/<option value="avoid">🌀 Обход — мимо врага, у цели засада<\/option>/.test(sel),
    'v13.259: в панели приказов есть опция «Обход»');
  ok(/const cautious = order\.behavior && order\.behavior !== 'assault' && order\.behavior !== 'ignore' &&\s*order\.behavior !== 'skirmish' && order\.behavior !== 'avoid' && order\.behavior !== 'engage';/.test(HTML),
    'v13.259: «обход» и «наступление» не останавливают марш по общему правилу осторожности');
  ok(/order\.behavior !== 'assault' && order\.behavior !== 'avoid' && unit\.ap > 0/.test(HTML),
    'п.8: предмаршевая проверка контакта не срабатывает для обхода');
  ok(/if \(!order\.avoidCaughtInBattle\) order\.routeSnapshot = fullRoute\.slice\(0, 30\)/.test(HTML),
    'п.8: снимок исходного маршрута сохраняется (и не затирается во время отхода)');
  ok(/function findAvoidBypassRoute/.test(HTML) && /function opAvoidDisengageToRoute/.test(HTML),
    'п.8: обход (Дейкстра вне 1 гекса от врагов) и отход к маршруту реализованы');
  ok(/case 'avoid':[\s\S]{0,160}не вступает в бой: противник рядом, обход продолжится/.test(HTML),
    'п.8: при контакте обход отряд не атакует и не отступает — ждёт следующего хода');
  ok(/avoidOrders\.forEach\(o => \{\s*if \(o && o\.status === 'active' && Number\(o\.toUnitId\) === idx && o\.behavior === 'avoid'\) \{\s*o\.avoidCaughtInBattle = true;/.test(HTML),
    'п.8: начало боя помечает приказ «не вступать в бой» на отход к маршруту');
}

// ───────────── общий каркас живых тестов марша ─────────────
const N = 8;
const neighborsOf = (col, row) => [[col + 1, row], [col - 1, row], [col, row + 1], [col, row - 1], [col + 1, row - 1], [col - 1, row + 1]]
  .map(([c, r]) => ({ col: c, row: r })).filter(p => p.col >= 0 && p.row >= 0 && p.col < N && p.row < N);
const hexDist = (a, b, c, d) => {
  // аксиальное расстояние, согласованное с getOpHexNeighbors игры:
  // соседи (±1,0),(0,±1),(+1,-1),(-1,+1) — ровно дистанция 1
  return Math.max(Math.abs(a - c), Math.abs(b - d), Math.abs((a + b) - (c + d)));
};
const bfsRoute = (ctx, fromCol, fromRow, toCol, toRow) => {
  const key = (c, r) => `${c},${r}`;
  const prev = new Map(), best = new Map([[key(fromCol, fromRow), 0]]);
  const queue = [{ col: fromCol, row: fromRow, cost: 0 }];
  while (queue.length) {
    queue.sort((a, b) => a.cost - b.cost);
    const cur = queue.shift();
    if (cur.cost !== best.get(key(cur.col, cur.row))) continue;
    if (cur.col === toCol && cur.row === toRow) {
      const path = [];
      for (let k = key(cur.col, cur.row); k !== key(fromCol, fromRow); k = prev.get(k)) {
        const [c, r] = k.split(',').map(Number);
        path.unshift({ col: c, row: r });
      }
      return path;
    }
    neighborsOf(cur.col, cur.row).forEach(p => {
      if (!Number.isFinite(ctx.getOpMoveCost(null, cur.col, cur.row, p.col, p.row))) return;
      const total = cur.cost + 1;
      if (total >= (best.get(key(p.col, p.row)) ?? Infinity)) return;
      best.set(key(p.col, p.row), total);
      prev.set(key(p.col, p.row), key(cur.col, cur.row));
      queue.push({ col: p.col, row: p.row, cost: total });
    });
  }
  return [];
};
const makeMarchCtx = ({ unit, enemies }) => {
  const ctx = makeCtx({
    OP_MAP_COLS: N,
    OP_MAP_ROWS: N,
    appData: { campaign: { opUnits: [unit], enemyOpUnits: enemies, online: false } },
    getOpHexDistance: hexDist,
    getOpHexNeighbors: (c, r) => neighborsOf(c, r).map(p => [p.col, p.row]),
    getOpMoveCost: () => 1,
    getOpPlannedMoveCost: () => 1,
    opRecordPrevPos: () => {},
    extendMovingPhoneLines: () => {},
    checkPhoneLineCrossing: () => {},
    checkMovingFire: () => {},
    reconRouteCheckpoint: () => false,
    opTryCutPathsInterception: () => false,
    autoDismountOperational: () => {},
    isVehicleMobilityUnit: () => false,
    isStaticOpUnit: () => false,
    opEnemyVisibleToPlayer: () => true,
    saveData: () => {},
    redrawOperationalMap: () => {},
    renderActiveOrders: () => {},
    startTacticalBattle: () => {},
    getRouteToTarget: (a, b, c, d) => bfsRoute(ctx, a, b, c, d),
    buildOrderRoute: (u, points) => {
      let route = [], cur = { col: u.col, row: u.row };
      points.forEach(p => { route = route.concat(bfsRoute(ctx, cur.col, cur.row, p.col, p.row)); cur = p; });
      return { route, waypoints: points, target: points[points.length - 1] };
    },
  });
  ctx.run(sliceFunction(HTML, 'opAvoidEnemyNearNext'));
  ctx.run(sliceFunction(HTML, 'findAvoidBypassRoute'));
  ctx.run(sliceFunction(HTML, 'opAvoidDisengageToRoute'));
  ctx.run(sliceFunction(HTML, 'checkEnemyEncounter'));
  ctx.opShootingState = {};
  ctx.run(sliceFunction(HTML, 'executeMoveOrder'));
  return ctx;
};

// ───────────── живой тест: обход противника на марше ─────────────
{
  const unit = { name: 'Пехотный взвод №1', col: 2, row: 2, ap: 12, maxAp: 4, type: 'infantry_platoon' };
  const enemy = { name: 'Пехота A.I.R.F.', col: 3, row: 2, detected: true };
  const ctx = makeMarchCtx({ unit, enemies: [enemy] });
  const order = { type: 'move', behavior: 'avoid', targetHex: '5,2', status: 'active' };
  ctx.appData.campaign.opUnits[0].__order = order;
  ctx.run(`executeMoveOrder(appData.campaign.opUnits[0], appData.campaign.opUnits[0].__order)`);
  ok(order.status === 'completed' && unit.col === 5 && unit.row === 2,
    'п.8: с «не вступать в бой» отряд обошёл противника и дошёл до цели');
  ok(logs_join(ctx).includes('обходит противника через'),
    'п.8: в журнале видно, что противник обойдён');
  ok(!logs_join(ctx).includes('обнаружил врага'),
    'п.8: обход не провоцирует контакт (приказ дошёл без боя)');
}

// ───────────── живой тест: обход невозможен — остановка без боя ─────────────
{
  const unit = { name: 'Пехотный взвод №1', col: 2, row: 2, ap: 12, maxAp: 4, type: 'infantry_platoon' };
  // сплошной фронт во всю ширину карты (ряды 1–6) — обходного пути нет вовсе
  const enemies = [];
  for (let c = 0; c < N; c++) for (let r = 1; r <= 6; r++) enemies.push({ name: `Враг ${c},${r}`, col: c, row: r, detected: true });
  const ctx = makeMarchCtx({ unit, enemies });
  const order = { type: 'move', behavior: 'avoid', targetHex: '5,2', status: 'active' };
  ctx.appData.campaign.opUnits[0].__order = order;
  ctx.run(`executeMoveOrder(appData.campaign.opUnits[0], appData.campaign.opUnits[0].__order)`);
  ok(order.status === 'active' && unit.col === 2 && unit.row === 2,
    'п.8: сплошной фронт врагов обойти нельзя — марш остановлен, приказ активен');
  ok(logs_join(ctx).includes('не может обойти противника'),
    'п.8: в журнале объяснено, почему обход не удался');
}

// ───────────── живой тест: после боя — отход к исходному маршруту ─────────────
{
  const unit = { name: 'Пехотный взвод №1', col: 3, row: 3, ap: 4, maxAp: 4, type: 'infantry_platoon' };
  const enemy = { name: 'Пехота A.I.R.F.', col: 3, row: 2, detected: true };
  const ctx = makeMarchCtx({ unit, enemies: [enemy] });
  const order = { type: 'move', behavior: 'avoid', targetHex: '5,2', status: 'active',
    avoidCaughtInBattle: true, routeSnapshot: ['1,2', '2,2', '3,2', '4,2', '5,2'] };
  ctx.appData.campaign.opUnits[0].__order = order;
  ctx.run(`executeMoveOrder(appData.campaign.opUnits[0], appData.campaign.opUnits[0].__order)`);
  ok(['1,2', '2,2', '4,2', '5,2'].includes(`${unit.col},${unit.row}`),
    `п.8: после боя отряд отошёл к исходному маршруту (стоит на ${unit.col},${unit.row})`);
  ok(!order.avoidCaughtInBattle, 'п.8: флаг отхода снят после выхода на маршрут');
  ok(order.status === 'active', 'п.8: приказ остаётся активным — обход продолжится');
  ok(logs_join(ctx).includes('выходит из боя в сторону исходного маршрута'),
    'п.8: в журнале виден отход к исходному маршруту');
}

// ───────────── живой тест: контакт при обходе — не атакует ─────────────
{
  const enemy = { name: 'Пехота A.I.R.F.', col: 3, row: 2, detected: true };
  const ctx = makeCtx({
    appData: { campaign: { enemyOpUnits: [enemy], online: false, opUnits: [] } },
    getOpHexDistance: hexDist,
    opEnemyVisibleToPlayer: () => true,
    opShootingState: {},
  });
  ctx.run(sliceFunction(HTML, 'checkEnemyEncounter'));
  const unit = { name: 'Пехотный взвод №1', col: 3, row: 3, isInBattle: false };
  const res = ctx.run(`checkEnemyEncounter(appData.campaign.opUnits[0] = ${JSON.stringify(unit)}, 'avoid', { contactRadius: 3 })`);
  ok(res === false && logs_join(ctx).includes('не вступает в бой: противник рядом'),
    'п.8: при контакте «не вступать в бой» не атакует и не завершает приказ');
}

console.log(`\nv13.211 playtest regressions: ${passed} passed`);
