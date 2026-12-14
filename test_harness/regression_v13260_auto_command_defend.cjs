'use strict';
// ⚡ v13.260 (M1): менеджер автономного управления ротой — defend_zone.
//    ТЗ: docs/AUTO_COMMAND_COMPANY_SPEC.md §6.1/§7/§8/§9.
//    Сценарии приёмки M1: пустая зона (все получают приказы), занятый гекс
//    (переназначение), взвод в бою (пропуск), ручной приказ (пропуск),
//    stateHash без изменений (no-op) — плюс резерв, стоп-политика и снятие.
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { createSandbox, freshAppData } = require('./sandbox');
const { sliceFunction, sliceConst } = require('./extract');
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const UI_JS = fs.readFileSync(path.join(ROOT, 'js/operational_ui.js'), 'utf8');
const AUTO_JS = fs.readFileSync(path.join(ROOT, 'js/auto_command.js'), 'utf8');
const SW = fs.readFileSync(path.join(ROOT, 'service-worker.js'), 'utf8');

let n = 0, f = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { f.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

const FNS = [
  'autoCommandOrderTargetsUnit', 'autoCommandOrdersFor', 'autoCommandHasManualOrder',
  'autoCommandActiveAutoMove', 'autoCommandOrderTargetHex', 'autoCommandCancelOrder',
  'autoCommandCancelAutoMove', 'autoCommandSubordinates', 'autoCommandClaims', 'autoCommandBattalionOwner',
  'evaluateAutoCommand',
  'autoCommandIssueMove', 'releaseAutoCommand', 'runAutoCommandTick', 'autoCommandSupportTick',
  'autoResolveStallOrder', 'autoCommandStatusLine', 'autoCommandToggleNoAuto',
  'autoCommandHqFor'
];
const CONSTS = ['AUTO_COMMAND_PLATOON_TYPES', 'AUTO_COMMAND_STALL_POLICY', 'AUTO_COMMAND_ACTIVE_STATUSES'];

// Песочница мира: рота + батальон + стабы стандартного пути выдачи.
function makeWorld() {
  const s = createSandbox(freshAppData());
  s.run(`
    function getOpHexDistance(c1, r1, c2, r2) {
      return Math.max(Math.abs(c1 - c2), Math.abs(r1 - r2));
    }
    var issuedCalls = [];
    function opIssueOneOrder(targetId, type, options, mirrored) {
      issuedCalls.push({ targetId, type, options });
      const wp = (options && options.waypoints) || [];
      const last = wp.length ? wp[wp.length - 1] : null;
      const o = {
        id: 'auto-' + targetId + '-' + issuedCalls.length,
        type: type, toUnitId: targetId, status: 'active',
        waypoints: wp.map(p => ({ ...p })),
        targetHex: last ? (last.col + ',' + last.row) : null,
        behavior: (options && options.behavior) || 'hold',
        autoIssued: !!(options && options.autoIssued),
        autoCommandTask: (options && options.autoCommandTask) || null
      };
      hardMode.orders.push(o);
      return o;
    }
    var stallResolved = [];
    function resolveStallOrder(orderId, action, stepIndex) {
      stallResolved.push({ orderId, action, stepIndex });
      const o = hardMode.orders.find(x => String(x.id) === String(orderId));
      if (o) {
        o.stallTurns = 0;
        delete o.stallDecision;
        if (action === 'wait') o.patientStall = true;
        else o.behavior = action;
      }
    }
    hardMode.enabled = true;
    hardMode.orders = [];
    hardMode.pendingOrders = [];
    hardMode.messengerQueue = [];
  `);
  CONSTS.forEach(c => s.run(sliceConst(AUTO_JS, c)));
  FNS.forEach(fn => s.run(sliceFunction(AUTO_JS, fn)));
  return s;
}

// Батальон(0) + штаб роты(1, ростер 'A') + 4 взвода(2..5, ростер 'A') + чужой взвод(6, ростер 'B').
function setupCompany(s, extra) {
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 0, row: 0 },
      { name: 'Штаб роты', type: 'company_hq', col: 5, row: 5, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['6,5', '7,5', '8,5', '9,5'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], members: {}, plan: {}, log: [] } },
      { name: 'Взвод №1', type: 'infantry_platoon', col: 6, row: 6, rosterCompany: 'A' },
      { name: 'Взвод №2', type: 'infantry_platoon', col: 7, row: 6, rosterCompany: 'A' },
      { name: 'Взвод №3', type: 'infantry_platoon', col: 8, row: 6, rosterCompany: 'A' },
      { name: 'Взвод №4', type: 'infantry_platoon', col: 4, row: 6, rosterCompany: 'A' },
      { name: 'Чужой взвод', type: 'infantry_platoon', col: 15, row: 15, rosterCompany: 'B' }
    ];
    appData.campaign.enemyOpUnits = [];
  `);
  if (extra) s.run(extra);
}

test('M1: статика — тик, поля приказов, ростер-штамп, UI и сборка', () => {
  // Хуки тика: офлайн (свой ход) и онлайн (свой ход) — ТЗ §7/О3
  assert.match(HTML, /typeof runAutoCommandTick === 'function'/);
  assert.ok((HTML.match(/typeof runAutoCommandTick === 'function'/g) || []).length >= 2,
    'тиков два: endOperationalTurn + onlineOnTurnChanged');
  assert.match(HTML, /!\(appData\.campaign\.online && typeof ONLINE !== 'undefined' && ONLINE\.started\) &&\s*\n\s*typeof runAutoCommandTick/,
    'офлайн-тикер не срабатывает в online');
  // Маркеры autoIssued/autoCommandTask: createOrder + ретрансляция company_order
  assert.match(HTML, /autoIssued: options\.autoIssued === true/);
  assert.match(HTML, /autoCommandTask: options\.autoCommandTask \|\| null/);
  assert.match(HTML, /autoIssued: !!order\.autoIssued,\s*\n\s*autoCommandTask: order\.autoCommandTask \|\| null/,
    'ретрансляция взводу сохраняет маркеры авто-приказа');
  // Политика стопа: ветка до stallDecision для авто-приказов (§8)
  assert.match(HTML, /if \(order\.autoIssued && typeof autoResolveStallOrder === 'function'\)/);
  // Ростер-штамп (О1): взводы и штаб роты получают rosterCompany при создании
  assert.match(HTML, /rosterCompany: rosterCompanyTag/);
  assert.match(HTML, /rosterCompanyTag = unit\.name \|\| null;/);
  // Подключение файла и офлайн-кэш
  assert.match(HTML, /<script src="js\/auto_command\.js"><\/script>/);
  assert.equal((SW.match(/'\.\/js\/auto_command\.js'/g) || []).length, 2, 'auto_command.js в обоих списках кэша');
  // UI: кнопка в меню штаба, ветка ввода, резерв, карточка юнита
  assert.match(UI_JS, /data-category="autonomy">🤖 Автономия/);
  assert.match(UI_JS, /draft\.category === 'autonomy'/);
  assert.match(UI_JS, /field === 'autoReserve'\) draft\.autoReserve = Math\.max\(0, Math\.min\(2/);
  assert.match(UI_JS, /picked\.unit\.autoCommand = \{/, 'включение пишет hq.autoCommand');
  assert.match(HTML, /autoCommandStatusLine\(idx\)/, 'строка статуса на штабе');
  assert.match(HTML, /opAutoToggleNoAuto\(\$\{idx\}\)/, 'тумблер ✋ в карточке взвода');
  // Стандартный путь выдачи экспортирован для менеджера
  assert.match(UI_JS, /window\.opIssueOneOrder = issueOneOrder;/);
});

test('M1: состав подчинённых — ростер ± дельты (О1)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`var membersBase = autoCommandSubordinates(1);`);
  assert.deepEqual(Array.from(s.evalCtx('membersBase')), [2, 3, 4, 5],
    'по ростеру: только взводы «своей» роты, чужой не берём');

  s.run(`appData.campaign.opUnits[1].autoCommand.members = { extra: [6], removed: [5] };
         var membersDelta = autoCommandSubordinates(1);`);
  assert.deepEqual(Array.from(s.evalCtx('membersDelta')), [2, 3, 4, 6],
    'дельты игрока важнее ростера: +чужой, −свой');
});

test('M1: пустая зона — все подчинённые получают назначения (приёмка)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`var plan = evaluateAutoCommand(appData.campaign.opUnits[1], 1);`);
  const plan = s.evalCtx('plan');
  const assignments = plan.assignments;
  assert.deepEqual(Object.keys(assignments).map(Number).sort(), [2, 3, 4, 5],
    'все 4 взвода роты получили целевые гексы');
  Object.values(assignments).forEach(hex => {
    assert.ok(['6,5', '7,5', '8,5', '9,5'].includes(hex), `назначение ${hex} внутри зоны`);
  });
  assert.equal(Object.keys(plan.skips).length, 0, 'пропусков нет');
  assert.ok(plan.stateHash, 'stateHash посчитан');

  // Тик: каждый взвод получает приказ движения через стандартный путь
  s.run(`runAutoCommandTick();`);
  const calls = s.evalCtx('issuedCalls');
  assert.equal(calls.length, 4, 'выдано 4 приказа');
  calls.forEach(c => {
    assert.equal(c.type, 'move');
    assert.equal(c.options.behavior, 'hold', 'контракт hold → авто-окопы по прибытию');
    assert.equal(c.options.autoIssued, true, 'приказ помечен как авто');
    assert.equal(c.options.autoCommandTask, 'defend_zone');
  });
});

test('M1: занятый гекс — переназначение и замена приказа (приёмка)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`runAutoCommandTick(); var firstPlan = JSON.parse(JSON.stringify(appData.campaign.opUnits[1].autoCommand.plan));`);
  const firstPlan = s.evalCtx('firstPlan');
  const target2 = firstPlan.assignments['2'];
  assert.ok(target2, 'у взвода №1 есть назначение');

  // Обнаруженный враг встаёт на целевой гекс взвода №1 → план пересчитывается
  s.run(`
    appData.campaign.enemyOpUnits = [{ name: 'Противник', col: ${Number(target2.split(',')[0])}, row: ${Number(target2.split(',')[1])}, detected: true, side: 'enemy' }];
    var planBlocked = evaluateAutoCommand(appData.campaign.opUnits[1], 1);
    var changed = Object.keys(planBlocked.assignments).filter(id =>
      planBlocked.assignments[id] !== firstPlan.assignments[id]);
    var beforeCount = issuedCalls.length;
    runAutoCommandTick();
    var afterCount = issuedCalls.length;
    var newTargets = issuedCalls.slice(beforeCount).map(c => c.targetId).sort();
    var cancelledIds = hardMode.orders.filter(o => o.status === 'cancelled' && o.type === 'move')
      .map(o => o.toUnitId).sort();
  `);
  const planBlocked = s.evalCtx('planBlocked');
  assert.notEqual(planBlocked.assignments['2'], target2, 'гекс занят врагом → другое назначение');
  const changed = Array.from(s.evalCtx('changed')).map(Number).sort();
  assert.ok(changed.length >= 1, 'есть взводы с изменившимся назначением');
  const newTargets = Array.from(s.evalCtx('newTargets')).map(Number).sort();
  assert.deepEqual(newTargets, changed,
    'перевыдано ровно тем, чьё назначение реально изменилось (§7), остальные не тронуты');
  const cancelledIds = Array.from(s.evalCtx('cancelledIds')).map(Number).sort();
  changed.forEach(id => {
    assert.ok(cancelledIds.includes(id), `прежний авто-приказ взвода #${id} отменён`);
    const hex = planBlocked.assignments[String(id)];
    assert.notEqual(hex, '6,5', `новый гекс ${hex} не занят врагом`);
  });
});

