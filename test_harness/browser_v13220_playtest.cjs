'use strict';
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname,'..');
(async()=>{
  const server = http.createServer((req,res)=>{
    const file=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':decodeURIComponent(req.url.split('?')[0])));
    if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
    fs.readFile(file,(e,data)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json'})[path.extname(file)]||'application/octet-stream');res.end(data);});
  });
  await new Promise(r=>server.listen(0,'0.0.0.0',r));let browser;
  try {
    for(const viewport of [{width:390,height:844},{width:1440,height:1000}]) {
      browser=await chromium.launch({executablePath:await portable.executablePath(),args:portable.args,headless:true});
      const page=await browser.newPage({viewport,serviceWorkers:'block'}), errors=[];
      page.on('pageerror',e=>errors.push(e.message)); page.on('dialog',d=>d.dismiss());
      await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'load'});
      // v13.227: окно «Перед атакой» теперь по желанию — этот тест проверяет именно его.
      await page.evaluate(() => setAttackConfirmEnabled(true));
      // Upgrade actual persisted data, then reload twice: templates AND live/snapshot DOTs.
      await page.evaluate(()=>{
        setCampaignTutorialEnabled(false);
        const dot=()=>({name:'ДОТ Bosh',faction:'BeVe',ammoSmall:50,ammoOrdnance:12,fighters:[{name:'crew',hp:3,maxHp:3}],crewInstances:[]});
        appData.templates.push(dot()); appData.squads=[dot()];
        appData.campaign.opUnits=[{name:'DOT owner',squads:[dot()],col:8,row:12}];
        appData.campaign.activeBattles=[{id:'migration',enemySquads:[dot()],playerSquads:[]}];
        appData.currentBattleId=null; persistAppData(appData);
      });
      await page.reload({waitUntil:'load'});
      assert.deepEqual(await page.evaluate(()=>[appData.templates.at(-1).ammoSmall,appData.squads[0].ammoOrdnance,appData.campaign.opUnits[0].squads[0].ammoSmall,appData.campaign.activeBattles[0].enemySquads[0].ammoOrdnance]),[350,100,350,100]);
      await page.evaluate(()=>{appData.templates.at(-1).ammoSmall=13;appData.templates.at(-1).ammoOrdnance=2;persistAppData(appData);});
      await page.reload({waitUntil:'load'});
      assert.deepEqual(await page.evaluate(()=>[appData.templates.at(-1).ammoSmall,appData.templates.at(-1).ammoOrdnance]),[13,2]);
      await page.evaluate(()=>{setCampaignTutorialEnabled(false);quickStartCampaign();setOpMapMode('placePlayer');delete appData.campaign.opPlacementExplicitIndex;});
      await page.waitForFunction(()=>document.body.classList.contains('player-op'));
      // Real placement handler and real dropdown listener, including default HQ index zero.
      await page.evaluate(()=>{
        const c=appData.campaign, canvas=document.getElementById('opMapCanvas');
        window.deploymentClick=()=>{
          const key=c.opCenters.find(p=>{const [col,row]=p.key.split(',').map(Number);return isHexInPlacementZone(c.scenario,c.playerFaction,col,row).ok && opPlacementHexSafety(c.opUnits[0],col,row).ok;});
          if(!key)throw Error('no legal deployment hex');
          const rect=canvas.getBoundingClientRect(),dpr=canvasBackingScale(canvas);
          handleOpMapClick({clientX:rect.left+key.x*rect.width/(canvas.width/dpr),clientY:rect.top+key.y*rect.height/(canvas.height/dpr)});
          return key.key;
        };
        const initial=c.opUnits.map(u=>[u.col,u.row]);
        document.getElementById('opPlaceSelect').value='0';
        deploymentClick();
        if(JSON.stringify(initial)!==JSON.stringify(c.opUnits.map(u=>[u.col,u.row])))throw Error('blank click moved HQ');
        window.deploymentInitial=initial;
      });
      for(const index of [2,3,0]) {
        const result=await page.evaluate(index=>{
          const c=appData.campaign,select=document.getElementById('opPlaceSelect');select.value=String(index);select.dispatchEvent(new Event('change',{bubbles:true}));
          const explicit=c.opPlacementExplicitIndex;const key=deploymentClick();
          const after=c.opUnits.map(u=>[u.col,u.row]);deploymentClick();
          return {explicit,key,pos:[c.opUnits[index].col,c.opUnits[index].row].join(','),oneShot:c.opPlacementExplicitIndex==null,unchanged:JSON.stringify(after)===JSON.stringify(c.opUnits.map(u=>[u.col,u.row]))};
        },index);
        assert.equal(result.explicit,index);assert.equal(result.key,result.pos);assert(result.oneShot && result.unchanged,'placement requires a fresh explicit selection each time');
      }
      // Stock AIRF 49-man platoon and five BTRs, not an undersized invented passenger.
      const transport=await page.evaluate(()=>{
        const c=appData.campaign;autoPlaceEnemyUnits();operationalAIGroupEnemyArmor();
        const carrier=c.enemyOpUnits.find(u=>u.type==='btr_platoon' && u.vehicleList?.length===5);
        const initialCarrierHex=[carrier.col,carrier.row].join(',');c.active=true;processOfflineCampaignAI();
        if(!carrier.embarkedUnit || initialCarrierHex===[carrier.col,carrier.row].join(','))throw Error('stock-map AI did not rendezvous and board');
        const passenger=c.enemyOpUnits.find(u=>u.name===carrier.embarkedUnit);
        const defender=c.opUnits.find(u=>u.type==='infantry_platoon');
        if(!carrier || !passenger || !defender)throw Error('missing stock campaign units');
        carrier.col=7;carrier.row=12;carrier.ap=40;delete carrier.embarkedUnit;delete carrier.embarkedUnitId;passenger.embarkedInBtr=false;passenger.hidden=false;passenger.col=7;passenger.row=12;
        c.enemyOpUnits=[carrier,passenger];c.opUnits=[defender];c.activeBattles=[];c.active=true;
        carrier.ap=0;processOfflineCampaignAI();carrier.ap=40;
        const boarded=passenger.embarkedInBtr && passenger.hidden && passenger.col===null && carrier.embarkedUnitId===1;
        // Real ordinary route step meets the defender and starts the real battle.
        defender.col=8;defender.row=12;defender.isInBattle=false;c.opLayers=null;c.opRoadEdges=[];
        c.opMapGrid['7,12']={types:['grass'],level:0,markers:[]};c.opMapGrid['8,12']={types:['grass'],level:0,markers:[]};
        operationalAIMove(carrier,[{col:8,row:12}]);
        const battle=c.activeBattles[0];if(!battle)throw Error('loaded BTR contact did not start battle '+JSON.stringify({pos:[carrier.col,carrier.row],boarded,log:document.getElementById('log')?.textContent?.slice(-1800),cost:getOpPlannedMoveCost(carrier,7,12,8,12)}));
        switchToBattle(battle.id);
        const hosts=appData.map.enemySquads.filter(s=>/БТР/.test(s.name));
        const passengers=appData.map.enemySquads.filter(s=>s.opUnitName===passenger.name);
        return {boarded,count:passengers.length,hidden:passengers.every(s=>s.hidden),linked:hosts.reduce((n,h)=>n+tacticalBtrPassengerIndices(h).length,0)};
      });
      assert.deepEqual(transport,{boarded:true,count:6,hidden:true,linked:6});
      await page.evaluate(()=>saveData());
      await page.reload({waitUntil:'load'});
      await page.evaluate(()=>switchToBattle(appData.campaign.activeBattles[0].id));
      assert.equal(await page.evaluate(()=>appData.map.enemySquads.filter(s=>s.hidden).length),6,'all six linked passengers survive save/reload');
      await page.waitForFunction(()=>document.body.classList.contains('player-tactical'));
      assert(await page.locator('#tacticalRoundBar #btnFinishBattle').isVisible(),'Finish is in the main header');
      assert(await page.locator('#tacticalRoundBar #btnRetreatBattle').isVisible(),'Retreat is in the main header');
      assert(await page.locator('#playerTacticalDrawer').isHidden(),'neither button requires the secondary drawer');
      // Accessible setup orientation works before ready, with zero AP and no combat selection dependency.
      const editable=await page.evaluate(()=>{
        const idx=appData.squads.findIndex(s=>s.armor); // Stock foot defender has none: add a real armored-car template for this setup test.
        const vehicle=JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s=>/Landsverk/.test(s.name))));
        vehicle.name='Setup Landsverk';assignUniqueCrewKeys(vehicle);appData.squads.push(vehicle);
        const i=appData.squads.length-1;actionPoints[i]={ap:0,maxAp:8};renderPlacementPanel();refreshPlayerInterface();return i;
      });
      await page.locator('#placementFacingUnit').selectOption(String(editable));
      await page.getByRole('button',{name:'Стартовый курс w',exact:true}).click();
      assert.deepEqual(await page.evaluate(i=>[vehicleFacingDir(appData.squads[i]),getAP(i),appData.squads[i].movedThisTurn||false],editable),['w',0,false]);
      assert.equal(await page.evaluate(i=>{const b=getTacticalBattleRecord();b.placement.playerReady=true;const changed=placementSetVehicleFacing(i,'e');b.placement.playerReady=false;return changed;},editable),false,'ready player cannot use free facing');
      assert.equal(await page.evaluate(i=>vehicleFacingDir(appData.squads[i]),editable),'w');
      const movement=await page.evaluate(()=>{
        const battle=getTacticalBattleRecord();battle.placement.phase='done';battle.placement.playerReady=true;battle.placement.enemyReady=true;battle.cardsChosen=true;battle.activeSide='enemy';battle.attackerSide='enemy';
        const map=appData.map;map.activeSide='enemy';map.attackerSide='enemy';
        // A deterministic open approach to entrenched infantry; no movement/AI/combat mocks.
        map.grid={};for(let r=0;r<20;r++)for(let c=0;c<20;c++)map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
        const defender=appData.squads[0];defender.detected=true;defender.hidden=false;defender.camouflaged=false;defender.hexPos=[12,5];map.grid['12,5'].type='trenches';map.grid['12,5'].squadIds=[0];
        appData.squads=appData.squads.slice(0,1);
        const hosts=map.enemySquads.map((s,i)=>({s,i})).filter(({s})=>/БТР/.test(s.name));
        const troopNames=map.enemySquads.filter(s=>s.hidden).map(s=>s.name);
        hosts.forEach(({s,i},n)=>{s.hexPos=[1,4+n];map.grid[s.hexPos.join(',')].enemySquadIds.push(i);s.tacticalAP=40;s.currentMorale=14;s.baseMorale=14;});
        defender.fighters.forEach(f=>{f.hp=1000;f.maxHp=1000;});defender.currentMorale=defender.baseMorale=1000;
        const phase=tacticalEnemyAI.runPhase();const steps=phase.moves;
        const troops=map.enemySquads.filter(s=>troopNames.includes(s.name));
        return {steps,unloaded:troops.filter(s=>!s.hidden).length,linked:hosts.reduce((n,{s})=>n+tacticalBtrPassengerIndices(s).length,0),near:troops.every(s=>{const p=getBattleSquadHex(map.grid,map.enemySquads.indexOf(s),true);return p && hexGridDistance(p.col,p.row,12,5)<=2;})};
      });
      assert(movement.steps>=5,'full AI phase advances all five loaded carriers');assert.equal(movement.unloaded,6);assert.equal(movement.linked,0);assert(movement.near,'all passengers unload within two hexes of the trenches');
      assert.equal(await page.evaluate(()=>{const battle=getTacticalBattleRecord();battle.enemySquads=appData.map.enemySquads;const n=tacticalFinalizeOperationalBtrPassengers(battle);const p=appData.campaign.enemyOpUnits[1];return n===1 && !p.embarkedInBtr && !p.hidden && p.col===8 && p.row===12;}),true,'unloaded platoon returns to its real operational hex after battle');
      // Normal vehicle fire controls -> visible target -> read-only preview -> actual damage/AP/ammo path.
      await page.evaluate(()=>{
        appData.currentBattleId=null;appData.campaign.active=false;appData.campaign.activeBattles=[];inStandaloneBattle=true;currentTurn=1;
        const tank=JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s=>/Landsverk/.test(s.name))));assignUniqueCrewKeys(tank);tank.hexPos=[1,5];tank.ammoOrdnance=100;tank.ammoSmall=200;tank.currentMorale=tank.baseMorale=14;
        const target={name:'Visible distant infantry',faction:'A.I.R.F.',fighters:Array.from({length:30},(_,i)=>({name:'rifle '+i,hp:30,maxHp:30})),baseMorale:100,currentMorale:100,detected:true,hexPos:[18,5],crewInstances:[],ammoSmall:0,grenades:0};
        appData.squads=[tank];appData.map={grid:{},centers:[],mode:'move',zoomLevel:1,baseHexSize:20,enemySquads:[target],selectedMoveSquadIdx:0,activeSide:'player',mapSize:20};
        for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
        appData.map.grid['1,5'].squadIds=[0];appData.map.grid['18,5'].enemySquadIds=[0];currentSquad=tank;currentSquadIndex=0;actionPoints={0:{ap:40,maxAp:40}};appData.modifiers=[];
        tacticalAimVehicleAtTarget(tank,'18,5'); // ⚡ v13.269: орудие стреляет только по зоне наведения
        document.getElementById('standaloneSetupPanel').style.display='none';showHexEditorMapTab();initMap();selectSquad(0);updateUI();renderMapActionPanel();redrawMap();refreshPlayerInterface();
      });
      const gun=page.locator('#battleMapActionPanel button[onclick*="prepareTacticalVehicleWeaponAndFire"]').filter({hasText:'Bofors'}).first();
      await gun.click();
      assert.equal(await page.evaluate(()=>appData.map.pendingMapAttack?.type),'ordnance');
      assert.equal(await page.locator('#targetModal').isVisible(),false);
      await page.locator('#battleMapActionPanel button[onclick="mapPreviewTarget(0)"]').click();
      assert(await page.locator('#attackPreviewDialog').isVisible());
      assert.equal(await page.locator('#attackPreviewConfirm').isEnabled(),true,'mounted cannon can fire across this tactical map');
      const before=await page.evaluate(()=>[getAP(0),appData.squads[0].ammoOrdnance]);
      await page.locator('#attackPreviewConfirm').click();
      // v13.229: оружие машины стреляет без ОД — у каждого ствола свой расчёт.
      assert(await page.evaluate(before=>getAP(0)===before[0] && appData.squads[0].ammoOrdnance<before[1],before),'actual cannon fire spends shells, not AP');
      const los=await page.evaluate(()=>{
        const gun=appData.squads[0].crewInstances.find(ci=>/Bofors/.test(ci.weaponName));
        appData.squads[0].actionsThisTurn={};appData.map.selectedVehicleFireWeaponKey=gun.uniqueKey;
        appData.map.grid['9,5'].type='forest';
        const blocked=mapActionEvalTarget(mapActionDefById('ordnance'),0,0,{vehicleWeaponKey:gun.uniqueKey});
        appData.map.grid['9,5'].type='grass';appData.map.grid['9,5'].level=4;
        const ridge=mapActionEvalTarget(mapActionDefById('ordnance'),0,0,{vehicleWeaponKey:gun.uniqueKey});
        appData.map.grid['9,5'].level=0;
        // Armor target changes the execution dispatcher, retaining distance-dependent penetration.
        appData.map.enemySquads[0].armor={front:20,side:15,rear:10,turret:20};
        return {blocked:blocked.ok,reason:blocked.reason,ridge:ridge.ok,resolved:mapResolvedAttackType('ordnance',appData.squads[0],appData.map.enemySquads[0],{vehicleWeaponKey:gun.uniqueKey})};
      });
      assert.equal(los.blocked,false);assert.match(los.reason,/линии/);assert.equal(los.ridge,false);assert.equal(los.resolved,'vehicle');
      const armoredShot=await page.evaluate(()=>{
        currentSquad.actionsThisTurn={}; const gun=currentSquad.crewInstances.find(ci=>/Bofors/.test(ci.weaponName));
        tacticalAimVehicleAtTarget(currentSquad, getBattleSquadHex(appData.map.grid, 0, true).key); // ⚡ v13.269
        prepareTacticalVehicleWeaponAndFire(gun.uniqueKey,'at_gun');
        const cost=buildMapAttackPreview(0,0,'ordnance',{vehicleWeaponKey:gun.uniqueKey}).cost;
        const before={ap:getAP(0),shells:currentSquad.ammoOrdnance};mapPickTarget(0);
        return {cost,spent:before.ap-getAP(0),shells:before.shells-currentSquad.ammoOrdnance,kind:appData.map.lastAttackOutcome?.kind};
      });
      assert.equal(armoredShot.kind,'vehicle');assert.equal(armoredShot.spent,armoredShot.cost);assert(armoredShot.shells>0,'cannon vs armor uses real penetration dispatcher');
      const machineGun=await page.evaluate(()=>{
        const squad=appData.squads[0];appData.map.enemySquads[0]={name:'Fresh distant MG target',faction:'A.I.R.F.',fighters:Array.from({length:30},(_,i)=>({name:'rifle '+i,hp:30,maxHp:30})),baseMorale:100,currentMorale:100,detected:true,hexPos:[18,5],crewInstances:[]};appData.map.smokeClouds=[];
        squad.actionsThisTurn={};squad.facing='e';actionPoints[0].ap=40;
        const mg=squad.crewInstances.find(ci=>ci.sectorRole==='bow');
        appData.map.selectedVehicleFireWeaponKey=mg.uniqueKey;
        const cw=getFactionCrewWeapons(squad.faction).find(w=>w.name===mg.weaponName);
        const allowed=mapActionEvalTarget(mapActionDefById('smallArms'),0,0,{vehicleWeaponKey:mg.uniqueKey});
        squad.facing='w';const wrongSector=mapActionEvalTarget(mapActionDefById('smallArms'),0,0,{vehicleWeaponKey:mg.uniqueKey});
        squad.facing='e';prepareTacticalVehicleWeaponAndFire(mg.uniqueKey,'mg');
        const before={ap:getAP(0),ammo:squad.ammoSmall,shells:squad.ammoOrdnance};mapPickTarget(0);
        return {allowed:allowed.ok,allowedReason:allowed.reason,wrongSector:wrongSector.ok,reason:wrongSector.reason,spent:before.ap-getAP(0),ammo:before.ammo-squad.ammoSmall,shells:before.shells-squad.ammoOrdnance,kind:appData.map.lastAttackOutcome?.kind};
      });
      assert(machineGun.allowed,'mounted MG also reaches the distant target '+JSON.stringify(machineGun));assert.equal(machineGun.wrongSector,false);assert.match(machineGun.reason,/сектора/);
      assert.equal(machineGun.spent,0);assert(machineGun.ammo>0);assert.equal(machineGun.shells,0);assert.equal(machineGun.kind,'smallArms');
      assert.deepEqual(errors,[],'no uncaught runtime errors');
      console.log(`PASS v13.220 ${viewport.width}: real saved-DOT reload, explicit solo deployment, stock 49-man BTR boarding/contact/unload, header exits, locked zero-AP setup course, full-map gun/armor/MG fire, AP/ammo and forest/ridge/sector gates.`);
      await browser.close();browser=null;
    }
  } finally {if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
