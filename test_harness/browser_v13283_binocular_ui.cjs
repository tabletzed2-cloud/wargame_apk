'use strict';
// v13.283: разведка биноклем через реальный пользовательский путь.
// Setup боя создаётся программно (как в других browser-тестах), но само действие
// выполняется как живой игрок: клик по своему отряду на карте -> кнопка «Бинокль» ->
// клик по гексу врага на канвасе. Никаких прямых вызовов mapBeginBinoculars /
// mapHexClickDuringBinoculars: тест не «подглядывает» в скрытые данные.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname,'..');
(async () => {
  const server = http.createServer((req,res)=>{
    const file=path.resolve(root,'.'+(req.url.split('?')[0]==='/'?'/index.html':decodeURIComponent(req.url.split('?')[0])));
    if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
    fs.readFile(file,(e,data)=>{if(e)return res.writeHead(404).end();
      res.setHeader('Content-Type',({'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.png':'image/png'})[path.extname(file)]||'application/octet-stream');res.end(data);});
  });
  await new Promise(r=>server.listen(0,'0.0.0.0',r)); let browser;
  const url=`http://127.0.0.1:${server.address().port}/`;
  try {
    for (const viewport of [{width:1440,height:1000},{width:390,height:844}]) {
      browser=await chromium.launch({executablePath:await portable.executablePath(),args:portable.args,headless:true});
      const page=await browser.newPage({viewport,serviceWorkers:'block'}), errors=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('dialog',d=>d.dismiss());
      await page.goto(url,{waitUntil:'load'});
      await page.evaluate(()=>{setCampaignTutorialEnabled(false);selectedFaction='BeVe';newStandaloneBattleFromMenu();});
      await page.waitForFunction(()=>document.getElementById('battleBuilderSearch'));
      const setup=await page.evaluate(()=>{
        appData.currentBattleId=null; appData.campaign.active=false; appData.campaign.activeBattles=[]; inStandaloneBattle=true; currentTurn=1;
        appData._tacticalMoraleStandaloneBattleId='binocular-ui-test';
        appData.currentTime=12*60;
        const hq=JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s=>s.name==='Штаб взвода №1 Бельгийцы')));
        assignUniqueCrewKeys(hq); hq.hexPos=[3,5];
        const foe=JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s=>s.name==='Пехотное отделение №1 Бельгийцы')));
        assignUniqueCrewKeys(foe); foe.hexPos=[8,5]; foe.hidden=true; foe.detected=false; foe.camouflaged=false;
        appData.squads=[hq];
        appData.map={grid:{},centers:[],mode:'view',zoomLevel:1,baseHexSize:20,enemySquads:[foe],selectedMoveSquadIdx:0,activeSide:'player',mapSize:20};
        for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
        appData.map.grid['3,5'].squadIds=[0]; appData.map.grid['8,5'].enemySquadIds=[0];
        appData.modifiers=[];
        currentSquad=hq; currentSquadIndex=0; actionPoints={};
        document.getElementById('standaloneSetupPanel').style.display='none'; showHexEditorMapTab(); initMap();
        resetAP(); if(actionPoints[0]) actionPoints[0].ap=Math.max(Number(actionPoints[0].ap)||0,6);
        updateUI(); renderMapActionPanel(); redrawMap(); refreshPlayerInterface();
        return {ap:getAP(0),centers:(appData.map.centers||[]).length,mode:appData.map.mode,
          canvas:(()=>{const c=document.getElementById('gameMap');const r=c.getBoundingClientRect();return {w:r.width,h:r.height,display:getComputedStyle(c).display};})(),
          binocularButton:!!document.querySelector('#battleMapActionPanel button[onclick="mapBeginBinoculars()"]')};
      });
      console.log('SETUP',viewport.width,JSON.stringify(setup));
      assert(setup.centers>0,'tactical map centers must exist');
      assert(setup.binocularButton,'binocular button must be rendered for HQ');
      assert(setup.ap>=2,'observer needs at least 2 AP');

      const clientPoint=async key=>page.evaluate(key=>{
        const c=(appData.map.centers||[]).find(c=>c.key===key); const el=document.getElementById('gameMap');
        if(!c||!el)return null; const r=el.getBoundingClientRect(); const dpr=canvasBackingScale(el);
        const cssW=el.width/dpr, cssH=el.height/dpr;
        const x=r.left+c.x*r.width/cssW, y=r.top+c.y*r.height/cssH;
        const hit=document.elementFromPoint(x,y);
        return {x,y,hit:hit?{tag:hit.tagName,id:hit.id}:null};
      },key);
      const clickHex=async key=>{
        const pt=await clientPoint(key); assert(pt,'no center for '+key);
        console.log('CLICK HEX',key,JSON.stringify(pt));
        await page.mouse.click(pt.x,pt.y); await page.waitForTimeout(600); // canvas click has a 220 ms delayed handler
      };

      // 1) Живой игрок кликает по своему отряду на карте.
      await clickHex('3,5');
      const selected=await page.evaluate(()=>({idx:appData.map.selectedMoveSquadIdx,current:currentSquadIndex,ap:getAP(0),
        binocularButton:!!document.querySelector('#battleMapActionPanel button[onclick="mapBeginBinoculars()"]'),
        buttons:[...document.querySelectorAll('#battleMapActionPanel button')].map(b=>b.textContent.trim().slice(0,40)),
        panel:document.getElementById('battleMapActionPanel').innerText.slice(-500)}));
      console.log('SELECTED',JSON.stringify(selected));
      assert.equal(selected.idx,0,'clicking own squad hex must select it');
      assert(selected.binocularButton,'action panel must offer binoculars after selection: '+JSON.stringify(selected.buttons));

      // 2) Живой игрок нажимает кнопку «Бинокль».
      await page.locator('#battleMapActionPanel button[onclick="mapBeginBinoculars()"]').click();
      await page.waitForTimeout(200);
      const pending=await page.evaluate(()=>appData.map.pendingMapBinoculars||null);
      assert(pending&&pending.squadIdx===0,'binocular button must arm hex picking');

      // 3) Живой игрок кликает по гексу, где скрыт враг.
      const apBefore=await page.evaluate(()=>getAP(0));
      await clickHex('8,5');
      const after=await page.evaluate(()=>{const e=appData.map.enemySquads[0];return {
        detected:!!e.detected,hidden:!!e.hidden,pending:appData.map.pendingMapBinoculars||null,ap:getAP(0),
        info:document.getElementById('mapInfo')?.textContent||document.getElementById('battleMapActionPanel')?.innerText.slice(-300)};});
      console.log('AFTER BINOCULARS',JSON.stringify(after));
      assert.equal(after.detected,true,'binocular click must detect the hidden enemy');
      assert.equal(after.hidden,false,'detected enemy must no longer be hidden');
      assert.equal(after.pending,null,'hex picking must be finished');
      assert(after.ap<=apBefore-2,'binocular must spend 2 AP');
      assert.deepEqual(errors,[],'no page errors');
      console.log(`PASS browser v13.283 ${viewport.width}: binocular reconnaissance through real map clicks (select squad -> button -> hex click).`);
      await browser.close(); browser=null;
    }
  } finally { if(browser)await browser.close(); await new Promise(r=>server.close(r)); }
})().catch(e=>{console.error(e);process.exitCode=1;});
