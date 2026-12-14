'use strict';
// ⚡ v13.264 (п.11): «Сторона отряда не совпадает…» — живой отряд восстанавливается
//    по имени/владельцу, если массивы пересоздавались (подкрепление к бою);
//    отказ «Техника не бросает гранаты» больше не подменяет реальные отказы.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { ROOT, HTML, sliceFunction } = require('./extract');

const ctx = vm.createContext({
  console,
  appData: {
    currentBattleId: null,
    campaign: { currentTurn: 1, activeBattles: [], online: false },
    squads: [], map: { grid: {}, enemySquads: [] }
  },
  logs: [],
  log: null,
  document: { getElementById: () => null },
  getTacticalActiveSide: () => 'player',
  tacticalMaraudingBlocksAction: () => false,
  tacticalMoraleIsSuppressed: () => false,
  tacticalIsMeleeEngaged: () => false,
  tacticalSquadHasStubbornCard: () => false,
  tacticalSquadDimmedForNoAP: () => false,
  getAP: () => 4,
  getMaxAP: () => 4,
  isBicycleTacticalSquad: () => false,
  isMotorcycleTacticalSquad: () => false,
  tacticalSquadIsFixedFortification: () => false,
  tacticalIsDotSquad: () => false,
  vehicleFamilyFor: () => null,
  tacticalCanCamouflage: () => false
});
ctx.log = m => ctx.logs.push(String(m));
vm.runInContext(sliceFunction(HTML, 'tacticalActionAllowed'), ctx);
const run = code => vm.runInContext(code, ctx);
const refusal = () => run('typeof __tacticalActionRefusal !== "undefined" ? __tacticalActionRefusal : null');

// Живой отряд в appData.squads; currentSquad — УСТАРЁВШИЙ объект (массивы
// пересоздали при присоединении подкрепления).
run(`
  var live = { name: 'Взвод №1', opUnitName: 'Взвод №1', fighters: [{ hp: 3 }], col: 4, row: 4 };
  appData.squads = [live];
  var stale = { name: 'Взвод №1', opUnitName: 'Взвод №1', fighters: [{ hp: 3 }], col: 4, row: 4 };
  currentSquad = stale; currentSquadIndex = -1;
`);

// 1) Устаревший объект: действие разрешено, выделение перепривязано к живому.
assert.equal(run('tacticalActionAllowed(currentSquad, "shoot")'), true,
  'стрелковое разрешено после восстановления: ' + String(refusal()));
assert.equal(run('currentSquad === appData.squads[0]'), true, 'currentSquad перепривязан к живому отряду');
assert.equal(run('currentSquadIndex'), 0, 'currentSquadIndex пересчитан');

// 2) Свежий объект — работает как раньше.
run('currentSquad = appData.squads[0]; currentSquadIndex = 0;');
assert.equal(run('tacticalActionAllowed(currentSquad, "shoot")'), true, 'свежий отряд — без отказов');

// 3) Отряд нигде не найден (нет имени/владельца) — прежний отказ сохраняется.
run('var ghost = { name: ' + JSON.stringify('Несуществующий') + ', fighters: [{ hp: 3 }] };');
assert.equal(run('tacticalActionAllowed(ghost, "shoot")'), false, 'неизвестный отряд — отказ');
assert.ok(/Сторона отряда не совпадает/.test(String(refusal())), 'текст отказа прежний: ' + String(refusal()));

// 4) Вражеский отряд без side:'enemy' — отказ по стороне (ИИ передаёт контекст).
run(`
  var esq = { name: 'Противник', fighters: [{ hp: 3 }] };
  appData.map.enemySquads = [esq];
`);
assert.equal(run('tacticalActionAllowed(esq, "shoot")'), false, 'враг без опции side — отказ');
assert.ok(/Сторона отряда не совпадает/.test(String(refusal())), 'отказ по стороне для врага');
assert.equal(run('tacticalActionAllowed(esq, "shoot", true, { side: "enemy", ai: true, squad: esq })'),
  run('getTacticalActiveSide()') === 'enemy' ? true : false,
  'ИИ-контекст: сторона проходит (фаза может не пустить)');

// 5) Гранаты: отказ тактического действия больше не подменяется «Техника…».
assert.ok(/function throwGrenades\(\) \{\n\s*\/\/ ⚡ v13\.264 \(п\.11\)/.test(HTML), 'throwGrenades: разделены проверки');
assert.ok(/function throwPhosphorusGrenades\(\) \{\n\s*\/\/ ⚡ v13\.264 \(п\.11\)/.test(HTML), 'throwPhosphorusGrenades: разделены проверки');
assert.ok(!/tacticalActionAllowed\(currentSquad, 'attack'\) \|\| currentSquad\.armor\) \{ log\('Техника не бросает гранаты/.test(HTML),
  'старая объединённая проверка убрана');

console.log('regression v13.264 action side (п.11): OK (5 проверок)');
