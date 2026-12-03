'use strict';
// v13.225: метки состояния над отрядами и чистка интерфейса игрока.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, HTML} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const statusJs = read('js/squad_status.js');
const mapActions = read('js/map_actions.js');
const playerUi = read('js/player_ui.js');
const playerCss = read('css/player_ui.css');
const sw = read('service-worker.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }

function load(extra) {
  const ctx = vm.createContext({console, PLATOON_AMMO_LOW_RATIO: 0.2, ...extra});
  ctx.window = ctx;
  vm.runInContext(statusJs, ctx, {filename: 'squad_status.js'});
  return ctx;
}
const alive = n => Array.from({length: n}, (_, i) => ({name: 'f' + i, hp: 3}));
const ids = list => JSON.parse(JSON.stringify(list.map(item => item.id)));

ok('icons exist and are registered/precached', () => {
  for (const id of ['ammo_low', 'ammo_out', 'immobilized', 'withdrawing', 'routing', 'suppressed', 'hidden', 'detected', 'surrendered']) {
    assert.ok(fs.existsSync(path.join(ROOT, 'images/status', id + '.png')), id + '.png exists');
    assert.ok(sw.includes(`'./images/status/${id}.png'`), id + ' precached');
  }
  for (const id of ['ammo_low', 'ammo_out', 'immobilized', 'withdrawing'])
    assert.ok(new RegExp(id + ": 'images/status/" + id + "\\.png'").test(HTML), 'TACTICAL_STATUS_ICONS knows ' + id);
  assert.ok(HTML.includes('<script src="js/squad_status.js"></script>'));
  assert.ok(sw.includes("'./js/squad_status.js'"));
});

ok('own infantry: ammo thresholds, suppression, detection', () => {
  const ctx = load();
  const full = {fighters: alive(9), ammoSmall: 135, ammoSmallFull: 135, detected: true};
  assert.deepEqual(ids(ctx.tacticalSquadStatusList(full, 'player')), ['detected']);
  assert.deepEqual(ids(ctx.tacticalSquadStatusList({...full, ammoSmall: 27, detected: false}, 'player')), ['hidden', 'ammo_low'], '20% = low');
  assert.deepEqual(ids(ctx.tacticalSquadStatusList({...full, ammoSmall: 28}, 'player')), ['detected'], 'just above 20% is fine');
  const out = ctx.tacticalSquadStatusList({...full, ammoSmall: 0, suppressed: true}, 'player');
  assert.deepEqual(ids(out), ['detected', 'ammo_out', 'suppressed']);
  assert.match(out[1].detail, /патроны: 0\/135/);
});

ok('ordnance crews track shells; secondary empty channel is only "low"', () => {
  const ctx = load({mapActionHasCrewType: (s, types) => types.includes('mortar') && s.crew === 'mortar'});
  const mortar = {crew: 'mortar', fighters: alive(3), ammoSmall: 30, ammoSmallFull: 30, ammoOrdnance: 0, ammoOrdnanceFull: 12, detected: true};
  assert.equal(ctx.tacticalSquadAmmoState(mortar).state, 'out');
  assert.equal(ctx.tacticalSquadAmmoState({...mortar, ammoOrdnance: 12, ammoSmall: 0}).state, 'low');
  assert.equal(ctx.tacticalSquadAmmoState({...mortar, ammoOrdnance: 12}).state, 'ok');
});

ok('untracked ammo and destroyed squads have no ammo/any markers', () => {
  const ctx = load();
  assert.equal(ctx.tacticalSquadAmmoState({fighters: alive(2)}), null);
  assert.deepEqual(ids(ctx.tacticalSquadStatusList({fighters: [{hp: 0}], ammoSmall: 0, ammoSmallFull: 10}, 'player')), []);
  assert.deepEqual(ids(ctx.tacticalSquadStatusList({isDestroyed: true, fighters: alive(1)}, 'player')), []);
});

ok('rout vs ordered withdrawal vs surrender', () => {
  const ctx = load();
  const base = {fighters: alive(5), detected: true};
  assert.ok(ids(ctx.tacticalSquadStatusList({...base, isRouting: true}, 'player')).includes('routing'));
  const ordered = ids(ctx.tacticalSquadStatusList({...base, isRouting: true, retreatReason: 'command'}, 'player'));
  assert.ok(ordered.includes('withdrawing') && !ordered.includes('routing'));
  assert.deepEqual(ids(ctx.tacticalSquadStatusList({...base, isSurrendered: true, isRouting: true}, 'player')), ['detected', 'surrendered']);
});

ok('immobilized only for vehicles (flag, destroyed suspension, stuck)', () => {
  const ctx = load();
  const tank = {armor: {front: 3}, fighters: alive(4), detected: true};
  assert.ok(ctx.tacticalSquadIsImmobilized({...tank, isImmobilized: true}));
  assert.ok(ctx.tacticalSquadIsImmobilized({...tank, modules: {suspension: {status: 'destroyed'}}}));
  assert.ok(ctx.tacticalSquadIsImmobilized({...tank, stuckTurns: 1}));
  assert.ok(!ctx.tacticalSquadIsImmobilized(tank));
  assert.ok(!ctx.tacticalSquadIsImmobilized({fighters: alive(3), isImmobilized: true}), 'infantry never shows the track');
  assert.ok(!ctx.tacticalSquadIsImmobilized({...tank, isImmobilized: true, name: 'ДОТ №1'}), 'bunkers are static by design');
  assert.ok(ids(ctx.tacticalSquadStatusList({...tank, isImmobilized: true}, 'player')).includes('immobilized'));
});

ok('enemy view: no hidden/ammo info (fog of war), visible states shown', () => {
  const ctx = load();
  const enemy = {fighters: alive(6), ammoSmall: 0, ammoSmallFull: 90, detected: true, isRouting: true, suppressed: true};
  assert.deepEqual(ids(ctx.tacticalSquadStatusList(enemy, 'enemy')), ['routing', 'suppressed']);
  assert.deepEqual(ids(ctx.tacticalSquadStatusList({armor: {front: 1}, fighters: alive(3), isImmobilized: true}, 'enemy')), ['immobilized']);
});

ok('status list is read-only (no *Full writes, no state mutation)', () => {
  const ctx = load({infantryAmmoEligible: () => true});
  const squad = {fighters: alive(4), ammoSmall: 6, detected: true};
  const before = JSON.stringify(squad);
  const list = ctx.tacticalSquadStatusList(squad, 'player');
  assert.equal(JSON.stringify(squad), before);
  assert.deepEqual(ids(list), ['detected', 'ammo_low'], 'capacity falls back to 15 per living fighter');
  const code = statusJs.split('\n').filter(line => !/^\s*\/\//.test(line)).join('\n');
  assert.ok(!/supplySquadCapacity|tacticalAmmoCapacity/.test(code), 'no side-effecting capacity helpers');
});

ok('badges drawn for both sides; chips, legend and contextual controls wired', () => {
  assert.ok(/drawTacticalSquadStatusBadges\(ctx, squad, 'player', drawX, drawY, iconSize, size\)/.test(HTML));
  assert.ok(/drawTacticalSquadStatusBadges\(ctx, enemy, 'enemy', drawX, drawY, iconSize, size\)/.test(HTML));
  assert.ok(mapActions.includes("tacticalSquadStatusChipsHtml(squad, 'player')"));
  assert.ok(mapActions.includes("def.id === 'satchel' && !mapActionArmorTargetNearby(pos, 3)"));
  assert.ok(mapActions.includes('class="map-action-grid"'));
  assert.ok(playerUi.includes('tacticalStatusLegendHtml()') && playerUi.includes("'player-battle-live'"));
  const ctx = load();
  const legend = ctx.tacticalStatusLegendHtml();
  for (const label of ['Мало боеприпасов', 'Нет боеприпасов', 'Обездвижен', 'Бегство', 'Скрыт', 'Подавлен']) assert.ok(legend.includes(label), label);
  assert.ok(!ctx.tacticalSquadStatusChipsHtml({fighters: alive(2), detected: true}, 'player'), 'no chips for a healthy squad');
});

ok('player UI hides table-top/cheat controls unless sandbox is on', () => {
  for (const selector of ['#battleToolsPanel', 'createNewSquad()', 'removeSquadByIndex(', "setMapMode('marker')"])
    assert.ok(playerCss.includes(selector), 'hidden: ' + selector);
  assert.ok(/\.player-ui:not\(\.player-sandbox\) #battleToolsPanel/.test(playerCss));
  assert.ok(!/#btnFinishBattle:disabled/.test(playerCss), 'Finish stays visible in the header');
  assert.ok(HTML.includes('const fighterAmmoRunOffered'));
  assert.ok(!/log\([^\n]*js\/data\.js/.test(HTML), 'no developer file names in the battle log');
  assert.ok(!HTML.includes("textContent = `Режим: ${mode}`;"), 'mode hint is player-facing');
});

console.log(`${passed} checks passed`);
