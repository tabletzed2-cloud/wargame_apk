// ⚡ BUILD-МАРКЕР: v13.319
// Separate online battle: lobby transactions + the existing tactical merge/damage engine.
// Client role checks are UX/concurrency guarantees, not a replacement for server authentication.
function onlineStandaloneRoom(room) {
    room = room || (typeof ONLINE !== 'undefined' && ONLINE.match);
    return !!(room && room.gameMode === 'battle');
}
function onlineStandaloneSession() { return !!appData.campaign?.standaloneOnline; }
function onlineStandaloneCanDraft() {
    // ⚡ v13.277 (п.2): состав/карточки редактируются и в лобби, и на этапе
    //    выбора юнитов ПОСЛЕ готовности (статус 'selecting'). Публикация карты
    //    остаётся только в лобби неготового хоста (см. onlineStandalonePublishTerrain).
    return onlineStandaloneSession() && onlineStandaloneRoom() && ONLINE.code === appData.campaign.online?.code &&
        ['lobby', 'selecting'].includes(ONLINE.match.status) && !appData.currentBattleId && !!onlineMe()?.faction;
}
function onlineGameModeControl(room,host) {
    return `<label>Тип игры ${host?'':'(выбирает хост)'}: <select id="onlineGameMode" ${host?'':'disabled'} onchange="onlineSetGameMode(this.value)"><option value="campaign" ${!onlineStandaloneRoom(room)?'selected':''}>Кампания</option><option value="battle" ${onlineStandaloneRoom(room)?'selected':''}>Отдельный бой</option></select></label>`;
}
async function onlineStandaloneTransaction(change) {
    const ref=ONLINE.docRef, role=ONLINE.role, id=ONLINE.playerId;
    if (!ref || !ONLINE.db || !['p1','p2'].includes(role)) throw Error('Нет соединения с комнатой');
    return ONLINE.db.runTransaction(async tx=>{
        const snap=await tx.get(ref);
        if (ONLINE.docRef!==ref || ONLINE.role!==role || !snap.exists) throw Error('Комната изменилась');
        const room=snap.data();
        if (room.players?.[role]?.id!==id) throw Error('Место игрока больше не принадлежит этому клиенту');
        return change(room,role,patch=>tx.update(ref,patch));
    });
}
async function onlineStandaloneAttempt(action) {
    try { return await action(); }
    catch(error) { log('🌐 '+error.message); alert(error.message); return false; }
}
function onlineStandaloneResetReady() { return {'players.p1.ready':false,'players.p2.ready':false}; }
async function onlineSetGameMode(mode) {
    if (!['campaign','battle'].includes(mode)) return false;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if (role!=='p1' || room.status!=='lobby') throw Error('Тип игры меняет только хост до начала матча');
        if ((room.gameMode || 'campaign')===mode) return true;
        const patch={gameMode:mode,'players.p1.ready':false,'players.p1.battleDraft':null,'players.p1.draftReady':false,'players.p1.mapReady':false,draftStage:null};
        if (room.players.p2) Object.assign(patch,{'players.p2.ready':false,'players.p2.battleDraft':null,'players.p2.draftReady':false,'players.p2.mapReady':false});
        if (mode==='battle') patch.battleSetup={revision:1,attackerRole:'p1',entryDir:'W',startTime:840,terrainJson:null,terrainRevision:0};
        update(patch); return true;
    }));
}
function onlineStandaloneValidateDraft(draft,faction) {
    if (!draft || draft.version!==1 || !Array.isArray(draft.units) || !draft.units.length) throw Error('Добавьте хотя бы один взвод / группу');
    const owners=new Set(),names=new Set(),copies=new Map();
    draft.units.forEach(unit=>{
        if (!unit || !unit.name || owners.has(unit.name) || !Array.isArray(unit.squads) || !unit.squads.length) throw Error('Некорректные группы состава');
        owners.add(unit.name);
        unit.squads.forEach(s=>{
            if (!s || !s.name || names.has(s.name) || s.faction!==faction || s.opUnitName!==unit.name || !Array.isArray(s.fighters) || !s.fighters.some(f=>f && f.hp>0)) throw Error('Состав должен содержать только свои живые отряды с уникальными именами');
            names.add(s.name);
        });
        if (isCardSelectableOpUnit(unit) && !unit.cardSelection?.done) throw Error('Закрепите карточки каждого взвода (можно закрепить пустой выбор)');
        (unit.cardSelection?.cards || []).forEach(card=>{
            if (!card || !card.name) throw Error('Некорректное назначение карточек');
            if (card.type!=='negative') {copies.set(card.name,(copies.get(card.name)||0)+1);if(copies.get(card.name)>3)throw Error('Бонусная карта выдана более трёх раз');}
        });
    });
    return draft;
}
async function onlineStandaloneSetFaction(faction) {
    if (!['BeVe','A.I.R.F.'].includes(faction)) return false;
    if (onlineStandaloneSession() && appData.squads.length && faction!==onlineMe()?.faction && !confirm('Смена фракции очистит ваш состав и карточки. Продолжить?')) return false;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if (!onlineStandaloneRoom(room) || room.status!=='lobby') throw Error('Фракция уже закреплена');
        const opp=role==='p1'?'p2':'p1';
        if(room.players[opp]?.faction===faction)throw Error('У игроков должны быть разные фракции');
        update({['players.'+role+'.faction']:faction,['players.'+role+'.ready']:false,['players.'+role+'.battleDraft']:null,['players.'+role+'.draftReady']:false,['players.'+role+'.mapReady']:false});return true;
    }));
}
async function onlineStandaloneSetConfig(field,value) {
    // ⚡ v13.281: startTime — время суток боя в минутах (0..1439); хост
    //    выбирает его в лобби, иначе isNightTime() по нулевым часам давал
    //    «всегда ночь» (обзор/точность/бинокль — как ночью) без выбора.
    if (!['attackerRole','entryDir','startTime'].includes(field)) return false;
    if (field==='attackerRole') { if(!['p1','p2'].includes(value)) return false; }
    else if (field==='entryDir') { if(!PLACEMENT_DIRS.includes(value)) return false; }
    else { const t=Number(value); if(!Number.isFinite(t)||t<0||t>=1440) return false; value=Math.round(t); }
    const done=await onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        // ⚡ v13.295 (п.1): обстановку можно менять не только в лобби, но и на
        //    этапах подготовки (юниты/карта) — до расстановки. В лобби растёт
        //    ревизия и сбрасывается готовность (как раньше); на этапах
        //    подготовки ревизия НЕ растёт (составы остаются действительными),
        //    сбрасывается только подтверждение карты обеих сторон.
        // ⚡ v13.301 (п.1): то же — на шаге РАССТАНОВКИ ('placing'): бой на
        //    обоих клиентах пересоздаётся с новым battleId (механизм mismatch
        //    в onlineStandaloneOnSnapshot), расстановка сбрасывается.
        if(role!=='p1' || !onlineStandaloneRoom(room) || !['lobby','selecting','placing'].includes(room.status))throw Error('Обстановку задаёт только хост до начала боя');
        const setup={...room.battleSetup,[field]:value};
        const patch={};
        if(room.status==='lobby'){
            setup.revision=(room.battleSetup?.revision || 0)+1;
            patch['players.p1.ready']=false;if(room.players.p2)patch['players.p2.ready']=false;
        }else if(room.status==='placing'){
            patch.battleId=Math.max(Date.now(),(Number(room.battleId)||0)+1);
            patch['players.p1.placementReady']=false;if(room.players.p2)patch['players.p2.placementReady']=false;
            patch['players.p1.drawAccepted']=false;if(room.players.p2)patch['players.p2.drawAccepted']=false;
        }else{
            patch['players.p1.mapReady']=false;if(room.players.p2)patch['players.p2.mapReady']=false;
        }
        patch.battleSetup=setup;
        update(patch);return true;
    }));
    // На этапе расстановки локальный бой устарел ровно в момент транзакции —
    // обрабатываем снимок сразу, не дожидаясь Firestore-эха.
    if(done && ONLINE.match && ONLINE.match.status==='placing'){
        try{if(typeof onlineStandaloneOnSnapshot==='function')onlineStandaloneOnSnapshot();}catch(e){}
    }
    return done;
}
// ⚡ v13.301 (пп.1–2): единый блок «кто атакует / вход атакующего (зона
//    размещения) / время» для шагов юнитов и расстановки. Хост меняет,
//    гость видит только текущие значения.
function onlineStandaloneSetupControlsHtml(setup,host,suffix) {
    setup=setup||{};
    const atkLabel=setup.attackerRole==='p2'?'Гость':'Хост';
    const entryLabel=PLACEMENT_DIR_LABELS[setup.entryDir]||setup.entryDir||'—';
    const timeLabel=Number(setup.startTime??840)===60?'ночь (01:00)':'день (14:00)';
    if(!host) return `<p class="standalone-wizard-muted">Атакует: ${atkLabel} · вход атакующего (зона размещения): ${entryLabel} · время: ${timeLabel}. Обстановку задаёт хост.</p>`;
    return `<p><label>Атакует: <select id="onlineBattleAttacker${suffix}" onchange="onlineStandaloneSetConfig('attackerRole',this.value)"><option value="p1" ${setup.attackerRole!=='p2'?'selected':''}>Хост</option><option value="p2" ${setup.attackerRole==='p2'?'selected':''}>Гость</option></select></label>
    <label>Вход атакующего (зона размещения): <select id="onlineBattleEntry${suffix}" onchange="onlineStandaloneSetConfig('entryDir',this.value)">${PLACEMENT_DIRS.map(d=>`<option value="${d}" ${setup.entryDir===d?'selected':''}>${PLACEMENT_DIR_LABELS[d]}</option>`).join('')}</select></label>
    <label>Время суток: <select id="onlineBattleTime${suffix}" onchange="onlineStandaloneSetConfig('startTime',this.value)" title="Ночь: −1 точность и меньший обзор; осветительная ракета снимает штраф на 1 ход"><option value="840" ${Number(setup.startTime??840)===840?'selected':''}>☀️ День · 14:00</option><option value="60" ${Number(setup.startTime??840)===60?'selected':''}>🌙 Ночь · 01:00</option></select></label></p>`;
}
function onlineStandaloneTerrainPayload(map) {
    const grid={};
    Object.entries(map.grid || {}).forEach(([key,cell])=>{
        const parts=key.split(',').map(Number);
        if(!/^\d+,\d+$/.test(key)||parts.some(n=>n<0||n>=60)||!cell||typeof cell!=='object')throw Error('Некорректная сетка карты');
        grid[key]={};
        ['type','types','level','variant','rotation','road','roads','markers'].forEach(field=>{if(cell[field]!==undefined)grid[key][field]=deepCloneGameData(cell[field]);});
        grid[key].squadIds=[];grid[key].enemySquadIds=[];
    });
    if(!Object.keys(grid).length)throw Error('Выберите карту');
    return {grid,baseHexSize:map.baseHexSize || 45,zoomLevel:1,terrainFile:map.terrainFile || 'Карта хоста'};
}
async function onlineStandalonePublishTerrain() {
    if(!standaloneMapEditable())return false;
    const payload=onlineStandaloneTerrainPayload(appData.map),terrainJson=JSON.stringify(payload);
    if(new TextEncoder().encode(terrainJson).length>210000){alert('Карта превышает доступный размер сетевой комнаты. Уменьшите карту или число меток.');return false;}
    const accepted=await onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(role!=='p1'||!onlineStandaloneRoom(room))throw Error('Карту редактирует только хост');
        // ⚡ v13.278: карта публикуется в лобби (до готовности) и на этапе карты
        //    ПОСЛЕ отправки составов. На этапе карты ревизия обстановки НЕ
        //    меняется — отправленные составы остаются действительными.
        const atMapStage=room.status==='selecting'&&room.draftStage==='map';
        if(!(room.status==='lobby'||atMapStage))throw Error('Карту меняют только до начала боя');
        if(room.status==='lobby'&&room.players.p1.ready)throw Error('Карту редактирует только неготовый хост до боя');
        const setup={...room.battleSetup,terrainJson,terrainRevision:(room.battleSetup?.terrainRevision||0)+1};
        const patch={battleSetup:setup};
        if(room.status==='lobby'){
            setup.revision=(room.battleSetup?.revision||0)+1;
            patch['players.p1.ready']=false;
            if(room.players.p2)patch['players.p2.ready']=false;
        }else{
            // Изменение карты на этапе карты сбрасывает готовность обеих сторон.
            patch['players.p1.mapReady']=false;
            if(room.players.p2)patch['players.p2.mapReady']=false;
        }
        update(patch);return true;
    }));
    if(accepted){appData.onlineStandalone.terrainDirty=false;appData.onlineStandalone.localTerrainJson=terrainJson;saveData();onlineStandaloneRenderPanel();}
    return accepted;
}
function onlineStandaloneTerrainChanged() {
    if(onlineStandaloneSession() && !appData.currentBattleId && ONLINE.role==='p1'){
        appData.onlineStandalone.terrainDirty=true;onlineStandaloneRenderPanel();
        onlineStandaloneScheduleTerrainPublish();
    }
}
let __onlineTerrainPublishTimer=null;
// ⚡ v13.278: гость видит карту хоста на своём экране — правки публикуются
//    с небольшой задержкой (и всегда — при выходе из режима правки и по «Готов»).
// ⚡ v13.301 (п.2): карта выбирается и публикуется также из ЛОББИ (хост
//    открывает подготовку кнопкой «🗺️ Выбрать карту боя» до готовности).
function onlineStandaloneScheduleTerrainPublish(){
    try{
        if(!onlineStandaloneSession()||ONLINE.role!=='p1')return;
        const m=ONLINE.match;
        if(!m||!(m.status==='lobby'||(m.status==='selecting'&&m.draftStage==='map')))return;
        if(__onlineTerrainPublishTimer)clearTimeout(__onlineTerrainPublishTimer);
        __onlineTerrainPublishTimer=setTimeout(()=>{__onlineTerrainPublishTimer=null;onlineStandalonePublishTerrain();},1200);
    }catch(e){}
}
async function onlineStandaloneSetReady(ready) {
    // ⚡ v13.278: готовность = подтверждение НАСТРОЕК (режим, фракции, сторона
    //    атаки). После готовности обеих — этап выбора юнитов ('selecting'),
    //    затем этап карты (draftStage='map'), затем расстановка.
    if(!onlineStandaloneSession() && !onlineStandaloneEnsureSession()){alert('Сначала выберите свою фракцию.');return false;}
    // Страховка: сессия (и бэкап состояния) переживают перезагрузку страницы.
    try{saveData();}catch(e){}
    if(ready && !onlineStandaloneCanDraft()){
        // Никаких «молчаливых» отказов: игрок должен видеть причину.
        const why=!onlineMe()?.faction?'сначала выберите фракцию'
            :(ONLINE.match&&!['lobby','selecting'].includes(ONLINE.match.status)?'подготовка уже закончена'
            :(appData.currentBattleId?'уже идёт бой':'комната не готова'));
        alert('Готовность сейчас недоступна: '+why+'.');
        return false;
    }
    const expectedRevision=ONLINE.match.battleSetup?.revision;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||!['lobby','selecting'].includes(room.status))throw Error('Подготовка уже закончена');
        const patch={['players.'+role+'.ready']:!!ready};
        if(!ready){
            // Снятие готовности возвращает в лобби и стирает этапы подготовки.
            if(room.status==='selecting'){
                patch.status='lobby';
                patch.draftStage=null;
                patch['players.p1.ready']=false;patch['players.p2.ready']=false;
                patch['players.p1.battleDraft']=null;patch['players.p2.battleDraft']=null;
                patch['players.p1.draftReady']=false;patch['players.p2.draftReady']=false;
                patch['players.p1.mapReady']=false;patch['players.p2.mapReady']=false;
            }
            update(patch);return true;
        }
        if(room.status==='lobby'){
            if(room.battleSetup?.revision!==expectedRevision)throw Error('Обстановка изменилась. Проверьте настройки и повторите готовность');
            const me=room.players[role],opp=room.players[role==='p1'?'p2':'p1'];
            if(!me.faction || (opp && me.faction===opp.faction))throw Error('У игроков должны быть разные фракции');
            if(opp?.ready){patch.status='selecting';patch.draftStage='units';}
        }
        update(patch);return true;
    }));
}
// ⚡ v13.278: этап «меню выбора юнитов» — после готовности обеих сторон
//    каждый игрок собирает взводы и распределяет карточки, затем отправляет
//    состав. Когда оба отправили — комната переходит к этапу КАРТЫ
//    (draftStage='map'): хост выбирает и правит карту, гость её видит.
async function onlineStandaloneSubmitDraft() {
    if(!onlineStandaloneSession()) {alert('Сначала откройте конструктор и выберите состав.');return false;}
    if(!onlineStandaloneCanDraft()){alert('Отправить состав сейчас нельзя: комната не готова к этому этапу.');return false;}
    let draftJson=null;
    try {
        const units=deepCloneGameData(battleBuilderUnits('player'));
        onlineStandaloneValidateDraft({version:1,units},onlineMe().faction);
        draftJson=JSON.stringify({version:1,units,revision:ONLINE.match.battleSetup?.revision});
        if(new TextEncoder().encode(draftJson).length>210000)throw Error('Состав превышает доступный размер сетевой комнаты. Удалите часть групп.');
    }catch(error){alert(error.message);return false;}
    const expectedRevision=ONLINE.match.battleSetup?.revision;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||room.status!=='selecting'||room.draftStage!=='units')throw Error('Отправлять состав можно только на этапе выбора юнитов');
        if(room.battleSetup?.revision!==expectedRevision)throw Error('Обстановка изменилась — снимите готовность и настройте заново');
        const me=room.players[role],opp=room.players[role==='p1'?'p2':'p1'];
        onlineStandaloneValidateDraft(JSON.parse(draftJson),me.faction);
        const patch={['players.'+role+'.battleDraft']:draftJson,['players.'+role+'.draftReady']:true};
        if(opp?.draftReady && opp.battleDraft){
            const other=JSON.parse(opp.battleDraft);
            onlineStandaloneValidateDraft(other,opp.faction);
            if(other.revision!==expectedRevision)throw Error('Противнику нужно подтвердить новую обстановку');
            // Оба собрали отряды → этап карты (выбор и правка карты — у хоста).
            patch.draftStage='map';
        }
        update(patch);return true;
    }));
}
// ⚡ v13.278: этап карты. Хост подтверждает готовность вместе с публикацией
//    текущей карты; когда оба подтвердили — комната переходит в 'placing'.
async function onlineStandaloneSetMapReady() {
    if(!onlineStandaloneSession()){alert('Сначала завершите выбор юнитов — сессия боя ещё не создана.');return false;}
    let payloadJson=null;
    if(ONLINE.role==='p1'){
        try{
            payloadJson=JSON.stringify(onlineStandaloneTerrainPayload(appData.map));
        }catch(error){alert(error.message);return false;}
        if(new TextEncoder().encode(payloadJson).length>210000){alert('Карта превышает доступный размер сетевой комнаты. Уменьшите карту или число меток.');return false;}
    }
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||room.status!=='selecting'||room.draftStage!=='map')throw Error('Этап карты уже закончен');
        const me=room.players[role],opp=room.players[role==='p1'?'p2':'p1'];
        if(!me.draftReady||!me.battleDraft)throw Error('Сначала отправьте свой состав');
        if(!opp?.draftReady||!opp.battleDraft)throw Error('Ждём, пока противник отправит состав');
        const patch={['players.'+role+'.mapReady']:true};
        if(role==='p1'){
            if(!room.battleSetup?.terrainJson && !payloadJson)throw Error('Выберите карту');
            if(payloadJson && payloadJson!==room.battleSetup?.terrainJson){
                // Новая карта: ревизия обстановки не меняется (составы в силе),
                // но готовность обеих сторон сбрасывается — карта увидена заново.
                patch.battleSetup={...room.battleSetup,terrainJson:payloadJson,terrainRevision:(room.battleSetup?.terrainRevision||0)+1};
                patch['players.p1.mapReady']=false;
                if(room.players.p2)patch['players.p2.mapReady']=false;
                patch['players.'+role+'.mapReady']=true;
            }
        }else if(!room.battleSetup?.terrainJson)throw Error('Хост ещё не выбрал карту');
        const p1Ready=patch['players.p1.mapReady']!==undefined?patch['players.p1.mapReady']:!!room.players.p1.mapReady;
        const p2Ready=patch['players.p2.mapReady']!==undefined?patch['players.p2.mapReady']:!!room.players.p2?.mapReady;
        if(p1Ready&&p2Ready){
            const expectedRevision=room.battleSetup?.revision;
            ['p1','p2'].forEach(r=>{
                const draft=JSON.parse(room.players[r].battleDraft);
                onlineStandaloneValidateDraft(draft,room.players[r].faction);
                if(draft.revision!==expectedRevision)throw Error('Противнику нужно подтвердить новую обстановку');
            });
            if(!(room.battleSetup?.terrainJson||payloadJson))throw Error('Выберите карту');
            patch.status='placing';patch.battleId=Date.now();
            patch['players.p1.placementReady']=false;patch['players.p2.placementReady']=false;
        }
        update(patch);return true;
    }));
}
async function onlineStandaloneSetPlacementReady(ready=true) {
    if(!onlineStandaloneSession() || !onlineStandaloneRoom()) return false;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room) || !['placing','playing'].includes(room.status)) throw Error('Этап расстановки уже закончен');
        const other=role==='p1'?'p2':'p1';
        const mine=!!ready, theirs=!!room.players[other]?.placementReady;
        const patch={['players.'+role+'.placementReady']:mine};
        if(mine && theirs && room.status==='placing') patch.status='playing';
        update(patch);return true;
    }));
}
// ⚡ v13.278: «← Юниты» — оба игрока возвращаются к составу; готовности
//    этапов юнитов и карты сбрасываются, отправленные копии сохраняются.
async function onlineStandaloneBackToUnits() {
    if(!onlineStandaloneSession())return false;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||room.status!=='selecting'||room.draftStage!=='map')throw Error('Возврат возможен только с этапа карты');
        update({draftStage:'units',
            'players.p1.draftReady':false,'players.p2.draftReady':false,
            'players.p1.mapReady':false,'players.p2.mapReady':false});
        return true;
    }));
}
function onlineStandaloneRestoreOffline() {
    if(!onlineStandaloneSession())return;
    onlineLeaveCurrentRoom();
    const backup=appData.onlineStandaloneBackup;
    if(backup){
        Object.assign(appData,deepCloneGameData(backup.data));actionPoints=deepCloneGameData(backup.actionPoints);currentTurn=backup.currentTurn;selectedFaction=backup.selectedFaction;inStandaloneBattle=backup.inStandaloneBattle;
    }else{appData.campaign={active:false,online:false,opUnits:[],enemyOpUnits:[],activeBattles:[]};appData.currentBattleId=null;}
    delete appData.onlineStandalone;delete appData.onlineStandaloneBackup;
    currentSquad=null;currentSquadIndex=-1;saveData();
}
// ⚡ v13.281 (автосброс данных онлайн-игры): при закрытии комнаты хостом,
//    выходе гостя или создании/входе в НОВУЮ комнату локальные данные
//    отдельного онлайн-боя стираются — иначе оба видят «продолжается
//    прошлый бой». Кампейн-онлайн не трогаем.
function onlineStandaloneResetLocalData() {
    const isStandalone=(typeof onlineStandaloneSession==='function'&&onlineStandaloneSession())
        ||!!(typeof appData!=='undefined'&&appData&&appData.onlineStandalone);
    if(!isStandalone)return;
    try{
        if(typeof onlineStandaloneSession==='function'&&onlineStandaloneSession()){
            onlineStandaloneRestoreOffline();
            return;
        }
    }catch(e){console.warn('onlineStandaloneRestoreOffline:',e);}
    try{
        // сессии нет, но остатки боя могли остаться
        if(appData.campaign){appData.campaign.standaloneOnline=false;appData.campaign.online=false;appData.campaign.activeBattles=[];}
        appData.currentBattleId=null;
        delete appData.onlineStandalone;
        delete appData.onlineStandaloneBackup;
        saveData();
    }catch(e){console.warn('online reset leftovers:',e);}
}
function onlineStandaloneRoomClose() {
    // хост закрывает комнату: удаляем документ комнаты и сбрасываем данные
    if(!onlineStandaloneRoom()||ONLINE.role!=='p1')return;
    if(typeof confirm==='function'&&!confirm('Закрыть комнату? Локальные данные онлайн-боя будут сброшены.'))return;
    const ref=ONLINE.docRef;
    try{onlineStandaloneResetLocalData();}catch(e){console.warn('reset:',e);}
    if(ref){try{const p=ref.delete();if(p&&p.catch)p.catch(e=>console.warn('room delete:',e));}catch(e){}}
    try{openOnlineMenu();}catch(e){}
}
function onlineStandaloneRoomLeave() {
    // гость уходит из комнаты: локальные данные сбрасываются, комната остаётся хосту
    if(!onlineStandaloneRoom()||ONLINE.role==='p1')return;
    if(typeof confirm==='function'&&!confirm('Выйти из комнаты? Локальные данные онлайн-боя будут сброшены.'))return;
    try{onlineStandaloneResetLocalData();}catch(e){console.warn('reset:',e);}
    try{openOnlineMenu();}catch(e){}
}
function onlineStandaloneEnsureSession() {
    if(!onlineStandaloneRoom() || !onlineMe()?.faction)return false;
    if(onlineStandaloneSession())return appData.campaign.online.code===ONLINE.code;
    const keys=['campaign','squads','map','currentBattleId','_battleBuilder','activeCards','modifiers','currentTime','currentTurn'];
    const data={};keys.forEach(key=>{data[key]=deepCloneGameData(appData[key]===undefined?null:appData[key]);});
    appData.onlineStandaloneBackup={data,actionPoints:deepCloneGameData(actionPoints),currentTurn,selectedFaction,inStandaloneBattle};
    appData.campaign={active:true,standaloneOnline:true,online:{code:ONLINE.code,role:ONLINE.role,playerId:ONLINE.playerId},opUnits:[],enemyOpUnits:[],activeBattles:[],currentTurn:1};
    // ⚡ v13.281: время суток боя — из battleSetup (хост выбирает в лобби),
    //    по умолчанию день 14:00. Раньше время не задавалось вовсе:
    //    isNightTime() по нулевым/протухшим часам включал «Ночь» — обзор,
    //    точность и бинокль шли «как ночью» без возможности выбора.
    const stStart=Number(ONLINE.match.battleSetup&&ONLINE.match.battleSetup.startTime);
    const startMin=Number.isFinite(stStart)&&stStart>=0&&stStart<1440?Math.round(stStart):840;
    appData.currentTime=startMin;
    appData.campaign.currentTime=startMin;
    appData.campaign.opTurnStartTime=startMin;
    appData.onlineStandalone={code:ONLINE.code,faction:onlineMe().faction,terrainRevision:0};
    appData.squads=[];appData.map={grid:{},enemySquads:[],centers:[],baseHexSize:30,zoomLevel:1,mode:'view'};
    appData._battleBuilder={player:[],enemy:[],serial:0};appData.activeCards=[];appData.modifiers=[];
    appData.currentBattleId=null;currentSquad=null;currentSquadIndex=-1;actionPoints={};currentTurn=1;appData.currentTurn=1;
    appData._tacticalMoraleStandaloneBattleId='online-'+ONLINE.code;selectedFaction=onlineMe().faction;inStandaloneBattle=true;ONLINE.started=true;
    TACTICAL_MAP_SIZE=20;initMap();return true;
}
function onlineStandaloneApplySetup() {
    const state=appData.onlineStandalone,setup=ONLINE.match.battleSetup;
    if(!state || !setup || appData.currentBattleId)return;
    const me=onlineMe();
    if(state.faction!==me.faction){
        state.faction=me.faction;appData.squads=[];appData._battleBuilder={player:[],enemy:[],serial:0};appData.activeCards=[];actionPoints={};
        Object.values(appData.map.grid).forEach(cell=>{cell.squadIds=[];});selectedFaction=me.faction;
    }
    // ⚡ v13.278: карта на этапе карты публикуется отдельной ревизией
    //    (terrainRevision) — ревизия обстановки (revision) отвечает только за
    //    фракции/сторону атаки и не сбрасывает отправленные составы.
    const terrainRevision=setup.terrainRevision??setup.revision;
    if(setup.terrainJson && state.terrainRevision!==terrainRevision){
        // A host's unsubmitted edits / own published map / active edit session
        // are not overwritten by a harmless snapshot.
        if(ONLINE.role!=='p1' || (!state.terrainDirty && state.localTerrainJson!==setup.terrainJson && appData.map?.mode!=='edit')){
            const map=JSON.parse(setup.terrainJson);onlineStandaloneTerrainPayload(map);
            appData.map={...map,grid:deepCloneGameData(map.grid),enemySquads:[],centers:[],mode:'view'};
            TACTICAL_MAP_SIZE=Math.max(...Object.keys(map.grid).flatMap(k=>k.split(',').map(Number)))+1;
            appData.squads.forEach(s=>{delete s.hexPos;});initMap();state.localTerrainJson=setup.terrainJson;
        }
        state.terrainRevision=terrainRevision;
    }
}
function onlineStandaloneOpenPreparation() {
    if(!onlineStandaloneEnsureSession()) {alert('Сначала выберите свою фракцию.');return false;}
    // ⚡ v13.277 (п.2): меню выбора юнитов открывается и на этапе 'selecting'
    //    (после готовности), и в лобби (настройка до готовности).
    if(!['lobby','selecting'].includes(ONLINE.match.status))return onlineStandaloneOpenBattle();
    onlineStandaloneApplySetup();document.getElementById('onlineModal').style.display='none';showOnlyAppScreen('battleApp');
    inStandaloneBattle=true;appData.currentBattleId=null;
    document.getElementById('standaloneSetupPanel').style.display='none';document.getElementById('legacyBattleRoster').hidden=true;
    document.getElementById('standalonePrepPanel').style.display='';
    openTab(null,'battleTab');renderBattleBuilder();renderSquadSelector();updateUI();onlineStandaloneRenderPanel();saveData();return true;
}
function onlineStandaloneShowLobby() {
    saveData();showOnlyAppScreen('mainMenu');document.getElementById('mainMenu').style.display='none';
    document.getElementById('onlineModal').style.display='block';onlineBody('<div id="onlineLobbyBox"></div>');renderOnlineLobby();
}
function onlineStandaloneResume() {
    if(!onlineEnsureSubscribed())return false;
    if(!ONLINE.match){
        // ⚡ v13.296 (п.7): снимок комнаты после восстановления ещё не дошёл —
        //    честно показываем «подключение», а не пустое окно лобби.
        onlineStandaloneShowLobby();
        try{const lb=document.getElementById('onlineLobbyBox');if(lb&&!lb.innerHTML.trim())lb.innerHTML='<p>⏳ Подключение к комнате… Если это затянулось дольше пары секунд — проверьте сеть и нажмите кнопку входа ещё раз.</p>';}catch(e){}
        return true;
    }
    // ⚡ v13.278: лобби — экран комнаты (настройки + готовность); конструктор
    //    состава открывается только на этапе выбора юнитов.
    if(ONLINE.match.status==='lobby'){onlineStandaloneShowLobby();return true;}
    return ONLINE.match.status==='selecting'?onlineStandaloneOpenPreparation():onlineStandaloneOpenBattle();
}
function onlineStandaloneRenderLobby() {
    if(!onlineStandaloneRoom())return false;
    const room=ONLINE.match,me=onlineMe(),opp=onlineOppData(),host=ONLINE.role==='p1';
    const box=document.getElementById('onlineLobbyBox');if(!box)return true;
    // ⚡ v13.316 (онлайн п.4): наблюдатель — read-only лобби и кнопка боя.
    if(ONLINE.role==='spectator'){
        const specCount=onlineSpectatorOnlineCount(room);
        box.innerHTML=`<h3>👁 Наблюдатель · отдельный бой · ${onlineEscape(room.code)}</h3>
        <p>Статус: ${onlineEscape(room.status)} · Наблюдателей в комнате: ${specCount}</p>
        ${room.status==='finished'?'<p>'+onlineStandaloneResultText(room)+' — бой завершён.</p>':''}
        <p style="color:#aaa;">Вы смотрите бой со стороны и не влияете на ход игры: боевые действия отключены, видна синхронизированная копия поля боя.</p>
        <button onclick="onlineSpectatorOpenBattle()">👁 Смотреть бой</button>
        <button onclick="onlineSpectatorLeave()">🚪 Покинуть комнату наблюдателем</button>`;
        return true;
    }
    if(!me)return true;
    const setup=room.battleSetup || {};
    const options=['BeVe','A.I.R.F.'].map(f=>`<option value="${f}" ${me.faction===f?'selected':''} ${opp?.faction===f?'disabled':''}>${f}</option>`).join('');
    // ⚡ v13.281: честная строка готовности на расстановке/в бою — флаги
    //    лобби (me.ready/opp.ready) во время placing не обновляются и
    //    писали «оба готовы», хотя панель показывала «ждём противника».
    const placingReady=['placing','playing'].includes(room.status)?(()=>{
        const b=(typeof getTacticalBattleRecord==='function')?getTacticalBattleRecord():null;
        const e=(room.state||{})[ONLINE.role==='p1'?'p2':'p1'];
        const oe=e&&e.battles?e.battles[onlineBattleKey('0,0')]:null;
        return {mine:!!(b&&b.placement&&b.placement.playerReady),theirs:!!(oe&&oe.placed)};
    })():null;
    // ⚡ v13.281: выход из комнаты со сбросом локальных данных онлайн-боя —
    //    без него новая комната стартует с «продолжается прошлый бой».
    const roomExitBtn=`<div style="display:grid; gap:6px; width:100%; margin-top:8px;">
        ${host?`<button onclick="onlineStandaloneRoomClose()" style="background:#3b1d1d; border-color:#573030; color:#ffb4b4;">🔒 Закрыть комнату — данные боя сбросятся</button>`:`<button onclick="onlineStandaloneRoomLeave()" style="background:#3b1d1d; border-color:#573030; color:#ffb4b4;">🚪 Выйти из комнаты — данные боя сбросятся</button>`}
    </div>`;
    // ⚡ v13.278: экран комнаты — настройки и готовность. После готовности
    //    обеих начинается этап юнитов, затем этап карты, затем расстановка.
    const stageLabel = room.status==='selecting'
        ? ((room.draftStage||'units')==='map'?'Этап: карта (выбирает хост)':'Этап: выбор юнитов и карточек')
        : '';
    box.innerHTML=`<h3>Отдельный онлайн-бой · ${onlineEscape(room.code)}</h3>
        ${room.status==='lobby'?onlineGameModeControl(room,host):'<p>Тип игры: отдельный бой</p>'}
        <p>Порядок, как в одиночном бою: готовность → каждый собирает свой набор юнитов и карточки → хост выбирает карту (гость видит её) → оба готовы → расстановка → бой начинает атакующий.</p>
        <label>Ваша фракция: <select id="onlineFaction" ${room.status==='lobby'?'':'disabled'} onchange="onlineSetFaction(this.value)"><option value="">Выберите</option>${options}</select></label>
        ${room.status==='lobby'?`<p><label>Атакует: <select id="onlineBattleAttacker" ${host?'':'disabled'} onchange="onlineStandaloneSetConfig('attackerRole',this.value)"><option value="p1" ${setup.attackerRole!=='p2'?'selected':''}>Хост</option><option value="p2" ${setup.attackerRole==='p2'?'selected':''}>Гость</option></select></label>
        <label>Вход атакующего: <select id="onlineBattleEntry" ${host?'':'disabled'} onchange="onlineStandaloneSetConfig('entryDir',this.value)">${PLACEMENT_DIRS.map(d=>`<option value="${d}" ${setup.entryDir===d?'selected':''}>${PLACEMENT_DIR_LABELS[d]}</option>`).join('')}</select></label>
        <label>Время суток: <select id="onlineBattleTime" ${host?'':'disabled'} onchange="onlineStandaloneSetConfig('startTime',this.value)" title="Ночь: −1 точность и меньший обзор; осветительная ракета снимает штраф на 1 ход"><option value="840" ${Number(setup.startTime??840)===840?'selected':''}>☀️ День · 14:00</option><option value="60" ${Number(setup.startTime??840)===60?'selected':''}>🌙 Ночь · 01:00</option></select></label></p>
        ${host?`<button id="onlineBattleMapLobby" onclick="onlineStandaloneOpenPreparation()">🗺️ Выбрать карту боя (можно до готовности)</button>`:''}
        <button id="onlineBattleReady" onclick="onlineStandaloneSetReady(${me.ready?'false':'true'})">${me.ready?'↩️ Снять готовность':'✅ Готов — к выбору юнитов'}</button>`
        :room.status==='selecting'?`<p><b>${stageLabel}</b></p>
        <button onclick="onlineStandaloneOpenPreparation()">${(room.draftStage||'units')==='map'?'🗺️ Этап карты':'⚔️ Меню выбора юнитов и карточек'}</button>`
        :'<button onclick="onlineStandaloneOpenBattle()">Открыть отдельный бой</button>'}
        ${roomExitBtn}
${placingReady?`<p>Размещение — Вы: ${placingReady.mine?'✅ готовы':'⏳ не готовы'} · Противник: ${placingReady.theirs?'✅ готовы':'⏳ не готовы'}</p>`:`<p>Вы: ${me.ready?'✅ готовы':'⏳ не готовы'}${(room.status==='selecting'||me.draftReady)?' · состав: '+(me.draftReady?'✅ отправлен':'⏳ не отправлен'):''}${room.status==='selecting'&&me.mapReady?' · карта: ✅':''} · Противник: ${opp?onlineEscape(opp.faction || 'фракция не выбрана')+' '+(opp.ready?'✅ готов':'⏳ не готов')+' · '+onlinePlayerPresenceText(opp)+((room.status==='selecting'||opp.draftReady)?' · состав: '+(opp.draftReady?'✅ отправлен':'⏳ не отправлен'):'')+(room.status==='selecting'&&opp.mapReady?' · карта: ✅':''):'ожидание подключения'}</p>`}
        ${room.status==='finished'?'<p>'+onlineStandaloneResultText(room)+'</p><button onclick="onlineStandaloneRematch()">🔁 Реванш — играть снова с тем же соперником</button><p style="color:#aaa;">Реванш начнётся, когда соперник тоже нажмёт «Реванш» (кнопка — в окне итогов и здесь). Фракции сохранятся, карту хост выберет заново.</p>':''}
        ${(()=>{const n=onlineSpectatorOnlineCount(room);return n?`<p>👁 Наблюдателей онлайн: ${n}</p>`:'';})()}`;
    return true;
}
function onlineStandaloneResultText(room) {
    return room.result?.winnerRole ? (room.result.winnerRole===ONLINE.role?'🏆 Победа':'Поражение') : '🟰 Ничья';
}
// ⚡ v13.304 (замечание 4): при завершении отдельного онлайн-боя (победа /
//    сдача / ничья) — окно со сводкой потерь обеих сторон, один раз на бой.
function onlineStandaloneShowResultDialog() {
    if (typeof document === 'undefined' || !ONLINE.match) return;
    const map = appData && appData.map;
    if (!map) return;
    if (ONLINE.match.status !== 'finished') { map.onlineResultShown = false; return; }
    if (map.onlineResultShown) return;
    map.onlineResultShown = true;
    let dlg = document.getElementById('onlineBattleResultDialog');
    if (!dlg) {
        dlg = document.createElement('dialog');
        dlg.id = 'onlineBattleResultDialog';
        dlg.setAttribute('aria-labelledby', 'onlineBattleResultTitle');
        document.body.append(dlg);
    }
    dlg.replaceChildren();
    const h = document.createElement('h2'); h.id = 'onlineBattleResultTitle';
    h.textContent = onlineStandaloneResultText(ONLINE.match);
    dlg.append(h);
    const reason = ONLINE.match.result && ONLINE.match.result.reason;
    const lead = document.createElement('p');
    lead.textContent = reason === 'surrender' ? 'Бой завершён сдачей одного из игроков.'
        : reason === 'draw' ? 'Бой завершён ничьей по соглашению.'
        : 'Бой завершён: все боеспособные отряды одной из сторон выведены из боя.';
    dlg.append(lead);
    if (typeof battleLossesSummaryForSquads === 'function' && typeof battleLossesSideHtml === 'function') {
        const wrap = document.createElement('div');
        const own = battleLossesSummaryForSquads(appData.squads || []);
        const foe = battleLossesSummaryForSquads(((appData.map && appData.map.enemySquads) || []));
        wrap.innerHTML = '<h3>Потери сторон</h3>' +
            '<div><b>Вы:</b>' + battleLossesSideHtml(own) + '</div>' +
            '<div style="margin-top:6px"><b>Противник:</b>' + battleLossesSideHtml(foe) + '</div>';
        dlg.append(wrap);
    }
    const actions = document.createElement('div'); actions.className = 'attack-preview-actions';
    // ⚡ v13.316 (онлайн п.4): РЕВАНШ одной кнопкой прямо в окне итогов.
    if (['p1','p2'].includes(ONLINE.role)) {
        const rematchBtn = document.createElement('button'); rematchBtn.type = 'button';
        rematchBtn.id = 'onlineStandaloneRematchBtn';
        rematchBtn.textContent = (ONLINE.match.players?.[ONLINE.role]?.rematch) ? '⏳ Реванш предложен — ждём соперника' : '🔁 Реванш';
        rematchBtn.disabled = !!ONLINE.match.players?.[ONLINE.role]?.rematch;
        rematchBtn.onclick = () => { onlineStandaloneRematch(); };
        actions.append(rematchBtn);
    }
    const close = document.createElement('button'); close.type = 'button'; close.textContent = 'Закрыть';
    close.onclick = () => { try { dlg.close(); } catch (e) { dlg.removeAttribute('open'); } };
    actions.append(close); dlg.append(actions);
    try { if (!dlg.open) dlg.showModal(); } catch (e) { dlg.setAttribute('open', ''); }
    try { close.focus(); } catch (e) {}
}
// ⚡ v13.278: панель подготовки повторяет мастер одиночного боя — степпер
//    «Настройки → Юниты → Карта → Расстановка → Бой», те же CSS-классы,
//    никаких лишних вкладок и кнопок: игровые кнопки появляются в бою.
function onlineStandaloneStepperHtml(current) {
    const steps=[['settings','Настройки'],['units','Юниты'],['map','Карта'],['placement','Расстановка'],['battle','Бой']];
    const idx=steps.findIndex(s=>s[0]===current);
    return '<ol class="standalone-stepper" aria-label="Этапы подготовки онлайн-боя">'+steps.map((s,i)=>{
        const state=i<idx?'done':i===idx?'current':'todo';
        let attr=' disabled';
        if(i<idx){
            if(s[0]==='settings')attr=' onclick="onlineStandaloneShowLobby()"';
            else if(s[0]==='units'&&current==='map')attr=' onclick="onlineStandaloneBackToUnits()"';
        }
        return `<li class="is-${state}"><button type="button"${attr} title="${s[1]}">${i<idx?'✓':i+1} ${s[1]}</button></li>`;
    }).join('')+'</ol>';
}
function onlineStandaloneStepHead(step,title,hint){
    return `<div class="standalone-step-head"><b>Шаг ${step} из 5 · ${title}</b><span>${hint}</span></div>`;
}
function onlineStandaloneRenderPanel() {
    let panel=document.getElementById('onlineStandalonePanel');
    if(!onlineStandaloneSession()){if(panel)panel.remove();return;}
    if(!panel){panel=document.createElement('section');panel.id='onlineStandalonePanel';panel.className='section';document.getElementById('battleTab').prepend(panel);}
    const me=onlineMe(),room=ONLINE.match;if(!me||!room)return;
    const host=ONLINE.role==='p1',opp=onlineOppData();
    const status=room.status,draftStage=room.draftStage||'units';
    // ⚡ v13.301 (п.2): класс online-player-mode (ставится switchToBattle при
    //    resume — campaign.online заполнен и у standalone) прячет CSS панель
    //    библиотеки карт и кнопку правки рельефа. Пока хост вправе редактировать
    //    карту на подготовке — класс снимаем, иначе библиотека «пропадает».
    try{const ba=document.getElementById('battleApp');if(ba&&typeof standaloneMapEditable==='function'&&standaloneMapEditable())ba.classList.remove('online-player-mode');}catch(e){}
    // ⚡ v13.295 (п.6): вкладку по этапу выставляем только при СМЕНЕ этапа.
    //    Раньше принудительный openTab срабатывал на каждой перерисовке —
    //    попытка открыть «Отряды» в бою тут же выбрасывала обратно на поле боя.
    const wantMap=(status==='selecting'&&draftStage==='map')||['placing','playing','finished'].includes(status);
    const stageKey=status+'/'+(status==='selecting'?(draftStage||'units'):'');
    if(ONLINE._standalonePanelStage!==stageKey){
        ONLINE._standalonePanelStage=stageKey;
        try{openTab(null,wantMap?'mapTab':'battleTab');}catch(e){}
    }
    const mapNow=document.getElementById('mapTab').style.display==='block';
    // Этапы настроек/юнитов — внутри #standalonePrepPanel (как подготовка в
    // одиночном); этап карты и бой — в боковой панели поля боя.
    const target=mapNow?document.getElementById('playerTacticalActions'):document.getElementById('standalonePrepPanel');
    if(target&&panel.parentNode!==target)target.prepend(panel);
    // ⚡ v13.295 (п.3): на этапе карты боковая панель поля боя обязана быть
    //    раскрыта — иначе слот библиотеки карт у хоста визуально «пропадает».
    if(status==='selecting'&&draftStage==='map'){try{const sidebar=document.getElementById('playerTacticalSidebar');if(sidebar){sidebar.classList.remove('is-collapsed');const tg=document.getElementById('playerTacticalSidebarToggle');if(tg)tg.setAttribute('aria-expanded','true');}}catch(e){}}
    // ⚡ v13.296 (п.6): в идущем бою панель «Шаг 5 из 5 · Бой» со степпером не нужна —
    //    она только занимала боковую панель. Скрываем её целиком (сдача/ничья
    //    переехали в полосу раунда — см. onlineStandaloneUpdateBattleUI).
    if(status==='playing'||status==='finished'){
        panel.style.display='none';
        try{renderBattleBuilder();}catch(e){}
        return;
    }
    panel.style.display='';
    // Живая панель библиотеки карт не уничтожается перерисовкой панели.
    const repo=document.getElementById('repoMapLoadPanel');
    try{if(repo&&typeof panel.contains==='function'&&panel.contains(repo)&&repo.parentNode)repo.parentNode.removeChild(repo);}catch(e){}
    let stageHtml='';
    if(status==='lobby'){
        // ⚡ v13.301 (п.2): хост может выбрать карту ещё в ЛОББИ (кнопка
        //    «🗺️ Выбрать карту боя» в комнате) — библиотека карт живёт в слоте
        //    и здесь; публикация в лобби разрешена onlineStandalonePublishTerrain.
        const lobbyMapName=typeof standaloneWizardMapName==='function'?standaloneWizardMapName():'—';
        stageHtml=`<p>Этап 1 из 5 · Настройки (тип игры, фракции, кто атакует) задаются в комнате, затем — готовность.</p>`
            +(host?`<p class="standalone-map-current">🗺️ Карта: «${lobbyMapName}»</p><div id="standaloneWizardMapSlot"></div><p class="standalone-wizard-muted">Выберите карту из библиотеки — гость увидит её сразу после загрузки. Карту можно поменять и позже, на этапе карты.</p>`
                  :`<p class="standalone-wizard-muted">Карту выбирает хост — в лобби (кнопка «🗺️ Выбрать карту боя») или на этапе карты после отправки составов.</p>`);
    }else if(status==='selecting'&&draftStage==='units'){
        stageHtml=onlineStandaloneStepperHtml('units')
            +onlineStandaloneStepHead(2,'Меню выбора юнитов','Соберите взводы и распределите каждому карточки, затем отправьте состав противнику. Дальше — карту выбирает хост.')
            +onlineStandaloneSetupControlsHtml(room.battleSetup||{},host,'Units')
            +`<p>${me.draftReady?`✅ Состав отправлен${opp?(opp.draftReady?' · противник тоже отправил':' · ждём состав противника'):' · ждём противника'}.`:'Состав ещё не отправлен.'}</p>`
            +`<div class="standalone-wizard-nav">
                <button type="button" class="standalone-wizard-back" onclick="onlineStandaloneSetReady(false)">← Настройки</button>
                <button type="button" id="onlineBattleDraft" class="standalone-wizard-next" onclick="onlineStandaloneSubmitDraft()">${me.draftReady?'✏️ Изменить и отправить заново':'✅ Отправить состав и карточки'}</button>
            </div>`;
    }else if(status==='selecting'&&draftStage==='map'){
        const mapName=typeof standaloneWizardMapName==='function'?standaloneWizardMapName():'—';
        const editing=!!(appData.map&&appData.map.mode==='edit');
        const size=(typeof TACTICAL_MAP_SIZE!=='undefined'?TACTICAL_MAP_SIZE:'?');
        const setup=room.battleSetup||{};
        // ⚡ v13.295 (пп.1,3): кто атакует и вход атакующего можно поменять
        //    прямо на этапе карты (хост) — раньше выбор был только в лобби.
        const entryLabel=PLACEMENT_DIR_LABELS[setup.entryDir]||setup.entryDir||'—';
        let body;
        if(host){
            body=`<p class="standalone-map-current">🗺️ Карта: «${mapName}» · ${size}×${size}</p>
                <div id="standaloneWizardMapSlot"></div>
                <p><label>Атакует: <select id="onlineBattleAttackerMap" onchange="onlineStandaloneSetConfig('attackerRole',this.value)"><option value="p1" ${setup.attackerRole!=='p2'?'selected':''}>Хост</option><option value="p2" ${setup.attackerRole==='p2'?'selected':''}>Гость</option></select></label>
                <label>Вход атакующего: <select id="onlineBattleEntryMap" onchange="onlineStandaloneSetConfig('entryDir',this.value)">${PLACEMENT_DIRS.map(d=>`<option value="${d}" ${setup.entryDir===d?'selected':''}>${PLACEMENT_DIR_LABELS[d]}</option>`).join('')}</select></label>
                <label>Время суток: <select id="onlineBattleTimeMap" onchange="onlineStandaloneSetConfig('startTime',this.value)" title="Ночь: −1 точность и меньший обзор; осветительная ракета снимает штраф на 1 ход"><option value="840" ${Number(setup.startTime??840)===840?'selected':''}>☀️ День · 14:00</option><option value="60" ${Number(setup.startTime??840)===60?'selected':''}>🌙 Ночь · 01:00</option></select></label></p>
                <button type="button" class="standalone-map-edit" aria-pressed="${editing}" onclick="setMapMode('${editing?'view':'edit'}');onlineStandaloneRenderPanel()">${editing?'✅ Закончить правку рельефа':'✏️ Править рельеф'}</button>
                <p class="standalone-wizard-muted">${editing?'Выберите тип местности и уровень в панели над картой и нажимайте гексы.':'Выберите карту из библиотеки или оставьте текущее поле — правки сразу видны гостю. Смена атакующего/входа сбрасывает подтверждение карты у обеих сторон; составы сохраняются.'}</p>`;
        }else{
            body=`<p class="standalone-map-current">🗺️ Карта: «${mapName}»</p>
                <p class="standalone-wizard-muted">Карту выбирает и редактирует хост — вам доступен только просмотр. Атакует: ${setup.attackerRole==='p2'?'гость':'хост'} · вход атакующего: ${entryLabel}.</p>`;
        }
        const guestNoMap=!host&&!ONLINE.match.battleSetup?.terrainJson;
        stageHtml=onlineStandaloneStepperHtml('map')
            +onlineStandaloneStepHead(3,'Карта боя',host?'Выберите карту, при необходимости поправьте рельеф, затем подтвердите готовность.':'Хост выбирает карту — посмотрите её и подтвердите готовность.')
            +body
            +`<p>${me.mapReady?'✅ Вы готовы к расстановке':'⏳ Вы ещё не подтвердили карту'}${opp?(opp.mapReady?' · противник готов':' · ждём противника'):' · ждём противника'}.</p>`
            +`<div class="standalone-wizard-nav">
                <button type="button" class="standalone-wizard-back" onclick="onlineStandaloneBackToUnits()">← Юниты</button>
                <button type="button" id="onlineBattleMapReady" class="standalone-wizard-next" onclick="onlineStandaloneSetMapReady()"${guestNoMap?' disabled title="Карту ещё не выбрал хост"':''}>✅ Готов — к расстановке</button>
            </div>`;
    }else if(status==='selecting'){
        stageHtml=onlineStandaloneStepperHtml('map')+`<p>Переход к расстановке…</p>`;
    }else{
        const battle=typeof getTacticalBattleRecord==='function'?getTacticalBattleRecord():null;
        const placement=battle&&battle.placement;
        // ⚡ v13.281: пока размещение не завершено — «Шаг 4»; как только оба
        //    готовы (даже если комната ещё не переведена в 'playing') — «Шаг 5».
        const battleStarted=!!(placement&&placement.phase==='done');
        stageHtml=(status==='placing'&&!battleStarted)
            ?onlineStandaloneStepperHtml('placement')
                +onlineStandaloneStepHead(4,'Расстановка','Обороняющийся занимает всю карту кроме трёх гексов от краёв, атакующий — три гекса со стороны атаки. Когда оба завершите — начнётся бой, первый ход за атакующим.')
                +onlineStandaloneSetupControlsHtml(room.battleSetup||{},host,'Placing')
                +(host?`<p class="standalone-wizard-muted">Смена атакующего/входа на расстановке пересоздаст бой у обоих и сбросит уже сделанную расстановку.</p>`:'')
                +(placement?`<p>${placement.playerReady?'✅ Вы завершили размещение':'⏳ Размещение не завершено'} · кнопка «Завершить размещение» — в панели расстановки.</p>`:'')
                +`<div class="standalone-wizard-nav"><button type="button" class="standalone-wizard-back" onclick="onlineStandaloneShowLobby()">Комната</button></div>`
            :onlineStandaloneStepperHtml('battle')
                +onlineStandaloneStepHead(5,'Бой','Расстановка завершена — идёт тактический бой. Фазы чередуются: атакующий → обороняющийся.')
                +`<p>${status==='finished'?onlineStandaloneResultText(room):'Расстановка и бой — по обычным тактическим правилам, без оперативных карт и остановок через 5 раундов.'}</p>`
                +(status!=='finished'?'<button type="button" onclick="onlineStandaloneFinish(\'surrender\')">Сдаться</button><button type="button" onclick="onlineStandaloneFinish(\'draw\')">Предложить / принять ничью</button>':'');
    }
    panel.innerHTML=`<b>🌐 Отдельный бой · ${onlineEscape(room.code)}</b> <button type="button" onclick="onlineStandaloneShowLobby()">Комната</button>`+stageHtml;
    // Библиотека карт живёт в слоте этапа карты (только у хоста).
    // ⚡ v13.301 (п.2): слот также рендерится в подготовке ЛОББИ — хост может
    //    выбрать карту до готовности (кнопка в комнате).
    // ⚡ v13.301 (п.2, корень бага «хост не может выбрать карту»): выше панель
    //    ВЫНИМАЕТСЯ из panel перед заменой innerHTML. На этапах без слота
    //    (юниты/расстановка) она обязана парковаться в drawer, иначе навсегда
    //    теряется из документа (getElementById её больше не находит) — и на
    //    этап карты библиотека уже не возвращается.
    try{
        if(repo){
            const slot=document.getElementById('standaloneWizardMapSlot');
            if(host&&(status==='lobby'||(status==='selecting'&&draftStage==='map'))&&slot){
                slot.appendChild(repo);
            }else{
                const drawer=document.getElementById('playerTacticalDrawer');
                const park=drawer?drawer.querySelector('.player-drawer-content'):null;
                if(park){ if(repo.parentNode!==park)park.appendChild(repo); }
                else{ const acts=document.getElementById('playerTacticalActions'); if(acts&&repo.parentNode!==acts)acts.appendChild(repo); }
            }
        }
    }catch(e){}
    // ⚡ v13.301 (п.2): самовосстановление видимости библиотеки у хоста: если
    //    панель карт в слоте не видна (закрыта вкладка/свернут сайдбар/класс
    //    online-player-mode) — открываем вкладку поля боя, раскрываем сайдбар
    //    и перерисовываем панель один раз.
    try{
        if(host&&repo&&(status==='lobby'||(status==='selecting'&&draftStage==='map'))){
            const cs=getComputedStyle(repo);
            const vis=repo.offsetParent!==null&&cs.display!=='none'&&cs.visibility!=='hidden';
            if(!vis){
                try{openTab(null,'mapTab');}catch(e){}
                try{const sb=document.getElementById('playerTacticalSidebar');if(sb){sb.classList.remove('is-collapsed');const tg=document.getElementById('playerTacticalSidebarToggle');if(tg)tg.setAttribute('aria-expanded','true');}}catch(e){}
                if(!panel.__mapHealTried){panel.__mapHealTried=true;setTimeout(()=>{try{onlineStandaloneRenderPanel();}catch(e){}},40);}
            }else{
                panel.__mapHealTried=false;
            }
        }
    }catch(e){}
    const legacy=document.getElementById('legacyBattleRoster');if(legacy)legacy.hidden=true;
    renderBattleBuilder();
}
// ⚡ v13.281: локальный бой устарел, если комната уже назначила другой
//    battleId (новая комната либо повторное подтверждение карты). Тогда
//    слияние готовности противника (entry.id === battle.id) никогда не
//    срабатывает — оба висят в «⏳ ждём противника» (ступор готовности).
function onlineStandaloneBattleIdMismatch(battleId) {
    const room = (typeof ONLINE !== 'undefined' && ONLINE) ? ONLINE.match : null;
    return !!(room && room.battleId && battleId && String(battleId) !== String(room.battleId));
}
function onlineStandaloneDropStaleBattle() {
    appData.currentBattleId = null;
    if (appData.campaign) appData.campaign.activeBattles = [];
    if (appData.onlineStandalone) appData.onlineStandalone.lastOppJson = null;
}
function onlineStandaloneCreateBattle() {
    if (onlineStandaloneBattleIdMismatch(appData.currentBattleId)) onlineStandaloneDropStaleBattle();
    if(appData.currentBattleId)return;
    // ⚡ v13.277 (п.1): начало онлайн-боя — в логе не остаётся упоминаний о прошлом.
    try { clearBattleLogSurfaces(); } catch (e) {}
    const room=ONLINE.match,role=ONLINE.role,other=role==='p1'?'p2':'p1',setup=room.battleSetup;
    // ⚡ v13.281: часы боя — из battleSetup (default 14:00 = день); иначе
    //    нулевое время читается как ночь (см. EnsureSession).
    const cbStart=Number(setup&&setup.startTime);
    const cbMin=Number.isFinite(cbStart)&&cbStart>=0&&cbStart<1440?Math.round(cbStart):840;
    appData.currentTime=cbMin;
    if(appData.campaign){appData.campaign.currentTime=cbMin;appData.campaign.opTurnStartTime=cbMin;appData.campaign.tacticalClockMin=0;}
    const own=onlineStandaloneValidateDraft(JSON.parse(room.players[role].battleDraft),room.players[role].faction);
    const enemy=onlineStandaloneValidateDraft(JSON.parse(room.players[other].battleDraft),room.players[other].faction);
    const units=(draft,side)=>draft.units.map(u=>({...deepCloneGameData(u),col:0,row:0,inBattle:true,squads:u.squads.map(s=>({...deepCloneGameData(s),opSide:side}))}));
    appData.campaign.opUnits=units(own,'player');appData.campaign.enemyOpUnits=units(enemy,'enemy');
    appData.squads=appData.campaign.opUnits.flatMap(u=>u.squads.map(s=>deepCloneGameData(s)));
    const enemies=appData.campaign.enemyOpUnits.flatMap(u=>u.squads.map(s=>deepCloneGameData(s)));
    appData.map={...JSON.parse(setup.terrainJson),enemySquads:enemies,centers:[],mode:'place',hexKey:'0,0'};
    [...appData.squads,...enemies].forEach(s=>{delete s.hexPos;});
    const attacker=setup.attackerRole===role?'player':'enemy';
    const battle={id:room.battleId,standaloneOnline:true,hexKey:'0,0',currentTurn:1,tacticalPhasesCompleted:0,phaseRevision:0,activeSide:attacker,
        playerUnitNames:appData.campaign.opUnits.map(u=>u.name),enemyUnitNames:appData.campaign.enemyOpUnits.map(u=>u.name),
        playerSquads:deepCloneGameData(appData.squads),enemySquads:deepCloneGameData(enemies),tacticalMap:appData.map,cardsChosen:true,cardSelectionQueue:[],eventLog:[],
        onlineOppBattleId:room.battleId,onlineAuthority:{role:'p1',id:room.battleId,hexKey:'0,0',attackerRole:setup.attackerRole,entryDir:setup.entryDir,battleMode:'normal',firstRole:setup.attackerRole}};
    initBattlePlacement(battle,attacker,setup.entryDir,'standalone-online');
    // ⚡ v13.309 (п.2): локальный атакующий самокатный взвод с «Велоблицем»
    //    получает возможность выбора фланга и в отдельном онлайн-бою.
    if (typeof placementEnsureLocalBicycleBlitzOpportunity === 'function') {
        try { placementEnsureLocalBicycleBlitzOpportunity(battle); } catch (e) {}
    }
    appData.campaign.activeBattles=[battle];appData.currentBattleId=battle.id;appData.map.activeSide=attacker;appData.map.attackerSide=attacker;
    appData._battleBuilder={player:appData.campaign.opUnits,enemy:appData.campaign.enemyOpUnits,serial:0};
    appData.activeCards=[];
    ['player','enemy'].forEach(side=>{
        (side==='player'?appData.campaign.opUnits:appData.campaign.enemyOpUnits).forEach(unit=>{
            getScopedCardRecordsForUnit(unit).forEach(({card,faction})=>appData.activeCards.push({...deepCloneGameData(card),faction,opUnitName:unit.name,opSide:side,active:true}));
        });
    });
    // ⚡ v13.317 (онлайн п.3): ПОЛНЫЙ СНИМОК БОЯ (state.<role>.saveSnap) с прошлой
    //    сессии/устройства — восстанавливаем позиции, повреждения, фазу и ход
    //    вместо чистой расстановки по драфтам.
    let seededSaveSnap=null;
    try{
        const __snap=room.state&&room.state[role]?room.state[role].saveSnap:null;
        if(__snap&&__snap.battleId===battle.id&&Array.isArray(__snap.squads)&&__snap.squads.length){
            seededSaveSnap=__snap;
            appData.squads=deepCloneGameData(__snap.squads);
            if(Array.isArray(__snap.enemySquads))appData.map.enemySquads=deepCloneGameData(__snap.enemySquads);
            if(__snap.grid&&Object.keys(__snap.grid).length)appData.map.grid=deepCloneGameData(__snap.grid);
            if(__snap.placement)battle.placement=deepCloneGameData(__snap.placement);
            battle.tacticalPhasesCompleted=Number(__snap.tacticalPhasesCompleted)||0;
            battle.phaseRevision=Number(__snap.phaseRevision)||0;
            battle.currentTurn=Number(__snap.turn)||1;
            battle.playerSquads=deepCloneGameData(appData.squads);
            battle.enemySquads=deepCloneGameData(appData.map.enemySquads||[]);
            if(battle.tacticalMap)battle.tacticalMap=appData.map;
            Object.values(appData.map.grid||{}).forEach(cell=>{if(cell&&typeof cell==='object'){cell.squadIds=[];cell.enemySquadIds=[];}});
            (appData.squads||[]).forEach((sq,i)=>{
                if(!sq||!sq.hexPos||(typeof tacticalEnemyIsNeutralized==='function'&&tacticalEnemyIsNeutralized(sq)))return;
                const cell=appData.map.grid[sq.hexPos.join(',')];
                if(cell&&Array.isArray(cell.squadIds)&&!cell.squadIds.includes(i))cell.squadIds.push(i);
            });
            (appData.map.enemySquads||[]).forEach((sq,i)=>{
                if(!sq||!sq.hexPos||(typeof tacticalEnemyIsNeutralized==='function'&&tacticalEnemyIsNeutralized(sq)))return;
                const cell=appData.map.grid[sq.hexPos.join(',')];
                if(cell&&Array.isArray(cell.enemySquadIds)&&!cell.enemySquadIds.includes(i))cell.enemySquadIds.push(i);
            });
        }
    }catch(e){console.warn('onlineStandalone saveSnap seed:',e&&e.message);seededSaveSnap=null;}
    currentTurn=seededSaveSnap?(Number(seededSaveSnap.turn)||1):1;appData.currentTurn=currentTurn;inStandaloneBattle=false;resetAP();ensureBattleHQFlareSupply(battle);
    TACTICAL_MAP_SIZE=Math.max(...Object.keys(appData.map.grid).flatMap(k=>k.split(',').map(Number)))+1;
    ONLINE.started=true;appData.onlineStandalone.lastOppJson=null;saveData();onlinePushBattles(true);
    try{onlineStandalonePushSaveSnap(true);}catch(e){}
}
// ⚡ v13.317 (онлайн п.3): ПУШ ПОЛНОГО СНИМКА СВОЕГО БОЯ в комнату
//    (state.<role>.saveSnap) — втроём с лёгкими боевыми записями это даёт
//    восстановление хода боя на другом устройстве/после сброса локальных
//    данных: позиции отрядов, повреждения, сетка местности, фаза и ход.
//    Троттлинг 20 сек + принудительно при старте боя; размер ограничен
//    (документ Firestore ≤1MB — при переполнении снимок пропускается).
function onlineStandalonePushSaveSnap(force) {
    if(!onlineStandaloneSession()||!ONLINE.docRef||!ONLINE.match||!['placing','playing'].includes(ONLINE.match.status))return false;
    const battle=(typeof getTacticalBattleRecord==='function')?getTacticalBattleRecord():null;
    if(!battle||battle.id!==(ONLINE.match.battleId||battle.id))return false;
    const now=Date.now();
    if(!force&&ONLINE._lastSaveSnapAt&&now-ONLINE._lastSaveSnapAt<20000)return false;
    try{
        const grid=deepCloneGameData((appData.map&&appData.map.grid)||{});
        Object.values(grid).forEach(cell=>{if(cell&&typeof cell==='object'){cell.squadIds=[];cell.enemySquadIds=[];}});
        const clean=list=>(list||[]).map(sq=>{const c=deepCloneGameData(sq);if(c&&typeof c==='object')delete c.availableHexes;return c;});
        const snap={v:1,battleId:battle.id,turn:Number(battle.currentTurn)||Number(currentTurn)||1,savedAt:now,
            tacticalPhasesCompleted:battle.tacticalPhasesCompleted||0,phaseRevision:battle.phaseRevision||0,
            placement:battle.placement?deepCloneGameData(battle.placement):null,
            squads:clean(appData.squads),enemySquads:clean(appData.map&&appData.map.enemySquads),grid};
        if(JSON.stringify(snap).length>600000){console.warn('onlineStandalone saveSnap: too large, skipped');return false;}
        ONLINE._lastSaveSnapAt=now;
        const p=ONLINE.docRef.update({['state.'+ONLINE.role+'.saveSnap']:snap});
        if(p&&p.catch)p.catch(e=>console.warn('saveSnap push:',e.message));
        return true;
    }catch(e){console.warn('saveSnap:',e&&e.message);return false;}
}
function onlineStandaloneOpenBattle() {
    if(!onlineStandaloneEnsureSession() || !['placing','playing','finished'].includes(ONLINE.match.status))return false;
    onlineStandaloneCreateBattle();
    inStandaloneBattle=false;currentTurn=Number(getTacticalBattleRecord()?.currentTurn)||1;
    document.getElementById('onlineModal').style.display='none';showOnlyAppScreen('battleApp');
    document.getElementById('standalonePrepPanel').style.display='none';document.getElementById('standaloneSetupPanel').style.display='none';
    openTab(null,'mapTab');renderSquadSelector();refreshSquadToPlaceDropdown();renderPlacementPanel();updateUI();onlineStandaloneUpdateBattleUI();onlineStandaloneRenderPanel();saveData();return true;
}
function onlineStandaloneOnSnapshot() {
    if(!onlineStandaloneRoom())return;
    // ⚡ v13.278b: предыдущие статусы записываются ДО проверки сессии — иначе
    //    у гостя (сессия создаётся только при первой готовности) переход
    //    lobby→selecting не распознавался и этап юнитов не открывался:
    //    «гость нажал Готов — ничего не произошло».
    const prevOnlineStatus=ONLINE._lastStatus;
    const prevDraftStage=ONLINE._lastDraftStage;
    ONLINE._lastStatus=ONLINE.match.status;
    ONLINE._lastDraftStage=ONLINE.match.status==='selecting'?(ONLINE.match.draftStage||'units'):null;
    // ⚡ v13.316 (онлайн п.4): НАБЛЮДАТЕЛЬ. Только смотрит: снапшот перестраивает
    //    локальную read-only копию боя из записи хоста; на финише→лобби (реванш)
    //    локальная оболочка наблюдателя сбрасывается.
    if(ONLINE.role==='spectator'){
        if(['placing','playing'].includes(ONLINE.match.status) && onlineStandaloneSession()){
            const sig=JSON.stringify(ONLINE.match.state||{});
            const specState=appData.onlineStandalone||{};
            if(specState.lastSpecJson!==sig){specState.lastSpecJson=sig;appData.onlineStandalone=specState;onlineSpectatorOpenBattle();}
        }
        if(ONLINE.match.status==='lobby' && prevOnlineStatus==='finished'){
            try{onlineStandaloneResetLocalData();document.body.classList.remove('online-spectator-mode');}catch(e){}
            try{onlineStandaloneShowLobby();}catch(e){}
        }
        return;
    }
    if(!onlineStandaloneSession()){
        if(!['lobby','selecting'].includes(ONLINE.match.status) && onlineMe()?.faction)onlineStandaloneOpenBattle();
        return;
    }
    if(appData.campaign.online?.code!==ONLINE.code)return;
    // ⚡ v13.277 (п.1): бой завершён — ВСЯ информация о нём стирается из журнала
    //    у ОБОИХ клиентов (однократно — на переходе статуса).
    if (ONLINE.match.status === 'finished' && prevOnlineStatus !== 'finished') {
        try { clearBattleLogSurfaces(); } catch (e) {}
    }
    // ⚡ v13.316 (онлайн п.4): РЕВАНШ. Оба игрока согласились — комната снова в
    //    'lobby'; локальные данные завершённого боя сбрасываем у обоих и сразу
    //    показываем лобби комнаты (без кнопки «продолжается прошлый бой»).
    if(ONLINE.match.status==='lobby' && prevOnlineStatus==='finished'){
        try{onlineStandaloneResetLocalData();}catch(e){console.warn('rematch reset:',e);}
        try{onlineStandaloneShowLobby();}catch(e){console.warn('rematch lobby:',e);}
        return;
    }
    // ⚡ v13.278: лобби и подготовка ('selecting': юниты → карта) — бою ещё не
    //    открываться: бой создаётся только на 'placing' (оба подтвердили карту).
    if(['lobby','selecting'].includes(ONLINE.match.status)){
        onlineStandaloneApplySetup();
        if(ONLINE.match.status==='selecting'){
            // Оба игроки прожали готовность → автоматически открываем меню выбора юнитов.
            if(prevOnlineStatus==='lobby'){
                try { onlineStandaloneOpenPreparation(); } catch (e) { console.warn('open unit menu:', e && e.message); }
            }else if(prevDraftStage==='units'&&ONLINE.match.draftStage==='map'){
                // Оба отправили составы → этап карты: хост редактирует, гость видит.
                try { openTab(null,'mapTab'); } catch (e) {}
                try {
                    const sidebar=document.getElementById('playerTacticalSidebar');
                    if(sidebar){sidebar.classList.remove('is-collapsed');document.getElementById('playerTacticalSidebarToggle')?.setAttribute('aria-expanded','true');}
                } catch (e) {}
            }else if(prevDraftStage==='map'&&ONLINE.match.draftStage==='units'){
                // «← Юниты»: возврат к составу.
                try { openTab(null,'battleTab'); } catch (e) {}
            }
        }
        renderBattleBuilder();onlineStandaloneRenderPanel();return;
    }
    if(!appData.currentBattleId){onlineStandaloneOpenBattle();return;}
    // ⚡ v13.278b: бой уже создан (например, после перезагрузки страницы), но
    //    боевой экран закрыт — открываем его однократно на входе в статус.
    const _app=document.getElementById('battleApp');
    if(_app&&_app.style.display==='none'&&prevOnlineStatus!==ONLINE.match.status
        &&['placing','playing'].includes(ONLINE.match.status)){
        onlineStandaloneOpenBattle();
        // Continue reconciliation in this same snapshot: `playing` can be the
        // first signal received after both room-level placement-ready flags.
    }
    const battle=getTacticalBattleRecord(),other=ONLINE.role==='p1'?'p2':'p1';
    if(!battle){appData.currentBattleId=null;onlineStandaloneOpenBattle();return;}
    if(onlineStandaloneBattleIdMismatch(battle.id)){
        // локальный бой не из этого боя комнаты — пересоздаём, иначе
        // готовность противника никогда не сольётся (entry.id !== battle.id)
        onlineStandaloneDropStaleBattle();
        onlineStandaloneOpenBattle();
        return;
    }
    // Readiness is also stored on the room player record, independent of the
    // tactical snapshot. This is the recovery path for dropped/stale placed flags.
    const roomOpponentReady = !!ONLINE.match.players?.[other]?.placementReady;
    let roomPlacementChanged = false;
    if (battle.placement && roomOpponentReady && !battle.placement.enemyReady) {
        battle.placement.enemyReady = true; roomPlacementChanged = true;
    }
    if (battle.placement && battle.placement.phase !== 'done' && battle.placement.playerReady && battle.placement.enemyReady) {
        battle.placement.phase = 'done'; roomPlacementChanged = true;
        try { if (typeof placementAnnounceDone === 'function') placementAnnounceDone(battle); } catch (e) {}
    }
    if (roomPlacementChanged) { saveData(); renderPlacementPanel(); updateUI(); redrawMap(); }
    const entry=ONLINE.match.state?.[other]?.battles?.[onlineBattleKey('0,0')];
    if(entry && entry.id===battle.id){
        const sig=JSON.stringify(entry);
        // Rechecking after our own placement must reveal previously hidden positions.
        const localGate=String(!!battle.placement?.playerReady);
        if(appData.onlineStandalone.lastOppJson!==sig+localGate){
            appData.onlineStandalone.lastOppJson=sig+localGate;
            onlineReconcileBattleAuthority(battle,entry,other);__onlineMergeMineChanged=false;
            const changed=onlineMergeOppBattle(battle,entry),mineChanged=__onlineMergeMineChanged;
            if(changed){saveData();updateUI();renderPlacementPanel();redrawMap();}
            if(mineChanged)onlineScheduleBattlePush(50);
        }
    }
    onlineStandaloneUpdateBattleUI();onlineStandaloneRenderPanel();
    // ⚡ v13.296 (п.7): кнопка конца фазы и статус хода синхронизируются с
    //    КАЖДЫМ снимком, а не только при изменении записи противника. После
    //    перезагрузки/восстановления боя запись могла не измениться (sig тот
    //    же), и кнопка оставалась в до-снимковом состоянии («ходит противник»),
    //    хотя фаза была своя.
    try { if (typeof updateTacticalTurnUI === 'function') updateTacticalTurnUI(); } catch (e) {}
}
function onlineStandaloneMapActionAllowed(mode) {
    // ⚡ v13.316 (онлайн п.4): наблюдатель только смотрит — боевые действия запрещены.
    if(ONLINE.role==='spectator')return ['view','marker'].includes(mode);
    if(['placeEnemy','moveEnemy'].includes(mode))return false;
    if(mode==='edit' && !standaloneMapEditable())return false;
    if(!appData.currentBattleId && !['edit','view','marker'].includes(mode))return false;
    if(ONLINE.match?.status==='finished' && mode!=='view')return false;
    return true;
}
function onlineStandaloneUpdateBattleUI() {
    if(!onlineStandaloneSession())return;
    const battle=getTacticalBattleRecord(),phases=battle?.tacticalPhasesCompleted || 0,round=Math.floor(phases/2)+1;
    ['btnReturnToCampaign','btnForceFinishBattleAsDraw','btnFinishBattleBySuperiority'].forEach(id=>{const el=document.getElementById(id);if(el)el.style.display='none';});
    const finish=document.getElementById('btnFinishBattle');if(finish)finish.style.display=battle?'inline-block':'none';
    const retreat=document.getElementById('btnRetreatBattle');if(retreat)retreat.style.display='none';
    ['tacticalRoundLabel','turnCounterMap'].forEach(id=>{const el=document.getElementById(id);if(el)el.textContent='Раунд '+round;});
    const counter=document.getElementById('turnCounter');if(counter)counter.textContent=round;
    const max=document.getElementById('turnCounterMax');if(max)max.textContent='∞';
    const progress=document.getElementById('tacticalRoundProgress');if(progress)progress.textContent=ONLINE.match?.status==='finished'?onlineStandaloneResultText(ONLINE.match):'Без оперативных пауз';
    const bar=document.getElementById('tacticalRoundBar');if(bar)bar.style.display=battle?'flex':'none'; // ⚡ v13.301: без боя (лобби/подготовка) полоса скрыта
    // ⚡ v13.296 (п.6): сдача/ничья — компактные кнопки в полосе раунда (панель шага боя убрана).
    let sur=document.getElementById('onlineStandaloneSurrenderBtn');
    if(!sur&&bar){sur=document.createElement('button');sur.type='button';sur.id='onlineStandaloneSurrenderBtn';sur.textContent='🏳️ Сдаться';sur.title='Сдаться и завершить отдельный онлайн-бой';sur.onclick=()=>{onlineStandaloneFinish('surrender');};bar.appendChild(sur);}
    let drw=document.getElementById('onlineStandaloneDrawBtn');
    if(!drw&&bar){drw=document.createElement('button');drw.type='button';drw.id='onlineStandaloneDrawBtn';drw.textContent='🟰 Ничья';drw.title='Предложить / принять ничью в отдельном онлайн-бое';drw.onclick=()=>{onlineStandaloneFinish('draw');};bar.appendChild(drw);}
    // ⚡ v13.316 (онлайн, сохранение): «Сохранить и выйти» — в полосе раунда боя.
    let sv=document.getElementById('onlineStandaloneSaveExitBtn');
    if(!sv&&bar){sv=document.createElement('button');sv.type='button';sv.id='onlineStandaloneSaveExitBtn';sv.textContent='💾 Сохранить и выйти';sv.title='Сохранить выход и возобновить позже кнопкой «Продолжить онлайн-игру»';sv.onclick=()=>{onlineSaveAndExit();};bar.appendChild(sv);}
    const showActionBtns=!!(battle&&ONLINE.match&&ONLINE.match.status==='playing');
    if(sur)sur.style.display=showActionBtns?'inline-block':'none';
    if(drw)drw.style.display=showActionBtns?'inline-block':'none';
    if(sv)sv.style.display=showActionBtns?'inline-block':'none';
    const prep=document.getElementById('standalonePrepPanel');if(prep)prep.style.display=battle?'none':'';
    const mini=document.getElementById('campaignMiniMap');if(mini)mini.style.display='none';
    // ⚡ v13.304 (замечание 4): окно итогов при завершении боя (один раз).
    if (typeof onlineStandaloneShowResultDialog === 'function') onlineStandaloneShowResultDialog();
    // ⚡ v13.316 (онлайн п.4): подпись кнопки реванша — по живому флагу комнаты.
    if (typeof onlineStandaloneRefreshRematchButtons === 'function') onlineStandaloneRefreshRematchButtons();
    // ⚡ v13.317 (онлайн п.3): периодический пуш полного снимка боя (троттлинг внутри).
    if (typeof onlineStandalonePushSaveSnap === 'function') onlineStandalonePushSaveSnap(false);
}
async function onlineStandaloneFinish(action,automatic) {
    if(!['victory','surrender','draw'].includes(action))return false;
    if(action==='surrender' && !automatic && !confirm('Сдаться и завершить отдельный бой?'))return false;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||!['placing','playing'].includes(room.status))throw Error('Этот бой уже завершён');
        const other=role==='p1'?'p2':'p1';let result;
        if(action==='draw'){
            if(!room.players[other]?.drawAccepted){update({['players.'+role+'.drawAccepted']:true});return true;}
            result={winnerRole:null,reason:'draw'};
        }else if(action==='surrender')result={winnerRole:other,reason:'surrender'};
        else{
            const enemy=room.state?.[other]?.battles?.[onlineBattleKey('0,0')];
            if(!enemy?.squads?.length || !enemy.squads.every(s=>s.isDestroyed||s.isSurrendered||s.isRetreated||s.fighters?.every(f=>f.hp<=0)))throw Error('У противника остаются боеспособные отряды или ещё не получено подтверждение потерь');
            result={winnerRole:role,reason:'eliminated'};
        }
        update({status:'finished',result});return true;
    }));
}

