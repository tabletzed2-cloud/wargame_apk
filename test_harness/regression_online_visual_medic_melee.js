'use strict';
// Online visual events, medic phase and low-morale action guards.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { HTML, ROOT, sliceFunction } = require('./extract');
const { createSandbox, freshAppData } = require('./sandbox');

const onlineSource = fs.readFileSync(path.join(ROOT, 'js', 'online_battles.js'), 'utf8');
const rulesSource = fs.readFileSync(path.join(ROOT, 'js', 'playtest_rules.js'), 'utf8');
let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log('  ✓ ' + name); }
  catch (error) { console.error('  ✗ ' + name + '\n' + (error && error.stack || error)); process.exitCode = 1; }
}

function onlineFixture() {
  const squad = {
    name: 'Own squad', opUnitName: 'Platoon', faction: 'BeVe',
    currentMorale: 100, baseMorale: 100, tacticalMoraleMax: 100,
    fighters: [
      { name: 'Медик', weapon: 'Пистолет', hp: 3, maxHp: 3, isMedic: true },
      { name: 'Раненый', weapon: 'Винтовка', hp: 1, maxHp: 3 }
    ]
  };
  const map = { grid: { '0,0': { squadIds: [0], enemySquadIds: [] } }, enemySquads: [], centers: [] };
  const battle = {
    id: 1, hexKey: '0,0', currentTurn: 1, activeSide: 'player',
    playerSquads: [squad], enemySquads: [], tacticalMap: map, placement: null,
    onlineAuthority: { role: 'p1', id: 1, hexKey: '0,0' }
  };
  const ctx = {
    console, Date, Math, JSON, Number, String, Array, Object, Promise,
    appData: {
      currentBattleId: 1, currentTime: 840, squads: [squad], map,
      campaign: { online: { code: 'TEST', role: 'p1' }, activeBattles: [battle], currentTime: 840 }
    },
    currentTurn: 1,
    ONLINE: { role: 'p1', docRef: { update: () => Promise.resolve() }, match: { status: 'playing' } },
    getTacticalBattleRecord: () => battle,
    getTacticalActiveSide: b => b.activeSide,
    setTimeout: () => 0, clearTimeout: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(onlineSource, ctx);
  return { ctx, battle, squad, map };
}

test('snapshot preserves medic flag and carries visual event queues', () => {
  const { ctx, battle } = onlineFixture();
  let snap = ctx.onlineBattleSnapshot(battle);
  assert.equal(snap.squads[0].fighters[0].isMedic, true);
  assert.equal(snap.squads[0].fighters[1].isMedic, false);
  assert.equal(snap.combatFxOut.length, 0);
  assert.equal(snap.shotLinesOut.length, 0);

  ctx.onlineRecordTacticalFx({ born: Date.now(), from: '0,0', to: '1,0', side: 'player', kind: 'smallArms', label: '-1', tone: 'hit' });
  ctx.onlineRecordTacticalShotLine({ from: '0,0', to: '1,0', side: 'player', shooter: 'A', target: 'B', turn: 1, count: 4 });
  snap = ctx.onlineBattleSnapshot(battle);
  assert.equal(snap.combatFxOut.length, 1);
  assert.ok(snap.combatFxOut[0].id);
  assert.ok(Number.isFinite(snap.combatFxOut[0].ageMs) && snap.combatFxOut[0].ageMs < 1600,
    'FX snapshot carries sender-relative age, not a cross-device wall clock');
  assert.equal(snap.shotLinesOut.length, 1);
  // A local aggregate count is not a network delta: each call is one shot.
  assert.equal(snap.shotLinesOut[0].count, 1);
});

test('артиллерийская местность передаётся точными гексами и применяется идемпотентно', () => {
  const { ctx, battle, map } = onlineFixture();
  map.tacticalArtilleryTerrainChanges = [
    { id: 'impact-1', key: '1,0', type: 'craters' },
    { id: 'impact-2', key: '2,0', type: 'shelled_forest' }
  ];
  map.grid['1,0'] = { type: 'grass' };
  map.grid['2,0'] = { type: 'forest' };
  map.grid['3,0'] = { type: 'road' };
  const snapshot = ctx.onlineBattleSnapshot(battle);
  assert.deepEqual(snapshot.tacticalTerrainChanges.map(event => [event.key, event.type]), [['1,0', 'craters'], ['2,0', 'shelled_forest']]);
  const receiver = { grid: { '1,0': { type: 'grass' }, '2,0': { type: 'forest' }, '3,0': { type: 'road' } } };
  assert.equal(ctx.onlineMergeTacticalTerrainChanges(receiver, snapshot.tacticalTerrainChanges), true);
  assert.equal(receiver.grid['1,0'].type, 'craters');
  assert.equal(receiver.grid['2,0'].type, 'shelled_forest');
  assert.equal(receiver.grid['3,0'].type, 'road');
  assert.equal(ctx.onlineMergeTacticalTerrainChanges(receiver, snapshot.tacticalTerrainChanges), false);
  assert.equal(ctx.onlineMergeTacticalTerrainChanges(receiver, [{ id: 'bad', key: '3,0', type: 'craters' }]), true);
});

test('remote FX/lines are inverted, deduplicated and never echoed', () => {
  const { ctx } = onlineFixture();
  const receiver = { id: 2 };
  const map = { tacticalCombatFx: [], tacticalShotLines: [] };
  const fx = { id: 'fx-test', born: Date.now(), from: '0,0', to: '1,0', side: 'player', kind: 'smallArms', label: '-1', tone: 'hit' };
  const line = { id: 'line-test', from: '0,0', to: '1,0', side: 'player', shooter: 'A', target: 'B', turn: 1, count: 1 };
  assert.equal(ctx.onlineApplyTacticalVisualEvents(receiver, { combatFxOut: [fx], shotLinesOut: [line] }, map, false), true);
  assert.equal(map.tacticalCombatFx.length, 1);
  assert.equal(map.tacticalCombatFx[0].side, 'enemy');
  assert.equal(map.tacticalShotLines[0].side, 'enemy');
  assert.equal(map.tacticalShotLines[0].count, 1);
  assert.equal(ctx.onlineApplyTacticalVisualEvents(receiver, { combatFxOut: [fx], shotLinesOut: [line] }, map, false), false);
  assert.equal(map.tacticalCombatFx.length, 1);
  assert.equal(map.tacticalShotLines[0].count, 1);
  assert.equal(receiver.onlineCombatFxOut, undefined, 'received event must not become an outgoing event');

  ctx.onlineApplyTacticalVisualEvents(receiver, { shotLinesOut: [{ ...line, id: 'line-test-2' }] }, map, false);
  assert.equal(map.tacticalShotLines[0].count, 2, 'two distinct shots aggregate once each');
});

test('remote FX survives device clock skew and expires by sender-relative age', () => {
  const { ctx } = onlineFixture();
  const remoteNow = Date.now() + 24 * 60 * 60 * 1000;
  ctx.Date = { now: () => remoteNow };
  const map = { tacticalCombatFx: [] };
  const fresh = { id: 'skew-fresh', born: 1, ageMs: 350, from: '0,0', to: '1,0', side: 'player', kind: 'smallArms' };
  assert.equal(ctx.onlineApplyTacticalVisualEvents({ id: 8 }, { combatFxOut: [fresh] }, map, false), true);
  assert.equal(map.tacticalCombatFx.length, 1, 'a different device clock must not discard a fresh shot');
  assert.equal(map.tacticalCombatFx[0].born, remoteNow - 350, 'receiver rebases event age to its local clock');
  const stale = { ...fresh, id: 'skew-stale', ageMs: 1700 };
  assert.equal(ctx.onlineApplyTacticalVisualEvents({ id: 8 }, { combatFxOut: [stale] }, map, false), false);
  assert.equal(map.tacticalCombatFx.length, 1, 'already expired effects are ignored');
});

test('live online receiver redraws remote FX immediately without creating an outgoing echo', () => {
  const { ctx, battle } = onlineFixture();
  const liveMap = { tacticalCombatFx: [], tacticalShotLines: [] };
  let animateCalls = 0;
  ctx.tacticalCombatFxAnimate = () => { animateCalls++; };
  const event = {
    id: 'fx-live-test', born: Date.now(), from: '0,0', to: '1,0',
    side: 'player', kind: 'smallArms', label: '-1', tone: 'hit'
  };
  assert.equal(ctx.onlineApplyTacticalVisualEvents(battle, { combatFxOut: [event] }, liveMap, true), true);
  assert.equal(animateCalls, 1, 'live recipient starts the canvas FX animation');
  assert.equal(liveMap.tacticalCombatFx.length, 1);
  assert.equal(liveMap.tacticalCombatFx[0].side, 'enemy', 'remote shooter is the recipient\'s enemy');
  assert.equal(battle.onlineCombatFxOut, undefined, 'receiving a remote event must not echo it back');
});

test('remote movement animation interpolates the opponent icon between confirmed hexes', () => {
  const ctx = { console, Date, Math, Number, String, Object, Array, appData: { map: {
    centers: [{ key: '0,0', x: 10, y: 20 }, { key: '1,0', x: 110, y: 20 }],
    tacticalRemoteMoveFx: {}
  } }, __tacticalRemoteMoveRaf: 0, requestAnimationFrame: () => 1, redrawMap: () => {} };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalStartRemoteMoveAnimation', { fallback: false }), ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalRemoteMoveDrawPosition', { fallback: false }), ctx);
  assert.equal(ctx.tacticalStartRemoteMoveAnimation('enemy', 0, '0,0', '1,0'), true);
  const fx = ctx.appData.map.tacticalRemoteMoveFx['enemy:0'];
  fx.startedAt = Date.now() - 140;
  const mid = ctx.tacticalRemoteMoveDrawPosition('enemy', 0, 110, 20);
  assert.ok(mid.x > 10 && mid.x < 110, 'icon should be between the old and new hex during animation');
  assert.equal(mid.y, 20);
});

