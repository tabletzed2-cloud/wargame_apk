'use strict';
// v13.252: языковой вопрос (Taalkwetie) — случайный дефф на ОД случайного
//    отделения взвода (кроме штаба): на начале каждой фазы 15% вероятность,
//    что отделение теряет все ОД на всю фазу (фламандцы не поняли приказ,
//    данный по-французски). Старое правило (−1 ОД за пределами 4 гексов от
//    штаба) заменено.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');
const { sliceFunction, HTML, ROOT } = require('./extract');
const { createSandbox, freshAppData, setRandom } = require('./sandbox');

const names = [
  'applyCardToPlatoon', 'addAppliedCardName',
  'tacticalApplyTaalkwetiePhasePenalty', 'tacticalTaalkwetieApPenalty', 'getMaxAP'
];
const prelude = names.map(n => sliceFunction(HTML, n)).join('\n');

let passed = 0;
function test(name, fn) { fn(); passed++; console.log('✓ ' + name); }

function fresh() {
  const ad = freshAppData();
  const s = createSandbox(ad, { prelude });
  s.run(`
    function soldier(name) { return { name, hp: 3, maxHp: 3, weapon: 'Винтовка Vz.24' }; }
    function squad(name, opts) {
      return Object.assign({ name, faction: 'BeVe', fighters: [soldier('a'), soldier('b')] }, opts || {});
    }
  `);
  return s;
}

test('Taalkwetie выбирает одно живое отделение взвода, кроме штаба', () => {
  const s = fresh();
  setRandom(s, [0.0]); // первый бросок — выбор отделения (индекс 0)
  s.run(`
    appData.squads = [
      squad('Штаб взвода №1 Бельгийцы'),
      squad('1-е пехотное отделение'),
      squad('2-е пехотное отделение'),
      squad('3-е пехотное отделение', { isDestroyed: true }),
    ];
    const unit = { name: '1-й взвод (бельг.)', squads: appData.squads };
    applyCardToPlatoon({ name: 'Taalkwetie (Языковой вопрос)' }, 'BeVe', unit, appData.squads, [], { initial: true });
  `);
  const targets = [...s.evalCtx("appData.squads.filter(s => s.effects && s.effects.taalkwetieTarget).map(s => s.name)")];
  assert.deepEqual(targets, ['1-е пехотное отделение'], 'только одно живое не-штабное отделение получает дефф');
  assert.equal(s.evalCtx("appData.squads.filter(s => !s.isDestroyed && s.effects && s.effects.taalkwetie).length"), 3,
    'все живые отделения взвода отмечены картой');
  assert.equal(s.evalCtx("appData.squads.find(s => /штаб/i.test(s.name)).effects.taalkwetieTarget"), undefined,
    'штаб не выбирается целевым отделением');
});

test('Taalkwetie без живых не-штабных отделений не назначает цель, но карта всё равно ставится', () => {
  const s = fresh();
  setRandom(s, [0.0]);
  s.run(`
    appData.squads = [squad('Штаб взвода №1 Бельгийцы')];
    const unit = { name: '1-й взвод (бельг.)', squads: appData.squads };
    applyCardToPlatoon({ name: 'Taalkwetie (Языковой вопрос)' }, 'BeVe', unit, appData.squads, [], { initial: true });
  `);
  assert.equal(s.evalCtx("appData.squads[0].effects.taalkwetie"), true, 'штаб отмечен картой');
  assert.equal(s.evalCtx("appData.squads[0].effects.taalkwetieTarget"), undefined, 'цель не назначена');
  assert.ok(s.logs.some(l => /языковой вопрос/i.test(l)), 'выведено предупреждение о отсутствии целей');
});

test('15%: отделение с деффом теряет все ОД на фазу', () => {
  const s = fresh();
  setRandom(s, [0.10]); // 0.10*100 = 10 < 15 → срабатывание
  s.run(`
    const sq = squad('1-е пехотное отделение');
    sq.effects = { taalkwetieTarget: true };
    appData.squads = [sq];
    const ok = tacticalApplyTaalkwetiePhasePenalty(sq);
  `);
  assert.equal(s.evalCtx('ok'), true);
  assert.equal(s.evalCtx('sq._tempAPReduction'), 6, 'временное уменьшение перекрывает базовый ОД');
  assert.equal(s.evalCtx('getMaxAP(sq)'), 0, 'отряд имеет 0 ОД в фазу');
  assert.ok(s.logs.some(l => /языковой вопрос/i.test(l)), 'записано в журнал');
});

