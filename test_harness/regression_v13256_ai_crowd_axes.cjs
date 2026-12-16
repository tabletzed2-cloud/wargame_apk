'use strict';
// ⚡ v13.257 (тактика п.1): «Бот шлёт всех толпой, никакой тактики».
//   Проверяем три правила новой атаки:
//   1) гекс подхода не назначается двум отрядам — соседей берут по очереди;
//   2) часть обходящих отрядов нацелена на ВТОРУЮ цель, если рядом есть ещё
//      отряд игрока (бой идёт на нескольких направлениях);
//   3) атакующий не расстреливает весь запас ОД с дистанции: пока он не вышел
//      на назначенный рубеж, шаг сближения резервируется (иначе весь батальон
//      замирает в 8 гексах и выглядит «толпой»).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, sliceFunction} = require('./extract');

let pass = 0, fail = 0;
function ok(fn, name) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { fail++; console.error('✗ ' + name + ' — ' + e.message); }
}

const SRC = fs.readFileSync(path.join(ROOT, 'js/tactical_engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js/tactical_ai.js'), 'utf8');


const unit = (name, hex, extra) => Object.assign({
  name, faction: 'A.I.R.F.', hexPos: hex, tacticalAP: 6, ammoSmall: 20, ammoOrdnance: 0,
  fighters: [{hp: 1}, {hp: 1}, {hp: 1}]
}, extra || {});

function makeContext(attackers, defenders) {
  const grid = {};
  const size = 20;
  for (let c = 0; c < size; c++) for (let r = 0; r < size; r++) {
    grid[c + ',' + r] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [], level: 0 };
  }
  attackers.forEach((squad, i) => { if (squad.hexPos) grid[squad.hexPos.join(',')].enemySquadIds.push(i); });
  defenders.forEach((squad, i) => { if (squad.hexPos) grid[squad.hexPos.join(',')].squadIds.push(i); });
  const ctx = {
    console, Math, Number, String, JSON, Object, Array, Set, Map, Infinity, Date,
    currentTurn: 1,
    log: () => {},
    appData: { squads: defenders, map: { grid, mapSize: size, attackerSide: 'enemy', enemySquads: attackers, activeSide: 'enemy' } },
    tacticalIsHeadquartersSquad: s => /штаб/i.test(s.name || ''),
    tacticalIsDotSquad: s => /дот|дзор|бункер/i.test(s.name || ''),
    mapActionHasSniper: () => false,
    getFactionCrewWeapons: () => [],
    getFactionWeapons: () => [],
    getBattleSquadHex: (gridLike, index, enemySide) => {
      const squad = (enemySide ? ctx.appData.map.enemySquads : ctx.appData.squads)[index];
      if (!squad || !squad.hexPos) return null;
      return {key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1]};
    },
    getTacticalBattleRecord: () => ({battleMode: 'normal', placement: {attackerSide: 'enemy'}, pendingArtillery: []}),
    hexGridDistance: (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y)),
    getHexNeighbors: key => {
      const [c, r] = key.split(',').map(Number);
      const odd = r % 2;
      const d = [[1, 0], [-1, 0], [0, 1], [0, -1], [odd ? 1 : -1, 1], [odd ? 1 : -1, -1]];
      return d.map(([dc, dr]) => `${c + dc},${r + dr}`).filter(k => grid[k]);
    },
    getTacticalCoverMod: type => type === 'cover' ? 2 : (type === 'forest' ? 1 : 0),
    tacticalSquadsDistance: (a, b) => Math.max(Math.abs(a.hexPos[0] - b.hexPos[0]), Math.abs(a.hexPos[1] - b.hexPos[1])),
    getMovementCost: () => 1,
    getTacticalSideAP: squad => Number(squad.tacticalAP) || 0,
    spendTacticalSideAP: (squad, cost) => { squad.tacticalAP = Math.max(0, (Number(squad.tacticalAP) || 0) - Number(cost)); return true; },
    getMaxAP: () => 6,
    tacticalActionAllowed: () => true,
    tacticalIsMeleeEngaged: () => false,
    tacticalIsHeadquartersSquad: s => /штаб/i.test(s.name || '')
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/tactical_rules.js'), 'utf8'), ctx);
  vm.runInContext(SRC, ctx);
  return ctx;
}