test('online phase merge heals once and repeated snapshots do not heal again', () => {
  const { ctx, battle, squad } = onlineFixture();
  battle.onlineOppBattleId = battle.id;
  battle.activeSide = 'enemy';
  battle.currentTurn = 1;
  battle.tacticalPhasesCompleted = 0;
  squad.fighters[1].hp = 1;
  ctx.getMaxAP = () => 3;
  ctx.tacticalBeginPlayerTurn = () => {};
  vm.runInContext(sliceFunction(HTML, 'tacticalMedicHealPhase', { fallback: false }), ctx);
  const originalHeal = ctx.tacticalMedicHealPhase;
  let healCalls = 0;
  let flagsAtHeal = [];
  squad.fighters.forEach(fighter => { fighter.healedThisTurn = true; });
  ctx.tacticalMedicHealPhase = (...args) => {
    healCalls++;
    flagsAtHeal = args[0][0].fighters.map(fighter => fighter.healedThisTurn);
    return originalHeal(...args);
  };
  const entry = {
    id: battle.id, phaseRevision: 1, tacticalPhasesCompleted: 1, turn: 2,
    activeSide: 'attacker', squads: [], dmgOut: {}, dmgIn: {}
  };
  assert.equal(ctx.onlineMergeOppBattle(battle, entry), true);
  assert.equal(healCalls, 1);
  assert.deepEqual(flagsAtHeal, [false, false], 'old phase flags are cleared before healing');
  assert.equal(squad.fighters[1].hp, 3);
  assert.equal(squad.fighters[0].healedThisTurn, true);
  assert.equal(ctx.onlineMergeOppBattle(battle, entry), false);
  assert.equal(healCalls, 1);
  assert.equal(squad.fighters[1].hp, 3);
  assert.equal(squad.fighters[0].healedThisTurn, true, 'duplicate snapshot must not reset phase flags');
});

