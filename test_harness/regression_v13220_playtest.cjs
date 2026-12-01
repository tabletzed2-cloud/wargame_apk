'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createSandbox, freshAppData, sliceFunction } = require('./sandbox');
const { HTML } = require('./extract');
const rules=fs.readFileSync('js/playtest_rules.js','utf8'), op=fs.readFileSync('js/operational_ai.js','utf8'), placement=fs.readFileSync('js/placement.js','utf8');
const s=createSandbox(freshAppData());
for(const name of ['migrateDotAmmoLoadout','tacticalPackBtrPassengers','tacticalBtrPassengerIndices','tacticalBtrCanFire']) s.run(sliceFunction(rules,name));
for(const name of ['tacticalLinkInitialBtrPassengers','relinkBattlePassengers']) s.run(sliceFunction(HTML,name));
s.run(sliceFunction(placement,'placementRevealOfflineCombatants'));
s.run(`
var oldDot=()=>({name:'ДОТ Bosh',ammoSmall:50,ammoOrdnance:12,fighters:[{hp:2}],armor:{front:100}});
var save={templates:[oldDot()],squads:[oldDot()],campaign:{battalions:{enemy:{squads:[oldDot()]}},activeBattles:[{enemySquads:[oldDot()]}],opUnits:[{squads:[oldDot()],ammoReserve:{small:9,ordnance:3,caps:{'ДОТ Bosh':{small:50,ordnance:12}}}}]}};
var ruined=oldDot();ruined.isDestroyed=true;save.ruined=ruined;save.self=save;
`);
assert.equal(s.evalCtx('migrateDotAmmoLoadout(save)'),6);
assert.equal(s.evalCtx('save.templates[0].ammoSmall'),350);
assert.equal(s.evalCtx('save.campaign.activeBattles[0].enemySquads[0].ammoOrdnance'),100);
assert.equal(s.evalCtx('save.campaign.battalions.enemy.squads[0].fighters[0].hp'),2);
assert.equal(s.evalCtx('save.campaign.opUnits[0].ammoReserve.ordnance'),3);
assert.equal(s.evalCtx('save.campaign.opUnits[0].ammoReserve.caps["ДОТ Bosh"].small'),350);
assert.equal(s.evalCtx('save.ruined.ammoSmall'),50);
s.run('save.templates[0].ammoSmall=7;save.templates[0].ammoOrdnance=2;');
assert.equal(s.evalCtx('migrateDotAmmoLoadout(save)'),0);
assert.equal(s.evalCtx('save.templates[0].ammoSmall'),7,'reload must not refill consumed ammunition');
s.run(`
var foot=(name,n)=>({name,opUnitName:'infantry',fighters:Array.from({length:n},()=>({hp:3})),crewInstances:[]});
var troops=[10,10,10,10,4,5].map((n,i)=>foot('squad'+i,n));
var hosts=Array.from({length:5},(_,i)=>({name:'БТР Llanero №'+i,opUnitName:'BTR group',armor:{front:25},fighters:[{hp:3}],embarkedSquadIndex:null}));
var passenger={name:'infantry',type:'infantry_platoon',embarkedInBtr:true,col:null,row:null,squads:troops};
var carrier={name:'BTR group',type:'btr_platoon',col:8,row:12,embarkedUnitId:1};
var roster=[...hosts,...troops];
tacticalLinkInitialBtrPassengers(roster,[carrier,passenger],[carrier,passenger]);
`);
assert.equal(s.evalCtx('troops.every(t=>t.hidden)'),true,'all six original squads fit, without merging their identities');
assert.equal(s.evalCtx('hosts.reduce((n,h)=>n+tacticalBtrPassengerIndices(h).length,0)'),6);
assert.equal(s.evalCtx('tacticalPackBtrPassengers(troops,4)'),null,'cannot overload forty seats with 49 passengers');
s.run(`var last=hosts[4];var small=last.embarkedAdditionalPassengers[0];var swapped=[...roster].reverse();relinkBattlePassengers(swapped);`);
assert.equal(s.evalCtx('swapped[last.embarkedSquadIndex].name===last.embarkedSquadName'),true);
assert.equal(s.evalCtx('swapped[last.embarkedAdditionalPassengers[0].index].name===small.name'),true,'reinforcement reindex preserves the additional passenger');
s.run(`var battle={placement:{phase:'done'},playerSquads:[],enemySquads:swapped};appData.campaign.online=false;placementRevealOfflineCombatants(battle);`);
assert.equal(s.evalCtx('troops.every(t=>t.hidden)'),true,'finishing placement must not unhide embarked passengers');
// Actual boarding planner with deterministic path/AP infrastructure. Browser suite
// additionally exercises the real route/contact/battle creation and tactical mover.
for(const name of ['isOfflineCampaignAIEnabled','operationalAIProcessBtrTransports','operationalAIIsValidEnemy']) s.run(sliceFunction(op,name));
s.run(`
function isOpUnitWipedOut(){return false;} function operationalUnitInTacticalBattle(u){return !!u.isInBattle;}
function isStaticOpUnit(){return false;} function getOpHexDistance(a,b,c,d){return Math.abs(a-c)+Math.abs(b-d);}
function getFactionCrewWeapons(){return [];}
appData.campaign={active:true,online:false,opUnits:[],enemyOpUnits:[carrier,passenger]};
passenger.hidden=false;passenger.embarkedInBtr=false;passenger.col=8;passenger.row=12;
carrier.embarkedUnitId=null;carrier.embarkedUnit=null;carrier.ap=4;carrier.vehicleList=hosts;
`);
assert.equal(s.evalCtx('operationalAIProcessBtrTransports().has("infantry")'),true);
assert.equal(s.evalCtx('passenger.hidden && passenger.embarkedInBtr && passenger.col===null'),true);
assert.equal(s.evalCtx('operationalAIIsValidEnemy(passenger)'),false,'no independent movement from null coordinates');
assert.equal(s.evalCtx('carrier.embarkedUnitId'),1);
s.run('appData.campaign.online=true;passenger.hidden=false;passenger.embarkedInBtr=false;passenger.col=8;passenger.row=12;carrier.embarkedUnitId=null;carrier.embarkedUnit=null;');
assert.equal(s.evalCtx('operationalAIProcessBtrTransports().size'),0,'online never boards enemy units locally');
assert.equal(s.evalCtx('passenger.col'),8);
console.log('PASS v13.220: saved DOT upgrade/idempotence, full 49-man BTR load, reindex/placement preservation, operational boarding and online guard.');

