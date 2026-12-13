'use strict';
// ⚡ v13.210: п.8 (подприказы), п.2 (слияние разгромленных у штаба + БК из склада),
// п.1 (уведомления о состоянии машин при выборе отряда).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { HTML, sliceFunction, ROOT } = require('./extract.js');

const OM = fs.readFileSync(ROOT + '/js/operational_management.js', 'utf8');

let passed = 0;
const ok = (cond, label) => { assert.ok(cond, label); passed++; console.log(`✓ ${label}`); };

const makeCtx = (extra = {}) => {
  const logs = [];
  const ctx = { console, logs, log: s => logs.push(String(s)), document: { getElementById: () => null }, ...extra };
  ctx.run = s => vm.runInContext(s, ctx);
  vm.createContext(ctx);
  return ctx;
};

// ───────────── п.8: подприказы «при встрече» ─────────────
{
  const sel = HTML.slice(HTML.indexOf('<select id="orderBehavior"'), HTML.indexOf('</select>', HTML.indexOf('<select id="orderBehavior"')));
  ok(/<option value="ignore">🚶 Игнорировать — пройти без ответа на огонь<\/option>/.test(sel) &&
     /<option value="engage">🔥 Наступление — обстрелять и взять гекс<\/option>/.test(sel) &&
     /<option value="assault">⚡ Штурм — войти в гекс и захватить<\/option>/.test(sel) &&
     /<option value="hold">🛡️ Закрепиться — дойти и окопаться<\/option>/.test(sel) &&
     /<option value="avoid">🌀 Обход — мимо врага, у цели засада<\/option>/.test(sel),
    'v13.259: в панели приказов 5 контрактов — Игнорировать / Обход / Наступление / Штурм / Закрепиться');
  ok(!/<option value="retreat">/.test(sel) && !/<option value="skirmish">/.test(sel),
    'п.8: «Отступить» и «перехват» убраны из новых приказов (в старых сохранениях работают)');

  ok(/const reachedTargetNow = unit\.col === targetCol && unit\.row === targetRow;/.test(HTML) &&
     /const assaultDoneNow = order\.behavior === 'assault' && assaultObjective &&[\s\S]{0,120}<= assaultZoneRadius;/.test(HTML) &&
     /if \(reachedTargetNow \|\| assaultDoneNow\) \{\s*order\.status = 'completed';/.test(HTML),
    'п.8: бой на гексе врага завершает приказ только у цели или при штурме цели');
  ok(!/startTacticalBattle\(\[unit\], enemiesOnNext, \{ battleHexKey: `\$\{unit\.col\},\$\{unit\.row\}` \}\);\s*order\.status = 'completed';/.test(HTML),
    'п.8: прежнее безусловное «бой = приказ выполнен» убрано');
  ok(/Приказ остаётся активным: после боя отряд продолжит путь/.test(HTML),
    'п.8: в журнале видно, что приказ не сорван и продолжится после боя');

  // Живой тест: «Продолжить» игнорирует контакт и не срывает приказ
  {
    const enemy = { name: 'Пехота A.I.R.F.', col: 3, row: 2, detected: true };
    const ctx = makeCtx({
      appData: { campaign: { enemyOpUnits: [enemy], online: false, opUnits: [] } },
      getOpHexDistance: (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y)),
      opEnemyVisibleToPlayer: () => true,
    });
    ctx.run(sliceFunction(HTML, 'checkEnemyEncounter'));
    const unit = { name: 'БТР Llanero группа', col: 2, row: 2, isInBattle: false };
    const contacted = ctx.run(`checkEnemyEncounter(appData.campaign.opUnits[0] = ${JSON.stringify(unit)}, 'ignore', { contactRadius: 3 })`);
    ok(contacted === false && logs_join(ctx).includes('игнорирует врага — приказ продолжается'),
      'п.8: подприказ «Продолжить» игнорирует контакт и продолжает приказ');
  }

  // Живой тест: «Штурм цели» бьёт врага у целевого гекса, а не ближайшего к отряду
  {
    const near = { name: 'Враг рядом', col: 2, row: 1, detected: true };
    const atTarget = { name: 'Враг у цели', col: 5, row: 5, detected: true };
    const ctx = makeCtx({
      appData: { campaign: { enemyOpUnits: [near, atTarget], online: false, opUnits: [] } },
      getOpHexDistance: (a, b, x, y) => Math.max(Math.abs(a - x), Math.abs(b - y)),
      opEnemyVisibleToPlayer: () => true,
      isArmoredUnit: () => false,
      getRouteToTarget: () => [],
      getOpMoveCost: () => 1,
      startTacticalBattle: () => {},
      findRetreatHexFromEnemy: () => null,
      canUnitShoot: () => false,
      opShootingState: {},
    });
    ctx.run(sliceFunction(HTML, 'checkEnemyEncounter'));
    const unit = { name: 'Пехотный взвод №1', col: 2, row: 2, isInBattle: false, ap: 0 };
    ctx.run(`checkEnemyEncounter(appData.campaign.opUnits[0] = ${JSON.stringify(unit)}, 'assault', { targetHex: '5,5', contactRadius: 3, ignoreArmor: false })`);
    ok(logs_join(ctx).includes('штурмует цель (5,5): враг — «Враг у цели»'),
      'п.8: «Штурм цели» атакует врага у целевого гекса, а не ближайшего к отряду');
  }
}
function logs_join(ctx) { return ctx.logs.join('\n'); }

