'use strict';
// ⚡ v13.261 (M2): capture_sector + РОЕ + массовые назначения + «Снять автономию».
//    ТЗ: docs/AUTO_COMMAND_COMPANY_SPEC.md §6.2/§7/§9/§11.
//    Сценарии: статика UI (задача/РОЕ/кнопка), враг на гексе сектора —
//    назначается (контракт решает РОЕ), roe → behavior приказа, «Сектор
//    захвачен» → автопереключение в defend + окопы (§6.2.3), override
//    «после завершения возвращает» (§9.2), «Снять автономию» (§11),
//    stateHash с task/roe (смена конфига будит тик).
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
  'autoCommandIssueMove', 'autoCommandEnsureDig', 'releaseAutoCommand',
  'opAutoCommandDisable', 'runAutoCommandTick', 'autoCommandSupportTick', 'autoResolveStallOrder',
  'autoCommandStatusLine', 'autoCommandToggleNoAuto', 'autoCommandHqFor'
];
const CONSTS = ['AUTO_COMMAND_PLATOON_TYPES', 'AUTO_COMMAND_STALL_POLICY', 'AUTO_COMMAND_ACTIVE_STATUSES'];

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
      if (o) { o.stallTurns = 0; delete o.stallDecision; if (action === 'wait') o.patientStall = true; else o.behavior = action; }
    }
    hardMode.enabled = true;
    hardMode.orders = [];
    hardMode.pendingOrders = [];
    hardMode.messengerQueue = [];
    appData.campaign.opMapGrid = {};
    appData.campaign.currentTurn = 1;
  `);
  CONSTS.forEach(c => s.run(sliceConst(AUTO_JS, c)));
  FNS.forEach(fn => s.run(sliceFunction(AUTO_JS, fn)));
  return s;
}

// Батальон(0) + штаб роты(1, ростер 'A') + 4 взвода(2..5, ростер 'A').
// Сектор по умолчанию: ['10,8','11,8']; позиции взводов — слева.
function setupCompany(s, extra) {
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 0, row: 0 },
      { name: 'Штаб роты', type: 'company_hq', col: 5, row: 5, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'capture_sector', hexes: ['10,8', '11,8'],
          roe: 'engage', reserve: 0, reserveUnitId: null, attachments: [], members: {}, plan: {}, log: [] } },
      { name: 'Взвод №1', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' },
      { name: 'Взвод №2', type: 'infantry_platoon', col: 6, row: 9, rosterCompany: 'A' },
      { name: 'Взвод №3', type: 'infantry_platoon', col: 7, row: 8, rosterCompany: 'A' },
      { name: 'Взвод №4', type: 'infantry_platoon', col: 7, row: 9, rosterCompany: 'A' },
      { name: 'Чужой взвод', type: 'infantry_platoon', col: 15, row: 15, rosterCompany: 'B' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = { '10,8': { types: ['grass'] }, '11,8': { types: ['grass'] } };
  `);
  if (extra) s.run(extra);
}

