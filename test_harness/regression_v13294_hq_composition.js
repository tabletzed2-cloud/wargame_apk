'use strict';
// v13.294: основной штаб батальона и прикреплённые разведчики — разные отряды.
// Проверяем новое формирование батальона и миграцию повреждённых старых сейвов.
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { createSandbox, freshAppData } = require('./sandbox');
const { sliceFunction: extractFn, sliceConst: extractConst, HTML } = require('./extract');
const ROOT = path.join(__dirname, '..');
const RECON_SRC = fs.readFileSync(path.join(ROOT, 'js/recon.js'), 'utf8');

let pass = 0;
const fails = [];
function ok(condition, name, extra) {
    if (condition) { pass++; console.log('  ✓ ' + name); }
    else { fails.push(name + (extra !== undefined ? ' → ' + extra : '')); console.log('  ✗ ' + name, extra === undefined ? '' : extra); }
}

const FNS = [
    'infantryAmmoEligible', 'initializeInfantryAmmo', 'syncInfantryAmmoStrength',
    'isBattalionHqUnit', 'pruneOpUnitRiders', 'opHqReconSquadSpecs', 'opHqReconSquadMatches', 'opReconSquadInstance', 'opRepairSquadFighters',
    'syncReconPlatoonSquads', 'syncReconPlatoonTemplates',
    'isBicyclePlatoonPreset', 'isMotorcyclePlatoonPreset', 'motorcyclePresetPlatoon',
    'generateBattalion', 'cloneTemplate', 'getPresetSignature', 'getBattalionSignature',
    'assignUniqueCrewKeys', 'buildOperationalUnits', 'createEnemyOperationalUnits',
    'pruneExtraArmoredCars', 'armoredCarPresetNames', 'cloneJsonSafe',
    'reapplyReconPlatoonSplits', 'reconSplitRecords', 'isReconPlatoonPart', 'isReconPlatoonUnit',
    'splitReconPlatoon', 'mergeReconPlatoonParts', 'syncSplitPlatoonCards',
    'operationalRadioSnapshot', 'operationalRadioRestore',
    'syncSupplySquadTemplates', 'migrateSupplySquadNames', 'supplySquadRenamed', 'isStaticOpUnit',
    'repairBattalionHqComposition', 'hqStandardPositions', 'hqStandardWeapons', 'findUnitStaffSquad'
];
const CONSTS = ['RECON_PLATOON_SQUAD_TEMPLATES', 'MOTORCYCLE_SQUAD_RE', 'MOTORCYCLE_RIDER_RE', 'OP_HQ_RECON_SQUADS'];
const parts = CONSTS.map(c => { try { return extractConst(HTML, c); } catch (e) { return ''; } });
FNS.forEach(f => { try { parts.push(extractFn(HTML, f)); } catch (e) {} });
const sandboxPrelude = parts.join('\n\n');

function makeSandbox(playerFaction) {
    const enemy = playerFaction === 'A.I.R.F.' ? 'BeVe' : 'A.I.R.F.';
    const ad = freshAppData();
    ad.campaign.playerFaction = playerFaction;
    ad.campaign.battalions.player = { faction: playerFaction, units: [] };
    ad.campaign.battalions.enemy = { faction: enemy, units: [] };
    ad.campaign.opUnitsSignature = 'old';
    const s = createSandbox(ad, { prelude: sandboxPrelude });
    s.run(RECON_SRC);
    s.run('appData.templates = SQUAD_TEMPLATES.map(t => JSON.parse(JSON.stringify(t)));');
    return { s, ad };
}

