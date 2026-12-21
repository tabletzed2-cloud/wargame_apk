'use strict';
// Tactical morale: casualties are proportional to the CURRENT living roster;
// numerical advantage does not apply automatic morale pressure.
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

// Численный перевес сам по себе никогда не снижает дух: ни атакующий, ни
// обороняющийся не теряют мораль только из-за соотношения бойцов.
{
  const outnumbered = squad('Меньшая сторона', 2);
  const larger = squad('Большая сторона', 8);
  resetBattle([outnumbered], [larger], 'enemy');
  ctx.rolls = [1];
  assert.equal(ctx.tacticalApplySuperiorityPressure('player'), null);
  assert.equal(outnumbered.currentMorale, 100);
  assert.equal(larger.currentMorale, 100);
  assert.equal(ctx.rollCalls, 0, 'проверки и броска за численный перевес нет');
}

console.log('tactical morale proportional casualty losses; numerical superiority morale pressure disabled: PASS');
