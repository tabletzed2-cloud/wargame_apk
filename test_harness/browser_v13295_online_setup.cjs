'use strict';
// ⚡ v13.295 — отдельный онлайн-бой:
//    п.1) хост меняет атакующего и вход атакующего прямо на этапе карты;
//    п.3) при этом библиотека карт у хоста доступна (реальная загрузка кликом);
//    п.6) вкладка «Отряды» в бою не слетает обратно на поле боя при снимках комнаты.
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
  let checks = 0;
  const ok = (cond, name) => { assert(cond, name); checks++; console.log('  ✓ ' + name); };
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const ctx = await browser.newContext({viewport: {width: 1440, height: 900}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof onlineStandaloneSetReady === 'function');

    await page.evaluate(() => {
      window.__DOC = {
        code: 'T295', status: 'lobby', gameMode: 'battle', scenario: 'valencia',
        currentTurn: 1, turn: 1, time: 0,
        players: {
          p1: {id: 'pA', name: 'Хост', faction: null, ready: false, battleDraft: null, draftReady: false, mapReady: false, drawAccepted: false, placementReady: false},
          p2: {id: 'pB', name: 'Гость', faction: null, ready: false, battleDraft: null, draftReady: false, mapReady: false, drawAccepted: false, placementReady: false}
        },
        battleSetup: {revision: 1, attackerRole: 'p1', entryDir: 'W', startTime: 840, terrainJson: null, terrainRevision: 0},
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
        listener: null, code: 'T295', role: 'p1', playerId: 'pA', match: null,
        pendingStart: null, started: true, lastPushedJson: null, prevTurn: null,
        advancedTurn: null, announcedWait: false, announcedOppDone: false, fogVisible: {}
      };
    });

    // Лобби: фракции, хост выбирает «атакует гость» сменой видимого select.
    await page.evaluate(async () => {
      window.__notify();
      onlineStandaloneShowLobby();
      await onlineSetFaction('BeVe');
      window.__DOC.players.p2.faction = 'A.I.R.F.';
      window.__notify();
    });
    await page.selectOption('#onlineBattleAttacker', 'p2');
    await page.waitForFunction(() => window.__DOC.battleSetup.attackerRole === 'p2', null, {timeout: 10000});
    ok(true, 'лобби: хост выбрал атакующим гостя');

    // Оба готовы → юниты → составы отправлены → этап карты.
    await page.evaluate(async () => {
      window.__DOC.players.p2.ready = true;
      await onlineStandaloneEnsureSession();
      appData._battleBuilder = {player: [window.__unit('Пехота-1', 'BeVe')], enemy: [], serial: 0};
      appData.squads = appData._battleBuilder.player[0].squads.map(s => Object.assign({}, s));
      await onlineStandaloneSetReady(true);
    });
    await page.waitForFunction(() => window.__DOC.status === 'selecting', null, {timeout: 10000});
    await page.evaluate(async () => {
      await onlineStandaloneSubmitDraft();
      window.__DOC.players.p2.battleDraft = JSON.stringify({version: 1, units: [window.__unit('Пехота-2', 'A.I.R.F.')], revision: window.__DOC.battleSetup.revision});
      window.__DOC.players.p2.draftReady = true;
      window.__DOC.draftStage = 'map';
      window.__notify();
    });
    await page.waitForFunction(() => window.__DOC.draftStage === 'map' && document.getElementById('mapTab').style.display === 'block', null, {timeout: 10000});
    const revBefore = await page.evaluate(() => window.__DOC.battleSetup.revision);

    // П.1: на этапе карты у хоста есть выбор атакующего/входа; смена работает.
    ok(await page.locator('#onlineStandalonePanel #onlineBattleAttackerMap').count() === 1,
      'п.1: на этапе карты у хоста есть select «Атакует»');
    ok(await page.locator('#onlineStandalonePanel #onlineBattleEntryMap').count() === 1,
      'п.1: на этапе карты у хоста есть select «Вход атакующего»');
    await page.evaluate(() => { window.__DOC.players.p1.mapReady = true; window.__DOC.players.p2.mapReady = true; window.__notify(); });
    await page.selectOption('#onlineBattleAttackerMap', 'p1');
    await page.waitForFunction(() => window.__DOC.battleSetup.attackerRole === 'p1', null, {timeout: 10000});
    const afterAttacker = await page.evaluate(() => ({
      revision: window.__DOC.battleSetup.revision,
      p1map: window.__DOC.players.p1.mapReady, p2map: window.__DOC.players.p2.mapReady,
      p1draft: window.__DOC.players.p1.draftReady, p2draft: window.__DOC.players.p2.draftReady
    }));
    ok(afterAttacker.revision === revBefore, 'п.1: смена атакующего на этапе карты не ломает ревизию составов');
    ok(afterAttacker.p1map === false && afterAttacker.p2map === false, 'п.1: подтверждение карты сброшено у обеих сторон');
    ok(afterAttacker.p1draft === true && afterAttacker.p2draft === true, 'п.1: отправленные составы сохранились');
    await page.selectOption('#onlineBattleEntryMap', 'E');
    await page.waitForFunction(() => window.__DOC.battleSetup.entryDir === 'E', null, {timeout: 10000});
    ok(true, 'п.1: вход атакующего меняется на этапе карты');

    // П.3: библиотека карт у хоста на месте и загружает карту реальным кликом.
    const repoState = await page.evaluate(() => {
      const slot = document.getElementById('standaloneWizardMapSlot');
      const repo = document.getElementById('repoMapLoadPanel');
      const r = repo ? repo.getBoundingClientRect() : null;
      return {inSlot: !!(slot && repo && slot.contains(repo)),
        visible: !!(r && r.width > 0 && getComputedStyle(repo).display !== 'none'),
        hiddenByEditorClass: repo ? repo.classList.contains('player-editor-only') : null};
    });
    ok(repoState.inSlot && repoState.visible && !repoState.hiddenByEditorClass,
      'п.3: панель библиотеки карт видна в слоте этапа карты', JSON.stringify(repoState));
    const firstVal = await page.evaluate(() => { const s = document.getElementById('repoMapSelect'); return s && s.options.length > 1 ? s.options[1].value : s.value; });
    await page.evaluate(v => { document.getElementById('repoMapSelect').value = v; }, firstVal);
    await page.locator('#repoMapLoadPanel button', {hasText: 'Загрузить'}).first().click();
    await page.waitForFunction(f => appData.map && appData.map.terrainFile === f, firstVal, {timeout: 10000});
    ok(true, 'п.3: клик «Загрузить» загрузил готовую карту у хоста');

    // Дальше: подтверждение карты обоими → расстановка → бой.
    await page.evaluate(async () => {
      await onlineStandaloneSetMapReady();
      ONLINE.role = 'p2'; ONLINE.playerId = 'pB';
      const guestOk = await onlineStandaloneSetMapReady();
      ONLINE.role = 'p1'; ONLINE.playerId = 'pA';
      if (!guestOk) throw new Error('гость не подтвердил карту');
    });
    await page.waitForFunction(() => window.__DOC.status === 'placing' && appData.currentBattleId != null, null, {timeout: 15000});
    await page.evaluate(async () => {
      const b = getTacticalBattleRecord();
      await onlineStandaloneSetPlacementReady(true);
      ONLINE.role = 'p2'; ONLINE.playerId = 'pB';
      await onlineStandaloneSetPlacementReady(true);
      ONLINE.role = 'p1'; ONLINE.playerId = 'pA';
      window.__notify();
      if (b && b.placement) { b.placement.playerReady = true; b.placement.enemyReady = true; b.placement.phase = 'done'; }
      window.__notify();
    });
    await page.waitForTimeout(800);

    // П.6: реальный клик по «Отряды»; снимок комнаты НЕ должен выбросить обратно.
    await page.locator('.tablinks', {hasText: 'Отряды'}).first().click();
    await page.waitForTimeout(400);
    let tabs = await page.evaluate(() => ({battle: document.getElementById('battleTab').style.display, map: document.getElementById('mapTab').style.display}));
    ok(tabs.battle === 'block' && tabs.map === 'none', 'п.6: клик «Отряды» открыл вкладку отрядов', JSON.stringify(tabs));
    await page.evaluate(() => window.__notify());
    await page.waitForTimeout(600);
    await page.evaluate(() => { try { onlineStandaloneRenderPanel(); } catch (e) {} });
    tabs = await page.evaluate(() => ({battle: document.getElementById('battleTab').style.display, map: document.getElementById('mapTab').style.display}));
    ok(tabs.battle === 'block' && tabs.map === 'none', 'п.6: снимок комнаты больше не выбрасывает с «Отрядов» на поле боя', JSON.stringify(tabs));
    await page.locator('.tablinks', {hasText: 'Поле боя'}).first().click();
    await page.waitForTimeout(400);
    await page.evaluate(() => window.__notify());
    await page.waitForTimeout(400);
    tabs = await page.evaluate(() => ({battle: document.getElementById('battleTab').style.display, map: document.getElementById('mapTab').style.display}));
    ok(tabs.map === 'block' && tabs.battle === 'none', 'п.6: возврат на «Поле боя» тоже устойчив к снимкам', JSON.stringify(tabs));

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join(' | '));
    console.log(`v13.295 online setup: PASS ${checks}/${checks} · 0 ошибок`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error('v13.295 online setup FAIL:', e.message); process.exit(1); });
