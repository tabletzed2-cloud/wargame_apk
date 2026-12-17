'use strict';
// v13.232 в реальном браузере:
//  • осколочный выстрел танковой пушки по расчёту ПТО: d10 = 10 на попадание выводит
//    орудие из строя, иначе орудие цело (расчёт всё равно получает урон);
//  • пулемёт машины — 1d6+2 выстрела за очередь;
//  • танк ИИ стреляет осколочными по пехоте (раньше — только спаренным пулемётом)
//    и первым делом бьёт по видимому расчёту ПТО;
//  • онлайн: выбитое орудие соперника выходит из строя и у его владельца.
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
  await new Promise(r => server.listen(0, '0.0.0.0', r)); let browser;
  const url = `http://127.0.0.1:${server.address().port}/`;
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block'}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.type() === 'prompt' ? d.accept('10:30') : d.accept());
      await page.goto(url, {waitUntil: 'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));

      const result = await page.evaluate(() => {
        appData.currentBattleId = null; appData.campaign.active = false; appData.campaign.activeBattles = []; inStandaloneBattle = true; currentTurn = 1;
        const clone = name => { const s = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(t => t.name === name))); assignUniqueCrewKeys(s); return s; };
        const tank = clone('Легкий танк CL/39 №1');
        Object.assign(tank, {hexPos: [1, 5], ammoOrdnance: 100, ammoSmall: 300, facing: 'e', turretFacing: 'e', currentMorale: 14, baseMorale: 14});
        const at1 = clone('Противотанковый расчёт №1'), at2 = clone('Противотанковый расчёт №2');
        const inf = clone('Пехотное отделение №1 Бельгийцы');
        [at1, at2, inf].forEach(s => { s.detected = true; s.hidden = false; s.camouflaged = false; s.fighters.forEach(f => { f.hp = 1000; f.maxHp = 1000; }); });
        at1.hexPos = [5, 5]; at2.hexPos = [5, 6]; inf.hexPos = [5, 4];
        appData.squads = [tank];
        appData.map = {grid: {}, centers: [], mode: 'move', zoomLevel: 1, baseHexSize: 20, enemySquads: [at1, at2, inf], selectedMoveSquadIdx: 0, activeSide: 'player', mapSize: 20};
        for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) appData.map.grid[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []};
        appData.map.grid['1,5'].squadIds = [0];
        appData.map.grid['5,5'].enemySquadIds = [0]; appData.map.grid['5,6'].enemySquadIds = [1]; appData.map.grid['5,4'].enemySquadIds = [2];
        currentSquad = tank; currentSquadIndex = 0; actionPoints = {}; ensureAP(0); appData.modifiers = [];
        document.getElementById('standaloneSetupPanel').style.display = 'none'; showHexEditorMapTab(); initMap(); selectSquad(0); updateUI(); renderMapActionPanel(); redrawMap(); refreshPlayerInterface();

        const withDice = (d10, d6, fn) => {
          const o10 = window.rollD10, o6 = window.rollD6, ol = window.log, logs = [];
          window.rollD10 = () => d10; window.rollD6 = () => d6;
          window.log = function (m) { logs.push(String(m)); return ol.apply(this, arguments); };
          try { fn(); } finally { window.rollD10 = o10; window.rollD6 = o6; window.log = ol; }
          return logs;
        };
        const newPhase = () => { tank.actionsThisTurn = {}; tank.weaponShotCounts = {}; tank.weaponShots = {}; resetAP(); tank.movedThisTurn = false; };
        const gunKey = tank.crewInstances.find(ci => /53К/.test(ci.weaponName)).uniqueKey;
        const fireGun = idx => { tacticalAimVehicleAtTarget(tank, getBattleSquadHex(appData.map.grid, idx, true).key); prepareTacticalVehicleWeaponAndFire(gunKey, 'at_gun'); mapPickTarget(idx); };

        // 1) Пулемёт машины: очередь d10 = 1 → 1 выстрел (v13.233; в v13.232 было 1d6+2); d10 = 1 — мимо.
        newPhase();
        const mg = tank.crewInstances.find(ci => /Hotchkiss/.test(ci.weaponName) && tacticalVehicleWeaponCanTarget(tank, ci.weaponName, 'mg', '5,4', ci));
        const mgLogs = withDice(1, 1, () => { tacticalAimVehicleAtTarget(tank, getBattleSquadHex(appData.map.grid, 2, true).key); prepareTacticalVehicleWeaponAndFire(mg.uniqueKey, 'mg'); mapPickTarget(2); });
        const mgShots = mgLogs.filter(l => /Hotchkiss танковый: d10=1 ->/.test(l)).length;

        // 2) Осколочный по ПТО: d10 = 10 — попадание и орудие выведено из строя.
        newPhase();
        const knockLogs = withDice(10, 1, () => fireGun(0));
        const at1Gun = at1.crewInstances[0];
        // 3) d10 = 9 — попадание, но орудие цело.
        newPhase();
        const keepLogs = withDice(9, 1, () => fireGun(1));
        const at2Gun = at2.crewInstances[0];
        // 4) Осколочный по пехоте орудие не «выбивает» — проверки нет.
        newPhase();
        const infLogs = withDice(10, 1, () => fireGun(2));

        // 5) ИИ: тот же танк за противника против пехоты и свежего ПТО.
        const aiTank = clone('Легкий танк CL/39 №2');
        Object.assign(aiTank, {hexPos: [2, 5], ammoOrdnance: 100, ammoSmall: 300, facing: 'e', turretFacing: 'e', currentMorale: 14, baseMorale: 14, detected: true});
        const pInf = clone('Пехотное отделение №2 Бельгийцы'), pAt = clone('Противотанковый расчёт №2');
        [pInf, pAt].forEach(s => { s.detected = true; s.hidden = false; s.camouflaged = false; s.grenades = 0; s.fighters.forEach(f => { f.hp = 1000; f.maxHp = 1000; }); s.currentMorale = s.baseMorale = 1000; });
        pInf.hexPos = [6, 3]; pAt.hexPos = [6, 7];
        appData.squads = [pInf, pAt];
        appData.map.enemySquads = [aiTank];
        Object.values(appData.map.grid).forEach(c => { c.squadIds = []; c.enemySquadIds = []; });
        appData.map.grid['6,3'].squadIds = [0]; appData.map.grid['6,7'].squadIds = [1]; appData.map.grid['2,5'].enemySquadIds = [0];
        appData.map.activeSide = 'enemy'; currentTurn = 2;
        resetTacticalEnemyPhaseAP();
        const aiLogs = withDice(5, 3, () => tacticalEnemyAI.runPhase());
        const firstHe = aiLogs.findIndex(l => /Итог: 💥 Орудия \/ миномёты/.test(l));
        return {
          mgShots, mgLog: mgLogs.slice(0, 8),
          knock: {status: at1Gun.status, active: at1Gun.active, log: knockLogs.some(l => /выведено из строя осколочным снарядом \(d10=10\)/.test(l)),
            outcome: knockLogs.find(l => /Итог/.test(l)) || ''},
          keep: {status: at2Gun.status || null, active: at2Gun.active, log: keepLogs.some(l => /Осколочные по орудию .*d10=9.* орудие цело/.test(l)),
            hit: keepLogs.some(l => /53К танковая: попал/.test(l))},
          inf: infLogs.some(l => /выведено из строя|Осколочные по орудию/.test(l)),
          ai: {gunFired: aiLogs.some(l => /45-мм 53К танковая: (попал|мимо)/.test(l)),
            firstHeTarget: firstHe >= 0 ? aiLogs[firstHe] : '', sample: aiLogs.filter(l => /Итог|ИИ/.test(l)).slice(0, 10)}
        };
      });
      // v13.233: очередь пулемёта машины — 1d10 (здесь d10 = 1 → 1 выстрел).
      assert.equal(result.mgShots, 1, 'пулемёт машины: очередь d10 ' + JSON.stringify(result.mgLog));
      assert.equal(result.knock.status, 'destroyed', 'd10 = 10: орудие ПТО выведено из строя');
      assert.equal(result.knock.active, false);
      assert.ok(result.knock.log, result.knock.outcome);
      assert.match(result.knock.outcome, /выведено из строя осколочным/);
      assert.ok(result.keep.hit, 'попадание осколочным');
      assert.notEqual(result.keep.status, 'destroyed', 'd10 = 9: орудие цело');
      assert.notEqual(result.keep.active, false);
      assert.ok(result.keep.log, 'бросок на выход орудия из строя виден в журнале');
      assert.equal(result.inf, false, 'по пехоте без орудия проверки нет');
      assert.ok(result.ai.gunFired, 'танк ИИ стреляет из пушки по пехоте и расчётам ' + JSON.stringify(result.ai.sample));
      assert.match(result.ai.firstHeTarget, /Противотанковый расчёт/, 'первый осколочный — по расчёту ПТО ' + JSON.stringify(result.ai.sample));
      // Онлайн: орудие соперника, выбитое у нас осколочным, выходит из строя и у владельца.
      const online = await page.evaluate(() => {
        appData.currentBattleId = 'local-other';
        const mkGrid = () => { const g = {}; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) g[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []}; return g; };
        const sender = {id: 'A', hexKey: '5,5', playerSquads: [], enemySquads: [], tacticalMap: {grid: mkGrid()}, currentTurn: 3, activeSide: 'player',
          onlineCrewOut: {'Противотанковый расчёт №1': [{i: 0, w: 'Расчёт ПТО Bohler M37'}]}};
        const snap = onlineBattleSnapshot(sender);
        const mine = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(t => t.name === 'Противотанковый расчёт №1')));
        const g = mkGrid(); g['1,1'].squadIds = [0];
        const receiver = {id: 'B', hexKey: '5,5', playerSquads: [mine], enemySquads: [], tacticalMap: {grid: g}, onlineOppBattleId: 'A',
          currentTurn: 3, activeSide: 'enemy', onlineDmgOut: {}, onlineDmgIn: {}, onlineOppHpSeen: {}};
        onlineMergeOppBattle(receiver, Object.assign({}, snap, {status: 'active'}));
        return {sent: snap.crewOut, status: mine.crewInstances[0].status, active: mine.crewInstances[0].active};
      });
      assert.deepEqual(online.sent, {'Противотанковый расчёт №1': [{i: 0, w: 'Расчёт ПТО Bohler M37'}]});
      assert.equal(online.status, 'destroyed', 'у владельца орудие тоже выведено из строя');
      assert.equal(online.active, false);

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.232 ${viewport.width}: vehicle MG burst (1d10 since v13.233), HE d10=10 knocks out an AT gun (9 keeps it), no check vs infantry, AI tank fires HE and picks the AT crew first; online knockout sync.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(r => server.close(r));
  }
})().catch(e => { console.error(e); process.exit(1); });
