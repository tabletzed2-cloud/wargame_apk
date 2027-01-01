'use strict';
// ⚡ v13.319 (п.5): автоматический автоплейтест баланса ИИ-кампании.
//   Две зеркальные стороны (A.I.R.F.→восток, BeVe→запад) гоняются на
//   оперативном планировщике production-кода по 12 ходов; метрики —
//   сближение ролей с целью, выданные приказы и журнал решений артиллерии.
//   Плюс проверка п.9: на «Сложной» батарея стреляет по ключевым гексам
//   даже при нуле обнаруженных целей (раньше — молчала всегда).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

function route(fromCol, fromRow, toCol, toRow) {
  const result = [];
  let col = Number(fromCol), row = Number(fromRow);
  while (col !== Number(toCol)) { col += Math.sign(Number(toCol) - col); result.push({ col, row }); }
  while (row !== Number(toRow)) { row += Math.sign(Number(toRow) - row); result.push({ col, row }); }
  return result;
}

function makeContext(campaign, level) {
  const battles = [];
  const context = {
    appData: { campaign }, hardMode: { enemyPhoneLines: [] },
    OP_FIRE_MEMORY_TURNS: 3, OP_AI_CONTACT_FIRE_AGE: 3,
    localStorage: { getItem: () => String(level), setItem: () => {} },
    signalEquipmentFor: () => ({ radios: 0, companyRadios: 0, radioRange: 20 }),
    getOpHexDistance: (a, b, x, y) => Math.abs(Number(a) - Number(x)) + Math.abs(Number(b) - Number(y)),
    getRouteToTarget: route, getOpPlannedMoveCost: () => 1,
    isStaticOpUnit: unit => unit && unit.type === 'fortification',
    isMediumArtillery: unit => !!(unit && unit.isArtillery),
    hasAtGunWeapons: () => false, hasMgWeapons: () => true,
    isArmoredUnit: unit => !!(unit && unit.armored),
    isOpUnitWipedOut: () => false,
    operationalUnitInTacticalBattle: unit => !!(unit && unit.isInBattle),
    operationalAmmoSquads: unit => unit.squads || [],
    operationalUnitHasAmmo: () => true,
    unitOperationalAmmoTotal: () => 20,
    tacticalIsEngineer: () => false,
    isHexInPlayableArea: () => true,
    buildOpAreaFireMark: () => ({}),
    addOperationalArtilleryNoise: () => {},
    opCheckUnitDetection: () => ({ result: 'noise' }),
    resolveOperationalAreaFire: () => {},
    log: () => {}, saveData: () => {}, redrawOperationalMap: () => {},
    startTacticalBattle: (players, enemies) => {
      battles.push({ players: players.map(u => u.name), enemies: enemies.map(u => u.name) });
      players.concat(enemies).forEach(u => { u.isInBattle = true; });
    },
    battles
  };
  vm.createContext(context);
  for (const f of ['js/tactical_rules.js', 'js/operational_engine.js', 'js/operational_garrison.js', 'js/operational_ai.js', 'js/operational_artillery.js']) {
    vm.runInContext(read(f), context, { filename: f });
  }
  context.operationalAIEngage = () => false;
  context.operationalAIRepositionEnemyArtillery = () => {};
  return context;
}

function makeInfantry(name, col, row, ap = 2) {
  return { name, col, row, ap, squads: [{ name: 'Пехотное отделение', fighters: [{ hp: 1, maxHp: 1 }] }] };
}
function makeForce(mirror) {
  // mirror=false: наступление на восток (0→8). mirror=true: зеркально (10→2).
  const X = c => mirror ? 10 - c : c;
  return [
    { name: 'Штаб батальона', type: 'battalion_hq', col: X(0), row: 0, ap: 0, squads: [{ name: 'Штаб', fighters: [{ hp: 1 }] }] },
    { name: 'Разведывательный взвод', type: 'recon_platoon', col: X(1), row: 2, ap: 2, squads: [{ name: 'Разведка', fighters: [{ hp: 1 }] }] },
    { name: 'Танковая рота', type: 'tank_company', armored: true, col: X(1), row: 3, ap: 4, squads: [{ name: 'Танк', fighters: [{ hp: 1 }] }] },
    makeInfantry('1-й пехотный взвод', X(1), rowFix(mirror, 1), 2),
    makeInfantry('2-й пехотный взвод', X(1), rowFix(mirror, 4), 2),
    { name: '82-мм миномёт', type: 'mortar_battery', isArtillery: true, col: X(0), row: 2, ap: 1,
      squads: [{ name: 'Миномётный расчёт', fighters: [{ hp: 1 }] }] }
  ];
}
function rowFix(mirror, r) { return mirror ? 5 - r : r; }
const FIELD_W = 10;

