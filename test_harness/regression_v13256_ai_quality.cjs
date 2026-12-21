'use strict';
// ⚡ v13.257 (доработка оценки ИИ): три поведенческие правки тактического ИИ.
//   • п.1 — соотношение сил считается по БОЕВОЙ СИЛЕ (танк/ПТО/дух/БК), а не
//     по числу живых бойцов;
//   • п.4 — доктрина отряда выбирается ОДИН раз на фазу: одно и то же решение
//     не пересчитывается после расхода ОД и БК;
//   • п.3 — фаза ожидания боепитания не считается бездействием, из-за которого
//     отряд уходит с карты боя.
// Тест поведенческий: песочница грузит настоящий js/tactical_ai.js и настоящие
// тактические правила, проверяются решения функций, а не регулярки по тексту.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sliceFunction, sliceConst, HTML, ROOT } = require('./extract');

let n = 0;
const failed = [];
function test(name, fn) {
  try { fn(); n++; console.log('✓', name); }
  catch (e) { failed.push(name + ': ' + e.message); console.log('✗', name, e.message); }
}

const TACTICAL_AI = fs.readFileSync(path.join(ROOT, 'js', 'tactical_engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js', 'tactical_ai.js'), 'utf8');
const TACTICAL_RULES = fs.readFileSync(path.join(ROOT, 'js', 'tactical_rules.js'), 'utf8');
const PLAYTEST_RULES = fs.readFileSync(path.join(ROOT, 'js', 'playtest_rules.js'), 'utf8');

function squad(name, coords, extra = {}) {
  return {
    name, hexPos: coords, detected: true, tacticalAP: 6, ammoSmall: 40,
    fighters: [{ hp: 3 }, { hp: 3 }, { hp: 3 }, { hp: 3 }], ...extra
  };
}

// Песочница: карта 12×12, обе стороны на расстоянии 3 гекса — цель «в радиусе 6».
function makeContext({ own, players, extra = {}, attackerSide = 'player' }) {
  const grid = {};
  for (let col = 0; col <= 11; col++) {
    for (let row = 0; row <= 11; row++) grid[`${col},${row}`] = { type: 'open' };
  }
  own.hexPos.forEach((_, i) => {});
  const appData = {
    squads: players,
    map: { attackerSide, grid, enemySquads: [own], mapSize: 12 },
    campaign: { online: false },
    ...extra
  };
  const context = {
    appData, currentTurn: 1, console,
    getBattleSquadHex: (_grid, index, enemy) => {
      const s = (enemy ? appData.map.enemySquads : appData.squads)[index];
      return s && { key: s.hexPos.join(','), col: s.hexPos[0], row: s.hexPos[1] };
    },
    getTacticalBattleRecord: () => null,
    getTacticalSideAP: s => Number(s.tacticalAP) || 0,
    spendTacticalSideAP: (s, amount) => { if (s.tacticalAP < amount) return false; s.tacticalAP -= amount; return true; },
    tacticalActionAllowed: () => true,
    getMovementCost: () => 1,
    getHexNeighbors: () => [],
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
    tacticalMapEdgeHexKeys: map => Object.keys(map.grid).filter(key => {
      const [c, r] = key.split(',').map(Number);
      return c === 0 || r === 0 || c >= map.mapSize - 1 || r >= map.mapSize - 1;
    }),
    getTacticalCoverMod: () => 0,
    tacticalSquadsDistance: (a, b) => Math.max(Math.abs(a.hexPos[0] - b.hexPos[0]), Math.abs(a.hexPos[1] - b.hexPos[1])),
    mapActionHasSniper: () => false,
    mapActionCanUseBinoculars: () => false,
    getFactionCrewWeapons: () => [],
    log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {},
    getTacticalActiveSide: () => 'enemy',
    mapActionAvailableTargetsForSide: () => [],
    ...extra
  };
  vm.createContext(context);
  vm.runInContext(TACTICAL_RULES, context);
  vm.runInContext(PLAYTEST_RULES, context);
  vm.runInContext(TACTICAL_AI, context);
  return context;
}