test('medic phase accepts the online squad list without requiring a live map', () => {
  const ctx = {
    console, appData: { squads: [] }, log: () => {},
    tacticalSpawnHealFx: () => { throw new Error('FX must be disabled for a non-live merge'); }
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalMedicHealPhase', { fallback: false }), ctx);
  const squad = { name: 'Medic squad', fighters: [
    { name: 'Санитар', hp: 3, maxHp: 3, isMedic: true },
    { name: 'Раненый', hp: 1, maxHp: 3 }
  ] };
  assert.equal(ctx.tacticalMedicHealPhase([squad], { spawnFx: false }), 1);
  assert.equal(squad.fighters[1].hp, 3);
});

test('low morale blocks automatic engagement and pair initiation', () => {
  const autoCtx = {
    console, appData: { squads: [null], map: { enemySquads: [null] } },
    tacticalSquadsInSameHex: () => [{ squad: null, idx: 0, isEnemy: true }],
    tacticalMoraleIsSuppressed: s => s.currentMorale < 30,
    tacticalDotMeleeImmune: () => false,
    tacticalSquadHexPosition: () => ({ key: '0,0' }),
    saveData: () => {}, log: () => {}
  };
  vm.createContext(autoCtx);
  vm.runInContext(sliceFunction(HTML, 'tacticalAutoEngageMelee', { fallback: false }), autoCtx);
  const a = { name: 'A', currentMorale: 20, fighters: [{ hp: 3 }] };
  const b = { name: 'B', currentMorale: 100, fighters: [{ hp: 3 }] };
  autoCtx.appData.squads[0] = a;
  autoCtx.appData.map.enemySquads[0] = b;
  autoCtx.tacticalSquadsInSameHex = () => [{ squad: b, idx: 0, isEnemy: true }];
  assert.equal(autoCtx.tacticalAutoEngageMelee(a), null);
  assert.equal(a.meleeOpponentName, undefined);

  const pairCtx = {
    console, currentTurn: 1, log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {},
    tacticalMoraleIsSuppressed: s => s.currentMorale < 30,
    tacticalDotMeleeImmune: () => false, tacticalSquadsDistance: () => 0,
    getFactionWeapons: () => [], rollD6: () => 6,
    applyDamagePointsToEnemy: (target, damage) => { target.fighters[0].hp = Math.max(0, target.fighters[0].hp - damage); },
    tacticalChangeMorale: () => {}, tacticalClearMeleeEngagement: () => {}, spawnTacticalCombatFx: () => {}
  };
  pairCtx.appData = { squads: [a], map: { enemySquads: [b], meleePairRounds: {} } };
  vm.createContext(pairCtx);
  vm.runInContext(sliceFunction(rulesSource, 'tacticalMeleeRollDamage', { fallback: false }), pairCtx);
  vm.runInContext(sliceFunction(rulesSource, 'tacticalResolveMeleePair', { fallback: false }), pairCtx);
  assert.equal(pairCtx.tacticalResolveMeleePair(a, b), false);
  assert.equal(a.fighters[0].hp, 3);
  assert.equal(b.fighters[0].hp, 3);
});

test('high morale can attack a low-morale defender; fire suppression does not block melee', () => {
  const ctx = {
    console, currentTurn: 1, log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {},
    tacticalMoraleIsSuppressed: s => s.currentMorale < 30,
    tacticalDotMeleeImmune: () => false, tacticalSquadsDistance: () => 0,
    getFactionWeapons: () => [], rollD6: () => 6,
    applyDamagePointsToEnemy: (target, damage) => { target.fighters[0].hp = Math.max(0, target.fighters[0].hp - damage); },
    tacticalChangeMorale: () => {}, tacticalClearMeleeEngagement: () => {}, spawnTacticalCombatFx: () => {}
  };
  const a = { name: 'A', currentMorale: 100, fighters: [{ hp: 3, maxHp: 3 }] };
  const b = { name: 'B', currentMorale: 20, fighters: [{ hp: 3, maxHp: 3 }] };
  ctx.appData = { squads: [a], map: { enemySquads: [b], meleePairRounds: {} } };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(rulesSource, 'tacticalMeleeRollDamage', { fallback: false }), ctx);
  vm.runInContext(sliceFunction(rulesSource, 'tacticalResolveMeleePair', { fallback: false }), ctx);
  assert.equal(ctx.tacticalResolveMeleePair(a, b), true);
  assert.equal(a.fighters[0].hp, 3, 'low-morale defender cannot counterattack');
  assert.equal(b.fighters[0].hp, 0);
});