function runSide({ mirror, level, detected = true, turns = 12 }) {
  const X = c => mirror ? FIELD_W - c : c;
  const objective = { col: X(8), row: 2 };
  const faction = mirror ? 'BeVe' : 'A.I.R.F.';
  const campaign = {
    active: true, online: false, currentTurn: 1, playerFaction: mirror ? 'A.I.R.F.' : 'BeVe',
    enemyAILevel: level, scenario: 'playtest', enemyOpUnits: makeForce(mirror),
    opUnits: [
      { name: 'Обороняющийся взвод', col: X(8), row: 2, detected, squads: [{ fighters: [{ hp: 1 }] }] },
      { name: 'Обороняющийся взвод 2', col: X(8), row: 3, detected, squads: [{ fighters: [{ hp: 1 }] }] }
    ],
    opMapGrid: {},
    enemyAIDoctrine: {
      version: 1, faction, strategyId: 'playtest_main', mode: 'main_breakthrough', label: 'Главный удар',
      plan: { route: [[X(4), 2], [X(8), 2]], objectives: [[X(8), 2]], followUpTargets: [] }
    }
  };
  const context = makeContext(campaign, level);
  context.CAMPAIGN_OBJECTIVE_DEFINITIONS = {
    playtest: { [faction]: { primary: [{ id: 'obj-main', col: objective.col, row: objective.row, kind: 'primary' }], additional: [] } }
  };
  const dist = u => Math.abs(Number(u.col) - objective.col) + Math.abs(Number(u.row) - objective.row);
  const byName = n => campaign.enemyOpUnits.find(u => u.name === n);
  const startDist = {};
  ['Разведывательный взвод', 'Танковая рота', '1-й пехотный взвод', '2-й пехотный взвод'].forEach(n => { startDist[n] = dist(byName(n)); });
  for (let t = 1; t <= turns; t++) {
    campaign.currentTurn = t;
    campaign.enemyOpUnits.forEach(u => { u.ap = u.type === 'tank_company' ? 4 : (u.type === 'battalion_hq' ? 0 : (u.isArtillery ? 1 : 2)); u.isInBattle = false; });
    context.processOfflineCampaignAI();
    try { context.planEnemyArtilleryFire(); } catch (e) { /* диагностика ниже покажет пустой журнал */ }
  }
  const endDist = {};
  Object.keys(startDist).forEach(n => { endDist[n] = dist(byName(n)); });
  const orders = (campaign.enemyAIState && campaign.enemyAIState.orders) || [];
  return {
    startDist, endDist,
    ordersByUnit: orders.reduce((m, o) => { m[o.unitName] = (m[o.unitName] || 0) + 1; return m; }, {}),
    artilleryDecisions: (campaign.aiArtilleryDecisions || []).slice(),
    battles: context.battles.length
  };
}

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('✓', name); }
  catch (e) { failures++; console.log('✗', name, e.message); }
}

const sides = [
  { label: 'A.I.R.F.→', mirror: false },
  { label: 'BeVe←', mirror: true }
];
for (const side of sides) {
  // Средняя сложность: разведка боем обязана сближаться с целью (п.8).
  const medium = runSide({ ...side, level: 1 });
  console.log(`  [${side.label} medium] recon ${medium.startDist['Разведывательный взвод']}→${medium.endDist['Разведывательный взвод']}, tank ${medium.startDist['Танковая рота']}→${medium.endDist['Танковая рота']}, приказов: ${Object.values(medium.ordersByUnit).reduce((a, b) => a + b, 0)}, арт-решений: ${medium.artilleryDecisions.length}`);
  check(`п.5 ${side.label}: на средней разведка сближается с целью`, () => {
    assert.ok(medium.endDist['Разведывательный взвод'] < medium.startDist['Разведывательный взвод'],
      `recon dist ${medium.startDist['Разведывательный взвод']}→${medium.endDist['Разведывательный взвод']}`);
  });
  check(`п.5 ${side.label}: пехота получает приказы и сближается`, () => {
    assert.ok((medium.ordersByUnit['1-й пехотный взвод'] || 0) >= 1, 'infantry orders issued');
    assert.ok(medium.endDist['1-й пехотный взвод'] < medium.startDist['1-й пехотный взвод'], 'infantry advances');
  });
  check(`п.5 ${side.label}: журнал артиллерии ведётся (п.9)`, () => {
    assert.ok(medium.artilleryDecisions.length >= 1, 'decisions recorded');
    assert.ok(medium.artilleryDecisions.every(d => d.unit === '82-мм миномёт'));
  });
  // Сложная: броня без задачи тоже выдвигается (п.8).
  const hard = runSide({ ...side, level: 2 });
  console.log(`  [${side.label} hard] tank ${hard.startDist['Танковая рота']}→${hard.endDist['Танковая рота']}, арт: ${hard.artilleryDecisions.map(d => d.outcome).join(',')}`);
  check(`п.5 ${side.label}: на сложной броня сближается с целью`, () => {
    assert.ok(hard.endDist['Танковая рота'] < hard.startDist['Танковая рота'],
      `tank dist ${hard.startDist['Танковая рота']}→${hard.endDist['Танковая рота']}`);
  });
}

check('п.9: на сложной батарея бьёт по ключевым гексам без обнаруженных целей', () => {
  const res = runSide({ mirror: false, level: 2, detected: false, turns: 3 });
  assert.ok(res.artilleryDecisions.some(d => d.outcome === 'blind-strategic'),
    'blind-strategic decisions: ' + JSON.stringify(res.artilleryDecisions));
});

console.log(failures ? `\n${failures} FAILURES` : '\nPASS regression_v13319_ai_vs_ai_playtest');
process.exit(failures ? 1 : 0);
