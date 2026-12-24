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
assert.equal(vm.runInContext("tacticalRollCrewWeaponDamage({isAmpulomet:true,damageType:'d4',splashDamageDice:1})", c), 4,
  'ampulomet hits also use d4 rather than generic artillery d6');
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

const rules = { tacticalFreeStationFire: () => false,
  getFactionCrewWeapons: () => [{ name: 'Бутылкомёт', type: 'mortar', isMolotov: true },
    { name: 'Ампуломёт', type: 'mortar', isAmpulomet: true, damageType: 'd4' },
    { name: 'Миномёт', type: 'mortar' }] };
vm.createContext(rules);
vm.runInContext(sliceFunction(html, 'getActionCost'), rules);
assert.equal(vm.runInContext("getActionCost({crewInstances:[{weaponName:'Бутылкомёт'}]},'shoot')", rules), 4,
  'bottle mortar shot costs 2 AP (4 half-AP units)');
assert.equal(vm.runInContext("getActionCost({crewInstances:[{weaponName:'Ампуломёт'}]},'shoot')", rules), 6,
  'ampulomet retains its ordinary mortar AP cost');
const cards = fs.readFileSync(path.join(ROOT, 'js/cards.js'), 'utf8');
assert.ok(cards.includes('"name": "Бутылки с зажигательной смесью"') && cards.includes('"icon": "images/бутылки с зажигательной смесью.png"'));
assert.ok(cards.includes('"name": "Фосфорные гранаты"') && cards.includes('"icon": "images/фосфорная граната аирф.png"'));
assert.ok(html.includes('src="images/action_molotov_bottle.png"'), 'bottle throw button uses attachment 2');
assert.ok(html.includes('src="images/action_phosphorus_grenade.png"'), 'phosphorus throw button uses attachment 4');
console.log('v13.294 mortar d4 damage, 2 AP cost, trajectory and card/action image routing: PASS');
