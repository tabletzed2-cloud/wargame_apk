'use strict';
// v13.233 в реальном браузере:
//  • пулемёт машины — очередь 1d10 (d10 = 7 → 7 выстрелов);
//  • спаренный пулемёт даёт одну очередь в фазе, когда стреляло орудие, если жив
//    весь расчёт башни; вторая очередь ждёт; выбит заряжающий — спаренный ждёт;
//  • дистанция стрельбы ПТО по танку: 2 гекса +2, 10 гексов −1; d10 = 1 — промах;
//  • открытая рубка БТР Llanero: бутылка КС и связка гранат ранят экипаж и десант
//    (бросок 7+ / 6+), огнемёт заливает рубку (4+); закрытый танк — экипаж цел.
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
      page.on('dialog', d => d.type() === 'prompt' ? d.accept('2') : d.accept());
      await page.goto(url, {waitUntil: 'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));

      const result = await page.evaluate(() => {
        appData.currentBattleId = null; appData.campaign.active = false; appData.campaign.activeBattles = []; inStandaloneBattle = true; currentTurn = 1;
        const clone = name => { const s = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(t => t.name === name))); assignUniqueCrewKeys(s); return s; };
        const setupMap = (players, enemies) => {
          appData.squads = players;
          appData.map = {grid: {}, centers: [], mode: 'move', zoomLevel: 1, baseHexSize: 20, enemySquads: enemies, selectedMoveSquadIdx: 0, activeSide: 'player', mapSize: 20};
          for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) appData.map.grid[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []};
          players.forEach((s, i) => { if (s.hexPos) appData.map.grid[s.hexPos.join(',')].squadIds.push(i); });
          enemies.forEach((s, i) => { if (s.hexPos && !s.hidden) appData.map.grid[s.hexPos.join(',')].enemySquadIds.push(i); });
          currentSquad = players[0]; currentSquadIndex = 0; actionPoints = {}; ensureAP(0); appData.modifiers = [];
          document.getElementById('standaloneSetupPanel').style.display = 'none'; showHexEditorMapTab(); initMap(); selectSquad(0); updateUI(); renderMapActionPanel(); redrawMap();
        };
        const withDice = (d10, d6, fn) => {
          const o10 = window.rollD10, o6 = window.rollD6, ol = window.log, logs = [];
          const q10 = Array.isArray(d10) ? d10.slice() : null;
          window.rollD10 = () => q10 ? (q10.length > 1 ? q10.shift() : q10[0]) : d10; window.rollD6 = () => d6;
          window.log = function (m) { logs.push(String(m)); return ol.apply(this, arguments); };
          try { fn(); } finally { window.rollD10 = o10; window.rollD6 = o6; window.log = ol; }
          return logs;
        };
        const newPhase = s => { s.actionsThisTurn = {}; s.weaponShotCounts = {}; s.weaponShots = {}; resetAP(); s.movedThisTurn = false; };
        const hard = s => { s.detected = true; s.hidden = false; s.camouflaged = false; s.fighters.forEach(f => { f.hp = 1000; f.maxHp = 1000; }); s.currentMorale = s.baseMorale = 1000; return s; };

        // ── 1–2. Танк: пулемёт 1d10 и спаренный после орудия ──
        const tank = clone('Легкий танк CL/39 №1');
        Object.assign(tank, {hexPos: [1, 5], ammoOrdnance: 100, ammoSmall: 300, facing: 'e', turretFacing: 'e', currentMorale: 14, baseMorale: 14});
        const inf = hard(clone('Пехотное отделение №1 Бельгийцы')); inf.hexPos = [5, 5];
        setupMap([tank], [inf]);
        tacticalAimVehicleAtTarget(tank, '5,5'); // ⚡ v13.269: орудие/спаренный — только по зоне наведения
        const coax = tank.crewInstances.find(ci => ci.sectorRole === 'coax');
        const gun = tank.crewInstances.find(ci => /53К/.test(ci.weaponName));
        newPhase(tank);
        const burstLogs = withDice([7, 1], 1, () => { prepareTacticalVehicleWeaponAndFire(coax.uniqueKey, 'mg'); mapPickTarget(0); });
        const burstShots = burstLogs.filter(l => /Hotchkiss танковый: d10=1 ->/.test(l)).length;

        newPhase(tank);
        withDice(5, 1, () => { prepareTacticalVehicleWeaponAndFire(gun.uniqueKey, 'at_gun'); mapPickTarget(0); });
        const gunFired = getWeaponShotCount(tank, gun.uniqueKey) > 0;
        let ammo = tank.ammoSmall;
        const coaxAfterGun = withDice([4, 1], 1, () => { prepareTacticalVehicleWeaponAndFire(coax.uniqueKey, 'mg'); mapPickTarget(0); });
        const coaxSpent = ammo - tank.ammoSmall;
        const secondReady = tacticalCrewStationReady(tank, coax);
        // заряжающий выбит — спаренный после орудия ждёт
        newPhase(tank);
        tank.fighters[2].hp = 0;
        withDice(5, 1, () => { prepareTacticalVehicleWeaponAndFire(gun.uniqueKey, 'at_gun'); mapPickTarget(0); });
        const shortCrew = tacticalCrewStationReady(tank, coax);
        tank.fighters[2].hp = 3;

        // ── 3. Дистанция ПТО по танку ──
        const pto = clone('Противотанковый расчёт №1');
        Object.assign(pto, {hexPos: [1, 5], ammoOrdnance: 100});
        const near = clone('Легкий танк CL/39 №2'), far = clone('Легкий танк CL/39 №3');
        [near, far].forEach(t => { t.detected = true; t.hidden = false; t.tacticalStationaryPhases = 2; t.facing = 'w'; });
        near.hexPos = [3, 5]; far.hexPos = [11, 5];
        setupMap([pto], [near, far]);
        const ptoShot = (idx, d10) => { newPhase(pto); return withDice(d10, 1, () => { mapAction('vehicle'); mapPickTarget(idx); }); };
        const nearLogs = ptoShot(0, 2), farLogs = ptoShot(1, 2), oneLogs = ptoShot(0, 1);

        // ── 4. Открытая рубка БТР Llanero с десантом ──
        const btr = clone('БТР Llanero №1');
        const desant = clone('Пехотное отделение №2 Бельгийцы');
        Object.assign(btr, {hexPos: [2, 5], detected: true, hidden: false, embarkedSquadIndex: 1, facing: 'w'});
        Object.assign(desant, {hidden: true, hexPos: null});
        const thrower = clone('Пехотное отделение №1 Бельгийцы');
        Object.assign(thrower, {hexPos: [1, 5], grenades: 20, effects: {molotov: true, flamethrower: {charges: 3}}});
        const closed = clone('Легкий танк CL/39 №4');
        Object.assign(closed, {hexPos: [1, 4], detected: true, hidden: false, facing: 'w'});
        setupMap([thrower], [btr, desant, closed]);
        const cabinHp = () => btr.fighters.concat(desant.fighters).reduce((a, f) => a + Math.max(0, f.hp), 0);
        const closedHp = () => closed.fighters.reduce((a, f) => a + Math.max(0, f.hp), 0);
        const step = (fn) => { newPhase(thrower); const before = cabinHp(); const logs = fn(); return {lost: before - cabinHp(), logs: logs.filter(l => /рубк|Итог|броня/.test(l))}; };
        const molotovMiss = step(() => withDice(6, 1, () => { mapAction('molotovThrow'); mapPickTarget(0); }));
        const molotovHit = step(() => withDice(7, 1, () => { mapAction('molotovThrow'); mapPickTarget(0); }));
        const satchel = step(() => withDice(7, 1, () => { mapAction('satchel', 2); mapPickTarget(0); }));
        const flame = step(() => withDice(4, 1, () => { useFlamethrower(); flamethrowerStrikeAtHex('2,5'); }));
        newPhase(thrower);
        const closedBefore = closedHp();
        const closedLogs = withDice(7, 1, () => { mapAction('molotovThrow'); mapPickTarget(2); });
        newPhase(thrower);
        const closedFlameLogs = withDice(4, 1, () => { useFlamethrower(); flamethrowerStrikeAtHex('1,4'); });
        return {
          burstShots, burstLog: burstLogs.filter(l => /очередь|Hotchkiss/.test(l)).slice(0, 4),
          gunFired, coaxSpent, coaxBlocked: coaxAfterGun.filter(l => /⛔/.test(l)), secondReady, shortCrew,
          near: nearLogs.filter(l => /Модификаторы|Попадание|Промах/.test(l)),
          far: farLogs.filter(l => /Модификаторы|Попадание|Промах/.test(l)),
          one: oneLogs.filter(l => /Попадание|Промах/.test(l)),
          molotovMiss, molotovHit, satchel, flame,
          closedLost: closedBefore - closedHp(), closedLogs: closedLogs.filter(l => /Итог/.test(l)),
          closedFlame: closedFlameLogs.filter(l => /закрытая броня|рубк/.test(l)), closedAfterFlame: closedBefore - closedHp()
        };
      });
      assert.equal(result.burstShots, 7, 'пулемёт машины: очередь d10 = 7 ' + JSON.stringify(result.burstLog));
      assert.ok(result.burstLog.some(l => /очередь d10=7/.test(l)), 'очередь видна в журнале');
      assert.ok(result.gunFired, 'орудие выстрелило');
      assert.ok(result.coaxSpent > 0, 'спаренный дал очередь после орудия ' + JSON.stringify(result.coaxBlocked));
      assert.deepEqual(result.coaxBlocked, []);
      assert.equal(result.secondReady.ok, false, 'вторая очередь спаренного ждёт');
      assert.match(result.secondReady.reason, /одну очередь/);
      assert.equal(result.shortCrew.ok, false, 'заряжающий выбит — спаренный ждёт');
      assert.match(result.shortCrew.reason, /неполный/);

      assert.ok(result.near.some(l => /дистанция 2 \+2/.test(l)), JSON.stringify(result.near));
      assert.ok(result.near.some(l => /✅/.test(l)), 'd10 = 2 вблизи — попадание ' + JSON.stringify(result.near));
      assert.ok(result.far.some(l => /дистанция 10 -1/.test(l)), JSON.stringify(result.far));
      assert.ok(!result.far.some(l => /✅/.test(l)), 'd10 = 2 на 10 гексах — промах ' + JSON.stringify(result.far));
      assert.ok(result.one.length && result.one.every(l => /❌ .*Промах \(d10=1/.test(l)), 'd10 = 1 — всегда промах ' + JSON.stringify(result.one));

      assert.equal(result.molotovMiss.lost, 0, 'бутылка: d10 = 6 — люди в рубке целы ' + JSON.stringify(result.molotovMiss.logs));
      assert.ok(result.molotovMiss.logs.some(l => /людей внутри не задел/.test(l)), JSON.stringify(result.molotovMiss.logs));
      assert.ok(result.molotovHit.lost >= 1 && result.molotovHit.lost <= 3, 'бутылка: d10 = 7 — d3 урона ' + JSON.stringify(result.molotovHit));
      assert.ok(result.satchel.lost >= 1 && result.satchel.lost <= 4, 'связка: d4 урона ' + JSON.stringify(result.satchel));
      assert.ok(result.flame.lost >= 2, 'огнемёт заливает рубку ' + JSON.stringify(result.flame));
      assert.ok(result.flame.logs.some(l => /Открытая рубка «БТР Llanero №1»: огнемёт/.test(l)), JSON.stringify(result.flame.logs));
      assert.equal(result.closedLost, 0, 'закрытый танк: бутылка экипаж не ранит');
      assert.ok(result.closedLogs.some(l => /закрытая машина — экипаж не задет/.test(l)), JSON.stringify(result.closedLogs));
      assert.equal(result.closedAfterFlame, 0, 'закрытый танк: огнемёт экипаж не ранит');
      assert.ok(result.closedFlame.some(l => /закрытая броня/.test(l)), JSON.stringify(result.closedFlame));

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.233 ${viewport.width}: vehicle MG 1d10, coax burst with the gun on a full turret crew, AT range +2/−1 and d10=1 miss, open-top molotov/satchel/flamethrower hit crew and desant, closed tank immune.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
