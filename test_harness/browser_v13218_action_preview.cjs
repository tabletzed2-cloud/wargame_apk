'use strict';
// Presentation regression: real DOM, real control handlers, mobile and desktop.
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
    for (const viewport of [{width:390,height:844}, {width:1440,height:1000}]) {
      browser = await chromium.launch({executablePath:await portable.executablePath(), args:portable.args, headless:true});
      const page = await browser.newPage({viewport, serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      page.on('dialog', d => d.dismiss());
      await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
      // v13.227: окно «Перед атакой» теперь по желанию — этот тест проверяет именно его.
      await page.evaluate(() => setAttackConfirmEnabled(true));
      await page.evaluate(() => {
        setCampaignTutorialEnabled(false); showOnlyAppScreen('battleApp');
        appData.currentBattleId = null; appData.campaign.active = false; appData.campaign.online = false;
        currentTurn = 1; TACTICAL_MAP_SIZE = 20; inStandaloneBattle = true;
        const foot = (name, col, faction = 'BeVe') => ({ name, faction, hexPos:[col,5], fighters:[{ name:'Стрелок', hp:8, maxHp:8, weapon:getFactionWeapons(faction)[0].name }],
          baseMorale:100, currentMorale:100, tacticalMoraleScaleVersion:1, tacticalMoraleInitializedBattleId:'preview', ammoSmall:30, grenades:4, effects:{}, detected:true });
        appData.squads = [foot('Стрелки',5)];
        appData.map = {grid:{}, centers:[], mode:'view', zoomLevel:1, baseHexSize:20, enemySquads:[foot('Контрольная цель',6,'A.I.R.F.')], selectedMoveSquadIdx:0, activeSide:'player'};
        for(let r=0;r<20;r++) for(let c=0;c<20;c++) appData.map.grid[c+','+r]={type:'grass',level:0,squadIds:[],enemySquadIds:[],markers:[]};
        appData.map.grid['5,5'].squadIds=[0]; appData.map.grid['6,5'].enemySquadIds=[0];
        appData.modifiers=[]; currentSquad=appData.squads[0]; currentSquadIndex=0; actionPoints={0:{ap:20,maxAp:20}};
        showHexEditorMapTab(); initMap(); updateUI(); renderMapActionPanel(); redrawMap();
      });
      await page.waitForFunction(() => document.body.classList.contains('player-tactical'));
      // Multiple forecasts are completely read-only, including legacy morale and globals.
      await page.evaluate(() => {
        const snap = () => JSON.stringify({appData, actionPoints, currentTurn, morale, targetDistance:document.getElementById('targetDistance').value, cover:document.getElementById('coverTarget').value});
        const before = snap(); const oldRandom = Math.random, oldSave = saveData;
        Math.random = () => { throw Error('preview rolled RNG'); }; saveData = () => { throw Error('preview saved game'); };
        try {
          for(let i=0;i<3;i++) {
            const model=buildMapAttackPreview(0,0,'smallArms');
            if(!model.ok || model.cost!==2) throw Error('unexpected model '+JSON.stringify(model));
          }
          if(snap()!==before) throw Error('preview mutated game');
        } finally { Math.random=oldRandom; saveData=oldSave; }
        // Target can become hidden or be merely an obsolete detected marker.
        const e=appData.map.enemySquads[0]; e.hidden=true;
        if(JSON.stringify(buildMapAttackPreview(0,0,'smallArms')).includes(e.name)) throw Error('hidden name leaked');
        e.hidden=false;
        const oldVision=tacticalEnemyHexVisibleNow; tacticalEnemyHexVisibleNow=()=>false;
        try { if(buildMapAttackPreview(0,0,'smallArms').ok) throw Error('stale detected target accepted'); } finally { tacticalEnemyHexVisibleNow=oldVision; }
        actionPoints[0].ap=0;
        if(buildMapAttackPreview(0,0,'smallArms').ok) throw Error('no AP must block preview');
        actionPoints[0].ap=20;
        const ammo=currentSquad.ammoSmall;currentSquad.ammoSmall=0;
        if(buildMapAttackPreview(0,0,'smallArms').ok) throw Error('no ammunition must block preview');currentSquad.ammoSmall=ammo;
        appData.map.activeSide='enemy';
        if(buildMapAttackPreview(0,0,'smallArms').ok) throw Error('enemy phase must block preview');appData.map.activeSide='player';
      });
      const before = await page.evaluate(() => JSON.stringify({ap:actionPoints, ammo:currentSquad.ammoSmall, hp:appData.map.enemySquads[0].fighters[0].hp}));
      // Inject into the touched map-list/preview surface, not unrelated legacy editors.
      await page.evaluate(() => { appData.map.enemySquads[0].name='Цель <img src=x onerror="window.previewXSS=1">'; });
      await page.locator('#battleMapActionPanel button[onclick="mapAction(\'smallArms\')"]').click();
      const target = page.locator('#battleMapActionPanel button[onclick="mapPreviewTarget(0)"]');
      await target.click();
      assert(await page.locator('#attackPreviewDialog').isVisible());
      // v13.266: легитимные картинки-эмблемы действий (btn_*.png) не считаем —
    //    страж следит именно за внедрённой разметкой из имени цели.
    assert.equal(await page.locator('#attackPreviewDialog img:not([src^="images/btn_"]), #battleMapActionPanel b img:not([src^="images/btn_"])').count(),0,'target names remain text, not injected markup');
      assert.equal(await page.evaluate(() => window.previewXSS || 0),0);
      assert.match(await page.locator('#attackPreviewDialog').innerText(), /Стоимость: 1 ОД/);
      const rect = await page.locator('#attackPreviewDialog').boundingBox();
      assert(rect.x >= 0 && rect.x + rect.width <= viewport.width && rect.y >= 0 && rect.y + rect.height <= viewport.height, 'preview fits viewport');
      await page.screenshot({path:`node_modules/ui-attack-preview-${viewport.width}.png`});
      await page.keyboard.press('Escape');
      assert(await page.locator('#attackPreviewDialog').isHidden());
      assert.equal(await page.evaluate(() => JSON.stringify({ap:actionPoints, ammo:currentSquad.ammoSmall, hp:appData.map.enemySquads[0].fighters[0].hp})),before,'cancel spends nothing');
      await page.evaluate(() => { appData.map.enemySquads[0].name='Контрольная цель'; });
      await target.click();
      // Resource changes while the modal is open cause a refreshed forecast, not an attack.
      await page.evaluate(() => { actionPoints[0].ap=18; });
      await page.locator('#attackPreviewConfirm').click();
      assert.match(await page.locator('#attackPreviewDialog').innerText(), /Обстановка изменилась/);
      assert.equal(await page.evaluate(() => getAP(0)),18);
      await page.locator('#attackPreviewConfirm').click();
      assert(await page.locator('#attackPreviewDialog').isHidden());
      assert.equal(await page.evaluate(() => getAP(0)),16,'confirmed attack uses the original dispatcher and exact original AP cost');
      assert(await page.evaluate(() => currentSquad.ammoSmall < 30),'confirmed attack consumes ammo');
      // Repeated clicks open one dialog, no delayed close handler cancels the new preview.
      await page.evaluate(() => { mapAction('grenades'); mapPreviewTarget(0); mapPreviewTarget(0); });
      await page.waitForTimeout(30);
      assert(await page.locator('#attackPreviewDialog').isVisible());
      assert(await page.evaluate(() => !!playerAttackPreview));
      await page.evaluate(() => { appData.map.enemySquads[0].hidden=true; });
      await page.locator('#attackPreviewConfirm').click();
      assert(await page.locator('#attackPreviewConfirm').isDisabled());
      assert(!await page.locator('#attackPreviewDialog').innerText().then(t => t.includes('Контрольная цель')),'lost target name is removed on refresh');
      await page.keyboard.press('Escape');
      await page.evaluate(() => {
        const e=appData.map.enemySquads[0]; e.hidden=false; e.armor={hull:10}; e.isVehicle=true;
        mapAction('satchel'); mapPreviewTarget(0);
      });
      await page.locator('#attackPreviewGrenades').fill('3');
      await page.locator('#attackPreviewGrenades').dispatchEvent('change');
      assert.match(await page.locator('#attackPreviewDialog').innerText(), /пробитие 21 мм/);
      assert.equal(await page.evaluate(()=>currentSquad.grenades),4,'choosing satchel size is read-only');
      await page.keyboard.press('Escape');
      // Real operational draft: parser diagnostics, then pre-submit consequences and ETA.
      await page.evaluate(() => { setCampaignTutorialEnabled(false); quickStartCampaign(); });
      await page.waitForFunction(() => document.body.classList.contains('player-op') && appData.campaign.opUnits.some(u=>u.col!=null));
      await page.evaluate(() => {
        const c=appData.campaign;c.opSetupStage='orders';hardMode.enabled=true;placementLocked=true;
        c.selectedOpUnit=c.opUnits.find(u=>u.col!=null && u.type==='battalion_hq') || c.opUnits[0];
        hardMode.orders=[]; hardMode.pendingOrders=[];hardMode.messengerQueue=[];
        hardMode.messengers.battalion={available:2,active:[]};
        redrawOperationalMap(); opOpenCommandMenu();
      });
      await page.locator('#opCommandMenu [data-category="move"]').click();
      assert.match(await page.locator('.order-consequence-preview').innerText(), /Приказ ещё не готов/);
      await page.evaluate(() => {
        const u=appData.campaign.selectedOpUnit;
        opOperationalUiState.draft.waypoints=[{col:u.col,row:u.row}];
        window.previewOrderSnapshot=JSON.stringify({orders:hardMode.orders,pending:hardMode.pendingOrders,pool:hardMode.messengers,ammo:u.squads.map(s=>s.ammoSmall)});
      });
      await page.locator('#opCommandMenu [data-draft-field="moveMode"]').selectOption('stealth');
      assert.match(await page.locator('.order-consequence-preview').innerText(), /Скрытное движение/);
      assert.match(await page.locator('.op-arrival-preview').innerText(), /прибытие|Срок|Время|маршрут/);
      assert(await page.evaluate(() => {
        const u=appData.campaign.selectedOpUnit;
        return window.previewOrderSnapshot===JSON.stringify({orders:hardMode.orders,pending:hardMode.pendingOrders,pool:hardMode.messengers,ammo:u.squads.map(s=>s.ammoSmall)});
      }),'preview creates no order, reserves no courier and consumes no ammo');
      await page.locator('#opCommandMenu [data-cmd="submit"]').scrollIntoViewIfNeeded();
      await page.screenshot({path:`node_modules/ui-order-preview-${viewport.width}.png`});
      await page.locator('#opCommandMenu [data-cmd="submit"]').click();
      assert(await page.evaluate(() => hardMode.orders.length + hardMode.pendingOrders.length + hardMode.messengerQueue.length > 0), 'only explicit submission creates an order');
      assert.deepEqual(errors,[]);
      await browser.close();browser=null;
    }
    console.log('PASS browser v13.218: read-only previews, AP/ammo/phase/FoW guards, safe names, real confirm/cancel/revalidation, original attack dispatch and operational draft consequences/ETA on mobile and desktop.');
  } finally {
    if(browser) await browser.close();
    await new Promise(r=>server.close(r));
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
