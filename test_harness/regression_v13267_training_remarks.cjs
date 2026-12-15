// ⚡ v13.267 — 9 замечаний по обучению кампании:
//    1) список «Отряды» вместо «Юнит», без предложения о противнике;
//    2) без нечитаемых «🪖» и опечаток «ДОты/ДОт»;
//    3) памятка не дублируется подсказкой, без карточек АИРФ в обучении;
//    4–6) тексты шагов приказов под текущую механику (закрепиться, окоп+засада,
//       разведка с точными пунктами, примечание про непроходимый гекс штаба);
//    7) мотоцикл/БА-разведчик идут по лесу пешим темпом (2) + уведомление
//       о результатах разведки;
//    8) обстрел гекса 2,11: 30 минут, старт через 20 минут;
//    9) новый шаг «Тактический бой» (order_h): уничтожить юнит противника.
const fs = require('fs');
const path = require('path');
const { sliceFunction, ROOT } = require('./extract');
const { createSandbox, freshAppData } = require('./sandbox');

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const HTML = read('index.html');
const RECON = read('js/recon.js');
const HEXMAPS = read('js/hexmaps.js');
const OUI = read('js/operational_ui.js');
const SW = read('service-worker.js');

let pass = 0, fail = 0;
function ok(condition, label, detail) {
    if (condition) { pass++; console.log('  ✓ ' + label); }
    else { fail++; console.log('  ✗ ' + label + (detail !== undefined ? ' | ' + detail : '')); }
}
const between = (src, a, b) => {
    const i = src.indexOf(a);
    if (i < 0) return '';
    const j = src.indexOf(b, i + a.length);
    return j < 0 ? '' : src.slice(i, j);
};

console.log('== v13.267: замечания по обучению ==');

// ─────────── 1. Шаг placement: «Отряды», без противника ───────────
{
    ok((HTML.match(/в списке «Отряды»/g) || []).length === 3, 'п.1: «в списке «Отряды»» — 3 места (обучение + туториалы)');
    ok(!HTML.includes('в списке «Юнит»'), 'п.1: «в списке «Юнит»» не осталось');
    ok(HTML.includes('<label>Отряды: <select id="opPlaceSelect">'), 'п.1: label списка размещения — «Отряды:»');
    ok(!HTML.includes('Противник — один разведывательный взвод, он уже стоит пассивно в своей зоне'), 'п.1: предложение о противнике удалено');
}

// ─────────── 2. ДОТы: опечатки и нечитаемые «🪖» ───────────
{
    ok(!/\bДОт(ы|а|ов|у|ом|е)?\b/.test(HTML), 'п.2: опечаток «ДОты/ДОт…» в обучении нет');
    ok(!HTML.includes('🪖 Расставить') && !HEXMAPS.includes('🪖 Расставить'), 'п.2: кнопка без «🪖» (index.html + hexmaps.js)');
    ok(HTML.includes('>Расставить ДОТы<') && HEXMAPS.includes('Расставить ДОТы ('), 'п.2: кнопка расстановки сохранена (меню + innerHTML)');
    ok(!OUI.includes('🪖 Сначала завершите') && !OUI.includes('используйте список «Юнит»'), 'п.2/п.1: operational_ui без «🪖» и «Юнит»');
    ok(OUI.includes('используйте список «Отряды»'), 'п.1: operational_ui — список «Отряды»');
}

// ─────────── 3. Памятка: без дубля и без АИРФ в обучении ───────────
{
    const open = between(HTML, 'function openInitialCardDistributionStage()', 'function updateInitialCardStageRestoreBar');
    ok(open.includes('const briefingFirst ='), 'п.3: режим «сначала памятка» введён');
    ok(open.includes('!briefingFirst && typeof campaignTrainingGuide'), 'п.3: подсказка не дублирует памятку при первом открытии');
    const briefing = between(HTML, 'function initialCardBriefingHtml()', 'function beginInitialCardDistribution');
    ok(briefing.includes("${(typeof campaignTrainingGuide !== 'undefined' && campaignTrainingGuide) ? '' : '<li>«Комиссар»"), 'п.3: АИРФ-абзац памятки скрыт в обучении');
    const hint = between(HTML, 'function showCampaignCardTrainingHint()', 'function hideCampaignCardTrainingHint');
    ok(!hint.includes('«Комиссар» даёт +1 выбранную карту'), 'п.3: подсказка без АИРФ-абзаца');
}

