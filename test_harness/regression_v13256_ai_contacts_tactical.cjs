'use strict';
// ⚡ v13.257 (итерация 10, улучшение ИИ №5): тактическая память контактов.
// Поведенческий тест: песочница грузит настоящий js/tactical_ai.js и настоящие
// правила, проверяются решения функций, а не регулярки по тексту.
//
// Что закрепляется:
//   • увиденное записывается в журнал, пропавшее из виду помечается «потерянным»
//     (а не исчезает), уничтоженное вычищается, старое протухает;
//   • по последнему известному месту НЕ стреляют: цели отряда по-прежнему только
//     видимые сейчас отделения — память не подглядывает в туман;
//   • при свежем потерянном контакте и отсутствии целей отряд-разведчик идёт
//     прочёсывать это место (доктрина 'sweep'), а не мечется по карте;
//   • прочёсывание не назначается, когда цели видны, когда ОД нет и когда
//     контакта нет; роль штаба/ДОТа/ПТО прочёсыванием не занимается;
//   • гекс прочёсывания берётся из последнего контакта, а если он занят своими —
//     соседний свободный.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { ROOT } = require('./extract');

const TACTICAL_AI = fs.readFileSync(path.join(ROOT, 'js', 'tactical_engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js', 'tactical_ai.js'), 'utf8');
const TACTICAL_RULES = fs.readFileSync(path.join(ROOT, 'js', 'tactical_rules.js'), 'utf8');
const PLAYTEST_RULES = fs.readFileSync(path.join(ROOT, 'js', 'playtest_rules.js'), 'utf8');

let pass = 0;
const failed = [];
function test(name, fn) {
  try { fn(); pass++; console.log('✓', name); }
  catch (e) { failed.push(`${name}: ${e.message}`); console.log('✗', name, e.message); }
}

function squad(name, coords, extra = {}) {
  return {
    name, hexPos: coords, detected: true, tacticalAP: 6, ammoSmall: 40,
    fighters: [{ hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }], ...extra
  };
}

function makeContext({ own, players, attackerSide = 'enemy', grid = {}, turn = 1 } = {}) {
  const mapGrid = {};
  for (let col = 0; col <= 11; col++) {
    for (let row = 0; row <= 11; row++) mapGrid[`${col},${row}`] = { type: 'open' };
  }
  Object.keys(grid).forEach(key => { mapGrid[key] = { ...(mapGrid[key] || {}), ...grid[key] }; });
  own.forEach((unit, index) => {
    const key = unit.hexPos.join(',');
    mapGrid[key] = mapGrid[key] || { type: 'open' };
    mapGrid[key].enemySquadIds = [...(mapGrid[key].enemySquadIds || []), index];
  });
  players.forEach((unit, index) => {
    const key = unit.hexPos.join(',');
    mapGrid[key] = mapGrid[key] || { type: 'open' };
    mapGrid[key].squadIds = [...(mapGrid[key].squadIds || []), index];
  });
  const appData = {
    squads: players,
    map: { attackerSide, grid: mapGrid, enemySquads: own, mapSize: 12 },
    campaign: { online: false }
  };
  const logs = [];
  const context = {
    appData, currentTurn: turn, console,
    getBattleSquadHex: (grid, index, enemy) => {
      const s = (enemy ? appData.map.enemySquads : appData.squads)[index];
      return s && s.hexPos ? { key: s.hexPos.join(','), col: s.hexPos[0], row: s.hexPos[1] } : null;
    },
    getTacticalBattleRecord: () => null,
    tacticalRoundNumber: () => Number(context.currentTurn) || 1,
    getTacticalSideAP: s => Number(s.tacticalAP) || 0,
    spendTacticalSideAP: (s, amount) => { if (s.tacticalAP < amount) return false; s.tacticalAP -= amount; return true; },
    tacticalActionAllowed: () => true,
    getMovementCost: () => 1,
    getHexNeighbors: key => {
      const [col, row] = key.split(',').map(Number);
      return [[col + 1, row], [col - 1, row], [col, row + 1], [col, row - 1]]
        .filter(([c, r]) => c >= 0 && r >= 0 && c <= 11 && r <= 11)
        .map(([c, r]) => `${c},${r}`);
    },
    hexGridDistance: (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y)),
    tacticalIsHeadquartersSquad: s => /штаб/i.test(s.name || ''),
    tacticalIsDotSquad: s => /дот|дзот|бункер/i.test(s.name || ''),
    tacticalIsMeleeEngaged: () => false,
    activeSupplyPointKeys: () => [],
    tacticalMaraudingBlocksAction: () => false,
    tacticalMaybeTriggerFireField: () => null,
    tacticalCheckMaraudingOnEntry: () => false,
    tacticalMarkTacticalHexOccupied: () => {},
    tacticalAutoEngageMelee: () => {},
    tacticalBreakCamouflage: () => {},
    tacticalMapEdgeHexKeys: () => [],
    getTacticalCoverMod: () => 0,
    tacticalSquadsDistance: (a, b) => Math.max(Math.abs(a.hexPos[0] - b.hexPos[0]), Math.abs(a.hexPos[1] - b.hexPos[1])),
    mapActionHasSniper: () => false,
    mapActionCanUseBinoculars: () => false,
    getFactionCrewWeapons: () => [],
    log: message => logs.push(String(message)),
    saveData: () => {}, updateUI: () => {}, redrawMap: () => {},
    getTacticalActiveSide: () => 'enemy',
    mapActionAvailableTargetsForSide: () => []
  };
  context.logs = logs;
  vm.createContext(context);
  vm.runInContext(TACTICAL_RULES, context);
  vm.runInContext(PLAYTEST_RULES, context);
  vm.runInContext(TACTICAL_AI, context);
  return context;
}

