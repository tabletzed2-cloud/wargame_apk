'use strict';
const { chromium } = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const root = '/home/user/wargame_apk';
(async () => {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(req.url.split('?')[0]);
    const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(root + path.sep)) return res.writeHead(403).end();
    fs.readFile(file, (err, data) => {
      if (err) return res.writeHead(404).end();
      res.setHeader('Content-Type', {'.html':'text/html','.js':'text/javascript','.jpg':'image/jpeg','.png':'image/png'}[path.extname(file)] || 'application/octet-stream');
      res.end(data);
    });
  });
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath:await portable.executablePath(), args:portable.args, headless:true});
    const page = await browser.newPage({viewport:{width:900,height:700},serviceWorkers:'block'});
    page.on('dialog', d => d.dismiss());
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil:'load'});
    await page.waitForFunction(() => typeof mapSelectSquadOnMap === 'function');
    const result = await page.evaluate(async () => {
      const load = src => new Promise(res => { const i = new Image(); i.onload=()=>res({src, ok:i.naturalWidth>0, w:i.naturalWidth}); i.onerror=()=>res({src, ok:false}); i.src=src; });
      const out = [];
      for (const src of ['images/AIRF/Бутылкомет расчет.jpg', 'images/AIRF/Ампуломет расчет.jpg', 'images/Бутылкомет.png']) out.push(await load(src));
      // what does createAddedCrewSquad produce?
      const squad = createAddedCrewSquad({ name: 'Бутылкомет Цукермана' });
      const amp = createAddedCrewSquad({ name: 'Ампуломёт АМ-1' });
      return { images: out, bottleIcon: squad.icon, ampIcon: amp.icon };
    });
    console.log(JSON.stringify(result, null, 1));
  } catch (e) { console.error('FAIL', e); } finally { if (browser) await browser.close(); server.close(); }
})();
