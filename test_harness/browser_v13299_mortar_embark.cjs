'use strict';
// v13.299: 1) миномёт всегда обстреливает гекс (площадной огонь), а без снарядов
//             отказывает с причиной вместо винтовок «по отряду»;
//          2) посадка/высадка десанта тратят 1 ОД БТР; высаженный отряд в этот
//             ход действует с 2 ОД вместо 3.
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
  const startBattle = (page, ownAdds, foeAdds) => page.evaluate(async ([ownAdds, foeAdds]) => {
    setCampaignTutorialEnabled(false); selectedFaction = 'A.I.R.F.'; newStandaloneBattleFromMenu();
    await new Promise(r => setTimeout(r, 200));
    const own = battleBuilderCatalog('A.I.R.F.'), foe = battleBuilderCatalog('BeVe');
    ownAdds.forEach(re => battleBuilderAdd(own.find(u => new RegExp(re).test(u.name)), 'player'));
    standaloneWizardGo('enemy');
    foeAdds.forEach(re => battleBuilderAdd(foe.find(u => new RegExp(re).test(u.name)), 'enemy'));
    standaloneWizardGo('map');
    Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
    standaloneWizardGo('placement');
    standaloneSetAttacker('player');
    standaloneAutoPlacePlayer(); standaloneAutoPlaceEnemy();
    standaloneStartBattle();
    await new Promise(r => setTimeout(r, 300));
    window.isNightTime = () => false;
    window.__put = (side, idx, key) => {
      const g = appData.map.grid, f = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
      Object.values(g).forEach(c => { c[f] = (c[f] || []).filter(x => x !== idx); }); g[key][f].push(idx);
      (side === 'enemy' ? appData.map.enemySquads : appData.squads)[idx].hexPos = key.split(',').map(Number);
    };
    return !!(appData._standaloneSetup && appData._standaloneSetup.started);
  }, [ownAdds, foeAdds]);

  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const page = await browser.newPage({viewport: {width: 1440, height: 1000}, serviceWorkers: 'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(url, {waitUntil: 'load'});

    // ===== П.1: миномёт — площадной огонь по гексу; без снарядов — отказ =====
    assert.ok(await startBattle(page, ['Миномет 82-мм №1'], ['1-й взвод \\(бельг\\.\\)']), 'бой с миномётом начат');
    await page.evaluate(() => {
      const mi = appData.squads.findIndex(s => /миномет/i.test(s.name));
      appData.squads.forEach((s, i) => __put('player', i, '2,10'));
      appData.map.enemySquads.forEach((s, i) => __put('enemy', i, i === 0 ? '2,13' : `${10 + i},2`));
      appData.map.enemySquads.forEach(s => { s.detected = true; s.hidden = false; });
      appData.map.activeSide = 'player';
      selectSquad(mi);
      redrawMap();
    });
    await page.evaluate(() => { const mi = appData.squads.findIndex(s => /миномет/i.test(s.name)); selectSquad(mi); openTargetModal('ordnance'); });
    await page.selectOption('#modalTargetSelect', '0');
    const markTab = await page.evaluate(() => document.getElementById('log').textContent.length);
    await page.evaluate(() => document.getElementById('targetModalExecuteBtn').click());
    await page.waitForTimeout(400);
    const tabRes = await page.evaluate(mark => {
      const mi = appData.squads.findIndex(s => /миномет/i.test(s.name));
      return {ord: appData.squads[mi].ammoOrdnance, log: document.getElementById('log').textContent.slice(mark)};
    }, markTab);
    assert.ok(tabRes.ord < 12, 'п.1: миномёт потратил снаряды, ord=' + tabRes.ord);
    assert.ok(/ОРУДИЯ \/ МИНОМЁТЫ/.test(tabRes.log), 'п.1: огонь именно миномётом: ' + tabRes.log.slice(-300));
    assert.ok(/площадной огонь/.test(tabRes.log), 'п.1: одиночная цель в гексе обстреляна площадным огнём (по гексу, не «по отряду»): ' + tabRes.log.slice(-300));
    console.log('  ✓ п.1: миномёт обстреливает гекс площадным огнём');

    const zeroRes = await page.evaluate(async () => {
      const mi = appData.squads.findIndex(s => /миномет/i.test(s.name));
      const m = appData.squads[mi];
      m.ammoOrdnance = 0; ensureAP(mi); actionPoints[mi].ap = 99;
      selectSquad(mi); appData.map.selectedMoveSquadIdx = mi;
      const mark = document.getElementById('log').textContent.length;
      mapAction('ordnance');
      mapPickTarget(0);
      await new Promise(r => setTimeout(r, 300));
      return {ap: actionPoints[mi].ap, log: document.getElementById('log').textContent.slice(mark)};
    });
    assert.ok(/Снаряды миномёта закончились/.test(zeroRes.log), 'п.1: без снарядов миномёту отказано с причиной: ' + zeroRes.log.slice(-300));
    assert.ok(!/СТРЕЛКОВОЕ/.test(zeroRes.log), 'п.1: винтовки вместо миномёта не стреляют: ' + zeroRes.log.slice(-300));
    assert.equal(zeroRes.ap, 99, 'п.1: отказ не тратит ОД');
    console.log('  ✓ п.1: без снарядов — явный отказ, без винтовок и без траты ОД');

    // ===== П.2: БТР посадка/высадка по 1 ОД; десант после высадки — 2 ОД =====
    await page.reload({waitUntil: 'load'});
    assert.ok(await startBattle(page, ['БТР Llanero №1', '1-й стрелковый взвод'], ['1-й взвод \\(бельг\\.\\)']), 'бой с БТР начат');
    const btrRes = await page.evaluate(() => {
      const btrIdx = appData.squads.findIndex(s => /БТР/i.test(s.name) && s.armor);
      const rifleIdxs = appData.squads.map((s, i) => i).filter(i => i !== btrIdx);
      appData.squads.forEach((s, i) => __put('player', i, i === btrIdx ? '5,10' : '6,10'));
      const btr = appData.squads[btrIdx];
      __put('player', rifleIdxs[0], '5,10');
      appData.map.enemySquads.forEach((s, i) => __put('enemy', i, `${15 + (i % 4)},${1 + Math.floor(i / 4) % 3}`));
      appData.map.activeSide = 'player';
      selectSquad(btrIdx);
      ensureAP(btrIdx);
      const candidates = (typeof tacticalBtrBoardingCandidates === 'function') ? tacticalBtrBoardingCandidates(btrIdx) : [];
      const passengerIdx = candidates[0];
      const carrierBefore = actionPoints[btrIdx].ap;
      if (passengerIdx !== undefined) embarkSelectedSquad(passengerIdx);
      const carrierAfterEmbark = actionPoints[btrIdx].ap;
      const embarkedIdx = btr.embarkedSquadIndex;
      // высадка
      selectSquad(btrIdx);
      const carrierBeforeDis = actionPoints[btrIdx].ap;
      disembarkSquad();
      const carrierAfterDis = actionPoints[btrIdx].ap;
      let passengerAp = null;
      if (embarkedIdx != null) { ensureAP(embarkedIdx); passengerAp = actionPoints[embarkedIdx].ap; }
      return {btrIdx, passengerIdx, carrierBefore, carrierAfterEmbark, carrierBeforeDis, carrierAfterDis, embarkedIdx, passengerAp,
        passengerName: embarkedIdx != null ? appData.squads[embarkedIdx].name : null,
        logTail: document.getElementById('log').textContent.slice(-400)};
    });
    assert.ok(btrRes.passengerIdx !== undefined && btrRes.embarkedIdx != null, 'п.2: десант посажен в БТР: ' + JSON.stringify(btrRes));
    assert.equal(btrRes.carrierBefore - btrRes.carrierAfterEmbark, 2, 'п.2: посадка тратит 1 ОД БТР (2 полу-ОД)');
    assert.equal(btrRes.carrierBeforeDis - btrRes.carrierAfterDis, 2, 'п.2: высадка тратит 1 ОД БТР (2 полу-ОД)');
    assert.equal(btrRes.passengerAp, 4, 'п.2: высаженный отряд имеет 2 ОД (4 полу-ОД) в этот ход, passengerAp=' + btrRes.passengerAp);
    console.log('  ✓ п.2: посадка и высадка — по 1 ОД БТР; десант после высадки — 2 ОД');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join('; '));
    console.log('PASS browser v13.299: mortar area-fire on hex + no-shell refusal; BTR embark/disembark 1 AP, disembarked squad 2 AP.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(e => { console.error('FAIL v13.299', e && e.stack || e); process.exit(1); });
