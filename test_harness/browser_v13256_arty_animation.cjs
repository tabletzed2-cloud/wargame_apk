'use strict';
// v13.257 (тактика п.7) в реальном браузере (390 px и 1440 px):
//  «Непонятен запрос артналёта… нужна анимация идущего артобстрела гекса —
//   и на тактической, и на операционной карте».
//  Проверяем, что обе карты действительно РИСУЮТ: рамку с обратным отсчётом
//  на гексе заявки, вспышку «💥» после пришедшего залпа и метку идущего
//  обстрела (areaFire) на оперативной карте. Текст ловим подменой fillText.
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
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg'})[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r)); let browser;
  const url = `http://127.0.0.1:${server.address().port}/`;
  const startBattle = (page) => page.evaluate(async () => {
    setCampaignTutorialEnabled(false); selectedFaction = 'A.I.R.F.'; newStandaloneBattleFromMenu();
    await new Promise(r => setTimeout(r, 200));
    const own = battleBuilderCatalog('A.I.R.F.'), foe = battleBuilderCatalog('BeVe');
    ['1-й стрелковый', 'Миномет'].forEach(re => battleBuilderAdd(own.find(u => new RegExp(re).test(u.name)), 'player'));
    standaloneWizardGo('enemy');
    ['1-й взвод'].forEach(re => battleBuilderAdd(foe.find(u => new RegExp(re).test(u.name)), 'enemy'));
    standaloneWizardGo('map');
    Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
    standaloneWizardGo('placement');
    standaloneSetAttacker('player');
    standaloneAutoPlacePlayer(); standaloneAutoPlaceEnemy();
    standaloneStartBattle();
    await new Promise(r => setTimeout(r, 300));
    window.isNightTime = () => false; appData.modifiers = (appData.modifiers || []).filter(m => m.name !== 'Ночь');
    // Ловим все надписи, которые canvas получает при отрисовке.
    window.__texts = [];
    const proto = CanvasRenderingContext2D.prototype;
    if (!proto.__patchedForArtyTest) {
      const original = proto.fillText;
      proto.fillText = function (t, x, y) { try { window.__texts.push(String(t)); } catch (e) {} return original.call(this, t, x, y); };
      proto.__patchedForArtyTest = true;
    }
    window.__put = (side, idx, key) => {
      const g = appData.map.grid, f = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
      Object.values(g).forEach(c => { c[f] = (c[f] || []).filter(x => x !== idx); }); g[key][f].push(idx);
      (side === 'enemy' ? appData.map.enemySquads : appData.squads)[idx].hexPos = key.split(',').map(Number);
    };
    appData.squads.forEach((s, i) => __put('player', i, `${1 + (i % 4)},${16 + Math.floor(i / 4) % 3}`));
    appData.map.enemySquads.forEach((s, i) => __put('enemy', i, `${15 + (i % 4)},${1 + Math.floor(i / 4) % 3}`));
    redrawMap();
    return appData._standaloneSetup && appData._standaloneSetup.started;
  });
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block', hasTouch: viewport.width < 500}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});
      assert.ok(await startBattle(page), 'бой начат');
      const res = await page.evaluate(() => {
        const out = {};
        // ── тактическая карта: рисуется рамка идущей заявки ────────────────
        const targetHex = '8,8';
        const turn = Number(currentTurn) || 1;
        const fakeBattle = {id: 'test-battle', hexKey: '8,8', pendingArtillery: [{
          id: 'a1', spotterName: 'тест', batteryName: 'Минометы', shells: 6,
          targetHex, arriveTurn: turn + 2, calledTurn: turn, resolved: false, side: 'player'}]};
        const realRecord = tacticalArtilleryRecord;
        tacticalArtilleryRecord = () => fakeBattle;
        window.__texts.length = 0;
        redrawMap();
        out.pendingTexts = window.__texts.filter(t => /Артналёт/.test(t));
        // ── вспышка пришедшего залпа ──────────────────────────────────────
        window.__texts.length = 0;
        tacticalRegisterArtyFlash(targetHex, 'player', 6);
        redrawMap();
        out.flashTexts = window.__texts.filter(t => /💥/.test(t));
        out.flashes = (appData.map.artyImpactFlashes || []).length;
        // ── оперативная карта: areaFire и заявка тактического боя ─────────
        const camp = appData.campaign || (appData.campaign = {});
        const saved = {opMapGrid: camp.opMapGrid, activeBattles: camp.activeBattles, currentTurn: camp.currentTurn};
        camp.currentTurn = 3;
        camp.opMapGrid = {'2,2': {areaFire: {turn: 3, turnsLeft: 2, rounds: 12, owner: 'player'}}};
        camp.activeBattles = [{id: 'b', hexKey: '5,4', pendingArtillery: [{
          targetHex: '1,1', arriveTurn: 5, shells: 4, resolved: false, side: 'player'}]}];
        const canvas = document.createElement('canvas');
        canvas.width = 400; canvas.height = 400;
        const ctx = canvas.getContext('2d');
        window.__texts.length = 0;
        drawOperationalArtyPendingHexes(ctx, 30);
        out.opTexts = window.__texts.slice();
        Object.assign(camp, saved);
        tacticalArtilleryRecord = realRecord;
        // Заявок больше нет — отрисовка не должна падать на пустом состоянии.
        window.__texts.length = 0;
        redrawMap();
        out.afterTexts = window.__texts.filter(t => /Артналёт|Обстрел/.test(t));
        return out;
      });
      assert.equal(res.pendingTexts.length, 1, 'на тактической карте подписана идущая заявка: ' + JSON.stringify(res.pendingTexts));
      assert.match(res.pendingTexts[0], /Артналёт через 2/, 'виден обратный отсчёт: ' + res.pendingTexts[0]);
      assert.ok(res.flashTexts.includes('💥'), 'пришедший залп вспыхивает на гексе: ' + JSON.stringify(res.flashTexts));
      assert.ok(res.flashes >= 1, 'вспышка зарегистрирована');
      const op = res.opTexts.join(' | ');
      assert.match(op, /💥 12/, 'метка идущего обстрела на оперативной карте: ' + op);
      assert.match(op, /📻/, 'заявка из тактического боя видна на оперативной карте: ' + op);
      assert.deepEqual(res.afterTexts, [], 'после разбора заявок рамок не остаётся');
      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.257 ${viewport.width}: pending artillery call is drawn with a countdown, resolved salvo flashes on the hex, operational map marks ongoing area fire and battle calls.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
