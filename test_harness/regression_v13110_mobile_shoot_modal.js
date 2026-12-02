// v13.221: the optional detail dialog replaces the old mandatory result div.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..');
const src=fs.readFileSync(path.join(root,'index.html'),'utf8');
const feedback=fs.readFileSync(path.join(root,'js/combat_feedback.js'),'utf8');
const css=fs.readFileSync(path.join(root,'css/player_ui.css'),'utf8');
assert.match(src,/function showShootResultModal\(result\)\s*\{\s*return recordCombatFeedback\('Обстрел', result, /);
for(const token of ["document.createElement('dialog')",'dialog.showModal()',"close.textContent = 'Закрыть'",'dialog.close()','combatDetailedReportsEnabled()'])assert(feedback.includes(token),token);
assert.match(css,/#combatReportDialog\s*\{[^}]*width:min\([^}]*100vw[^}]*max-height:85dvh[^}]*overflow:auto/);
assert.match(feedback,/dialog\.setAttribute\('aria-label', 'Журнал атак'\)/);
console.log('v13.110 -> v13.221: responsive native result dialog, explicit close, accessible name and opt-in: PASS');
