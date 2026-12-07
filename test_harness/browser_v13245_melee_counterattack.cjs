'use strict';
// v13.245: melee counter-attack — even when the player's squad destroys the
// enemy in melee, the enemy rolls its own melee damage and wounds the player.
// Verifies tacticalResolveMeleePair rolls BOTH sides up front and applies both.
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
    const page = await browser.newPage({viewport:{width:1000,height:900}, serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
    await page.waitForFunction(() => typeof tacticalResolveMeleePair === 'function');

    const result = await page.evaluate(() => {
      const check = (ok, message) => { if (!ok) throw Error(message); };
      setCampaignTutorialEnabled(false);
      showOnlyAppScreen('battleApp');
      appData.currentBattleId = null;
      if (appData.campaign) appData.campaign.online = false;
      currentTurn = 1;
      TACTICAL_MAP_SIZE = 20;

      // Player squad: strong (hp 10) — survives the counter-attack.
      const player = {
        name: 'Пехота', faction: 'BeVe', hexPos: [10, 10], detected: true,
        fighters: [{ name: 'Боец', hp: 10, maxHp: 10, weapon: 'Винтовка' }],
        effects: {}, baseMorale: 100, currentMorale: 100
      };
      // Enemy squad: weak (hp 1) — destroyed by the player's melee, but still rolls.
      const enemy = {
        name: 'Противник', faction: 'A.I.R.F.', hexPos: [10, 10], detected: true,
        fighters: [{ name: 'Вражеский боец', hp: 1, maxHp: 1, weapon: 'Винтовка' }],
        effects: {}, baseMorale: 100, currentMorale: 100
      };
      appData.squads = [player];
      appData.map = { grid: {}, centers: [], enemySquads: [enemy], mode: 'view', baseHexSize: 20, zoomLevel: 1, activeSide: 'player', selectedMoveSquadIdx: 0, meleePairRounds: {} };
      for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++)
        appData.map.grid[c + ',' + r] = { type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: [] };
      appData.map.grid['10,10'].squadIds.push(0);
      appData.map.grid['10,10'].enemySquadIds.push(0);
      actionPoints = {}; ensureAP(0);
      currentSquad = player; currentSquadIndex = 0;

      // Force max rolls: every fighter rolls 6 → die 6 >= 5 → 3 damage each side.
      const oldD6 = rollD6;
      rollD6 = () => 6;
      let resolved = false;
      try {
        resolved = tacticalResolveMeleePair(player, enemy);
      } finally { rollD6 = oldD6; }

      return {
        resolved,
        enemyDestroyed: enemy.isDestroyed === true,
        playerHp: player.fighters[0].hp,
        playerWounded: player.fighters[0].hp < 10,
        playerAlive: !player.isDestroyed
      };
    });

    // The player's squad destroyed the enemy...
    assert.equal(result.resolved, true, 'melee pair resolves');
    assert.equal(result.enemyDestroyed, true, 'player melee destroys the weaker enemy');
    // ...and the enemy STILL dealt damage (counter-attack) — player wounded, not untouched.
    assert.equal(result.playerWounded, true, 'enemy counter-attack wounds the player even though enemy was destroyed');
    assert.equal(result.playerHp, 7, 'player takes 3 damage from the enemy counter-attack (10→7)');
    assert.equal(result.playerAlive, true, 'player survives');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.245: melee counter-attack — enemy deals damage even when destroyed.');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
