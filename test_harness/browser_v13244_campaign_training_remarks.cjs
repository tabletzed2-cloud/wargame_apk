'use strict';
// v13.244: campaign training remarks — ДОты в батальоне, цвет кабеля, задачи, popup.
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

    await page.evaluate(() => newCampaignTrainingFromMenu());
    await page.waitForFunction(() => appData.campaign && appData.campaign.active, null, {timeout: 8000});
    await page.waitForFunction(() => (appData.campaign.opUnits || []).length > 0, null, {timeout: 8000});

    // Замечание 3: ДОты есть в батальоне и в opUnits.
    const batTypes = await page.evaluate(() => (appData.campaign.battalions.player.units || []).map(x => x.type));
    assert.ok(batTypes.includes('dots'), 'mini battalion includes dots unit (remark 3)');
    const dotOpUnits = await page.evaluate(() => {
      return (appData.campaign.opUnits || []).filter(u => u && (u.type === 'dots' || /ДОТ/i.test(u.name || '')));
    });
    assert.ok(dotOpUnits.length >= 2, 'at least 2 DOT opUnits created (remark 3)');
    const dotNames = dotOpUnits.map(u => u.name).join(', ');
    assert(/ДОТ Bosh/.test(dotNames) && /ДОТ Van Hees/.test(dotNames), 'DOT opUnits are Bosh and Van Hees (remark 3)');

    // Замечание 1/2/4/5: текст этапа связи содержит цвет кабеля, длину, коммутатор, посыльных; нет «гексаам».
    await page.waitForSelector('#campaignTrainingGuidePanel', {timeout: 5000});
    const commStep = await page.evaluate(() => {
      const idx = CAMPAIGN_TRAINING_STEPS.findIndex(s => s.stage === 'communications');
      return CAMPAIGN_TRAINING_STEPS[idx];
    });
    assert(/голубым/.test(commStep.text), 'comm step text mentions blue cable (remark 1)');
    assert(/7 гексов/.test(commStep.text), 'comm step text mentions cable length 7 hexes (remark 2)');
    assert(/коммутатор/.test(commStep.text), 'comm step text mentions switchboard (remark 2)');
    assert(/перерезать/.test(commStep.text), 'comm step text mentions cutting the line (remark 2)');
    assert(/посыльный|посыльных/.test(commStep.text), 'comm step text mentions messengers (remark 5)');
    assert(!/гексаам/.test(commStep.text), 'comm step text has no typo «гексаам» (remark 4)');

    // Замечание 7: опечатки в приказах исправлены.
    const ordersStep = await page.evaluate(() => {
      const idx = CAMPAIGN_TRAINING_STEPS.findIndex(s => s.stage === 'orders');
      return CAMPAIGN_TRAINING_STEPS[idx];
    });
    assert(!/входящих враги/.test(ordersStep.text), 'orders step has no «входящих враги» (remark 7)');
    assert(/входящих врагов/.test(ordersStep.text), 'orders step says «входящих врагов» (remark 7)');
    assert(!/истощатсь/.test(ordersStep.text), 'orders step has no «истощатсь» (remark 7)');
    assert(/истощатся/.test(ordersStep.text), 'orders step says «истощатся» (remark 7)');

    // Замечание 8: каждый этап имеет задачу (task).
    const tasks = await page.evaluate(() => CAMPAIGN_TRAINING_STEPS.map(s => s.task || ''));
    for (let i = 0; i < tasks.length - 1; i++) {
      assert.ok(tasks[i].length > 0, `step ${i + 1} has a task (remark 8)`);
    }

    // Замечание 8: задача отображается в рендеринге гида.
    await page.evaluate(() => { campaignTrainingGuide.idx = 0; renderCampaignTrainingGuide(); });
    const guideHtml = await page.locator('#campaignTrainingGuidePanel').innerHTML();
    assert(/training-guide-task/.test(guideHtml), 'guide renders task block (remark 8)');
    assert(/Задача/.test(guideHtml), 'guide shows «Задача» label (remark 8)');

    // Замечание 6: на этапе связи выбор юнита не открывает opUnitInfoPopup.
    // Переходим на этап связи.
    await page.evaluate(() => {
      appData.campaign.opSetupStage = 'communications';
      try { showCommunicationPanel(true); } catch (e) {}
    });
    await page.waitForFunction(() => {
      const p = document.getElementById('communicationPanel');
      return p && p.style.display === 'block';
    }, null, {timeout: 5000});
    // Выбираем первый не-штабный юнит кликом по карте (simulate via direct call).
    const popupBefore = await page.evaluate(() => {
      const p = document.getElementById('opUnitInfoPopup');
      return p ? (p.hidden ? 'hidden' : 'visible') : 'none';
    });
    // Выбираем юнит через handleOpMapClick path — для проверки используем showOpUnitInfoPopup guard.
    const guardWorks = await page.evaluate(() => {
      // На этапе связи showOpUnitInfoPopup не должен открываться при клике.
      // Проверим, что функция showCommunicationPanel закрывает открытую карточку.
      const unit = (appData.campaign.opUnits || []).find(u => u && !isStaticOpUnit(u) && u.ap > 0);
      if (!unit) return 'no-movable-unit';
      if (typeof showOpUnitInfoPopup === 'function') showOpUnitInfoPopup(unit);
      const popup = document.getElementById('opUnitInfoPopup');
      const wasVisible = popup && !popup.hidden;
      // Открываем панель связи — должна закрыть popup.
      showCommunicationPanel(true);
      const after = popup && popup.hidden;
      return { wasVisible, afterClosed: after };
    });
    assert.ok(guardWorks && guardWorks.wasVisible === true, 'popup was open before comm panel (remark 6)');
    assert.ok(guardWorks && guardWorks.afterClosed === true, 'comm panel closes unit popup (remark 6)');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.244: campaign training remarks (DOTs, cable, tasks, popup guard).');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
