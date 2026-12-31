'use strict';
// ⚡ v13.317 (онлайн п.3): ПОЛНЫЙ СНИМОК БОЯ между устройствами.
//   • onlineStandalonePushSaveSnap пишет state.<role>.saveSnap (свои отряды,
//     враги, сетка без squadIds, фаза/ход) с троттлингом;
//   • onlineStandaloneCreateBattle восстанавливает бой из saveSnap той же
//     комнаты (позиции, повреждения, фаза размещения, ход, перестройка squadIds);
//   • наблюдатель предпочитает полный снимок лёгкой записи боя.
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
const clone = o => o === undefined ? undefined : JSON.parse(JSON.stringify(o));

function sandbox(room, role) {
  const patches = [];
  const ctx = {
    appData: {
      campaign: { standaloneOnline: true, online: { code: room.code, role, playerId: 'me' }, opUnits: [], enemyOpUnits: [], activeBattles: [], currentTurn: 1 },
      map: {}, squads: [], currentBattleId: null, currentTime: 0, onlineStandalone: {}
    },
    ONLINE: { match: clone(room), role, code: room.code, playerId: 'me', docRef: { update: p => { patches.push(p); return Promise.resolve(); } } },
    currentTurn: 1, TACTICAL_MAP_SIZE: 20, inStandaloneBattle: false,
    deepCloneGameData: clone,
    onlineBattleKey: k => k,
    initBattlePlacement: () => {},
    getScopedCardRecordsForUnit: () => [],
    resetAP: () => {},
    ensureBattleHQFlareSupply: () => {},
    saveData: () => {}, onlinePushBattles: () => {},
    tacticalEnemyIsNeutralized: () => false,
    getTacticalBattleRecord: () => (ctx.appData.campaign.activeBattles || [])[0] || null,
    log: () => {}, alert: () => {}, confirm: () => true,
    showOnlyAppScreen: () => {}, openTab: () => {}, renderSquadSelector: () => {},
    updateUI: () => {}, redrawMap: () => {}, renderPlacementPanel: () => {},
    document: {
      getElementById: () => null,
      body: { classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); } } }
    },
    patches
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/online_standalone.js'), 'utf8'), ctx);
  // Draft validation/placement are covered by other suites; here we test snap
  // seeding/push mechanics on top of the real CreateBattle flow.
  ctx.onlineStandaloneValidateDraft = draft => draft;
  ctx.onlineStandaloneBattleIdMismatch = () => false;
  return ctx;
}

function battleRoom(withSnap) {
  const terrain = { grid: { '0,0': { type: 'grass', squadIds: [] }, '1,0': { type: 'grass', squadIds: [] } }, enemySquads: [], centers: [], baseHexSize: 30, zoomLevel: 1, mode: 'view' };
  const room = {
    code: 'ABCD', gameMode: 'battle', status: 'playing', battleId: 'b1',
    battleSetup: { startTime: 840, terrainJson: JSON.stringify(terrain), attackerRole: 'p1', entryDir: 'W' },
    players: {
      p1: { id: 'me', faction: 'BeVe', battleDraft: JSON.stringify({ units: [{ name: 'U1', squads: [{ name: 'S1' }] }] }) },
      p2: { id: 'opp', faction: 'A.I.R.F.', battleDraft: JSON.stringify({ units: [{ name: 'E1', squads: [{ name: 'ES1' }] }] }) }
    },
    state: {}
  };
  if (withSnap) {
    room.state.p1 = {
      saveSnap: {
        v: 1, battleId: 'b1', turn: 5, tacticalPhasesCompleted: 8, phaseRevision: 3,
        placement: { phase: 'done', playerReady: true, enemyReady: true },
        squads: [{ name: 'SNAP-SQUAD', hexPos: [1, 0], fighters: [{ hp: 1 }] }],
        enemySquads: [{ name: 'SNAP-FOE', hexPos: [0, 0], fighters: [{ hp: 2 }] }],
        grid: { '0,0': { type: 'forest', squadIds: [] }, '1,0': { type: 'grass', squadIds: [] } }
      }
    };
  }
  return room;
}

test('CreateBattle seeds squads/turn/placement/grid from saveSnap', () => {
  const ctx = sandbox(battleRoom(true), 'p1');
  ctx.onlineStandaloneCreateBattle();
  assert.strictEqual(ctx.appData.currentBattleId, 'b1', 'battle created');
  assert.strictEqual(ctx.appData.squads[0].name, 'SNAP-SQUAD', 'own squad restored from snap, not draft');
  assert.strictEqual(ctx.appData.map.enemySquads[0].name, 'SNAP-FOE', 'enemy squads restored from snap');
  assert.strictEqual(ctx.currentTurn, 5, 'turn restored from snap');
  const battle = ctx.appData.campaign.activeBattles[0];
  assert.strictEqual(battle.placement.phase, 'done', 'placement phase restored');
  assert.strictEqual(battle.tacticalPhasesCompleted, 8, 'phase counter restored');
  assert.strictEqual(ctx.appData.map.grid['0,0'].type, 'forest', 'grid restored from snap');
  assert.ok((ctx.appData.map.grid['1,0'].squadIds || []).includes(0), 'own squadIds rebuilt by hexPos');
});

test('without saveSnap, battle starts from drafts at turn 1', () => {
  const ctx = sandbox(battleRoom(false), 'p1');
  ctx.onlineStandaloneCreateBattle();
  assert.strictEqual(ctx.appData.squads[0].name, 'S1', 'draft squad used');
  assert.strictEqual(ctx.currentTurn, 1, 'fresh battle turn');
});

test('PushSaveSnap writes full snapshot under state.<role>.saveSnap, throttled', () => {
  const ctx = sandbox(battleRoom(true), 'p1');
  ctx.onlineStandaloneCreateBattle();
  ctx.patches.length = 0;
  const ok = ctx.onlineStandalonePushSaveSnap(true);
  assert.strictEqual(ok, true, 'force push succeeds');
  const patch = ctx.patches[ctx.patches.length - 1];
  const snap = patch['state.p1.saveSnap'];
  assert.ok(snap, 'patch contains saveSnap');
  assert.strictEqual(snap.battleId, 'b1', 'snap battle id');
  assert.strictEqual(snap.squads[0].name, 'SNAP-SQUAD', 'snap carries live squads');
  assert.strictEqual(snap.grid['1,0'].squadIds.length, 0, 'grid squadIds stripped in snap (realm-safe check)');
  const again = ctx.onlineStandalonePushSaveSnap(false);
  assert.strictEqual(again, false, 'second non-force push throttled');
});

test('spectator opens battle from full snap instead of light entry', () => {
  const room = battleRoom(true);
  room.state.p1.battles = { '0,0': { id: 'b1', squads: [{ name: 'LIGHT' }] } };
  room.players.p1.id = 'host';
  const ctx = sandbox(room, 'spectator');
  ctx.appData.campaign = { standaloneOnline: true, online: { code: 'ABCD', role: 'spectator' }, activeBattles: [] };
  const ok = ctx.onlineSpectatorOpenBattle();
  assert.strictEqual(ok, true, 'spectator battle opens');
  assert.strictEqual(ctx.appData.squads[0].name, 'SNAP-SQUAD', 'spectator sees full-snap squads');
  assert.strictEqual(ctx.appData.map.grid['0,0'].type, 'forest', 'spectator grid comes from snap');
});

console.log(`\n${n} passed, ${failed.length} failed`);
if (failed.length) { console.error('FAILURES:\n' + failed.join('\n')); process.exit(1); }
console.log('PASS regression_v13317_savesnap');
