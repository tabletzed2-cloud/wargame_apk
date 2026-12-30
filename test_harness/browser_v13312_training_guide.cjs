'use strict';
// v13.312: доработка обучения по кампании по 9 пунктам пользователя:
//  п.1 точные названия кнопок в гиде; п.2 нет подсказки карт после раздачи;
//  п.3 подсветка кнопок текущего шага; п.4 короткие шаги (28 вместо 13);
//  п.5 обстрел САУ 20 минут; п.6 иконка юнита-получателя в «Связи»;
//  п.7 подпись получателя кнопок выдачи; п.8 скриптовое обнаружение врага
//  разведкой; п.9 сопровождение не штурмует само (зеркало без assault/attack).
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
      const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css','.png':'image/png','.json':'application/json'};
      res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath:await portable.executablePath(), args:portable.args, headless:true});
    const page = await browser.newPage({viewport:{width:1440,height:1000}, serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});

    await page.evaluate(() => newCampaignTrainingFromMenu());
    await page.waitForFunction(() => appData.campaign && appData.campaign.active, null, {timeout: 8000});
    await page.waitForTimeout(800);

    // п.4: шагов стало больше, у каждого есть задача; п.1: точные подписи кнопок.
    const stepsInfo = await page.evaluate(() => {
      const byId = {};
      CAMPAIGN_TRAINING_STEPS.forEach(s => { byId[s.id] = s; });
      return {
        total: CAMPAIGN_TRAINING_STEPS.length,
        allTasks: CAMPAIGN_TRAINING_STEPS.every(s => typeof s.task === 'string' && s.task.length > 0),
        radioText: byId.communications_radio.text,
        phoneText: byId.communications_phone.text,
        orderDText: byId.order_d.text,
        hasLegacy: ['placement','communications','cards','orders','order_a','order_b','order_c','order_d','order_e','order_f','order_g','order_h'].every(id => !!byId[id]),
      };
    });
    assert.ok(stepsInfo.total >= 25, `expected >=25 short steps, got ${stepsInfo.total}`);
    assert.ok(stepsInfo.allTasks, 'every step has a task');
    assert.ok(stepsInfo.hasLegacy, 'legacy step ids preserved');
    assert.ok(stepsInfo.radioText.includes('📻 Выдать рацию выбранному'), 'radio step uses exact button name');
    assert.ok(stepsInfo.phoneText.includes('📞 Выдать телефон и вручную проложить кабель'), 'phone step uses exact button name');
    assert.ok(/20/.test(stepsInfo.orderDText), 'order_d text mentions 20 minutes (п.5)');

    // п.5: проверка обстрела САУ принимает 20 минут и отвергает 19.
    const shellCheck = await page.evaluate(() => {
      const units = appData.campaign.opUnits || [];
      const sauIdx = units.findIndex(u => u && u.type === 'sau_battery');
      hardMode.orders = hardMode.orders || [];
      const mk = (mins, id) => ({ id, fromUnitId: 0, toUnitId: sauIdx, type: 'shoot', orderType: 'shoot', status: 'active', shellMinutes: mins, targetHex: '2,11' });
      hardMode.orders.push(mk(19, 'probe19'));
      hardMode.orders.push({ id: 'probe-faw', fromUnitId: 0, toUnitId: sauIdx, type: 'fire_at_will', orderType: 'fire_at_will', status: 'active' });
      const step = CAMPAIGN_TRAINING_STEPS.find(s => s.id === 'order_d');
      const with19 = campaignTrainingOrdersTaskDone(step);
      const ord19 = hardMode.orders.find(o => o.id === 'probe19');
      if (ord19) ord19.shellMinutes = 20;
      const with20 = campaignTrainingOrdersTaskDone(step);
      return { sauIdx, with19, with20 };
    });
    assert.ok(shellCheck.sauIdx >= 0, 'SAU unit present in training');
    assert.strictEqual(shellCheck.with19, false, 'order_d rejects 19-minute shell');
    assert.strictEqual(shellCheck.with20, true, 'order_d accepts 20-minute shell');

    // п.8: скриптовое обнаружение — завершённая миссия по маршруту до 2,11 раскрывает врага.
    const detect = await page.evaluate(() => {
      const enemy = (appData.campaign.enemyOpUnits || []).find(e => e && /развед/i.test(String(e.name || '')));
      if (!enemy) return { found: false };
      enemy.detected = false;
      appData.campaign.reconMissions = [{ id: 'probe-m', route: [{col:5,row:9},{col:3,row:10},{col:2,row:11}], currentHex: {col:2,row:11}, status: 'completed' }];
      const scripted = campaignTrainingScriptedDetection();
      return { found: true, scripted, detected: enemy.detected === true };
    });
    assert.ok(detect.found && detect.scripted && detect.detected, 'scripted detection reveals passive enemy after recon mission');

    // п.3: подсветка кнопок текущего шага.
    const hl = await page.evaluate(() => {
      campaignTrainingGuide.manualNav = true;
      campaignTrainingGuide.collapsed = false;
      campaignTrainingGuide.idx = CAMPAIGN_TRAINING_STEPS.findIndex(s => s.id === 'communications_radio');
      renderCampaignTrainingGuide();
      const btn = document.querySelector('button[onclick="assignRadioToSelected()"]');
      return { exists: !!btn, highlighted: !!(btn && btn.classList.contains('training-hl')) };
    });
    assert.ok(hl.exists && hl.highlighted, 'current-step button is highlighted');

    // п.2: после раздачи карт подсказка не появляется.
    const hint = await page.evaluate(() => {
      appData.campaign.initialPlatoonCardsAssigned = true;
      showCampaignCardTrainingHint();
      const overlay = document.getElementById('campaignCardTrainingHintOverlay');
      return { hidden: !overlay || overlay.style.display === 'none' };
    });
    assert.ok(hint.hidden, 'card hint suppressed after cards are dealt');

    // пп.6,7: панель связи — иконка юнита-получателя и подпись получателя.
    const comm = await page.evaluate(() => {
      const units = appData.campaign.opUnits || [];
      const infIdx = units.findIndex(u => u && u.type === 'infantry_platoon');
      const eq = signalAssignmentsFor('radio');
      eq.assigned.push({ id: 'probe-radio', unitId: infIdx, status: 'active' });
      appData.campaign.selectedOpUnit = units[infIdx];
      renderCommunicationPanel();
      const listHtml = (document.getElementById('radiosList') || {}).innerHTML || '';
      const recipientText = (document.getElementById('commRecipientLine') || {}).textContent || '';
      const unitIcon = units[infIdx] && units[infIdx].icon;
      return {
        listHasUnitIcon: !!unitIcon && listHtml.includes(unitIcon),
        listHasRadioIcon: listHtml.includes('images/рация.png'),
        recipientNamesUnit: !!units[infIdx] && recipientText.includes(units[infIdx].name),
      };
    });
    assert.ok(comm.listHasUnitIcon, 'issued radio row shows recipient unit icon (п.6)');
    assert.ok(!comm.listHasRadioIcon, 'issued radio row no longer shows radio icon (п.6)');
    assert.ok(comm.recipientNamesUnit, 'recipient line names the selected unit (п.7)');

    // п.9: сопровождение НЕ штурмует само — assault зеркалится как ignore, attack не зеркалится.
    const escort = await page.evaluate(() => {
      const units = appData.campaign.opUnits || [];
      const bikeIdx = units.findIndex(u => u && u.type === 'bicycle_platoon');
      const carIdx = units.findIndex(u => u && u.type === 'vehicle');
      const hqIdx = units.findIndex(u => u && (u.type === 'battalion_hq' || u.type === 'hq'));
      hardMode.orders.push({ id: 'probe-escort', fromUnitId: hqIdx, toUnitId: carIdx, type: 'escort', escortInfantryId: bikeIdx, status: 'active' });
      const leaderAssault = { id: 'probe-leader-a', fromUnitId: hqIdx, toUnitId: bikeIdx, type: 'move', behavior: 'assault', targetHex: '2,11', waypoints: [{col:2,row:11}], status: 'active' };
      hardMode.orders.push(leaderAssault);
      const copiedMove = mirrorOrderToEscorts(leaderAssault);
      const copy = (hardMode.orders || []).find(o => o && Number(o.toUnitId) === carIdx && o.type === 'move' && o.id !== 'probe-leader-a');
      const leaderAttack = { id: 'probe-leader-b', fromUnitId: hqIdx, toUnitId: bikeIdx, type: 'attack', targetHex: '2,11', waypoints: [{col:2,row:11}], status: 'active' };
      const copiedAttack = mirrorOrderToEscorts(leaderAttack);
      return { copiedMove, copyBehavior: copy ? copy.behavior : null, copiedAttack };
    });
    assert.strictEqual(escort.copiedMove, 1, 'escort follows the move order');
    assert.strictEqual(escort.copyBehavior, 'ignore', 'escort copy does not inherit assault behavior');
    assert.strictEqual(escort.copiedAttack, 0, 'attack order is not mirrored to escort');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.312: campaign training guide (exact buttons, highlight, short steps, 20-min shell, recipient icons, scripted detection, escort)');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
