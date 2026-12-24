'use strict';
// v13.295: Molotov and phosphorus supplies must be independent of normal grenades.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const html = read('index.html');
const cards = read('js/cards.js');
const mapActions = read('js/map_actions.js');
const tacticalRun = read('js/tactical_run.js');
const playtestRules = read('js/playtest_rules.js');
const actionPreview = read('js/action_preview.js');

const applyCardStart = html.indexOf("} else if (card.name === 'Бутылки с зажигательной смесью') {");
const applyCardEnd = html.indexOf("} else if (card.name === 'Термитный заряд') {", applyCardStart);
assert.ok(applyCardStart >= 0 && applyCardEnd > applyCardStart);
const bottleGrant = html.slice(applyCardStart, applyCardEnd);
assert.match(bottleGrant, /s\.molotovBottles\s*=\s*\(s\.fighters \|\| \[\]\)\.filter\(f => f\.hp > 0\)\.length/);
assert.doesNotMatch(bottleGrant, /s\.grenades\s*=/, 'Molotov card grant must never write normal grenades');

const phosphorusStart = html.indexOf("} else if (card.name === 'Фосфорные гранаты') {");
const phosphorusEnd = html.indexOf("} else if (card.name === 'Ранцевый огнемёт РОКС-3') {", phosphorusStart);
assert.ok(phosphorusStart >= 0 && phosphorusEnd > phosphorusStart);
const phosphorusGrant = html.slice(phosphorusStart, phosphorusEnd);
assert.match(phosphorusGrant, /s\.phosphorusGrenades\s*=\s*7/);
assert.doesNotMatch(phosphorusGrant, /s\.grenades\s*=/, 'phosphorus card grant must not alter normal grenades');

const templateBottleStart = html.indexOf("case 'Бутылки с зажигательной смесью': {");
const templateBottleEnd = html.indexOf("case 'Бутылкомет Цукермана': {", templateBottleStart);
assert.doesNotMatch(html.slice(templateBottleStart, templateBottleEnd), /squad3\.grenades\s*=/,
  'bottle card template path preserves normal grenades');
const templatePhosStart = html.indexOf("case 'Фосфорные гранаты': {");
const templatePhosEnd = html.indexOf("case 'Ампуломёт АМ-1': {", templatePhosStart);
assert.doesNotMatch(html.slice(templatePhosStart, templatePhosEnd), /squad\.grenades\s*=/,
  'phosphorus card template path preserves normal grenades');

const migrationStart = html.indexOf('(function migratePhosphorusGrenadeStacks()');
const migrationEnd = html.indexOf('})();', migrationStart);
assert.doesNotMatch(html.slice(migrationStart, migrationEnd), /s\.grenades\s*=/,
  'loading a legacy phosphorus save must not move or clear normal grenades');
assert.match(mapActions, /molotovBottlesStock\(s\) > 0/);
assert.match(tacticalRun, /molotovBottlesStock\(squad\) > 0/);
assert.match(actionPreview, /molotovBottlesStock\(squad\) > 0/);
assert.match(playtestRules, /hit\.inf\.molotovBottles\s*=\s*left - hit\.cost/);
assert.match(playtestRules, /else hit\.inf\.grenades\s*=\s*left - hit\.cost/,
  'ordinary grenade bundles still spend normal grenade stock');
assert.match(playtestRules, /if \(bottle\) hit\.inf\.molotovBottles\s*=\s*left - hit\.cost/);
assert.match(cards, /обычные гранаты сохраняются и расходуются отдельно/);
console.log('v13.295 independent ordinary, Molotov and phosphorus stocks: PASS');
