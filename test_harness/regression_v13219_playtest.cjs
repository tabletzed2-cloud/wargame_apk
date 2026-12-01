'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {HTML,ROOT,sliceFunction} = require('./extract');
const hexmaps = fs.readFileSync(ROOT+'/js/hexmaps.js','utf8');
const rules = fs.readFileSync(ROOT+'/js/tactical_rules.js','utf8');
function context(extra={}) {
  const c = vm.createContext({console,currentTurn:1,currentSquadIndex:0,actionPoints:{0:{ap:3}},
    appData:{squads:[],map:{grid:{},enemySquads:[]},campaign:{opUnits:[],enemyOpUnits:[]}},
    log(){},saveData(){},updateUI(){},redrawMap(){},recalcReachable(){},
    tacticalActionAllowed:()=>true,tacticalIsHeadquartersSquad:s=>!!s.hq,tacticalSquadsDistance:()=>1,
    tacticalMoraleScale:()=>100,
    getBattleSquadHex:(g,i,e)=>{const key=Object.keys(g).find(k=>(g[k][e?'enemySquadIds':'squadIds']||[]).includes(i));return key?{key}:null;},
    getMovementCost:()=>2, document:{getElementById:()=>null}, ...extra});
  c.run=s=>vm.runInContext(s,c);
  c.load=(source,...names)=>names.forEach(n=>c.run(sliceFunction(source,n)));
  c.getAP=i=>c.actionPoints[i]?.ap||0;
  return c;
}
// The old rest button bypassed movement entirely. Use the actual button handler,
// keep suppression and morale until physically reaching HQ, charge each step.
{
  const c=context();
  c.getHexNeighbors=k=>[Number(k.split(',')[0])-1,Number(k.split(',')[0])+1].map(i=>i+',0');
  c.load(HTML,'tacticalAdvanceSquadToHQ','tacticalRegroupSquadAtHQ');
  c.run(`var s={name:'Inf',faction:'f',currentMorale:10,suppressed:true,fighters:[{hp:3}]};
    var h={name:'HQ',faction:'f',hq:true,fighters:[{hp:3}]};appData.squads=[s,h];
    for(var i=0;i<=4;i++)appData.map.grid[i+',0']={squadIds:i===0?[0]:i===4?[1]:[],enemySquadIds:[]};`);
  assert.equal(c.run('tacticalRegroupSquadAtHQ(0)'),false);
  assert.equal(c.run("appData.map.grid['1,0'].squadIds.includes(0)"),true);
  assert.equal(c.getAP(0),1); assert.equal(c.run('s.currentMorale'),10);assert.equal(c.run('s.suppressed'),true);
  assert.equal(c.run('s.regroupedTurn'),undefined);
  c.actionPoints[0].ap=0;
  assert.equal(c.run('tacticalRegroupSquadAtHQ(0)'),false);
  assert.equal(c.run("s.hexPos.join(',')"),'1,0','zero AP cannot teleport');
  c.run("appData.map.enemySquads=[{fighters:[{hp:3}]}];appData.map.grid['2,0'].enemySquadIds=[0]");
  c.actionPoints[0].ap=20;
  assert.equal(c.run('tacticalRegroupSquadAtHQ(0)'),false,'enemy blocks the only corridor');
  assert.equal(c.getAP(0),20,'blocked route does not spend AP');
  c.run("appData.map.grid['2,0'].enemySquadIds=[]");c.actionPoints[0].ap=6;
  assert.equal(c.run('tacticalRegroupSquadAtHQ(0)'),true);
  assert.equal(c.run("s.hexPos.join(',')"),'4,0');assert.equal(c.run('s.currentMorale'),50);
  assert.equal(c.run('s.suppressed'),false);assert.equal(c.getAP(0),0);
}
// Detection: exactly one d10 outcome shifts from hidden to anonymous noise;
// full detection stays at 8+; no change to operational detection code.
{
  const c=context({autoTacticalDetectionMod:()=>0,tacticalSquadHexPosition:()=>({key:'1,0'})});
  c.load(HTML,'autoDetectOneSquad');
  c.run("var target={name:'Enemy',fighters:[{hp:3}]};appData.map.enemySquads=[target]");
  for(let roll=1;roll<=10;roll++) {
    c.rollD10=()=>roll;c.run('autoDetectOneSquad(target)');
    assert.equal(c.run('target.detected'),roll>=8);
    assert.equal(c.run('target.noiseMarker'),roll>=5&&roll<8);
  }
}
// An AP debit refreshes the selected movement overlay even when the caller
// deliberately suppresses the heavyweight UI refresh. Failure never changes it.
{
  let refresh=0;
  const c=context({__tacticalUndoArmed:true,recalcReachable:()=>refresh++});
  c.load(HTML,'spendAP');
  c.run("appData.squads=[{fighters:[{hp:3}]}];appData.map.grid={'0,0':{squadIds:[0]}};appData.map.selectedMoveSquadIdx=0");
  assert.equal(c.run("spendAP(0,2,'shoot',{updateUI:false})"),true);assert.equal(c.getAP(0),1);assert.equal(refresh,1);
  assert.equal(c.run("spendAP(0,2,'shoot')"),false);assert.equal(refresh,1);
}
// A single exiting section must not move its platoon; the last section must
// move immediately, using the live battle roster, and must not move twice later.
{
  let cancelled=0,prev=0;
  const c=context({cancelAllOrdersAfterTacticalRetreat:()=>cancelled++,opRecordPrevPos:()=>prev++,
    findTacticalDefeatRetreatHex:(u,col,row,op,dir)=>{assert.equal(dir,'w');return {col:4,row:5};}});
  c.load(HTML,'applyTacticalRetreatConsequences');
  c.run(`var unit={name:'P',col:5,row:5,isInBattle:true,ap:8,squads:[]};
    appData.campaign.opUnits=[unit];appData.currentBattleId='b';
    appData.squads=[{opUnitName:'P',isRetreated:true,fighters:[{hp:3}]},{opUnitName:'P',fighters:[{hp:3}]}];
    var battle={id:'b',hexKey:'5,5',retreatExitDir:'w',playerSquads:[]};`);
  c.run('applyTacticalRetreatConsequences(battle)');assert.equal(c.run('unit.col'),5);assert.equal(cancelled,0);
  c.run('appData.squads[1].isRetreated=true;applyTacticalRetreatConsequences(battle)');
  assert.equal(c.run('unit.col'),4);assert.equal(c.run('unit.isInBattle'),false);assert.equal(c.run('unit.ap'),0);
  assert.equal(c.run('unit._tacticalRetreatHandled'),'b');assert.equal(cancelled,1);
  c.run('applyTacticalRetreatConsequences(battle)');assert.equal(prev,1);assert.equal(cancelled,1);
  assert.match(sliceFunction(HTML,'tacticalRetreatUnit'),/applyTacticalRetreatConsequences\(battle, \{side, unitName:squad.opUnitName\}\)/);
}
// Runners: real saved positions and blocked ETA; no enemy roster access or name leak.
{
  const c=context();c.load(hexmaps,'tacticalPlayerAmmoRunnerEntries','drawTacticalAmmoRunners');
  c.run(`appData.map.grid={'2,0':{}};appData.map.centers=[{key:'2,0',x:50,y:50}];
    Object.defineProperty(appData.map,'enemySquads',{get(){throw Error('enemy roster read')}});
    appData.squads=[{name:'Own',fighters:[{hp:3,isAway:true,turnsToReturn:2,ammoRun:{hex:'2,0',stage:'returning',blocked:true}}]}];`);
  assert.equal(c.run('tacticalPlayerAmmoRunnerEntries()[0].hex'),'2,0');
  assert.equal(c.run('tacticalPlayerAmmoRunnerEntries()[0].blocked'),true);
  const labels=[];c.ctx={save(){},restore(){},fillRect(){},fillText:t=>labels.push(t)};
  c.run('drawTacticalAmmoRunners(ctx,20)');assert.deepEqual(labels,['🏃 ×']);
}
// Aimed discovery obeys LOS (including smoke) and camouflage; fog refresh is bounded.
{
  const c=context({TACTICAL_MAP_SIZE:20,tacticalSquadHexPosition:()=>({key:'0,0'}),
    tacticalAimZoneKeys:()=>['1,0','2,0','3,0'],tacticalObserverCanSeeHex:(s,f,t)=>t!=='2,0'});
  c.load(rules,'tacticalRevealVehicleAimZone');
  c.run(`var vehicle={armor:{}};appData.squads=[vehicle];
    appData.map.enemySquads=[{hidden:true,fighters:[{hp:3}]},{hidden:true,fighters:[{hp:3}]},{hidden:true,camouflaged:true,fighters:[{hp:3}]}];
    for(var i=1;i<=3;i++)appData.map.grid[i+',0']={enemySquadIds:[i-1]};`);
  assert.equal(c.run('tacticalRevealVehicleAimZone(vehicle).length'),1);
  assert.equal(c.run('appData.map.enemySquads[0].detected'),true);
  assert.equal(c.run('appData.map.enemySquads[1].hidden'),true);
  assert.equal(c.run('appData.map.enemySquads[2].hidden'),true);
  c.run('tacticalRevealVehicleAimZone(vehicle)');assert.equal(c.run('appData.map.reconRevealedHexes.length'),2);
}
// Catalog default, not a free refill of existing squads or reserves.
{
  const c=context();c.run(fs.readFileSync(ROOT+'/js/templates.js','utf8'));
  const dots=JSON.parse(c.run("JSON.stringify(SQUAD_TEMPLATES.filter(s=>/^ДОТ (Bosh|Van Hees)$/.test(s.name)))"));
  assert.equal(dots.length,2);for(const dot of dots){assert.equal(dot.ammoSmall,350);assert.equal(dot.ammoOrdnance,100);}
  const note=context({shellNoticeEsc:s=>String(s)});note.load(HTML,'shellNoticeCardHtml');
  note.run("var n={victims:[{name:'Enemy',enemy:true,killed:4,hits:1,damage:28}]}");
  const html=note.run('shellNoticeCardHtml(n,true)');assert(!html.includes('не теряет бойцов'));assert(html.includes('убито 4'));
}
console.log('PASS v13.219: AP-limited HQ retreat, blocked/zero AP, noise thresholds, reachable refresh, immediate whole-platoon exit, friendly runner overlay, aimed LOS/camouflage, DOT defaults and truthful casualty note.');
