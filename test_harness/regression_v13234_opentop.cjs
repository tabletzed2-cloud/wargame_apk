'use strict';
// v13.234: открытая рубка — сильный удар на 8+ (бутылка КС и бутылкомёт 2d3,
// ампуломёт 2d4, связка гранат 3d4); ИИ бьёт машины с открытой рубкой первыми,
// огнемёт ИИ может бить по рубке; прогоны ИИ против ИИ с Llanero и Brugge.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const ACTIONS = read('js/map_actions.js');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');
const DUEL = read('tools/ai_duel.cjs');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const people = n => Array.from({length: n}, (_, i) => ({name: 'Боец ' + i, hp: 3, maxHp: 3}));
function ctxWith(d10) {
  const ctx = {console, logs: [], appData: {squads: [], map: {enemySquads: []}}, log(m) { ctx.logs.push(String(m)); },
    rollD10: () => d10,
    vehicleFamilyFor: s => /Llanero|БТР/.test(s.name) ? {id: 'llanero'} : /Brugge|САУ/.test(s.name) ? {id: 'brugge'} : null,
    tacticalBtrPassengerIndices: c => c && c.embarkedSquadIndex != null ? [Number(c.embarkedSquadIndex)] : []};
  vm.createContext(ctx);
  vm.runInContext(ARMOR, ctx);
  return ctx;
}

ok('сильный удар на 8+: бутылки 2d3, ампуломёт 2d4, связка 3d4; ниже 8 — один кубик', () => {
  const ctx = ctxWith(1);
  const run = s => vm.runInContext(s, ctx);
  const dice = (src, roll) => run(`armorOpenTopCabinDice(ARMOR_OPEN_TOP_CABIN_HITS.${src}, ${roll})`);
  assert.equal(dice('molotov', 7), 1); assert.equal(dice('molotov', 8), 2); assert.equal(dice('molotov', 10), 2);
  assert.equal(dice('molotovCrew', 7), 1); assert.equal(dice('molotovCrew', 8), 2);
  assert.equal(dice('ampulomet', 7), 1); assert.equal(dice('ampulomet', 9), 2);
  assert.equal(dice('satchel', 6), 1); assert.equal(dice('satchel', 7), 1); assert.equal(dice('satchel', 8), 3);
  assert.equal(dice('flamethrower', 9), 0, 'у огнемёта своя модель');
  assert.equal(run("armorOpenTopCabinDamageText(ARMOR_OPEN_TOP_CABIN_HITS.satchel, 8)"), '3d4');
  assert.equal(run("armorOpenTopCabinDamageText(ARMOR_OPEN_TOP_CABIN_HITS.ampulomet, 8)"), '2d4');
  assert.equal(run("armorOpenTopCabinDamageText(ARMOR_OPEN_TOP_CABIN_HITS.molotov, 7)"), 'd3');
});

ok('урон сильного удара в границах кубиков и делится между экипажем и десантом', () => {
  for (const [src, roll, min, max] of [['molotov', 8, 2, 6], ['ampulomet', 8, 2, 8], ['satchel', 8, 3, 12], ['satchel', 6, 1, 4], ['molotov', 7, 1, 3]]) {
    let lo = 99, hi = 0;
    for (let i = 0; i < 60; i++) {
      const ctx = ctxWith(roll);
      const btr = {name: 'БТР Llanero №1', armor: {front: 25}, fighters: people(1), embarkedSquadIndex: 1};
      const desant = {name: 'Пехотное отделение', hidden: true, fighters: people(10)};
      ctx.appData.squads = [btr, desant]; ctx.btr = btr;
      const r = vm.runInContext(`armorOpenTopCabinStrike(btr, '${src}', 1)`, ctx);
      lo = Math.min(lo, r.damage); hi = Math.max(hi, r.damage);
      assert.equal(r.heavy, roll >= 8 ? 1 : 0);
      if (roll >= 8) assert.match(ctx.logs[0], /сильный удар/);
    }
    assert.ok(lo >= min && hi <= max, `${src} ${roll}: ${lo}..${hi} вне ${min}..${max}`);
    assert.ok(hi > (roll >= 8 ? min : 0), `${src} ${roll}: урон не случайный (${lo}..${hi})`);
  }
});

