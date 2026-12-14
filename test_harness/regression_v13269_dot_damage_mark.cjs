'use strict';
// ⚡ v13.264 (п.13): метка повреждения амбразур ДОТа — если ДОТ не может
//    стрелять (все амбразуры выведены), значок «Амбразуры повреждены» виден
//    обеим сторонам; дым метку не ставит (временное состояние).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { ROOT, HTML, sliceFunction } = require('./extract');

const rules = fs.readFileSync(path.join(ROOT, 'js/tactical_rules.js'), 'utf8');
const squadStatus = fs.readFileSync(path.join(ROOT, 'js/squad_status.js'), 'utf8');

const ctx = vm.createContext({
  console,
  appData: { squads: [], map: { grid: {}, enemySquads: [] }, campaign: { currentTurn: 1 } },
  document: undefined
});
vm.runInContext(rules, ctx);
// Дым — временный: для метки урона не участвует.
ctx.tacticalDotBlindedBySmoke = () => false;
['tacticalIsDotSquad', 'tacticalDotEmbrasuresOut', 'tacticalDotFireRefusal']
  .forEach(name => vm.runInContext(sliceFunction(HTML, name), ctx));
vm.runInContext(squadStatus, ctx);
const run = code => vm.runInContext(code, ctx);

const mkDot = (name, crewStatuses) => ({
  name,
  fighters: [{ hp: 3 }, { hp: 3 }],
  crewInstances: crewStatuses.map((status, i) => ({
    weaponName: 'Пулемёт ' + (i + 1), active: true, status, fighterIndices: [0]
  }))
});

// 1) Обе амбразуры выведены → метка есть у своей и у чужой стороны.
run('var dotDead = ' + JSON.stringify(mkDot('ДОТ Van Hees', ['blinded', 'blinded'])) + ';');
const listPlayer = run('tacticalSquadStatusList(dotDead, "player").map(i => i.id)');
const listEnemy = run('tacticalSquadStatusList(dotDead, "enemy").map(i => i.id)');
assert.ok(listPlayer.includes('dot_damaged'), 'своя сторона видит метку: ' + listPlayer.join(','));
assert.ok(listEnemy.includes('dot_damaged'), 'чужая сторона видит метку: ' + listEnemy.join(','));

// 2) Живая амбразура → метки нет.
run('var dotAlive = ' + JSON.stringify(mkDot('ДОТ Van Hees', ['blinded', 'ok'])) + ';');
assert.ok(!run('tacticalSquadStatusList(dotAlive, "player").map(i => i.id)').includes('dot_damaged'),
  'при живой амбразуре метки нет');

// 3) Дым (амбразуры живы) → отказ от огня есть, метки урона нет.
ctx.tacticalDotBlindedBySmoke = () => true;
run('var dotSmoke = ' + JSON.stringify(mkDot('ДОТ Van Hees', ['ok', 'ok'])) + ';');
const smokeRefusal = run('tacticalDotFireRefusal(dotSmoke, "1,1")');
assert.ok(smokeRefusal && /Дым/.test(smokeRefusal), 'дымящийся ДОТ не стреляет: ' + smokeRefusal);
assert.ok(!run('tacticalSquadStatusList(dotSmoke, "player").map(i => i.id)').includes('dot_damaged'),
  'дым — не повреждение, метки нет');
ctx.tacticalDotBlindedBySmoke = () => false;

// 4) Полностью выведенный ДОТ → tacticalDotFireRefusal даёт сообщение об амбразурах.
const deadRefusal = run('tacticalDotFireRefusal(dotDead, "1,1")');
assert.ok(deadRefusal && /амбразуры/i.test(deadRefusal), 'отказ от огня: ' + deadRefusal);

// 5) Карточка отряда: чип с подписью; легенда содержит новый значок.
const chips = run('tacticalSquadStatusChipsHtml(dotDead, "enemy")');
assert.ok(/Амбразуры повреждены/.test(chips), 'чип в карточке отряда');
const legend = run('tacticalStatusLegendHtml()');
assert.ok(/Амбразуры повреждены/.test(legend), 'значок в легенде статусов');

// 6) Значок существует, прозрачный фон; карта TACTICAL_STATUS_ICONS его знает.
const iconPath = path.join(ROOT, 'images', 'status', 'dot_damaged.png');
assert.ok(fs.existsSync(iconPath), 'файл значка dot_damaged.png существует');
assert.ok(HTML.indexOf("dot_damaged: 'images/status/dot_damaged.png'") >= 0,
  'TACTICAL_STATUS_ICONS содержит dot_damaged');
assert.ok(/dot_damaged:\s*\{ icon: 'images\/status\/dot_damaged.png'/.test(squadStatus),
  'SQUAD_STATUS_DEFS ссылается на dot_damaged.png');
// Прозрачность угла — через минимальный PNG-декодер (IHDR/IDAT/фильтр 0).
const zlib = require('node:zlib');
const buf = fs.readFileSync(iconPath);
assert.equal(buf.toString('ascii', 1, 4), 'PNG');
let off = 8, idat = [], w = 0, h = 0, ct = 0;
while (off < buf.length) {
  const len = buf.readUInt32BE(off), type = buf.toString('ascii', off + 4, off + 8);
  if (type === 'IHDR') { w = buf.readUInt32BE(off + 8); h = buf.readUInt32BE(off + 12); ct = buf[off + 8 + 9]; }
  if (type === 'IDAT') idat.push(buf.subarray(off + 8, off + 8 + len));
  if (type === 'IEND') break;
  off += 12 + len;
}
assert.equal(ct, 6, 'RGBA');
const raw = zlib.inflateSync(Buffer.concat(idat));
assert.equal(raw[1 + 3], 0, 'угол значка прозрачный (alpha=0)');

console.log('regression v13.264 dot damage mark (п.13): OK (6 проверок)');
