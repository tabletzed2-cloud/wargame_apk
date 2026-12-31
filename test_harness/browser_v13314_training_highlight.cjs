'use strict';
// ⚡ v13.314 (обучение, п.1): одиночное обучение = кампанийное.
//   • каждый шаг (кроме done) несёт короткую строку-задачу «🎯 Задача:»;
//   • hl-селекторы подсвечивают кнопки текущего шага классом .training-hl
//     (как campaignTrainingApplyHighlight в обучении кампании);
//   • подсветка снимается при сворачивании/выходе из обучения.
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
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });

    await page.evaluate(() => newTrainingFromMenu());
    await page.waitForFunction(() => appData._trainingMode === true);
    await page.waitForFunction(() => (appData.squads || []).length > 0);
    await page.waitForSelector('#trainingGuidePanel', { timeout: 5000 });

    // 1) Tasks on every step except done; hl declared on action steps.
    const shape = await page.evaluate(() => {
      const byId = {};
      TRAINING_STEPS.forEach(s => { byId[s.id] = s; });
      return {
        total: TRAINING_STEPS.length,
        allTasks: TRAINING_STEPS.filter(s => s.id !== 'done').every(s => typeof s.task === 'string' && s.task.length > 0),
        hlSteps: ['select', 'move', 'detection', 'binoculars', 'fire', 'suppress', 'grenades', 'supply', 'turn', 'kill']
          .every(id => Array.isArray(byId[id].hl) && byId[id].hl.length > 0),
        maxText: Math.max(...TRAINING_STEPS.map(s => s.text.length))
      };
    });
    assert.strictEqual(shape.allTasks, true, 'every solo step carries a short task line');
    assert.strictEqual(shape.hlSteps, true, 'action steps declare hl selectors');
    assert.ok(shape.maxText <= 280, `step texts are short (max ${shape.maxText} chars)`);

    // 2) Task line rendered in the guide panel.
    const taskShown = await page.evaluate(() => {
      trainingJumpTo(TRAINING_STEPS.findIndex(s => s.id === 'binoculars'));
      const panel = document.getElementById('trainingGuidePanel');
      return panel && panel.innerHTML.includes('training-guide-task') && panel.innerHTML.includes('🎯 Задача:');
    });
    assert.strictEqual(taskShown, true, 'guide renders the 🎯 Задача line');

    // 3) Highlight actually lands on the turn button of the turn step.
    const hlTurn = await page.evaluate(() => {
      trainingJumpTo(TRAINING_STEPS.findIndex(s => s.id === 'turn'));
      const hit = document.querySelector('button[onclick="nextTurn()"]');
      return { present: !!hit, highlighted: !!(hit && hit.classList.contains('training-hl')) };
    });
    assert.ok(hlTurn.present, 'nextTurn button exists in battle UI');
    assert.strictEqual(hlTurn.highlighted, true, 'turn step highlights the «Завершить ход» button');

    // 4) Highlight moves with the step (select step → squad selector wrap).
    const hlSelect = await page.evaluate(() => {
      trainingJumpTo(TRAINING_STEPS.findIndex(s => s.id === 'select'));
      const hit = document.querySelector('#battleSquadToPlaceWrap');
      const stale = document.querySelector('button[onclick="nextTurn()"]');
      return {
        highlighted: !!(hit && hit.classList.contains('training-hl')),
        staleCleared: !(stale && stale.classList.contains('training-hl'))
      };
    });
    assert.strictEqual(hlSelect.highlighted, true, 'select step highlights the squad selector');
    assert.strictEqual(hlSelect.staleCleared, true, 'previous step highlight is cleared on jump');

    // 5) Collapse clears highlight; closing training clears it too.
    const cleared = await page.evaluate(() => {
      trainingJumpTo(TRAINING_STEPS.findIndex(s => s.id === 'turn'));
      const on = document.querySelectorAll('.training-hl').length > 0;
      toggleTrainingGuide();
      const afterCollapse = document.querySelectorAll('.training-hl').length;
      trainingExpandGuide();
      const afterExpand = document.querySelectorAll('.training-hl').length;
      closeTraining();
      const afterClose = document.querySelectorAll('.training-hl').length;
      return { on, afterCollapse, afterExpand, afterClose };
    });
    assert.ok(cleared.on, 'highlight present on turn step');
    assert.strictEqual(cleared.afterCollapse, 0, 'collapsing the guide clears highlight');
    assert.ok(cleared.afterExpand > 0, 'expanding reapplies highlight');
    assert.strictEqual(cleared.afterClose, 0, 'closing training clears highlight');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    console.log('PASS browser_v13314_training_highlight');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
