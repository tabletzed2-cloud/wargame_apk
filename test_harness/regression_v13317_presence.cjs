'use strict';
// ⚡ v13.317 (онлайн п.1): ПРИСУТСТВИЕ (heartbeat lastSeen) + «живость» комнат.
//   • onlineRoomAgeInfo: устаревание — по последней активности игроков
//     (lastSeen), а не по дате создания: старая живая партия не мёртва,
//     брошенное лобби прячется уже через час бездействия;
//   • onlinePlayerPresenceText: «онлайн»/«был(а) N мин назад»;
//   • onlineSpectatorOnlineCount: наблюдатели по lastSeen (без даты = онлайн).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');

const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
function extract(name) {
  const start = html.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'function found: ' + name);
  let depth = 0;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (!depth) return html.slice(start, i + 1); }
  }
  throw new Error('unbalanced: ' + name);
}

const ctx = { console };
vm.createContext(ctx);
vm.runInContext([
  extract('onlineRoomAgeInfo'),
  extract('onlineRoomAgeLabel'),
  extract('onlinePlayerPresenceText'),
  extract('onlineSpectatorOnlineCount')
].join('\n'), ctx);

const NOW = 1800000000000;
const H = 3600000, M = 60000;
let failures = 0;
function check(name, fn) {
  try { fn(); console.log('✓', name); }
  catch (e) { failures++; console.log('✗', name, e.message); }
}

check('old but LIVING lobby (host seen 2 min ago) is not stale', () => {
  const room = { status: 'lobby', createdAt: NOW - 30 * H, players: { p1: { lastSeen: NOW - 2 * M }, p2: null } };
  const info = ctx.onlineRoomAgeInfo(room, NOW);
  assert.strictEqual(info.stale, false, 'live old lobby not stale');
  assert.strictEqual(info.idleMs, 2 * M, 'idle measured from lastSeen');
});

check('dead lobby (no activity for 3 h) IS stale', () => {
  const room = { status: 'lobby', createdAt: NOW - 3 * H, players: { p1: { lastSeen: NOW - 3 * H }, p2: null } };
  assert.strictEqual(ctx.onlineRoomAgeInfo(room, NOW).stale, true, 'silent lobby hidden after 1h');
});

check('playing match idle 13 h is stale; idle 7d+ is veryStale', () => {
  const room = { status: 'playing', createdAt: NOW - 13 * H, players: { p1: { lastSeen: NOW - 13 * H }, p2: {} } };
  assert.strictEqual(ctx.onlineRoomAgeInfo(room, NOW).stale, true, 'playing stale after 12h idle');
  const ancient = { status: 'playing', createdAt: NOW - 8 * 24 * H, players: { p1: { lastSeen: NOW - 8 * 24 * H }, p2: {} } };
  assert.strictEqual(ctx.onlineRoomAgeInfo(room, NOW).veryStale, false, '8d idle playing becomes veryStale only at 7d idle from last activity');
  assert.strictEqual(ctx.onlineRoomAgeInfo(ancient, NOW).veryStale, true, 'dead for a week → veryStale (auto-delete candidate)');
});

check('room without date and without lastSeen: stale, no date', () => {
  const room = { status: 'lobby', players: { p1: {}, p2: null } };
  const info = ctx.onlineRoomAgeInfo(room, NOW);
  assert.strictEqual(info.hasDate, false);
  assert.strictEqual(info.lastActivity, null);
  assert.strictEqual(info.stale, true, 'pre-heartbeat room hidden');
  assert.strictEqual(ctx.onlineRoomAgeLabel(room, NOW), 'создана давно (без даты)');
});

check('falls back to createdAt when lastSeen absent everywhere (old clients)', () => {
  const room = { status: 'lobby', createdAt: NOW - 30 * M, players: { p1: {}, p2: null } };
  const info = ctx.onlineRoomAgeInfo(room, NOW);
  assert.strictEqual(info.lastActivity, NOW - 30 * M, 'createdAt used as activity baseline');
  assert.strictEqual(info.stale, false, 'fresh old-client lobby still visible');
});

check('presence text thresholds', () => {
  assert.strictEqual(ctx.onlinePlayerPresenceText({ lastSeen: NOW - 1000 }, NOW), '🟢 онлайн');
  assert.strictEqual(ctx.onlinePlayerPresenceText({ lastSeen: NOW - 10 * M }, NOW), 'был(а) 10 мин назад');
  assert.ok(ctx.onlinePlayerPresenceText({ lastSeen: NOW - 3 * H }, NOW).includes('был(а) 3'));
  assert.strictEqual(ctx.onlinePlayerPresenceText({}, NOW), 'присутствие неизвестно');
  assert.strictEqual(ctx.onlinePlayerPresenceText(null, NOW), 'присутствие неизвестно');
});

check('spectator count honors lastSeen, legacy spectators count as online', () => {
  const room = { spectators: {
    a: { lastSeen: NOW - 5000 },        // here now
    b: { lastSeen: NOW - 5 * M },       // gone 5 min ago
    c: {}                                // legacy, no lastSeen → counts
  } };
  assert.strictEqual(ctx.onlineSpectatorOnlineCount(room, NOW), 2, 'only present + legacy counted');
});

console.log(failures ? `\n${failures} FAILURES` : '\nPASS regression_v13317_presence');
process.exit(failures ? 1 : 0);
