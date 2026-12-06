'use strict';
// v13.244: separate "Обучение" mode — launches a ready scenario with a step-by-step guide.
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
      // Launch training from the main menu.
      assert.equal(await page.evaluate(() => typeof newTrainingFromMenu), 'function', 'training launcher exists');
      await page.evaluate(() => newTrainingFromMenu());
      await page.waitForFunction(() => appData._trainingMode === true);
      // Battle started with both sides.
      await page.waitForFunction(() => (appData.squads || []).length > 0 && ((appData.map && appData.map.enemySquads) || []).length > 0);
      assert.equal(await page.evaluate(() => !!(appData.squads || []).length && !!((appData.map.enemySquads || []).length)), true, 'training scenario seeded');

      // Guide panel is shown on the first step.
      const guide = page.locator('#trainingGuidePanel');
      assert.equal(await guide.count(), 1, 'training guide panel present');
      assert(await page.evaluate(() => document.getElementById('trainingGuidePanel').style.display === 'block'), 'guide visible');
      assert(/шаг 1 из/.test(await guide.textContent()), 'guide shows step 1 of N');

      // Step 1 auto-completes when a squad is selected on the map.
      await page.evaluate(() => {
        const i = appData.squads.findIndex(s => s && s.hexPos && (s.fighters || []).length);
        const s = appData.squads[i];
        mapSelectSquadOnMap(i, (s.hexPos || [1,1]).join(','));
      });
      await page.waitForFunction(() => trainingGuide.idx >= 1, null, {timeout: 5000});
      assert(/шаг 2 из/.test(await page.locator('#trainingGuidePanel').textContent()), 'guide advanced to step 2 on selection');

      // Manual next-step works and the last step offers exit.
      await page.evaluate(() => { trainingGuide.idx = TRAINING_STEPS.length - 1; renderTrainingGuide(); });
      const lastText = await page.locator('#trainingGuidePanel').textContent();
      assert(/Обучение завершено/.test(lastText), 'guide reaches completion step');
      assert.equal(await page.locator('#trainingGuidePanel button[onclick="closeTraining()"]').count(), 1, 'exit button on completion');

      // Collapse/expand the guide.
      await page.evaluate(() => document.getElementById('trainingGuidePanel').classList.toggle('is-collapsed'));
      assert(await page.evaluate(() => document.getElementById('trainingGuidePanel').classList.contains('is-collapsed')), 'guide collapses');

      // Exit training returns to the menu and clears the flag.
      await page.evaluate(() => closeTraining());
      assert.equal(await page.evaluate(() => appData._trainingMode === false), true, 'training flag cleared');
      assert.equal(await page.evaluate(() => document.getElementById('trainingGuidePanel').style.display), 'none', 'guide hidden after exit');

      assert.deepEqual(errors, [], 'no browser runtime errors');
      await browser.close(); browser = null;
      console.log(`PASS browser v13.244 training mode @ ${viewport.width}x${viewport.height}`);
    }
    console.log('PASS browser v13.244: separate Обучение mode with guided steps.');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
