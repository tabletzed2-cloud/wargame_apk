'use strict';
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
      res.setHeader('Content-Type', {'.html':'text/html','.js':'text/javascript','.jpg':'image/jpeg','.png':'image/png'}[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath:await portable.executablePath(), args:portable.args, headless:true});
    const page = await browser.newPage({viewport:{width:900,height:700},serviceWorkers:'block'});
    page.on('dialog', d => d.dismiss());
    const errors = [];
    page.on('pageerror', e => errors.push('PAGEERROR: ' + e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
    await page.waitForFunction(() => typeof mapSelectSquadOnMap === 'function');
    const result = await page.evaluate(() => {
      const out = {};
      setCampaignTutorialEnabled(false);
      showOnlyAppScreen('battleApp');
      appData.campaign = {
        active: true, online: false, currentTurn: 3, opMapGrid: {}, activeBattles: [],
        playerFaction: 'BeVe',
        battalions: { player: { faction: 'BeVe' }, enemy: { faction: 'A.I.R.F.' } }
      };
      const crew = n => Array.from({length:n}, (_,i)=>({ name:'Экипаж '+(i+1), weapon:'Пистолет Star M1914', hp:3, maxHp:3 }));
      const infSquad = n => ({ name:n, faction:'BeVe', fighters:Array.from({length:9},(_,i)=>({name:'Боец '+(i+1), weapon:'Винтовка', hp:3, maxHp:3})), ammoSmall:60, ammoOrdnance:0 });
      const btrVehicle = k => ({
        name:'БТР Llanero ' + k, faction:'BeVe', fighters: crew(2),
        squads: [{ name:'БТР Llanero ' + k, faction:'BeVe', fighters: crew(2), armor:{front:10,side:8,rear:6}, ammoSmall:60, ammoOrdnance:0,
          crewInstances: [{ weaponName:'Пулемёт Schwarzlose танковый', fighterIndices:[0], active:true }] }],
        armor:{front:10,side:8,rear:6}, isVehicle:true, ammoSmall:60
      });
      const cl39 = k => ({
        name:'Легкий танк CL/39 ' + k, faction:'A.I.R.F.', fighters: crew(4),
        squads: [{ name:'Легкий танк CL/39 ' + k, faction:'A.I.R.F.', fighters: crew(4), armor:{front:40,side:30,rear:15,turret:40}, ammoSmall:40, ammoOrdnance:40,
          crewInstances: [ { weaponName:'45-мм 53К танковая', fighterIndices:[2,3], active:true }, { weaponName:'Пулемёт Hotchkiss танковый', sectorRole:'coax', fighterIndices:[2,3], active:true } ] }],
        armor:{front:40,side:30,rear:15,turret:40}, isVehicle:true, ammoSmall:40, ammoOrdnance:40
      });
      const landsverk = k => ({
        name:'Бронеавтомобиль Landsverk 183 ' + k, faction:'A.I.R.F.', fighters: crew(3),
        squads: [{ name:'Бронеавтомобиль Landsverk 183 ' + k, faction:'A.I.R.F.', fighters: crew(3), armor:{front:9,side:6,rear:4}, ammoSmall:40, ammoOrdnance:0,
          crewInstances: [ { weaponName:'Пулемёт Hotchkiss танковый', sectorRole:'coax', fighterIndices:[0], active:true } ] }],
        armor:{front:9,side:6,rear:4}, isVehicle:true, ammoSmall:40
      });
      const btrUnit = { name:'БТР Llanero группа', type:'btr_platoon', isGroup:true, groupSize:3, col:4, row:4, prevCol:3, prevRow:4,
        vehicleList:[btrVehicle('№1'), btrVehicle('№2'), btrVehicle('№3')], embarkedUnit:'Пехотный взвод №1', embarkedUnitId:1 };
      const passenger = { name:'Пехотный взвод №1', type:'infantry_platoon', col:null, row:null, embarkedInBtr:true,
        squads:[infSquad('Пехотное отделение №1'), infSquad('Пехотное отделение №2'), infSquad('Пехотное отделение №3'), infSquad('Штаб взвода №1')] };
      const tankUnit = { name:'Танковый взвод CL/39', type:'armored_vehicle_platoon', isGroup:true, groupSize:2, col:4, row:4, prevCol:4, prevRow:3,
        vehicleList:[cl39('№1'), cl39('№2')] };
      const enemyInf = { name:'Стрелковый взвод АИРФ', type:'infantry_platoon', col:4, row:4,
        squads:[infSquad('Стрелковое отделение А'), infSquad('Стрелковое отделение Б')] };
      const enemyArmor = { name:'БА Landsverk группа', type:'armored_vehicle_platoon', isGroup:true, groupSize:2, col:4, row:4,
        vehicleList:[landsverk('№1'), landsverk('№2')] };
      appData.campaign.opUnits = [btrUnit, passenger, tankUnit];
      appData.campaign.opUnits.forEach((u,i)=>u.id='p'+i);
      appData.campaign.enemyOpUnits = [enemyInf, enemyArmor];
      appData.campaign.enemyOpUnits.forEach((u,i)=>u.id='e'+i);
      const battle = startTacticalBattle([btrUnit, passenger, tankUnit], [enemyInf, enemyArmor], {});
      out.battleStarted = !!battle;
      out.currentBattleId = appData.currentBattleId != null;
      const squads = appData.squads || [];
      out.playerSquadNames = squads.map(s=>s && s.name);
      // п.6: десант спрятан в БТР
      out.passengerHidden = squads.filter(s=>s && !s.armor && !s.isVehicle && s.hidden).map(s=>s.name);
      out.btrHosts = squads.filter(s=>s && /БТР/.test(s.name||'')).map(s=>({name:s.name, emb:s.embarkedSquadIndex}));
      // п.6: сколько отрядов десанта осталось «на улице»
      out.passengerUnplacedVisible = squads.filter(s=>s && s.opUnitName==='Пехотный взвод №1' && !s.hidden).length;
      // п.7: кнопки огня CL/39
      const tankIdx = squads.findIndex(s=>s && /CL\/39/.test(s.name||''));
      out.tankFound = tankIdx >= 0;
      if (tankIdx >= 0) {
        const squad = squads[tankIdx];
        out.tankCrew = (squad.crewInstances||[]).map(ci=>ci.weaponName);
        out.tankButtons = mapVehicleFireButtons(squad, tankIdx, false).match(/<button/g)?.length || 0;
        out.tankBtnDisabled = [...mapVehicleFireButtons(squad, tankIdx, false).matchAll(/<button ([^>]*)>/g)].map(m=>m[1]);
      }
      // п.8: кнопка MG БТР (с десантом)
      const btrIdx = squads.findIndex(s=>s && /БТР Llanero №1/.test(s.name||''));
      out.btrFound = btrIdx >= 0;
      if (btrIdx >= 0) {
        const btr = squads[btrIdx];
        out.btrCanFire = tacticalBtrCanFire(btr);
        out.btrButtons = mapVehicleFireButtons(btr, btrIdx, false).match(/<button/g)?.length || 0;
      }
      // п.10: техника врага в бою
      const es = (appData.map && appData.map.enemySquads) || [];
      out.enemySquadNames = es.map(s=>s && s.name);
      out.enemyPlaced = es.filter(s=>s && s.isVehicle && Array.isArray(s.hexPos)).map(s=>s.name + '@' + s.hexPos.join(','));
      // п.5: гекс в шапке
      out.turnCounterMap = (document.getElementById('turnCounterMap')||{}).textContent || '';
      out.errors = [];
      return out;
    });
    console.log(JSON.stringify(result, null, 1));
    console.log('PAGE ERRORS:', errors.slice(0,4));
  } catch (e) { console.error('FAIL', e); } finally { if (browser) await browser.close(); server.close(); }
})();