// ⚡ v13.316 (онлайн п.4): РЕВАНШ. Любой игрок после финиша ставит флаг
//    players.<role>.rematch; второй соглашающийся запускает сброс комнаты в
//    'lobby' (результат/состояние драфты очищаются, фракции и выбор хоста
//    по стороне атаки сохраняются). Снапшоты оба клиента перехватят переходом
//    finished→lobby и сбросят локальные данные боя.
async function onlineStandaloneRematch() {
    if(!['p1','p2'].includes(ONLINE.role))return false;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||room.status!=='finished')throw Error('Реванш доступен после завершённого боя');
        const other=role==='p1'?'p2':'p1';
        if(room.players?.[other]?.rematch){
            const setup=room.battleSetup||{};
            update({status:'lobby',result:null,state:null,draftStage:null,
                'battleSetup.revision':(Number(setup.revision)||1)+1,
                'battleSetup.terrainJson':null,'battleSetup.terrainRevision':0,
                'players.p1.ready':false,'players.p2.ready':false,
                'players.p1.battleDraft':null,'players.p2.battleDraft':null,
                'players.p1.draftReady':false,'players.p2.draftReady':false,
                'players.p1.mapReady':false,'players.p2.mapReady':false,
                'players.p1.placementReady':false,'players.p2.placementReady':false,
                'players.p1.drawAccepted':false,'players.p2.drawAccepted':false,
                'players.p1.rematch':false,'players.p2.rematch':false});
        }else{
            update({['players.'+role+'.rematch']:true});
        }
        return true;
    }));
}
function onlineStandaloneRefreshRematchButtons() {
    const btn=document.getElementById('onlineStandaloneRematchBtn');
    if(!btn||!ONLINE.match||!['p1','p2'].includes(ONLINE.role))return;
    const mine=!!ONLINE.match.players?.[ONLINE.role]?.rematch;
    btn.textContent=mine?'⏳ Реванш предложен — ждём соперника':'🔁 Реванш';
    btn.disabled=mine;
}
// ⚡ v13.316 (онлайн п.4): НАБЛЮДАТЕЛЬ. Третий участник: записывается в
//    spectators комнаты, открывает бой read-only копией из записи хоста
//    (state.p1.battles['0,0']) и обновляется по каждому снапшоту. Никаких
//    транзакций боя — его копия никуда не публикуется.
function onlineSpectatorOpenBattle() {
    const room=ONLINE.match;
    if(!room)return false;
    if(!onlineStandaloneRoom(room)){
        alert('Наблюдение за ходом боя доступно в отдельном онлайн-бое. В кампании наблюдатель видит лобби и статус комнаты.');
        return false;
    }
    const key=onlineBattleKey('0,0');
    // ⚡ v13.317 (онлайн п.3): полный снимок боя хоста лучше лёгкой записи —
    //    у наблюдателя тогда настоящие позиции и составы обеих сторон.
    const fullSnap=(room.state?.p1?.saveSnap&&room.state.p1.saveSnap.squads?.length)?room.state.p1.saveSnap
        :((room.state?.p2?.saveSnap&&room.state.p2.saveSnap.squads?.length)?room.state.p2.saveSnap:null);
    const entry=fullSnap
        ?{id:fullSnap.battleId,squads:fullSnap.squads,enemySquads:fullSnap.enemySquads,currentTurn:fullSnap.turn,
          placement:fullSnap.placement,map:{grid:fullSnap.grid,enemySquads:fullSnap.enemySquads,centers:[],mode:'view'}}
        :((room.state?.p1?.battles?.[key])||(room.state?.p2?.battles?.[key])||null);
    if(!entry){alert('Бой ещё не начался: синхронизация пуста. Дождитесь расстановки игроков.');return false;}
    const battle=deepCloneGameData(entry);
    battle.placement={...(battle.placement||{}),phase:'done',playerReady:true,enemyReady:true};
    if(!appData.campaign||!appData.campaign.standaloneOnline||appData.campaign.online?.code!==ONLINE.code){
        appData.campaign={active:true,standaloneOnline:true,online:{code:ONLINE.code,role:'spectator',playerId:ONLINE.playerId},opUnits:[],enemyOpUnits:[],activeBattles:[],currentTurn:1};
    }
    appData.campaign.activeBattles=[battle];
    appData.currentBattleId=battle.id;
    appData.squads=battle.squads||[];
    if(entry.map)appData.map=deepCloneGameData(entry.map);
    else if(room.battleSetup&&room.battleSetup.terrainJson){
        try{
            const m=JSON.parse(room.battleSetup.terrainJson);
            appData.map={...m,grid:deepCloneGameData(m.grid),enemySquads:[],centers:[],mode:'view'};
        }catch(e){console.warn('spectator terrain:',e);}
    }
    if(battle.enemySquads)appData.map.enemySquads=battle.enemySquads;
    if(!appData.map)appData.map={grid:{},enemySquads:[],centers:[],baseHexSize:30,zoomLevel:1,mode:'view'};
    appData.map.mode='view';
    if(!appData.onlineStandalone)appData.onlineStandalone={code:ONLINE.code,role:'spectator'};
    inStandaloneBattle=true;currentTurn=Number(battle.currentTurn)||1;
    const modal=document.getElementById('onlineModal');if(modal)modal.style.display='none';
    showOnlyAppScreen('battleApp');
    const prep=document.getElementById('standalonePrepPanel');if(prep)prep.style.display='none';
    const setupPanel=document.getElementById('standaloneSetupPanel');if(setupPanel)setupPanel.style.display='none';
    document.body.classList.add('online-spectator-mode');
    try{openTab(null,'mapTab');}catch(e){}
    try{renderSquadSelector();}catch(e){}
    try{updateUI();}catch(e){}
    try{redrawMap();}catch(e){}
    try{log('👁 Вы наблюдатель: бой открыт только для просмотра.');}catch(e){}
    return true;
}
function onlineSpectatorLeave() {
    const ref=ONLINE.docRef, pid=ONLINE.playerId;
    try{onlineStandaloneResetLocalData();}catch(e){console.warn('reset:',e);}
    try{document.body.classList.remove('online-spectator-mode');}catch(e){}
    if(ref&&pid){try{const p=ref.update({['spectators.'+pid]:null});if(p&&p.catch)p.catch(()=>{});}catch(e){}}
    try{onlineLeaveCurrentRoom();}catch(e){}
    try{openOnlineMenu();}catch(e){}
}