// ── п.1: боевая сила, а не число бойцов ──
test('боевая сила: техника и орудия весят больше стрелкового отделения', () => {
  const infantry = squad('Стрелковое отделение', [5, 5]);
  const tank = squad('Танк', [5, 5], { armor: { front: 10 }, isVehicle: true });
  const gun = squad('Расчёт ПТО', [5, 5], { crewInstances: [{ weaponName: 'ПТО', active: true, fighterIndices: [0, 1] }] });
  const ctx = makeContext({ own: infantry, players: [squad('Пехота игрока', [8, 5])],
    extra: { getFactionCrewWeapons: () => [{ name: 'ПТО', type: 'at_gun' }] } });
  const powerOf = name => {
    const s = { Стрелковое: infantry, Танк: tank, ПТО: gun }[name];
    ctx.__squad = s;
    return vm.runInContext('tacticalEnemyAI.unitCombatPower(__squad)', ctx);
  };
  const pInf = powerOf('Стрелковое'), pTank = powerOf('Танк'), pGun = powerOf('ПТО');
  assert.ok(pTank > pInf * 2, `танк (${pTank}) сильнее отделения (${pInf}) более чем вдвое`);
  assert.ok(pGun > pInf, `оружейный расчёт (${pGun}) сильнее обычного отделения (${pInf})`);
});

test('баланс: 2 отделения + танк не уступают 3 отделениям игрока', () => {
  const own = squad('1-й взвод', [4, 5]);
  const tank = squad('Танк', [4, 4], { armor: { front: 10 }, isVehicle: true });
  const players = [squad('Пехота 1', [7, 5]), squad('Пехота 2', [7, 6]), squad('Пехота 3', [6, 4])];
  const ctx = makeContext({ own, players });
  ctx.appData.map.enemySquads.push(tank);
  const balance = vm.runInContext('tacticalEnemyAI.localBalance(appData.map.enemySquads[0])', ctx);
  assert.ok(balance.ours > balance.theirs,
    `свои (${balance.ours}) сильнее игрока (${balance.theirs}) — танк учтён`);
  assert.equal(balance.oursUnits, 2);
  assert.equal(balance.theirsUnits, 3);
  // Доктрина обороняющегося не «delay»: даже без превосходства по числу бойцов
  // танк в строю не даёт считать бой безнадёжным.
  ctx.__own = own;
  assert.notEqual(vm.runInContext('tacticalEnemyAI.chooseDoctrineNow(__own)', ctx), 'delay');
});

test('баланс: без техники 1 отделение против 3 уходит в осторожный режим', () => {
  const own = squad('1-й взвод', [4, 5]);
  const players = [squad('Пехота 1', [7, 5]), squad('Пехота 2', [7, 6]), squad('Пехота 3', [6, 4])];
  const ctx = makeContext({ own, players });
  ctx.__own = own;
  assert.equal(vm.runInContext('tacticalEnemyAI.chooseDoctrineNow(__own)', ctx), 'delay');
});

test('баланс: подавленный и без патронов отряд весит меньше', () => {
  const fresh = squad('Отделение', [5, 5]);
  const spent = squad('Отделение', [5, 5], { ammoSmall: 0, currentMorale: 30, tacticalMoraleMax: 100 });
  const ctx = makeContext({ own: fresh, players: [squad('Пехота', [8, 5])] });
  ctx.__a = fresh; ctx.__b = spent;
  const a = vm.runInContext('tacticalEnemyAI.unitCombatPower(__a)', ctx);
  const b = vm.runInContext('tacticalEnemyAI.unitCombatPower(__b)', ctx);
  assert.ok(b < a * 0.7, `истощённый отряд (${b}) заметно слабее свежего (${a})`);
});

