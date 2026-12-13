'use strict';
// ⚡ v13.261 (M2): capture_sector + РОЕ — E2E в живом браузере.
//    Приёмка ТЗ §14 (M2): browser-сценарий «рота берёт сектор с врагом»;
//    override-тест (ручной приказ менеджер не трогает, после завершения —
//    возвращает). Плюс: РОЕ-карточки в реальном меню, автопереключение
//    «Сектор захвачен → закрепление» + окопы (§6.2.3), «Снять автономию» (§11).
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

    // ─── Предустановка: рота + враг на гексе сектора ────────────────────────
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
        mk({ name: 'Взвод №3', type: 'infantry_platoon', col: 5, row: 8, rosterCompany: 'R1' }),
        mk({ name: 'Взвод №4', type: 'infantry_platoon', col: 5, row: 9, rosterCompany: 'R1' })
      ];
      // Сектор: A='12,9' (занят обнаруженным врагом), B='13,9' (свободен).
      c.enemyOpUnits = [
        { name: 'Противник', col: 12, row: 9, detected: true, side: 'enemy', isDestroyed: false,
          squads: [{ name: 'Отделение', fighters: Array.from({ length: 8 }, () => ({ hp: 3, maxHp: 3 })) }] }
      ];
      c.opOrders = [];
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
      // Счётчики журнала: «план обновлён» (спам) и «Сектор захвачен» (один раз).
      window.__planLines = 0; window.__capLines = 0;
      const origLog = window.log;
      window.log = function (m) {
        try {
          const t = String(m);
          if (t.indexOf('план обновлён') >= 0) window.__planLines++;
          if (t.indexOf('Сектор захвачен') >= 0) window.__capLines++;
        } catch (e) {}
        return origLog.apply(this, arguments);
      };
      return c.opUnits.length;
    });
    assert.equal(n, 6, `предустановка: ожидалось 6 отрядов, получено ${n}`);

    // ─── Фаза A: включение через реальное меню — задача, РОЕ, сектор ────────
    const enabled = await page.evaluate(() => {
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
      // Карточка задачи «Захватить сектор».
      const taskCard = document.querySelector('#opCommandMenu [data-cmd="autotask"][data-autotask="capture_sector"]');
      if (!taskCard) return fail('нет карточки задачи capture_sector');
      taskCard.click();
      if (opOperationalUiState.draft.autoTask !== 'capture_sector') return fail('draft.autoTask не переключился');
      // РОЕ — карточка «Наступление» (5 контрактов contactField).
      const roeCard = document.querySelector('#opCommandMenu [data-cmd="autoroe"][data-autoroe="engage"]');
      if (!roeCard) return fail('нет карточки РОЕ engage');
      roeCard.click();
      if (opOperationalUiState.draft.autoRoe !== 'engage') return fail('draft.autoRoe не переключился');
      // Гексы сектора — как будто игрок покликал по карте.
      opOperationalUiState.draft.targetHexes = [{ col: 12, row: 9 }, { col: 13, row: 9 }];
      const submit = document.querySelector('#opCommandMenu [data-cmd="submit"]');
      if (!submit) return fail('нет submit');
      submit.click();
      const hq = appData.campaign.opUnits[1];
      if (!hq.autoCommand || !hq.autoCommand.enabled) return fail('autoCommand не включился: ' + (opOperationalUiState.error || ''));
      if (hq.autoCommand.task !== 'capture_sector') return fail('task не capture_sector: ' + hq.autoCommand.task);
      if (hq.autoCommand.roe !== 'engage') return fail('roe не engage: ' + hq.autoCommand.roe);
      return { ok: true, hexes: hq.autoCommand.hexes.slice(), reserve: hq.autoCommand.reserve };
    });
    assert.equal(enabled.ok, true, `включение через меню: ${enabled.why || ''} ${enabled.err || ''}`);
    assert.deepEqual(Array.from(enabled.hexes), ['12,9', '13,9'], 'сектор записан в autoCommand');
    console.log('✓ M2 UI: задача «Захватить сектор» и РОЕ «Наступление» включены через меню');

    // Строка статуса — «захват сектора».
    const status = await page.evaluate(() => {
      showOpUnitInfoPopup(appData.campaign.opUnits[1]);
      const html = (document.getElementById('opUnitInfoPopup') || {}).innerHTML || '';
      closeOpUnitInfoPopup();
      return html.indexOf('🤖 Автономно: захват сектора') >= 0;
    });
    assert.equal(status, true, 'строка статуса показывает «захват сектора»');
    console.log('✓ M2 статус: «Автономно: захват сектора» на штабе');

    // ─── Фаза B: ход 1 — приказы по контракту, враг пока жив, боя нет ──────
    await page.evaluate(() => { endOperationalTurn(); });
    const turn1 = await page.evaluate(() => {
      const c = appData.campaign;
      const autoMoves = (hardMode.orders || []).filter(o => o && o.type === 'move' && o.autoIssued &&
        ['active', 'pending', 'queued', 'delivering'].includes(o.status));
      const plan = (c.opUnits[1].autoCommand && c.opUnits[1].autoCommand.plan) || {};
      const enemy = c.enemyOpUnits[0];
      return {
        turn: c.currentTurn,
        autoMoves: autoMoves.length,
        allEngage: autoMoves.every(o => o.behavior === 'engage' && o.autoCommandTask === 'capture_sector'),
        enemyHexAssigned: Object.values(plan.assignments || {}).includes('12,9'),
        battles: (c.activeBattles || []).length,
        enemyAlive: !!(enemy && !enemy.isDestroyed),
        planLines: window.__planLines
      };
    });
    assert.equal(turn1.turn, 2, 'ход завершён');
    assert.ok(turn1.autoMoves >= 1, 'тиком выданы авто-приказы движения');
    assert.equal(turn1.allEngage, true, 'каждый приказ — по РОЕ «Наступление» (behavior engage, §6.2.1)');
    assert.equal(turn1.enemyHexAssigned, true, 'занятый врагом гекс — цель взвода (§6.2.4)');
    assert.equal(turn1.battles, 0, 'боя ещё нет — взводы вне радиуса контакта');
    assert.equal(turn1.enemyAlive, true, 'менеджер не трогает врага (тактика — не его работа)');
    console.log('✓ M2 ход 1: авто-приказы с контрактом «Наступление», враг на гексе сектора назначен');

    // ─── Фаза C: враг ликвидирован (боевое поражение; тактический бой —
    //    вне фокуса M2, исход для сценария тот же: гекс освобождён) ──────────
    await page.evaluate(() => { appData.campaign.enemyOpUnits[0].isDestroyed = true; });
    console.log('✓ M2: противник на (12,9) уничтожен — сектор можно занимать');

    // ─── Фаза D: ходы до «Сектор захвачен» → defend → окопы ────────────────
    const capture = await page.evaluate(() => {
      let extra = 0;
      while (appData.campaign.opUnits[1].autoCommand.task !== 'defend_zone' && extra < 8) {
        endOperationalTurn(); extra++;
      }
      const c = appData.campaign;
      const zone = new Set(c.opUnits[1].autoCommand.hexes);
      const pos = [2, 3, 4, 5].map(id => `${c.opUnits[id].col},${c.opUnits[id].row}`);
      return {
        extra, task: c.opUnits[1].autoCommand.task, pos,
        onZone: pos.filter(p => zone.has(p)).length,
        capLines: window.__capLines, turn: c.currentTurn
      };
    });
    assert.equal(capture.task, 'defend_zone', `после захвата задача → defend (ходов: ${capture.extra})`);
    assert.equal(capture.capLines, 1, 'строка «Сектор захвачен → закрепление» ровно один раз');
    assert.equal(capture.onZone, 4, `все 4 взвода на гексах сектора: ${JSON.stringify(capture.pos)}`);
    console.log(`✓ M2 захват: сектор взят за ${capture.extra} ход(ов) → автопереключение в закрепление`);

    // Окопы на гексах сектора (§6.2.3 «окопы — free» — ensureDig).
    const dug = await page.evaluate(() => {
      const zone = new Set(appData.campaign.opUnits[1].autoCommand.hexes);
      let extraTurns = 0;
      for (let i = 0; i < 5; i++) {
        const allDug = [2, 3, 4, 5].every(id => {
          const u = appData.campaign.opUnits[id];
          const key = `${u.col},${u.row}`;
          const hx = appData.campaign.opMapGrid[key];
          return zone.has(key) && hx && Array.isArray(hx.markers) && hx.markers.includes('trenches');
        });
        if (allDug) break;
        endOperationalTurn();
        extraTurns++;
      }
      const markers = [2, 3, 4, 5].map(id => {
        const u = appData.campaign.opUnits[id];
        const hx = appData.campaign.opMapGrid[`${u.col},${u.row}`];
        return !!(hx && Array.isArray(hx.markers) && hx.markers.includes('trenches'));
      });
      const digs = (hardMode.orders || []).filter(o => o && o.type === 'dig_in' && o.autoIssued &&
        ['active', 'pending', 'queued', 'delivering', 'completed'].includes(o.status)).length;
      return { markers, extraTurns, digs, turn: appData.campaign.currentTurn, planLines: window.__planLines };
    });
    assert.deepEqual(dug.markers, [true, true, true, true], `окопы на всех гексах сектора: turn=${dug.turn}`);
    assert.ok(dug.digs >= 4, `окопы — авто-приказы штаба (фактически ${dug.digs})`);
    console.log(`✓ M2 окопы: метка «trenches» на гексах сектора (+${dug.extraTurns} ход(ов) окопывания)`);

    // Спама нет: стабильный план → лишний ход не добавляет строк «план обновлён».
    const stable = await page.evaluate(() => {
      const before = window.__planLines;
      endOperationalTurn();
      return { before, after: window.__planLines };
    });
    assert.equal(stable.after, stable.before, `issue-on-change: без изменений строк нет (${stable.before}→${stable.after})`);
    console.log('✓ M2 issue-on-change: стабильный план — журнал молчит');

    // ─── Фаза E: override — ручной не трогаем, после завершения возвращает ─
    const override = await page.evaluate(() => {
      // Ручной приказ: взвод №2 (id3) уходит с сектора на (12,11).
      const manual = opIssueOneOrder(3, 'move', { waypoints: [{ col: 12, row: 11 }], behavior: 'hold' }, null);
      endOperationalTurn(); // ручной исполняется и завершается
      const after1 = {
        manualStatus: manual && manual.status,
        // Только авто-ДВИЖЕНИЕ (окопы, выданные раньше, менеджер не трогает — §9.1)
        autoFor3: (hardMode.orders || []).filter(o => o && Number(o.toUnitId) === 3 && o.autoIssued &&
          o.type === 'move' && ['active', 'pending', 'queued', 'delivering'].includes(o.status)).length
      };
      endOperationalTurn(); // следующий тик: §9.2 — возврат под автономию
      // Приказ может уйти и через ретрансляцию (company_order, orderType 'move'),
      // если рация недоступна — это тот же конвейер, считаем обе формы.
      const moveLike = o => o && (o.type === 'move' || o.orderType === 'move') && o.autoIssued &&
        ['active', 'pending', 'queued', 'delivering'].includes(o.status) &&
        (Number(o.toUnitId) === 3 || (Array.isArray(o.subUnitIds) && o.subUnitIds.includes(3)));
      const targetOf = o => {
        if (o.targetHex) return String(o.targetHex);
        const wps = o.waypoints || [];
        return wps.length ? `${wps[wps.length - 1].col},${wps[wps.length - 1].row}` : null;
      };
      const reissued = [...(hardMode.orders || []), ...(hardMode.pendingOrders || []), ...(hardMode.messengerQueue || [])].filter(moveLike);
      // Стабильность: лишний ход не переиздаёт (issue-on-change на relay-пути).
      const countBefore = reissued.length;
      endOperationalTurn();
      const reissuedAfter = [...(hardMode.orders || []), ...(hardMode.pendingOrders || []), ...(hardMode.messengerQueue || [])].filter(moveLike);
      return {
        after1,
        reissued: reissued.map(o => ({ type: o.type, hex: targetOf(o), behavior: o.behavior, task: o.autoCommandTask })),
        stableCount: reissuedAfter.length === countBefore || reissuedAfter.every(o => reissued.some(r => r.id === o.id))
      };
    });
    assert.equal(override.after1.manualStatus, 'completed', 'ручной приказ исполнен и завершён');
    assert.equal(override.after1.autoFor3, 0, 'пока ручной активен/только что завершён — менеджер не вмешивался (§9.1)');
    assert.equal(override.reissued.length, 1, 'после завершения ручного — возврат под автономию (§9.2): ' + JSON.stringify(override.reissued));
    assert.ok(['12,9', '13,9'].includes(override.reissued[0].hex), 'возврат — на гекс сектора: ' + override.reissued[0].hex);
    assert.equal(override.reissued[0].task, 'defend_zone', 'возврат идёт по текущей задаче (сектор уже захвачен → defend)');
    assert.equal(override.stableCount, true, 'повторный ход не переиздаёт (нет спама на relay-пути)');
    console.log('✓ M2 override: ручной не трогаем, после завершения возвращает на сектор (§9.1/9.2)');

    // ─── Фаза F: «Снять автономию» кнопкой (§11) ───────────────────────────
    const disabled = await page.evaluate(() => {
      appData.campaign.selectedOpUnit = appData.campaign.opUnits[1];
      opOpenCommandMenu();
      const btn = document.querySelector('#opCommandMenu [data-category="autonomy"]');
      if (!btn) return { ok: false, why: 'нет кнопки автономии' };
      btn.click();
      const disable = document.querySelector('#opCommandMenu [data-cmd="autonomy-disable"]');
      if (!disable) return { ok: false, why: 'нет кнопки «Снять автономию»' };
      const beforeTurn = appData.campaign.currentTurn;
      disable.click();
      const hq = appData.campaign.opUnits[1];
      // Снимаются авто-ПРИКАЗЫ ДВИЖЕНИЯ менеджера; окопы (штатный auto-dig
      // существующей механики) продолжаются — «окопы free», они не вредят.
      const moveLike = o => o && (o.type === 'move' || o.orderType === 'move') && o.autoIssued &&
        ['active', 'pending', 'queued', 'delivering'].includes(o.status);
      const activeAuto = (hardMode.orders || []).filter(moveLike).length;
      endOperationalTurn(); // тик после снятия — no-op
      const newAuto = (hardMode.orders || []).filter(moveLike).length;
      return {
        ok: true, enabled: hq.autoCommand.enabled, activeAuto, newAuto,
        turnAdvanced: appData.campaign.currentTurn > beforeTurn,
        menuClosed: !opOperationalUiState.menuOpen
      };
    });
    assert.equal(disabled.ok, true, `кнопка «Снять автономию»: ${disabled.why || ''}`);
    assert.equal(disabled.enabled, false, 'enabled снят');
    assert.equal(disabled.activeAuto, 0, 'все авто-приказы движения отменены');
    assert.equal(disabled.newAuto, 0, 'тик после снятия — новых авто-приказов нет');
    assert.equal(disabled.turnAdvanced, true, 'ход завершился без исключений');
    assert.equal(disabled.menuClosed, true, 'меню закрылось после снятия');
    console.log('✓ M2 «Снять автономию»: флаг вниз, приказы отменены, тик молчит (§11)');

    console.log('Browser test PASS: capture_sector + РОЕ M2 — E2E зелёный');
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
