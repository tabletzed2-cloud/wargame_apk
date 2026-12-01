'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {createSandbox, freshAppData} = require('./sandbox');
const {HTML, ROOT, sliceFunction, sliceConst} = require('./extract');
const s = createSandbox(freshAppData(), {strictDOM:true, strictRules:true, elementIds:[]});
s.run(fs.readFileSync(path.join(ROOT,'js/action_preview.js'),'utf8'));
s.run(sliceFunction(HTML,'getActionCost'));
s.run(sliceConst(HTML,'TACTICAL_SUPPRESSIVE_COST'));
s.run(sliceFunction(HTML,'tacticalSuppressiveFireCost'));
s.run(sliceFunction(HTML,'formatOrderTime'));
s.run(`
  var foot={name:'Пехота',fighters:[{hp:3}],effects:{}};
  var tank={name:'Танк',armor:{},faction:'BeVe',crewInstances:[{weaponName:'gun'}]};
  var mortar={name:'Миномёт',faction:'BeVe',crewInstances:[{weaponName:'mortar'}]};
  var dot={name:'ДОТ',faction:'BeVe'};
  function getFactionCrewWeapons() { return [{name:'gun',type:'tank_gun'},{name:'mortar',type:'mortar'}]; }
`);
for (const [name, type, expected] of [
  ['foot','smallArms',2],['foot','sniper',2],['foot','suppressiveFire',5],
  ['foot','grenades',1],['foot','satchel',1],['foot','atGrenade',1],
  ['foot','melee',0],['foot','coordinatedSuppressiveFollowup',0],
  ['tank','vehicle',4],['tank','smallArms',2],['mortar','ordnance',6],
  ['dot','ordnance',4],['dot','vehicle',4],['dot','dotmg',2]
]) assert.equal(s.evalCtx(`attackPreviewCost(${name},'${type}')`),expected,`${name} ${type}`);
assert.equal(s.evalCtx("attackPreviewCost(foot,'not-a-known-action')"),null);
// Hidden targets are rejected before ANY detailed evaluator/name access.
s.run(`
  appData.squads=[foot];appData.map={enemySquads:[{get name(){throw Error('secret name read');}}]};
  function mapActionDefById() {return {id:'smallArms'};}
  function mapActionEnemyTargetable() {return false;}
  function mapActionEvalTarget() {throw Error('hidden target evaluated');}
`);
assert.equal(s.evalCtx("buildMapAttackPreview(0,0,'smallArms').ok"),false);
assert.deepEqual(JSON.parse(s.evalCtx("JSON.stringify(buildMapAttackPreview(0,0,'smallArms').facts)")),[]);
s.run('appData.map.enemySquads=[];');
const opts = {targetHex:'2,3',waypoints:[{col:2,row:3}],stealth:true,behavior:'skirmish',startTimeMin:600};
s.sandbox.opts=opts;
const snapshot=JSON.stringify({opts,appData:s.sandbox.appData});
const text=s.evalCtx("operationalOrderConsequenceLines({embarkedInBtr:true},'attack',opts).join(' ')");
assert.match(text,/2,3/);assert.match(text,/Скрытное/);assert.match(text,/10:00/);assert.match(text,/высадки/);assert.match(text,/около 2 гексов/);
assert.equal(JSON.stringify({opts,appData:s.sandbox.appData}),snapshot);
console.log('PASS v13.218: presentation costs, hidden target early rejection and read-only order summaries.');
