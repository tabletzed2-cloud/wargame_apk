'use strict';
// v13.244 (rev): unified circular status badges.
// All squad-status icons share one style — a solid filled circle with a white
// glyph — so they read consistently at map scale (point 3 of the training review).
// Renders SVG → PNG via Chromium.
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const fs = require('node:fs');
const path = require('node:path');

// Each icon: a filled circle (color) + a white glyph drawn as SVG.
// viewBox 0 0 128 128; glyph centered, drawn with white strokes/fills.
const icons = {
  detected: { color: '#e67e22', svg: `
    <circle cx="64" cy="64" r="58" fill="#e67e22"/>
    <g fill="none" stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round">
      <path d="M34 64 C44 46 84 46 94 64 C84 82 44 82 34 64 Z"/>
      <circle cx="64" cy="64" r="11" fill="#e67e22" stroke="#ffffff"/>
    </g>` },
  hidden: { color: '#34495e', svg: `
    <circle cx="64" cy="64" r="58" fill="#34495e"/>
    <g fill="#ffffff" stroke="#ffffff" stroke-width="3" stroke-linejoin="round">
      <path d="M40 34 Q40 20 64 20 Q88 20 88 34 L88 66 Q80 78 70 76 L66 88 L58 76 Q48 78 40 66 Z" fill="#ffffff" stroke="none"/>
    </g>` },
  surrendered: { color: '#95a5a6', svg: `
    <circle cx="64" cy="64" r="58" fill="#95a5a6"/>
    <g stroke="#ffffff" stroke-width="9" stroke-linecap="round" fill="none">
      <line x1="48" y1="34" x2="48" y2="92"/>
      <path d="M48 38 L84 46 L48 56 Z" fill="#ffffff"/>
    </g>` },
  routing: { color: '#e74c3c', svg: `
    <circle cx="64" cy="64" r="58" fill="#e74c3c"/>
    <g stroke="#ffffff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <line x1="64" y1="30" x2="64" y2="86"/>
      <path d="M52 74 L64 90 L76 74"/>
    </g>` },
  withdrawing: { color: '#f39c12', svg: `
    <circle cx="64" cy="64" r="58" fill="#f39c12"/>
    <g stroke="#ffffff" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <line x1="70" y1="86" x2="34" y2="40"/>
      <path d="M34 40 L46 38 L50 50"/>
    </g>` },
  immobilized: { color: '#7f8c8d', svg: `
    <circle cx="64" cy="64" r="58" fill="#7f8c8d"/>
    <g stroke="#ffffff" stroke-width="9" stroke-linecap="round" fill="none">
      <path d="M44 44 Q44 36 52 36 L76 36 Q84 36 84 44 L84 62 Q84 72 74 74 L54 74 Q44 74 44 62 Z"/>
      <line x1="56" y1="62" x2="72" y2="62"/>
    </g>` },
  ammo_out: { color: '#c0392b', svg: `
    <circle cx="64" cy="64" r="58" fill="#c0392b"/>
    <g stroke="#ffffff" stroke-width="11" stroke-linecap="round">
      <line x1="38" y1="38" x2="90" y2="90"/>
      <line x1="90" y1="38" x2="38" y2="90"/>
    </g>` },
  ammo_low: { color: '#f1c40f', svg: `
    <circle cx="64" cy="64" r="58" fill="#f1c40f"/>
    <g stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <path d="M64 30 L100 88 L28 88 Z"/>
      <line x1="64" y1="60" x2="64" y2="78"/>
      <circle cx="64" cy="86" r="2.5" fill="#ffffff" stroke="none"/>
    </g>` },
  suppressed: { color: '#8e44ad', svg: `
    <circle cx="64" cy="64" r="58" fill="#8e44ad"/>
    <g stroke="#ffffff" stroke-width="8" stroke-linecap="round" fill="none">
      <path d="M32 50 Q42 42 52 50 T72 50 T92 50"/>
      <path d="M32 68 Q42 60 52 68 T72 68 T92 68"/>
      <path d="M32 84 Q42 76 52 84 T72 84 T92 84"/>
    </g>` },
  melee_locked: { color: '#e74c3c', svg: `
    <circle cx="64" cy="64" r="58" fill="#e74c3c"/>
    <g stroke="#ffffff" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" fill="none">
      <line x1="34" y1="34" x2="94" y2="94"/>
      <line x1="94" y1="34" x2="34" y2="94"/>
      <rect x="26" y="26" width="16" height="16" rx="3" fill="#ffffff" stroke="none"/>
      <rect x="86" y="86" width="16" height="16" rx="3" fill="#ffffff" stroke="none"/>
      <rect x="86" y="26" width="16" height="16" rx="3" fill="#ffffff" stroke="none"/>
      <rect x="26" y="86" width="16" height="16" rx="3" fill="#ffffff" stroke="none"/>
    </g>` }
};

(async () => {
  const outDir = path.resolve(__dirname, '..', 'images', 'status');
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch({ executablePath: await portable.executablePath(), args: portable.args, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 128, height: 128 }, deviceScaleFactor: 1 });
    for (const [id, def] of Object.entries(icons)) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${def.svg}</svg>`;
      const dataUrl = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
      await page.setContent(`<!doctype html><html><body style="margin:0;padding:0"><img src="${dataUrl}" width="128" height="128"></body></html>`, { waitUntil: 'load' });
      const file = path.join(outDir, id + '.png');
      await page.locator('img').screenshot({ path: file, clip: { x: 0, y: 0, width: 128, height: 128 } });
      console.log('wrote', file);
    }
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
