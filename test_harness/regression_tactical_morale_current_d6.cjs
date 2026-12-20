'use strict';
// Tactical morale: casualties are proportional to the CURRENT living roster,
// and numerical pressure is a d6 morale check with no casualty/phase ceiling.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {HTML, ROOT, sliceFunction} = require('./extract');

const ctx = {
  console,
  appData: {
    currentBattleId: 'battle-morale',
    campaign: {},
    squads: [],
    map: {grid: {}, enemySquads: [], attackerSide: 'player'}
  },
  currentTurn: 1,
  currentSquad: null,
  morale: 100,
  inStandaloneBattle: false,
  getTacticalBattleRecord: () => null,
  tacticalMaybeAutoRetreat: () => false,
  tacticalResolveLastBreath: () => {},
  tacticalMarkTacticalSquadDestroyedHex: () => {},
  tacticalRecordNearbyMoraleLoss: () => {},
  tacticalIsHeadquartersSquad: () => false,
  tacticalApplyHeadquartersLossMoralePenalty: () => {},
  log() {},
  rolls: [],
  rollCalls: 0,
  rollD6() {
    ctx.rollCalls++;
    return ctx.rolls.length ? ctx.rolls.shift() : 6;
  }
};
ctx.window = ctx;
vm.createContext(ctx);
for (const name of [
  'tacticalNormalizeMoraleScale', 'tacticalMoraleScale', 'tacticalMoraleCurrent',
  'tacticalChangeMoralePoints', 'tacticalApplyCasualtyMoraleLoss',
  'tacticalMoraleBattleKey', 'tacticalApplyFighterMoraleLoss'
]) {
  vm.runInContext(sliceFunction(HTML, name), ctx);
}
vm.runInContext(`
  function tacticalSideSquads(side) {
    return side === 'enemy' ? (appData.map.enemySquads || []) : (appData.squads || []);
  }
`, ctx);
vm.runInContext(sliceFunction(fs.readFileSync(path.join(ROOT, 'js/playtest_rules.js'), 'utf8'), 'tacticalApplySuperiorityPressure'), ctx);

function squad(name, count, morale = 100) {
  return {
    name,
    faction: 'BeVe',
    fighters: Array.from({length: count}, (_, i) => ({name: `${name}-${i}`, hp: 3})),
    currentMorale: morale,
    baseMorale: 100,
    tacticalMoraleMax: 100,
    tacticalMoraleScaleVersion: 1,
    tacticalOriginalRosterSize: count
  };
}
function resetBattle(playerSquads, enemySquads, attackerSide = 'player') {
  ctx.appData.squads = playerSquads;
  ctx.appData.map = {grid: {}, enemySquads, attackerSide};
  ctx.appData.currentBattleId = 'battle-morale';
  ctx.rolls = [];
  ctx.rollCalls = 0;
}
function kill(s, index) {
  s.fighters[index].hp = 0;
  return ctx.tacticalApplyFighterMoraleLoss(s, s.fighters[index], 'player');
}

// 5 -> 4 -> 3 -> 2 living: 20, 25 and 33 points. There is no 48-point
// phase ceiling and no artificial cap at 40 for a depleted roster.
{
  const s = squad('Пять бойцов', 5);
  resetBattle([s], []);
  assert.equal(kill(s, 0), true);
  assert.equal(s.currentMorale, 80, 'первая потеря: 100/5 = 20');
  assert.equal(kill(s, 1), true);
  assert.equal(s.currentMorale, 55, 'вторая потеря: 100/4 = 25');
  assert.equal(kill(s, 2), true);
  assert.equal(s.currentMorale, 22, 'третья потеря: round(100/3) = 33');
  assert.equal(kill(s, 3), true);
  assert.equal(s.currentMorale, 0, 'потери не обрезаются потолком фазы или разреженного состава');
  const after = s.currentMorale;
  assert.equal(kill(s, 3), false, 'повторная обработка той же смерти не списывает дух');
  assert.equal(s.currentMorale, after);
}

// A single damage event can zero several fighters before dispatching their
// deaths. Each death must still see the roster as it was immediately before
// that death: 5 -> 4 -> 3 living, not the same denominator for the whole volley.
{
  const s = squad('Массовая гибель', 5);
  resetBattle([s], []);
  s.fighters[0].hp = 0;
  s.fighters[1].hp = 0;
  ctx.tacticalApplyFighterMoraleLoss(s, s.fighters[0], 'player');
  ctx.tacticalApplyFighterMoraleLoss(s, s.fighters[1], 'player');
  assert.equal(s.currentMorale, 55, 'масса потерь: 100/5 + 100/4 = 45');
}

