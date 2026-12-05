'use strict';
// v13.241 в реальном браузере — маскировка:
//  • «🎭 Замаскироваться» стоит 1 ОД: кнопка работает, если ОД хватает и отряд в этой фазе
//    не двигался и не стрелял; иначе — нет (и у ИИ тоже);
//  • замаскированный отряд противника раскрывается выстрелом и движением;
//  • свой замаскированный отряд раскрывается выстрелом.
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
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg'})[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r)); let browser;
  const url = `http://127.0.0.1:${server.address().port}/`;
  // Точка центра гекса на холсте (CSS-пиксели элемента) — для настоящего клика мышью/пальцем.
  const hexPoint = (page, key) => page.evaluate(k => {
    const canvas = document.getElementById('gameMap'), c = appData.map.centers.find(x => x.key === k);
    const scale = canvas.getBoundingClientRect().width / (canvas.width / canvasBackingScale(canvas));
    return {x: c.x * scale, y: c.y * scale};
  }, key);
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block', hasTouch: viewport.width < 500}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
      await page.evaluate(() => {
        const own = battleBuilderCatalog('BeVe'), foe = battleBuilderCatalog('A.I.R.F.');
        battleBuilderAdd(own.find(u => u.type === 'infantry_platoon'), 'player');
        standaloneWizardGo('enemy');
        battleBuilderAdd(foe.find(u => u.type === 'infantry_platoon'), 'enemy');
        standaloneWizardGo('map');
        Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
        standaloneWizardGo('placement');
        appData.map.attackerSide = 'player';
        const battle = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null;
        if (battle && battle.placement) battle.placement.phase = 'done';
        standaloneAutoPlacePlayer(); standaloneAutoPlaceEnemy();
      });
      await page.locator('#standaloneSetupPanel .standalone-wizard-next[data-wizard-next="battle"]').click();
      await page.waitForFunction(() => appData._standaloneSetup && appData._standaloneSetup.started && document.body.classList.contains('standalone-live'));
      const ids = await page.evaluate(() => {
        window.isNightTime = () => false; appData.modifiers = (appData.modifiers || []).filter(m => m.name !== 'Ночь');
        appData.map.activeSide = 'player';
        window.__put = (side, idx, key) => {
          const g = appData.map.grid, field = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
          Object.values(g).forEach(c => { c[field] = (c[field] || []).filter(x => x !== idx); });
          g[key][field].push(idx);
          (side === 'enemy' ? appData.map.enemySquads : appData.squads)[idx].hexPos = key.split(',').map(Number);
        };
        // Все свои и чужие — по углам, чтобы не мешали.
        appData.squads.forEach((s, i) => __put('player', i, `${1 + (i % 4)},${16 + Math.floor(i / 4) % 3}`));
        appData.map.enemySquads.forEach((s, i) => __put('enemy', i, `${16 + (i % 3)},${1 + Math.floor(i / 3) % 3}`));
        const inf = appData.squads.map((s, i) => i).filter(i => !appData.squads[i].armor && (appData.squads[i].fighters || []).length >= 2 && !/ДОТ|Штаб/.test(appData.squads[i].name));
        const foes = appData.map.enemySquads.map((s, i) => i).filter(i => !appData.map.enemySquads[i].armor && (appData.map.enemySquads[i].fighters || []).length >= 2 && !/ДОТ|Штаб/.test(appData.map.enemySquads[i].name));
        return {a: inf[0], b: inf[1], c: inf[2], fa: foes[0], fb: foes[1], round: tacticalRoundNumber()};
      });
      assert(['a', 'b', 'c', 'fa', 'fb'].every(k => Number.isInteger(ids[k])), JSON.stringify(ids));
      assert.equal(ids.round, 1);
      const camoBtn = () => page.locator('#battleMapActionPanel button:has-text("Замаскироваться")');
      const selectInForest = (i, key) => page.evaluate(([i, key]) => {
        appData.map.grid[key].type = 'forest'; __put('player', i, key);
        const s = appData.squads[i]; s.movedThisTurn = false; s.firedThisTurn = false; s.actionsThisTurn = {}; s.camouflaged = false;
        actionPoints[i] = {ap: getMaxAP(s), maxAp: getMaxAP(s)};
        mapSelectSquadOnMap(i); renderMapActionPanel(); refreshPlayerInterface();
        const d = document.querySelector('#battleMapActionPanel details'); if (d) d.open = true;
        return getAP(i);
      }, [i, key]);

      // ── 1. Маскировка за 1 ОД.
      assert.equal(await selectInForest(ids.a, '8,8'), 6);
      assert.equal(await camoBtn().count(), 1, 'кнопка маскировки есть');
      assert.match(await camoBtn().innerText(), /Замаскироваться \(1 ОД\)/);
      assert.equal(await camoBtn().isDisabled(), false);
      await camoBtn().evaluate(b => b.click());
      const after = await page.evaluate(i => ({camo: appData.squads[i].camouflaged, ap: getAP(i), log: document.getElementById('log').innerText.slice(-300)}), ids.a);
      assert.equal(after.camo, true, JSON.stringify(after));
      assert.equal(after.ap, 4, 'маскировка стоит 1 ОД (2 полу-ОД)');
      assert.match(after.log, /замаскировался \(1 ОД\)/);

      // ── 2. Осталось меньше 1 ОД — кнопка неактивна, прямой вызов отказывает.
      await selectInForest(ids.b, '8,10');
      const spent = await page.evaluate(i => { spendAP(i, 5, 'utility'); renderMapActionPanel(); const d = document.querySelector('#battleMapActionPanel details'); if (d) d.open = true; return getAP(i); }, ids.b);
      assert.equal(spent, 1);
      assert.equal(await camoBtn().isDisabled(), true, 'меньше 1 ОД — кнопка неактивна');
      assert.equal(await page.evaluate(i => { mapSelectSquadOnMap(i); return tacticalCamouflageSelectedSquad() || appData.squads[i].camouflaged; }, ids.b), false);
      assert.match(await page.evaluate(() => document.getElementById('log').innerText.slice(-200)), /нужно 1 ОД/);

      // ── 3. Двигался в этой фазе — маскировки нет (настоящий шаг по карте в соседний лес).
      await selectInForest(ids.c, '10,8');
      const moved = await page.evaluate(i => {
        appData.map.grid['10,9'].type = 'forest';
        const n = getHexNeighbors('10,8').find(k => appData.map.grid[k] && appData.map.grid[k].type === 'forest' && k !== '8,8');
        mapSelectSquadOnMap(i);
        return {pos: appData.squads[i].hexPos.join(','), n, moved: !!appData.squads[i].movedThisTurn, can: tacticalCanCamouflage(appData.squads[i])};
      }, ids.c);
      assert.notEqual(await page.evaluate(([i, n]) => tacticalMoveAlongPath(i, [n], n), [ids.c, moved.n]), false, 'движение принято');
      await page.waitForFunction(i => appData.squads[i].movedThisTurn, ids.c, {timeout: 5000}).catch(async () => {
        throw new Error('нет шага: ' + JSON.stringify(moved) + ' | ' + await page.evaluate(() => document.getElementById('mapInfo').textContent + ' | ' + document.getElementById('log').innerText.slice(-300)));
      });
      const movedNow = await page.evaluate(i => ({pos: appData.squads[i].hexPos.join(','), can: tacticalCanCamouflage(appData.squads[i])}), ids.c);
      assert.equal(movedNow.pos, moved.n, 'отряд сделал шаг: ' + JSON.stringify(moved));
      assert.equal(movedNow.can, false, 'после движения в этой фазе маскироваться нельзя');
      await page.evaluate(i => { mapSelectSquadOnMap(i); renderMapActionPanel(); }, ids.c);
      assert.equal(await camoBtn().count(), 0, 'кнопки нет после движения');

      // ── 4. Свой замаскированный отряд выстрелил — маскировка снята.
      const ownShot = await page.evaluate(({a, fa}) => {
        const foe = appData.map.enemySquads[fa]; __put('enemy', fa, '8,6'); foe.detected = true; foe.hidden = false; foe.camouflaged = false;
        actionPoints[a] = {ap: 6, maxAp: 6};
        mapSelectSquadOnMap(a); appData.map.attackTargetEnemyIdx = fa;
        const before = appData.squads[a].camouflaged;
        mapRunAttack('smallArms', {});
        return {before, after: appData.squads[a].camouflaged, detected: appData.squads[a].detected, ammo: appData.squads[a].actionsThisTurn};
      }, ids);
      assert.equal(ownShot.before, true);
      assert.equal(ownShot.after, false, 'выстрел снял маскировку: ' + JSON.stringify(ownShot));

      // ── 5. ИИ: маскировка тоже 1 ОД — с 1 полу-ОД не маскируется, с 2 — да; после выстрела — нет.
      const aiCamo = await page.evaluate(({fa, fb}) => {
        appData.squads.forEach((s, i) => { s.detected = false; s.hidden = true; });
        appData.map.attackerSide = 'enemy';
        const foe = appData.map.enemySquads[fb]; appData.map.grid['14,8'].type = 'forest'; __put('enemy', fb, '14,8');
        Object.assign(foe, {camouflaged: false, movedThisTurn: false, firedThisTurn: false, actionsThisTurn: {}, tacticalAP: 1});
        appData.map.activeSide = 'enemy';
        try {
          const role = tacticalEnemyAI.squadRole(foe);
          const low = tacticalEnemyAI.prepareStealthManeuver(foe, fb);
          foe.tacticalAP = 6; foe.actionsThisTurn = {shots: 1};
          const fired = tacticalEnemyAI.prepareStealthManeuver(foe, fb);
          foe.actionsThisTurn = {}; foe.tacticalAP = 2;
          const full = tacticalEnemyAI.prepareStealthManeuver(foe, fb);
          return {role, low, fired, full, camo: foe.camouflaged, ap: foe.tacticalAP};
        } finally { appData.map.activeSide = 'player'; appData.map.attackerSide = 'player'; }
      }, ids);
      assert.equal(aiCamo.low, false, 'ИИ с 1 полу-ОД не маскируется: ' + JSON.stringify(aiCamo));
      assert.equal(aiCamo.full, true, JSON.stringify(aiCamo));
      assert.equal(aiCamo.fired, false, 'ИИ, стрелявший в этой фазе, не маскируется');
      assert.equal(aiCamo.ap, 0, 'ИИ потратил 1 ОД');

      // ── 6. Замаскированный противник выстрелил — раскрыт.
      const foeShot = await page.evaluate(({a, fa}) => {
        __put('player', a, '8,8'); const target = appData.squads[a]; target.detected = true; target.hidden = false; target.camouflaged = false;
        const foe = appData.map.enemySquads[fa]; appData.map.grid['8,5'].type = 'forest'; __put('enemy', fa, '8,5');
        Object.assign(foe, {camouflaged: true, detected: false, hidden: false, movedThisTurn: false, firedThisTurn: false, actionsThisTurn: {}, tacticalAP: 6});
        appData.map.activeSide = 'enemy';
        let shot = null, result = null;
        try { shot = tacticalEnemyAI.selectShot(foe, fa); result = shot ? runTacticalAIAction(foe, shot.targetIndex != null ? shot.targetIndex : a, shot.id, shot.extra) : null; }
        finally { appData.map.activeSide = 'player'; }
        return {shot: shot && shot.id, ok: result && result.ok, reason: result && result.reason, camo: foe.camouflaged, detected: foe.detected,
          log: document.getElementById('log').innerText.slice(-400)};
      }, ids);
      assert.equal(foeShot.ok, true, 'ИИ выстрелил: ' + JSON.stringify(foeShot));
      assert.equal(foeShot.camo, false, 'выстрел снял маскировку противника');
      assert.equal(foeShot.detected, true, 'стрелявший противник обнаружен');
      assert.match(foeShot.log, /раскрыт: стрельба/);

      // ── 7. Замаскированный противник двинулся — раскрыт.
      const foeMove = await page.evaluate(({fb}) => {
        const foe = appData.map.enemySquads[fb];
        Object.assign(foe, {camouflaged: true, detected: false, hidden: false, movedThisTurn: false, firedThisTurn: false, actionsThisTurn: {}, tacticalAP: 6});
        const next = getHexNeighbors('14,8').find(k => appData.map.grid[k] && !(appData.map.grid[k].squadIds || []).length && !(appData.map.grid[k].enemySquadIds || []).length);
        appData.map.activeSide = 'enemy';
        let moved = false;
        try { moved = tacticalEnemyAI.moveSquad(foe, fb, {path: [next], doctrine: 'advance'}); }
        finally { appData.map.activeSide = 'player'; }
        return {moved, pos: foe.hexPos.join(','), next, camo: foe.camouflaged, log: document.getElementById('log').innerText.slice(-300)};
      }, ids);
      assert.equal(foeMove.pos, foeMove.next, 'противник сделал шаг: ' + JSON.stringify(foeMove));
      assert.equal(foeMove.camo, false, 'движение сняло маскировку противника');
      assert.match(foeMove.log, /раскрыт: движение/);

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.241 ${viewport.width}: camouflage costs 1 AP, refused without AP or after moving/firing this phase (player button and AI), own and enemy camouflage broken by firing, enemy camouflage broken by moving.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
