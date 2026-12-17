'use strict';
// v13.230: маневрирование техники в реальном браузере — дальность хода ×2/3,
// реальный выстрел орудия по маневрирующей цели получает −3 (v13.232; было −2), по стоящей — нет;
// кнопка манёвра блокируется после начала движения; остановка прерывает манёвр.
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
        const car = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => /Landsverk/.test(s.name))));
        assignUniqueCrewKeys(car); car.hexPos = [1, 5]; car.ammoOrdnance = 100; car.ammoSmall = 200; car.currentMorale = car.baseMorale = 14; car.facing = 'e';
        const tank = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => /CL\/39/.test(s.name))));
        assignUniqueCrewKeys(tank); tank.hexPos = [6, 5]; tank.detected = true; tank.armor = {front: 999, side: 999, rear: 999, turret: 999};
        appData.squads = [car];
        appData.map = {grid: {}, centers: [], mode: 'move', zoomLevel: 1, baseHexSize: 20, enemySquads: [tank], selectedMoveSquadIdx: 0, activeSide: 'player', mapSize: 20};
        for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) appData.map.grid[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []};
        appData.map.grid['1,5'].squadIds = [0]; appData.map.grid['6,5'].enemySquadIds = [0];
        currentSquad = car; currentSquadIndex = 0; actionPoints = {}; ensureAP(0); appData.modifiers = [];
        document.getElementById('standaloneSetupPanel').style.display = 'none'; showHexEditorMapTab(); initMap(); selectSquad(0); updateUI(); renderMapActionPanel(); redrawMap(); refreshPlayerInterface();
        const far = r => Math.max(0, ...Object.keys(r).map(k => { const [c, rr] = k.split(',').map(Number); return hexGridDistance(1, 5, c, rr); }));
        const g = appData.map.grid;
        const fieldNormal = far(calculateReachableHexes(car, '1,5', 20, false));
        setTacticalVehicleManeuvering(true);
        const fieldManeuver = far(calculateReachableHexes(car, '1,5', 20, false));
        for (let c = 0; c < 20; c++) g[c + ',5'].type = 'road';
        const roadManeuver = far(calculateReachableHexes(car, '1,5', 20, false));
        setTacticalVehicleManeuvering(false);
        const roadNormal = far(calculateReachableHexes(car, '1,5', 20, false));
        for (let c = 0; c < 20; c++) g[c + ',5'].type = 'grass';
        // Кнопка манёвра после начала движения
        car.movedThisTurn = true; renderActiveCardButtons();
        const lockedBtn = Array.from(document.querySelectorAll('#movementPanel button')).find(b => /Маневрирование/.test(b.textContent));
        setTacticalVehicleManeuvering(true);
        const lateEnable = car.tacticalManeuveringThisPhase;
        car.movedThisTurn = false;
        // Реальный выстрел Bofors по танку: маневрирует / стоит.
        const shoot = () => {
          car.actionsThisTurn = {}; actionPoints[0].ap = 20;
          const logs = []; const ol = window.log; window.log = function (m) { logs.push(String(m)); return ol.apply(this, arguments); };
          try {
            const gun = car.crewInstances.find(ci => /Bofors/.test(ci.weaponName));
            tacticalAimVehicleAtTarget(car, getBattleSquadHex(appData.map.grid, 0, true).key); // ⚡ v13.269
            prepareTacticalVehicleWeaponAndFire(gun.uniqueKey, 'at_gun');
            const preview = buildMapAttackPreview(0, 0, 'ordnance', {vehicleWeaponKey: gun.uniqueKey}).facts.join(' | ');
            mapPickTarget(0);
            return {logs, preview, kind: appData.map.lastAttackOutcome && appData.map.lastAttackOutcome.kind};
          } finally { window.log = ol; }
        };
        Object.assign(tank, {tacticalStationaryPhases: 0, tacticalManeuveringThisPhase: true});
        const vsManeuver = shoot();
        Object.assign(tank, {tacticalStationaryPhases: 1, tacticalManeuveringThisPhase: false});
        const vsStationary = shoot();
        // Остановка прерывает манёвр
        car.movedThisTurn = true; car.tacticalManeuveringThisPhase = true; car.tacticalStationaryPhases = 0; actionPoints[0].ap = 20;
        renderFieldVehiclePanel();
        const panel = document.getElementById('fieldVehiclePanel').innerText;
        vehicleAcquireTarget(); vehicleAimClickHex('6,5');
        return {fieldNormal, fieldManeuver, roadNormal, roadManeuver, locked: !!(lockedBtn && lockedBtn.disabled), lateEnable,
          vsManeuver, vsStationary, panel, afterHalt: car.tacticalManeuveringThisPhase, motion: tacticalArmorTargetMotion(car).id};
      });
      assert.equal(result.fieldNormal, 5);
      assert.equal(result.fieldManeuver, 3, 'манёвр по полю: 3 гекса вместо 5');
      assert.equal(result.roadNormal, 10);
      assert.equal(result.roadManeuver, 6, 'манёвр по дороге: 6 гексов вместо 10');
      assert.equal(result.locked, true, 'после начала движения манёвр не включить');
      assert.equal(result.lateEnable, false);
      assert.equal(result.vsManeuver.kind, 'vehicle');
      assert.ok(result.vsManeuver.logs.some(l => /цель маневрирует -3/.test(l)), JSON.stringify(result.vsManeuver.logs.slice(0, 12)));
      assert.match(result.vsManeuver.preview, /Цель маневрирует/);
      assert.ok(!result.vsStationary.logs.some(l => /маневрирует/.test(l)), 'по стоящей цели штрафа нет');
      assert.match(result.vsStationary.preview, /Цель стоит/);
      assert.ok(result.vsStationary.logs.some(l => /TN=4/.test(l)) && result.vsManeuver.logs.some(l => /TN=5/.test(l)), 'стоит 4+, движется/маневрирует 5+');
      assert.match(result.panel, /маневрирует \(5\+ и −3\)/);
      assert.match(result.panel, /прервёт манёвр/);
      assert.equal(result.afterHalt, false, 'остановка прерывает манёвр');
      assert.equal(result.motion, 'moving');

      assert.deepEqual(errors, [], errors.join('\n'));
      await browser.close(); browser = null;
      console.log(`PASS v13.230 ${viewport.width}: maneuver reach ×2/3, real gun shot −3 vs maneuvering target only, TN 4/5, pre-move toggle lock, halt ends the maneuver.`);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
