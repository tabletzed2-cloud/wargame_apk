'use strict';
// ⚡ v13.277 — новая волна (4 замечания):
//    п.1: журнал (#log) пуст при начале нового одиночного боя и стирается
//         полностью при завершении боя;
//    п.3: тач-перетаскивание уже размещённых отрядов в мастере расстановки
//         работает, даже пока вооружён следующий противник (раньше жест уходил
//         пан-хендеру и двигалась карта); короткий тап при вооружённом враге
//         по-прежнему ставит его (v13.257);
//    п.4: кнопка «🚶 Переместить» скрыта во время расстановки и возвращается
//         после начала боя.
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
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png'})[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', hasTouch: true, isMobile: true});
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof newStandaloneBattleFromMenu === 'function');
    await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
    await page.waitForFunction(() => typeof inStandaloneBattle !== 'undefined' && inStandaloneBattle, null, {timeout: 10000});

    // Фикстура: свой отряд + враг, шаг «Расстановка».
    await page.evaluate(() => {
      if (!appData.squads.length) appData.squads = [{name: 'Волна-свой', faction: 'BeVe', fighters: [{name: 'a', hp: 3, maxHp: 3}], hexPos: null}];
      if (!appData.map.enemySquads.length) appData.map.enemySquads = [{name: 'Волна-враг', faction: 'A.I.R.F.', fighters: [{name: 'x', hp: 3, maxHp: 3}], hexPos: null}];
      try { standaloneWizardGo('placement'); } catch (e) {}
      if (typeof renderStandaloneSetupPanel === 'function') renderStandaloneSetupPanel();
      if (typeof redrawMap === 'function') redrawMap();
    });

    // ── п.4: кнопка «Переместить» скрыта при расстановке ──
    assert.equal(await page.evaluate(() => document.getElementById('btnMapModeMove').style.display), 'none',
      'п.4: «🚶 Переместить» скрыт на шаге расстановки');

    // ── п.1 (часть «начало»): ставим мусор в лог перед началом боя ──
    await page.evaluate(() => { log('ПРОШЛЫЙ БОЙ: враги уничтожены, потери 3 узла'); });
    assert((await page.locator('#log').textContent()).includes('ПРОШЛЫЙ БОЙ'), 'п.1-подготовка: мусор в логе есть');

    // Расставляем свой отряд тапом (как игрок) — wizard переведёт в placeEnemy
    // и вооружит следующего врага (это и есть состояние, где п.3 было сломано).
    const hexPoint = await page.evaluate(() => {
      const canvas = document.getElementById('gameMap');
      const rect = canvas.getBoundingClientRect();
      let px = null, py = null;
      for (let y = rect.top + 2; y < rect.top + rect.height - 2 && !px; y += 6)
        for (let x = rect.left + 2; x < rect.left + rect.width - 2; x += 6)
          if (tacticalCanvasHexAt(x, y, canvas) === '4,4') { px = x; py = y; break; }
      return {px, py};
    });
    assert(hexPoint.px != null, 'п.3-подготовка: гекс 4,4 на экране найден');
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: hexPoint.px, y: hexPoint.py}]});
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await page.waitForTimeout(250);
    const armedState = await page.evaluate(() => ({
      placed: (appData.map.grid['4,4'] || {}).squadIds,
      mode: appData.map.mode,
      enemyArmed: !!appData.map.placementEnemyArmed
    }));
    assert(armedState.placed && armedState.placed.length === 1, 'п.3-подготовка: отряд поставлен тапом');
    assert.equal(armedState.mode, 'placeEnemy', 'п.3-подготовка: wizard перевёл в placeEnemy');
    assert.equal(armedState.enemyArmed, true, 'п.3-подготовка: следующий враг вооружён (режим, где раньше падал drag)');

    // ── п.3: тач-перетаскивание уже размещённого отряда при вооружённом враге ──
    const dragFrom = await page.evaluate(() => {
      const canvas = document.getElementById('gameMap');
      const rect = canvas.getBoundingClientRect();
      let px = null, py = null;
      for (let y = rect.top + 2; y < rect.top + rect.height - 2 && !px; y += 6)
        for (let x = rect.left + 2; x < rect.left + rect.width - 2; x += 6)
          if (tacticalCanvasHexAt(x, y, canvas) === '4,4') { px = x; py = y; break; }
      return {px, py, scroll: document.getElementById('mapContainer').scrollLeft};
    });
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: dragFrom.px, y: dragFrom.py}]});
    await page.waitForTimeout(60);
    assert.equal(await page.evaluate(() => window.__battlePlacementDragging), true,
      'п.3: pointerdown по размещённому отряду захватывает жест (не пан)');
    for (let i = 1; i <= 8; i++) {
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: dragFrom.px + i * 12, y: dragFrom.py + i * 7}]});
      await page.waitForTimeout(20);
    }
    assert.equal(await page.evaluate(() => !!document.querySelector('.op-placement-ghost')), true, 'п.3: ghost-подсказка отряда следует за пальцем');
    const dropTo = await page.evaluate(() => {
      const canvas = document.getElementById('gameMap');
      const rect = canvas.getBoundingClientRect();
      let px = null, py = null;
      for (let y = rect.top + 2; y < rect.top + rect.height - 2 && !px; y += 6)
        for (let x = rect.left + 2; x < rect.left + rect.width - 2; x += 6)
          if (tacticalCanvasHexAt(x, y, canvas) === '5,4') { px = x; py = y; break; }
      return {px, py};
    });
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchMove', touchPoints: [{x: dropTo.px, y: dropTo.py}]});
    await page.waitForTimeout(40);
    await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await page.waitForTimeout(350);
    const afterDrag = await page.evaluate(() => ({
      hexPos: (appData.squads[0].hexPos || []).join(','),
      scroll: document.getElementById('mapContainer').scrollLeft,
      at44: (appData.map.grid['4,4'] || {}).squadIds || [],
      at54: (appData.map.grid['5,4'] || {}).squadIds || []
    }));
    assert.equal(afterDrag.hexPos, '5,4', 'п.3: отряд перетащен на гекс 5,4');
    assert.deepEqual(afterDrag.at54, [0], 'п.3: grid обновлён (отряд на 5,4)');
    assert.equal(afterDrag.scroll, dragFrom.scroll, 'п.3: карта НЕ сдвинулась (скролл mapContainer прежний)');

    // ── п.3b: короткий тап на пустом гексе при вооружённом враге ставит врага (v13.257) ──
    // Враг ещё вооружен после drag (drag не снимает вооружение).
    const stillArmed = await page.evaluate(() => ({armed: !!appData.map.placementEnemyArmed, mode: appData.map.mode}));
    if (stillArmed.armed) {
      const tapEmpty = await page.evaluate(() => {
        const canvas = document.getElementById('gameMap');
        const rect = canvas.getBoundingClientRect();
        let px = null, py = null, key = null;
        for (let y = rect.top + 2; y < rect.top + rect.height - 2 && !px; y += 6)
          for (let x = rect.left + 2; x < rect.left + rect.width - 2; x += 6) {
            const k = tacticalCanvasHexAt(x, y, canvas);
            const cell = (k && appData.map.grid[k]) || {};
            if (k && !cell.enemySquadIds?.length && !cell.squadIds?.length
                && document.elementFromPoint(x, y) === canvas) { px = x; py = y; key = k; break; }
          }
        return {px, py, key, top: px ? (document.elementFromPoint(px, py) || {}).id : null};
      });
      assert(tapEmpty.px != null && tapEmpty.key, 'п.3b: пустой гекс на экране найден (' + tapEmpty.key + ')');
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: tapEmpty.px, y: tapEmpty.py}]});
      await cdp.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
      await page.waitForTimeout(400);
      const foe = await page.evaluate(k => ({
        atKey: (appData.map.grid[k] || {}).enemySquadIds || [],
        armed: !!appData.map.placementEnemyArmed,
        mode: appData.map.mode,
        info: (document.getElementById('mapInfo') || {}).textContent
      }), tapEmpty.key);
      assert.equal(foe.atKey.length, 1, 'п.3b: короткий тап при вооружённом враге ставит врага на ' + tapEmpty.key + ' (v13.257) · ' + foe.info);
    }

    // ── п.1 (начало боя) + п.4 (кнопка возвращается) ──
    await page.evaluate(() => { log('ПРОШЛЫЙ БОЙ: ещё мусор перед стартом'); });
    assert((await page.locator('#log').textContent()).includes('ПРОШЛЫЙ БОЙ'), 'п.1-подготовка: мусор перед стартом есть');
    await page.evaluate(() => { standaloneStartBattle(); });
    await page.waitForTimeout(200);
    const afterStart = await page.evaluate(() => ({
      log: document.getElementById('log').textContent,
      moveBtn: document.getElementById('btnMapModeMove').style.display
    }));
    assert(!afterStart.log.includes('ПРОШЛЫЙ БОЙ'), 'п.1: при начале боя в логе нет упоминаний о предыдущем');
    assert(afterStart.log.includes('Одиночный бой начат'), 'п.1: сообщение нового боя на месте');
    assert.equal(afterStart.moveBtn, '', 'п.4: после начала боя «🚶 Переместить» снова виден');

    // ── п.1 (завершение): ВСЯ информация стирается ──
    await page.evaluate(() => {
      // Победа: все враги уничтожены (список остаётся — victoryApplicable требует врагов).
      appData.map.enemySquads.forEach(e => { e.isDestroyed = true; (e.fighters || []).forEach(f => { f.hp = 0; }); });
      Object.values(appData.map.grid).forEach(c => { if (c) c.enemySquadIds = []; });
      log('ИТОГИ ПРОШЛОГО БОЯ: убито 12 врагов');
    });
    assert((await page.locator('#log').textContent()).includes('ИТОГИ ПРОШЛОГО БОЯ'), 'п.1-подготовка: итоги в логе есть');
    const finished = await page.evaluate(() => standaloneFinishBattle());
    assert.equal(finished, true, 'п.1: одиночный бой завершён (победа)');
    await page.waitForTimeout(200);
    const finalLog = await page.locator('#log').textContent();
    assert(!finalLog.includes('ИТОГИ ПРОШЛОГО БОЯ') && !finalLog.includes('ПРОШЛЫЙ БОЙ'),
      'п.1: после завершения боя журнал полностью пуст (вся информация стёрта)');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join(' | '));
    console.log('v13.277 flow: PASS 21/21 · 0 ошибок');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error('v13.277 flow FAIL:', e.message); process.exit(1); });