test('M1: взвод в бою и ручной приказ — менеджер не трогает (приёмка)', () => {
  const s = makeWorld();
  setupCompany(s, `
    appData.campaign.opUnits[3].isInBattle = true;                       // взвод №2 в бою
    hardMode.orders.push({                                               // у взвода №3 ручной приказ
      id: 'manual-4', type: 'move', toUnitId: 4, status: 'active',
      waypoints: [{ col: 1, row: 1 }], targetHex: '1,1', autoIssued: false
    });
    appData.campaign.opUnits[5].noAuto = true;                           // взвод №4 — тумблер ✋
    appData.campaign.opUnits[6].noAuto = true;                           // чужой и так не наш
  `);
  s.run(`var plan = evaluateAutoCommand(appData.campaign.opUnits[1], 1);
         runAutoCommandTick();
         var issuedIds = issuedCalls.map(c => c.targetId);`);
  const plan = s.evalCtx('plan');
  assert.equal(plan.skips['3'], 'battle', 'в бою → пропуск');
  assert.equal(plan.skips['4'], 'manual', 'ручной приказ → пропуск (§9.1)');
  assert.equal(plan.skips['5'], 'noAuto', 'тумблер ✋ → пропуск (§9.3)');
  assert.ok(!('6' in plan.assignments), 'чужой взвод не в плане');
  const issuedIds = Array.from(s.evalCtx('issuedIds')).sort();
  assert.deepEqual(issuedIds, [2], 'приказ выдан только свободному взводу №1');
  // Ручной приказ не отменён и не перетёрт
  const manualStatus = s.evalCtx(`hardMode.orders.find(o => o.id === 'manual-4').status`);
  assert.equal(manualStatus, 'active', 'ручной приказ цел');
});

