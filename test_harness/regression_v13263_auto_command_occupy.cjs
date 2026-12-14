'use strict';
// ⚡ v13.263 (M4): occupy_line + polish.
//    ТЗ: docs/AUTO_COMMAND_COMPANY_SPEC.md §6.3/§8/§14 (M4).
//    Сценарии: статика (карточка «Занять линию», справка, обучение О4),
//    назначения В ПОРЯДКЕ гексов игрока (не жадный «ближайший»), binding
//    на линии, пропуски занятых/чужих/с врагом, нет автопереключения,
//    баланс-прогон на трёх «картах» (нет исключений, всё в зоне, без
//    наложений между ротами, issue-on-change).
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
  'autoCommandCancelAutoMove', 'autoCommandSubordinates', 'autoCommandClaims',
  'autoCommandBattalionOwner', 'evaluateAutoCommand',
  'autoCommandIssueMove', 'autoCommandEnsureDig', 'releaseAutoCommand',
  'opAutoCommandDisable', 'runAutoCommandTick', 'autoCommandSupportTick',
  'autoCommandSupportCandidate', 'autoResolveStallOrder',
  'autoCommandStatusLine', 'autoCommandToggleNoAuto', 'autoCommandHqFor'
];
const CONSTS = [
  'AUTO_COMMAND_PLATOON_TYPES', 'AUTO_COMMAND_STALL_POLICY', 'AUTO_COMMAND_ACTIVE_STATUSES',
  'AUTO_COMMAND_SUPPORT_TYPES', 'AUTO_COMMAND_SUPPORT_NAME_RE'
];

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
        targetHex: (options && options.targetHex) || (last ? (last.col + ',' + last.row) : null),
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
    var artOk = true;
    function canIssueArtilleryStrike() { return artOk; }
    hardMode.enabled = true;
    hardMode.orders = [];
    hardMode.pendingOrders = [];
    hardMode.messengerQueue = [];
    appData.campaign.opMapGrid = {};
    appData.campaign.currentTurn = 1;
    appData.campaign.artilleryStrikesUsed = 0;
  `);
  CONSTS.forEach(c => s.run(sliceConst(AUTO_JS, c)));
  FNS.forEach(fn => s.run(sliceFunction(AUTO_JS, fn)));
  return s;
}

test('M4: статика — карточка «Занять линию», справка, обучение (О4), стопы §8', () => {
  // UI: карточка задачи occupy_line + валидация + taskWord
  assert.match(UI_JS, /\['occupy_line', '📏', 'Занять линию'/, 'карточка задачи «Занять линию»');
  assert.match(UI_JS, /\['capture_sector', 'occupy_line'\]\.includes\(value\)/, 'applyDraftField принимает occupy_line');
  assert.match(UI_JS, /\['capture_sector', 'occupy_line'\]\.includes\(state\.draft\.autoTask\)/, 'submit принимает occupy_line');
  assert.match(UI_JS, /acTask === 'occupy_line' \? 'занять линию'/, 'taskWord для occupy_line');
  assert.match(UI_JS, /\['capture_sector', 'occupy_line'\]\.includes\(acPrev\.task\)/, 'префилл не теряет occupy_line');
  // Справка (M4/О4)
  assert.match(UI_JS, /ℹ️ <b>Справка:<\/b> автономия — конфигурация штаба/, 'справка в панели автономии');
  assert.match(UI_JS, /«✋ Снять автономию» отменяет все авто-приказы/, 'справка: снятие автономии');
  // Обучение: курс командира батальона — раздел «Автономное управление ротой»
  assert.match(HTML, /\{ id: 'order_g', stage: 'orders', title: 'Автономное управление ротой'/,
    'шаг обучения order_g');
  assert.match(HTML, /if \(id === 'order_g'\) \{/, 'условие выполнения шага');
  assert.match(HTML, /units\[idx\]\.autoCommand && units\[idx\]\.autoCommand\.enabled/,
    'шаг завершается включённой автономией');
  assert.ok(HTML.indexOf("id: 'order_g'") > 0 && HTML.indexOf("id: 'order_g'") < HTML.indexOf("id: 'done', stage: null"),
    'order_g стоит перед финальным «done» кампании');
  // Ядро: occupy_line в политике стопов (§8: обход → терпение, пороги отхода)
  assert.match(AUTO_JS, /occupy_line: \['avoid', 'wait'\]/, 'политика стопов occupy_line (§8)');
  assert.match(AUTO_JS, /isOccupy = ac\.task === 'occupy_line'/, 'ветка occupy_line в evaluate');
  assert.match(AUTO_JS, /zone\.forEach\(key => \{ \/\/ zone — порядок гексов игрока/,
    'заполнение в порядке гексов игрока (§6.3)');
  assert.match(AUTO_JS, /ac\.task === 'occupy_line' \? 'занять позиции'/, 'строка статуса');
  // Кэш/подключение не тронуты
  assert.equal((SW.match(/'\.\/js\/auto_command\.js'/g) || []).length, 2, 'auto_command.js в кэше');
  assert.match(HTML, /<script src="js\/auto_command\.js"><\/script>/);
});

test('M4: occupy_line — гексы заполняются в ПОРЯДКЕ игрока, а не «ближайший свободный» (§6.3)', () => {
  const s = makeWorld();
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Штаб', type: 'company_hq', col: 5, row: 5, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'occupy_line', hexes: ['10,8', '11,8', '12,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'M1', type: 'infantry_platoon', col: 12, row: 9, rosterCompany: 'A' },
      { name: 'M2', type: 'infantry_platoon', col: 10, row: 9, rosterCompany: 'A' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = { '10,8': { types: ['grass'] }, '11,8': { types: ['grass'] }, '12,8': { types: ['grass'] } };
    var plan = evaluateAutoCommand(appData.campaign.opUnits[0], 0);
  `);
  const plan = s.evalCtx('plan');
  // Жадный «ближайший» дал бы M1→'12,8' (d=1); по порядку игрока первый
  // гекс '10,8' забирает ближайший M2, второй '11,8' — M1.
  assert.equal(plan.assignments[1], '11,8', `M1 получает второй гекс линии: ${JSON.stringify(plan.assignments)}`);
  assert.equal(plan.assignments[2], '10,8', `M2 получает первый гекс линии: ${JSON.stringify(plan.assignments)}`);
});

