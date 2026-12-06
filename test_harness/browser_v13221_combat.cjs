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
      const audit=await page.evaluate(()=>{
        setCampaignTutorialEnabled(false);quickStartCampaign();autoPlaceEnemyUnits();
        const c=appData.campaign;c.active=true;
        const before=c.enemyOpUnits.map(u=>({name:u.name,ammo:(u.squads||[]).reduce((n,s)=>n+(Number(s.ammoSmall)||0),0)}));
        const assigned=operationalAIEnsureEnemyCards();
        const roster=c.enemyOpUnits.filter(u=>u.cardSelection?.cards?.length).map(u=>({name:u.name,cards:u.cardSelection.cards.map(x=>x.name),ammoBefore:before.find(x=>x.name===u.name)?.ammo,ammoAfter:(u.squads||[]).reduce((n,s)=>n+(Number(s.ammoSmall)||0),0),thermite:(u.squads||[]).reduce((n,s)=>n+(Number(s.thermiteCharges)||0),0),ROKS:(u.squads||[]).filter(s=>s.effects?.flamethrower?.charges>0).length,ipp:(u.squads||[]).flatMap(s=>s.fighters||[]).filter(f=>f.hasIPP).length}));
        const secondAssignment=operationalAIEnsureEnemyCards();
        const own=c.opUnits.find(u=>u.type==='infantry_platoon'),enemy=c.enemyOpUnits.find(u=>u.type==='infantry_platoon');
        own.col=8;own.row=12;enemy.col=8;enemy.row=12;
        const cleanOwn=getCardDefinitionByName('Чистое оружие',own.faction), cleanEnemy=getCardDefinitionByName('Чистое оружие',enemy.faction);
        applyCardToPlatoon(cleanOwn,own.faction,own,own.squads,[],{initial:true});
        applyCardToPlatoon(cleanEnemy,enemy.faction,enemy,enemy.squads,[],{initial:true});
        own.cardSelection={done:true,cards:[{name:'Чистое оружие',faction:own.faction}],targets:{}};
        enemy.cardSelection={done:true,cards:[{name:'Чистое оружие',faction:enemy.faction},{name:'Дополнительный паек',faction:enemy.faction}],targets:{}};
        c.activeBattles=[];startTacticalBattle([own],[enemy]);const b=c.activeBattles[0];if(!b)throw Error('battle not created');switchToBattle(b.id);
        const p=appData.squads.find(s=>s.opUnitName===own.name),e=appData.map.enemySquads.find(s=>s.opUnitName===enemy.name);
        renderActiveEffects();if(document.getElementById('activeCardsList').textContent.includes('Дополнительный паек'))throw Error('enemy cards leaked in player effects panel');
        const scoped={enemyMoraleBonus:cardMoraleTotalForSquad(e), playerMoraleBonus:cardMoraleTotalForSquad(p), playerNamed:p.appliedCards.includes('Чистое оружие'),enemyNamed:e.appliedCards.includes('Чистое оружие'),playerEffective:getScopedActiveCardsForSquad(p).map(c=>c.name),enemyEffective:getScopedActiveCardsForSquad(e).map(c=>c.name),enemyRawActive:appData.activeCards.filter(c=>c.opUnitName===enemy.name).map(c=>c.name)};
        return {assigned,secondAssignment,roster,scoped};
      });
      audit.activeEffects=await page.evaluate(()=>{
        const stock=JSON.parse(JSON.stringify(appData.campaign.enemyOpUnits.find(u=>/Саперный взвод/.test(u.name))));
        const eligible=operationalAICardEligible(stock);
        appData.currentBattleId=null;appData.campaign.active=false;appData.campaign.activeBattles=[];appData.activeCards=[];appData.modifiers=[];currentTurn=1;TACTICAL_MAP_SIZE=20;
        const setup=(target,enemy)=>{
          appData.squads=[target];appData.map={grid:{},centers:[],enemySquads:[enemy],mode:'view',activeSide:'enemy',attackerSide:'enemy',mapSize:20,baseHexSize:20,zoomLevel:1};
          for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
          appData.map.grid['6,5'].squadIds=[0];appData.map.grid['5,5'].enemySquadIds=[0];target.hexPos=[6,5];enemy.hexPos=[5,5];
          enemy.tacticalAP=30;enemy.ammoSmall=0;enemy.ammoOrdnance=0;enemy.grenades=0;enemy.currentMorale=enemy.baseMorale=100;enemy.hidden=false;enemy.detected=true;enemy.effects=enemy.effects||{};enemy.actionsThisTurn={};
          target.detected=true;target.hidden=false;target.currentMorale=target.baseMorale=1000;actionPoints={};currentSquad=target;currentSquadIndex=0;
        };
        const makeTarget=armor=>({name:armor?'Test armored target':'Test infantry target',faction:'BeVe',fighters:[{name:'defender',hp:1000,maxHp:1000}],armor:armor?{front:1000,side:1000,rear:1000}:null,crewInstances:[],grenades:0,ammoSmall:0});
        const sapper=JSON.parse(JSON.stringify(stock.squads.find(s=>/Сап[её]рное отделение/i.test(s.name))));
        if(!sapper)throw Error('no stock sapper squad');
        const thermite=getCardDefinitionByName('Термитный заряд','A.I.R.F.');applyCardToPlatoon(thermite,'A.I.R.F.',stock,[sapper],[],{initial:true});
        const armor=makeTarget(true);setup(armor,sapper);const thermiteBefore=sapper.thermiteCharges;const thermitePick=tacticalEnemyAI.selectShot(sapper,0)?.id;
        const oldD6=rollD6;let thermitePhase;
        try {rollD6=()=>2;thermitePhase=tacticalEnemyAI.runPhase();}finally{rollD6=oldD6;}
        const flameSapper=JSON.parse(JSON.stringify(stock.squads.find(s=>/Сап[её]рное отделение/i.test(s.name))));
        const flame=getCardDefinitionByName('Ранцевый огнемёт РОКС-3','A.I.R.F.');applyCardToPlatoon(flame,'A.I.R.F.',stock,[flameSapper],[],{initial:true});
        if(!flameSapper.effects?.flamethrower)throw Error(JSON.stringify({flame,flameSapper}));
        const foot=makeTarget(false);setup(foot,flameSapper);const flameBefore=flameSapper.effects.flamethrower.charges,flamePick=tacticalEnemyAI.selectShot(flameSapper,0)?.id;
        const flamePhase=tacticalEnemyAI.runPhase();
        const wounded={name:'Стрелковое отделение test IPP',faction:'A.I.R.F.',fighters:[{name:'wounded',hp:2,maxHp:3,hasIPP:true}],crewInstances:[]};
        const remote=makeTarget(false);setup(remote,wounded);appData.map.grid['6,5'].squadIds=[];appData.map.grid['18,5'].squadIds=[0];remote.hexPos=[18,5];remote.detected=false;
        appData.campaign.online=true;if(tacticalUseFighterIPP(wounded,0,{side:'enemy',ai:true,index:0}))throw Error('online AI healed');
        appData.campaign.online=false;appData.map.activeSide='player';if(tacticalUseFighterIPP(wounded,0,{side:'enemy',ai:true,index:0}))throw Error('wrong phase AI healed');
        appData.map.activeSide='enemy';const ippPhase=tacticalEnemyAI.runPhase();
        return {stockSapper:{type:stock.type,name:stock.name,eligible},thermite:{before:thermiteBefore,after:sapper.thermiteCharges,pick:thermitePick,attacks:thermitePhase.attacks,targetDestroyed:!!armor.isDestroyed},flame:{before:flameBefore,after:(flameSapper.effects.flamethrower?.charges||0),pick:flamePick,attacks:flamePhase.attacks,targetHP:foot.fighters[0].hp},IPP:{hpAfterPhase:wounded.fighters[0].hp,stillAvailable:wounded.fighters[0].hasIPP,stats:ippPhase}};
      });
      assert.equal(audit.activeEffects.stockSapper.eligible,true);
      assert.equal(audit.activeEffects.thermite.pick,'thermite');assert(audit.activeEffects.thermite.after<audit.activeEffects.thermite.before);assert(audit.activeEffects.thermite.targetDestroyed);
      assert.equal(audit.activeEffects.flame.pick,'flamethrower');assert(audit.activeEffects.flame.after<audit.activeEffects.flame.before);assert(audit.activeEffects.flame.targetHP<1000);
      assert.equal(audit.activeEffects.IPP.hpAfterPhase,3);assert.equal(audit.activeEffects.IPP.stillAvailable,false);
      console.log('PASS campaign cards: '+audit.assigned+' assignments; scoped clean weapon/ration, thermite/ROKS and IPP phases verified.');
      assert(audit.roster.some(u=>/Саперный взвод/.test(u.name) && u.cards.includes('Термитный заряд') && u.ROKS>0 && u.thermite>0));
      assert.equal(audit.secondAssignment,0);
      assert(audit.roster.some(u=>u.cards.includes('Двойной БК') && u.ammoAfter===u.ammoBefore*2));
      assert.equal(audit.scoped.enemyMoraleBonus,10); assert.equal(audit.scoped.playerMoraleBonus,0);
      assert(audit.scoped.playerEffective.includes('Чистое оружие'));
      assert(audit.scoped.enemyNamed && audit.scoped.enemyEffective.includes('Чистое оружие'),'enemy scoped card is effective');
      await page.reload({waitUntil:'load'});
      await page.evaluate(()=>{
        setCampaignTutorialEnabled(false);showOnlyAppScreen('battleApp');
        appData.currentBattleId=null;appData.campaign.active=false;appData.campaign.online=false;appData.campaign.activeBattles=[];
        currentTurn=1;TACTICAL_MAP_SIZE=20;inStandaloneBattle=true;appData.activeCards=[];appData.modifiers=[];appData.combatReports=[];
        const foot=(name,col,faction)=>({name,faction,hexPos:[col,5],fighters:[{name:'Стрелок',hp:80,maxHp:80,weapon:getFactionWeapons(faction)[0].name}],baseMorale:100,currentMorale:100,tacticalMoraleScaleVersion:1,ammoSmall:300,grenades:4,effects:{},detected:true});
        appData.squads=[foot('Стрелки',5,'BeVe')];appData.map={grid:{},centers:[],mode:'view',zoomLevel:1,baseHexSize:20,enemySquads:[foot('Цель',6,'A.I.R.F.')],selectedMoveSquadIdx:0,activeSide:'player'};
        for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
        appData.map.grid['5,5'].squadIds=[0];appData.map.grid['6,5'].enemySquadIds=[0];currentSquad=appData.squads[0];currentSquadIndex=0;actionPoints={0:{ap:20,maxAp:20}};
        setCombatDetailedReports(false);showHexEditorMapTab();initMap();updateUI();redrawMap();refreshPlayerInterface();
      });
      await page.waitForFunction(()=>document.body.classList.contains('player-tactical'));
      // §2.4: weapon picker lives inside a collapsed <details>; expand it first.
      const details = page.locator('.combat-range-picker');
      if (await details.count()) {
        if (!await details.locator('[open]').count()) await details.locator('summary').click();
      }
      assert(await page.getByLabel('Оружие для контура дальности').isVisible());
      const predicted=await page.evaluate(()=>{
        const s=currentSquad,p=combatWeaponProfiles(s,'smallArms')[0],distance=p.range+4;
        const facts=combatDistanceFacts(s,appData.map.enemySquads[0],'smallArms',distance);
        if(!facts.join(' ').includes('−2'))throw Error('missing exact range modifier '+facts);
        const snap=JSON.stringify(appData); const oldRandom=Math.random;Math.random=()=>{throw Error('presentation rolled RNG');};
        try {combatDistanceFacts(s,appData.map.enemySquads[0],'smallArms',distance);combatRangeHexes(s,p,getBattleSquadHex(appData.map.grid,0,false));}
        finally{Math.random=oldRandom;}
        if(snap!==JSON.stringify(appData))throw Error('presentation mutated game');
        return facts;
      });
      await page.locator('#battleMapActionPanel button[onclick="mapAction(\'smallArms\')"]').click();
      await page.locator('#battleMapActionPanel button[onclick="mapPreviewTarget(0)"]').click();
      assert.match(await page.locator('#attackPreviewFacts').innerText(),/штраф за дальность/);
      await page.locator('#attackPreviewConfirm').click();
      assert(await page.locator('#attackPreviewDialog').isHidden(),'pre-shot confirmation is not mistaken for the post-shot report');
      assert.equal(await page.locator('#combatReportDialog[open], .shoot-result-modal').count(),0,'quiet mode never requires accepting the result');
      assert.equal(await page.evaluate(()=>appData.combatReports.length),1);
      await page.locator('#playerTacticalMore').click();
      await page.locator('#playerTacticalDrawer [data-combat-detail-toggle]').check();
      assert.equal(await page.evaluate(()=>combatDetailedReportsEnabled()),true);
      await page.locator('#playerTacticalDrawer').getByRole('button',{name:'Журнал атак / подробности',exact:true}).click();
      assert(await page.locator('#combatReportDialog').isVisible());
      let rect=await page.locator('#combatReportDialog').boundingBox();
      assert(rect.x>=0 && rect.x+rect.width<=viewport.width && rect.y>=0 && rect.y+rect.height<=viewport.height,'history fits screen');
      await page.locator('#combatReportDialog').getByRole('button',{name:'Закрыть',exact:true}).click();
      await page.evaluate(()=>{
        showShootResultModal({shooterName:'<img src=x onerror="window.reportXSS=1">',targets:'Цель',distance:3,shots:5,hits:2,damage:2,killed:0,spentAP:0});
      });
      assert(await page.locator('#combatReportDialog').isVisible(),'opt-in automatically opens details');
      assert.equal(await page.locator('#combatReportDialog img').count(),0,'report names are text, not HTML');
      assert.match(await page.locator('#combatReportDialog').innerText(),/Затраты ОД: 0/);
      await page.screenshot({path:`node_modules/ui-combat-report-${viewport.width}.png`});
      await page.keyboard.press('Escape');
      await page.evaluate(()=>{
        setCombatDetailedReports(false);
        showAtShootResultModal({shooterName:'ПТО',distance:3,hits:1,penetrations:1,destroyed:0,details:[{vehicle:'tank',penetration:30,armor:20}]});
      });
      assert(await page.locator('#combatReportDialog').isHidden(),'PTO report is also quiet');
      await page.evaluate(()=>{
        // A real 82mm crew uses the hard maximum of four hexes, not the catalogue range.
        const entry=Object.entries(appData.factions).flatMap(([faction,data])=>(data.crewWeapons||[]).map(weapon=>({faction,weapon}))).find(x=>x.weapon.type==='mortar' && /82/.test(x.weapon.name));
        if(!entry)throw Error('no 82mm mortar definition');
        currentSquad.name='Миномётный расчёт 82мм';currentSquad.faction=entry.faction;currentSquad.ammoOrdnance=20;
        currentSquad.fighters=Array.from({length:5},(_,i)=>({name:'Расчёт '+i,hp:3,maxHp:3}));
        currentSquad.crewInstances=[{weaponName:entry.weapon.name,uniqueKey:'range-test',fighterIndices:[0,1,2,3,4],active:true,deployed:true}];
        appData.map.pendingMapAttack=null;combatRangeSelection={squad:null,key:null};redrawMap();
        const profile=selectedCombatRangeProfile(currentSquad),origin=getBattleSquadHex(appData.map.grid,0,false),keys=combatRangeHexes(currentSquad,profile,origin);
        if(profile.range!==4 || !keys.has('9,5') || keys.has('10,5'))throw Error('incorrect mortar boundary');
        let strokes=0;const ctx={save(){},restore(){},setLineDash(v){if(!v.length)throw Error('range must be dashed');},beginPath(){},moveTo(){},lineTo(){},stroke(){strokes++;},fill(){throw Error('range must not be filled');}};
        drawSelectedWeaponRange(ctx,20);if(!strokes)throw Error('range not drawn');
        const original=combatRangeHexes(currentSquad,profile,origin);
        appData.map.enemySquads.push({name:'Secret enemy',hidden:true,hexPos:[8,8]});
        if(JSON.stringify([...original])!==JSON.stringify([...combatRangeHexes(currentSquad,profile,origin)]))throw Error('range leaks hidden enemies');
        appData.map.enemySquads.pop();
        const oldName=currentSquad.name;
        currentSquad.name='ДОТ Bosh';currentSquad.weaponSectors={'0':'e'};
        const sectorKeys=combatRangeHexes(currentSquad,profile,origin);
        if(!sectorKeys.has('9,5') || sectorKeys.has('1,5'))throw Error('range ignored configured DOT sector');
        currentSquad.name=oldName;delete currentSquad.weaponSectors;
      });
      await page.locator('#playerTacticalDrawer').getByRole('button',{name:'Закрыть панель',exact:true}).click();
      assert.match(await page.locator('#battleMapActionPanel').innerText(),/максимальная: 4 гекс/);
      await page.screenshot({path:`node_modules/ui-mortar-range-${viewport.width}.png`});
      await page.evaluate(()=>{actionPoints[0].ap=0;redrawMap();});
      assert.match(await page.locator('#battleMapActionPanel').innerText(),/Нужно .*ОД, доступно 0/,'disabled reason is visible without hovering');
      await page.evaluate(()=>setCombatDetailedReports(true));
      await page.reload({waitUntil:'load'});
      assert.equal(await page.evaluate(()=>combatDetailedReportsEnabled()),true,'preference survives reload');
      assert(await page.evaluate(()=>appData.combatReports.length>=3),'report history survives saved reload');
      await page.evaluate(()=>setCombatDetailedReports(false));
      assert.equal(await page.evaluate(()=>window.reportXSS||0),0);
      console.log(`PASS combat feedback/range UI ${viewport.width}: quiet/opt-in/history, safe text, real shot, unchanged pre-shot confirmation, exact penalties, 82mm dashed boundary, touch reasons, reload.`);
      assert.deepEqual(errors,[]);
      await browser.close();browser=null;
    }
  } finally {if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
