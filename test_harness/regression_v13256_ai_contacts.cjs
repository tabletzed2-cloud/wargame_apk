'use strict';
// ⚡ v13.256 (п.3 обзора): РЕЕСТР КОНТАКТОВ ИИ.
//   • обнаруженный отряд игрока записывается в журнал штаба (тип, сила, гекс, ход);
//   • отряд, ушедший в тень, помечается «потерян», а не исчезает сразу;
//   • по протухшей записи ИИ посылает разведку проверить последнее место, но
//     не стреляет по невидимой цели и не «видит» её позицию;
//   • записи старше OPERATIONAL_AI_CONTACT_MEMORY_TURNS и уничтоженные отряды
//     вычищаются; журнал переживает сохранение/загрузку кампании.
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
  return ctx;
}

function infantry(name, col, row, extra = {}) {
  return { name, col, row, ap: 2, squads: [{ fighters: [{ hp: 1 }, { hp: 1 }] }], ...extra };
}

function campaign(overrides = {}) {
  return Object.assign({
    active: true, online: false, currentTurn: 5, playerFaction: 'A.I.R.F.', scenario: 'grid-test',
    enemyOpUnits: [infantry('Разведвзвод', 3, 3)], opUnits: [], opMapGrid: {},
    enemyAIDoctrine: { version: 1, faction: 'BeVe', strategyId: 'beve_aggressive_raids', mode: 'aggressive',
      label: 'Рейды', plan: { objectives: [[9, 9]], retreatHexes: [] } }
  }, overrides);
}
function registryOf(campaign, records) {
  campaign.enemyAIKnownContacts = { version: 1, scenario: campaign.scenario, faction: 'BeVe', records };
  return campaign;
}
function record(overrides = {}) {
  return { id: 'Наш взвод', type: 'infantry_platoon', kind: 'пехотный взвод', role: 'infantry', armored: false,
    strength: 2, lastHex: { col: 7, row: 9 }, lastTurn: 3, state: 'visible', seenCount: 2, firstTurn: 3, ...overrides };
}

// ── 1. Обнаруженный отряд попадает в журнал ──
test('обнаруженный отряд записывается в журнал штаба', () => {
  const ourUnit = infantry('Наш взвод', 7, 9, { detected: true, type: 'infantry_platoon' });
  const camp = campaign({ opUnits: [ourUnit] });
  const ctx = sandbox(camp);
  const targets = ctx.operationalAITargets();
  ctx.operationalAIUpdateKnownContacts(targets);
  const entry = camp.enemyAIKnownContacts.records['Наш взвод'];
  assert.ok(entry, 'запись создана');
  assert.deepEqual({ col: entry.lastHex.col, row: entry.lastHex.row }, { col: 7, row: 9 });
  assert.equal(entry.lastTurn, 5);
  assert.equal(entry.state, 'visible');
  assert.equal(entry.type, 'infantry_platoon');
  assert.ok(entry.strength > 0, 'сила оценена');
});

// ── 2. Позиция в тумане не записывается ──
test('отряд в тумане в журнал не попадает', () => {
  const hidden = infantry('Скрытый взвод', 7, 9, { detected: false });
  const camp = campaign({ opUnits: [hidden] });
  const ctx = sandbox(camp);
  ctx.operationalAIUpdateKnownContacts(ctx.operationalAITargets());
  assert.equal(Object.keys(camp.enemyAIKnownContacts.records).length, 0, 'журнал пуст');
});

// ── 3. Ушедший в тень контакт становится «потерянным», а не исчезает ──
test('ушедший в тень контакт помечается потерянным', () => {
  const ourUnit = infantry('Наш взвод', 7, 9, { detected: false });
  const camp = registryOf(campaign({ opUnits: [ourUnit] }), { 'Наш взвод': record() });
  const ctx = sandbox(camp);
  ctx.operationalAIUpdateKnownContacts(ctx.operationalAITargets());
  const entry = camp.enemyAIKnownContacts.records['Наш взвод'];
  assert.ok(entry, 'запись сохранена');
  assert.equal(entry.state, 'lost');
  assert.deepEqual({ col: entry.lastHex.col, row: entry.lastHex.row }, { col: 7, row: 9 });
});

