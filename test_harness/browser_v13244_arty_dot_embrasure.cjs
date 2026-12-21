'use strict';
// v13.244 в реальном браузере (одиночный бой, 390 px и 1440 px):
//  Налёт батареи САУ по гексу с ДОТом выводит АМБРАЗУРУ только на d10 = 10 (калибр мал):
//  расчёт выведенной амбразуры ослеплён и молчит, бойцы ДОТа HP не теряют. Когда все
//  амбразуры выведены, ДОТ не стреляет. Миномётный налёт ДОТу не вредит вовсе.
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
  const startBattle = (page, faction, ownPick, foePick, attacker) => page.evaluate(async ([faction, ownPick, foePick, attacker]) => {
    setCampaignTutorialEnabled(false); selectedFaction = faction; newStandaloneBattleFromMenu();
    await new Promise(r => setTimeout(r, 200));
    const foeFaction = faction === 'BeVe' ? 'A.I.R.F.' : 'BeVe';
    const own = battleBuilderCatalog(faction), foe = battleBuilderCatalog(foeFaction);
    ownPick.forEach(re => battleBuilderAdd(own.find(u => new RegExp(re).test(u.name) || u.type === re), 'player'));
    standaloneWizardGo('enemy');
    foePick.forEach(re => battleBuilderAdd(foe.find(u => new RegExp(re).test(u.name) || u.type === re), 'enemy'));
    standaloneWizardGo('map');
    Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
    standaloneWizardGo('placement');
    standaloneSetAttacker(attacker);
    standaloneAutoPlacePlayer(); standaloneAutoPlaceEnemy();
    standaloneStartBattle();
    await new Promise(r => setTimeout(r, 300));
    window.isNightTime = () => false; appData.modifiers = (appData.modifiers || []).filter(m => m.name !== 'Ночь');
    window.__put = (side, idx, key) => {
      const g = appData.map.grid, f = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
      Object.values(g).forEach(c => { c[f] = (c[f] || []).filter(x => x !== idx); }); g[key][f].push(idx);
      (side === 'enemy' ? appData.map.enemySquads : appData.squads)[idx].hexPos = key.split(',').map(Number);
    };
    appData.squads.forEach((s, i) => __put('player', i, `${1 + (i % 4)},${16 + Math.floor(i / 4) % 3}`));
    appData.map.enemySquads.forEach((s, i) => __put('enemy', i, `${15 + (i % 4)},${1 + Math.floor(i / 4) % 3}`));
    redrawMap();
    return appData._standaloneSetup && appData._standaloneSetup.started;
  }, [faction, ownPick, foePick, attacker]);
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block', hasTouch: viewport.width < 500}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});
      assert.ok(await startBattle(page, 'A.I.R.F.', ['Миномет', '1-й стрелковый'], ['ДОТ Bosh', '1-й взвод'], 'player'), 'бой начат');
      const res = await page.evaluate(() => {
        appData.map.activeSide = 'player';
        const E = appData.map.enemySquads, dotIdx = E.findIndex(s => /ДОТ/.test(s.name)), dot = E[dotIdx];
        __put('enemy', dotIdx, '10,5'); dot.detected = true; dot.hidden = false;
        const snap = () => ({hp: dot.fighters.map(f => f.hp), status: dot.crewInstances.map(c => c.status || ''), emb: Number(dot.embrasuresDisabled) || 0,
          refusal: tacticalDotFireRefusal(dot, '10,7')});
        const out = {start: snap(), rows: []};
        // Все снаряды — прямое попадание (d10 ≥ 7); тот же d10 идёт и в бросок по амбразуре.
        let roll = 10; window.rollD10 = () => roll; const realRandom = Math.random; Math.random = () => 0;
        const battle = {pendingArtillery: []};
        // Этот сценарий проверяет правило амбразуры, не случайный выбор зоны налёта.
        window.tacticalArtilleryPickRoundHexes = (center, map, count) => Array(Math.max(1, Number(count) || 1)).fill(String(center));
        const strike = (label, batteryName, isSau, shells, r) => {
          roll = r;
          tacticalArtilleryResolveCall({id: 'test-' + label, batteryName, isSau, shells, shellsPerRound: shells, targetHex: '10,5', calledTurn: 1, arriveTurn: 1, resolved: false}, battle);
          out.rows.push(Object.assign({label}, snap()));
        };
        strike('mortar10', 'Миномет 82-мм №1', false, 6, 10);
        strike('sau9', 'Батарея САУ (3 САУ)', true, 6, 9);
        strike('sau10', 'Батарея САУ (3 САУ)', true, 1, 10);
        strike('sau10x6', 'Батарея САУ (3 САУ)', true, 6, 10);
        Math.random = realRandom;
        return out;
      });
      assert.equal(res.start.emb, 0); assert.equal(res.start.refusal, null, 'до налёта ДОТ стреляет');
      const total = res.start.status.length;
      const [mortar, sau9, sau10, last] = res.rows;
      assert.equal(mortar.emb, 0, 'миномётный налёт ДОТу не вредит: ' + JSON.stringify(mortar));
      assert.deepEqual(mortar.status, res.start.status);
      assert.equal(sau9.emb, 0, 'налёт САУ, d10 = 9 — амбразуры целы: ' + JSON.stringify(sau9));
      assert.equal(sau10.emb, 1, 'налёт САУ, d10 = 10 — амбразура выведена: ' + JSON.stringify(sau10));
      assert.equal(sau10.status.filter(s => s === 'blinded').length, 1, 'расчёт амбразуры ослеплён: ' + JSON.stringify(sau10));
      assert.equal(last.status.filter(s => s === 'blinded').length, total, 'выведены все амбразуры: ' + JSON.stringify(last));
      assert.ok(last.emb >= total);
      assert.match(String(last.refusal), /Все амбразуры ДОТа выведены/, 'ДОТ без амбразур не стреляет');
      res.rows.forEach(r => assert.deepEqual(r.hp, res.start.hp, 'расчёт ДОТа HP не теряет: ' + JSON.stringify(r)));
      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.244 ${viewport.width}: mortar strikes never harm a DOT; SAU-battery shells knock out an embrasure only on d10 = 10 (crew blinded, no HP loss); a DOT with every embrasure out stops firing.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
