let sandboxPrelude = ''; // explicit, test-local sandbox setup (no shared temporary file)
// ⚡ v13.070 (переписан в v13.281): регрессии надёжного обновления сборки —
//    1) маркеры сборки в модулях ядра совпадают с APP_VERSION;
//    2) сервис-воркер кэширует ядро В ОБХОД HTTP-кэша (cache: 'reload') и
//       проверяет версию файлов (verifyCachedBuild), отменяя установку
//       «чужой» сборки;
//    3) обновление на стороне клиента — кнопкой forceAppUpdate() (проверка SW,
//       SKIP_WAITING, controllerchange, cache-buster _appUpdate); клиентской
//       самопроверки маркеров (verifyBuildFreshness / forceDeepUpdate /
//       BUILD_MARKER_PREFIX) больше нет — их заменяет проверка SW.
//    v13.281: честный код выхода — при failures.length > 0 процесс завершается
//    с кодом 1 (раньше тест печатал FAIL и всё равно выходил с 0).
//    Запуск: node 'test_harness/regression_v13070.js' (после regression_v13069.js)
'use strict';
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { sliceFunction, HTML, ROOT } = require('./extract');
const { createSandbox, freshAppData } = require('./sandbox');
const SW = fs.readFileSync(ROOT + '/service-worker.js', 'utf8');
const MANIFEST = fs.readFileSync(ROOT + '/manifest.json', 'utf8');
const MARKED_MODULES = ['js/data.js', 'js/hexmaps.js', 'js/templates.js', 'js/operational_ui.js', 'js/tactical_shooting.js'];
// Test-local sandboxPrelude is passed explicitly to createSandbox.
try { (sandboxPrelude = ''); } catch (e) {}

const APP = /var APP_VERSION = '([^']+)'/.exec(HTML)[1];
const MARKER = '⚡ BUILD-МАРКЕР: ' + APP;

let passed = 0;
const failures = [];
const asyncChecks = [];
function test(name, fn) {
  try { fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failures.push(name + ': ' + e.message); console.log('✗ ' + name + ' — ' + e.message); }
}
function testAsync(name, fn) {
  asyncChecks.push(Promise.resolve().then(fn).then(
    () => { passed++; console.log('✓ ' + name); },
    (e) => { failures.push(name + ': ' + e.message); console.log('✗ ' + name + ' — ' + e.message); }
  ));
}

// ─────────────────────── 1. Маркеры сборки в модулях ядра ───────────────────────
test('v13.070: маркеры сборки в модулях ядра совпадают с APP_VERSION', () => {
  assert.match(APP, /^v\d+\.\d+$/, 'APP_VERSION вида vX.YYY');
  MARKED_MODULES.forEach((m) => {
    const text = fs.readFileSync(path.join(ROOT, m), 'utf8');
    assert.ok(text.indexOf(MARKER) >= 0, `${m}: есть «${MARKER}»`);
  });
});

test('v13.070: маркер стоит первой строкой модуля (виден без загрузки кода)', () => {
  MARKED_MODULES.forEach((m) => {
    const first = fs.readFileSync(path.join(ROOT, m), 'utf8').split('\n')[0];
    assert.ok(first.indexOf(MARKER) >= 0, `${m}: маркер в первой строке, а не ${JSON.stringify(first.slice(0, 60))}`);
  });
});

// ─────────────────────── 2. Сервис-воркер ───────────────────────
test('v13.070: SW — кэш ядра скачивается в обход HTTP-кэша (cache: reload)', () => {
  assert.match(SW, /function precacheCore\(cache\)/, 'есть precacheCore()');
  assert.match(SW, /new Request\(url, \{ cache: 'reload' \}\)/, 'ядро кэшируется через cache: reload');
  assert.match(SW, /return precacheCore\(cache\)/, 'установка использует precacheCore()');
});

