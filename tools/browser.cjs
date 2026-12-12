'use strict';
// Portable Linux Chromium carries its supplemental shared libraries. Never
// downloads a browser at test time; npm ci pins the binary and Playwright.
//
// v13.236: browser tests run in a small worker pool (each file starts its own
// Chromium and its own server on port 0, so files are independent). Output of
// each file is buffered and printed as a whole when the file finishes, so logs
// do not interleave. Concurrency: BROWSER_JOBS=N (default: CPU count, max 4;
// BROWSER_JOBS=1 restores the old strictly sequential run). A file that fails
// under parallel load is re-run once on its own; if it then passes, the run
// continues but the file is reported as load-sensitive.
const fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),os=require('node:os');
const {spawn,spawnSync}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const libs=path.join(root,'node_modules','.chromium-libs');
fs.mkdirSync(libs,{recursive:true});
if (process.platform==='linux') {
  const bin=path.resolve(path.dirname(require.resolve('@sparticuz/chromium')),'..','..','bin','al2023.tar.br');
  const archive=path.join(libs,'al2023.tar');
  fs.writeFileSync(archive,zlib.brotliDecompressSync(fs.readFileSync(bin)));
  const unpack=spawnSync('tar',['-xf',archive,'-C',libs],{stdio:'inherit'});
  if(unpack.status!==0)process.exit(1);
}
const FILES=['browser_v13256_squad_icons.cjs','browser_v13256_arty_animation.cjs','browser_v13251_training_remarks.cjs','browser_v13250_training_remarks.cjs','browser_v13248_training_map_hq.cjs','browser_v13247_training_rework.cjs','browser_v13244_arty_dot_embrasure.cjs','browser_v13243_deselect_dot.cjs','browser_v13242_dot_sectors.cjs','browser_v13241_camouflage.cjs','browser_v13240_playtest.cjs','browser_v13239_wizard.cjs','browser_v13238_aim.cjs','browser_v13235_mg_tips.cjs','browser_v13234_opentop.cjs','browser_v13233_armor.cjs','browser_v13232_he.cjs','browser_v13231_dot.cjs','browser_v13230_maneuver.cjs','browser_v13229_armor.cjs','browser_v13228_playtest.cjs','browser_v13227_playtest.cjs','browser_v13226_menu_session.cjs','browser_v13225_status_markers.cjs','browser_v13223_standalone.cjs','browser_v13222_cards_ballistics.cjs','browser_v13222_lifecycle.cjs','browser_v13221_combat.cjs','browser_vehicle_mobility_sectors.cjs','browser_persistence_security.cjs','browser_offline_update.cjs','browser_v13201_mechanics.cjs','browser_v13202_playtest.cjs','browser_v13203_playtest.cjs','browser_v13204_detection_ai.cjs','browser_v13205_finite_ammo.cjs','browser_v13206_audit_fixes.cjs','browser_v13207_rout_exit.cjs','browser_v13217_player_ui.cjs','browser_v13218_action_preview.cjs','browser_v13219_playtest.cjs','browser_v13220_playtest.cjs'];
const TIMEOUT_MS=Number(process.env.BROWSER_TEST_TIMEOUT_MS)||120000;
const env={...process.env,LD_LIBRARY_PATH:path.join(libs,'lib')+(process.env.LD_LIBRARY_PATH?':'+process.env.LD_LIBRARY_PATH:'')};
const requested=Number(process.env.BROWSER_JOBS);
const jobs=Math.max(1,Math.min(FILES.length,Number.isFinite(requested)&&requested>0?Math.floor(requested):Math.min(4,(os.cpus()||[]).length||1)));
// Only the selected files (e.g. `npm run test:browser -- browser_v13235_mg_tips.cjs`).
const only=process.argv.slice(2).filter(Boolean);
const files=only.length?FILES.filter(f=>only.some(o=>f.includes(o))):FILES;
if(!files.length){console.error('No browser test matches: '+only.join(', '));process.exit(1);}

function runFile(file){
  return new Promise(resolve=>{
    const started=Date.now();
    const child=spawn(process.execPath,[path.join(root,'test_harness',file)],{cwd:root,env,stdio:['ignore','pipe','pipe']});
    const chunks=[];
    child.stdout.on('data',d=>chunks.push(d));
    child.stderr.on('data',d=>chunks.push(d));
    let timedOut=false;
    const timer=setTimeout(()=>{timedOut=true;try{child.kill('SIGKILL');}catch(e){}},TIMEOUT_MS);
    child.on('close',(code,signal)=>{
      clearTimeout(timer);
      resolve({file,code:timedOut?null:code,signal,timedOut,ms:Date.now()-started,output:Buffer.concat(chunks).toString('utf8')});
    });
    child.on('error',error=>{clearTimeout(timer);resolve({file,code:null,error,ms:Date.now()-started,output:String(error)});});
  });
}
function printResult(result,label){
  const status=result.code===0?'PASS':(result.timedOut?'TIMEOUT':'FAIL');
  process.stdout.write(`\n──── ${label||status} ${result.file} (${(result.ms/1000).toFixed(1)} s) ────\n`);
  process.stdout.write(result.output.endsWith('\n')?result.output:result.output+'\n');
}

(async()=>{
  const started=Date.now();
  console.log(`Browser tests: ${files.length} file(s), ${jobs} parallel job(s).`);
  // Longest files first so the pool does not end with one worker running a 30 s file alone.
  const SLOW_FIRST=['browser_v13226_menu_session.cjs','browser_v13228_playtest.cjs','browser_v13217_player_ui.cjs','browser_v13220_playtest.cjs','browser_v13219_playtest.cjs','browser_v13218_action_preview.cjs'];
  const queue=files.slice().sort((a,b)=>{const ia=SLOW_FIRST.indexOf(a),ib=SLOW_FIRST.indexOf(b);return (ia<0?99:ia)-(ib<0?99:ib);});
  const failed=[];
  const results=[];
  async function worker(){
    while(queue.length){
      const file=queue.shift();
      const result=await runFile(file);
      results.push(result);
      printResult(result);
      if(result.code!==0)failed.push(file);
    }
  }
  await Promise.all(Array.from({length:jobs},worker));
  const loadSensitive=[];
  const hardFailures=[];
  for(const file of failed){
    if(jobs===1){hardFailures.push(file);continue;}
    console.log(`\n↻ Re-running ${file} on its own (failed under parallel load)…`);
    const retry=await runFile(file);
    printResult(retry,retry.code===0?'PASS (retry)':'FAIL (retry)');
    if(retry.code===0)loadSensitive.push(file);else hardFailures.push(file);
  }
  const total=((Date.now()-started)/1000).toFixed(1);
  const slowest=results.slice().sort((a,b)=>b.ms-a.ms).slice(0,3).map(r=>`${r.file} ${(r.ms/1000).toFixed(0)} s`).join(', ');
  console.log(`\nBrowser tests: ${files.length-hardFailures.length}/${files.length} passed in ${total} s (${jobs} job(s)). Slowest: ${slowest}.`);
  if(loadSensitive.length)console.log(`⚠️ Passed only when re-run alone (load-sensitive): ${loadSensitive.join(', ')}`);
  if(hardFailures.length){console.error(`Browser test failed: ${hardFailures.join(', ')}`);process.exit(1);}
})().catch(error=>{console.error(error);process.exit(1);});
