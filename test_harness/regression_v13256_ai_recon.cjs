'use strict';
// ⚡ v13.256 (итерация 18, операционка п.4): разведка противника.
//   У игрока есть панель «Разведка» с миссиями, у ИИ её не было: разведвзвод
//   ходил как линейный и никого не вскрывал. Теперь разведактив ИИ уходит с карты,
//   идёт по гексам к ближайшему противнику, на каждом шаге проверяет наблюдение
//   и возвращается на свой гекс.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'js', 'operational_ai.js'), 'utf8');
let pass = 0;
const failed = [];
function test(name, fn) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { failed.push(name + ': ' + e.message); console.log('✗ ' + name + ' - ' + e.message); }
}
function sliceFunctionText(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start > 0, `${name} не найдена`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  throw new Error(`${name}: нет закрывающей скобки`);
}

function context({ scouts = 1, roles = {} } = {}) {
  const scout = { name: 'Развед. взвод', type: 'recon_platoon', faction: 'A.I.R.F.', col: 2, row: 12, ap: 4,
    squads: [{ name: 'Штаб развед. взвода', fighters: [{ hp: 3 }] },
      { name: 'Развед. отделение', fighters: [{ hp: 3 }, { hp: 3 }] }] };
  const hq = { name: 'Штаб Батальона', type: 'battalion_hq', faction: 'A.I.R.F.', col: 1, row: 13, ap: 4,
    squads: [{ name: 'Штаб', fighters: [{ hp: 3 }] }] };
  const player = [
    { name: 'Мой штаб', type: 'battalion_hq', faction: 'BeVe', col: 9, row: 6, squads: [{ name: 'Штаб', fighters: [{ hp: 3 }] }] },
    { name: 'Мой взвод', type: 'infantry_platoon', faction: 'BeVe', col: 8, row: 5, squads: [{ name: 'Отд', fighters: [{ hp: 3 }] }] }
  ];
  const campaign = {
    active: true, online: false, currentTurn: 4, opMapGrid: {}, opUnits: player,
    enemyOpUnits: [hq, scout].slice(0, scouts ? 2 : 1), enemyReconMissions: [], opNoiseMarkers: []
  };
  const logs = [];
  const ctx = {
    console, appData: { campaign },
    RECON_ASSET_TYPES: {
      airf_recon_platoon: { name: 'Развед. взвод', kind: 'foot', canRecon: true },
      airf_hidalgo: { name: 'AL-41 Hidalgo', kind: 'light_car', canRecon: true }
    },
    getOpHexDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    opLineOfSightBlocked: () => false,
    rollD10: () => 9,
    isStaticOpUnit: () => false,
    isMediumArtillery: () => false,
    tacticalIsEngineer: () => false,
    isArmoredUnit: () => false,
    hasAtGunWeapons: () => false,
    operationalUnitInTacticalBattle: () => false,
    reconStandaloneKeyForUnit: unit => (unit && unit.type === 'recon_platoon' ? null : null),
    reconAssetKeyForSquad: squad => (/Развед\. отделение/.test(String(squad && squad.name)) ? 'airf_recon_platoon' : null),
    log: message => logs.push(String(message))
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ['operationalAIRole', 'operationalAIReconSquadLive', 'operationalAIReconAsset',
    'operationalAIReconPoints', 'operationalAIReconObserve', 'operationalAIReconStep']
    .forEach(name => vm.runInContext(sliceFunctionText(SRC, name), ctx));
  vm.runInContext('var OPERATIONAL_AI_RECON_AP = 4, OPERATIONAL_AI_RECON_STEPS_MAX = 10;', ctx);
  return { ctx, campaign, scout, logs };
}

test('разведактив ИИ уходит в миссию, а не шагает как линейный взвод', () => {
  const { ctx, campaign, scout, logs } = context();
  ctx.operationalAIReconStep(campaign);
  assert.equal(campaign.enemyReconMissions.length, 1, 'миссия создана');
  assert.equal(scout.reconHidden, true, 'разведчик скрыт с оперативной карты');
  assert.ok(logs.some(line => /ушёл в разведку/.test(line)), 'в журнале видно начало миссии');
});

test('разведка идёт по гексам и вскрывает отряды игрока', () => {
  const { ctx, campaign, scout } = context();
  ctx.operationalAIReconStep(campaign);
  const mission = campaign.enemyReconMissions[0];
  assert.ok(mission.route.length > 1, 'маршрут состоит из шагов, а не из одной точки');
  const before = `${mission.col},${mission.row}`;
  ctx.operationalAIReconStep(campaign);
  assert.notEqual(`${mission.col},${mission.row}`, before, 'за ход актив проходит шаги маршрута');
  // d10 = 9 и модификатор дистанции гарантируют обнаружение в радиусе наблюдения:
  //    маршрут идёт к высоте 6,12, откуда штаб игрока (9,6) на дистанции 6 —
  //    довозим разведчика до конца маршрута и проверяем доклады на всём пути.
  for (let i = 0; i < 6; i++) ctx.operationalAIReconStep(campaign);
  const seen = campaign.opUnits.filter(unit => unit.detected === true);
  assert.ok(seen.length >= 1, 'отряды игрока вскрыты разведкой');
});

test('после маршрута разведчик возвращается своим гексом', () => {
  const { ctx, campaign, scout } = context();
  ctx.operationalAIReconStep(campaign);
  for (let i = 0; i < 40 && campaign.enemyReconMissions.length; i++) {
    if (!campaign.enemyReconMissions.length) break;
    ctx.operationalAIReconStep(campaign);
    if (!campaign.enemyReconMissions.length) break;
  }
  assert.equal(campaign.enemyReconMissions.length, 0, 'миссия завершена');
  assert.equal(scout.reconHidden, undefined, 'разведчик снова на карте');
  assert.equal(`${scout.col},${scout.row}`, '2,12', 'вернулся на исходный гекс');
});

test('штаб и артиллерия в разведку не уходят', () => {
  const { ctx, campaign } = context();
  ctx.operationalAIReconStep(campaign);
  assert.equal(campaign.enemyReconMissions.length, 1, 'уходит только разведвзвод, не штаб');
  assert.equal(campaign.enemyReconMissions[0].assetName, 'Развед. взвод');
});

console.log(`\nv13.256 разведка ИИ: ${pass} passed, ${failed.length} failed`);
if (failed.length) process.exit(1);
