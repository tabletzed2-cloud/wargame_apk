'use strict';
// ⚡ v13.257 (остаток п.5 обзора): артиллерия ИИ честная в обе стороны.
//   • батарея ИИ после залпа проходит ту же проверку обнаружения, что и своя
//     (opCheckUnitDetection, fireType:'indirect') — её можно вскрыть и накрыть
//     контрбатарейным огнём;
//   • приоритетные гексы обстрела берутся из целей сценария, а не из констант;
//   • снаряды батареи списываются за каждый фактически выпущенный выстрел.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sliceFunction, ROOT } = require('./extract');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const ARTILLERY = fs.readFileSync(path.join(ROOT, 'js/operational_artillery.js'), 'utf8');

let n = 0;
const failed = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { failed.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

function battery(col, row, ordnance = 20) {
  return { name: '82-мм миномёт', type: 'mortar_battery', col, row, ap: 1,
    squads: [{ name: 'Миномётный расчёт', fighters: [{ hp: 1 }], ammoOrdnance: ordnance }] };
}

function artillerySandbox(campaign, extra = {}) {
  const logs = [];
  const detectionCalls = [];
  const ctx = {
    appData: { campaign },
    OP_MAP_COLS: 20, OP_MAP_ROWS: 15,
    OP_FIRE_MEMORY_TURNS: 4,
    enemyAIFireMemoryHexes: () => [],
    getOpHexDistance: (a, b, x, y) => Math.abs(Number(a) - Number(x)) + Math.abs(Number(b) - Number(y)),
    isHexInPlayableArea: () => true,
    isArmoredUnit: unit => !!(unit && unit.armored),
    isMediumArtillery: unit => !!(unit && (unit.type === 'mortar_battery' || unit.isArtillery)),
    operationalUnitInTacticalBattle: () => false,
    operationalAIArtilleryHasAmmo: () => true,
    operationalHexFireRange: () => 8,
    addOperationalArtilleryNoise: () => [],
    buildOpAreaFireMark: () => ({ turn: 0, owner: 'player', turnsLeft: 3, unitName: '82-мм миномёт', rounds: 2, damageDie: '1d6' }),
    operationalAIRepositionEnemyArtillery: () => false,
    resolveOperationalAreaFire: () => {},
    opCheckUnitDetection: (unit, options) => {
      detectionCalls.push({ unit, options });
      return { result: options && options.fireType === 'indirect' ? 'noise' : 'hidden' };
    },
    log: message => logs.push(String(message)),
    saveData: () => {}, redrawOperationalMap: () => {},
    ...extra
  };
  ctx.detectionCalls = detectionCalls;
  ctx.logs = logs;
  ctx.window = ctx;
  vm.createContext(ctx);
  // ⚡ v13.257 (п.1 обзора): артиллерийный планировщик вынесен в js/operational_artillery.js.
  vm.runInContext(sliceFunction(ARTILLERY, 'noteAIArtilleryDecision'), ctx); // ⚡ v13.319: журнал решений
  vm.runInContext(sliceFunction(ARTILLERY, 'planEnemyArtilleryFire'), ctx);
  return ctx;
}

function scenario(overrides = {}) {
  // Батарея стоит в 6 гексах от цели (2,2) — в пределах дальности 8.
  return Object.assign({
    active: true, online: false, currentTurn: 3, scenario: 'grid-test', opMapGrid: {},
    opUnits: [{ name: 'Наш взвод', col: 5, row: 5, detected: true, squads: [{ fighters: [{ hp: 1 }] }] }],
    enemyOpUnits: [battery(2, 2)],
    enemyAIDoctrine: { version: 1, faction: 'BeVe', strategyId: 'beve_defense', mode: 'defense', label: 'Оборона',
      plan: { objectives: [[5, 5]], route: [], followUpTargets: [] } }
  }, overrides);
}

// ── 1. Батарея ИИ после залпа проходит проверку обнаружения ──
test('батарея ИИ проходит общую проверку обнаружения после залпа', () => {
  const campaign = scenario();
  const ctx = artillerySandbox(campaign);
  ctx.operationalAIScenarioObjectiveHexes = () => [{ col: 5, row: 5, kind: 'hold' }];
  ctx.planEnemyArtilleryFire();
  assert.equal(ctx.detectionCalls.length, 1, 'проверка вызвана ровно один раз');
  assert.equal(ctx.detectionCalls[0].unit, campaign.enemyOpUnits[0]);
  assert.equal(ctx.detectionCalls[0].options.fireType, 'indirect');
  assert.equal(campaign.enemyOpUnits[0].detected, undefined, 'ИИ больше не выставляет detected принудительно');
});

// ── 2. Залп без наблюдателей пишет игроку про «Шум», а не про тишину ──
test('итог обнаружения батареи сообщается игроку', () => {
  const campaign = scenario();
  const ctx = artillerySandbox(campaign);
  ctx.operationalAIScenarioObjectiveHexes = () => [{ col: 5, row: 5, kind: 'hold' }];
  ctx.planEnemyArtilleryFire();
  assert.ok(ctx.logs.some(line => /Залп батареи противника.*Шум/.test(line)), 'в логе есть маркер шума');
});

// ── 3. Нет снарядов — нет залпа (и нет раскрытия) ──
test('батарея без снарядов не стреляет', () => {
  const campaign = scenario();
  const ctx = artillerySandbox(campaign, { operationalAIArtilleryHasAmmo: () => false });
  ctx.operationalAIScenarioObjectiveHexes = () => [{ col: 5, row: 5, kind: 'hold' }];
  ctx.planEnemyArtilleryFire();
  assert.equal(ctx.detectionCalls.length, 0, 'без залпа нет проверки обнаружения');
  assert.equal(Object.keys(campaign.opMapGrid).filter(key => campaign.opMapGrid[key].areaFire).length, 0);
});

// ── 4. Приоритетные гексы обстрела берутся из целей сценария ──
test('стратегические гексы обстрела берутся из данных сценария', () => {
  const campaign = scenario({
    opUnits: [{ name: 'Наш взвод', col: 5, row: 5, detected: true, squads: [{ fighters: [{ hp: 1 }] }] }],
    enemyAIDoctrine: { version: 1, faction: 'BeVe', strategyId: 'beve_defense', mode: 'defense', label: 'Оборона',
      plan: { objectives: [], route: [], followUpTargets: [] } }
  });
  const ctx = artillerySandbox(campaign);
  let seen = null;
  ctx.operationalAIScenarioObjectiveHexes = () => { seen = [{ col: 5, row: 5, kind: 'hold_at_deadline' }]; return seen; };
  ctx.planEnemyArtilleryFire();
  assert.ok(seen, 'план обстрела запросил цели сценария');
  assert.ok(campaign.opMapGrid['5,5'] && campaign.opMapGrid['5,5'].areaFire, 'обстрел лёг по гексу цели');
});

// ── 5. Снаряды батареи списываются за фактически выпущенные выстрелы ──
test('залп батареи ИИ списывает снаряды', () => {
  const campaign = {
    active: true, online: false, currentTurn: 4, scenario: 'grid-test',
    opMapGrid: { '5,5': { types: ['grass'], markers: [], areaFire: { turn: 3, owner: 'enemy', turnsLeft: 1,
      unitName: '82-мм миномёт', ammoKind: 'ordnance', isMortar: false, rounds: 2, damageDie: '1d6' } } },
    opUnits: [{ name: 'Наш взвод', col: 5, row: 5, detected: true, squads: [{ fighters: [{ hp: 1 }, { hp: 1 }, { hp: 1 }] }] }],
    enemyOpUnits: [battery(2, 2, 10)]
  };
  const spent = [];
  const ctx = {
    appData: { campaign }, OP_MAP_COLS: 20, OP_MAP_ROWS: 15,
    getOpHexDistance: (a, b, x, y) => Math.abs(a - x) + Math.abs(b - y),
    isArmoredUnit: () => false, operationalUnitInTacticalBattle: () => false,
    operationalAmmoShotsAvailable: (unit, kind, rounds) => Math.min(rounds, 5),
    consumeOperationalAmmo: (unit, kind, shots) => { spent.push({ kind, shots }); return shots; },
    beginOpShellCapture: () => ({}), endOpShellCapture: () => {}, recordOpShellVictim: () => {},
    applyDamageToOpUnit: () => ({ damage: 2, killed: 0 }),
    applyOpClusterDamageMultiplier: (damage) => damage,
    opHexHasTrenches: () => false, opTrenchReducedDamage: damage => damage,
    applyOperationalArtilleryArmorHitsAtHex: () => 0,
    applyOperationalShellShock: () => {}, opVictimHiddenFromPlayer: () => false,
    rollD6: () => 3, rollD10: () => 5,
    log: () => {}, saveData: () => {}, redrawOperationalMap: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'resolveOperationalAreaFire'), ctx);
  ctx.resolveOperationalAreaFire();
  assert.ok(spent.length > 0, 'списание снарядов вызвано');
  assert.equal(spent[0].kind, 'ordnance');
  assert.ok(spent[0].shots > 0 && spent[0].shots <= 5, `списано ${spent[0].shots} снарядов`);
});