test('баланс: необнаруженный противник в оценку не попадает', () => {
  const own = squad('1-й взвод', [4, 5]);
  const hidden = squad('Засада', [5, 5], { detected: false });
  const ctx = makeContext({ own, players: [hidden] });
  const balance = vm.runInContext('tacticalEnemyAI.localBalance(appData.map.enemySquads[0])', ctx);
  assert.equal(balance.theirs, 0);
  assert.equal(balance.theirsUnits, 0);
});

// ── п.4: одна доктрина на фазу ──
test('доктрина фазы не меняется после расхода БК и ОД', () => {
  // Обороняющийся стрелок в 2 гексах от противника: полным составом — контратака,
  // разбитым и обескровленным — отход. Раньше второе решение пересчитывалось
  // уже посреди хода отряда и могло противоречить плану фазы.
  const own = squad('Стрелковое отделение', [4, 5]);
  const ally = squad('2-й взвод', [4, 6]);
  const players = [squad('Пехота 1', [6, 5]), squad('Пехота 2', [6, 6])];
  const ctx = makeContext({ own, players });
  ctx.appData.map.enemySquads.push(ally);
  ctx.__own = own;
  const before = vm.runInContext('tacticalEnemyAI.chooseDoctrineNow(__own)', ctx);
  assert.equal(before, 'counterattack', 'полный состав контратакует');

  vm.runInContext('tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)', ctx);
  assert.equal(vm.runInContext('tacticalEnemyAI.chooseDoctrine(__own)', ctx), before,
    'решение фазы взято из плана');

  // Отряд отработал фазу: бойцы выбиты, патроны кончились, ОД нет.
  own.ammoSmall = 0;
  own.tacticalAP = 0;
  own.fighters = [{ hp: 1 }, { hp: 0 }, { hp: 0 }, { hp: 0 }];
  ally.ammoSmall = 0;
  ally.fighters = [{ hp: 1 }, { hp: 0 }, { hp: 0 }, { hp: 0 }];
  assert.equal(vm.runInContext('tacticalEnemyAI.chooseDoctrine(__own)', ctx), before,
    'решение фазы переиспользуется, а не пересчитывается');
  const fresh = vm.runInContext('tacticalEnemyAI.chooseDoctrineNow(__own)', ctx);
  assert.notEqual(fresh, before, `без кэша решение меняется («${before}» → «${fresh}»)`);
});

test('кэш доктрины сбрасывается на следующем плане фазы', () => {
  const own = squad('1-й взвод', [4, 5]);
  const players = [squad('Пехота 1', [5, 5])];
  const ctx = makeContext({ own, players });
  ctx.__own = own;
  const first = vm.runInContext('tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)', ctx);
  const firstDoctrine = first.doctrines.get(0);
  assert.ok(firstDoctrine, 'первый план посчитал доктрину');
  assert.equal(vm.runInContext('tacticalEnemyAI.chooseDoctrine(__own)', ctx), firstDoctrine);
  // Противник ушёл совсем: следующий план обязан пересчитать решение.
  ctx.appData.squads[0].detected = false;
  ctx.appData.squads[0].hexPos = [11, 11];
  const next = vm.runInContext('tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)', ctx);
  assert.ok(next.doctrines.get(0), 'новый план содержит новую доктрину');
  assert.notEqual(next.doctrines.get(0), 'fallback', 'цели нет — не отход');
});

test('новый план пересчитывает доктрину, а не наследует старую', () => {
  // Защита от «самоунаследования»: при расчёте плана chooseDoctrine не должен
  // подсмотреть доктрину из предыдущего плана и объявить её свежей.
  const own = squad('Стрелковое отделение', [4, 5]);
  const players = [squad('Пехота', [6, 5])];
  const ctx = makeContext({ own, players });
  ctx.__own = own;
  const first = vm.runInContext('tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)', ctx);
  assert.equal(first.doctrines.get(0), 'counterattack');
  // Противник ушёл из радиуса: решение обязано измениться в НОВОМ плане.
  ctx.appData.squads[0].hexPos = [11, 11];
  const second = vm.runInContext('tacticalEnemyAI.buildPhasePlan(appData.map.enemySquads)', ctx);
  assert.notEqual(second.doctrines.get(0), first.doctrines.get(0),
    'план пересчитан, а не унаследован');
});

