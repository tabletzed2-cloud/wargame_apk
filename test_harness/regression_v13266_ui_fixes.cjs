'use strict';
// ⚡ v13.266 — четыре правки из плейтеста:
//  1) эмблемы действий стрельбы — приложенные картинки вместо emoji
//     (окно «Перед атакой», панель действий, меню выбора цели);
//  2) расстановка: несколько своих отрядов в одном гексе — тапом по занятому
//     гексу (выбран неразмещённый) и перетаскиванием (force-place);
//  3) миникарта выбираемой карты в списке репозитория одиночного боя;
//  4) библиотека: иконка ампуломёта АМ-1 +100% (34 → 68 px).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT, sliceFunction } = require('./extract');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
const HTML = read('index.html');
const ACTIONS = read('js/map_actions.js');
const PREVIEW = read('js/action_preview.js');
const PLACEMENT = read('js/placement.js');
let passed = 0;
function ok(name, fn) { fn(); passed++; console.log('PASS', name); }

ok('п.4: ампуломёт АМ-1 — 68px (+100% к базе 34) в LIBRARY_WEAPON_ICON_PX', () => {
  assert.match(HTML, /'Ампуломёт АМ-1':\s*68\b/);
});

ok('п.1: у «Стрелкового» и «Снайперского» действий есть картинки-эмблемы', () => {
  assert.match(ACTIONS, /id: 'smallArms',[\s\S]{0,200}?icon: 'images\/btn_attack_smallarms\.png'/);
  assert.match(ACTIONS, /id: 'sniper',[\s\S]{0,200}?icon: 'images\/btn_sniper_aim\.png'/);
  assert.match(ACTIONS, /id: 'sniperDriver',[\s\S]{0,200}?icon: 'images\/btn_sniper_aim\.png'/);
  assert.match(ACTIONS, /function mapActionEmblemText\(/, 'хелпер текста без emoji');
  assert.match(ACTIONS, /function mapActionLabelHtml\(/, 'хелпер HTML-подписи');
});

ok('п.1: картинка в панели действий, в меню цели (без innerHTML) и в окне «Перед атакой»', () => {
  assert.match(ACTIONS, /\$\{mapActionLabelHtml\(def, squad\)\}/, 'панель действий');
  assert.match(ACTIONS, /btn_attack_smallarms\.png[^>]*>Стрелковое — нет патронов/, 'disabled-кнопка «нет патронов»');
  const menu = sliceFunction(ACTIONS, 'mapShowTargetFirstMenu');
  assert.doesNotMatch(menu, /innerHTML/, 'меню по-прежнему без innerHTML (безопасность)');
  assert.match(menu, /mapActionEmblemText\(opt\.def\.label\)/, 'эмблема картинкой текстовым узлом');
  assert.match(menu, /document\.createElement\('img'\)/, 'узел img вместо emoji');
  assert.match(PREVIEW, /mapActionLabelHtml\(previewDef/, 'заголовок «Перед атакой»');
  assert.match(PREVIEW, /#attackPreviewAction'/, 'якорь заголовка окна');
});

ok('п.2: тап по занятому гексу укладывает выбранного неразмещённого отряда', () => {
  assert.match(PLACEMENT, /let pendingPlace = !btn && !ambush/, 'pendingPlace теперь расширяется');
  assert.match(PLACEMENT, /v13\.266 \(п\.2\): выбранный в списке\/лотке отряд/, 'комментарий правки');
  assert.match(PLACEMENT, /window\.tacticalSquadAtPoint\(tapKey/, 'тап ИМЕННО по иконке — исключение');
  assert.match(PLACEMENT, /pendingPlace = \{ side: 'player', idx: selIdx \}/, 'укладка выбранным отрядом');
  // Функция выбора из лотка не переписана: без взведённой укладки — как раньше.
  assert.match(sliceFunction(PLACEMENT, 'placementPendingSelection'), /if \(!map\.placementArmed\) return null;/);
});

ok('п.2: перетаскивание на занятый гекс — постановка (force-place), а не выбор', () => {
  assert.match(PLACEMENT, /appData\.map\.placementForcePlace = true;\s*\n\s*try \{\s*\n\s*if \(typeof handleHexAction === 'function'\) handleHexAction\(key, null\);/,
    'дроп минует перехват «выбор стоящего»');
  assert.match(sliceFunction(PLACEMENT, 'placementApplyPendingTap'), /placementForcePlace = true/, 'tap-укладка уже работала через force');
});

ok('п.3: миникарта выбранной карты в панели «Загрузить карту из репозитория»', () => {
  assert.match(HTML, /<canvas id="repoMapMiniPreview"/, 'холст в панели');
  assert.match(HTML, /id="repoMapMiniCaption"/, 'подпись под холстом');
  assert.match(HTML, /function updateRepoMapMiniPreview\(/, 'обновление превью');
  const draw = sliceFunction(HTML, 'drawRepoMapMiniPreview');
  assert.match(draw, /TERRAIN_DATA/, 'цвета местности из TERRAIN_DATA');
  assert.match(draw, /enemySquadIds/, 'точки вражеских отрядов');
  assert.match(draw, /cell\.level/, 'учёт уровней высот');
  assert.match(HTML, /sel\.onchange = function \(\) \{ try \{ updateRepoMapMiniPreview\(\)/, 'хук смены пункта списка');
  assert.match(HTML, /try \{ updateRepoMapMiniPreview\(\); \} catch/, 'первичный показ после заполнения списка');
});

console.log(`${passed}/6 v13.266 UI/placement checks passed`);
