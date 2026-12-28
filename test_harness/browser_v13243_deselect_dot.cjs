'use strict';
// v13.243 в реальном браузере (одиночный бой, 390 px touch и 1440 px):
//  1. Снять выбор с отряда: плашка «✖ Снять выбор» поверх карты, «✖» в шапке панели, повторное
//     нажатие на выбранный отряд, Esc. После снятия нажатие на гекс другого своего отряда
//     (в пределах хода прежнего) выбирает его, а не двигает прежний.
//  2. Обычные орудия и миномёты не повреждают ДОТ и расчёт: ДОТ нельзя выбрать целью,
//     даже с подорванной дверью урона нет, пехота в одном гексе с ДОТом получает весь урон;
//     ИИ не стреляет из орудий/миномётов по ДОТу игрока.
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
  const tapHex = async (page, key) => { await page.locator('#gameMap').click({position: await hexPoint(page, key)}); await page.waitForTimeout(500); };
  // Прокрутить карту так, чтобы гекс был в середине видимой части (не под плашкой внизу).
  const centerHex = (page, key) => page.evaluate(k => {
    const canvas = document.getElementById('gameMap'), box = document.getElementById('mapContainer'), c = appData.map.centers.find(x => x.key === k);
    const scale = canvas.getBoundingClientRect().width / (canvas.width / canvasBackingScale(canvas));
    box.scrollLeft = Math.max(0, c.x * scale - box.clientWidth / 2); box.scrollTop = Math.max(0, c.y * scale - box.clientHeight / 2);
  }, key);
  const tapCentered = async (page, key) => { await centerHex(page, key); await page.waitForTimeout(80); await tapHex(page, key); };
  const startBattle = (page, faction, ownPick, foePick, attacker) => page.evaluate(async ([faction, ownPick, foePick, attacker]) => {
    setCampaignTutorialEnabled(false); selectedFaction = faction; newStandaloneBattleFromMenu();
    await new Promise(r => setTimeout(r, 200));
    const foeFaction = faction === 'BeVe' ? 'A.I.R.F.' : 'BeVe';
    const own = battleBuilderCatalog(faction), foe = battleBuilderCatalog(foeFaction);
    ownPick.forEach(re => battleBuilderAdd(own.find(u => new RegExp(re).test(u.name) || u.type === re), 'player'));
    standaloneWizardGo('enemy');
    foePick.forEach(re => battleBuilderAdd(foe.find(u => new RegExp(re).test(u.name) || u.type === re), 'enemy'));
    standaloneWizardGo('map');
    Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
    standaloneWizardGo('placement');
    standaloneSetAttacker(attacker);
    standaloneAutoPlacePlayer(); standaloneAutoPlaceEnemy();
    standaloneStartBattle();
    await new Promise(r => setTimeout(r, 300));
    window.isNightTime = () => false; appData.modifiers = (appData.modifiers || []).filter(m => m.name !== 'Ночь');
    window.__put = (side, idx, key) => {
      const g = appData.map.grid, f = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
      Object.values(g).forEach(c => { c[f] = (c[f] || []).filter(x => x !== idx); }); g[key][f].push(idx);
      (side === 'enemy' ? appData.map.enemySquads : appData.squads)[idx].hexPos = key.split(',').map(Number);
    };
    appData.squads.forEach((s, i) => __put('player', i, `${1 + (i % 4)},${16 + Math.floor(i / 4) % 3}`));
    appData.map.enemySquads.forEach((s, i) => __put('enemy', i, `${15 + (i % 4)},${1 + Math.floor(i / 4) % 3}`));
    redrawMap();
    return appData._standaloneSetup && appData._standaloneSetup.started;
  }, [faction, ownPick, foePick, attacker]);
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block', hasTouch: viewport.width < 500}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});

      // ══ 1. Снять выбор.
      assert.ok(await startBattle(page, 'BeVe', ['infantry_platoon'], ['infantry_platoon'], 'player'), 'бой начат');
      const ids = await page.evaluate(() => {
        appData.map.activeSide = 'player';
        const inf = appData.squads.map((s, i) => i).filter(i => !/Штаб|ДОТ/.test(appData.squads[i].name) && !appData.squads[i].armor);
        const a = inf[0], b = inf[1];
        __put('player', a, '8,10'); __put('player', b, '9,10');
        [a, b].forEach(i => { actionPoints[i] = {ap: getMaxAP(appData.squads[i]), maxAp: getMaxAP(appData.squads[i])}; appData.squads[i].movedThisTurn = false; appData.squads[i].actionsThisTurn = {}; });
        setMapMode('move'); appData.map.selectedMoveSquadIdx = null; renderMapActionPanel(); redrawMap();
        return {a, b};
      });
      const sel = () => page.evaluate(() => appData.map.selectedMoveSquadIdx);
      const pos = i => page.evaluate(i => appData.squads[i].hexPos.join(','), i);
      const chip = page.locator('#tacticalSelectionChip:not([hidden]) .tactical-deselect-btn');
      assert.equal(await chip.count(), 0, 'без выбора плашки нет');
      await page.locator('#gameMap').scrollIntoViewIfNeeded();
      await tapCentered(page, '8,10');
      assert.equal(await sel(), ids.a, 'нажатие выбрало отряд A');
      assert.equal(await chip.count(), 1, 'плашка «Снять выбор» появилась');
      assert.match(await chip.innerText(), /Снять выбор/);
      const reach = await page.evaluate(() => appData.map.reachableHexes.includes('9,10'));
      assert.ok(reach, 'гекс отряда B в пределах хода A — раньше нажатие на него двигало A');
      // Плашка: настоящее нажатие.
      await chip.click(); await page.waitForTimeout(150);
      assert.equal(await sel(), null, 'выбор снят плашкой');
      assert.equal(await chip.count(), 0, 'плашка скрылась');
      assert.match(await page.locator('#mapInfo').innerText(), /Выбор снят/);
      // Теперь нажатие на B выбирает B, A остаётся на месте.
      await tapCentered(page, '9,10');
      assert.equal(await sel(), ids.b, 'выбран B');
      assert.equal(await pos(ids.a), '8,10', 'A не двигался');
      assert.equal(await pos(ids.b), '9,10', 'B не двигался');
      // ⚡ v13.298 (п.2): повторное нажатие на выбранный отряд НЕ снимает выбор
      //    (выбор снимается плашкой/«✖»/Esc); отряд при этом не двигается.
      await tapCentered(page, '9,10');
      assert.equal(await sel(), ids.b, 'v13.298: повторный тап по выбранному отряду не снимает выбор');
      assert.equal(await pos(ids.b), '9,10', 'v13.298: повторный тап не двигает отряд');
      await page.evaluate(() => mapDeselectSquad()); await page.waitForTimeout(100);
      assert.equal(await sel(), null, 'выбор снят программно перед следующим шагом');
      // «✖» в шапке панели.
      await tapCentered(page, '8,10');
      assert.equal(await sel(), ids.a);
      const head = page.locator('#battleMapActionPanel .map-deselect-head');
      await head.scrollIntoViewIfNeeded(); await head.click(); await page.waitForTimeout(150);
      assert.equal(await sel(), null, '«✖» в шапке снимает выбор');
      // Esc: сначала отменяет выбор цели, потом снимает выбор.
      await page.locator('#gameMap').scrollIntoViewIfNeeded();
      await tapCentered(page, '8,10');
      await page.evaluate(() => { appData.map.pendingMapAttack = {type: 'smallArms', squadIdx: appData.map.selectedMoveSquadIdx}; renderMapActionPanel(); });
      await page.keyboard.press('Escape'); await page.waitForTimeout(100);
      const afterEsc1 = await page.evaluate(() => ({sel: appData.map.selectedMoveSquadIdx, pa: appData.map.pendingMapAttack}));
      assert.equal(afterEsc1.pa, null, 'Esc отменил выбор цели'); assert.equal(afterEsc1.sel, ids.a, 'отряд ещё выбран');
      await page.keyboard.press('Escape'); await page.waitForTimeout(100);
      assert.equal(await sel(), null, 'второй Esc снял выбор');
      assert.equal(await pos(ids.a), '8,10');
      // Старое поведение сохранилось: выбран A — нажатие на подсвеченный гекс двигает A.
      await tapCentered(page, '8,10');
      await tapCentered(page, '8,9');
      await page.waitForFunction(i => appData.squads[i].hexPos.join(',') === '8,9', ids.a, {timeout: 5000});

      // ══ 2a. Игрок: миномёт и танк против ДОТа противника.
      await page.goto(url, {waitUntil: 'load'});
      assert.ok(await startBattle(page, 'A.I.R.F.', ['Миномет', 'CL/39'], ['Bosh', '1-й взвод'], 'player'));
      const dotRes = await page.evaluate(() => {
        appData.map.activeSide = 'player';
        window.rollD10 = () => 10; window.rollD6 = () => 6;
        const E = appData.map.enemySquads;
        const dotIdx = E.findIndex(s => /ДОТ/.test(s.name)), infIdx = E.findIndex(s => !/ДОТ|Штаб/.test(s.name) && !s.armor);
        const dot = E[dotIdx], inf = E[infIdx];
        __put('enemy', dotIdx, '10,5'); dot.detected = true; dot.hidden = false;
        const snap = () => JSON.stringify({hp: dot.fighters.map(f => f.hp), ci: dot.crewInstances.map(c => [c.status || '', c.active !== false]), emb: dot.embrasuresDisabled || 0});
        const start = snap();
        const shooters = [appData.squads.findIndex(s => /Миномет/.test(s.name)), appData.squads.findIndex(s => /CL\/39/.test(s.name))];
        const out = {start, rows: []};
        const fire = (i, target) => {
          __put('player', i, '10,7'); actionPoints[i] = {ap: 12, maxAp: 12};
          appData.squads[i].actionsThisTurn = {}; appData.squads[i].weaponShotCounts = {};
          mapSelectSquadOnMap(i, '10,7'); selectSquad(i); appData.map.attackTargetEnemyIdx = target;
          tacticalAttackState.distance = 2;
          const reason = mapActionEvalTarget(mapActionDefById('ordnance'), i, target).reason;
          const ammo = appData.squads[i].ammoOrdnance, infBefore = mapActionEnemyAlive(inf) + inf.fighters.reduce((n, f) => n + f.hp, 0);
          mapRunAttack('ordnance', {});
          const row = {i, target: target === dotIdx ? 'dot' : 'inf', reason, spent: ammo - appData.squads[i].ammoOrdnance, dot: snap(),
            infLost: infBefore - (mapActionEnemyAlive(inf) + inf.fighters.reduce((n, f) => n + f.hp, 0)), info: document.getElementById('mapInfo').textContent};
          __put('player', i, `${2 + i},18`);
          return row;
        };
        shooters.forEach(i => out.rows.push(fire(i, dotIdx)));
        // Список целей панели: ДОТ в списке отключён, с причиной.
        __put('player', shooters[0], '10,7'); mapSelectSquadOnMap(shooters[0], '10,7');
        appData.map.pendingMapAttack = {type: 'ordnance', squadIdx: shooters[0]}; renderMapActionPanel();
        out.panelDot = [...document.querySelectorAll('#battleMapActionPanel button')].filter(b => /ДОТ/.test(b.textContent)).map(b => ({dis: b.disabled, t: b.textContent}));
        appData.map.pendingMapAttack = null; __put('player', shooters[0], '2,18');
        dot.dotDoorDestroyed = true;
        shooters.forEach(i => out.rows.push(fire(i, dotIdx)));
        __put('enemy', infIdx, '10,5'); inf.detected = true; inf.hidden = false;
        out.rows.push(fire(shooters[0], infIdx));
        return out;
      });
      dotRes.rows.slice(0, 4).forEach(r => {
        assert.equal(r.reason, 'орудия и миномёты не повреждают ДОТ и его расчёт (амбразуру — только САУ на d10 = 10)', JSON.stringify(r));
        assert.equal(r.spent, 0, 'снаряды по ДОТу не тратятся: ' + JSON.stringify(r));
        assert.equal(r.dot, dotRes.start, 'ДОТ цел: ' + JSON.stringify(r));
        assert.match(r.info, /Орудия и миномёты не повреждают ДОТ/);
      });
      assert.ok(dotRes.panelDot.length && dotRes.panelDot.every(b => b.dis && /не повреждают ДОТ/.test(b.t)), 'в списке целей ДОТ отключён: ' + JSON.stringify(dotRes.panelDot));
      const area = dotRes.rows[4];
      assert.equal(area.target, 'inf'); assert.ok(area.spent > 0 && area.infLost > 0, 'пехота в гексе с ДОТом получила урон: ' + JSON.stringify(area));
      assert.equal(area.dot, dotRes.start, 'ДОТ в том же гексе (дверь подорвана) цел: ' + JSON.stringify(area));

      // ══ 2b. ИИ: миномёт и танк A.I.R.F. не стреляют из орудий по ДОТу игрока.
      await page.goto(url, {waitUntil: 'load'});
      assert.ok(await startBattle(page, 'BeVe', ['ДОТ Bosh'], ['Миномет', 'CL/39'], 'enemy'));
      const ai = await page.evaluate(() => {
        window.rollD10 = () => 10; window.rollD6 = () => 6;
        const dotIdx = appData.squads.findIndex(s => /ДОТ/.test(s.name)), dot = appData.squads[dotIdx];
        appData.squads.forEach((s, i) => { if (i !== dotIdx) __put('player', i, `${1 + i},19`); });
        __put('player', dotIdx, '10,10'); dot.detected = true; dot.hidden = false; delete dot.weaponSectors;
        const E = appData.map.enemySquads;
        const shooters = E.map((s, i) => i).filter(i => /Миномет|CL\/39/.test(E[i].name));
        shooters.forEach((i, n) => { __put('enemy', i, `${9 + n},8`); Object.assign(E[i], {detected: true, hidden: false, tacticalAP: getMaxAP(E[i]), actionsThisTurn: {}, weaponShotCounts: {}, movedThisTurn: false}); });
        // Что выбрал бы ИИ (без правила ДОТ был бы выбран целью «Орудия / миномёты»).
        const picks = shooters.map(i => { const shot = tacticalEnemyAI.selectShot(E[i], i); return shot ? shot.id + '→' + (shot.target && shot.target.name) : null; });
        const ammo = shooters.map(i => E[i].ammoOrdnance);
        const before = JSON.stringify({hp: dot.fighters.map(f => f.hp), emb: dot.embrasuresDisabled || 0, ci: dot.crewInstances.map(c => c.status || '')});
        const evals = shooters.map(i => mapActionEvalTarget(mapActionDefById('ordnance'), i, dotIdx, null, 'enemy').reason);
        appData.map.activeSide = 'enemy';
        const stats = tacticalEnemyAI.runPhase();
        return {before, after: JSON.stringify({hp: dot.fighters.map(f => f.hp), emb: dot.embrasuresDisabled || 0, ci: dot.crewInstances.map(c => c.status || '')}),
          spent: shooters.map((i, n) => ammo[n] - E[i].ammoOrdnance), evals, stats, picks};
      });
      assert.ok(ai.evals.every(r => /не повреждают ДОТ/.test(r)), 'ИИ: ДОТ не цель для орудий: ' + JSON.stringify(ai));
      assert.ok(ai.picks.every(p => !p || !/^ordnance→.*ДОТ/.test(p)), 'ИИ не выбирает ДОТ целью орудий: ' + JSON.stringify(ai));
      assert.equal(ai.after, ai.before, 'ИИ не повредил ДОТ: ' + JSON.stringify(ai));
      assert.deepEqual(ai.spent, ai.spent.map(() => 0), 'ИИ не тратил снаряды по ДОТу: ' + JSON.stringify(ai));

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.243 ${viewport.width}: deselect (map chip, header ✖, re-tap, Esc) lets the player pick another unit without moving the selected one; guns and mortars never damage a DOT or its crew (player and AI, door blown, shared hex).`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