test('два вызова подряд в одной фазе дают одно решение (без кэша — тоже)', () => {
  const own = squad('1-й взвод', [4, 5]);
  const ctx = makeContext({ own, players: [squad('Пехота', [5, 5])] });
  ctx.__own = own;
  // localDoctrineForHarass раньше вызывал chooseDoctrine дважды за вызов.
  assert.equal(vm.runInContext('tacticalEnemyAI.chooseDoctrine(__own)', ctx),
    vm.runInContext('tacticalEnemyAI.chooseDoctrine(__own)', ctx));
});

// ── п.3: бездействие по нужде — не бездействие ──
test('ожидание бойца у пункта боепитания не считается бездействием', () => {
  const ctx = { console, log: () => {} };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalAIIdleExcused'), ctx);
  ctx.__runner = { name: 'Отделение', ammoSmall: 0, fighters: [{ hp: 3, isAway: true, ammoRun: true }] };
  assert.equal(vm.runInContext('tacticalAIIdleExcused(__runner)', ctx), true);
});

test('пустой БК при живом резерве — ждём, а не отходим', () => {
  const ctx = { console, log: () => {}, tacticalAmmoSourceUnit: () => ({ ammoReserve: { small: 40, ordnance: 0 } }) };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalAIIdleExcused'), ctx);
  ctx.__empty = { name: 'Отделение', ammoSmall: 0, fighters: [{ hp: 3 }] };
  ctx.__full = { name: 'Отделение', ammoSmall: 40, fighters: [{ hp: 3 }] };
  assert.equal(vm.runInContext('tacticalAIIdleExcused(__empty)', ctx), true, 'есть откуда взять БК');
  assert.equal(vm.runInContext('tacticalAIIdleExcused(__full)', ctx), false, 'БК есть — бездействие реальное');
});

test('пустой БК без источника снабжения — бездействие (отряд отходит)', () => {
  const ctx = { console, log: () => {}, tacticalAmmoSourceUnit: () => null };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalAIIdleExcused'), ctx);
  ctx.__empty = { name: 'Отделение', ammoSmall: 0, ammoOrdnance: 0, fighters: [{ hp: 3 }] };
  assert.equal(vm.runInContext('tacticalAIIdleExcused(__empty)', ctx), false);
});

test('патовый счётчик пропускает отряд, ждущий БК', () => {
  const ctx = {
    console, log: () => {}, appData: { map: { enemySquads: [] } },
    tacticalAmmoSourceUnit: (squad) => (squad.waiting ? { ammoReserve: { small: 30 } } : null),
    getTacticalBattleRecord: () => null,
    tacticalEnemyIsNeutralized: () => false,
    tacticalIsMeleeEngaged: () => false,
    tacticalIsDotSquad: () => false,
    tacticalMoraleIsSuppressed: () => false,
    processTacticalRouts: () => {}
  };
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalAIIdleExcused'), ctx);
  ctx.appData.map.enemySquads = [
    { name: 'Ждёт БК', ammoSmall: 0, waiting: true, fighters: [{ hp: 3 }] },
    { name: 'Просто стоит', ammoSmall: 40, fighters: [{ hp: 3 }] },
    { name: 'ДОТ', fighters: [{ hp: 3 }] }
  ];
  vm.runInContext(sliceFunction(HTML, 'tacticalEnemyStalemateUpdate'), ctx);
  vm.runInContext('globalThis.TACTICAL_STALEMATE_PHASES = 1;', ctx);
  // Один раунд бездействия при пороге 1: уходит только тот, кому ждать нечего.
  vm.runInContext('tacticalEnemyStalemateUpdate({attacks:0,moves:0})', ctx);
  const list = ctx.appData.map.enemySquads;
  assert.equal(list[0].isRouting, undefined, 'ожидающий БК остался');
  assert.equal(list[1].isRouting, true, 'бездействующий отходит');
});

