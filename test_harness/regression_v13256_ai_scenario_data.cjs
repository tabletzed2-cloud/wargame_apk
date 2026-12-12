'use strict';
// ⚡ v13.257 (п.2 обзора): гарнизоны и отход ИИ строятся из ДАННЫХ сценария,
// а не из констант карты «Валенсия».
//   • operationalAIStrategyTasks берёт гексы из CAMPAIGN_OBJECTIVE_DEFINITIONS
//     своей фракции, из ДОТов на оперативной карте и из своей зоны размещения;
//   • отход доступен любой фракции и с любой позиции, а гексы отхода берутся
//     из доктрины, иначе из данных сценария.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sliceConst } = require('./extract');
const ROOT = path.resolve(__dirname, '..');

let n = 0;
const failed = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { failed.push(name + ': ' + e.message); console.log('✗', name, e.message, e.stack.split('\n')[1]); }
}

// Формат как в движке: getOpHexNeighbors(col, row) -> [{col,row}].
function hexNeighbors(col, row) {
  return [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dc, dr]) => ({ col: col + dc, row: row + dr }));
}

function sandbox(campaign, extra = {}) {
  const logs = [];
  const ctx = {
    appData: { campaign }, hardMode: { enemyPhoneLines: [] },
    signalEquipmentFor: () => ({ radios: 0, companyRadios: 0, radioRange: 20 }),
    getOpHexDistance: (a, b, x, y) => Math.abs(Number(a) - Number(x)) + Math.abs(Number(b) - Number(y)),
    getRouteToTarget: (a, b, x, y) => {
      const out = []; let col = Number(a), row = Number(b);
      while (col !== Number(x)) { col += Math.sign(Number(x) - col); out.push({ col, row }); }
      while (row !== Number(y)) { row += Math.sign(Number(y) - row); out.push({ col, row }); }
      return out;
    },
    getOpPlannedMoveCost: () => 1,
    isStaticOpUnit: unit => !!unit && unit.type === 'fortification',
    isMediumArtillery: unit => !!(unit && unit.isArtillery),
    hasAtGunWeapons: () => false, hasMgWeapons: () => true,
    isArmoredUnit: unit => !!(unit && unit.armored),
    isOpUnitWipedOut: () => false,
    operationalUnitInTacticalBattle: () => false,
    operationalAmmoSquads: unit => (unit && unit.squads) || [],
    operationalUnitHasAmmo: () => true,
    tacticalIsEngineer: () => false,
    getOperationalMorale: unit => unit && unit.operationalMorale,
    isOperationalMoraleUnit: () => true,
    getOpHexNeighbors: hexNeighbors,
    log: message => logs.push(String(message)),
    saveData: () => {}, redrawOperationalMap: () => {},
    ...extra
  };
  ctx.logs = logs;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/tactical_rules.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/operational_engine.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/operational_garrison.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/operational_ai.js'), 'utf8'), ctx);
  return ctx;
}

function infantry(name, col, row) {
  return { name, col, row, ap: 2, squads: [{ fighters: [{ hp: 1 }, { hp: 1 }] }] };
}

function scenarioCampaign(overrides = {}) {
  return Object.assign({
    active: true, online: false, currentTurn: 1, playerFaction: 'A.I.R.F.', scenario: 'grid-test',
    enemyOpUnits: [infantry('1-й взвод', 4, 6), infantry('2-й взвод', 4, 7)],
    opUnits: [], opMapGrid: { '4,7': { types: ['grass'], markers: [] } },
    enemyAIDoctrine: { version: 1, faction: 'BeVe', strategyId: 'beve_defense', mode: 'defense',
      label: 'Оборона', plan: { objectives: [[4, 7]], retreatHexes: [] } }
  }, overrides);
}

// ── 1. Гарнизон собирается из целей сценария, а не из констант ──
test('гарнизон строится по гексам целей сценария', () => {
  const campaign = scenarioCampaign();
  const ctx = sandbox(campaign);
  ctx.CAMPAIGN_OBJECTIVE_DEFINITIONS = { 'grid-test': { BeVe: {
    primary: [{ id: 'hold-far', kind: 'hold_at_deadline', col: 9, row: 2, label: 'Держать (9,2).' }],
    additional: [{ id: 'both-dots', kind: 'control_at_deadline', hexes: [[7, 11], [1, 4]], label: 'Оба гекса.' }]
  } } };
  ctx.SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES = { 'grid-test': { BeVe: [[4, 7], [5, 7]] } };
  const tasks = ctx.operationalAIStrategyTasks(campaign.enemyAIDoctrine);
  const hexes = tasks.map(task => `${task.objective.col},${task.objective.row}`);
  ['9,2', '7,11', '1,4'].forEach(hex => assert.ok(hexes.includes(hex), `цель ${hex} попала в гарнизон`));
  // Приоритет берётся из типа цели: hold_at_deadline (9) раньше control_at_deadline (6).
  const far = tasks.find(task => task.objective.col === 9 && task.objective.row === 2);
  const dots = tasks.find(task => task.objective.col === 7 && task.objective.row === 11);
  assert.equal(far.priority, 9);
  assert.equal(dots.priority, 6);
  // Ни одного гекса из старого списка констант, которых нет в данных сценария.
  ['8,10', '3,5', '5,6', '7,8', '8,8', '10,7'].forEach(hex =>
    assert.ok(!hexes.includes(hex), `константа ${hex} больше не используется`));
});

