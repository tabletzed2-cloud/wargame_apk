'use strict';
// ⚡ v13.264 (п.8): юнит, ушедший с гекса боя, не должен висеть меткой «в бою»,
//    а его копия в записи боя — блокировать завершение боя.
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { HTML, sliceFunction } = require('./extract');

const ctx = vm.createContext({
  console,
  appData: {
    currentBattleId: 'b8',
    campaign: { currentTurn: 2, activeBattles: [], opUnits: [], enemyOpUnits: [], online: false },
    squads: [], map: { grid: {} }
  }
});
const placementSrc = require('fs').readFileSync(require('path').join(require('./extract').ROOT, 'js', 'placement.js'), 'utf8');
vm.runInContext(sliceFunction(placementSrc, 'getBattleRecordById'), ctx);
['getTacticalBattleRecord', 'tacticalEnemyIsNeutralized',
  'restoreBattleInBattleFlags', 'tacticalUnresolvedEnemies']
  .forEach(name => vm.runInContext(sliceFunction(HTML, name), ctx));
const run = code => vm.runInContext(code, ctx);

// ─── A. Возврат в бой: отметки «в бою» только у стоящих на гексе боя ───────
run(`
  var battle8 = { id: 'b8', hexKey: '8,8',
    playerUnitNames: ['Взвод №1'], enemyUnitNames: ['Танк №5'] };
  appData.campaign.activeBattles = [battle8];
  appData.campaign.opUnits = [
    { name: 'Взвод №1', col: 8, row: 8, isInBattle: false, inBattleId: null }
  ];
  // Танк уже отступил с гекса боя (12,9), но раньше получал отметку обратно.
  appData.campaign.enemyOpUnits = [
    { name: 'Танк №5', col: 12, row: 9, isInBattle: true, inBattleId: 'b8' }
  ];
  restoreBattleInBattleFlags(battle8);
`);
assert.equal(run('appData.campaign.opUnits[0].isInBattle'), true, 'на гексе боя — отметка стоит');
assert.equal(run('appData.campaign.opUnits[0].inBattleId'), 'b8', 'inBattleId проставлен');
assert.equal(run('appData.campaign.enemyOpUnits[0].isInBattle'), false, 'ушедший с гекса — отметка снята');
assert.equal(run('appData.campaign.enemyOpUnits[0].inBattleId'), null, 'inBattleId снят');

// ─── B. Завершение боя: копия с ушедшим владельцем не блокирует ────────────
run(`
  var copyAlive = { name: 'Танк (бой)', opUnitName: 'Танк №5', fighters: [{ hp: 3 }] };
  battle8.tacticalMap = { enemySquads: [copyAlive] };
  delete appData.map.enemySquads;
  // Владелец на гексе боя → копия «незаконченная».
  appData.campaign.enemyOpUnits[0].col = 8; appData.campaign.enemyOpUnits[0].row = 8;
`);
assert.equal(run('tacticalUnresolvedEnemies().length'), 1, 'владелец на гексе — бой не завершён');

run(`appData.campaign.enemyOpUnits[0].col = 12; appData.campaign.enemyOpUnits[0].row = 9;`);
assert.equal(run('tacticalUnresolvedEnemies().length'), 0, 'владелец ушёл с гекса — не блокирует завершение');

// Копия без владельца (нет opUnitName) по-прежнему считается.
run(`battle8.tacticalMap.enemySquads = [{ name: 'Милиция', fighters: [{ hp: 3 }] }];`);
assert.equal(run('tacticalUnresolvedEnemies().length'), 1, 'без opUnitName — по-прежнему незаконченный');

// Уничтоженная/отступившая копия не считается (как раньше).
run(`battle8.tacticalMap.enemySquads = [{ name: 'Танк (бой)', opUnitName: 'Танк №5', isRetreated: true, fighters: [{ hp: 3 }] }];`);
assert.equal(run('tacticalUnresolvedEnemies().length'), 0, 'отступившая копия — нейтрализована');

console.log('regression v13.264 battle exit (п.8): OK (6 проверок)');
