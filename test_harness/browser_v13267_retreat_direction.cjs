'use strict';
// ⚡ v13.264 (п.7): приказ «Отступление» обязан давать выбор направления.
//   Сценарии: (1) поле «Гекс отхода» видно у retreat; (2) отдача retreat без
//   маршрута/гекса открывает диалог направления; (3) выбор направления пишет
//   targetHex в приказ; (4) «Авто» не спрашивает повторно; (5) явный маршрут
//   диалог не открывает.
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
    page.on('dialog', d => d.accept().catch(() => {}));
    await page.route('**/*', route => route.request().url().startsWith('http://127.0.0.1:') ? route.continue() : route.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof submitOrder === 'function' && typeof openRetreatDirectionChoice === 'function', null, { timeout: 60000 });

    // ─── Предустановка: кампания, отряды, враг, включённый командный режим ──
    const n = await page.evaluate(() => {
      setCampaignTutorialEnabled(false);
      ONLINE.started = false; ONLINE.docRef = null; ONLINE.match = null;
      const mk = (o) => Object.assign({
        hp: 100, morale: 0.8, fuel: 100, moraleStreaks: {}, lastMoraleTickTurn: 0,
        ammo: 100, side: 'player', nationality: 'USSR', experience: 'regular', supply: 90,
        ap: 4, maxAp: 4, mobility: 'foot', squads: [{ name: 'Отделение', fighters: Array.from({ length: 8 }, () => ({ hp: 3, maxHp: 3 })) }]
      }, o);
      const c = appData.campaign;
      c.online = false; c.active = true; c.activeBattles = []; c.currentTurn = 1; c.currentTime = 480;
      c.opMapSize = { cols: 20, rows: 15 };
      c.opMapGrid = {};
      for (let r = 0; r < 15; r++) for (let col = 0; col < 20; col++) c.opMapGrid[col + ',' + r] = { types: ['grass'] };
      c.opUnits = [
        mk({ name: 'HQ Бат', type: 'battalion_hq', col: 5, row: 2 }),
        mk({ name: 'HQ Роты', type: 'company_hq', col: 5, row: 5, rosterCompany: 'R1' }),
        mk({ name: 'Взвод №1', type: 'infantry_platoon', col: 4, row: 8, rosterCompany: 'R1' }),
        mk({ name: 'Взвод №2', type: 'infantry_platoon', col: 4, row: 9, rosterCompany: 'R1' }),
        mk({ name: 'Взвод №3', type: 'infantry_platoon', col: 5, row: 8, rosterCompany: 'R1' })
      ];
      c.enemyOpUnits = [
        { name: 'Противник', col: 12, row: 9, detected: true, side: 'enemy', isDestroyed: false,
          squads: [{ name: 'Отделение', fighters: Array.from({ length: 8 }, () => ({ hp: 3, maxHp: 3 })) }] }
      ];
      c.opOrders = [];
      if (typeof ensureHardMode === 'function') { try { ensureHardMode(); } catch (e) {} }
      if (typeof ensureCommandModeAlwaysOn === 'function') { try { ensureCommandModeAlwaysOn('test'); } catch (e) {} }
      hardMode.enabled = true;
      hardMode.orders = []; hardMode.pendingOrders = []; hardMode.messengerQueue = []; hardMode.orderQueue = [];
      placementLocked = true;
      const modal = document.getElementById('campaignTutorialModal');
      if (modal) modal.remove();
      document.getElementById('mainMenu').style.display = 'none';
      document.getElementById('campaignApp').style.display = 'block';
      document.getElementById('campaignMapScreen').style.display = 'block';
      appData.campaign.opSetupStage = 'orders';
      if (typeof initOperationalMap === 'function') initOperationalMap();
      return c.opUnits.length;
    });
    assert.equal(n, 5, `предустановка: ожидалось 5 отрядов, получено ${n}`);

    // ─── (1)+(2): открыть панель, выбрать retreat, отдать → диалог ─────────
    const opened = await page.evaluate(() => {
      showOrderPanel();
      const sel = document.getElementById('orderTargetUnit');
      sel.value = '2'; // Взвод №1
      onOrderTargetUnitChange();
      const type = document.getElementById('orderType');
      type.value = 'retreat';
      onOrderTypeChange();
      const hexBlock = document.getElementById('orderTargetHexBlock');
      const label = hexBlock && hexBlock.querySelector('label');
      return {
        panel: document.getElementById('hardModePanel').style.display,
        hexBlock: hexBlock && hexBlock.style.display,
        label: label ? label.textContent : ''
      };
    });
    assert.equal(opened.panel, 'block', 'панель приказов открыта');
    assert.equal(opened.hexBlock, 'block', 'поле гекса отхода видно у retreat');
    assert.ok(/Гекс отхода/.test(opened.label), `подпись поля: «${opened.label}»`);

    await page.evaluate(() => { submitOrder(); });
    const modal1 = await page.evaluate(() => {
      const m = document.getElementById('retreatDirModal');
      if (!m) return null;
      const btns = Array.from(m.querySelectorAll('button')).map(b => b.textContent);
      return { btns, directions: btns.filter(t => /→ гекс/.test(t)).length };
    });
    assert.ok(modal1, 'диалог направления отступления открыт');
    assert.ok(modal1.directions >= 6, `кнопки направлений: ${modal1.directions}`);
    assert.ok(modal1.btns.some(t => /Авто/.test(t)), 'есть вариант «Авто»');
    assert.ok(modal1.btns.some(t => /Отмена/.test(t)), 'есть «Отмена»');

    // ─── (3): выбираем направление → targetHex в приказе ───────────────────
    await page.evaluate(() => {
      const m = document.getElementById('retreatDirModal');
      const dirBtn = Array.from(m.querySelectorAll('button')).find(b => /→ гекс/.test(b.textContent));
      dirBtn.click();
    });
    const afterPick = await page.evaluate(() => ({
      modal: !!document.getElementById('retreatDirModal'),
      targetHex: document.getElementById('orderTargetHex').value,
      order: (getAllOrdersList() || []).find(o => o && (o.type === 'retreat' || o.orderType === 'retreat') && o.targetHex) || null
    }));
    assert.equal(afterPick.modal, false, 'диалог закрылся после выбора');
    // Поле панели очищается при успешной отдаче — истина в самом приказе.
    assert.ok(afterPick.order, 'приказ retreat создан с targetHex');
    assert.ok(/^\d+,\d+$/.test(afterPick.order.targetHex), `targetHex приказа: «${afterPick.order.targetHex}»`);
    assert.ok(afterPick.order.waypoints !== undefined, 'у приказа есть поле waypoints');
    console.log('✓ п.7: направление выбрано → targetHex =', afterPick.order.targetHex);

    // ─── (4): второй отряд — «Авто» без повторного запроса ─────────────────
    await page.evaluate(() => {
      const before = (getAllOrdersList() || []).filter(o => o && (o.type === 'retreat' || o.orderType === 'retreat')).length;
      window.__retreatBefore = before;
      showOrderPanel();
      const sel = document.getElementById('orderTargetUnit');
      sel.value = '3'; // Взвод №2
      onOrderTargetUnitChange();
      const type = document.getElementById('orderType');
      type.value = 'retreat';
      onOrderTypeChange();
      document.getElementById('orderTargetHex').value = '';
      submitOrder();
      const m = document.getElementById('retreatDirModal');
      if (!m) { window.__autoState = 'no-modal'; return; }
      const auto = Array.from(m.querySelectorAll('button')).find(b => /Авто/.test(b.textContent));
      auto.click();
      window.__autoState = retreatDirPromptSkipped === false ? 'ok-flag-reset' : 'flag:' + retreatDirPromptSkipped;
    });
    const autoCheck = await page.evaluate(() => {
      const retreats = (getAllOrdersList() || []).filter(o => o && (o.type === 'retreat' || o.orderType === 'retreat'));
      return {
        state: window.__autoState,
        added: retreats.length - window.__retreatBefore,
        withoutHex: retreats.filter(o => !o.targetHex).length,
        flag: retreatDirPromptSkipped
      };
    });
    assert.equal(autoCheck.state, 'ok-flag-reset', `«Авто»: ${autoCheck.state}`);
    assert.ok(autoCheck.added >= 1, `после «Авто» приказ создан (+${autoCheck.added})`);
    assert.ok(autoCheck.withoutHex >= 1, 'приказ «Авто» без targetHex');
    assert.equal(autoCheck.flag, false, 'флаг повторного запроса сброшен');
    console.log('✓ п.7: «Авто» — приказ без направления, флаг сброшен');

    // ─── (5): явный маршрут — диалог НЕ открывается ────────────────────────
    const waypointPath = await page.evaluate(() => {
      showOrderPanel();
      const sel = document.getElementById('orderTargetUnit');
      sel.value = '4'; // Взвод №3
      onOrderTargetUnitChange();
      const type = document.getElementById('orderType');
      type.value = 'retreat';
      onOrderTypeChange();
      document.getElementById('orderTargetHex').value = '';
      const before = (getAllOrdersList() || []).filter(o => o && (o.type === 'retreat' || o.orderType === 'retreat')).length;
      orderWaypoints = [{ col: 6, row: 8 }]; // соседний гекс — без подтверждений ОД
      submitOrder();
      const modalShown = !!document.getElementById('retreatDirModal');
      const added = (getAllOrdersList() || []).filter(o => o && (o.type === 'retreat' || o.orderType === 'retreat')).length - before;
      return { modalShown, added };
    });
    assert.equal(waypointPath.modalShown, false, 'с маршрутом диалог не открывается');
    assert.ok(waypointPath.added >= 1, `приказ с маршрутом создан (+${waypointPath.added})`);
    console.log('✓ п.7: явный маршрут → без диалога');

    console.log('PASS v13.264: выбор направления отступления (п.7) — 5 проверок');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(err => { console.error(err); process.exit(1); });
