// ⚡ BUILD-МАРКЕР: v13.277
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
        const patch={gameMode:mode,'players.p1.ready':false,'players.p1.battleDraft':null,'players.p1.draftReady':false};
        if (room.players.p2) Object.assign(patch,{'players.p2.ready':false,'players.p2.battleDraft':null,'players.p2.draftReady':false});
        if (mode==='battle') patch.battleSetup={revision:1,attackerRole:'p1',entryDir:'W',terrainJson:null};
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
        update({['players.'+role+'.faction']:faction,['players.'+role+'.ready']:false,['players.'+role+'.battleDraft']:null,['players.'+role+'.draftReady']:false});return true;
    }));
}
async function onlineStandaloneSetConfig(field,value) {
    if (!['attackerRole','entryDir'].includes(field)) return false;
    if (field==='attackerRole'?!['p1','p2'].includes(value):!PLACEMENT_DIRS.includes(value)) return false;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(role!=='p1' || !onlineStandaloneRoom(room) || room.status!=='lobby')throw Error('Обстановку задаёт только хост до боя');
        const setup={...room.battleSetup,[field]:value,revision:(room.battleSetup?.revision || 0)+1};
        const patch={'battleSetup':setup,'players.p1.ready':false};if(room.players.p2)patch['players.p2.ready']=false;
        update(patch);return true;
    }));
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
        if(role!=='p1'||!onlineStandaloneRoom(room)||room.status!=='lobby'||room.players.p1.ready)throw Error('Карту редактирует только неготовый хост до боя');
        const patch={battleSetup:{...room.battleSetup,terrainJson,revision:(room.battleSetup?.revision || 0)+1},'players.p1.ready':false};
        if(room.players.p2)patch['players.p2.ready']=false;
        update(patch);return true;
    }));
    if(accepted){appData.onlineStandalone.terrainDirty=false;appData.onlineStandalone.localTerrainJson=terrainJson;saveData();onlineStandaloneRenderPanel();}
    return accepted;
}
function onlineStandaloneTerrainChanged() {
    if(onlineStandaloneSession() && !appData.currentBattleId && ONLINE.role==='p1'){
        appData.onlineStandalone.terrainDirty=true;onlineStandaloneRenderPanel();
    }
}
async function onlineStandaloneSetReady(ready) {
    // ⚡ v13.277 (п.2): готовность = подтверждение НАСТРОЕК (режим, карта, фракции,
    //    сторона атаки). Меню выбора юнитов и карточки — СЛЕДУЮЩИЙ этап
    //    (статус 'selecting'), состав отправляется onlineStandaloneSubmitDraft().
    if(!onlineStandaloneSession()) {alert('Сначала откройте конструктор и выберите состав.');return false;}
    if(ready){
        if(!onlineStandaloneCanDraft())return false;
        if(ONLINE.role==='p1' && JSON.stringify(onlineStandaloneTerrainPayload(appData.map))!==ONLINE.match.battleSetup?.terrainJson){alert('Сначала отправьте текущую карту гостю.');return false;}
    }
    const expectedRevision=ONLINE.match.battleSetup?.revision;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||!['lobby','selecting'].includes(room.status))throw Error('Подготовка уже закончена');
        const patch={['players.'+role+'.ready']:!!ready};
        if(!ready){
            // Снятие готовности на этапе выбора юнитов возвращает в лобби и
            // стирает отправленные составы — обстановка меняется заново.
            if(room.status==='selecting'){
                patch.status='lobby';
                patch['players.p1.ready']=false;patch['players.p2.ready']=false;
                patch['players.p1.battleDraft']=null;patch['players.p2.battleDraft']=null;
                patch['players.p1.draftReady']=false;patch['players.p2.draftReady']=false;
            }
            update(patch);return true;
        }
        if(room.status==='lobby'){
            if(room.battleSetup?.revision!==expectedRevision || !room.battleSetup.terrainJson)throw Error('Карта / обстановка изменилась. Отправьте карту и повторите готовность');
            const me=room.players[role],opp=room.players[role==='p1'?'p2':'p1'];
            if(!me.faction || (opp && me.faction===opp.faction))throw Error('У игроков должны быть разные фракции');
            if(opp?.ready)patch.status='selecting';
        }
        update(patch);return true;
    }));
}
// ⚡ v13.277 (п.2): этап «меню выбора юнитов» — после готовности обеих сторон
//    каждый игрок собирает взводы и распределяет карточки, затем отправляет
//    состав. Когда оба отправили — комната переходит в 'placing' (расстановка).
async function onlineStandaloneSubmitDraft() {
    if(!onlineStandaloneSession()) {alert('Сначала откройте конструктор и выберите состав.');return false;}
    if(!onlineStandaloneCanDraft())return false;
    let draftJson=null;
    try {
        const units=deepCloneGameData(battleBuilderUnits('player'));
        onlineStandaloneValidateDraft({version:1,units},onlineMe().faction);
        draftJson=JSON.stringify({version:1,units,revision:ONLINE.match.battleSetup?.revision});
        if(new TextEncoder().encode(draftJson).length>210000)throw Error('Состав превышает доступный размер сетевой комнаты. Удалите часть групп.');
    }catch(error){alert(error.message);return false;}
    const expectedRevision=ONLINE.match.battleSetup?.revision;
    return onlineStandaloneAttempt(()=>onlineStandaloneTransaction((room,role,update)=>{
        if(!onlineStandaloneRoom(room)||room.status!=='selecting')throw Error('Отправлять состав можно только после готовности (этап выбора юнитов)');
        if(room.battleSetup?.revision!==expectedRevision)throw Error('Обстановка изменилась — снимите готовность и настройте заново');
        const me=room.players[role],opp=room.players[role==='p1'?'p2':'p1'];
        onlineStandaloneValidateDraft(JSON.parse(draftJson),me.faction);
        const patch={['players.'+role+'.battleDraft']:draftJson,['players.'+role+'.draftReady']:true};
        if(opp?.draftReady && opp.battleDraft){
            const other=JSON.parse(opp.battleDraft);
            onlineStandaloneValidateDraft(other,opp.faction);
            if(other.revision!==expectedRevision)throw Error('Противнику нужно подтвердить новую обстановку');
            patch.status='placing';patch.battleId=Date.now();
        }
        update(patch);return true;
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
function onlineStandaloneEnsureSession() {
    if(!onlineStandaloneRoom() || !onlineMe()?.faction)return false;
    if(onlineStandaloneSession())return appData.campaign.online.code===ONLINE.code;
    const keys=['campaign','squads','map','currentBattleId','_battleBuilder','activeCards','modifiers','currentTime','currentTurn'];
    const data={};keys.forEach(key=>{data[key]=deepCloneGameData(appData[key]===undefined?null:appData[key]);});
    appData.onlineStandaloneBackup={data,actionPoints:deepCloneGameData(actionPoints),currentTurn,selectedFaction,inStandaloneBattle};
    appData.campaign={active:true,standaloneOnline:true,online:{code:ONLINE.code,role:ONLINE.role,playerId:ONLINE.playerId},opUnits:[],enemyOpUnits:[],activeBattles:[],currentTurn:1};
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
    if(setup.terrainJson && state.terrainRevision!==setup.revision){
        // A host's unsubmitted edits are not overwritten by a harmless lobby snapshot.
        if(ONLINE.role!=='p1' || !state.terrainDirty){
            const map=JSON.parse(setup.terrainJson);onlineStandaloneTerrainPayload(map);
            appData.map={...map,grid:deepCloneGameData(map.grid),enemySquads:[],centers:[],mode:'view'};
            TACTICAL_MAP_SIZE=Math.max(...Object.keys(map.grid).flatMap(k=>k.split(',').map(Number)))+1;
            appData.squads.forEach(s=>{delete s.hexPos;});initMap();state.localTerrainJson=setup.terrainJson;
        }
        state.terrainRevision=setup.revision;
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
    openTab(null,'battleTab');renderBattleBuilder();renderSquadSelector();updateUI();onlineStandaloneRenderPanel();saveData();return true;
}
function onlineStandaloneShowLobby() {
    saveData();showOnlyAppScreen('mainMenu');document.getElementById('mainMenu').style.display='none';
    document.getElementById('onlineModal').style.display='block';onlineBody('<div id="onlineLobbyBox"></div>');renderOnlineLobby();
}
function onlineStandaloneResume() {
    if(!onlineEnsureSubscribed())return false;
    if(!ONLINE.match){onlineStandaloneShowLobby();return true;}
    return ['lobby','selecting'].includes(ONLINE.match.status)?onlineStandaloneOpenPreparation():onlineStandaloneOpenBattle();
}
function onlineStandaloneRenderLobby() {
    if(!onlineStandaloneRoom())return false;
    const room=ONLINE.match,me=onlineMe(),opp=onlineOppData(),host=ONLINE.role==='p1';
    const box=document.getElementById('onlineLobbyBox');if(!box||!me)return true;
    const setup=room.battleSetup || {};
    const options=['BeVe','A.I.R.F.'].map(f=>`<option value="${f}" ${me.faction===f?'selected':''} ${opp?.faction===f?'disabled':''}>${f}</option>`).join('');
    box.innerHTML=`<h3>Отдельный онлайн-бой · ${onlineEscape(room.code)}</h3>
        ${room.status==='lobby'?onlineGameModeControl(room,host):'<p>Тип игры: отдельный бой</p>'}
        <p>Ваш состав и карточки выбираете вы. Карту и обстановку задаёт хост. Фракции игроков разные.</p>
        <label>Ваша фракция: <select id="onlineFaction" ${room.status==='lobby'?'':'disabled'} onchange="onlineSetFaction(this.value)"><option value="">Выберите</option>${options}</select></label>
        ${room.status==='lobby'?`<p><label>Атакует: <select id="onlineBattleAttacker" ${host?'':'disabled'} onchange="onlineStandaloneSetConfig('attackerRole',this.value)"><option value="p1" ${setup.attackerRole!=='p2'?'selected':''}>Хост</option><option value="p2" ${setup.attackerRole==='p2'?'selected':''}>Гость</option></select></label>
        <label>Вход атакующего: <select id="onlineBattleEntry" ${host?'':'disabled'} onchange="onlineStandaloneSetConfig('entryDir',this.value)">${PLACEMENT_DIRS.map(d=>`<option value="${d}" ${setup.entryDir===d?'selected':''}>${PLACEMENT_DIR_LABELS[d]}</option>`).join('')}</select></label></p>
        <button onclick="onlineStandaloneOpenPreparation()">Свой состав, карточки${host?' и карта':''}</button>
        <p>Карта: ${setup.terrainJson?'отправлена хостом · ревизия '+Number(setup.revision):'ещё не отправлена хостом'}</p>`
        :room.status==='selecting'?`<button onclick="onlineStandaloneOpenPreparation()">⚔️ Меню выбора юнитов и карточек</button>
        <p>Карта: ${setup.terrainJson?'отправлена хостом · ревизия '+Number(setup.revision):'ещё не отправлена хостом'}</p>`
        :'<button onclick="onlineStandaloneOpenBattle()">Открыть отдельный бой</button>'}
        <p>Вы: ${me.ready?'✅ готовы':'⏳ не готовы'}${(room.status==='selecting'||me.draftReady)?' · состав: '+(me.draftReady?'✅ отправлен':'⏳ не отправлен'):''} · Противник: ${opp?onlineEscape(opp.faction || 'фракция не выбрана')+' '+(opp.ready?'✅ готов':'⏳ не готов')+((room.status==='selecting'||opp.draftReady)?' · состав: '+(opp.draftReady?'✅ отправлен':'⏳ не отправлен'):''):'ожидание подключения'}</p>
        ${room.status==='finished'?'<p>'+onlineStandaloneResultText(room)+'</p>':''}`;
    return true;
}
function onlineStandaloneResultText(room) {
    return room.result?.winnerRole ? (room.result.winnerRole===ONLINE.role?'🏆 Победа':'Поражение') : '🟰 Ничья';
}
function onlineStandaloneRenderPanel() {
    let panel=document.getElementById('onlineStandalonePanel');
    if(!onlineStandaloneSession()){if(panel)panel.remove();return;}
    if(!panel){panel=document.createElement('section');panel.id='onlineStandalonePanel';panel.className='section';document.getElementById('battleTab').prepend(panel);}
    const me=onlineMe(),room=ONLINE.match;if(!me||!room)return;
    const host=ONLINE.role==='p1',opp=onlineOppData();
    const target=document.getElementById('mapTab').style.display==='block'?document.getElementById('playerTacticalActions'):document.getElementById('battleTab');
    if(target && panel.parentNode!==target)target.prepend(panel);
    // ⚡ v13.277 (п.2): три этапа подготовки — лобби (настройки + готовность),
    //    'selecting' (меню юнитов + карточки → отправка состава), затем бой.
    const lobbyStage=room.status==='lobby',selectingStage=room.status==='selecting';
    let stageHtml='';
    if(lobbyStage){
        stageHtml=`<p>Этап 1/3 · Настройки: режим, карта (хост), фракции, сторона атаки. Затем — готовность.</p>
        <button id="onlineBattleReady" onclick="onlineSetReady(${me.ready?'false':'true'})">${me.ready?'↩️ Снять готовность':'✅ Готов — к выбору юнитов'}</button>
        <button onclick="openTab(null,'${document.getElementById('mapTab').style.display==='block'?'battleTab':'mapTab'}');onlineStandaloneRenderPanel()">${document.getElementById('mapTab').style.display==='block'?'Свой состав':'Карта'}</button>
        ${host?`<button id="onlineBattlePublishMap" ${onlineStandaloneCanDraft()?'':'disabled'} onclick="onlineStandalonePublishTerrain()">Отправить текущую карту гостю</button>`:'<p>Карту редактирует только хост.</p>'}`;
    } else if(selectingStage){
        stageHtml=`<p>Этап 2/3 · Меню выбора юнитов: соберите взводы и распределите каждому карточки, затем отправьте состав противнику.</p>
        ${me.draftReady?`<p>✅ Состав отправлен${opp?(opp.draftReady?' · противник тоже отправил':' · ждём состав противника'):' · ждём противника'}.</p>
        <button id="onlineBattleDraft" onclick="onlineStandaloneSubmitDraft()">✏️ Изменить и отправить заново</button>`
        :`<button id="onlineBattleDraft" onclick="onlineStandaloneSubmitDraft()">⚔️ Отправить состав и карточки</button>`}
        <button onclick="openTab(null,'${document.getElementById('mapTab').style.display==='block'?'battleTab':'mapTab'}');onlineStandaloneRenderPanel()">${document.getElementById('mapTab').style.display==='block'?'Свой состав':'Карта'}</button>
        <button id="onlineBattleReady" onclick="onlineSetReady(false)">↩️ Снять готовность (к настройкам)</button>`;
    } else {
        stageHtml=`<p>${room.status==='finished'?onlineStandaloneResultText(room):'Расстановка и бой — по обычным тактическим правилам, без оперативной карты и остановок через 5 раундов.'}</p>
        ${room.status!=='finished'?'<button onclick="onlineStandaloneFinish(\'surrender\')">Сдаться</button><button onclick="onlineStandaloneFinish(\'draw\')">Предложить / принять ничью</button>':''}`;
    }
    panel.innerHTML=`<b>🌐 Отдельный бой · ${onlineEscape(room.code)}</b> <button onclick="onlineStandaloneShowLobby()">Комната</button>
        ${stageHtml}`;
    const legacy=document.getElementById('legacyBattleRoster');if(legacy)legacy.hidden=true;
    renderBattleBuilder();
}
function onlineStandaloneCreateBattle() {
    if(appData.currentBattleId)return;
    // ⚡ v13.277 (п.1): начало онлайн-боя — в логе не остаётся упоминаний о прошлом.
    try { clearBattleLogSurfaces(); } catch (e) {}
    const room=ONLINE.match,role=ONLINE.role,other=role==='p1'?'p2':'p1',setup=room.battleSetup;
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
    appData.campaign.activeBattles=[battle];appData.currentBattleId=battle.id;appData.map.activeSide=attacker;appData.map.attackerSide=attacker;
    appData._battleBuilder={player:appData.campaign.opUnits,enemy:appData.campaign.enemyOpUnits,serial:0};
    appData.activeCards=[];
    ['player','enemy'].forEach(side=>{
        (side==='player'?appData.campaign.opUnits:appData.campaign.enemyOpUnits).forEach(unit=>{
            getScopedCardRecordsForUnit(unit).forEach(({card,faction})=>appData.activeCards.push({...deepCloneGameData(card),faction,opUnitName:unit.name,opSide:side,active:true}));
        });
    });
    currentTurn=1;appData.currentTurn=1;inStandaloneBattle=false;resetAP();ensureBattleHQFlareSupply(battle);
    TACTICAL_MAP_SIZE=Math.max(...Object.keys(appData.map.grid).flatMap(k=>k.split(',').map(Number)))+1;
    ONLINE.started=true;appData.onlineStandalone.lastOppJson=null;saveData();onlinePushBattles(true);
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
    if(!onlineStandaloneSession()){
        if(!['lobby','selecting'].includes(ONLINE.match.status) && onlineMe()?.faction)onlineStandaloneOpenBattle();
        return;
    }
    if(appData.campaign.online?.code!==ONLINE.code)return;
    const prevOnlineStatus=ONLINE._lastStatus;
    ONLINE._lastStatus=ONLINE.match.status;
    // ⚡ v13.277 (п.1): бой завершён — ВСЯ информация о нём стирается из журнала
    //    у ОБОИХ клиентов (однократно — на переходе статуса).
    if (ONLINE.match.status === 'finished' && prevOnlineStatus !== 'finished') {
        try { clearBattleLogSurfaces(); } catch (e) {}
    }
    // ⚡ v13.277 (п.2): лобби и этап выбора юнитов ('selecting') — бою ещё не
    //    открываться: бой создаётся только на 'placing' (оба отправили состав).
    if(['lobby','selecting'].includes(ONLINE.match.status)){
        onlineStandaloneApplySetup();
        // Оба игроки прожали готовность → автоматически открываем меню выбора юнитов.
        if(ONLINE.match.status==='selecting' && prevOnlineStatus==='lobby'){
            try { onlineStandaloneOpenPreparation(); } catch (e) { console.warn('open unit menu:', e && e.message); }
        }
        renderBattleBuilder();onlineStandaloneRenderPanel();return;
    }
    if(!appData.currentBattleId){onlineStandaloneOpenBattle();return;}
    const battle=getTacticalBattleRecord(),other=ONLINE.role==='p1'?'p2':'p1';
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
}
function onlineStandaloneMapActionAllowed(mode) {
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
    const bar=document.getElementById('tacticalRoundBar');if(bar)bar.style.display='flex';
    const prep=document.getElementById('standalonePrepPanel');if(prep)prep.style.display=battle?'none':'';
    const mini=document.getElementById('campaignMiniMap');if(mini)mini.style.display='none';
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
