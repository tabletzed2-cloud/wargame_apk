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
      await page.evaluate(()=>{
        const gun=appData.factions.BeVe.crewWeapons.find(w=>w.penetration);
        delete gun.penetration['1'];gun.penetration['2']=123;gun.penetration['3']=0;persistAppData(appData);
      });
      await page.reload({waitUntil:'load'});
      assert.deepEqual(await page.evaluate(()=>{const p=appData.factions.BeVe.crewWeapons.find(w=>w.penetration).penetration;return [p['1'],p['2'],p['3']];}),[58,123,0],'real reload repairs holes but preserves explicit custom/zero data');
      const result=await page.evaluate(()=>{
        setCampaignTutorialEnabled(false);showOnlyAppScreen('battleApp');appData.currentBattleId=null;appData.campaign.active=false;appData.campaign.online=false;appData.campaign.activeBattles=[];
        currentTurn=1;TACTICAL_MAP_SIZE=20;inStandaloneBattle=true;appData.activeCards=[];appData.modifiers=[];
        const foot=(name,faction='A.I.R.F.')=>({name,faction,fighters:[{name:'rifle',hp:3,maxHp:3,weapon:getFactionWeapons(faction)[0].name}],baseMorale:100,currentMorale:100,tacticalMoraleScaleVersion:1,ammoSmall:0,ammoOrdnance:0,grenades:0,effects:{},crewInstances:[],detected:true,tacticalAP:20});
        const setup=(players,enemies,side='enemy',keys={player:['6,5'],enemy:['5,5']})=>{
          appData.currentBattleId=null;appData.campaign.active=false;appData.campaign.online=false;appData.campaign.activeBattles=[];appData.activeCards=[];appData.modifiers=[];currentTurn=1;TACTICAL_MAP_SIZE=20;
          appData.squads=players;appData.map={grid:{},centers:[],enemySquads:enemies,mode:'view',activeSide:side,attackerSide:'enemy',mapSize:20,baseHexSize:20,zoomLevel:1};
          for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
          actionPoints={};for(const team of ['player','enemy']) (team==='player'?players:enemies).forEach((s,i)=>{
            const key=keys[team][i];s.hexPos=key.split(',').map(Number);appData.map.grid[key][team==='player'?'squadIds':'enemySquadIds'].push(i);
            s.currentMorale=100;s.baseMorale=100;s.tacticalMoraleScaleVersion=1;s.actionsThisTurn={};s.tacticalMoraleInitializedBattleId=String(appData._tacticalMoraleStandaloneBattleId || 'test');if(team==='player')actionPoints[i]={ap:20,maxAp:20};
          });currentSquad=players[0];currentSquadIndex=0;
        };
        const check=(condition,text)=>{if(!condition)throw Error(text);};
        const summaries=[];
        // Every stock mounted cannon must do actual useful damage at 17 hexes.
        const vehicles=appData.templates.filter(s=>!/ДОТ/.test(s.name) && (s.crewInstances || []).some(ci=>getFactionCrewWeapons(s.faction).some(w=>w.name===ci.weaponName && ['at_gun','tank_gun'].includes(w.type))));
        check(vehicles.length>=9,'missing stock cannon vehicles');
        for(const template of vehicles)for(const againstArmor of [true,false]){
          const shooter=deepCloneGameData(template);assignUniqueCrewKeys(shooter);shooter.ammoOrdnance=100;
          const target=foot('Distant armor','A.I.R.F.');if(againstArmor)target.armor={front:10,side:10,rear:10,turret:10};target.fighters=Array.from({length:20},()=>({name:'crew',hp:10,maxHp:10}));
          const distance=shooter.armor?17:7,action=againstArmor&&!shooter.armor?'vehicle':'ordnance';setup([shooter],[target],'player',{player:['1,5'],enemy:[(1+distance)+',5']});shooter.facing='e';
          const gun=shooter.crewInstances.find(ci=>getFactionCrewWeapons(shooter.faction).some(w=>w.name===ci.weaponName && ['at_gun','tank_gun'].includes(w.type)));
          const weapon=getFactionCrewWeapons(shooter.faction).find(w=>w.name===gun.weaponName),expected=tacticalPenetrationAtDistance(weapon,distance);
          if(shooter.armor){tacticalAimVehicleAtTarget(shooter,getBattleSquadHex(appData.map.grid,0,true).key);prepareTacticalVehicleWeaponAndFire(gun.uniqueKey,weapon.type);}else {appData.map.selectedMoveSquadIdx=0;mapAction(action);}
          const preview=buildMapAttackPreview(0,0,action,{vehicleWeaponKey:gun.uniqueKey});check(preview.ok && (!againstArmor || preview.facts.join(' ').includes(expected+' мм')),'preview pen mismatch '+template.name+JSON.stringify(preview.reasons));
          const old10=rollD10,old6=rollD6,oldRandom=Math.random;let before=target.fighters.reduce((n,f)=>n+f.hp,0);try{rollD10=()=>10;rollD6=()=>6;Math.random=()=>0.1;mapPickTarget(0);}finally{rollD10=old10;rollD6=old6;Math.random=oldRandom;}
          check((tacticalFreeStationFire(shooter)?getAP(0)===20:getAP(0)<20) && shooter.ammoOrdnance<100,'shot did not spend resources'); // v13.229: орудие машины стреляет без ОД
          check(target.isDestroyed || target.fighters.reduce((n,f)=>n+f.hp,0)<before,'long-range armor shot did not damage '+template.name+JSON.stringify({outcome:appData.map.lastAttackOutcome,target,log:document.getElementById('log').textContent.slice(-3500)}));
          summaries.push(template.name+': '+(againstArmor?expected+'mm':'infantry'));
        }
        // Missing table blocks before AP/ammo; explicit zero remains a legal value.
        const shooter=deepCloneGameData(vehicles.find(s=>s.armor));assignUniqueCrewKeys(shooter);shooter.ammoOrdnance=20;
        const armor=foot('Armor');armor.armor={front:20,side:20,rear:20};setup([shooter],[armor],'player',{player:['1,5'],enemy:['18,5']});shooter.facing='e';
        const gun=shooter.crewInstances.find(ci=>getFactionCrewWeapons(shooter.faction).some(w=>w.name===ci.weaponName && w.penetration));
        const weapon=getFactionCrewWeapons(shooter.faction).find(w=>w.name===gun.weaponName);const saved=weapon.penetration['17'];delete weapon.penetration['17'];
        prepareTacticalVehicleWeaponAndFire(gun.uniqueKey,'at_gun');const denied=buildMapAttackPreview(0,0,'ordnance',{vehicleWeaponKey:gun.uniqueKey});check(!denied.ok && denied.reasons.join(' ').includes('Нет данных'),'missing table must explain refusal');
        mapPickTarget(0);check(getAP(0)===20 && shooter.ammoOrdnance===20,'missing table consumed resources');
        weapon.penetration['17']=saved;
        // Real AI choice+application, then both affected phases and serialization.
        const p=foot('Tank','BeVe');p.armor={front:20,side:20,rear:20};const e=foot('Штурмовое отделение');applyCardToPlatoon({name:'Ослепляющие гранаты Panzerblinde'},e.faction,{name:'AI owner'},[e],[],{initial:true,side:'enemy'});
        setup([p],[e]);const pick=tacticalEnemyAI.selectShot(e,0);check(pick?.id==='panzerblinde','AI did not choose Panzerblinde');
        const old10=rollD10;let stats;try{rollD10=()=>10;stats=tacticalEnemyAI.runPhase();}finally{rollD10=old10;}
        check(e.panzerblindeCharges===2 && p.panzerblindePhasesRemaining===2,'Panzer resource/effect mismatch');
        check(stats.attacks===1,'should not waste grenade on blinded target');
        appData.map.activeSide='player';check(!tacticalActionAllowed(p,'move',true) && !tacticalActionAllowed(p,'shoot',true),'blinded tank can act');
        expireTacticalPanzerblinde('enemy');check(p.panzerblindePhasesRemaining===2,'wrong side expired status');
        expireTacticalPanzerblinde('player');check(p.panzerblindePhasesRemaining===1,'first own phase expiry');
        appData=JSON.parse(JSON.stringify(appData));expireTacticalPanzerblinde('player');check(appData.squads[0].panzerblindePhasesRemaining===0,'second own phase expiry after serialization');
        // Miss spends a grenade, never blinds. Range, phase and online guards spend nothing.
        const tank=foot('Tank','BeVe');tank.armor={front:20};const grenadier=foot('Grenadier');grenadier.panzerblindeCharges=3;setup([tank],[grenadier]);
        try{rollD10=()=>1;const shot=runTacticalAIAction(grenadier,0,'panzerblinde');check(shot.ok && !tank.panzerblindePhasesRemaining,'miss applied status');}finally{rollD10=old10;}
        check(grenadier.panzerblindeCharges===2,'miss did not consume charge');
        appData.map.activeSide='player';check(!runTacticalAIAction(grenadier,0,'panzerblinde').ok,'wrong phase accepted');
        appData.map.activeSide='enemy';appData.campaign.online=true;check(!runTacticalAIAction(grenadier,0,'panzerblinde').ok,'online AI accepted');appData.campaign.online=false;
        // Player button is the same target/preview/confirm/dispatch path, not a log-only card.
        const thrower=foot('Player grenadier','BeVe'),enemyTank=foot('Enemy tank');thrower.panzerblindeCharges=1;enemyTank.armor={front:20};
        setup([thrower],[enemyTank],'player',{player:['5,5'],enemy:['6,5']});
        usePanzerblinde();check(appData.map.pendingMapAttack?.type==='panzerblinde','card did not open target selection');
        const grenadePreview=buildMapAttackPreview(0,0,'panzerblinde');check(grenadePreview.ok && grenadePreview.cost===getActionCost(thrower,'special'),'grenade preview/cost mismatch');
        try{rollD10=()=>10;mapPickTarget(0);}finally{rollD10=old10;}
        check(thrower.panzerblindeCharges===0 && enemyTank.panzerblindePhasesRemaining===2 && getAP(0)===20-grenadePreview.cost,'player grenade effect/cost mismatch');
        // Out-of-range refusal never spends charge or AP.
        thrower.panzerblindeCharges=1;enemyTank.panzerblindePhasesRemaining=0;
        appData.map.grid['6,5'].enemySquadIds=[];appData.map.grid['10,5'].enemySquadIds=[0];enemyTank.hexPos=[10,5];
        const beforeRefusal=getAP(0);usePanzerblinde();mapPickTarget(0);
        check(thrower.panzerblindeCharges===1 && getAP(0)===beforeRefusal,'range refusal spent grenade/AP');
        // Squad first aid, same paid handler for both sides, no resurrection or enemy healing.
        const wounded=foot('Wounded');wounded.fighters=[{name:'w1',hp:1,maxHp:3},{name:'w2',hp:1,maxHp:3},{name:'dead',hp:0,maxHp:3}];const foe=foot('Foe','BeVe');foe.fighters[0].hp=1;
        setup([foe],[wounded]);wounded.tacticalAP=4;const heals=tacticalEnemyAI.runPhase();
        check(wounded.fighters[0].hp===3 && wounded.fighters[1].hp===3 && wounded.fighters[2].hp===0,'squad heal failed');
        check(wounded.tacticalAP===0 && heals.heals===1 && foe.fighters[0].hp===1,'squad heal AP/side mismatch');
        wounded.fighters[0].hp=1;wounded.tacticalAP=4;tacticalEnemyAI.runPhase();check(wounded.fighters[0].hp===1,'second squad heal in same battle');
        // HQ morale is useful, once per battle, and affects only its own side.
        const hq=foot('Штаб взвода','BeVe');applyCardToPlatoon({name:'Geen Duibreed Terug!'},'BeVe',{name:'HQ owner'},[hq],[],{initial:true,side:'enemy'});hq.fighters[0].isCommander=true;
        const ally=foot('Союзник','BeVe'),foe2=foot('Enemy','A.I.R.F.');setup([foe2],[hq,ally],'enemy',{player:['18,5'],enemy:['5,5','5,6']});
        hq.currentMorale=60;ally.currentMorale=50;foe2.currentMorale=40;
        const moraleStats=tacticalEnemyAI.runPhase();check(hq.currentMorale===80 && ally.currentMorale===70 && foe2.currentMorale===40,'morale crossed sides/mismatch '+JSON.stringify({hq:hq.currentMorale,ally:ally.currentMorale,foe:foe2.currentMorale,moraleStats}));
        check(moraleStats.morale===1 && !tacticalGeenDuibreedStatus(hq).ok,'HQ ability not consumed');
        // AI dash is a real adjacent movement with occupancy/terrain/contact rules and phase debt.
        const runner=foot('Штурмовое отделение');applyCardToPlatoon({name:'Адреналин'},runner.faction,{name:'Runner owner'},[runner],[],{initial:true,side:'enemy'});runner.tacticalAP=0;
        const far=foot('Visible target','BeVe');setup([far],[runner],'enemy',{player:['7,5'],enemy:['5,5']});runner.tacticalAP=0;
        const dashStats=tacticalEnemyAI.runPhase();check(dashStats.dashes===1 && hexGridDistance(5,5,...runner.hexPos)===1,'AI dash did not move exactly one hex');
        check(runner.adrenalineApPenaltyPending && runner.tacticalAP===0 && tacticalAdrenalineUsedThisBattle(runner),'dash consumption/AP mismatch');
        check(!tacticalEnemyAI.tryAdrenalineStep(runner,0,{moves:0}),'second dash accepted');
        const beforeAP=getMaxAP(runner);resetTacticalEnemyPhaseAP();check(runner.tacticalAP===Math.max(0,beforeAP-4) && !runner.adrenalineApPenaltyPending,'next phase debt not paid');
        resetTacticalEnemyPhaseAP();check(runner.tacticalAP===beforeAP,'debt repeated');
        return {guns:summaries,panzer:stats.attacks,heals:heals.heals,morale:moraleStats.morale,dashes:dashStats.dashes};
      });
      console.log('PASS v13.222 '+viewport.width+': '+JSON.stringify(result));
      assert.deepEqual(errors,[]);await browser.close();browser=null;
    }
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
