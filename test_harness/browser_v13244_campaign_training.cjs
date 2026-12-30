'use strict';
// v13.244: campaign training — seeds a mini battalion on the operational map
// and runs a guided tour through the order functions.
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

    // Launcher exists and is wired to the menu button.
    assert.equal(await page.evaluate(() => typeof newCampaignTrainingFromMenu), 'function', 'campaign training launcher exists');
    // ⚡ v13.312: единая кнопка «Обучение» (v13.247 убрала отдельную кнопку кампании).
    assert.ok(await page.locator('#btnTrainingMenu').count(), 'single training menu button present');
    assert.equal(await page.locator('#btnCampaignTrainingMenu').count(), 0, 'old separate campaign-training button removed');

    // Launch campaign training (wait for the async map load + guide).
    await page.evaluate(() => newCampaignTrainingFromMenu());
    // Campaign becomes active with mini battalions.
    await page.waitForFunction(() => appData.campaign && appData.campaign.active, null, {timeout: 8000});
    assert.equal(await page.evaluate(() => appData.campaign.scenario), 'valencia', 'campaign scenario set');
    assert.equal(await page.evaluate(() => appData.campaign.playerFaction), 'BeVe', 'player faction BeVe');

    // Mini player battalion has the representative unit types.
    const types = await page.evaluate(() => {
      const u = (appData.campaign.battalions.player.units || []);
      return u.map(x => x.type);
    });
    for (const t of ['hq', 'infantry_company', 'at_battery']) assert.ok(types.includes(t), 'mini battalion includes ' + t);
    // Single recon enemy battalion.
    const enemyTypes = await page.evaluate(() => (appData.campaign.battalions.enemy.units || []).map(x => x.type));
    assert.equal(enemyTypes.length, 1, 'enemy battalion is a single reconnaissance unit');

    // Operational units built; enemy recon passively placed.
    await page.waitForFunction(() => (appData.campaign.opUnits || []).length > 0, null, {timeout: 8000});
    await page.waitForFunction(() => {
      const e = (appData.campaign.enemyOpUnits || []);
      return e.length > 0 && e.every(u => u && Number.isFinite(u.col) && Number.isFinite(u.row));
    }, null, {timeout: 8000});
    const enemyPlaced = await page.evaluate(() => {
      const e = (appData.campaign.enemyOpUnits || []);
      return e.length && e.every(u => Number.isFinite(u.col) && Number.isFinite(u.row));
    });
    assert.equal(enemyPlaced, true, 'enemy recon passively placed on the map');

    // Operational map screen is visible.
    assert.equal(await page.evaluate(() => document.getElementById('campaignMapScreen').style.display), 'block', 'operational map visible');

    // Замечание 1: панель подготовки открывается автоматически.
    assert.equal(await page.evaluate(() => document.getElementById('opSetupWizard').style.display), 'block', 'setup panel auto-opened');
    assert.ok(await page.locator('#opSetupWizard .op-setup-title').count() >= 1, 'setup panel shows stage title');
    // Замечание 11: модальное окно этапа показывается в начале обучения.
    await page.waitForSelector('#campaignTutorialModal', {timeout: 5000});
    assert.equal(await page.evaluate(() => document.getElementById('campaignTutorialModal').style.display), 'flex', 'stage tutorial modal shown at start');
    const modalText = await page.locator('#campaignTutorialModal').textContent();
    assert(/Размещение войск/.test(modalText), 'placement stage modal describes the stage');
    await page.locator('#campaignTutorialModal button').click();
    await page.waitForFunction(() => document.getElementById('campaignTutorialModal').style.display === 'none', null, {timeout: 3000});

    // Замечание 4: панель подготовки сворачивается.
    assert.ok(await page.locator('#opSetupWizard #opSetupCollapseBtn').count() === 1, 'setup panel has collapse button');
    await page.evaluate(() => { const b = document.getElementById('opSetupCollapseBtn'); if (b) b.click(); });
    assert.equal(await page.evaluate(() => document.getElementById('opSetupWizard').classList.contains('is-collapsed')), true, 'setup panel collapses');

    // Замечание 7: телефон штаба батальона активен (можно выдать связь).
    const phoneOk = await page.evaluate(() => {
      const hq = getSignalHQ();
      const hqId = hq ? appData.campaign.opUnits.indexOf(hq) : -1;
      return typeof hasActivePhoneAt === 'function' ? hasActivePhoneAt(hqId) : false;
    });
    assert.equal(phoneOk, true, 'battalion HQ phone is active for issuing comms');

    // Guide panel shows step 1.
    await page.waitForSelector('#campaignTrainingGuidePanel', {timeout: 5000});
    const guideText = await page.locator('#campaignTrainingGuidePanel').textContent();
    assert(/шаг 1 из/.test(guideText), 'campaign training guide shows step 1');

    // Advance through all steps manually.
    await page.evaluate(() => { campaignTrainingGuide.idx = CAMPAIGN_TRAINING_STEPS.length - 1; renderCampaignTrainingGuide(); });
    const lastText = await page.locator('#campaignTrainingGuidePanel').textContent();
    assert(/Обучение по кампании завершено/.test(lastText), 'guide reaches completion');
    assert.equal(await page.locator('#campaignTrainingGuidePanel button[onclick="campaignTrainingStopGuide()"]').count(), 1, 'exit button on completion');

    // Stop guide clears the panel.
    await page.evaluate(() => campaignTrainingStopGuide());
    assert.equal(await page.evaluate(() => document.getElementById('campaignTrainingGuidePanel').style.display), 'none', 'guide hidden after exit');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.244: campaign training (mini battalion + order-function guide).');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