// ── 4. Разведка идёт проверять последнее известное место ──
test('разведка получает задачу проверить потерянный контакт', () => {
  const ourUnit = infantry('Наш взвод', 7, 9, { detected: false });
  const camp = registryOf(campaign({ opUnits: [ourUnit] }), { 'Наш взвод': record() });
  const ctx = sandbox(camp);
  const targets = ctx.operationalAITargets();
  assert.equal(targets.visible.length, 0, 'видимых целей нет');
  assert.equal(targets.remembered.length, 1, 'контакт есть в памяти');
  assert.deepEqual({ col: targets.remembered[0].col, row: targets.remembered[0].row }, { col: 7, row: 9 });
  const assignments = ctx.operationalAIPlanAssignments(targets);
  const recon = assignments.find(item => item.unitName === 'Разведвзвод');
  assert.equal(recon.objectiveId, 'contact:Наш взвод');
  assert.equal(recon.verifyContact, true);
});

// ── 5. Потерянный контакт не даёт права стрелять ──
test('по потерянному контакту огонь не открывается', () => {
  const ourUnit = infantry('Наш взвод', 7, 9, { detected: false });
  const camp = registryOf(campaign({ enemyOpUnits: [infantry('Стрелковый взвод', 7, 8)],
    opUnits: [ourUnit] }), { 'Наш взвод': record() });
  const ctx = sandbox(camp);
  const targets = ctx.operationalAITargets();
  const shooter = camp.enemyOpUnits[0];
  assert.equal(targets.visible.length, 0);
  assert.equal(ctx.operationalAIEngage(shooter, targets.visible), false, 'стрельбы нет');
  assert.equal(shooter.firedThisTurn, undefined);
});

// ── 6. Живой контакт не дублируется в памяти ──
test('видимый контакт не попадает в список потерянных', () => {
  const ourUnit = infantry('Наш взвод', 7, 9, { detected: true });
  const camp = registryOf(campaign({ opUnits: [ourUnit] }), { 'Наш взвод': record() });
  const ctx = sandbox(camp);
  const targets = ctx.operationalAITargets();
  assert.equal(targets.visible.length, 1);
  assert.equal(targets.remembered.length, 0);
});

// ── 7. Старые записи протухают ──
test('запись старше срока памяти вычищается', () => {
  const ourUnit = infantry('Наш взвод', 7, 9, { detected: false });
  const camp = registryOf(campaign({ currentTurn: 12, opUnits: [ourUnit] }), { 'Наш взвод': record() });
  const ctx = sandbox(camp);
  ctx.operationalAIUpdateKnownContacts(ctx.operationalAITargets());
  assert.equal(Object.keys(camp.enemyAIKnownContacts.records).length, 0, 'журнал очищен');
  assert.equal(ctx.operationalAITargets().remembered.length, 0);
});

// ── 8. Уничтоженный отряд вычищается сразу ──
test('уничтоженный отряд выпадает из журнала', () => {
  const destroyed = infantry('Наш взвод', 7, 9, { detected: false, isDestroyed: true });
  const camp = registryOf(campaign({ opUnits: [destroyed] }), { 'Наш взвод': record() });
  const ctx = sandbox(camp);
  ctx.operationalAIUpdateKnownContacts(ctx.operationalAITargets());
  assert.equal(Object.keys(camp.enemyAIKnownContacts.records).length, 0);
});

