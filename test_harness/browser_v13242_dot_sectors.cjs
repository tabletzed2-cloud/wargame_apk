'use strict';
// v13.242 в реальном браузере — сектора амбразур ДОТов при расстановке одиночного боя:
//  • поставленный ДОТ (свой и противника) появляется в разделе «🏰 Сектора обстрела амбразур ДОТов»
//    подготовки; каждая амбразура смотрит на противника по умолчанию;
//  • направление выбирается списком, «🎯 На карте» + нажатие гекса задаёт ось точно на гекс
//    (нажатие не ставит отряд), «↺ На противника» сбрасывает;
//  • в бою сектора действуют: пулемёт/орудие ДОТа не стреляет вне сектора — у игрока и у ИИ.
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
  // Точка центра гекса на холсте (CSS-пиксели элемента) — для настоящего клика мышью/пальцем.
  const hexPoint = (page, key) => page.evaluate(k => {
    const canvas = document.getElementById('gameMap'), c = appData.map.centers.find(x => x.key === k);
    const scale = canvas.getBoundingClientRect().width / (canvas.width / canvasBackingScale(canvas));
    return {x: c.x * scale, y: c.y * scale};
  }, key);
  const tapHex = async (page, key) => { await page.locator('#gameMap').click({position: await hexPoint(page, key)}); await page.waitForTimeout(500); };
  const setupBattle = (page, faction, ownPick, foePick, attacker) => page.evaluate(async ([faction, ownPick, foePick, attacker]) => {
    setCampaignTutorialEnabled(false); selectedFaction = faction; newStandaloneBattleFromMenu();
    await new Promise(r => setTimeout(r, 200));
    const foeFaction = faction === 'BeVe' ? 'A.I.R.F.' : 'BeVe';
    const own = battleBuilderCatalog(faction), foe = battleBuilderCatalog(foeFaction);
    ownPick.forEach(re => battleBuilderAdd(own.find(u => new RegExp(re).test(u.name) || u.type === re), 'player'));
    standaloneWizardGo('enemy');
    foePick.forEach(re => battleBuilderAdd(foe.find(u => new RegExp(re).test(u.name) || u.type === re), 'enemy'));
    standaloneWizardGo('map');
    Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
    standaloneWizardGo('placement');
    standaloneSetAttacker(attacker);
    window.isNightTime = () => false;
  }, [faction, ownPick, foePick, attacker]);
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block', hasTouch: viewport.width < 500}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});

      // ══ A. Свои ДОТы (обороняемся, противник входит с запада).
      await setupBattle(page, 'BeVe', ['ДОТ Bosh', 'Van Hees', 'infantry_platoon'], ['infantry_platoon'], 'enemy');
      await page.waitForFunction(() => standaloneWizardStep() === 'placement');
      const ids = await page.evaluate(() => ({bosh: appData.squads.findIndex(s => /Bosh/.test(s.name)), hees: appData.squads.findIndex(s => /Van Hees/.test(s.name))}));
      assert(ids.bosh >= 0 && ids.hees >= 0, JSON.stringify(ids));
      assert.equal(await page.locator('#standaloneDotSectors').count(), 1, 'раздел секторов есть сразу (ДОТы в составе)');
      assert.match(await page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-side="player"][data-dot-idx="${ids.bosh}"]`).innerText(), /сначала поставьте ДОТ на карту/);
      // Ставим ДОТ Bosh настоящим нажатием по карте.
      await page.evaluate(i => { appData.map.placementSquadIdx = i; setMapMode('place'); }, ids.bosh);
      await page.locator('#gameMap').scrollIntoViewIfNeeded();
      await tapHex(page, '15,10');
      assert.equal(await page.evaluate(i => standaloneOwnHexKey(i), ids.bosh), '15,10', 'ДОТ поставлен');
      const card = page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-side="player"][data-dot-idx="${ids.bosh}"]`);
      assert.equal(await card.locator('.standalone-dot-row').count(), 3, 'орудие и две пулемётные амбразуры');
      assert.match(await card.innerText(), /Орудие 1 — Расчёт ПТО Bohler M37 · сектор 90°/);
      assert.match(await card.innerText(), /Амбразура 2 — .* · сектор 60°/);
      const def = await page.evaluate(i => appData.squads[i].weaponSectors, ids.bosh);
      assert.deepEqual(Object.keys(def).sort(), ['0', '1', '2']);
      assert.ok(Object.values(def).every(v => /^0,\d+$/.test(v)), 'по умолчанию — на сторону входа атакующего (запад): ' + JSON.stringify(def));
      assert.equal(await page.evaluate(i => tacticalDotHasConfiguredSectors(appData.squads[i]), ids.bosh), true);
      // Направление списком.
      const row1 = card.locator('.standalone-dot-row[data-dot-crew="1"] select');
      await row1.scrollIntoViewIfNeeded();
      await row1.selectOption('e');
      assert.equal(await page.evaluate(i => appData.squads[i].weaponSectors['1'], ids.bosh), 'e');
      // «🎯 На карте» → нажатие гекса задаёт ось точно на него и ничего не ставит.
      const pickBtn = page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-idx="${ids.bosh}"] .standalone-dot-row[data-dot-crew="2"] .standalone-dot-pick`);
      await pickBtn.scrollIntoViewIfNeeded();
      await pickBtn.click();
      assert.equal(await page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-idx="${ids.bosh}"] .standalone-dot-row[data-dot-crew="2"] .standalone-dot-pick`).getAttribute('aria-pressed'), 'true');
      const placedBefore = await page.evaluate(() => Object.values(appData.map.grid).reduce((n, c) => n + (c.squadIds || []).length, 0));
      await page.locator('#gameMap').scrollIntoViewIfNeeded();
      await tapHex(page, '15,3');
      const afterPick = await page.evaluate(i => ({axis: appData.squads[i].weaponSectors['2'], pick: appData.map.dotSectorPick,
        placed: Object.values(appData.map.grid).reduce((n, c) => n + (c.squadIds || []).length, 0), info: document.getElementById('mapInfo').textContent}), ids.bosh);
      assert.equal(afterPick.axis, '15,3', 'ось точно на нажатый гекс: ' + JSON.stringify(afterPick));
      assert.equal(afterPick.pick, null, 'режим выбора завершён');
      assert.equal(afterPick.placed, placedBefore, 'нажатие не поставило отряд');
      assert.match(afterPick.info, /ось амбразуры на гекс 15,3, сектор 60°/);
      assert.match(await page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-idx="${ids.bosh}"] .standalone-dot-row[data-dot-crew="2"] select`).inputValue(), /^15,3$/);
      // Сброс «на противника» и снова свой выбор.
      await page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-idx="${ids.bosh}"] .standalone-dot-reset`).click();
      assert.ok(Object.values(await page.evaluate(i => appData.squads[i].weaponSectors, ids.bosh)).every(v => /^0,\d+$/.test(v)), 'сброс на противника');
      await page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-idx="${ids.bosh}"] .standalone-dot-row[data-dot-crew="1"] select`).selectOption('e');
      // Старт: Van Hees расставит ИИ, его пулемёт тоже получит сектор, орудие — круговое.
      await page.locator('#standaloneSetupPanel .standalone-wizard-next[data-wizard-next="battle"]').click();
      await page.waitForFunction(() => appData._standaloneSetup && appData._standaloneSetup.started);
      const hees = await page.evaluate(i => ({ws: appData.squads[i].weaponSectors, key: standaloneOwnHexKey(i), gunWidth: dotSectorWidthDeg(appData.squads[i], 0)}), ids.hees);
      assert.ok(hees.key, 'Van Hees расставлен');
      assert.ok(hees.ws && hees.ws['1'], 'пулемёт Van Hees получил сектор: ' + JSON.stringify(hees));
      assert.equal(hees.gunWidth, 360);
      // В бою пулемёт с сектором «восток» не стреляет на запад.
      const fire = await page.evaluate(i => {
        const foe = appData.map.enemySquads.findIndex(s => !s.armor);
        const put = (side, idx, key) => { const g = appData.map.grid, f = side === 'enemy' ? 'enemySquadIds' : 'squadIds'; Object.values(g).forEach(c => { c[f] = (c[f] || []).filter(x => x !== idx); }); g[key][f].push(idx); };
        appData.map.activeSide = 'player';
        const target = appData.map.enemySquads[foe]; target.detected = true; target.hidden = false; target.camouflaged = false;
        const mg = mapActionDefById('dotmg');
        put('enemy', foe, '13,10'); const west = mapActionEvalTarget(mg, i, foe, 1, 'player').reason;
        put('enemy', foe, '17,10'); const east = mapActionEvalTarget(mg, i, foe, 1, 'player').reason;
        return {west, east};
      }, ids.bosh);
      assert.match(fire.west, /вне сектора пулемётной амбразуры/, JSON.stringify(fire));
      assert.doesNotMatch(fire.east || '', /вне сектора/, JSON.stringify(fire));

      // ══ B. ДОТ противника (атакуем мы с запада): ставим, настраиваем, ИИ соблюдает сектор.
      await setupBattle(page, 'A.I.R.F.', ['infantry_platoon'], ['ДОТ Bosh', 'infantry_platoon'], 'player');
      await page.waitForFunction(() => standaloneWizardStep() === 'placement');
      const dotIdx = await page.evaluate(() => appData.map.enemySquads.findIndex(s => /Bosh/.test(s.name)));
      assert(dotIdx >= 0);
      await page.evaluate(() => { standaloneAutoPlacePlayer(); standaloneWizardSelectNext(); renderStandaloneSetupPanel(); });
      await page.evaluate(i => standaloneSelectEnemyToPlace(i), dotIdx);
      await page.locator('#gameMap').scrollIntoViewIfNeeded();
      await tapHex(page, '14,8');
      assert.equal(await page.evaluate(i => standaloneEnemyHexKey(i), dotIdx), '14,8', 'ДОТ противника поставлен нажатием');
      const foeCard = page.locator(`#standaloneDotSectors .standalone-dot-card[data-dot-side="enemy"][data-dot-idx="${dotIdx}"]`);
      assert.match(await foeCard.innerText(), /\(противник\)/);
      assert.ok(Object.values(await page.evaluate(i => appData.map.enemySquads[i].weaponSectors, dotIdx)).every(v => /^0,\d+$/.test(v)), 'ДОТ противника по умолчанию смотрит на наш вход (запад)');
      await foeCard.locator('.standalone-dot-row[data-dot-crew="0"] select').scrollIntoViewIfNeeded();
      await foeCard.locator('.standalone-dot-row[data-dot-crew="0"] select').selectOption('e');
      await page.locator('#standaloneSetupPanel .standalone-wizard-next[data-wizard-next="battle"]').click();
      await page.waitForFunction(() => appData._standaloneSetup && appData._standaloneSetup.started);
      const ai = await page.evaluate(i => {
        const inf = appData.squads.findIndex(s => !s.armor && (s.fighters || []).length);
        const put = (side, idx, key) => { const g = appData.map.grid, f = side === 'enemy' ? 'enemySquadIds' : 'squadIds'; Object.values(g).forEach(c => { c[f] = (c[f] || []).filter(x => x !== idx); }); g[key][f].push(idx); };
        const t = appData.squads[inf]; t.detected = true; t.hidden = false; t.camouflaged = false;
        const ord = mapActionDefById('ordnance');
        put('player', inf, '11,8'); const west = mapActionEvalTarget(ord, i, inf, null, 'enemy').reason;
        appData.map.enemySquads[i].weaponSectors['0'] = 'w';
        const westAfter = mapActionEvalTarget(ord, i, inf, null, 'enemy').reason;
        return {west, westAfter};
      }, dotIdx);
      assert.match(ai.west, /вне сектора орудий ДОТа/, 'ИИ: орудие ДОТа не стреляет вне сектора: ' + JSON.stringify(ai));
      assert.doesNotMatch(ai.westAfter || '', /вне сектора/, JSON.stringify(ai));

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.242 ${viewport.width}: standalone DOT embrasure sectors — panel after real placement tap (own and enemy), default toward the enemy, direction select, exact map-hex pick without placing, reset, auto-placed DOT gets sectors, sectors limit player and AI DOT fire.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
