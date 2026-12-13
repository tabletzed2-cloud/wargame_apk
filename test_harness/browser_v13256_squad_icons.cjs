'use strict';
// v13.257 (тактика п.4 и п.11) в реальном браузере (390 px и 1440 px):
//  п.4 «одна большая иконка, на неё наслаиваются маленькие» — в гексе не больше
//      четырёх иконок одного размера, остальные отряды видны счётчиком «+N»;
//  п.11 «иконки уничтоженных мешаются, но нужна информация, где какой отряд
//      был потерян» — убитый отряд больше не занимает иконку на гексе, вместо
//      него остаётся след потери (✝/☠ и число) с названием и ходом.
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
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png'}[path.extname(file)]) || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r)); let browser;
  const url = `http://127.0.0.1:${server.address().port}/`;
  const startBattle = (page) => page.evaluate(async () => {
    setCampaignTutorialEnabled(false); selectedFaction = 'A.I.R.F.'; newStandaloneBattleFromMenu();
    await new Promise(r => setTimeout(r, 200));
    const platoon = c => c.filter(x => x.type === 'infantry_platoon');
    const own = platoon(battleBuilderCatalog('A.I.R.F.'));
    battleBuilderAdd(own[0], 'player');
    standaloneWizardGo('enemy');
    const foe = platoon(battleBuilderCatalog('A.I.R.F.'));
    battleBuilderAdd(foe[0], 'enemy');
    battleBuilderAdd(foe[1], 'enemy');
    standaloneWizardGo('map');
    Object.values(appData.map.grid).forEach(c => { c.type = 'grass'; c.level = 0; c.markers = []; });
    standaloneWizardGo('placement');
    standaloneSetAttacker('player');
    standaloneAutoPlacePlayer(); standaloneAutoPlaceEnemy();
    standaloneStartBattle();
    await new Promise(r => setTimeout(r, 300));
    window.isNightTime = () => false;
    appData.modifiers = (appData.modifiers || []).filter(m => m.name !== 'Ночь');
    window.__put = (side, idx, key) => {
      const g = appData.map.grid, f = side === 'enemy' ? 'enemySquadIds' : 'squadIds';
      Object.values(g).forEach(c => { c[f] = (c[f] || []).filter(x => x !== idx); }); g[key][f].push(idx);
      (side === 'enemy' ? appData.map.enemySquads : appData.squads)[idx].hexPos = key.split(',').map(Number);
    };
    appData.squads.forEach((s, i) => __put('player', i, `${2 + (i % 3)},${16 + Math.floor(i / 3) % 2}`));
    appData.map.enemySquads.forEach((s, i) => __put('enemy', i, `${15 + (i % 3)},${2 + Math.floor(i / 3) % 2}`));
    redrawMap();
    return appData._standaloneSetup && appData._standaloneSetup.started;
  });
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block', hasTouch: viewport.width < 500}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});
      assert.ok(await startBattle(page), 'бой начат');
      const res = await page.evaluate(() => {
        const out = {};
        const map = appData.map;
        // ── п.4: семь живых отрядов в одном гексе ─────────────────────────
        const key = '8,8';
        Object.values(map.grid).forEach(c => { c.squadIds = []; c.enemySquadIds = []; });
        const ids = [];
        for (let i = 0; i < map.enemySquads.length && ids.length < 8; i++) {
          const sq = map.enemySquads[i];
          if (!sq || sq.isDestroyed) continue;
          sq.hidden = false; sq.detected = true;
          ids.push(i);
          __put('enemy', i, key);
        }
        out.packed = ids.length;
        // ⚡ PR #128: фильтр «вне зоны видимости» (v13.258) законно прячет иконки
        //    и следы потерь за туманом войны. Тест проверяет РАСКЛАДКУ иКОНОК,
        //    а не туман — для чистоты проверки рядом стоит свой боец, и гекс
        //    '8,8' реально виден (redrawMap пересчитывает tacticalVisibleHexes).
        __put('player', 0, '7,8');
        redrawMap();
        const layout = tacticalHexIconLayout(ids.length, 100, 100, 30);
        out.layout = {shown: layout.shown, overflow: layout.overflow, iconSize: Math.round(layout.iconSize * 100) / 100,
          positions: layout.positions.length};
        const cell = map.grid[key];
        const icons = tacticalCellIconLayout(cell, 100, 100, 30, key);
        out.iconsOnHex = icons.enemy.length;
        // ── п.11: два отряда уничтожены на этом же гексе ──────────────────
        out.losses = [];
        ids.slice(0, 2).forEach(i => {
          const sq = map.enemySquads[i];
          (sq.fighters || []).forEach(f => { f.hp = 0; });
          sq.isDestroyed = true; sq.status = 'destroyed';
          const marked = tacticalMarkTacticalSquadDestroyedHex(sq, 'enemy');
          out.losses.push({marked, name: sq.name});
        });
        const after = tacticalCellIconLayout(map.grid[key], 100, 100, 30, key);
        out.iconsAfterDeath = after.enemy.length;
        out.marks = (map.grid[key].tacticalLossMarks || []).map(m => ({side: m.side, name: m.name, turn: m.turn}));
        out.crossShown = after.enemy.length === ids.length - 2;
        // след потери рисуется: ловим текст на canvas
        window.__texts = [];
        const proto = CanvasRenderingContext2D.prototype;
        if (!proto.__patchedForLossTest) {
          const original = proto.fillText;
          proto.fillText = function (t, x, y) { try { window.__texts.push(String(t)); } catch (e) {} return original.call(this, t, x, y); };
          proto.__patchedForLossTest = true;
        }
        redrawMap();
        out.lossTexts = window.__texts.filter(t => /☠/.test(t));
        out.overflowTexts = window.__texts.filter(t => /^\+/.test(t));
        return out;
      });
      assert.ok(res.packed >= 6, 'в гексе не меньше шести отрядов: ' + res.packed);
      assert.equal(res.layout.shown, 4, 'на гексе не больше четырёх иконок');
      assert.equal(res.layout.overflow, res.packed - 4, 'остальные отряды — в счётчике: ' + JSON.stringify(res.layout));
      assert.equal(res.layout.positions, 4, 'позиций ровно по числу показанных иконок');
      assert.equal(res.iconsOnHex, res.packed, 'в раскладке гекса учтены все живые отряды до потерь');
      assert.ok(res.losses.every(l => l.marked), 'след потери записан: ' + JSON.stringify(res.losses));
      assert.equal(res.iconsAfterDeath, res.packed - 2, 'уничтоженные отряды больше не занимают иконки');
      assert.ok(res.marks.length === 2 && res.marks.every(m => m.side === 'enemy'), 'в следе потерь сторона и название: ' + JSON.stringify(res.marks));
      assert.ok(res.lossTexts.includes('☠2'), 'на гексе видно число потерь противника: ' + JSON.stringify(res.lossTexts));
      assert.ok(res.overflowTexts.length && res.overflowTexts.some(t => /^\+\d+$/.test(t)), 'счётчик скрытых отрядов нарисован: ' + JSON.stringify(res.overflowTexts));
      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.257 ${viewport.width}: max four icons per hex with "+N" counter, destroyed squads leave a loss mark (✝/☠ with count) instead of an icon.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