test('automatic melee resolution uses the phase side as initiator', () => {
  const ctx = {
    console, currentTurn: 1, log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {},
    tacticalMoraleIsSuppressed: squad => squad.currentMorale < 30,
    tacticalDotMeleeImmune: () => false, tacticalSquadsDistance: () => 0,
    getFactionWeapons: () => [], rollD6: () => 6,
    applyDamagePointsToEnemy: (target, damage) => {
      target.fighters[0].hp = Math.max(0, target.fighters[0].hp - damage);
    },
    tacticalChangeMorale: () => {}, tacticalClearMeleeEngagement: () => {}, spawnTacticalCombatFx: () => {},
    tacticalSquadIsAlive: () => true,
    getBattleSquadHex: () => ({ key: '0,0', col: 0, row: 0 })
  };
  const player = { name: 'Player', currentMorale: 100, fighters: [{ hp: 3, maxHp: 3 }] };
  const enemy = { name: 'Enemy', currentMorale: 100, fighters: [{ hp: 3, maxHp: 3 }] };
  ctx.appData = { squads: [player], map: {
    enemySquads: [enemy], meleePairRounds: {},
    grid: { '0,0': { squadIds: [0], enemySquadIds: [0] } }
  } };
  vm.createContext(ctx);
  for (const [source, name] of [
    [HTML, 'tacticalSquadHexPosition'],
    [HTML, 'tacticalSquadsInSameHex'],
    [rulesSource, 'tacticalMeleeRollDamage'],
    [rulesSource, 'tacticalResolveMeleePair'],
    [HTML, 'resolveTacticalMeleesForTurn']
  ]) vm.runInContext(sliceFunction(source, name, { fallback: false }), ctx);

  const reset = (playerMorale, enemyMorale) => {
    player.currentMorale = playerMorale;
    enemy.currentMorale = enemyMorale;
    player.fighters[0].hp = 3;
    enemy.fighters[0].hp = 3;
    player.meleeResolvedTurn = 0;
    enemy.meleeResolvedTurn = 0;
    ctx.appData.map.meleePairRounds = {};
  };

  reset(20, 100);
  ctx.resolveTacticalMeleesForTurn('enemy');
  assert.equal(player.fighters[0].hp, 0, 'high-morale enemy can attack a low-morale player');
  assert.equal(enemy.fighters[0].hp, 3, 'low-morale defender cannot counterattack');

  reset(100, 20);
  ctx.resolveTacticalMeleesForTurn('enemy');
  assert.equal(player.fighters[0].hp, 3, 'low-morale enemy cannot initiate through the player');
  assert.equal(enemy.fighters[0].hp, 3);

  reset(100, 20);
  ctx.resolveTacticalMeleesForTurn('player');
  assert.equal(enemy.fighters[0].hp, 0, 'player initiation remains allowed against a low-morale defender');
  assert.equal(player.fighters[0].hp, 3);
});