// ───────────── п.2: слияние разгромленных у штаба + БК из склада ─────────────
{
  ok(/Разгромленный взвод объединяется только у своего штаба — дождитесь, пока он отойдёт\./.test(OM),
    'п.2: разгромленный взвод без штаба к слиянию не допускается');
  ok(!/u\.reconMissionId \|\| u\.operationalRouted \|\| u\.operationalAmmoRouted/.test(OM),
    'п.2: разгромленные у штаба больше не попадают под общий запрет слияния');

  const mergeCtx = (receiverExtra, donorExtra) => {
    const ctx = makeCtx({
      appData: { campaign: { opUnits: [], online: false, currentTurn: 1 } },
      hardMode: { orders: [], pendingOrders: [], messengerQueue: [], signalPlatoon: {} },
      operationalUnitInTacticalBattle: () => false,
    });
    ctx.run(sliceFunction(OM, 'platoonMergeReason'));
    const receiver = { name: 'Взвод А (разгромлен)', type: 'infantry_platoon', col: 2, row: 2,
      squads: [{ name: 'Штаб роты', fighters: [{ hp: 2 }] }, { name: 'Отделение №1', fighters: [{ hp: 1 }] }], ...receiverExtra };
    const donor = { name: 'Взвод Б (разгромлен)', type: 'infantry_platoon', col: 2, row: 2,
      squads: [{ name: 'Отделение №2', fighters: [{ hp: 3 }] }], ...donorExtra };
    ctx.appData.campaign.opUnits = [receiver, donor];
    return { ctx, receiver, donor };
  };
  {
    const routedAtHQ = { operationalRouted: true, operationalAtHQ: true, operationalRetreatTargetHQ: 'Штаб' };
    const { ctx } = mergeCtx(routedAtHQ, { ...routedAtHQ });
    ok(ctx.run(`platoonMergeReason(appData.campaign.opUnits[0], appData.campaign.opUnits[1])`) === '',
      'п.2: два разгромленных взвода у штаба объединяются');
  }
  // ⚡ v13.257 (итерация 18, оп.п.5): объединять можно только потрёпанные взводы
  //    и только в пределах штата одного взвода.
  {
    const mk = (living, capacity) => ({
      name: 'Взвод', type: 'infantry_platoon', col: 3, row: 3, squads: [
        { name: 'Штаб роты', fighters: [{ hp: 2 }], tacticalOriginalRosterSize: 1 },
        { name: 'Отделение', tacticalOriginalRosterSize: capacity,
          fighters: Array.from({ length: capacity }, (_, i) => ({ hp: i < living ? 3 : 0 })) }
      ]
    });
    const runMerge = (a, b) => {
      const ctx = makeCtx({
        appData: { campaign: { opUnits: [a, b], online: false, currentTurn: 1 } },
        hardMode: { orders: [], pendingOrders: [], messengerQueue: [], signalPlatoon: {} },
        operationalUnitInTacticalBattle: () => false
      });
      ctx.run(sliceFunction(OM, 'platoonLivingFighters'));
      ctx.run(sliceFunction(OM, 'platoonEstablishment'));
      ctx.run(sliceFunction(OM, 'platoonMergeReason'));
      return ctx.run(`platoonMergeReason(appData.campaign.opUnits[0], appData.campaign.opUnits[1])`);
    };
    ok(/полном составе/.test(runMerge(mk(10, 10), mk(10, 10))),
      'оп.5: два полнокровных взвода не объединяются');
    ok(/больше штата/.test(runMerge(mk(8, 10), mk(8, 10))),
      'оп.5: объединение сверх штата одного взвода отклоняется');
    ok(runMerge(mk(2, 10), mk(2, 10)) === '',
      'оп.5: два потрёпанных взвода объединяются');
  }

  {
    const routedNotAtHQ = { operationalRouted: true, operationalAtHQ: false };
    const { ctx } = mergeCtx(routedNotAtHQ, { operationalRouted: true, operationalAtHQ: true });
    ok(/только у своего штаба/.test(ctx.run(`platoonMergeReason(appData.campaign.opUnits[0], appData.campaign.opUnits[1])`) || ''),
      'п.2: разгромленный взвод в пути к штабу объединить нельзя');
  }

  // Живой тест пополнения из склада
  const mkReplenishCtx = ({ captured = false, stock = { ammoSmall: 100, grenades: 10, ammoOrdnance: 20 },
    deficits = { ammoSmall: 30, grenades: 5, ammoOrdnance: 8 } } = {}) => {
    const distributed = [];
    const ctx = makeCtx({
      appData: { campaign: { opUnits: [], online: false, supply: { status: 'active', stock: { ...stock } } } },
      syncSupplyDepotStatus: () => {},
      supplyDepotCaptured: () => captured,
      supplyUnitAmmoDeficits: () => ({ ...deficits }),
      supplyDistributeCargo: (unit, cargo) => { distributed.push({ ...cargo }); return { ammoSmall: 0, grenades: 0, ammoOrdnance: 0 }; },
      renderSupplyPanel: () => {},
      showOpUnitInfoPopup: () => {},
      redrawOperationalMap: () => {},
      saveData: () => {},
    });
    ctx.ensureSupplyState = () => ctx.appData.campaign.supply;
    ctx.run(sliceFunction(OM, 'replenishRoutedUnitFromDepot'));
    ctx.distributed = distributed;
    return ctx;
  };
  {
    const ctx = mkReplenishCtx();
    const unit = { name: 'Взвод А (разгромлен)', operationalRouted: true, operationalAtHQ: true };
    ctx.appData.campaign.opUnits = [unit];
    const done = ctx.run(`replenishRoutedUnitFromDepot(0)`);
    ok(done === true && ctx.distributed.length === 1 &&
       ctx.distributed[0].ammoSmall === 30 && ctx.distributed[0].grenades === 5 && ctx.distributed[0].ammoOrdnance === 8,
      'п.2: пополнение берёт из склада ровно дефицит взвода (30/5/8)');
    const st = ctx.appData.campaign.supply.stock;
    ok(st.ammoSmall === 70 && st.grenades === 5 && st.ammoOrdnance === 12,
      'п.2: склад снабжения уменьшился на выданное');
    ok(logs_join(ctx).includes('пополнил боезапас у штаба из запаса склада: 30 патронов, 5 гранат, 8 снарядов'),
      'п.2: в журнале — что и откуда получено');
  }
  {
    const ctx = mkReplenishCtx();
    const unit = { name: 'Взвод В', operationalRouted: true, operationalAtHQ: false };
    ctx.appData.campaign.opUnits = [unit];
    ok(ctx.run(`replenishRoutedUnitFromDepot(0)`) === false &&
       logs_join(ctx).includes('только после отхода к штабу'),
      'п.2: не отошедший к штабу взвод БК из склада не получает');
  }
  {
    const ctx = mkReplenishCtx({ captured: true });
    const unit = { name: 'Взвод А', operationalRouted: true, operationalAtHQ: true };
    ctx.appData.campaign.opUnits = [unit];
    ok(ctx.run(`replenishRoutedUnitFromDepot(0)`) === false && logs_join(ctx).includes('Склад захвачен'),
      'п.2: захваченный склад пополнение блокирует');
  }
  ok(/function routedReplenishMarkup/.test(HTML) && /Пополнить БК из запаса склада/.test(HTML) &&
     /!unit\.operationalRouted \|\| unit\.operationalAtHQ !== true/.test(HTML),
    'п.2: в карточке отошедшего к штабу взвода есть кнопка пополнения БК');
}