test('85%: отделение с деффом сохраняет ОД', () => {
  const s = fresh();
  setRandom(s, [0.50]); // 50 ≥ 15 → не срабатывание
  s.run(`
    const sq = squad('1-е пехотное отделение');
    sq.effects = { taalkwetieTarget: true };
    sq._tempAPReduction = 0; // как в начале фазы
    appData.squads = [sq];
    const ok = tacticalApplyTaalkwetiePhasePenalty(sq);
  `);
  assert.equal(s.evalCtx('ok'), false);
  assert.equal(s.evalCtx('sq._tempAPReduction'), 0, 'уменьшение ОД не назначается');
  assert.equal(s.evalCtx('getMaxAP(sq)'), 6, 'отряд сохраняет полный ОД');
});

test('без taalkwetieTarget и для вырожденного отряда — штраф не применяется', () => {
  const s = fresh();
  setRandom(s, [0.0, 0.0]);
  s.run(`
    const plain = squad('1-е пехотное отделение');
    plain.effects = {};
    plain._tempAPReduction = 0;
    const dead = squad('2-е пехотное отделение', { isDestroyed: true });
    dead.effects = { taalkwetieTarget: true };
    dead._tempAPReduction = 0;
    const surrendered = squad('3-е пехотное отделение', { isSurrendered: true });
    surrendered.effects = { taalkwetieTarget: true };
    surrendered._tempAPReduction = 0;
    appData.squads = [plain, dead, surrendered];
    const ok1 = tacticalApplyTaalkwetiePhasePenalty(plain);
    const ok2 = tacticalApplyTaalkwetiePhasePenalty(dead);
    const ok3 = tacticalApplyTaalkwetiePhasePenalty(surrendered);
  `);
  assert.equal(s.evalCtx('ok1'), false, 'без деффа — не срабатывает');
  assert.equal(s.evalCtx('ok2'), false, 'уничтоженное отделение — не срабатывает');
  assert.equal(s.evalCtx('ok3'), false, 'сдавшееся отделение — не срабатывает');
  assert.equal(s.evalCtx('dead._tempAPReduction'), 0);
});

test('старое правило −1 ОД за пределами 4 гексов от штаба заменено на no-op', () => {
  const s = fresh();
  s.run(`
    const sq = squad('1-е пехотное отделение');
    sq.appliedCards = ['Taalkwetie (Языковой вопрос)'];
    sq.effects = { taalkwetie: true };
    appData.squads = [sq];
  `);
  assert.equal(s.evalCtx('tacticalTaalkwetieApPenalty(appData.squads[0])'), 0,
    'штраф за удалённость от штаба больше не применяется');
  assert.equal(s.evalCtx('getMaxAP(appData.squads[0])'), 6, 'базовый ОД не уменьшается старым правилом');
});

test('полный поток: карта → выбор отделения → фаза со срабатыванием → 0 ОД', () => {
  const s = fresh();
  setRandom(s, [0.0, 0.05]); // [выбор отделения, бросок 15%]
  s.run(`
    appData.squads = [
      squad('Штаб взвода №1 Бельгийцы'),
      squad('1-е пехотное отделение'),
      squad('2-е пехотное отделение'),
    ];
    const unit = { name: '1-й взвод (бельг.)', squads: appData.squads };
    applyCardToPlatoon({ name: 'Taalkwetie (Языковой вопрос)' }, 'BeVe', unit, appData.squads, [], { initial: true });
    // начало фазы игрока: сброс уменьшений и бросок деффа для отмеченных отрядов
    appData.squads.forEach(q => { q._tempAPReduction = 0; });
    appData.squads.forEach(q => { if (q.effects && q.effects.taalkwetieTarget) tacticalApplyTaalkwetiePhasePenalty(q); });
  `);
  const targetName = s.evalCtx("appData.squads.find(s => s.effects && s.effects.taalkwetieTarget).name");
  assert.equal(targetName, '1-е пехотное отделение', 'цель — первое не-штабное отделение');
  assert.equal(s.evalCtx("getMaxAP(appData.squads.find(s => s.name === '1-е пехотное отделение'))"), 0,
    'отряду с деффом — 0 ОД в фазу');
  assert.equal(s.evalCtx("getMaxAP(appData.squads.find(s => s.name === '2-е пехотное отделение'))"), 6,
    'остальные отделения не задеты');
  assert.equal(s.evalCtx("getMaxAP(appData.squads.find(s => /штаб/i.test(s.name)))"), 6,
    'штаб не задет');
});

console.log(`\nregression_v13252_taalkwetie: ${passed} passed`);