test('M1: stateHash без изменений — no-op; завершённый приказ — перевыдача (приёмка)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`
    runAutoCommandTick();
    var firstCount = issuedCalls.length;
    runAutoCommandTick();
    var secondCount = issuedCalls.length;
    var storedHash = appData.campaign.opUnits[1].autoCommand.plan.stateHash;
    // Приказ взвода №1 завершился не по плану (нет активного) → тик перевыдаёт
    hardMode.orders.find(o => o.toUnitId === 2 && o.type === 'move').status = 'completed';
    runAutoCommandTick();
    var thirdCount = issuedCalls.length;
    var thirdTarget = issuedCalls[issuedCalls.length - 1];
  `);
  assert.equal(s.evalCtx('firstCount'), 4, 'первый тик — 4 приказа');
  assert.equal(s.evalCtx('secondCount'), 4, 'второй тик без изменений — no-op (§7)');
  assert.ok(s.evalCtx('storedHash'), 'хеш сохранён в плане');
  assert.equal(s.evalCtx('thirdCount'), 5, 'завершённый авто-приказ перевыдан');
  const thirdTarget = s.evalCtx('thirdTarget');
  assert.equal(thirdTarget.targetId, 2, 'перевыдача тому, чей приказ завершился');
});

test('M1: резерв (0..2) — ближайшие при штабе, без приказа (О5)', () => {
  const s = makeWorld();
  setupCompany(s, `appData.campaign.opUnits[1].autoCommand.reserve = 2;`);
  s.run(`runAutoCommandTick();
         var plan = evaluateAutoCommand(appData.campaign.opUnits[1], 1);
         var reserveIds = Array.from(plan.reserve).sort();
         var assignedIds = Object.keys(plan.assignments).map(Number).sort();
         var issuedIds = issuedCalls.map(c => c.targetId).sort();`);
  const reserveIds = Array.from(s.evalCtx('reserveIds'));
  assert.equal(reserveIds.length, 2, 'резерв из 2 ближайших к штабу');
  const assignedIds = Array.from(s.evalCtx('assignedIds'));
  reserveIds.forEach(id => assert.ok(!assignedIds.includes(id), `резерв #${id} не в назначениях`));
  const issuedIds = Array.from(s.evalCtx('issuedIds'));
  reserveIds.forEach(id => assert.ok(!issuedIds.includes(id), `резерв  #${id} приказ не получил`));
  assert.equal(issuedIds.length, 2, 'остальные двое получили приказы');
});