test('M4: occupy_line — стоящий на линии закрепляется; занятый/с врагом/чужой — пропуск', () => {
  const s = makeWorld();
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Штаб', type: 'company_hq', col: 5, row: 5, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'occupy_line', hexes: ['10,8', '11,8', '12,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'M1', type: 'infantry_platoon', col: 11, row: 8, rosterCompany: 'A' },
      { name: 'M2', type: 'infantry_platoon', col: 10, row: 9, rosterCompany: 'A' }
    ];
    // Враг на первом гексе линии — его не назначаем (defend-правило §6.3)
    appData.campaign.enemyOpUnits = [{ name: 'Противник', col: 10, row: 8, detected: true, side: 'enemy' }];
    appData.campaign.opMapGrid = { '10,8': { types: ['grass'] }, '11,8': { types: ['grass'] }, '12,8': { types: ['grass'] } };
    var plan = evaluateAutoCommand(appData.campaign.opUnits[0], 0);
    runAutoCommandTick();
    var digs = hardMode.orders.filter(o => o.type === 'dig_in' && o.autoIssued).map(o => Number(o.toUnitId));
    var task = appData.campaign.opUnits[0].autoCommand.task;
  `);
  const plan = s.evalCtx('plan');
  assert.equal(plan.assignments[1], '11,8', 'стоящий на линии закреплён за своим гексом');
  assert.equal(plan.assignments[2], '12,8', 'M2 идёт на первый СВОБОДНЫЙ гекс игрока (10,8 занят врагом → 11,8 занят M1 → 12,8)');
  assert.ok(!Object.values(plan.assignments).includes('10,8'), 'гекс с обнаруженным врагом не назначается');
  assert.equal(s.evalCtx('task'), 'occupy_line', 'автопереключения в defend нет (это не capture)');
  assert.ok(s.evalCtx('digs').includes(1), 'стоящий на линии принят к окопыванию (end-state)');
});

test('M4: occupy_line — statusLine и поведение стопов как defend (§6.3/§8)', () => {
  const s = makeWorld();
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Штаб', type: 'company_hq', col: 5, row: 5, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'occupy_line', hexes: ['10,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'M1', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = { '10,8': { types: ['grass'] } };
    var status = autoCommandStatusLine(0);
    var seq = AUTO_COMMAND_STALL_POLICY['occupy_line'];
  `);
  const status = String(s.evalCtx('status'));
  assert.match(status, /🤖 Автономно: занять позиции/);
  assert.deepEqual(Array.from(s.evalCtx('seq')), ['avoid', 'wait'], 'политика стопов occupy_line = defend (§8)');
});

// ── Баланс-прогон на «картах» (M4) ──────────────────────────────────────────
function balanceScenario(name, cfg) {
  test(`M4 баланс: ${name} — тики без исключений, всё в зоне, без наложений, без спама`, () => {
    const s = makeWorld();
    s.run(cfg.setup);
    s.run(`
      runAutoCommandTick();
      var after1 = issuedCalls.length;
      runAutoCommandTick();
      var after2 = issuedCalls.length;
      runAutoCommandTick();
      var after3 = issuedCalls.length;
      var plans = ${JSON.stringify(cfg.hubs)}.map(i => {
        const p = (appData.campaign.opUnits[i].autoCommand || {}).plan || {};
        return { assign: p.assignments || {}, hash: p.stateHash };
      });
      var zoneSets = ${JSON.stringify(cfg.hubs)}.map(i => Array.from(new Set(appData.campaign.opUnits[i].autoCommand.hexes)));
    `);
    const after1 = s.evalCtx('after1');
    const after2 = s.evalCtx('after2');
    const after3 = s.evalCtx('after3');
    assert.ok(after1 >= 1, 'первый тик выдал приказы');
    assert.equal(after2, after1, `issue-on-change: второй тик без новой выдачи (было ${after1})`);
    assert.equal(after3, after2, `issue-on-change: третий тик без новой выдачи (было ${after2})`);
    const plans = JSON.parse(JSON.stringify(s.evalCtx('plans')));
    const zoneSets = JSON.parse(JSON.stringify(s.evalCtx('zoneSets')));
    // Все назначения — внутри своей зоны; между хабами без наложений.
    const seen = {};
    plans.forEach((pl, hi) => {
      const keys = Object.values(pl.assign);
      assert.ok(keys.length >= 1 || cfg.allowEmpty, `хаб ${cfg.hubs[hi]} назначил гексы: ${JSON.stringify(pl.assign)}`);
      keys.forEach(k => {
        assert.ok(zoneSets[hi].includes(k), `назначение вне зоны: ${k}`);
        assert.ok(!seen[k], `наложение гекса ${k} между хабами (${seen[k]} и ${cfg.hubs[hi]})`);
        seen[k] = cfg.hubs[hi];
      });
      assert.ok(pl.hash, 'stateHash посчитан');
    });
  });
}

// «Карта 1» — маленькая, одна рота, зона 3 гекса, 4 взвода.
balanceScenario('малая карта, одна рота', {
  hubs: [0],
  setup: `
    appData.campaign.opUnits = [
      { name: 'Штаб', type: 'company_hq', col: 2, row: 2, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['4,4', '5,4', '6,4'],
          roe: 'hold', reserve: 1, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'V1', type: 'infantry_platoon', col: 1, row: 4, rosterCompany: 'A' },
      { name: 'V2', type: 'infantry_platoon', col: 1, row: 5, rosterCompany: 'A' },
      { name: 'V3', type: 'infantry_platoon', col: 2, row: 4, rosterCompany: 'A' },
      { name: 'V4', type: 'infantry_platoon', col: 2, row: 5, rosterCompany: 'A' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = { '4,4': { types: ['grass'] }, '5,4': { types: ['grass'] }, '6,4': { types: ['grass'] } };
  `
});

// «Карта 2» — две роты с общей зоной (claims) + occupy_line.
balanceScenario('две роты, общая зона, occupy_line', {
  hubs: [0, 1],
  setup: `
    const zone = ['8,6', '9,6', '10,6', '11,6'];
    const acfg = () => ({ enabled: true, task: 'occupy_line', hexes: zone.slice(),
      roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
      members: {}, plan: {}, log: [] });
    appData.campaign.opUnits = [
      { name: 'Штаб A', type: 'company_hq', col: 4, row: 6, rosterCompany: 'A', autoCommand: acfg() },
      { name: 'Штаб B', type: 'company_hq', col: 15, row: 8, rosterCompany: 'B', autoCommand: acfg() },
      { name: 'A1', type: 'infantry_platoon', col: 6, row: 7, rosterCompany: 'A' },
      { name: 'A2', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' },
      { name: 'B1', type: 'infantry_platoon', col: 13, row: 7, rosterCompany: 'B' },
      { name: 'B2', type: 'infantry_platoon', col: 14, row: 7, rosterCompany: 'B' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = {};
    zone.forEach(k => { appData.campaign.opMapGrid[k] = { types: ['grass'] }; });
  `
});

// «Карта 3» — батальон + резерв игрока + враг в зоне + поддержка.
balanceScenario('батальон, резерв, враг в зоне, поддержка', {
  hubs: [0],
  setup: `
    appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 3, row: 3,
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['7,7', '8,7', '9,7', '10,7'],
          roe: 'engage', reserve: 0, reserveUnitId: 5, attachments: [8], attachmentPositions: { '8': '3,3' },
          members: {}, plan: {}, log: [] } },
      { name: 'Штаб A', type: 'company_hq', col: 1, row: 1, rosterCompany: 'A' },
      { name: 'V1', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' },
      { name: 'V2', type: 'infantry_platoon', col: 6, row: 9, rosterCompany: 'A' },
      { name: 'V3', type: 'infantry_platoon', col: 7, row: 8, rosterCompany: 'B' },
      { name: 'V4', type: 'infantry_platoon', col: 7, row: 9, rosterCompany: 'B' },
      { name: 'R', type: 'infantry_platoon', col: 3, row: 4, rosterCompany: 'A' },
      { name: 'Миномёт', type: 'mortar_battery', col: 3, row: 3, mobility: 'foot' }
    ];
    appData.campaign.enemyOpUnits = [{ name: 'Противник', col: 10, row: 7, detected: true, side: 'enemy' }];
    appData.campaign.opMapGrid = {};
    ['7,7', '8,7', '9,7', '10,7'].forEach(k => { appData.campaign.opMapGrid[k] = { types: ['grass'] }; });
  `
});

console.log(`\nИтог M4 occupy_line+polish: PASS ${n} · FAIL ${f.length}`);
if (f.length) { f.forEach(x => console.log('  ✗ ' + x)); process.exit(1); }
