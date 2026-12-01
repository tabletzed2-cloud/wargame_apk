'use strict';
// Presentation regression: real DOM, real control handlers, mobile and desktop.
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
    for (const viewport of [{width:390,height:844}, {width:1440,height:1000}]) {
      browser = await chromium.launch({executablePath:await portable.executablePath(), args:portable.args, headless:true});
      const page = await browser.newPage({viewport,serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.dismiss());
      await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); quickStartCampaign(); });
      await page.waitForSelector('body.player-op');
      await page.waitForFunction(() => appData.campaign.opUnits.some(u => u.col != null));
      const map = await page.locator('#opMapContainer').boundingBox();
      assert(map.width >= viewport.width - 30 && map.height > viewport.height * .55, 'operational map owns the viewport');
      await page.locator('#playerSetupButton').click(); // Must not be blocked by invisible legacy side tabs.
      await page.waitForSelector('#playerOpDrawer:not([hidden])');
      assert(await page.locator('#playerOpSection-setup #opStageDock').count(), 'live setup dock is in drawer');
      await page.keyboard.press('Escape');
      assert(await page.locator('#playerOpDrawer').isHidden());
      await page.locator('[data-player-panel="units"]').click();
      await page.locator('#playerUnitSearch').fill('no such unit');
      assert.match(await page.locator('#playerUnitList').innerText(), /не найдены/);
      await page.locator('#playerUnitSearch').fill('');
      await page.locator('#playerUnitList button').first().click();
      await page.waitForSelector('#opUnitInfoPopup:not([hidden])');
      assert(await page.locator('#playerOpDrawer').isHidden(), 'unit drawer replaces navigation drawer');
      await page.evaluate(() => {
        closeOpUnitInfoPopup();
        toast('UI regression first', 'info'); toast('UI regression second', 'info'); toast('UI regression latest', 'success');
      });
      await page.waitForFunction(() => document.querySelector('#playerOpSection-events').textContent.includes('UI regression latest'));
      assert(await page.locator('#toastContainer .ux-toast:visible').count() <= (viewport.width < 760 ? 1 : 2));
      await page.locator('#playerEventsButton').click();
      assert.match(await page.locator('#playerOpSection-events').innerText(), /UI regression first/);
      await page.keyboard.press('Escape');
      await page.locator('[data-player-panel="tools"]').click();
      await page.locator('#playerSandboxToggle').check();
      await page.waitForSelector('body.player-sandbox');
      await page.locator('#playerSandboxToggle').uncheck();
      // Online is simulated only to assert presentation gating; no network match is claimed.
      await page.evaluate(() => { appData.campaign.online = true; refreshPlayerInterface(); });
      assert(await page.locator('#playerSandboxToggle').isDisabled());
      await page.evaluate(() => { appData.campaign.online = false; refreshPlayerInterface(); });
      await page.keyboard.press('Escape');
      await page.screenshot({path:`node_modules/ui-operation-${viewport.width}.png`});
      await page.evaluate(() => {
        // Deterministic contact fixture, then the normal battle creation/switch path.
        const c = appData.campaign;
        const own = c.opUnits.find(u => (u.squads || []).length && !u.isDestroyed);
        const enemy = c.enemyOpUnits.find(u => (u.squads || []).length && !u.isDestroyed);
        enemy.col = own.col; enemy.row = own.row;
        startTacticalBattle([own], [enemy]);
        if (!c.activeBattles.length) throw Error('battle fixture did not start');
        switchToBattle(c.activeBattles[0].id);
      });
      await page.waitForFunction(() => document.body.classList.contains('player-tactical'));
      const tactical = await page.locator('#mapContainer').boundingBox();
      assert(tactical.width > viewport.width * .6 && tactical.height > viewport.height * .35, 'tactical map stays useful with action tray open');
      assert.equal(await page.locator('#tacticalRoundBar #globalMainMenuBtn').count(), 1);
      await page.locator('#playerTacticalSidebarToggle').click();
      assert(await page.locator('#playerTacticalActions').isHidden());
      assert((await page.locator('#mapContainer').boundingBox()).height >= tactical.height, 'collapsing tray gives space to map');
      await page.locator('#playerTacticalSidebarToggle').click();
      await page.locator('#playerTacticalMore').click();
      assert(await page.locator('#playerTacticalDrawer').isVisible());
      await page.locator('#playerTacticalHistory > summary').click();
      assert.match(await page.locator('#playerTacticalEvents').innerText(), /UI regression first/);
      await page.keyboard.press('Escape');
      assert(await page.locator('#playerTacticalDrawer').isHidden());
      const ap = await page.evaluate(() => [formatTacticalAP(0), formatTacticalAP(.5), formatTacticalAP(3), formatTacticalAP(8)]);
      assert.deepEqual(ap, ['0', '0,25', '1,5', '4']);
      await page.screenshot({path:`node_modules/ui-tactical-${viewport.width}.png`});
      await page.locator('#globalMainMenuBtn').click();
      await page.waitForSelector('#mainMenu:visible');
      assert(!await page.locator('body').evaluate(el => el.classList.contains('player-tactical')), 'leaving map restores normal document layout');
      await page.evaluate(() => {
        // Gameplay editor must remain available without enabling sandbox tools.
        appData.currentBattleId = null; appData.campaign.activeBattles = [];
        const own = appData.campaign.opUnits.find(u => (u.squads || []).length);
        own.isAmbush = true; own.ambushHex = `${own.col},${own.row}`;
        if (!openAmbushDeployment(own)) throw Error('ambush editor did not open');
      });
      await page.waitForFunction(() => document.body.classList.contains('player-tactical'));
      assert(await page.locator('#hexEditorBanner').isVisible(), 'gameplay editor banner survives map-first layout');
      assert((await page.locator('#mapContainer').boundingBox()).height > viewport.height * .4);
      assert(!await page.locator('body').evaluate(el => el.classList.contains('player-sandbox')));
      await page.screenshot({path:`node_modules/ui-editor-${viewport.width}.png`});
      assert.deepEqual(errors, [], 'no browser runtime errors');
      await browser.close(); browser = null;
    }
    console.log('PASS browser v13.217: mobile/desktop map-first layout, real drawers/search/selection, notification history, sandbox/online gate, battle transition, AP display and Home.');
  } finally {
    if (browser) await browser.close();
    await new Promise(r => server.close(r));
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
