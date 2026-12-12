import os, tempfile
p = 'js/hexmaps.js'
s = open(p, encoding='utf-8').read()
def sub(old, new):
    global s
    assert s.count(old) == 1, (s.count(old), old[:120])
    s = s.replace(old, new, 1)

# 1. индекс по гексам с версией + подпись в общем кеше
sub("""const battleSquadHexIndexCache = new WeakMap();
function battleSquadHexGridSignature(grid) {
    const keys = Object.keys(grid);
    let signature = keys.length + '|';
    for (let i = 0; i < keys.length; i++) {
        const cell = grid[keys[i]];
        const own = cell && Array.isArray(cell.squadIds) ? cell.squadIds.length : 0;
        const foes = cell && Array.isArray(cell.enemySquadIds) ? cell.enemySquadIds.length : 0;
        if (own || foes) signature += keys[i] + ':' + own + ':' + foes + ';';
    }
    return signature;
}
function battleSquadHexIndex(grid) {
    const signature = battleSquadHexGridSignature(grid);
    const cached = battleSquadHexIndexCache.get(grid);
    if (cached && cached.signature === signature) return cached;
    const own = new Map(), foes = new Map();
    const keys = Object.keys(grid);
    // Обход с конца: при дублирующей записи побеждает первый найденный ключ,
    // как и в прежнем переборе for..in.
    for (let i = keys.length - 1; i >= 0; i--) {
        const key = keys[i];
        const cell = grid[key];
        if (!cell) continue;
        const [col, row] = String(key).split(',').map(Number);
        const entry = { col, row, key };
        (Array.isArray(cell.squadIds) ? cell.squadIds : []).forEach(id => own.set(id, entry));
        (Array.isArray(cell.enemySquadIds) ? cell.enemySquadIds : []).forEach(id => foes.set(id, entry));
    }
    const index = { signature, own, foes };
    battleSquadHexIndexCache.set(grid, index);
    return index;
}""",
"""const battleSquadHexIndexCache = new WeakMap();
// ⚡ Версия индекса растёт при каждом «промахе» подписи: если отряд переставили
//    с гекса на гекс, не изменив длин составов, подпись осталась бы прежней —
//    версия в ключе подписи заставляет пересобрать индекс и в этом случае.
function battleSquadHexGridSignature(grid) {
    const keys = Object.keys(grid);
    let signature = keys.length + '|';
    for (let i = 0; i < keys.length; i++) {
        const cell = grid[keys[i]];
        const own = cell && Array.isArray(cell.squadIds) ? cell.squadIds.length : 0;
        const foes = cell && Array.isArray(cell.enemySquadIds) ? cell.enemySquadIds.length : 0;
        if (own || foes) signature += keys[i] + ':' + own + ':' + foes + ';';
    }
    return signature;
}
function battleSquadHexIndex(grid) {
    const signature = battleSquadHexGridSignature(grid);
    const cached = battleSquadHexIndexCache.get(grid);
    if (cached && cached.signature === signature) return cached;
    const version = cached ? cached.version + 1 : 1;
    const own = new Map(), foes = new Map();
    const keys = Object.keys(grid);
    // Обход с конца: при дублирующей записи побеждает первый найденный ключ,
    // как и в прежнем переборе for..in.
    for (let i = keys.length - 1; i >= 0; i--) {
        const key = keys[i];
        const cell = grid[key];
        if (!cell) continue;
        const [col, row] = String(key).split(',').map(Number);
        const entry = { col, row, key };
        (Array.isArray(cell.squadIds) ? cell.squadIds : []).forEach(id => own.set(id, entry));
        (Array.isArray(cell.enemySquadIds) ? cell.enemySquadIds : []).forEach(id => foes.set(id, entry));
    }
    const index = { signature, version, own, foes, key: version + '|' + signature };
    battleSquadHexIndexCache.set(grid, index);
    return index;
}""")

