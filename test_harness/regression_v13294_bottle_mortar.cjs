'use strict';
// v13.294: bottle mortar has a visible bottle arc/fire impact and each hit is d4.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sliceFunction } = require('./extract');
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const weapons = fs.readFileSync(path.join(ROOT, 'js/weapons.js'), 'utf8');
const mapActions = fs.readFileSync(path.join(ROOT, 'js/map_actions.js'), 'utf8');

const c = { rollD4: () => 4, rollD6: () => 6 };
vm.createContext(c);
vm.runInContext(sliceFunction(html, 'tacticalRollCrewWeaponDamage'), c);
assert.equal(vm.runInContext("tacticalRollCrewWeaponDamage({isMolotov:true,splashDamageDice:3})", c), 4,
  'a bottle mortar hit rolls one d4 and ignores its old 3d6 splash setting');
assert.equal(vm.runInContext("tacticalRollCrewWeaponDamage({splashDamageDice:3})", c), 18,
  'other ordnance retains its regular 3d6 damage');
assert.match(html, /const damage = tacticalRollCrewWeaponDamage\(cw\)/,
  'the ordnance hit loop uses the tested damage resolver');
assert.match(html, /visualKind: bottleMortarFired \? 'molotovCrew' : undefined/,
  'generic ordnance report selects the bottle flight visual for bottle mortar');
assert.match(mapActions, /data\.visualKind === 'molotovCrew'\) && !\(Number\(data\.hits\) > 0\)/,
  'do not show impact fire when the bottle mortar misses');
assert.match(html, /const arcHeight = e\.kind === 'molotovCrew' \? size \* 0\.62/,
  'bottle mortar projectile follows a high arcing trajectory');
assert.match(html, /if \(p >= 0\.28 && p < 0\.98\)[\s\S]{0,500}const gg = ctx\.createRadialGradient\(to\.x, to\.y/,
  'successful bottle mortar impact draws fire on the target hex');
assert.match(weapons, /"name": "Бутылкомет Цукермана"[^\n]*"splashDamageDice": 1, "damageType": "d4"/,
  'bottle mortar weapon metadata no longer claims three d6 splash dice');
console.log('v13.294 bottle-mortar trajectory, impact fire, and per-hit d4: PASS');
