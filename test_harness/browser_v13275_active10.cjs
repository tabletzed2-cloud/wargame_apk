'use strict';
// ACTIVE10 (v13.275):
//  1. Слои одиночного боя: гексовые зоны/подсветки (достижимость и др.) рисуются
//     ПОД иконками отрядов, их подписями и лунами ОД — пиксельная проверка луны
//     при выбранном отряде (зелёный fill под луной не должен её перекрашивать)
//     + структурный пин порядка слоёв в source.
//  2. Бот-бронетехника: без «Остановка/наведение» (симуляция до v13.275) пушка
//     ИИ отказывала «вне зоны наведения» и не сделала НИ ОДНОГО выстрела; с
//     хуком наведения в runTacticalAIAction пушка бьёт в каждой фазе.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

(async () => {
  // ── 0. Структурные пины порядка слоёв и хука ИИ (быстро, без браузера) ──
  const src = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const unitsPassAt = src.indexOf('drawHexUnits(ctx, cUnit.x');
  assert.ok(unitsPassAt > 0, 'второй проход drawHexUnits есть в redrawMap');
  assert.ok(unitsPassAt > src.indexOf('Подсветка достижимых гексов'),
    'зоны достижимости рисуются ДО слоя юнитов');
  assert.ok(unitsPassAt > src.indexOf('drawMapActionTargetHighlights(ctx, size)'),
    'подсветки целей рисуются ДО слоя юнитов');
  assert.ok(unitsPassAt < src.indexOf('drawTacticalCombatFx(ctx, size); } catch'),
    'боевые FX рисуются ПОСЛЕ слоя юнитов');
  assert.ok(unitsPassAt < src.indexOf("typeof drawTacticalSmokeClouds === 'function') drawTacticalSmokeClouds(ctx, size)"),
    'дымовые облака рисуются ПОСЛЕ слоя юнитов');
  const runSrc = fs.readFileSync(path.join(root, 'js/tactical_run.js'), 'utf8');
  assert.ok(/tacticalAimVehicleAtTarget\(squad, __aiAimHex\.key\)/.test(runSrc),
    'runTacticalAIAction наводится на гекс цели перед атакой орудием');
  console.log('PASS source: порядок слоёв (зоны → юниты → эффекты) и хук наведения ИИ на месте');

  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });

    // ══════ 1. Слои: луны ОД поверх зелёной подсветки достижимости ══════
    {
      const page = await browser.newPage({ viewport: { width: 480, height: 800 }, serviceWorkers: 'block' });
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));
      page.on('dialog', d => d.dismiss());
      await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
      await page.evaluate(() => { setCampaignTutorialEnabled(false); quickStartCampaign(); });
      await page.waitForSelector('body.player-op');
      await page.waitForFunction(() => appData.campaign.opUnits.some(u => u.col != null));
      await page.evaluate(() => {
        const c = appData.campaign;
        const own = c.opUnits.find(u => (u.squads || []).length && !u.isDestroyed);
        const enemy = c.enemyOpUnits.find(u => (u.squads || []).length && !u.isDestroyed);
        enemy.col = own.col; enemy.row = own.row;
        startTacticalBattle([own], [enemy]);
        if (!c.activeBattles.length) throw Error('battle fixture did not start');
        switchToBattle(c.activeBattles[0].id);
      });
      await page.waitForFunction(() => document.body.classList.contains('player-tactical'));
      await page.evaluate(() => {
        const b = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null;
        const p = b && b.placement;
        if (p) { p.playerReady = true; p.enemyReady = true; p.phase = 'done'; }
        try { if (typeof placementAutoPlaceReinforcements === 'function') placementAutoPlaceReinforcements(); } catch (e) {}
        try { if (typeof placementFinishReinforcements === 'function') placementFinishReinforcements(); } catch (e) {}
        try { if (typeof renderPlacementPanel === 'function') renderPlacementPanel(); } catch (e) {}
        if (p) p.reinforcementPending = false;
        (appData.squads || []).forEach((sq, i) => {
          if (!sq || !Array.isArray(sq.hexPos)) return;
          const k = sq.hexPos.join(',');
          const cell = appData.map.grid && appData.map.grid[k];
          if (cell && Array.isArray(cell.squadIds) && !cell.squadIds.includes(i)) cell.squadIds.push(i);
        });
      });
      await page.waitForFunction(() => typeof appData !== 'undefined' && appData && !!appData.map && Array.isArray(appData.map.centers) && appData.map.centers.length > 0);

      const layer = await page.evaluate(() => {
        const canvas = document.getElementById('gameMap');
        const rect = canvas.getBoundingClientRect();
        const scale = canvas.width / rect.width;
        // выбираем отряда с иконкой в пределах холста и ОД ≥ 2 (луны нарисованы)
        let pick = null;
        for (let i = 0; i < appData.squads.length && !pick; i++) {
          const sq = appData.squads[i];
          if (!sq || Array.isArray(sq.hexPos) === false) continue;
          const key = sq.hexPos.join(',');
          const c = window.__tacticalSquadIconCenters && window.__tacticalSquadIconCenters[`player:${key}:${i}`];
          if (!c) continue;
          if (c.x < 30 || c.y < 40 || c.x > rect.width - 30 || c.y > rect.height - 30) continue;
          if (!appData.map.grid[key] || !(appData.map.grid[key].squadIds || []).includes(i)) continue;
          pick = { idx: i, key, c };
        }
        if (!pick) return { error: 'нет видимого отряда с иконкой' };
        if (typeof actionPoints !== 'undefined' && actionPoints[pick.idx]) { actionPoints[pick.idx].ap = 3; actionPoints[pick.idx].maxAp = Math.max(3, actionPoints[pick.idx].maxAp || 0); }
        mapSelectSquadOnMap(pick.idx, pick.key);
        // Гекс под своим отрядом обычно НЕ входит в reachableHexes (точка старта
        // исключена) — добавляем его вручную, чтобы зелёный fill гарантированно
        // оказался под луной: проверяем именно ПОРЯДОК СЛОЁВ, а не семантику reach.
        appData.map.reachableHexes = [pick.key].concat((appData.map.reachableHexes || []).filter(k => k !== pick.key));
        redrawMap();
        const reach = appData.map.reachableHexes || [];
        if (!reach.includes(pick.key)) return { error: 'свой гекс не в reachableHexes: ' + JSON.stringify(reach.slice(0, 5)) + ' key=' + pick.key };
        const centers = window.__tacticalSquadIconCenters[`player:${pick.key}:${pick.idx}`];
        const size = appData.map.baseHexSize * appData.map.zoomLevel;
        const iconSize = 2 * (Math.max(6, centers.r) - 4);
        const moonSize = Math.max(10, size * 0.22);
        const moonCount = Math.floor(3 / 2) + (3 % 2); // ap=3 → 2 луны
        const totalW = moonCount * (moonSize + 2) - 2;
        const mx = centers.x - totalW / 2 + moonSize / 2; // центр первой луны (🌕)
        const my = centers.y - Math.max(6, centers.r) - moonSize / 2;
        const ctx = canvas.getContext('2d');
        const px = Math.round(mx * scale), py = Math.round(my * scale);
        const grab = () => {
          const d = ctx.getImageData(px - 2, py - 2, 5, 5).data;
          let r = 0, g = 0, b = 0;
          for (let k = 0; k < d.length; k += 4) { r += d[k]; g += d[k + 1]; b += d[k + 2]; }
          const n = d.length / 4;
          return [Math.round(r / n), Math.round(g / n), Math.round(b / n)];
        };
        const withReach = grab();           // зелёный fill ПОД луной (слой юнитов после зон)
        mapDeselectSquad();
        appData.map.reachableHexes = [];    // детерминированно: подсветки нет
        redrawMap();
        const without = grab();             // без подсветки — та же луна над местностью
        const delta = Math.abs(withReach[0] - without[0]) + Math.abs(withReach[1] - without[1]) + Math.abs(withReach[2] - without[2]);
        return { pick: pick.idx, key: pick.key, mx: Math.round(mx), my: Math.round(my), withReach, without, delta,
          reachCount: reach.length, selected: appData.map.selectedMoveSquadIdx };
      });
      assert.ok(!layer.error, layer.error || '');
      assert.equal(layer.reachCount > 0, true, 'после выбора есть достижимые гексы: ' + JSON.stringify(layer));
      // Слой юнитов поверх зон: луна не перекрашена зелёным → дельта мала.
      // (Если бы гексы рисовались поверх — зелёный @0.3 перекрасил бы луну, Δ≈100+.)
      assert.ok(layer.delta < 60,
        `луна ОД не перекрашена гексовой подсветкой (Δ=${layer.delta}, with=${JSON.stringify(layer.withReach)}, without=${JSON.stringify(layer.without)})`);
      assert.deepEqual(pageErrors, [], pageErrors.join('\n'));
      console.log('PASS слои: луна ОД поверх зон достижимости Δ=' + layer.delta + ' @' + layer.key);
      await browser.close(); browser = null;
    }

    // ══════ 2. Бот-бронетехника: до фикса — ни одного выстрела; после — бьёт ══════
    {
      browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
      const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(e.message));
      page.on('dialog', d => d.type() === 'prompt' ? d.accept('10:30') : d.accept());
      await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
      await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
      await page.evaluate(() => {
        battleBuilderAdd(battleBuilderCatalog('BeVe').find(u => u.type === 'armored_vehicle_platoon'), 'player');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'tank_platoon'), 'enemy');
        openTab(null, 'mapTab'); refreshPlayerInterface();
        standaloneSetupState().attackerSide = 'player';
        const g = appData.map.grid;
        Object.values(g).forEach(c => { c.type = 'grass'; c.level = 0; c.squadIds = []; c.enemySquadIds = []; });
        const car = appData.squads[0];
        car.armor = { front: 999, side: 999, rear: 999, turret: 999 };
        g['3,7'].squadIds = [0]; car.hexPos = [3, 7];
        const tank = appData.map.enemySquads[0];
        g['9,7'].enemySquadIds = [0]; tank.hexPos = [9, 7]; tank.facing = 'e';
        window.__aiLog = [];
        const ol = window.log;
        window.log = function (m) { window.__aiLog.push(String(m)); return ol.apply(this, arguments); };
        standaloneStartBattle();
        // Симуляция мира ДО v13.275: «Остановка/наведение» ИИ и хук наведения
        // перед выстрелом не работают — остаётся только гейт зоны наведения.
        window.__realHalt = tacticalVehicleHaltAt;
        window.__realAimAt = tacticalAimVehicleAtTarget;
        tacticalVehicleHaltAt = () => ({ ok: false, reason: 'probe: halt disabled' });
        tacticalAimVehicleAtTarget = () => false;
      });

      // Фаза A (до фикса): пушка молчит, каждый выстрел — «вне зоны наведения».
      await page.evaluate(() => { appData.squads[0].detected = true; window.__aiLog.length = 0; nextTurn(); });
      await page.waitForFunction(() => getTacticalActiveSide() === 'player' && !window.tacticalEnemyAI.isPhaseRunning(), null, { timeout: 30000 });
      const pre = await page.evaluate(() => ({
        shots: window.__aiLog.filter(l => /^45-мм/.test(l)).length,
        gated: window.__aiLog.filter(l => /вне зоны наведения/.test(l)).length
      }));
      assert.ok(pre.gated >= 1, 'до фикса выстрел отклонён гейтом зоны наведения: ' + JSON.stringify(pre));
      assert.equal(pre.shots, 0, 'до фикса НИ ОДНОГО выстрела пушки (репро замечания): ' + JSON.stringify(pre));

      // Фаза B (после фикса): halt по-прежнему выключен — помогает только хук
      // наведения в runTacticalAIAction → пушка стреляет.
      await page.evaluate(() => {
        tacticalAimVehicleAtTarget = window.__realAimAt;
        window.__aimCalls = [];
        const realAim = tacticalAimVehicleAtTarget;
        tacticalAimVehicleAtTarget = function (s, k) { window.__aimCalls.push(String(k)); return realAim.apply(this, arguments); };
        appData.squads[0].detected = true;
        window.__aiLog.length = 0;
        nextTurn();
      });
      await page.waitForFunction(() => getTacticalActiveSide() === 'player' && !window.tacticalEnemyAI.isPhaseRunning(), null, { timeout: 30000 });
      const post = await page.evaluate(() => ({
        shots: window.__aiLog.filter(l => /^45-мм/.test(l)).length,
        gated: window.__aiLog.filter(l => /вне зоны наведения/.test(l)).length,
        aimCalls: window.__aimCalls || []
      }));
      assert.ok(post.shots >= 1, 'после фикса пушка ИИ выстрелила: ' + JSON.stringify(post));
      assert.equal(post.gated, 0, 'после фикса ни одного отказа «вне зоны наведения»: ' + JSON.stringify(post));
      assert.ok(post.aimCalls.includes('3,7'), 'хук навёлся на гекс цели игрока: ' + JSON.stringify(post.aimCalls));
      assert.deepEqual(pageErrors, [], pageErrors.join('\n'));
      console.log('PASS бот-бронетехника: до фикса shots=0/gated=' + pre.gated + ', после shots=' + post.shots + ' aimCalls=' + JSON.stringify(post.aimCalls));
      await browser.close(); browser = null;
    }

    console.log('PASS v13.275 ACTIVE10: слои юнитов поверх гексовых зон + пушка ИИ стреляет по танкам игрока.');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error('FAIL', e); process.exit(1); });
