'use strict';
// ⚡ v13.314 (ИИ кампании, п.5): АКТИВНЫЙ ИИ.
//   • анализ угроз: враг в радиусе 2 от ключевого гекса сценария → гекс под угрозой;
//   • прорыв: враг на ключевом гексе / жмёт удерживаемый ключевой гекс / в тылу
//     → ближайшая подвижная часть получает контратаку (counterattack);
//   • отряд на угрожаемом ключевом гексе окапывается в любой доктрине;
//   • враг на ключевом гексе — приоритетная цель operationalAIChooseTarget.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');

let n = 0;
const failed = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { failed.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

function sandbox(campaign) {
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
    getOpHexNeighbors: (col, row) => [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dc, dr]) => ({ col: col + dc, row: row + dr })),
    log: message => logs.push(String(message)),
    saveData: () => {}, redrawOperationalMap: () => {},
    ...(campaign.extra || {})
  };
  ctx.logs = logs;
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/tactical_rules.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/operational_engine.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/operational_garrison.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/operational_ai.js'), 'utf8'), ctx);
  // Ключевой гекc сценария и центр тыла ИИ — детерминированно для теста.
  ctx.operationalAIScenarioObjectiveHexes = () => [{ col: 9, row: 9, kind: 'primary', label: 'Ключевой гекс', id: 'key1' }];
  ctx.operationalAIEnemyRearCenter = () => ({ col: 3, row: 3 });
  return ctx;
}

function infantry(name, col, row, extra = {}) {
  return { name, col, row, ap: 2, squads: [{ fighters: [{ hp: 2 }, { hp: 2 }] }], ...extra };
}
function doctrine() {
  return { version: 1, faction: 'BeVe', strategyId: 'beve_aggressive_raids', mode: 'aggressive',
    label: 'Рейды', plan: { objectives: [[9, 9]], retreatHexes: [] } };
}
function baseCampaign(enemyUnits, playerUnits) {
  return {
    active: true, online: false, currentTurn: 5, playerFaction: 'A.I.R.F.', scenario: 'grid-test',
    enemyOpUnits: enemyUnits, opUnits: playerUnits, opMapGrid: {},
    enemyAIDoctrine: doctrine()
  };
}

test('threat analysis: enemy on key hex → threatened + breakthrough', () => {
  const camp = baseCampaign(
    [infantry('Пехотный взвод №1', 8, 9)],
    [infantry('Взвод игрока', 9, 9, { detected: true })]
  );
  const ctx = sandbox(camp);
  const threat = ctx.operationalAIThreatAnalysis(ctx.operationalAITargets(), camp.enemyAIDoctrine);
  assert.ok(threat.threatenedKeys.has('9,9'), 'key hex 9,9 threatened');
  assert.ok(threat.threatened.some(h => h.enemyDistance === 0), 'enemy ON key hex (distance 0)');
  assert.ok(threat.breakthroughs.some(b => b.col === 9 && b.row === 9), 'breakthrough recorded at 9,9');
});

test('threat analysis: distant enemy → no threat, no breakthrough', () => {
  const camp = baseCampaign(
    [infantry('Пехотный взвод №1', 5, 5)],
    [infantry('Взвод игрока', 0, 0, { detected: true })]
  );
  const ctx = sandbox(camp);
  const threat = ctx.operationalAIThreatAnalysis(ctx.operationalAITargets(), camp.enemyAIDoctrine);
  assert.ok(!threat.threatenedKeys.has('9,9'), 'key hex not threatened by far enemy');
  assert.strictEqual(threat.breakthroughs.length, 0, 'no breakthrough from a distant enemy');
});

test('plan: nearest infantry counterattacks the breakthrough on the key hex', () => {
  const near = infantry('Пехотный взвод №1', 8, 9);
  const far = infantry('Пехотный взвод №2', 0, 5);
  const camp = baseCampaign([near, far], [infantry('Взвод игрока', 9, 9, { detected: true })]);
  const ctx = sandbox(camp);
  const targets = ctx.operationalAITargets();
  const assignments = ctx.operationalAIPlanAssignments(targets);
  const mine = assignments.find(a => a.unitName === 'Пехотный взвод №1');
  assert.ok(mine, 'assignment for nearest platoon exists');
  assert.strictEqual(mine.counterattack, true, 'nearest platoon gets counterattack task');
  assert.strictEqual(mine.objectiveId, 'counter:9,9', 'counterattack objective is the breakthrough hex');
  assert.strictEqual(mine.orderType, 'attack', 'enemy stands on the hex → attack order');
});

test('dig-in: infantry on threatened key hex digs even under aggressive doctrine', () => {
  const holder = infantry('Пехотный взвод №1', 9, 9);
  holder.enemyAI = {};
  const camp = baseCampaign([holder], [infantry('Взвод игрока', 9, 7, { detected: true })]);
  const ctx = sandbox(camp);
  const enemy = camp.opUnits[0];
  // враг в 2 гексах от ключевого → гекс под угрозой, но копать можно (не контакт).
  const r1 = ctx.operationalAIImproveDefensivePosition(holder, camp.enemyAIDoctrine, [enemy]);
  holder.ap = 2;
  const r2 = ctx.operationalAIImproveDefensivePosition(holder, camp.enemyAIDoctrine, [enemy]);
  holder.ap = 2;
  const r3 = ctx.operationalAIImproveDefensivePosition(holder, camp.enemyAIDoctrine, [enemy]);
  assert.ok(r1 && r2 && r3, 'digging progresses on threatened key hex (aggressive doctrine)');
  const cell = camp.opMapGrid['9,9'];
  assert.ok(cell && (cell.markers || []).includes('trenches'), 'trenches marker dug on key hex 9,9');
});

test('chooseTarget: enemy on key hex beats a nearer ordinary contact', () => {
  const camp = baseCampaign([infantry('Пехотный взвод №1', 9, 7)], []);
  const ctx = sandbox(camp);
  const unit = camp.enemyOpUnits[0];
  const onKey = { name: 'На ключевом', col: 9, row: 9 };
  const near = { name: 'Ближний', col: 9, row: 8 };
  const targets = { visible: [near, onKey], objectives: [{ col: 9, row: 9, objectiveId: 'key1' }], remembered: [] };
  const best = ctx.operationalAIChooseTarget(unit, targets, { role: 'infantry', objectiveId: null });
  assert.ok(best, 'a target is chosen');
  assert.strictEqual(best.target.name, 'На ключевом', 'key-hex enemy has top priority');
});

console.log(`\n${n} passed, ${failed.length} failed`);
if (failed.length) { console.error('FAILURES:\n' + failed.join('\n')); process.exit(1); }
console.log('PASS regression_v13314_ai_counter');
