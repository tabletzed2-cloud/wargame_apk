const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const root=path.join(__dirname,'..'),src=fs.readFileSync(path.join(root,'index.html'),'utf8');
// The pre-shot choice is still a responsive, explicit confirmation.
const start=src.indexOf('function showWeaponChoiceDialog'),end=src.indexOf('function executeOpShootFromDialog',start);
const chunk=src.slice(start,end);
for(const token of ['width:min(','min-width:0','max-height:calc(100dvh - 24px)','overflow-y:auto','aria-modal="true"'])assert(chunk.includes(token),`fire choice missing ${token}`);
// PTO and ordinary post-shot reports share the tested optional native dialog.
assert.match(src,/function showAtShootResultModal\(result\)\s*\{\s*return recordCombatFeedback\('ПТО', result, /);
require('./regression_v13110_mobile_shoot_modal');
console.log('v13.122 -> v13.221: fire choice retained, PTO uses shared responsive optional details: PASS');