// ─────────── 4–9. Шаги CAMPAIGN_TRAINING_STEPS ───────────
{
    const steps = between(HTML, 'const CAMPAIGN_TRAINING_STEPS = [', '\n];');
    ok(steps.length > 3000, 'блок CAMPAIGN_TRAINING_STEPS найден');
    const seg = (a, b) => between(steps, a, b);

    // п.4: вступление приказов
    const intro = seg("id: 'orders'", "id: 'order_a'");
    ok(intro.includes('ждёт далее') && !intro.includes('жёт далее'), 'п.4: опечатка «жёт»→«ждёт» исправлена');
    ok(intro.includes('«🛡️ Закрепиться»') && intro.includes('Окопаться по прибытии') && intro.includes('Расчистка местности'), 'п.4: пехота — «Закрепиться» с галочками');
    ok(intro.includes('Наблюдать в отмеченных местах') && intro.includes('Вернуться в штаб'), 'п.4: разведка — точные пункты наблюдения/доклада');
    ok(intro.includes('после разведки и обнаружения врага'), 'п.4: штурм самокатных — после разведки');
    ok(intro.includes('Тактический бой'), 'п.4: тактический бой упомянут во вступлении');

    // п.5: order_a — последовательность под текущую механику
    const a = seg("id: 'order_a'", "id: 'order_b'");
    ['1. Выберите пехотный взвод №1', '2. Откройте «📋 Приказ» → кнопка «🚶 Движение»',
     '3. Способ движения — «Простое»', '4. «При встрече с врагом» — «🛡️ Закрепиться — дойти и окопаться»',
     '5. Отметьте обе галочки', '6. Нажмите «📍 Выбрать маршрут на карте»',
     '7. Нажмите «✅ Отдать приказ»'].forEach(m => ok(a.includes(m), 'п.5: order_a — шаг «' + m.slice(0, 32) + '»'));
    ok(a.includes('последняя точка — гекс 8,8'), 'п.5: order_a — маршрут с концом в 8,8');
    ok(!a.includes('Спешиться'), 'п.5: order_a без «Спешиться»');

    // order_b: движение/окопаться/замаскироваться
    const b = seg("id: 'order_b'", "id: 'order_c'");
    ok(b.includes('«🚶 Игнорировать') && b.includes('«🕳️ Окопаться»') && b.includes('«🥷 Засада в гексе»'), 'п.4: order_b — игнорировать + окопаться + засада');
    ok(b.includes('через гекс 7,8'), 'п.4: order_b — маршрут через 7,8');
    ok(!b.includes('Спешиться') && !b.includes('Спешиваться'), 'п.4: order_b без «Спешиться»');

    // п.6: order_c — примечание про непроходимый гекс + результаты разведки
    const c = seg("id: 'order_c'", "id: 'order_d'");
    ok(c.includes('Наблюдать в отмеченных местах') && c.includes('Вернуться в штаб'), 'п.6: order_c — точные пункты наблюдения и доклада');
    ok(c.includes('горы, болото') && c.includes('мотоцикл не сможет выехать'), 'п.6: order_c — примечание про непроходимый гекс штаба');
    ok(c.includes('покажет результаты') && c.includes('шум'), 'п.6: order_c — обещание результатов разведки');

    // п.8: order_d — обстрел 2,11, 30 минут, старт +20
    const d = seg("id: 'order_d'", "id: 'order_e'");
    ok(d.includes('10. Откройте «📋 Приказ» → «🎯 Обстрел» → «🎯 Обстрелять гекс»'), 'п.8: order_d — обстрел гекса по шагам');
    ok(d.includes('выберите гекс 2,11'), 'п.8: order_d — цель гекс 2,11');
    ok(d.includes('«30 мин (3 залпа)»'), 'п.8: order_d — длительность 30 минут');
    ok(d.includes('прибавьте 20 минут') && d.includes('Время начала'), 'п.8: order_d — старт через 20 минут от текущего времени');

    // order_f не «завершающее задание»
    const f = seg("id: 'order_f'", "id: 'order_g'");
    ok(!f.includes('Это завершающее задание'), 'п.9: order_f больше не финальный');

    // п.9: новый шаг order_h + порядок шагов
    const h = seg("id: 'order_h'", "id: 'done'");
    ok(h.includes('Тактический бой') && h.includes('уничтожьте юнит противника'), 'п.9: шаг order_h присутствует');
    ok(h.includes('✅ Завершить бой') && h.includes('все противники уничтожены'), 'п.9: условия победы в order_h');
    ok(steps.indexOf("id: 'order_g'") < steps.indexOf("id: 'order_h'") && steps.indexOf("id: 'order_h'") < steps.indexOf("id: 'done'"), 'п.9: order_h между order_g и done');
    const done = steps.slice(steps.indexOf("id: 'done'"));
    ok(done.includes('ДОТы') && !done.includes('ДОты') && done.includes('юнит противника уничтожен'), 'п.9: финальный шаг — сводка с ДОТами и победой');
}

