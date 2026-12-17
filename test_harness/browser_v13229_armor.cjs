'use strict';
// v13.229: бронетехника в реальном браузере — огонь без ОД по расчётам, общая башня
// (орудие ЛИБО спаренный), «Ход: x/y» в карточке, скорость по типу машины и
// местности, «Остановка/наведение» за 3 ОД, ИИ-танк стреляет без ОД.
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

      // Бронеавтомобиль Landsverk против видимой пехоты на открытой карте.
      const setup = await page.evaluate(() => {
        appData.currentBattleId = null; appData.campaign.active = false; appData.campaign.activeBattles = []; inStandaloneBattle = true; currentTurn = 1;
        const car = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => /Landsverk/.test(s.name))));
        assignUniqueCrewKeys(car); car.hexPos = [1, 5]; car.ammoOrdnance = 100; car.ammoSmall = 200; car.currentMorale = car.baseMorale = 14; car.facing = 'e';
        const target = {name: 'Visible infantry', faction: 'A.I.R.F.', fighters: Array.from({length: 30}, (_, i) => ({name: 'rifle ' + i, hp: 30, maxHp: 30})),
          baseMorale: 100, currentMorale: 100, detected: true, hexPos: [8, 5], crewInstances: [], ammoSmall: 0, grenades: 0};
        appData.squads = [car];
        appData.map = {grid: {}, centers: [], mode: 'move', zoomLevel: 1, baseHexSize: 20, enemySquads: [target], selectedMoveSquadIdx: 0, activeSide: 'player', mapSize: 20};
        for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) appData.map.grid[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []};
        appData.map.grid['1,5'].squadIds = [0]; appData.map.grid['8,5'].enemySquadIds = [0];
        currentSquad = car; currentSquadIndex = 0; actionPoints = {}; ensureAP(0); appData.modifiers = [];
        document.getElementById('standaloneSetupPanel').style.display = 'none'; showHexEditorMapTab(); initMap(); selectSquad(0); updateUI(); renderMapActionPanel(); redrawMap(); refreshPlayerInterface();
        renderFieldVehiclePanel();
        const bow = car.crewInstances.find(ci => ci.sectorRole === 'bow');
        return {ap: getAP(0), max: getMaxAP(car), panel: document.getElementById('fieldVehiclePanel').innerText,
          bowCrew: bow.fighterIndices, bowName: car.fighters[bow.fighterIndices[0]].name};
      });
      assert.equal(setup.ap, 20, 'ОД хода Landsverk — 10');
      assert.equal(setup.max, 20);
      assert.match(setup.panel, /Ход: 10\/10/);
      assert.match(setup.panel, /Орудие/);
      assert.match(setup.panel, /Курсовой/);
      assert.match(setup.panel, /Стоя/);
      assert.equal(setup.bowName, 'Стрелок-радист', 'курсовой пулемёт — у стрелка-радиста');

      // Орудие стреляет без ОД; после него спаренный ждёт, курсовой стреляет — тоже без ОД.
      const fire = await page.evaluate(() => {
        const car = appData.squads[0];
        const gun = car.crewInstances.find(ci => /Bofors/.test(ci.weaponName));
        tacticalAimVehicleAtTarget(car, getBattleSquadHex(appData.map.grid, 0, true).key); // ⚡ v13.269
        prepareTacticalVehicleWeaponAndFire(gun.uniqueKey, 'at_gun');
        const before = {ap: getAP(0), shells: car.ammoOrdnance};
        mapPickTarget(0);
        const afterGun = {ap: getAP(0), shells: car.ammoOrdnance};
        const coax = car.crewInstances.find(ci => ci.sectorRole === 'coax');
        // v13.233: при полном расчёте орудия спаренный даёт очередь и после орудия;
        // выбит номер расчёта орудия — спаренный снова ждёт следующей фазы.
        const coaxReadyFull = tacticalCrewStationReady(car, coax);
        const gunMate = car.fighters[gun.fighterIndices[gun.fighterIndices.length - 1]];
        gunMate.hp = 0;
        const coaxReady = tacticalCrewStationReady(car, coax);
        const bow = car.crewInstances.find(ci => ci.sectorRole === 'bow');
        prepareTacticalVehicleWeaponAndFire(bow.uniqueKey, 'mg');
        const ammo = car.ammoSmall;
        mapPickTarget(0);
        renderMapActionPanel();
        const buttons = Array.from(document.querySelectorAll('#battleMapActionPanel button')).filter(b => /Schwarzlose|Bofors/.test(b.textContent)).map(b => ({text: b.textContent, disabled: b.disabled}));
        return {before, afterGun, coaxReadyFull, coaxReady, bowAp: getAP(0), bowAmmo: ammo - car.ammoSmall, buttons, preview: buildMapAttackPreview(0, 0, 'smallArms', {vehicleWeaponKey: bow.uniqueKey}).cost};
      });
      assert.equal(fire.afterGun.ap, fire.before.ap, 'выстрел орудия не тратит ОД');
      assert.ok(fire.afterGun.shells < fire.before.shells, 'снаряды расходуются');
      assert.equal(fire.coaxReadyFull.ok, true, 'полный расчёт башни: спаренный даёт очередь вместе с орудием');
      assert.equal(fire.coaxReady.ok, false, 'спаренный пулемёт ждёт — стреляло орудие, расчёт башни неполный');
      assert.match(fire.coaxReady.reason, /орудие.*неполный/);
      assert.equal(fire.bowAp, 20, 'курсовой пулемёт тоже без ОД');
      assert.ok(fire.bowAmmo > 0, 'курсовой стрелял');
      assert.equal(fire.preview, 0, 'предпросмотр показывает 0 ОД');
      const coaxButton = fire.buttons.find(b => /Schwarzlose/.test(b.text) && /стреляло орудие/.test(b.text));
      assert.ok(coaxButton && coaxButton.disabled, 'кнопка спаренного показывает причину: ' + JSON.stringify(fire.buttons));

      // Скорость: по полю 5 гексов, по дороге 10, в лес и окоп не заезжает.
      const move = await page.evaluate(() => {
        const car = appData.squads[0], g = appData.map.grid;
        const far = r => Math.max(0, ...Object.keys(r).map(k => { const [c, rr] = k.split(',').map(Number); return hexGridDistance(1, 5, c, rr); }));
        const field = far(calculateReachableHexes(car, '1,5', 20, false));
        for (let c = 0; c < 20; c++) g[c + ',5'].type = 'road';
        const road = far(calculateReachableHexes(car, '1,5', 20, false));
        g['2,5'].type = 'forest'; g['1,6'].type = 'trenches';
        const r3 = calculateReachableHexes(car, '1,5', 20, false);
        const tank = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => /CL\/39/.test(s.name))));
        const tankForest = getMovementCost(tank, '1,5', '2,5', false, 18);
        g['3,5'].type = 'forest';
        const tankDeep = getMovementCost(tank, '2,5', '3,5', false, 18);
        g['1,4'].level = 2;
        const hill2 = getMovementCost(tank, '1,5', '1,4', false, 18);
        g['1,4'].level = 1;
        const hill1 = getMovementCost(tank, '1,5', '1,4', false, 18);
        for (let c = 0; c < 20; c++) { g[c + ',5'].type = 'grass'; g[c + ',4'].level = 0; }
        g['1,6'].type = 'grass';
        return {field, road, forest: '2,5' in r3, trench: '1,6' in r3, tankForest, tankDeep, hill2, hill1, tankGrass: getMovementCost(tank, '1,5', '2,5', false, 18)};
      });
      assert.equal(move.field, 5, 'по полю — 5 гексов');
      assert.equal(move.road, 10, 'по дороге — 10 гексов');
      assert.equal(move.forest, false, 'бронеавтомобиль не заезжает в лес');
      assert.equal(move.trench, false, 'и в окоп');
      assert.equal(move.tankForest, 6, 'танк въезжает на опушку');
      assert.equal(move.tankDeep, Infinity, 'вглубь леса — нет');
      assert.equal(move.hill2, Infinity, 'уровень 2 — только с талреп-якорем');
      assert.equal(move.hill1, 5);
      assert.equal(move.tankGrass, 3, 'танк по полю 1,5 ОД за гекс');

      // «Остановка/наведение» после движения: 3 ОД, огонь −1; движение снимает остановку.
      const halt = await page.evaluate(() => {
        const car = appData.squads[0];
        car.movedThisTurn = true; delete car.vehicleAim;
        const movingMode = tacticalVehicleFireMode(car).id;
        renderFieldVehiclePanel();
        const label = Array.from(document.querySelectorAll('#fieldVehiclePanel button')).map(b => b.innerText).find(t => /остановк/i.test(t)) || '';
        vehicleAcquireTarget();
        vehicleAimClickHex('8,5');
        const after = {ap: getAP(0), mode: tacticalVehicleFireMode(car).id};
        tacticalMarkSquadMoved(car);
        return {movingMode, label, after, modeAfterMove: tacticalVehicleFireMode(car).id};
      });
      assert.equal(halt.movingMode, 'moving');
      assert.match(halt.label, /3 ОД/);
      assert.equal(halt.after.ap, 14, 'остановка стоит 3 ОД');
      assert.equal(halt.after.mode, 'halt');
      assert.equal(halt.modeAfterMove, 'moving', 'после остановки можно ехать дальше — снова «с ходу»');

      // Выбит механик-водитель — машина обездвижена, оружие стреляет.
      const driver = await page.evaluate(() => {
        const car = appData.squads[0];
        car.fighters[0].hp = 0; handleFighterDeath(car);
        car.actionsThisTurn = {};
        const gun = car.crewInstances.find(ci => /Bofors/.test(ci.weaponName));
        return {immobile: car.isImmobilized, move: getMovementCost(car, '1,5', '2,5', false, 20), gun: tacticalCrewStationReady(car, gun).ok};
      });
      assert.deepEqual(driver, {immobile: true, move: Infinity, gun: true});

      // ИИ: танк стреляет из пушки без ОД — ОД хода остаются на движение.
      const ai = await page.evaluate(() => {
        const tank = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => /CL\/39/.test(s.name))));
        assignUniqueCrewKeys(tank); tank.hexPos = [9, 5]; tank.facing = 'w'; tank.ammoOrdnance = 40; tank.currentMorale = tank.baseMorale = 14; tank.detected = true;
        const car = appData.squads[0];
        car.fighters.forEach(f => { f.hp = 3; }); car.isImmobilized = false; car.immobilizedByDriverLoss = false; car.detected = true;
        car.armor = {front: 999, side: 999, rear: 999, turret: 999};
        appData.map.enemySquads = [tank];
        Object.values(appData.map.grid).forEach(c => { c.enemySquadIds = []; });
        appData.map.grid['9,5'].enemySquadIds = [0];
        window.__aiLog = []; const ol = window.log; window.log = function (m) { window.__aiLog.push(String(m)); return ol.apply(this, arguments); };
        appData.map.activeSide = 'enemy'; resetTacticalEnemyPhaseAP();
        const max = tank.tacticalAP;
        tacticalEnemyAI.runPhase();
        window.log = ol;
        return {max, gunShots: window.__aiLog.filter(l => /^45-мм 53К танковая: расчёт/.test(l)).length,
          ap: tank.tacticalAP, crew: tank.crewInstances.length, log: window.__aiLog.slice(0, 30)};
      });
      assert.equal(ai.max, 18, 'ОД хода CL/39 — 9');
      assert.ok(ai.gunShots >= 1, 'пушка ИИ стреляла: ' + JSON.stringify(ai.log));
      assert.equal(ai.crew, 3, 'у CL/39 есть курсовой пулемёт');

      assert.deepEqual(errors, [], errors.join('\n'));
      await browser.close(); browser = null;
      console.log(`PASS v13.229 ${viewport.width}: free station fire, gun + one coax burst with a full turret crew (gun-or-coax otherwise), «Ход» panel, wheeled/tracked terrain, 3-AP halt, driver loss, AI tank fire without AP.`);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
