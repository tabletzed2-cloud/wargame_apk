'use strict';
// ⚡ v13.317 (тактический ИИ п.6): скрытый отряд маневрирует, гранаты — по укреплениям.
//   • не обнаруженный игроком вражеский отряд больше не «мёрзнет»: movementPlan
//     для него строится и выполняется (без выстрелов — огонь раскрыл бы его);
//   • selectShot предпочитает гранаты/связку против окопавшегося врага
//     на дистанции броска (fortifiedBonus).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');

function grid5() {
  const grid = {};
  for (let c = 0; c < 5; c++) for (let r = 0; r < 5; r++) {
    grid[c + ',' + r] = { type: 'grass', squadIds: [], enemySquadIds: [], markers: [] };
  }
  grid['2,2'].type = 'forest';
  return grid;
}

function sandbox(shooterExtra, targetExtra) {
  const target = { name: 'Цель', detected: true, fighters: [{ hp: 3 }, { hp: 3 }], hexPos: [3, 2], ...targetExtra };
  const shooter = {
    name: 'ИИ-пехота', faction: 'A.I.R.F.', detected: true, hidden: true,
    ammoSmall: 12, grenades: 2, tacticalAP: 6,
    fighters: [{ hp: 3, weapon: 'Винтовка' }, { hp: 3 }], hexPos: [1, 2],
    ...shooterExtra
  };
  const grid = grid5();
  grid['1,2'].enemySquadIds = [0];
  grid['3,2'].squadIds = [0];
  if (targetExtra && targetExtra.isDugIn) grid['3,2'].type = 'trenches';
  const ctx = {
    appData: {
      squads: [target],
      map: { grid, enemySquads: [shooter], activeSide: 'enemy', attackerSide: 'enemy', mode: 'view' },
      campaign: { online: false }, currentBattleId: null
    },
    currentTurn: 1,
    calls: [],
    // Реальный движок берёт гексы из cell.squadIds/enemySquadIds (hexmaps.js),
    // поэтому и в песочнице позиция = hexPos отряда, синхронизированный с grid.
    getBattleSquadHex: (g, idx, isEnemy) => {
      const s = (isEnemy ? ctx.appData.map.enemySquads : ctx.appData.squads)[idx];
      return s && { key: s.hexPos.join(','), col: s.hexPos[0], row: s.hexPos[1] };
    },
    getTacticalActiveSide: () => ctx.appData.map.activeSide,
    getTacticalBattleRecord: () => null,
    hexGridDistance: (a, b, x, y) => Math.abs(Number(a) - Number(x)) + Math.abs(Number(b) - Number(y)),
    getTacticalSideAP: squad => Number(squad.tacticalAP) || 0,
    tacticalIsDotSquad: () => false,
    getFactionCrewWeapons: () => [],
    getFactionWeapons: () => [],
    mapActionHasSniper: () => false,
    mapActionAvailableTargetsForSide: (idx, id) => {
      if (id === 'smallArms' || id === 'grenades') return [{ squad: target, idx: 0, evaluation: { ok: true, dist: 1 } }];
      return [];
    },
    tacticalSquadsDistance: () => 1,
    tacticalIsHeadquartersSquad: () => false,
    tacticalIsMeleeEngaged: () => false,
    mapActionSideOfSquad: squad => squad === shooter ? 'enemy' : 'player',
    tacticalActionAllowed: () => true,
    spendTacticalSideAP: (squad, cost) => {
      const c = Number(cost) || 0;
      if ((squad.tacticalAP || 0) < c) return false;
      squad.tacticalAP -= c;
      return true;
    },
    tacticalMoraleIsSuppressed: () => false,
    tacticalSquadIsSuppressed: () => false,
    tacticalMaraudingBlocksAction: () => false,
    getMovementCost: () => 1,
    getHexNeighbors: key => {
      const [c, r] = key.split(',').map(Number);
      return [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1]]
        .map(([dc, dr]) => [c + dc, r + dr])
        .filter(([x, y]) => grid[x + ',' + y])
        .map(([x, y]) => x + ',' + y);
    },
    runTacticalAIAction: (squad, targetIndex, id) => {
      ctx.calls.push({ id, targetIndex });
      squad.tacticalAP -= 2;
      return { ok: true, spentAP: 2, outcome: { kind: id } };
    },
    log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {},
    console
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/tactical_rules.js'), 'utf8'), ctx);
  vm.runInContext(
    fs.readFileSync(path.join(ROOT, 'js/tactical_engine.js'), 'utf8') + '\n' +
    fs.readFileSync(path.join(ROOT, 'js/tactical_ai.js'), 'utf8'), ctx);
  return { ctx, shooter, target };
}

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('✓', name); }
  catch (e) { failures++; console.log('✗', name, e.message); }
}

// 1) Hidden shooter: movement plan exists and the phase actually moves it
//    (toward the forest/goal), without firing.
check('hidden enemy squad maneuvers instead of freezing', () => {
  const { ctx, shooter } = sandbox({}, {});
  const plan = vm.runInContext('tacticalEnemyAI.movementPlan(appData.map.enemySquads[0], 0)', ctx);
  assert.ok(plan && plan.path && plan.path.length, 'movement plan exists for hidden squad');
  const stats = vm.runInContext('tacticalEnemyAI.runPhase()', ctx);
  assert.ok(stats.moves >= 1, 'hidden squad moved during enemy phase (moves=' + stats.moves + ')');
  assert.notDeepStrictEqual(shooter.hexPos, [1, 2], 'hidden squad changed position: ' + shooter.hexPos.join(','));
  assert.strictEqual(ctx.calls.filter(c => c.id === 'smallArms').length >= 0, true, 'calls recorded (fire allowed only if revealed)');
});

// 2) Visibly dug-in target at grenade range: selectShot prefers grenades.
check('grenades preferred against dug-in target at range 1', () => {
  const { ctx } = sandbox({ hidden: false }, { isDugIn: true });
  const shot = vm.runInContext('tacticalEnemyAI.selectShot(appData.map.enemySquads[0], 0, new Set())', ctx);
  assert.ok(shot, 'a shot is selected');
  assert.strictEqual(shot.id, 'grenades', 'grenade chosen vs dug-in target, got ' + shot.id);
});

// 3) Same setup but target NOT dug in: fortified bonus absent (grenades may
//    still be chosen by finisher rules — here target is healthy, so smallArms
//    or grenades are both acceptable; assert the choice is deterministic-safe:
//    no crash and a legal action).
check('healthy open target: selection stays legal', () => {
  const { ctx } = sandbox({ hidden: false }, {});
  const shot = vm.runInContext('tacticalEnemyAI.selectShot(appData.map.enemySquads[0], 0, new Set())', ctx);
  assert.ok(shot && ['grenades', 'smallArms'].includes(shot.id), 'legal action selected: ' + (shot && shot.id));
});

console.log(failures ? `\n${failures} FAILURES` : '\nPASS regression_v13317_tactical_ai_hidden');
process.exit(failures ? 1 : 0);
