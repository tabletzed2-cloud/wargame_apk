'use strict';
// ⚡ v13.212: упрощение панели приказов — подприказ только у movement-приказов,
// параметры в свёрнутом «⚙️ Дополнительно», строка-подсказка под подприказом.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, sliceFunction, sliceConst, ROOT } = require('./extract.js');

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log(`✓ ${label}`); };

// ───────────── статические проверки ─────────────
{
  ok(/const behaviorTypes = \['move'\];/.test(HTML) &&
     !/const behaviorTypes = \['move', 'attack', 'recon', 'observe', 'retreat', 'moving_fire'\];/.test(HTML),
    'v13.259: меню подприказа показывается только приказу движения');
  ok(/<details id="orderAdvancedBlock"[\s\S]{0,120}⚙️ Дополнительно \(огонь по готовности, штурм бронетехники\)<\/summary>/.test(HTML) &&
     HTML.indexOf('id="assaultArmorOption"') > HTML.indexOf('id="orderAdvancedBlock"') &&
     HTML.indexOf('id="fireDistanceContainer"') > HTML.indexOf('id="orderAdvancedBlock"'),
    'упрощение: «Дополнительно» сворачивает бронетехнику штурма и дистанцию огня');
  ok(/<div id="orderBehaviorHint"[\s\S]{0,80}min-height:1em;"><\/div>/.test(HTML),
    'упрощение: под меню подприказа есть строка-подсказка');
  ok(/const ORDER_BEHAVIOR_HINTS = \{/.test(HTML) &&
     /avoid: 'Обойдёт противника с дистанции 2 гексов, не вступая в бой; у цели устроит засада\./.test(HTML) &&
     /assault: 'Штурм: идёт к цели, дерётся по пути, входит в гекс и захватывает его\./.test(HTML) &&
     /engage: 'Наступление: идёт к цели, обстреливая встреченных врагов/.test(HTML) &&
     /retreat: 'Старый подприказ/.test(HTML) && /skirmish: 'Старый подприказ/.test(HTML),
    'v13.259: подсказки описывают 5 контрактов и старые значения');
  ok(/<select id="orderBehavior" style="background:#444; color:#fff;" onchange="onOrderBehaviorChange\(\)">/.test(HTML),
    'упрощение: смена подприказа обновляет подсказку (onchange подключён)');
  ok(/id="orderBehaviorCards"/.test(HTML), 'P2: карточки-пресетов вместо одного выпадающего списка');
  ok((HTML.match(/data-behavior="/g) || []).length >= 5, 'P2: все пять контрактов оформлены карточками');
  ok(/function selectBehaviorPreset/.test(HTML) && /function resolveStallOrder/.test(HTML),
    'P1/P2: карточки и кнопки решения по остановке подключены');
  ok(/if \(!behaviorTypes\.includes\(type\) && behaviorSelect\) behaviorSelect\.value = 'hold';/.test(HTML),
    'упрощение: скрытое меню подприказа сбрасывается на нейтральное «Ждать»');
  ok(/if \(advancedBlock\) advancedBlock\.open = \(type === 'fire_at_will'\);/.test(HTML) &&
     /if \(advanced\) advanced\.open = behaviorSelect\.value === 'assault';/.test(HTML),
    'упрощение: «Дополнительно» само раскрывается для «огня по готовности» и штурма');
}

// ───────────── живой тест панели приказов (DOM-заглушка) ─────────────
{
  const elements = {};
  const mkEl = id => (elements[id] = elements[id] || { id, value: '', style: {}, open: false, textContent: '' });
  mkEl('orderBehavior').value = 'avoid'; // «протёкшее» значение из предыдущего приказа
  mkEl('orderStealthMove').checked = false;
  const ctx = {
    console: { log: () => {} },
    document: { getElementById: id => mkEl(id) },
    updateOrderWaypointsDisplay: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(sliceConst(HTML, 'ORDER_BEHAVIOR_HINTS'), ctx);
  vm.runInContext(sliceFunction(HTML, 'isVehicleMobilityUnit'), ctx);
  vm.runInContext(sliceFunction(HTML, 'isStaticOpUnit'), ctx);
  vm.runInContext(sliceFunction(HTML, 'orderUnitForStealthCheck'), ctx);
  ctx.fillEscortInfantrySelect = () => {};
  vm.runInContext(sliceFunction(HTML, 'updateOrderFieldVisibility'), ctx);
  vm.runInContext(sliceFunction(HTML, 'updateOrderBehaviorHint'), ctx);
  vm.runInContext(sliceFunction(HTML, 'onOrderBehaviorChange'), ctx);
  const run = s => vm.runInContext(s, ctx);

  run(`updateOrderFieldVisibility('attack')`);
  ok(mkEl0('orderBehaviorBlock').style.display === 'none' && elements.orderBehavior.value === 'hold',
    'упрощение: приказ «атака» — подприказ скрыт, скрытое значение сброшено на «Ждать»');
  ok(mkEl0('orderTargetHexBlock').style.display === 'block',
    'упрощение: приказ «атака» по-прежнему требует целевой гекс');

  run(`updateOrderFieldVisibility('move')`);
  ok(mkEl0('orderBehaviorBlock').style.display === 'block' && elements.orderBehaviorHint.textContent.includes('и окопается'),
    'упрощение: движение показывает подприказ и подсказку выбранной опции');

  run(`updateOrderFieldVisibility('escort')`);
  ok(mkEl0('orderBehaviorBlock').style.display === 'none',
    'v13.259: сопровождение — подприказ скрыт (только у движения)');
  ok(mkEl0('orderEscortBlock').style.display === 'block',
    'упрощение: сопровождение по-прежнему показывает выбор пехоты');

  elements.orderBehavior.value = 'assault';
  run(`onOrderBehaviorChange()`);
  ok(elements.orderBehaviorHint.textContent.includes('входит в гекс и захватывает его') &&
     elements.orderAdvancedBlock.open === true,
    'упрощение: подсказка штурма + «Дополнительно» раскрывается автоматически');

  elements.orderBehavior.value = 'avoid';
  run(`onOrderBehaviorChange()`);
  ok(elements.orderAdvancedBlock.open === false,
    'упрощение: не-штурм снова сворачивает «Дополнительно»');

  function mkEl0(id) { return elements[id]; }
}

console.log(`\nv13.212 simplification regressions: ${passed} passed`);
