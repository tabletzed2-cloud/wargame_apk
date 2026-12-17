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
      page.on('pageerror',e=>errors.push(e.message)); page.on('dialog',d=>d.dismiss());page.on('console',m=>{if(m.type()==='warning')console.log('BROWSER WARN:',m.text());});
      await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'load'});
      for(const faction of ['BeVe','A.I.R.F.']) {
        const start=await page.evaluate(faction=>{
          const check=(ok,text)=>{if(!ok)throw Error(text);};
          setCampaignTutorialEnabled(false);showOnlyAppScreen('battleApp');inStandaloneBattle=false;currentTurn=1;TACTICAL_MAP_SIZE=20;
          const other=faction==='BeVe'?'A.I.R.F.':'BeVe',clone=x=>deepCloneGameData(x);
          const force=f=>{
            const list=appData.templates.filter(s=>s.faction===f);
            const chosen=[list.find(s=>/^(Пехотное|Стрелковое) отделение/.test(s.name)),list.find(s=>/Штаб/.test(s.name)),
              list.find(s=>(s.crewInstances || []).some(ci=>/Минометный расчёт/.test(ci.weaponName))),list.find(s=>s.armor && /Landsverk|CL\/39/.test(s.name))];
            if(f==='BeVe')chosen.push(list.find(s=>/^ДОТ/.test(s.name)));
            check(chosen.every(Boolean),'mixed stock force not found '+f);
            return chosen.map(s=>{const c=clone(s);assignUniqueCrewKeys(c);c.opUnitName=f+' test owner';c.actionsThisTurn={};c.detected=true;c.hidden=false;c.facing=f===faction?'e':'w';return c;});
          };
          const players=force(faction),enemies=force(other),id='lifecycle-'+faction;
          Object.assign(appData.campaign,{active:false,online:false,playerFaction:faction,currentTurn:1,activeBattles:[],opUnits:[],enemyOpUnits:[]});
          for(const [side,squads,f] of [['player',players,faction],['enemy',enemies,other]]) {
            const owner={name:f+' test owner',faction:f,type:'infantry_platoon',squads:clone(squads),col:8,row:12,isInBattle:true,inBattleId:id,ammoReserve:{small:60,ordnance:30,grenades:12},operationalMorale:100};
            appData.campaign[side==='player'?'opUnits':'enemyOpUnits'].push(owner);
            applyCardToPlatoon({name:'Адреналин'},f,owner,squads,[],{initial:true,side});
            if(f==='BeVe') {
              applyCardToPlatoon({name:'Ослепляющие гранаты Panzerblinde'},f,owner,squads,[],{initial:true,side});
              applyCardToPlatoon({name:'Geen Duibreed Terug!'},f,owner,squads,[],{initial:true,side});
            }
          }
          appData.activeCards=[];appData.modifiers=[];appData.squads=players;
          appData.map={grid:{},centers:[],enemySquads:enemies,mode:'place',activeSide:'player',attackerSide:'player',mapSize:20,baseHexSize:20,zoomLevel:1,hexKey:'8,12',supplyFallbackOriginsPlayer:{[faction+' test owner']:'2,5'},supplyFallbackOriginsEnemy:{[other+' test owner']:'12,5'}};
          for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
          const battle={id,hexKey:'8,12',activeSide:'player',attackerSide:'player',playerSquads:players,enemySquads:enemies,tacticalMap:appData.map,currentTurn:1,cardsChosen:true,playerUnitNames:[faction+' test owner'],enemyUnitNames:[other+' test owner'],playerUnitIds:[0],enemyUnitIds:[0]};
          appData.campaign.activeBattles=[battle];appData.currentBattleId=id;initBattlePlacement(battle,'player','W','test');
          for(const [side,squads,col] of [['player',players,1],['enemy',enemies,4]])squads.forEach((s,i)=>{
            const key=col+','+(5+i);check(placementSideAllowed(battle,side,key,s),'illegal test deployment');
            check(!placementCheckPlace(side,key,false,s),'deployment handler rejected stock squad');
            s.hexPos=[col,5+i];appData.map.grid[key][side==='player'?'squadIds':'enemySquadIds'].push(i);
          });
          currentSquad=players[0];currentSquadIndex=0;actionPoints={};resetAP();
          check(placementFinish() && !placementPendingReason(),'deployment did not unlock battle');
          // Deliberately low carried ammunition and finite reserve; send one real runner.
          players[0].ammoSmall=12;const supply=nearestSupplyPoint(appData.map,'1,5','player');
          const fighter=mapActionEligibleAmmoRunners(players[0])[0]?.fighter;
          check(tacticalDispatchAmmoRunner(players[0],fighter,'player',{key:'1,5'},supply,'1'),'runner did not depart');
          const cargo=fighter.ammoCargo.amount;check(appData.campaign.opUnits[0].ammoReserve.small===60-cargo,'reserve not debited');
          // Actual mortar and cannon fire, using the shared player target flow.
          let attacks=0;const old10=rollD10,old6=rollD6,oldRandom=Math.random;
          try {
            rollD10=()=>10;rollD6=()=>6;Math.random=()=>0.1;
            for(const index of [2,3]){
              currentSquad=players[index];currentSquadIndex=index;actionPoints[index].ap=20;appData.map.selectedMoveSquadIdx=index;
              const ci=currentSquad.crewInstances.find(ci=>getFactionCrewWeapons(currentSquad.faction).some(w=>w.name===ci.weaponName && w.type!=='mg'));
              if(currentSquad.armor){tacticalAimVehicleAtTarget(currentSquad,'4,5');prepareTacticalVehicleWeaponAndFire(ci.uniqueKey,'at_gun');}else mapAction('ordnance'); // ⚡ v13.269
              const before=currentSquad.ammoOrdnance;mapPickTarget(0);check(currentSquad.ammoOrdnance<before,'mixed-force shot failed '+index);attacks++;
            }
          }finally{rollD10=old10;rollD6=old6;Math.random=oldRandom;}
          check(enemies[0].fighters.some(f=>f.hp< f.maxHp),'no combat losses');
          // Persist blind/debt while in flight. Full nextTurn, not direct expiry helper.
          players[3].panzerblindePhasesRemaining=2;enemies[3].adrenalineApPenaltyPending=true;
          saveData();return {id,cargo,attacks};
        },faction);
        await page.reload({waitUntil:'load'});
        await page.evaluate(id=>{Math.random=()=>0.05;switchToBattle(id);},start.id);
        assert.equal(await page.evaluate(()=>appData.squads[3].panzerblindePhasesRemaining),2,'blind state survives real reload');
        assert.equal(await page.evaluate(()=>appData.map.enemySquads[3].adrenalineApPenaltyPending),true,'pending AP debt survives reload');
        for(let phase=0;phase<2;phase++) {
          await page.evaluate(()=>nextTurn());
          // The application schedules and completes the real offline AI phase itself.
          await page.waitForFunction(()=>!tacticalEnemyAI.isPhaseRunning() && getTacticalActiveSide()==='player',{},{timeout:15000});
          assert.equal(await page.evaluate(()=>appData.squads[3].panzerblindePhasesRemaining),1-phase,'blind expires on own phase only');
          assert.equal(await page.evaluate(()=>appData.map.enemySquads[3].adrenalineApPenaltyPending),false,'AI phase consumes debt');
          if(phase===0)assert.equal(await page.evaluate(()=>appData.map.enemySquads[3]._tempAPReduction),4,'first AI phase carries penalty');
          else assert.equal(await page.evaluate(()=>appData.map.enemySquads[3]._tempAPReduction),0,'second AI phase clears penalty');
        }
        const end=await page.evaluate(({cargo})=>{
          const check=(ok,text)=>{if(!ok)throw Error(text);};
          check(appData.squads[0].ammoSmall===12+cargo,'runner cargo not returned over full phases '+appData.squads[0].ammoSmall);
          check(appData.campaign.opUnits[0].ammoReserve.small===60-cargo,'finite reserve changed during phases '+JSON.stringify({cargo,reserve:appData.campaign.opUnits[0].ammoReserve,log:document.getElementById('log').textContent}));
          const battle=getTacticalBattleRecord();check(battle.tacticalPhasesCompleted>=4,'not enough real phases');
          const losses=appData.map.enemySquads[0].fighters.filter(f=>f.hp<=0).length;
          const owner=battle.enemyUnitNames[0];appData.map.enemySquads.forEach((s,i)=>tacticalRetreatUnit(s,'enemy',i,'command'));
          check(tacticalUnresolvedEnemies().length===0,'enemy retreat failed');
          const source=appData.campaign.opUnits[0],total=unitOperationalAmmoTotal(source,'small');
          appData.campaign.opUnits.push({name:'Unrelated reserve',squads:[{name:'Unrelated',fighters:[{name:'rifle',hp:3}],ammoSmall:0}],ammoReserve:{small:10,ordnance:0,caps:{Unrelated:{small:30,ordnance:0}}}});
          finishBattle();check(unitOperationalAmmoTotal(source,'small')===total,'post-battle top-up lost or created ammo');
          check(appData.campaign.opUnits[1].ammoReserve.small===10,'unrelated platoon was refilled');
          check(!appData.currentBattleId && !appData.campaign.activeBattles.length,'battle did not finish');
          check(!appData.campaign.opUnits[0].isInBattle,'player remained battle-locked');saveData();return {losses,owner};
        },start);
        await page.reload({waitUntil:'load'});
        assert.equal(await page.evaluate(()=>appData.currentBattleId),null,'closed battle resurrected after reload');
        assert.equal(await page.evaluate(()=>appData.campaign.activeBattles.length),0);
        console.log(`PASS lifecycle ${viewport.width} ${faction}: placement → mortar/cannon losses → finite cargo → four phases and AI → retreat/end → reload (${end.losses} enemy casualties).`);
      }
      assert.deepEqual(errors,[]);await browser.close();browser=null;
    }
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
