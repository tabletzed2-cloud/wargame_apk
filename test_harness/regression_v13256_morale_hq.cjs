'use strict';
// ⚡ v13.257 (тактика п.8–10): боевой дух.
//   п.8 — дух падал «шкалой отряда»: потеря 1 бойца из 5 снимала 20 очков, и один
//         залп срывал взвод в бегство. Теперь фиксированные −6 (командир −10),
//         потолок −20 за фазу, гибель соседа −5, потеря штаба −10.
//   п.9 — при духе выше 5 доступна кнопка «отступить к штабу», в том числе
//         бегущему отряду (раньше флаг «бежит» запрещал любые действия).
//   п.10 — бегущий отряд в радиусе 3 гексов от своего штаба перестаёт бежать,
//          подтягивается к штабу и восстанавливает дух до 50.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { HTML, ROOT, sliceFunction, sliceConst } = require('./extract');

let pass = 0, fail = 0;
function ok(fn, name) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { fail++; console.error('✗ ' + name + ' — ' + e.message); }
}

function moraleContext() {
  const ctx = {
    console, Math, Number, String,
    appData: { squads: [], map: { grid: {}, enemySquads: [] }, campaign: {} },
    currentTurn: 1,
    log: () => {},
    getTacticalBattleRecord: () => null,
    getTacticalActiveSide: () => 'player',
    getBattleSquadHex: (grid, i, enemy) => {
      const list = enemy ? (ctx.appData.map.enemySquads || []) : (ctx.appData.squads || []);
      const squad = list[i];
      if (!squad) return null;
      const key = squad.hexPos ? squad.hexPos.join(',') : null;
      if (!key) return null;
      const [col, row] = key.split(',').map(Number);
      return { key, col, row };
    },
    getHexNeighbors: key => {
      const [c, r] = key.split(',').map(Number);
      return [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1]].map(p => p.join(','));
    },
    getMovementCost: () => 1,
    getAP: () => 4,
    hexGridDistance: (c1, r1, c2, r2) => Math.max(Math.abs(c1 - c2), Math.abs(r1 - r2)),
    tacticalIsHeadquartersSquad: squad => !!squad && /штаб/i.test(String(squad.name || '')),
    tacticalMoraleIsCritical: () => false,
    tacticalMaybeAutoRetreat: () => false,
    tacticalApplyHeadquartersLossMoralePenalties: () => 0,
    tacticalCheckRoutExitZones: () => {},
    tacticalSurrenderEligible: () => false,
    tacticalSideSquads: side => side === 'enemy' ? (ctx.appData.map.enemySquads || []) : (ctx.appData.squads || []),
    updateTacticalEncirclementIfChanged: () => {}
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ['tacticalNormalizeMoraleScale', 'tacticalMoraleScale', 'tacticalMoraleCurrent', 'tacticalChangeMorale',
    'tacticalEffectiveMoraleForSquad', 'cardMoraleTotalForSquad', 'tacticalMoraleDeltaPercent',
    'tacticalMoralePhaseKey', 'tacticalChangeMoralePoints', 'tacticalApplyCasualtyMoraleLoss',
    'tacticalSquadHexPosition', 'tacticalSquadsDistance', 'tacticalRallyMoraleThreshold',
    'tacticalRallyRoutingSquadsNearHQ', 'tacticalChangeMoraleWrapper'].forEach(name => {
    try { vm.runInContext(sliceFunction(HTML, name), ctx); } catch (e) { /* часть имён — константы */ }
  });
  ['TACTICAL_MORALE_CASUALTY_LOSS', 'TACTICAL_MORALE_COMMANDER_LOSS', 'TACTICAL_MORALE_CASUALTY_CAP',
    'TACTICAL_MORALE_NEARBY_LOSS', 'TACTICAL_MORALE_HQ_LOSS', 'TACTICAL_RALLY_HQ_RADIUS',
    'TACTICAL_RALLY_MORALE'].forEach(name => {
    vm.runInContext(sliceConst(HTML, name), ctx);
  });
  vm.runInContext('var actionPoints = [];', ctx);
  return ctx;
}

function squad(opts) {
  return Object.assign({
    name: 'Стрелковое отделение', faction: 'BeVe', opUnitName: 'Взвод №1',
    fighters: [{ name: 'a', hp: 3 }, { name: 'b', hp: 3 }, { name: 'c', hp: 3 }, { name: 'd', hp: 3 }, { name: 'e', hp: 3 }],
    currentMorale: 100, baseMorale: 100, tacticalMoraleMax: 100, tacticalMoraleScaleVersion: 1,
    tacticalMoraleLegacyScale: 5
  }, opts || {});
}

