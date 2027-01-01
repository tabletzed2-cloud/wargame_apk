'use strict';
// ⚡ v13.319: причины отказов LOS (п.1), телефон vs бой (п.4), вынос LOS (п.11),
//    полоса ракет (п.3), подпись/легенда колонны снабжения (п.2), кэш видимости (п.10).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const losSrc = fs.readFileSync(path.join(ROOT, 'js/tactical_los.js'), 'utf8');
const mapActions = fs.readFileSync(path.join(ROOT, 'js/map_actions.js'), 'utf8');
const squadStatus = fs.readFileSync(path.join(ROOT, 'js/squad_status.js'), 'utf8');

function extract(src, name) {
  const start = src.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'found: ' + name);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') { depth--; if (!depth) return src.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('✓', name); }
  catch (e) { failures++; console.log('✗', name, e.message); }
}

// ---------- П.11: LOS вынесена, в index.html её больше нет ----------
check('П.11: tacticalHasLineOfSight живёт в js/tactical_los.js и подключён раньше инлайна', () => {
  assert.ok(losSrc.includes('function tacticalHasLineOfSight('), 'fn in tactical_los.js');
  assert.ok(!html.includes('function tacticalHasLineOfSight('), 'fn removed from index.html');
  const tagAt = html.indexOf('js/tactical_los.js');
  const inlineAt = html.indexOf('<script>', html.indexOf('js/tactical_run.js'));
  assert.ok(tagAt > 0 && (inlineAt < 0 || tagAt < inlineAt), 'script tag before big inline block');
});

// ---------- П.1: info с блокирующим гексом ----------
function losCtx(grid) {
  const ctx = { appData: { map: { grid } }, console };
  vm.createContext(ctx);
  vm.runInContext([
    extract(losSrc, 'tacticalHexCube'), extract(losSrc, 'tacticalCubeToOddR'),
    extract(losSrc, 'tacticalHexLine'), extract(losSrc, 'tacticalCellHeight'),
    'const TACTICAL_SLOPE_SIGHT_DEPTH = 2;',
    extract(losSrc, 'tacticalHasLineOfSight')
  ].join('\n'), ctx);
  return ctx;
}
function flatGrid(cols, rows, fn) {
  const grid = {};
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) grid[c + ',' + r] = { type: 'grass', level: fn(c, r), squadIds: [], enemySquadIds: [], markers: [] };
  return grid;
}

check('П.1: отказ из-под холма называет блокирующий гекс хребта', () => {
  const grid = flatGrid(14, 5, c => c >= 6 ? 2 : 0);
  const ctx = losCtx(grid);
  const info = {};
  const ok = ctx.tacticalHasLineOfSight({ col: 3, row: 2 }, { col: 11, row: 2 }, info);
  assert.strictEqual(ok, false);
  assert.ok(info.blockerKey && info.reason, 'blocker recorded: ' + JSON.stringify(info));
  assert.strictEqual(info.reason, 'slope-depth');
});

check('П.1: лес на линии назван как лес', () => {
  const grid = {};
  for (let c = 0; c < 10; c++) for (let r = 0; r < 5; r++) grid[c + ',' + r] = { type: c === 5 ? 'forest' : 'grass', level: 0, squadIds: [], enemySquadIds: [], markers: [] };
  const ctx = losCtx(grid);
  const info = {};
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 2, row: 2 }, { col: 8, row: 2 }, info), false);
  assert.strictEqual(info.reason, 'forest');
  assert.strictEqual(info.blockerKey, '5,2');
});

check('П.1: успешная проверка info не портит и не трогает', () => {
  const grid = flatGrid(10, 5, () => 0);
  const ctx = losCtx(grid);
  const info = {};
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 2, row: 2 }, { col: 7, row: 2 }, info), true);
  assert.strictEqual(info.reason, undefined);
});

check('П.1: UI карты использует причину (бинокль, огонь, пустой гекс)', () => {
  assert.ok(mapActions.includes('mapActionLosBlockText'), 'helper exists');
  assert.ok(mapActions.includes('Обзор закрыт: ${txt}'), 'binoculars message includes blocker text');
  assert.ok(mapActions.includes('скрыт туманом войны'), 'empty-hex hidden-enemy reason');
  assert.ok(mapActions.includes('линию туда закрывает: ${txt}'), 'empty-hex LOS reason');
});

// ---------- П.4: враг в бою не пересчитывается кольцом ----------
check('П.4: opRefreshCutPathsEncirclement пропускает врага в тактическом бою', () => {
  const enemy = { name: 'Враг в бою', col: 2, row: 2, isInBattle: true, cutPathsEncircled: false };
  const ctx = {
    console,
    appData: { campaign: { enemyOpUnits: [enemy], currentTurn: 4 } },
    showCampaignFieldNotice: () => {}, log: () => {},
    changeOperationalMorale: () => { throw new Error('морали в бою не трогаем'); }
  };
  vm.createContext(ctx);
  vm.runInContext([
    extract(html, 'opRefreshCutPathsEncirclement'),
    'function opCutPathRings(){ return [{ key: "ring", hexes: [{key:"2,2"}] }]; }',
    'function opHexInsideRing(c, r, ring){ return ring.hexes.some(h => h.key === c + "," + r); }',
    'const OP_CUT_PATHS_RINGS_LIMIT = 8;'
  ].join('\n'), ctx);
  const res = ctx.opRefreshCutPathsEncirclement({ applyMorale: true });
  assert.strictEqual(res.encircled, 0, 'in-battle enemy not counted as encircled');
  assert.strictEqual(enemy.cutPathsEncircled, false, 'flag untouched while in battle');
  // Тот же враг вне боя — считается (контроль обратного пути).
  enemy.isInBattle = false;
  const res2 = ctx.opRefreshCutPathsEncirclement({ applyMorale: false });
  assert.strictEqual(res2.encircled, 1, 'out-of-battle enemy counted again');
});

// ---------- П.2/П.3/П.10: источник ----------
check('П.2: подпись колонны и пункт легенды на месте', () => {
  assert.ok(html.includes('📦 снабжение'), 'convoy caption on badge');
  assert.ok(html.includes("['supplyConvoy', 'Колонна снабжения"), 'legend item');
  assert.ok(html.includes("case 'supplyConvoy'"), 'legend glyph');
});
check('П.3: полоса «Ракеты» в панели отряда', () => {
  assert.ok(squadStatus.includes("statBar('Ракеты'"), 'flare stat bar');
  assert.ok(squadStatus.includes("call('tacticalHQFlareOwnerKey', squad)"), 'carrier norm via HQ flare owner');
});
check('П.10: redrawMap кэширует видимость по подписи', () => {
  assert.ok(html.includes('function tacticalVisibleHexSig()'), 'sig helper');
  assert.ok(html.includes('redrawMap._visSig === visSig'), 'cache reuse branch');
});

console.log(failures ? `\n${failures} FAILURES` : '\nPASS regression_v13319_deny_reasons_phone_perf');
process.exit(failures ? 1 : 0);
