'use strict';
// ⚡ v13.259 (M0): приказ движения — ВСЕМ подчинённым взводам штаба.
//    Быстрая панель получает галку «📋 Всем взводам роты»; приказ уходит через
//    существующий company_order (по 3 взвода на посыльного, v13.018), исполнение
//    — существующая ретрансляция executeCompanyOrder. N получателей в subUnitIds.
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { createSandbox, freshAppData } = require('./sandbox');
const { sliceFunction } = require('./extract');
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const UI_JS = fs.readFileSync(path.join(ROOT, 'js/operational_ui.js'), 'utf8');

let n = 0, f = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { f.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

test('M0: helper companyMassIssueTargets — взводы штаба в радиусе рации', () => {
  assert.match(UI_JS, /function companyMassIssueTargets\(hqUnit\)/);
  assert.match(UI_JS, /\['company_hq', 'battalion_hq', 'hq'\]\.includes\(hqUnit\.type\)/);
  assert.match(UI_JS, /radioRangeForUnit\(hqUnit\)/);
  assert.match(UI_JS, /'infantry_platoon', 'bicycle_platoon', 'motorcycle_platoon',\s*'engineer_platoon', 'recon_platoon'/);
  // фильтры: уничтоженные, скрытые и нетиповые юниты не получают приказ
  assert.match(UI_JS, /u && !u\.isDestroyed && !u\.hidden && u\.col !== null && u\.row !== null/);
});

test('M0: поведение companyMassIssueTargets — фильтрует и считает по радиусу', () => {
  const s = createSandbox(freshAppData());
  s.run(`
    var _massUnits = [];
    function units() { return _massUnits; }
    function getOpHexDistance(a, b, c, d) { return Math.max(Math.abs(a - c), Math.abs(b - d)); }
    function radioRangeForUnit() { return 10; }
  `);
  s.run(sliceFunction(UI_JS, 'companyMassIssueTargets'));
  s.run(`
    var hq = { name: 'Штаб роты', type: 'company_hq', col: 0, row: 0 };
    var near1 = { name: 'Взвод №1', type: 'infantry_platoon', col: 2, row: 0 };
    var near2 = { name: 'Взвод №2', type: 'infantry_platoon', col: 5, row: 5 };
    var farAway = { name: 'Взвод №3', type: 'infantry_platoon', col: 30, row: 30 };
    var dead = { name: 'Взвод №4', type: 'infantry_platoon', col: 1, row: 1, isDestroyed: true };
    var hidden = { name: 'Взвод №5', type: 'infantry_platoon', col: 1, row: 2, hidden: true };
    var supply = { name: 'Повозки', type: 'supply_platoon', col: 1, row: 3 };
    var plainInf = { name: 'Пехота', type: 'infantry', col: 1, row: 4 };
    _massUnits = [hq, near1, near2, farAway, dead, hidden, supply, plainInf];
    var massResult = companyMassIssueTargets(hq);
    var massNotHq = companyMassIssueTargets(near1);
    var massNull = companyMassIssueTargets(null);
  `);
  assert.deepEqual(Array.from(s.evalCtx('massResult')), [1, 2], 'только живые видимые взводы в радиусе');
  assert.deepEqual(Array.from(s.evalCtx('massNotHq')), [], 'не-штаб списков не даёт');
  assert.deepEqual(Array.from(s.evalCtx('massNull')), [], 'без штаба — пусто');
});

test('M0: форма приказа — галка «Всем взводам роты» у штаба', () => {
  assert.match(UI_JS, /data-draft-field="companyWide"/);
  assert.match(UI_JS, /\['company_hq', 'battalion_hq', 'hq'\]\.includes\(unit\.type\)/);
  assert.match(UI_JS, /📋 Всем взводам роты — \$\{massIds\.length\} в радиусе рации/);
  assert.match(UI_JS, /if \(draft\.mode !== 'escort'/, 'при «Сопровождении» галки нет');
  // чекбокс: checked передаётся как есть, draft.companyWide хранит boolean
  assert.match(UI_JS, /applyDraftField\(field, \(field === 'companyWide' \|\| field === 'holdDigIn' \|\| field === 'holdPrep'\) \? !!el\.checked : el\.value\)/);
  assert.match(UI_JS, /else if \(field === 'companyWide'\) draft\.companyWide = !!value;/);
  assert.match(UI_JS, /companyWide: false,/);
});

test('M0: issueDraftOrder — company_order с N получателями, группы по 3', () => {
  assert.match(UI_JS, /if \(state\.draft && state\.draft\.companyWide && result\.type === 'move'\)/);
  assert.match(UI_JS, /for \(let i = 0; i < massIds\.length; i \+= 3\) groups\.push\(massIds\.slice\(i, i \+ 3\)\)/,
    'лимит v13.018: по 3 взвода на одного посыльного');
  assert.match(UI_JS, /createOrder\(massHqId, picked\.id, 'company_order', \{\s*\.\.\.result\.options, subUnitIds: group, orderType: result\.type\s*\}\)/);
  // штаб не получает приказ движения при массовой выдаче — только взводы
  assert.ok(!/issueOneOrder\([\s\S]{0,200}companyWide/.test(UI_JS), 'массовый путь не идёт через issueOneOrder');
});

test('M0: createOrder сохраняет N получателей и контракт поведения', () => {
  const s = createSandbox(freshAppData());
  s.run(`var currentTurn = 1;
    hardMode.enabled = true; hardMode.orders = []; hardMode.pendingOrders = []; hardMode.messengerQueue = [];
    function checkCommunication(){ return 'radio'; } function pushUndoAction(){};
    function mirrorOrderToEscorts(){ return 0; }
    function stopEscortMirroringFor(){ return 0; }`);
  s.run(sliceFunction(HTML, 'createOrder'));
  s.run(`appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 0, row: 0 },
      { name: 'Штаб роты', type: 'company_hq', col: 1, row: 1 },
      { name: 'Взвод №1', type: 'infantry_platoon', col: 2, row: 1 },
      { name: 'Взвод №2', type: 'infantry_platoon', col: 3, row: 1 },
      { name: 'Взвод №3', type: 'infantry_platoon', col: 4, row: 1 },
      { name: 'Взвод №4', type: 'infantry_platoon', col: 5, row: 1 }
    ];
    var massOrder = createOrder(0, 1, 'company_order', {
      orderType: 'move', subUnitIds: [2, 3, 4, 5],
      waypoints: [{ col: 8, row: 1 }], targetHex: '8,1', behavior: 'hold'
    });`);
  const order = s.evalCtx('massOrder');
  assert.ok(order, 'приказ создан');
  assert.equal(order.type, 'company_order');
  assert.equal(order.orderType, 'move');
  assert.deepEqual(Array.from(order.subUnitIdsAll), [2, 3, 4, 5], 'все получатели в subUnitIdsAll');
  assert.equal(order.behavior, 'hold', 'контракт поведения сохранён для взводов');
  assert.equal(order.status, 'active', 'радио — приказ активен сразу');
});

test('M0: ретрансляция executeCompanyOrder копирует приказ каждому взводу', () => {
  const relay = HTML.slice(HTML.indexOf('function executeCompanyOrder'),
    HTML.indexOf('function ', HTML.indexOf('function executeCompanyOrder') + 10));
  assert.match(relay, /order\.subUnitIds\.slice\(\)\.forEach\(subUnitId =>/, 'перебор всех получателей');
  assert.match(relay, /type: order\.orderType \|\| 'move'/, 'реальный тип приказа, а не служебный');
  assert.match(relay, /behavior: order\.behavior \|\| 'hold'/, 'контракт копируется взводу');
  assert.match(relay, /waypoints: \(order\.waypoints \|\| \[\]\)\.map\(wp => \(\{ \.\.\.wp \}\)\)/, 'маршрут копируется глубоко');
  assert.match(relay, /contactRadius: order\.contactRadius/, 'радиус контакта копируется');
});

console.log(`\nИтог M0 массовый приказ: PASS ${n} · FAIL ${f.length}`);
if (f.length) { f.forEach(x => console.log('  ✗ ' + x)); process.exit(1); }
