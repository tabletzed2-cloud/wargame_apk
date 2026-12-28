'use strict';
// v13.282: двухклиентный отдельный онлайн-бой. Реальные inline-обработчики
// кнопок бутылок/фосфора, выбор соседней цели, урон, ОД/запасы и одиночный
// отложенный урон от фосфора после передачи хода.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');

const FAKE_DB = `(() => {
  const KEY = '__fake_match__';
  const listeners = [];
  function read() { try { return JSON.parse(localStorage.getItem(KEY)); } catch (e) { return null; } }
  function fire() {
    const d = read();
    listeners.slice().forEach(fn => { try { fn({data: () => d ? JSON.parse(JSON.stringify(d)) : undefined, exists: !!d}); } catch (e) { console.warn('snap cb:', e && e.message); } });
  }
  function write(d) { localStorage.setItem(KEY, JSON.stringify(d)); fire(); if (window.__fakeBc) window.__fakeBc.postMessage(1); }
  function apply(doc, patch) {
    for (const k of Object.keys(patch)) {
      const parts = k.split('.'); let cur = doc;
      for (let i = 0; i < parts.length - 1; i++) { if (!cur[parts[i]] || typeof cur[parts[i]] !== 'object') cur[parts[i]] = {}; cur = cur[parts[i]]; }
      cur[parts[parts.length - 1]] = patch[k];
    }
  }
  try { window.__fakeBc = new BroadcastChannel('fake-match'); window.__fakeBc.onmessage = () => fire(); } catch (e) {}
  function makeRef() {
    return {
      onSnapshot(cb) {
        listeners.push(cb);
        setTimeout(() => { try { const d = read(); cb({data: () => d ? JSON.parse(JSON.stringify(d)) : undefined, exists: !!d}); } catch (e) {} }, 0);
        return () => {};
      },
      update: async patch => { const d = read() || {}; apply(d, patch); write(d); },
      set: async v => { write(JSON.parse(JSON.stringify(v))); }
    };
  }
  const ref = makeRef();
  window.__fakeDb = {
    collection: () => ({doc: () => ref}),
    runTransaction: async fn => {
      const tx = {
        get: async () => { const d = read(); return {exists: !!d, data: () => d ? JSON.parse(JSON.stringify(d)) : undefined}; },
        update: (r, p) => { const d = read() || {}; apply(d, p); write(d); },
        set: (r, v) => { write(JSON.parse(JSON.stringify(v))); }
      };
      return await fn(tx);
    }
  };
  window.__fakeRead = read;
})();`;

