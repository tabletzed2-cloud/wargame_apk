'use strict';
// npm install --no-save --no-package-lock playwright-core @sparticuz/chromium
//
// Regression for the orders-pause (5/5 rounds) resume defect:
//   In a battle where the FIRST side is the enemy, nextTurn() flips the active
//   side to 'enemy' BEFORE pausing for operational orders. After the operational
//   turn resumes the battle, switchToBattle() re-opened it on the enemy's turn,
//   but nothing scheduled the enemy phase — the battle soft-locked on the
//   opponent's turn (player could not advance it). The fix in switchToBattle()
//   explicitly schedules the enemy phase when reopening a non-paused offline
//   campaign battle that is on the enemy's turn.
//
// This test drives the REAL switchToBattle() with a minimal, valid resumed
// battle record and asserts that the enemy phase is scheduled. The phase
// EXECUTION itself is covered by the AI/duel harnesses and the manual probe;
// here we isolate and guard the missing TRIGGER (the fix calls
// window.tacticalEnemyAI.schedulePhase()). schedulePhase is wrapped to record
// the call without running the full AI loop, so the assertion is deterministic.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
(async () => {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 }, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof switchToBattle === 'function' && typeof getTacticalActiveSide === 'function');

    const result = await page.evaluate(async () => {
      const log = [];
      const check = (ok, message) => { if (!ok) throw Error(message); };

      // Build a minimal but valid 20x20 tactical map with one player + one enemy squad.
      const mkFighters = (n) => Array.from({ length: n }, (_, i) => ({ name: 'f' + i, hp: 3, maxHp: 3, weapon: 'винтовка', ammoSmall: 10 }));
      const buildMap = () => {
        const grid = {};
        for (let r = 0; r < 20; r++) for (let c = 0; c < 20; c++) grid[c + ',' + r] = { type: 'grass', level: 0, squadIds: [], enemySquadIds: [] };
        grid['10,9'].squadIds = [0];
        grid['10,7'].enemySquadIds = [0];
        return {
          grid, mapSize: 20, mode: 'view', activeSide: 'enemy',
          enemySquads: [{ name: 'Враг', faction: 'A.I.R.F.', fighters: mkFighters(4), hexPos: [10, 7], opSide: 'enemy' }],
          reconRevealedHexes: [], tacticalPhasesCompleted: 10,
        };
      };
      const buildBattle = (activeSide) => ({
        id: 'reg-battle-' + activeSide,
        hexKey: '8,8',
        placement: { phase: 'done', attackerSide: 'enemy', entryDir: 'SW', battleMode: 'cautious', firstSide: 'enemy', playerReady: true, enemyReady: true },
        cardsChosen: true,
        cardSelectionQueue: [],
        activeSide,
        pausedForOrders: false,
        currentTurn: 11,
        windowStartTurn: 1,
        tacticalPhasesCompleted: 10,
        playerUnitNames: ['Мой взвод'],
        enemyUnitNames: ['Вражий взвод'],
        playerSquads: [{ name: 'Мой взвод', opUnitName: 'Мой взвод', faction: 'BeVe', fighters: mkFighters(4), hexPos: [10, 9] }],
        enemySquads: [{ name: 'Враг', opUnitName: 'Враг', faction: 'A.I.R.F.', fighters: mkFighters(4), hexPos: [10, 7] }],
        tacticalMap: buildMap(),
        actionPoints: { 0: { ap: 12, max: 18 } },
      });

      // Wrap schedulePhase to record the call WITHOUT running the full AI loop.
      const origSchedule = window.tacticalEnemyAI.schedulePhase;
      let scheduled = false;
      window.tacticalEnemyAI.schedulePhase = function () { scheduled = true; return true; };

      // --- Case A: enemy-first resumed battle must auto-schedule the enemy phase.
      appData.campaign = { online: false, active: true, currentTurn: 7, opUnits: [], enemyOpUnits: [], activeBattles: [buildBattle('enemy')] };
      scheduled = false;
      switchToBattle('reg-battle-enemy');
      check(scheduled === true, 'switchToBattle did NOT schedule the enemy phase for a resumed enemy-first battle (soft-lock regression)');
      log.push('A: enemy-first resume scheduled = true');

      // --- Case B (specificity): player-first resumed battle must NOT auto-schedule
      //     from switchToBattle — the player phase is driven by nextTurn(), not here.
      appData.campaign = { online: false, active: true, currentTurn: 7, opUnits: [], enemyOpUnits: [], activeBattles: [buildBattle('player')] };
      scheduled = false;
      switchToBattle('reg-battle-player');
      check(scheduled === false, 'switchToBattle unexpectedly scheduled for a player-first battle (should wait for nextTurn)');
      log.push('B: player-first resume scheduled = false');

      window.tacticalEnemyAI.schedulePhase = origSchedule;
      return log;
    });

    assert.deepEqual(errors, [], 'page errors during resumed-battle reopen');
    console.log('PASS browser v13.279: orders-pause (5/5) resume schedules the enemy phase for enemy-first battles in switchToBattle; player-first battles are not auto-scheduled. Details: ' + JSON.stringify(result));
  } finally { if (browser) await browser.close(); await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });
