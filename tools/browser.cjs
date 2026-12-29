'use strict';
// Portable Linux Chromium carries its supplemental shared libraries. Never
// downloads a browser at test time; npm ci pins the binary and Playwright.
//
// v13.236: browser tests run in a small worker pool (each file starts its own
// Chromium and its own server on port 0, so files are independent). Output of
// each file is buffered and printed as a whole when the file finishes, so logs
// do not interleave. Concurrency: BROWSER_JOBS=N (default: CPU count, max 4;
// BROWSER_JOBS=1 restores a strictly sequential run. Any file that fails on
// its first attempt is re-run once in isolation; transient/load-sensitive
// failures are reported as warnings if the isolated retry passes.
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
const FILES=['browser_v13301_roundbar_prep.cjs','browser_v13300_atgun_split.cjs','browser_v13299_mortar_embark.cjs','browser_v13283_binocular_ui.cjs','browser_v13279_orders_pause_enemy_resume.cjs','browser_v13278b_twoclient.cjs','browser_v13297_attacker_map.cjs','browser_v13295_online_setup.cjs','browser_v13278_online_flow.cjs','browser_v13277_flow.cjs','browser_v13267_retreat_direction.cjs','browser_v13264_library.cjs','browser_v13256_recon_picking.cjs','browser_online_v13260_auto_command.cjs','browser_v13261_auto_command_capture.cjs',
  'browser_v13262_auto_command_multi.cjs','browser_v13260_auto_command.cjs','browser_v13259_m0_mass_order.cjs','browser_v13256_squad_icons.cjs','browser_v13256_arty_animation.cjs','browser_v13251_training_remarks.cjs','browser_v13250_training_remarks.cjs','browser_v13248_training_map_hq.cjs','browser_v13247_training_rework.cjs','browser_v13244_arty_dot_embrasure.cjs','browser_v13243_deselect_dot.cjs','browser_v13242_dot_sectors.cjs','browser_v13241_camouflage.cjs','browser_v13240_playtest.cjs','browser_v13239_wizard.cjs','browser_v13238_aim.cjs','browser_v13235_mg_tips.cjs','browser_v13234_opentop.cjs','browser_v13233_armor.cjs','browser_v13232_he.cjs','browser_v13231_dot.cjs','browser_v13230_maneuver.cjs','browser_v13229_armor.cjs','browser_v13228_playtest.cjs','browser_v13227_playtest.cjs','browser_v13226_menu_session.cjs','browser_v13225_status_markers.cjs','browser_v13223_standalone.cjs','browser_v13222_cards_ballistics.cjs','browser_v13222_lifecycle.cjs','browser_v13221_combat.cjs','browser_vehicle_mobility_sectors.cjs','browser_persistence_security.cjs','browser_offline_update.cjs','browser_v13201_mechanics.cjs','browser_v13202_playtest.cjs','browser_v13203_playtest.cjs','browser_v13204_detection_ai.cjs','browser_v13205_finite_ammo.cjs','browser_v13206_audit_fixes.cjs','browser_v13207_rout_exit.cjs','browser_v13217_player_ui.cjs','browser_v13218_action_preview.cjs','browser_v13219_playtest.cjs','browser_v13220_playtest.cjs'];