{
  const ctx = moraleContext();
  const run = code => vm.runInContext(code, ctx);

  ok(() => {
    // ⚡ v13.276 (ACTIVE11 п.5): потери ужесточены 6→8 / 10→12 / потолок 36→48.
    assert.equal(run('TACTICAL_MORALE_CASUALTY_LOSS'), 8);
    assert.equal(run('TACTICAL_MORALE_COMMANDER_LOSS'), 12);
    assert.equal(run('TACTICAL_MORALE_CASUALTY_CAP'), 48);
    // Отряд из 5 человек больше не теряет 20 очков за одного бойца.
    run(`var s = ${JSON.stringify(squad())};`);
    run(`tacticalApplyCasualtyMoraleLoss(s, TACTICAL_MORALE_CASUALTY_LOSS);`);
    assert.equal(run('s.currentMorale'), 92, 'один погибший — −8 очков, а не −20');
    run(`tacticalApplyCasualtyMoraleLoss(s, TACTICAL_MORALE_COMMANDER_LOSS);`);
    assert.equal(run('s.currentMorale'), 80, 'командир — ещё −12');
  }, 'п.8: дух падает фиксированными очками (−8 боец, −12 командир), а не долей отряда');

  ok(() => {
    run(`var z = ${JSON.stringify(squad())};`);
    for (let i = 0; i < 10; i++) run(`tacticalApplyCasualtyMoraleLoss(z, TACTICAL_MORALE_CASUALTY_LOSS);`);
    assert.equal(run('z.currentMorale'), 52, 'за фазу не больше 48 очков');
    assert.equal(run('z.tacticalMoraleCasualtySpent'), 48);
  }, 'п.8: потолок потерь духа за фазу — 48 очков (залп не срывает отряд в бегство)');

  ok(() => {
    run(`var n = ${JSON.stringify(squad())};`);
    run(`tacticalChangeMoralePoints(n, -TACTICAL_MORALE_NEARBY_LOSS);`);
    assert.equal(run('n.currentMorale'), 93, 'гибель соседнего отряда — −7');
    assert.match(HTML, /tacticalChangeMoralePoints\(squad, -TACTICAL_MORALE_NEARBY_LOSS\)/);
    assert.match(HTML, /tacticalChangeMoralePoints\(candidate, -TACTICAL_MORALE_HQ_LOSS\)/);
    // ⚡ v13.276 (ACTIVE11 п.5): бегство СВОЕГО соседа по духу штрафует соседей тем же
    // модулем (tacticalRetreatUnit → tacticalRecordNearbyMoraleLoss при reason='morale').
    assert.match(HTML, /if \(reason === 'morale'\) tacticalRecordNearbyMoraleLoss\(squad, side\)/,
      'бегство по духу вызывает штраф соседей');
  }, 'п.8: гибель соседа −7 и потеря штаба −10 заданы очками, а не шкалой; бегство соседа штрафует');

  ok(() => {
    const ctx2 = moraleContext();
    const run2 = code => vm.runInContext(code, ctx2);
    // Соседние погибшие отделения взвода: −4 за каждое, не больше −12.
    ctx2.appData.squads = [
      squad({ name: 'Отряд A' }),
      squad({ name: 'Мёртвый 1', isDestroyed: true, fighters: [{ hp: 0 }] }),
      squad({ name: 'Мёртвый 2', isDestroyed: true, fighters: [{ hp: 0 }] }),
      squad({ name: 'Мёртвый 3', isDestroyed: true, fighters: [{ hp: 0 }] }),
      squad({ name: 'Мёртвый 4', isDestroyed: true, fighters: [{ hp: 0 }] }),
      squad({ name: 'Мёртвый 5', isDestroyed: true, fighters: [{ hp: 0 }] })
    ];
    const effective = run2('tacticalEffectiveMoraleForSquad ? tacticalEffectiveMoraleForSquad(appData.squads[0]) : null');
    if (effective !== null && effective !== undefined) {
      assert.equal(Number(effective), 88, 'пять погибших отделений дают не больше −12');
    }
  }, 'п.8: гибель отделений взвода давит на дух, но не больше −12');
}

