'use strict';
// v13.244 §2.3: AP scale — squads that still have action points glow, spent
// squads dim, so "whose move and who still has AP" is visible at a glance.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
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
    const page = await browser.newPage({viewport:{width:1440,height:1000}, serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});

    // Helper functions exist.
    assert.equal(await page.evaluate(() => typeof tacticalSquadActionReady), 'function', 'readiness helper exists');
    assert.equal(await page.evaluate(() => typeof tacticalSquadDimmedForNoAP), 'function', 'dimming helper exists');

    // Set up a live standalone battle with a ready squad and a spent squad.
    await page.evaluate(() => {
      setCampaignTutorialEnabled(false); showOnlyAppScreen('battleApp');
      appData.currentBattleId = null; appData._standaloneSetup = {started:true}; appData.campaign.active = false; appData.campaign.online = false; appData.campaign.activeBattles = [];
      currentTurn = 1; TACTICAL_MAP_SIZE = 20; inStandaloneBattle = true; appData.activeCards = []; appData.modifiers = []; appData.combatReports = [];
      const foot = (name, col, faction) => ({name, faction, hexPos:[col,5], fighters:[{name:'Стрелок',hp:80,maxHp:80,weapon:getFactionWeapons(faction)[0].name}], baseMorale:100, currentMorale:100, tacticalMoraleScaleVersion:1, ammoSmall:300, grenades:4, effects:{}, detected:true});
      appData.squads = [foot('Готов', 5, 'BeVe'), foot('Израсходован', 4, 'BeVe')];
      appData.map = {grid:{}, centers:[], mode:'view', zoomLevel:1, baseHexSize:20, enemySquads:[foot('Цель',6,'A.I.R.F.')], selectedMoveSquadIdx:0, activeSide:'player'};
      for(let r=0;r<20;r++)for(let c=0;c<20;c++)appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
      appData.map.grid['5,5'].squadIds=[0]; appData.map.grid['4,5'].squadIds=[1]; appData.map.grid['6,5'].enemySquadIds=[0];
      currentSquad = appData.squads[0]; currentSquadIndex = 0;
      actionPoints = {0:{ap:8,maxAp:8}, 1:{ap:0,maxAp:8}};
      setCombatDetailedReports(false); showHexEditorMapTab(); initMap(); updateUI(); redrawMap(); refreshPlayerInterface();
    });
    await page.waitForFunction(() => document.body.classList.contains('player-tactical'));

    // The ready squad is flagged ready; the spent one is dimmed, not ready.
    const flags = await page.evaluate(() => {
      const ready0 = tacticalSquadActionReady(appData.squads[0], 0);
      const ready1 = tacticalSquadActionReady(appData.squads[1], 1);
      const dim0 = tacticalSquadDimmedForNoAP(appData.squads[0], 0);
      const dim1 = tacticalSquadDimmedForNoAP(appData.squads[1], 1);
      return { ready0, ready1, dim0, dim1 };
    });
    assert.equal(flags.ready0, true, 'squad with AP flagged ready');
    assert.equal(flags.ready1, false, 'spent squad not flagged ready');
    assert.equal(flags.dim0, false, 'ready squad not dimmed');
    assert.equal(flags.dim1, true, 'spent squad dimmed');

    // Rendering the map with both squads must not throw (glow path active).
    const rendered = await page.evaluate(() => {
      try { redrawMap(); return true; } catch (e) { return String(e); }
    });
    assert.equal(rendered, true, 'map redraws with ready + spent squads');

    // No AP means no ready glow: when a squad has 0 AP the glow must not draw.
    const glowCheck = await page.evaluate(() => {
      const r = tacticalSquadActionReady(appData.squads[1], 1);
      return r;
    });
    assert.equal(glowCheck, false, 'zero-AP squad never glows');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.244 §2.3: AP readiness glow + spent-squad dimming.');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
