'use strict';
// v13.282: в панели карты не должно быть двух кнопок «Подавить».
const assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const pkg=require('@sparticuz/chromium'); const portable=pkg.default||pkg;
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
(async()=>{
 const server=http.createServer((req,res)=>{const u=decodeURIComponent(req.url.split('?')[0]);const f=path.resolve(root,'.'+(u==='/'?'/index.html':u));if(!f.startsWith(root+path.sep))return res.writeHead(403).end();fs.readFile(f,(e,d)=>{if(e)return res.writeHead(404).end();res.setHeader('Content-Type',({'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png'})[path.extname(f)]||'application/octet-stream');res.end(d);});});
 await new Promise(r=>server.listen(0,'0.0.0.0',r)); let browser;
 try {
  browser=await chromium.launch({executablePath:await portable.executablePath(),args:portable.args,headless:true});
  const page=await browser.newPage({viewport:{width:1000,height:900},serviceWorkers:'block'});
  const errors=[];page.on('pageerror',e=>errors.push(e.message));page.on('dialog',d=>d.dismiss());
  await page.goto(`http://127.0.0.1:${server.address().port}/`,{waitUntil:'load'});
  await page.evaluate(()=>{setCampaignTutorialEnabled(false);quickStartCampaign();});
  await page.waitForSelector('body.player-op');
  await page.waitForFunction(()=>typeof appData!=='undefined'&&appData.campaign&&appData.campaign.opUnits.some(u=>u.col!=null));
  const result=await page.evaluate(()=>{
   const c=appData.campaign;const own=c.opUnits.find(u=>(u.squads||[]).some(s=>s&&!s.armor));const enemy=c.enemyOpUnits.find(u=>(u.squads||[]).length);
   if(!own||!enemy)return {error:'fixture units'};
   enemy.col=own.col;enemy.row=own.row;startTacticalBattle([own],[enemy]);if(!c.activeBattles.length)return {error:'no battle',own:own.name,enemy:enemy.name};switchToBattle(c.activeBattles[0].id);
   const b=getCurrentBattleRecord();if(b&&b.placement){b.placement.playerReady=true;b.placement.enemyReady=true;b.placement.phase='done';}
   const idx=appData.squads.findIndex(s=>s&&!s.armor&&(s.fighters||[]).some(f=>f&&f.hp>0));const s=appData.squads[idx<0?0:idx];
   s.ammoSmall=Math.max(5,Number(s.ammoSmall)||0);s.fighters=s.fighters||[{name:'Боец',hp:3,maxHp:3}];
   currentSquadIndex=idx<0?0:idx;currentSquad=s;appData.map.selectedMoveSquadIdx=currentSquadIndex;
   const i=currentSquadIndex;const key=s.hexPos&&s.hexPos.join(',');if(key&&appData.map.grid[key]){appData.map.grid[key].squadIds=appData.map.grid[key].squadIds||[];if(!appData.map.grid[key].squadIds.includes(i))appData.map.grid[key].squadIds.push(i);}
   if(typeof actionPoints!=='undefined'){ensureAP(i);actionPoints[i].ap=99;}
   renderActiveCardButtons();renderMapActionPanel();
   const panel=document.getElementById('battleMapActionPanel');
   const buttons=[...panel.querySelectorAll('button')].map(b=>({text:b.textContent.replace(/\s+/g,' ').trim(),onclick:b.getAttribute('onclick')||'',id:b.id||''}));
   return {buttons,source:document.getElementById('shootingPanel')?.innerHTML.slice(-2500),errors:[]};
  });
  const suppressButtons=result.buttons.filter(b=>/Подавить/.test(b.text));
  assert.equal(suppressButtons.length,1,'в панели карты должен остаться ровно один «Подавить»');
  assert.deepEqual(errors,[],'page errors');
  console.log('v13.282 duplicate suppress: PASS');
 } finally {if(browser)await browser.close();server.close();}
})().catch(e=>{console.error(e.stack);process.exit(1);});