# 2. кеш законных целей на один отряд
sub("""function mapActionAvailableTargetsForSide(shooterIdx, actionId, extra, shooterSide) {
    const side = shooterSide === 'enemy' ? 'enemy' : 'player';
    const def = mapActionDefById(actionId);
    if (!def || !appData || !appData.map || !appData.map.grid) return [];
    const targets = side === 'enemy' ? (appData.squads || []) : (appData.map.enemySquads || []);
    return targets.map((squad, idx) => ({ squad, idx, evaluation: mapActionEvalTarget(def, shooterIdx, idx, extra, side) }))
        .filter(item => item.squad && item.evaluation.ok);
}""",
"""// ⚡ v13.256 (тактика п.5): НАБОР ЗАКОННЫХ ЦЕЛЕЙ СЧИТАЕТСЯ ОДИН РАЗ НА ОТРЯД.
//    Поиск выстрела (selectShot) перебирает до восьми действий, и каждое просило
//    полный список целей заново: 40 отрядов × 8 действий × 40 целей — 7712
//    проверок за фазу, каждая перебирала карту. Теперь на один ход отряда
//    (индекс стрелка + индекс отряда) действует кеш: он публикуется из
//    selectShot (mapActionBeginShooterCache) и сбрасывается автоматически,
//    как только меняется сам отряд или действия тратят ОД.
const mapActionTargetCache = new Map();
const MAP_ACTION_TARGET_CACHE_LIMIT = 512;
function mapActionShooterCacheKey(shooterIdx, shooterSide) {
    const side = shooterSide === 'enemy' ? 'enemy' : 'player';
    const list = side === 'enemy' ? ((appData && appData.map && appData.map.enemySquads) || []) : ((appData && appData.squads) || []);
    const squad = list[shooterIdx];
    if (!squad) return null;
    const grid = appData && appData.map && appData.map.grid;
    const index = grid ? battleSquadHexIndex(grid) : null;
    return side + '|' + shooterIdx + '|' + (Number(squad.tacticalAP) || 0) + '|' +
        (index ? index.key : '') + '|' + (Array.isArray(squad.crewInstances) ? squad.crewInstances.length : 0) +
        '|' + (Number(squad.grenades) || 0) + '|' + (Number(squad.panzerblindeCharges) || 0);
}
// Публикует «текущий стрелок» на время выбора действия. Возвращает функцию
// восстановления прежнего значения — вызывающий обязан её вызвать.
let mapActionShooterScope = null;
function mapActionBeginShooterCache(shooterIdx, shooterSide) {
    const previous = mapActionShooterScope;
    const side = shooterSide === 'enemy' ? 'enemy' : 'player';
    mapActionShooterScope = { side, idx: Number(shooterIdx) };
    return function restoreShooterCache() { mapActionShooterScope = previous; };
}
function mapActionClearTargetCache() {
    mapActionTargetCache.clear();
}
function mapActionAvailableTargetsForSide(shooterIdx, actionId, extra, shooterSide) {
    const side = shooterSide === 'enemy' ? 'enemy' : 'player';
    const def = mapActionDefById(actionId);
    if (!def || !appData || !appData.map || !appData.map.grid) return [];
    const targets = side === 'enemy' ? (appData.squads || []) : (appData.map.enemySquads || []);
    const cacheable = !mapActionShooterScope || (mapActionShooterScope.side === side && mapActionShooterScope.idx === Number(shooterIdx));
    const key = cacheable ? mapActionShooterCacheKey(shooterIdx, side) : null;
    if (key) {
        const cached = mapActionTargetCache.get(key);
        if (cached && cached[actionId]) return cached[actionId];
        const result = targets.map((squad, idx) => ({ squad, idx, evaluation: mapActionEvalTarget(def, shooterIdx, idx, extra, side) }))
            .filter(item => item.squad && item.evaluation.ok);
        const bucket = cached || {};
        bucket[actionId] = result;
        if (!cached) {
            mapActionTargetCache.set(key, bucket);
            if (mapActionTargetCache.size > MAP_ACTION_TARGET_CACHE_LIMIT) {
                const oldest = mapActionTargetCache.keys().next().value;
                mapActionTargetCache.delete(oldest);
            }
        }
        return result;
    }
    return targets.map((squad, idx) => ({ squad, idx, evaluation: mapActionEvalTarget(def, shooterIdx, idx, extra, side) }))
        .filter(item => item.squad && item.evaluation.ok);
}""")

# 3. getTacticalCoverInfoForSquad берёт позицию цели из индекса
sub("""function getTacticalCoverInfoForSquad(grid, targetIdx, targetSide) {
    targetSide = targetSide === 'player' ? 'player' : 'enemy';
    const pos = getBattleSquadHex(grid, targetIdx, targetSide === 'enemy');
    if (!pos) return null;
    const cell = grid[pos.key];""",
"""function getTacticalCoverInfoForSquad(grid, targetIdx, targetSide) {
    targetSide = targetSide === 'player' ? 'player' : 'enemy';
    const pos = getBattleSquadHex(grid, targetIdx, targetSide === 'enemy');
    if (!pos) return null;
    const cell = grid[pos.key];
    // ⚡ v13.256 (тактика п.5): стоящий в поле отряд не требует перебора леса —
    //    оценка укрытия 0 для травы, дороги и прочих открытых типов.
    if (cell && !isForestHexType(cell.type) && !(Number(cell.level) > 0)) {
        const openMod = getTacticalCoverMod(cell.type);
        if (!openMod) return { mod: 0, cover: 0 };
    }""")

d = os.path.dirname(os.path.abspath(p))
fd, tmp = tempfile.mkstemp(dir=d, prefix='.tmp_')
with os.fdopen(fd, 'w', encoding='utf-8') as f:
    f.write(s)
os.replace(tmp, p)
print('written', len(s))
