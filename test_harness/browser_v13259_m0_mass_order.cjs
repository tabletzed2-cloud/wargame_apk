#!/usr/bin/env node
'use strict';
/**
 * browser_v13259_m0_mass_order.cjs — M0: массовый приказ «Всем взводам роты».
 *
 * Что проверяется в живом браузере (полный боевой код, никаких срезов):
 *  1. У штаба компании в меню движения появляется галка
 *     «📋 Всем взводам роты — N взводов в радиусе рации» (N = реальные взводы в радиусе).
 *  2. При включённой галке отправка приказа создаёт company_order от батальонного
 *     штаба сразу на ВСЕ взводы компании в радиусе (subUnitIdsAll, по 3 взвода на
 *     посыльного) — и у самого штаба НЕТ своего приказа на движение
 *     («штаб останется на месте»).
 *  3. Регрессия старого пути: без галки создаётся обычный ОДИН приказ на движение
 *     штаба (массовый режим выключен по умолчанию).
 *
 * Рецепт бута — как в browser_v13181_management: локальный HTTP-сервер,
 * @sparticuz/chromium portable, ждём typeof openHexEditorForBattle === 'function'.
 * Весь сценарий кликов выполняется внутри одного page.evaluate (синхронно),
 * чтобы асинхронное закрытие меню между round-trip'ами не рвало поток.
 *
 * Запуск:  LD_LIBRARY_PATH=$PWD/node_modules/.chromium-libs/lib \
 *          node test_harness/browser_v13259_m0_mass_order.cjs
 */
const { chromium } = require('playwright-core');
const chromiumPackage = require('@sparticuz/chromium');
const portable = chromiumPackage.default || chromiumPackage;
const http = require('http');
const fs = require('fs');
const path = require('path');
const assert = require('assert');

const root = path.resolve(process.env.WARGAME_ROOT || path.join(__dirname, '..'));