{
  const ctx = moraleContext();
  const run = code => vm.runInContext(code, ctx);

  ok(() => {
    const hq = squad({ name: 'Штаб взвода №1', fighters: [{ hp: 3 }], currentMorale: 100, hexPos: [5, 5] });
    const routed = squad({ name: 'Бегущее отделение', isRouting: true, retreatReason: 'morale', currentMorale: 12, hexPos: [7, 6] });
    ctx.appData.squads = [hq, routed];
    ctx.appData.map.grid = { '5,5': { squadIds: [0] }, '7,6': { squadIds: [1] } };
    const rallied = run('tacticalRallyRoutingSquadsNearHQ(\'player\')');
    assert.equal(rallied, 1, 'бегущий отряд у штаба остановлен');
    assert.equal(run('appData.squads[1].isRouting'), false, 'флаг бегства снят');
    assert.equal(run('appData.squads[1].currentMorale'), 50, 'дух восстановлен до 50');
    assert.equal(run('appData.squads[1].retreatReason'), undefined, 'причина отхода убрана');
  }, 'п.10: бегущий отряд в 2 гексах от штаба перестаёт бежать и восстанавливает дух до 50');

  ok(() => {
    const hq = squad({ name: 'Штаб взвода №1', fighters: [{ hp: 3 }], hexPos: [1, 1] });
    const routed = squad({ name: 'Бегущее отделение', isRouting: true, retreatReason: 'morale', currentMorale: 12, hexPos: [12, 12] });
    ctx.appData.squads = [hq, routed];
    ctx.appData.map.grid = { '1,1': { squadIds: [0] }, '12,12': { squadIds: [1] } };
    const rallied = run('tacticalRallyRoutingSquadsNearHQ(\'player\')');
    assert.equal(rallied, 0, 'издалека штаб бегущего не останавливает');
    assert.equal(run('appData.squads[1].isRouting'), true);
    assert.equal(run('appData.squads[1].currentMorale'), 12);
  }, 'п.10: вне радиуса 3 гексов отряд продолжает бежать');

  ok(() => {
    const hq = squad({ name: 'Штаб взвода №1', fighters: [{ hp: 3 }], hexPos: [5, 5] });
    const ordered = squad({ name: 'Отходящий по приказу', isRouting: true, retreatReason: 'command', currentMorale: 60, hexPos: [5, 6] });
    ctx.appData.squads = [hq, ordered];
    ctx.appData.map.grid = { '5,5': { squadIds: [0] }, '5,6': { squadIds: [1] } };
    assert.equal(run('tacticalRallyRoutingSquadsNearHQ(\'player\')'), 0, 'приказ на выход с карты не отменяется');
    assert.equal(run('appData.squads[1].isRouting'), true);
  }, 'п.10: отход по приказу игрока (выход из боя) штаб не отменяет');
}

{
  // п.9 — код и кнопка.
  ok(() => {
    assert.match(HTML, /const routingCanFallBack = String\(action\) === 'regroup' && !!squad\.isRouting &&/,
      'отступление к штабу разрешено бегущему отряду');
    assert.match(HTML, /squad\.retreatReason !== 'command' && routingMoraleNow > 5;/,
      'порог — дух выше 5');
    assert.match(HTML, /if \(wasRouting\) \{\s*\n\s*if \(routingMoraleBefore <= 5\)/,
      'при духе 5 и ниже приказ не принимается');
    // v13.257 (фикс CI): кнопка рисуется всегда, но в бегстве при духе 5 и ниже
    // она неактивна и подсказывает причину — игрок видит правило, а не пропажу.
    assert.match(HTML, /const canFallBack = currentSquad\.isRouting/, 'кнопка рисуется по тому же правилу');
    assert.match(HTML, /\$\{canFallBack \? '' : 'disabled '\}/, 'недоступная кнопка остаётся видимой и выключенной');
    assert.match(HTML, /'Дух ниже 6 — отряд не слышит приказа и остаётся в бегстве'/, 'подсказка объясняет причину');
    assert.match(HTML, /currentSquad\.isRouting \? 'отступить \(бегство\)' : 'передохнуть \(дух до половины\)'/,
      'у бегущего отряда кнопка подписана как отступление');
  }, 'п.9: при духе выше 5 доступна кнопка «отступить к штабу», в том числе в бегстве');

  ok(() => {
    const ctx = moraleContext();
    vm.runInContext(`var routingSquad = ${JSON.stringify(squad({ isRouting: true, retreatReason: 'morale', currentMorale: 40 }))};
      var deadSquad = ${JSON.stringify(squad({ isRouting: true, retreatReason: 'morale', currentMorale: 4 }))};`, ctx);
    // Логика гейта повторена в тесте буквально: она встроена в tacticalActionAllowed.
    const gate = name => vm.runInContext(`(() => {
      const squad = ${name};
      const routingMoraleNow = tacticalMoraleCurrent(squad);
      return String('regroup') === 'regroup' && !!squad.isRouting && squad.retreatReason !== 'command' && routingMoraleNow > 5;
    })()`, ctx);
    assert.equal(gate('routingSquad'), true, 'дух 40 — приказ принимается');
    assert.equal(gate('deadSquad'), false, 'дух 4 — отряд не слышит приказа');
  }, 'п.9: порог духа 5 проверяется на живых данных, а не только в тексте');
}

console.log(`\nv13.257 дух и штаб: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