// ⚡ v13.257 (фикс): таймаут на файл. 120 с хватало одному файлу на свободной
//    машине, но под пулом из 4 браузеров те же сценарии (DOT-сектора,
//    деселект, playtest) на слабом раннере упирались ровно в 120 с — и прогон
//    краснел не из-за ошибки в игре, а из-за нехватки процессорного времени.
//    Теперь бюджет 240 с на файл; тест, который действительно завис, всё равно
//    упадёт, но медленный раннер больше не выдаёт себя за баг.
const TIMEOUT_MS=Number(process.env.BROWSER_TEST_TIMEOUT_MS)||240000;
// ⚡ v13.257 (фикс): БРАУЗЕР РАСПАКОВЫВАЕТСЯ ОДИН РАЗ ДО ЗАПУСКА ПОТОКА.
//    portable.executablePath() распаковывает бинарь в os.tmpdir()/chromium и
//    проверяет только existsSync. В пуле из 4 воркеров все процессы вызывали его
//    одновременно: первый писал файл, остальные уже видели «файл есть» и
//    запускали недописанный бинарь — chromium.launch падал с spawn ETXTBSY
//    за доли секунды (14 файлов из 42 в CI, все — в самом начале прогона).
//    Теперь родитель дожидается полной распаковки, а дети получают готовый путь.
async function ensureChromiumExecutable(){
  const pkg=require('@sparticuz/chromium');const portable=pkg.default||pkg;
  const bin=await portable.executablePath();
  // Ждём, пока размер файла перестанет меняться: распаковка идёт потоком.
  let last=-1;
  for(let i=0;i<100;i++){
    let size=0;try{size=fs.statSync(bin).size;}catch(e){size=0;}
    if(size>0&&size===last)break;
    last=size;
    await new Promise(r=>setTimeout(r,150));
  }
  // Бинарь должен ещё и запускаться: пока файл дописывался, exec даёт ETXTBSY.
  for(let i=0;i<20;i++){
    const probe=spawnSync(bin,['--version'],{stdio:'ignore',timeout:20000});
    if(probe.status===0)return bin;
    await new Promise(r=>setTimeout(r,250));
  }
  console.error('Chromium не запускается после распаковки: '+bin);
  process.exit(1);
}
// Инфраструктурный сбой распаковки (ETXTBSY/ENOEXEC у /tmp/chromium) — не
// «чувствительность к нагрузке»: файл перезапускается, и это не скрывает
// ошибку теста, а даёт бинарю дозаписаться.
const INFRA_ERROR=/ETXTBSY|ENOEXEC|Text file busy/;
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
  const chromiumPath=await ensureChromiumExecutable();
  console.log(`Chromium ready: ${chromiumPath}`);
  // Longest files first so the pool does not end with one worker running a 30 s file alone.
  const SLOW_FIRST=['browser_v13226_menu_session.cjs','browser_v13228_playtest.cjs','browser_v13217_player_ui.cjs','browser_v13220_playtest.cjs','browser_v13219_playtest.cjs','browser_v13218_action_preview.cjs'];
  // This campaign autonomy E2E is deterministic alone but CPU/load sensitive:
  // it validates a multi-turn operational simulation immediately after turn ticks.
  // Run it before starting the Chromium pool rather than relying on a flaky retry.
  const SERIAL_BROWSER_TESTS = new Set(['browser_v13260_auto_command.cjs']);
  const serialFiles = files.filter(file => SERIAL_BROWSER_TESTS.has(file));
  const queue=files.filter(file => !SERIAL_BROWSER_TESTS.has(file)).sort((a,b)=>{const ia=SLOW_FIRST.indexOf(a),ib=SLOW_FIRST.indexOf(b);return (ia<0?99:ia)-(ib<0?99:ib);});
  const failed=[];
  const results=[];
  async function worker(){
    // Небольшой разбег: четыре Chromium, стартующие в один момент, делят
    // процессор и распаковку — первый же шаг каждого файла идёт втрое медленнее.
    await new Promise(r=>setTimeout(r,400*Math.floor(Math.random()*jobs)));
    while(queue.length){
      const file=queue.shift();
      const result=await runFile(file);
      results.push(result);
      printResult(result);
      if(result.code!==0)failed.push(file);
    }
  }
  for (const file of serialFiles) {
    const result = await runFile(file);
    results.push(result);
    printResult(result, result.code === 0 ? 'PASS (serialized)' : 'FAIL (serialized)');
    if (result.code !== 0) failed.push(file);
  }
  await Promise.all(Array.from({length:jobs},worker));
  const loadSensitive=[];
  const hardFailures=[];
  for(const file of failed){
    const first=results.find(r=>r.file===file);
    if(first&&INFRA_ERROR.test(first.output||'')&&first.ms<5000){
      console.log(`\n⟳ ${file}: браузер не запустился (ETXTBSY на распаковке) — повтор без пересчёта нагрузки…`);
      await new Promise(r=>setTimeout(r,1500));
      const retry=await runFile(file);
      printResult(retry,retry.code===0?'PASS (infra retry)':'FAIL (infra retry)');
      if(retry.code!==0)hardFailures.push(file);
      continue;
    }
    console.log(`\n↻ Re-running ${file} once in isolation after its first failure…`);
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