test('M2: статика — задача/РОЕ-карточки, кнопка «Снять автономию», подключение', () => {
  // UI панели автономии: карточки задачи, РОЕ через contactField-опции, disable
  assert.match(UI_JS, /data-cmd="autotask" data-autotask=/);
  assert.match(UI_JS, /data-cmd="\$\{cmd\}" \$\{attr\}="/, 'contactField параметризован через opts');
  assert.match(UI_JS, /cmd: 'autoroe', attr: 'data-autoroe', field: 'autoroe'/,
    'РОЕ переиспользует 5 карточек contactField (§11)');
  assert.match(UI_JS, /data-cmd="autonomy-disable"/, 'кнопка «Снять автономию»');
  assert.match(UI_JS, /action === 'autonomy-disable'/, 'обработчик кнопки');
  assert.match(UI_JS, /field === 'autoTask'\) draft\.autoTask/);
  assert.match(UI_JS, /field === 'autoroe'\) draft\.autoRoe/);
  // Запись конфига: task/roe из черновика (а не хардкод defend)
  // M4 расширил валидацию: task по-прежнему из черновика (не хардкод defend),
  // теперь допускается ещё и occupy_line.
  assert.match(UI_JS, /const acTask = \['capture_sector', 'occupy_line'\]\.includes\(state\.draft\.autoTask\)/);
  assert.match(UI_JS, /task: acTask,/);
  assert.match(UI_JS, /roe: acRoe,/);
  // Префилл при повторном открытии
  // Префилл при повторном открытии (M4 расширил набор задач до occupy_line).
  assert.match(UI_JS, /state\.draft\.autoTask = \['capture_sector', 'occupy_line'\]\.includes\(acPrev\.task\)/);
  // Ядро: экспорт функций + маркеры M2
  assert.match(AUTO_JS, /function opAutoCommandDisable\(/);
  assert.match(AUTO_JS, /plan\.captured = isCapture/);
  assert.match(AUTO_JS, /Сектор захвачен → закрепление/);
  assert.match(AUTO_JS, /function autoCommandEnsureDig\(/);
  assert.match(AUTO_JS, /autoCommandIssueMove\(id, hexKey, hq\.autoCommand\.task, hq\.autoCommand\.roe\)/);
  assert.equal((SW.match(/'\.\/js\/auto_command\.js'/g) || []).length, 2, 'auto_command.js в обоих списках кэша');
  assert.match(HTML, /<script src="js\/auto_command\.js"><\/script>/);
});

test('M2: враг на гексе сектора — назначается (контракт решает РОЕ, §6.2.4)', () => {
  const s = makeWorld();
  setupCompany(s, `
    appData.campaign.enemyOpUnits = [{ name: 'Противник', col: 10, row: 8, detected: true, side: 'enemy' }];
  `);
  s.run(`var capPlan = evaluateAutoCommand(appData.campaign.opUnits[1], 1);`);
  const capPlan = s.evalCtx('capPlan');
  const capTargets = Object.values(capPlan.assignments);
  assert.ok(capTargets.includes('10,8'),
    'захват: занятый врагом гекс — цель (назначение есть): ' + JSON.stringify(capPlan.assignments));
  assert.equal(capPlan.captured, false, 'сектор не захвачен, пока не заняты свои');

  // Для defend тот же враг гекс ИСКЛЮЧАЕТ (M1-правило не тронуто)
  s.run(`
    appData.campaign.opUnits[1].autoCommand.task = 'defend_zone';
    var defPlan = evaluateAutoCommand(appData.campaign.opUnits[1], 1);
  `);
  const defPlan = s.evalCtx('defPlan');
  assert.ok(!Object.values(defPlan.assignments).includes('10,8'),
    'defend: гекс с врагом исключён (M1-правило сохранено)');
});

test('M2: РОЕ → behavior выданного приказа (§5/§6.2.1)', () => {
  const s = makeWorld(); // roe: 'engage', task: capture_sector
  setupCompany(s);
  s.run(`runAutoCommandTick();`);
  const calls = s.evalCtx('issuedCalls');
  assert.ok(calls.length >= 1, 'тиком выданы приказы');
  calls.forEach(c => {
    assert.equal(c.options.behavior, 'engage', 'контракт РОЕ уходит в behavior приказа');
    assert.equal(c.options.autoCommandTask, 'capture_sector');
    assert.equal(c.options.autoIssued, true);
  });

  // Смена РОЕ игроком → переиздание с новым контрактом (issue-on-change)
  s.run(`
    appData.campaign.opUnits[1].autoCommand.roe = 'hold';
    var before = issuedCalls.length;
    runAutoCommandTick();
    var reissued = issuedCalls.slice(before);
  `);
  const reissued = s.evalCtx('reissued');
  assert.ok(reissued.length >= 1, 'смена ROE будит тик (stateHash с roe)');
  reissued.forEach(c => assert.equal(c.options.behavior, 'hold', 'переиздано с новым контрактом'));
});

test('M2: «Сектор захвачен» → автопереключение в defend + журнал (§6.2.3)', () => {
  const s = makeWorld();
  setupCompany(s, `
    // Все гексы сектора уже заняты своими (врага нет)
    appData.campaign.opUnits[2].col = 10; appData.campaign.opUnits[2].row = 8;
    appData.campaign.opUnits[3].col = 11; appData.campaign.opUnits[3].row = 8;
  `);
  s.run(`
    var beforePlan = evaluateAutoCommand(appData.campaign.opUnits[1], 1);
    runAutoCommandTick();
    var task = appData.campaign.opUnits[1].autoCommand.task;
    var capLogged = logs.some(l => l.indexOf('Сектор захвачен → закрепление') >= 0);
    var firstPlanLines = logs.filter(l => l.indexOf('план обновлён') >= 0).length;
    runAutoCommandTick(); // повторный тик — без повторной строки захвата
    var capLoggedAgain = logs.filter(l => l.indexOf('Сектор захвачен') >= 0).length;
  `);
  assert.equal(s.evalCtx('beforePlan.captured'), true, 'план видит: сектор захвачен');
  assert.equal(s.evalCtx('task'), 'defend_zone', 'задача переключена в defend_zone');
  assert.equal(s.evalCtx('capLogged'), true, 'строка «Сектор захвачен → закрепление» в журнале');
  assert.equal(s.evalCtx('capLoggedAgain'), 1, 'переключение происходит ровно один раз');
  // Окопы на занятых гексах (§6.2.3 «окопы — free»): ensureDig выдал авто-dig
  const digs = s.evalCtx(`hardMode.orders.filter(o => o.type === 'dig_in' && o.autoIssued).map(o => o.toUnitId).sort()`);
  assert.deepEqual(Array.from(digs).map(Number), [2, 3], 'оба стоящих приняты к окопыванию');
  assert.ok(s.evalCtx(`logs.some(l => l.indexOf('Принимается к окопыванию') >= 0)`), 'строка журнала об окопах');
});

test('M2: окопы — не копаем под врагом и без дублей (§6.2.3)', () => {
  const s = makeWorld();
  setupCompany(s, `
    appData.campaign.opUnits[2].col = 10; appData.campaign.opUnits[2].row = 8;
    appData.campaign.opUnits[3].col = 11; appData.campaign.opUnits[3].row = 8;
  `);
  // Враг обнаружен на гексе взвода №1 → окопов не будет (сначала бой)
  s.run(`
    appData.campaign.enemyOpUnits = [{ name: 'Противник', col: 10, row: 8, detected: true, side: 'enemy' }];
    appData.campaign.opUnits[1].autoCommand.task = 'defend_zone';
    runAutoCommandTick();
    var digs1 = hardMode.orders.filter(o => o.type === 'dig_in').map(o => o.toUnitId);
  `);
  const digs1 = Array.from(s.evalCtx('digs1')).map(Number);
  assert.ok(!digs1.includes(2), 'под врагом окопы не выдаются');
  assert.ok(digs1.includes(3), 'чистый гекс — окопы выданы');

  // Убрали врага → следующий тик добирает окопы; дублей нет
  s.run(`
    appData.campaign.enemyOpUnits = [];
    runAutoCommandTick();
    runAutoCommandTick();
    var digs2 = hardMode.orders.filter(o => o.type === 'dig_in' && Number(o.toUnitId) === 2).length;
    var digs3 = hardMode.orders.filter(o => o.type === 'dig_in' && Number(o.toUnitId) === 3).length;
  `);
  assert.equal(s.evalCtx('digs2'), 1, 'после ухода врага — ровно один dig');
  assert.equal(s.evalCtx('digs3'), 1, 'без дублей dig');

  // Окопы уже есть (метка trenches) → новый dig не выдаётся
  s.run(`
    appData.campaign.opMapGrid['11,8'].markers = ['trenches'];
    var before = hardMode.orders.filter(o => o.type === 'dig_in').length;
    runAutoCommandTick();
    var after = hardMode.orders.filter(o => o.type === 'dig_in').length;
  `);
  assert.equal(s.evalCtx('after'), s.evalCtx('before'), 'готовые окопы не переоткрываются');
});

test('M2: override — ручной не трогаем, после завершения возвращаем (§9.1/9.2)', () => {
  const s = makeWorld();
  setupCompany(s, `
    hardMode.orders.push({
      id: 'manual-3', type: 'move', toUnitId: 3, status: 'active',
      waypoints: [{ col: 4, row: 12 }], targetHex: '4,12', autoIssued: false
    });
  `);
  s.run(`runAutoCommandTick();
         var manualAlive = hardMode.orders.find(o => o.id === 'manual-3').status;
         var autoFor3 = hardMode.orders.filter(o => Number(o.toUnitId) === 3 && o.autoIssued &&
           ['active','pending','queued','delivering'].includes(o.status)).length;`);
  assert.equal(s.evalCtx('manualAlive'), 'active', 'ручной приказ цел');
  assert.equal(s.evalCtx('autoFor3'), 0, 'поверх ручного менеджер ничего не выдал (§9.1)');

  // Ручной приказ завершён → следующий тик возвращает взвода под план (§9.2)
  s.run(`
    hardMode.orders.find(o => o.id === 'manual-3').status = 'completed';
    var before = issuedCalls.length;
    runAutoCommandTick();
    var reissued = issuedCalls.slice(before).filter(c => c.targetId === 3);
  `);
  const reissued = s.evalCtx('reissued');
  assert.equal(reissued.length, 1, 'после завершения ручного — возврат под автономию');
  assert.equal(reissued[0].options.autoIssued, true, 'возврат — авто-приказом');
  assert.equal(reissued[0].options.autoCommandTask, 'capture_sector');
});

test('M2: «Снять автономию» — флаг вниз, приказы отменены, без hold (§11)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`
    runAutoCommandTick();
    var issuedBefore = issuedCalls.length;
    var cancelled = opAutoCommandDisable(1);
    var enabled = appData.campaign.opUnits[1].autoCommand.enabled;
    var activeAuto = hardMode.orders.filter(o => o.autoIssued && o.type === 'move' &&
      ['active','pending','queued','delivering'].includes(o.status)).length;
    var holdIssued = issuedCalls.slice(issuedBefore).filter(c => c.type === 'hold').length;
    var disabledLogged = logs.some(l => l.indexOf('автономия снята игроком') >= 0);
    // Тик после снятия — no-op
    var before2 = issuedCalls.length;
    runAutoCommandTick();
    var after2 = issuedCalls.length;
  `);
  assert.equal(s.evalCtx('enabled'), false, 'enabled снят кнопкой');
  assert.ok(s.evalCtx('cancelled') >= 1, 'активные авто-приказы движения отменены');
  assert.equal(s.evalCtx('activeAuto'), 0, 'живых авто-приказов не осталось');
  assert.equal(s.evalCtx('holdIssued'), 0, 'в отличие от гибели штаба — hold НЕ выдаётся');
  assert.equal(s.evalCtx('disabledLogged'), true, 'строка в журнале');
  assert.equal(s.evalCtx('after2'), s.evalCtx('before2'), 'тик после снятия — no-op');
});

test('M2: stateHash с task/roe — смена задачи будит тик (§7)', () => {
  const s = makeWorld();
  setupCompany(s, `appData.campaign.opUnits[1].autoCommand.task = 'defend_zone';`);
  s.run(`
    runAutoCommandTick();
    var hashDefend = appData.campaign.opUnits[1].autoCommand.plan.stateHash;
    appData.campaign.opUnits[1].autoCommand.task = 'capture_sector';
    var planCapture = evaluateAutoCommand(appData.campaign.opUnits[1], 1);
    var before = issuedCalls.length;
    runAutoCommandTick();
    var after = issuedCalls.length;
    var hashCapture = appData.campaign.opUnits[1].autoCommand.plan.stateHash;
  `);
  assert.notEqual(s.evalCtx('hashDefend'), s.evalCtx('planCapture.stateHash'),
    'task входит в stateHash — смена задачи меняет хеш');
  assert.ok(s.evalCtx('after') > s.evalCtx('before') || s.evalCtx('hashCapture') !== s.evalCtx('hashDefend'),
    'тик отработал после смены задачи');
});

test('M2: строка статуса — «захват сектора» (§11)', () => {
  const s = makeWorld();
  setupCompany(s);
  s.run(`var status = autoCommandStatusLine(1);`);
  const status = String(s.evalCtx('status'));
  assert.match(status, /🤖 Автономно: захват сектора/);
  assert.match(status, /2 гекс\(ов\) зоны/);
});

console.log(`\nИтог M2 capture_sector+РОЕ: PASS ${n} · FAIL ${f.length}`);
if (f.length) { f.forEach(x => console.log('  ✗ ' + x)); process.exit(1); }
