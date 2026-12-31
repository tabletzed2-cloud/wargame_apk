'use strict';
// ⚡ v13.314 (онлайн п.4): реванш одной кнопкой + наблюдатель.
//   • первый игрок ставит players.<role>.rematch, второй сбрасывает комнату
//     в 'lobby' (result/state/draft очищены, фракции сохранены);
//   • наблюдатель открывает бой read-only копией записи хоста, боевые
//     действия карты для него запрещены (только view/marker).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');

let n = 0;
const failed = [];
function test(name, fn) {
  return Promise.resolve().then(fn).then(
    () => { n++; console.log('✓', name); },
    e => { failed.push(name + ': ' + e.message); console.log('✗', name, e.message); });
}

function clone(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }
function setPath(obj, dotted, value) {
  const parts = dotted.split('.');
  let cur = obj;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {};
    cur = cur[parts[i]];
  }
  cur[parts[parts.length - 1]] = value;
}

function makeDb(store) {
  return {
    runTransaction: async (fn) => {
      const tx = {
        get: async () => ({ exists: true, data: () => clone(store.room) }),
        update: (ref, patch) => { Object.keys(patch).forEach(k => setPath(store.room, k, clone(patch[k]))); }
      };
      return fn(tx);
    }
  };
}

function sandbox(room, role) {
  const store = { room: clone(room) };
  const ctx = {
    appData: { campaign: { standaloneOnline: true, online: { code: room.code, role, playerId: 'me1' } }, onlineStandalone: { code: room.code } },
    ONLINE: { db: makeDb(store), docRef: {}, role, playerId: 'me1', code: room.code, match: clone(room) },
    document: {
      getElementById: () => null,
      body: { classList: { _set: new Set(), add(c) { this._set.add(c); }, remove(c) { this._set.delete(c); } } }
    },
    log: () => {}, alert: () => {}, confirm: () => true,
    deepCloneGameData: clone,
    onlineBattleKey: k => k,
    showOnlyAppScreen: () => {}, openTab: () => {}, renderSquadSelector: () => {},
    updateUI: () => {}, redrawMap: () => {},
    escapeCardHtml: v => String(v == null ? '' : v)
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js/online_standalone.js'), 'utf8'), ctx);
  ctx.__store = store;
  return ctx;
}

function finishedRoom() {
  return {
    code: 'ABCD', gameMode: 'battle', status: 'finished',
    result: { winnerRole: 'p1', reason: 'surrender' },
    state: { p1: { battles: { '0,0': { id: 'b1' } } }, p2: { battles: {} } },
    draftStage: 'units',
    battleSetup: { revision: 3, attackerRole: 'p2', entryDir: 'E', startTime: 840, terrainJson: '{}', terrainRevision: 2 },
    players: {
      p1: { id: 'me1', faction: 'BeVe', ready: true, rematch: false },
      p2: { id: 'opp1', faction: 'A.I.R.F.', ready: true, rematch: false }
    }
  };
}

(async () => {
  await test('rematch: first acceptance only sets the flag', async () => {
    const ctx = sandbox(finishedRoom(), 'p1');
    const ok = await ctx.onlineStandaloneRematch();
    assert.strictEqual(ok, true, 'rematch call succeeds');
    assert.strictEqual(ctx.__store.room.status, 'finished', 'room still finished after first acceptance');
    assert.strictEqual(ctx.__store.room.players.p1.rematch, true, 'p1 flag set');
    assert.strictEqual(ctx.__store.room.players.p2.rematch, false, 'p2 flag untouched');
  });

  await test('rematch: second acceptance resets room to lobby, keeps factions', async () => {
    const room = finishedRoom();
    room.players.p2.rematch = true;
    const ctx = sandbox(room, 'p1');
    const ok = await ctx.onlineStandaloneRematch();
    assert.strictEqual(ok, true, 'rematch call succeeds');
    const after = ctx.__store.room;
    assert.strictEqual(after.status, 'lobby', 'room back to lobby');
    assert.strictEqual(after.result, null, 'result cleared');
    assert.strictEqual(after.state, null, 'battle state cleared');
    assert.strictEqual(after.players.p1.faction, 'BeVe', 'p1 faction kept');
    assert.strictEqual(after.players.p2.faction, 'A.I.R.F.', 'p2 faction kept');
    assert.strictEqual(after.players.p1.rematch, false, 'flags reset');
    assert.strictEqual(after.battleSetup.terrainJson, null, 'terrain cleared for re-pick');
    assert.strictEqual(after.battleSetup.attackerRole, 'p2', 'host side choice kept');
  });

  await test('rematch: spectator cannot request (no player seat)', async () => {
    const ctx = sandbox(finishedRoom(), 'spectator');
    const ok = await ctx.onlineStandaloneRematch();
    assert.strictEqual(ok, false, 'spectator rematch is refused');
  });

  await test('spectator: opens battle read-only from host entry; actions blocked', async () => {
    const entry = {
      id: 'battle-1', currentTurn: 2,
      squads: [{ name: 'Хост-взвод' }],
      enemySquads: [{ name: 'Гость-взвод' }],
      map: { grid: { '0,0': { type: 'grass', squadIds: [] } }, enemySquads: [], centers: [], mode: 'view' },
      placement: { phase: 'done' }
    };
    const room = {
      code: 'WXYZ', gameMode: 'battle', status: 'playing',
      battleSetup: { terrainJson: null },
      state: { p1: { battles: { '0,0': entry } }, p2: { battles: {} } },
      players: { p1: { id: 'h1' }, p2: { id: 'g1' } }
    };
    const ctx = sandbox(room, 'spectator');
    ctx.appData.campaign = { standaloneOnline: true, online: { code: 'WXYZ', role: 'spectator' }, activeBattles: [] };
    const ok = ctx.onlineSpectatorOpenBattle();
    assert.strictEqual(ok, true, 'spectator battle opens');
    assert.strictEqual(ctx.appData.currentBattleId, 'battle-1', 'spectator battle id bound');
    assert.ok(ctx.document.body.classList._set.has('online-spectator-mode'), 'spectator body class set (CSS hides battle buttons)');
    assert.strictEqual(ctx.onlineStandaloneMapActionAllowed('move'), false, 'move blocked for spectator');
    assert.strictEqual(ctx.onlineStandaloneMapActionAllowed('fire'), false, 'fire blocked for spectator');
    assert.strictEqual(ctx.onlineStandaloneMapActionAllowed('view'), true, 'view allowed');
    assert.strictEqual(ctx.onlineStandaloneMapActionAllowed('marker'), true, 'marker allowed');
  });

  await test('spectator: no synced battle yet → refuses with false', async () => {
    const room = { code: 'WXYZ', gameMode: 'battle', status: 'placing', battleSetup: {}, state: {}, players: { p1: { id: 'h1' }, p2: null } };
    const ctx = sandbox(room, 'spectator');
    assert.strictEqual(ctx.onlineSpectatorOpenBattle(), false, 'empty sync refuses to open');
  });

  console.log(`\n${n} passed, ${failed.length} failed`);
  if (failed.length) { console.error('FAILURES:\n' + failed.join('\n')); process.exit(1); }
  console.log('PASS regression_v13314_online_rematch_spectator');
})();
