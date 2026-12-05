const fs = require('fs');
const src = fs.readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
// v13.235: залп (и уведомление) вынесен из executeArtilleryStrikeOrder в executeArtilleryStrikeSalvo (v13.128).
const start = src.indexOf('function executeArtilleryStrikeSalvo(order, rangingShot)');
if (start < 0) throw new Error('executeArtilleryStrikeSalvo not found');
if (!/function executeArtilleryStrikeOrder\(order\)[\s\S]*?executeArtilleryStrikeSalvo\(order/.test(src)) throw new Error('artillery order must fire through executeArtilleryStrikeSalvo');
const end = src.indexOf('\nfunction ', start + 10);
const fn = src.slice(start, end);
for (const token of ['campaign.shellNotices.push({', 'artilleryShooter.name', 'victims: noticeVictims', "kind: 'direct'", 'renderShellNotices()']) {
  if (!fn.includes(token)) throw new Error(`artillery shell notification integration missing: ${token}`);
}
if (!fn.includes('killed: v.killed')) throw new Error('artillery casualty count must be included');
console.log('v13.119 artillery strike persistent loss notice: PASS');
