'use strict';
// ⚡ v13.263: «Библиотека» в главном меню — вооружение, техника, награды.
//    ТЗ-задача: кнопка в главном меню + справочник по каждой фракции.
//    Сценарии: статика (кнопка/модалка/обработчики), данные фракций
//    (личное оружие, расчёты без legacy, награды, техника из
//    BATTALION_PRESETS) и изоляция фракций (BeVe ≠ A.I.R.F.).
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { createSandbox, freshAppData } = require('./sandbox');
const { sliceFunction, sliceConst } = require('./extract');
const ROOT = path.join(__dirname, '..');
const HTML = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

let n = 0, f = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { f.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

const HTML_FNS = ['libraryPersonalWeapons', 'libraryCrewWeapons', 'libraryAwards', 'libraryVehicles', 'purgeLegacySavedCards',
  // ⚡ v13.265 (правки библиотеки): размеры/диапазоны/иконки.
  'libraryWeaponIconPx', 'libraryRangeText', 'libraryCrewWeaponIcon', 'libraryVehicleIcon', 'libraryAwardsIconPx'];
const HTML_CONSTS = ['LIBRARY_FACTIONS', 'LIBRARY_TABS', 'LIBRARY_WEAPON_ICON_PX', 'LIBRARY_VEHICLE_ICON_HIDE', 'LIBRARY_AWARDS_ICON_EXTRA'];

function makeWorld() {
  const s = createSandbox(freshAppData());
  s.run(`
    var logs = [];
    function log(m) { logs.push(String(m)); }
    function escapeCardHtml(v) { return String(v); }
  `);
  // js/weapons.js + js/data.js уже загружены песочницей (BATTALION_PRESETS,
  // BEVE_/AIRF_WEAPONS, CREW_WEAPONS, AWARDS) — срезаем только код из index.html.
  HTML_CONSTS.forEach(c => s.run(sliceConst(HTML, c)));
  HTML_FNS.forEach(fn => s.run(sliceFunction(HTML, fn)));
  return s;
}

test('Библиотека: статика — кнопка в главном меню, модалка, обработчики, вкладки', () => {
  assert.match(HTML, /id="btnLibraryMenu"[^>]*onclick="openLibraryMenu\(\)"><span class="menu-glyph"[^>]*><svg[\s\S]*?<\/svg><\/span><span>Библиотека<\/span>/,
    'кнопка «Библиотека» с пиктограммой в главном меню');
  assert.match(HTML, /id="libraryModal"/, 'модалка библиотеки');
  assert.match(HTML, /id="libraryFactionBar"/, 'переключатель фракций');
  assert.match(HTML, /id="libraryTabBar"/, 'вкладки разделов');
  assert.match(HTML, /id="libraryContent"/, 'контент');
  assert.match(HTML, /function openLibraryMenu\(/, 'открытие');
  assert.match(HTML, /function closeLibraryMenu\(/, 'закрытие');
  assert.match(HTML, /function librarySetFaction\(/, 'смена фракции');
  assert.match(HTML, /function librarySetTab\(/, 'смена вкладки');
  assert.match(HTML, /data-lib-tab="\$\{t\[0\]\}"/, 'вкладки с data-атрибутом (для тестов/UI)');
  assert.match(HTML, /data-lib-faction="\$\{libraryEsc\(f\)\}"/, 'фракции с data-атрибутом');
  assert.match(HTML, /function libraryVehicles\(faction\)/, 'сбор техники из BATTALION_PRESETS');
});

test('Библиотека: состав вкладок и фракции (константы)', () => {
  const s = makeWorld();
  s.run(`var facs = LIBRARY_FACTIONS.slice(); var tabs = LIBRARY_TABS.map(t => t[0]);`);
  assert.deepEqual(Array.from(s.evalCtx('facs')), ['BeVe', 'A.I.R.F.'], 'две фракции');
  assert.deepEqual(Array.from(s.evalCtx('tabs')), ['weapons', 'vehicles', 'awards'], 'три раздела');
});

test('Библиотека: вооружение по фракциям (личное + расчёты без legacy)', () => {
  const s = makeWorld();
  s.run(`
    var beveP = libraryPersonalWeapons('BeVe').map(w => w.name);
    var airfP = libraryPersonalWeapons('A.I.R.F.').map(w => w.name);
    var beveC = libraryCrewWeapons('BeVe');
    var airfC = libraryCrewWeapons('A.I.R.F.');
    var beveCLegacy = (typeof BEVE_CREW_WEAPONS !== 'undefined' ? BEVE_CREW_WEAPONS : []).filter(w => w.legacy).length;
  `);
  const beveP = Array.from(s.evalCtx('beveP'));
  const airfP = Array.from(s.evalCtx('airfP'));
  assert.ok(beveP.includes('Винтовка FN model 24/30'), 'BeVe: личное оружие есть');
  assert.ok(airfP.includes('Винтовка Vz.24'), 'A.I.R.F.: личное оружие есть');
  assert.ok(!airfP.includes('Винтовка FN model 24/30'), 'изоляция: FN не у A.I.R.F.');
  const beveC = JSON.parse(JSON.stringify(s.evalCtx('beveC')));
  const airfC = JSON.parse(JSON.stringify(s.evalCtx('airfC')));
  assert.ok(beveC.length >= 3, 'BeVe: расчёты есть');
  assert.ok(airfC.length >= 3, 'A.I.R.F.: расчёты есть');
  assert.ok(beveC.every(w => !w.legacy), 'legacy-записи отфильтрованы');
  assert.ok(beveC.some(w => /Schwarzlose/.test(w.name)), 'BeVe: станковый пулемёт на месте');
  assert.ok(s.evalCtx('beveCLegacy') >= 1, 'в исходнике legacy есть (мы их и скрываем)');
});

test('Библиотека: награды по фракциям — имя, бонус, условия', () => {
  const s = makeWorld();
  s.run(`
    var beveA = libraryAwards('BeVe');
    var airfA = libraryAwards('A.I.R.F.');
  `);
  const beveA = JSON.parse(JSON.stringify(s.evalCtx('beveA')));
  const airfA = JSON.parse(JSON.stringify(s.evalCtx('airfA')));
  assert.ok(beveA.length >= 4, 'BeVe: награды есть');
  assert.ok(airfA.length >= 5, 'A.I.R.F.: награды есть');
  assert.ok(beveA.some(a => a.name === 'Орден Доблести Бенилюкса'), 'BeVe: орден Доблести');
  assert.ok(airfA.some(a => a.name === 'Орден Красное Солнце Анд'), 'A.I.R.F.: орден Красное Солнце');
  assert.ok(beveA.every(a => a.name && a.bonus && a.criteria), 'у каждой награды есть бонус и условия');
  assert.ok(airfA.every(a => a.name && a.icon), 'у наград A.I.R.F. есть иконки');
});

test('Библиотека: техника из BATTALION_PRESETS — своя у каждой фракции', () => {
  const s = makeWorld();
  s.run(`
    var beveV = libraryVehicles('BeVe');
    var airfV = libraryVehicles('A.I.R.F.');
    var beveNames = beveV.map(v => v.name);
    var airfNames = airfV.map(v => v.name);
  `);
  const beveNames = Array.from(s.evalCtx('beveNames'));
  const airfNames = Array.from(s.evalCtx('airfNames'));
  // BeVe: САУ, бронеавтомобили, грузовики, мотоциклы
  assert.ok(beveNames.some(x => /САУ Brugge/.test(x)), 'BeVe: САУ');
  assert.ok(beveNames.some(x => /Landsverk/.test(x)), 'BeVe: бронеавтомобиль Landsverk');
  assert.ok(beveNames.some(x => /Грузовик DAF/.test(x)), 'BeVe: грузовики снабжения');
  assert.ok(beveNames.some(x => /Мотоциклист/.test(x)), 'BeVe: мотоциклы штаба');
  // A.I.R.F.: БТР, танки
  assert.ok(airfNames.some(x => /Llanero/.test(x)), 'A.I.R.F.: БТР Llanero');
  assert.ok(airfNames.some(x => /CL\/39/.test(x)), 'A.I.R.F.: танки CL/39');
  // Изоляция фракций
  assert.ok(!beveNames.some(x => /Llanero/.test(x)), 'BeVe не имеет Llanero');
  assert.ok(!airfNames.some(x => /САУ Brugge/.test(x)), 'A.I.R.F. не имеет САУ Brugge');
  // Пехота — не техника
  assert.ok(!beveNames.some(x => /Пехотное отделение/.test(x)), 'пехота в список техники не попадает');
  // Иконки у техники в основном есть (САУ/БА/танки). После дедупа (п.1)
  // Landsverk/САУ — по одной строке, поэтому минимум 2, а не 3.
  const beveV = JSON.parse(JSON.stringify(s.evalCtx('beveV')));
  const withIcons = beveV.filter(v => v.icon).length;
  assert.ok(withIcons >= 2, `у техники BeVe есть иконки (${withIcons})`);
  assert.ok(beveV.some(v => /Landsverk/.test(v.name) && v.icon), 'иконка Landsverk на месте');
  assert.ok(beveV.some(v => /САУ Brugge/.test(v.name) && v.icon), 'иконка САУ на месте');
  assert.ok(beveV.every(v => v.group), 'у каждой позиции есть раздел-группа');
});

test('Библиотека: одинаковая техника — одна строка со счётчиком (п.1)', () => {
  const s = makeWorld();
  s.run('var veh = libraryVehicles("BeVe").map(v => ({name: v.name, count: v.count}));');
  const veh = JSON.parse(JSON.stringify(s.evalCtx('veh')));
  const landsverk = veh.filter(v => /Landsverk/.test(v.name));
  assert.equal(landsverk.length, 1, 'Landsverk — одна строка, а не три');
  assert.equal(landsverk[0].count, 3, 'счётчик ×3');
  const sau = veh.filter(v => /САУ Brugge/.test(v.name));
  assert.equal(sau.length, 1, 'САУ Brugge — одна строка');
  assert.equal(sau[0].count, 3, 'САУ ×3');
  // Дедуп по всей выборке: без повторов имён.
  const names = veh.map(v => v.name);
  assert.equal(new Set(names).size, names.length, 'имена без дублей');
  // Номера в отображаемом имени не остаются.
  assert.ok(!names.some(n => /\s№\d+$/.test(n)), 'суффиксы №N убраны из имён');
  s.run('var airfV = libraryVehicles("A.I.R.F.").filter(v => /Llanero/.test(v.name));');
  const airfLlanero = JSON.parse(JSON.stringify(s.evalCtx('airfV')));
  assert.equal(airfLlanero.length, 1, 'Llanero у A.I.R.F. тоже одна строка');
  assert.equal(airfLlanero[0].count, 5, 'Llanero ×5');
});

test('Легаси-карта «Noodrem Аварийный тормоз» удаляется из сейва (п.2)', () => {
  const s = makeWorld();
  s.run(`
    var purgeData = { factions: {
      'BeVe': { cardLibrary: [
        { name: 'Noodrem Аварийный тормоз', desc: 'старая' },
        { name: 'Двойной БК', desc: 'живая' }
      ], catalogSyncedNames: ['Noodrem Аварийный тормоз', 'Двойной БК'] },
      'A.I.R.F.': { cardLibrary: [{ name: 'Noodrem Аварийный тормоз' }] },
      '_global': { cardLibrary: [{ name: 'Noodrem Аварийный тормоз' }, { name: 'Санитар' }] }
    }};
    var purged = purgeLegacySavedCards(purgeData);
  `);
  assert.equal(s.evalCtx('purged'), 3, 'удалено все 3 копии');
  s.run(`
    var leftNames = JSON.stringify(Object.keys(purgeData.factions).map(f =>
      (purgeData.factions[f].cardLibrary || []).map(c => c.name)));
    var leftSynced = JSON.stringify(purgeData.factions['BeVe'].catalogSyncedNames);
  `);
  assert.deepEqual(JSON.parse(s.evalCtx('leftNames')),
    [['Двойной БК'], [], ['Санитар']], 'живые карты остались');
  assert.deepEqual(JSON.parse(s.evalCtx('leftSynced')), ['Двойной БК'], 'catalogSyncedNames очищен');
  // Повторный вызов идемпотентен.
  s.run('var purged2 = purgeLegacySavedCards(purgeData);');
  assert.equal(s.evalCtx('purged2'), 0, 'повторно удалять нечего');
});

// ⚡ v13.265 (правки библиотеки): размеры иконок оружия по ТЗ-процентам.
test('Библиотека v13.265: размеры иконок оружия — база 34px, проценты ТЗ', () => {
  const s = makeWorld();
  s.run(`
    var px = {
      fnD: libraryWeaponIconPx('Ручной пулемет FN model D'),
      fnDexp: libraryWeaponIconPx('Ручной пулемет FN model D-exp'),
      oip: libraryWeaponIconPx('Geweer OIP M.38'),
      vz: libraryWeaponIconPx('Винтовка Vz.24'),
      star: libraryWeaponIconPx('ПП Star Si-35'),
      zb: libraryWeaponIconPx('Ручной пулемет Zb.26'),
      roks: libraryWeaponIconPx('РОКС-3'),
      schw: libraryWeaponIconPx('Станковый пулемет Schwarzlose M.08/15'),
      dbt: libraryWeaponIconPx('Минометный расчёт 50мм DBT'),
      bohler: libraryWeaponIconPx('Расчёт ПТО Bohler M37'),
      hotch: libraryWeaponIconPx('Станковый пулемет Hotchkiss Mle 1914'),
      base: libraryWeaponIconPx('Винтовка FN model 24/30')
    };
  `);
  const px = JSON.parse(JSON.stringify(s.evalCtx('px')));
  // Раунд 2 (+15%/+20% к текущим): 34×1.15→39 · 61×1.15→70 · 85×1.2→102 ·
  // 68×1.2→81.6→82 · 61×1.2→73.2→73. Остальное не тронуто.
  assert.deepEqual(px, {
    fnD: 54, fnDexp: 54, oip: 51, vz: 54, star: 39, zb: 70, roks: 102,
    schw: 82, dbt: 82, bohler: 73, hotch: 82, base: 34
  }, 'значения px по ТЗ (раунд 2)');
  // Статика рендера: индивидуальные px используются, а не фиксированные 34px.
  assert.match(HTML, /libraryWeaponIconPx\(w\.name\)/, 'личное оружие масштабируется по имени');
  assert.match(HTML, /const px = libraryWeaponIconPx\(w\.name\)/, 'расчёты масштабируются по имени');
});

// ⚡ v13.265: дальность — в тактических И операционных гексах (1 оп. = 10 такт.).
test('Библиотека v13.265: дальность в обеих системах гексов', () => {
  const s = makeWorld();
  s.run(`
    var r5 = libraryRangeText(5);
    var r10 = libraryRangeText(10);
    var r1 = libraryRangeText(1);
    var r8 = libraryRangeText(8);
  `);
  assert.equal(s.evalCtx('r5'), '5 тактических гексов (0,5 операционных)', 'винтовка 5');
  assert.equal(s.evalCtx('r10'), '10 тактических гексов (1 операционный гекс)', 'миномёт/ПТО 10');
  assert.equal(s.evalCtx('r1'), '1 тактический гекс (0,1 операционных)', 'огнемёт 1');
  assert.equal(s.evalCtx('r8'), '8 тактических гексов (0,8 операционных)', 'АМ-1 8');
  // Рендер: обе вкладки используют libraryRangeText.
  const rangeCalls = (HTML.match(/libraryRangeText\(/g) || []).length;
  assert.ok(rangeCalls >= 4, `libraryRangeText вызывается и в личном, и в расчётах (${rangeCalls})`);
});

// ⚡ v13.265: АМ-1 — картинка карточки; иконки техники из шаблонов; награды.
test('Библиотека v13.265: иконки — АМ-1 из карточки, техника из SQUAD_TEMPLATES, Леопольд ×1,5', () => {
  const s = makeWorld();
  s.run(`
    var am1 = libraryCrewWeaponIcon({ name: 'Расчёт ампуломёта АМ-1', icon: 'images/AIRF/Ампуломёт расчет.jpg' });
    var other = libraryCrewWeaponIcon({ name: 'Станковый пулемет Schwarzlose M.08/15', icon: 'images/BeVe/Schwarcloze.png' });
    var none = libraryCrewWeaponIcon(null);
    var truck = libraryVehicleIcon({ name: 'Грузовик DAF Trado II', templateName: 'Грузовик DAF Trado II (Бельгийцы)', icon: '' });
    var car = libraryVehicleIcon({ name: 'Автомобиль DAF MC-V', templateName: 'Автомобиль DAF MC-V (Бельгийцы)', icon: '' });
    var vicuna = libraryVehicleIcon({ name: 'Легкий грузовик CLg-37 «Викунья»', templateName: 'Легкий грузовик CLg-37 «Викунья» (A.I.R.F.)', icon: '' });
    var razved = libraryVehicleIcon({ name: 'Мотоциклист-разведчик', templateName: 'Мотоциклист-разведчик', icon: '' });
    var posyl = libraryVehicleIcon({ name: 'Мотоциклист-посыльный', templateName: 'Мотоциклист-посыльный', icon: '' });
    var hidalgo = libraryVehicleIcon({ name: 'AL-41 Hidalgo', templateName: 'AL-41 Hidalgo', icon: '' });
    var hidePulemet = libraryVehicleIcon({ name: 'Мотоциклетный Пулеметный расчёт', templateName: 'Мотоциклетный Пулеметный расчёт №1', icon: 'x' });
    var hideShtab = libraryVehicleIcon({ name: 'Штаб взвода №4 Мотоциклетный', templateName: 'Штаб взвода №4 Мотоциклетный', icon: 'x' });
    var hideMortar = libraryVehicleIcon({ name: 'Мотоциклетный миномётный расчёт', templateName: 'Мотоциклетный миномётный расчёт 50-мм №1', icon: 'x' });
    var sau = libraryVehicleIcon({ name: 'САУ Brugge №1', icon: 'images/BeVe/САУ Brugge №1.jpg' });
    var aw40 = libraryAwardsIconPx('40px');
    var awCustom = libraryAwardsIconPx('20px');
    var leopoldW = libraryAwardsIconPx('35px', 'Медаль Леопольда');
    var leopoldH = libraryAwardsIconPx('75px', 'Медаль Леопольда');
  `);
  assert.equal(s.evalCtx('am1'), 'images/Ампуломет.png', 'АМ-1 — иконка карточки');
  assert.equal(s.evalCtx('other'), 'images/BeVe/Schwarcloze.png', 'остальное оружие — своё icon');
  assert.equal(s.evalCtx('none'), '', 'null безопасен');
  // Правка №2,3: иконки берутся из SQUAD_TEMPLATES по templateName.
  assert.equal(s.evalCtx('truck'), 'images/BeVe/DAF Trado.png', 'грузовик DAF Trado — из шаблона');
  assert.equal(s.evalCtx('car'), 'images/BeVe/DAF MC-V.png', 'автомобиль DAF MC-V — из шаблона');
  assert.equal(s.evalCtx('vicuna'), 'images/BeVe/Лёгкий грузовик CLg-37 «Викунья» (Vicuña).png', 'Викунья — из шаблона');
  assert.equal(s.evalCtx('razved'), 'images/BeVe/разведчик бенилюкс мото1.png', 'мотоциклист-разведчик — СВОЯ иконка');
  assert.equal(s.evalCtx('posyl'), 'images/BeVe/разведчик бенилюкс мото.png', 'мотоциклист-посыльный — СВОЯ иконка');
  assert.notEqual(s.evalCtx('razved'), s.evalCtx('posyl'), 'иконки разведчика и посыльного разные');
  assert.equal(s.evalCtx('hidalgo'), 'images/AIRF/Hidalgo GL-41.png', 'Hidalgo — иконка из шаблона');
  // Правка №5: у трёх мотоциклетных строк иконки не показываем.
  assert.equal(s.evalCtx('hidePulemet'), '', 'Мотоциклетный Пулеметный расчёт — без иконки');
  assert.equal(s.evalCtx('hideShtab'), '', 'Штаб взвода №4 Мотоциклетный — без иконки');
  assert.equal(s.evalCtx('hideMortar'), '', 'Мотоциклетный миномётный расчёт — без иконки');
  assert.equal(s.evalCtx('sau'), 'images/BeVe/САУ Brugge №1.jpg', 'своя иконка пресета не перетирается');
  // Правки №4 и «награды +150%».
  assert.equal(s.evalCtx('aw40'), '100px', 'награды 40px → 100px (+150%)');
  assert.equal(s.evalCtx('awCustom'), '50px', 'награды 20px → 50px');
  assert.equal(s.evalCtx('leopoldW'), '131px', 'Леопольд 35px ×2.5 ×1.5 = 131px');
  assert.equal(s.evalCtx('leopoldH'), '281px', 'Леопольд 75px ×2.5 ×1.5 = 281px');
  // Статика рендера: скорострельность станковых, бейдж ×N убран, 160px, Hidalgo в VEHICLE_RE.
  assert.match(HTML, /скорострельность \$\{Number\(w\.fullCrewDice\) \|\| 3\}к6 за атаку/, 'МГ: кубы за атаку в рендере');
  assert.match(HTML, /getWeaponMaxShots\(w\)/, 'МГ: лимит атак из правил');
  assert.ok(!/×\$\{v\.count\}/.test(HTML), 'бейдж ×N со вкладки Техника убран');
  assert.match(HTML, /height:160px; width:160px; object-fit:contain/, 'техника 160px (+300% к 40px)');
  assert.match(HTML, /Бронепоезд\|Hidalgo/, 'Hidalgo в VEHICLE_RE');
  assert.match(HTML, /templateName: item\.templateName \|\| base/, 'templateName сохраняется в строке');
  assert.ok(!/LIBRARY_VEHICLE_ICON_FALLBACK/.test(HTML), 'старый fallback-карта удалена');
  assert.ok(!/max-width:\$\{libraryWeaponIconPx/.test(HTML) && !/max-width:\$\{px\}/.test(HTML),
    'иконки оружия масштабируются пропорционально (без max-width-искажения)');
  assert.match(HTML, /libraryAwardsIconPx\(a\.iconWidth, a\.name\)/, 'награды — с учётом имени (Леопольд)');
  assert.match(HTML, /images\/Ампуломет\.png/, 'ссылка на картинку карточки АМ-1');
});

console.log(`\nИтог Библиотека: PASS ${n} · FAIL ${f.length}`);
if (f.length) { f.forEach(x => console.log('  ✗ ' + x)); process.exit(1); }
