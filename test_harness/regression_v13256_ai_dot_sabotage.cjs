'use strict';
// ⚡ v13.257 (тактика п.3): «Бот стреляет по ДОТу без урона и не отправляет бойцов
// подорвать амбразуры/дверь».
//   Правило: пока дверь ДОТа цела, расчёт за бетоном потерь не несёт, поэтому
//   стрелковое/подавление/гранаты/рукопашная/снайпер по нему запрещены — огонь
//   по ДОТу впустую тратил БК и ОД, а ИИ так и не шёл на подрыв. Подрыв
//   (связка гранат, термит, огонь САУ) остаётся разрешён, и в оценке цели он
//   получает приоритет; пехота с гранатами идёт к видимому ДОТу на сближение.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT, sliceFunction } = require('./extract');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');

let pass = 0, fail = 0;
function ok(fn, name) {
  try { fn(); pass++; console.log('✓ ' + name); }
  catch (e) { fail++; console.error('✗ ' + name + ' — ' + e.message); }
}

const ACTIONS = read('js/map_actions.js');
const TAI = read('js/tactical_engine.js') + '\n' + read('js/tactical_ai.js');

function actionContext() {
  const ctx = { console, Math, Number, String };
  ctx.window = ctx;
  vm.createContext(ctx);
  const load = name => vm.runInContext(sliceFunction(ACTIONS, name), ctx);
  // MAP_ACTION_DEFS объявлен через var — срезаем его текстом до закрывающей скобки.
  const start = ACTIONS.indexOf('var MAP_ACTION_DEFS = [');
  const end = ACTIONS.indexOf('\n];', start);
  assert.ok(start > 0 && end > start, 'MAP_ACTION_DEFS найден');
  vm.runInContext(ACTIONS.slice(start, end + 3), ctx);
  ['mapActionEnemyIsVehicle', 'mapActionEnemyAlive', 'mapActionEnemyIsDot', 'mapOrdnanceSkipsDot',
    'mapOrdnanceCanStrikeDot', 'mapActionDefById', 'mapActionEvalTarget',
    'mapActionCrewWeapons', 'mapActionHasCrewType'].forEach(load);
  vm.runInContext(`
    var log = () => {};
    var rollD10 = () => 5;
    var getBattleSquadHex = (grid, i, enemy) => (enemy ? getBattleSquadHex.enemy : getBattleSquadHex.player)[i];
    var thermiteDotParts = dot => dot.thermiteParts || [];
    getBattleSquadHex.player = [{ col: 5, row: 5, key: '5,5' }];
    getBattleSquadHex.enemy = [{ col: 6, row: 5, key: '6,5' }];
    function getTacticalCoverInfoForSquad() { return { level: 0, name: '—' }; }
    function hexGridDistance(c1, r1, c2, r2) { return Math.max(Math.abs(c1 - c2), Math.abs(r1 - r2)); }
    function tacticalBtrCanFire() { return true; }
    function smallArmsBlockedByForest() { return 0; }
    function tacticalIsMeleeEngaged() { return false; }
    function getTacticalCoverInfoForEnemy() { return { level: 0, name: '—' }; }
    var appData = { map: { grid: { '5,5': { type: 'grass' }, '6,5': { type: 'grass' } }, enemySquads: [] }, squads: [] };
    appData.squads = [{ name: 'Стрелки', fighters: [{ hp: 3 }], grenades: 12, detected: true, hidden: false }];
    function makeDot() {
      return { name: 'ДОТ Van Hees', fighters: [{ hp: 3 }, { hp: 3 }], crewInstances: [], dotDoorDestroyed: false,
        detected: true, hidden: false,
        thermiteParts: [{ kind: 'door', disabled: false }, { kind: 'embrasure', embrasureIndex: 0, disabled: false }] };
    }
    var dot = makeDot(); appData.map.enemySquads = [dot];
  `, ctx);
  return ctx;
}

{
  const ctx = actionContext();
  const run = code => vm.runInContext(code, ctx);
  const evalFor = id => run(`(() => { const r = mapActionEvalTarget(mapActionDefById('${id}'), 0, 0, undefined, 'player'); return { ok: r.ok, reason: r.reason }; })()`);

  ok(() => {
    ['smallArms', 'suppressiveFire', 'melee', 'grenades', 'sniper'].forEach(id => {
      const r = evalFor(id);
      assert.equal(r.ok, false, `${id}: огонь по ДОТу с целой дверью запрещён`);
      // Подавление ДОТа запрещено и раньше — с собственной причиной; остальные
      // действия теперь называют бетон, а не «расчёт укрыт за бетоном».
      assert.match(String(r.reason || ''), /бетон|подавление ДОТа/i, `${id}: причина названа (${r.reason})`);
    });
  }, 'по ДОТу с целой дверью не стреляют впустую (стрелковое, подавление, гранаты, рукопашная, снайпер)');

  ok(() => {
    const r = evalFor('satchel');
    assert.equal(r.ok, true, 'связка гранат по ДОТу разрешена: ' + r.reason);
  }, 'подрыв связкой гранат по ДОТу остаётся доступным');

  ok(() => {
    run(`appData.map.enemySquads[0].dotDoorDestroyed = true;`);
    const r = evalFor('smallArms');
    assert.equal(r.ok, true, 'после подрыва двери стрелковое снова разрешено: ' + r.reason);
  }, 'после подрыва двери обычный огонь по расчёту ДОТа снова имеет смысл');
}

