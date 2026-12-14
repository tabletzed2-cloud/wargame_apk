'use strict';
// ИИ против ИИ: балансные прогоны одиночного боя в headless-браузере.
// Обе стороны играет тактический ИИ: фазу стороны «игрока» ИИ проводит, временно
// меняя стороны местами (appData.squads ⇄ map.enemySquads, squadIds ⇄ enemySquadIds,
// атакующий ⇄ обороняющийся), фазу противника — штатным планировщиком.
//
//   node tools/ai_duel.cjs [прогонов=3] [раундов=6] [сценарий]
//
// Отчёт: потери бойцов, выбитая/обездвиженная техника, отошедшие отряды,
// число выстрелов по технике и попаданий. Не входит в npm test (случайные броски).
const {chromium} = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const RUNS = Math.max(1, Number(process.argv[2]) || 3);
const ROUNDS = Math.max(1, Number(process.argv[3]) || 6);
const ONLY = process.argv[4] || '';

// attacker — сторона «игрока» (A), defender — сторона противника (B).
const SCENARIOS = [
  {id: 'tanks-vs-pto', title: 'A.I.R.F. танки + пехота атакуют BeVe пехоту с ПТО',
    attacker: {faction: 'A.I.R.F.', units: ['tank_platoon', 'infantry_platoon']},
    defender: {faction: 'BeVe', units: ['infantry_platoon', 'at_battery']}},
  {id: 'ba-vs-trench', title: 'BeVe бронеавтомобили + пехота атакуют A.I.R.F. пехоту в окопах',
    attacker: {faction: 'BeVe', units: ['armored_vehicle_platoon', 'infantry_platoon']},
    defender: {faction: 'A.I.R.F.', units: ['infantry_platoon']}},
  {id: 'tanks-vs-infantry', title: 'A.I.R.F. танки атакуют BeVe пехоту без ПТО',
    attacker: {faction: 'A.I.R.F.', units: ['tank_platoon']},
    defender: {faction: 'BeVe', units: ['infantry_platoon']}},
  // ⚡ v13.234: машины с открытой рубкой против пехоты с бутылками КС и связками.
  {id: 'btr-vs-molotov', title: 'A.I.R.F. БТР Llanero + пехота атакуют BeVe пехоту с бутылками КС',
    attacker: {faction: 'A.I.R.F.', units: ['btr_platoon', 'infantry_platoon']},
    defender: {faction: 'BeVe', units: ['infantry_platoon'], molotov: true}},
  {id: 'sau-vs-molotov', title: 'BeVe САУ Brugge + пехота атакуют A.I.R.F. пехоту с бутылками КС',
    attacker: {faction: 'BeVe', units: ['sau_battery', 'infantry_platoon']},
    defender: {faction: 'A.I.R.F.', units: ['infantry_platoon'], molotov: true}}
];

