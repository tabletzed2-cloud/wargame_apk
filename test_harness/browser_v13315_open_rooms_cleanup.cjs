'use strict';
// ⚡ v13.315 (онлайн, уборка комнат): «вечные» комнаты прошлых сессий.
//   • onlineRoomAgeInfo: без createdAt → устаревшая (скрыта, но не удаляется);
//     lobby старше 3 ч — устаревшая, старше 24 ч — мёртвая (автоудаление);
//   • список по умолчанию показывает только живые комнаты, устаревшие —
//     по тумблеру «Показать устаревшие»;
//   • onlineRoomClose: хост удаляет документ своей комнаты (в т.ч. кампания).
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

    // 1) Classification rules.
    const cls = await page.evaluate(() => {
      const now = Date.now();
      const H = 3600000;
      const mk = (status, ageH) => ({ status, createdAt: ageH == null ? undefined : now - ageH * H });
      return {
        freshLobby: onlineRoomAgeInfo(mk('lobby', 0.5), now),
        staleLobby: onlineRoomAgeInfo(mk('lobby', 5), now),
        deadLobby: onlineRoomAgeInfo(mk('lobby', 30), now),
        undated: onlineRoomAgeInfo(mk('lobby', null), now),
        freshPlaying: onlineRoomAgeInfo(mk('playing', 2), now),
        stalePlaying: onlineRoomAgeInfo(mk('playing', 20), now),
        deadPlaying: onlineRoomAgeInfo(mk('playing', 60), now),
        ancientPlaying: onlineRoomAgeInfo(mk('playing', 24 * 8), now),
        labelFresh: onlineRoomAgeLabel(mk('lobby', 0.5), now),
        labelUndated: onlineRoomAgeLabel(mk('lobby', null), now)
      };
    });
    assert.strictEqual(cls.freshLobby.stale, false, 'fresh lobby is shown');
    assert.strictEqual(cls.staleLobby.stale, true, 'lobby idle >1h is stale (v13.317 presence semantics)');
    assert.strictEqual(cls.staleLobby.veryStale, false, '5h lobby is not auto-deleted yet');
    assert.strictEqual(cls.deadLobby.veryStale, true, 'lobby older than 24h is auto-deleted');
    assert.strictEqual(cls.undated.hasDate, false, 'undated room detected');
    assert.strictEqual(cls.undated.stale, true, 'undated room hidden by default');
    assert.strictEqual(cls.undated.veryStale, false, 'undated room is NOT auto-deleted (no date — no right to decide)');
    assert.strictEqual(cls.freshPlaying.stale, false, '2h playing room is shown');
    assert.strictEqual(cls.stalePlaying.stale, true, 'playing older than 12h is stale');
    assert.strictEqual(cls.deadPlaying.veryStale, false, 'playing idle 60h is stale but NOT auto-deleted yet (v13.317: veryStale at 7d idle)');
    assert.strictEqual(cls.ancientPlaying.veryStale, true, 'playing idle 8 days is auto-deleted');
    assert.ok(/мин назад/.test(cls.labelFresh), 'age label for fresh room: ' + cls.labelFresh);
    assert.ok(/без даты/.test(cls.labelUndated), 'age label for undated room');

    // 2) List rendering with a fake Firestore: fresh shown, stale hidden,
    //    toggle reveals them, very stale dated rooms get deleted.
    const list = await page.evaluate(async () => {
      const now = Date.now(), H = 3600000;
      const deleted = [];
      const mkDoc = (code, data) => ({
        id: code,
        data: () => data,
        ref: { delete: () => { deleted.push(code); return Promise.resolve(); } }
      });
      const docs = [
        mkDoc('FRESH', { code: 'FRESH', status: 'lobby', createdAt: now - 0.2 * H, players: { p1: { faction: 'BeVe' }, p2: null } }),
        mkDoc('OLDUND', { code: 'OLDUND', status: 'lobby', players: { p1: {}, p2: null } }),
        mkDoc('DEAD24', { code: 'DEAD24', status: 'lobby', createdAt: now - 30 * H, players: { p1: {}, p2: null } })
      ];
      ONLINE.db = {
        collection: () => ({
          where: () => ({
            limit: () => ({
              get: async () => ({ forEach: fn => docs.forEach(fn) })
            })
          })
        })
      };
      ONLINE.code = null;
      const box = document.createElement('div');
      box.id = 'onlineOpenRoomsBox';
      document.body.appendChild(box);
      await onlineListOpenRooms(false);
      const freshHtml = box.innerHTML;
      const deletedAfterFirst = deleted.slice();
      await onlineListOpenRooms(true);
      const staleHtml = box.innerHTML;
      return {
        freshShown: freshHtml.includes('FRESH'),
        undatedHidden: !freshHtml.includes('OLDUND'),
        toggleOffered: freshHtml.includes('Показать устаревшие'),
        undatedShownAfterToggle: staleHtml.includes('OLDUND'),
        deletedAfterFirst
      };
    });
    assert.strictEqual(list.freshShown, true, 'fresh room listed by default');
    assert.strictEqual(list.undatedHidden, true, 'undated (old-session) room hidden by default');
    assert.strictEqual(list.toggleOffered, true, 'toggle for stale rooms offered');
    assert.strictEqual(list.undatedShownAfterToggle, true, 'toggle reveals stale rooms');
    assert.deepStrictEqual(list.deletedAfterFirst, ['DEAD24'], 'very stale dated room auto-deleted on list load; undated untouched');

    // 3) Host close removes own room document (campaign lobby button path).
    const closeRes = await page.evaluate(async () => {
      let deletedDoc = false;
      ONLINE.role = 'p1';
      ONLINE.docRef = { delete: () => { deletedDoc = true; return Promise.resolve(); } };
      ONLINE.listener = null;
      const origConfirm = window.confirm;
      window.confirm = () => true;
      try { onlineRoomClose(); } catch (e) {}
      window.confirm = origConfirm;
      ONLINE.role = null; ONLINE.docRef = null;
      return deletedDoc;
    });
    assert.strictEqual(closeRes, true, 'onlineRoomClose deletes the host room document');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    console.log('PASS browser_v13315_open_rooms_cleanup');
  } finally {
    if (browser) await browser.close().catch(() => {});
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
