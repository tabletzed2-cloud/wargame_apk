'use strict';
// Generates the v13.244 §6 status icons (no_ap, melee_locked) from SVG → PNG via Chromium.
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const fs = require('node:fs');
const path = require('node:path');

const icons = {
  // Exhausted action points — hourglass outline.
  no_ap: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <path d="M30 22 H98 L64 64 L98 106 H30 L64 64 Z" fill="none" stroke="#f39c12" stroke-width="9" stroke-linejoin="round" stroke-linecap="round"/>
  </svg>`,
  // Locked in melee — crossed blades.
  melee_locked: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
    <g stroke="#e74c3c" stroke-width="8" stroke-linecap="round" fill="none">
      <line x1="30" y1="30" x2="98" y2="98"/>
      <line x1="98" y1="30" x2="30" y2="98"/>
      <line x1="30" y1="30" x2="18" y2="18" stroke-width="14"/>
      <line x1="98" y1="30" x2="110" y2="18" stroke-width="14"/>
      <line x1="30" y1="98" x2="18" y2="110" stroke-width="14"/>
      <line x1="98" y1="98" x2="110" y2="110" stroke-width="14"/>
    </g>
  </svg>`
};

(async () => {
  const outDir = path.resolve(__dirname, '..', 'images', 'status');
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 128, height: 128 }, deviceScaleFactor: 1 });
    for (const [id, svg] of Object.entries(icons)) {
      const dataUrl = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      await page.setContent(`<!doctype html><html><body style="margin:0;padding:0"><img src="${dataUrl}" width="128" height="128"></body></html>`, { waitUntil: 'load' });
      const file = path.join(outDir, id + '.png');
      await page.locator('img').screenshot({ path: file, clip: { x: 0, y: 0, width: 128, height: 128 } });
      console.log('wrote', file);
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error('GEN ICONS FAIL', e); process.exit(1); });