test('movement guard also covers autonomous movement entry point', () => {
  const ctx = {
    console, __tacticalMovement: null,
    appData: { squads: [{ name: 'A' }], map: { grid: { '0,0': {}, '1,0': {} } } },
    releaseStaleTacticalMovementLock: () => {}, tacticalSquadIsSuppressed: () => true, log: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalMoveAlongPath', { fallback: false }), ctx);
  assert.equal(ctx.tacticalMoveAlongPath(0, ['1,0'], '1,0'), false);
  assert.equal(ctx.__tacticalMovement, null);
});

test('AI movement entry point also rejects suppressed squads', () => {
  const enemy = { name: 'E', fighters: [{ hp: 3 }], hexPos: [0, 0], currentMorale: 20 };
  const ctx = {
    console, currentTurn: 1,
    appData: { squads: [], map: { grid: {
      '0,0': { enemySquadIds: [0] }, '1,0': { enemySquadIds: [] }
    }, enemySquads: [enemy] } },
    getBattleSquadHex: (grid, index, isEnemy) => {
      const squad = (isEnemy ? ctx.appData.map.enemySquads : ctx.appData.squads)[index];
      return squad && { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] };
    },
    getHexNeighbors: key => key === '0,0' ? ['1,0'] : [],
    getMovementCost: () => 1, getTacticalSideAP: () => 6, spendTacticalSideAP: () => true,
    tacticalSquadIsSuppressed: squad => squad.currentMorale < 30,
    tacticalIsEngineer: () => false, tacticalIsHeadquartersSquad: () => false, tacticalIsDotSquad: () => false,
    tacticalAdrenalineAvailable: () => false, tacticalMarkSquadMoved: () => {},
    tacticalResolveArmoredWeaponContact: () => {}, tacticalResolveTrenchOverrun: () => {},
    tacticalUpdateVehicleFacingOnMove: () => {}, tacticalBreakCamouflage: () => {},
    tacticalMovementContactChecks: () => {}, tacticalMaybeTriggerFireField: () => null,
    tacticalCheckMaraudingOnEntry: () => false, tacticalMarkTacticalHexOccupied: () => {},
    tacticalAutoEngageMelee: () => null, tacticalIsMeleeEngaged: () => false,
    log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {}
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const file of ['js/tactical_engine.js', 'js/tactical_ai.js']) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), ctx, { filename: file });
  }
  assert.equal(ctx.tacticalEnemyAI.moveSquad(enemy, 0, { path: ['1,0'] }), false);
  assert.equal(enemy.hexPos.join(','), '0,0');
  enemy.currentMorale = 100;
  assert.equal(ctx.tacticalEnemyAI.moveSquad(enemy, 0, { path: ['1,0'] }), true);
  assert.equal(enemy.hexPos.join(','), '1,0');
});

