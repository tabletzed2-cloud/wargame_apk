'use strict';
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = '/home/user/wargame_apk';
(async () => {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json'};
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath:await portable.executablePath(), args:portable.args, headless:true});
    const page = await browser.newPage({viewport:{width:1100,height:950},serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    page.on('console', m => { if (m.type()==='error') errors.push('console: '+m.text()); });
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
    await page.waitForFunction(() => typeof mapSelectSquadOnMap === 'function');
    await page.evaluate(() => {
      setCampaignTutorialEnabled(false);showOnlyAppScreen('battleApp');
      appData.currentBattleId=null;appData.modifiers=[];appData.enemyFlareAvailable=false;
      inStandaloneBattle=true;appData._tacticalMoraleStandaloneBattleId='probe';currentTurn=1;TACTICAL_MAP_SIZE=20;
      appData.squads=[];appData.campaign={active:false,online:false,opUnits:[],enemyOpUnits:[],activeBattles:[]};
      appData.map={grid:{},enemySquads:[],mapSize:20,activeSide:'player',mode:'view',selectedMoveSquadIdx:0,baseHexSize:45,zoomLevel:1,
        placement:{attackerSide:'enemy',entryDir:'W',battleMode:'normal',phase:'done'}};
      for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,markers:[],squadIds:[],enemySquadIds:[]};
      actionPoints={};
      const foot=(name,side)=>({name,faction:side==='enemy'?'A.I.R.F.':'BeVe',
        fighters:[0,1].map(i=>({name:'Рядовой '+i,hp:3,maxHp:3,weapon:getFactionWeapons(side==='enemy'?'A.I.R.F.':'BeVe')[0].name})),
        tacticalMoraleScaleVersion:1,tacticalMoraleInitializedBattleId:'probe',baseMorale:100,tacticalMoraleMax:100,
        currentMorale:100,ammoSmall:20,ammoOrdnance:20,grenades:2,effects:{},appliedCards:[],tacticalAP:8});
      function place(s,side,key){const list=side==='enemy'?appData.map.enemySquads:appData.squads;const i=list.push(s)-1;
        appData.map.grid[key][side==='enemy'?'enemySquadIds':'squadIds'].push(i);s.hexPos=key.split(',').map(Number);return i;}
      const p1=foot('Отделение 1','player');place(p1,'player','10,10');
      // undetected enemy 3 hexes away
      const e1=foot('Скрытый враг','enemy');e1.detected=false;e1.hidden=false;place(e1,'enemy','10,13');
      const e2=foot('Найденный враг','enemy');e2.detected=true;place(e2,'enemy','12,12');
      currentSquad=p1;currentSquadIndex=0;morale=100;ensureAP(0);
      updateUI();redrawMap();
      // simulate pendingMapAttack (target selection mode)
      appData.map.pendingMapAttack={type:'smallArms'};
      redrawMap();
    });
    await page.screenshot({path:'/tmp/probe_targets.png'});
    await page.evaluate(() => {
      // encirclement red circles: put detected/undetected enemies in a chain
      console.log('page ok');
    });
    console.log('errors:', JSON.stringify(errors.slice(0,10), null, 1));
  } catch (e) { console.error('FAIL', e); } finally { if (browser) await browser.close(); server.close(); }
})();
