'use strict';
// v13.248: 6 training-rework points —
//  1) single-battle training map is centered on hex 8.8: forest there, road through the map;
//  2) on phones the training panel no longer squeezes the «Отряд и размещение» panel;
//  3) the terrain step explains which terrain gives which cover;
//  4) step 10 is the platoon HQ (Штаб взвода), and in-game the platoon HQ boosts the
//     morale of its squads within 2 hexes by 15 (no stacking from two HQs);
//  5) the fire lesson comes AFTER encirclement, and the encirclement task names the
//     hexes to occupy to encircle the enemy;
//  6) the done-step text says «Уничтожив два вражеских отряда».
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

    // ============ Point 1: training map — hex 8.8 forest, road through the map ============
    await page.evaluate(() => newTrainingFromMenu());
    await page.waitForFunction(() => appData._trainingMode === true);
    await page.waitForFunction(() => (appData.squads || []).length > 0 && ((appData.map && appData.map.enemySquads) || []).length > 0);

    const mapInfo = await page.evaluate(() => {
      const g = (appData.map && appData.map.grid) || {};
      const enemies = (appData.map && appData.map.enemySquads) || [];
      return {
        hex88: (g['8,8'] || {}).type || null,
        road10: (g['10,10'] || {}).type || null,
        road10b: (g['8,10'] || {}).type || null,
        waterWest: (g['2,10'] || {}).type || null,
        waterEast: (g['15,10'] || {}).type || null,
        trench108: (g['10,8'] || {}).type || null,
        enemyCount: enemies.length,
        enemyImmobile: enemies.every(e => e && e._trainingImmobile === true),
        enemyOn108: enemies.filter(e => e && Array.isArray(e.hexPos) && Number(e.hexPos[0]) === 10 && Number(e.hexPos[1]) === 8).length,
      };
    });
    assert.strictEqual(mapInfo.hex88, 'forest', 'hex 8.8 is forest');
    assert.strictEqual(mapInfo.road10, 'road', 'hex 10.10 is road (road corridor)');
    assert.strictEqual(mapInfo.road10b, 'road', 'hex 8.10 is road (road corridor)');
    assert.strictEqual(mapInfo.waterWest, 'water', 'west end of the road at 2.10 is water');
    assert.strictEqual(mapInfo.waterEast, 'water', 'east end of the road at 15.10 is water');
    assert.strictEqual(mapInfo.trench108, 'trenches', 'foxhole hex 10.8 still has terrain trenches');
    assert.strictEqual(mapInfo.enemyCount, 2, 'still exactly 2 enemy squads');
    assert.ok(mapInfo.enemyImmobile, 'training enemies still flagged _trainingImmobile');
    assert.ok(mapInfo.enemyOn108 >= 1, 'an enemy squad still stands on the foxhole hex 10.8');

    // ============ Point 2: terrain step explains cover ============
    const terrainStep = await page.evaluate(() => {
      const step = TRAINING_STEPS.find(s => s.id === 'terrain');
      return { title: step.title, text: step.text };
    });
    assert(/укрыт/i.test(terrainStep.title + ' ' + terrainStep.text), 'terrain step mentions cover (укрытие)');
    assert(/лес/i.test(terrainStep.text) && /дорога/i.test(terrainStep.text), 'terrain step names forest and road');

    // ============ Point 3: step order and step texts ============
    const stepsInfo = await page.evaluate(() => {
      const ids = TRAINING_STEPS.map(s => s.id);
      const hq = TRAINING_STEPS.find(s => s.id === 'hq');
      const bin = TRAINING_STEPS.find(s => s.id === 'binoculars');
      const done = TRAINING_STEPS.find(s => s.id === 'done');
      return {
        ids,
        encircleIdx: ids.indexOf('encircle'),
        fireIdx: ids.indexOf('fire'),
        hqTitle: hq.title, hqText: hq.text,
        binText: bin.text,
        doneText: done.text,
      };
    });
    assert(stepsInfo.encircleIdx >= 0 && stepsInfo.fireIdx >= 0 && stepsInfo.encircleIdx < stepsInfo.fireIdx,
      'encircle step comes before the fire step');
    assert.strictEqual(stepsInfo.hqTitle, 'Штаб взвода', 'hq step title is Штаб взвода (not Штаб батальона)');
    assert(!/штаб батальона/i.test(stepsInfo.hqTitle), 'hq step does not mention battalion HQ');
    assert(/15/.test(stepsInfo.hqText) && /не суммир/i.test(stepsInfo.hqText), 'hq step describes +15 morale boost without stacking');
    assert(/штаб взвода/i.test(stepsInfo.binText), 'binoculars step says штаб взвода');
    assert(!/штаб батальона/i.test(stepsInfo.binText), 'binoculars step does not mention battalion HQ');
    assert(/Уничтожив два вражеских отряда/.test(stepsInfo.doneText), 'done step says «Уничтожив два вражеских отряда»');
    assert(!/двух вражеских отрядов/.test(stepsInfo.doneText), 'done step no longer says «двух вражеских отрядов»');

    // The encirclement task names the hexes to occupy.
    const encircleStep = await page.evaluate(() => {
      const step = TRAINING_STEPS.find(s => s.id === 'encircle');
      return step.text;
    });
    for (const hex of ['8.6', '9.7', '10.5']) {
      assert(encircleStep.includes(hex), `encircle step names hex ${hex} to approach`);
    }

    // ============ Point 4: platoon HQ morale boost (+15, no stacking) ============
    const hqBoost = await page.evaluate(() => {
      const squads = appData.squads || [];
      const hq = squads.find(s => s && /штаб/i.test(String(s.name || '')));
      if (!hq) return { found: false };
      const sub = squads.find(s => s && s !== hq && !/штаб/i.test(String(s.name || '')) && Array.isArray(s.fighters) && s.fighters.length);
      if (!sub) return { found: false };
      const place = (squad, col, row) => {
        const grid = appData.map.grid;
        const key = col + ',' + row;
        Object.values(grid).forEach(c => {
          if (c && Array.isArray(c.squadIds)) c.squadIds = c.squadIds.filter(i => appData.squads[i] !== squad);
        });
        const cell = grid[key];
        if (!cell) return;
        cell.squadIds = cell.squadIds || [];
        const idx = appData.squads.indexOf(squad);
        if (!cell.squadIds.includes(idx)) cell.squadIds.push(idx);
        squad.hexPos = [col, row];
      };
      // HQ at 8.8, subordinate at 9.8 — distance 1, within the 2-hex radius.
      place(hq, 8, 8);
      place(sub, 9, 8);
      // Second HQ of the same unit within range (10.9, distance 2) — the bonus
      // must NOT stack: one phase application stays +15, not +30.
      const hq2 = JSON.parse(JSON.stringify(hq));
      hq2.name = 'Штаб взвода №2 Бельгийцы · тест';
      hq2.opUnitName = hq.opUnitName;
      hq2.hexPos = [10, 9];
      appData.squads.push(hq2);
      const grid = appData.map.grid;
      const cell2 = grid['10,9'];
      cell2.squadIds = cell2.squadIds || [];
      cell2.squadIds.push(appData.squads.length - 1);
      sub.currentMorale = 50;
      tacticalApplyPlatoonHqMoraleBoost();
      const afterTwo = Number(sub.currentMorale);
      // Both HQs moved far away — no boost.
      place(hq, 0, 0);
      place(hq2, 1, 0);
      sub.currentMorale = 50;
      tacticalApplyPlatoonHqMoraleBoost();
      const afterFar = Number(sub.currentMorale);
      // Only the first HQ back in range — one application is again exactly +15.
      place(hq, 8, 8);
      sub.currentMorale = 50;
      tacticalApplyPlatoonHqMoraleBoost();
      const afterOne = Number(sub.currentMorale);
      // Clean up the extra squad.
      const idx2 = appData.squads.indexOf(hq2);
      if (idx2 >= 0) appData.squads.splice(idx2, 1);
      Object.values(grid).forEach(c => {
        if (c && Array.isArray(c.squadIds)) c.squadIds = c.squadIds.filter(i => i !== idx2);
      });
      return { found: true, afterOne, afterTwo, afterFar, hqName: hq.name, subName: sub.name };
    });
    assert.ok(hqBoost.found, 'training battle has a Штаб взвода squad');
    assert.strictEqual(hqBoost.afterOne, 65, 'HQ within 2 hexes raises subordinate morale 50 → 65 (+15)');
    assert.strictEqual(hqBoost.afterTwo, 65, 'two HQs in range do NOT stack — still 65');
    assert.strictEqual(hqBoost.afterFar, 50, 'no HQ in range — morale stays 50');

    // ============ Point 5: encircle completion — ring hexes occupied ============
    const encircleDone = await page.evaluate(() => {
      const step = TRAINING_STEPS.find(s => s.id === 'encircle');
      const squads = (appData.squads || []).filter(s => s && !tacticalEnemyIsNeutralized(s));
      const place = (squad, col, row) => {
        const grid = appData.map.grid;
        const key = col + ',' + row;
        Object.values(grid).forEach(c => {
          if (c && Array.isArray(c.squadIds)) c.squadIds = c.squadIds.filter(i => appData.squads[i] !== squad);
        });
        const cell = grid[key];
        if (!cell) return;
        cell.squadIds = cell.squadIds || [];
        const idx = appData.squads.indexOf(squad);
        if (!cell.squadIds.includes(idx)) cell.squadIds.push(idx);
        squad.hexPos = [col, row];
      };
      const ring = [[8, 6], [9, 7], [10, 5]];
      const take = squads.slice(0, ring.length);
      ring.forEach(([c, r], i) => place(take[i], c, r));
      return trainingStepDone(step);
    });
    assert.strictEqual(encircleDone, true, 'encircle step completes when the ring hexes 8.6 / 9.7 / 10.5 are occupied');

    // ============ Point 6: on phones the training panel stays narrow ============
    await page.setViewportSize({width: 390, height: 844});
    await page.evaluate(() => { try { closeTraining(); } catch (e) {} });
    await page.evaluate(() => newTrainingFromMenu());
    await page.waitForSelector('#trainingGuidePanel', {timeout: 5000});
    const phonePanel = await page.evaluate(() => {
      const panel = document.getElementById('trainingGuidePanel');
      const cs = getComputedStyle(panel);
      return { width: cs.width, maxHeight: cs.maxHeight };
    });
    assert.ok(parseFloat(phonePanel.width) <= 280, `training panel narrow on phone (width ${phonePanel.width})`);
    // The «Отряд и размещение» panel exists for the player to reach.
    const sidebar = await page.evaluate(() => {
      const sb = document.getElementById('playerTacticalSidebar');
      return { exists: !!sb, label: sb ? sb.getAttribute('aria-label') : null };
    });
    assert.ok(sidebar.exists, '«Отряд и размещение» sidebar exists on the tactical screen');
    assert.strictEqual(sidebar.label, 'Отряд и размещение', 'sidebar aria-label is Отряд и размещение');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.248: training map 8.8 forest/road, phone panel fix, terrain cover, platoon-HQ morale +15 (no stacking), encircle-before-fire, done-text fix.');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