// The commander keeps the existing 1.5x weight, now applied to the same
// current-living proportion instead of a fixed 12 points.
{
  const s = squad('Командир', 5);
  s.fighters[0].isCommander = true;
  resetBattle([s], []);
  kill(s, 0);
  assert.equal(s.currentMorale, 70, 'командир: round(100/5 * 1.5) = 30');
}

// Pre-existing dead fighters are already accounted for. With two living
// fighters left, the next loss costs 50, not an additional cap to 40.
{
  const s = squad('Разреженный', 8);
  for (let i = 0; i < 6; i++) {
    s.fighters[i].hp = 0;
    s.fighters[i].tacticalMoraleLossBattleId = 'battle-morale';
  }
  s.currentMorale = 100;
  resetBattle([s], []);
  kill(s, 6);
  assert.equal(s.currentMorale, 50, '100/2 = 50; потолок 40 не применяется');
}

// A 1.5x numerical advantage causes a d6 check. A failed check
// costs 5 + numerical difference; a successful check holds morale.
{
  const weak = squad('Слабее', 2);
  const strong = squad('Сильнее', 3);
  resetBattle([weak], [strong], 'enemy'); // weak side is the defender: +1 role
  ctx.rolls = [1];
  const result = ctx.tacticalApplySuperiorityPressure('player');
  assert.equal(result.roll, 1);
  assert.equal(result.difference, 1);
  assert.equal(result.roleMod, 1);
  assert.equal(result.held, false);
  assert.equal(result.loss, 6);
  assert.equal(weak.currentMorale, 94);

  weak.currentMorale = 100;
  ctx.rolls = [4];
  const held = ctx.tacticalApplySuperiorityPressure('player');
  assert.equal(held.total, 5, 'd6=4 + оборонительный +1: оборона действительно может устоять');
  assert.equal(held.held, true);
  assert.equal(held.loss, 0);
  assert.equal(weak.currentMorale, 100);
}

// If the defender has the numerical majority, the outnumbered attacker can
// be broken by the same d6 pressure instead of needing another successful shot.
{
  const defender = squad('Оборона', 3);
  const attacker = squad('Атакующий', 2);
  resetBattle([defender], [attacker], 'enemy');
  ctx.rolls = [1];
  const result = ctx.tacticalApplySuperiorityPressure('enemy');
  assert.equal(result.side, 'enemy');
  assert.equal(result.held, false);
  assert.equal(attacker.currentMorale, 94);
  assert.equal(defender.currentMorale, 100);

  // При численном большинстве обороны сломленный атакующий отряд доходит
  // до нулевого духа без дополнительной успешной стрельбы обороны.
  attacker.currentMorale = 6;
  ctx.rolls = [1];
  const broken = ctx.tacticalApplySuperiorityPressure('enemy');
  assert.equal(broken.held, false);
  assert.equal(broken.loss, 6);
  assert.equal(attacker.currentMorale, 0, 'численное большинство обороны может сломить мораль атакующего');
  assert.equal(defender.currentMorale, 100);
}

// A marginal numerical edge is not enough for pressure. In particular,
// 51 against 50 must not start draining morale every phase.
{
  const minority = squad('Почти равные', 50);
  const majority = squad('Почти равные', 51);
  resetBattle([minority], [majority]);
  assert.equal(ctx.tacticalApplySuperiorityPressure('player'), null);
  assert.equal(ctx.rollCalls, 0, 'при перевесе меньше 1,5× d6 не бросается');
  assert.equal(minority.currentMorale, 100);
  assert.equal(majority.currentMorale, 100);

  const three = squad('Три', 3);
  const four = squad('Четыре', 4);
  resetBattle([three], [four]);
  assert.equal(ctx.tacticalApplySuperiorityPressure('player'), null,
    '4 / 3 = 1,33× — проверки тоже нет');
}

// Equal forces do not roll; pressure itself is not capped at the old five points.
{
  const a = squad('Равные A', 2);
  const b = squad('Равные B', 2);
  resetBattle([a], [b]);
  assert.equal(ctx.tacticalApplySuperiorityPressure('player'), null);
  assert.equal(ctx.rollCalls, 0);
  assert.equal(a.currentMorale, 100);

  const weak = squad('Низкий дух', 1, 5);
  const strong = squad('Превосходство', 5, 100);
  resetBattle([weak], [strong], 'player');
  ctx.rolls = [1];
  const result = ctx.tacticalApplySuperiorityPressure('player');
  assert.equal(result.difference, 4);
  assert.equal(result.loss, 9);
  assert.equal(weak.currentMorale, 0, 'давление не обрезается прежними 5 очками');
}

console.log('tactical morale current-living proportional losses + d6 pressure: PASS');
