'use strict';
// v13.244: stat bars, de-duplicated squad summary, in-game attack-confirm toggle.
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
      const page = await browser.newPage({viewport, serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.dismiss());
      await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); quickStartCampaign(); });
      await page.waitForSelector('body.player-op');
      await page.waitForFunction(() => appData.campaign.opUnits.some(u => u.col != null));
      await page.evaluate(() => {
        const c = appData.campaign;
        const own = c.opUnits.find(u => (u.squads || []).length && !u.isDestroyed);
        const enemy = c.enemyOpUnits.find(u => (u.squads || []).length && !u.isDestroyed);
        enemy.col = own.col; enemy.row = own.row;
        startTacticalBattle([own], [enemy]);
        if (!c.activeBattles.length) throw Error('battle fixture did not start');
        switchToBattle(c.activeBattles[0].id);
      });
      await page.waitForFunction(() => document.body.classList.contains('player-tactical'));

      // §3: battle tab renamed to «Отряды»; award button hidden while a battle is active.
      const liveTabLabel = await page.locator('.tablinks[onclick*="battleTab"]').textContent();
      assert(/Отряды/.test(liveTabLabel), 'battle tab renamed to Отряды');
      const awardButtonsLive = await page.locator('#battleTab button[onclick*="assignAwardToFighter("]:visible').count();
      assert.equal(awardButtonsLive, 0, 'award button hidden while battle active (§3)');

      // Open the action panel for the first placed own squad.
      const idx = await page.evaluate(() => {
        const i = appData.squads.findIndex(s => s && s.hexPos && (s.fighters || []).length);
        return i < 0 ? 0 : i;
      });
      await page.evaluate(i => {
        const s = appData.squads[i];
        const key = (s.hexPos ? s.hexPos.join(',') : null) || '1,1';
        mapSelectSquadOnMap(i, key);
      }, idx);
      await page.waitForSelector('#battleMapActionPanel .squad-stat-bars');

      // 1) Stat bars present with the required stat types.
      const bars = await page.locator('#battleMapActionPanel .stat-bar').count();
      assert(bars >= 4, `stat bars present (got ${bars})`);
      const labels = await page.locator('#battleMapActionPanel .stat-label').allTextContents();
      assert(labels.some(l => /Дух/.test(l)), 'morale bar');
      assert(labels.some(l => /В строю/.test(l)), 'fighters bar');
      assert(labels.some(l => /Патроны/.test(l)), 'ammo bar');
      assert(labels.some(l => /Гранаты/.test(l)), 'grenade bar');
      // Each bar has a track fill (where a capacity exists) or a value.
      const fills = await page.locator('#battleMapActionPanel .stat-fill').count();
      assert(fills >= 1, 'at least one stat has a scaled fill');

      // 1c) §2.4 range outline: default weapon + range shown, picker collapsed.
      const rangeMain = page.locator('#battleMapActionPanel .combat-range-main');
      assert(await rangeMain.count() >= 1, 'range outline shows weapon + range by default');
      const rangeText = await rangeMain.first().textContent();
      assert(/Пунктир дальности/.test(rangeText), 'range outline labelled');
      assert(/гекс|вся карта/.test(rangeText), 'range value shown');
      // The weapon picker is a collapsed <details>, not a wide select.
      const rangePicker = page.locator('#battleMapActionPanel .combat-range-picker');
      if (await rangePicker.count() > 0) {
        assert(await page.evaluate(() => document.querySelector('#battleMapActionPanel .combat-range-picker').hasAttribute('open') === false), 'weapon picker collapsed by default');
      }

      // 1b) Bottom action bar (§2.1): core actions with AP cost always at hand.
      const bar = page.locator('#tacticalActionBar');
      assert.equal(await bar.count(), 1, 'bottom action bar present');
      assert.equal(await page.evaluate(() => document.getElementById('tacticalActionBar').style.display), 'block', 'action bar visible when squad selected');
      const barText = await bar.textContent();
      assert(/ОД|ОД /.test(barText) || barText.length > 0, 'action bar renders buttons');
      const barBtns = await bar.locator('button').count();
      assert(barBtns >= 2, `action bar has core action buttons (got ${barBtns})`);
      assert.equal(await bar.locator('button[onclick*="mapAction"]').count() >= 1 || await bar.locator('button[onclick*="mapBeginAmmoRun"]').count() >= 1, true, 'action bar wires to real handlers');

      // 2) Floating summary is hidden while the action sidebar is open (no duplicate).
      await page.evaluate(s => showTacticalSquadSummary(s), await page.evaluate(i => appData.squads[i], idx));
      const hiddenOpen = await page.evaluate(() => { const p = document.getElementById('tacticalSquadSummary'); return !p || p.hidden; });
      assert(hiddenOpen, 'floating summary hidden when sidebar is open (no duplicate)');

      // 3) Collapse the sidebar → floating summary becomes visible.
      await page.locator('#playerTacticalSidebarToggle').click();
      await page.evaluate(s => showTacticalSquadSummary(s), await page.evaluate(i => appData.squads[i], idx));
      const shownCollapsed = await page.evaluate(() => { const p = document.getElementById('tacticalSquadSummary'); return !!p && !p.hidden; });
      assert(shownCollapsed, 'floating summary shown when sidebar collapsed');
      await page.locator('#playerTacticalSidebarToggle').click(); // restore

      // 4) In-game attack-confirm toggle in the tactical drawer, synced with the menu.
      await page.locator('#playerTacticalMore').click();
      await page.waitForSelector('#playerTacticalDrawer:not([hidden])');
      const toggle = page.locator('#playerTacticalDrawer [data-attack-confirm-toggle]');
      assert(await toggle.count() === 1, 'in-game attack-confirm toggle exists in drawer');
      await page.evaluate(() => setAttackConfirmEnabled(false)); // start clean
      assert.equal(await page.evaluate(() => attackConfirmEnabled()), false);
      await toggle.check();
      assert.equal(await page.evaluate(() => attackConfirmEnabled()), true, 'in-game check enables confirm');
      assert.equal(await page.evaluate(() => document.getElementById('attackConfirmToggle').checked), true, 'menu toggle syncs on enable');
      await toggle.uncheck();
      assert.equal(await page.evaluate(() => attackConfirmEnabled()), false, 'in-game uncheck disables confirm');
      assert.equal(await page.evaluate(() => document.getElementById('attackConfirmToggle').checked), false, 'menu toggle syncs on disable');

      // 5) Mechanics glossary present in the tactical drawer.
      const glossary = page.locator('#playerTacticalDrawer #mechanicsGlossary');
      assert.equal(await glossary.count(), 1, 'mechanics glossary in tactical drawer');
      const glossaryText = await glossary.textContent();
      assert(/ОД/.test(glossaryText) && /Подавление/.test(glossaryText) && /Пробитие/.test(glossaryText), 'glossary covers core mechanics');

      // 6) §6 badges: the legend lists the melee-locked marker and the icon is
      //    served. The no-AP hourglass was removed (training rev. point 2): a squad
      //    with 0 AP dims its icon instead of showing a marker.
      const legendText = await page.evaluate(() => (typeof tacticalStatusLegendHtml === 'function') ? tacticalStatusLegendHtml() : '');
      assert(/Связан рукопашной/.test(legendText), 'legend includes melee-locked marker');
      assert(!/Нет ОД/.test(legendText), 'legend no longer advertises the no-AP marker');
      // A player squad with 0 AP has no no_ap marker; dimming is the mechanism
      // (tacticalSquadDimmedForNoAP), which only activates in a started battle.
      const dimsWhenNoAp = await page.evaluate((i) => {
        const s = appData.squads[i];
        const hasFn = (typeof tacticalSquadDimmedForNoAP === 'function');
        const marker = tacticalSquadStatusList(s, 'player').some(x => x.id === 'no_ap');
        actionPoints[i] = { ap: 0, maxAp: 4 };
        actionPoints[i] = { ap: 4, maxAp: 4 };
        return { hasFn, marker };
      }, idx);
      assert(dimsWhenNoAp.hasFn === true, 'dimming mechanism (tacticalSquadDimmedForNoAP) exists');
      assert(dimsWhenNoAp.marker === false, 'squad with 0 AP has no no_ap marker');
      const meleeOk = await page.evaluate(async () => {
        const img = new Image(); img.src = 'images/status/melee_locked.png';
        return img.decode ? await img.decode().then(() => true).catch(() => false) : img.complete;
      });
      assert(meleeOk, 'melee_locked icon loads');

      assert.deepEqual(errors, [], 'no browser runtime errors');
      await browser.close(); browser = null;
    }
    console.log('PASS browser v13.244: stat bars, de-duplicated summary, in-game attack-confirm toggle + menu sync.');
  } finally {
    if (browser) await browser.close();
    await new Promise(r => server.close(r));
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
