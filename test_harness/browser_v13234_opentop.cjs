'use strict';
// v13.234 в реальном браузере:
//  • открытая рубка, сильный удар на 8+: бутылка КС 2d3, связка гранат 3d4
//    (на 7 — по-прежнему d3 и d4);
//  • ИИ: пехота с бутылками, связками и огнемётом бьёт первой машину с открытой
//    рубкой (БТР с десантом), а не закрытый танк рядом; огнемёт ИИ — по рубке;
//  • предпросмотр связки по БТР показывает «6+ — d4, на 8+ — 3d4»; панель машины —
//    свёрнутая справка «Правила бронетехники».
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
          window.rollD10 = () => d10; window.rollD6 = () => d6;
          window.log = function (m) { logs.push(String(m)); return ol.apply(this, arguments); };
          try { fn(); } finally { window.rollD10 = o10; window.rollD6 = o6; window.log = ol; }
          return logs;
        };
        const newPhase = s => { s.actionsThisTurn = {}; s.weaponShotCounts = {}; s.weaponShots = {}; resetAP(); s.movedThisTurn = false; };
        const bigCabin = (btr, desant) => {
          // после уничтожения машины десант высаживается — каждый бросок начинаем с полной рубки
          Object.assign(btr, {isDestroyed: false, embarkedSquadIndex: 1, hexPos: btr.hexPos || [2, 5]});
          Object.assign(desant, {isDestroyed: false, hidden: true, hexPos: null});
          btr.fighters.concat(desant.fighters).forEach(f => { f.hp = 3; f.maxHp = 3; f.isAway = false; });
        };

        // ── 1. Сильный удар на 8+ ──
        const btr = clone('БТР Llanero №1'), desant = clone('Пехотное отделение №2 Бельгийцы');
        Object.assign(btr, {hexPos: [2, 5], detected: true, hidden: false, embarkedSquadIndex: 1, facing: 'w'});
        Object.assign(desant, {hidden: true, hexPos: null});
        const thrower = clone('Пехотное отделение №1 Бельгийцы');
        Object.assign(thrower, {hexPos: [1, 5], grenades: 30, molotovBottles: 30, effects: {molotov: true}}); // ⚡ v13.272: бутылки — отдельный запас
        setupMap([thrower], [btr, desant]);
        const step = (d10, fn) => { bigCabin(btr, desant); btr.isDestroyed = false; desant.isDestroyed = false; thrower.grenades = 30; thrower.molotovBottles = 30; newPhase(thrower); // ⚡ v13.272: пополнение отдельного стока
          const logs = withDice(d10, 1, fn).filter(l => /Открытая рубка/.test(l));
          // урон рубки — по строке лога: при уничтожении машины гибнут все, это другое правило
          return {lost: logs.reduce((a, l) => a + (Number((l.match(/— урон (\d+)/) || [])[1]) || 0), 0), logs}; };
        const runs = {molotov7: [], molotov8: [], satchel7: [], satchel9: []};
        for (let i = 0; i < 12; i++) {
          runs.molotov7.push(step(7, () => { mapAction('molotovThrow'); mapPickTarget(0); }));
          runs.molotov8.push(step(8, () => { mapAction('molotovThrow'); mapPickTarget(0); }));
          runs.satchel7.push(step(7, () => { mapAction('satchel', 2); mapPickTarget(0); }));
          runs.satchel9.push(step(9, () => { mapAction('satchel', 2); mapPickTarget(0); }));
        }
        bigCabin(btr, desant); btr.isDestroyed = false; desant.isDestroyed = false; thrower.grenades = 30; newPhase(thrower);
        const preview = buildMapAttackPreview(0, 0, 'satchel', 2);
        const previewFacts = preview ? (preview.facts || []).join(' | ') + ' || ' + (preview.reasons || []).join(' | ') : 'нет предпросмотра';
        const range = list => ({all: list.map(x => x.lost).join(','), min: Math.min(...list.map(x => x.lost)), max: Math.max(...list.map(x => x.lost)), log: list[0].logs[0] || ''});

        // ── 2. ИИ выбирает машину с открытой рубкой ──
        const pBtr = clone('БТР Llanero №2'), pDesant = clone('Пехотное отделение №1 Бельгийцы'), pTank = clone('Легкий танк CL/39 №1');
        Object.assign(pBtr, {hexPos: [5, 5], detected: true, hidden: false, embarkedSquadIndex: 1, facing: 'w'});
        Object.assign(pDesant, {hidden: true, hexPos: null});
        Object.assign(pTank, {hexPos: [5, 6], detected: true, hidden: false, facing: 'w'});
        const ai = clone('Пехотное отделение №3 Бельгийцы');
        Object.assign(ai, {hexPos: [6, 5], grenades: 20, detected: true, effects: {molotov: true, flamethrower: {charges: 1}}});
        ai.currentMorale = ai.baseMorale = 100;
        setupMap([pBtr, pDesant, pTank], [ai]);
        const help = document.querySelector('#fieldVehiclePanel details.armor-rules-help');
        const helpText = help ? help.textContent : '';
        appData.map.activeSide = 'enemy'; currentTurn = 2;
        resetTacticalEnemyPhaseAP();
        const aiLogs = withDice(9, 1, () => tacticalEnemyAI.runPhase());
        const firstAnti = aiLogs.find(l => /Итог: (🍾|🧨)|ОГНЕМЁТНАЯ СТРУЯ/.test(l)) || '';
        return {molotov7: range(runs.molotov7), molotov8: range(runs.molotov8), satchel7: range(runs.satchel7), satchel9: range(runs.satchel9),
          previewFacts, helpText, helpOpen: help ? help.open : null, firstAnti, flameAtBtr: aiLogs.some(l => /Открытая рубка «БТР Llanero №2»: огнемёт/.test(l)),
          tankHit: aiLogs.some(l => /Итог: (🍾|🧨)[^→]*→ «Легкий танк/.test(l)) && !aiLogs.some(l => /Итог: (🍾|🧨)[^→]*→ «БТР/.test(l)),
          sample: aiLogs.filter(l => /Итог|СТРУЯ|рубка/.test(l)).slice(0, 6)};
      });
      assert.ok(result.molotov7.min >= 1 && result.molotov7.max <= 3, 'бутылка, 7: d3 ' + JSON.stringify(result.molotov7));
      assert.ok(result.molotov8.min >= 2 && result.molotov8.max <= 6 && result.molotov8.max > 3, 'бутылка, 8+: 2d3 ' + JSON.stringify(result.molotov8));
      assert.match(result.molotov8.log, /2d3=\d \(сильный удар\)/);
      assert.ok(result.satchel7.min >= 1 && result.satchel7.max <= 4, 'связка, 7: d4 ' + JSON.stringify(result.satchel7));
      assert.ok(result.satchel9.min >= 3 && result.satchel9.max <= 12 && result.satchel9.max > 4, 'связка, 8+: 3d4 ' + JSON.stringify(result.satchel9));
      assert.match(result.satchel9.log, /3d4=\d+ \(сильный удар\)/);
      assert.match(result.previewFacts, /Открытая рубка: на каждое попадание d10 6\+ — урон d4 людям внутри, на 8\+ — 3d4/, result.previewFacts);
      assert.match(result.helpText, /Правила бронетехники/);
      assert.match(result.helpText, /9–11 — −1/);
      assert.match(result.helpText, /у этой машины рубка открыта/);
      assert.equal(result.helpOpen, false, 'справка свёрнута по умолчанию');
      assert.match(result.firstAnti, /БТР Llanero №2|СТРУЯ по гексу 5,5/, 'ИИ бьёт первым машину с открытой рубкой ' + JSON.stringify(result.sample));
      assert.ok(result.flameAtBtr, 'огнемёт ИИ — по открытой рубке ' + JSON.stringify(result.sample));
      assert.doesNotMatch(result.firstAnti, /Легкий танк/, 'закрытый танк не цель первой очереди ' + JSON.stringify(result.sample));

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.234 ${viewport.width}: open-top heavy hits on 8+ (molotov 2d3, satchel 3d4), AI prefers the open-top BTR and flames its cabin; preview and armour help show the rules.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