test('v13.070: SW — проверка версии файлов в кэше перед активацией', () => {
  assert.match(SW, /const CACHE_VERSION = CACHE_NAME\.replace\(\/\^wargame-\//, 'версия кэша выводится из CACHE_NAME');
  assert.match(SW, /const MARKED_ASSETS = \[/, 'есть список MARKED_ASSETS');
  assert.match(SW, /function verifyCachedBuild\(cache\)/, 'есть verifyCachedBuild()');
  assert.match(SW, /\.then\(\(\) => verifyCachedBuild\(cache\)\)/, 'проверка вызывается при установке');
  assert.ok(SW.indexOf("needle: \"var APP_VERSION = '\" + CACHE_VERSION") >= 0, 'index.html проверяется по APP_VERSION');
  const coreAssets = /const CORE_ASSETS = \[([\s\S]*?)\];/.exec(SW);
  assert.ok(coreAssets, 'есть CORE_ASSETS');
  MARKED_MODULES.forEach((m) => {
    assert.ok(coreAssets[1].includes("'./" + m + "'"), `в CORE_ASSETS есть ${m}`);
  });
  assert.match(SW, /\.\.\.CORE_ASSETS\.filter\(url => url\.endsWith\('\.js'\)/,
    'MARKED_ASSETS собирается динамически из CORE_ASSETS');
  assert.match(SW, /needle:BUILD_MARKER/, 'каждый модуль проверяется по BUILD_MARKER');
});

test('v13.070: SW — установка отменяется, если в кэш попал файл другой версии', () => {
  assert.match(SW, /в кэш попал файл другой версии/, 'есть сообщение о чужой версии');
  assert.match(SW, /\[SW\] установка отменена/, 'есть отмена установки');
  assert.match(SW, /return caches\.delete\(CACHE_NAME\)\.then\(\(\) => \{ throw err; \}\)/, 'кэш удаляется и установка прерывается');
});

test('v13.070: SW — кэш этой версии пересобирается с нуля', () => {
  const i = SW.indexOf("self.addEventListener('install'");
  assert.ok(i > 0, 'install-обработчик найден');
  const body = SW.slice(i, i + 1400);
  assert.ok(/caches\.delete\(CACHE_NAME\)\s*\n?\s*\.then\(\(\) => caches\.open\(CACHE_NAME\)\)/.test(body),
    'старый кэш версии удаляется до пересборки');
  assert.ok(SW.includes("const CACHE_NAME = 'wargame-" + APP + "';"), 'CACHE_NAME совпадает с APP_VERSION');
});

// ─────────────────────── 3. Обновление на стороне клиента ───────────────────────
test('v13.070: обновление сборки — сервис-воркер и кнопка forceAppUpdate', () => {
  assert.match(HTML, /function forceAppUpdate\(\)/, 'есть forceAppUpdate()');
  assert.match(HTML, /updateViaCache: 'none'/, 'регистрация SW в обход HTTP-кэша');
  assert.match(HTML, /registration\.update\(\)/, 'принудительная проверка обновления SW');
  assert.match(HTML, /postMessage\(\{ type: 'SKIP_WAITING' \}\)/, 'новая версия SW активируется сразу');
  assert.match(HTML, /addEventListener\('controllerchange'/, 'перезагрузка после смены контроллера');
  assert.match(HTML, /searchParams\.set\('_appUpdate'/, 'перезагрузка с обходом кэша браузера');
  assert.match(HTML, /Самопроверка кэша выполняется сервис-воркером \(verifyCachedBuild\)/,
    'комментарий указывает на самопроверку SW');
});

test('v13.070: клиентской самопроверки маркеров больше нет', () => {
  // Комментарии могут упоминать удалённые функции — проверяем именно код.
  assert.ok(!/function verifyBuildFreshness/.test(HTML), 'нет определения verifyBuildFreshness');
  assert.ok(!/setTimeout\(verifyBuildFreshness/.test(HTML), 'нет вызова verifyBuildFreshness');
  assert.ok(!/function forceDeepUpdate/.test(HTML), 'нет forceDeepUpdate');
  assert.ok(!/function buildFreshnessProbe/.test(HTML), 'нет buildFreshnessProbe');
  assert.ok(!/BUILD_MARKER_PREFIX/.test(HTML), 'нет BUILD_MARKER_PREFIX');
  assert.ok(!/cache: 'no-store'/.test(HTML), 'нет загрузки модулей с cache: no-store');
});

testAsync('v13.070: forceAppUpdate() проверяет SW и перезагружает с обходом кэша', () => {
  const s = createSandbox(freshAppData(), { prelude: sandboxPrelude });
  s.run(fnCode('forceAppUpdate'));
  s.run(`
    globalThis.__replaced = [];
    globalThis.__updateCalls = 0;
    globalThis.__skipped = null;
    location = { href: 'https://game.test/index.html',
      replace: (u) => { globalThis.__replaced.push(String(u)); },
      reload: () => { globalThis.__replaced.push('reload'); } };
    navigator = { serviceWorker: {
      addEventListener: () => {},
      getRegistration: () => Promise.resolve({
        update: () => { globalThis.__updateCalls++; return Promise.resolve(); },
        waiting: { postMessage: (m) => { globalThis.__skipped = m && m.type; } },
        installing: null
      })
    } };
    URL = function (href) {
      let q = '';
      this.searchParams = { set: (k, v) => { q = (q ? '&' : '?') + k + '=' + v; } };
      Object.defineProperty(this, 'href', { get: () => href + q });
    };
  `);
  s.run('forceAppUpdate()');
  return new Promise(resolve => setTimeout(resolve, 50)).then(() => {
    assert.equal(s.evalCtx('__updateCalls'), 1, 'registration.update() вызван');
    assert.equal(s.evalCtx('__skipped'), 'SKIP_WAITING', 'waiting-версия SW активирована');
    const replaced = s.evalCtx('__replaced');
    assert.ok(replaced.some(u => u.indexOf('_appUpdate=') >= 0),
      'перезагрузка с cache-buster _appUpdate: ' + JSON.stringify(replaced));
  });
});

// ─────────────────────── 4. Версии согласованы ───────────────────────
test('v13.070: версия одинакова в приложении, манифесте и кэше', () => {
  assert.ok(JSON.stringify(JSON.parse(MANIFEST)).includes(APP.replace(/^v/, '')), 'манифест на ту же версию');
  assert.ok(SW.includes("'wargame-" + APP + "'"), 'кэш service-worker на ту же версию');
  assert.ok(SW.indexOf("const BUILD_MARKER = '⚡ BUILD-МАРКЕР: ' + CACHE_VERSION;") >= 0,
    'BUILD_MARKER в SW собирается из CACHE_VERSION');
  assert.ok(SW.includes("const CACHE_VERSION = CACHE_NAME.replace(/^wargame-/, '');"),
    'CACHE_VERSION выводится из CACHE_NAME');
});

function fnCode(name) { return sliceFunction(HTML, name); }

Promise.all(asyncChecks).then(() => {
  console.log(`\nИтог v13.070: PASS ${passed} · FAIL ${failures.length}`);
  if (failures.length) {
    console.log(failures.map(f => ' - ' + f).join('\n'));
    process.exitCode = 1; // ⚡ v13.281: честный код выхода — падение видно CI
  }
});
