'use strict';
// ⚡ v13.256 (итерация 18, операционка п.1): меню разведки перекрывало экран, и клики
//   по карте не ставили точку маршрута. Проверяем поведением в реальном Chromium:
//   • открытая панель «Разведка» на телефоне не сжимает карту до нуля (клик по центру
//     карты ставит точку маршрута и в 390px, и за 760px);
//   • пока идёт набор точек, панель уходит в компактную плашку (recon-picking-compact),
//     поэтому карта видна; после «Закончить набор» форма возвращается.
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
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json'})[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const errors = [];
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 900}]) {
      const browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block', hasTouch: viewport.width < 500, isMobile: viewport.width < 500});
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});
      await page.evaluate(() => {
        setCampaignTutorialEnabled(false);
        const c = appData.campaign;
        c.online = false; c.active = true; c.activeBattles = []; c.playerFaction = 'BeVe';
        c.scenario = null; c.currentTurn = 1; c.currentTime = 480; c.reconMissions = [];
        c.opMapGrid = {};
        for (let r = 0; r < 15; r++) for (let col = 0; col < 20; col++) c.opMapGrid[`${col},${r}`] = {types: ['grass']};
        // В взводе есть развед-актив (мотоциклист-разведчик) — иначе панель пишет
        // «Нет доступных активов» и формы миссии нет.
        c.opUnits = [{name: '1-й взвод', type: 'infantry_platoon', col: 2, row: 2, faction: 'BeVe',
          squads: [{name: 'Стрелки', fighters: [{name: 'a', hp: 3, maxHp: 3}], ammoSmall: 150},
                   {name: 'Мотоциклист-разведчик', fighters: [{name: 'b', hp: 3, maxHp: 3}], ammoSmall: 20}]}];
        c.enemyOpUnits = [];
        document.getElementById('mainMenu').style.display = 'none';
        document.getElementById('campaignApp').style.display = 'block';
        document.getElementById('campaignMapScreen').style.display = 'block';
        if (typeof redrawOperationalMap === 'function') redrawOperationalMap();
      });
      await page.waitForTimeout(250);
      await page.evaluate(() => { showReconPanel(true); reconSetPickMode('spots'); });
      await page.waitForTimeout(250);

      const box = await page.locator('#opMapContainer').boundingBox();
      if (!box || box.width < 120) throw new Error(`${viewport.width}px: карта сжата при открытой панели разведки (${box && box.width}px)`);
      const covered = await page.evaluate(({x, y}) => {
        const el = document.elementFromPoint(x, y);
        return !!(el && (el.id === 'opMapCanvas' || el.closest('#opMapContainer')));
      }, {x: box.x + box.width / 2, y: box.y + box.height / 3});
      if (!covered) throw new Error(`${viewport.width}px: панель разведки перекрывает центр карты`);
      const compact = await page.evaluate(() => !!document.querySelector('#reconPanel.recon-picking-compact'));
      if (!compact) throw new Error(`${viewport.width}px: набор точек идёт без компактной плашки`);

      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 3);
      await page.waitForTimeout(250);
      const route = await page.evaluate(() => JSON.parse(JSON.stringify((reconDraft && reconDraft.route) || [])));
      if (!route.length) throw new Error(`${viewport.width}px: клик по карте не поставил точку маршрута`);

      await page.evaluate(() => reconPauseRoutePicking());
      await page.waitForTimeout(200);
      const restored = await page.evaluate(() => !!document.querySelector('#reconPanel') && !document.querySelector('#reconPanel.recon-picking-compact') &&
        !!document.querySelector('#reconPanel button[onclick^="reconResumeRoutePicking"]'));
      if (!restored) throw new Error(`${viewport.width}px: после «Закончить набор» форма не вернулась`);
      // Маршрут переживает паузу набора.
      const kept = await page.evaluate(() => (reconDraft.route || []).length);
      if (!kept) throw new Error(`${viewport.width}px: маршрут потерялся при паузе набора`);
      await browser.close();
      console.log(`PASS v13.256 ${viewport.width}px: панель разведки не сжимает карту, клик ставит точку, набор идёт в компактной плашке`);
    }
    if (errors.length) throw new Error('ошибки страницы: ' + errors.join('; '));
  } catch (e) {
    console.error('FAIL v13.256 recon picking:', e.message);
    process.exit(1);
  } finally {
    server.close();
  }
})();
