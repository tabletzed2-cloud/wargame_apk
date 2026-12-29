'use strict';
// v13.300: пешее ПТО в тактическом бою — выстрелов за атаку вдвое меньше (мин. 1),
//          каждый выстрел 1.5 ОД, до двух атак за ход (по технике и по пехоте).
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
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const page = await browser.newPage({viewport: {width: 1440, height: 1000}, serviceWorkers: 'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.accept());
    await page.goto(url, {waitUntil: 'load'});

    const started = await page.evaluate(async () => {
      setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu();
      await new Promise(r => setTimeout(r, 200));
      const own = battleBuilderCatalog('BeVe'), foe = battleBuilderCatalog('BeVe');
      battleBuilderAdd(own.find(u => /Расчёт ПТО №1/.test(u.name)), 'player');
      standaloneWizardGo('enemy');
      battleBuilderAdd(foe.find(u => /Landsverk 183 №1/.test(u.name)), 'enemy');
      battleBuilderAdd(foe.find(u => /1-й взвод \(бельг\.\)/.test(u.name)), 'enemy');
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
      const ptoIdx = appData.squads.findIndex(s => /расчёт пто/i.test(s.name));
      appData.squads.forEach((s, i) => __put('player', i, i === ptoIdx ? '2,10' : `${10 + i},2`));
      const tankIdx = appData.map.enemySquads.findIndex(s => /Landsverk/.test(s.name));
      const infIdxs = appData.map.enemySquads.map((s, i) => i).filter(i => i !== tankIdx);
      appData.map.enemySquads.forEach((s, i) => __put('enemy', i, i === tankIdx ? '2,13' : (i === infIdxs[0] ? '3,13' : `${12 + i},2`)));
      appData.map.enemySquads.forEach(s => { s.detected = true; s.hidden = false; });
      appData.map.activeSide = 'player';
      selectSquad(ptoIdx);
      const ptoSquad = appData.squads[ptoIdx];
      const cwName = ptoSquad && ptoSquad.crewInstances && ptoSquad.crewInstances[0] && ptoSquad.crewInstances[0].weaponName;
      const cw = cwName ? getFactionCrewWeapons(ptoSquad.faction).find(w => w.name === cwName) : null;
      return {started: !!(appData._standaloneSetup && appData._standaloneSetup.started), ptoIdx, tankIdx, infIdx: infIdxs[0],
        ptoName: ptoSquad && ptoSquad.name, ammo0: ptoSquad && ptoSquad.ammoOrdnance,
        cwName, cwType: cw && cw.type, cwShots: cw && cw.shotsFull, cwRule: cw && cw.shotRule};
    });
    assert.ok(started.started, 'бой начат');
    assert.ok(started.ptoIdx >= 0 && started.tankIdx >= 0, 'ПТО и танк в бою: ' + JSON.stringify(started));
    assert.equal(started.cwType, 'at_gun', 'расчёт вооружён ПТО: ' + JSON.stringify(started));
    const {ptoIdx, tankIdx, infIdx} = started;

    const fireAt = (action, targetIdx) => page.evaluate(async ([action, targetIdx, ptoIdx]) => {
      const s = appData.squads[ptoIdx];
      // цель восстанавливается перед каждым выстрелом: попадание в боекомплект
      // уничтожает танк, и вторая атака по нему честно невозможна — тесту нужна
      // проверка выстрелов/ОД/лимита, а не летальности конкретного броска.
      const tgt = (appData.map.enemySquads || [])[targetIdx];
      if (tgt) {
        (tgt.fighters || []).forEach(f => { f.hp = f.maxHp; });
        tgt.isDestroyed = false; tgt.isRetreated = false; tgt.isSurrendered = false;
        if (tgt.status === 'destroyed' || tgt.status === 'retreated') delete tgt.status;
        tgt.detected = true; tgt.hidden = false;
      }
      selectSquad(ptoIdx);
      appData.map.selectedMoveSquadIdx = ptoIdx;
      const mark = document.getElementById('log').textContent.length;
      mapAction(action);
      await new Promise(r => setTimeout(r, 200));
      mapPickTarget(targetIdx);
      await new Promise(r => setTimeout(r, 700));
      return {log: document.getElementById('log').textContent.slice(mark),
        ap: actionPoints[ptoIdx] ? actionPoints[ptoIdx].ap : null, ammo: s.ammoOrdnance};
    }, [action, targetIdx, ptoIdx]);
    const prep = (ap, resetCounts) => page.evaluate(([ptoIdx, ap, resetCounts, tankIdx]) => {
      const s = appData.squads[ptoIdx];
      if (resetCounts) { s.actionsThisTurn = {}; s.firedThisTurn = false; }
      s.ammoOrdnance = 40;
      ensureAP(ptoIdx); actionPoints[ptoIdx].ap = ap;
      // цель — «неубиваемая» на время теста: попадание первого выстрела не должно срывать второй
      const t = appData.map.enemySquads[tankIdx];
      if (t) { (t.fighters || []).forEach(f => { f.hp = f.maxHp; }); t.isDestroyed = false; t.isRetreated = false; t.isSurrendered = false; }
      selectSquad(ptoIdx);
    }, [ptoIdx, ap, resetCounts, tankIdx]);

    // --- По бронетехнике: 1 выстрел за 1.5 ОД, две атаки, третья — лимит ---
    await prep(6, true);
    const v1 = await fireAt('vehicle', tankIdx);
    assert.ok(/выстрелов 1\b/.test(v1.log), 'v1: за атаку 1 выстрел (было 3): ' + v1.log.slice(-400));
    assert.ok(/1\.5 ОД/.test(v1.log), 'v1: подпись цены выстрела: ' + v1.log.slice(-400));
    assert.equal(v1.ap, 3, 'v1: списан ровно 1 выстрел × 1.5 ОД (3 полу-ОД), ap=' + v1.ap);
    assert.equal(v1.ammo, 39, 'v1: потрачен 1 снаряд');
    const v2 = await fireAt('vehicle', tankIdx);
    assert.ok(/выстрелов 1\b/.test(v2.log), 'v2: вторая атака за ход разрешена: ' + v2.log.slice(-400));
    assert.equal(v2.ap, 0, 'v2: вторая атака списала ещё 1.5 ОД, ap=' + v2.ap);
    assert.equal(v2.ammo, 38, 'v2: потрачен второй снаряд');
    await prep(6, false); // ОД полные, счётчик атак не сбрасываем
    const v3 = await fireAt('vehicle', tankIdx);
    assert.ok(/Нет доступных ПТО|лимит выстрелов/.test(v3.log), 'v3: третья атака запрещена лимитом: ' + v3.log.slice(-400));
    assert.equal(v3.ammo, 40, 'v3: prep вернул БК 40; третья атака ничего не потратила');
    assert.equal(v3.ap, 6, 'v3: ОД не списаны');
    console.log('  ✓ по технике: 1 выстрел/1.5 ОД, две атаки за ход, третья запрещена');

    // --- Недостаточно ОД на выстрел: отказ без траты БК ---
    await prep(2, true);
    const v4 = await fireAt('vehicle', tankIdx);
    assert.ok(/не хватает ОД/.test(v4.log) && /1\.5 ОД/.test(v4.log), 'v4: явный отказ при 1 ОД остатка: ' + v4.log.slice(-400));
    assert.equal(v4.ammo, 40, 'v4: БК не потрачен');
    assert.equal(v4.ap, 2, 'v4: ОД не списаны');
    console.log('  ✓ нехватка ОД: отказ с причиной, без траты БК/ОД');

    // --- По пехоте через «Орудия / миномёты»: то же правило ---
    await prep(6, true);
    const o1 = await fireAt('ordnance', infIdx);
    assert.ok(/Всего выстрелов: 1/.test(o1.log), 'o1: по пехоте тоже 1 выстрел за атаку: ' + o1.log.slice(-400));
    assert.equal(o1.ap, 3, 'o1: списан 1.5 ОД, ap=' + o1.ap);
    assert.equal(o1.ammo, 39, 'o1: потрачен 1 снаряд');
    const o2 = await fireAt('ordnance', infIdx);
    assert.ok(/Всего выстрелов: 1/.test(o2.log), 'o2: вторая атака по пехоте разрешена: ' + o2.log.slice(-400));
    assert.equal(o2.ap, 0, 'o2: ap=' + o2.ap);
    assert.equal(o2.ammo, 38, 'o2: потрачен второй снаряд');
    await prep(6, false);
    const o3 = await fireAt('ordnance', infIdx);
    assert.ok(/лимит выстрелов|Нет доступных орудий/.test(o3.log), 'o3: третья атака запрещена: ' + o3.log.slice(-400));
    assert.equal(o3.ap, 6, 'o3: ОД не списаны');
    console.log('  ✓ по пехоте: 1 выстрел/1.5 ОД, две атаки за ход, третья запрещена');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join('; '));
    console.log('PASS browser v13.300: foot AT gun — halved shots (min 1), 1.5 AP/shot, two attacks per turn vs armor and infantry.');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(e => { console.error('FAIL v13.300', e && e.stack || e); process.exit(1); });
