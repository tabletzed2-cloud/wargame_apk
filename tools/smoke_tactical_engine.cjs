// Smoke-тест фасада тактического движка (js/tactical_engine.js) и того, что
// js/tactical_ai.js загружается и использует фасад вместо прямого чтения index.html.
//
// Запуск: node tools/smoke_tactical_engine.cjs
// Не требует браузера: поднимает фасад и ИИ в изолированном контексте с заглушками
// движка (appData, currentTurn, getTacticalBattleRecord, getBattleSquadHex, …).

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

let failures = 0;
function ok(cond, msg) {
  if (cond) { console.log('  ✓ ' + msg); }
  else { console.error('  ✗ ' + msg); failures++; }
}
function section(t) { console.log('\n' + t); }

// --- Заглушки движка (состояние боя) ---
const stubSquads = [
  { name: 'P1', fighters: [{ hp: 1 }] },
  { name: 'P2', fighters: [{ hp: 1 }] }
];
const stubEnemy = [{ name: 'E1', fighters: [{ hp: 1 }] }];
const stubGrid = {
  '1,1': { squadIds: [0] },
  '2,2': { enemySquadIds: [0] }
};

function installEngineStubs() {
  global.appData = {
    squads: stubSquads,
    map: {
      grid: stubGrid,
      enemySquads: stubEnemy,
      mapSize: 24,
      attackerSide: 'player',
      battleMode: 'assault'
    }
  };
  global.currentTurn = 7;
  global.TACTICAL_PHASES_PER_ROUND = 2;
  global.TACTICAL_ROUNDS_PER_OPERATIONAL_TURN = 5;
  global.getTacticalBattleRecord = () => ({
    placement: { attackerSide: 'player', battleMode: 'assault' },
    activeSide: 'enemy'
  });
  global.getBattleSquadHex = (grid, idx, isEnemy) =>
    isEnemy ? { key: '2,2', col: 2, row: 2 } : { key: '1,1', col: 1, row: 1 };
  global.getTacticalActiveSide = (b) => (b && b.activeSide) || 'player';
  global.tacticalRoundNumber = () => 3;
}

function clearEngineStubs() {
  global.appData = undefined;
  global.currentTurn = undefined;
  global.TACTICAL_PHASES_PER_ROUND = undefined;
  global.TACTICAL_ROUNDS_PER_OPERATIONAL_TURN = undefined;
  global.getTacticalBattleRecord = undefined;
  global.getBattleSquadHex = undefined;
  global.getTacticalActiveSide = undefined;
  global.tacticalRoundNumber = undefined;
}

// --- Загрузка модулей в текущий глобальный контекст ---
installEngineStubs();

const root = path.resolve(__dirname, '..');
vm.runInThisContext(fs.readFileSync(path.join(root, 'js/tactical_engine.js'), 'utf8'),
  { filename: 'js/tactical_engine.js' });

section('Фасад: доступ к состоянию боя (есть движок)');
ok(typeof tacticalEnginePlayerSquads === 'function', 'tacticalEnginePlayerSquads доступна');
ok(tacticalEnginePlayerSquads() === stubSquads, 'player-отряды совпадают с appData.squads');
ok(tacticalEngineEnemySquads() === stubEnemy, 'enemy-отряды совпадают с appData.map.enemySquads');
ok(tacticalEngineMap() === global.appData.map, 'tacticalEngineMap() === appData.map');
ok(tacticalEngineGrid() === stubGrid, 'tacticalEngineGrid() === appData.map.grid');
ok(tacticalEngineMapSize() === 24, 'mapSize = 24');
ok(tacticalEngineCurrentTurn() === 7, 'currentTurn = 7');
ok(tacticalEngineRoundNumber() === 3, 'roundNumber = 3 (из движка)');
ok(tacticalEngineActiveSide({ activeSide: 'enemy' }) === 'enemy', 'activeSide проброшен');
ok(tacticalEnginePhasesPerRound() === 2, 'phasesPerRound = 2');
ok(tacticalEngineRoundsPerOperationalTurn() === 5, 'roundsPerOperationalTurn = 5');

section('Фасад: позиция отряда через getBattleSquadHex');
ok(tacticalEngineSquadHex(stubSquads[0], 'player') &&
   tacticalEngineSquadHex(stubSquads[0], 'player').key === '1,1', 'player-отряд → гекс 1,1');
