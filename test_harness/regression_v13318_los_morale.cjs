'use strict';
// ⚡ v13.318: LOS вниз по склону (п.1/10) + свежее нормализация духа (п.6).
//   • tacticalHasLineOfSight: взгляд с высоты в низину дальше 3 гексов больше
//     не режется правилом «выше глаз = стена»; работает интерполяция прямой
//     глаз→цель; гребень снизу (видимость 2 гекса вглубь плато) сохранён.
//   • tacticalNormalizeMoraleScale: свежий отряд с legacy-духом «5» при шкале
//     100 приводится к 100, отряд с потерями — нет.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ROOT = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

function extract(name) {
  const start = html.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'found: ' + name);
  let depth = 0;
  for (let i = html.indexOf('{', start); i < html.length; i++) {
    if (html[i] === '{') depth++;
    else if (html[i] === '}') { depth--; if (!depth) return html.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}

// ---------- LOS ----------
// ⚡ v13.319: LOS вынесена в js/tactical_los.js — берём оттуда (фолбэк на HTML).
const LOS_SRC = (() => {
  const p = path.join(ROOT, 'js/tactical_los.js');
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : html;
})();
function extractLos(name) {
  const start = LOS_SRC.indexOf('function ' + name + '(');
  assert.ok(start >= 0, 'found: ' + name);
  let depth = 0;
  for (let i = LOS_SRC.indexOf('{', start); i < LOS_SRC.length; i++) {
    if (LOS_SRC[i] === '{') depth++;
    else if (LOS_SRC[i] === '}') { depth--; if (!depth) return LOS_SRC.slice(start, i + 1); }
  }
  throw new Error('unbalanced ' + name);
}
function losCtx(grid) {
  const ctx = { appData: { map: { grid } }, console };
  vm.createContext(ctx);
  vm.runInContext([
    extractLos('tacticalHexCube'), extractLos('tacticalCubeToOddR'), extractLos('tacticalHexLine'),
    extractLos('tacticalCellHeight'),
    'const TACTICAL_SLOPE_SIGHT_DEPTH = 2;',
    extractLos('tacticalHasLineOfSight')
  ].join('\n'), ctx);
  return ctx;
}
function flatGrid(cols, rows, levelFn) {
  const grid = {};
  for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
    grid[c + ',' + r] = { type: 'grass', level: levelFn(c, r), squadIds: [], enemySquadIds: [], markers: [] };
  }
  return grid;
}

let failures = 0;
function check(name, fn) {
  try { fn(); console.log('✓', name); }
  catch (e) { failures++; console.log('✗', name, e.message); }
}

check('П.1: штаб на холме видит низину за кромкой (6 гексов вниз)', () => {
  // Плато level=2 на col 0..3, спуск level=1 на col 4, низина level=0 дальше.
  const grid = flatGrid(12, 5, c => c <= 3 ? 2 : (c === 4 ? 1 : 0));
  const ctx = losCtx(grid);
  // Наблюдатель на плато (2,2), цель в низине (9,2) — раньше резалось правилом i>3.
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 2, row: 2 }, { col: 9, row: 2 }), true, 'downhill view to valley is clear');
  // И бинокль по гексу в низине на дистанции 4 (2 от кромки, как у пользователя).
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 3, row: 2 }, { col: 7, row: 2 }), true, 'binoculars downhill at 4 hexes');
});

check('П.10: ДОТ на возвышенности стреляет через низину по цели внизу', () => {
  const grid = flatGrid(12, 5, c => c <= 5 ? 2 : (c === 6 ? 1 : 0));
  const ctx = losCtx(grid);
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 5, row: 2 }, { col: 10, row: 2 }), true, 'DOT downhill LOS clear');
});

check('Мёртвой зоны за гребнем на спуске нет прозрачности: второй подъём режет обзор', () => {
  // Наблюдатель на плато (level 2), дальше низина, затем холм level 2 на пути.
  const grid = flatGrid(14, 5, c => (c <= 2 || (c >= 8 && c <= 9)) ? 2 : 0);
  const ctx = losCtx(grid);
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 2, row: 2 }, { col: 12, row: 2 }), false, 'second rise above sight line blocks');
});

check('Взгляд снизу на плато: видна кромка + 2 гекса вглубь, дальше — нет', () => {
  const grid = flatGrid(14, 5, c => c >= 6 ? 2 : 0);
  const ctx = losCtx(grid);
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 3, row: 2 }, { col: 8, row: 2 }), true, 'plateau edge + 2 deep visible from below');
  assert.strictEqual(ctx.tacticalHasLineOfSight({ col: 3, row: 2 }, { col: 11, row: 2 }), false, 'deep plateau hidden from below');
});

// ---------- Morale ----------
function moraleCtx() {
  const ctx = { currentSquad: null, morale: 0, console };
  vm.createContext(ctx);
  vm.runInContext([
    extract('tacticalStartingMoraleIsFull'),
    extract('tacticalNormalizeMoraleScale')
  ].join('\n'), ctx);
  return ctx;
}

check('П.6: свежий миномётный расчёт с духом 5 при шкале 100 → 100', () => {
  const ctx = moraleCtx();
  const squad = { name: 'Миномётный расчёт', fighters: [{ hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }],
    tacticalMoraleMax: 100, currentMorale: 5 };
  ctx.tacticalNormalizeMoraleScale(squad);
  assert.strictEqual(squad.currentMorale, 100, 'fresh crew normalized to full morale, got ' + squad.currentMorale);
  assert.strictEqual(squad.tacticalMoraleScaleVersion, 1);
});

check('П.6: отряд с потерями духа не воскрешается нормализацией', () => {
  const ctx = moraleCtx();
  const squad = { name: 'Расчёт с потерями', fighters: [{ hp: 0 }, { hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }],
    tacticalMoraleMax: 100, currentMorale: 40 };
  ctx.tacticalNormalizeMoraleScale(squad);
  assert.strictEqual(squad.currentMorale, 40, 'bloodied squad keeps its morale, got ' + squad.currentMorale);
});

check('П.6: legacy-шкала (baseMorale 5, дух 5, все живы) → 100', () => {
  const ctx = moraleCtx();
  const squad = { name: 'Старый шаблон', fighters: [{ hp: 2 }, { hp: 2 }], baseMorale: 5, currentMorale: 5 };
  ctx.tacticalNormalizeMoraleScale(squad);
  assert.strictEqual(squad.currentMorale, 100, 'legacy full squad → 100, got ' + squad.currentMorale);
});

console.log(failures ? `\n${failures} FAILURES` : '\nPASS regression_v13318_los_morale');
process.exit(failures ? 1 : 0);