// ─────────── Проверки выполнения шагов (исполняем) ───────────
{
    const s = createSandbox(freshAppData());
    s.run(sliceFunction(HTML, 'campaignTrainingOrdersTaskDone'));
    const set = (units, orders) => s.run(`
        appData.campaign.opUnits = ${JSON.stringify(units)};
        appData.campaign.enemyOpUnits = [];
        var __orders = ${JSON.stringify(orders)};
        function getAllOrdersList() { return __orders; }
    `);
    const call = id => s.evalCtx(`campaignTrainingOrdersTaskDone({id:'${id}'})`);

    // order_a: hold-вариант с галочками
    set([{ type: 'infantry_platoon', col: 8, row: 8 }],
        [{ orderType: 'move', toUnitId: 0, behavior: 'hold', holdDigIn: true, holdPrep: true, targetHex: '8,8' }]);
    ok(call('order_a') === true, 'чек order_a: «Закрепиться» с окопами и расчисткой принят');
    set([{ type: 'infantry_platoon', col: 8, row: 8 }],
        [{ orderType: 'move', toUnitId: 0, behavior: 'hold', holdDigIn: true, holdPrep: false, targetHex: '8,8' }]);
    ok(call('order_a') === false, 'чек order_a: без «Расчистка местности» не засчитано');
    set([{ type: 'infantry_platoon', col: 8, row: 8 }],
        [{ orderType: 'dig_in', toUnitId: 0 }]);
    ok(call('order_a') === true, 'чек order_a: legacy «Окопаться» тоже принимается');

    // order_b: движение через 7,8 + окопаться + засада
    set([{ type: 'bicycle_platoon', col: 4, row: 4 }],
        [{ orderType: 'move', toUnitId: 0, waypoints: [{ col: 7, row: 8 }] },
         { orderType: 'dig_in', toUnitId: 0 }, { orderType: 'ambush', toUnitId: 0 }]);
    ok(call('order_b') === true, 'чек order_b: движение + окоп + засада принят');
    set([{ type: 'bicycle_platoon', col: 4, row: 4 }],
        [{ orderType: 'move', toUnitId: 0, waypoints: [{ col: 7, row: 8 }] },
         { orderType: 'dismount', toUnitId: 0 }, { orderType: 'prep_positions', toUnitId: 0 }]);
    ok(call('order_b') === false, 'чек order_b: старый «Спешиться+расчистка» больше не считается');

    // order_d: обстрел именно 2,11 и не короче 30 минут
    set([{ type: 'sau_battery', name: 'САУ-батарея', col: 9, row: 7 }],
        [{ orderType: 'fire_at_will', toUnitId: 0 },
         { orderType: 'shoot', toUnitId: 0, shellMinutes: 30, targetHex: '2,11' }]);
    ok(call('order_d') === true, 'чек order_d: обстрел 2,11 на 30 минут принят');
    set([{ type: 'sau_battery', name: 'САУ-батарея', col: 9, row: 7 }],
        [{ orderType: 'fire_at_will', toUnitId: 0 },
         { orderType: 'shoot', toUnitId: 0, shellMinutes: 30, targetHex: '9,7' }]);
    ok(call('order_d') === false, 'чек order_d: чужой гекс не засчитан');

    // order_h: юнит противника уничтожен
    s.run(`appData.campaign.enemyOpUnits = [{ name: 'Разведвзвод Бенилюкса', isDestroyed: false }];`);
    ok(call('order_h') === false, 'чек order_h: живой враг — не выполнено');
    s.run(`appData.campaign.enemyOpUnits[0].isDestroyed = true;`);
    ok(call('order_h') === true, 'чек order_h: уничтоженный юнит противника — выполнено');
}

