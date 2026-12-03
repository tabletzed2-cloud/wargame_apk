'use strict';
// v13.228: одиночный бой — расставленный противник виден до старта, затем туман
// войны; ИИ-атакующий везёт пехоту на БТР и высаживает её; танк ИИ стреляет из
// пушки в каждой своей фазе и разворачивается лбом к противотанковой угрозе.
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
  const newBattle = async (page, build) => {
    await page.goto(url, {waitUntil: 'load'});
    // предыдущий бой этого прогона продолжился бы после перезагрузки — начинаем новый
    await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
    await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
    await page.evaluate(build);
  };
  const waitPlayer = page => page.waitForFunction(() => getTacticalActiveSide() === 'player' && !window.tacticalEnemyAI.isPhaseRunning(), null, {timeout: 20000});
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block'}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.type() === 'prompt' ? d.accept('10:30') : d.accept());

      // 1+4. Расстановка: противник на карте виден; после старта — туман войны.
      await newBattle(page, async () => {
        const r = await fetch('maps/высота_142.json'); const m = await r.json();
        standaloneApplyTerrain(m.grid || m.currentMap.grid, 'maps/высота_142.json', m.baseHexSize, m.zoomLevel);
        battleBuilderAdd(battleBuilderCatalog('BeVe').find(u => isCardSelectableOpUnit(u)), 'player');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'infantry_platoon'), 'enemy');
        openTab(null, 'mapTab'); refreshPlayerInterface(); renderStandaloneSetupPanel();
        standaloneSetupState().attackerSide = 'player';
        standaloneAutoPlaceEnemy();
        window.__tacticalSquadIconCenters = {}; redrawMap();
      });
      const setup = await page.evaluate(() => ({fog: tacticalFogIsActive(), placed: appData.map.enemySquads.filter((s, i) => getBattleSquadHex(appData.map.grid, i, true)).length,
        drawn: Object.keys(window.__tacticalSquadIconCenters).filter(k => k.startsWith('enemy:')).length, detected: appData.map.enemySquads.filter(s => s.detected).length}));
      assert.equal(setup.fog, false, 'расстановка — без тумана');
      assert.ok(setup.placed > 0 && setup.drawn === setup.placed, `все расставленные отряды противника нарисованы: ${JSON.stringify(setup)}`);
      const battle = await page.evaluate(() => {
        standaloneStartBattle();
        // Один вражеский отряд — далеко за пределами обзора игрока.
        const g = appData.map.grid, visible = buildTacticalVisibleHexes();
        const hiddenKey = Object.keys(g).find(k => !visible.has(k) && !(g[k].squadIds || []).length && !(g[k].enemySquadIds || []).length && g[k].type !== 'water');
        const idx = 0, from = getBattleSquadHex(g, idx, true);
        g[from.key].enemySquadIds = g[from.key].enemySquadIds.filter(i => i !== idx);
        g[hiddenKey].enemySquadIds.push(idx); appData.map.enemySquads[idx].hexPos = hiddenKey.split(',').map(Number);
        window.__tacticalSquadIconCenters = {}; redrawMap();
        return {fog: tacticalFogIsActive(), visible: visible.size, total: Object.keys(g).length, hiddenKey,
          drawnHidden: Object.keys(window.__tacticalSquadIconCenters).some(k => k === `enemy:${hiddenKey}:${idx}`),
          targetable: window.tacticalEnemyHexVisibleNow(hiddenKey), allDetected: appData.map.enemySquads.every(s => s.detected)};
      });
      assert.equal(battle.fog, true, 'после «Начать бой» включён туман войны');
      assert.ok(battle.hiddenKey && battle.visible < battle.total, 'часть карты вне обзора');
      assert.equal(battle.drawnHidden, false, 'противник вне обзора не рисуется');
      assert.equal(battle.targetable, false, 'и не выбирается целью');
      assert.equal(battle.allDetected, true, 'обнаружение как в кампании — туман решает видимость');

      // 2. ИИ-атакующий везёт пехоту на БТР и высаживает её.
      await newBattle(page, async () => {
        const r = await fetch('maps/высота_142.json'); const m = await r.json();
        standaloneApplyTerrain(m.grid || m.currentMap.grid, 'maps/высота_142.json', m.baseHexSize, m.zoomLevel);
        battleBuilderAdd(battleBuilderCatalog('BeVe').find(u => isCardSelectableOpUnit(u)), 'player');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'infantry_platoon'), 'enemy');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'btr_platoon'), 'enemy');
        openTab(null, 'mapTab'); refreshPlayerInterface();
        Object.assign(standaloneSetupState(), {attackerSide: 'enemy', entryDirs: ['E']});
        window.__aiLog = []; const ol = window.log; window.log = function (m) { window.__aiLog.push(String(m)); return ol.apply(this, arguments); };
        standaloneStartBattle();
      });
      const boarded = await page.evaluate(() => {
        const btr = appData.map.enemySquads.find(s => /БТР/.test(s.name));
        return {passengers: tacticalBtrPassengerIndices(btr), hidden: tacticalBtrPassengerIndices(btr).every(i => appData.map.enemySquads[i].hidden && !getBattleSquadHex(appData.map.grid, i, true))};
      });
      assert.ok(boarded.passengers.length >= 1 && boarded.hidden, 'ИИ посадил пехоту в БТР перед боем: ' + JSON.stringify(boarded));
      await waitPlayer(page);
      for (let i = 0; i < 8; i++) {
        const left = await page.evaluate(() => tacticalBtrPassengerIndices(appData.map.enemySquads.find(s => /БТР/.test(s.name))).length);
        if (!left) break;
        await page.evaluate(() => nextTurn());
        await waitPlayer(page);
      }
      const unloaded = await page.evaluate(ids => ({left: tacticalBtrPassengerIndices(appData.map.enemySquads.find(s => /БТР/.test(s.name))).length,
        onMap: ids.every(i => !!getBattleSquadHex(appData.map.grid, i, true) && !appData.map.enemySquads[i].hidden),
        btrMoved: window.__aiLog.some(l => /БТР Llanero.*переместился/.test(l)), log: window.__aiLog.filter(l => /🚌/.test(l))}), boarded.passengers);
      assert.equal(unloaded.left, 0, 'десант высажен');
      assert.ok(unloaded.onMap, 'высаженные отряды на карте');
      assert.ok(unloaded.btrMoved, 'БТР вёз десант по карте');

      // 3. Танк ИИ стреляет из пушки в каждой своей фазе и разворачивается к угрозе.
      await newBattle(page, async () => {
        battleBuilderAdd(battleBuilderCatalog('BeVe').find(u => u.type === 'armored_vehicle_platoon'), 'player');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'tank_platoon'), 'enemy');
        openTab(null, 'mapTab'); refreshPlayerInterface();
        standaloneSetupState().attackerSide = 'player';
        const g = appData.map.grid;
        Object.values(g).forEach(c => { c.type = 'grass'; c.level = 0; c.squadIds = []; c.enemySquadIds = []; });
        const car = appData.squads[0];
        car.armor = {front: 999, side: 999, rear: 999, turret: 999}; // цель переживает обстрел
        g['3,7'].squadIds = [0]; car.hexPos = [3, 7];
        const tank = appData.map.enemySquads[0];
        g['9,7'].enemySquadIds = [0]; tank.hexPos = [9, 7]; tank.facing = 'e';
        window.__aiLog = []; const ol = window.log; window.log = function (m) { window.__aiLog.push(String(m)); return ol.apply(this, arguments); };
        standaloneStartBattle();
      });
      const shotsPerPhase = [];
      for (let i = 0; i < 3; i++) {
        await page.evaluate(() => { window.__aiLog.length = 0; appData.squads[0].detected = true; nextTurn(); });
        await waitPlayer(page);
        shotsPerPhase.push(await page.evaluate(() => window.__aiLog.filter(l => /^45-мм 53К танковая: расчёт/.test(l)).length));
      }
      assert.ok(shotsPerPhase.every(n => n >= 1), 'пушка танка ИИ стреляет в каждой фазе: ' + JSON.stringify(shotsPerPhase));
      const facing = await page.evaluate(() => ({dir: vehicleFacingDir(appData.map.enemySquads[0]),
        inFront: tacticalHexInFireSector(getBattleSquadHex(appData.map.grid, 0, true).key, getBattleSquadHex(appData.map.grid, 0, false).key, vehicleFacingDir(appData.map.enemySquads[0]), 120)}));
      assert.ok(facing.inFront, 'танк ИИ развернулся лбом к бронеавтомобилю: ' + JSON.stringify(facing));

      assert.deepEqual(errors, [], errors.join('\n'));
      await browser.close(); browser = null;
      console.log(`PASS v13.228 ${viewport.width}: placed enemies drawn during setup, standalone fog of war after start, AI BTR transport and unload, AI tank gun every phase, AI armour faces the AT threat.`);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
