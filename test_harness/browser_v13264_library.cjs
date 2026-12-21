'use strict';
// ⚡ v13.263: «Библиотека» в главном меню — вооружение, техника и награды
//    по фракциям (только чтение). Кнопка, модалка, переключение фракций
//    и вкладок, возврат в меню; pageerrors — 0.
const assert = require('node:assert/strict');
const {chromium} = require('playwright-core');
const pkg = require('@sparticuz/chromium');
const portable = pkg.default || pkg;
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname, '..');
const appVersion = require(path.join(root, 'package.json')).version.replace(/\.0$/, '');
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
  await new Promise(r => server.listen(0, '0.0.0.0', r));
  let browser;
  try {
    browser = await chromium.launch({executablePath: await portable.executablePath(), args: portable.args, headless: true});
    const page = await browser.newPage({viewport: {width: 390, height: 844}, serviceWorkers: 'block'});
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`, {waitUntil: 'load'});
    await page.waitForFunction(() => typeof openLibraryMenu === 'function');

    // 1. Кнопка в главном меню.
    await page.evaluate(() => { setCampaignTutorialEnabled(false); });
    assert.equal(await page.locator('#btnLibraryMenu').isVisible(), true, 'кнопка «📚 Библиотека» видна');
    // Версия в меню должна оставаться синхронизированной с package.json.
    assert((await page.locator('#mainMenu h1').textContent()).includes(`v${appVersion}`), `версия в главном меню v${appVersion}`);

    // 2. Открытие: модалка, две фракции, три вкладки, оружие BeVe отрендерено.
    await page.locator('#btnLibraryMenu').click();
    assert.equal(await page.locator('#libraryModal').isVisible(), true, 'модалка открылась');
    assert.equal(await page.locator('#libraryFactionBar [data-lib-faction]').count(), 2, 'две фракции');
    assert.equal(await page.locator('#libraryTabBar [data-lib-tab]').count(), 3, 'три вкладки');
    const weaponsHtml = await page.locator('#libraryContent').innerHTML();
    assert(weaponsHtml.includes('Личное оружие'), 'раздел личного оружия');
    assert(weaponsHtml.includes('Винтовка FN model 24/30'), 'оружие BeVe показано');
    assert(weaponsHtml.includes('Schwarzlose'), 'расчёты BeVe показаны');
    // ⚡ v13.265: индивидуальные размеры иконок (база 34px, проценты ТЗ).
    assert(weaponsHtml.includes('height:54px'), 'FN model D +60% → 54px');
    assert(weaponsHtml.includes('height:51px'), 'OIP M.38 +50% → 51px');
    assert(weaponsHtml.includes('height:82px'), 'Schwarzlose/DBT → 82px (раунд 2: +20%)');
    assert(weaponsHtml.includes('height:73px'), 'Bohler → 73px (раунд 2: +20%)');
    // ⚡ v13.265: дальность в обеих системах гексов.
    assert(weaponsHtml.includes('5 тактических гексов (0,5 операционных)'), 'дальность: такт. + оп.');
    assert(weaponsHtml.includes('10 тактических гексов (1 операционный гекс)'), 'дальность 10 = 1 опер. гекс');
    // ⚡ v13.265: скорострельность станкового пулемёта.
    assert(weaponsHtml.includes('скорострельность 3к6 за атаку · 2 атаки/ход'), 'скорострельность Schwarzlose');
    // Правка №1: пропорциональный масштаб — height без max-width (без искажений).
    assert(!weaponsHtml.includes('max-width:'), 'иконки оружия без max-width (пропорции сохранены)');

    // 3. Вкладка «Техника»: САУ/БА BeVe.
    await page.locator('[data-lib-tab="vehicles"]').click();
    const vehHtml = await page.locator('#libraryContent').innerHTML();
    assert(vehHtml.includes('САУ Brugge'), 'САУ в технике BeVe');
    assert(vehHtml.includes('Landsverk'), 'бронеавтомобили в технике BeVe');
    assert(vehHtml.includes('Грузовик DAF'), 'грузовики снабжения в технике BeVe');
    // ⚡ v13.265: бейдж ×N убран (дедуп строк сохранён), иконки +300%.
    assert(!/×\d/.test(vehHtml), 'бейджи ×N на вкладке Техника отсутствуют');
    assert(vehHtml.includes('height:160px'), 'иконки техники 160px (+300% к 40px)');
    // ⚡ v13.265: грузовики/мотоциклы получают иконки (icon в пресетах пустой).
    assert(vehHtml.includes('images/BeVe/DAF Trado.png'), 'иконка грузовика DAF Trado');
    assert(vehHtml.includes('images/BeVe/DAF MC-V.png'), 'иконка автомобиля DAF MC-V');
    // Правка №2: у разведчика и посыльного СВОИ иконки из шаблонов.
    assert(vehHtml.includes('images/BeVe/разведчик бенилюкс мото1.png'), 'иконка мотоциклиста-разведчика');
    assert(vehHtml.includes('images/BeVe/разведчик бенилюкс мото.png'), 'иконка мотоциклиста-посыльного');
    // Правка №5: у мотоциклетных штаба/расчётов иконок нет.
    assert(!vehHtml.includes('Мотоциклетный взвод BeVe №4.png'), 'Штаб взвода №4 Мотоциклетный — без иконки');
    assert(!vehHtml.includes('мотоцикл беве 1.jpg'), 'Мотоциклетный Пулеметный расчёт — без иконки');
    assert(!vehHtml.includes('беве 1 мин.png'), 'Мотоциклетный миномётный расчёт — без иконки');

    // 4. Переключение на A.I.R.F.: своя техника и оружие.
    await page.locator('[data-lib-faction="A.I.R.F."]').click();
    const airfVeh = await page.locator('#libraryContent').innerHTML();
    assert(airfVeh.includes('Llanero'), 'БТР Llanero у A.I.R.F.');
    assert(airfVeh.includes('CL/39'), 'танки CL/39 у A.I.R.F.');
    assert(!airfVeh.includes('САУ Brugge'), 'САУ BeVe не утекают в A.I.R.F.');
    // Правка №3: AL-41 Hidalgo в списке техники A.I.R.F. с иконкой из шаблона.
    assert(airfVeh.includes('AL-41 Hidalgo'), 'Hidalgo в технике A.I.R.F.');
    assert(airfVeh.includes('images/AIRF/Hidalgo GL-41.png'), 'иконка Hidalgo');
    await page.locator('[data-lib-tab="weapons"]').click();
    const airfWeapons = await page.locator('#libraryContent').innerHTML();
    assert(airfWeapons.includes('Vz.24'), 'оружие A.I.R.F. показано');
    assert(!airfWeapons.includes('FN model 24/30'), 'оружие BeVe не утекает в A.I.R.F.');
    // ⚡ v13.265: размеры иконок A.I.R.F. и картинка АМ-1 из карточки.
    assert(airfWeapons.includes('height:54px'), 'Vz.24 +60% → 54px');
    assert(airfWeapons.includes('height:39px'), 'ПП Star Si-35 → 39px (раунд 2: +15%)');
    assert(airfWeapons.includes('height:70px'), 'Zb.26 → 70px (раунд 2: +15%)');
    assert(airfWeapons.includes('height:82px'), 'Hotchkiss → 82px (раунд 2: +20%)');
    assert(airfWeapons.includes('height:102px'), 'РОКС-3 → 102px (раунд 2: +20%)');
    assert(airfWeapons.includes('images/Ампуломет.png'), 'АМ-1 — картинка из карточки');

    // 5. Вкладка «Награды» по фракции.
    await page.locator('[data-lib-tab="awards"]').click();
    const awardsHtml = await page.locator('#libraryContent').innerHTML();
    assert(awardsHtml.includes('Награды'), 'раздел наград');
    assert(awardsHtml.includes('Орден Красное Солнце Анд'), 'награды A.I.R.F. показаны');
    // ⚡ v13.265: награды +150% — базовые 40px → 100px.
    assert(awardsHtml.includes('width:100px'), 'иконки наград 100px (+150% к 40px)');
    await page.locator('[data-lib-faction="BeVe"]').click();
    const beveAwards = await page.locator('#libraryContent').innerHTML();
    assert(beveAwards.includes('Орден Доблести Бенилюкса'), 'награды BeVe показаны');
    // Правка №4: «Медаль Леопольда» ×1,5 поверх +150% → 35×3.75 = 131px.
    assert(beveAwards.includes('width:131px'), 'Медаль Леопольда увеличена ×1,5 (131px)');

    // 6. Закрытие: модалка скрыта, меню на месте.
    await page.locator('#libraryModal button[onclick="closeLibraryMenu()"]').click();
    assert.equal(await page.locator('#libraryModal').isVisible(), false, 'модалка закрылась');
    assert.equal(await page.locator('#mainMenu').isVisible(), true, 'главное меню видно');

    assert.deepEqual(errors, [], 'pageerrors: ' + errors.join(' | '));
    console.log('Библиотека: PASS 6/6 · 0 ошибок');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
})().catch(e => { console.error('Библиотека FAIL:', e.message); process.exit(1); });
