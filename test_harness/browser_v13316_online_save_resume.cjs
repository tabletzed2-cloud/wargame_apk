'use strict';
// ⚡ v13.316 (онлайн, сохранение прогресса): слот возобновления + «продолжить».
//   • onlineSaveSlotTouch пишет код/роль/режим/ход, троттлит повторные записи,
//     на финише очищает слот;
//   • кнопка главного меню показывается при наличии слота;
//   • onlineSaveAndExit сохраняет слот и выходит в меню;
//   • onlineResumeSavedGame переподключается своим playerId (место найдено),
//     чистит слот при пропавшей/завершённой комнате;
//   • кампания без локальной сессии восстанавливает юниты из пуша комнаты.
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
      const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json', '.svg': 'image/svg+xml' };
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, { waitUntil: 'load' });

    // 1) Slot roundtrip + touch + throttle + finish clears.
    const slot1 = await page.evaluate(() => {
      localStorage.removeItem('wg_online_save_v1');
      ONLINE.code = 'ABCD'; ONLINE.role = 'p2'; ONLINE.playerId = 'me2';
      ONLINE.match = { status: 'playing', gameMode: 'battle', turn: 4 };
      onlineSaveSlotTouch();
      const first = onlineSaveSlotRead();
      const savedAt1 = first && first.savedAt;
      onlineSaveSlotTouch(); // immediate repeat — throttled
      const second = onlineSaveSlotRead();
      onlineSaveSlotTouch('finished');
      const afterFinish = onlineSaveSlotRead();
      return { first, sameSavedAt: !!(first && second && second.savedAt === savedAt1), afterFinish };
    });
    assert.strictEqual(slot1.first.code, 'ABCD', 'slot stores room code');
    assert.strictEqual(slot1.first.role, 'p2', 'slot stores seat role');
    assert.strictEqual(slot1.first.gameMode, 'battle', 'slot stores game mode');
    assert.strictEqual(slot1.first.turn, 4, 'slot stores turn');
    assert.strictEqual(slot1.sameSavedAt, true, 'repeated touch within throttle window does not rewrite');
    assert.strictEqual(slot1.afterFinish, null, 'finished status clears the slot');

    // 2) Main-menu resume button visibility + hint.
    const menuBtn = await page.evaluate(() => {
      ONLINE.match = null; ONLINE.code = null; ONLINE.role = null;
      onlineSaveSlotWrite({ code: 'WXYZ', role: 'p1', playerId: 'me', gameMode: 'campaign', status: 'playing', turn: 7, savedAt: Date.now() });
      onlineRefreshResumeButtons();
      const btn = document.getElementById('btnOnlineResumeMenu');
      const hint = document.getElementById('onlineResumeMenuHint');
      return {
        exists: !!btn,
        visible: !!(btn && btn.style.display !== 'none'),
        hintText: hint ? hint.textContent : ''
      };
    });
    assert.ok(menuBtn.exists, 'main-menu online resume button exists');
    assert.strictEqual(menuBtn.visible, true, 'resume button shown when slot exists');
    assert.ok(/WXYZ/.test(menuBtn.hintText), 'hint names the saved room: ' + menuBtn.hintText);

    // 3) Save & exit: slot written, listener dropped, main menu shown.
    const saveExit = await page.evaluate(() => {
      ONLINE.code = 'ABCD'; ONLINE.role = 'p1'; ONLINE.playerId = 'me';
      ONLINE.match = { code: 'ABCD', status: 'playing', gameMode: 'battle', turn: 2 };
      ONLINE.docRef = {}; ONLINE.listener = null;
      onlineSaveAndExit();
      const slot = onlineSaveSlotRead();
      const menu = document.getElementById('mainMenu');
      return {
        slotCode: slot && slot.code,
        matchCleared: ONLINE.match === null,
        menuShown: !!(menu && menu.style.display !== 'none')
      };
    });
    assert.strictEqual(saveExit.slotCode, 'ABCD', 'save&exit writes the slot');
    assert.strictEqual(saveExit.matchCleared, true, 'save&exit unsubscribes from the room');
    assert.strictEqual(saveExit.menuShown, true, 'save&exit returns to main menu');

    // 4) Resume battle room: own seat found by playerId, subscription rebuilt.
    const resumed = await page.evaluate(async () => {
      const room = {
        code: 'ABCD', gameMode: 'battle', status: 'playing',
        players: {
          p1: { id: 'me', faction: 'BeVe', battleDraft: JSON.stringify({ units: [] }) },
          p2: { id: 'opp', faction: 'A.I.R.F.', battleDraft: JSON.stringify({ units: [] }) }
        },
        battleSetup: { terrainJson: '{}', startTime: 840, attackerRole: 'p1', entryDir: 'W' },
        state: {}
      };
      const ref = {
        get: async () => ({ exists: true, data: () => room }),
        onSnapshot: (cb) => { cb({ exists: true, data: () => room }); return () => {}; },
        delete: () => Promise.resolve()
      };
      ONLINE.db = { collection: () => ({ doc: () => ref }) };
      ONLINE.match = null; ONLINE.code = null; ONLINE.role = null; ONLINE.docRef = null;
      onlineSaveSlotWrite({ code: 'ABCD', role: 'p1', playerId: 'me', gameMode: 'battle', savedAt: Date.now() });
      await onlineResumeSavedGame();
      return { code: ONLINE.code, role: ONLINE.role, matchStatus: ONLINE.match && ONLINE.match.status };
    });
    assert.strictEqual(resumed.code, 'ABCD', 'resume reconnects to saved room');
    assert.strictEqual(resumed.role, 'p1', 'resume restores own seat by playerId');
    assert.strictEqual(resumed.matchStatus, 'playing', 'resume receives the live room snapshot');

    // 5) Resume clears slot for missing / finished rooms.
    const cleared = await page.evaluate(async () => {
      const mkRef = (snap) => ({
        get: async () => snap,
        onSnapshot: (cb) => { cb(snap); return () => {}; },
        delete: () => Promise.resolve()
      });
      const out = {};
      // missing room
      ONLINE.db = { collection: () => ({ doc: () => mkRef({ exists: false, data: () => null }) }) };
      ONLINE.match = null; ONLINE.code = null; ONLINE.role = null;
      onlineSaveSlotWrite({ code: 'GONE', role: 'p1', playerId: 'me', gameMode: 'battle', savedAt: Date.now() });
      await onlineResumeSavedGame();
      out.missingCleared = onlineSaveSlotRead() === null;
      // finished room
      const finRoom = { code: 'DONE', gameMode: 'battle', status: 'finished', players: { p1: { id: 'me' }, p2: { id: 'x' } } };
      ONLINE.db = { collection: () => ({ doc: () => mkRef({ exists: true, data: () => finRoom }) }) };
      ONLINE.match = null; ONLINE.code = null; ONLINE.role = null;
      onlineSaveSlotWrite({ code: 'DONE', role: 'p1', playerId: 'me', gameMode: 'battle', savedAt: Date.now() });
      await onlineResumeSavedGame();
      out.finishedCleared = onlineSaveSlotRead() === null;
      return out;
    });
    assert.strictEqual(cleared.missingCleared, true, 'missing room clears the slot');
    assert.strictEqual(cleared.finishedCleared, true, 'finished room clears the slot');

    // 6) Campaign restore from room push without local session.
    const campRestore = await page.evaluate(async () => {
      const myUnit = { name: 'Пехотный взвод №1', col: 3, row: 4, squads: [{ fighters: [{ hp: 2 }] }] };
      const room = {
        code: 'CAMP', gameMode: 'campaign', status: 'playing', turn: 6, time: 300,
        campaign: 'libertador', scenario: 'valencia',
        players: {
          p1: { id: 'me', faction: 'BeVe', ready: true, placed: true },
          p2: { id: 'opp', faction: 'A.I.R.F.', ready: true, placed: true }
        },
        state: { p1: { units: [myUnit] }, p2: { units: [] } }
      };
      const ref = {
        get: async () => ({ exists: true, data: () => room }),
        onSnapshot: (cb) => { cb({ exists: true, data: () => room }); return () => {}; },
        delete: () => Promise.resolve(),
        update: () => Promise.resolve()
      };
      ONLINE.db = { collection: () => ({ doc: () => ref }) };
      ONLINE.match = null; ONLINE.code = null; ONLINE.role = null; ONLINE.docRef = null;
      appData.campaign = { active: false, online: false, opUnits: [], enemyOpUnits: [], activeBattles: [] };
      onlineSaveSlotWrite({ code: 'CAMP', role: 'p1', playerId: 'me', gameMode: 'campaign', savedAt: Date.now() });
      await onlineResumeSavedGame();
      const c = appData.campaign || {};
      return {
        onlineCode: c.online && c.online.code,
        units: (c.opUnits || []).length,
        unitName: c.opUnits && c.opUnits[0] && c.opUnits[0].name,
        turn: c.currentTurn
      };
    });
    assert.strictEqual(campRestore.onlineCode, 'CAMP', 'campaign session rebuilt for saved room');
    assert.strictEqual(campRestore.units, 1, 'own units restored from room push');
    assert.strictEqual(campRestore.unitName, 'Пехотный взвод №1', 'restored unit is ours');
    assert.strictEqual(campRestore.turn, 6, 'turn restored from room');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    console.log('PASS browser_v13316_online_save_resume');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
