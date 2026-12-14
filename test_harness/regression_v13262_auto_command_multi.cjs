'use strict';
// ⚡ v13.262 (M3): несколько рот + поддержка.
//    ТЗ: docs/AUTO_COMMAND_COMPANY_SPEC.md §10/§14/§17.
//    Сценарии: две роты делят общую зону без наложений (ближайший гекс —
//    своей роте, stateHash с claims), уровень батальона (подчинённые — все
//    взводы рот, резерв — reserveUnitId, приоритет эшелона), поддержка:
//    prep на своей позиции без автопохода + огневой приказ по обнаруженному
//    врагу в зоне (лимиты/дедуп как у игрока, §10).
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

// Две роты (A — idx1, B — idx2) с ОБЩЕЙ зоной + 3 взвода у каждой.
function setupTwoCompanies(s, extra) {
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 0, row: 0 },
      { name: 'Штаб роты A', type: 'company_hq', col: 5, row: 5, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['10,8', '11,8', '12,8', '13,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'Штаб роты B', type: 'company_hq', col: 6, row: 12, rosterCompany: 'B',
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['10,8', '11,8', '12,8', '13,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'A1', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' },
      { name: 'A2', type: 'infantry_platoon', col: 6, row: 9, rosterCompany: 'A' },
      { name: 'A3', type: 'infantry_platoon', col: 7, row: 8, rosterCompany: 'A' },
      { name: 'B1', type: 'infantry_platoon', col: 7, row: 10, rosterCompany: 'B' },
      { name: 'B2', type: 'infantry_platoon', col: 7, row: 11, rosterCompany: 'B' },
      { name: 'B3', type: 'infantry_platoon', col: 8, row: 10, rosterCompany: 'B' },
      { name: 'Миномётная рота', type: 'mortar_battery', col: 4, row: 5 }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = {};
    ['10,8', '11,8', '12,8', '13,8'].forEach(k => { appData.campaign.opMapGrid[k] = { types: ['grass'] }; });
  `);
  if (extra) s.run(extra);
}

test('M3: статика — батальон в UI, поддержка (attach), reserveUnitId/attachments в submit', () => {
  // Кнопка автономии и popup — для роты и батальона
  assert.match(UI_JS, /unit\.type === 'company_hq' \|\| unit\.type === 'battalion_hq'/,
    'кнопка автономии для батальона');
  assert.match(HTML, /\|\| unit\.type === 'battalion_hq'\) && idx >= 0 && typeof autoCommandStatusLine/,
    'popup: статус автономии и для батальона');
  // Поддержка: select + map-pick + confirm/remove
  assert.match(UI_JS, /data-draft-field="attachUnitId"/, 'select подразделения поддержки');
  assert.match(UI_JS, /pointPicker\('Назначить позицию поддержки/, 'map-pick позиции (§10: один раз)');
  assert.match(UI_JS, /data-cmd="attach-confirm"/, 'кнопка «Придать на позицию»');
  assert.match(UI_JS, /action === 'attach-confirm'/, 'обработчик attach-confirm');
  assert.match(UI_JS, /data-cmd="attach-remove"/, 'кнопка удаления поддержки');
  assert.match(UI_JS, /state\.mapPick === 'attach'/, 'ветка подсказки mapPick');
  assert.match(UI_JS, /mapPick === 'attach'/, 'ветка выбора гекса');
  assert.match(UI_JS, /draft\.attachPos = key/, 'handleQuickMapPick: attach → позиция');
  assert.equal((UI_JS.match(/attach: 'Кликните по гексу — позиция для приданной поддержки/g) || []).length, 2,
    'подсказка attach в обеих картах подсказок');
  // Поля черновика + префилл
  assert.match(UI_JS, /field === 'attachUnitId'\) draft\.attachUnitId/);
  assert.match(UI_JS, /field === 'autoReserveUnit'\) draft\.autoReserveUnit/);
  assert.match(UI_JS, /acPrev\.attachmentPositions/, 'префилл позиций из autoCommand');
  // Резерв батальона — игрок (§17)
  assert.match(UI_JS, /Резерв \(назначает игрок\)/, 'select резерва батальона');
  // Submit: reserveUnitId + attachments + attachmentPositions
  assert.match(UI_JS, /reserveUnitId: reserveUnitId,/);
  assert.match(UI_JS, /attachments: attachIds,/);
  assert.match(UI_JS, /attachmentPositions: attachPositions,/);
  assert.match(UI_JS, /picked\.unit\.type !== 'company_hq' && picked\.unit\.type !== 'battalion_hq'/,
    'submit принимает роту и батальон');
  // Ядро: маркеры M3
  assert.match(AUTO_JS, /function autoCommandSupportTick\(/);
  assert.equal((AUTO_JS.match(/autoCommandSupportTick\(\)/g) || []).length >= 2, true,
    'support tick вызывается из runAutoCommandTick');
  assert.match(AUTO_JS, /function autoCommandClaims\(/);
  assert.match(AUTO_JS, /hq\.type !== 'company_hq' && hq\.type !== 'battalion_hq'/);
  assert.match(AUTO_JS, /isBattalion = hq\.type === 'battalion_hq'/, 'подчинённые батальона — все взводы');
  assert.match(AUTO_JS, /plan\.skips\[id\] = 'battalion'/, 'приоритет эшелона');
  assert.match(AUTO_JS, /claims,\s+\/\/ M3: занятость чужими штабами/, 'claims в stateHash');
  assert.match(AUTO_JS, /ЛЮБОЙ живой наш взвод/, 'ownOnZone — любой наш взвод (§14)');
  assert.match(AUTO_JS, /Number\.isInteger\(ru\) && withPos\.indexOf\(ru\) >= 0\) \? \[ru\] : \[\]/,
    'резерв батальона = [reserveUnitId] (§17)');
  assert.equal((SW.match(/'\.\/js\/auto_command\.js'/g) || []).length, 2, 'auto_command.js в кэше');
  assert.match(HTML, /<script src="js\/auto_command\.js"><\/script>/);
});

test('M3: кандидат поддержки — типы/название, взводы и штабы не считаются (§10)', () => {
  const s = makeWorld();
  setupTwoCompanies(s);
  s.run(`
    var candMortar = autoCommandSupportCandidate(appData.campaign.opUnits[9]);
    var candPlatoon = autoCommandSupportCandidate(appData.campaign.opUnits[3]);
    var candHq = autoCommandSupportCandidate(appData.campaign.opUnits[1]);
    appData.campaign.opUnits.push({ name: 'Противотанковый взвод', type: 'at_gun', col: 1, row: 1 });
    var candAt = autoCommandSupportCandidate(appData.campaign.opUnits[10]);
  `);
  assert.equal(s.evalCtx('candMortar'), true, 'mortar_battery — кандидат');
  assert.equal(s.evalCtx('candAt'), true, 'at_gun — кандидат');
  assert.equal(s.evalCtx('candPlatoon'), false, 'взвод — не поддержка');
  assert.equal(s.evalCtx('candHq'), false, 'штаб — не поддержка');
});

test('M3: две роты делят сектор без наложений (§14: ближайший гекс — своей роте)', () => {
  const s = makeWorld();
  setupTwoCompanies(s);
  s.run(`
    runAutoCommandTick();
    var planA = appData.campaign.opUnits[1].autoCommand.plan;
    var planB = appData.campaign.opUnits[2].autoCommand.plan;
    var tA = Object.values(planA.assignments);
    var tB = Object.values(planB.assignments);
    var overlap = tA.filter(k => tB.indexOf(k) >= 0);
  `);
  const tA = Array.from(s.evalCtx('tA'));
  const tB = Array.from(s.evalCtx('tB'));
  const overlap = Array.from(s.evalCtx('overlap'));
  assert.ok(tA.length >= 1, 'рота A получила назначения: ' + JSON.stringify(tA));
  assert.ok(tB.length >= 1, 'рота B получила назначения (близкий гекс достался своей роте): ' + JSON.stringify(tB));
  assert.deepEqual(overlap, [], 'нет гексов, назначенным обеим ротам');
  const zone = ['10,8', '11,8', '12,8', '13,8'];
  tA.concat(tB).forEach(k => assert.ok(zone.includes(k), 'назначение внутри зоны: ' + k));
});

test('M3: смена плана соседней роты будит наш тик — claims в stateHash (§7/§14)', () => {
  const s = makeWorld();
  setupTwoCompanies(s);
  s.run(`
    runAutoCommandTick();
    var hashB1 = appData.campaign.opUnits[2].autoCommand.plan.stateHash;
    // Зона роты A меняется → тик сначала перепланирует A (новые claims),
    // затем B видит другие claims → новый хеш → план B обновляется (§7/§14)
    appData.campaign.opUnits[1].autoCommand.hexes = ['20,15'];
    var before = issuedCalls.length;
    runAutoCommandTick();
    var hashB2 = appData.campaign.opUnits[2].autoCommand.plan.stateHash;
    var issuedAfter = issuedCalls.length - before;
    // Контроль: сам B ничего не менял — только claims соседа
    var zoneBUnchanged = JSON.stringify(appData.campaign.opUnits[2].autoCommand.hexes);
  `);
  assert.notEqual(s.evalCtx('hashB1'), s.evalCtx('hashB2'),
    'чужие claims входят в stateHash — тик обновил план B');
  assert.equal(s.evalCtx('zoneBUnchanged'), JSON.stringify(['10,8', '11,8', '12,8', '13,8']),
    'зона B не менялась — будит именно смена плана соседа');
  assert.ok(s.evalCtx('issuedAfter') >= 0, 'тик отработал (выдача/пересчёт)');
});

test('M3: батальон — подчинённые все взводы рот, резерв назначает игрок (§17)', () => {
  const s = makeWorld();
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 5, row: 5,
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['10,8', '11,8', '12,8'],
          roe: 'hold', reserve: 0, reserveUnitId: 6, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'Штаб роты A', type: 'company_hq', col: 1, row: 1, rosterCompany: 'A' },
      { name: 'Штаб роты B', type: 'company_hq', col: 20, row: 10, rosterCompany: 'B' },
      { name: 'A1', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' },
      { name: 'A2', type: 'infantry_platoon', col: 6, row: 9, rosterCompany: 'A' },
      { name: 'B1', type: 'infantry_platoon', col: 16, row: 8, rosterCompany: 'B' },
      { name: 'B2', type: 'infantry_platoon', col: 16, row: 9, rosterCompany: 'B' },
      { name: 'B3', type: 'infantry_platoon', col: 17, row: 8, rosterCompany: 'B' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = { '10,8': { types: ['grass'] }, '11,8': { types: ['grass'] }, '12,8': { types: ['grass'] } };
    var members = autoCommandSubordinates(0);
    var plan = evaluateAutoCommand(appData.campaign.opUnits[0], 0);
    appData.campaign.opUnits[0].autoCommand.reserveUnitId = null;
    var planNoReserve = evaluateAutoCommand(appData.campaign.opUnits[0], 0);
  `);
  const members = Array.from(s.evalCtx('members')).map(Number).sort((a, b) => a - b);
  assert.deepEqual(members, [3, 4, 5, 6, 7], 'подчинённые батальона — все взводы обеих рот');
  const plan = s.evalCtx('plan');
  assert.deepEqual(Array.from(plan.reserve).map(Number), [6], 'резерв = назначенный игроком reserveUnitId');
  assert.equal(plan.skips[6], 'reserve', 'резерв — под резервным skip');
  assert.ok(Object.keys(plan.assignments).length >= 1, 'остальные занимают гексы зоны');
  const planNoReserve = s.evalCtx('planNoReserve');
  assert.deepEqual(Array.from(planNoReserve.reserve), [], 'без reserveUnitId резерва нет (бот не выбирает)');
});

