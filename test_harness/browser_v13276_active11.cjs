#!/usr/bin/env node
'use strict';
// ══════════════════════════════════════════════════════════════════════
// ACTIVE11 / v13.277 — пять замечаний пользователя:
//   1) одиночный бой: тап при выбранном отряде = ДВИЖЕНИЕ (даже на гекс
//      своего отряда и на метку погибшего); выбор другого — только если
//      гекс недостижим;
//   2) кнопки бутылок КС и фосфорных гранат со СВОИМИ значками (карточки
//      общей фракции больше не отсекаются фильтром A.I.R.F./«пехота»);
//   3) полётные FX в реальных путях атак (ампула, бутылка бутылкомета,
//      бросок бутылок КС);
//   4) ИПП/лечение санитаром: зелёная анимация и подпись «+N»;
//   5) дух: потери ужесточены (8/12/48, сосед −7), бегство своего
//      соседа штрафует соседей.
// ══════════════════════════════════════════════════════════════════════
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');

const results = [];
let failures = 0;
function ok(name, fn) {
  try { fn(); results.push(`✓ ${name}`); }
  catch (e) { failures++; results.push(`✗ ${name} — ${e && e.message}`); }
}
async function evalOk(page, name, fn, arg) {
  try { await page.evaluate(fn, arg); results.push(`✓ ${name}`); }
  catch (e) { failures++; results.push(`✗ ${name} — ${e && e.message}`); }
}

