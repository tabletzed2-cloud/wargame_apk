'use strict';
// ⚡ v13.278b — двухклиентный e2e онлайн-«Отдельного боя» с РЕАЛЬНЫМИ кнопками:
//    страница A (хост) создаёт комнату, выбирает «Отдельный бой», фракцию и
//    жмёт «Готов»; страница B (гость) входит по коду, выбирает фракцию и жмёт
//    «Готов» — оба должны уйти в этап юнитов. Дальше оба отправляют состав,
//    хост подтверждает карту, гость подтверждает карту → расстановка.
//    Фейковый Firestore: localStorage (источник истины) + BroadcastChannel
//    (снимки между страницами) — семантика транзакций как у ONLINE.db.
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
      // ⚡ v13.296 (п.6): standalone-панель шага убрана из идущего боя —
      //    панель обязана быть скрыта (сдача/ничья живут в полосе раунда).
      const stepState = await page.evaluate(() => {
        const el = document.getElementById('onlineStandalonePanel');
        return el ? {display: el.style.display || '', visible: el.offsetParent !== null} : null;
      });
      assert(stepState && stepState.display === 'none' && !stepState.visible, tag + ': standalone-панель скрыта в идущем бою (шаг 5 убран)');
    }
    const hoverInfo = await pageA.evaluate(() => {
      const enemyIdx = (appData.map.enemySquads || []).findIndex(s => s && !s.hidden);
      const pos = enemyIdx >= 0 ? getBattleSquadHex(appData.map.grid, enemyIdx, true) : null;
      const center = pos && appData.map.centers.find(c => c.key === pos.key);
      const canvas = document.getElementById('gameMap');
      if (!center || !canvas || typeof canvas.onmousemove !== 'function') return JSON.stringify({enemyIdx, pos, center:!!center, canvas:!!canvas, move:typeof canvas?.onmousemove});
      const rect = canvas.getBoundingClientRect(), dpr = canvasBackingScale(canvas);
      canvas.onmousemove({clientX:rect.left + center.x * rect.width / (canvas.width / dpr),
        clientY:rect.top + center.y * rect.height / (canvas.height / dpr)});
      return canvas.title;
    });
    assert.match(hoverInfo, /Пехотное|отряд|взвод|бойцов/i, 'hovering an enemy reports the unit identity: ' + hoverInfo);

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
    await defenderPage.waitForFunction(() => document.getElementById('tacticalTurnStatus')?.textContent.includes('ВАШ ХОД'), null, {timeout: 5000});
    await attackerPage.waitForFunction(() => document.getElementById('tacticalTurnStatus')?.textContent.includes('ХОД ПРОТИВНИКА'), null, {timeout: 5000});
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

    // Visual attack events travel through the same live battle snapshot and
    // must animate on the peer, not only on the firing device.
    const fxId = await attackerPage.evaluate(() => {
      const id = 'online-fx-' + Date.now();
      spawnTacticalCombatFx('0,0', '1,0', {kind:'smallArms', side:'player', label:'тест', born:Date.now()});
      const battle = getCurrentBattleRecord();
      const event = battle.onlineCombatFxOut[battle.onlineCombatFxOut.length - 1];
      onlineScheduleBattlePush(0);
      return event && event.id;
    });
    assert.ok(fxId, 'attacker queued a visual event');
    await defenderPage.waitForFunction(id => {
      const events = appData.map && appData.map.tacticalCombatFx || [];
      return events.some(event => event.id === id && event.side === 'enemy');
    }, fxId, {timeout: 5000});
    const peerFx = await defenderPage.evaluate(id => (appData.map.tacticalCombatFx || []).find(event => event.id === id), fxId);
    assert.ok(peerFx, 'opponent received and rendered the remote shot FX');
    assert.ok(peerFx.born <= Date.now() && Date.now() - peerFx.born < 2800, 'peer FX age is rebased to local clock');
    const ridgeSight = await attackerPage.evaluate(() => {
      if (typeof tacticalHasLineOfSight !== 'function') return null;
      for (let col=2; col<=8; col++) appData.map.grid[`${col},5`] = {type:'grass',level:0,markers:[]};
      appData.map.grid['2,5'].level=2;
      // The observer crosses the ridge after >3 hexes: the far-side target is hidden.
      appData.map.grid['3,5'].level=2; appData.map.grid['4,5'].level=2; appData.map.grid['5,5'].level=2;
      appData.map.grid['6,5'].level=1;
      const far = tacticalHasLineOfSight({col:2,row:5},{col:8,row:5});
      // Same height change close to the observer leaves the shallow near-slope view open.
      appData.map.grid['3,5'].level=1; appData.map.grid['4,5'].level=0;
      const near = tacticalHasLineOfSight({col:2,row:5},{col:5,row:5});
      return {far,near};
    });
    assert.deepEqual(ridgeSight, {far:false,near:true}, 'distant summit slope blocks sight behind the ridge');

    // ══════ Перезагрузка хоста посреди сессии (реальный путь юзера) ══════
    //    Раньше: сейв с standalone-сессией + hardMode.enabled=true → крах
    //    buildOperationalUnits при загрузке → аборт скрипта → волна TDZ.
    console.log('STAGE: host reload mid-session');
    const errBefore = errors.length;
    await pageA.reload({waitUntil: 'load'});
    await pageA.waitForFunction(() => typeof onlineStandaloneResume === 'function');
    await pageA.evaluate(FAKE_DB);
    await pageA.evaluate(() => { ONLINE.db = window.__fakeDb; });
    await pageA.evaluate(() => onlineStandaloneResume());
    await pageA.waitForFunction(() => ONLINE.match && ONLINE.match.status === 'playing', null, {timeout: 15000});
    assert.equal(await pageA.evaluate(() => document.getElementById('battleApp').style.display !== 'none'), true,
      'A: после перезагрузки сессия восстановлена (бой открыт)');
    assert.equal(errors.length, errBefore, 'перезагрузка посреди сессии: 0 новых pageerrors (было ' + errBefore + ', стало ' + errors.length + ')');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join(' | '));
    const badDialogs = dialogs.filter(d => /ошиб|не удалось|нельзя|✕|❌/i.test(d));
    assert.deepEqual(badDialogs, [], 'ошибочные диалоги: ' + badDialogs.join(' | '));
    console.log('v13.278b two-client online: PASS · 0 ошибок · диалоги: ' + (dialogs.length ? dialogs.join(' || ') : '(нет)'));
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => {
  console.error('v13.278b two-client FAIL:', e.message);
  console.error(e.stack);
  console.error('ДИАЛОГИ:', (globalThis.__dialogs || []).join(' | ') || '(нет)');
  const errs = globalThis.__errors || [];
  console.error('ОШИБКИ (первые 3, с стеками):');
  errs.slice(0, 3).forEach((e, i) => console.error('--- #' + i + ' ---\n' + e));
  console.error('всего ошибок:', errs.length);
  process.exit(1);
});