test('M3: приоритет эшелона — компания скипает взводы включённого батальона (§14/§17)', () => {
  const s = makeWorld();
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 5, row: 5,
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['10,8', '11,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'Штаб роты A', type: 'company_hq', col: 1, row: 1, rosterCompany: 'A',
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['10,8', '11,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'A1', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' },
      { name: 'A2', type: 'infantry_platoon', col: 6, row: 9, rosterCompany: 'A' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = { '10,8': { types: ['grass'] }, '11,8': { types: ['grass'] } };
    var planCompany = evaluateAutoCommand(appData.campaign.opUnits[1], 1);
    var planBattalion = evaluateAutoCommand(appData.campaign.opUnits[0], 0);
  `);
  const planCompany = s.evalCtx('planCompany');
  assert.equal(planCompany.skips[2], 'battalion', 'взвод закреплён за батальоном');
  assert.equal(planCompany.skips[3], 'battalion', 'второй взвод тоже');
  assert.deepEqual(Object.keys(planCompany.assignments), [], 'компания взводы батальона не двигает');
  const planBattalion = s.evalCtx('planBattalion');
  assert.ok(Object.keys(planBattalion.assignments).length >= 1, 'батальон назначает сам');
});

test('M3: поддержка — prep на своей позиции, без дублей и без автопохода (§10)', () => {
  const s = makeWorld();
  setupTwoCompanies(s, `
    // Рота A: поддержка придана, позиция совпадает с местом юнита
    appData.campaign.opUnits[1].autoCommand.attachments = [9];
    appData.campaign.opUnits[1].autoCommand.attachmentPositions = { '9': '4,5' };
    // Зона роты A — другая (чтобы планы не мешали), рота B выключена
    appData.campaign.opUnits[1].autoCommand.hexes = ['10,8'];
    appData.campaign.opUnits[2].autoCommand.enabled = false;
  `);
  s.run(`
    runAutoCommandTick();
    var prepCalls = issuedCalls.filter(c => c.targetId === 9 && c.type === 'prep_positions');
    var movesForSupport = issuedCalls.filter(c => c.targetId === 9 && c.type === 'move').length +
      hardMode.orders.filter(o => Number(o.toUnitId) === 9 && o.type === 'move').length;
    runAutoCommandTick(); // второй тик — без дубля prep
    var prepCount = hardMode.orders.filter(o => Number(o.toUnitId) === 9 && o.type === 'prep_positions').length;
  `);
  const prepCalls = s.evalCtx('prepCalls');
  assert.equal(prepCalls.length, 1, 'prep_positions выдан один раз');
  assert.equal(prepCalls[0].options.targetHex, '4,5', 'prep на гексе позиции поддержки');
  assert.equal(s.evalCtx('movesForSupport'), 0, 'автопохода поддержки нет (§10)');
  assert.equal(s.evalCtx('prepCount'), 1, 'второй тик — без дубля prep');
});

test('M3: поддержка вне своей позиции — prep не выдаётся (§10)', () => {
  const s = makeWorld();
  setupTwoCompanies(s, `
    appData.campaign.opUnits[1].autoCommand.attachments = [9];
    appData.campaign.opUnits[1].autoCommand.attachmentPositions = { '9': '14,5' }; // юнит стоит на 4,5
    appData.campaign.opUnits[2].autoCommand.enabled = false;
  `);
  s.run(`
    runAutoCommandTick();
    var prepCalls = issuedCalls.filter(c => c.targetId === 9 && c.type === 'prep_positions').length;
  `);
  assert.equal(s.evalCtx('prepCalls'), 0, 'позиция не совпала — расчистка не выдаётся');
});

test('M3: огневой приказ по обнаруженному врагу в зоне + дедуп + лимит (§10)', () => {
  const s = makeWorld();
  setupTwoCompanies(s, `
    appData.campaign.opUnits[1].autoCommand.attachments = [9];
    appData.campaign.opUnits[1].autoCommand.attachmentPositions = { '9': '4,5' };
    appData.campaign.opUnits[1].autoCommand.hexes = ['10,8', '11,8'];
    appData.campaign.opUnits[2].autoCommand.enabled = false;
    appData.campaign.enemyOpUnits = [
      { name: 'Противник', col: 11, row: 8, detected: true, side: 'enemy' },
      { name: 'Ещё', col: 12, row: 8, detected: false, side: 'enemy' } // не обнаружен — не считается
    ];
  `);
  s.run(`
    runAutoCommandTick();
    var strikes1 = hardMode.orders.filter(o => o.type === 'artillery_strike');
    runAutoCommandTick(); // дедуп: второй тик без нового удара
    var strikes2 = hardMode.orders.filter(o => o.type === 'artillery_strike');
    // Лимит артударов исчерпан → новая выдача невозможна
    appData.campaign.artilleryStrikesUsed = 4;
    appData.campaign.enemyOpUnits[0].col = 10; // другой гекс в зоне
    runAutoCommandTick();
    var strikes3 = hardMode.orders.filter(o => o.type === 'artillery_strike');
  `);
  const strikes1 = s.evalCtx('strikes1');
  assert.equal(strikes1.length, 1, 'ровно один огневой приказ');
  assert.equal(strikes1[0].targetHex, '11,8', 'цель — гекс обнаруженного врага в зоне');
  assert.equal(Number(strikes1[0].fromUnitId), 1, 'приказ от штаба роты');
  assert.equal(strikes1[0].toUnitId, -1, 'не адресован отряду (форма заказа)');
  assert.equal(s.evalCtx('strikes2.length'), 1, 'дедуп: активный удар на гекс не дублируется');
  assert.equal(s.evalCtx('strikes3.length'), 1, 'лимит 4 — новый удар не выдан');
});

test('M3: без обнаруженного врага в зоне и без артподдержки — огневых приказов нет (§10)', () => {
  const s = makeWorld();
  setupTwoCompanies(s, `
    appData.campaign.opUnits[1].autoCommand.attachments = [9];
    appData.campaign.opUnits[1].autoCommand.attachmentPositions = { '9': '4,5' };
    appData.campaign.opUnits[2].autoCommand.enabled = false;
  `);
  s.run(`
    runAutoCommandTick();
    var strikesNoEnemy = hardMode.orders.filter(o => o.type === 'artillery_strike').length;
    // Враг обнаружен, но артподдержка недоступна
    appData.campaign.enemyOpUnits = [{ name: 'Противник', col: 10, row: 8, detected: true, side: 'enemy' }];
    artOk = false;
    runAutoCommandTick();
    var strikesNoSupport = hardMode.orders.filter(o => o.type === 'artillery_strike').length;
  `);
  assert.equal(s.evalCtx('strikesNoEnemy'), 0, 'врага в зоне нет — удара нет');
  assert.equal(s.evalCtx('strikesNoSupport'), 0, 'canIssueArtilleryStrike=false — удара нет');
});

test('M3: autoCommandHqFor и статус — для батальона тоже (§17)', () => {
  const s = makeWorld();
  s.run(`
    appData.campaign.opUnits = [
      { name: 'Батальон', type: 'battalion_hq', col: 5, row: 5,
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['10,8'],
          roe: 'hold', reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
          members: {}, plan: {}, log: [] } },
      { name: 'A1', type: 'infantry_platoon', col: 6, row: 8, rosterCompany: 'A' }
    ];
    appData.campaign.enemyOpUnits = [];
    appData.campaign.opMapGrid = { '10,8': { types: ['grass'] } };
    var hqOf = autoCommandHqFor(1);
    var status = autoCommandStatusLine(0);
  `);
  assert.equal(s.evalCtx('hqOf'), 0, 'взвод привязан к батальону');
  const status = String(s.evalCtx('status'));
  assert.match(status, /🤖 Автономно: закрепиться в зоне/);
});

console.log(`\nИтог M3 несколько рот + поддержка: PASS ${n} · FAIL ${f.length}`);
if (f.length) { f.forEach(x => console.log('  ✗ ' + x)); process.exit(1); }
