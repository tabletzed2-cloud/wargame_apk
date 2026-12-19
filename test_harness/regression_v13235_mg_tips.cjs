'use strict';
// v13.235–v13.236: пулемёт машины — 2 урона только у выстрела с меткостью 10 в очереди
// со скорострельностью 10; подсказки (title)
// на панели машины — режим огня, манёвр и дистанция, станции оружия.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {ROOT, SRC} = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const ARMOR = read('js/armor_rules.js');
const ACTIONS = read('js/map_actions.js');
const HTML = read('index.html');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }
const ctx = {console, appData: {squads: [], map: {}}, log() {}};
vm.createContext(ctx);
vm.runInContext(ARMOR, ctx);
const run = s => vm.runInContext(s, ctx);

ok('урон попадания пулемёта машины: 2 только при очереди 10 и меткости 10 (v13.236)', () => {
  for (let burst = 1; burst <= 10; burst++) for (let r = 1; r <= 10; r++) {
    assert.equal(run(`armorVehicleMgHitDamage(${r}, ${burst})`), burst === 10 && r === 10 ? 2 : 1, `очередь ${burst}, меткость ${r}`);
  }
  assert.equal(run('armorVehicleMgHitDamage(10)'), 1, 'без скорострельности — 1 урон');
  assert.equal(run('ARMOR_VEHICLE_MG_HEAVY_BURST'), 10);
  assert.equal(run('ARMOR_VEHICLE_MG_HEAVY_ROLL'), 10);
  assert.equal(run('ARMOR_VEHICLE_MG_HEAVY_DAMAGE'), 2);
});

ok('стрельба: считаются попадания на 10 только у пулемёта машины, урон в итоге — попадания + усиленные', () => {
  assert.match(SRC, /let vehicleMgHeavyHits = 0;/);
  assert.match(SRC, /const heavyMg = vehicleBurst !== null && typeof armorVehicleMgHitDamage === 'function' && armorVehicleMgHitDamage\(roll, vehicleBurst\) > 1;/);
  assert.match(SRC, /vehicleMgHeavyHits = Math\.min\(vehicleMgHeavyHits, totalHits\);/);
  assert.match(SRC, /reportAttackOutcome\('smallArms', \{ hits: totalHits, shots: totalShots, heavyHits: vehicleMgHeavyHits \}\)/);
  assert.match(ACTIONS, /const heavy = Math\.min\(hits, Math\.max\(0, Number\(data\.heavyHits\) \|\| 0\)\);/);
  assert.match(ACTIONS, /applyDamagePointsToEnemy\(enemy, hits \+ heavy, res\);/);
  assert.match(ACTIONS, /data\.heavyHits = 0; \/\/ вслепую/);
});

ok('подсказки панели машины', () => {
  const fire = run('armorFireModeTooltip()');
  assert.match(fire, /С короткой остановки \(3 ОД после движения\) — −1/);
  assert.match(fire, /С ходу — орудие −3, башенный и спаренный пулемёт −2, курсовой и кормовой −3/);
  const motion = run('armorTargetMotionTooltip()');
  assert.match(motion, /стоит — 4\+, движется — 5\+, маневрирует — 5\+ и −3/);
  assert.match(motion, /ход стоит ×1,5 ОД/);
  assert.match(motion, /1–2: \+2, 3–5: \+1, 6–8: 0, 9–11: −1, 12\+: −2/);
  const coax = run("armorStationTooltip({}, {weapon: {type: 'mg'}, label: 'Спаренный', max: 2, ready: false, reason: 'расчёт башни неполный'})");
  assert.match(coax, /Очередь 1d10 выстрелов, 2 очереди за фазу\. Попадание — 1 урон\. Если скорострельность очереди выпала 10, выстрел с меткостью 10 — 2 урона\./);
  assert.match(coax, /Спаренный делит башню с орудием/);
  assert.match(coax, /Сейчас: расчёт башни неполный\./);
  assert.match(run("armorStationTooltip({}, {weapon: {type: 'tank_gun'}, label: 'Орудие', ready: true})"), /Один выстрел за фазу/);
  assert.match(run('JSON.stringify(armorRulesHelpRows(null))'), /Если скорострельность очереди выпала 10, выстрел с меткостью 10 — 2 урона\./);
  assert.match(HTML, /class="armor-fire-mode"[^>]*title="\$\{escapeCardHtml\(typeof armorFireModeTooltip === 'function' \? armorFireModeTooltip\(\) : ''\)\}"/);
  assert.match(HTML, /class="armor-target-motion"[^>]*title="\$\{escapeCardHtml\(typeof armorTargetMotionTooltip === 'function'/);
  assert.match(HTML, /const stationTip = typeof armorStationTooltip === 'function' \? armorStationTooltip\(squad, st\) : '';/);
});

console.log(`${passed}/3 v13.235 checks passed`);