// ── 6. Обстрел по свежему потерянному контакту ──
//    Артиллерия может накрыть место, где отряд видели недавно: это не стрельба
//    по невидимой цели, а обстрел района. Урон получат только обнаруженные.
test('артиллерия накрывает гекс свежего потерянного контакта', () => {
  const campaign = scenario({
    opUnits: [{ name: 'Наш взвод', col: 9, row: 9, detected: true, squads: [{ fighters: [{ hp: 1 }] }] }]
  });
  const ctx = artillerySandbox(campaign, {
    OP_AI_CONTACT_FIRE_AGE: 2,
    operationalAIKnownContactHexes: () => [
      { key: '5,5', col: 5, row: 5, age: 0, strength: 4, state: 'lost', kind: 'пехотный взвод' }
    ]
  });
  ctx.operationalAIScenarioObjectiveHexes = () => [];
  ctx.planEnemyArtilleryFire();
  assert.ok(campaign.opMapGrid['5,5'] && campaign.opMapGrid['5,5'].areaFire, 'обстрел лёг по гексу контакта');
  assert.ok(ctx.logs.some(line => /недавно был контакт/.test(line)), 'в логе объяснён обстрел по контакту');
});

// ── 7. Видимая цель приоритетнее протухшего контакта ──
test('видимая цель важнее старого контакта', () => {
  const campaign = scenario({
    opUnits: [{ name: 'Наш взвод', col: 3, row: 1, detected: true, squads: [{ fighters: [{ hp: 1 }] }] }]
  });
  const ctx = artillerySandbox(campaign, {
    OP_AI_CONTACT_FIRE_AGE: 2,
    operationalAIKnownContactHexes: () => [
      { key: '6,6', col: 6, row: 6, age: 2, strength: 1, state: 'lost', kind: 'отряд' }
    ]
  });
  ctx.operationalAIScenarioObjectiveHexes = () => [];
  ctx.planEnemyArtilleryFire();
  assert.ok(campaign.opMapGrid['3,1'] && campaign.opMapGrid['3,1'].areaFire, 'огонь по видимой цели');
  assert.ok(campaign.opMapGrid['6,6'].areaFire === undefined, 'старый контакт не обстрелян');
});

console.log(failed.length
  ? `\nFAIL: ${failed.length} из ${n + failed.length}\n` + failed.map(line => ' - ' + line).join('\n')
  : `\nPASS: ${n} проверок честной артиллерии ИИ.`);
if (failed.length) process.exitCode = 1;
