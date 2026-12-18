'use strict';
// ⚡ v13.278 — онлайн «Отдельный бой» точно как одиночный оффлайн:
//    1) в лобби — комната: фракции, кто атакует, кнопка готовности;
//    2) после готовности обеих — этап юнитов: панель внутри #standalonePrepPanel
//       со степпером «Шаг 2 из 5», без вкладок и без кнопок боя;
//    3) оба отправили составы — этап карты: у хоста слот библиотеки карт и
//       «Править рельеф», вкладка поля боя активна;
//    4) оба подтвердили карту — расстановка: панель расстановки, кнопка
//       «🚶 Переместить» скрыта, игровые кнопки появятся только в бою.
//    Гость (read-only-панель этапа карты) покрыт регрессией
//    regression_v13224_standalone_online.cjs (два клиента).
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
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png'})[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const ctx = await browser.newContext({viewport: {width: 390, height: 844}, serviceWorkers: 'block', hasTouch: true, isMobile: true});
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof onlineStandaloneSetReady === 'function');

    // ── Фейковая комната (общий документ для транзакций и снимков) ──
    await page.evaluate(() => {
      window.__DOC = {
        code: 'T278', status: 'lobby', gameMode: 'battle', scenario: 'valencia',
        currentTurn: 1, turn: 1, time: 0,
        players: {
          p1: {id: 'pA', name: 'Хост', faction: null, ready: false, battleDraft: null, draftReady: false, mapReady: false, drawAccepted: false},
          p2: {id: 'pB', name: 'Гость', faction: null, ready: false, battleDraft: null, draftReady: false, mapReady: false, drawAccepted: false}
        },
        battleSetup: {revision: 1, attackerRole: 'p1', entryDir: 'W', terrainJson: null, terrainRevision: 0},
        state: null, events: []
      };
      const applyPatch = (doc, patch) => {
        for (const k of Object.keys(patch)) {
          const parts = k.split('.'); let cur = doc;
          for (let i = 0; i < parts.length - 1; i++) { if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {}; cur = cur[parts[i]]; }
          cur[parts[parts.length - 1]] = patch[k];
        }
      };
      window.__applyPatch = applyPatch;
      window.__notify = () => { ONLINE.match = JSON.parse(JSON.stringify(window.__DOC)); try { onlineOnSnapshotSync(); } catch (e) { console.warn('snapshot:', e && e.message); } };
      window.__unit = (name, faction) => ({
        name, type: 'infantry_platoon', faction,
        squads: [{name: name + '-отр', faction, opUnitName: name, fighters: [{name: 'Б1', hp: 3, maxHp: 3}, {name: 'Б2', hp: 3, maxHp: 3}]}],
        cardSelection: {done: true, cards: []}
      });
      ONLINE = {
        db: {runTransaction(fn) {
          const tx = {get: async () => ({exists: true, data: () => JSON.parse(JSON.stringify(window.__DOC))}),
            update: (ref, patch) => { window.__applyPatch(window.__DOC, patch); }};
          return fn(tx).then(r => { window.__notify(); return r; });
        }},
        docRef: {update: async () => {}, set: async () => {}},
        listener: null, code: 'T278', role: 'p1', playerId: 'pA', match: null,
        pendingStart: null, started: true, lastPushedJson: null, prevTurn: null,
        advancedTurn: null, announcedWait: false, announcedOppDone: false, fogVisible: {}
      };
    });

    // ── Шаг 1: лобби — комната с готовностью ──
    await page.evaluate(async () => {
      window.__notify(); // ONLINE.match — первый снимок комнаты
      onlineStandaloneShowLobby();
      await onlineStandaloneSetFaction('BeVe');
      window.__DOC.players.p2.faction = 'A.I.R.F.';
      window.__notify();
    });
    assert.equal(await page.locator('#onlineLobbyBox #onlineBattleReady').count(), 1, 'лобби: кнопка готовности в комнате');
    assert((await page.locator('#onlineLobbyBox').textContent()).includes('Готов — к выбору юнитов'), 'лобби: подпись «Готов — к выбору юнитов»');
    assert((await page.locator('#onlineLobbyBox').textContent()).includes('Атакует'), 'лобби: выбор атакующего на месте');

    // ── Шаг 2: оба жмут готово → этап юнитов ──
    await page.evaluate(async () => {
      window.__DOC.players.p2.ready = true; // гость готов (симуляция второго клиента)
      await onlineStandaloneEnsureSession(); // сначала сессия (она сбрасывает состояние)
      appData._battleBuilder = {player: [window.__unit('Пехота-1', 'BeVe')], enemy: [], serial: 0};
      appData.squads = appData._battleBuilder.player[0].squads.map(s => Object.assign({}, s));
      await onlineStandaloneSetReady(true);
    });
    await page.waitForFunction(() => window.__DOC.status === 'selecting', null, {timeout: 10000});
    await page.waitForFunction(() => document.body.classList.contains('standalone-setup'), null, {timeout: 10000});
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#battleApp > .tab')).display), 'none',
      'этап юнитов: панель вкладок скрыта (как в одиночном)');
    assert.equal(await page.evaluate(() => document.getElementById('onlineStandalonePanel').parentNode.id), 'standalonePrepPanel',
      'этап юнитов: панель внутри #standalonePrepPanel');
    let panelHtml = await page.evaluate(() => document.getElementById('onlineStandalonePanel').innerHTML);
    assert(panelHtml.includes('Шаг 2 из 5'), 'этап юнитов: «Шаг 2 из 5 · Меню выбора юнитов»');
    assert(panelHtml.includes('standalone-stepper'), 'этап юнитов: степпер как в одиночном');
    assert(panelHtml.includes('onlineStandaloneSubmitDraft'), 'этап юнитов: кнопка отправки состава');
    assert(!panelHtml.includes('Сдаться') && !panelHtml.includes('Предложить / принять ничью'), 'этап юнитов: кнопок боя нет');
    assert(!panelHtml.includes('onlineBattlePublishMap') && !panelHtml.includes('>Карта</button>'), 'этап юнитов: нет переключателя вкладок и публикации карты');
    assert.equal(await page.evaluate(() => document.getElementById('btnMapModeMove').style.display), 'none',
      'этап юнитов: «🚶 Переместить» скрыта');

    // ── Шаг 3: оба отправили составы → этап карты ──
    await page.evaluate(async () => {
      await onlineStandaloneSubmitDraft();
      // гость отправил состав (симуляция второго клиента) — состав валиден для p2
      window.__DOC.players.p2.battleDraft = JSON.stringify({version: 1, units: [window.__unit('Пехота-2', 'A.I.R.F.')], revision: 1});
      window.__DOC.players.p2.draftReady = true;
      window.__DOC.draftStage = 'map';
      window.__notify();
    });
    await page.waitForFunction(() => window.__DOC.draftStage === 'map', null, {timeout: 10000});
    await page.waitForFunction(() => document.getElementById('mapTab').style.display === 'block', null, {timeout: 10000});
    assert.equal(await page.evaluate(() => document.getElementById('onlineStandalonePanel').parentNode.id), 'playerTacticalActions',
      'этап карты: панель в боковой панели поля боя');
    panelHtml = await page.evaluate(() => document.getElementById('onlineStandalonePanel').innerHTML);
    assert(panelHtml.includes('Шаг 3 из 5'), 'этап карты: «Шаг 3 из 5 · Карта боя»');
    assert(panelHtml.includes('standaloneWizardMapSlot'), 'этап карты: слот библиотеки карт у хоста');
    assert(panelHtml.includes('Править рельеф'), 'этап карты: кнопка правки рельефа');
    assert(panelHtml.includes('onlineStandaloneBackToUnits'), 'этап карты: возврат «← Юниты»');
    assert(panelHtml.includes('onlineStandaloneSetMapReady'), 'этап карты: кнопка подтверждения карты');
    await page.waitForFunction(() => {
      const slot = document.getElementById('standaloneWizardMapSlot'), repo = document.getElementById('repoMapLoadPanel');
      return !!(slot && repo && slot.contains(repo));
    }, null, {timeout: 10000});
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#battleApp > .tab')).display), 'none',
      'этап карты: панель вкладок по-прежнему скрыта');

    // ── Шаг 4: хост подтверждает карту → гость готов → расстановка ──
    await page.evaluate(async () => {
      await onlineStandaloneSetMapReady();
      // Гость подтверждает карту (симуляция второго клиента: временно role=p2).
      ONLINE.role = 'p2'; ONLINE.playerId = 'pB';
      const guestOk = await onlineStandaloneSetMapReady();
      ONLINE.role = 'p1'; ONLINE.playerId = 'pA';
      if (!guestOk) throw new Error('гость не смог подтвердить карту');
    });
    await page.waitForFunction(() => window.__DOC.status === 'placing' && typeof window.__DOC.battleId === 'number', null, {timeout: 15000});
    await page.waitForFunction(() => appData.currentBattleId != null, null, {timeout: 15000});
    await page.waitForFunction(() => document.getElementById('mapTab').style.display === 'block', null, {timeout: 10000});
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#battleApp > .tab')).display), 'none',
      'расстановка: панель вкладок скрыта (игровые кнопки только в бою)');
    assert.equal(await page.evaluate(() => document.getElementById('btnMapModeMove').style.display), 'none',
      'расстановка: «🚶 Переместить» скрыта до начала боя');
    panelHtml = await page.evaluate(() => document.getElementById('onlineStandalonePanel').innerHTML);
    assert(panelHtml.includes('Шаг 4 из 5'), 'расстановка: «Шаг 4 из 5 · Расстановка»');
    const placementVisible = await page.evaluate(() => {
      const el = document.getElementById('battlePlacementPanel');
      return !!el && el.style.display !== 'none' && getComputedStyle(el).display !== 'none';
    });
    assert(placementVisible, 'расстановка: панель расстановки видна');
    assert.equal(await page.evaluate(() => document.body.classList.contains('standalone-setup')), true,
      'расстановка: setup-режим интерфейса (без игровых кнопок)');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join(' | '));
    console.log('v13.278 online flow: PASS 24/24 · 0 ошибок');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error('v13.278 online flow FAIL:', e.message); process.exit(1); });