// ── 2. ДОТы на карте держит пехота ──
test('ДОТы на оперативной карте становятся задачами гарнизона', () => {
  const campaign = scenarioCampaign({ opMapGrid: {
    '4,7': { types: ['grass'], markers: ['dot'] },
    '2,3': { types: ['bunker'], markers: [] },
    '6,6': { types: ['grass'], markers: [] }
  } });
  const ctx = sandbox(campaign);
  const tasks = ctx.operationalAIStrategyTasks(campaign.enemyAIDoctrine);
  const dots = tasks.filter(task => task.objective.taskKind === 'fortification')
    .map(task => `${task.objective.col},${task.objective.row}`);
  assert.deepEqual(Array.from(dots).sort(), ['2,3', '4,7']);
  assert.ok(tasks.filter(task => task.objective.taskKind === 'fortification').every(task => task.role === 'infantry'));
});

// ── 3. Заслон и тыл берутся из зоны размещения сценария ──
test('заслон выводится из своей зоны размещения', () => {
  const campaign = scenarioCampaign({ opUnits: [infantry('Наш взвод', 1, 1)] });
  const ctx = sandbox(campaign);
  ctx.SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES = { 'grid-test': { BeVe: [[4, 10], [5, 10], [6, 10]] } };
  ctx.CAMPAIGN_OBJECTIVE_DEFINITIONS = {};
  const tasks = ctx.operationalAIStrategyTasks(campaign.enemyAIDoctrine);
  const screens = tasks.filter(task => task.objective.taskKind === 'screen')
    .map(task => `${task.objective.col},${task.objective.row}`);
  assert.ok(screens.length > 0, 'заслон назначен');
  // Противник у (1,1) — заслон обязан быть на ближайших к нему гексах зоны.
  screens.forEach(hex => assert.ok(['4,10', '5,10'].includes(hex), `заслон ${hex} из зоны размещения`));
});

// ── 4. Без данных сценария гарнизон не выдумывает координаты ──
test('без целей и зоны размещения гарнизон пуст', () => {
  const campaign = scenarioCampaign();
  const ctx = sandbox(campaign);
  ctx.CAMPAIGN_OBJECTIVE_DEFINITIONS = {};
  ctx.SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES = {};
  assert.deepEqual(Array.from(ctx.operationalAIStrategyTasks({ ...campaign.enemyAIDoctrine, plan: { objectives: [] } })), []);
});

// ── 5. Отход работает для атакующей фракции (раньше только BeVe/2,7) ──
test('отход доступен любой фракции и с любой позиции', () => {
  const defender = infantry('Обороняющийся взвод', 6, 5);
  const attacker = infantry('Превосходящие силы', 6, 4);
  attacker.squads = [{ fighters: [{ hp: 1 }, { hp: 1 }, { hp: 1 }, { hp: 1 }] }];
  const campaign = scenarioCampaign({
    playerFaction: 'BeVe',                       // ИИ здесь — A.I.R.F.
    enemyOpUnits: [defender], opUnits: [attacker],
    enemyAIDoctrine: { version: 1, faction: 'A.I.R.F.', strategyId: 'airf_road_breakthrough', mode: 'main_breakthrough',
      label: 'Прорыв', plan: { objectives: [[9, 9]], retreatHexes: [] } }
  });
  const ctx = sandbox(campaign);
  ctx.SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES = { 'grid-test': { 'A.I.R.F.': [[0, 13], [1, 13], [2, 13]] } };
  defender.enemyAI = { objectiveId: 'plan' };
  const retreat = ctx.operationalAIRetreatTask(defender, campaign.enemyAIDoctrine, [attacker]);
  assert.ok(retreat && retreat.route.length, 'отход начат');
  assert.equal(defender.enemyAI.orderType, 'retreat');
  assert.ok(ctx.logs.some(line => /A\.I\.R\.F\.: Обороняющийся взвод оставляет гекс 6,5/.test(line)), 'в логе названы фракция и гекс');
  // Гекс отхода — из данных сценария, а не из старого списка [[3,5],[4,5],[5,6],[4,7]].
  assert.ok(['0,13', '1,13', '2,13'].includes(`${retreat.target.col},${retreat.target.row}`),
    `точка отхода ${retreat.target.col},${retreat.target.row} взята из зоны размещения`);
});

