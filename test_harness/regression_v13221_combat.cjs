'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {sliceFunction,HTML}=require('./extract');
const ctx=vm.createContext({console,appData:{squads:[],map:{enemySquads:[]},campaign:{active:true},currentBattleId:1},currentTurn:1,
    tacticalIlluminationActive:()=>false,ensureBattleSquadOwnership:()=>{}});
for(const name of ['tacticalDistancePenalty','tacticalArmoredRangePenalty','tacticalPenetrationAtDistance','isCardSelectableOpUnit','getBattleUnitNames','getOpUnitByName','makeScopedActiveCard','syncScopedActiveCardsForBattle','getScopedActiveCardsForSquad']) vm.runInContext(sliceFunction(HTML,name),ctx);
const run=s=>vm.runInContext(s,ctx);
for(let range=0;range<12;range++)for(let distance=0;distance<25;distance++) {
    assert.equal(run(`tacticalDistancePenalty(${distance},${range})`),distance>range?Math.floor((distance-range)/2):0);
    assert.equal(run(`tacticalDistancePenalty(${distance},${range},'incendiary')`),Math.max(0,distance-range));
}
// v13.233: днём дистанцию учитывает armorGunRangeModifier; здесь — только ночной штраф.
assert.equal(run("tacticalArmoredRangePenalty({}, {movedThisTurn:true},4,false)"),0);
assert.equal(run("tacticalArmoredRangePenalty({}, {movedThisTurn:true},4,true)"),1);
assert.equal(run("tacticalArmoredRangePenalty({}, {movedThisTurn:true},3,true)"),0);
assert.equal(run("tacticalArmoredRangePenalty({armor:{}}, {movedThisTurn:true},9,true)"),0);
assert.equal(run("tacticalArmoredRangePenalty({}, {tacticalStationaryPhases:1},9,true)"),0);
assert.equal(run("tacticalPenetrationAtDistance({penetration:{'3':25}},3)"),25);
assert.equal(run("tacticalPenetrationAtDistance({penetration:{'3':25}},9)"),0,'preserve the existing table fallback; do not invent long-range penetration');
assert.equal(run("isCardSelectableOpUnit({name:'1-й Саперный взвод',type:'hq',squads:[{name:'Саперное отделение',fighters:[{hp:3}]}]})"),true);
assert.equal(run("isCardSelectableOpUnit({name:'Штаб батальона',type:'hq',squads:[{name:'Штаб',fighters:[{hp:3}]}]})"),false);
run(`
var p={opUnitName:'same'},e={opUnitName:'same'};appData.squads=[p];appData.map.enemySquads=[e];
appData.campaign.opUnits=[{name:'same',cardSelection:{cards:['player card']}}];
appData.campaign.enemyOpUnits=[{name:'same',cardSelection:{cards:['enemy card']}}];
function getScopedCardRecordsForUnit(unit){return unit.cardSelection.cards.map(name=>({card:{name,accuracyMod:1},faction:'test'}));}
var battle={playerUnitNames:['same'],enemyUnitNames:['same']};
syncScopedActiveCardsForBattle(battle,true);syncScopedActiveCardsForBattle(battle,false);
`);
assert.equal(run('appData.activeCards.length'),2,'idempotent, distinct owners even with identical names');
assert.equal(run('getScopedActiveCardsForSquad(p)[0].name'),'player card');
assert.equal(run('getScopedActiveCardsForSquad(e)[0].name'),'enemy card');
run('appData=JSON.parse(JSON.stringify(appData));p=appData.squads[0];e=appData.map.enemySquads[0];syncScopedActiveCardsForBattle(battle,true);');
assert.equal(run('getScopedActiveCardsForSquad(e)[0].name'),'enemy card','survives serialization and resync');
const feedback=fs.readFileSync('js/combat_feedback.js','utf8');
assert(!sliceFunction(feedback,'drawSelectedWeaponRange').includes('ctx.fill('),'range boundary is stroke-only');
assert(!sliceFunction(feedback,'combatRangeHexes').includes('enemySquads'),'range calculation cannot reveal enemies');
assert(!sliceFunction(feedback,'combatDistanceFacts').includes('rollD'),'no preview RNG');
console.log('PASS v13.221: unchanged distance arithmetic, armor table/conditional penalties, legacy sapper eligibility, side-isolated scoped cards, idempotence/reload, stroke-only range.');
