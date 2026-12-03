'use strict';
// v13.227: поштучные ДОТ/ПТО/миномёты/техника, расстановка противника кнопкой «📍»
// и кликом по гексу (с проверкой местности), атака без окна подтверждения,
// наведение держится между фазами, уведомление о победе в одиночном бою,
// активный ИИ (выдвижение без видимых целей).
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
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block'}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.type() === 'prompt' ? d.accept('10:30') : d.accept());
      await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; });
      await page.locator('#btnNewBattleMenu').click();
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));

      // 1. Поштучный каталог: ДОТ, ПТО, миномёт 82 мм, техника — по одной карточке.
      const beve = await page.evaluate(() => battleBuilderCatalog('BeVe').filter(u => u.single).map(u => ({type: u.type, n: u.squads.length})));
      for (const type of ['dots', 'at_battery', 'mortar_battery', 'armored_vehicle_platoon'])
        assert.ok(beve.some(u => u.type === type), 'BeVe single ' + type);
      assert.ok(beve.every(u => u.n === 1));
      assert.equal(await page.evaluate(() => battleBuilderCatalog('BeVe').filter(u => u.type === 'dots').length), 2, 'два ДОТа — две карточки');
      await page.locator('#battleBuilderSearch').fill('Миномет');
      await page.waitForFunction(() => document.querySelectorAll('#battleBuilderCatalog article').length >= 3);
      assert.match(await page.locator('#battleBuilderCatalog article').first().innerText(), /1 расчёт/);
      const before = await page.evaluate(() => appData.squads.length);
      await page.locator('#battleBuilderCatalog article').first().getByRole('button', {name: 'Добавить (поштучно)'}).click();
      assert.equal(await page.evaluate(() => appData.squads.length), before + 1, 'добавлен ровно один миномёт');
      await page.locator('#battleBuilderSearch').fill('');

      // Состав: взвод игрока + одна машина противника поштучно + взвод противника.
      await page.evaluate(async () => {
        const r = await fetch('maps/высота_142.json'); const m = await r.json();
        standaloneApplyTerrain(m.grid || m.currentMap.grid, 'maps/высота_142.json', m.baseHexSize, m.zoomLevel);
        battleBuilderAdd(battleBuilderCatalog('BeVe').find(u => isCardSelectableOpUnit(u)), 'player');
        const tanks = battleBuilderCatalog('A.I.R.F.').filter(u => u.type === 'tank_platoon');
        battleBuilderAdd(tanks[0], 'enemy');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'infantry_platoon'), 'enemy');
        openTab(null, 'mapTab'); refreshPlayerInterface(); renderStandaloneSetupPanel();
      });
      assert.equal(await page.evaluate(() => appData.map.enemySquads.filter(s => s.armor).length), 1, 'одна машина, не весь взвод');

      // 2. Расстановка противника из панели подготовки.
      const placeButtons = page.locator('#standaloneEnemyRoster [data-battle-place-enemy]');
      assert.equal(await placeButtons.count(), await page.evaluate(() => appData.map.enemySquads.length));
      await placeButtons.first().scrollIntoViewIfNeeded();
      await placeButtons.first().click();
      assert.equal(await page.evaluate(() => appData.map.mode), 'placeEnemy');
      assert.equal(await page.evaluate(() => appData.map.placementEnemyIdx), 0);
      // вода непроходима — отказ; затем обычный гекс — успех
      const placed = await page.evaluate(() => {
        appData.map.grid['10,5'].type = 'water';
        handleHexAction('10,5', null);
        const refused = !(appData.map.grid['10,5'].enemySquadIds || []).includes(0);
        const msg = document.getElementById('mapInfo').textContent;
        handleHexAction('10,7', null);
        return {refused, msg, ok: (appData.map.grid['10,7'].enemySquadIds || []).includes(0), next: appData.map.placementEnemyIdx};
      });
      assert.ok(placed.refused, 'вода отклонена'); assert.match(placed.msg, /не может/);
      assert.ok(placed.ok, 'противник поставлен кликом по гексу');
      assert.equal(placed.next, 1, 'далее выбран следующий неразмещённый отряд');
      assert.match(await page.locator('#standaloneEnemyRoster').innerText(), /гекс 10,7/);

      // Остальных расставляет ИИ: никогда на непроходимую местность.
      const auto = await page.evaluate(() => {
        standaloneSetupState().attackerSide = 'player';
        standaloneAutoPlaceEnemy();
        const g = appData.map.grid;
        return appData.map.enemySquads.map((s, i) => { const p = getBattleSquadHex(g, i, true); return p && {key: p.key, blocked: standaloneTerrainBlockReason(s, p.key)}; });
      });
      assert.ok(auto.every(p => p && !p.blocked), JSON.stringify(auto));
      assert.ok(await page.evaluate(() => appData.map.enemySquads.filter((s, i) => { const p = getBattleSquadHex(appData.map.grid, i, true); return p && ['trenches', 'forest'].includes(appData.map.grid[p.key].type); }).length >= 3), 'оборона в окопах/лесу');

      await page.evaluate(() => standaloneStartBattle());
      assert.equal(await page.evaluate(() => getTacticalActiveSide()), 'player');

      // 4. Атака без окна подтверждения.
      const attack = await page.evaluate(() => {
        const g = appData.map.grid;
        const idx = appData.squads.findIndex(s => !s.armor && !(s.crewInstances || []).length && Number(s.ammoSmall) > 0 && (s.fighters || []).length >= 3);
        const own = getBattleSquadHex(g, idx, false);
        const foeIdx = appData.map.enemySquads.findIndex(s => !s.armor);
        const foePos = getBattleSquadHex(g, foeIdx, true);
        // ставим цель рядом и делаем её видимой
        g[foePos.key].enemySquadIds = g[foePos.key].enemySquadIds.filter(i => i !== foeIdx);
        const near = getHexNeighbors(own.key).find(k => g[k] && !(g[k].squadIds || []).length && !(g[k].enemySquadIds || []).length && g[k].type !== 'water');
        g[near].enemySquadIds.push(foeIdx); appData.map.enemySquads[foeIdx].hexPos = near.split(',').map(Number);
        const foe = appData.map.enemySquads[foeIdx]; foe.detected = true; foe.hidden = false;
        tacticalEnemyHexVisibleNow = () => true;
        selectSquad(idx); appData.map.selectedMoveSquadIdx = idx;
        const ap = getAP(idx), ammo = appData.squads[idx].ammoSmall;
        mapAction('smallArms');
        const model = buildMapAttackPreview(idx, foeIdx, 'smallArms');
        mapPreviewTarget(foeIdx);
        return {reasons: model.reasons, ap, after: getAP(idx), ammo, ammoAfter: appData.squads[idx].ammoSmall,
          dialog: !!document.getElementById('attackPreviewDialog')?.open};
      });
      assert.equal(attack.dialog, false, 'окно «Перед атакой» не открывается: ' + JSON.stringify(attack.reasons));
      assert.ok(attack.after < attack.ap, 'атака сразу потратила ОД');
      assert.ok(attack.ammoAfter < attack.ammo, 'и патроны');

      // 3. Наведение держится между фазами.
      const aim = await page.evaluate(() => {
        const g = appData.map.grid;
        const tank = {name: 'Тестовый танк', faction: 'BeVe', armor: {front: 20, side: 15, rear: 10, turret: 20}, facing: 'e', fighters: [{name: 'Экипаж', hp: 3, maxHp: 3}], crewInstances: []};
        appData.squads.push(tank); const idx = appData.squads.length - 1;
        actionPoints[idx] = {ap: 6, maxAp: 6};
        const key = Object.keys(g).find(k => !(g[k].squadIds || []).length && !(g[k].enemySquadIds || []).length && ['grass', 'road'].includes(g[k].type) && Number(k.split(',')[0]) <= 3);
        g[key].squadIds.push(idx); tank.hexPos = key.split(',').map(Number);
        const aimKey = getHexNeighbors(getHexNeighbors(key)[0])[0];
        tank.vehicleAim = {hexKey: aimKey, fromKey: key, bonus: 1};
        resetAP(); resetAP();
        return {kept: !!tank.vehicleAim, active: tacticalVehicleAimActive(tank), zones: tacticalAimOverlayZones().length};
      });
      assert.deepEqual(aim, {kept: true, active: true, zones: 1}, 'наведение и подсветка сохраняются в новой фазе');

      // 5. Победа: все враги выведены из боя → уведомление и «Завершить бой».
      await page.evaluate(() => {
        appData.map.enemySquads.forEach((s, i) => { if (i === 0) s.isSurrendered = true; else if (i === 1) s.isRetreated = true; else s.isDestroyed = true; });
        updateTacticalTurnUI();
      });
      const dlg = page.locator('#standaloneVictoryDialog');
      assert.ok(await dlg.isVisible(), 'уведомление о победе');
      assert.match(await dlg.innerText(), /Победа!/);
      assert.match(await dlg.innerText(), /сдалось 1, бежало 1/);
      const box = await dlg.boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= viewport.width && box.y >= 0 && box.y + box.height <= viewport.height, 'окно в пределах экрана');
      await page.locator('#standaloneVictoryStay').click();
      assert.ok(await page.locator('#btnFinishStandaloneBattle').isVisible() || viewport.width < 640, 'кнопка «🏆 Завершить бой» на панели');
      await page.evaluate(() => updateTacticalTurnUI());
      assert.equal(await dlg.isVisible(), false, 'уведомление не повторяется');
      await page.evaluate(() => standaloneFinishBattle());
      assert.ok(await page.locator('#mainMenu').isVisible(), 'выход в меню');
      assert.equal(await page.evaluate(() => continueMenuTarget()), null, 'завершённый бой не предлагается в «Продолжить»');

      // 2b. Активный ИИ: атакующий без видимых целей двигается.
      await page.evaluate(() => { selectedFaction = 'BeVe'; });
      await page.locator('#btnNewBattleMenu').click();
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
      await page.evaluate(async () => {
        const r = await fetch('maps/высота_142.json'); const m = await r.json();
        standaloneApplyTerrain(m.grid || m.currentMap.grid, 'maps/высота_142.json', m.baseHexSize, m.zoomLevel);
        battleBuilderAdd(battleBuilderCatalog('BeVe').find(u => isCardSelectableOpUnit(u)), 'player');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'infantry_platoon'), 'enemy');
        openTab(null, 'mapTab'); refreshPlayerInterface(); renderStandaloneSetupPanel();
        standaloneSetupState().attackerSide = 'enemy';
        window.__aiLog = []; const ol = window.log; window.log = function (msg) { window.__aiLog.push(String(msg)); return ol.apply(this, arguments); };
        appData.map.enemySquads.forEach(s => { s.camouflaged = false; });
        currentTurn = 3; appData.currentTurn = 3;
        standaloneStartBattle();
      });
      await page.waitForFunction(() => getTacticalActiveSide() === 'player' && !window.tacticalEnemyAI.isPhaseRunning(), null, {timeout: 30000});
      const aiLog = await page.evaluate(() => window.__aiLog.join('\n'));
      const summary = aiLog.match(/перемещений (\d+)/);
      assert.ok(summary && Number(summary[1]) > 0, 'ИИ выдвигается без видимых целей:\n' + aiLog.slice(-800));

      assert.deepEqual(errors, [], errors.join('\n'));
      await browser.close(); browser = null;
      console.log(`PASS v13.227 ${viewport.width}: single DOT/AT/mortar/vehicle cards, enemy placement by button+hex with terrain check, AI cover deployment, no attack confirmation, aim kept across phases, standalone victory, AI advance.`);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
