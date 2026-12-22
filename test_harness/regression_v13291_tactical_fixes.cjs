'use strict';
// Regression coverage for the focused fixes in v13.291.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const setup = fs.readFileSync(path.join(root, 'js/battle_setup.js'), 'utf8');
const ai = fs.readFileSync(path.join(root, 'js/tactical_ai.js'), 'utf8');

assert.match(html, /for \(let i = 0; i < 4; i\+\+\) spawnTacticalCombatFx\(String\(hexKey\), String\(hexKey\), \{ kind: 'suppression'/,
  'suppression must produce several visual FX events on the fired-at hex');
assert.match(html, /tacticalCreateSmokeCloud\(center,[\s\S]{0,160}false, wind\)/,
  'ampulomet smoke must pass wind to the compact standard cloud builder');
assert.match(html, /function tacticalIncendiaryTargetRange\([\s\S]{0,700}tacticalSquadHexPosition\(squad\)[\s\S]{0,250}hexGridDistance/,
  'hard-range incendiary attack must use map hex positions');
assert.match(html, /const inRangeAmpulometCrews = ampulometCrews\.filter\([\s\S]{0,200}ampRange\.distance <= \(Number\(cw && cw\.effectiveRange\) \|\| 8\)/,
  'ampulomet must not let shorter-range crews fire because another crew has longer reach');
assert.match(html, /id="btnThermiteCharge" onclick="useThermiteCharge\(\)"/,
  'available thermite must have an action button');
assert.match(html, /const combinedActions = specialHtml \? ` \$\{specialHtml\}` : '';/,
  'additional actions must be rendered as ordinary buttons in the main attack panel');
assert.match(html, /cw\.type === 'mortar' && dist > getTacticalCrewWeaponRange\(cw, currentSquad\)\) \{ rangeBlocked = true; return; \}/,
  'mortar range must be checked before AP/ammo is spent');
assert.match(html, /rangeBlocked \? `⛔ Цель вне дальности миномёта/,
  'out-of-range mortar must report a refusal rather than a zero-damage volley');
assert.match(html, /setStableTacticalHtml\(shootDiv, \(shootHtml \|\| '—'\) \+ combinedActions\);[\s\S]{0,120}specialDiv\.style\.display = 'none'/,
  'the old separate additional-action panel must be hidden');
assert.match(setup, /function standaloneWizardToggleDismount\([\s\S]{0,450}squad\.dismounted = !squad\.dismounted/,
  'standalone placement setup must allow bicycle/motorcycle dismount toggling');
assert.match(html, /function tacticalDotWeaponCanTargetHex\([\s\S]{0,800}tacticalHexInFireSector/,
  'area fire by a DOT must honor the clicked hex and embrasure sector');
assert.match(ai, /Стационарный ДОТ не может выполнять скрытный манёвр[\s\S]{0,300}tacticalIsDotSquad\(squad\)/,
  'stealth doctrine must not skip the stationary DOT firing loop');

console.log('Tactical v13.291 regressions: 8 passed');
