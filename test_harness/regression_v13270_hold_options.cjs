'use strict';
// ⚡ v13.264 (п.10): приказ «Закрепиться» — галочки «Окопаться»/«Расчистка»;
//    без галочек — по прибытии огонь по готовности. Старые приказы без полей
//    сохраняют прежнее поведение (автоокоп, если окопов нет).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { ROOT, HTML, sliceFunction } = require('./extract');
const opsUi = fs.readFileSync(path.join(ROOT, 'js', 'operational_ui.js'), 'utf8');

const ctx = vm.createContext({
  console,
  appData: { campaign: { currentTurn: 3, opUnits: [], opMapGrid: {} }, squads: [], map: { grid: {} } },
  hardMode: { orders: [] },
  logs: [],
  log: null
});
ctx.log = m => ctx.logs.push(String(m));
vm.runInContext(sliceFunction(HTML, 'opApplyMoveOrderEndState'), ctx);
const run = code => vm.runInContext(code, ctx);

function setup(hexMarkers, orderFields) {
  run(`logs.length = 0; hardMode.orders = [];
    var unit = { name: 'Взвод №1', col: 7, row: 5, behavior: null, isDestroyed: false };
    appData.campaign.opUnits = [unit];
    appData.campaign.opMapGrid = { '7,5': { markers: ${JSON.stringify(hexMarkers)} } };
    var order = Object.assign({ id: 42, behavior: 'hold', targetHex: '7,5' }, ${JSON.stringify(orderFields)});`);
}

// 1) Новый приказ без галочек → огонь по готовности, окопы НЕ ставятся.
setup([], { holdDigIn: false, holdPrep: false });
run('opApplyMoveOrderEndState(unit, order, true)');
assert.equal(run('unit.behavior'), 'engage', 'без галочек — огонь по готовности');
assert.equal(run('hardMode.orders.length'), 0, 'без галочек — ни окопов, ни расчистки');
assert.ok(run('logs.join("\\n")').includes('огонь по готовности'), 'лог объясняет выбор');

// 2) Галочка «Окопаться», окопов нет → auto-приказ dig_in.
setup([], { holdDigIn: true, holdPrep: false });
run('opApplyMoveOrderEndState(unit, order, true)');
assert.equal(run('unit.behavior'), 'hold', 'с окопами остаётся в hold до завершения копания');
assert.equal(run('hardMode.orders.length'), 1, 'один приказ — окоп');
assert.equal(run('hardMode.orders[0].type'), 'dig_in');
assert.equal(run('hardMode.orders[0].autoIssued'), true);

// 3) Галочка «Окопаться», окопы уже есть → огонь по готовности, без копания.
setup(['trenches'], { holdDigIn: true, holdPrep: false });
run('opApplyMoveOrderEndState(unit, order, true)');
assert.equal(run('unit.behavior'), 'engage', 'окопы есть — огонь по готовности');
assert.equal(run('hardMode.orders.length'), 0, 'повторно не копаем');

// 4) Галочка «Расчистка» (без окопов) → prep_positions, dig_in нет.
setup([], { holdDigIn: false, holdPrep: true });
run('opApplyMoveOrderEndState(unit, order, true)');
assert.equal(run('hardMode.orders.length'), 1, 'один приказ — расчистка');
assert.equal(run('hardMode.orders[0].type'), 'prep_positions');
assert.equal(run('unit.behavior'), 'hold', 'расчистка без галочки окопа — не включает огонь');

// 5) Обе галочки → оба приказа.
setup([], { holdDigIn: true, holdPrep: true });
run('opApplyMoveOrderEndState(unit, order, true)');
assert.equal(run('hardMode.orders.length'), 2, 'окоп + расчистка');
assert.equal(run('hardMode.orders.map(o => o.type).sort().join(",")'), 'dig_in,prep_positions');

// 6) Легаси-приказ (без полей) → как раньше: автоокоп, если окопов нет.
setup([], {});
run('opApplyMoveOrderEndState(unit, order, true)');
assert.equal(run('hardMode.orders.length'), 1, 'легаси: автоокоп сохранён');
assert.equal(run('hardMode.orders[0].type'), 'dig_in');

// 7) Не прибыл (в пути) → просто удерживание, поведение не меняется.
setup([], { holdDigIn: false, holdPrep: false });
run('unit.behavior = "hold"; opApplyMoveOrderEndState(unit, order, false)');
assert.equal(run('unit.behavior'), 'hold', 'в пути — поведение не меняется');
assert.equal(run('hardMode.orders.length'), 0);

// 8) Проводка опций: компактное меню и классическая панель несут галочки.
assert.ok(/data-draft-field="holdDigIn"/.test(opsUi), 'компактное меню: галочка «Окопаться»');
assert.ok(/data-draft-field="holdPrep"/.test(opsUi), 'компактное меню: галочка «Расчистка»');
assert.ok(/holdDigIn:.*draft\.holdDigIn/s.test(opsUi), 'parseDraftOptions пробрасывает holdDigIn');
assert.ok(HTML.indexOf('id="orderHoldDigIn"') >= 0, 'классическая панель: #orderHoldDigIn');
assert.ok(HTML.indexOf('id="orderHoldPrep"') >= 0, 'классическая панель: #orderHoldPrep');
// ⚡ v13.264 (п.10, уточнение): поля пишутся только при явной передаче —
//    без полей приказ legacy (прежнее поведение окопов); ложный false — новый.
assert.ok(/options\.holdDigIn !== undefined \? \{ holdDigIn: options\.holdDigIn === true \}/.test(HTML), 'createOrder сохраняет holdDigIn только при явной передаче');
assert.ok(/order\.holdDigIn !== undefined \? \{ holdDigIn: order\.holdDigIn === true \}/.test(HTML), 'company_order копирует holdDigIn субъюниту');

console.log('regression v13.264 hold options (п.10): OK (8 проверок)');