function generatedHq(faction) {
    const { s } = makeSandbox(faction);
    return JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const battalion = generateBattalion(${JSON.stringify(faction)}, []);
        const unit = battalion.units.find(u => /^Штаб\\s+батальона/i.test(u.name));
        return unit && unit.squads.map(sq => ({
            name: sq.name, templateName: sq.templateName,
            fighters: (sq.fighters || []).map(f => f.name)
        }));
    })())`));
}

console.log('== v13.294: состав штаба батальона ==');
for (const faction of ['BeVe', 'A.I.R.F.']) {
    const squads = generatedHq(faction);
    const staff = squads.find(sq => sq.templateName === 'Штаб Батальона');
    const recon = squads.filter(sq => sq.templateName !== 'Штаб Батальона');
    ok(!!staff && staff.fighters.length === 15, `${faction}: основной штаб содержит 15 бойцов`, JSON.stringify(squads));
    ok(!!staff && staff.fighters.filter(name => /^(?:Майор|Ком\.Батальона)$/.test(name)).length === 1,
        `${faction}: командир штаба присутствует один раз`);
    if (faction === 'BeVe') {
        ok(recon.length === 2 && recon.find(sq => sq.name === 'Мотоциклист-разведчик')?.fighters.length === 1 &&
            recon.find(sq => sq.name === 'Мотоциклист-посыльный')?.fighters.length === 1,
        'BeVe: мотоциклисты сохранены отдельными отрядами', JSON.stringify(recon));
    } else {
        ok(recon.length === 1 && recon[0].name === 'AL-41 Hidalgo' && recon[0].fighters.length === 2,
        'A.I.R.F.: Hidalgo сохранён отдельным отрядом из двух бойцов', JSON.stringify(recon));
    }
}

function oldSave(faction) {
    const { s, ad } = makeSandbox(faction);
    const factionJson = JSON.stringify(faction);
    s.run(`
        const battalion = generateBattalion(${factionJson}, []);
        const hq = battalion.units.find(u => /^Штаб\\s+батальона/i.test(u.name));
        const staff = hq.squads.find(sq => sq.templateName === 'Штаб Батальона');
        const recon = hq.squads.filter(sq => sq.templateName !== 'Штаб Батальона');
        // Имитация старого дефекта: штат записали в первый развед-отряд.
        staff.fighters[1].hp = 1;
        recon[0].fighters = staff.fighters.concat(recon[0].fighters);
        hq.squads = recon;
        // unit.fighters — снимок первого отряда при создании юнита; в старом
        // сейве он мог остаться копией повреждённого развед-отряда.
        const operational = { name: hq.name, type: 'hq', faction: ${factionJson}, col: 5, row: 6, squads: hq.squads,
            fighters: JSON.parse(JSON.stringify(hq.squads[0].fighters)) };
        appData.campaign.opUnits = [operational];
        appData.campaign.enemyOpUnits = [];
        appData.campaign.battalions.player = { faction: ${factionJson}, units: [hq] };
        appData.campaign.battalions.enemy = null;
        globalThis.__repairFirst = repairBattalionHqComposition();
        globalThis.__repairSecond = repairBattalionHqComposition();
    `);
    const result = JSON.parse(s.evalCtx(`JSON.stringify((() => {
        const unit = appData.campaign.opUnits[0];
        return {
            first: globalThis.__repairFirst, second: globalThis.__repairSecond,
            position: [unit.col, unit.row],
            unitFighters: (unit.fighters || []).map(f => ({ name: f.name, hp: f.hp })),
            squads: unit.squads.map(sq => ({
                name: sq.name, templateName: sq.templateName,
                fighters: (sq.fighters || []).map(f => ({ name: f.name, hp: f.hp }))
            }))
        };
    })())`));
    const staff = result.squads.find(sq => sq.templateName === 'Штаб Батальона');
    const recon = result.squads.filter(sq => sq.templateName !== 'Штаб Батальона');
    ok(result.first > 0, `${faction}: старый сейв замечен и исправлен`, JSON.stringify(result));
    ok(result.second === 0, `${faction}: повторная миграция не создаёт дублей`, result.second);
    ok(JSON.stringify(result.position) === '[5,6]', `${faction}: позиция штаба сохранена`, JSON.stringify(result.position));
    ok(!!staff && staff.fighters.length === 15 && new Set(staff.fighters.map(f => f.name)).size === 15,
        `${faction}: после миграции ровно 15 уникальных должностей`, JSON.stringify(staff));
    ok(!!staff && staff.fighters.find(f => f.name === 'Заместитель командира батальона')?.hp === 1,
        `${faction}: состояние бойца при миграции не потеряно`);
    ok(result.unitFighters.length === 15 &&
        JSON.stringify(result.unitFighters.map(f => f.name)) === JSON.stringify(staff.fighters.map(f => f.name)) &&
        result.unitFighters.find(f => f.name === 'Заместитель командира батальона')?.hp === 1,
        `${faction}: отдельная копия личного состава юнита приведена к штабу`, JSON.stringify(result.unitFighters));
    if (faction === 'BeVe') {
        ok(recon.length === 2 && recon.every(sq => sq.fighters.length === 1),
        'BeVe: после миграции разведчики вернулись к своему составу', JSON.stringify(recon));
    } else {
        ok(recon.length === 1 && recon[0].fighters.length === 2 && recon[0].name === 'AL-41 Hidalgo',
        'A.I.R.F.: после миграции Hidalgo остался с водителем и наблюдателем', JSON.stringify(recon));
    }
}

oldSave('BeVe');
oldSave('A.I.R.F.');

console.log(`\nИтог v13.294 (состав штаба): PASS ${pass} · FAIL ${fails.length}`);
if (fails.length) { fails.forEach(f => console.log('   ✗ ' + f)); process.exit(1); }
