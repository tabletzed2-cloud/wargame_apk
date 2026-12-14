'use strict';
// NODE_PATH=<modules containing playwright-core and @sparticuz/chromium> node this-file
// О3-смоук M1 (ТЗ §7/§16): тик автономного управления в ОНЛАЙНЕ —
//   1) тик срабатывает в начале СВОЕГО хода (onlineOnTurnChanged) и не ломает конвейер;
//   2) события «ход оппонента/статус» (onlineOnTurnStatusChanged) НЕ тикают;
//   3) unit.autoCommand уходит в снапшот (onlineUnitSnapshot → onlinePushMyUnits)
//      и виден второй стороне через enemyOpUnits (решение О1: видимость обеим сторонам);
//   4) тик не трогает зеркала юнитов оппонента (enemyOpUnits).
const {chromium} = require('playwright-core');
const chromiumPackage = require('@sparticuz/chromium');
const portable = chromiumPackage.default || chromiumPackage;
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
(async () => {
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + decodeURIComponent(req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end(); return; }
      const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json'};
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const page = await browser.newPage({viewport: {width: 420, height: 850}, serviceWorkers: 'block'});
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof openHexEditorForBattle === 'function', null, {timeout: 60000});
    await page.waitForFunction(() => typeof runAutoCommandTick === 'function');

    // Компания с автономией + онлайн-окружение с фейковым docRef.
    // (hardMode уже активен с загрузки — как в browser_v13260.)
    await page.evaluate(() => {
      if (!Array.isArray(appData.campaign.opUnits)) appData.campaign.opUnits = [];
      const mk = (id, name, col, row, type) => {
        appData.campaign.opUnits.push({
          id, name, type: type || 'infantry', kind: 'infantry', col, row,
          maxAp: 4, ap: 4, movedThisTurn: false, firedThisTurn: false,
          squads: [], isStatic: false, inBattle: false, isDestroyed: false,
          hasRadio: true, hasBtr: false, infantryId: id + 500,
          parentBattalionId: 5, rosterCompany: 1, maxSoldiers: 16
        });
      };
      mk(100, 'Штаб батальона', 4, 1, 'battalion_hq');
      mk(1, 'Штаб роты', 5, 2, 'company_hq');
      mk(2, 'Взвод №1', 6, 5, 'infantry_platoon'); mk(3, 'Взвод №2', 6, 5, 'infantry_platoon'); mk(4, 'Взвод №3', 6, 6, 'infantry_platoon');
      hardMode.enabled = true;
      if (!hardMode.orders) hardMode.orders = [];
      if (!hardMode.messengers) hardMode.messengers = { battalion: { total: 5, available: 5, active: [] }, companies: {} };
      const hq = findParentCompany(appData.campaign.opUnits.find(u => u && Number(u.id) === 2));
      if (!hq) throw new Error('company_hq не найден');
      hq.autoCommand = { enabled: true, task: 'defend_zone', hexes: ['7,5'], reserve: 0 };
      hq.noAuto = false;
      // Онлайн-окружение: роль p1, матч playing, docRef пишет в лог.
      appData.campaign.online = true;
      window.__writes = [];
      ONLINE.started = true;
      ONLINE.role = 'p1';
      ONLINE.prevTurn = 0;
      ONLINE.lastPushedJson = null;
      ONLINE.lastPushedReconJson = null;
      ONLINE.match = {
        status: 'playing', turn: 1, time: 120,
        players: { p1: { faction: 'A', turnDone: false }, p2: { faction: 'B', turnDone: false } },
        state: {}
      };
      ONLINE.docRef = { update: (patch) => { window.__writes.push(JSON.parse(JSON.stringify(patch))); return Promise.resolve(); } };
      window.__planLines = 0;
      const origLog = window.log;
      window.log = function (m) { if (String(m).includes('план обновлён')) window.__planLines++; return origLog.apply(this, arguments); };
    });

    // 1) Снапшот несёт autoCommand.
    const snap = await page.evaluate(() => onlineUnitSnapshot(findParentCompany(appData.campaign.opUnits.find(u => u && Number(u.id) === 2))));
    assert.ok(snap && snap.autoCommand && snap.autoCommand.enabled === true, 'onlineUnitSnapshot содержит autoCommand');
    assert.ok(snap && 'noAuto' in snap, 'onlineUnitSnapshot содержит noAuto');

    // 2) Пуш моих юнитов уходит в облако с autoCommand.
    await page.evaluate(() => { ONLINE.lastPushedJson = null; onlinePushMyUnits(); });
    const pushed = await page.evaluate(() => window.__writes.find(w => w['state.p1.units']));
    assert.ok(pushed, 'onlinePushMyUnits написал state.p1.units');
    const pushedHq = await page.evaluate(() => {
      const w = window.__writes.find(x => x['state.p1.units']);
      return w['state.p1.units'].find(u => u && Number(u.id) === 1);
    });
    assert.ok(pushedHq && pushedHq.autoCommand && pushedHq.autoCommand.task === 'defend_zone', 'в облако ушёл autoCommand штаба');

    // 3) Вторая сторона видит autoCommand вражеского штаба (enemyOpUnits).
    await page.evaluate(() => {
      ONLINE.match.state = { p2: { units: [{
        id: 9001, name: 'Чужой штаб', kind: 'infantry', col: 12, row: 12, side: 'enemy',
        squads: [], isDestroyed: false,
        autoCommand: { enabled: true, task: 'defend_zone', hexes: ['13,12'], reserve: 0 }
      }] } };
      onlineApplyCloudState();
    });
    const enemySynced = await page.evaluate(() => {
      const e = (appData.campaign.enemyOpUnits || []).find(u => u && Number(u.id) === 9001);
      return e ? JSON.parse(JSON.stringify(e.autoCommand || null)) : null;
    });
    assert.ok(enemySynced && enemySynced.enabled === true && enemySynced.task === 'defend_zone',
      'зеркало юнита оппонента несёт autoCommand (видимость обеим сторонам): ' + JSON.stringify(enemySynced));

    // 4) Тик в начале СВОЕГО хода: план → приказы → исполнение, без исключений.
    const before = await page.evaluate(() => (appData.campaign.opUnits || []).map(u => u.col + ',' + u.row));
    const tickResult = await page.evaluate(() => {
      window.__warns = [];
      const ow = console.warn;
      console.warn = function () { window.__warns.push(Array.prototype.join.call(arguments, ' ')); return ow.apply(this, arguments); };
      let err = null;
      try { onlineOnTurnChanged(); } catch (e) { err = e && e.message; }
      console.warn = ow;
      const hq = findParentCompany(appData.campaign.opUnits.find(u => u && Number(u.id) === 2));
      return {
        err,
        warns: window.__warns,
        planLines: window.__planLines,
        plan: hq && hq.autoCommand && hq.autoCommand.plan ? JSON.parse(JSON.stringify(hq.autoCommand.plan)) : null,
        pos: (appData.campaign.opUnits || []).map(u => u.col + ',' + u.row),
        orders: getAllOrdersList().filter(o => o && o.autoIssued && o.status === 'active').length
      };
    });
    if (tickResult.planLines < 1) console.log('DIAG:', JSON.stringify(tickResult, null, 1).slice(0, 2000));
    assert.equal(tickResult.err, null, 'onlineOnTurnChanged без исключений: ' + tickResult.err);
    assert.ok(tickResult.planLines >= 1, 'тик выдал план (строк журнала: ' + tickResult.planLines + ')');
    assert.ok(tickResult.pos.some((p, i) => p !== before[i]), 'взводы двинулись в своём онлайн-ходе: ' + JSON.stringify(tickResult.pos));
    assert.ok(tickResult.orders >= 1, 'авто-приказы активны после онлайн-тика');

    // 5) Зеркало оппонента тиком не тронуто.
    const enemyAfter = await page.evaluate(() => {
      const e = (appData.campaign.enemyOpUnits || []).find(u => u && Number(u.id) === 9001);
      return e ? { col: e.col, row: e.row, autoCommand: !!e.autoCommand } : null;
    });
    assert.deepEqual(enemyAfter, { col: 12, row: 12, autoCommand: true }, 'тик не трогает enemyOpUnits');

    // 6) Статус-событие того же хода (оппонент завершил) — тик НЕ запускается.
    const statusProbe = await page.evaluate(() => {
      const beforeOrders = getAllOrdersList().length;
      const beforePlans = window.__planLines;
      onlineOnTurnStatusChanged();
      return { newOrders: getAllOrdersList().length - beforeOrders, newPlans: window.__planLines - beforePlans };
    });
    assert.equal(statusProbe.newOrders, 0, 'onlineOnTurnStatusChanged не выдаёт приказов');
    assert.equal(statusProbe.newPlans, 0, 'onlineOnTurnStatusChanged не тикает автономию');

    // 7) M2 онлайн: capture_sector → «Сектор захвачен» → автопереключение в
    //    defend в своём ходу (тик меняется — О3 обязателен).
    await page.evaluate(() => {
      const hq = findParentCompany(appData.campaign.opUnits.find(u => u && Number(u.id) === 2));
      hq.autoCommand.task = 'capture_sector';
      hq.autoCommand.roe = 'engage';
      hq.autoCommand.plan = {}; // конфиг изменился — первый тик отработает
      window.__capLines = 0;
      const origLog = window.log;
      window.log = function (m) {
        try { if (String(m).indexOf('Сектор захвачен') >= 0) window.__capLines++; } catch (e) {}
        return origLog.apply(this, arguments);
      };
      ONLINE.match.turn = 2;
      ONLINE.prevTurn = 1;
      appData.campaign.currentTurn = 2;
    });
    const cap = await page.evaluate(() => {
      let err = null;
      try { onlineOnTurnChanged(); } catch (e) { err = e && e.message; }
      const hq = findParentCompany(appData.campaign.opUnits.find(u => u && Number(u.id) === 2));
      const zone = new Set(hq.autoCommand.hexes);
      const onZone = [2, 3, 4].filter(id => {
        const u = appData.campaign.opUnits[id];
        return zone.has(`${u.col},${u.row}`);
      }).length;
      return { err, task: hq.autoCommand.task, capLines: window.__capLines, onZone,
        enemyTouched: JSON.stringify((appData.campaign.enemyOpUnits || []).map(e => [e.col, e.row])) };
    });
    assert.equal(cap.err, null, 'онлайн-тикт захвата без исключений: ' + cap.err);
    assert.equal(cap.onZone, 3, 'все взводы на гексах сектора до переключения');
    assert.equal(cap.capLines, 1, '«Сектор захвачен → закрепление» ровно один раз (онлайн)');
    assert.equal(cap.task, 'defend_zone', 'автопереключение в defend_zone в онлайн-тике');
    assert.equal(cap.enemyTouched, '[[12,12]]', 'зеркало врага нетронуто');

    console.log('Online smoke PASS: тик в своём ходе, снапшоты autoCommand, зеркала нетронуты, M2-захват онлайн');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error('Online smoke FAIL:', e.message); process.exit(1); });