// ─────────────────────────────────────────────────────────────────────────────
// п.2 (итерация 8): своя артиллерия считает своих. Прежний комментарий обещал
// «свои отделения не задеты», но tacticalArtilleryHexOccupants возвращает обе
// стороны, а налёт бьёт по всем damageable — то есть по своим тоже.
// ─────────────────────────────────────────────────────────────────────────────
function artillerySandbox(occupantsByHex, { turn = 3 } = {}) {
  const logs = [];
  const squad = { name: 'Взвод', fighters: [{ hp: 1 }], opUnitName: 'Взвод' };
  const battle = { pendingArtillery: [] };
  const ctx = {
    console,
    appData: { currentTurn: turn, campaign: { active: true, enemyOpUnits: [] }, squads: [], map: { grid: {} } },
    TACTICAL_ARTY_ARRIVE_DELAY: 1,
    TACTICAL_ARTY_AP_COST: 1,
    TACTICAL_ARTY_HEXES_PER_ROUND: 3,
    TACTICAL_ARTY_ROUNDS: 3,
    tacticalArtilleryRecord: () => battle,
    tacticalAIArtillerySpotterStatus: () => ({ ok: true }),
    tacticalArtilleryStatus: () => ({ ok: true, hex: { col: 1, row: 1, key: '1,1' },
      battery: { unitId: 'b1', shells: 4, unit: { name: 'Батарея' }, isSau: false } }),
    getBattleSquadHex: () => ({ key: '1,1', col: 1, row: 1 }),
    tacticalArtilleryHexOccupants: key => (occupantsByHex[key] || []),
    tacticalIsHeadquartersSquad: s => /штаб/i.test(s.name || ''),
    tacticalActionAllowed: () => true,
    spendTacticalSideAP: () => true,
    operationalAmmoShotsAvailable: () => 4,
    consumeOperationalAmmo: () => 4,
    tacticalSquadIndexOnMap: () => 0,
    log: message => logs.push(String(message))
  };
  ctx.squad = squad;
  ctx.battle = battle;
  ctx.logs = logs;
  vm.createContext(ctx);
  vm.runInContext(sliceFunction(HTML, 'tacticalAICallArtillery'), ctx);
  return ctx;
}
const target = (name, extra = {}) => ({ name, fighters: [{ hp: 2 }, { hp: 2 }, { hp: 2 }], ...extra });
const friendly = (name, extra = {}) => ({ name, fighters: [{ hp: 2 }, { hp: 2 }], ...extra });
const callArty = ctx => vm.runInContext('tacticalAICallArtillery(squad, 0, { side: "enemy", ai: true })', ctx);

test('цель без своих под снарядом — налёт вызывается', () => {
  const ctx = artillerySandbox({ '1,1': [
    { squad: target('Пехота №1'), side: 'player', index: 0 },
    { squad: target('Пехота №2'), side: 'player', index: 1 },
    { squad: target('Пехота №3'), side: 'player', index: 2 }
  ] });
  assert.equal(callArty(ctx), true);
  assert.equal(ctx.battle.pendingArtillery.length, 1);
});

test('свои на гексе цели не слабее целей — налёт отменяется и объясняется', () => {
  const ctx = artillerySandbox({ '1,1': [
    { squad: target('Пехота'), side: 'player', index: 0 },
    { squad: friendly('Своё отделение'), side: 'enemy', index: 0 }
  ] });
  assert.equal(callArty(ctx), false, 'накрыли бы своих');
  assert.equal(ctx.battle.pendingArtillery.length, 0);
  assert.ok(ctx.logs.some(line => /накрыл бы и их/.test(line)), 'причина в журнале');
});

test('свой штаб под целью дороже цели — налёт отменяется', () => {
  const ctx = artillerySandbox({ '1,1': [
    { squad: target('Пехота'), side: 'player', index: 0 },
    { squad: friendly('Штаб батальона'), side: 'enemy', index: 0 }
  ] });
  assert.equal(callArty(ctx), false);
});

