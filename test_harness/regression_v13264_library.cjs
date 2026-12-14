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

const HTML_FNS = ['libraryPersonalWeapons', 'libraryCrewWeapons', 'libraryAwards', 'libraryVehicles'];
const HTML_CONSTS = ['LIBRARY_FACTIONS', 'LIBRARY_TABS'];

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
  assert.match(HTML, /id="btnLibraryMenu"[^>]*onclick="openLibraryMenu\(\)">📚 Библиотека/,
    'кнопка «📚 Библиотека» в главном меню');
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
  // Иконки у техники в основном есть (САУ/БА/танки)
  const beveV = JSON.parse(JSON.stringify(s.evalCtx('beveV')));
  const withIcons = beveV.filter(v => v.icon).length;
  assert.ok(withIcons >= 3, `у техники BeVe есть иконки (${withIcons})`);
  assert.ok(beveV.every(v => v.group), 'у каждой позиции есть раздел-группа');
});

console.log(`\nИтог Библиотека: PASS ${n} · FAIL ${f.length}`);
if (f.length) { f.forEach(x => console.log('  ✗ ' + x)); process.exit(1); }