{
  const ctx = actionContext();
  const run = code => vm.runInContext(code, ctx);
  ok(() => {
    assert.equal(run(`mapActionEnemyIsDot(appData.map.enemySquads[0])`), true, 'ДОТ опознан');
    run(`appData.map.enemySquads[0].thermiteParts = [{ kind: 'door', disabled: true }]; appData.map.enemySquads[0].dotDoorDestroyed = false;`);
  }, 'разметка частей ДОТа загружена');
}

// ── выбор цели ИИ ───────────────────────────────────────────────────────────
ok(() => {
  ['function aiDotNeedsSabotage(target)', 'function aiSquadCanSabotageDot(squad)',
    'function aiDotSabotageBonus(shooter, target, actionId)'].forEach(sig => {
    assert.ok(TAI.includes(sig), 'в модуле ИИ есть ' + sig);
  });
  assert.match(TAI, /const dotBonus = aiDotSabotageBonus\(shooter, target, actionId\);/,
    'приоритет подрыва учитывается в оценке цели');
  assert.match(TAI, /dotBonus \+ Math\.min\(remaining, 10\)/, 'бонус подрыва входит в сумму оценки');
  assert.match(TAI, /const dotPrey = \(closeAntiArmor \|\| aiSquadCanSabotageDot\(squad\)\) && !squad\.armor/,
    'видимый ДОТ попадает в список целей сближения');
  assert.match(TAI, /dotPrey\.some\(item => item\.idx === x\.idx\)\) : dotPrey;/,
    'ДОТ добавляется к «охоте» пехоты с гранатами');
}, 'тактический ИИ: подрыв ДОТа — приоритетная задача пехоты с гранатами');

{
  // Живой срез: aiDotNeedsSabotage/aiSquadCanSabotageDot/aiDotSabotageBonus.
  const ctx = {
    console, Math, Number, String,
    tacticalIsDotSquad: squad => !!squad && /ДОТ|дзот|бункер/i.test(String(squad.name || '')),
    thermiteDotParts: dot => dot.thermiteParts || [],
    mapOrdnanceCanStrikeDot: shooter => /САУ/.test(String(shooter && shooter.name || '')),
    DOT_SABOTAGE_GRENADES: 10,
    weaponCrewEntries: squad => squad.crewInstances || []
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  ['aiDotNeedsSabotage', 'aiSquadCanSabotageDot', 'aiDotSabotageBonus'].forEach(name => {
    vm.runInContext(sliceFunction(TAI, name), ctx);
  });
  const run = code => vm.runInContext(code, ctx);
  ok(() => {
    assert.equal(run(`aiDotNeedsSabotage({name:'ДОТ Van Hees', thermiteParts:[{kind:'door',disabled:false}]})`), true);
    assert.equal(run(`aiDotNeedsSabotage({name:'ДОТ Van Hees', thermiteParts:[{kind:'door',disabled:true}]})`), false,
      'все части выведены — подрывать нечего');
    assert.equal(run(`aiDotNeedsSabotage({name:'ДОТ Van Hees', dotDoorDestroyed:true, thermiteParts:[]})`), false,
      'дверь подорвана');
    assert.equal(run(`aiDotNeedsSabotage({name:'Стрелки'})`), false, 'обычная пехота — не ДОТ');
    assert.equal(run(`aiSquadCanSabotageDot({name:'Стрелки', grenades:12})`), true, '12 гранат — связка есть');
    assert.equal(run(`aiSquadCanSabotageDot({name:'Стрелки', grenades:4})`), false, '4 гранаты — связки нет');
    assert.equal(run(`aiSquadCanSabotageDot({name:'Стрелки', grenades:0, thermiteCharges:1})`), true, 'термитный заряд — есть');
    assert.equal(run(`aiSquadCanSabotageDot({name:'БТР', armor:{}, grenades:20})`), false, 'техника связки не носит');
    const dot = `{name:'ДОТ Van Hees', thermiteParts:[{kind:'door',disabled:false}]}`;
    assert.equal(run(`aiDotSabotageBonus({name:'Стрелки'}, ${dot}, 'thermite')`) > 0, true, 'термит — высокий приоритет');
    assert.equal(run(`aiDotSabotageBonus({name:'Стрелки'}, ${dot}, 'satchel')`) > 0, true, 'связка — высокий приоритет');
    assert.equal(run(`aiDotSabotageBonus({name:'Расчёт ПТО'}, ${dot}, 'ordnance')`), 0, 'ПТО амбразуру не выводит');
    assert.equal(run(`aiDotSabotageBonus({name:'САУ Brugge'}, ${dot}, 'ordnance')`) > 0, true, 'САУ может вывести амбразуру');
    assert.equal(run(`aiDotSabotageBonus({name:'Стрелки'}, ${dot}, 'smallArms')`), 0, 'стрелковое приоритета не получает');
  }, 'ИИ различает «ДОТ с целой дверью» и «уже вскрытый», и знает, чем его подрывают');
}

console.log(`\nv13.257 ИИ и ДОТ: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
