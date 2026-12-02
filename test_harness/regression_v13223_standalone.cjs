'use strict';
const assert = require('node:assert/strict'),fs = require('node:fs'),vm = require('node:vm');
const {HTML,ROOT,sliceFunction} = require('./extract');
const setup=fs.readFileSync(ROOT+'/js/battle_setup.js','utf8');
const ctx=vm.createContext({console, appData:{squads:[],map:{grid:{},enemySquads:[]},activeCards:[],campaign:{opUnits:[{name:'campaign untouched'}]}},
  inStandaloneBattle:true, currentSquad:null,currentSquadIndex:-1,actionPoints:{},
  document:{getElementById:()=>null},saveData(){},log(){},
  standaloneRosterEditable:()=>true,
  getFactionScopedCardEntries:()=>[{faction:'BeVe',card:{name:'Ammo',type:'bonus'}},{faction:'BeVe',card:{name:'Heal',type:'bonus'}},{faction:'BeVe',card:{name:'Bad',type:'negative'}}],
  getUnitCardFactionContext:unit=>({faction:unit.faction}),isCardSelectableOpUnit:unit=>unit.type==='infantry_platoon',
  isCardAvailableToUnit:()=>true,isCardPlayableInTacticalBattle:()=>true, cardDraftBonusLimit:()=>2});
vm.runInContext(setup,ctx);
vm.runInContext(sliceFunction(HTML,'deepCloneGameData'),ctx);
ctx.battleBuilderRefresh=()=>{};
const own={name:'Own',type:'infantry_platoon',squads:[]},enemy={name:'Enemy',type:'infantry_platoon',squads:[]};
ctx.appData._battleBuilder={player:[own],enemy:[enemy],serial:2};
ctx.appData.squads=[{opUnitName:'Own',name:'own'}];ctx.appData.map.enemySquads=[{opUnitName:'Enemy',name:'enemy'}];
assert.equal(ctx.battleBuilderValidateCards(own,'player',['Ammo']).selected.length,1);
assert.throws(()=>ctx.battleBuilderValidateCards(own,'enemy',['Ammo']),/закрыт/);
assert.throws(()=>ctx.battleBuilderValidateCards(own,'player',['Ammo','Ammo']),/дважды/);
assert.throws(()=>ctx.battleBuilderValidateCards(own,'player',['Bad']),/Недоступная/);
assert.throws(()=>ctx.battleBuilderValidateCards(own,'player',['unknown']),/Недоступная/);
for(let i=0;i<3;i++){
  const unit={name:'Other'+i,type:'infantry_platoon',squads:[],cardSelection:{done:true,cards:[{name:'Ammo',type:'bonus'}]}};
  ctx.appData._battleBuilder.player.push(unit);ctx.appData.squads.push({opUnitName:unit.name});
}
assert.throws(()=>ctx.battleBuilderValidateCards(own,'player',['Ammo']),/три экземпляра/);
assert.equal(ctx.battleBuilderValidateCards(enemy,'enemy',['Ammo']).selected.length,1,'opponent has independent copy limit');
own.cardSelection={done:true,cards:[]};assert.throws(()=>ctx.battleBuilderValidateCards(own,'player',[]),/закрыт/);
// Removal must not leave grid indices or AP attached to a different group.
ctx.appData.map.grid={'1,1':{squadIds:[0],enemySquadIds:[0]},'2,2':{squadIds:[1,3],enemySquadIds:[]}};
ctx.actionPoints={0:{ap:1},1:{ap:7},2:{ap:2},3:{ap:4}};
ctx.appData.activeCards=[{name:'Ammo',opUnitName:'Own',opSide:'player'},{name:'Ammo',opUnitName:'Enemy',opSide:'enemy'}];
assert.equal(ctx.battleBuilderRemove(own,'player'),true);
assert.deepEqual(Array.from(ctx.appData.map.grid['1,1'].squadIds),[]);
assert.deepEqual(Array.from(ctx.appData.map.grid['2,2'].squadIds),[0,2]);
assert.equal(ctx.actionPoints[0].ap,7);assert.equal(ctx.actionPoints[2].ap,4);
assert.equal(ctx.appData.activeCards.length,1);assert.equal(ctx.appData.activeCards[0].opSide,'enemy');
assert.equal(ctx.appData.campaign.opUnits[0].name,'campaign untouched');
const cyclic={name:'Минометный расчёт 82-мм №2',faction:'A.I.R.F.',icon:'images/штаб1.jpg'};cyclic.self=cyclic;
assert.equal(ctx.repairAirfMortarIcons(cyclic),1);assert.equal(ctx.repairAirfMortarIcons(cyclic),0);
assert.equal(cyclic.icon,'images/мин аирф 82 2.png');cyclic.icon='images/custom.png';assert.equal(ctx.repairAirfMortarIcons(cyclic),0);
console.log('PASS v13.223: independent platoon card limits/locks/validation, safe group removal/AP/grid and custom-safe numbered mortar repair.');
