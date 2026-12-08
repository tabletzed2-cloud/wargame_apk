'use strict';
// v13.250: 14 remarks batch —
//   single-battle: (1) guide folds into a glowing round button; (2/8) can return
//     to any skipped step; (3) recon/encircle hexes highlighted on the map;
//     (4/9) battle does not end on enemy elimination alone — no battle-end window
//     until all guide steps are done; (5) terrain text matches the moon (OD) scale;
//     (6) melee emblem = crossed swords; (7) eye emblem = NOT detected (inverted);
//   campaign: (1) collapsible guide must not block phase advance; (2) placement
//     memo says «only in the green zone» (no red crosses); (3) no duplicate per-stage
//     memos — guide only; (4) campaign map auto-fits at open; (5) placement-availability
//     zone render is cached (no per-frame recompute lag).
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

    // ================= SINGLE-BATTLE =================
    await page.evaluate(() => newTrainingFromMenu());
    await page.waitForFunction(() => appData._trainingMode === true);
    await page.waitForFunction(() => (appData.squads || []).length > 0 && ((appData.map && appData.map.enemySquads) || []).length > 0);
    await page.waitForSelector('#trainingGuidePanel', {timeout: 5000});

    // ============ Point 1: guide folds into a glowing round button ============
    const collapseBtn = await page.evaluate(() => {
      const panel = document.getElementById('trainingGuidePanel');
      const btn = panel && panel.querySelector('.training-guide-collapse');
      if (btn) btn.click();
      return new Promise(r => setTimeout(r, 50)).then(() => {
        const p = document.getElementById('trainingGuidePanel');
        return {
          collapsedClass: p.classList.contains('is-collapsed-round'),
          hasFab: !!p.querySelector('.training-guide-fab'),
          fabGlyph: (p.querySelector('.training-guide-fab') || {}).textContent || '',
          panelW: Math.round(p.getBoundingClientRect().width),
          panelH: Math.round(p.getBoundingClientRect().height),
        };
      });
    });
    assert.strictEqual(collapseBtn.collapsedClass, true, 'single-battle guide gets is-collapsed-round');
    assert.strictEqual(collapseBtn.hasFab, true, 'collapsed guide renders a round .training-guide-fab button');
    assert(/🎓/.test(collapseBtn.fabGlyph), 'FAB glyph is the 🎓 guide icon');
    assert.ok(collapseBtn.panelW <= 60 && collapseBtn.panelH <= 60, `collapsed guide is a small round button (${collapseBtn.panelW}x${collapseBtn.panelH})`);

    // CSS glow keyframe exists.
    const glowOk = await page.evaluate(() => {
      for (const sheet of Array.from(document.styleSheets)) {
        try { for (const rule of Array.from(sheet.cssRules)) {
          if (rule.cssText && /trainingGuideGlow/.test(rule.cssText)) return true;
        } } catch (e) {}
      }
      return false;
    });
    assert.strictEqual(glowOk, true, 'a trainingGuideGlow keyframe is defined (glowing fold button)');

    // Expand back via the FAB.
    await page.evaluate(() => trainingExpandGuide());
    await page.waitForTimeout(50);
    assert.strictEqual(await page.evaluate(() => document.getElementById('trainingGuidePanel').classList.contains('is-collapsed-round')), false, 'trainingExpandGuide reopens the guide');

    // ============ Points 2/8: can return to previous / any skipped step ============
    // Jump to the last step, then back to the first via the jump function.
    const jumpOk = await page.evaluate(() => {
      const total = TRAINING_STEPS.length;
      trainingJumpTo(total - 1);
      const atEnd = trainingGuide.idx === total - 1;
      trainingJumpTo(0);
      const atStart = trainingGuide.idx === 0;
      return { total, atEnd, atStart };
    });
    assert.strictEqual(jumpOk.atEnd, true, 'trainingJumpTo moves to the last step');
    assert.strictEqual(jumpOk.atStart, true, 'trainingJumpTo returns to the first step (skipped steps reachable)');

    // Prev-step button exists in the guide actions.
    const prevBtn = await page.evaluate(() => {
      const panel = document.getElementById('trainingGuidePanel');
      trainingJumpTo(3); // make prev available
      return new Promise(r => setTimeout(r, 50)).then(() => {
        const p = document.getElementById('trainingGuidePanel');
        const btns = Array.from(p.querySelectorAll('button'));
        const prev = btns.find(b => /предыдущ/i.test(b.textContent || ''));
        if (prev) prev.click();
        return new Promise(r2 => setTimeout(r2, 50)).then(() => ({
          hadPrev: !!prev,
          idxAfter: trainingGuide.idx,
        }));
      });
    });
    assert.strictEqual(prevBtn.hadPrev, true, 'guide shows a «Предыдущий шаг» button');
    assert.strictEqual(prevBtn.idxAfter, 2, 'prev button steps back to the previous guide step');

    // Dots are clickable to jump.
    const dotClick = await page.evaluate(() => {
      trainingJumpTo(5);
      return new Promise(r => setTimeout(r, 50)).then(() => {
        const dots = Array.from(document.querySelectorAll('#trainingGuidePanel .training-dot'));
        const target = dots[0];
        if (target) target.click();
        return new Promise(r2 => setTimeout(r2, 50)).then(() => ({
          dots: dots.length,
          clickable: !!target && !!target.getAttribute('onclick'),
          idx: trainingGuide.idx,
        }));
      });
    });
    assert.strictEqual(dotClick.clickable, true, 'guide dots carry an onclick to jump');
    assert.strictEqual(dotClick.idx, 0, 'clicking a dot jumps the guide to that step');

    // ============ Point 3: recon/encircle hexes highlighted ============
    // drawTrainingHighlights is nested in redrawMap; trigger a redraw in
    // training and confirm no runtime error, and the step names the hexes.
    await page.evaluate(() => { if (typeof redrawMap === 'function') redrawMap(); });
    const highlightText = await page.evaluate(() => {
      const terr = TRAINING_STEPS.find(s => s.id === 'terrain');
      const enc = TRAINING_STEPS.find(s => s.id === 'encircle');
      const bin = TRAINING_STEPS.find(s => s.id === 'binoculars');
      return {
        binoculars: (bin ? bin.text : '').concat((bin ? bin.title : '')),
        encircle: (enc ? enc.text : '').concat((enc ? enc.title : '')),
      };
    });
    assert(/7\.8|7,8/.test(highlightText.binoculars), 'binoculars step names the 7.8 recon hex');
    assert(/9\.6|9,6/.test(highlightText.encircle), 'encircle step names the 9.6 enemy hex');

    // ============ Point 5: terrain text matches the moon (OD) scale ============
    const terrainText = await page.evaluate(() => TRAINING_STEPS.find(s => s.id === 'terrain').text);
    assert(/лун|луна/i.test(terrainText), 'terrain step explains costs in moons (луна)');
    assert(/2 ОД/.test(terrainText), 'terrain step still quotes the OD number (2 ОД) for clarity');
    const moveText = await page.evaluate(() => TRAINING_STEPS.find(s => s.id === 'move').text);
    assert(/лун|ОД/i.test(moveText), 'move step mentions the action-point / moon scale');

    // ============ Point 6: melee emblem = crossed swords ============
    const meleeAsset = await page.evaluate(async () => {
      const r = await fetch('images/status/melee_locked.png', { cache: 'no-cache' });
      return { ok: r.ok, bytes: r.headers.get('content-length') || '' };
    });
    assert.strictEqual(meleeAsset.ok, true, 'melee_locked.png asset is served');
    const meleeDef = await page.evaluate(() => {
      const defs = (typeof SQUAD_STATUS_DEFS !== 'undefined') ? SQUAD_STATUS_DEFS : null;
      const icons = (typeof TACTICAL_STATUS_ICONS !== 'undefined') ? TACTICAL_STATUS_ICONS : null;
      return {
        icon: defs && defs.melee_locked ? defs.melee_locked.icon : null,
        fallback: defs && defs.melee_locked ? defs.melee_locked.fallback : null,
        iconsMelee: icons ? icons.melee_locked : null,
      };
    });
    assert.strictEqual(meleeDef.icon, 'images/status/melee_locked.png', 'melee_locked uses the (new) melee_locked.png');
    assert(/⚔/.test(meleeDef.fallback || ''), 'melee fallback is the crossed-swords glyph ⚔');

    // ============ Point 7: eye emblem = NOT detected (inverted) ============
    const eyeDef = await page.evaluate(() => {
      const defs = (typeof SQUAD_STATUS_DEFS !== 'undefined') ? SQUAD_STATUS_DEFS : null;
      const icons = (typeof TACTICAL_STATUS_ICONS !== 'undefined') ? TACTICAL_STATUS_ICONS : null;
      return {
        detectedIcon: defs.detected.icon, detectedFallback: defs.detected.fallback,
        hiddenIcon: defs.hidden.icon, hiddenFallback: defs.hidden.fallback,
        iconsDetected: icons.detected, iconsHidden: icons.hidden,
        statusStep: (TRAINING_STEPS.find(s => s.id === 'status') || {}).text || '',
      };
    });
    // Eye 👁️ now maps to the hidden (not-detected) status; ninja 🥷 to detected.
    assert.strictEqual(eyeDef.hiddenIcon, 'images/status/detected.png', 'eye glyph belongs to the hidden (not-detected) status');
    assert(/👁/.test(eyeDef.hiddenFallback), 'hidden status fallback is the eye 👁️');
    assert.strictEqual(eyeDef.detectedIcon, 'images/status/hidden.png', 'detected status uses the ninja image');
    assert(/🥷/.test(eyeDef.detectedFallback), 'detected status fallback is the ninja 🥷');
    assert(/не обнаружен|Скрыт/i.test(eyeDef.statusStep), 'status guide explains the eye means NOT detected');

    // ============ Points 4/9: battle does not end on enemy elimination alone ============
    // Kill all enemies while the guide is still on an early step, then call
    // finishBattle — it must be blocked and the battle must not end.
    await page.evaluate(() => {
      // Flag every enemy as resolved so tacticalUnresolvedEnemies() is empty.
      const enemies = (appData.map && appData.map.enemySquads) || [];
      enemies.forEach(e => { if (e) { e.destroyed = true; e.dead = true; } });
      if (appData.map && appData.map.enemySquads) appData.map.enemySquads = [];
    });
    // Guide is early (idx 0), battle must not end — standaloneFinishBattle
    // is the single-battle finish path.
    const blocked = await page.evaluate(() => {
      const before = { mode: appData._trainingMode, idx: trainingGuide.idx, squads: (appData.squads || []).length };
      const ret = standaloneFinishBattle();
      return new Promise(r => setTimeout(r, 120)).then(() => ({
        ret,
        after: { mode: appData._trainingMode, idx: trainingGuide ? trainingGuide.idx : null, squads: (appData.squads || []).length },
        before,
      }));
    });
    assert.strictEqual(blocked.ret, false, 'standaloneFinishBattle returns false while training steps remain');
    assert.strictEqual(blocked.after.mode, true, 'training mode stays active (battle did not end)');
    assert.strictEqual(blocked.after.squads, blocked.before.squads, 'squads were not cleared (battle not finalized)');

    // No battle-end window: finishBattle did not reset training state.
    // Now complete the guide, then finish — training should end and exit to menu.
    const completed = await page.evaluate(() => {
      trainingGuide.idx = TRAINING_STEPS.length - 1;
      renderTrainingGuide();
      const ret = standaloneFinishBattle();
      return new Promise(r => setTimeout(r, 250)).then(() => ({
        ret,
        modeAfter: appData._trainingMode,
        trainingGuide: !!trainingGuide,
      }));
    });
    // Training finalized: _trainingMode cleared, guide reset.
    assert.strictEqual(completed.modeAfter, false, 'after guide completion + finish, training mode is cleared');
    assert.strictEqual(completed.trainingGuide, false, 'training guide is cleared after training battle finalizes');

    // ================= CAMPAIGN =================
    await page.evaluate(() => newCampaignTrainingFromMenu());
    await page.waitForFunction(() => appData.campaign && appData.campaign.active, null, {timeout: 8000});
    await page.waitForFunction(() => (appData.campaign.opUnits || []).length > 0, null, {timeout: 8000});
    await page.waitForSelector('#campaignTrainingGuidePanel', {timeout: 5000});

    // ============ Campaign point 1: collapsible guide must not block phase advance ============
    // The deploy bar sits in the setup drawer — open it (like the real game
    // does on the placement stage) so the «✅ Продолжить» button is on-screen.
    await page.evaluate(() => {
      const btn = document.getElementById('playerStageButton');
      if (btn) btn.click();
    });
    await page.waitForTimeout(120);

    // Sanity: the deploy bar is open, so the «✅ Продолжить» button is on-screen.
    const baselineBtn = await page.evaluate(() => {
      const btn = document.getElementById('btnFinishPlacement');
      const r = btn ? btn.getBoundingClientRect() : null;
      return { exists: !!btn, w: r && r.width, h: r && r.height };
    });
    assert.ok(baselineBtn.exists && baselineBtn.w > 0 && baselineBtn.h > 0, 'deploy button is on-screen before collapsing the guide');

    const campCollapse = await page.evaluate(() => {
      const panel = document.getElementById('campaignTrainingGuidePanel');
      toggleCampaignTrainingGuide();
      return new Promise(r => setTimeout(r, 150)).then(() => {
        const p = document.getElementById('campaignTrainingGuidePanel');
        const fab = p.querySelector('.training-guide-fab');
        const btn = document.getElementById('btnFinishPlacement');
        const fabRect = fab ? fab.getBoundingClientRect() : null;
        // The button is in a fixed dock: check display and that it has a
        // clickable area (non-zero rect in the viewport).
        const r = btn ? btn.getBoundingClientRect() : null;
        const btnVisible = !!(btn && getComputedStyle(btn).display !== 'none' && r && r.width > 0 && r.height > 0);
        const overlap = r && fabRect ? !(r.right < fabRect.left || r.left > fabRect.right || r.bottom < fabRect.top || r.top > fabRect.bottom) : false;
        return {
          collapsed: p.classList.contains('is-collapsed-round'),
          hasFab: !!fab,
          btnVisible,
          fabOverlapsButton: overlap,
        };
      });
    });
    assert.strictEqual(campCollapse.collapsed, true, 'campaign guide gets is-collapsed-round');
    assert.strictEqual(campCollapse.hasFab, true, 'campaign guide folds into a round FAB');
    assert.strictEqual(campCollapse.btnVisible, true, 'phase-advance button (✅ Продолжить) is visible when guide collapsed');
    assert.strictEqual(campCollapse.fabOverlapsButton, false, 'collapsed FAB does not overlap the phase-advance button');

    // ============ Campaign point 2: placement memo — only in the green zone ============
    const placementNote = await page.evaluate(() => {
      const st = CAMPAIGN_TUTORIAL_STAGES.placement;
      return { title: st.title, text: st.text };
    });
    assert(!/красн|крест/i.test(placementNote.text), 'placement memo no longer mentions red crosses');
    assert(/зелёной|зелено|green/i.test(placementNote.text), 'placement memo says placement is only in the green zone');

    // ============ Campaign point 3: no duplicate per-stage memos — guide only ============
    // campaignTrainingShowStageModal must NOT open the campaignTutorialModal.
    await page.evaluate(() => {
      const m = document.getElementById('campaignTutorialModal');
      if (m) m.style.display = 'none';
    });
    await page.evaluate(() => campaignTrainingShowStageModal(true));
    await page.waitForTimeout(100);
    const noDupModal = await page.evaluate(() => {
      const m = document.getElementById('campaignTutorialModal');
      if (!m) return { exists: false, display: 'missing' };
      return { exists: true, display: getComputedStyle(m).display };
    });
    assert.notStrictEqual(noDupModal.display, 'flex', 'campaignTrainingShowStageModal does NOT pop the per-stage memo modal (guide only)');

    // ============ Campaign point 4: map auto-fits at open ============
    const fitState = await page.evaluate(() => {
      return {
        zoomUserSet: appData.campaign.opZoomUserSet === true,
        hasFitOpMapZoom: typeof fitOpMapZoom === 'function',
      };
    });
    assert.strictEqual(fitState.hasFitOpMapZoom, true, 'fitOpMapZoom is available');
    // opZoomUserSet must have been set by the auto-fit at open.
    assert.strictEqual(fitState.zoomUserSet, true, 'campaign training set opZoomUserSet via auto-fit at open');

    // ============ Campaign point 5: placement-availability zone render is cached ============
    // The zone block must use a per-render safety cache (safetyFor) instead of
    // calling opPlacementHexSafety for every hex every frame. Source-level check
    // via a fetch of index.html in the page.
    const cacheWiring = await page.evaluate(async () => {
      const r = await fetch('/index.html', { cache: 'no-cache' });
      const txt = await r.text();
      return {
        hasSafetyFor: /safetyFor\s*\(/.test(txt) && /safetyCache/.test(txt),
        zoneBlockCaches: txt.indexOf('safetyCache') !== -1,
      };
    });
    assert.strictEqual(cacheWiring.zoneBlockCaches, true, 'placement-zone rendering uses the per-render safety cache (no per-frame recompute lag)');
    assert.strictEqual(cacheWiring.hasSafetyFor, true, 'zone block routes opPlacementHexSafety through the cached safetyFor helper');

    assert.deepEqual(errors, [], 'no browser runtime errors');
    await browser.close(); browser = null;
    console.log('PASS browser v13.250: guide fold/glow, step nav, map highlights, battle gate, moon scale, crossed-swords, eye inversion, campaign collapse/memo/fit/zone-cache.');
  } finally {
    if (browser) try { await browser.close(); } catch (e) {}
    server.close();
  }
})().catch(e => { console.error('FAIL', e && e.message); process.exit(1); });
