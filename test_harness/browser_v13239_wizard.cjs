'use strict';
// v13.239 в реальном браузере — одиночный бой по шагам мастера:
//  • 1) свой состав → 2) противник и карточки → 3) карта (правка) → 4) расстановка → 5) бой;
//  • иконка у каждой позиции каталога, видимый отклик кнопки «Добавить», счётчик «В составе»;
//  • лишние вкладки скрыты (в подготовке — вся полоса, в бою — всё, кроме «Бой» и «Поле боя»),
//    «Инструменты песочницы» возвращают их;
//  • до старта можно вернуться к составу и карте; «Продолжить» после перезагрузки — тот же шаг;
//  • расстановка: свой отряд выбирается сам, после своих — противник, «⚔️ Начать бой»;
//  • «Длинное дыхание»: метка «готово» у отряда и всплывающее сообщение при срабатывании.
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
  const visibleTabs = page => page.evaluate(() => [...document.querySelectorAll('#battleApp .tablinks')].filter(b => b.offsetParent).map(b => (b.getAttribute('onclick').match(/'(\w+)'/) || [])[1]));
  try {
    for (const viewport of [{width: 390, height: 844}, {width: 1440, height: 1000}]) {
      browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
      const page = await browser.newPage({viewport, serviceWorkers: 'block'}), errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.accept());
      await page.goto(url, {waitUntil: 'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); selectedFaction = 'BeVe'; newStandaloneBattleFromMenu(); });
      await page.waitForFunction(() => document.getElementById('battleBuilderSearch'));
      await page.waitForFunction(() => document.body.classList.contains('standalone-setup'));

      // Шаг 1: шапка мастера, вкладки скрыты, «Далее» недоступна без состава.
      assert.match(await page.locator('#standaloneWizardBar').innerText(), /Шаг 1 из 5 · Ваш состав/);
      assert.deepEqual(await visibleTabs(page), [], 'в подготовке полоса вкладок скрыта');
      const next = page.locator('#standaloneWizardNavPrep .standalone-wizard-next');
      assert(await next.isVisible(), 'кнопка «Далее» видна без прокрутки');
      assert.equal(await next.isDisabled(), true);
      assert.equal(await page.locator('#battleBuilderCatalog article').count(), await page.locator('#battleBuilderCatalog article .battle-builder-icon img').count(), 'у каждой позиции каталога есть иконка');
      assert(await page.locator('#battleBuilderCatalog article .battle-builder-icon img').first().evaluate(img => img.complete && img.naturalWidth > 0 || new Promise(r => img.addEventListener('load', () => r(img.naturalWidth > 0), {once: true}))), 'иконка загружается');

      // Отклик кнопки «Добавить».
      await page.locator('#battleBuilderSearch').fill('1-й взвод (бельг.)');
      await page.waitForFunction(() => document.querySelectorAll('#battleBuilderCatalog article').length === 1);
      await page.locator('#battleBuilderCatalog article button.battle-builder-add').click();
      const added = page.locator('#battleBuilderCatalog article button.battle-builder-add');
      assert.match(await added.innerText(), /✓ Добавлено \(1\)/);
      assert.equal(await added.evaluate(b => b.classList.contains('is-added')), true);
      assert.match(await page.locator('#battleBuilderCatalog article').innerText(), /В составе: 1/);
      assert.match(await page.locator('#battleBuilderStatus').innerText(), /Добавлено: «1-й взвод \(бельг\.\)» → ваш состав/);
      await page.waitForFunction(() => !document.querySelector('#battleBuilderCatalog .battle-builder-add.is-added'), null, {timeout: 4000});
      // ⚡ v13.295 (п.2): после взятия кнопка остаётся недоступной «✓ Уже в составе» —
      //    тот же юнит второй раз не берётся (раньше отклик гас обратно в «Добавить»).
      assert.match(await added.innerText(), /^✓ Уже в составе/, 'после взятия кнопка недоступна: юнит повторно не берётся');
      assert.equal(await added.isDisabled(), true, 'кнопка добавления отключена для уже взятого юнита');
      // Карточка «Длинное дыхание» назначается взводу.
      assert.equal(await page.evaluate(async () => battleBuilderCommitCards(battleBuilderUnits('player')[0], 'player', ['Длинное дыхание'])), true);
      await page.locator('#battleBuilderSearch').fill('');

      // Шаг 2: противник.
      await next.click();
      assert.equal(await page.evaluate(() => standaloneWizardStep()), 'enemy');
      assert.equal(await page.locator('#battleBuilderSide').inputValue(), 'enemy');
      assert.equal(await page.locator('#battleBuilderFaction').inputValue(), 'A.I.R.F.');
      assert.match(await page.locator('#standaloneWizardBar').innerText(), /Шаг 2 из 5 · Противник и его карточки/);
      assert.equal(await next.isDisabled(), true, 'без противника дальше нельзя');
      await page.evaluate(() => { battleBuilderAdd(battleBuilderCatalog('A.I.R.F.').find(u => u.type === 'infantry_platoon'), 'enemy'); });
      // Назад к своему составу и снова вперёд — состав сохраняется.
      await page.locator('#standaloneWizardNavPrep .standalone-wizard-back').click();
      assert.equal(await page.evaluate(() => standaloneWizardStep()), 'player');
      assert.equal(await page.locator('#battleBuilderSide').inputValue(), 'player');
      await next.click();
      assert.equal(await page.evaluate(() => appData.map.enemySquads.length > 0 && battleBuilderView.side), 'enemy');

      // Шаг 3: карта — сразу поле боя, библиотека карт и правка рельефа.
      await next.click();
      await page.waitForFunction(() => document.body.classList.contains('player-tactical'));
      assert.equal(await page.evaluate(() => standaloneWizardStep()), 'map');
      assert(await page.locator('#mapTab').isVisible(), 'после состава — сразу поле боя');
      assert.match(await page.locator('#standaloneSetupPanel').innerText(), /Шаг 3 из 5 · Карта боя/);
      assert.equal(await page.evaluate(() => !!document.querySelector('#standaloneWizardMapSlot #repoMapLoadPanel')), true);
      await page.evaluate(() => refreshPlayerInterface());
      assert.equal(await page.evaluate(() => !!document.querySelector('#standaloneWizardMapSlot #repoMapLoadPanel')), true, 'библиотека карт остаётся в шаге «Карта»');
      await page.locator('#standaloneSetupPanel .standalone-map-edit').click();
      assert.equal(await page.evaluate(() => appData.map.mode), 'edit');
      await page.locator('#standaloneSetupPanel .standalone-map-edit').click();
      assert.equal(await page.evaluate(() => appData.map.mode), 'view');
      assert.deepEqual(await visibleTabs(page), []);

      // Шаг 4: расстановка — свой отряд выбран, клик по гексу ставит его и выбирает следующий.
      await page.locator('#standaloneSetupPanel .standalone-wizard-next').click();
      assert.equal(await page.evaluate(() => standaloneWizardStep()), 'placement');
      assert.equal(await page.evaluate(() => !!document.querySelector('#playerTacticalActions #repoMapLoadPanel')), false, 'библиотека карт ушла из панели после шага «Карта»');
      assert.deepEqual(await page.evaluate(() => [appData.map.mode, appData.map.placementSquadIdx]), ['place', 0]);
      assert.equal(await page.locator('#standaloneWizardOwn [data-battle-place-unit]').count(), await page.evaluate(() => appData.squads.length));
      assert.equal(await page.locator('#standaloneWizardOwn [data-battle-place-unit="0"]').evaluate(b => b.classList.contains('is-selected')), true);
      await page.evaluate(() => handleHexAction('3,3', null));
      assert.deepEqual(await page.evaluate(() => [appData.squads[0].hexPos, appData.map.placementSquadIdx]), [[3, 3], 1]);
      assert.match(await page.locator('#standaloneWizardOwn h4').innerText(), /расставлено 1 из/);
      // Остальные свои — по клику, затем мастер сам переходит к противнику.
      await page.evaluate(() => { for (let i = 1; i < appData.squads.length; i++) handleHexAction(`${3 + (i % 3)},${4 + Math.floor(i / 3)}`, null); });
      assert.deepEqual(await page.evaluate(() => [appData.map.mode, appData.map.placementEnemyIdx]), ['placeEnemy', 0]);
      assert(await page.locator('#standaloneSetupPanel .standalone-place-next-enemy').isVisible(), 'расстановка противника — на виду');
      assert.equal(await page.locator('#standaloneEnemyRoster [data-battle-place-enemy]').count(), await page.evaluate(() => appData.map.enemySquads.length));
      await page.evaluate(() => handleHexAction('4,3', null));
      assert.deepEqual(await page.evaluate(() => [appData.map.enemySquads[0].hexPos, appData.map.placementEnemyIdx]), [[4, 3], 1]);
      // Назад к карте и обратно — расстановка сохраняется.
      await page.locator('#standaloneSetupPanel .standalone-wizard-back').click();
      assert.equal(await page.evaluate(() => standaloneWizardStep()), 'map');
      await page.locator('#standaloneSetupPanel .standalone-wizard-next').click();
      assert.deepEqual(await page.evaluate(() => appData.squads[0].hexPos), [3, 3]);
      await page.evaluate(() => { const e = appData.map.enemySquads; for (let i = 1; i < e.length; i++) handleHexAction(`${12 + (i % 4)},${10 + Math.floor(i / 4)}`, null); });
      assert.equal(await page.evaluate(() => appData.map.mode), 'view');
      assert.match(await page.locator('#standaloneSetupPanel .standalone-wizard-note').innerText(), /Все отряды расставлены/);

      // Песочница возвращает вкладки.
      await page.evaluate(() => { const c = document.getElementById('playerTacticalSandboxToggle'); c.checked = true; c.dispatchEvent(new Event('change')); });
      assert((await visibleTabs(page)).length >= 10, 'в песочнице все вкладки');
      await page.evaluate(() => { const c = document.getElementById('playerTacticalSandboxToggle'); c.checked = false; c.dispatchEvent(new Event('change')); });

      // «Продолжить» после перезагрузки — снова шаг расстановки на поле боя.
      await page.evaluate(() => saveData());
      await page.reload({waitUntil: 'load'});
      await page.evaluate(() => { setCampaignTutorialEnabled(false); continueLastSession(); });
      await page.waitForFunction(() => document.body.classList.contains('player-tactical'));
      assert.equal(await page.evaluate(() => standaloneWizardStep()), 'placement');
      assert.match(await page.locator('#standaloneSetupPanel').innerText(), /Шаг 4 из 5 · Расстановка/);

      // «⚔️ Начать бой» — в бою только «Бой» и «Поле боя».
      await page.locator('#standaloneSetupPanel .standalone-wizard-next[data-wizard-next="battle"]').click();
      assert.equal(await page.evaluate(() => appData._standaloneSetup.started), true);
      await page.waitForFunction(() => document.body.classList.contains('standalone-live'));
      assert.deepEqual(await visibleTabs(page), ['battleTab', 'mapTab']);
      assert(await page.locator('#tacticalRoundBar button[onclick="nextTurn()"]').isVisible(), 'в бою кнопка фазы вернулась');

      // «Длинное дыхание»: метка у отряда, затем всплывающее сообщение при гибели.
      const idx = await page.evaluate(() => appData.squads.findIndex(s => s.effects && s.effects.lastBreath));
      assert(idx >= 0, 'карта назначила эффект отрядам взвода');
      await page.evaluate(i => { mapSelectSquadOnMap(i); renderMapActionPanel(); refreshPlayerInterface(); }, idx);
      assert.match(await page.locator('#battleMapActionPanel').innerText(), /🫁 Длинное дыхание готово/);
      const breath = await page.evaluate(i => {
        const squad = appData.squads[i], foe = appData.map.enemySquads[0];
        const g = appData.map.grid;
        Object.values(g).forEach(c => { c.squadIds = (c.squadIds || []).filter(x => x !== i); c.enemySquadIds = (c.enemySquadIds || []).filter(x => x !== 0); });
        g['8,8'].squadIds.push(i); squad.hexPos = [8, 8]; g['9,8'].enemySquadIds.push(0); foe.hexPos = [9, 8];
        window.rollD6 = () => 6;
        squad.fighters.forEach(f => { f.hp = 0; });
        const before = foe.fighters.reduce((n, f) => n + Math.max(0, Number(f.hp) || 0), 0);
        const fired = tacticalResolveLastBreath(squad);
        return {fired, damage: before - foe.fighters.reduce((n, f) => n + Math.max(0, Number(f.hp) || 0), 0), n: squad.fighters.length};
      }, idx);
      assert.equal(breath.fired, true);
      assert(breath.damage > 0, 'урон по соседней пехоте');
      await page.waitForFunction(() => [...document.querySelectorAll('#toastContainer .ux-toast')].some(t => /Ваша карта «Длинное дыхание»/.test(t.textContent)), null, {timeout: 3000});
      const toast = page.locator('#toastContainer .ux-toast').filter({hasText: 'Длинное дыхание'}).last();
      assert(await toast.isVisible(), 'сообщение видно (последний toast на телефоне)');
      assert.match(await toast.innerText(), /d6=\[6(, 6)*\].*урон по «/);
      assert.match(await page.locator('#log').innerText(), /🫁 .*«Длинное дыхание», d6=/);

      assert.deepEqual(errors, [], errors.join('\n'));
      console.log(`PASS v13.239 ${viewport.width}: standalone wizard (roster → enemy+cards → map/edit → placement → battle), icons and add feedback, hidden tabs outside sandbox, back navigation, resume step, Long Breath ready mark and toast.`);
      await browser.close(); browser = null;
    }
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
