'use strict';
// v13.301: на подготовке к одиночному бою (мастер, шаги 1-4) полоса раунда и
//          кнопка «✅ Завершить бой» не показываются — бой ещё не начался.
//          После старта боя полоса раунда появляется.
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
  const barState = page => page.evaluate(() => {
    const bar = document.getElementById('tacticalRoundBar');
    const fin = document.getElementById('btnFinishBattle');
    return {bar: bar && getComputedStyle(bar).display, fin: fin && fin.style.display,
      finComputed: fin && getComputedStyle(fin).display, started: !!(appData._standaloneSetup && appData._standaloneSetup.started)};
  });
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const page = await browser.newPage({viewport: {width: 1440, height: 1000}, serviceWorkers: 'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(url, {waitUntil: 'load'});

    // --- Подготовка: полоса раунда и кнопка финиша скрыты ---
    await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'A.I.R.F.'; newStandaloneBattleFromMenu(); });
    await page.waitForTimeout(500);
    let st = await barState(page);
    assert.equal(st.bar, 'none', 'подготовка: полоса раунда скрыта, bar=' + st.bar);
    assert.equal(st.fin, 'none', 'подготовка: «Завершить бой» скрыта, fin=' + st.fin);
    console.log('  ✓ подготовка: полосы раунда и кнопки «Завершить бой» нет');

    // --- «Протухшее» состояние от прошлого боя не оживает при updateUI ---
    await page.evaluate(() => {
      document.getElementById('tacticalRoundBar').style.display = 'flex';
      document.getElementById('btnFinishBattle').style.display = 'inline-block';
      if (typeof updateUI === 'function') updateUI();
      if (typeof updateTacticalRoundUI === 'function') updateTacticalRoundUI();
    });
    await page.waitForTimeout(300);
    st = await barState(page);
    assert.equal(st.bar, 'none', 'updateUI без боя снова скрывает полосу, bar=' + st.bar);
    assert.equal(st.fin, 'none', 'updateUI без боя скрывает кнопку финиша, fin=' + st.fin);
    console.log('  ✓ stale-состояние от прошлого боя сбрасывается');

    // --- Шаги мастера (в т.ч. расстановка) — всё ещё подготовка ---
    await page.evaluate(() => { try { standaloneWizardGo('placement'); } catch (e) {} });
    await page.waitForTimeout(400);
    st = await barState(page);
    assert.equal(st.bar, 'none', 'шаг расстановки: полоса скрыта, bar=' + st.bar);
    console.log('  ✓ шаг расстановки: полосы нет');

    // --- Старт боя: полоса раунда появляется ---
    const started = await page.evaluate(async () => {
      standaloneWizardGo('roster');
      const own = battleBuilderCatalog('A.I.R.F.'), foe = battleBuilderCatalog('BeVe');
      battleBuilderAdd(own.find(u => /Миномет 82-мм №1/.test(u.name)), 'player');
      standaloneWizardGo('enemy');
      battleBuilderAdd(foe.find(u => /1-й взвод \(бельг\.\)/.test(u.name)), 'enemy');
      standaloneWizardGo('map');
      Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
      standaloneWizardGo('placement');
      standaloneSetAttacker('player');
      standaloneAutoPlacePlayer(); standaloneAutoPlaceEnemy();
      standaloneStartBattle();
      await new Promise(r => setTimeout(r, 300));
      return !!(appData._standaloneSetup && appData._standaloneSetup.started);
    });
    assert.ok(started, 'бой стартовал');
    await page.waitForTimeout(300);
    st = await barState(page);
    assert.equal(st.bar, 'flex', 'после старта боя полоса раунда видна, bar=' + st.bar);
    console.log('  ✓ после старта боя полоса раунда появляется');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join('; '));
    console.log('PASS browser v13.301: round bar and finish button hidden during standalone preparation, shown after battle start.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(e => { console.error('FAIL v13.301', e && e.stack || e); process.exit(1); });
