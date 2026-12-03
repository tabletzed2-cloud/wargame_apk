'use strict';
// v13.225: метки состояния над отрядами на тактической карте + чистка интерфейса игрока.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
(async () => {
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + (req.url.split('?')[0] === '/' ? '/index.html' : decodeURIComponent(req.url.split('?')[0])));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (e, data) => {
      if (e) return res.writeHead(404).end();
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png'})[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r)); let browser;
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block'}), errors = [];
      page.on('pageerror', e => errors.push(e.message)); page.on('dialog', d => d.dismiss());
      await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); quickStartCampaign(); });
      await page.waitForSelector('body.player-op');
      const drawn = await page.evaluate(() => {
        const c = appData.campaign;
        const own = c.opUnits.find(u => u.type === 'infantry_platoon'), enemy = c.enemyOpUnits.find(u => u.type === 'infantry_platoon');
        own.col = 8; own.row = 12; enemy.col = 8; enemy.row = 12;
        c.activeBattles = []; startTacticalBattle([own], [enemy]); switchToBattle(c.activeBattles[0].id);
        const g = appData.map.grid;
        Object.values(g).forEach(h => { h.squadIds = []; h.enemySquadIds = []; });
        appData.squads.forEach((s, i) => { const col = 4 + (i % 3), row = 6 + Math.floor(i / 3); g[col + ',' + row].squadIds.push(i); s.hexPos = [col, row]; s.detected = true; });
        appData.map.enemySquads.forEach((s, i) => { const col = 6 + (i % 2), row = 6 + Math.floor(i / 2); g[col + ',' + row].enemySquadIds.push(i); s.hexPos = [col, row]; s.detected = true; s.hidden = false; });
        const b = getCurrentBattleRecord(); b.placement.playerReady = true; b.placement.enemyReady = true; b.placement.phase = 'done'; b.cardsChosen = true;
        const full = appData.squads[1].ammoSmallFull || 135;
        appData.squads[0].ammoSmall = 0;
        appData.squads[1].ammoSmall = Math.floor(full * 0.15);
        appData.squads[2].isRouting = true;
        appData.squads[3].isRouting = true; appData.squads[3].retreatReason = 'command';
        appData.map.enemySquads[0].isRouting = true; appData.map.enemySquads[0].ammoSmall = 0;
        appData.map.activeSide = 'player';
        const seen = [];
        const original = window.drawTacticalStatusIcon;
        window.drawTacticalStatusIcon = function (ctx, id) { seen.push(id); return original.apply(this, arguments); };
        showOnlyAppScreen('battleApp');
        const tb = [...document.querySelectorAll('.tablinks')].find(x => /mapTab/.test(x.getAttribute('onclick')));
        openTab({currentTarget: tb}, 'mapTab');
        mapSelectSquadOnMap(0); renderMapActionPanel(); refreshPlayerInterface();
        seen.length = 0; redrawMap();
        window.drawTacticalStatusIcon = original;
        return seen;
      });
      for (const id of ['ammo_out', 'ammo_low', 'routing', 'withdrawing']) assert(drawn.includes(id), `${viewport.width}: marker ${id} drawn (${drawn.join(',')})`);
      // Боезапас противника не раскрывается: ammo_out рисуется ровно для одного (своего) отряда.
      assert.equal(drawn.filter(id => id === 'ammo_out').length, 1, 'enemy ammo stays hidden');
      await page.waitForFunction(() => document.body.classList.contains('player-battle-live'));
      const chip = page.locator('#battleMapActionPanel .squad-status-chip.status-ammo_out');
      if (viewport.width < 760 && !(await chip.isVisible())) await page.locator('#playerTacticalSidebarToggle').click();
      await chip.scrollIntoViewIfNeeded();
      assert(await chip.isVisible(), 'selected squad shows the "no ammo" chip');
      assert.match(await page.locator('#battleMapActionPanel').innerText(), /нет патронов/, 'empty magazine explained in the action grid');
      assert.equal(await page.locator('#battleMapActionPanel .map-action-grid').evaluate(el => getComputedStyle(el).display), 'grid');
      assert(await page.locator("#playerTacticalTools button[onclick=\"setMapMode('place')\"]").isHidden(), 'placement tools hidden in a live battle');
      assert(await page.locator('#tacticalRoundBar #btnFinishBattle').isVisible(), 'Finish stays in the header');
      assert(await page.locator('#tacticalRoundBar #btnRetreatBattle').isVisible(), 'Retreat stays in the header');
      assert(await page.locator('#playerTacticalDrawer').isHidden(), 'drawer closed by default');
      // v13.226: сводка отряда не должна перекрывать «Сводка / инструменты» (на CI шрифты выше, чем локально).
      assert.equal(await page.locator('#playerTacticalMore').evaluate(btn => { const r = btn.getBoundingClientRect(); const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && btn.contains(hit); }), true, 'squad summary leaves the toolbar clickable');
      await page.locator('#playerTacticalMore').click();
      await page.locator('#playerStatusLegend > summary').click();
      assert.match(await page.locator('#playerStatusLegend').innerText(), /Обездвижен[\s\S]*Мало боеприпасов/, 'legend explains the markers');
      await page.keyboard.press('Escape');
      await page.locator('.tablinks[onclick*="battleTab"]').click();
      assert(await page.locator('#battleToolsPanel').isHidden(), 'cheat tools hidden for players');
      assert.equal(await page.locator('#battleTab button[onclick="createNewSquad()"]:visible').count(), 0, 'no "create squad" in battle');
      assert.equal(await page.locator('#battleTab button[onclick^="removeSquadByIndex("]:visible').count(), 0, 'no squad delete in battle');
      // Песочница (только вне онлайна) возвращает настольные инструменты.
      await page.evaluate(() => { const box = document.getElementById('playerTacticalSandboxToggle'); box.checked = true; box.dispatchEvent(new Event('change')); });
      assert(await page.locator('#battleToolsPanel').isVisible(), 'sandbox restores table-top tools');
      await page.evaluate(() => { const box = document.getElementById('playerTacticalSandboxToggle'); box.checked = false; box.dispatchEvent(new Event('change')); appData.campaign.online = true; refreshPlayerInterface(); });
      assert(await page.locator('#battleToolsPanel').isHidden(), 'online: tools hidden');
      assert.deepEqual(errors, [], 'no page errors');
      await browser.close(); browser = null;
      console.log(`PASS v13.225 status markers ${viewport.width}px`);
    }
  } finally { if (browser) await browser.close(); server.close(); }
})().catch(e => { console.error(e); process.exit(1); });
