'use strict';
// Диагностика ACTIVE9: FX (снаряд/бутылка/струя/трассеры/фосфор), кнопка
// бутылок (дополняют гранаты), перетаскивание отряда в одиночном бою.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const SHOTS_DIR = path.join(__dirname, 'shots_v13272');

(async () => {
  fs.mkdirSync(SHOTS_DIR, { recursive: true });
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json'};
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  const result = {};
  try {
    browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
    const page = await browser.newPage({ viewport: { width: 480, height: 800 }, serviceWorkers: 'block' });
    const pageErrors = [];
    const consoleMsgs = [];
    page.on('pageerror', e => pageErrors.push(e.message));
    page.on('console', m => { if (m.type() === 'warning' || m.type() === 'error') consoleMsgs.push(m.text()); });
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
    await page.evaluate(() => { setCampaignTutorialEnabled(false); quickStartCampaign(); });
    await page.waitForSelector('body.player-op');
    await page.waitForFunction(() => appData.campaign.opUnits.some(u => u.col != null));
    await page.evaluate(() => {
      const c = appData.campaign;
      const hasInfantry = u => !u.isDestroyed && (u.squads || []).some(q =>
        q && !q.armor && (q.fighters || []).some(f => f && f.hp > 0));
      const own = c.opUnits.find(hasInfantry);
      const enemy = c.enemyOpUnits.find(hasInfantry);
      if (!own || !enemy) throw Error('campaign fixture needs infantry on both sides');
      enemy.col = own.col; enemy.row = own.row;
      startTacticalBattle([own], [enemy]);
      if (!c.activeBattles.length) throw Error('battle fixture did not start');
      switchToBattle(c.activeBattles[0].id);
    });
    await page.waitForFunction(() => document.body.classList.contains('player-tactical'));
    await page.evaluate(() => {
      const b = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null;
      const p = b && b.placement;
      if (p) { p.playerReady = true; p.enemyReady = true; p.phase = 'done'; }
      try { if (typeof placementAutoPlaceReinforcements === 'function') placementAutoPlaceReinforcements(); } catch (e) {}
      try { if (typeof placementFinishReinforcements === 'function') placementFinishReinforcements(); } catch (e) {}
      try { if (typeof renderPlacementPanel === 'function') renderPlacementPanel(); } catch (e) {}
      if (p) p.reinforcementPending = false;
      // зафиксировать расставленные отряды в grid (как завершённое размещение)
      (appData.squads || []).forEach((sq, i) => {
        if (!sq || !Array.isArray(sq.hexPos)) return;
        const k = sq.hexPos.join(',');
        const cell = appData.map.grid && appData.map.grid[k];
        if (cell && Array.isArray(cell.squadIds) && !cell.squadIds.includes(i)) cell.squadIds.push(i);
      });
    });
    await page.waitForFunction(() => typeof appData !== 'undefined' && appData && !!appData.map && Array.isArray(appData.map.centers) && appData.map.centers.length > 0);
    await page.waitForFunction(() => typeof spawnTacticalCombatFx === 'function' && typeof redrawMap === 'function');
    const notices = await page.evaluate(() => {
      tacticalShowPhaseCard('enemy');
      mapShowFieldNotice('Проверка полевого сообщения', 'warn');
      return { phase: document.getElementById('tacticalPhaseCard')?.textContent || '',
        field: document.getElementById('tacticalFieldNotices')?.textContent || '' };
    });
    assert.match(notices.phase, /ФАЗА ПРОТИВНИКА.*РАУНД/);
    assert.match(notices.field, /Проверка полевого сообщения/);

    // ── 1. Бросок с карты: соседняя пехотная цель, отдельный запас бутылок ──
    result.buttons = await page.evaluate(() => {
      const diagLog = [];
      const origLog = window.log;
      const origRollD10 = window.rollD10;
      const origRollD6 = window.rollD6;
      window.__diagLog = diagLog;
      window.log = function (msg, ...rest) {
        try { diagLog.push(String(msg)); } catch (e) {}
        return origLog ? origLog.apply(this, [msg, ...rest]) : undefined;
      };
      const out = { options: [], guardLog: [] };
      try {
        const sIdx = appData.squads.findIndex(x => x && !x.armor && (x.fighters || []).some(f => f && f.hp > 0));
        const enemyIdx = (appData.map.enemySquads || []).findIndex(x => x && !x.armor && (x.fighters || []).some(f => f && f.hp > 0));
        if (sIdx < 0 || enemyIdx < 0) return Object.assign(out, {
          error: 'fixture needs living infantry shooter and target',
          own: (appData.squads || []).map(x => ({ name: x && x.name, armor: !!(x && x.armor), fighters: (x && x.fighters || []).length })),
          enemies: (appData.map.enemySquads || []).map(x => ({ name: x && x.name, fighters: (x && x.fighters || []).length })),
          units: (appData.campaign.enemyOpUnits || []).map(x => ({ name: x && x.name, squads: (x && x.squads || []).map(q => ({ name: q && q.name, fighters: (q && q.fighters || []).length })) }))
        });
        const s = appData.squads[sIdx], e = appData.map.enemySquads[enemyIdx];
        const ownPos = getBattleSquadHex(appData.map.grid, sIdx, false);
        if (!ownPos) return Object.assign(out, { error: 'shooter is not placed' });
        const targetKey = getHexNeighbors(ownPos.key).find(k => {
          const cell = appData.map.grid[k];
          return cell && !(cell.squadIds || []).length && !(cell.enemySquadIds || []).length;
        });
        if (!targetKey) return Object.assign(out, { error: 'no adjacent target hex' });
        const grid = appData.map.grid;
        // Переносим цель в соседний пустой по составу гекс и фиксируем его в grid:
        // modal и reportAttackOutcome должны читать одну и ту же позицию.
        Object.keys(grid).forEach(k => {
          const cell = grid[k];
          if (cell && Array.isArray(cell.enemySquadIds)) cell.enemySquadIds = cell.enemySquadIds.filter(i => i !== enemyIdx);
        });
        if (!Array.isArray(grid[targetKey].enemySquadIds)) grid[targetKey].enemySquadIds = [];
        grid[targetKey].enemySquadIds = [enemyIdx];
        if (!Array.isArray(grid[ownPos.key].squadIds)) grid[ownPos.key].squadIds = [];
        if (!grid[ownPos.key].squadIds.includes(sIdx)) grid[ownPos.key].squadIds.push(sIdx);
        s.hexPos = ownPos.key.split(',').map(Number);
        e.hexPos = targetKey.split(',').map(Number);
        e.detected = true; e.hidden = false; e.camouflaged = false;
        e.isDestroyed = false; e.isRetreated = false; e.isSurrendered = false; e.status = null;
        e.fighters.forEach(f => { if (f) { f.hp = 20; f.maxHp = 20; } });
        s.effects = Object.assign({}, s.effects, { molotov: true });
        s.molotovBottles = (s.fighters || []).filter(f => f && f.hp > 0).length;
        currentSquadIndex = sIdx; currentSquad = s;
        appData.map.selectedMoveSquadIdx = sIdx;
        appData.map.attackTargetEnemyIdx = null;
        appData.map.smokeClouds = [];
        const brec = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null;
        if (brec && brec.placement) { brec.placement.reinforcementPending = false; brec.placement.phase = 'done'; }
        s.dismounted = true;
        if (typeof ensureAP === 'function') ensureAP(currentSquadIndex);
        actionPoints[currentSquadIndex].ap = 99;
        tacticalAttackState.distance = '';
        // Фикстура цели не зависит от тумана; остальные target-правила остаются реальными.
        window.tacticalEnemyHexVisibleNow = () => true;
        window.rollD10 = () => 10; window.rollD6 = () => 6;
        renderActiveCardButtons(); renderMapActionPanel();
        const g = !!document.getElementById('throwGrenades');
        const b = !!document.getElementById('throwMolotovBottles');
        const beforeG = Number(s.grenades || 0), beforeB = Number(s.molotovBottles);
        const beforeHp = Number(e.fighters[0].hp), beforeAp = actionPoints[currentSquadIndex].ap;
        let modalOpened = false, distance = null, threw = null;
        try {
          if (!b) throw new Error('throwMolotovBottles button is missing');
          setAttackConfirmEnabled(true); // Must not force a dialog for these direct-hex throw actions.
          document.getElementById('throwMolotovBottles').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
          const armed = !!(appData.map.pendingMapAttack && appData.map.pendingMapAttack.type === 'molotovBottles');
          if (!armed) throw new Error('bottle throw was not armed on the map');
          modalOpened = !!(document.getElementById('targetModal').classList.contains('active') || document.getElementById('mapAttackPreviewDialog')?.open);
          distance = '1';
          mapPreviewTarget(enemyIdx); // Same path as tapping the selected enemy hex.
          modalOpened = !!(modalOpened || document.getElementById('targetModal').classList.contains('active') || document.getElementById('mapAttackPreviewDialog')?.open);
        } catch (e) { threw = String(e && e.message || e); }
        const afterG = Number(s.grenades || 0), afterB = Number(s.molotovBottles);
        const livingThrowers = (s.fighters || []).filter(f => f && f.hp > 0).length;
        const afterHp = Number(e.fighters[0].hp), afterAp = actionPoints[currentSquadIndex].ap;
        renderActiveCardButtons();
        const bAfter = !!document.getElementById('throwMolotovBottles');
        const hasLog = diagLog.some(x => String(x).indexOf('БРОСОК БУТЫЛОК КС') >= 0);
        const repl = typeof getSquadGrenadeReplacementInfo === 'function' ? getSquadGrenadeReplacementInfo(s) : null;
        const replIsBottles = !!(repl && repl.cardName && String(repl.cardName).indexOf('Бутылки') === 0);
        Object.assign(out, {
          grenadesBtn: g, bottlesBtn: b, bottlesDec: afterB < beforeB, grenadesUntouched: afterG === beforeG,
          bottlesSpent: beforeB - afterB, expectedBottlesSpent: livingThrowers,
          apSpent: afterAp < beforeAp, hpDec: afterHp < beforeHp, modalOpened, distance, targetIdx: enemyIdx,
          logKs: hasLog, err: threw, replIsBottles, bottlesGoneAt0: !bAfter,
          before: { grenades: beforeG, bottles: beforeB, hp: beforeHp, ap: beforeAp },
          after: { grenades: afterG, bottles: afterB, hp: afterHp, ap: afterAp }
        });
      } catch (e) { out.error = String(e && e.stack || e); }
      finally {
        out.guardLog = diagLog.slice(-12);
        window.log = origLog;
        window.rollD10 = origRollD10;
        window.rollD6 = origRollD6;
      }
      return out;
    });
    console.log('ACTIVE9 MODAL RESULT:', JSON.stringify(result.buttons));
    if (result.buttons.error) console.error('ACTIVE9 FIXTURE DIAG:', JSON.stringify(result.buttons));
    assert(!result.buttons.error, 'ACTIVE9 fixture: ' + result.buttons.error);
    assert.equal(result.buttons.err, null, 'ACTIVE9 modal throw: ' + result.buttons.err);
    assert.equal(result.buttons.grenadesBtn, true, 'гранаты и бутылки должны быть доступны одновременно');
    assert.equal(result.buttons.bottlesBtn, true, 'кнопка бутылок должна быть rendered');
    assert.equal(result.buttons.modalOpened, false, 'бросок бутылок не должен открывать диалог цели/подтверждения');
    assert.equal(result.buttons.distance, '1', 'цель выбрана прямым касанием гекса на дистанции 1');
    assert.equal(result.buttons.bottlesDec, true, 'бросок не списал бутылки');
    assert.equal(result.buttons.bottlesSpent, result.buttons.expectedBottlesSpent, 'каждый живой боец должен бросить ровно одну бутылку');
    assert.equal(result.buttons.grenadesUntouched, true, 'бросок бутылок изменил обычные гранаты');
    assert.equal(result.buttons.apSpent, true, 'бросок не списал ОД');
    assert.equal(result.buttons.hpDec, true, 'бросок не применил урон к выбранной цели');
    assert.equal(result.buttons.logKs, true, 'отсутствует журнал броска бутылок');
    assert.equal(result.buttons.bottlesGoneAt0, true, 'кнопка бутылок не исчезла при нулевом запасе');
    assert.equal(result.buttons.replIsBottles, false, 'бутылки не должны подменять обычные гранаты');
    result.phosphorus = await page.evaluate(() => {
      const s = appData.squads.find(q => q && !q.armor && q.fighters && q.fighters.some(f => f.hp > 0)), idx = 0;
      if (!s) throw Error('phosphorus player squad missing');
      const sidx = appData.squads.indexOf(s); if (typeof selectSquad === 'function') selectSquad(sidx);
      const e = appData.map.enemySquads[idx]; if (!e) throw Error('phosphorus enemy squad missing');
      e.isDestroyed = false; e.isRetreated = false; e.fighters.forEach(f => { f.hp = f.maxHp || 20; });
      s.phosphorusGrenades = 4;
      renderActiveCardButtons();
      const grenades = Number(s.grenades), btn = document.getElementById('throwPhosphorusGrenades');
      if (!btn) throw Error('phosphorus button missing');
      btn.click();
      const armed = appData.map.pendingMapAttack && appData.map.pendingMapAttack.type === 'phosphorusGrenades';
      mapPreviewTarget(idx);
      return {armed: !!armed, noDialog: !document.getElementById('targetModal').classList.contains('active') && !document.getElementById('mapAttackPreviewDialog')?.open,
        phosphorusLeft: Number(s.phosphorusGrenades), ordinaryGrenadesUntouched: Number(s.grenades) === grenades,
        attackResolved: !!appData.map.lastAttackOutcome};
    });
    assert.equal(result.phosphorus.armed, true);
    assert.equal(result.phosphorus.noDialog, true);
    assert(result.phosphorus.phosphorusLeft < 4, 'phosphorus stock did not decrement');
    assert.equal(result.phosphorus.ordinaryGrenadesUntouched, true);
    assert.equal(result.phosphorus.attackResolved, true);

    // ── 2. FX: базовый дифф (один вызов = один кадр) ──
    const measureFx = (kind, opts, bornAgo, where, win) => page.evaluate(({ kind, opts, bornAgo, where, win }) => {
      const map = appData.map;
      map.tacticalCombatFx = []; redrawMap();
      const cc = document.getElementById('gameMap');
      const ctx = cc.getContext('2d');
      const cx = where === 'to' ? win.toX : win.midX;
      const cy = where === 'to' ? win.toY : win.midY;
      const before = ctx.getImageData(cx - 40, cy - 40, 80, 80).data;
      spawnTacticalCombatFx(win.fromKey, win.toKey, Object.assign({ kind, born: Date.now() - bornAgo, side: 'player' }, opts));
      redrawMap();
      let drawErr = null, fxLen = (map.tacticalCombatFx || []).length;
      try { drawTacticalCombatFx(ctx, appData.map.baseHexSize || 40); } catch (e) { drawErr = String(e && e.message || e); }
      const d = ctx.getImageData(cx - 40, cy - 40, 80, 80).data;
      let fire = 0, white = 0, warm = 0;
      for (let i = 0; i < d.length; i += 4) {
        const r = d[i], g = d[i + 1], bl = d[i + 2];
        if (r > 245 && g > 245 && bl > 235) white++;
        if (r > g && g > bl && r - bl > 35 && r > 90) fire++;
        if (Math.abs(r - before[i]) + Math.abs(g - before[i + 1]) + Math.abs(bl - before[i + 2]) > 30) warm++;
      }
      map.tacticalCombatFx = []; redrawMap();
      return { fire, white, warm, fxLen, drawErr };
    }, { kind, opts, bornAgo, where, win });

    const win = await page.evaluate(() => {
      const cs = appData.map.centers;
      const f = cs[0], l = cs[cs.length - 1];
      return { fromKey: f.key, toKey: l.key,
               midX: Math.round(f.x + (l.x - f.x) * 0.5), midY: Math.round(f.y + (l.y - f.y) * 0.5),
               toX: Math.round(l.x), toY: Math.round(l.y) };
    });
    result.fx = {};
    result.fx.ampulomet_flight = await measureFx('ampulomet', { label: '', tone: 'hit' }, 240, 'mid', win);   // p=0.15 — снаряд на середине
    result.fx.ampulomet_flame  = await measureFx('ampulomet', { label: '', tone: 'hit' }, 880, 'to', win);    // p=0.55 — пламя у цели
    result.fx.bottle_flight    = await measureFx('molotovThrow', { label: '', tone: 'hit' }, 240, 'mid', win);
    result.fx.flamer_jet       = await measureFx('flamethrower', { label: '-7', tone: 'hit' }, 350, 'mid', win); // p=0.22 — струя
    result.fx.tracer           = await measureFx('smallArms', { label: '-3', tone: 'hit' }, 136, 'mid', win);   // p≈0.085 — трассер на середине
    result.fx.phosphorus       = await measureFx('grenades', { label: '-4', tone: 'hit', phosphorus: true }, 320, 'to', win); // p=0.2 — вспышка у цели

    // ── 3. Перетаскивание своего отряда (панель расстановки скрыта) ──
    result.drag = await page.evaluate(() => (async () => {
      const brec2 = typeof getCurrentBattleRecord === 'function' ? getCurrentBattleRecord() : null;
      if (brec2 && brec2.placement) brec2.placement.reinforcementPending = false;
      // ручная расстановка: свой небронированный отряд на паре пустых травяных гексов
      let idx = -1, uk = null;
      const centersAll = appData.map.centers;
      const parseK = k => String(k).split(',').map(Number);
      const sqi = (appData.squads || []).findIndex(q => !q.armor);
      idx = sqi < 0 ? 0 : sqi;
      const sq = appData.squads[idx];
      Object.keys(appData.map.grid).forEach(k => {
        const c = appData.map.grid[k];
        if (c && Array.isArray(c.squadIds)) c.squadIds = c.squadIds.filter(i => i !== idx);
      });
      let spot = null;
      outer:
      for (const c of centersAll) {
        const cell = appData.map.grid[c.key];
        if (!cell || String(cell.type || 'grass') !== 'grass' || (cell.squadIds || []).length) continue;
        const [cc, cr] = parseK(c.key);
        for (const n of centersAll) {
          if (n.key === c.key) continue;
          const [ncx, ncy] = parseK(n.key);
          if (Math.abs(ncx - cc) > 1 || Math.abs(ncy - cr) > 1) continue;
          const nc = appData.map.grid[n.key];
          if (!nc || String(nc.type || 'grass') !== 'grass' || (nc.squadIds || []).length) continue;
          spot = { home: c.key, dest: n.key, col: cc, row: cr };
          break outer;
        }
      }
      if (!sq || !spot) return { skip: 'нет пары гексов', sq: !!sq, spot: !!spot };
      sq.hexPos = [spot.col, spot.row];
      appData.map.grid[spot.home].squadIds = [idx];
      uk = getBattleSquadHex(appData.map.grid, idx, false);
      const s = idx >= 0 ? appData.squads[idx] : null;

      currentSquadIndex = idx; currentSquad = s;
      if (typeof ensureAP === 'function') ensureAP(idx);
      actionPoints[idx].ap = 99;
      const cc = document.getElementById('gameMap');
      const rect = cc.getBoundingClientRect();
      const scale = rect.width / cc.width;
      const from = appData.map.centers.find(c => c.key === uk.key);
      const dest = appData.map.centers.find(c => c.key === spot.dest);
      if (!from || !dest) return { skip: 'нет гекса', from: !!from, dest: !!dest };
      const toClient = c => ({ x: rect.left + c.x * scale, y: rect.top + c.y * scale });
      const a = toClient(from), b = toClient(dest);
      const mk = (type, p) => new PointerEvent(type, { clientX: p.x, clientY: p.y, bubbles: true, cancelable: true, pointerId: 7, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, pointerType: 'touch' });
      cc.dispatchEvent(mk('pointerdown', a));
      const dragging = !!window.__battlePlacementDragging;
      document.dispatchEvent(mk('pointermove', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 40 }));
      document.dispatchEvent(mk('pointermove', b));
      document.dispatchEvent(mk('pointerup', b));
      for (let w = 0; w < 40; w++) {
        const probe = getBattleSquadHex(appData.map.grid, idx, false);
        if (probe && probe.key === dest.key) break;
        await new Promise(r => setTimeout(r, 100));
      }
      let after = getBattleSquadHex(appData.map.grid, idx, false);
      let moved = !!(after && after.key === dest.key);
      const diag = { mode: appData.map.mode, reachable: (appData.map.reachableHexes || []).length,
                     destInReach: (appData.map.reachableHexes || []).indexOf(spot.dest) >= 0,
                     info1: (document.getElementById('mapInfo') || {}).textContent || '' };
      if (!moved) {
        diag.selIdx = appData.map.selectedMoveSquadIdx;
        diag.ap = typeof getAP === 'function' ? getAP(idx) : null;
        diag.cost = appData.map.reachableCosts ? appData.map.reachableCosts[spot.dest] : 'n/a';
        diag.path = (typeof tacticalBuildMovePath === 'function' && appData.map.reachablePrevious)
          ? String(tacticalBuildMovePath(squad0Key(), spot.dest, appData.map.reachablePrevious, appData.map.reachableRouteStates && appData.map.reachableRouteStates[spot.dest])).slice(0, 120) : 'n/a';
        function squad0Key() { const h = getBattleSquadHex(appData.map.grid, idx, false); return h && h.key; }
        window.__moveCalls = [];
        const origMove = tacticalMoveAlongPath;
        tacticalMoveAlongPath = function () { window.__moveCalls.push(Array.from(arguments).slice(0, 3)); return origMove.apply(this, arguments); };
        try { handleHexAction(spot.dest, null); } catch (e) { diag.haErr = String(e && e.message || e); }
        for (let w = 0; w < 30; w++) {
          const probe = getBattleSquadHex(appData.map.grid, idx, false);
          if (probe && probe.key === spot.dest) break;
          await new Promise(r => setTimeout(r, 100));
        }
        after = getBattleSquadHex(appData.map.grid, idx, false);
        moved = !!(after && after.key === spot.dest);
        diag.info2 = (document.getElementById('mapInfo') || {}).textContent || '';
        diag.reachable2 = (appData.map.reachableHexes || []).length;
        diag.moveCalls = window.__moveCalls;
        tacticalMoveAlongPath = origMove;
        diag.neighbors = typeof getHexNeighbors === 'function' ? getHexNeighbors(squad0Key()) : 'n/a';
        diag.fromHex = !!appData.map.grid[squad0Key()];
        diag.toHex = !!appData.map.grid[spot.dest];
        diag.moveRet = typeof tacticalMoveAlongPath === 'function' ? 'fn' : 'nofn';
        await new Promise(r => setTimeout(r, 2500));
        diag.hexPosAfter = appData.squads[idx] && appData.squads[idx].hexPos;
        diag.movementLock = (typeof __tacticalMovement !== 'undefined' && __tacticalMovement) ? JSON.stringify(__tacticalMovement).slice(0, 150) : null;
        const after2 = getBattleSquadHex(appData.map.grid, idx, false);
        diag.afterKey2 = after2 && after2.key;
        moved = !!(after2 && after2.key === spot.dest);
      }
      // короткий тап по ТЕКУЩЕМУ гексу отряда (после дропа он уже на dest) —
      // тумблер: выбор уже стоит → тап снимает, второй ставит
      cc.dispatchEvent(mk('pointerdown', b));
      cc.dispatchEvent(mk('pointerup', b));
      const deselectWorked = appData.map.selectedMoveSquadIdx !== idx;
      cc.dispatchEvent(mk('pointerdown', b));
      cc.dispatchEvent(mk('pointerup', b));
      const selected = appData.map.selectedMoveSquadIdx === idx;
      return { dragging, moved, selected, deselectWorked, fromKey: uk.key, destKey: dest.key, afterKey: after && after.key,
               dragActive: typeof standalonePlacementDragActive === 'function' ? standalonePlacementDragActive() : null,
               refusal: (typeof __tacticalActionRefusal !== 'undefined' && __tacticalActionRefusal) || null, diag,
               info: (document.getElementById('mapInfo') || {}).textContent || '' };
    })());

    result.pageErrors = pageErrors;
    result.consoleMsgs = consoleMsgs.slice(-10);
    await page.screenshot({ path: path.join(SHOTS_DIR, '01-active9-final.png') });
    console.log(JSON.stringify(result, null, 1));
    if (pageErrors.length) { console.log('PAGEERRORS', pageErrors.slice(0, 5)); process.exitCode = 2; }
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(e => { console.error('DIAG5 FATAL', e); process.exit(1); });