// ⚡ v13.257 (итерация 11, измерение баланса п.1): ИСХОД БОЯ.
//    Раньше отчёт писал только потери, и понять, кто выиграл, было нельзя: два
//    прогона с одинаковыми потерями могли кончиться по-разному. Без счёта побед
//    нельзя ни поставить базовую линию, ни утверждать, что правка ИИ не
//    сдвинула баланс.
//    Правило простое и симметричное: победитель — сторона, у которой остались
//    боеспособные отряды; остались обе — сравниваем долю сохранённых бойцов
//    (урон за фазы считается одинаково для обеих сторон, так что это честно);
//    Разница в пределах 15 процентных пунктов — ничья, иначе случайные броски выдавали бы
//    «победу» там, где бой шёл на равных.
function duelSurvivors(list) {
  return (list || []).filter(s => s && !s.destroyed && !s.gone && Number(s.fighters) > 0);
}
function duelOutcome(startA, startB, endA, endB) {
  const total = list => (list || []).reduce((n, s) => n + Math.max(0, Number(s.fighters) || 0), 0);
  const a0 = total(startA), b0 = total(startB);
  const a1 = total(duelSurvivors(endA)), b1 = total(duelSurvivors(endB));
  const aAlive = duelSurvivors(endA).length, bAlive = duelSurvivors(endB).length;
  const shareA = a1 / Math.max(1, a0), shareB = b1 / Math.max(1, b0);
  let winner = 'draw', reason = '';
  if (aAlive > 0 && bAlive === 0) { winner = 'A'; reason = 'Обороняющийся уничтожен'; }
  else if (bAlive > 0 && aAlive === 0) { winner = 'B'; reason = 'Атакующий уничтожен'; }
  else if (aAlive === 0 && bAlive === 0) { winner = 'draw'; reason = 'Обе стороны выбиты'; }
  else {
    // A = атакующий (снимок appData.squads), B = обороняющийся (enemySquads):
    // коды победителей и тексты причин должны называть одну и ту же сторону.
    if (Math.abs(shareA - shareB) < 0.15) { winner = 'draw'; reason = `Ничья: сохранились ${Math.round(shareA * 100)}% против ${Math.round(shareB * 100)}%`; }
    else if (shareA > shareB) { winner = 'A'; reason = `Атакующий сохранил ${Math.round(shareA * 100)}% бойцов против ${Math.round(shareB * 100)}%`; }
    else { winner = 'B'; reason = `Обороняющийся сохранил ${Math.round(shareB * 100)}% бойцов против ${Math.round(shareA * 100)}%`; }
  }
  return { winner, reason, attackers0: a0, attackers1: a1, defenders0: b0, defenders1: b1,
    attackersAlive: aAlive, defendersAlive: bAlive,
    attackersShare: Number(shareA.toFixed(3)), defendersShare: Number(shareB.toFixed(3)) };
}
const DUEL_TALLY = { A: 0, B: 0, draw: 0 };
// Чистые функции отчёта экспортируются для регрессии: считать исход можно
// без браузера, и это единственная часть дуэли, которую можно проверить в CI.
module.exports = { duelOutcome, duelSurvivors };
if (require.main !== module) return;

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
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const launch = async () => chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
  let browser = null;
  const summary = [];
  try {
    for (const sc of SCENARIOS.filter(s => !ONLY || s.id === ONLY)) {
      const runs = [];
      for (let run = 0; run < RUNS; run++) {
        // Отдельный браузер на прогон: портативный Chromium не переживает много вкладок подряд.
        browser = await launch();
        const page = await browser.newPage({viewport: {width: 1440, height: 1000}, serviceWorkers: 'block'});
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        page.on('dialog', d => d.type() === 'prompt' ? d.accept('10:30') : d.accept());
        await page.goto(url, {waitUntil: 'load'});
        await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
        await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
        const result = await page.evaluate(async ({sc, rounds}) => {
          const r = await fetch('maps/высота_142.json'); const m = await r.json();
          standaloneApplyTerrain(m.grid || m.currentMap.grid, 'maps/высота_142.json', m.baseHexSize, m.zoomLevel);
          const add = (side, spec) => spec.units.forEach(type => {
            const unit = battleBuilderCatalog(spec.faction).find(u => u.type === type);
            if (!unit) throw new Error(`нет ${type} у ${spec.faction}`);
            battleBuilderAdd(unit, side);
          });
          add('player', sc.attacker); add('enemy', sc.defender);
          openTab(null, 'mapTab'); refreshPlayerInterface();
          Object.assign(standaloneSetupState(), {attackerSide: 'player', entryDirs: ['W']});
          standaloneStartBattle();
          // бутылки КС у обороняющейся пехоты (как карта «Коктейль Молотова»)
          if (sc.defender.molotov) appData.map.enemySquads.forEach(s => {
            if (!s || s.armor || /ДОТ/.test(s.name || '')) return;
            s.effects = Object.assign({}, s.effects, {molotov: true});
            s.grenades = Math.max(Number(s.grenades) || 0, 6);
          });
          const snapshot = list => list.map(s => ({name: s.name, armor: !!s.armor,
            fighters: (s.fighters || []).filter(f => f && Number(f.hp) > 0).length}));
          const startA = snapshot(appData.squads), startB = snapshot(appData.map.enemySquads);
          const stats = {gunShotsAtArmor: 0, gunHitsAtArmor: 0, heVolleys: 0, gunsKnockedOut: 0, maneuverPhases: 0, overruns: 0, flares: 0,
            openTopChecks: 0, openTopStrikes: 0, openTopHeavy: 0, openTopDamage: 0, closedCrewSafe: 0};
          const origLog = window.log;
          let armorAttack = false;
          const allLogs = [];
          window.log = function (msg) {
            const t = String(msg);
            allLogs.push(t);
            if (/^=== /.test(t)) armorAttack = /АТАКА ПО БРОНЕТЕХНИКЕ/.test(t);
            if (armorAttack && /^✅ .*Попадание!/.test(t)) { stats.gunShotsAtArmor++; stats.gunHitsAtArmor++; }
            if (armorAttack && /^❌ .*Промах \(d10=/.test(t)) stats.gunShotsAtArmor++;
            if (/утюжит окоп/.test(t)) stats.overruns++;
            if (/^=== ОРУДИЯ \/ МИНОМЁТЫ ===/.test(t)) stats.heVolleys++;
            if (/выведено из строя осколочным/.test(t)) stats.gunsKnockedOut++;
            if (/🚀/.test(t) && /ракет/.test(t)) stats.flares++;
            if (/Открытая рубка «/.test(t)) {
              stats.openTopChecks++;
              if (/достаёт людей внутри/.test(t)) stats.openTopStrikes++;
              stats.openTopHeavy += (t.match(/сильный удар/g) || []).length;
              const dmg = t.match(/— урон (\d+)/); if (dmg) stats.openTopDamage += Number(dmg[1]);
            }
            if (/закрытая машина — экипаж не задет|закрытая броня — струя/.test(t)) stats.closedCrewSafe++;
            return origLog.apply(this, arguments);
          };
          // ИИ включает манёвр только когда ВИДИТ орудие в 5 гексах — замаскированный ПТО
          // до первого выстрела манёвра не вызывает (счётчик честный, а не сломанный).
          const countManeuver = list => { stats.maneuverPhases += list.filter(s => s && s.armor && s.tacticalManeuveringThisPhase).length; };
          const swap = () => {
            const map = appData.map;
            const a = appData.squads; appData.squads = map.enemySquads; map.enemySquads = a;
            Object.values(map.grid).forEach(cell => {
              const p = cell.squadIds || []; cell.squadIds = cell.enemySquadIds || []; cell.enemySquadIds = p;
            });
            map.attackerSide = map.attackerSide === 'enemy' ? 'player' : 'enemy';
          };
          const alive = list => list.filter(s => s && !s.isDestroyed && !s.isRetreated && !s.isSurrendered &&
            (s.fighters || []).some(f => f && Number(f.hp) > 0));
          const waitPlayer = () => new Promise((resolve, reject) => {
            const t0 = Date.now();
            const tick = () => {
              if (getTacticalActiveSide() === 'player' && !window.tacticalEnemyAI.isPhaseRunning()) return resolve();
              if (Date.now() - t0 > 30000) return reject(new Error('фаза ИИ не завершилась'));
              setTimeout(tick, 25);
            };
            tick();
          });
          const stalemate = window.tacticalEnemyStalemateUpdate;
          let phases = 0;
          try {
            for (let round = 0; round < rounds; round++) {
              if (!alive(appData.squads).length || !alive(appData.map.enemySquads).length) break;
              // фаза A: ИИ за «игрока»
              swap();
              setTacticalActiveSide('enemy');
              resetTacticalEnemyPhaseAP();
              window.tacticalEnemyStalemateUpdate = () => {};
              try { window.tacticalEnemyAI.runPhase(); } finally { window.tacticalEnemyStalemateUpdate = stalemate; }
              countManeuver(appData.map.enemySquads);
              swap();
              setTacticalActiveSide('player');
              phases++;
              nextTurn();          // конец фазы A → планировщик проводит фазу B
              await waitPlayer();
              countManeuver(appData.map.enemySquads);
              phases++;
            }
          } finally { window.log = origLog; }
          const end = list => list.map(s => ({name: s.name, armor: !!s.armor,
            fighters: (s.fighters || []).filter(f => f && Number(f.hp) > 0).length,
            destroyed: !!s.isDestroyed, immobilized: !!(s.isImmobilized || (typeof armorDriverDown === 'function' && armorDriverDown(s))),
            gone: !!(s.isRetreated || s.isSurrendered || s.isRouting)}));
          return {phases, startA, startB, endA: end(appData.squads), endB: end(appData.map.enemySquads), stats, logs: allLogs};
        }, {sc, rounds: ROUNDS});
        result.errors = errors;
        result.outcome = duelOutcome(result.startA, result.startB, result.endA, result.endB);
        if (process.env.AI_DUEL_LOG) fs.writeFileSync(path.join(root, 'node_modules', `ai-duel-${sc.id}-${run}.log`), result.logs.join('\n'));
        delete result.logs;
        runs.push(result);
        await browser.close(); browser = null;
      }
      const agg = side => {
        const s = {fighters0: 0, fighters1: 0, armor0: 0, armorLost: 0, armorImmob: 0, squadsGone: 0};
        runs.forEach(r => {
          const start = side === 'A' ? r.startA : r.startB, end = side === 'A' ? r.endA : r.endB;
          start.forEach(x => { s.fighters0 += x.fighters; if (x.armor) s.armor0++; });
          end.forEach(x => {
            s.fighters1 += x.fighters;
            if (x.armor && (x.destroyed || x.fighters === 0)) s.armorLost++;
            else if (x.armor && x.immobilized) s.armorImmob++;
            if (x.gone) s.squadsGone++;
          });
        });
        return s;
      };
      const A = agg('A'), B = agg('B');
      const tally = runs.reduce((acc, r) => { acc[r.outcome.winner] = (acc[r.outcome.winner] || 0) + 1; return acc; },
        { A: 0, B: 0, draw: 0 });
      DUEL_TALLY.A += tally.A; DUEL_TALLY.B += tally.B; DUEL_TALLY.draw += tally.draw;
      const st = runs.reduce((acc, r) => { Object.keys(r.stats).forEach(k => acc[k] = (acc[k] || 0) + r.stats[k]); return acc; }, {});
      const pct = (a, b) => b ? Math.round(100 * (b - a) / b) + '%' : '—';
      const line = `\n=== ${sc.title} (${RUNS}×${ROUNDS} раундов) ===\n` +
        `  Атакующий: потери бойцов ${pct(A.fighters1, A.fighters0)} (${A.fighters0}→${A.fighters1}), техника выбита ${A.armorLost}/${A.armor0}, обездвижена ${A.armorImmob}, отошло отрядов ${A.squadsGone}\n` +
        `  Обороняющийся: потери бойцов ${pct(B.fighters1, B.fighters0)} (${B.fighters0}→${B.fighters1}), техника выбита ${B.armorLost}/${B.armor0}, обездвижена ${B.armorImmob}, отошло отрядов ${B.squadsGone}\n` +
        `  Исход: атакующий ${tally.A}, обороняющийся ${tally.B}, ничья ${tally.draw} из ${runs.length}\n` +
        `  ${runs.map((r, i) => `прогон ${i + 1}: ${r.outcome.winner} (${r.outcome.reason})`).join('; ')}\n` +
        `  События: ${JSON.stringify(st)}; фаз сыграно: ${runs.map(r => r.phases).join(', ')}` +
        (runs.some(r => r.errors.length) ? `\n  ⚠️ Ошибки страницы: ${[...new Set(runs.flatMap(r => r.errors))].slice(0, 5).join(' | ')}` : '');
      console.log(line);
      summary.push({id: sc.id, A, B, events: st, tally,
        outcomes: runs.map(r => r.outcome), runs});
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
  if (summary.length > 1) {
    const total = DUEL_TALLY.A + DUEL_TALLY.B + DUEL_TALLY.draw;
    console.log(`\n=== ИГОГО: атакующий ${DUEL_TALLY.A}, обороняющийся ${DUEL_TALLY.B}, ничья ${DUEL_TALLY.draw} из ${total} ===`);
  }
  const out = path.join(root, 'node_modules', 'ai-duel-report.json');
  try { fs.writeFileSync(out, JSON.stringify(summary, null, 2)); console.log(`\nПодробности: ${path.relative(root, out)}`); } catch (e) {}
})().catch(e => { console.error(e); process.exit(1); });