// ───────────── п.1: уведомления о машинах при выборе отряда ─────────────
{
  ok(/function notifyUnitVehicleStatusOnSelect/.test(HTML) &&
     /showOpUnitInfoPopup\(unit\) \{\s*if \(!unit\) return;\s*notifyUnitVehicleStatusOnSelect\(unit\);/.test(HTML),
    'п.1: при клике на отряд вызывается уведомление о состоянии машин');

  const mkVehCtx = (unitExtra) => {
    const ctx = makeCtx({
      appData: { campaign: { opUnits: [] } },
      opUnitIsMotorVehicle: () => true,
    });
    ctx.run(sliceFunction(HTML, 'notifyUnitVehicleStatusOnSelect'));
    ctx.appData.campaign.opUnits = [{ name: 'Танк CL/39 №1', col: 2, row: 2, ...unitExtra }];
    return ctx;
  };
  {
    const ctx = mkVehCtx({ stuckTurns: 1 });
    ctx.run(`notifyUnitVehicleStatusOnSelect(appData.campaign.opUnits[0])`);
    ok(logs_join(ctx).includes('🪤 застряла — экипаж вытаскивает, этот ход без движения'),
      'п.1: застрявшая машина — уведомление «🪤 застряла» при выборе отряда');
  }
  {
    const ctx = mkVehCtx({ brokenDown: true, vehicleRepairTurns: 3 });
    ctx.run(`notifyUnitVehicleStatusOnSelect(appData.campaign.opUnits[0])`);
    ok(logs_join(ctx).includes('🔧 сломалась (обездвижена) — идёт автоматический ремонт, осталось ~30 мин'),
      'п.1: сломавшаяся машина — уведомление с остатком ремонта (~30 мин)');
  }
  {
    const ctx = mkVehCtx({});
    ctx.run(`notifyUnitVehicleStatusOnSelect(appData.campaign.opUnits[0])`);
    ok(ctx.logs.length === 0,
      'п.1: исправная машина не создаёт уведомлений');
  }
}

console.log(`\nv13.210 playtest regressions: ${passed} passed`);