// ── 6. Гексы отхода из доктрины имеют приоритет над зоной размещения ──
test('гексы отхода доктрины уважаются', () => {
  const defender = infantry('Заслон', 4, 5);
  const attacker = infantry('Танки', 4, 4);
  attacker.armored = true;
  attacker.squads = [{ fighters: [{ hp: 1 }, { hp: 1 }, { hp: 1 }, { hp: 1 }] }];
  const campaign = scenarioCampaign({
    enemyOpUnits: [defender], opUnits: [attacker],
    enemyAIDoctrine: { version: 1, faction: 'BeVe', strategyId: 'beve_defense', mode: 'defense',
      label: 'Оборона', plan: { objectives: [[4, 7]], retreatHexes: [[3, 9]] } }
  });
  const ctx = sandbox(campaign);
  ctx.SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES = { 'grid-test': { BeVe: [[11, 8]] } };
  defender.enemyAI = {};
  const retreat = ctx.operationalAIRetreatTask(defender, campaign.enemyAIDoctrine, [attacker]);
  assert.ok(retreat, 'отход начат');
  assert.deepEqual({ col: retreat.target.col, row: retreat.target.row }, { col: 3, row: 9 });
});

// ── 7. Нет безопасной точки — нет пустого манёвра ──
test('без безопасной точки отхода отряд держит позицию', () => {
  const defender = infantry('В окружении', 4, 5);
  const attacker = infantry('Превосходящие силы', 4, 4);
  attacker.squads = [{ fighters: [{ hp: 1 }, { hp: 1 }, { hp: 1 }, { hp: 1 }] }];
  const campaign = scenarioCampaign({
    enemyOpUnits: [defender], opUnits: [attacker],
    enemyAIDoctrine: { version: 1, faction: 'BeVe', strategyId: 'beve_defense', mode: 'defense',
      label: 'Оборона', plan: { objectives: [[4, 7]], retreatHexes: [] } }
  });
  const ctx = sandbox(campaign);
  ctx.SCENARIO_PLACEMENT_ZONE_EXTRA_HEXES = { 'grid-test': { BeVe: [] } };
  defender.enemyAI = {};
  assert.equal(ctx.operationalAIRetreatTask(defender, campaign.enemyAIDoctrine, [attacker]), null);
  assert.notEqual(defender.enemyAI.orderType, 'retreat');
});

// ── 8. Окапывание доступно любой оборонительной доктрине ──
test('окапывание не привязано к BeVe и гексу 2,7', () => {
  const digger = infantry('Стрелковый взвод', 6, 6);
  const campaign = scenarioCampaign({
    enemyOpUnits: [digger], opUnits: [],
    opMapGrid: { '6,6': { types: ['grass'], markers: [] } },
    enemyAIDoctrine: { version: 1, faction: 'A.I.R.F.', strategyId: 'airf_heights_assault', mode: 'defense',
      label: 'Оборона высот', plan: { objectives: [[6, 6]], retreatHexes: [] } }
  });
  const ctx = sandbox(campaign);
  digger.enemyAI = { planTarget: { col: 6, row: 6, id: 'garrison:obj_6_6', taskKind: 'hold_at_deadline' } };
  assert.equal(ctx.operationalAIImproveDefensivePosition(digger, campaign.enemyAIDoctrine, []), true,
    'окапывание начато вне доктрины BeVe');
  // Заслон в поле не окапывается — это мобильный экран.
  const screen = infantry('Экранный взвод', 6, 6);
  screen.enemyAI = { planTarget: { col: 6, row: 6, id: 'garrison:screen_6_6', taskKind: 'screen' } };
  assert.equal(ctx.operationalAIImproveDefensivePosition(screen, campaign.enemyAIDoctrine, []), false);
});

// ── 9. Реальные данные «Валенсии» дают тот же гарнизон без констант ──
test('на карте «Валенсия» гарнизон BeVe собран из целей сценария', () => {
  const campaign = scenarioCampaign({
    scenario: 'valencia',
    opUnits: [infantry('Наш взвод', 1, 1)],
    opMapGrid: { '4,7': { types: ['grass'], markers: ['dot'] }, '8,10': { types: ['grass'], markers: ['bunker'] } }
  });
  const ctx = sandbox(campaign);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/data.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')
    .match(/const CAMPAIGN_OBJECTIVE_DEFINITIONS = \{[\s\S]*?\n\};/)[0], ctx);
  const tasks = ctx.operationalAIStrategyTasks(campaign.enemyAIDoctrine);
  const hexes = Array.from(tasks.map(task => `${task.objective.col},${task.objective.row}`));
  // Цели BeVe: (7,0) — не пускать противника, (11,8) — удержать к 05:00,
  // ДОТы (4,7) и (8,10) — из данных сценария, а не из списка констант.
  ['7,0', '11,8', '4,7', '8,10'].forEach(hex => assert.ok(hexes.includes(hex), `цель ${hex} в гарнизоне`));
  // Резерв второго эшелона строится по данным и не совпадает с целью.
  assert.ok(tasks.some(task => task.role === 'mobile'), 'резерв второго эшелона назначен');
  assert.ok(tasks.every(task => Number.isFinite(task.objective.col) && Number.isFinite(task.objective.row)));
});

console.log(failed.length
  ? `\nFAIL: ${failed.length} из ${n + failed.length}\n` + failed.map(line => ' - ' + line).join('\n')
  : `\nPASS: ${n} проверок гарнизонов и отхода ИИ из данных сценария.`);
if (failed.length) process.exitCode = 1;