const UNIT = name => ({
  name, type: 'infantry_platoon', faction: null, // faction подставит вызывающая сторона
  squads: [], cardSelection: {done: true, cards: []}
});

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
  const base = `http://127.0.0.1:${server.address().port}/`;
  let browser;
  const errors = globalThis.__errors = [], dialogs = globalThis.__dialogs = [];
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const ctx = await browser.newContext({viewport: {width: 420, height: 900}, serviceWorkers: 'block'});
    const hook = (page, tag) => {
      page.on('pageerror', e => errors.push(tag + ': ' + (e.stack || e.message)));
      page.on('dialog', d => { dialogs.push(tag + ': ' + d.message()); d.accept().catch(() => {}); });
    };

    console.log('STAGE: host create');
    // Страница B загружается ПЕРВОЙ (чистый localStorage — как отдельное
    // устройство; иначе гость восстановит сейв хоста с standalone-сессией).
    const pageB = await ctx.newPage(); hook(pageB, 'B');
    await pageB.goto(base, {waitUntil: 'load'});
    await pageB.waitForFunction(() => typeof onlineJoinRoom === 'function');
    await pageB.evaluate(FAKE_DB);

    // ══════ Страница A — хост ══════
    const pageA = await ctx.newPage(); hook(pageA, 'A');
    await pageA.goto(base, {waitUntil: 'load'});
    await pageA.waitForFunction(() => typeof onlineCreateRoom === 'function');
    await pageA.evaluate(FAKE_DB);
    await pageA.evaluate(() => { ONLINE.db = window.__fakeDb; localStorage.setItem('wg_player_id', 'player-host'); openOnlineMenu(); });
    await pageA.click('button:has-text("Создать комнату")');
    await pageA.waitForFunction(() => !!(window.__fakeRead() && window.__fakeRead().players && window.__fakeRead().players.p1), null, {timeout: 10000});
    await pageA.waitForFunction(() => ONLINE.match && ONLINE.match.code, null, {timeout: 10000});
    const code = await pageA.evaluate(() => ONLINE.match.code);
    assert.equal(code.length, 4, 'хост: код комнаты получен');

    console.log('STAGE: host ready');
    // Хост: «Отдельный бой» → фракция → Готов.
    await pageA.selectOption('#onlineGameMode', 'battle');
    await pageA.waitForFunction(() => window.__fakeRead().gameMode === 'battle', null, {timeout: 10000});
    await pageA.selectOption('#onlineFaction', 'BeVe');
    await pageA.waitForFunction(() => window.__fakeRead().players.p1.faction === 'BeVe', null, {timeout: 10000});
    await pageA.click('#onlineBattleReady');
    await pageA.waitForFunction(() => window.__fakeRead().players.p1.ready === true, null, {timeout: 10000});
    assert.equal(await pageA.evaluate(() => document.getElementById('onlineBattleReady').textContent.includes('Снять готовность')), true,
      'A: кнопка после готовности переключилась на «Снять готовность»');

    console.log('STAGE: guest join');
    // ══════ Страница B — гость ══════
    await pageB.evaluate(c => { ONLINE.db = window.__fakeDb; localStorage.setItem('wg_player_id', 'player-guest'); openOnlineMenu(); }, code);
    await pageB.click('button:has-text("Войти по коду")');
    await pageB.evaluate(c => { document.getElementById('onlineJoinCode').value = c; }, code);
    await pageB.click('#onlineJoinBox button:has-text("Подключиться")');
    await pageB.waitForFunction(() => { const d = window.__fakeRead(); return !!(d && d.players && d.players.p2); }, null, {timeout: 10000});
    assert.equal(await pageB.evaluate(() => ONLINE.role), 'p2', 'B: гость получил роль p2');

    console.log('STAGE: guest ready');
    // Гость: фракция → Готов (главный сценарий жалобы: «нажимаю готов — ничего»).
    await pageB.selectOption('#onlineFaction', 'A.I.R.F.');
    await pageB.waitForFunction(() => window.__fakeRead().players.p2.faction === 'A.I.R.F.', null, {timeout: 10000});
    await pageB.click('#onlineBattleReady');
    // Ждём либо переход в selecting, либо зафиксируем таймаут с диагностикой.
    let guestAdvanced = true;
    try {
      await pageB.waitForFunction(() => window.__fakeRead().status === 'selecting', null, {timeout: 8000});
    } catch (e) { guestAdvanced = false; }
    if (!guestAdvanced) {
      const diag = await pageB.evaluate(() => ({
        status: window.__fakeRead() && window.__fakeRead().status,
        p2ready: window.__fakeRead() && window.__fakeRead().players.p2 && window.__fakeRead().players.p2.ready,
        btn: (document.getElementById('onlineBattleReady') || {}).textContent,
        matchStatus: ONLINE.match && ONLINE.match.status,
        session: !!(appData.campaign && appData.campaign.standaloneOnline),
        faction: (ONLINE.match && ONLINE.match.players.p2 && ONLINE.match.players.p2.faction) || null
      }));
      console.error('ДИАГНОСТИКА гостя:', JSON.stringify(diag));
      console.error('ДИАЛОГИ:', dialogs.join(' | ') || '(нет)');
      console.error('ОШИБКИ:', errors.join(' | ') || '(нет)');
    }
    assert(guestAdvanced, 'гость: «Готов» перевёл комнату в selecting (этап юнитов)');
    await pageA.waitForFunction(() => window.__fakeRead().status === 'selecting', null, {timeout: 10000});

    console.log('STAGE: units panels');
    // Оба видят этап юнитов (авто-открытие + степпер).
    for (const [page, tag] of [[pageA, 'A'], [pageB, 'B']]) {
      await page.waitForFunction(() => typeof onlineStandaloneRenderPanel === 'function' && !!document.getElementById('onlineStandalonePanel'), null, {timeout: 10000});
      const html = await page.evaluate(() => document.getElementById('onlineStandalonePanel').innerHTML);
      assert(html.includes('Шаг 2 из 5'), tag + ': панель юнитов «Шаг 2 из 5»');
      assert(html.includes('onlineStandaloneSubmitDraft'), tag + ': кнопка отправки состава на месте');
    }

    console.log('STAGE: submit drafts');
    // Оба собирают состав (данные) и жмут реальную кнопку отправки.
    for (const [page, tag, faction] of [[pageA, 'A', 'BeVe'], [pageB, 'B', 'A.I.R.F.']]) {
      const vis = await page.evaluate(() => {
        const b = document.getElementById('onlineBattleDraft');
        const chain = [];
        let el = b;
        while (el && el !== document.body) { chain.push((el.id || el.tagName) + '[' + (el.style && el.style.display || '-') + '/' + getComputedStyle(el).display + ']'); el = el.parentElement; }
        return {exists: !!b, visible: !!b && b.offsetParent !== null, chain,
          battleApp: document.getElementById('battleApp').style.display,
          battleTab: document.getElementById('battleTab').style.display,
          prep: document.getElementById('standalonePrepPanel').style.display};
      });
      if (!vis.visible) console.error('ДИАГНОСТИКА ' + tag + ' draft-button:', JSON.stringify(vis, null, 1));
      await page.evaluate(f => {
        const unit = {name: 'Взвод-' + f, type: 'infantry_platoon', faction: f,
          squads: [{name: 'Взвод-' + f + '-отр', faction: f, opUnitName: 'Взвод-' + f, fighters: [{name: 'Б1', hp: 3, maxHp: 3}]}],
          cardSelection: {done: true, cards: []}};
        appData._battleBuilder = {player: [unit], enemy: [], serial: 0};
        appData.squads = unit.squads.map(s => Object.assign({}, s));
      }, faction);
      await page.click('#onlineBattleDraft');
    }
    await pageA.waitForFunction(() => window.__fakeRead().draftStage === 'map', null, {timeout: 10000});
    assert.equal(await pageB.evaluate(() => window.__fakeRead().draftStage), 'map', 'оба отправили составы → этап карты');

    console.log('STAGE: map host');
    // Этап карты: хост видит слот библиотеки и жмёт «Готов» (публикует карту).
    await pageA.waitForFunction(() => document.getElementById('mapTab').style.display === 'block', null, {timeout: 10000});
    const htmlA = await pageA.evaluate(() => document.getElementById('onlineStandalonePanel').innerHTML);
    assert(htmlA.includes('standaloneWizardMapSlot'), 'A: слот библиотеки карт на этапе карты');
    await pageA.click('#onlineBattleMapReady');
    await pageA.waitForFunction(() => { const d = window.__fakeRead(); return d && d.battleSetup && d.battleSetup.terrainJson && d.players.p1.mapReady === true; }, null, {timeout: 10000});

    console.log('STAGE: map guest');
    // Гость: кнопка готовности к расстановке должна стать доступной и сработать.
    await pageB.waitForFunction(() => document.getElementById('mapTab').style.display === 'block', null, {timeout: 10000});
    assert.equal(await pageB.evaluate(() => !!document.getElementById('onlineBattleMapReady')), true, 'B: кнопка «Готов — к расстановке» на этапе карты');
    // Ждём снимок гостя с картой хоста — кнопка разблокируется после него.
    await pageB.waitForFunction(() => {
      const b = document.getElementById('onlineBattleMapReady');
      return !!(ONLINE.match && ONLINE.match.battleSetup && ONLINE.match.battleSetup.terrainJson && b && !b.disabled);
    }, null, {timeout: 10000});
    assert.equal(await pageB.evaluate(() => document.getElementById('onlineBattleMapReady').disabled), false,
      'B: кнопка готовности гостя НЕ заблокирована (карта от хоста получена)');
    await pageB.click('#onlineBattleMapReady');
    await pageB.waitForFunction(() => window.__fakeRead().status === 'placing', null, {timeout: 10000});

    console.log('STAGE: placing');
    // Оба открывают расстановку.
    for (const [page, tag] of [[pageA, 'A'], [pageB, 'B']]) {
      await page.waitForFunction(() => appData.currentBattleId != null, null, {timeout: 15000});
      const placement = await page.evaluate(() => {
        const el = document.getElementById('battlePlacementPanel');
        return !!el && el.style.display !== 'none';
      });
      assert(placement, tag + ': панель расстановки видна');
      const html = await page.evaluate(() => document.getElementById('onlineStandalonePanel').innerHTML);
      assert(html.includes('Шаг 4 из 5'), tag + ': степпер расстановки «Шаг 4 из 5»');
    }

    // ══════ Расстановка: оба ставят отряд и жмут «✅ Размещение завершено» ══════
    console.log('STAGE: placement finish');

    const placeOne = (page, side) => page.evaluate(s => {
      const battle = getCurrentBattleRecord();
      const p = battle && battle.placement;
      if (!p) return {err: 'no battle/placement'};
      const grid = appData.map && appData.map.grid;
      if (!grid) return {err: 'no grid'};
      const pos = placementPositions(grid, 'squadIds');
      const alive = (appData.squads || []).map((x, i) => ({x, i}))
        .filter(o => o.x && !o.x.hidden && !o.x.isDestroyed && !o.x.isRetreated &&
          (o.x.fighters || []).some(f => f && Number(f.hp) > 0));
      if (!alive.length) return {err: 'no alive squads'};
      const already = alive.find(o => pos[o.i]);
      if (already) return {ok: true, already: pos[already.i]};
      const size = placementMapSize(battle);
      const keys = s === 'attacker'
        ? placementZoneKeys(p.entryDir, size)
        : tacticalDefenderZoneKeys(size);
      const used = new Set(Object.keys(grid).filter(k => grid[k] && Array.isArray(grid[k].squadIds) && grid[k].squadIds.length));
      const key = keys.find(k => grid[k] && !used.has(k));
      if (!key) return {err: 'free key not found', total: keys.length};
      if (!Array.isArray(grid[key].squadIds)) grid[key].squadIds = [];
      grid[key].squadIds.push(alive[0].i);
      try { redrawMap(); } catch (e) {}
      return {ok: true, key, idx: alive[0].i};
    }, side);

    const attackerRole = await pageA.evaluate(() => ONLINE.match.battleSetup && ONLINE.match.battleSetup.attackerRole);
    const sideA = attackerRole === 'p1' ? 'attacker' : 'defender';
    const sideB = attackerRole === 'p2' ? 'attacker' : 'defender';
    const placedA = await placeOne(pageA, sideA);
    assert(placedA.ok, 'A разместил отряд в своей зоне: ' + JSON.stringify(placedA));
    const placedB = await placeOne(pageB, sideB);
    assert(placedB.ok, 'B разместил отряд в своей зоне: ' + JSON.stringify(placedB));

    // Хост (п1) завершает первым — реальный обработчик кнопки.
    await pageA.evaluate(() => placementFinish());
    await pageA.waitForFunction(() => {
      const b = getCurrentBattleRecord();
      return !!(b && b.placement && b.placement.playerReady);
    }, null, {timeout: 8000});

    // Гость (п2) завершает — его фаза должна стать done после прихода флага хоста.
    await pageB.evaluate(() => placementFinish());

    for (const [page, tag] of [[pageA, 'A'], [pageB, 'B']]) {
      let done = true;
      try {
        await page.waitForFunction(() => {
          const b = getCurrentBattleRecord();
          return !!(b && b.placement && b.placement.phase === 'done');
        }, null, {timeout: 12000});
      } catch (e) { done = false; }
      if (!done) {
        const diag = await page.evaluate(() => {
          const b = getCurrentBattleRecord();
          const p = b && b.placement;
          const entry = ONLINE.match && ONLINE.match.state && ONLINE.match.state[ONLINE.role === 'p1' ? 'p2' : 'p1'];
          return {
            phase: p && p.phase, playerReady: p && p.playerReady, enemyReady: p && p.enemyReady,
            announced: p && p.announced, battleId: b && b.id, roomBattleId: ONLINE.match && ONLINE.match.battleId,
            lastOppJson: !!(appData.onlineStandalone && appData.onlineStandalone.lastOppJson),
            oppEntry: !!(entry && entry.battles && entry.battles['0,0']),
            oppEntryId: entry && entry.battles && entry.battles['0,0'] && entry.battles['0,0'].id,
            oppPlaced: entry && entry.battles && entry.battles['0,0'] && entry.battles['0,0'].placed
          };
        });
        console.error('ДИАГНОСТИКА расстановки ' + tag + ':', JSON.stringify(diag));
        console.error('ДИАЛОГИ:', dialogs.join(' | ') || '(нет)');
      }
      assert(done, tag + ': фаза расстановки стала «done» после завершения обоих');
    }

    // Комната переведена в 'playing' (задуманный переход) и UI перешёл в боевой режим.
    for (const [page, tag] of [[pageA, 'A'], [pageB, 'B']]) {
      await page.waitForFunction(() => ONLINE.match && ONLINE.match.status === 'playing', null, {timeout: 10000});
      await page.waitForFunction(() => document.body.classList.contains('standalone-live'), null, {timeout: 10000});
      // ⚡ v13.296 (п.6): standalone-панель шага убрана из идущего боя.
      const stepState = await page.evaluate(() => {
        const el = document.getElementById('onlineStandalonePanel');
        return el ? {display: el.style.display || '', visible: el.offsetParent !== null} : null;
      });
      assert(stepState && stepState.display === 'none' && !stepState.visible, tag + ': standalone-панель скрыта в идущем бою (шаг 5 убран)');
    }

    // ══════ Ход: атакующий завершает фазу → ход переходит к обороняющемуся ══════
    console.log('STAGE: attacker ends phase');
    const attackerPage = sideA === 'attacker' ? pageA : pageB;
    const defenderPage = sideA === 'attacker' ? pageB : pageA;
    await attackerPage.waitForFunction(() => {
      const b = getCurrentBattleRecord();
      return !!(b && b.placement && b.placement.phase === 'done' && getTacticalActiveSide(b) === 'player');
    }, null, {timeout: 8000});
    const attBtns = await attackerPage.evaluate(() => [...document.querySelectorAll('button[onclick^="nextTurn"]')]
      .filter(b => b.offsetParent !== null)
      .map(b => ({disabled: b.disabled, text: b.textContent.slice(0, 60)})));
    assert(attBtns.some(b => !b.disabled && b.text.includes('Завершить фазу')),
      'A-атакующий: видимая активная кнопка «Завершить фазу»: ' + JSON.stringify(attBtns));
    await attackerPage.locator('button[onclick^="nextTurn"]:visible').first().click();
    await attackerPage.waitForFunction(() => getTacticalActiveSide(getCurrentBattleRecord()) === 'enemy', null, {timeout: 8000});
    const attAfter = await attackerPage.evaluate(() => [...document.querySelectorAll('button[onclick^="nextTurn"]')]
      .filter(b => b.offsetParent !== null).map(b => ({disabled: b.disabled, text: b.textContent.slice(0, 60)})));
    assert(attAfter.every(b => b.disabled), 'атакующий: после передачи хода его кнопка заблокирована: ' + JSON.stringify(attAfter));

    // Обороняющийся получает ход.
    let defenderGotTurn = true;
    try {
      await defenderPage.waitForFunction(() => {
        const b = getCurrentBattleRecord();
        return !!(b && getTacticalActiveSide(b) === 'player');
      }, null, {timeout: 12000});
    } catch (e) { defenderGotTurn = false; }
    if (!defenderGotTurn) {
      const diag = await defenderPage.evaluate(() => {
        const b = getCurrentBattleRecord();
        const entry = ONLINE.match && ONLINE.match.state && ONLINE.match.state[ONLINE.role === 'p1' ? 'p2' : 'p1'];
        const e = entry && entry.battles && entry.battles['0,0'];
        return {
          activeSide: b && b.activeSide, phaseRevision: b && b.phaseRevision, lastAccepted: b && b.lastAcceptedOppPhase,
          localTurn: b && b.currentTurn, localPhases: b && b.tacticalPhasesCompleted,
          entryTurn: e && e.turn, entryRev: e && e.phaseRevision, entryActive: e && e.activeSide,
          entryPhases: e && e.tacticalPhasesCompleted, status: ONLINE.match && ONLINE.match.status
        };
      });
      console.error('ДИАГНОСТИКА передачи хода (обороняющийся):', JSON.stringify(diag));
      console.error('ДИАЛОГИ:', dialogs.join(' | ') || '(нет)');
    }
    assert(defenderGotTurn, 'обороняющийся получил ход после завершения фазы атакующим');
    const defBtns = await defenderPage.evaluate(() => [...document.querySelectorAll('button[onclick^="nextTurn"]')]
      .filter(b => b.offsetParent !== null).map(b => ({disabled: b.disabled, text: b.textContent.slice(0, 60)})));
    assert(defBtns.some(b => !b.disabled && b.text.includes('Завершить фазу')),
      'обороняющийся: активная кнопка «Завершить фазу»: ' + JSON.stringify(defBtns));

    // Обороняющийся завершает свою фазу → ход возвращается атакующему.
    await defenderPage.locator('button[onclick^="nextTurn"]:visible').first().click();
    let attackerBack = true;
    try {
      await attackerPage.waitForFunction(() => getTacticalActiveSide(getCurrentBattleRecord()) === 'player', null, {timeout: 12000});
    } catch (e) { attackerBack = false; }
    assert(attackerBack, 'ход вернулся атакующему после фазы обороняющегося');

    // Реальные кнопки бросков, выбор соседней цели и онлайн-горение.
    const targetName = await attackerPage.evaluate(() => appData.map.enemySquads[0].name);
    // HP должно быть одинаковым и на authoritative-стороне владельца, и на зеркале.
    await defenderPage.evaluate(name => {
      const s = appData.squads.find(x => x && x.name === name);
      if (!s) throw new Error('owner squad not found: ' + name);
      s.fighters.forEach(f => { f.hp = 20; f.maxHp = 20; delete f.phosphorusBurn; });
      const b = getTacticalBattleRecord();
      (b.playerSquads || []).filter(x => x && x.name === name).forEach(x => x.fighters.forEach(f => { f.hp = 20; f.maxHp = 20; }));
      saveData(); onlinePushBattles(true);
    }, targetName);
    await attackerPage.waitForTimeout(400);
    const setupThrow = await attackerPage.evaluate(() => {
      const idx = appData.squads.findIndex(x => x && !x.armor && (x.fighters || []).some(f => f && f.hp > 0));
      const enemyIdx = (appData.map.enemySquads || []).findIndex(x => x && (x.fighters || []).some(f => f && f.hp > 0));
      if (idx < 0 || enemyIdx < 0) return {error:'no combatants'};
      const s = appData.squads[idx], e = appData.map.enemySquads[enemyIdx];
      const grid = appData.map.grid;
      const oldOwn = getBattleSquadHex(grid, idx, false), oldEnemy = getBattleSquadHex(grid, enemyIdx, true);
      if (!oldOwn) return {error:'shooter not placed'};
      const ownKey = oldOwn.key;
      const targetKey = getHexNeighbors(ownKey).find(k => grid[k] && !(grid[k].squadIds || []).length && !(grid[k].enemySquadIds || []).length) || getHexNeighbors(ownKey)[0];
      if (!targetKey || !grid[targetKey]) return {error:'no adjacent target hex',ownKey};
      if (oldOwn && grid[oldOwn.key]) grid[oldOwn.key].squadIds = (grid[oldOwn.key].squadIds || []).filter(i => i !== idx);
      if (oldEnemy && grid[oldEnemy.key]) grid[oldEnemy.key].enemySquadIds = (grid[oldEnemy.key].enemySquadIds || []).filter(i => i !== enemyIdx);
      grid[ownKey].squadIds = Array.from(new Set([...(grid[ownKey].squadIds || []), idx]));
      grid[targetKey].enemySquadIds = Array.from(new Set([...(grid[targetKey].enemySquadIds || []), enemyIdx]));
      s.hexPos = ownKey.split(',').map(Number); e.hexPos = targetKey.split(',').map(Number);
      e.detected = true; e.hidden = false; e.camouflaged = false;
      e.fighters.forEach(f => { f.hp = 20; f.maxHp = 20; delete f.phosphorusBurn; });
      s.effects = Object.assign({}, s.effects || {}, {molotov:true});
      s.molotovBottles = 3; s.phosphorusGrenades = 4; s.grenades = 5; s.dismounted = true;
      currentSquadIndex = idx; currentSquad = s; appData.map.selectedMoveSquadIdx = idx;
      if (typeof ensureAP === 'function') ensureAP(idx);
      if (typeof actionPoints !== 'undefined' && actionPoints[idx]) actionPoints[idx].ap = 99;
      // Фикстура цели не зависит от тумана; все остальные проверки цели остаются.
      window.tacticalEnemyHexVisibleNow = () => true;
      window.rollD10 = () => 10; window.rollD6 = () => 6;
      renderActiveCardButtons(); renderMapActionPanel();
      return {idx,enemyIdx,ownKey,targetKey,squad:s.name,enemy:e.name,ap:actionPoints[idx].ap,bottles:s.molotovBottles,phos:s.phosphorusGrenades,enemyHp:e.fighters[0].hp};
    });
    assert(!setupThrow.error, 'DIAG setup: ' + JSON.stringify(setupThrow));
    const rejectMapThrow = async kind => {
      const result = await attackerPage.evaluate(kind => {
        const idx = appData.squads.findIndex(x => x && !x.armor && (x.fighters || []).some(f => f && f.hp > 0));
        const enemyIdx = (appData.map.enemySquads || []).findIndex(x => x && (x.fighters || []).some(f => f && f.hp > 0));
        if (idx < 0 || enemyIdx < 0) return {error:'no combatants'};
        const s = appData.squads[idx], e = appData.map.enemySquads[enemyIdx];
        const original = {name:e.name, armor:e.armor, isVehicle:e.isVehicle, dotDoorDestroyed:e.dotDoorDestroyed};
        if (kind === 'vehicle') { e.armor = {side:10}; e.isVehicle = true; }
        if (kind === 'closedDot') { e.name = String(e.name || 'Цель') + ' ДОТ'; e.dotDoorDestroyed = false; }
        currentSquadIndex = idx; currentSquad = s; appData.map.selectedMoveSquadIdx = idx;
        appData.map.attackTargetEnemyIdx = null;
        let modalHasTarget = null;
        try {
          openTargetModal('grenades');
          modalHasTarget = [...document.querySelectorAll('#modalTargetSelect option')].some(o => o.value === String(enemyIdx));
          closeTargetModal(); pendingAttack = null;
          appData.map.pendingMapAttack = {type:'grenades', extra:null, squadIdx:idx};
          const before = {ap:actionPoints[idx].ap, grenades:s.grenades, hp:e.fighters[0].hp};
          mapPickTarget(enemyIdx);
          const after = {ap:actionPoints[idx].ap, grenades:s.grenades, hp:e.fighters[0].hp};
          Object.assign(e, original);
          appData.map.pendingMapAttack = null;
          appData.map.attackTargetEnemyIdx = null;
          tacticalAttackState.distance = 1;
          return {before, after, modalHasTarget, log:document.getElementById('log').textContent.slice(-500),
            mapInfo:document.getElementById('mapInfo') ? document.getElementById('mapInfo').textContent : ''};
        } catch (error) {
          Object.assign(e, original);
          closeTargetModal(); pendingAttack = null; appData.map.pendingMapAttack = null;
          return {error:String(error && error.stack || error)};
        }
      }, kind);
      assert(!result.error, 'map ' + kind + ': ' + JSON.stringify(result));
      assert.deepEqual(result.after, result.before, 'map ' + kind + ': отказ не должен менять ОД, гранаты или HP');
      assert.equal(result.modalHasTarget, false, 'modal ' + kind + ': недопустимая цель осталась в списке');
      assert((result.log + ' ' + result.mapInfo).includes('недопустима'), 'map ' + kind + ': отсутствует причина отказа: ' + JSON.stringify(result));
    };
    await rejectMapThrow('vehicle');
    await rejectMapThrow('closedDot');
    const clickThrow = async (id, attackType, targetIndex = '0') => {
      const before = await attackerPage.evaluate(targetIndex => ({
        ap:actionPoints[currentSquadIndex].ap,
        grenades:currentSquad.grenades,
        bottles:currentSquad.molotovBottles,
        phos:currentSquad.phosphorusGrenades,
        hp:appData.map.enemySquads[Number(targetIndex)].fighters[0].hp
      }), targetIndex);
      await attackerPage.evaluate(() => { try { openTab(null, 'battleTab'); } catch (e) {} });
      // Кнопка находится в панели отряда, которая в этом fixture скрыта;
      // dispatchEvent запускает её настоящий inline-обработчик, а не функцию броска напрямую.
      await attackerPage.locator('#' + id).dispatchEvent('click');
      await attackerPage.waitForFunction(t => document.getElementById('targetModal').classList.contains('active') && pendingAttack === t, attackType, {timeout:5000});
      const options = await attackerPage.locator('#modalTargetSelect option').allTextContents();
      assert(options.some(x => x.includes('1 гекс')), id + ': соседняя цель не попала в модалку: ' + JSON.stringify(options));
      await attackerPage.selectOption('#modalTargetSelect', targetIndex);
      assert.equal(await attackerPage.locator('#modalDistance').inputValue(), '1', id + ': соседняя цель не получила дистанцию 1');
      await attackerPage.locator('#targetModalExecuteBtn').dispatchEvent('click');
      try {
        await attackerPage.waitForFunction(() => !document.getElementById('targetModal').classList.contains('active'), null, {timeout:5000});
      } catch (error) {
        console.error('THROW DIAG:', id, JSON.stringify(await attackerPage.evaluate(targetIndex => ({
          pendingAttack,
          modal:document.getElementById('targetModal').className,
          targetIndex:appData.map.attackTargetEnemyIdx,
          distance:document.getElementById('modalDistance').value,
          options:[...document.querySelectorAll('#modalTargetSelect option')].map(o => o.textContent),
          squad:currentSquad && {name:currentSquad.name, grenades:currentSquad.grenades, bottles:currentSquad.molotovBottles, phos:currentSquad.phosphorusGrenades, fighters:currentSquad.fighters},
          target:appData.map.enemySquads[Number(targetIndex)] && {name:appData.map.enemySquads[Number(targetIndex)].name, armor:appData.map.enemySquads[Number(targetIndex)].armor, detected:appData.map.enemySquads[Number(targetIndex)].detected, fighters:appData.map.enemySquads[Number(targetIndex)].fighters},
          log:document.getElementById('log').textContent.slice(-1200)
        }), targetIndex)));
        throw error;
      }
      const after = await attackerPage.evaluate(targetIndex => ({
        ap:actionPoints[currentSquadIndex].ap,
        grenades:currentSquad.grenades,
        bottles:currentSquad.molotovBottles,
        phos:currentSquad.phosphorusGrenades,
        hp:appData.map.enemySquads[Number(targetIndex)].fighters[0].hp,
        burnOut:(getTacticalBattleRecord().onlinePhosphorusBurnOut || []).length
      }), targetIndex);
      assert(after.ap < before.ap, id + ': ОД не списаны');
      if (id === 'throwGrenades') {
        assert(after.grenades < before.grenades, 'обычные гранаты не списаны');
        assert.equal(after.bottles, before.bottles, 'обычные гранаты затронули отдельные бутылки');
        assert.equal(after.phos, before.phos, 'обычные гранаты затронули фосфор');
        assert(after.hp < before.hp, 'урон обычных гранат не применён к цели');
        assert.equal(after.burnOut, 0, 'обычные гранаты не должны создавать фосфорное горение');
      } else if (id === 'throwMolotovBottles') {
        assert(after.bottles < before.bottles, 'бутылки не списаны');
        assert.equal(after.grenades, before.grenades, 'бросок бутылок затронул обычные гранаты');
        assert.equal(after.phos, before.phos, 'фосфор затронут броском бутылок');
        assert(after.hp < before.hp, 'урон бутылок не применён к цели');
        assert.equal(after.burnOut, 0, 'бутылки не должны создавать фосфорное горение');
      } else {
        assert(after.phos < before.phos, 'фосфор не списан');
        assert.equal(after.grenades, before.grenades, 'фосфор затронул обычные гранаты');
        assert.equal(after.bottles, before.bottles, 'бутылки затронуты броском фосфора');
        assert(after.hp < before.hp, 'урон фосфора не применён к цели');
        assert.equal(after.burnOut, 1, 'один залп должен отправить ровно одно событие горения');
      }
      return {before,after};
    };
    const rejectThrow = async (id, attackType, distance) => {
      const before = await attackerPage.evaluate(() => ({
        ap:actionPoints[currentSquadIndex].ap,
        grenades:currentSquad.grenades,
        bottles:currentSquad.molotovBottles,
        phos:currentSquad.phosphorusGrenades,
        hp:appData.map.enemySquads[0].fighters[0].hp
      }));
      await attackerPage.evaluate(() => { try { openTab(null, 'battleTab'); } catch (e) {} });
      await attackerPage.locator('#' + id).dispatchEvent('click');
      try {
        await attackerPage.waitForFunction(t => document.getElementById('targetModal').classList.contains('active') && pendingAttack === t, attackType, {timeout:5000});
      } catch (e) {
        console.error('REJECT DIAG:', id, attackType, JSON.stringify(await attackerPage.evaluate(() => ({
          squad: currentSquad && currentSquad.name,
          armor: currentSquad && currentSquad.armor,
          bottles: currentSquad && currentSquad.molotovBottles,
          phos: currentSquad && currentSquad.phosphorusGrenades,
          pendingAttack,
          modal: document.getElementById('targetModal') && document.getElementById('targetModal').className,
          buttons: [...document.querySelectorAll('#shootingPanel button')].map(b => ({id:b.id, text:b.textContent.trim(), onclick:b.getAttribute('onclick')})).filter(b => /Molotov|Phosphorus|molotov|phosphorus/i.test(b.id + ' ' + b.onclick))
        }))));
        throw e;
      }
      if (distance === null) {
        await attackerPage.selectOption('#modalTargetSelect', '-1');
      } else {
        await attackerPage.selectOption('#modalTargetSelect', '0');
        await attackerPage.evaluate(value => { document.getElementById('modalDistance').value = String(value); }, distance);
      }
      await attackerPage.locator('#targetModalExecuteBtn').dispatchEvent('click');
      await attackerPage.waitForTimeout(150);
      const after = await attackerPage.evaluate(() => ({
        ap:actionPoints[currentSquadIndex].ap,
        grenades:currentSquad.grenades,
        bottles:currentSquad.molotovBottles,
        phos:currentSquad.phosphorusGrenades,
        hp:appData.map.enemySquads[0].fighters[0].hp
      }));
      assert.deepEqual(after, before, id + ': отказ не должен тратить ОД, боезапас или урон');
      if (distance !== null) {
        const logText = await attackerPage.locator('#log').textContent();
        assert(logText.includes('не далее 1 гекса'), id + ': дистанция больше 1 гекса не отклонена правилом дальности');
      }
      // Для отказа без цели модалка остаётся открытой, чтобы цель можно было
      // выбрать повторно. Сбрасываем fixture перед следующим броском.
      await attackerPage.evaluate(() => {
        closeTargetModal(); pendingAttack = null;
        appData.map.attackTargetEnemyIdx = null;
        tacticalAttackState.distance = 1;
      });
    };
    await rejectThrow('throwGrenades', 'grenades', null);
    await rejectThrow('throwGrenades', 'grenades', 2);
    await rejectThrow('throwMolotovBottles', 'molotovBottles', null);
    await rejectThrow('throwMolotovBottles', 'molotovBottles', 2);
    await rejectThrow('throwPhosphorusGrenades', 'phosphorusGrenades', null);
    await rejectThrow('throwPhosphorusGrenades', 'phosphorusGrenades', 2);
    const grenadeResult = await clickThrow('throwGrenades', 'grenades');
    assert.equal(grenadeResult.after.burnOut, 0);
    const molotovResult = await clickThrow('throwMolotovBottles', 'molotovBottles');
    const phosphorusResult = await clickThrow('throwPhosphorusGrenades', 'phosphorusGrenades');
    assert.equal(molotovResult.after.burnOut, 0);
    assert.equal(phosphorusResult.after.burnOut, 1);

    // Владелец цели получает событие горения. Передача фазы должна дать ровно
    // один дополнительный урон, а не два (на стрелке и на владельце).
    const defenderTargetName = setupThrow.enemy;
    await defenderPage.waitForFunction(name => {
      const s = appData.squads.find(x => x && x.name === name);
      return !!(s && s.fighters && s.fighters[0] && s.fighters[0].phosphorusBurn && s.fighters[0].hp < 20);
    }, defenderTargetName, {timeout:10000});
    const defenderBeforePhase = await defenderPage.evaluate(name => {
      const s = appData.squads.find(x => x && x.name === name);
      return {hp:s.fighters[0].hp,burn:s.fighters[0].phosphorusBurn || null,turn:currentTurn,active:getTacticalActiveSide()};
    }, defenderTargetName);
    assert.equal(defenderBeforePhase.hp, phosphorusResult.after.hp, 'владелец и стрелок разошлись по урону бросков');
    assert(defenderBeforePhase.hp < 20, 'владелец цели не получил урон бросков');
    assert(defenderBeforePhase.burn, 'владелец цели не получил отложенное горение');
    await attackerPage.locator('button[onclick^="nextTurn"]:visible').first().click();
    await defenderPage.waitForFunction(name => {
      const s = appData.squads.find(x => x && x.name === name);
      return !!(s && s.fighters[0] && !s.fighters[0].phosphorusBurn && s.fighters[0].hp < 20);
    }, defenderTargetName, {timeout:12000});
    const defenderAfterBurn = await defenderPage.evaluate(name => {
      const s = appData.squads.find(x => x && x.name === name);
      return {hp:s.fighters[0].hp,burn:s.fighters[0].phosphorusBurn || null,turn:currentTurn,active:getTacticalActiveSide()};
    }, defenderTargetName);
    assert.equal(defenderAfterBurn.hp, defenderBeforePhase.hp - 1, 'фосфорное горение применилось не ровно один раз');
    await attackerPage.waitForFunction(expected => {
      const e = appData.map.enemySquads[0];
      return !!(e && e.fighters[0] && e.fighters[0].hp === expected && !e.fighters[0].phosphorusBurn);
    }, defenderAfterBurn.hp, {timeout:10000});
    const attackerMirror = await attackerPage.evaluate(() => {
      const f = appData.map.enemySquads[0].fighters[0];
      return {hp:f.hp,burn:f.phosphorusBurn || null};
    });
    assert.equal(attackerMirror.hp, defenderAfterBurn.hp, 'зеркало стрелка и владелец цели разошлись по hp');
    assert.equal(attackerMirror.burn, null, 'стрелок применил отложенный урон повторно');

    // Повторные heartbeat-снапшоты не должны повторно применить событие или урон.
    await attackerPage.evaluate(() => onlinePushBattles(true));
    await defenderPage.evaluate(() => onlinePushBattles(true));
    await attackerPage.waitForTimeout(500);
    const stable = await Promise.all([
      attackerPage.evaluate(() => appData.map.enemySquads[0].fighters[0].hp),
      defenderPage.evaluate(name => appData.squads.find(s => s && s.name === name).fighters[0].hp, defenderTargetName)
    ]);
    assert.deepEqual(stable, [defenderAfterBurn.hp, defenderAfterBurn.hp], 'повторный снапшот изменил hp после горения');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join(' | '));
    console.log('v13.282 online real throw/burn: PASS');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => {
  console.error('v13.282 online throw FAIL:', e.message);
  console.error(e.stack);
  console.error('ДИАЛОГИ:', (globalThis.__dialogs || []).join(' | ') || '(нет)');
  const errs = globalThis.__errors || [];
  console.error('ОШИБКИ (первые 3, с стеками):');
  errs.slice(0, 3).forEach((e, i) => console.error('--- #' + i + ' ---\n' + e));
  console.error('всего ошибок:', errs.length);
  process.exit(1);
});