(async () => {
  const server = http.createServer((req, res) => {
    const file = path.resolve(root, '.' + (req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0]));
    if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404).end(); return; }
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));

  let browser;
  try {
    browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
    const page = await browser.newPage({ viewport: { width: 420, height: 850 }, serviceWorkers: 'block' });
    page.on('pageerror', e => console.log('PAGE ERROR:', e.message));
    page.on('dialog', d => d.dismiss());
    await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:') ? route.continue() : route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof openHexEditorForBattle === 'function', null, { timeout: 60000 });

    // Готовим кампанию: 1 батальонный штаб, 1 штаб компании, 5 пехотных взводов
    // рядом со штабом компании (в радиусе рации).
    const n = await page.evaluate(() => {
      setCampaignTutorialEnabled(false);
      ONLINE.started = false; ONLINE.docRef = null; ONLINE.match = null;
      const mk = (o) => Object.assign({
        hp: 100, morale: 0.8, fuel: 100, moraleStreaks: {}, lastMoraleTickTurn: 0,
        ammo: 100, side: 'player', nationality: 'USSR', experience: 'regular', supply: 90,
      }, o);
      const c = appData.campaign;
      c.online = false; c.active = true; c.activeBattles = []; c.currentTurn = 1; c.currentTime = 480;
      c.opMapSize = { cols: 20, rows: 15 };
      c.opMapGrid = {};
      for (let r = 0; r < 15; r++) for (let col = 0; col < 20; col++) c.opMapGrid[col + ',' + r] = { types: ['grass'] };
      c.opUnits = [
        mk({ name: 'HQ Бат', type: 'battalion_hq', col: 10, row: 3 }),
        mk({ name: 'HQ Роты', type: 'company_hq', col: 10, row: 6 }),
        mk({ name: '1 взвод', type: 'infantry_platoon', col: 11, row: 6 }),
        mk({ name: '2 взвод', type: 'infantry_platoon', col: 9, row: 6 }),
        mk({ name: '3 взвод', type: 'infantry_platoon', col: 10, row: 7 }),
        mk({ name: '4 взвод', type: 'infantry_platoon', col: 12, row: 6 }),
        mk({ name: '5 взвод', type: 'infantry_platoon', col: 8, row: 6 }),
      ];
      c.opOrders = [];
      if (typeof ensureHardMode === 'function') { try { ensureHardMode(); } catch (e) {} }
      if (window.hardMode && hardMode.messengers) {
        if (!hardMode.messengers.radios) hardMode.messengers.radios = {};
        if (!hardMode.messengers.radios.battalion) hardMode.messengers.radios.battalion = {};
        hardMode.messengers.radios.battalion.available = 2;
        if (!hardMode.messengers.radios.company) hardMode.messengers.radios.company = {};
        hardMode.messengers.radios.company.available = 2;
        if (!hardMode.messengers.signalPlatoon) hardMode.messengers.signalPlatoon = {};
        hardMode.messengers.signalPlatoon.radios = { player: 4 };
      }
      c.selectedOpUnit = c.opUnits[1]; // штаб компании
      const modal = document.getElementById('campaignTutorialModal');
      if (modal) modal.remove();
      return c.opUnits.length;
    });
    assert.equal(n, 7, `предустановка: ожидалось 7 отрядов, получено ${n}`);

    // ─── ШАГ 1: массовый режим — галка включена ──────────────────────────────
    const mass = await page.evaluate(() => {
      const fail = (why) => ({ ok: false, why, menuOpen: opOperationalUiState.menuOpen,
        page: opOperationalUiState.menuPage, mode: opOperationalUiState.draft && opOperationalUiState.draft.mode,
        err: opOperationalUiState.error || '' });

      document.getElementById('mainMenu').style.display = 'none';
      document.getElementById('campaignApp').style.display = 'block';
      document.getElementById('campaignMapScreen').style.display = 'block';
      if (typeof closeOperationalSidePanels === 'function') closeOperationalSidePanels();
      appData.campaign.opSetupStage = 'orders';
      placementLocked = true;
      opOpenCommandMenu();

      const cat = document.querySelector('#opCommandMenu [data-category="move"]');
      if (!cat) return fail('нет категории move');
      cat.click();
      const cb = document.querySelector('#opCommandMenu [data-draft-field="companyWide"]');
      if (!cb) return fail('нет галки companyWide');

      // Включаем галку и ставим маршрут — как сделал бы игрок.
      cb.checked = true;
      cb.dispatchEvent(new Event('change', { bubbles: true }));
      opOperationalUiState.draft.waypoints = [{ col: 10, row: 3 }];
      opOperationalUiState.draft.companyWide = true;

      const submit = document.querySelector('#opCommandMenu [data-cmd="submit"]');
      if (!submit) return fail('нет кнопки submit');
      submit.click();

      // Приказы живут в hardMode.orders (доставлены сразу) и hardMode.pendingOrders (в пути).
      const orders = [...(hardMode.orders || []), ...(hardMode.pendingOrders || [])];
      const co = orders.filter(o => o.type === 'company_order');
      const own = orders.filter(o => o.toUnitId === 1 && o.type !== 'company_order');
      return { ok: true, total: orders.length, co: co.length,
        rec: co.map(o => (o.subUnitIds || []).slice().sort((a, b) => a - b)),
        own: own.map(o => o.type),
        behavior: co.map(o => o.behavior),
        status: co.map(o => o.status),
        e: opOperationalUiState.error || '',
        page: opOperationalUiState.menuPage, menuOpen: opOperationalUiState.menuOpen,
        allTypes: orders.map(o => o.type + '>' + o.toUnitId) };
    });
    assert.equal(mass.ok, true, `массовый сценарий: ${mass.why || 'провал'} ${JSON.stringify(mass)}`);
    assert.equal(mass.co, 2, `ожидалось 2 company_order (группы по 3), получено ${mass.co}: ${JSON.stringify(mass)}`);
    assert.deepEqual(mass.rec, [[2, 3, 4], [5, 6]], `получатели — все 5 взводов без дублей: ${JSON.stringify(mass.rec)}`);
    assert.equal(mass.own.length, 0, `штаб не получил своего приказа в массовом режиме: ${JSON.stringify(mass)}`);
    assert.deepEqual(mass.behavior, ['hold', 'hold'], 'контракт поведения hold у обеих групп');
    assert.deepEqual(mass.status, ['active', 'active'], 'оба приказа активны');
    console.log('✓ M0: массовый приказ — 2 company_order на все 5 взводов, штаб без своего приказа');

    // ─── ШАГ 2: регрессия — без галки старый путь не тронут ──────────────────
    await page.evaluate(() => { hardMode.orders = []; hardMode.pendingOrders = []; });
    const single = await page.evaluate(() => {
      const fail = (why) => ({ ok: false, why, menuOpen: opOperationalUiState.menuOpen,
        page: opOperationalUiState.menuPage, err: opOperationalUiState.error || '' });
      opCloseCommandMenu();
      opOpenCommandMenu();
      const cat = document.querySelector('#opCommandMenu [data-category="move"]');
      if (!cat) return fail('нет категории move');
      cat.click();
      const cb = document.querySelector('#opCommandMenu [data-draft-field="companyWide"]');
      if (!cb) return fail('нет галки companyWide');
      if (cb.checked) return fail('галка включена по умолчанию — нарушена регрессия');
      opOperationalUiState.draft.waypoints = [{ col: 10, row: 3 }];
      const submit = document.querySelector('#opCommandMenu [data-cmd="submit"]');
      if (!submit) return fail('нет кнопки submit');
      submit.click();
      const orders = [...(hardMode.orders || []), ...(hardMode.pendingOrders || [])];
      return { ok: true, co: orders.filter(o => o.type === 'company_order').length,
        own: orders.filter(o => o.toUnitId === 1).map(o => o.type),
        e: opOperationalUiState.error || '',
        allTypes: orders.map(o => o.type + '>' + o.toUnitId) };
    });
    assert.equal(single.ok, true, `одиночный сценарий: ${single.why} ${JSON.stringify(single)}`);
    assert.equal(single.co, 0, `без галки company_order не создаётся: ${JSON.stringify(single)}`);
    assert.deepEqual(single.own, ['move'], `без галки — обычный один приказ move штабу: ${JSON.stringify(single)}`);
    console.log('✓ M0: регрессия — без галки ровно один приказ move штабу, company_order не создаётся');

    console.log('Browser test PASS: массовый приказ M0 работает, старый путь не тронут');
    await browser.close();
    server.close();
    process.exit(0);
  } catch (err) {
    console.error('Browser test FAIL:', err && err.message);
    try { if (browser) await browser.close(); } catch (e) {}
    server.close();
    process.exit(1);
  }
})().catch(err => {
  console.error('Browser test FAIL (outer):', err && err.message);
  process.exit(1);
});