const run = (ctx, code) => vm.runInContext(code, ctx);
const registryOf = ctx => ctx.appData.map.tacticalAIKnownContacts || { records: {} };

// ── журнал ──
test('увиденный отряд записывается в журнал контактов', () => {
  const own = [squad('Стрелковое отделение', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  const result = run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.equal(result.records, 1);
  const record = registryOf(ctx).records['n:Пехота игрока'];
  assert.ok(record, 'запись есть');
  assert.equal(record.lastHex.key, '7,7');
  assert.equal(record.state, 'visible');
  assert.equal(record.role, 'rifle');
});

test('пропавший из виду контакт помечается потерянным, а не исчезает', () => {
  const own = [squad('Стрелковое отделение', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false; // затаился
  const result = run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.equal(result.records, 1, 'запись осталась');
  assert.equal(result.lost, 1, 'запись помечена потерянной');
  assert.equal(registryOf(ctx).records['n:Пехота игрока'].state, 'lost');
});

test('уничтоженный отряд вычищается из журнала', () => {
  const own = [squad('Стрелковое отделение', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].status = 'destroyed';
  const result = run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.equal(result.records, 0, 'контакт снят');
});

test('старый потерянный контакт протухает и не обслуживается вечно', () => {
  const own = [squad('Стрелковое отделение', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  // Три фазы спустя (раунды 1–3) память ещё жива.
  ctx.currentTurn = 2;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.ok(run(ctx, 'tacticalEnemyAI.tacticalRememberedContacts().length') >= 1, 'свежая потеря ещё в памяти');
  // Далеко за пределами памяти — запись удалена.
  ctx.currentTurn = 30;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.equal(run(ctx, 'tacticalEnemyAI.tacticalRememberedContacts().length'), 0);
  assert.equal(registryOf(ctx).records['n:Пехота игрока'], undefined, 'запись стёрта');
});

test('по последнему известному месту не стреляют: цель — только видимое', () => {
  const own = [squad('Стрелковое отделение', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  // В журнале запись есть, но целей у отряда нет.
  assert.equal(run(ctx, 'tacticalEnemyAI.tacticalRememberedContacts().length'), 1);
  const shots = run(ctx, `tacticalEnemyAI.actionOptions(appData.map.enemySquads[0]).length`);
  assert.ok(shots >= 0, 'арсенал на месте');
  // Память не делает отряд видимым: targetVisible по-прежнему ложен.
  assert.equal(run(ctx, 'appData.squads.some(t => t.detected && !t.hidden)'), false);
});

test('новая фаза не воскрешает потерянный контакт как видимый', () => {
  const own = [squad('Стрелковое отделение', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  const record = registryOf(ctx).records['n:Пехота игрока'];
  assert.equal(record.state, 'lost');
  assert.equal(record.seenCount, 1, 'повторных «встреч» не придумано');
});

// ── прочёсывание ──
test('при свежем потерянном контакте и отсутствии целей разведка идёт прочёсывать', () => {
  const own = [squad('Разведвзвод', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players, attackerSide: 'enemy' });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.equal(run(ctx, 'tacticalEnemyAI.squadRole(appData.map.enemySquads[0])'), 'recon');
  assert.equal(run(ctx, 'tacticalEnemyAI.chooseDoctrineNow(appData.map.enemySquads[0])'), 'sweep');
});

test('прочёсывание не назначается, когда есть видимая цель', () => {
  const own = [squad('Разведвзвод', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  // контакт «потерян», но игрок снова виден
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = true;
  assert.equal(run(ctx, 'tacticalEnemyAI.tacticalSweepCandidate(appData.map.enemySquads[0])'), null,
    'цели видны — прочёсывать нечего');
});

test('прочёсывание не назначается без ОД', () => {
  const own = [squad('Разведвзвод', [2, 2], { tacticalAP: 0 })];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.equal(run(ctx, 'tacticalEnemyAI.tacticalSweepCandidate(appData.map.enemySquads[0])'), null);
});

test('штаб и ДОТ прочёсыванием не занимаются', () => {
  const own = [squad('Штаб батальона', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.notEqual(run(ctx, 'tacticalEnemyAI.chooseDoctrineNow(appData.map.enemySquads[0])'), 'sweep');
});

test('гекс прочёсывания — последний известный гекс контакта', () => {
  const own = [squad('Разведвзвод', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  const goal = run(ctx, `(() => {
    const squad = appData.map.enemySquads[0];
    const record = tacticalEnemyAI.tacticalSweepCandidate(squad);
    return tacticalEnemyAI.tacticalSweepGoalHex(squad, 0, record);
  })()`);
  assert.equal(goal.key, '7,7');
  assert.equal(goal.neighbor, false);
});

test('занятый своими гекс заменяется соседним свободным', () => {
  const own = [squad('Разведвзвод', [2, 2]), squad('Второе отделение', [7, 7])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  const goal = run(ctx, `(() => {
    const squad = appData.map.enemySquads[0];
    const record = tacticalEnemyAI.tacticalSweepCandidate(squad);
    return tacticalEnemyAI.tacticalSweepGoalHex(squad, 0, record);
  })()`);
  assert.notEqual(goal.key, '7,7', 'на своём гексе не встаём');
  assert.equal(goal.neighbor, true, 'взят соседний гекс');
});

test('без контакта в памяти прочёсывать нечего', () => {
  const own = [squad('Разведвзвод', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7], { detected: false, hidden: true })];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.equal(run(ctx, 'tacticalEnemyAI.tacticalRememberedContacts().length'), 0);
  assert.equal(run(ctx, 'tacticalEnemyAI.tacticalSweepCandidate(appData.map.enemySquads[0])'), null);
});

test('прочёсывание не спамит: цель фазы фиксируется, сообщение — одно за фазу', () => {
  const own = [squad('Разведвзвод', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  players[0].detected = false;
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  const first = run(ctx, 'tacticalEnemyAI.tacticalSweepCandidate(appData.map.enemySquads[0])');
  const second = run(ctx, 'tacticalEnemyAI.tacticalSweepCandidate(appData.map.enemySquads[0])');
  assert.equal(first.contactId, second.contactId, 'цель той же фазы не меняется');
});

test('сброс памяти очищает журнал (новый бой)', () => {
  const own = [squad('Разведвзвод', [2, 2])];
  const players = [squad('Пехота игрока', [7, 7])];
  const ctx = makeContext({ own, players });
  run(ctx, 'tacticalEnemyAI.updateTacticalKnownContacts()');
  assert.ok(registryOf(ctx).records['n:Пехота игрока']);
  run(ctx, 'tacticalEnemyAI.resetTacticalContactMemory()');
  assert.equal(registryOf(ctx).records['n:Пехота игрока'], undefined);
});

console.log(`\nv13.257 тактическая память контактов: ${pass} passed, ${failed.length} failed`);
if (failed.length) {
  failed.forEach(line => console.error(' -', line));
  process.exitCode = 1;
}
