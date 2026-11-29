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
      res.setHeader('Content-Type', {'.html':'text/html','.js':'text/javascript','.png':'image/png'}[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath:await portable.executablePath(), args:portable.args, headless:true});
    const page = await browser.newPage({viewport:{width:1100,height:900},serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
    await page.waitForFunction(() => typeof mapSelectSquadOnMap === 'function');
    await page.evaluate(() => {
      setCampaignTutorialEnabled(false);
      // Fresh campaign with both battalions
      showOnlyAppScreen('campaignApp');
      appData.campaign = JSON.parse(JSON.stringify({active:true,online:false,currentTurn:1,opUnits:[],enemyOpUnits:[],activeBattles:[]}));
      // Build supply platoon from presets: clone squads from templates by templateName
      const PRESETS = (typeof BATTALION_PRESETS !== 'undefined') ? BATTALION_PRESETS : null;
      const buildUnit = (preset) => {
        const unit = { name: preset.name, type: preset.type, faction: 'BeVe', col: 4, row: 4, prevCol: 4, prevRow: 5,
          squads: (preset.squads||[]).map(entry => {
            const t = (appData.templates||[]).find(tt => tt.name === entry.templateName);
            const sq = t ? JSON.parse(JSON.stringify(t)) : { name: entry.name, fighters: [{name:'Боец',weapon:'Винтовка',hp:3,maxHp:3}] };
            sq.name = entry.name;
            return sq;
          }) };
        return unit;
      };
      const supplyPreset = ((PRESETS['BeVe']||{}).standard||[]).find(p => p.name === 'Взвод снабжения');
      appData.campaign.opUnits.push(buildUnit(supplyPreset));
      // Enemy infantry platoon on same hex
      const enemyPreset = (((PRESETS['A.I.R.F.']||{}).standard)||[]).find(p => /пехотная рота|взвод/i.test(p.name||''));
      const eUnit = buildUnit(enemyPreset);
      eUnit.faction = 'A.I.R.F.'; eUnit.col = 4; eUnit.row = 4;
      eUnit.squads.forEach(s => s.faction = 'A.I.R.F.');
      appData.campaign.enemyOpUnits.push(eUnit);
      appData.campaign.battalions = { player: { faction: 'BeVe' }, enemy: { faction: 'A.I.R.F.' } };
      // shared globals the battle needs
      appData.opUnits = appData.campaign.opUnits;
      window.__log = [];
      const names = appData.campaign.opUnits[0].squads.map(s=>s.name);
      window.__supplySquadNames = names;
      startTacticalBattle([appData.campaign.opUnits[0]], [eUnit], {});
    });
    const result = await page.evaluate(() => ({
      squadNames: (appData.squads||[]).map(s=>s.name),
      enemyNames: ((appData.map&&appData.map.enemySquads)||[]).map(s=>s.name),
      playerUnitNames: (appData.campaign.activeBattles[0]||{}).playerUnitNames,
      screen: document.getElementById('battleApp') ? getComputedStyle(document.getElementById('battleApp')).display : 'n/a'
    }));
    console.log(JSON.stringify(result, null, 1));
    console.log('supply squads in preset:', result ? '' : '');
    console.log('errors:', errors.slice(0,8));
  } catch (e) { console.error('FAIL', e); } finally { if (browser) await browser.close(); server.close(); }
})();
