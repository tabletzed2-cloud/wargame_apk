'use strict';
// Captures key UI screens for a design review. Not part of the test suite.
// One fresh browser per viewport so a mid-run crash cannot wipe the other set.
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const out = path.join(root, 'screenshots');
fs.mkdirSync(out, { recursive: true });

function startServer() {
  return new Promise((resolve) => {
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
    server.listen(0, '0.0.0.0', () => resolve(server));
  });
}

async function captureViewport(vp, server, errors) {
  const tag = vp.width;
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
  try {
    const page = await browser.newPage({ viewport: vp, serviceWorkers: 'block' });
    page.on('pageerror', e => errors.push(`[${tag}] ${e.message}`));
    page.on('dialog', d => d.dismiss());
    await page.goto(base, { waitUntil: 'load' });
    await page.evaluate(() => { localStorage.clear(); });
    await page.goto(base, { waitUntil: 'load' });
    await page.waitForSelector('#mainMenu');
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${tag}-menu.png`, fullPage: false });

    // Главное меню → «更多»
    await page.locator('#mainMenuMore > summary').click().catch(() => {});
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/${tag}-menu-more.png`, fullPage: false });

    // --- Standalone battle setup (roster + placement wizard) ---
    await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; });
    await page.locator('#btnNewBattleMenu').click();
    await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
    await page.evaluate(() => {
      const inf = battleBuilderCatalog('BeVe').find(u => isCardSelectableOpUnit(u));
      battleBuilderAdd(inf, 'player');
      battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => isCardSelectableOpUnit(u)), 'enemy');
      battleBuilderView.side = 'player'; battleBuilderView.pane = 'force'; renderBattleBuilder();
    });
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${tag}-standalone-roster.png`, fullPage: false });

    await page.evaluate(() => {
      try { openTab(null, 'mapTab'); refreshPlayerInterface(); } catch (e) {}
      try { setMapMode('place'); } catch (e) {}
      try { appData.map.placementSquadIdx = 0; handleHexAction('2,2'); } catch (e) {}
      try { placeExistingEnemyOnHex(appData.map.grid['8,8'], 0, '8,8'); appData.map.enemySquads[0].hexPos = [8, 8]; } catch (e) {}
      try { redrawMap(); } catch (e) {}
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${tag}-standalone-setup.png`, fullPage: false });

    const started = await page.evaluate(() => {
      try { appData._standaloneSetup.attackerSide = 'player'; } catch (e) {}
      return standaloneStartBattle();
    });
    console.log(`[${tag}] standaloneStartBattle ->`, started);
    await page.waitForFunction(() => document.body.classList.contains('player-tactical'), null, { polling: 100, timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}/${tag}-standalone-tactical.png`, fullPage: false });
    await page.evaluate(() => {
      const i = appData.squads.findIndex(s => s && s.hexPos && (s.fighters || []).length);
      if (i >= 0) { const s = appData.squads[i]; mapSelectSquadOnMap(i, (s.hexPos || [1,1]).join(',')); }
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${tag}-standalone-tactical-selected.png`, fullPage: false });

    // --- Campaign operational map ---
    await page.evaluate(() => { exitToMainMenu(); quickStartCampaign(); });
    await page.waitForSelector('body.player-op');
    await page.waitForFunction(() => appData.campaign.opUnits.some(u => u.col != null));
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${tag}-operational.png`, fullPage: false });

    await page.locator('[data-player-panel="units"]').click().catch(() => {});
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${tag}-operational-units.png`, fullPage: false });
    await page.keyboard.press('Escape').catch(() => {});

    // --- Campaign tactical battle with a contact fixture ---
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
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${out}/${tag}-tactical-campaign.png`, fullPage: false });
    await page.evaluate(() => {
      const i = appData.squads.findIndex(s => s && s.hexPos && (s.fighters || []).length);
      if (i >= 0) { const s = appData.squads[i]; mapSelectSquadOnMap(i, (s.hexPos || [1,1]).join(',')); }
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${tag}-tactical-campaign-selected.png`, fullPage: false });

    // «Сводка / инструменты» drawer in tactical.
    await page.locator('#playerTacticalMore').click().catch(() => {});
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${out}/${tag}-tactical-drawer.png`, fullPage: false });
    await page.keyboard.press('Escape').catch(() => {});

    // v13.244: «Обучение» mode — separate entry, guided scenario.
    await page.evaluate(() => { try { closeTraining(); } catch (e) {} });
    await page.evaluate(() => { try { closeCampaign(); } catch (e) {} });
    await page.waitForTimeout(300);
    await page.evaluate(() => { try { newTrainingFromMenu(); } catch (e) {} });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${out}/${tag}-training-start.png`, fullPage: false });
    // Select a squad to show the guide advancing + stat bars.
    await page.evaluate(() => {
      const i = appData.squads.findIndex(s => s && s.hexPos && (s.fighters || []).length);
      if (i >= 0) { const s = appData.squads[i]; mapSelectSquadOnMap(i, (s.hexPos || [1,1]).join(',')); }
    });
    await page.waitForTimeout(500);
    await page.screenshot({ path: `${out}/${tag}-training-guide.png`, fullPage: false });
    await page.evaluate(() => { try { closeTraining(); } catch (e) {} });

    await page.close();
  } finally {
    await browser.close();
  }
}

(async () => {
  const server = await startServer();
  const errors = [];
  try {
    for (const vp of [{width:1440,height:1000}, {width:390,height:844}]) {
      await captureViewport(vp, server, errors);
    }
    console.log('Screenshots written to screenshots/. Runtime errors:', errors.length ? errors : 'none');
  } catch (e) {
    console.error('SCREENSHOT SCRIPT ERROR:', e);
  } finally {
    await new Promise(r => server.close(r));
  }
})();