test('своих заметно меньше целей — налёт оправдан', () => {
  const ctx = artillerySandbox({ '1,1': [
    { squad: target('Пехота №1'), side: 'player', index: 0 },
    { squad: target('Пехота №2'), side: 'player', index: 1 },
    { squad: target('Пехота №3'), side: 'player', index: 2 },
    { squad: friendly('Один боец'), side: 'enemy', index: 0 }
  ] });
  assert.equal(callArty(ctx), true, '3 отделения игрока против 1 своего — огонь оправдан');
});

test('гекс без целей не обстреливается даже при одном своём', () => {
  const ctx = artillerySandbox({ '1,1': [{ squad: friendly('Своё отделение'), side: 'enemy', index: 0 }] });
  assert.equal(callArty(ctx), false);
});

test('объяснение отмены пишется один раз за фазу', () => {
  const ctx = artillerySandbox({ '1,1': [
    { squad: target('Пехота'), side: 'player', index: 0 },
    { squad: friendly('Своё отделение'), side: 'enemy', index: 0 }
  ] });
  callArty(ctx);
  callArty(ctx);
  const lines = ctx.logs.filter(line => /накрыл бы и их/.test(line));
  assert.equal(lines.length, 1, 'журнал не спамится');
});

// ─────────────────────────────────────────────────────────────────────────────
// п.6 (итерация 9): оперативная доктрина едет в тактику. Оперативный уровень
// выбирает осторожное/решительное наступление, но тактика этого не читала:
// enemyAIDoctrine в js/tactical_ai.js не встречался вовсе.
// ─────────────────────────────────────────────────────────────────────────────
function modeContext(mode, { attackerSide = 'enemy', ownCoords = [2, 2], playerCoords = [9, 9], ownExtra = {}, hidePlayer = false } = {}) {
  const own = squad('Стрелковое отделение', ownCoords, { tacticalAP: 4, ...ownExtra });
  const players = [squad('Пехота игрока', playerCoords, hidePlayer ? { detected: false, hidden: true } : {})];
  return makeContext({
    own, players, attackerSide,
    extra: {
      getTacticalBattleRecord: () => ({ battleMode: mode, placement: { attackerSide } })
    }
  });
}
const doctrineOf = ctx => vm.runInContext('tacticalEnemyAI.chooseDoctrineNow(appData.map.enemySquads[0])', ctx);

test('режим боя читается из записи боя, неизвестный режим — normal', () => {
  assert.equal(vm.runInContext('tacticalEnemyAI.tacticalBattleMode()', modeContext('decisive')), 'decisive');
  assert.equal(vm.runInContext('tacticalEnemyAI.tacticalBattleMode()', modeContext('cautious')), 'cautious');
  assert.equal(vm.runInContext('tacticalEnemyAI.tacticalBattleMode()', modeContext('normal')), 'normal');
  assert.equal(vm.runInContext('tacticalEnemyAI.tacticalBattleMode()', modeContext('meeting')), 'normal',
    'встречный бой — не доктрина, режим обычный');
  assert.equal(vm.runInContext('tacticalEnemyAI.tacticalBattleMode()', modeContext('')), 'normal');
});

test('решительное наступление: разведка идёт в бой, а не «пробным заходом»', () => {
  const ctx = modeContext('decisive', { ownExtra: { name: 'Разведвзвод' }, hidePlayer: true });
  assert.equal(doctrineOf(ctx), 'assault');
});

test('обычный режим: та же разведка сначала идёт пробным заходом', () => {
  const ctx = modeContext('normal', { ownExtra: { name: 'Разведвзвод' }, hidePlayer: true });
  assert.equal(doctrineOf(ctx), 'probe', 'без доктрины разведка по-прежнему вскрывает цель пробным заходом');
});

