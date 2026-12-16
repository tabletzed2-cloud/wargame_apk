'use strict';
// ⚡ v13.264 (п.4): 4 явных режима тактического ИИ танков:
//   R1 — дистанция ≥4: держим дистанцию или сближаемся по доктрине (v13.267);
//   R2 — без БП (сухой) — отступать (fallback);
//   R3 — пушка без снарядов — наведение для разведки;
//   R4 — прорыв — огонь без остановок (без «короткой остановки»).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
let pass = 0;
const failed = [];
function test(name, fn) {
  try { fn(); pass++; console.log('✓', name); }
  catch (e) { failed.push(`${name}: ${e.message}`); console.log('✗', name, '-', e.message); }
}

function context() {
  const ctx = {
    console,
    appData: { squads: [], map: { grid: {}, enemySquads: [], mapSize: 20, attackerSide: 'enemy' },
      campaign: { active: true, opUnits: [], enemyOpUnits: [] } },
    currentTurn: 3,
    log: () => {}, saveData: () => {}, updateUI: () => {}, redrawMap: () => {},
    setTimeout: () => 1, clearTimeout: () => {},
    getTacticalSideAP: squad => Number(squad.tacticalAP) || 0,
    tacticalActionAllowed: () => true,
    tacticalIsMeleeEngaged: () => false,
    tacticalIsDotSquad: () => false,
    tacticalIsEngineer: () => false,
    tacticalIsHeadquartersSquad: () => false,
    tacticalFortifiedTarget: () => false,
    tacticalStubbornAtStartingHex: () => false,
    tacticalBtrCanFire: () => true,
    getFactionCrewWeapons: () => [{ name: 'ПКТ', type: 'mg' }],
    hexGridDistance: (a, b, c, d) => Math.max(Math.abs(a - c), Math.abs(b - d)),
    tacticalMapEdgeHexKeys: () => [],
    getTacticalCoverMod: () => 0,
    tacticalCreateSmokeCloud: () => ({ id: 'smoke' }),
    tacticalSmokeWindDestination: () => '3,3',
    rollD12: () => 5,
    tacticalRoundNumber: () => 2,
    getTacticalBattleRecord: () => ({ battleMode: 'normal', placement: { attackerSide: 'enemy' } }),
    getBattleSquadHex: (grid, index, enemy) => {
      const squad = (enemy ? ctx.appData.map.enemySquads : ctx.appData.squads)[index];
      return squad && Array.isArray(squad.hexPos)
        ? { key: squad.hexPos.join(','), col: squad.hexPos[0], row: squad.hexPos[1] } : null;
    },
    getHexNeighbors: key => {
      const [c, r] = String(key).split(',').map(Number);
      return [[c + 1, r], [c - 1, r], [c, r + 1], [c, r - 1], [c + 1, r - 1], [c - 1, r + 1]]
        .map(([x, y]) => `${x},${y}`);
    }
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'js', 'tactical_engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js', 'tactical_ai.js'), 'utf8'), ctx);
  return ctx;
}

function scenario({ own, players, attackerSide = 'enemy', extra = {} }) {
  const ctx = context();
  ctx.appData.map.attackerSide = attackerSide;
  ctx.appData.map.enemySquads = [own];
  ctx.appData.squads = players;
  ctx.getTacticalBattleRecord = () => ({ battleMode: 'normal', placement: { attackerSide } });
  Object.assign(ctx, extra);
  const run = code => vm.runInContext(code, ctx);
  run('__own = appData.map.enemySquads[0]');
  return { ctx, run, decide: () => run('tacticalEnemyAI.chooseDoctrineNow(__own)') };
}

const playerAt = (name, coords) => ({ name, hexPos: coords, detected: true,
  tacticalAP: 4, ammoSmall: 20, fighters: [{ hp: 2 }, { hp: 2 }] });
const dryTank = extra => ({ name: 'Танк №5', armor: true, hexPos: [4, 4], detected: true,
  tacticalAP: 4, ammoSmall: 0, ammoOrdnance: 0, fighters: [{ hp: 3 }, { hp: 3 }], ...extra });
const loadedTank = extra => ({ name: 'Танк №5', armor: true, hexPos: [4, 4], detected: true,
  tacticalAP: 4, ammoSmall: 20, ammoOrdnance: 3, fighters: [{ hp: 3 }, { hp: 3 }],
  crewInstances: [{ weaponName: 'ПКТ', fighterIndices: [0], active: true, deployed: true }],
  ...extra });

