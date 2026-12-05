'use strict';
// v13.231: ДОТ в реальном браузере — 2 ОД наблюдения, бинокль за 1 ОД, ракета за
// 1 ОД только ночью (днём кнопка неактивна с причиной), 3 ракеты на бой, маскировки
// нет; вражеский ДОТ ночью пускает ракету в фазе ИИ, днём — нет.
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
        appData._tacticalMoraleStandaloneBattleId = 'dot-test-1';
        appData.currentTime = 12 * 60;
        const dot = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => s.name === 'ДОТ Van Hees')));
        assignUniqueCrewKeys(dot); dot.hexPos = [3, 5]; dot.flares = 0;
        const foeDot = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => s.name === 'ДОТ Bosh')));
        assignUniqueCrewKeys(foeDot); foeDot.hexPos = [12, 5]; foeDot.flares = 0; foeDot.detected = true;
        appData.squads = [dot];
        appData.map = {grid: {}, centers: [], mode: 'move', zoomLevel: 1, baseHexSize: 20, enemySquads: [foeDot], selectedMoveSquadIdx: 0, activeSide: 'player', mapSize: 20};
        for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) appData.map.grid[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []};
        appData.map.grid['3,5'].squadIds = [0]; appData.map.grid['3,5'].type = 'forest'; appData.map.grid['12,5'].enemySquadIds = [0];
        appData.modifiers = [];
        currentSquad = dot; currentSquadIndex = 0; actionPoints = {};
        document.getElementById('standaloneSetupPanel').style.display = 'none'; showHexEditorMapTab(); initMap();
        resetAP(); selectSquad(0); updateUI(); renderMapActionPanel(); redrawMap(); refreshPlayerInterface();
        const panelText = () => document.getElementById('battleMapActionPanel').innerText;
        const flareBtn = () => Array.from(document.querySelectorAll('#battleMapActionPanel button')).find(b => /Осветительная ракета/.test(b.textContent));
        const day = {ap: getAP(0), max: actionPoints[0].maxAp, flares: dot.flares, panel: panelText(),
          flareDisabled: !!(flareBtn() && flareBtn().disabled), flareText: flareBtn() && flareBtn().textContent,
          binoculars: Array.from(document.querySelectorAll('#battleMapActionPanel button')).some(b => /Бинокль/.test(b.textContent)),
          camouflage: tacticalCanCamouflage(dot), reach: Object.keys(calculateReachableHexes(dot, '3,5', getAP(0), false)).length};
        // Днём ракета не уходит даже прямым вызовом
        fireFlare();
        const dayAfter = {flares: dot.flares, ap: getAP(0)};
        // Ночь
        appData.modifiers = [{name: 'Ночь', active: true}];
        renderMapActionPanel();
        const nightBtn = flareBtn();
        const night = {disabled: !!(nightBtn && nightBtn.disabled)};
        nightBtn.click();
        night.flares = dot.flares; night.ap = getAP(0); night.lit = tacticalIlluminationActive(currentTurn);
        // Вторая ракета в той же фазе — нельзя (одна за фазу)
        actionPoints[0].ap = 4; fireFlare();
        night.secondFlares = dot.flares;
        // Бинокль за оставшийся 1 ОД
        actionPoints[0].ap = 2;
        mapBeginBinoculars();
        mapHexClickDuringBinoculars('8,5');
        night.binocAp = getAP(0);
        // Нового комплекта в том же бою нет
        resetAP();
        night.flaresAfterReset = dot.flares; night.apAfterReset = getAP(0);

        // ИИ: вражеский ДОТ. Сбрасываем свет игрока, игрок не обнаружен.
        appData.flareActive = false; appData.map.illuminationFlare = null; appData.flareExpiresTurn = 0;
        currentTurn = 4; dot.detected = false; dot.hidden = true;
        appData.map.activeSide = 'enemy';
        appData.modifiers = [];
        resetTacticalEnemyPhaseAP();
        const aiDay = {flare: tacticalDotAIFlare(foeDot, 0), flares: foeDot.flares, ap: foeDot.tacticalAP};
        appData.modifiers = [{name: 'Ночь', active: true}];
        const aiNight = {diag: {lit: tacticalIlluminationActive(currentTurn), guard: tacticalFlarePhaseGuard(foeDot), side: getTacticalActiveSide(), block: tacticalFlareBlockReason(foeDot), allowed: tacticalActionAllowed(foeDot, 'utility', true, {side: 'enemy', ai: true, squad: foeDot, index: 0})},
          flare: tacticalDotAIFlare(foeDot, 0), flares: foeDot.flares, ap: foeDot.tacticalAP,
          lit: tacticalIlluminationActive(currentTurn), owner: appData.map.illuminationFlare && appData.map.illuminationFlare.owner};
        return {day, dayAfter, night, aiDay, aiNight};
      });
      const {day, dayAfter, night, aiDay, aiNight} = result;
      assert.equal(day.ap, 4, 'у ДОТа 2 ОД наблюдения');
      assert.equal(day.max, 4);
      assert.equal(day.flares, 3, '3 ракеты на бой');
      assert.match(day.panel, /ОД наблюдения/);
      assert.match(day.panel, /ДОТ неподвижен/);
      assert.equal(day.binoculars, true, 'бинокль есть');
      assert.equal(day.flareDisabled, true, 'днём ракета неактивна');
      assert.match(day.flareText, /только ночью/);
      assert.equal(day.camouflage, false, 'ДОТ не маскируется даже в лесу');
      assert.equal(day.reach, 0, 'ДОТ не двигается');
      assert.deepEqual(dayAfter, {flares: 3, ap: 4}, 'днём ракета и ОД не тратятся');
      assert.equal(night.disabled, false, 'ночью ракета доступна');
      assert.equal(night.flares, 2);
      assert.equal(night.ap, 2, 'ракета — 1 ОД');
      assert.equal(night.lit, true, 'свет горит');
      assert.equal(night.secondFlares, 2, 'вторая ракета в фазе — нельзя');
      assert.equal(night.binocAp, 0, 'бинокль — 1 ОД');
      assert.equal(night.flaresAfterReset, 2, 'в том же бою новые ракеты не выдаются');
      assert.equal(night.apAfterReset, 4);
      assert.equal(aiDay.flare, false, 'ИИ днём ракету не жжёт');
      assert.equal(aiDay.flares, 3);
      assert.equal(aiNight.flare, true, 'ИИ-ДОТ ночью пускает ракету ' + JSON.stringify(aiNight.diag));
      assert.equal(aiNight.flares, 2);
      assert.equal(aiNight.ap, 2);
      assert.equal(aiNight.lit, true);
      assert.equal(aiNight.owner, 'enemy');

      // Онлайн: движение/манёвр машины уходят сопернику — у него меткость по ней та же.
      const online = await page.evaluate(() => {
        appData.currentBattleId = 'local-other';
        const mkGrid = () => { const g = {}; for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) g[c + ',' + r] = {type: 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: []}; return g; };
        const tank = JSON.parse(JSON.stringify(SQUAD_TEMPLATES.find(s => /CL\/39/.test(s.name))));
        Object.assign(tank, {tacticalStationaryPhases: 0, tacticalManeuveringThisPhase: true, movedThisTurn: true});
        const g1 = mkGrid(); g1['2,2'].squadIds = [0];
        const sender = {id: 'A', hexKey: '5,5', playerSquads: [tank], enemySquads: [], tacticalMap: {grid: g1}, currentTurn: 3, activeSide: 'player'};
        const snap = onlineBattleSnapshot(sender);
        const receiver = {id: 'B', hexKey: '5,5', playerSquads: [], enemySquads: [], tacticalMap: {grid: mkGrid()}, onlineOppBattleId: 'A',
          currentTurn: 3, activeSide: 'enemy', onlineDmgOut: {}, onlineDmgIn: {}, onlineOppHpSeen: {}};
        onlineMergeOppBattle(receiver, Object.assign({}, snap, {status: 'active'}));
        const foe = receiver.enemySquads.find(s => s.name === tank.name);
        const first = foe && tacticalArmorTargetMotion(foe).id;
        // соперник встал на месте в следующей фазе
        Object.assign(tank, {tacticalStationaryPhases: 1, tacticalManeuveringThisPhase: false, movedThisTurn: false});
        onlineMergeOppBattle(receiver, Object.assign({}, onlineBattleSnapshot(sender), {status: 'active'}));
        const foe2 = receiver.enemySquads.find(s => s.name === tank.name);
        return {sent: {phases: snap.squads[0].tacticalStationaryPhases, man: snap.squads[0].tacticalManeuveringThisPhase, moved: snap.squads[0].movedThisTurn},
          first, second: foe2 && tacticalArmorTargetMotion(foe2).id, foeState: foe2 && {p: foe2.tacticalStationaryPhases, m: foe2.tacticalManeuveringThisPhase, mv: foe2.movedThisTurn}};
      });
      assert.deepEqual(online.sent, {phases: 0, man: true, moved: true}, 'снимок содержит движение и манёвр');
      assert.equal(online.first, 'maneuvering', 'у соперника машина маневрирует');
      assert.equal(online.second, 'stationary', 'и встаёт, когда встала ' + JSON.stringify(online.foeState));

      assert.deepEqual(errors, [], errors.join('\n'));
      await browser.close(); browser = null;
      console.log(`PASS v13.231 ${viewport.width}: DOT 2 observation AP, binoculars 1 AP, night-only flares (3 per battle, 1 per phase), no camouflage/movement, AI DOT night flare; online vehicle motion sync.`);
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
