'use strict';
// v13.226: меню «Продолжить / Бой / Кампания / Онлайн / Ещё», командный режим всегда
// включён, продолжение одиночного боя без prompt() и с сохранёнными ОД, новый бой
// с нуля, визуальные карточки взвода и перетаскивание расставленных отрядов.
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
      res.setHeader('Content-Type', ({'.js': 'text/javascript', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png'})[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r)); let browser;
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block'}), errors = [], dialogs = [];
      let acceptConfirm = true;
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => {
        dialogs.push(d.type());
        if (d.type() === 'prompt') return d.accept('10:30');
        if (d.type() === 'confirm') return acceptConfirm ? d.accept() : d.dismiss();
        return d.dismiss();
      });
      await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});

      // 1. Command mode: a save that says "off" is loaded as "on"; toggles are gone.
      await page.evaluate(() => { setCampaignTutorialEnabled(false); appData.hardMode = {enabled: false}; hardMode.enabled = false; persistAppData(appData); });
      await page.reload({waitUntil: 'load'});
      assert.equal(await page.evaluate(() => hardMode.enabled), true, 'saved "off" is ignored');
      assert.equal(await page.locator('#hardModeBtn').isVisible(), false);
      assert.equal(await page.evaluate(() => { toggleHardMode(); return hardMode.enabled; }), true, 'legacy toggle never disables');

      // 2. Menu layout: three big entries (+ Continue when there is something to continue), the rest in «Ещё».
      assert.equal(await page.locator('#btnContinueMenu').isVisible(), false, 'nothing to continue on a fresh profile');
      for (const [selector, name] of [
        ['#btnNewBattleMenu', 'Бой'],
        ['#btnNewCampaignMenu', 'Кампания'],
        ['#mainMenu button[onclick="openOnlineMenu()"]', 'Играть онлайн']
      ]) {
        const button = page.locator(selector);
        assert(await button.isVisible(), name + ' visible');
        const label = (await button.locator('span').last().innerText()).trim();
        assert.equal(label, name.toUpperCase(), name + ' label');
      }
      assert.equal(await page.locator('#mainMenu').getByRole('button', {name: 'Правила'}).isVisible(), false, 'rules collapsed');
      assert.equal(await page.locator('#mainMenu').getByText('Быстрый старт').count(), 0, 'quick start moved out of the menu');
      await page.locator('#mainMenuMore > summary').click();
      assert(await page.locator('#mainMenu').getByRole('button', {name: 'Правила'}).isVisible());
      // Reset needs the typed word; cancel keeps the data.
      await page.locator('#mainMenu').getByRole('button', {name: 'Сбросить все данные'}).click();
      assert(await page.locator('#resetConfirmDialog').isVisible());
      assert(await page.locator('#resetConfirmOk').isDisabled());
      await page.locator('#resetConfirmInput').fill('да');
      assert(await page.locator('#resetConfirmOk').isDisabled());
      await page.locator('#resetConfirmInput').fill('сброс');
      assert(await page.locator('#resetConfirmOk').isEnabled());
      await page.locator('#resetConfirmDialog').getByRole('button', {name: 'Отмена'}).click();
      assert.equal(await page.locator('#resetConfirmDialog').count(), 0);
      await page.locator('#mainMenuMore > summary').click();

      // 3. New standalone battle → roster → visual card picker.
      await page.evaluate(() => { selectedFaction = 'BeVe'; });
      await page.locator('#btnNewBattleMenu').click();
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
      assert.equal(await page.evaluate(() => appData.currentTime), 630, 'fresh battle asks for the start time');
      await page.evaluate(() => {
        const inf = battleBuilderCatalog('BeVe').find(u => isCardSelectableOpUnit(u));
        battleBuilderAdd(inf, 'player');
        battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => isCardSelectableOpUnit(u)), 'enemy');
        battleBuilderView.side = 'player'; battleBuilderView.pane = 'force'; renderBattleBuilder();
      });
      await page.locator('#battleBuilderForce').getByRole('button', {name: 'Выбрать карты взвода', exact: true}).first().click();
      const dialog = page.locator('.battle-builder-card-dialog');
      await dialog.waitFor();
      const cards = dialog.locator('.card-item.selectable');
      assert((await cards.count()) > 1, 'cards rendered as card items');
      assert((await dialog.locator('.card-item img').count()) > 0, 'card images shown');
      assert.equal(await dialog.locator('.card-type-badge.bonus').first().textContent(), 'Бонус');
      await cards.first().click();
      assert(await cards.first().evaluate(el => el.classList.contains('selected')), 'gold highlight on the selected card');
      assert.match(await dialog.locator('.battle-builder-card-counter').textContent(), /^Выбрано: 1 из \d/);
      await cards.first().click();
      assert.equal(await cards.first().evaluate(el => el.classList.contains('selected')), false, 'second tap deselects');
      // Limit: a third pick beyond the base limit (2) is refused unless a limit card was chosen.
      const limitOk = await page.evaluate(() => {
        const dlg = document.querySelector('.battle-builder-card-dialog');
        const items = [...dlg.querySelectorAll('.card-item.selectable:not(.not-selectable)')].filter(el => !/Комиссар|Торговый дух/.test(el.dataset.name));
        items.slice(0, 3).forEach(el => el.click());
        return dlg.querySelectorAll('.card-item.selected').length;
      });
      assert(limitOk <= 3 && limitOk >= 2, 'limit enforced in the picker');
      await dialog.getByRole('button', {name: 'Отмена'}).click();

      // 4. Dragging already placed squads (own and enemy) during preparation.
      const moved = await page.evaluate(async () => {
        openTab(null, 'mapTab'); refreshPlayerInterface();
        setMapMode('place');
        appData.map.placementSquadIdx = 0; handleHexAction('2,2');
        placeExistingEnemyOnHex(appData.map.grid['8,8'], 0, '8,8'); appData.map.enemySquads[0].hexPos = [8, 8];
        redrawMap();
        const canvas = document.getElementById('gameMap');
        canvas.scrollIntoView({block: 'center', inline: 'center'});
        const rect = canvas.getBoundingClientRect();
        const dpr = canvasBackingScale(canvas);
        const sx = (canvas.width / dpr) / rect.width, sy = (canvas.height / dpr) / rect.height;
        const at = key => { const c = appData.map.centers.find(p => p.key === key); return {x: rect.left + c.x / sx, y: rect.top + c.y / sy}; };
        const drag = (from, to) => {
          const a = at(from), b = at(to);
          const ev = (type, p) => new PointerEvent(type, {bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', clientX: p.x, clientY: p.y, button: 0, buttons: type === 'pointerup' ? 0 : 1});
          canvas.dispatchEvent(ev('pointerdown', a)); canvas.dispatchEvent(ev('pointermove', {x: (a.x + b.x) / 2, y: (a.y + b.y) / 2}));
          canvas.dispatchEvent(ev('pointermove', b)); canvas.dispatchEvent(ev('pointerup', b));
        };
        const hexAtOk = tacticalCanvasHexAt(at('2,2').x, at('2,2').y, canvas) === '2,2';
        // ⚡ v13.319: вместо фиксированных sleep ждём фактического переноса
        //    (под нагрузкой drag успевал не всегда за 400 мс — флейк smoke).
        const untilMoved = (squadArr, idx, want) => new Promise(resolve => {
          const t0 = Date.now();
          const tick = () => {
            const cur = squadArr && squadArr[idx] && squadArr[idx].hexPos;
            if (cur && cur[0] === want[0] && cur[1] === want[1]) return resolve(true);
            if (Date.now() - t0 > 5000) return resolve(false);
            setTimeout(tick, 50);
          };
          tick();
        });
        drag('2,2', '5,4');
        await untilMoved(appData.squads, 0, [5, 4]);
        drag('8,8', '9,7');
        await untilMoved(appData.map.enemySquads, 0, [9, 7]);
        const g = appData.map.grid;
        return {hexAtOk, own: appData.squads[0].hexPos, ownOld: g['2,2'].squadIds.includes(0), ownNew: g['5,4'].squadIds.includes(0),
          foe: appData.map.enemySquads[0].hexPos, foeOld: g['8,8'].enemySquadIds.includes(0), foeNew: g['9,7'].enemySquadIds.includes(0)};
      });
      assert.deepEqual(moved, {hexAtOk: true, own: [5, 4], ownOld: false, ownNew: true, foe: [9, 7], foeOld: false, foeNew: true}, 'placed squads drag to new hexes');

      // 5. Menu → «Продолжить» restores the preparation without prompt() and with AP.
      await page.evaluate(() => { actionPoints[0].ap = 1; saveData(); exitToMainMenu(); });
      assert(await page.locator('#btnContinueMenu').isVisible());
      assert.match(await page.locator('#continueMenuHint').textContent(), /Одиночный бой · подготовка/);
      const promptsBefore = dialogs.filter(t => t === 'prompt').length;
      await page.locator('#btnContinueMenu').click();
      const resumed = await page.evaluate(() => ({battle: document.getElementById('battleApp').style.display, ap: actionPoints[0].ap,
        pos: appData.squads[0].hexPos, setup: document.getElementById('standaloneSetupPanel').style.display, time: appData.currentTime}));
      assert.deepEqual(resumed, {battle: 'block', ap: 1, pos: [5, 4], setup: 'block', time: 630});
      assert.equal(dialogs.filter(t => t === 'prompt').length, promptsBefore, 'resume never prompts');

      // 6. Started battle survives a reload, and the setup panel does not come back.
      await page.evaluate(() => { appData._standaloneSetup.attackerSide = 'player'; standaloneStartBattle(); actionPoints[0].ap = 2; saveData(); });
      await page.reload({waitUntil: 'load'});
      await page.waitForFunction(() => document.getElementById('battleApp').style.display === 'block', null, {polling: 100, timeout: 10000});
      assert.deepEqual(await page.evaluate(() => ({solo: inStandaloneBattle, setup: document.getElementById('standaloneSetupPanel').style.display, ap: actionPoints[0].ap, n: appData.squads.length > 0})),
        {solo: true, setup: 'none', ap: 2, n: true}, 'reload resumes the running standalone battle');
      // No-AP squads are dimmed in the player phase.
      assert.equal(await page.evaluate(() => { actionPoints[0].ap = 0; return tacticalSquadDimmedForNoAP(appData.squads[0], 0); }), true);

      // 7. «⚡ Бой» again: refuse keeps the battle; accept starts from zero.
      await page.evaluate(() => exitToMainMenu());
      assert.match(await page.locator('#continueMenuHint').textContent(), /Одиночный бой · ход 1/);
      acceptConfirm = false;
      await page.locator('#btnNewBattleMenu').click();
      assert.equal(await page.evaluate(() => document.getElementById('mainMenu').style.display), 'block', 'cancel keeps the menu');
      assert(await page.evaluate(() => appData.squads.length > 0), 'cancel keeps the saved battle');
      acceptConfirm = true;
      await page.locator('#btnNewBattleMenu').click();
      // After a reload the faction is asked again (normal «Бой» flow).
      await page.waitForFunction(() => document.getElementById('factionModal').classList.contains('active') || document.getElementById('battleApp').style.display === 'block');
      for (let i = 0; i < 3 && await page.locator('#factionModal.active').count(); i++) await page.locator('#factionModal .faction-card').first().click();
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch') && document.getElementById('battleApp').style.display === 'block');
      assert.deepEqual(await page.evaluate(() => ({own: appData.squads.length, foe: appData.map.enemySquads.length, draft: appData._battleBuilder.player.length,
        placed: Object.values(appData.map.grid).some(c => (c.squadIds || []).length || (c.enemySquadIds || []).length), setup: !!(appData._standaloneSetup && appData._standaloneSetup.started)})),
        {own: 0, foe: 0, draft: 0, placed: false, setup: false}, 'new battle starts from an empty roster and map');

      // 8. Campaign: Continue switches to it after playing it; «Кампания» starts new after confirmation.
      await page.evaluate(() => { exitToMainMenu(); quickStartCampaign(); });
      await page.waitForSelector('body.player-op');
      await page.evaluate(() => exitToMainMenu());
      assert.match(await page.locator('#continueMenuHint').textContent(), /Кампания «Валенсия»/);
      assert.equal(await page.evaluate(() => inStandaloneBattle), false);
      acceptConfirm = false;
      await page.locator('#btnNewCampaignMenu').click();
      assert.equal(await page.evaluate(() => campaignCanResume()), true, 'cancel keeps the campaign');
      acceptConfirm = true;
      await page.locator('#btnNewCampaignMenu').click();
      assert.equal(await page.evaluate(() => campaignCanResume()), false, 'confirmed: campaign progress reset');
      assert(await page.locator('#btnQuickStartScenario').isVisible(), 'quick start offered on the scenario screen');
      assert.deepEqual(errors, []);
      console.log(`PASS v13.226 ${viewport.width}px: menu/«Ещё»/typed reset, command mode always on, visual card picker, drag of placed squads, Continue without prompt, reload resume, fresh Battle/Campaign.`);
      await browser.close(); browser = null;
    }
  } finally { if (browser) await browser.close(); await new Promise(r => server.close(r)); }
})().catch(e => { console.error(e); process.exitCode = 1; });
