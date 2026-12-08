'use strict';
// v13.247: 3 training rework points — two courses in one menu, immobile
// single-battle enemies (2 squads, one in a foxhole), and campaign-training
// orders tasks a–f with a passive AIRF recon platoon.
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

    // ============ Point 1: training menu — one button, two courses ============
    // The main menu now has a single training button.
    const menuButtons = await page.evaluate(() => {
      return {
        btnTrainingMenu: !!document.getElementById('btnTrainingMenu'),
        btnCampaignTrainingMenu: !!document.getElementById('btnCampaignTrainingMenu'),
        btnTrainingLabel: (document.getElementById('btnTrainingMenu') || {}).textContent || '',
      };
    });
    assert.ok(menuButtons.btnTrainingMenu, 'single training button #btnTrainingMenu exists');
    assert.equal(menuButtons.btnCampaignTrainingMenu, false, 'old separate campaign-training button removed');
    assert(/обучение/i.test(menuButtons.btnTrainingLabel), 'training button label mentions Обучение');

    // Modal with two course buttons.
    await page.evaluate(() => openTrainingMenu());
    const modalInfo = await page.evaluate(() => {
      const m = document.getElementById('trainingMenuModal');
      return {
        display: m ? getComputedStyle(m).display : 'missing',
        hasCourse1: !!m && /взвода/i.test(m.textContent),
        hasCourse2: !!m && /батальона/i.test(m.textContent),
        zIndex: m ? getComputedStyle(m).zIndex : null,
      };
    });
    assert.strictEqual(modalInfo.display, 'block', 'training menu modal is visible');
    assert.ok(modalInfo.hasCourse1, 'modal offers course «Курсы командира взвода»');
    assert.ok(modalInfo.hasCourse2, 'modal offers course «Курсы командира батальона»');
    assert.strictEqual(modalInfo.zIndex, '2000', 'modal at z-index 2000 like the online modal');
    // closeTrainingMenu hides it.
    await page.evaluate(() => closeTrainingMenu());
    assert.strictEqual(await page.evaluate(() => getComputedStyle(document.getElementById('trainingMenuModal')).display), 'none', 'closeTrainingMenu hides the modal');

    // ============ Point 2: single-battle training — 2 immobile enemies, one in a foxhole ============
    await page.evaluate(() => newTrainingFromMenu());
    await page.waitForFunction(() => appData._trainingMode === true);
    await page.waitForFunction(() => (appData.squads || []).length > 0 && ((appData.map && appData.map.enemySquads) || []).length > 0);

    const enemyInfo = await page.evaluate(() => {
      const enemies = (appData.map && appData.map.enemySquads) || [];
      return {
        count: enemies.length,
        allImmobile: enemies.every(e => e && e._trainingImmobile === true),
        foxholeHexType: (appData.map.grid['7,8'] || {}).type || null,
        foxholeEnemyOnHex: enemies.filter(e => e && Array.isArray(e.hexPos) && Number(e.hexPos[0]) === 7 && Number(e.hexPos[1]) === 8).length,
      };
    });
    assert.strictEqual(enemyInfo.count, 2, 'single-battle training has exactly 2 enemy squads');
    assert.ok(enemyInfo.allImmobile, 'both training enemies flagged _trainingImmobile');
    assert.strictEqual(enemyInfo.foxholeHexType, 'trenches', 'foxhole hex 7.8 has terrain trenches (from the campaign map)');
    assert.ok(enemyInfo.foxholeEnemyOnHex >= 1, 'an enemy squad stands on the foxhole hex 7.8');

    // v13.251: binoculars-recon step comes before fire and hq (recon first).
    const stepIds = await page.evaluate(() => TRAINING_STEPS.map(s => s.id));
    assert.ok(stepIds.includes('binoculars'), 'training guide includes binoculars-recon step');
    assert(stepIds.indexOf('binoculars') < stepIds.indexOf('fire'), 'binoculars step comes before the fire step (v13.251)');
    assert(stepIds.indexOf('binoculars') < stepIds.indexOf('hq'), 'binoculars step comes before the hq step (v13.251)');

    // End the battle to reset for the campaign-training part.
    await page.evaluate(() => { try { closeTraining(); } catch (e) {} });

    // ============ Point 3: campaign training — passive enemy + orders tasks a–f ============
    await page.evaluate(() => newCampaignTrainingFromMenu());
    await page.waitForFunction(() => appData.campaign && appData.campaign.active, null, {timeout: 8000});
    await page.waitForFunction(() => (appData.campaign.opUnits || []).length > 0, null, {timeout: 8000});
    await page.waitForSelector('#campaignTrainingGuidePanel', {timeout: 5000});

    // Passive AIRF recon platoon at 2.11.
    const passiveEnemy = await page.evaluate(() => {
      const enemies = (appData.campaign.enemyOpUnits || []);
      const e = enemies.find(u => u && /развед/i.test(String(u.name || '')) && !u.isDestroyed);
      return {
        found: !!e,
        col: e ? e.col : null,
        row: e ? e.row : null,
        passive: e ? e._trainingPassive === true : false,
        squadsImmobile: e ? (e.squads || []).every(s => s && s._trainingImmobile === true) : false,
      };
    });
    assert.ok(passiveEnemy.found, 'AIRF recon platoon exists in campaign training');
    assert.strictEqual(passiveEnemy.col, 2, 'AIRF recon platoon at column 2');
    assert.strictEqual(passiveEnemy.row, 11, 'AIRF recon platoon at row 11 (hex 2.11)');
    assert.ok(passiveEnemy.passive, 'AIRF recon platoon flagged _trainingPassive');
    assert.ok(passiveEnemy.squadsImmobile, 'AIRF recon platoon squads flagged _trainingImmobile');

    // Campaign-training guide has the orders tasks a–f after the orders intro.
    const campStepIds = await page.evaluate(() => CAMPAIGN_TRAINING_STEPS.map(s => s.id));
    assert.ok(campStepIds.includes('orders'), 'campaign guide has orders intro step');
    for (const id of ['order_a','order_b','order_c','order_d','order_e','order_f']) {
      assert.ok(campStepIds.includes(id), `campaign guide has task ${id}`);
    }
    assert(campStepIds.indexOf('order_a') > campStepIds.indexOf('orders'), 'order_a after orders intro');
    assert(campStepIds.indexOf('order_f') > campStepIds.indexOf('order_a'), 'order_f after order_a');

    // order_a check: infantry platoon at 8.8 + dig_in order.
    await page.evaluate(() => {
      const units = appData.campaign.opUnits || [];
      const inf = units.find(u => u && u.type === 'infantry_platoon');
      if (inf) { inf.col = 8; inf.row = 8; }
      // Emulate a dig_in order in the active orders list.
      if (typeof hardMode !== 'undefined' && hardMode.enabled) {
        const infIdx = units.indexOf(inf);
        hardMode.orders = hardMode.orders || [];
        hardMode.orders.push({ id: 1, fromUnitId: 0, toUnitId: infIdx, type: 'dig_in', orderType: 'dig_in', status: 'executed', targetHex: '8,8' });
      }
    });
    const orderA = await page.evaluate(() => {
      const step = CAMPAIGN_TRAINING_STEPS.find(s => s.id === 'order_a');
      return campaignTrainingOrdersTaskDone(step);
    });
    assert.strictEqual(orderA, true, 'order_a task detects infantry at 8.8 + dig_in order');

    // order_e check: automatic supply on.
    await page.evaluate(() => {
      const state = ensureSupplyState();
      if (state) state.automatic = true;
    });
    const orderE = await page.evaluate(() => {
      const step = CAMPAIGN_TRAINING_STEPS.find(s => s.id === 'order_e');
      return campaignTrainingOrdersTaskDone(step);
    });
    assert.strictEqual(orderE, true, 'order_e task detects automatic supply on');

    // order_c check: recon order to 3.10 + enemy detected.
    await page.evaluate(() => {
      const enemies = appData.campaign.enemyOpUnits || [];
      const e = enemies.find(u => u && /развед/i.test(String(u.name || '')) && !u.isDestroyed);
      if (e) e.detected = true;
      if (typeof hardMode !== 'undefined' && hardMode.enabled) {
        hardMode.orders = hardMode.orders || [];
        hardMode.orders.push({ id: 2, fromUnitId: 0, toUnitId: 0, type: 'recon', orderType: 'recon', status: 'executed', targetHex: '3,10' });
      }
    });
    const orderC = await page.evaluate(() => {
      const step = CAMPAIGN_TRAINING_STEPS.find(s => s.id === 'order_c');
      return campaignTrainingOrdersTaskDone(step);
    });
    assert.strictEqual(orderC, true, 'order_c task detects recon to 3.10 + enemy detected');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.247: training menu (2 courses), immobile single-battle enemies, campaign orders tasks a–f + passive AIRF.');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
