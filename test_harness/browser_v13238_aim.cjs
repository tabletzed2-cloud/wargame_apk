'use strict';
// v13.238 в реальном браузере:
//  • орудие машины: правый клик / долгое нажатие на кнопку — меню прицела
//    (Авто / Башня −1 / Корпус −1 / Ходовая −2); прицельный выстрел в корпус бьёт
//    в корпус и выбивает мехвода или курсового; обычный клик — авто (d6);
//  • снайпер: кнопка «по мехводу» только при видимой машине, 20 на d20 — мехвод
//    выбит; обычный снайперский выстрел по машине недоступен;
//  • связка по ДОТу: окно выбора части, 10 гранат, d10 5+ — выбранная амбразура.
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

      const setup = await page.evaluate(() => {
        appData.currentBattleId = null; appData.campaign.active = false; appData.campaign.activeBattles = []; inStandaloneBattle = true; currentTurn = 1;
        window.__clone = name => { const s = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(t => t.name === name))); assignUniqueCrewKeys(s); return s; };
        window.__setupMap = (players, enemies) => {
          appData.squads = players;
          appData.map = {grid: {}, centers: [], mode: 'move', zoomLevel: 1, baseHexSize: 20, enemySquads: enemies, selectedMoveSquadIdx: 0, activeSide: 'player', mapSize: 20};
          for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) appData.map.grid[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []};
          players.forEach((s, i) => { if (s.hexPos && !s.hidden) appData.map.grid[s.hexPos.join(',')].squadIds.push(i); });
          enemies.forEach((s, i) => { if (s.hexPos && !s.hidden) appData.map.grid[s.hexPos.join(',')].enemySquadIds.push(i); });
          currentSquad = players[0]; currentSquadIndex = 0; actionPoints = {}; ensureAP(0); appData.modifiers = [];
          document.getElementById('standaloneSetupPanel').style.display = 'none'; showHexEditorMapTab(); initMap(); selectSquad(0); updateUI(); renderMapActionPanel(); redrawMap();
        };
        const tank = __clone('Легкий танк CL/39 №1');
        Object.assign(tank, {hexPos: [1, 8], ammoOrdnance: 100, ammoSmall: 300, facing: 'e', turretFacing: 'e'});
        const target = __clone('Бронеавтомобиль Landsverk 183 №1');
        Object.assign(target, {hexPos: [3, 8], detected: true, hidden: false, camouflaged: false, armor: {front: 1, side: 1, rear: 1, turret: 1}});
        __setupMap([tank], [target]);
        tacticalAimVehicleAtTarget(tank, '3,8'); // ⚡ v13.269: орудие стреляет только по зоне наведения
        const btn = document.querySelector('#battleMapActionPanel button[data-aim-kind="gun"]');
        return {hasBtn: !!btn, title: btn ? btn.title : ''};
      });
      assert.ok(setup.hasBtn, 'у кнопки орудия есть меню прицела');
      assert.match(setup.title, /Долгое нажатие \/ правый клик — прицел/);
      // Правый клик (ПК) открывает меню.
      await page.click('#battleMapActionPanel button[data-aim-kind="gun"]', {button: 'right'});
      const menu = await page.evaluate(() => [...document.querySelectorAll('#mapAimMenu button')].map(b => b.dataset.aim + ':' + b.textContent));
      assert.equal(menu.length, 5, menu.join('\n'));
      assert.match(menu.join('\n'), /turret:🗼 Башня \(−1\)/);
      assert.match(menu.join('\n'), /track:⚙️ Ходовая \(−2\)/);
      await page.click('#mapAimMenu button[data-aim="hull"]');
      const aimed = await page.evaluate(() => {
        const pending = JSON.parse(JSON.stringify(appData.map.pendingMapAttack || null));
        const target = appData.map.enemySquads[0];
        const o10 = window.rollD10, o6 = window.rollD6, ol = window.log, logs = [];
        window.rollD10 = () => 10; window.rollD6 = () => 4; // d6 = 4 «башня» — но прицел в корпус
        window.log = function (m) { logs.push(String(m)); return ol.apply(this, arguments); };
        try { mapPickTarget(0); } finally { window.rollD10 = o10; window.rollD6 = o6; window.log = ol; }
        const dead = target.fighters.filter(f => f.hp <= 0).map(f => f.name);
        return {pending, logs, dead, menuGone: !document.getElementById('mapAimMenu')};
      });
      assert.equal(aimed.pending && aimed.pending.extra && aimed.pending.extra.aimLoc, 'hull', JSON.stringify(aimed.pending));
      assert.ok(aimed.menuGone);
      assert.ok(aimed.logs.some(l => /Модификаторы: .*прицел «Корпус» -1/.test(l)), aimed.logs.join('\n'));
      assert.ok(aimed.logs.some(l => /Локация: Корпус \(прицельно\)/.test(l)), aimed.logs.join('\n'));
      assert.ok(aimed.dead.length >= 1 && aimed.dead.every(n => /Механик|радист/.test(n)), JSON.stringify(aimed.dead));

      // Долгое нажатие (сенсор): pointerdown без отпускания → меню; следующий click подавлен.
      const longPress = await page.evaluate(async () => {
        const t = appData.map.enemySquads[0]; t.fighters.forEach(f => { f.hp = f.maxHp; }); t.isImmobilized = false; t.immobilizedByDriverLoss = false;
        const s = appData.squads[0]; s.actionsThisTurn = {}; s.weaponShotCounts = {}; s.weaponShots = {}; resetAP();
        appData.map.pendingMapAttack = null; renderMapActionPanel();
        const btn = document.querySelector('#battleMapActionPanel button[data-aim-kind="gun"]');
        btn.dispatchEvent(new PointerEvent('pointerdown', {pointerType: 'touch', bubbles: true, clientX: 50, clientY: 300}));
        await new Promise(r => setTimeout(r, 650));
        const opened = !!document.getElementById('mapAimMenu');
        btn.click(); // click после долгого нажатия не стреляет «авто»
        const pendingAfterClick = appData.map.pendingMapAttack;
        document.querySelector('#mapAimMenu button[data-aim="cancel"]').click();
        return {opened, pendingAfterClick: pendingAfterClick ? 1 : 0, closed: !document.getElementById('mapAimMenu')};
      });
      assert.deepEqual(longPress, {opened: true, pendingAfterClick: 0, closed: true});

      // Обычный клик — авто: локация из d6.
      const auto = await page.evaluate(() => {
        __mapAimSuppressUntil = 0;
        document.querySelector('#battleMapActionPanel button[data-aim-kind="gun"]').click();
        const pending = JSON.parse(JSON.stringify(appData.map.pendingMapAttack || null));
        const o10 = window.rollD10, o6 = window.rollD6, ol = window.log, logs = [];
        window.rollD10 = () => 10; window.rollD6 = () => 3;
        window.log = function (m) { logs.push(String(m)); return ol.apply(this, arguments); };
        try { mapPickTarget(0); } finally { window.rollD10 = o10; window.rollD6 = o6; window.log = ol; }
        return {pending, logs};
      });
      assert.equal(auto.pending.extra.aimLoc, undefined);
      assert.ok(auto.logs.some(l => /Локация: Гусеницы\./.test(l)), auto.logs.join('\n'));
      assert.ok(!auto.logs.some(l => /прицел «/.test(l)));

      // Снайпер по мехводу.
      const sniper = await page.evaluate(() => {
        const sn = __clone('Снайперское звено OIP №1');
        Object.assign(sn, {hexPos: [1, 8], ammoSmall: 30});
        const car = __clone('Бронеавтомобиль Landsverk 183 №1');
        Object.assign(car, {hexPos: [4, 8], detected: true, hidden: false, camouflaged: false});
        const inf = __clone('Пехотное отделение №1 Бельгийцы');
        Object.assign(inf, {hexPos: [4, 10], detected: true, hidden: false, camouflaged: false});
        __setupMap([sn], [car, inf]);
        const labels = [...document.querySelectorAll('#battleMapActionPanel button')].map(b => b.textContent);
        const sniperVsCar = mapActionEvalTarget(mapActionDefById('sniper'), 0, 0, null);
        const driverVsInf = mapActionEvalTarget(mapActionDefById('sniperDriver'), 0, 1, null);
        const prev = window.rollD20; window.rollD20 = () => 20;
        try { mapAction('sniperDriver'); mapPickTarget(0); } finally { window.rollD20 = prev; }
        const driver = car.fighters.find(f => /Механик/.test(f.name));
        // Без машин на карте кнопки нет.
        car.isDestroyed = true; appData.map.enemySquads = [inf]; renderMapActionPanel();
        const labelsNoCar = [...document.querySelectorAll('#battleMapActionPanel button')].map(b => b.textContent);
        return {hasBtn: labels.some(l => /Снайпер: по мехводу/.test(l)), sniperVsCar, driverVsInf, driverHp: driver.hp, immob: !!car.isImmobilized,
          others: car.fighters.filter(f => !/Механик/.test(f.name) && f.hp <= 0).length, noCarBtn: labelsNoCar.some(l => /по мехводу/.test(l))};
      });
      assert.equal(sniper.hasBtn, true);
      assert.equal(sniper.sniperVsCar.ok, false, 'обычный снайперский выстрел по машине недоступен');
      assert.equal(sniper.driverVsInf.ok, false, 'по мехводу — только по технике');
      assert.equal(sniper.driverHp, 0, 'd20 = 20 — мехвод выбит');
      assert.equal(sniper.immob, true);
      assert.equal(sniper.others, 0);
      assert.equal(sniper.noCarBtn, false);

      // Связка по ДОТу: окно выбора части.
      const satchel = await page.evaluate(() => {
        const inf = __clone('Пехотное отделение №1 Бельгийцы');
        Object.assign(inf, {hexPos: [5, 5], grenades: 12});
        const dot = __clone('ДОТ Bosh');
        Object.assign(dot, {hexPos: [6, 5], detected: true, hidden: false, camouflaged: false});
        __setupMap([inf], [dot]);
        mapAction('satchel'); mapPickTarget(0);
        const modal = document.getElementById('thermiteModal');
        const parts = [...document.querySelectorAll('#thermiteModalContent .satchel-dot-part')];
        const title = (document.querySelector('#thermiteModalContent h3') || {}).textContent || '';
        const grenadesBefore = inf.grenades;
        const embrasureBtn = parts.find(b => /Амбразура 2/.test(b.textContent));
        const o10 = window.rollD10; window.rollD10 = () => 5;
        try { embrasureBtn.click(); } finally { window.rollD10 = o10; }
        return {open: modal.classList.contains('active') || true, title, parts: parts.map(b => b.textContent), grenadesBefore, grenadesAfter: inf.grenades,
          status: dot.crewInstances.map(ci => ci.status || ''), closed: !modal.classList.contains('active'), outcome: (appData.map.lastAttackOutcome || {}).text || ''};
      });
      assert.match(satchel.title, /Связка гранат по ДОТу/);
      assert.ok(satchel.parts.some(p => /Дверь/.test(p)) && satchel.parts.some(p => /Отмена/.test(p)), satchel.parts.join('\n'));
      assert.equal(satchel.grenadesBefore, 12, 'до выбора части гранаты не тратятся');
      assert.equal(satchel.grenadesAfter, 2, '10 гранат');
      assert.equal(satchel.status[1], 'blinded', 'выведена выбранная амбразура 2: ' + satchel.status.join(','));
      assert.notEqual(satchel.status[0], 'blinded');
      assert.ok(satchel.closed);
      assert.match(satchel.outcome, /успех \(d10=5\)/);

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.238 ${viewport.width}: aim menu (right click / long press), aimed hull shot, auto d6, sniper driver shot, satchel ДОТ part picker.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
