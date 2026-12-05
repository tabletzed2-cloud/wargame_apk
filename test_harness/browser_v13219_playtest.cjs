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
      await page.evaluate(()=>{
        setCampaignTutorialEnabled(false);showOnlyAppScreen('battleApp');
        appData.currentBattleId=null;appData.campaign.active=false;appData.campaign.online=false;
        currentTurn=1;TACTICAL_MAP_SIZE=20;inStandaloneBattle=true;
        const foot={name:'Стрелки',faction:'BeVe',hexPos:[5,5],fighters:[{name:'Стрелок',hp:3,maxHp:3,weapon:getFactionWeapons('BeVe')[0].name}],baseMorale:100,currentMorale:100,tacticalMoraleScaleVersion:1,ammoSmall:30,grenades:4,effects:{}};
        appData.squads=[foot];appData.map={grid:{},centers:[],mode:'view',zoomLevel:1,baseHexSize:20,enemySquads:[],selectedMoveSquadIdx:0,activeSide:'player'};
        for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
        appData.map.grid['5,5'].squadIds=[0];appData.modifiers=[];currentSquad=foot;currentSquadIndex=0;actionPoints={0:{ap:20,maxAp:20}};
        // v13.239: подготовка идёт по шагам мастера; добавление врага из шаблона — инструмент песочницы.
        appData._standaloneSetup={attackerSide:'player',entryDirs:['W'],step:'placement'};
        showHexEditorMapTab();initMap();updateUI();renderStandaloneSetupPanel();redrawMap();refreshPlayerInterface();
        const sandbox=document.getElementById('playerTacticalSandboxToggle');sandbox.checked=true;sandbox.dispatchEvent(new Event('change'));
      });
      await page.waitForFunction(()=>document.body.classList.contains('player-tactical'));
      assert(await page.locator('#standaloneEnemyRoster').isVisible(),'roster is in the live sidebar, not hidden in tools');
      await page.locator('#standaloneEnemyTemplate').selectOption('0');
      await page.getByRole('button',{name:'➕ Добавить врага',exact:true}).click();
      assert.equal(await page.evaluate(()=>appData.map.enemySquads.length),1);
      assert.equal(await page.evaluate(()=>JSON.stringify(appData.templates[0].fighters)===JSON.stringify(appData.map.enemySquads[0].fighters)),true);
      await page.evaluate(()=>{
        appData.map.grid['7,5'].enemySquadIds=[0];appData.map.enemySquads[0].hexPos=[7,5];
        standaloneAddEnemyTemplate(1);appData.map.grid['8,5'].enemySquadIds=[1];appData.map.enemySquads[1].hexPos=[8,5];
      });
      await page.locator('#standaloneEnemyRoster button').filter({hasText:'Убрать'}).first().click();
      assert.equal(await page.evaluate(()=>appData.map.enemySquads.length),1);
      assert.equal(await page.evaluate(()=>appData.map.grid['7,5'].enemySquadIds.length),0);
      assert.equal(await page.evaluate(()=>appData.map.grid['8,5'].enemySquadIds[0]),0,'removal reindexes map references');
      // Selection names are text, not HTML, including the previously unsafe legacy dropdown.
      await page.evaluate(()=>{appData.map.enemySquads[0].name='Enemy <img src=x onerror="window.rosterXSS=1">';renderStandaloneEnemyRoster();updateEnemySquadDropdown();});
      assert.equal(await page.locator('#standaloneEnemyRoster img, #enemySquadToPlace img').count(),0);
      assert.equal(await page.evaluate(()=>window.rosterXSS||0),0);
      await page.evaluate(()=>{appData.map.enemySquads[0].name='Enemy';appData.squads[0].fighters[0].isAway=true;appData.squads[0].fighters[0].turnsToReturn=3;appData.squads[0].fighters[0].ammoRun={hex:'6,5',stage:'outbound'};redrawMap();refreshPlayerInterface();});
      assert.match(await page.locator('#playerAmmoRunners').innerText(),/6,5.*за БК.*3 своих фаз/);
      await page.evaluate(()=>{appData.squads[0].fighters[0].ammoRun.blocked=true;refreshPlayerInterface();});
      assert.match(await page.locator('#playerAmmoRunners').innerText(),/срок неизвестен/);
      await page.evaluate(()=>{appData.campaign.online=true;});
      assert.equal(await page.evaluate(()=>standaloneAddEnemyTemplate(0)),false,'online cannot edit the enemy roster');
      await page.evaluate(()=>{appData.campaign.online=false;standaloneStartBattle();});
      assert.equal(await page.evaluate(()=>standaloneAddEnemyTemplate(0)),false,'started battle cannot edit the setup roster');
      await page.evaluate(()=>{const sandbox=document.getElementById('playerTacticalSandboxToggle');sandbox.checked=false;sandbox.dispatchEvent(new Event('change'));setCampaignTutorialEnabled(false);quickStartCampaign();});
      await page.waitForFunction(()=>document.body.classList.contains('player-op'));
      // Actual transition handler + actual operational hex selector, not a mocked
      // destination: one section remains -> stay; last section exits -> move once.
      const exit = await page.evaluate(()=>{
        const c=appData.campaign, unit=c.opUnits.find(u=>!u.isDestroyed&&!isStaticOpUnit(u)&&u.squads&&u.squads.length);
        unit.col=5;unit.row=5;unit.isInBattle=true;unit.inBattleId='exit219';unit.ap=4;
        c.enemyOpUnits=[];
        for(let r=3;r<=7;r++)for(let col=3;col<=7;col++)c.opMapGrid[col+','+r]=['grass'];
        const copy=()=>({name:'Exit test',opUnitName:unit.name,faction:unit.faction||'BeVe',fighters:[{name:'Rifle',hp:3,maxHp:3}],currentMorale:100,baseMorale:100,tacticalMoraleScaleVersion:1,effects:{}});
        const a=copy(),b=copy();b.name='Exit test 2';appData.squads=[a,b];
        appData.map={grid:{'0,0':{squadIds:[0],enemySquadIds:[],markers:[]},'1,0':{squadIds:[1],enemySquadIds:[],markers:[]}},enemySquads:[],mode:'view',activeSide:'player',centers:[]};
        const dest={col:4,row:5},dir=opDirectionBetween(5,5,dest.col,dest.row);
        const battle={id:'exit219',hexKey:'5,5',retreatExitDir:dir,playerSquads:[],enemySquads:[],playerUnitNames:[unit.name],enemyUnitNames:[],activeSide:'player'};
        c.activeBattles=[battle];appData.currentBattleId=battle.id;currentSquad=a;currentSquadIndex=0;
        tacticalRetreatUnit(a,'player',0,'command');
        const first=[unit.col,unit.row,unit.isInBattle];
        tacticalRetreatUnit(b,'player',1,'command');
        const last=[unit.col,unit.row,unit.isInBattle];
        applyTacticalRetreatConsequences(battle);
        const repeat=[unit.col,unit.row];
        appData.currentBattleId=null;c.activeBattles=[];currentSquad=null;appData.squads=[];
        return {first,last,repeat};
      });
      assert.deepEqual(exit,{first:[5,5,true],last:[4,5,false],repeat:[4,5]});
      await page.evaluate(()=>{
        const c=appData.campaign;c.opSetupStage='orders';hardMode.enabled=true;placementLocked=true;
        const idx=c.opUnits.findIndex(u=>u.col!=null&&!u.isDestroyed&&u.type!=='battalion_hq');c.selectedOpUnit=c.opUnits[idx];
        hardMode.orders=[{id:219,type:'move',fromUnitId:0,toUnitId:idx,targetHex:'5,5',status:'active',waypoints:[],turnIssued:1}];hardMode.pendingOrders=[];
        c.lastTacticalBattleReport={result:'victory',sides:{player:{squads:[],initial:0,losses:0},enemy:{squads:[],initial:0,losses:0}}};
        c.hexOverlays={'5,5':{trenchPoints:2,prepPoints:1,hexEdits:{},placedByMe:true}};
        renderHexEditsPanel();refreshPlayerInterface();
      });
      await page.locator('#playerStageButton').click();
      assert.equal(await page.locator('#playerOpDrawer').getAttribute('data-panel'),'orders');
      assert(await page.locator('#ordersContainer').isVisible());
      assert.match(await page.locator('#ordersContainer').innerText(),/Показаны приказы выбранного взвода/);
      assert.match(await page.locator('#ordersContainer').innerText(),/Выполняется/);
      await page.locator('#playerOpDrawerClose').click();
      await page.locator('#playerLastBattleReport').click();
      assert(await page.locator('#tacticalBattleResultOverlay').isVisible());
      assert.match(await page.locator('#tacticalBattleResultOverlay').innerText(),/Нет подходящих пар/);
      await page.evaluate(()=>closeTacticalBattleResult());
      assert(await page.locator('#playerReadyWork').isVisible());
      await page.locator('#playerReadyWorkTitle').click();
      assert(await page.locator('#opHexEditsPanel button').first().isVisible(),'completed works available without an automatic popup');
      await page.locator('#playerReadyWorkTitle').click();
      await page.evaluate(()=>{opOpenCommandMenu();refreshPlayerInterface();});
      const menu=await page.locator('#opCommandMenu').boundingBox();
      assert(menu&&menu.height<=viewport.height*.49,'command menu leaves the majority of map height visible');
      assert(menu.x>=0&&menu.x+menu.width<=viewport.width&&menu.y>viewport.height*.25);
      await page.screenshot({path:`node_modules/ui-13219-${viewport.width}.png`});
      assert.deepEqual(errors,[]);
      await browser.close();browser=null;
    }
    console.log('PASS browser v13.219: mobile/desktop standalone roster add/remove/reindex and online/start guards, safe names, runner position/blocked ETA, real selected-order drawer, persistent report/no-merge explanation, ready works and compact commands.');
  } finally {if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
