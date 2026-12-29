'use strict';
// ⚡ v13.297 — отдельный онлайн-бой:
//    п.1) хост меняет атакующего/вход (зону размещения) на шаге ЮНИТОВ и на
//         шаге РАССТАНОВКИ (бой пересоздаётся с новым battleId);
//    п.2) гость атакует — хост всё равно выбирает карту: из ЛОББИ (кнопка
//         «🗺️ Выбрать карту боя», публикация terrainJson), на этапе карты
//         библиотека не пропадает даже с классом online-player-mode.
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
  const ok = (cond, name, extra) => { assert(cond, name + (extra ? ' → ' + extra : '')); checks++; console.log('  ✓ ' + name); };
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const ctx = await browser.newContext({viewport: {width: 420, height: 900}, serviceWorkers: 'block'});
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof onlineStandaloneSetReady === 'function');

    await page.evaluate(() => {
      window.__DOC = {
        code: 'T297', status: 'lobby', gameMode: 'battle', scenario: 'valencia',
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
        listener: null, code: 'T297', role: 'p1', playerId: 'pA', match: null,
        pendingStart: null, started: true, lastPushedJson: null, prevTurn: null,
        advancedTurn: null, announcedWait: false, announcedOppDone: false, fogVisible: {}
      };
    });

    // ── Лобби: атакует гость; хост выбирает карту ДО готовности ──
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
    ok(await page.locator('#onlineBattleMapLobby').count() === 1, 'п.2: в лобби у хоста есть кнопка «🗺️ Выбрать карту боя»');
    await page.locator('#onlineBattleMapLobby').click();
    await page.waitForFunction(() => {
      const slot = document.getElementById('standaloneWizardMapSlot');
      const repo = document.getElementById('repoMapLoadPanel');
      return slot && repo && slot.contains(repo);
    }, null, {timeout: 10000});
    const lobbyRepo = await page.evaluate(() => {
      const repo = document.getElementById('repoMapLoadPanel');
      const r = repo.getBoundingClientRect();
      return {visible: repo.offsetParent !== null && getComputedStyle(repo).display !== 'none' && r.width > 0,
        editable: standaloneMapEditable()};
    });
    ok(lobbyRepo.visible && lobbyRepo.editable, 'п.2: библиотека карт видна в подготовке лобби у хоста (атакует гость)', JSON.stringify(lobbyRepo));
    await page.waitForFunction(() => { const s = document.getElementById('repoMapSelect'); return s && s.options.length > 1; }, null, {timeout: 15000});
    const lobbyMapVal = await page.evaluate(() => document.getElementById('repoMapSelect').options[1].value);
    await page.evaluate(v => { document.getElementById('repoMapSelect').value = v; }, lobbyMapVal);
    await page.locator('#repoMapLoadPanel button', {hasText: 'Загрузить'}).first().click();
    await page.waitForFunction(f => appData.map && appData.map.terrainFile === f, lobbyMapVal, {timeout: 10000});
    await page.waitForFunction(() => window.__DOC.battleSetup && window.__DOC.battleSetup.terrainJson, null, {timeout: 15000});
    ok(true, 'п.2: карта, выбранная хостом в лобби при атакующем госте, опубликована в комнату (terrainJson)');

    // ── Комната → оба готовы → шаг юнитов с выборами обстановки ──
    await page.locator('#onlineStandalonePanel button', {hasText: 'Комната'}).first().click();
    await page.evaluate(async () => {
      window.__DOC.players.p2.ready = true;
      window.__notify();
      await onlineStandaloneSetReady(true);
    });
    await page.waitForFunction(() => window.__DOC.status === 'selecting' && window.__DOC.draftStage === 'units', null, {timeout: 10000});
    await page.waitForFunction(() => !!document.getElementById('onlineBattleAttackerUnits'), null, {timeout: 10000});
    ok(true, 'п.1: на шаге юнитов у хоста есть выбор атакующего и входа (зоны размещения)');
    const unitsEntryBefore = await page.evaluate(() => window.__DOC.battleSetup.entryDir);
    await page.selectOption('#onlineBattleEntryUnits', 'E');
    await page.waitForFunction(() => window.__DOC.battleSetup.entryDir === 'E', null, {timeout: 10000});
    ok(unitsEntryBefore === 'W', 'п.1: вход атакующего сменён на шаге юнитов');

    // Составы → этап карты.
    await page.evaluate(async () => {
      appData._battleBuilder = {player: [window.__unit('Пехота-1', 'BeVe')], enemy: [], serial: 0};
      appData.squads = appData._battleBuilder.player[0].squads.map(s => Object.assign({}, s));
      await onlineStandaloneSubmitDraft();
      window.__DOC.players.p2.battleDraft = JSON.stringify({version: 1, units: [window.__unit('Пехота-2', 'A.I.R.F.')], revision: window.__DOC.battleSetup.revision});
      window.__DOC.players.p2.draftReady = true;
      window.__DOC.draftStage = 'map';
      window.__notify();
    });
    await page.waitForFunction(() => window.__DOC.draftStage === 'map', null, {timeout: 10000});
    ok(await page.evaluate(() => window.__DOC.battleSetup.attackerRole === 'p2'), 'п.2: атакующий по-прежнему гость на этапе карты');

    // ── online-player-mode не прячет библиотеку у хоста ──
    await page.evaluate(() => {
      document.getElementById('battleApp').classList.add('online-player-mode');
      onlineStandaloneRenderPanel();
    });
    await page.waitForTimeout(400);
    const healState = await page.evaluate(() => {
      const repo = document.getElementById('repoMapLoadPanel');
      const slot = document.getElementById('standaloneWizardMapSlot');
      const panel = document.getElementById('onlineStandalonePanel');
      return {modeClass: document.getElementById('battleApp').classList.contains('online-player-mode'),
        display: repo ? getComputedStyle(repo).display : null,
        visible: !!(repo && repo.offsetParent !== null),
        repoExists: !!repo, slotExists: !!slot, repoInSlot: !!(slot && repo && slot.contains(repo)),
        repoParent: repo && repo.parentElement ? (repo.parentElement.id || repo.parentElement.className) : null,
        panelParent: panel && panel.parentElement ? (panel.parentElement.id || panel.parentElement.className) : null,
        panelHtmlHasSlot: panel ? panel.innerHTML.includes('standaloneWizardMapSlot') : null,
        mapTabDisplay: document.getElementById('mapTab').style.display,
        battleAppDisplay: document.getElementById('battleApp').style.display,
        draftStage: ONLINE.match && ONLINE.match.draftStage};
    });
    ok(healState.modeClass === false && healState.visible && healState.display !== 'none',
      'п.2: online-player-mode снят на подготовке — библиотека карт не прячется', JSON.stringify(healState));
    const mapVal2 = await page.evaluate(() => {
      const s = document.getElementById('repoMapSelect');
      const opts = [...s.options].map(o => o.value).filter(v => v && v !== (appData.map && appData.map.terrainFile));
      return opts[0] || s.options[1].value;
    });
    await page.evaluate(v => { document.getElementById('repoMapSelect').value = v; }, mapVal2);
    await page.locator('#repoMapLoadPanel button', {hasText: 'Загрузить'}).first().click();
    await page.waitForFunction(f => appData.map && appData.map.terrainFile === f, mapVal2, {timeout: 10000});
    ok(true, 'п.2: на этапе карты хост грузит другую карту кликом при атакующем госте');

    // ── Подтверждение карты → расстановка: смена входа/атакующего ──
    await page.evaluate(async () => {
      await onlineStandaloneSetMapReady();
      ONLINE.role = 'p2'; ONLINE.playerId = 'pB';
      const guestOk = await onlineStandaloneSetMapReady();
      ONLINE.role = 'p1'; ONLINE.playerId = 'pA';
      window.__notify(); // перерисовка панели уже под ролью хоста
      if (!guestOk) throw new Error('гость не подтвердил карту');
    });
    try {
      await page.waitForFunction(() => window.__DOC.status === 'placing' && appData.currentBattleId != null, null, {timeout: 15000});
    } catch (e) {
      const diag = await page.evaluate(() => ({
        docStatus: window.__DOC.status, docBattleId: window.__DOC.battleId,
        currentBattleId: appData.currentBattleId,
        p1: {draftReady: window.__DOC.players.p1.draftReady, mapReady: window.__DOC.players.p1.mapReady},
        p2: {draftReady: window.__DOC.players.p2.draftReady, mapReady: window.__DOC.players.p2.mapReady},
        hasTerrain: !!window.__DOC.battleSetup.terrainJson,
        revision: window.__DOC.battleSetup.revision,
        draftRevs: [window.__DOC.players.p1.battleDraft, window.__DOC.players.p2.battleDraft].map(d => { try { return JSON.parse(d).revision; } catch (err) { return 'ERR:' + err.message; } })
      }));
      console.log('DIAG placing failed:', JSON.stringify(diag), 'errors:', JSON.stringify(errors.slice(0, 5)));
      throw e;
    }
    try {
      await page.waitForFunction(() => !!document.getElementById('onlineBattleAttackerPlacing'), null, {timeout: 10000});
    } catch (e) {
      const diag = await page.evaluate(() => {
        const panel = document.getElementById('onlineStandalonePanel');
        const b = getCurrentBattleRecord();
        return {docStatus: window.__DOC.status, matchStatus: ONLINE.match && ONLINE.match.status, role: ONLINE.role,
          panelDisplay: panel && panel.style.display, panelParent: panel && panel.parentElement && panel.parentElement.id,
          panelHtmlStart: panel ? panel.innerHTML.slice(0, 500) : null,
          placement: b && b.placement ? {phase: b.placement.phase, attackerSide: b.placement.attackerSide, entryDir: b.placement.entryDir} : null};
      });
      console.log('DIAG placing panel failed:', JSON.stringify(diag), 'errors:', JSON.stringify(errors.slice(0, 5)));
      throw e;
    }
    ok(true, 'п.1: на шаге расстановки у хоста есть выбор атакующего и входа (зоны размещения)');
    const battleIdBefore = await page.evaluate(() => window.__DOC.battleId);
    await page.selectOption('#onlineBattleEntryPlacing', 'SE');
    await page.waitForFunction(() => window.__DOC.battleSetup.entryDir === 'SE', null, {timeout: 10000});
    await page.waitForFunction(() => {
      const b = getCurrentBattleRecord();
      return b && b.placement && b.placement.entryDir === 'SE';
    }, null, {timeout: 15000});
    ok(true, 'п.1: смена входа на расстановке пересоздала бой с новой зоной размещения атакующего');
    await page.selectOption('#onlineBattleAttackerPlacing', 'p1');
    await page.waitForFunction(() => window.__DOC.battleSetup.attackerRole === 'p1', null, {timeout: 10000});
    const afterPlacing = await page.evaluate(() => ({
      battleId: window.__DOC.battleId,
      p1PlacementReady: window.__DOC.players.p1.placementReady,
      p2PlacementReady: window.__DOC.players.p2.placementReady,
      local: (() => { const b = getCurrentBattleRecord(); return b && b.placement ? {attackerSide: b.placement.attackerSide, entryDir: b.placement.entryDir} : null; })(),
      mapAttackerSide: appData.map && appData.map.attackerSide
    }));
    ok(afterPlacing.battleId !== battleIdBefore, 'п.1: смена атакующего на расстановке назначила новый battleId (бой пересоздаётся у обоих)');
    ok(afterPlacing.local && afterPlacing.local.attackerSide === 'player' && afterPlacing.mapAttackerSide === 'player',
      'п.1: после смены локальный бой — хост атакующий', JSON.stringify(afterPlacing.local));
    ok(afterPlacing.p1PlacementReady === false && afterPlacing.p2PlacementReady === false,
      'п.1: готовность расстановки сброшена у обеих сторон');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join(' | '));
    console.log(`v13.297 attacker/map: PASS ${checks}/${checks} · 0 ошибок`);
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error('v13.297 attacker/map FAIL:', e.message); process.exit(1); });
