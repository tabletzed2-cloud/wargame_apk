'use strict';
// ⚡ v13.318: телефонные конечные гексы (п.16), посыльный за ракетами (п.2),
//    многоходовая огневая задача (п.12).
//   • cutEnemyPhoneLinesOnHex не режет линию на гексе её абонента;
//   • посыльный с типом '4' приносит осветительные ракеты носителю (штаб);
//   • opShootMissionStep держит приказ обстрела активным planned ходов.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const playtest = fs.readFileSync(path.join(ROOT, 'js/playtest_rules.js'), 'utf8');

function extract(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'found: ' + name);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (!depth) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('✓', name); }
  catch (e) { failures++; console.log('✗', name, e.message); }
}

// ---------- П.16: enemy phone endpoints ----------
check('П.16: линия врага не режется на гексе абонента, режется в середине', () => {
  const hq = { name: 'Штаб батальона', col: 0, row: 0 };
  const platoon = { name: 'Взвод противника', col: 4, row: 0 };
  const line = {
    id: 'enemy-phone-hq', fromUnitId: 0, toUnitId: 1,
    fromName: hq.name, toName: platoon.name,
    path: [{ col: 0, row: 0 }, { col: 1, row: 0 }, { col: 2, row: 0 }, { col: 3, row: 0 }, { col: 4, row: 0 }],
    intact: true, side: 'enemy'
  };
  const ctx = {
    console,
    appData: { campaign: { enemyOpUnits: [hq, platoon], currentTurn: 3 } },
    hardMode: { enemyPhoneLines: [line], enemyPhoneRepairs: [] },
    saveData: () => {}, log: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext([
    extract(html, 'normalizePhoneRoutePoints'),
    extract(html, 'phoneLinePathHexKeys'),
    extract(html, 'enemyPhoneLinesStore'),
    extract(html, 'enemyPhoneUnits'),
    extract(html, 'enemyPhoneLineLabel'),
    extract(html, 'cutEnemyPhoneLinesOnHex'),
    'function ensureEnemyPhoneLines(){ return enemyPhoneLinesStore(); }',
    'function notifyEnemyPhoneLineCut(){ }',
    'function enemyCableCutPublicNotice(){ return ""; }'
  ].join('\n'), ctx);
  // Игрок стоит на гексе абонента (4,0) — линия НЕ режется.
  assert.strictEqual(ctx.cutEnemyPhoneLinesOnHex(4, 0, { name: 'Наш взвод' }), 0, 'endpoint hex does not cut');
  assert.strictEqual(line.intact, true, 'line intact at endpoint');
  // Игрок стоит в середине трассы (2,0) — линия режется.
  assert.strictEqual(ctx.cutEnemyPhoneLinesOnHex(2, 0, { name: 'Наш взвод' }), 1, 'mid-route hex cuts');
  assert.strictEqual(line.intact, false, 'line cut mid-route');
});

// ---------- П.2: flare runner cargo ----------
check('П.2: посыльный за ракетами (тип 4) грузит носителю до нормы 6', () => {
  const hqSquad = { name: 'Штаб взвода', opUnitName: 'Штаб батальона', flares: 1, fighters: [{ hp: 3 }, { hp: 3 }] };
  const ctx = {
    console,
    tacticalHQFlareOwnerKey: squad => /штаб/i.test(`${squad.name} ${squad.opUnitName}`) ? 'Штаб батальона' : null,
    tacticalAmmoSourceUnit: () => ({ name: 'Штаб батальона', ammoReserve: { small: 100, ordnance: 40, grenades: 10 } }),
    supplySquadCapacity: () => 0,
    appData: { campaign: { opUnits: [], enemyOpUnits: [] } }
  };
  vm.createContext(ctx);
  vm.runInContext([
    extract(playtest, 'tacticalAmmoCapacity'),
    extract(playtest, 'tacticalReserveRunnerCargo')
  ].join('\n'), ctx);
  assert.strictEqual(ctx.tacticalAmmoCapacity(hqSquad, 'flares', 'player'), 6, 'flare capacity for HQ carrier is 6');
  const fighter = { hp: 3, isAway: false, ammoType: '4' };
  const ok = ctx.tacticalReserveRunnerCargo(hqSquad, fighter, 'player');
  assert.strictEqual(ok, true, 'flare cargo reserved');
  assert.strictEqual(fighter.ammoCargo.field, 'flares');
  assert.strictEqual(fighter.ammoCargo.amount, 5, 'runner brings 5 to reach 6, got ' + fighter.ammoCargo.amount);
});

check('П.2: у не-носителя ракеты не грузится (нормы нет)', () => {
  const rifle = { name: 'Пехотное отделение', flares: 0, fighters: [{ hp: 3 }] };
  const ctx = {
    console,
    tacticalHQFlareOwnerKey: () => null,
    tacticalAmmoSourceUnit: () => ({ name: 'Взвод', ammoReserve: { small: 10 } }),
    supplySquadCapacity: () => 0,
    appData: { campaign: { opUnits: [], enemyOpUnits: [] } }
  };
  vm.createContext(ctx);
  vm.runInContext([
    extract(playtest, 'tacticalAmmoCapacity'),
    extract(playtest, 'tacticalReserveRunnerCargo')
  ].join('\n'), ctx);
  assert.strictEqual(ctx.tacticalAmmoCapacity(rifle, 'flares', 'player'), 0, 'no flare capacity for riflemen');
  const fighter = { hp: 3, isAway: false, ammoType: '4' };
  assert.strictEqual(ctx.tacticalReserveRunnerCargo(rifle, fighter, 'player'), false, 'no flare cargo for non-carrier');
});

// ---------- П.12: multi-turn fire mission ----------
check('П.12: огневая задача на 30 мин держится 3 хода и завершается', () => {
  const ctx = { console, log: () => {} };
  vm.createContext(ctx);
  const turnConst = html.match(/const OP_SHELL_TURN_MINUTES = (\d+);/)[0];
  const optConst = html.match(/const OP_SHELL_DURATION_OPTIONS = \[([^\]]+)\];/)[0];
  vm.runInContext([
    turnConst, optConst,
    extract(html, 'normalizeShellMinutes'),
    extract(html, 'shellTurnsForMinutes'),
    extract(html, 'opShootMissionPlannedTurns'),
    extract(html, 'opShootMissionStep')
  ].join('\n'), ctx);
  const unit = { name: 'Батарея 82-мм миномётов' };
  const order = { type: 'shoot', shellMinutes: 30, status: 'active' };
  assert.strictEqual(ctx.opShootMissionPlannedTurns(order), 3, 'planned 3 turns');
  assert.strictEqual(ctx.opShootMissionStep(unit, order), false, 'volley 1: mission continues');
  assert.strictEqual(order.status, 'active', 'order still active after volley 1');
  assert.strictEqual(ctx.opShootMissionStep(unit, order), false, 'volley 2: continues');
  assert.strictEqual(order.status, 'active');
  assert.strictEqual(ctx.opShootMissionStep(unit, order), true, 'volley 3: finished');
  assert.strictEqual(order.status, 'completed');
  // Одноходовая задача завершается сразу.
  const quick = { type: 'shoot', shellMinutes: 10, status: 'active' };
  assert.strictEqual(ctx.opShootMissionStep(unit, quick), true, 'single-turn mission completes at once');
});

console.log(failures ? `\n${failures} FAILURES` : '\nPASS regression_v13318_phone_flares_firemission');
process.exit(failures ? 1 : 0);
