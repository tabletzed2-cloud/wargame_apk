'use strict';
const {spawnSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const all = process.argv.includes('--all');
const compareKnown = process.argv.includes('--known');
const known = new Set(require('../test_harness/known-failures.json').failures.map(item => item.file));
const selected = [
  'regression_v13259_m0_mass_order.cjs',
  'regression_v13260_auto_command_defend.cjs',
  'regression_v13261_auto_command_capture.cjs',
  'regression_v13262_auto_command_multi.cjs',
  'regression_v13263_auto_command_occupy.cjs',
  'regression_v13264_library.cjs',
  'regression_v13266_ui_fixes.cjs',
  'regression_v13256_ai_modules.cjs','regression_v13256_ai_contacts.cjs','regression_v13256_ai_contacts_tactical.cjs','regression_v13256_ai_duel_outcome.cjs','regression_v13256_ai_doctrine_score.cjs','regression_v13256_ai_btr_landing.cjs','regression_v13256_ai_scenario_data.cjs','regression_v13256_ai_artillery.cjs','regression_v13256_ai_rules.cjs','regression_v13256_ai_doctrines.cjs',
  'regression_v13256_arty_animation.cjs',
  'regression_v13256_ai_crowd_axes.cjs',
  'regression_v13256_squad_icons.cjs',
  'regression_v13256_battle_perf.cjs',
  'regression_v13243_deselect_dot.cjs','regression_v13242_dot_sectors.cjs','regression_v13241_camouflage.cjs','regression_v13240_playtest_fixes.cjs','regression_v13239_standalone_wizard.cjs','regression_v13238_aim_satchel_sniper.cjs',
  'regression_v13235_mg_tips.cjs',
  'regression_v13234_opentop.cjs',
  'regression_v13233_armor.cjs',
  'regression_v13232_he.cjs',
  'regression_v13231_dot.cjs',
  'regression_v13230_maneuver.cjs',
  'regression_v13229_armor.cjs',
  'regression_v13228_playtest.cjs',
  'regression_v13227_playtest.cjs',
  'regression_v13226_menu_session.cjs',
  'regression_v13225_status_markers.cjs',
  'regression_v13224_standalone_online.cjs',
  'regression_v13224_standalone_campaign.cjs',
  'regression_v13223_standalone.cjs',
  'regression_v13222_cards_ballistics.cjs',
  'regression_v13221_combat.cjs',
  'regression_v13220_playtest.cjs',
  'regression_v13219_playtest.cjs',
  'regression_v13218_action_preview.cjs',
  'regression_v13216_playtest.cjs',
  'regression_v13215_playtest.cjs',
  'regression_v13214_playtest.cjs',
  'regression_v13213_playtest.cjs',
  'regression_v13207_rout_exit.cjs',
  'regression_v13206_audit_fixes.cjs',
  'regression_v13205_finite_ammo.cjs',
  'regression_v13204_detection_ai.cjs',
  'regression_v13203_playtest.cjs',
  'regression_v13202_playtest.cjs', 'regression_v13201_mechanics.cjs', 'regression_review_hardening.cjs', 'regression_service_worker.cjs', 'regression_build_verifier.cjs',
  'regression_vehicle_mobility_sectors.cjs', 'regression_tactical_user_report_fixes.js',
  'regression_tactical_morale_current_d6.cjs', 'regression_v13256_morale_hq.cjs',
  'regression_v13282_phosphorus_morale.cjs',
  'regression_v13291_tactical_fixes.cjs',
  'regression_v13294_bottle_mortar.cjs',
  'regression_v13294_hq_composition.js',
  'regression_v13295_online_setup_fixes.js',
  'regression_v13295_separate_special_grenades.cjs',
  'regression_v13281_shot_breakdown.js',
  'regression_online_visual_medic_melee.js',
  'regression_arena_playtest_vehicle_fixes.cjs', 'regression_v13115_vehicle_sectors.js',
  'regression_v13116_vehicle_artillery_button.js', 'regression_v13197_vehicle_fire_controls.cjs',
  'regression_v13198_screen_and_vehicle_mg.cjs'
];
const tests = all ? fs.readdirSync(path.join(root,'test_harness')).filter(f => /^regression.*\.(?:js|cjs)$/.test(f)).sort() : selected;
const results=[];
for (const file of tests) {
  const run=spawnSync(process.execPath,[path.join(root,'test_harness',file)],{cwd:root,encoding:'utf8',timeout:30000,maxBuffer:4*1024*1024});
  const ok=run.status===0;
  results.push({file,ok,status:run.status,error:run.error?.message,output:(run.stdout+run.stderr).slice(-12000)});
  console.log(`${ok?'PASS':compareKnown && known.has(file)?'KNOWN FAIL':'FAIL'} ${file}`);
  if (!ok && !(compareKnown && known.has(file))) console.error((run.stdout+run.stderr).slice(-3000));
}
const failed=results.filter(r => !r.ok).length;
console.log(`${tests.length-failed}/${tests.length} passed (${all?'all legacy regressions':'maintained smoke suite'})`);
if (all) {
  fs.mkdirSync(path.join(root,'node_modules'),{recursive:true});
  fs.writeFileSync(path.join(root,'node_modules','regression-audit.json'),JSON.stringify(results,null,2));
}
const unexpected=results.filter(r => !r.ok && (!compareKnown || !known.has(r.file)));
if (compareKnown) console.log(`${failed} known/current failures, ${unexpected.length} new failures against the recorded baseline`);
process.exitCode=unexpected.length?1:0;