// ── 1. разные гексы подхода, а не одна толпа ───────────────────────────────
ok(() => {
  const attackers = [
    unit('Стрелковое отделение 1', [8, 9]),
    unit('Стрелковое отделение 2', [8, 11]),
    unit('Стрелковое отделение 3', [7, 10]),
    unit('Стрелковое отделение 4', [9, 10])
  ];
  const defenders = [unit('Пехотный взвод', [10, 10], {detected: true, hidden: false, faction: 'BeVe'})];
  const ctx = makeContext(attackers, defenders);
  const plan = vm.runInContext('tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)', ctx);
  const goals = Object.values(plan.assignments).map(a => a.goalKey).filter(Boolean);
  assert.ok(goals.length >= 4, 'каждому подвижному отряду назначен рубеж: ' + JSON.stringify(plan.assignments));
  assert.equal(new Set(goals).size, goals.length, 'гексы подхода не повторяются: ' + JSON.stringify(goals));
  const axes = Object.values(plan.assignments).map(a => a.assaultAxis);
  assert.ok(axes.includes('frontal') && axes.includes('flank'), 'есть прямой удар и обход: ' + JSON.stringify(axes));
}, 'план фазы: у каждого отряда свой гекс подхода, удар и обход');

// ── 2. вторая цель, если рядом есть ещё отряд игрока ───────────────────────
ok(() => {
  const attackers = [
    unit('Стрелковое отделение 1', [8, 9]),
    unit('Стрелковое отделение 2', [8, 11]),
    unit('Стрелковое отделение 3', [7, 10]),
    unit('Стрелковое отделение 4', [9, 10])
  ];
  const defenders = [
    unit('Пехотный взвод', [10, 10], {detected: true, hidden: true === false, faction: 'BeVe'}),
    unit('Пулемётный расчёт', [10, 12], {detected: true, hidden: false, faction: 'BeVe'})
  ];
  const ctx = makeContext(attackers, defenders);
  const plan = vm.runInContext('tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)', ctx);
  const targets = new Set(Object.values(plan.assignments).map(a => a.targetIndex).filter(i => Number.isInteger(i)));
  assert.ok(targets.size >= 2, 'наступление идёт по двум целям: ' + JSON.stringify([...targets]));
}, 'план фазы: обходящие отряды берут вторую цель игрока');

// ── 3. огонь не съедает весь ОД, пока отряд не вышел на рубеж ──────────────
ok(() => {
  const fireLoop = SRC.slice(SRC.indexOf('while (!delivering && fired < maxActions'));
  const head = fireLoop.slice(0, 4000);
  assert.match(head, /const goalKey = activePhasePlan && activePhasePlan\.assignments/, 'резерв ОД считается от назначенного рубежа');
  assert.match(head, /const notAtGoal = !goalKey \|\| from && from\.key !== goalKey;/, 'пока рубеж не взят — сближение приоритетнее огня');
  assert.match(head, /if \(getTacticalSideAP\(squad,'enemy'\) - shotCost < step\) break;/, 'шаг сближения резервируется');
  assert.doesNotMatch(head.slice(0, 2000), /shot\.distance > 3 &&/, 'резерв больше не зависит только от дистанции выстрела');
}, 'ход отряда: сближение с рубежом важнее дальнего залпа');

// ── 4. рубеж плана удерживается, даже если цель скрылась ───────────────────
ok(() => {
  const fn = sliceFunction(SRC, 'movementPlan');
  assert.match(fn, /const planGoal = assignment && assignment\.goalKey && map\.grid\[assignment\.goalKey\]/,
    'рубеж плана извлекается отдельно от цели');
  assert.match(fn, /!hunting && !fortified\.length && planGoal &&/, 'ветка выхода на рубеж работает по рубежу, а не по видимости цели');
  assert.match(fn, /if \(!planGoal\) return null;/, 'назначенный рубеж не отменяется охотой за техникой');
}, 'движение: рубеж фазы не теряется при пропаже цели');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