test('осторожное наступление: стрелок под угрозой отходит, а не контратакует', () => {
  const ctx = modeContext('cautious', { ownCoords: [5, 5], playerCoords: [6, 5] });
  assert.equal(doctrineOf(ctx), 'fallback');
});

test('осторожное наступление не трогает штаб и ДОТ', () => {
  const hq = squad('Штаб батальона', [5, 5], { tacticalAP: 4 });
  const players = [squad('Пехота игрока', [6, 5])];
  const ctx = makeContext({ own: hq, players, attackerSide: 'enemy',
    extra: { getTacticalBattleRecord: () => ({ battleMode: 'cautious', placement: { attackerSide: 'enemy' } }) } });
  const doctrine = vm.runInContext('tacticalEnemyAI.chooseDoctrineNow(appData.map.enemySquads[0])', ctx);
  assert.notEqual(doctrine, 'fallback', 'штаб не отходит по доктрине');
});

test('режим не действует на обороняющуюся сторону', () => {
  // Сторона ИИ — обороняющаяся (атакует игрок): доктрина наступления не влияет.
  const ctx = modeContext('decisive', { attackerSide: 'player' });
  const doctrine = doctrineOf(ctx);
  assert.notEqual(doctrine, 'assault', 'обороне решительность не даёт «штурм»');
});

test('опасные локальные случаи главнее доктрины: разведка боем после раскрытия — отход', () => {
  const ctx = modeContext('decisive', { ownCoords: [5, 5], playerCoords: [6, 5], ownExtra: { tacticalAIProbeRevealed: true } });
  assert.equal(doctrineOf(ctx), 'fallback', 'раскрытый разведчик отходит даже при решительном наступлении');
});

// ── оперативная сторона: режим доктрины попадает в варианты входа боя ──
function battleEntryContext(strategy) {
  const OPERATIONAL_AI = fs.readFileSync(path.join(ROOT, 'js/operational_ai.js'), 'utf8');
  const ctx = {
    console,
    appData: { campaign: { enemyAIDoctrine: strategy, enemyOpUnits: [], opUnits: [] } },
    opDirectionBetween: (c1, r1, c2, r2) => (c2 < c1 ? 'W' : 'E'),
    placementFallbackDir: () => 'SW',
    operationalAIEnsureStrategy: () => strategy
  };
  vm.createContext(ctx);
  // Константы штабеля нужны самой стойке — без них она бросает ReferenceError,
  // и боевой режим молча остался бы обычным.
  // ⚡ v13.257 (итерация 15): жёсткие пределы стека заменены комфортным числом.
  ['OPERATIONAL_AI_CROWD_SOFT', 'OPERATIONAL_AI_CROWD_HEAVY'].forEach(name => {
    vm.runInContext(sliceConst(OPERATIONAL_AI, name), ctx);
  });
  vm.runInContext(sliceFunction(OPERATIONAL_AI, 'operationalAIDoctrineStance'), ctx);
  vm.runInContext(sliceFunction(OPERATIONAL_AI, 'operationalAIBattleEntry'), ctx);
  return ctx;
}

test('осторожная оперативная доктрина даёт осторожный бой', () => {
  const ctx = battleEntryContext({ version: 1, faction: 'BeVe', strategyId: 'beve_defense', mode: 'defense' });
  const out = vm.runInContext("operationalAIBattleEntry({col:5,row:4,prevCol:6,prevRow:4,movedThisTurn:true}).entry", ctx);
  assert.equal(out.battleMode, 'cautious');
  assert.equal(out.attackerSide, 'enemy');
});

test('решительная оперативная доктрина даёт решительный бой', () => {
  const ctx = battleEntryContext({ version: 1, faction: 'BeVe', strategyId: 'beve_attack', mode: 'main_breakthrough' });
  const out = vm.runInContext("operationalAIBattleEntry({col:5,row:4}).entry", ctx);
  assert.equal(out.battleMode, 'decisive');
  assert.equal(out.source, 'offline-ai', 'прочие поля входа не изменились');
});