// ─── R2: танк без БП → fallback (оборона и наступление) ────────────────────
test('R2: сухой танк-атакующий отступает', () => {
  const s = scenario({ own: dryTank(), players: [playerAt('Пехота', [7, 7])] });
  assert.equal(s.decide(), 'fallback', 'сухой танк атаки уходит, а не штурмует');
});

test('R2: сухой танк-оборонец отступает', () => {
  const s = scenario({ own: dryTank(), players: [playerAt('Пехота', [7, 7])], attackerSide: 'player' });
  assert.equal(s.decide(), 'fallback', 'сухой танк обороны уходит, а не держит гекс');
});

test('R2: снаряды есть — танк НЕ уходит (режим не срабатывает зря)', () => {
  const s = scenario({ own: loadedTank(), players: [playerAt('Пехота', [7, 7])] });
  const d = s.decide();
  assert.notEqual(d, 'fallback', `заряженный танк не уходит (получено «${d}»)`);
});

// ─── R1/R3/R4: поведенческие вставки в ходе отряда ─────────────────────────
const src = fs.readFileSync(path.join(ROOT, 'js', 'tactical_engine.js'), 'utf8') + '\n' + fs.readFileSync(path.join(ROOT, 'js', 'tactical_ai.js'), 'utf8');

test('R1: дистанция ≥4 — доктрина дистанции/сближения для брони', () => {
  assert.ok(/let distantArmorShots = 0;/.test(src), 'счётчик дальних выстрелов объявлен');
  assert.ok(/if \(squad\.armor && dist >= 4\) \{/.test(src), 'проверка дистанции ≥4 у брони');
  assert.ok(/let maxDistant = 3;/.test(src), 'по умолчанию держим дистанцию (не подпускаем к гранатам)');
  assert.ok(/threat\.armor && !aiArmorPenetrationEnough/.test(src),
    'к броне сближаемся ТОЛЬКО если пробития не хватает');
  assert.ok(/else if \(threat\.atGuns\) \{/.test(src), 'ветка решения по замеченному ПТО');
  assert.ok(/const closeGun = Number\.isFinite\(threat\.atGunDist\) && threat\.atGunDist <= 2;/.test(src),
    'дистанция до ближайшего ПТО считается — вблизи орудие можно раздавить');
  assert.ok(/Number\(squad\.ammoOrdnance \|\| 0\) <= 0 \|\| \(closeGun && Math\.random\(\) < stormChance\)/.test(src),
    'штурм: без снарядов всегда, со снарядами — с вероятностью, когда ПТО близко');
  assert.ok(/if \(distantArmorShots >= maxDistant\) break;/.test(src),
    'лимит дальних выстрелов считается по доктрине');
});

test('R3: пушка без снарядов — наведение для разведки', () => {
  assert.ok(/function aiVehicleAimRecon\(/.test(src), 'хелпер наведения-разведки существует');
  assert.ok(/weaponCrewEntries\(squad, \['at_gun', 'tank_gun'\]\)\.length > 0/.test(src),
    'наведение-разведка — только у НАСТОЯЩЕЙ пушки (не у БТР/ПКТ)');
  assert.ok(/reconGun && \(\(Number\(squad\.ammoOrdnance \|\| 0\) <= 0 && Number\(squad\.ammoSmall \|\| 0\) > 0\) \|\| blindArmor\)/.test(src),
    'вызов при пустой пушке с патронами ИЛИ когда противник не виден (слепая броня, v13.267)');
  assert.ok(/tacticalVehicleHaltAt\(squad, hexKey, context\)/.test(src), 'наведение идёт через штатное «Остановка/наведение»');
});

test('R4: прорыв — огонь без остановок (нет «короткой остановки»)', () => {
  assert.ok(/if \(freeFire && squad\.armor && squad\.movedThisTurn && chooseDoctrine\(squad\) !== 'breakthrough'\) aiVehicleHalt/.test(src),
    'после движения в прорыве наведение не делается');
});

if (failed.length) {
  console.log(`\nregression v13.264 tank AI modes (п.4): ${pass} ok, ${failed.length} FAILED`);
  process.exit(1);
}
console.log(`\nregression v13.264 tank AI modes (п.4): OK (${pass} проверок)`);
