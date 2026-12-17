'use strict';
// v13.240 в реальном браузере — недочёты одиночного боя из плейтеста:
//  • кнопка «↪️ Маневрирование» техники видна в основной панели действий (не в свёрнутом блоке);
//  • при расстановке нажатие по гексу, где уже стоит отряд, ставит ВЫБРАННЫЙ отряд туда же
//    (несколько своих и несколько вражеских отрядов в одном гексе) — настоящими кликами по карте;
//  • ПТО не стреляет сквозь лес на линии огня (и игрок, и ИИ — через общий mapActionEvalTarget);
//  • днём соседний гекс на виду — обнаружение без броска, ночью — по-прежнему бросок;
//  • стрелявший отряд противника виден даже в тумане войны (красная рамка гекса до конца
//    следующей фазы игрока).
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
        battleBuilderAdd(own.find(u => /Landsverk 183 №1/.test(u.name)), 'player');
        battleBuilderAdd(own.find(u => /Расчёт ПТО №1/.test(u.name)), 'player');
        standaloneWizardGo('enemy');
        battleBuilderAdd(foe.find(u => u.type === 'infantry_platoon'), 'enemy');
        battleBuilderAdd(foe.find(u => /CL\/39 №1/.test(u.name)), 'enemy');
        standaloneWizardGo('map');
        // Ровное поле без укрытий — детерминированные линии видимости.
        Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
        standaloneWizardGo('placement');
        appData.map.attackerSide = 'player';
        const battle = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null;
        if (battle && battle.placement) battle.placement.phase = 'done';
      });
      await page.waitForFunction(() => standaloneWizardStep() === 'placement' && appData.map.mode === 'place');

      // ── 2. Несколько отрядов в одном гексе и выбор отряда кликом
      //    (v13.266, п.2): стопка кладётся значком из лотка И тапом по занятому
      //    гексу, когда выбран неразмещённый отряд; тап ИМЕННО по иконке (или при
      //    выбранном стоящем) — выбор стоящего отряда.
      assert.equal(await page.evaluate(() => appData.map.placementSquadIdx), 0);
      await tapHex(page, '6,6');
      assert.deepEqual(await page.evaluate(() => [appData.squads[0].hexPos, appData.map.placementSquadIdx]), [[6, 6], 1], await page.evaluate(() => document.getElementById('mapInfo').textContent + ' | mode=' + appData.map.mode));
      // Значок в лотке берёт отряд в руку (взводит укладку), тап по гексу кладёт.
      const tapChip = async () => page.evaluate(() => {
        const chip = document.querySelector('[data-battle-place-unit]');
        chip.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, clientX: 1, clientY: 1}));
        document.dispatchEvent(new PointerEvent('pointerup', {bubbles: true, clientX: 1, clientY: 1}));
      });
      await tapChip(); await page.waitForTimeout(150); await tapHex(page, '6,6');
      await tapChip(); await page.waitForTimeout(150); await tapHex(page, '6,6');
      assert.deepEqual(await page.evaluate(() => appData.map.grid['6,6'].squadIds.slice().sort()), [0, 1, 2], 'три своих отряда в одном гексе');
      // ⚡ v13.266 (п.2): выбран в списке неразмещённый отряд — тап по занятому
      //    гексу мимо иконок укладывает его стопкой (восстановлено по ТЗ).
      await page.waitForTimeout(500);
      await tapHex(page, '6,6');
      assert.equal(await page.evaluate(() => appData.map.grid['6,6'].squadIds.length), 4, 'тап уложил выбранного неразмещённого отряда');
      // Выбор стоящего: когда выбран уже стоящий на этом гексе — тап только выбирает.
      await page.evaluate(() => { appData.map.placementSquadIdx = 0; });
      await tapHex(page, '6,6');
      assert.equal(await page.evaluate(() => appData.map.grid['6,6'].squadIds.length), 4, 'тап по занятому гексу не добавил отряд');
      assert.ok(await page.evaluate(() => appData.map.grid['6,6'].squadIds.includes(appData.map.placementSquadIdx)), 'выбран отряд из этого гекса');
      assert.ok(await page.evaluate(() => appData.map.grid['6,6'].squadIds.includes(appData.map.placementSelectedIdx)), 'выбор запомнен для панели');
      // Перетаскивание стоящего отряда по-прежнему работает (переставляет его).
      const from = await hexPoint(page, '6,6'), to = await hexPoint(page, '7,9');
      const box = await page.locator('#gameMap').boundingBox();
      await page.locator('#gameMap').scrollIntoViewIfNeeded();
      const box2 = await page.locator('#gameMap').boundingBox();
      await page.mouse.move(box2.x + from.x, box2.y + from.y); await page.mouse.down();
      await page.mouse.move(box2.x + (from.x + to.x) / 2, box2.y + (from.y + to.y) / 2, {steps: 4});
      await page.mouse.move(box2.x + to.x, box2.y + to.y, {steps: 4}); await page.mouse.up();
      await page.waitForTimeout(120);
      assert(box, 'карта на экране');
      assert.equal(await page.evaluate(() => appData.map.grid['7,9'].squadIds.length), 1, 'перетаскивание переставило один отряд');
      assert.equal(await page.evaluate(() => appData.map.grid['6,6'].squadIds.length), 3);
      // Остальные свои — автоматически, затем противник: два вражеских отряда в один гекс.
      await page.evaluate(() => { const rest = standaloneWizardUnplaced('player'); rest.forEach((x, n) => { appData.map.placementSquadIdx = x.i; setMapMode('place'); handleHexAction(`${2 + (n % 4)},${14 + Math.floor(n / 4)}`, null); }); });
      await page.waitForFunction(() => appData.map.mode === 'placeEnemy');
      const firstFoe = await page.evaluate(() => appData.map.placementEnemyIdx);
      await tapHex(page, '13,6');
      const secondFoe = await page.evaluate(() => appData.map.placementEnemyIdx);
      assert.notEqual(secondFoe, firstFoe);
      // Укладка второго врага в тот же гекс — значком расстановки в панели (итерация 18).
      await page.evaluate(i => { const b = document.querySelector(`[data-battle-place-enemy="${i}"]`); if (b) b.click(); }, secondFoe);
      await page.waitForTimeout(150);
      await tapHex(page, '13,6');
      assert.deepEqual(await page.evaluate(() => appData.map.grid['13,6'].enemySquadIds.slice().sort((a, b) => a - b)), [firstFoe, secondFoe].sort((a, b) => a - b), 'два отряда противника в одном гексе');
      await page.locator('#standaloneSetupPanel .standalone-wizard-next[data-wizard-next="battle"]').click();
      await page.waitForFunction(() => appData._standaloneSetup && appData._standaloneSetup.started && document.body.classList.contains('standalone-live'));

      // Общие помощники для боевых сценариев.
      const ids = await page.evaluate(() => {
        window.isNightTime = () => false; appData.modifiers = (appData.modifiers || []).filter(m => m.name !== 'Ночь');
        appData.map.activeSide = 'player';
        window.__put = (side, idx, key) => {
          const g = appData.map.grid, field = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
          Object.values(g).forEach(c => { c[field] = (c[field] || []).filter(x => x !== idx); });
          g[key][field].push(idx);
          (side === 'enemy' ? appData.map.enemySquads : appData.squads)[idx].hexPos = key.split(',').map(Number);
        };
        const sq = appData.squads, foes = appData.map.enemySquads;
        return {
          car: sq.findIndex(s => s.armor), pto: sq.findIndex(s => /ПТО/.test(s.name)),
          inf: sq.findIndex(s => !s.armor && !/ПТО/.test(s.name) && !s.embarkedInBtr),
          tank: foes.findIndex(s => s.armor), foeInf: foes.findIndex(s => !s.armor)
        };
      });
      assert(Object.values(ids).every(i => i >= 0), JSON.stringify(ids));

      // ── 1. Манёвр техники — кнопка в основной панели действий.
      await page.evaluate(i => { mapSelectSquadOnMap(i); renderMapActionPanel(); refreshPlayerInterface(); }, ids.car);
      const maneuver = page.locator('#battleMapActionPanel .map-action-grid .map-maneuver-btn');
      assert.equal(await maneuver.count(), 1, 'кнопка манёвра в основной сетке действий');
      await maneuver.scrollIntoViewIfNeeded();
      assert(await maneuver.isVisible(), 'кнопка манёвра видна без раскрытия «Дополнительных действий»');
      assert.equal(await page.locator('#battleMapActionPanel details .map-maneuver-btn, #battleMapActionPanel details button:has-text("Маневрирование")').count(), 0, 'без дубля в свёрнутом блоке');
      assert.match(await maneuver.innerText(), /Маневрирование \(ход ×1,5, орудия врага −3\)/);
      await maneuver.click();
      assert.equal(await page.evaluate(i => !!appData.squads[i].tacticalManeuveringThisPhase, ids.car), true);
      assert.match(await page.locator('#battleMapActionPanel .map-maneuver-btn').innerText(), /ВКЛ/);
      await page.locator('#battleMapActionPanel .map-maneuver-btn').click();
      assert.equal(await page.evaluate(i => !!appData.squads[i].tacticalManeuveringThisPhase, ids.car), false, 'повторное нажатие выключает');

      // ── 3. ПТО и лес на линии огня.
      const los = await page.evaluate(({pto, tank}) => {
        __put('player', pto, '4,10'); __put('enemy', tank, '9,10');
        const foe = appData.map.enemySquads[tank]; foe.detected = true; foe.hidden = false;
        const def = mapActionDefById('vehicle'), ord = mapActionDefById('ordnance');
        appData.map.grid['6,10'].type = 'forest'; appData.map.grid['7,10'].type = 'forest';
        const blocked = mapActionEvalTarget(def, pto, tank, null, 'player');
        const blockedOrd = mapActionEvalTarget(ord, pto, tank, null, 'player');
        appData.map.grid['6,10'].type = 'grass'; appData.map.grid['7,10'].type = 'grass';
        appData.map.grid['9,10'].type = 'forest'; // цель на опушке — видна
        const edge = mapActionEvalTarget(def, pto, tank, null, 'player');
        appData.map.grid['9,10'].type = 'grass';
        const open = mapActionEvalTarget(def, pto, tank, null, 'player');
        return {blocked: blocked.reason, blockedOrd: blockedOrd.reason, edge: edge.reason, open: open.reason, openOk: open.ok};
      }, ids);
      assert.match(los.blocked, /нет линии огня: лес или высота/, JSON.stringify(los));
      assert.match(los.blockedOrd, /нет линии огня/, JSON.stringify(los));
      assert.doesNotMatch(los.edge || '', /линии огня/, 'цель на опушке доступна');
      assert.doesNotMatch(los.open || '', /линии огня/);
      // ИИ-орудие (через тот же диспетчер) тоже не стреляет сквозь лес.
      const aiLos = await page.evaluate(({pto, tank}) => {
        const atGunFoe = JSON.parse(JSON.stringify(appData.squads[pto]));
        atGunFoe.name = 'Расчёт ПТО противника'; atGunFoe.detected = true;
        appData.map.enemySquads.push(atGunFoe); const ai = appData.map.enemySquads.length - 1;
        __put('enemy', ai, '15,10'); __put('player', pto, '11,10');
        appData.squads[pto].detected = true; appData.squads[pto].hidden = false;
        appData.map.grid['13,10'].type = 'forest';
        const r = mapActionEvalTarget(mapActionDefById('ordnance'), ai, pto, null, 'enemy');
        appData.map.grid['13,10'].type = 'grass';
        appData.map.enemySquads.pop(); Object.values(appData.map.grid).forEach(c => { c.enemySquadIds = (c.enemySquadIds || []).filter(x => x !== ai); });
        return r.reason;
      }, ids);
      assert.match(aiLos, /нет линии огня/, 'ИИ: ПТО сквозь лес не стреляет');

      // ── 4а. Днём соседний гекс в окопе — обнаружение без броска; ночью — бросок.
      const det = await page.evaluate(({inf, foeInf}) => {
        __put('player', inf, '10,4'); __put('enemy', foeInf, '11,4');
        appData.map.grid['11,4'].type = 'trenches'; appData.map.grid['10,4'].type = 'trenches';
        const foe = appData.map.enemySquads[foeInf];
        const old = window.rollD10; window.rollD10 = () => 1;
        try {
          foe.detected = false; foe.noiseMarker = false; foe.movedThisTurn = false; foe.firedThisTurn = false; foe.actionsThisTurn = {};
          autoDetectOneSquad(foe, 'враг');
          const day = foe.detected;
          window.isNightTime = () => true;
          foe.detected = false;
          autoDetectOneSquad(foe, 'враг');
          const night = foe.detected;
          window.isNightTime = () => false;
          // Сближение днём: шаг в соседний гекс раскрывает отряд сразу.
          foe.detected = false; __put('player', inf, '9,4');
          appData.squads[inf].hexPos = [9, 4];
          __put('player', inf, '10,4');
          const contact = tacticalMovementContactChecks(appData.squads[inf]).detected;
          return {day, night, contact, log: document.getElementById('log').innerText.slice(-600)};
        } finally { window.rollD10 = old; }
      }, ids);
      assert.equal(det.day, true, 'днём соседний гекс на виду — обнаружен даже при d10=1');
      assert.equal(det.night, false, 'ночью — обычный бросок (d10=1 — не обнаружен)');
      assert.equal(det.contact, 1, 'шаг в соседний гекс днём — контакт');
      assert.match(det.log, /днём в соседнем гексе на виду — обнаружен/);

      // ── 4б. Стрелявший противник виден в тумане войны.
      const reveal = await page.evaluate(({car, tank, inf, pto, foeInf}) => {
        // Свои отряды далеко; танк в 7 гексах от броневика — дальше его обзора (5), но в дальности орудия.
        appData.squads.forEach((s, i) => { if (i !== car) __put('player', i, `${1 + (i % 3)},${15 + Math.floor(i / 3) % 5}`); });
        __put('enemy', foeInf, '1,1');
        __put('player', car, '8,12'); appData.squads[car].facing = 'w'; appData.squads[car].detected = true; appData.squads[car].hidden = false;
        __put('enemy', tank, '15,12');
        const foe = appData.map.enemySquads[tank];
        foe.detected = false; foe.hidden = false; foe.facing = 'w'; foe.actionsThisTurn = {}; foe.tacticalAP = 8; foe.movedThisTurn = false;
        const tankKey = '15,12';
        tacticalAimVehicleAtTarget(foe, '8,12'); // ⚡ v13.269: орудие — только по зоне наведения
        const before = window.tacticalEnemyHexVisibleNow(tankKey);
        appData.map.activeSide = 'enemy';
        let shot = null, result = null;
        try {
          shot = tacticalEnemyAI.selectShot(foe, tank);
          result = shot ? runTacticalAIAction(foe, shot.targetIndex != null ? shot.targetIndex : car, shot.id, shot.extra) : null;
        } finally { appData.map.activeSide = 'player'; }
        const item = (appData.map.reconRevealedHexes || []).find(x => x.key === tankKey && x.byFire);
        return {before, after: window.tacticalEnemyHexVisibleNow(tankKey), detected: foe.detected, item: !!item,
          expires: item && item.expiresTurn, turn: currentTurn, shot: shot && shot.id, ok: result && result.ok, reason: result && result.reason,
          log: document.getElementById('log').innerText.slice(-500)};
      }, ids);
      assert.equal(reveal.before, false, 'до выстрела танк в тумане войны: ' + JSON.stringify(reveal));
      assert.equal(reveal.ok, true, 'ИИ выстрелил: ' + JSON.stringify(reveal));
      assert.equal(reveal.detected, true);
      assert.equal(reveal.item, true, 'гекс стрелка открыт выстрелом');
      assert.equal(reveal.after, true, 'стрелок виден сквозь туман войны');
      assert.equal(reveal.expires, reveal.turn + 1, 'до конца следующей фазы игрока');
      assert.match(reveal.log, /Вспышки выстрелов выдали «/);

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.240 ${viewport.width}: maneuver button in the main action grid, several units per hex by tapping an occupied hex (own and enemy) with drag still working, AT gun blocked by forest on the line of fire (player and AI), daylight adjacent detection without a roll (night still rolls), enemy shooter revealed through fog of war.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