ok('ИИ: открытая рубка — приоритет для бутылок/бутылкомёта/ампуломёта/связки/огнемёта', () => {
  assert.match(TAI, /function openTopTargetBonus\(target, actionId\) \{/);
  assert.match(TAI, /\['molotovThrow', 'molotovCrew', 'ampulomet', 'satchel', 'flamethrower'\]\.includes\(actionId\)/);
  assert.match(TAI, /return \(actionId === 'flamethrower' \? 4 : 2\) \+ Math\.min\(3, inside\) \* 0\.5;/);
  assert.match(TAI, /return 5 \+ sapperBonus \+ specialBonus \+ motionBonus \+ openTopBonus \+/);
  // огнемёт ИИ допускает машину с открытой рубкой
  assert.match(ACTIONS, /const flameOpenTop = def\.id === 'flamethrower' && isVeh && typeof armorIsOpenTop === 'function' && armorIsOpenTop\(enemy\);/);
  assert.match(ACTIONS, /if \(def\.targets === 'infantry' && isVeh && !flameOpenTop\)/);
  // брошенная бутылка подписывается своим действием
  assert.match(ACTIONS, /mapActionDefById\(kind === 'molotovCrew' && data\.source === 'molotov' \? 'molotovThrow' : kind\)/);
});

ok('прогоны ИИ против ИИ: сценарии с Llanero и Brugge и счётчики открытой рубки', () => {
  assert.match(DUEL, /id: 'btr-vs-molotov'/);
  assert.match(DUEL, /id: 'sau-vs-molotov'/);
  assert.match(DUEL, /openTopChecks: 0, openTopStrikes: 0, openTopHeavy: 0, openTopDamage: 0, closedCrewSafe: 0/);
  assert.match(DUEL, /if \(sc\.defender\.molotov\)/);
});

ok('справка по бронетехнике и предпросмотр атаки по открытой рубке', () => {
  const ctx = ctxWith(1);
  ctx.armorGunCrewInstance = () => null;
  const btr = {name: 'БТР Llanero №1', armor: {front: 25}, fighters: people(2), embarkedSquadIndex: 1};
  const tank = {name: 'Легкий танк CL/39 №1', armor: {front: 30}, fighters: people(3)};
  ctx.appData.squads = [btr, {name: 'Десант', hidden: true, fighters: people(6)}]; ctx.btr = btr; ctx.tank = tank;
  const rows = vm.runInContext('armorRulesHelpRows(btr)', ctx);
  const text = JSON.stringify(rows);
  assert.match(text, /ход ×1,5 ОД, вражеские орудия −3/);
  assert.match(text, /1–2 — \+2, 3–5 — \+1, 6–8 — 0, 9–11 — −1, 12\+ — −2/);
  assert.match(text, /очередь 1d10/);
  assert.match(text, /связка гранат 6\+ — d4, на 8\+ — 3d4/);
  assert.match(text, /бутылка КС 7\+ — d3, на 8\+ — 2d3/);
  assert.match(text, /ампуломёт 7\+ — d4, на 8\+ — 2d4/);
  assert.match(text, /у этой машины рубка открыта/);
  assert.match(vm.runInContext('armorRulesHelpHtml(btr)', ctx), /<details class="armor-rules-help"/);
  assert.match(vm.runInContext("armorOpenTopPreviewText(btr, 'satchel')", ctx), /6\+ — урон d4 людям внутри, на 8\+ — 3d4 \(в рубке 8 чел\.\)/);
  assert.match(vm.runInContext("armorOpenTopPreviewText(btr, 'molotovThrow')", ctx), /на 8\+ — 2d3/);
  assert.equal(vm.runInContext("armorOpenTopPreviewText(tank, 'ampulomet')", ctx), 'Закрытая машина: экипаж от этого оружия не страдает.');
  assert.match(read('index.html'), /if \(typeof armorRulesHelpHtml === 'function'\) html \+= armorRulesHelpHtml\(squad\);/);
  assert.match(read('js/action_preview.js'), /const cabinText = armorOpenTopPreviewText\(target, type\);/);
});

console.log(`${passed}/5 v13.234 checks passed`);
