'use strict';
// v13.246: 7 remarks on campaign training (обучение кампании) — меню перекрывались
// и были недоступны, особенно на телефоне.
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
    await page.waitForFunction(() => (appData.campaign.opUnits || []).length > 0, null, {timeout: 8000});
    await page.waitForSelector('#campaignTrainingGuidePanel', {timeout: 5000});

    // --- Замечание 1/3/5/7: гид автоматически сворачивается при открытии меню. ---
    // Связь: showCommunicationPanel сворачивает гид.
    await page.evaluate(() => { campaignTrainingGuide.idx = 0; renderCampaignTrainingGuide(); });
    const guideOpenBefore = await page.evaluate(() => {
      const p = document.getElementById('campaignTrainingGuidePanel');
      return { collapsed: (p.classList.contains('is-collapsed') || p.classList.contains('is-collapsed-round')), height: p.offsetHeight };
    });
    assert.ok(!guideOpenBefore.collapsed, 'guide expanded before comm panel opens (remark 1)');
    await page.evaluate(() => {
      appData.campaign.opSetupStage = 'communications';
      try { showCommunicationPanel(true); } catch (e) {}
    });
    await page.waitForFunction(() => {
      const p = document.getElementById('communicationPanel');
      return p && p.style.display === 'block';
    }, null, {timeout: 5000});
    const afterComm = await page.evaluate(() => {
      const p = document.getElementById('campaignTrainingGuidePanel');
      const btn = document.querySelector('#campaignTrainingGuidePanel .training-guide-collapse') || document.querySelector('#campaignTrainingGuidePanel .training-guide-fab'); // ⚡ v13.319: свёрнутый гид — круглая кнопка (v13.250)
      return {
        collapsed: (p.classList.contains('is-collapsed') || p.classList.contains('is-collapsed-round')),
        expandText: btn ? btn.getAttribute('title') : '',
        display: getComputedStyle(p).display,
      };
    });
    assert.ok(afterComm.collapsed, 'guide auto-collapsed when comm panel opened (remark 1)');
    assert(/развернуть/i.test(afterComm.expandText), 'collapsed guide offers «развернуть» affordance (remark 1)');
    assert.notStrictEqual(afterComm.display, 'none', 'collapsed guide still visible, not hidden (remark 5)');

    // Раздача карт: openInitialCardDistributionStage сворачивает гид.
    const cardsYield = await page.evaluate(() => {
      // Сбросим гид обратно в развернутое состояние и откроем этап раздачи карт.
      const p = document.getElementById('campaignTrainingGuidePanel');
      if (campaignTrainingGuide && campaignTrainingGuide.collapsed) toggleCampaignTrainingGuide();
      appData.campaign.opSetupStage = 'cards';
      const ok = openInitialCardDistributionStage(true);
      const after = {
        ok: ok,
        collapsed: (p.classList.contains('is-collapsed') || p.classList.contains('is-collapsed-round')),
        overlayVisible: (() => {
          const o = document.getElementById('initialCardStageOverlay');
          return o ? getComputedStyle(o).display !== 'none' : false;
        })(),
      };
      return after;
    });
    assert.ok(cardsYield.ok, 'card distribution stage opens (remark 3)');
    assert.ok(cardsYield.collapsed, 'guide auto-collapsed when card stage opened (remark 3)');
    assert.ok(cardsYield.overlayVisible, 'card distribution overlay is visible (remark 3)');
    // Закрываем оверлей раздачи карт, чтобы продолжить.
    await page.evaluate(() => {
      const btn = document.getElementById('initialCardStageCloseBtn') || document.querySelector('#initialCardStageOverlay .btn-close') || document.querySelector('#initialCardStageOverlay button');
      if (btn) btn.click();
      else document.getElementById('initialCardStageOverlay').style.display = 'none';
    });

    // Раздача приказов: открытие меню приказов (около выбранного юнита)
    // сворачивает гид и закрывает карточку юнита.
    // Доведём кампанию до этапа приказов: размещение → ДОты → связь → карты → приказы.
    const unitTarget = await page.evaluate(() => {
      const p = document.getElementById('campaignTrainingGuidePanel');
      if (campaignTrainingGuide && campaignTrainingGuide.collapsed) toggleCampaignTrainingGuide();
      closeOpUnitInfoPopup();
      if (typeof finishPlacement === 'function') { try { finishPlacement(); } catch (e) {} }
      try { placementLocked = true; } catch (e) {}
      appData.campaign.opSetupStage = 'orders';
      if (typeof setOpMapMode === 'function') setOpMapMode('view');
      if (typeof renderSetup === 'function') renderSetup();
      const unit = (appData.campaign.opUnits || []).find(u => u && !isStaticOpUnit(u) && u.ap > 0 && Number.isFinite(u.col) && Number.isFinite(u.row));
      if (!unit) return 'no-unit';
      const c = opHexCenter(unit.col, unit.row);
      const canvas = document.getElementById('opMapCanvas');
      const rect = canvas.getBoundingClientRect();
      const dprOp = (typeof canvasBackingScale === 'function') ? canvasBackingScale(canvas) : 1;
      const scaleX = (canvas.width / dprOp) / rect.width;
      const scaleY = (canvas.height / dprOp) / rect.height;
      return {
        x: rect.left + c.x / scaleX,
        y: rect.top + c.y / scaleY,
        name: unit.name,
      };
    });
    assert.notStrictEqual(unitTarget, 'no-unit', 'a placed movable unit exists for orders test (remark 7)');
    // Клик по юниту на карте открывает карточку (remark 4: раньше гид перекрывал
    // кнопку «Приказ», поэтому orders были недоступны).
    await page.evaluate((coord) => {
      const ev = new PointerEvent('click', { clientX: coord.x, clientY: coord.y, bubbles: true });
      window.handleOpMapClick(ev);
    }, { x: unitTarget.x, y: unitTarget.y });
    await page.waitForFunction(() => {
      const popup = document.getElementById('opUnitInfoPopup');
      return popup && !popup.hidden;
    }, null, {timeout: 5000});
    const clickYield = await page.evaluate(() => {
      const p = document.getElementById('campaignTrainingGuidePanel');
      return { collapsed: (p.classList.contains('is-collapsed') || p.classList.contains('is-collapsed-round')) };
    });
    assert.ok(clickYield.collapsed, 'clicking a unit on orders stage collapses the guide (remark 4)');
    // Открываем меню приказов кнопкой «Приказ» (рядом с выбранным юнитом):
    // оно сворачивает гид и закрывает карточку юнита (remark 7).
    const ordersYield = await page.evaluate(() => {
      const p = document.getElementById('campaignTrainingGuidePanel');
      if (campaignTrainingGuide && campaignTrainingGuide.collapsed) toggleCampaignTrainingGuide();
      const popup = document.getElementById('opUnitInfoPopup');
      const popupOpen = popup && !popup.hidden;
      const bar = document.getElementById('opQuickActions');
      const orderBtn = bar ? bar.querySelector('[data-quick-action="order"]') : null;
      if (!orderBtn) return { popupOpen, popupAfter: false, collapsed: (p.classList.contains('is-collapsed') || p.classList.contains('is-collapsed-round')), orderBtn: false };
      orderBtn.click();
      const popupAfter = popup ? popup.hidden : true;
      return { popupOpen, popupAfter, collapsed: (p.classList.contains('is-collapsed') || p.classList.contains('is-collapsed-round')), orderBtn: true };
    });
    assert.ok(ordersYield.orderBtn, 'order button is available next to the selected unit (remark 7)');
    assert.ok(ordersYield.collapsed, 'guide auto-collapsed when orders menu opened (remark 7)');
    assert.ok(ordersYield.popupOpen, 'unit popup was open before orders menu (remark 7)');
    assert.ok(ordersYield.popupAfter, 'orders menu closes the unit popup (remark 7)');
    // Меню приказов должно быть видно выше карточки юнита (z-index).
    const menuOpen = await page.evaluate(() => {
      const m = document.getElementById('opCommandMenu');
      return m ? m.style.display === 'block' : false;
    });
    assert.ok(menuOpen, 'orders menu is visible after clicking the order button (remark 7)');
    await page.evaluate(() => {
      const bar = document.getElementById('opQuickActions');
      const btn = bar ? bar.querySelector('[data-quick-action="close"]') : null;
      if (btn) btn.click();
    });
    await page.waitForTimeout(200);

    // --- Замечание 2: мобильный скролл — у панелей side-panel есть touch-scroll. ---
    const scrollCss = await page.evaluate(() => {
      const panel = document.querySelector('.op-side-panel');
      const guide = document.getElementById('campaignTrainingGuidePanel');
      const pick = el => {
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { overscroll: cs.overscrollBehavior, touchAction: cs.touchAction, webkit: cs.webkitOverflowScrolling };
      };
      return { side: pick(panel), guide: pick(guide) };
    });
    if (scrollCss.side) {
      assert(/contain/.test(scrollCss.side.overscroll || ''), 'side panel has overscroll-behavior contain (remark 2)');
      assert(/pan-y/.test(scrollCss.side.touchAction || ''), 'side panel touch-action pan-y (remark 2)');
    }
    if (scrollCss.guide) {
      assert(/contain/.test(scrollCss.guide.overscroll || ''), 'guide panel has overscroll-behavior contain (remark 2)');
    }

    // --- Замечание 6: панель связи не перекрывает весь экран; есть кнопка закрытия. ---
    const commLayout = await page.evaluate(() => {
      const panel = document.getElementById('communicationPanel');
      const cs = getComputedStyle(panel);
      const head = panel.querySelector('.op-panel-head');
      const closeBtn = panel.querySelector('.op-comm-close, [title*="Закрыть"], button');
      const body = panel.querySelector('.op-comm-body, .op-panel-body, .op-side-panel-body');
      // Кнопка «✖» должна вызывать closeOperationalSidePanels.
      let closesPanel = false;
      const target = panel.querySelector('#commCloseBtn') ||
        panel.querySelector('button[aria-label*="Закрыть"]');
      if (target) {
        const before = panel.style.display;
        target.click();
        closesPanel = panel.style.display === 'none' || panel.style.display === 'none';
        panel.style.display = before;
      }
      return {
        position: cs.position,
        hasHead: !!head,
        closeButtonFound: !!target,
        closesPanel,
      };
    });
    assert.ok(commLayout.closeButtonFound, 'comm panel has a close button (remark 6)');
    assert.ok(commLayout.closesPanel, 'comm panel close button closes the panel (remark 6)');

    // Замечание 6 (sticky): кнопки назначения звена закреплены снизу панели.
    await page.evaluate(() => showCommunicationPanel(true));
    await page.waitForFunction(() => {
      const p = document.getElementById('communicationPanel');
      return p && p.style.display === 'block';
    }, null, {timeout: 5000});
    const stickyActions = await page.evaluate(() => {
      const el = document.querySelector('#communicationPanel .op-comm-actions');
      if (!el) return 'no-actions';
      const cs = getComputedStyle(el);
      return { position: cs.position, bottom: cs.bottom };
    });
    assert.notStrictEqual(stickyActions, 'no-actions', 'comm assign actions have class op-comm-actions (remark 6)');
    assert.strictEqual(stickyActions.position, 'sticky', 'comm assign actions are sticky (remark 6)');
    await page.evaluate(() => closeOperationalSidePanels());

    // --- Замечание 4/7 (z-index): командное меню и панель быстрых действий
    // выше карточки юнита (.op-unit-drawer, z-index 1890). ---
    const zCheck = await page.evaluate(() => {
      const q = document.getElementById('opQuickActions');
      const m = document.getElementById('opCommandMenu');
      const d = document.querySelector('.op-unit-drawer');
      const read = el => el ? parseInt(getComputedStyle(el).zIndex || '0', 10) : 0;
      return { quick: read(q), menu: read(m), drawer: read(d) };
    });
    assert.ok(zCheck.quick > zCheck.drawer, `#opQuickActions z (${zCheck.quick}) above unit drawer z (${zCheck.drawer}) (remark 4/7)`);
    assert.ok(zCheck.menu > zCheck.drawer, `#opCommandMenu z (${zCheck.menu}) above unit drawer z (${zCheck.drawer}) (remark 4/7)`);

    // --- Замечание 5: на телефоне гид с правого нижнего угла — не перекрывает
    // левую панель связи. Проверим медиа-запрос на мобильном вьюпорте. ---
    await page.setViewportSize({width: 420, height: 780});
    await page.waitForTimeout(300);
    const mobileGuide = await page.evaluate(() => {
      // Развернём гид, чтобы проверить компактное ограничение для телефона.
      if (campaignTrainingGuide && campaignTrainingGuide.collapsed) toggleCampaignTrainingGuide();
      const p = document.getElementById('campaignTrainingGuidePanel');
      const cs = getComputedStyle(p);
      return {
        right: cs.right, left: cs.left, bottom: cs.bottom,
        width: cs.width, maxHeight: cs.maxHeight,
      };
    });
    assert.notStrictEqual(mobileGuide.right, 'auto', `guide anchored right on phone (${mobileGuide.right}) (remark 5)`);
    assert(/px/.test(mobileGuide.bottom), `guide bottom-anchored on phone (${mobileGuide.bottom}) (remark 5)`);
    assert.notStrictEqual(mobileGuide.maxHeight, 'none', 'guide has max-height on phone so it stays compact (remark 5)');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.246: campaign training overlap remarks (guide yield, comm close, z-order, mobile).');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
