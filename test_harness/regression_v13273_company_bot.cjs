'use strict';
// ⚡ v13.264 (п.9): бот роты — (a) закрепление с галочками (стреляет по
//    готовности), (b) автопривязка поддержки (минбат), (c) резерв на помощь.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./extract');

const ctx = vm.createContext({
  console,
  appData: {
    campaign: {
      currentTurn: 3,
      opUnits: [],
      enemyOpUnits: [],
      opMapGrid: {}
    }
  },
  hardMode: { enabled: true, orders: [], pendingOrders: [], messengerQueue: [] },
  log: () => {},
  // Простейшая метрика гексов — достаточно для «ближайший к штабу».
  getOpHexDistance: (c1, r1, c2, r2) => Math.abs(c1 - c2) + Math.abs(r1 - r2)
});
vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'auto_command.js'), 'utf8'), ctx);
const run = code => vm.runInContext(code, ctx);

// ─── (a) autoCommandIssueMove: hold → галочки окоп/расчистка ───────────────
run(`
  var captured = [];
  function opIssueOneOrder(id, type, data) { captured.push({ id, type, data }); return { id: 1 }; }
`);
run(`autoCommandIssueMove(2, '5,5', 'defend_zone');`);
assert.equal(run('captured[0].data.behavior'), 'hold', 'без РОЕ — hold');
assert.equal(run('captured[0].data.holdDigIn'), true, 'holdDigIn=true у бота');
assert.equal(run('captured[0].data.holdPrep'), true, 'holdPrep=true у бота');
run(`autoCommandIssueMove(2, '5,5', 'defend_zone', 'advance');`);
assert.equal(run('captured[1].data.holdDigIn'), undefined, 'не-hold поведение без опций hold');
assert.equal(run('captured[1].data.behavior'), 'advance', 'чужой РОЕ не тронут');

// ─── (b) evaluateAutoCommand: автопривязка поддержки (минбат) ─────────────
run(`
  appData.campaign.opUnits = [
    { name: 'Штаб роты', type: 'company_hq', rosterCompany: 'A', col: 0, row: 0, autoCommand: {
        enabled: true, task: 'defend_zone', roe: 'hold', hexes: ['3,3'], reserve: 0 } },
    { name: '1-й взвод', type: 'infantry_platoon', rosterCompany: 'A', col: 1, row: 0 },
    { name: 'Батарея 82-мм миномётов', type: 'mortar_battery', rosterCompany: 'A', col: 2, row: 1 }
  ];
  var hq = appData.campaign.opUnits[0];
  var planB = evaluateAutoCommand(hq, 0);
`);
assert.equal(run('JSON.stringify(hq.autoCommand.attachments)'), '[2]', 'минбат привязан ботом');
assert.equal(run('hq.autoCommand.attachmentPositions["2"]'), '2,1', 'позиция поддержки — её гекс');
assert.equal(run('hq.autoCommand._autoAttached'), true, 'флаг автопривязки');

// «Снятие» игроком не пере-прикрепляется каждый тик.
run(`
  hq.autoCommand.attachments = [];
  evaluateAutoCommand(hq, 0);
`);
assert.equal(run('hq.autoCommand.attachments.length'), 0, 'после ручного снятия бот не пере-привязывает');

// Свою поддержку игрокской привязки бот не трогает.
run(`
  hq.autoCommand._autoAttached = false;
  hq.autoCommand.attachments = [1];
  evaluateAutoCommand(hq, 0);
`);
assert.equal(run('JSON.stringify(hq.autoCommand.attachments)'), '[1]', 'ручная привязка не перезаписана');

// ─── (c) резерв на помощь при враге в зоне ─────────────────────────────────
run(`
  appData.campaign.opUnits = [
    { name: 'Штаб роты', type: 'company_hq', rosterCompany: 'A', col: 0, row: 0, autoCommand: {
        enabled: true, task: 'defend_zone', roe: 'hold', hexes: ['3,3', '4,3'], reserve: 1 } },
    { name: '1-й взвод', type: 'infantry_platoon', rosterCompany: 'A', col: 1, row: 0 },
    { name: '2-й взвод', type: 'infantry_platoon', rosterCompany: 'A', col: 1, row: 1 },
    { name: 'Батарея 82-мм миномётов', type: 'mortar_battery', rosterCompany: 'A', col: 2, row: 1 }
  ];
  var hqC = appData.campaign.opUnits[0];
  var planQuiet = evaluateAutoCommand(hqC, 0);
`);
assert.equal(run('planQuiet.reserve.length'), 1, 'без врага — резерв есть');

run(`
  appData.campaign.enemyOpUnits = [
    { name: 'Танк №5', col: 3, row: 3, detected: true }
  ];
  var planThreat = evaluateAutoCommand(hqC, 0);
`);
assert.equal(run('planThreat.reserve.length'), 0, 'враг в зоне — резерв вышел на помощь');
assert.equal(run('Object.keys(planThreat.assignments).length'), 2, 'оба взвода в назначениях (включая бывш. резерв)');
assert.equal(run('Object.values(planThreat.assignments).includes("3,3")'), false, 'гекс с врагом не назначается');

console.log('regression v13.264 company bot (п.9): OK (11 проверок)');
