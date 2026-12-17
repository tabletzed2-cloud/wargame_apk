'use strict';
// v13.235–v13.236 в реальном браузере:
//  • пулемёт машины: 2 урона только у выстрела с меткостью 10 в очереди со
//    скорострельностью 10 (все d10 = 10 → 20 урона; очередь 9 и меткость 10 → 9;
//    очередь 10 и меткость 9 → 10; все 9 → 9);
//  • подсказки (title) на панели машины: режим огня, как машину видят вражеские
//    орудия (манёвр, дистанция), станции оружия (очередь, спаренный, урон 2 на 10).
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
          players.forEach((s, i) => { if (s.hexPos && !s.hidden) appData.map.grid[s.hexPos.join(',')].squadIds.push(i); });
          enemies.forEach((s, i) => { if (s.hexPos && !s.hidden) appData.map.grid[s.hexPos.join(',')].enemySquadIds.push(i); });
          currentSquad = players[0]; currentSquadIndex = 0; actionPoints = {}; ensureAP(0); appData.modifiers = [];
          document.getElementById('standaloneSetupPanel').style.display = 'none'; showHexEditorMapTab(); initMap(); selectSquad(0); updateUI(); renderMapActionPanel(); redrawMap();
        };
        const withDice = (d10, d6, fn) => {
          const o10 = window.rollD10, o6 = window.rollD6, ol = window.log, logs = [];
          const q10 = Array.isArray(d10) ? d10.slice() : null; // [первый бросок, остальные…]
          window.rollD10 = () => q10 ? (q10.length > 1 ? q10.shift() : q10[0]) : d10; window.rollD6 = () => d6;
          window.log = function (m) { logs.push(String(m)); return ol.apply(this, arguments); };
          try { fn(); } finally { window.rollD10 = o10; window.rollD6 = o6; window.log = ol; }
          return logs;
        };
        const newPhase = s => { s.actionsThisTurn = {}; s.weaponShotCounts = {}; s.weaponShots = {}; resetAP(); s.movedThisTurn = false; };

        // ── 1b. Пулемёт машины: выпавшая 10 — 2 урона ──
        const mgTank = clone('Легкий танк CL/39 №1');
        Object.assign(mgTank, {hexPos: [1, 8], ammoOrdnance: 100, ammoSmall: 300, facing: 'e', turretFacing: 'e'});
        const mgTarget = clone('Пехотное отделение №1 Бельгийцы');
        Object.assign(mgTarget, {hexPos: [4, 8], detected: true, hidden: false, camouflaged: false});
        mgTarget.fighters.forEach(f => { f.hp = 1000; f.maxHp = 1000; }); mgTarget.currentMorale = mgTarget.baseMorale = 1000;
        setupMap([mgTank], [mgTarget]);
        tacticalAimVehicleAtTarget(mgTank, '4,8'); // ⚡ v13.269: спаренный стреляет только по зоне наведения
        const coax = mgTank.crewInstances.find(ci => ci.sectorRole === 'coax');
        const mgHp = () => mgTarget.fighters.reduce((a, f) => a + Math.max(0, f.hp), 0);
        const mgBurst = d10 => { newPhase(mgTank); const before = mgHp();
          const logs = withDice(d10, 1, () => { prepareTacticalVehicleWeaponAndFire(coax.uniqueKey, 'mg'); mapPickTarget(0); });
          return {lost: before - mgHp(), total: logs.find(l => /Всего выстрелов/.test(l)) || ''}; };
        const mg9 = mgBurst(9), mg10 = mgBurst(10);
        const burst9acc10 = mgBurst([9, 10]); // скорострельность 9, меткость 10 → по 1 урону
        const burst10acc9 = mgBurst([10, 9]); // скорострельность 10, меткость 9 → по 1 урону
        selectSquad(0); renderFieldVehiclePanel();
        const tips = {fire: (document.querySelector('#fieldVehiclePanel .armor-fire-mode') || {}).title || '',
          motion: (document.querySelector('#fieldVehiclePanel .armor-target-motion') || {}).title || '',
          station: [...document.querySelectorAll('#fieldVehiclePanel span[title]')].map(e => e.title).join(' | ')};

        return {mg9, mg10, burst9acc10, burst10acc9, tips};
      });
      assert.equal(result.mg9.lost, 9, 'пулемёт, d10=9: 9 попаданий по 1 урону ' + JSON.stringify(result.mg9));
      assert.equal(result.mg10.lost, 20, 'пулемёт, d10=10: 10 попаданий по 2 урона ' + JSON.stringify(result.mg10));
      assert.match(result.mg10.total, /из них 10 — очередь 10 и меткость 10, по 2 урона/);
      assert.equal(result.burst9acc10.lost, 9, 'очередь 9, меткость 10: по 1 урону ' + JSON.stringify(result.burst9acc10));
      assert.equal(result.burst10acc9.lost, 10, 'очередь 10, меткость 9: по 1 урону ' + JSON.stringify(result.burst10acc9));
      assert.match(result.tips.fire, /С ходу — орудие −3/);
      assert.match(result.tips.motion, /маневрирует — 5\+ и −3/);
      assert.match(result.tips.motion, /9–11: −1/);
      assert.match(result.tips.station, /Спаренный делит башню с орудием/);
      assert.match(result.tips.station, /Если скорострельность очереди выпала 10, выстрел с меткостью 10 — 2 урона/);

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.235 ${viewport.width}: vehicle MG: 2 damage only for accuracy 10 in a burst of 10; fire-mode, target-motion and weapon-station tooltips.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
