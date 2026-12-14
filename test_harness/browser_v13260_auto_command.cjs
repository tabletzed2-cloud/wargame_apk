'use strict';
// ⚡ v13.260 (M1): автономное управление ротой — E2E в живом браузере.
//    Приёмка ТЗ §14 (M1): browser — «2 хода: все взводы на гексах и в окопах».
//    Дополнительно: включение через реальное меню приказа, строка статуса,
//    чип 🤖/тумблер ✋ в карточке, override (ручной приказ менеджер не трогает),
//    отсутствие спама перевыдач (issue-on-change).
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

    // ─── Предустановка: рота из 4 взводов, штабы, чистая сетка ──────────────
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
        mk({ name: 'Взвод №1', type: 'infantry_platoon', col: 6, row: 6, rosterCompany: 'R1' }),
        mk({ name: 'Взвод №2', type: 'infantry_platoon', col: 7, row: 6, rosterCompany: 'R1' }),
        mk({ name: 'Взвод №3', type: 'infantry_platoon', col: 8, row: 6, rosterCompany: 'R1' }),
        mk({ name: 'Взвод №4', type: 'infantry_platoon', col: 4, row: 6, rosterCompany: 'R1' }),
      ];
      c.enemyOpUnits = [];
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
      return c.opUnits.length;
    });
    assert.equal(n, 6, `предустановка: ожидалось 6 отрядов, получено ${n}`);

    // ─── Фаза A: включение через РЕАЛЬНОЕ меню приказа ───────────────────────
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
      const reserve = document.querySelector('#opCommandMenu [data-draft-field="autoReserve"]');
      if (!reserve) return fail('нет поля резерва');
      const submit = document.querySelector('#opCommandMenu [data-cmd="submit"]');
      if (!submit || submit.textContent.indexOf('автономию') < 0) return fail('нет submit «Включить автономию»');
      // Гексы зоны — как будто игрок покликал по карте (тот же draft.targetHexes).
      opOperationalUiState.draft.targetHexes = [{ col: 6, row: 5 }, { col: 7, row: 5 }, { col: 8, row: 5 }, { col: 9, row: 5 }];
      submit.click();
      const hq = appData.campaign.opUnits[1];
      if (!hq.autoCommand || !hq.autoCommand.enabled) return fail('autoCommand не включился: ' + (opOperationalUiState.error || ''));
      if (opOperationalUiState.menuOpen) return fail('меню не закрылось после включения');
      return { ok: true, hexes: hq.autoCommand.hexes.slice(), task: hq.autoCommand.task, reserve: hq.autoCommand.reserve };
    });
    assert.equal(enabled.ok, true, `включение через меню: ${enabled.why || ''} ${enabled.err || ''}`);
    assert.deepEqual(Array.from(enabled.hexes), ['6,5', '7,5', '8,5', '9,5'], 'зона записана в autoCommand');
    assert.equal(enabled.task, 'defend_zone');
    console.log('✓ M1 UI: автономия включена через меню приказа (зона, задача, резерв)');

    // Строка статуса в карточке штаба + чип/тумблер в карточке взвода.
    const ui = await page.evaluate(() => {
      const hq = appData.campaign.opUnits[1];
      showOpUnitInfoPopup(hq);
      const hqHtml = (document.getElementById('opUnitInfoPopup') || {}).innerHTML || '';
      showOpUnitInfoPopup(appData.campaign.opUnits[2]);
      const platoonHtml = (document.getElementById('opUnitInfoPopup') || {}).innerHTML || '';
      const hasStatus = hqHtml.indexOf('🤖 Автономно: закрепиться в зоне') >= 0;
      const hasChip = platoonHtml.indexOf('🤖 Под автономным управлением') >= 0;
      const toggleBtn = platoonHtml.indexOf('opAutoToggleNoAuto(2)') >= 0;
      if (toggleBtn) opAutoToggleNoAuto(2);
      const afterToggle = (document.getElementById('opUnitInfoPopup') || {}).innerHTML || '';
      const toggled = appData.campaign.opUnits[2].noAuto === true &&
        afterToggle.indexOf('✋ Под моим управлением') >= 0;
      opAutoToggleNoAuto(2); // вернуть, чтобы менеджер снова вёл взвод
      closeOpUnitInfoPopup();
      return { hasStatus, hasChip, toggleBtn, toggled, restored: !appData.campaign.opUnits[2].noAuto };
    });
    assert.equal(ui.hasStatus, true, 'строка статуса на штабе роты');
    assert.equal(ui.hasChip, true, 'чип 🤖 на взводе под автономией');
    assert.equal(ui.toggleBtn, true, 'тумблер ✋ присутствует');
    assert.equal(ui.toggled, true, 'тумблер переключает noAuto и обновляет карточку');
    assert.equal(ui.restored, true, 'взвод вернулся под автономию');
    console.log('✓ M1 UI: статус на штабе, чип 🤖 и тумблер ✋ работают');

    // ─── Фаза B: ход 1 — тик выдаёт приказы, исполнение двигает взводы ───────
    await page.evaluate(() => {
      // Считаем строки журнала «план обновлён» — защита от order-spam (§7).
      const origLog = window.log;
      window.__planLines = 0;
      window.log = function (m) {
        try { if (String(m).indexOf('план обновлён') >= 0) window.__planLines++; } catch (e) {}
        return origLog.apply(this, arguments);
      };
      endOperationalTurn();
    });
    const turn1 = await page.evaluate(() => {
      const c = appData.campaign;
      const zone = new Set(c.opUnits[1].autoCommand.hexes);
      const platoonPos = [2, 3, 4, 5].map(id => `${c.opUnits[id].col},${c.opUnits[id].row}`);
      const onZone = platoonPos.filter(p => zone.has(p)).length;
      return { turn: c.currentTurn, onZone, pos: platoonPos, planLines: window.__planLines };
    });
    assert.equal(turn1.turn, 2, 'ход завершён, пошёл новый');
    // Три взвода (дистанция ≤2 гекса) дошли сразу; четвёртый в пути — на 2-м ходе.
    assert.ok(turn1.onZone >= 3, `после 1-го хода ≥3 взвода на гексах зоны: ${JSON.stringify(turn1.pos)}`);
    assert.notEqual(turn1.pos[3], '4,6', 'взвод №4 выдвинулся в сторону зоны');
    console.log('✓ M1 ход 1: тик → приказы → взводы выдвинулись, большинство уже на гексах зоны');

    // ─── Фаза C: ход 2 — взводы на гексах и в окопах (приёмка «2 хода») ─────
    await page.evaluate(() => { endOperationalTurn(); });
    const turn2 = await page.evaluate(() => {
      const c = appData.campaign;
      const zone = new Set(c.opUnits[1].autoCommand.hexes);
      const details = [2, 3, 4, 5].map(id => {
        const u = c.opUnits[id];
        const pos = `${u.col},${u.row}`;
        const dig = (hardMode.orders || []).find(o => o && o.type === 'dig_in' && Number(o.toUnitId) === id &&
          ['active', 'pending', 'queued', 'delivering'].includes(o.status));
        return { id, onZone: zone.has(pos), pos, dig: !!dig, digAuto: !!(dig && dig.autoIssued), digProgress: dig ? Number(dig.digProgress || 0) : 0 };
      });
      return { turn: c.currentTurn, details, planLines: window.__planLines };
    });
    assert.equal(turn2.turn, 3, 'второй ход завершён');
    turn2.details.forEach(d => {
      assert.equal(d.onZone, true, `взвод #${d.id} на гексе зоны после 2 ходов (${d.pos})`);
      assert.equal(d.dig, true, `взвод #${d.id} принял приказ к окопыванию (авто-dig_in)`);
      assert.equal(d.digAuto, true, `окопы — autoIssued приказ штаба`);
    });
    // Кто дошёл на 1-м ходе — уже копает (прогресс ≥1); пришедший на 2-м — приказ только что выдан.
    const progressed = turn2.details.filter(d => d.digProgress >= 1).length;
    assert.ok(progressed >= 3, `окопы в процессе минимум у 3 взводов (фактически ${progressed})`);
    console.log('✓ M1 ход 2 (приёмка): все взводы на гексах и приняты к окопыванию');

    // ─── Фаза D: окопы доводятся до метки, спама перевыдач нет ──────────────
    const dug = await page.evaluate(() => {
      const zone = new Set(appData.campaign.opUnits[1].autoCommand.hexes);
      let extraTurns = 0;
      for (let i = 0; i < 4; i++) {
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
      return { markers, extraTurns, turn: appData.campaign.currentTurn, planLines: window.__planLines };
    });
    assert.deepEqual(dug.markers, [true, true, true, true], `окопы установлены на всех гексах: turn=${dug.turn}`);
    console.log(`✓ M1 окопы: метка «trenches» на всех целевых гексах (+${dug.extraTurns} ход(ов) окопывания)`);

    // ─── Фаза E: override — ручной приказ менеджер не трогает (§9.1) ────────
    const override = await page.evaluate(() => {
      // Ручной приказ: уводим взвод №2 с гекса зоны на (2,10).
      const manual = opIssueOneOrder(3, 'move', { waypoints: [{ col: 2, row: 10 }], behavior: 'hold' }, null);
      const beforePos = `${appData.campaign.opUnits[3].col},${appData.campaign.opUnits[3].row}`;
      endOperationalTurn();
      const u = appData.campaign.opUnits[3];
      const afterPos = `${u.col},${u.row}`;
      // §9.1: важно, что исполнительный приказ взвода — ручной (не autoIssued)
      // и что менеджер не выдал поверх него свой, не отменил и не перетёр.
      const unit3orders = [...(hardMode.orders || []), ...(hardMode.pendingOrders || []), ...(hardMode.messengerQueue || [])]
        .filter(o => o && Number(o.toUnitId) === 3)
        .map(o => ({ type: o.type, status: o.status, auto: !!o.autoIssued, wp: (o.waypoints || []).map(w => w.col + ',' + w.row) }));
      const manualExecActive = unit3orders.some(o => o.type === 'move' && !o.auto &&
        ['active', 'pending', 'queued', 'delivering'].includes(o.status));
      const manualNotCancelled = !!manual && manual.status !== 'cancelled';
      const autoReissued = unit3orders.some(o => o.type === 'move' && o.auto &&
        ['active', 'pending', 'queued', 'delivering'].includes(o.status));
      return { manualExecActive, manualNotCancelled, autoReissued, beforePos, afterPos, leftZone: afterPos !== beforePos,
        manualStatus: manual && manual.status, unit3orders };
    });
    assert.equal(override.manualExecActive, true, 'исполнительный приказ взвода — ручной и живой: ' + JSON.stringify(override));
    assert.equal(override.manualNotCancelled, true, 'менеджер не отменил ручной приказ');
    assert.equal(override.autoReissued, false, 'менеджер не выдал взводу свой приказ поверх ручного');
    assert.equal(override.leftZone, true, 'взвод выполняет ручной приказ (ушёл с гекса зоны)');
    console.log('✓ M1 override: ручной приказ — менеджер не трогает (§9.1)');

    // Issue-on-change: строк «план обновлён» должна быть единицы — тик не спамит.
    const spam = await page.evaluate(() => window.__planLines);
    assert.ok(spam >= 1 && spam <= 2, `строк «план обновлён» в журнале: ${spam} (ожидалось 1–2)`);
    console.log('✓ M1 issue-on-change: журнал без спама (строк плана: ' + spam + ')');

    console.log('Browser test PASS: автономное управление ротой M1 — E2E зелёный');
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