ok(tacticalEngineSquadHex(stubEnemy[0], 'enemy') &&
   tacticalEngineSquadHex(stubEnemy[0], 'enemy').key === '2,2', 'enemy-отряд → гекс 2,2');
ok(tacticalEngineSquadHex({ name: 'ghost' }, 'player') === null, 'неизвестный отряд → null');

section('Фасад: тест «атакующей стороны» (зеркало battleIsAttacker)');
// Приоритет в фасаде: battle.placement.attackerSide > map.attackerSide.
// 1) Через запись боя (основной путь в реальности)
ok(tacticalEngineIsAttacker() === false, 'player + assault → не атакующий (по зеркалу)');
global.getTacticalBattleRecord = () => ({ placement: { attackerSide: 'enemy', battleMode: 'assault' } });
ok(tacticalEngineIsAttacker() === true, 'battle.placement.attackerSide=enemy → атакующий');
// 2) Через map.attackerSide, когда запись боя не задаёт attackerSide
global.getTacticalBattleRecord = () => ({ placement: { battleMode: 'assault' } });
global.appData.map.attackerSide = 'enemy';
ok(tacticalEngineIsAttacker() === true, 'map.attackerSide=enemy → атакующий (fallback)');
global.appData.map.attackerSide = 'player';
ok(tacticalEngineIsAttacker() === false, 'map.attackerSide=player → не атакующий (fallback)');
// 3) Встречный бой (meeting) всегда атакующий
global.appData.map.battleMode = 'meeting';
ok(tacticalEngineIsAttacker() === true, 'battleMode=meeting → атакующий (встречный бой)');
global.appData.map.battleMode = 'assault';
global.getTacticalBattleRecord = () => ({ placement: { attackerSide: 'player', battleMode: 'assault' }, activeSide: 'enemy' });

section('Фасад: фолбэк без движка (typeof-защита)');
clearEngineStubs();
ok(tacticalEnginePlayerSquads() === undefined || Array.isArray(tacticalEnginePlayerSquads()),
   'player-отряды не падают без движка');
ok(Array.isArray(tacticalEnginePlayerSquads()) && tacticalEnginePlayerSquads().length === 0,
   'player-отряды → [] без движка');
ok(tacticalEngineEnemySquads().length === 0, 'enemy-отряды → [] без движка');
ok(tacticalEngineMap() === null, 'map → null без движка');
ok(tacticalEngineGrid() === null, 'grid → null без движка');
ok(tacticalEngineCurrentTurn() === 0, 'currentTurn → 0 без движка');
ok(tacticalEngineRoundNumber() === 1, 'roundNumber → 1 без движка');
ok(tacticalEngineSquadHex({ name: 'x' }, 'player') === null, 'squadHex → null без движка');
ok(tacticalEngineActiveSide() === 'player', 'activeSide → player без движка');
ok(tacticalEnginePhasesPerRound() === 2, 'phasesPerRound → 2 (дефолт) без движка');
ok(tacticalEngineRoundsPerOperationalTurn() === 5, 'roundsPerOperationalTurn → 5 (дефолт) без движка');

section('tactical_ai.js загружается и экспортирует публичное API');
installEngineStubs();
vm.runInThisContext(fs.readFileSync(path.join(root, 'js/tactical_ai.js'), 'utf8'),
  { filename: 'js/tactical_ai.js' });
const api = globalThis.tacticalEnemyAI;
ok(api && typeof api === 'object', 'globalThis.tacticalEnemyAI определён');
if (api) {
  ['buildPhasePlan', 'unitCombatPower', 'updateTacticalKnownContacts',
   'resetTacticalContactMemory', 'moveSquad', 'chooseDoctrineNow', 'actionOptions',
   'runPhase', 'schedulePhase', 'selectShot', 'movementPlan', 'prepareStealthManeuver']
    .forEach(k => ok(typeof api[k] === 'function', 'tacticalEnemyAI.' + k + ' — функция'));
}

console.log('\n' + (failures === 0
  ? 'SMOKE PASS: тактический фасад движка в порядке.'
  : 'SMOKE FAIL: ' + failures + ' проверок провалено.'));
process.exit(failures === 0 ? 0 : 1);