(async () => {
  // ── 0. Исходные пины (быстро, без браузера) ──
  const HTML = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const PLACEMENT = fs.readFileSync(path.join(root, 'js', 'placement.js'), 'utf8');

  // ── п.1: тап → единый путь handleHexAction ──
  ok('п.1: pointerdown в бое фильтрует погибших (tacticalSquadSelectable)', () => {
    assert.match(PLACEMENT, /&& typeof tacticalSquadSelectable === 'function' && tacticalSquadSelectable\(\(appData\.squads \|\| \[\]\)\[i\]\)\)/);
  });
  ok('п.1: pointerup-тап в бое вызывает handleHexAction(keyD, pointD)', () => {
    assert.match(PLACEMENT, /handleHexAction\(keyD, pointD\)/);
    // ветка !d.moved больше не делает прямой mapSelectSquadOnMap(d.idx, …)
    const start = PLACEMENT.indexOf('if (!d.moved) {');
    const endMark = 'handleHexAction(keyD, pointD);';
    const end = PLACEMENT.indexOf(endMark, start);
    assert.ok(start >= 0 && end > start, 'ветка тапа не найдена');
    const tapBranch = PLACEMENT.slice(start, end + endMark.length);
    assert.doesNotMatch(tapBranch, /mapSelectSquadOnMap\(d\.idx/); // прямой выбор только в drag-ветке
    assert.match(tapBranch, /handleHexAction\(keyD, pointD\)/);
  });
  ok('п.1: tacticalSquadSelectable объявлен (только живые)', () => {
    assert.match(HTML, /function tacticalSquadSelectable\(squad\)/);
    assert.match(HTML, /squad\.status !== 'retreated' &&[\s\S]{0,220}fighters \|\| \[\]\)\.some\(f => f && Number\(f\.hp\) > 0\)/);
  });
  ok('п.1: в move-ветке handleHexAction squadIds отфильтрованы', () => {
    assert.match(HTML, /const squadIds = \(hex\.squadIds \|\| \[\]\)\.filter\(id => tacticalSquadSelectable\(appData\.squads\[id\]\)\)/);
    assert.match(HTML, /const otherSquadIds = squadIds\.filter\(id => id !== selectedIdx\)/);
  });

  // ── п.2: карточки и кнопки ──
  ok('п.2: бутылки (platoon) — без фильтра фракции', () => {
    assert.match(HTML, /living\.filter\(s => !s\.armor\)\.forEach\(s => \{ s\.grenades/);
    assert.doesNotMatch(HTML, /!s\.armor && \(!s\.faction \|\| s\.faction === 'A\.I\.R\.F\.'\)\)\.forEach/);
  });
  ok('п.2: фосфор (platoon) — все небронированные, не infSupport', () => {
    assert.match(HTML, /\(hasExplicitTargets \? targeted : living\.filter\(s => !s\.armor\)\)\.forEach\(s => \{\s*\n\s*s\.phosphorusGrenades = 7;/);
  });
  ok('п.2: баттл-кейсы бутылок и фосфора без A.I.R.F./isInfantryOrSupport', () => {
    assert.match(HTML, /const list3 = appData\.squads\.filter\(s => !s\.armor && \(s\.fighters \|\| \[\]\)\.some/);
    assert.match(HTML, /const list = appData\.squads\.filter\(s => !s\.armor && \(s\.fighters \|\| \[\]\)\.some\(f => f\.hp > 0\)\)/);
    assert.doesNotMatch(HTML, /faction === 'A\.I\.R\.F\.' && !s\.armor && isInfantryOrSupport/);
  });
  ok('п.2: кнопка бутылок ведёт на images/бутылки… (не images/cards/)', () => {
    assert.match(HTML, /id="throwMolotovBottles"[\s\S]{0,400}src="images\/бутылки с зажигательной смесью\.png"/);
    assert.doesNotMatch(HTML, /id="throwMolotovBottles"[\s\S]{0,400}images\/cards\//);
  });
  ok('п.2: кнопка фосфора со значком-картинкой (не только 💥)', () => {
    assert.match(HTML, /id="throwPhosphorusGrenades"[\s\S]{0,400}src="images\/фосфорная граната аирф\.png"/);
  });

  // ── п.3: полётные FX ──
  ok('п.3: helper tacticalSpawnAttackFlightFx объявлен', () => {
    assert.match(HTML, /function tacticalSpawnAttackFlightFx\(kind, shooterSquad, targetIdx\)/);
  });
  ok('п.3: спавны в attackAmpulometAtVehicle / attackMolotovCrew / throwMolotovBottles', () => {
    assert.match(HTML, /tacticalSpawnAttackFlightFx\('ampulomet', currentSquad, appData\.map && appData\.map\.attackTargetEnemyIdx\)/);
    assert.match(HTML, /tacticalSpawnAttackFlightFx\('molotovCrew', currentSquad, appData\.map && appData\.map\.attackTargetEnemyIdx\)/);
    assert.match(HTML, /tacticalSpawnAttackFlightFx\('molotovThrow', currentSquad, appData\.map && appData\.map\.attackTargetEnemyIdx\)/);
  });
  ok('п.3: kinds профилируются (ampulomet/molotovCrew/molotovThrow)', () => {
    assert.match(HTML, /k === 'ampulomet'/);
    assert.match(HTML, /k === 'molotovCrew'/);
    assert.match(HTML, /k === 'molotovThrow'/);
  });

  // ── п.4: лечение ──
  ok('п.4: kind heal в профиле, спавне и отрисовке', () => {
    assert.match(HTML, /function tacticalSpawnHealFx\(squad, amount\)/);
    assert.match(HTML, /if \(k === 'heal'\) return \{ family: 'heal'/);
    assert.match(HTML, /opts\.tone === 'heal' \? 'heal'/);
    assert.match(HTML, /\} else if \(fam === 'heal'\) \{/);
    assert.match(HTML, /e\.tone === 'heal' \? '#8effa1'/);
  });
  ok('п.4: спавны лечения в ИПП отряда, ИПП бойца и фазе санитара', () => {
    assert.match(HTML, /tacticalSpawnHealFx\(squad, total\)/);
    assert.match(HTML, /tacticalSpawnHealFx\(squad, 1\)/);
    assert.match(HTML, /tacticalSpawnHealFx\(pick\.squad, pick\.fighter\.hp - beforeHp\)/);
  });
  ok('п.4: подпись урона «−» не тронута (обычный тон #ffe6b0 остался)', () => {
    assert.match(HTML, /ctx\.fillStyle = e\.tone === 'miss' \? '#c8c4b4' : \(e\.tone === 'crit' \? '#ffb54d' : \(e\.tone === 'heal' \? '#8effa1' : '#ffe6b0'\)\)/);
  });

  // ── п.5: дух ──
  ok('п.5: константы духа 8/12/48 и сосед −7', () => {
    assert.match(HTML, /const TACTICAL_MORALE_CASUALTY_LOSS = 8;/);
    assert.match(HTML, /const TACTICAL_MORALE_COMMANDER_LOSS = 12;/);
    assert.match(HTML, /const TACTICAL_MORALE_CASUALTY_CAP = 48;/);
    assert.match(HTML, /const TACTICAL_MORALE_NEARBY_LOSS = 7;/);
  });
  ok('п.5: бегство СВОЕГО соседа по духу штрафует соседей', () => {
    assert.match(HTML, /if \(reason === 'morale'\) tacticalRecordNearbyMoraleLoss\(squad, side\)/);
    assert.match(HTML, /tacticalChangeMoralePoints\(squad, -TACTICAL_MORALE_NEARBY_LOSS\)/);
  });

  // ── версия: исходные пины ──
  ok('версия: APP_VERSION/titles/CACHE/BUILD v13.277', () => {
    assert.match(HTML, /var APP_VERSION = 'v13\.277';/);
    assert.match(HTML, /<title>Боевой модуль v13\.277/);
    assert.doesNotMatch(HTML, /wargame-v13\.275/);
    const sw = fs.readFileSync(path.join(root, 'service-worker.js'), 'utf8');
    assert.match(sw, /CACHE_NAME = 'wargame-v13\.277'/);
    for (const f of ['tactical_ai.js', 'tactical_run.js', 'map_actions.js', 'placement.js', 'cards.js']) {
      const first = fs.readFileSync(path.join(root, 'js', f), 'utf8').split('\n')[0];
      assert.match(first, /BUILD-МАРКЕР: v13\.277/, `${f}: ${first}`);
    }
  });

  for (const line of results) console.log(line);
  if (failures) { console.log(`ИСХОДНЫЕ: ${failures} ошибок из ${results.length}`); process.exit(1); }
  console.log(`Исходные пины ACTIVE11: ${results.length} проверок, 0 ошибок`);

  // ── сервер ──
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json' };
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  const PORT = server.address().port;
  let browser;
  try {
    browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });

    // ══════ Бой: тап-движение, кнопки, лечение, полёт FX ══════
    {
      const page = await browser.newPage({ viewport: { width: 480, height: 800 }, serviceWorkers: 'block' });
      page.on('dialog', d => d.dismiss());
      await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
      await page.evaluate(() => { setCampaignTutorialEnabled(false); quickStartCampaign(); });
      await page.waitForSelector('body.player-op');
      await page.waitForFunction(() => appData.campaign.opUnits.some(u => u.col != null));
      await page.evaluate(() => {
        const c = appData.campaign;
        const own = c.opUnits.find(u => (u.squads || []).length && !u.isDestroyed);
        const enemy = c.enemyOpUnits.find(u => (u.squads || []).length && !u.isDestroyed);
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
        (appData.squads || []).forEach((sq, i) => {
          if (!sq || !Array.isArray(sq.hexPos)) return;
          const k = sq.hexPos.join(',');
          const cell = appData.map.grid && appData.map.grid[k];
          if (cell && Array.isArray(cell.squadIds) && !cell.squadIds.includes(i)) cell.squadIds.push(i);
        });
      });
      await page.waitForFunction(() => typeof appData !== 'undefined' && appData && !!appData.map && Array.isArray(appData.map.centers) && appData.map.centers.length > 0);

      // ── фикстура: A на травяном гексе, живой B и мёртвый D и враг E на соседях ──
      await evalOk(page, 'фикстура: A / живой B / мёртвый D / враг E на соседях', () => {
        const m = appData.map, g = m.grid;
        // ищем травяной гекс с тремя травяными соседями
        let base = null;
        for (const k of Object.keys(g)) {
          if ((g[k].type || 'grass') !== 'grass') continue;
          const nb = (typeof getHexNeighbors === 'function' ? getHexNeighbors(k) : [])
            .filter(x => g[x] && (g[x].type || 'grass') === 'grass');
          if (nb.length >= 3) { base = { k, nb: nb.slice(0, 3) }; break; }
        }
        if (!base) throw new Error('нет травяного гекса с 3 соседями');
        const footOk = s => s && Array.isArray(s.fighters) && s.fighters.some(f => f.hp > 0) && !s.armor && !s.isDestroyed;
        let alive = appData.squads.filter(footOk);
        if (alive.length < 2) throw new Error('нужно ≥2 живых пеших отрядов: ' + alive.length);
        // в штатном взводе бывает всего два пеших — третьего (погибшего) клонируем
        if (alive.length < 3) {
          const clone = JSON.parse(JSON.stringify(alive[0]));
          clone.name = 'Фикстурный отряд D (погибший)';
          delete clone.isDestroyed; delete clone.status;
          appData.squads.push(clone);
          if (typeof actionPoints !== 'undefined') actionPoints[appData.squads.length - 1] = { ap: 99, maxAp: 99 };
          alive = appData.squads.filter(footOk);
        }
        const A = alive[0], B = alive[1], D = alive[2];
        // велосипедный/мотоциклетный отряд должен спешиться перед стрельбой
        A.dismounted = true; B.dismounted = true;
        const E = (m.enemySquads || [])[0];
        if (!E) throw new Error('нет врага');
        const iA = appData.squads.indexOf(A), iB = appData.squads.indexOf(B), iD = appData.squads.indexOf(D);
        const [k0, k1, k2] = base.nb;
        // вычистить A/B/D и врага из всех клеток
        for (const k in g) {
          if (g[k].squadIds) g[k].squadIds = g[k].squadIds.filter(i => i !== iA && i !== iB && i !== iD);
          if (g[k].enemySquadIds) g[k].enemySquadIds = g[k].enemySquadIds.filter(i => i !== 0);
        }
        g[base.k].squadIds = [iA];
        g[k0].squadIds = [iB];
        if (!g[k1].squadIds) g[k1].squadIds = [];
        g[k1].squadIds = [iD];
        if (!g[k2].enemySquadIds) g[k2].enemySquadIds = [];
        g[k2].enemySquadIds = [0];
        A.hexPos = base.k.split(',').map(Number);
        B.hexPos = k0.split(',').map(Number);
        D.hexPos = k1.split(',').map(Number);
        E.hexPos = k2.split(',').map(Number);
        // D — погибший (метка смерти)
        D.fighters.forEach(f => { f.hp = 0; });
        D.isDestroyed = true; D.status = 'destroyed';
        window.__a11 = { iA, iB, iD, aKey: base.k, k0, k1, k2 };
        if (typeof recalcReachable === 'function') recalcReachable(A, base.k);
        if (!m.reachableHexes.includes(k0)) throw new Error('k0 не достижим');
        if (!m.reachableHexes.includes(k1)) throw new Error('k1 не достижим');
        mapSelectSquadOnMap(iA, base.k);
        renderMapActionPanel(); refreshPlayerInterface();
      });
      if (!(await page.evaluate(() => !!window.__a11))) {
        console.log(results.join('\n'));
        throw new Error('фикстура ACTIVE11 не создана (см. лог выше)');
      }

      await evalOk(page, 'кнопка бутылок КС в панели со своим значком', () => {
        const { iA, aKey } = window.__a11;
        const A = appData.squads[iA];
        A.effects = A.effects || {}; A.effects.molotov = true;
        A.molotovBottles = 3;
        A.phosphorusGrenades = 5;
        mapSelectSquadOnMap(iA, aKey);
        renderMapActionPanel();
        const btn = document.getElementById('throwMolotovBottles');
        if (!btn) throw new Error('кнопка бутылок не отрисована');
        const img = btn.querySelector('img');
        if (!img) throw new Error('нет значка у бутылок');
        const src = img.getAttribute('src') || '';
        if (!src.includes('images/бутылки с зажигательной смесью.png')) throw new Error('путь значка: ' + src);
      });

      await evalOk(page, 'кнопка фосфорных гранат в панели со своим значком', () => {
        const btn = document.getElementById('throwPhosphorusGrenades');
        if (!btn) throw new Error('кнопка фосфора не отрисована');
        const img = btn.querySelector('img');
        if (!img) throw new Error('нет значка у фосфора');
        const src = img.getAttribute('src') || '';
        if (!src.includes('images/фосфорная граната аирф.png')) throw new Error('путь значка: ' + src);
      });

      await evalOk(page, 'лечение ИПП: FX heal с подписью «+1»', () => {
        const { iA, aKey } = window.__a11;
        const A = appData.squads[iA];
        A.actionsThisTurn = {};
        if (A.fighters && A.fighters[0]) {
          A.fighters[0].hp = 1;
          A.fighters[0].maxHp = 3;
          A.fighters[0].hasIPP = true;
          A.fighters[0].isAway = false;
        }
        mapSelectSquadOnMap(iA, aKey);
        if (appData.map.tacticalCombatFx) appData.map.tacticalCombatFx.length = 0;
        const used = tacticalUseFighterIPP(A, 0);
        if (!used) throw new Error('tacticalUseFighterIPP вернул false');
        const fx = (appData.map.tacticalCombatFx || []).find(e => e.kind === 'heal');
        if (!fx) throw new Error('нет FX heal');
        if (fx.label !== '+1') throw new Error('подпись: ' + fx.label);
        if (fx.tone !== 'heal') throw new Error('тон: ' + fx.tone);
      });

      await evalOk(page, 'бросок бутылок КС: полётный FX molotovThrow до цели', () => {
        const { iA, aKey, k2 } = window.__a11;
        const A = appData.squads[iA];
        A.actionsThisTurn = {};
        A.movedThisTurn = false;
        A.molotovBottles = Math.max(3, Number(A.molotovBottles) || 0);
        mapSelectSquadOnMap(iA, aKey);
        appData.map.attackTargetEnemyIdx = 0;
        const td = document.getElementById('targetDistance');
        if (td) td.value = ''; // пусто → fallback 1 гекс (проверка «не далее 1 гекса»)
        if (typeof actionPoints !== 'undefined' && actionPoints[iA]) actionPoints[iA].ap = 99;
        if (appData.map.tacticalCombatFx) appData.map.tacticalCombatFx.length = 0;
        const allowed = tacticalActionAllowed(A, 'attack');
        throwMolotovBottles();
        const fx = (appData.map.tacticalCombatFx || []).find(e => e.kind === 'molotovThrow');
        if (!fx) {
          const diag = {
            allowed, ap: (typeof actionPoints !== 'undefined' && actionPoints[iA]) ? actionPoints[iA].ap : null,
            bottles: A.molotovBottles, armor: !!A.armor, dist: getTacticalTargetDistance(1),
            tgt: appData.map.attackTargetEnemyIdx, targetAlive: !!(appData.map.enemySquads || [])[0],
            cur: typeof currentSquadIndex !== 'undefined' ? currentSquadIndex : null
          };
          throw new Error('нет FX molotovThrow; diag=' + JSON.stringify(diag));
        }
        if (fx.to !== k2) throw new Error('FX дошёл не до цели: ' + fx.to + ' ≠ ' + k2);
      });

      // ── п.1: тап по гексу живого B при выбранном A = ДВИЖЕНИЕ ──
      const tapHex = async (key, pointerId) => {
        await page.evaluate(({ key, pointerId }) => {
          const canvas = document.getElementById('gameMap');
          const rect = canvas.getBoundingClientRect();
          const dpr = canvasBackingScale(canvas);
          const center = (appData.map.centers || []).find(c => c.key === key);
          if (!center) throw new Error('нет центра гекса ' + key);
          const cx = rect.left + center.x * (rect.width / (canvas.width / dpr));
          const cy = rect.top + center.y * (rect.height / (canvas.height / dpr));
          const opts = { bubbles: true, cancelable: true, pointerId, pointerType: 'mouse', isPrimary: true, button: 0 };
          canvas.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: cx, clientY: cy, buttons: 1 }, opts)));
          document.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: cx, clientY: cy, buttons: 0 }, opts)));
          // click-событие нужно ТОЛЬКО когда pointerdown отхватился рано (на гексе нет
          // живых своих — ветка тапа не создала drag): в этом случае движение/выбор идёт
          // штатным click-путём handleCanvasClick. Для живых гексов pointerup уже всё
          // сделал, а поздний синтетический click (headless-throttling таймеров) только
          // помешал бы (повторный handleHexAction после suppress-окна).
          const cell = appData.map.grid[key];
          const ids = (cell && Array.isArray(cell.squadIds)) ? cell.squadIds : [];
          const hasAliveOwn = ids.some(i => typeof tacticalSquadSelectable === 'function' && tacticalSquadSelectable(appData.squads[i]));
          if (!hasAliveOwn) {
            canvas.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: cx, clientY: cy, detail: 0 }));
          }
        }, { key, pointerId });
      };

      await page.waitForTimeout(450); // suppress от предыдущих действий
      await evalOk(page, 'тап по гексу живого B при выбранном A — подготовка', () => {
        const { iA, aKey, k0 } = window.__a11;
        const A = appData.squads[iA];
        for (const k in appData.map.grid) {
          if (appData.map.grid[k].squadIds) appData.map.grid[k].squadIds = appData.map.grid[k].squadIds.filter(i => i !== iA);
        }
        if (!appData.map.grid[aKey].squadIds) appData.map.grid[aKey].squadIds = [];
        appData.map.grid[aKey].squadIds.push(iA);
        A.hexPos = aKey.split(',').map(Number);
        A.movedThisTurn = false;
        if (typeof recalcReachable === 'function') recalcReachable(A, aKey);
        mapSelectSquadOnMap(iA, aKey);
        if (appData.map.selectedMoveSquadIdx !== iA) throw new Error('A не выбран');
        if (!appData.map.reachableHexes.includes(k0)) throw new Error('k0 не достижим');
        if (typeof actionPoints !== 'undefined' && actionPoints[iA]) actionPoints[iA].ap = 99;
      });
      await tapHex((await page.evaluate(() => window.__a11.k0)), 77);
      await page.waitForFunction(({ iA, k0 }) => {
        const A = appData.squads[iA];
        return A && A.hexPos.join(',') === k0;
      }, { iA: (await page.evaluate(() => window.__a11.iA)), k0: (await page.evaluate(() => window.__a11.k0)) }, { timeout: 10000 }).catch(() => {});
      await evalOk(page, 'тап по гексу живого B: A идёт туда, выбор остаётся у A (не выбор B)', () => {
        const { iA, iB, k0 } = window.__a11;
        const A = appData.squads[iA];
        const info = (document.getElementById('mapInfo') || {}).textContent || '';
        const diag = `sel=${appData.map.selectedMoveSquadIdx} aPos=${A.hexPos.join(',')} k0=${k0} info="${info}"`;
        if (A.hexPos.join(',') !== k0) throw new Error('A не на k0; ' + diag);
        if (appData.map.selectedMoveSquadIdx !== iA) throw new Error('выбор не у A; ' + diag);
        if (appData.map.selectedMoveSquadIdx === iB) throw new Error('B перехватил выбор; ' + diag);
      });

      // ── п.1: тап по гексу ТОЛЬКО с погибшим = ДВИЖЕНИЕ ──
      await page.waitForTimeout(450);
      await evalOk(page, 'тап по гексу погибшего D при выбранном A — подготовка', () => {
        const { iA, aKey, k1 } = window.__a11;
        const A = appData.squads[iA];
        for (const k in appData.map.grid) {
          if (appData.map.grid[k].squadIds) appData.map.grid[k].squadIds = appData.map.grid[k].squadIds.filter(i => i !== iA);
        }
        if (!appData.map.grid[aKey].squadIds) appData.map.grid[aKey].squadIds = [];
        appData.map.grid[aKey].squadIds.push(iA);
        A.hexPos = aKey.split(',').map(Number);
        A.movedThisTurn = false;
        if (typeof recalcReachable === 'function') recalcReachable(A, aKey);
        mapSelectSquadOnMap(iA, aKey);
        if (appData.map.selectedMoveSquadIdx !== iA) throw new Error('A не выбран');
        if (!appData.map.reachableHexes.includes(k1)) throw new Error('k1 (гекс погибшего) не достижим');
        if (typeof actionPoints !== 'undefined' && actionPoints[iA]) actionPoints[iA].ap = 99;
      });
      await tapHex((await page.evaluate(() => window.__a11.k1)), 78);
      await page.waitForFunction(({ iA, k1 }) => {
        const A = appData.squads[iA];
        return A && A.hexPos.join(',') === k1;
      }, { iA: (await page.evaluate(() => window.__a11.iA)), k1: (await page.evaluate(() => window.__a11.k1)) }, { timeout: 10000 }).catch(() => {});
      await evalOk(page, 'тап по метке смерти: A идёт туда, погибший НЕ выбран', () => {
        const { iA, iD, k1 } = window.__a11;
        const A = appData.squads[iA];
        if (A.hexPos.join(',') !== k1) throw new Error('A не на k1: ' + A.hexPos.join(','));
        if (appData.map.selectedMoveSquadIdx !== iA) throw new Error('выбор не у A: ' + appData.map.selectedMoveSquadIdx);
        if (appData.map.selectedMoveSquadIdx === iD) throw new Error('выбран ПОГИБШИЙ');
      });

      // ── регресс: тап по гексу самого выбранного — снятие выбора ──
      await page.waitForTimeout(450);
      await evalOk(page, 'тап по гексу выбранного A снимает выделение (v13.243)', () => {
        const { iA } = window.__a11;
        const A = appData.squads[iA];
        const aNow = A.hexPos.join(','); // гекс, где A стоит ПОСЛЕ тапов
        mapSelectSquadOnMap(iA, aNow);
        if (appData.map.selectedMoveSquadIdx !== iA) throw new Error('A не выбран перед тапом');
        const canvas = document.getElementById('gameMap');
        const rect = canvas.getBoundingClientRect();
        const dpr = canvasBackingScale(canvas);
        const center = (appData.map.centers || []).find(c => c.key === aNow);
        if (!center) throw new Error('нет центра гекса ' + aNow);
        const cx = rect.left + center.x * (rect.width / (canvas.width / dpr));
        const cy = rect.top + center.y * (rect.height / (canvas.height / dpr));
        const opts = { bubbles: true, cancelable: true, pointerId: 79, pointerType: 'mouse', isPrimary: true, button: 0 };
        canvas.dispatchEvent(new PointerEvent('pointerdown', Object.assign({ clientX: cx, clientY: cy, buttons: 1 }, opts)));
        document.dispatchEvent(new PointerEvent('pointerup', Object.assign({ clientX: cx, clientY: cy, buttons: 0 }, opts)));
        const sel = appData.map.selectedMoveSquadIdx;
        if (sel !== null && sel !== undefined) throw new Error('выбор не снят: ' + sel);
      });
    }

    // ══════ Версия в DOM ══════
    {
      const page = await browser.newPage({ serviceWorkers: 'block' });
      await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'load' });
      await page.waitForFunction(() => document.querySelector('#mainMenu h1'), null, { timeout: 15000 });
      await evalOk(page, 'версия в главном меню v13.277', () => {
        const t = document.querySelector('#mainMenu h1').textContent;
        if (!t.includes('v13.277')) throw new Error('h1: ' + t);
        const badge = document.getElementById('appVersionBadge');
        if (!badge || !badge.textContent.includes('v13.277')) throw new Error('бейдж не v13.277');
        if (!document.title.includes('v13.277')) throw new Error(document.title);
      });
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(r => server.close(r));
  }

  console.log('\n══════════════════════════════════');
  for (const line of results) console.log(line);
  console.log('──────────────────────────────────');
  if (failures) { console.log(`ИТОГ: ${failures} ошибок из ${results.length}`); process.exit(1); }
  console.log(`ИТОГ: ${results.length} проверок, 0 ошибок — ACTIVE11 PASS`);
})().catch(e => { console.error(e); process.exit(1); });
