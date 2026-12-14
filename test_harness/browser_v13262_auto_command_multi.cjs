'use strict';
// ⚡ v13.262 (M3): несколько рот + поддержка — E2E в живом браузере.
//    Приёмка ТЗ §14 (M3): «2 роты делят сектор без наложений» (общая зона,
//    ближайший гекс — своей роте) и «атака поддержки по врагу в зоне»
//    (§10: prep на своей позиции + огневой приказ, автопохода нет).
//    Плюс: включение поддержки через реальное меню и UI батальона (§17).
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

    // ─── Предустановка: две роты с ОБЩЕЙ зоной + поддержка ──────────────────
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
      const zone = ['12,9', '13,9', '14,9', '15,9'];
      const acfg = () => ({
        enabled: true, task: 'defend_zone', hexes: zone.slice(), roe: 'hold',
        reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
        members: {}, plan: {}, log: []
      });
      c.opUnits = [
        mk({ name: 'HQ Бат', type: 'battalion_hq', col: 5, row: 2 }),
        mk({ name: 'HQ Роты A', type: 'company_hq', col: 5, row: 5, rosterCompany: 'R1' }),
        mk({ name: 'HQ Роты B', type: 'company_hq', col: 15, row: 12, rosterCompany: 'R2' }),
        mk({ name: 'A1', type: 'infantry_platoon', col: 10, row: 8, rosterCompany: 'R1' }),
        mk({ name: 'A2', type: 'infantry_platoon', col: 10, row: 9, rosterCompany: 'R1' }),
        mk({ name: 'A3', type: 'infantry_platoon', col: 11, row: 8, rosterCompany: 'R1' }),
        mk({ name: 'A4', type: 'infantry_platoon', col: 11, row: 9, rosterCompany: 'R1' }),
        mk({ name: 'B1', type: 'infantry_platoon', col: 12, row: 10, rosterCompany: 'R2' }),
        mk({ name: 'B2', type: 'infantry_platoon', col: 13, row: 10, rosterCompany: 'R2' }),
        mk({ name: 'B3', type: 'infantry_platoon', col: 14, row: 10, rosterCompany: 'R2' }),
        mk({ name: 'Миномётная рота', type: 'mortar_battery', col: 6, row: 4, mobility: 'foot' })
      ];
      c.enemyOpUnits = [];
      c.opOrders = [];
      // Артудар доступен (§10): поддержка полковой артиллерии у батальона.
      c.battalions = c.battalions || {};
      c.battalions.player = Object.assign({ artillerySupport: true }, c.battalions.player);
      if (typeof ensureHardMode === 'function') { try { ensureHardMode(); } catch (e) {} }
      if (window.hardMode && hardMode.messengers) {
        if (!hardMode.messengers.radios) hardMode.messengers.radios = {};
        hardMode.messengers.radios.battalion = { available: 2 };
        hardMode.messengers.radios.company = { available: 2 };
        if (!hardMode.messengers.signalPlatoon) hardMode.messengers.signalPlatoon = {};
        hardMode.messengers.signalPlatoon.radios = { player: 4 };
      }
      c.selectedOpUnit = c.opUnits[1];
      const modal = document.getElementById('campaignTutorialModal');
      if (modal) modal.remove();
      return c.opUnits.length;
    });
    assert.equal(n, 11, `предустановка: ожидалось 11 отрядов, получено ${n}`);

    // ─── Фаза A: рота A — включение через меню + прикрепление поддержки ─────
    const enabledA = await page.evaluate(() => {
      const fail = (why) => ({ ok: false, why, err: opOperationalUiState.error || '' });
      document.getElementById('mainMenu').style.display = 'none';
      document.getElementById('campaignApp').style.display = 'block';
      document.getElementById('campaignMapScreen').style.display = 'block';
      if (typeof closeOperationalSidePanels === 'function') closeOperationalSidePanels();
      appData.campaign.opSetupStage = 'orders';
      placementLocked = true;
      opOpenCommandMenu();
      const btn = document.querySelector('#opCommandMenu [data-category="autonomy"]');
      if (!btn) return fail('нет кнопки «🤖 Автономия»');
      btn.click();
      if (opOperationalUiState.draft.category !== 'autonomy') return fail('draft не autonomy');
      // Общая зона (как будто игрок покликал по карте).
      opOperationalUiState.draft.targetHexes = [{ col: 12, row: 9 }, { col: 13, row: 9 }, { col: 14, row: 9 }, { col: 15, row: 9 }];
      // Поддержка: выбрать миномёт + позиция (§10: один раз при прикреплении).
      const attachSelect = document.querySelector('#opCommandMenu [data-draft-field="attachUnitId"]');
      if (!attachSelect) return fail('нет select поддержки');
      attachSelect.value = '10';
      attachSelect.dispatchEvent(new Event('change', { bubbles: true }));
      opOperationalUiState.draft.attachPos = '6,4'; // позиция = где стоит миномёт
      const confirm = document.querySelector('#opCommandMenu [data-cmd="attach-confirm"]');
      if (!confirm) return fail('нет кнопки «Придать на позицию»');
      confirm.click();
      const atts = opOperationalUiState.draft.attachments || [];
      if (atts.length !== 1 || Number(atts[0].unitId) !== 10 || atts[0].pos !== '6,4') {
        return fail('draft.attachments не записался: ' + JSON.stringify(atts));
      }
      const submit = document.querySelector('#opCommandMenu [data-cmd="submit"]');
      if (!submit) return fail('нет submit');
      submit.click();
      const hq = appData.campaign.opUnits[1];
      if (!hq.autoCommand || !hq.autoCommand.enabled) return fail('autoCommand не включился: ' + (opOperationalUiState.error || ''));
      return {
        ok: true,
        hexes: hq.autoCommand.hexes.slice(),
        attachments: (hq.autoCommand.attachments || []).slice(),
        pos: (hq.autoCommand.attachmentPositions || {})['10'] || null
      };
    });
    assert.equal(enabledA.ok, true, `включение роты A через меню: ${enabledA.why || ''} ${enabledA.err || ''}`);
    assert.deepEqual(Array.from(enabledA.hexes), ['12,9', '13,9', '14,9', '15,9'], 'общая зона записана');
    assert.deepEqual(Array.from(enabledA.attachments).map(Number), [10], 'миномёт придан');
    assert.equal(enabledA.pos, '6,4', 'позиция поддержки записана (§10)');
    console.log('✓ M3 UI: рота A включена, поддержка придана на позицию через меню');

    // Рота B — та же общая зона (конфиг напрямую; UI-путь проверен у A).
    const enabledB = await page.evaluate(() => {
      const zone = ['12,9', '13,9', '14,9', '15,9'];
      appData.campaign.opUnits[2].autoCommand = {
        enabled: true, task: 'defend_zone', hexes: zone, roe: 'hold',
        reserve: 0, reserveUnitId: null, attachments: [], attachmentPositions: {},
        members: {}, plan: {}, log: []
      };
      return appData.campaign.opUnits[2].autoCommand.enabled;
    });
    assert.equal(enabledB, true, 'рота B включена');

    // ─── Фаза B: ход — «2 роты делят сектор без наложений» (§14) ────────────
    await page.evaluate(() => { endOperationalTurn(); });
    const divided = await page.evaluate(() => {
      const c = appData.campaign;
      const planA = (c.opUnits[1].autoCommand.plan || {});
      const planB = (c.opUnits[2].autoCommand.plan || {});
      const tA = Object.values(planA.assignments || {});
      const tB = Object.values(planB.assignments || {});
      const overlap = tA.filter(k => tB.indexOf(k) >= 0);
      const zone = new Set(c.opUnits[1].autoCommand.hexes);
      // Приказы движения могут уже выполниться в этот же ход (статус completed) —
      // считаем любые авто-приказы движения, включая relay-форму company_order.
      const moveLike = o => o && (o.type === 'move' || o.orderType === 'move') && o.autoIssued;
      const targetsOf = ids => [...(hardMode.orders || []), ...(hardMode.pendingOrders || []), ...(hardMode.messengerQueue || [])]
        .filter(moveLike).filter(o => ids.includes(Number(o.toUnitId)) ||
          (Array.isArray(o.subUnitIds) && o.subUnitIds.some(x => ids.includes(Number(x)))) ||
          (Array.isArray(o.subUnitIdsAll) && o.subUnitIdsAll.some(x => ids.includes(Number(x)))));
      return {
        turn: c.currentTurn,
        tA, tB, overlap,
        allInZone: tA.concat(tB).every(k => zone.has(k)),
        movesA: targetsOf([3, 4, 5, 6]).length,
        movesB: targetsOf([7, 8, 9]).length
      };
    });
    assert.equal(divided.turn, 2, 'ход завершён');
    assert.ok(divided.tA.length >= 1, 'рота A получила назначения: ' + JSON.stringify(divided.tA));
    assert.ok(divided.tB.length >= 1, 'рота B получила назначения: ' + JSON.stringify(divided.tB));
    assert.deepEqual(Array.from(divided.overlap), [],
      `гексы без наложений между ротами: A=${JSON.stringify(divided.tA)} B=${JSON.stringify(divided.tB)}`);
    assert.equal(divided.allInZone, true, 'назначения только внутри общей зоны');
    assert.ok(divided.movesA >= 1 && divided.movesB >= 1,
      `обе роты получили авто-приказы движения (A=${divided.movesA}, B=${divided.movesB})`);
    console.log(`✓ M3 §14: две роты делят сектор — A=${JSON.stringify(divided.tA)} B=${JSON.stringify(divided.tB)} без наложений`);

    // ─── Фаза C: «атака поддержки по врагу в зоне» (§10) ────────────────────
    const strike = await page.evaluate(() => {
      const c = appData.campaign;
      // Обнаруженный враг в зоне штаба A.
      c.enemyOpUnits = [{
        name: 'Противник', col: 14, row: 9, detected: true, side: 'enemy', isDestroyed: false,
        squads: [{ name: 'Отделение', fighters: Array.from({ length: 8 }, () => ({ hp: 3, maxHp: 3 })) }]
      }];
      endOperationalTurn(); // тик: prep на позиции + огневой приказ
      const strikes = (hardMode.orders || []).filter(o => o && o.type === 'artillery_strike');
      const prep = (hardMode.orders || []).filter(o => o && o.type === 'prep_positions' && Number(o.toUnitId) === 10);
      const moveLike = o => o && (o.type === 'move' || o.orderType === 'move') &&
        ['active', 'pending', 'queued', 'delivering'].includes(o.status);
      const mortarMoves = [...(hardMode.orders || []), ...(hardMode.pendingOrders || [])].filter(o =>
        moveLike(o) && (Number(o.toUnitId) === 10 || (Array.isArray(o.subUnitIds) && o.subUnitIds.includes(10))));
      // Дедуп: повторный тик без хода не плодит удары.
      runAutoCommandTick();
      runAutoCommandTick();
      const strikesAfter = (hardMode.orders || []).filter(o => o && o.type === 'artillery_strike');
      const prepAfter = (hardMode.orders || []).filter(o => o && o.type === 'prep_positions' && Number(o.toUnitId) === 10);
      return {
        strikes: strikes.map(o => ({ target: String(o.targetHex), from: Number(o.fromUnitId), to: o.toUnitId, status: o.status })),
        prepCount: prep.length,
        mortarMoves: mortarMoves.length,
        strikesAfter: strikesAfter.length,
        prepAfter: prepAfter.length
      };
    });
    assert.ok(strike.strikes.length >= 1, 'огневой приказ выдан: ' + JSON.stringify(strike.strikes));
    const s0 = strike.strikes[0];
    assert.equal(s0.target, '14,9', 'цель — гекс обнаруженного врага в зоне');
    assert.equal(s0.from, 1, 'приказ от штаба роты A');
    assert.equal(s0.to, -1, 'не адресован отряду (форма заказа, §10)');
    assert.ok(strike.prepCount >= 1, 'поддержка получила prep на своей позиции');
    assert.equal(strike.mortarMoves, 0, 'автопохода поддержки нет (§10)');
    assert.equal(strike.strikesAfter, strike.strikes.length, 'дедуп: повторные тики не плодят удары');
    assert.equal(strike.prepAfter, strike.prepCount, 'дедуп: prep не дублируется');
    console.log(`✓ M3 §10: огневой приказ по (14,9) от штаба + prep на позиции, автопохода нет`);

    // ─── Фаза D: UI батальона — кнопка автономии и резерв- select (§17) ─────
    const battalionUi = await page.evaluate(() => {
      appData.campaign.selectedOpUnit = appData.campaign.opUnits[0];
      opOpenCommandMenu();
      const btn = document.querySelector('#opCommandMenu [data-category="autonomy"]');
      if (!btn) return { ok: false, why: 'нет кнопки автономии на батальоне' };
      btn.click();
      const reserveSelect = document.querySelector('#opCommandMenu [data-draft-field="autoReserveUnit"]');
      const oldSelect = document.querySelector('#opCommandMenu [data-draft-field="autoReserve"]');
      const attachBlock = document.querySelector('#opCommandMenu [data-draft-field="attachUnitId"]');
      const res = {
        ok: true,
        draftAutonomy: opOperationalUiState.draft.category === 'autonomy',
        reserveNew: !!reserveSelect,
        reserveOld: !!oldSelect,
        attachBlock: !!attachBlock
      };
      return res;
    });
    assert.equal(battalionUi.ok, true, `меню батальона: ${battalionUi.why || ''}`);
    assert.equal(battalionUi.draftAutonomy, true, 'панель автономии открылась');
    assert.equal(battalionUi.reserveNew, true, 'резерв батальона — select «назначает игрок» (§17)');
    assert.equal(battalionUi.reserveOld, false, 'счётчик 0..2 батальону не показывается');
    assert.equal(battalionUi.attachBlock, true, 'блок поддержки доступен и батальону');
    console.log('✓ M3 §17: UI батальона — автономия, резерв назначает игрок, поддержка на месте');

    console.log('Browser test PASS: M3 несколько рот + поддержка — E2E зелёный');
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