test('standalone online clock advances through 23:00, midnight and 05:00', () => {
  const sandbox = createSandbox(freshAppData());
  sandbox.run(sliceFunction(HTML, 'advanceTacticalClock'));
  sandbox.run(sliceFunction(HTML, 'snapCampaignTimeToGrid'));
  sandbox.run(sliceFunction(HTML, 'isNightTime', { fallback: false }));
  const cases = [
    { start: 1378, expected: 1380, night: true },  // 22:58 -> 23:00
    { start: 1438, expected: 0, night: true },     // 23:58 -> 00:00
    { start: 298, expected: 300, night: false }    // 04:58 -> 05:00
  ];
  cases.forEach(({ start, expected, night }) => {
    sandbox.run(`appData.campaign = { standaloneOnline: true, currentTime: ${start}, opTurnStartTime: ${start}, currentTurn: 7, tacticalClockMin: 0 }; appData.currentTime = ${start}; snapCampaignTimeToGrid(); advanceTacticalClock(2, true);`);
    assert.equal(sandbox.evalCtx('appData.currentTime'), expected);
    assert.equal(sandbox.evalCtx('appData.campaign.currentTime'), expected);
    assert.equal(sandbox.evalCtx('appData.campaign.opTurnStartTime'), expected);
    assert.equal(sandbox.evalCtx('appData.campaign.tacticalClockMin'), 0);
    assert.equal(sandbox.evalCtx('appData.campaign.currentTurn'), 7, 'tactical phase must not become an operational turn');
    assert.equal(sandbox.evalCtx('isNightTime()'), night);
  });
});

test('campaign tactical clock remains on the operational ten-minute grid', () => {
  const sandbox = createSandbox(freshAppData());
  sandbox.run(sliceFunction(HTML, 'advanceTacticalClock'));
  sandbox.run('appData.campaign = { standaloneOnline: false, currentTime: 1370, opTurnStartTime: 1370, currentTurn: 4, tacticalClockMin: 0, opUnits: [], enemyOpUnits: [] }; appData.currentTime = 1370;');
  sandbox.run('for (let i = 0; i < 5; i++) advanceTacticalClock(2, true);');
  assert.equal(sandbox.evalCtx('appData.currentTime'), 1370);
  assert.equal(sandbox.evalCtx('appData.campaign.currentTime'), 1370);
  assert.equal(sandbox.evalCtx('appData.campaign.tacticalClockMin'), 10);
  assert.equal(sandbox.evalCtx('appData.campaign.currentTurn'), 4);
});

test('online standalone anarchist squads act on their local player phase', () => {
  const runSource = fs.readFileSync(path.join(ROOT, 'js', 'tactical_run.js'), 'utf8');
  const squad = { name: 'Анархисты', effects: { anarchists: true }, fighters: [{ hp: 2 }] };
  const ctx = {
    console, appData: { campaign: { online: true, standaloneOnline: true }, squads: [squad] },
    tacticalSquadIsAnarchist: s => !!s.effects?.anarchists,
    anarchistPlatoonTookCommissar: () => false,
    getAP: () => 4,
    runAnarchistSquadTurn: (s, i) => { ctx.runs.push([s.name, i]); },
    log: () => {}, runs: []
  };
  ctx.onlineStandaloneSession = () => !!ctx.appData.campaign.standaloneOnline;
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(runSource, 'resolveAnarchistsAtTurnStart', { fallback: false }), ctx);
  ctx.resolveAnarchistsAtTurnStart();
  assert.deepEqual(ctx.runs, [['Анархисты', 0]], 'the local autonomous squad gets its online standalone phase');
  ctx.runs.length = 0;
  ctx.appData.campaign.standaloneOnline = false;
  ctx.resolveAnarchistsAtTurnStart();
  assert.deepEqual(ctx.runs, [], 'regular online campaign retains its existing no-autonomy policy');
});

console.log(`online visual/medic/melee/clock regressions: ${passed} passed`);
