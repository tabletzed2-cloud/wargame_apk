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
      page.on('pageerror',e=>errors.push(e.message)); page.on('dialog',d=>d.type()==='confirm'?d.accept():d.dismiss());page.on('console',m=>{if(m.type()==='warning')console.log('BROWSER WARN:',m.text());});
      await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'load'});
      await page.evaluate(()=>{setCampaignTutorialEnabled(false);selectedFaction='BeVe';openBattle();});
      await page.waitForFunction(()=>document.getElementById('battleBuilderSearch'));
      assert.equal(await page.evaluate(()=>document.body.classList.contains('player-tactical')),false,'first entry must not lock the page as a hidden map');
      const scroll=await page.evaluate(()=>{window.scrollTo(0,document.body.scrollHeight);return {y:scrollY,height:document.documentElement.scrollHeight,viewport:innerHeight};});
      assert(scroll.y>0 && scroll.height>scroll.viewport,'roster page scrolls without tab workaround');
      await page.locator('#battleBuilderCategory').selectOption('Пехота');
      await page.locator('#battleBuilderSearch').fill('1-й взвод');
      const before=await page.evaluate(()=>appData.squads.length);
      await page.locator('#battleBuilderCatalog button').first().click();
      assert(await page.evaluate(n=>appData.squads.length>n,before));
      assert.equal(await page.locator('#battleBuilderSearch').inputValue(),'1-й взвод','search does not reset after adding');
      assert.equal(await page.evaluate(()=>battleBuilderUnits('player').length),1);
      if(viewport.width<640){
        await page.locator('.battle-builder-pane-buttons button[data-pane="force"]').click();
        assert(await page.locator('#battleBuilderForce').isVisible());assert(!(await page.locator('#battleBuilderCatalog').isVisible()));
        await page.locator('.battle-builder-pane-buttons button[data-pane="catalog"]').click();
      }
      await page.locator('#battleBuilderSide').selectOption('enemy');
      await page.locator('#battleBuilderSearch').fill('');
      assert.equal(await page.locator('#battleBuilderFaction').inputValue(),'A.I.R.F.');
      await page.locator('#battleBuilderCatalog button').first().click();
      assert.equal(await page.evaluate(()=>battleBuilderUnits('enemy').length),1);
      // Card choices are on one owner only, existing effects and once-only assignment.
      await page.locator('#battleBuilderSide').selectOption('player');
      if(viewport.width<640)await page.locator('.battle-builder-pane-buttons button[data-pane="force"]').click();
      await page.evaluate(()=>{window.beforeCards={player:battleBuilderUnits('player')[0].squads[0].ammoSmall,enemy:appData.map.enemySquads[0].ammoSmall};});
      await page.locator('#battleBuilderForce').getByRole('button',{name:'Выбрать карты взвода',exact:true}).first().click();
      // v13.226: карточки визуальные (как в кампании) — выбор тапом по карточке, подсветка .selected.
      await page.locator('.battle-builder-dialog .card-item[data-name="Двойной БК"]').click();
      assert.equal(await page.locator('.battle-builder-dialog input[value="Двойной БК"]').isChecked(),true);
      assert(await page.locator('.battle-builder-dialog .card-item[data-name="Двойной БК"]').evaluate(el=>el.classList.contains('selected')));
      await page.locator('.battle-builder-dialog').getByRole('button',{name:'Закрепить карты',exact:true}).click();
      await page.waitForFunction(()=>battleBuilderUnits('player')[0].cardSelection?.done);
      assert.equal(await page.evaluate(()=>battleBuilderUnits('player')[0].squads[0].ammoSmall===beforeCards.player*2 && appData.map.enemySquads[0].ammoSmall===beforeCards.enemy),true);
      assert.equal(await page.evaluate(()=>{try{battleBuilderValidateCards(battleBuilderUnits('player')[0],'player',['Двойной БК']);return false;}catch(e){return true;}}),true);
      await page.evaluate(()=>{window.rosterNames={own:appData.squads.map(s=>s.name),enemy:appData.map.enemySquads.map(s=>s.name)};/* v13.239: шаг мастера «Карта» */standaloneWizardGo('map');refreshPlayerInterface();});
      await page.waitForFunction(()=>document.body.classList.contains('player-tactical'));
      assert(await page.locator('#repoMapLoadPanel').isVisible(),'map list is normal preparation, not sandbox');
      await page.waitForFunction(()=>document.getElementById('repoMapSelect').options.length>2);
      const loaded=await page.evaluate(async()=>{
        appData.squads[0].hexPos=[0,0];appData.map.grid['0,0'].squadIds=[0];
        await loadMapFromRepo();window.repoTerrain=deepCloneGameData(appData.map.grid);return {own:appData.squads.map(s=>s.name),enemy:appData.map.enemySquads.map(s=>s.name),count:Object.keys(appData.map.grid).length,file:appData.map.terrainFile,old:rosterNames};
      });
      assert.deepEqual(loaded.own,loaded.old.own);assert.deepEqual(loaded.enemy,loaded.old.enemy);assert(loaded.count>0 && loaded.file);
      assert.equal(await page.evaluate(()=>Object.values(appData.map.grid).every(c=>!c.squadIds.length&&!c.enemySquadIds.length)),true,'terrain-only load clears stale occupants');
      assert(await page.locator('button[onclick="setMapMode(\'edit\')"]').isVisible(),'terrain editing available without sandbox');
      await page.locator('button[onclick="setMapMode(\'edit\')"]').click();
      assert.equal(await page.evaluate(()=>appData.map.mode),'edit');
      const stale=await page.evaluate(async()=>{
        const originalFetch=window.fetch, originalMap=appData.map, data=await (await originalFetch(document.getElementById('repoMapSelect').value)).json();
        let release;
        window.fetch=()=>Promise.resolve({ok:true,json:()=>new Promise(resolve=>{release=()=>resolve(data);})});
        try {
          const request=loadMapFromRepo();while(!release)await Promise.resolve();
          document.getElementById('standaloneSetupPanel').style.display='none';release();await request;
          return appData.map===originalMap && appData.map.terrainFile===originalMap.terrainFile;
        }finally{window.fetch=originalFetch;document.getElementById('standaloneSetupPanel').style.display='block';}
      });
      assert(stale,'late map fetch must not bypass the preparation/start gate');
      // No sector fill, including 360-degree mounting; preserve dashed boundaries.
      const sector=await page.evaluate(()=>{
        const tank=deepCloneGameData(appData.templates.find(s=>s.armor && /CL\/39/.test(s.name)));assignUniqueCrewKeys(tank);
        const ops=[];const ctx=new Proxy({}, {get:(o,k)=>k==='canvas'?{width:1000,height:1000}: (...args)=>ops.push([k,...args]),set:(o,k,v)=>{o[k]=v;return true;}});
        appData.map.selectedVehicleFireWeaponKey=null;drawTacticalVehicleSectorLines(ctx,100,100,30,'5,5',tank);return ops;
      });
      assert(sector.some(x=>x[0]==='stroke'));assert(!sector.some(x=>x[0]==='fill'));assert(sector.some(x=>x[0]==='setLineDash' && x[1].length));
      const icons=await page.evaluate(()=>{
        const saved={squads:[1,2,3].map(n=>({name:`Минометный расчёт 82-мм №${n}`,faction:'A.I.R.F.',icon:'images/штаб1.jpg'}))};
        const repaired=repairAirfMortarIcons(saved);repairAirfMortarIcons(saved);return {repaired,paths:saved.squads.map(s=>s.icon)};
      });
      assert.equal(icons.repaired,3);for(const path of icons.paths)assert(fs.existsSync(root+'/'+path));
      assert.deepEqual(await page.evaluate(()=>battleBuilderCatalog('A.I.R.F.').filter(unit=>unit.type==='mortar_battery').map(unit=>unit.squads[0].icon)),icons.paths,'preset clones retain individual numbered icons (v13.227: one catalog entry per mortar)');
      const started=await page.evaluate(()=>{
        appData._standaloneSetup={attackerSide:'player',entryDirs:['W']};
        const ok=standaloneStartBattle();return {ok,own:appData.squads.every(s=>s.hexPos?.length===2),enemy:appData.map.enemySquads.every(s=>s.hexPos?.length===2),editable:standaloneMapEditable(),side:appData.map.activeSide};
      });
      assert.deepEqual(started,{ok:true,own:true,enemy:true,editable:false,side:'player'},'constructed forces deploy on chosen map and start locks preparation');
      assert(!(await page.locator('#battleBuilder').isVisible()));
      // Actual attacking AI must take a paid normal step even when distant fire is legal.
      const ai=await page.evaluate(()=>{
        appData.currentBattleId=null;appData.campaign.active=false;appData.campaign.online=false;currentTurn=1;TACTICAL_MAP_SIZE=20;
        const player=deepCloneGameData(appData.templates.find(s=>s.faction==='BeVe' && /^Пехотное отделение/.test(s.name)));
        const enemy=deepCloneGameData(appData.templates.find(s=>s.faction==='A.I.R.F.' && /^Стрелковое отделение/.test(s.name)));
        appData.squads=[player];appData.map={grid:deepCloneGameData(repoTerrain),centers:[],enemySquads:[enemy],activeSide:'enemy',attackerSide:'enemy',mode:'view',baseHexSize:20,zoomLevel:1};
        Object.values(appData.map.grid).forEach(cell=>{cell.squadIds=[];cell.enemySquadIds=[];});
        player.hexPos=[12,5];enemy.hexPos=[5,5];appData.map.grid['12,5'].squadIds=[0];appData.map.grid['5,5'].enemySquadIds=[0];
        [player,enemy].forEach(s=>{s.detected=true;s.hidden=false;s.tacticalMoraleScaleVersion=1;s.currentMorale=100;s.baseMorale=100;s.actionsThisTurn={};tacticalInitializeSquadMorale(s,appData._tacticalMoraleStandaloneBattleId);});
        enemy.ammoSmall=100;enemy.ammoOrdnance=0;enemy.grenades=0;player.fighters.forEach(f=>{f.hp=100;f.maxHp=100;});enemy.tacticalAP=4;const original=enemy.hexPos.slice();const stats=tacticalEnemyAI.runPhase();return {stats,original,after:enemy.hexPos,ap:enemy.tacticalAP};
      });
      assert(ai.stats.moves>0,'attacker spent entire phase firing without approach');assert.notDeepEqual(ai.original,ai.after);assert(ai.ap<4);
      const defensive = await page.evaluate(()=>{
        // Use a deterministic actual HQ template. `generateBattalion().units.find(type==='hq')`
        // can yield a reconnaissance squad in this fixture after the preceding AI scenario.
        const hqTemplate=appData.templates.find(s=>s.faction==='BeVe'&&s.name==='Штаб взвода №7 Самокатный');
        if(!hqTemplate)throw Error('BeVe HQ template missing');
        const support=deepCloneGameData(hqTemplate);support.name='Штаб взвода №7 Самокатный';support.opUnitType='platoon_hq';
        support.hexPos=[5,5];support.tacticalAP=8;support.detected=true;support.hidden=false;support.currentMorale=100;support.baseMorale=100;support.tacticalMoraleScaleVersion=1;support.ammoSmall=100;
        Object.values(appData.map.grid).forEach(cell=>{cell.enemySquadIds=[];});
        appData.map.enemySquads=[support];appData.map.grid['5,5'].enemySquadIds=[0];appData.map.attackerSide='player';
        const before=support.hexPos.slice();const stats=tacticalEnemyAI.runPhase();return {before,after:support.hexPos,stats,name:support.name,role:tacticalEnemyAI.squadRole(support),hq:typeof tacticalIsHeadquartersSquad==='function'&&tacticalIsHeadquartersSquad(support),bicycle:isBicycleTacticalSquad(support),dismounted:support.dismounted,doctrine:tacticalEnemyAI.chooseDoctrine(support)};
      });
      assert.deepEqual(defensive.before,defensive.after,'defending HQ must retain its position: '+JSON.stringify(defensive));assert.equal(defensive.stats.moves,0);
      // Save/reload keeps constructor ownership/cards, and custom image edits are untouched.
      await page.evaluate(()=>{persistAppData(appData);});
      await page.reload({waitUntil:'load'});
      assert.equal(await page.evaluate(()=>appData._battleBuilder.player[0].cardSelection.cards[0].name),'Двойной БК');
      assert.deepEqual(errors,[]);
      console.log(`PASS v13.223 ${viewport.width}: first-entry scroll, platoon/filter constructor, scoped cards, real repo map/edit, retained forces, unfilled dashed sectors, numbered mortar icons and moving attacker AI.`);
      await browser.close();browser=null;
    }
  }finally{if(browser)await browser.close();await new Promise(r=>server.close(r));}
})().catch(e=>{console.error(e);process.exitCode=1;});