test('M1: политика стопа — avoid→wait для defend, ручные по-прежнему спрашивают (§8)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`
    var autoOrder = { id: 'stall-auto', autoIssued: true, autoCommandTask: 'defend_zone', toUnitId: 2 };
    var handled1 = autoResolveStallOrder(autoOrder);
    var step1 = autoOrder.autoStallStep;
    var handled2 = autoResolveStallOrder(autoOrder);
    var step2 = autoOrder.autoStallStep;
    var manualOrder = { id: 'stall-manual', autoIssued: false, toUnitId: 3 };
    var handledManual = autoResolveStallOrder(manualOrder);
    var capOrder = { id: 'stall-cap', autoIssued: true, autoCommandTask: 'capture_sector', toUnitId: 2 };
    autoResolveStallOrder(capOrder); autoResolveStallOrder(capOrder); autoResolveStallOrder(capOrder);
    var capActions = stallResolved.filter(x => x.orderId === 'stall-cap').map(x => x.action);
    var defendActions = stallResolved.filter(x => x.orderId === 'stall-auto').map(x => x.action);
    var helpLogged = logs.some(l => l.indexOf('ждёт помощи игрока') >= 0);
  `);
  assert.equal(s.evalCtx('handled1'), true, 'авто-приказ решён без игрока');
  assert.deepEqual(Array.from(s.evalCtx('defendActions')), ['avoid', 'wait'], 'defend: сначала обход, потом ожидание');
  assert.equal(s.evalCtx('handledManual'), false, 'ручной приказ не берём в обработку');
  assert.deepEqual(Array.from(s.evalCtx('capActions')), ['assault', 'avoid', 'wait'], 'capture: штурм → обход → ожидание');
  assert.equal(s.evalCtx('helpLogged'), true, 'финальное ожидание — строка «ждёт помощи игрока»');
});

test('M1: штаб уничтожен — автономия снимается, взводы получают hold (§12)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`
    runAutoCommandTick();
    appData.campaign.opUnits[1].isDestroyed = true;
    runAutoCommandTick();
    var enabled = appData.campaign.opUnits[1].autoCommand.enabled;
    var cancelledMoves = hardMode.orders.filter(o => o.type === 'move' && o.status === 'cancelled').length;
    var holdCount = issuedCalls.filter(c => c.type === 'hold').length;
    var releasedLogged = logs.some(l => l.indexOf('автономия снята') >= 0);
  `);
  assert.equal(s.evalCtx('enabled'), false, 'enabled снят');
  assert.ok(s.evalCtx('cancelledMoves') >= 4, 'активные авто-приказы движения отменены');
  assert.equal(s.evalCtx('holdCount'), 4, 'каждый взвод получил hold и ждёт игрока');
  assert.equal(s.evalCtx('releasedLogged'), true, 'строка в журнале');
});

test('M1: строка статуса — счётчики для панели штаба (§11)', () => {
  const s = makeWorld();
  setupCompany(s, `
    appData.campaign.opUnits[3].isInBattle = true;
    appData.campaign.opUnits[4].noAuto = true;
    hardMode.orders.push({ id: 'manual-5', type: 'move', toUnitId: 5, status: 'active', autoIssued: false });
  `);
  s.run(`var status = autoCommandStatusLine(1);`);
  const status = String(s.evalCtx('status'));
  assert.match(status, /🤖 Автономно: закрепиться в зоне/);
  assert.match(status, /4 гекс\(ов\) зоны/);
  assert.match(status, /1 в работе/);
  assert.match(status, /1 под ручным/);
  assert.match(status, /1 в бою/);
  assert.match(status, /1 ✋/);
});

console.log(`\nИтог M1 менеджер defend_zone: PASS ${n} · FAIL ${f.length}`);
if (f.length) { f.forEach(x => console.log('  ✗ ' + x)); process.exit(1); }
