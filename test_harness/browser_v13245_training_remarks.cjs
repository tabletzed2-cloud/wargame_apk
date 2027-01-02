'use strict';
// v13.245: 11 remarks on single-battle training (обучение одиночного боя).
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

    await page.evaluate(() => newTrainingFromMenu());
    await page.waitForFunction(() => appData._trainingMode === true);
    await page.waitForFunction(() => (appData.squads || []).length > 0 && ((appData.map && appData.map.enemySquads) || []).length > 0);

    const data = await page.evaluate(() => {
      const steps = TRAINING_STEPS.map(s => ({ id: s.id, title: s.title, text: s.text }));
      const find = id => steps.find(s => s.id === id);
      const move = find('move');
      const grenades = find('grenades');
      const supply = find('supply');
      const morale = find('morale');
      const cards = find('cards');
      const status = find('status');
      const terrain = find('terrain');
      const hq = find('hq');
      const encircle = find('encircle');
      const kill = find('kill');
      const done = find('done');

      // Remark 8: training map has varied terrain.
      const terrainTypes = new Set();
      for (const k in (appData.map.grid || {})) {
        const t = appData.map.grid[k].type;
        if (t && t !== 'grass') terrainTypes.add(t);
      }

      // Remark 7: guide panel positioned top-left (not bottom-left).
      const panel = document.getElementById('trainingGuidePanel');
      const cs = panel ? getComputedStyle(panel) : null;

      return {
        steps,
        moveText: move ? move.text : '',
        grenadesText: grenades ? grenades.text : '',
        supplyText: supply ? supply.text : '',
        moraleText: morale ? morale.text : '',
        hasCards: !!cards,
        hasStatus: !!status,
        statusText: status ? status.text : '',
        hasTerrain: !!terrain,
        terrainText: terrain ? terrain.text : '',
        terrainTypes: [...terrainTypes],
        hasHq: !!hq,
        hqText: hq ? hq.text : '',
        hasEncircle: !!encircle,
        encircleText: encircle ? encircle.text : '',
        hasKill: !!kill,
        killText: kill ? kill.text : '',
        doneText: done ? done.text : '',
        stepIds: steps.map(s => s.id),
        panelTop: cs ? cs.top : '',
        panelBottom: cs ? cs.bottom : '',
        // Remark 9: kill completion requires enemy destroyed.
        killDoneWithEnemy: (() => {
          try {
            trainingGuide = { idx: TRAINING_STEPS.findIndex(s => s.id === 'kill'), snapshot: trainingSnapshot() };
            return trainingStepDone(TRAINING_STEPS.find(s => s.id === 'kill'));
          } catch (e) { return 'err:' + e.message; }
        })(),
        killDoneAfterDestroy: (() => {
          try {
            (appData.map.enemySquads || []).forEach(e => { e.isDestroyed = true; e.status = 'destroyed'; e.fighters = []; });
            trainingGuide = { idx: TRAINING_STEPS.findIndex(s => s.id === 'kill'), snapshot: trainingSnapshot() };
            return trainingStepDone(TRAINING_STEPS.find(s => s.id === 'kill'));
          } catch (e) { return 'err:' + e.message; }
        })()
      };
    });

    // Remark 1: move step uses "перемещайте", not "перемешивайте".
    assert(/перемещайте/i.test(data.moveText), 'remark 1: move step says перемещайте');
    assert(!/перемешивайте|перемешивание/i.test(data.moveText), 'remark 1: no перемешивайте');

    // Remark 2: grenades step says ДОТу, not ДОТУ.
    assert(/ДОТу/.test(data.grenadesText), 'remark 2: grenades step says ДОТу');
    assert(!/ДОТУ/.test(data.grenadesText), 'remark 2: no ДОТУ');

    // Remark 3: status-icon step exists and describes icons.
    assert(data.hasStatus, 'remark 3: status step exists');
    assert(/Обнаружен|Скрыт|Подавлен/.test(data.statusText), 'remark 3: status step describes icons');

    // Remark 4: supply step says отправьте бойца, not отведите отряд.
    assert(/отправьте бойца/.test(data.supplyText), 'remark 4: supply step says отправьте бойца');
    assert(!/отведите отряд/.test(data.supplyText), 'remark 4: no отведите отряд');

    // Remark 5: morale step — no bracketed emoji, "поддаться панике", describes effects/boosts.
    assert(!/🫡/.test(data.moraleText), 'remark 5: no bracketed emoji in morale text');
    assert(/поддаться панике/.test(data.moraleText), 'remark 5: says поддаться панике');
    assert(!/сломаться|сломать/.test(data.moraleText), 'remark 5: no сломаться');
    assert(/перевес сил|бронетехника|командир/.test(data.moraleText), 'remark 5: describes what lowers morale');
    assert(/поднимается|поддержка|успех/.test(data.moraleText), 'remark 5: describes what raises morale');

    // Remark 6: cards step removed from single-battle training.
    assert(!data.hasCards, 'remark 6: cards step removed from single-battle training');

    // Remark 7: guide panel is top-left, not bottom-left (does not cover turn button).
    assert.equal(data.panelTop, '10px', 'remark 7: guide panel positioned top:10px');
    assert(data.panelBottom !== '10px', 'remark 7: guide panel not pinned to bottom:10px');

    // Remark 8: terrain step exists + map has varied terrain types.
    assert(data.hasTerrain, 'remark 8: terrain step exists');
    assert(/дорога|трава|лес|склоны|вода/.test(data.terrainText), 'remark 8: terrain step describes terrain & costs');
    assert(data.terrainTypes.includes('forest'), 'remark 8: map has forest');
    assert(data.terrainTypes.includes('road'), 'remark 8: map has road');
    // ⚡ v13.319: обучение играет на настоящей карте кампаний «8.8 лес-дорога»
    //    как есть (v13.249) — холмов/воды там нет; проверяем фактический набор.
    assert(data.terrainTypes.includes('bushes'), 'remark 8: map has bushes');
    assert(data.terrainTypes.includes('trenches'), 'remark 8: map has trenches');

    // Remark 9: kill step before done; completion requires enemy destroyed.
    assert(data.hasKill, 'remark 9: kill step exists');
    const killIdx = data.stepIds.indexOf('kill');
    const doneIdx = data.stepIds.indexOf('done');
    assert(killIdx >= 0 && doneIdx > killIdx, 'remark 9: kill step before done');
    assert(/уничтож|отступили/.test(data.killText), 'remark 9: kill step mentions destroying/retreating enemy');
    assert.equal(data.killDoneWithEnemy, false, 'remark 9: kill not done while enemy alive');
    assert.equal(data.killDoneAfterDestroy, true, 'remark 9: kill done after enemy destroyed');

    // Remark 10: HQ step exists and describes binoculars + morale restoration.
    assert(data.hasHq, 'remark 10: hq step exists');
    assert(/бинокль|разведка/.test(data.hqText), 'remark 10: hq step mentions binoculars/recon');
    assert(/восстанов|дух/.test(data.hqText), 'remark 10: hq step mentions restoring morale');

    // Remark 11: encirclement step exists and describes окружение.
    assert(data.hasEncircle, 'remark 11: encircle step exists');
    assert(/окружен|окружение|кольцо/.test(data.encircleText), 'remark 11: encircle step describes окружение');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.245: 11 single-battle training remarks.');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