test('доктрина без режима (balanced) оставляет обычный бой', () => {
  const ctx = battleEntryContext({ version: 1, faction: 'BeVe', strategyId: 'beve_hold', mode: 'balanced' });
  assert.equal(vm.runInContext("operationalAIBattleEntry({col:5,row:4}).entry.battleMode", ctx), 'normal');
});

// ── тактика п.6 (итерация 18): орудие стреляет, а не подавляет ──
//  Расчёт ПТО с боекомплектом выбирал заградительный огонь из винтовок
//  (оценка цели была выше) и молчал весь бой, хотя видел цель.
test('тактика п.6: готовое орудие выбирает выстрел, а не подавление', () => {
  const gun = squad('Расчёт ПТО', [4, 5], {
    ammoOrdnance: 20,
    crewInstances: [
      { uniqueKey: 'gun', weaponName: 'ПТО 45-мм', active: true, deployed: true, status: 'ok', fighterIndices: [0, 1] },
      { uniqueKey: 'rifles', weaponName: 'Винтовка', active: true, deployed: true, status: 'ok', fighterIndices: [2, 3] }
    ]
  });
  const target = squad('Пехота игрока', [7, 5]);
  const ctx = makeContext({
    own: gun, players: [target],
    extra: {
      getFactionCrewWeapons: () => [
        { name: 'ПТО 45-мм', type: 'at_gun', effectiveRange: 10 },
        { name: 'Винтовка', type: 'rifle', effectiveRange: 8 }
      ],
      mapActionAvailableTargetsForSide: () => [{ idx: 0, squad: target, evaluation: { ok: true, dist: 3, cover: {} } }],
      getWeaponShotCount: () => 0,
      getWeaponMaxShots: w => (w && w.type === 'mg' ? 2 : 1),
      targetVisible: () => true
    }
  });
  ctx.__gun = gun;
  const shot = vm.runInContext('tacticalEnemyAI.selectShot(__gun, 0)', ctx);
  assert.ok(shot, 'выстрел вообще есть');
  assert.equal(shot.id, 'ordnance', `ожидался выстрел из орудия, получено ${shot.id}`);
  assert.equal(shot.target, target);
});

test('тактика п.6: без снарядов расчёт стреляет из винтовок', () => {
  const gun = squad('Расчёт ПТО', [4, 5], {
    ammoOrdnance: 0,
    crewInstances: [
      { uniqueKey: 'gun', weaponName: 'ПТО 45-мм', active: true, deployed: true, status: 'ok', fighterIndices: [0, 1] },
      { uniqueKey: 'rifles', weaponName: 'Винтовка', active: true, deployed: true, status: 'ok', fighterIndices: [2, 3] }
    ]
  });
  const target = squad('Пехота игрока', [7, 5]);
  const ctx = makeContext({
    own: gun, players: [target],
    extra: {
      getFactionCrewWeapons: () => [
        { name: 'ПТО 45-мм', type: 'at_gun', effectiveRange: 10 },
        { name: 'Винтовка', type: 'rifle', effectiveRange: 8 }
      ],
      mapActionAvailableTargetsForSide: (idx, actionId) => actionId === 'ordnance'
        ? [] : [{ idx: 0, squad: target, evaluation: { ok: true, dist: 3, cover: {} } }],
      getWeaponShotCount: () => 0,
      getWeaponMaxShots: () => 1,
      targetVisible: () => true
    }
  });
  ctx.__gun = gun;
  const shot = vm.runInContext('tacticalEnemyAI.selectShot(__gun, 0)', ctx);
  assert.ok(shot, 'отряд не молчит');
  assert.notEqual(shot.id, 'ordnance', 'без боекомплекта стрелят из стрелкового');
});

if (failed.length) {
  console.error(`\n${failed.length} failed / ${n} passed`);
  failed.forEach(f => console.error(' - ' + f));
  process.exit(1);
}
console.log(`\nv13.257 качество ИИ: ${n} проверок PASS`);