// ── 9. Журнал переживает сохранение и загрузку, но не тянется между сценариями ──
test('журнал сохраняется и сбрасывается при смене сценария', () => {
  const ourUnit = infantry('Наш взвод', 7, 9, { detected: true });
  const camp = campaign({ opUnits: [ourUnit] });
  const ctx = sandbox(camp);
  ctx.operationalAIUpdateKnownContacts(ctx.operationalAITargets());
  const saved = JSON.parse(JSON.stringify(camp));
  const restored = sandbox(saved);
  assert.ok(saved.enemyAIKnownContacts.records['Наш взвод'], 'запись в сохранении');
  assert.equal(restored.operationalAIKnownContactHexes().length, 1, 'запись прочитана после загрузки');
  saved.scenario = 'another-map';
  restored.operationalAIUpdateKnownContacts(restored.operationalAITargets());
  assert.equal(saved.enemyAIKnownContacts.scenario, 'another-map', 'журнал пересоздан для нового сценария');
  assert.equal(saved.enemyAIKnownContacts.records['Наш взвод'].seenCount, 1, 'история контактов не переезжает между картами');
});

// ── 10. Сила контакта не выдумывается ──
test('сила контакта считается по живым бойцам', () => {
  const strong = infantry('Сильный взвод', 7, 9, { detected: true });
  strong.squads = [{ fighters: [{ hp: 1 }, { hp: 1 }, { hp: 1 }, { hp: 1 }] }];
  const weak = infantry('Ослабленный взвод', 8, 9, { detected: true });
  const camp = campaign({ opUnits: [strong, weak] });
  const ctx = sandbox(camp);
  ctx.operationalAIUpdateKnownContacts(ctx.operationalAITargets());
  const records = camp.enemyAIKnownContacts.records;
  assert.ok(records['Сильный взвод'].strength > records['Ослабленный взвод'].strength);
});

// ── 11. Броня не въезжает в свежий след ПТО/танков ──
test('броня обходит гекс свежего потерянного контакта', () => {
  const camp = registryOf(campaign(), { 'ПТО противника': record({ id: 'ПТО противника', role: 'anti_armor',
    armored: true, lastHex: { col: 6, row: 6 }, lastTurn: 4, state: 'lost' }) });
  const ctx = sandbox(camp);
  const tank = infantry('Танковый взвод', 4, 4, { armored: true });
  const verdict = ctx.operationalAIHexAcceptable(tank, 7, 7);
  assert.equal(verdict.ok, false);
  assert.equal(verdict.reason, 'recent-contact');
  // Пехота тот же гекс занять может: правило только про броню.
  const foot = infantry('Пехотный взвод', 4, 4);
  assert.equal(ctx.operationalAIHexAcceptable(foot, 7, 7).ok, true);
  // Далеко от контакта — броня проходит.
  assert.equal(ctx.operationalAIHexAcceptable(tank, 1, 1).ok, true);
});

// ── 12. Не окапываться под свежим контактом ──
test('окопы не копают на гексе свежего потерянного контакта', () => {
  const camp = registryOf(campaign({ opMapGrid: { '6,6': { types: ['grass'], markers: [] } } }),
    { 'Наш взвод': record({ lastHex: { col: 6, row: 6 }, lastTurn: 4, state: 'lost' }) });
  const ctx = sandbox(camp);
  const digger = infantry('Стрелковый взвод', 6, 6);
  digger.enemyAI = { planTarget: { col: 6, row: 6, id: 'garrison:obj_6_6', taskKind: 'hold_at_deadline' } };
  const doctrine = { faction: 'BeVe', strategyId: 'beve_defense', mode: 'defense', label: 'Оборона', plan: {} };
  assert.equal(ctx.operationalAIImproveDefensivePosition(digger, doctrine, []), false);
  // Свежая запись протухла — можно копать.
  camp.enemyAIKnownContacts.records['Наш взвод'].lastTurn = 1;
  assert.equal(ctx.operationalAIImproveDefensivePosition(digger, doctrine, []), true);
});

console.log(failed.length
  ? `\nFAIL: ${failed.length} из ${n + failed.length}\n` + failed.map(line => ' - ' + line).join('\n')
  : `\nPASS: ${n} проверок реестра контактов ИИ.`);
if (failed.length) process.exitCode = 1;