// Packed passengers escape their OWN side's destroyed carrier, never the player
// squad that happens to have the same tactical index as an enemy passenger.
s.run(sliceFunction(HTML,'tacticalDisembarkFromDestroyedCarrier'));
s.run(`
var innocent={name:'player bystander',fighters:[{hp:3}],hidden:true};
var wreck={name:'БТР wreck',embarkedSquadIndex:1,embarkedAdditionalPassengers:[{index:2,name:'HQ',owner:'infantry'}]};
var mainPassenger={name:'rifles',hidden:true,fighters:[{hp:3}]},additional={name:'HQ',hidden:true,fighters:[{hp:3}]};
appData.squads=[{},innocent];appData.map={grid:{'8,5':{enemySquadIds:[0],squadIds:[]}},enemySquads:[wreck,mainPassenger,additional]};
function getBattleSquadHex(){return {key:'8,5',col:8,row:5};} function rollD6(){return 6;}
tacticalDisembarkFromDestroyedCarrier(wreck);
`);
assert.equal(s.evalCtx('innocent.hidden'),true);
assert.equal(s.evalCtx('innocent.fighters[0].hp'),3);
assert.equal(s.evalCtx('!mainPassenger.hidden && !additional.hidden'),true);
assert.equal(s.evalCtx('appData.map.grid["8,5"].enemySquadIds.includes(1) && appData.map.grid["8,5"].enemySquadIds.includes(2)'),true);
assert.equal(s.evalCtx('wreck.embarkedSquadIndex'),null);
console.log('PASS v13.220: destroyed enemy carrier unloads both packed squads without touching player index collisions.');