// ─────────── 7. Механика разведки (исполняем) ───────────
{
    const s = createSandbox(freshAppData());
    s.run(`
var currentTurn = 1;
function getOpHexDistance(a, b, c, d) { return Math.max(Math.abs(a - c), Math.abs(b - d)); }
function opLineOfSightBlocked() { return false; }
function isNightTime() { return false; }
function rollD10() { return 6; }
function isHexInPlayableArea() { return true; }
function getOpHexNeighbors(col, row) {
    return [{col: col + 1, row: row}, {col: col - 1, row: row}, {col: col, row: row + 1}, {col: col, row: row - 1}];
}
function opDetectionIsArmored(u) { return !!(u && (u.type === 'vehicle' || u.type === 'armored_vehicle_platoon')); }
function hasRadio(u) { return !!(u && u.hasRadioFlag); }
function tacticalSmokeBlocksSight() { return false; }
function tacticalIlluminationActive() { return false; }
function onlineRevealEnemy(u, t) { u.revealedUntil = t; }
function addOperationalArtilleryNoise() { return []; }
function isArmoredUnit() { return false; }
function isStaticOpUnit(u) { return !!(u && u.type === 'dots'); }
`);
    s.run(RECON);
    ok(s.evalCtx("getReconSpeed('motorcycle', 'forest')") === 2, 'п.7а: мотоцикл-разведчик в лесу — пеший темп 2');
    ok(s.evalCtx("getReconSpeed('motorcycle', 'fallen_forest')") === 2, 'п.7а: срубленный лес доступен мотоциклу');
    ok(s.evalCtx("getReconSpeed('armored_car', 'forest')") === 2, 'п.7а: БА-разведчик в лесу — пеший темп 2');
    ok(s.evalCtx("getReconSpeed('motorcycle', 'hill')") === 0, 'п.7а: холм по-прежнему непроходим');
    ok(s.evalCtx("getReconSpeed('light_car', 'forest')") === 0, 'п.7а: Hidalgo в лес по-прежнему не ходит');

    // п.7б: накопление и сводка результатов
    s.run(`
        var __mission = { assetName: 'Мотоциклист-разведчик' };
        reconNoteNoise(__mission, [{ col: 2, row: 11 }, { col: 3, row: 10 }]);
        reconNoteNoise(__mission, [{ col: 2, row: 11 }]);
        reconNoteDetected(__mission, [{ name: 'Разведвзвод Бенилюкса', col: 2, row: 11 }]);
        reconNoteDetected(__mission, [{ name: 'Разведвзвод Бенилюкса', col: 2, row: 11 }]);
    `);
    ok(s.evalCtx('__mission.resultNoise.length') === 2, 'п.7б: шум дедуплицируется по гексам');
    ok(s.evalCtx('__mission.resultDetected.length') === 1, 'п.7б: обнаруженные дедуплицируются по имени');
    const summary = s.evalCtx('reconResultsSummary(__mission)');
    ok(summary.includes('Разведвзвод Бенилюкса') && summary.includes('(2,11)') && summary.includes('шум в гексах 2,11, 3,10'),
        'п.7б: сводка содержит отряды с гексами и шум', summary);
    ok(s.evalCtx("reconNotifyResults({ resultDetected: [], resultNoise: [] }, 'тест')") === false, 'п.7б: без находок уведомления нет');

    // вызовы уведомления на местах завершения
    ok(RECON.includes("reconNotifyResults(mission, 'доклад по рации')"), 'п.7б: уведомление при докладе по рации');
    ok(RECON.includes("mission.reportMethod === 'return' ? 'возвращение с докладом' : 'завершение разведки'"), 'п.7б: уведомление при возвращении/завершении');
}

// ─────────── Версия ───────────
{
    ok(HTML.includes("var APP_VERSION = 'v13.267'"), 'версия APP_VERSION = v13.267');
    ok(SW.includes("CACHE_NAME = 'wargame-v13.267'"), 'service worker: wargame-v13.267');
}

console.log(`${pass}/${pass + fail} v13.267 training-remarks checks passed`);
process.exitCode = fail ? 1 : 0;
