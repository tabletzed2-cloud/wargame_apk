'use strict';
// ⚡ v13.257 (итерация 18, операционка п.1): меню разведки перекрывало экран, и клики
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
      // Дожидаемся отрисовки карты: центры гексов (opCenters) считает
      // redrawOperationalMap в requestAnimationFrame, и фиксированные 250 мс
      // под нагрузкой не гарантировали готовность — клик уходил до отрисовки.
      await page.waitForFunction(
        () => ((appData.campaign && appData.campaign.opCenters) || []).length >= 300,
        null, { timeout: 10000 });
      await page.evaluate(() => { showReconPanel(true); reconSetPickMode('spots'); });
      await page.waitForFunction(
        () => !!document.querySelector('#reconPanel.recon-picking-compact') &&
              ((appData.campaign && appData.campaign.opCenters) || []).length >= 300,
        null, { timeout: 10000 });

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

      // ── ⚡ v13.264 (п.3): анти-застревание. В компактной плашке обязаны быть
      //    видны блок маршрута и кнопка выхода из набора, а «Отправить/Отмена»
      //    — скрыты (раньше инлайновый display:flex их оставлял, а маршрут и
      //    «Закончить набор» прятались — пользователь застревал без возможности
      //    выбрать точки/режимы/доклад).
      await page.evaluate(() => reconResumeRoutePicking());
      await page.waitForTimeout(150);
      const compactState = await page.evaluate(() => {
        const p = document.getElementById('reconPanel');
        const visibleText = [...p.children]
          .filter(el => getComputedStyle(el).display !== 'none')
          .map(el => (el.textContent || ''));
        return {
          compact: p.classList.contains('recon-picking-compact'),
          hasRoute: visibleText.some(t => t.includes('Полный маршрут')),
          hasExit: !!p.querySelector('button[onclick^="reconPauseRoutePicking"]') &&
            getComputedStyle(p.querySelector('button[onclick^="reconPauseRoutePicking"]').closest('div')).display !== 'none',
          sendVisible: visibleText.some(t => t.includes('Отправить')),
          cancelVisible: visibleText.some(t => t.trim().endsWith('Отмена') || t.includes('🚀 Отправить'))
        };
      });
      if (!compactState.compact) throw new Error(`${viewport.width}px: возобновление набора не вернуло компактную плашку`);
      if (!compactState.hasRoute || !compactState.hasExit) throw new Error(`${viewport.width}px: в компакте нет маршрута или кнопки «Закончить набор»`);
      if (compactState.sendVisible) throw new Error(`${viewport.width}px: «Отправить/Отмена» видны в компакте — можно отправить пустой маршрут`);

      // Выход из набора → полная форма; выбор доклада больше не схлопывает меню.
      await page.evaluate(() => reconPauseRoutePicking());
      await page.waitForTimeout(150);
      await page.evaluate(() => reconSetReportMethod('messenger'));
      await page.waitForTimeout(150);
      const fullState = await page.evaluate(() => {
        const p = document.getElementById('reconPanel');
        const visibleText = [...p.children]
          .filter(el => getComputedStyle(el).display !== 'none')
          .map(el => (el.textContent || ''));
        return {
          compact: p.classList.contains('recon-picking-compact'),
          report: reconDraft && reconDraft.reportMethod,
          hasModes: visibleText.some(t => t.includes('Наблюдение')),
          hasReport: visibleText.some(t => t.includes('Доклад')),
          hasSend: visibleText.some(t => t.includes('Отправить'))
        };
      });
      if (fullState.compact) throw new Error(`${viewport.width}px: клик по «Доклад» снова схлопнул меню`);
      if (fullState.report !== 'messenger') throw new Error(`${viewport.width}px: режим доклада не сохранился`);
      if (!fullState.hasModes || !fullState.hasReport || !fullState.hasSend) throw new Error(`${viewport.width}px: после выбора доклада пропали режимы/доклад/отправка`);
      await browser.close();
      console.log(`PASS v13.257/v13.264 ${viewport.width}px: панель разведки не сжимает карту, компакт показывает маршрут и выход из набора, «Отправить/Отмена» скрыты, выбор доклада не схлопывает форму`);
    }
    if (errors.length) throw new Error('ошибки страницы: ' + errors.join('; '));
  } catch (e) {
    console.error('FAIL v13.257 recon picking:', e.message);
    process.exit(1);
  } finally {
    server.close();
  }
})();
