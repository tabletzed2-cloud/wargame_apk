// ⚡ BUILD-МАРКЕР: v13.283
// Shared operational playtest rules. No timers or hidden mission entities.
function reconRouteCheckpoint(unit, order) {
    if (!unit || !order || !order.reconRoute || unit.isInBattle) return false;
    const turn = Number(appData.campaign.currentTurn) || 1;
    if (order.reconPauseTurn === turn) return true;
    const points = order.reconPoints || [];
    const done = order.reconObservedPoints || (order.reconObservedPoints = []);
    const index = points.findIndex((p, i) => !done.includes(i) && p.observe !== false &&
        Number(p.col) === Number(unit.col) && Number(p.row) === Number(unit.row));
    if (index < 0) return false;
    const mission = {id:'route-'+order.id,unitId:appData.campaign.opUnits.indexOf(unit),assetName:unit.name,
        currentHex:{col:unit.col,row:unit.row},reportMethod:'radio'};
    observeInRange(unit, mission, typeof RECON_RANGE_STANDING === 'number' ? RECON_RANGE_STANDING : 5,
        {isScout:true,pauseBonus:2});
    done.push(index); order.reconPauseTurn = turn; order.status = 'active'; unit.ap = 0;
    log(`🔍 ${unit.name}: остановка для разведки (${unit.col},${unit.row}); движение продолжится в следующем оперативном ходу.`);
    return true;
}

// A live cable follows its endpoints; a physically cut cable is never healed here.
function extendMovingPhoneLines(unit) {
    if (typeof hardMode === 'undefined' || !hardMode.enabled || !Array.isArray(hardMode.phoneLines)) return 0;
    const units = appData.campaign.opUnits || [], id = units.indexOf(unit);
    if (id < 0) return 0;
    let count = 0;
    hardMode.phoneLines.forEach(line => {
        if (!line || ![Number(line.fromUnitId),Number(line.toUnitId)].includes(id) || (line.laying && !line.relayPending)) return;
        if (line.intact === false && !['movement','range'].includes(line.cutReason) && !line.relayPending) return;
        const from = units[line.fromUnitId], to = units[line.toUnitId];
        if (!from || !to || !hasActivePhoneAt(line.fromUnitId) || !hasActivePhoneAt(line.toUnitId)) return;
        const built = buildPhoneSignalRouteTo(from,to);
        if (!built.ok) {
            // ⚡ v13.258 (оп.п.4): ОБРЫВ КАБЕЛЯ — ТОЛЬКО ПО ФИЗИЧЕСКОМУ
            //    ПЕРЕСЕЧЕНИЮ ЛИНИИ ЮНИТОМ. Если враг стоит на трассе (рядом
            //    идёт сражение), кабель ЦЕЛ: линия помечается как временно
            //    недоступная и оживает сама, когда противник уйдёт. Рвём только
            //    физические причины — кабель не дотягивается или гекс непроходим.
            line.laying = false;
            if (typeof phoneRouteEnemyTransientFailure === 'function' && phoneRouteEnemyTransientFailure(from, to)) {
                line.blockedReason = 'противник на трассе';
                line.intact = true;
                if (['range', 'movement'].includes(line.cutReason)) { delete line.cutReason; delete line.cutHex; }
                return;
            }
            line.intact = false;
            line.cutReason = 'range';
            return;
        }
        line.path = built.route.map(p => ({col:p.col,row:p.row}));
        line.fromHex = `${from.col},${from.row}`; line.toHex = `${to.col},${to.row}`;
        line.intact=true;line.laying=false;delete line.relayPending;
        delete line.blockedReason;
        if (['range','movement'].includes(line.cutReason)) {delete line.cutReason;delete line.cutHex;}
        count++;
    });
    return count;
}

// Stealth is checked once per enemy per turn, not once per route step/UI refresh.
// At distance 2+: +3 concealment => only a natural 10 detects within normal LOS.
function signalRepairContact(task, opponents, col, row) {
    const turn = Number(appData.campaign.currentTurn) || 1;
    if (task.contactTurn !== turn) {task.contactTurn=turn;task.contactsChecked=[];task.detectedBy=[];}
    for (const enemy of opponents || []) {
        // ⚡ v13.215 (п.10): разбитый/отступивший взвод не способен стрелять по
        //    связистам — раньше «застрявший» отряд, потерпевший поражение,
        //    останавливал или умерщвлял ремонт линии без всякого боя.
        if (!enemy || enemy.isDestroyed || enemy.isSurrendered || enemy.isInBattle ||
            enemy.isRetreated || enemy.status === 'retreated' || enemy.status === 'surrendered' ||
            !Number.isFinite(enemy.col) || !Number.isFinite(enemy.row)) continue;
        const distance = getOpHexDistance(col,row,enemy.col,enemy.row);
        if (distance > 3) continue;
        const key = `${enemy.name}:${enemy.col},${enemy.row}`;
        if (distance === 0 || task.detectedBy.includes(key)) return enemy;
        if (task.contactsChecked.includes(key)) continue;
        if (typeof opLineOfSightBlocked === 'function' && opLineOfSightBlocked(enemy.col,enemy.row,col,row)) continue;
        task.contactsChecked.push(key);
        const roll = typeof rollD10 === 'function' ? rollD10() : Math.floor(Math.random()*10)+1;
        if (distance === 0 || roll >= (distance === 1 ? 8 : 10)) {
            task.detectedBy.push(key); return enemy;
        }
    }
    return null;
}
function signalRepairsHitByShelling(hexKey) {
    if (typeof hardMode === 'undefined') return;
    const hit = () => (typeof rollD6 === 'function' ? rollD6() : Math.floor(Math.random()*6)+1) >= 5;
    (hardMode.phoneLineRepairTasks || []).slice().forEach(task => {
        if (`${task.col},${task.row}` !== String(hexKey) || !hit()) return;
        const line = (hardMode.phoneLines || []).find(l => l.id === task.lineId);
        if (line) losePhoneLineRepairTeam(task,line,{name:'артиллерийский обстрел'});
    });
    hardMode.enemyPhoneRepairs = (hardMode.enemyPhoneRepairs || []).filter(task => {
        if (String(task.cutHex) !== String(hexKey) || !hit()) return true;
        const line = (hardMode.enemyPhoneLines || []).find(l => l.id === task.lineId);
        if (line) {line.repairCooldownTurn=(Number(appData.campaign.currentTurn)||1)+2;line.repairBlockedByPlayer=true;}
        // No report to the player: losses of a concealed enemy repair party are private.
        return false;
    });
}
function enemyCableCutPublicNotice(line) {
    const key = String(line && line.cutHex || '');
    return /^-?\d+,-?\d+$/.test(key) ? `✂️ На гексе (${key}) перерезан телефонный кабель противника.` : '✂️ Перерезан телефонный кабель противника.';
}

// Depots are laid out after the fighting units, using a real wheeled-truck proxy.
function operationalSupplyDeployment(unit, zone, allies, opponents) {
    const truck = {name:'Грузовик снабжения',type:'supply_truck',mobility:'vehicle'};
    const distance = (a,b) => getOpHexDistance(a.col,a.row,b.col,b.row);
    const friends = (allies || []).filter(u => u && u!==unit && !u.isDestroyed && Number.isFinite(u.col) && Number.isFinite(u.row));
    const threats = (opponents || []).filter(u => u && !u.isDestroyed && Number.isFinite(u.col) && Number.isFinite(u.row));
    return (zone || []).filter(p => Number.isFinite(getOpMoveCost(truck,p.col,p.row,p.col,p.row)) &&
        (typeof getOpHexNeighbors !== 'function' || getOpHexNeighbors(p.col,p.row).some(n => Number.isFinite(getOpMoveCost(truck,p.col,p.row,n.col,n.row)))))
        .map(p => {
            const distances = friends.map(u => distance(p,u)), mean=distances.length?distances.reduce((a,b)=>a+b,0)/distances.length:0;
            const variance=distances.length?distances.reduce((a,b)=>a+(b-mean)**2,0)/distances.length:0;
            const danger=threats.length?Math.min(...threats.map(u => distance(p,u))):8;
            const occupied=friends.filter(u => distance(p,u)===0).length;
            return {...p,score:mean+Math.sqrt(variance)*0.8+Math.max(0,6-danger)*4+occupied*3};
        }).sort((a,b)=>a.score-b.score || a.row-b.row || a.col-b.col)[0] || null;
}

// Seek a continuous passable lane through the incoming edge, not the worst
// terrain anywhere in the destination hex. Samples stay inside the two hexes.
function opLayerSegmentHitsPolygon(a, b, points) {
    if (opPointInPolygon(a.x,a.y,points) || opPointInPolygon(b.x,b.y,points)) return true;
    const cross=(p,q,r)=>(q.x-p.x)*(r.y-p.y)-(q.y-p.y)*(r.x-p.x);
    const on=(p,q,r)=>Math.abs(cross(p,q,r))<1e-7 &&
        r.x>=Math.min(p.x,q.x)-1e-7 && r.x<=Math.max(p.x,q.x)+1e-7 &&
        r.y>=Math.min(p.y,q.y)-1e-7 && r.y<=Math.max(p.y,q.y)+1e-7;
    return points.some((point,i)=>{
        const next=points[(i+1)%points.length],c={x:point[0],y:point[1]},d={x:next[0],y:next[1]};
        return (cross(a,b,c)*cross(a,b,d)<0 && cross(c,d,a)*cross(c,d,b)<0) ||
            on(a,b,c) || on(a,b,d) || on(c,d,a) || on(c,d,b);
    });
}
function opLayerFootCorridor(fromCol,fromRow,toCol,toRow) {
    if (!opLayersReady() || !Number.isFinite(fromCol) || !Number.isFinite(fromRow)) return null;
    const a=opHexSourcePoint(fromCol,fromRow),b=opHexSourcePoint(toCol,toRow);
    if (!a || !b) return null;
    const dx=b.x-a.x,dy=b.y-a.y;
    const layers=appData.campaign.opLayers.layers;
    const typesAt=(x,y)=>Object.keys(layers).filter(id => (layers[id] || []).some(poly =>
        Array.isArray(poly.points) && opPointInPolygon(x,y,poly.points)));
    let best=null;
    for (const offset of [-0.27,-0.18,-0.09,0,0.09,0.18,0.27]) {
        const terrain=new Set();let blocked=false;
        const point=t=>({x:a.x+dx*t-dy*offset,y:a.y+dy*t+dx*offset});
        // Exact intersection for blockers prevents skipping a thin river or bog
        // between samples. Sampling below is only for traversable terrain cost.
        if (['water','swamp_impassable'].some(id=>(layers[id] || []).some(poly=>
            Array.isArray(poly.points) && opLayerSegmentHitsPolygon(point(0.40),point(0.82),poly.points)))) continue;
        for (let step=0;step<=12;step++) {
            const t=0.40+step*0.035;
            const types=typesAt(a.x+dx*t-dy*offset,a.y+dy*t+dx*offset);
            if (types.includes('water') || types.includes('swamp_impassable')) {blocked=true;break;}
            types.forEach(type=>terrain.add(type));
        }
        if (blocked) continue;
        const cost=[...terrain].some(t=>/^height[123]$/.test(t)) || terrain.has('swamp_passable')?3:2;
        if (!best || cost<best.cost) best={cost,types:[...terrain]};
    }
    return best;
}

// No tactical commitment without intelligence, unless the commander explicitly
// accepts a blind assault after a bounded, unsuccessful reconnaissance phase.
function operationalAIReconPreparation(campaign, faction, units) {
    const intel=(campaign.opUnits || []).filter(u=>u && !u.isDestroyed && !u.isSurrendered && u.detected===true);
    const state=campaign.enemyAIRecon || (campaign.enemyAIRecon={startedTurn:Number(campaign.currentTurn)||1});
    if (intel.length) {state.reportTurn=Number(campaign.currentTurn)||1;state.reportCount=intel.length;return null;}
    if (state.blindAssault || campaign.enemyAIBlindAssault) return null;
    const turn=Number(campaign.currentTurn)||1;
    if (turn-state.startedTurn>=3) {
        state.blindAssault=true;state.blindAssaultTurn=turn;
        log('🧠 Противник: разведка не дала контактов за три хода; командир сознательно допускает наступление вслепую.');
        return null;
    }
    let scouts=(units || []).filter(u=>!u.isDestroyed && !u.isSurrendered && operationalAIRole(u)==='recon');
    if (!scouts.length) scouts=(units || []).filter(u=>['mobile','infantry'].includes(operationalAIRole(u))).slice(0,1);
    state.scoutNames=scouts.map(u=>u.name);
    return {version:0,faction,strategyId:'recon_pending',label:'Разведка перед выбором тактики',mode:'recon_prepare',
        selectedAtTurn:turn,plan:{},reconPending:true};
}

function tacticalOperationalPassengerOnHex(passenger, units, anchor) {
    return !!(passenger && passenger.embarkedInBtr && (units || []).some(carrier => carrier &&
        Number(carrier.col) === Number(anchor.col) && Number(carrier.row) === Number(anchor.row) &&
        (carrier.embarkedUnit === passenger.name ||
         (appData.campaign.opUnits || [])[carrier.embarkedUnitId] === passenger ||
         (appData.campaign.enemyOpUnits || [])[carrier.embarkedUnitId] === passenger ||
         (carrier.embarkedUnitIds || []).some(i => (appData.campaign.opUnits || [])[i] === passenger ||
             (appData.campaign.enemyOpUnits || [])[i] === passenger))));
}
function tacticalBtrCanFire(squad) {
    if (!squad || !squad.armor || !/БТР|BTR|Llanero/i.test(squad.name || '')) return true;
    const list = (appData.map?.enemySquads || []).includes(squad) ? appData.map.enemySquads : appData.squads;
    return tacticalBtrPassengerIndices(squad).some(index => {
        const passenger = (list || [])[index];
        return passenger && passenger.hidden && !passenger.isDestroyed && !passenger.isRetreated && (passenger.fighters || []).some(f => f && f.hp > 0);
    });
}
function operationalEscortStealth(leader) {
    const id = (appData.campaign.opUnits || []).indexOf(leader);
    const orders = typeof getAllOrdersList === 'function' ? getAllOrdersList() : [];
    const active = orders.filter(o => o && !['completed','cancelled'].includes(o.status) &&
        (o.type === 'company_order' ? (o.subUnitIdsAll || o.subUnitIds || []).map(Number).includes(id) : Number(o.toUnitId) === id));
    const executing=active.filter(order=>order.status==='active');
    const latest = executing[executing.length - 1] || active[active.length - 1];
    const step = latest?.series?.find(s => s && !['completed','cancelled'].includes(s.status)) || latest;
    return !!(step ? step.stealth : leader.stealthMove);
}
function tacticalSurrenderEligible(losers, opponents) {
    const living = list => (list || []).filter(s => s && !s.isDestroyed && !s.isRetreated &&
        !s.isSurrendered && !['destroyed','retreated','surrendered'].includes(s.status) &&
        (s.fighters || []).some(f => f && f.hp > 0));
    const surrendering = living(losers), foes = living(opponents);
    return surrendering.length > 0 && surrendering.every(s =>
        tacticalMoraleCurrent(s) === 0 &&
        ['ammoSmall','ammoOrdnance','grenades'].every(key => !(Number(s[key]) > 0)) &&
        foes.some(enemy => {const d=tacticalSquadsDistance(s,enemy);return d !== null && d <= 3;}));
}
function tacticalApplySuperiorityPressure(side) {
    const ownSide = side === 'enemy' ? 'enemy' : 'player';
    const otherSide = ownSide === 'player' ? 'enemy' : 'player';
    const own = tacticalSideSquads(ownSide), other = tacticalSideSquads(otherSide);
    const active = list => (list || []).filter(s => s && !s.isDestroyed && !s.isRetreated && !s.isSurrendered &&
        !['destroyed','retreated','surrendered'].includes(s.status) &&
        (s.fighters || []).some(f => f && Number(f.hp) > 0));
    const ownActive = active(own), otherActive = active(other);
    const count = list => list.reduce((n,s) => n+(s.fighters || []).filter(f => f && Number(f.hp) > 0).length, 0);
    const ours = count(ownActive), theirs = count(otherActive);
    // Давление проверяется только за завершённую фазу численно меньшей
    // стороны и только при превосходстве не менее 1,5×. Небольшой перевес
    // вроде 51 против 50 не должен быстро размывать боевой дух;
    // равные силы и отсутствие живых противников давление тоже не создают.
    const minimumSuperiorityRatio = 1.5;
    if (!ours || !theirs || theirs < ours * minimumSuperiorityRatio) return null;

    const difference = theirs - ours;
    const battle = typeof getTacticalBattleRecord === 'function' ? getTacticalBattleRecord() : null;
    const map = appData && appData.map || {};
    const placement = (battle && battle.placement) || map.placement || {};
    const attackerSide = placement.attackerSide || map.attackerSide || 'player';
    const meeting = placement.battleMode === 'meeting' || map.battleMode === 'meeting';
    // Обороняющийся получает +1 к проверке на удержание. Во встречном бою
    // отдельной обороняющейся стороны нет, поэтому бонус не применяется.
    const roleMod = !meeting && ownSide !== attackerSide ? 1 : 0;
    const numericalMod = Math.floor(difference / 2);
    const averageMorale = list => {
        if (!list.length) return 100;
        const values = list.map(s => {
            const value = typeof tacticalMoraleCurrent === 'function' ? tacticalMoraleCurrent(s) : Number(s.currentMorale);
            return Number.isFinite(value) ? value : 100;
        });
        return values.reduce((sum, value) => sum + value, 0) / values.length;
    };
    // Разница в духе даёт от −4 до +4 модификатора; чем выше дух
    // численно меньшей стороны, тем легче ей устоять.
    const moraleMod = Math.round((averageMorale(ownActive) - averageMorale(otherActive)) / 25);
    const roll = typeof rollD6 === 'function' ? rollD6() : Math.floor(Math.random() * 6) + 1;
    const total = roll + moraleMod + roleMod - numericalMod;
    const held = total >= 5;
    const loss = held ? 0 : 5 + difference;

    if (!held) {
        ownActive.forEach(s => {
            if (typeof tacticalChangeMoralePoints === 'function') tacticalChangeMoralePoints(s, -loss);
            else {
                s.currentMorale = Math.max(0, tacticalMoraleCurrent(s) - loss);
                if (typeof currentSquad !== 'undefined' && currentSquad === s) morale = s.currentMorale;
            }
        });
    }
    const result = {side: ownSide, opponentSide: otherSide, ours, theirs, difference,
        roll, moraleMod, roleMod, numericalMod, total, held, loss};
    if (typeof log === 'function') {
        log(`🫡 Численное давление: ${ownSide} ${ours} против ${theirs}; d6=${roll}, `+
            `дух ${moraleMod >= 0 ? '+' : ''}${moraleMod}, роль +${roleMod}, численность −${numericalMod}, итого ${total}. `+
            (held ? 'Отряды удерживаются.' : `Дух ${loss} очков: мораль не выдержала.`));
    }
    return result;
}

// Roll both forces BEFORE applying either loss. A wiped defender still strikes
// in this exchange; combat is resolved once per pair per tactical phase.
function tacticalMeleeRollDamage(squad) {
    if (squad.isRouting || squad.isRetreated || squad.isSurrendered ||
        (typeof tacticalMoraleIsSuppressed==='function' && tacticalMoraleIsSuppressed(squad))) return 0;
    let bonus=0;
    for (const key of ['spanishFury','porLaRevolucion']) {
        const effect=squad.effects?.[key];
        if (effect?.active && !effect.used) {bonus++;effect.used=true;}
    }
    if (squad.effects?.calvinistRestraint) bonus--;
    const weapons=getFactionWeapons(squad.faction) || [];
    squad.lastMeleeRolls=[];
    return (squad.fighters || []).reduce((damage,f) => {
        if (!f || f.hp<=0) return damage;
        const weapon=weapons.find(w=>w.name===f.weapon);
        const mod=bonus+(/винтовка|карабин/i.test(weapon?.name || '')?1:0)+
            ((f.awards || []).includes('melee')?1:0);
        let die=rollD6();
        if (squad.flemishFury || squad.meleeNoOne || (squad.appliedCards || []).includes('Фламандская Фурия')) {
            while (die === 1) die = rollD6();
        }
        squad.lastMeleeRolls.push(die);
        return damage+(die+mod>=5?3:0);
    },0);
}
function tacticalResolveMeleePair(a,b) {
    // a — сторона, которая инициирует разрешение обмена. Отряд с духом
    // ниже 30% не начинает рукопашную ни вручную, ни автоматически. Если
    // инициирует высокий дух a, низкий дух b не даёт ему ответного урона.
    if (!a || !b || a.armor || b.armor || a.isDestroyed || b.isDestroyed ||
        tacticalDotMeleeImmune(a) || tacticalDotMeleeImmune(b) || tacticalSquadsDistance(a,b)!==0) return false;
    if (typeof tacticalMoraleIsSuppressed === 'function' && tacticalMoraleIsSuppressed(a)) return false;
    const turn = typeof currentTurn !== 'undefined' ? currentTurn : 1;
    const all=[...(appData.squads || []),...(appData.map.enemySquads || [])];
    const key=[all.indexOf(a),all.indexOf(b)].sort((x,y)=>x-y).join(':');
    const rounds=appData.map.meleePairRounds || (appData.map.meleePairRounds={});
    if (rounds[key]===turn) return false;
    rounds[key]=turn;
    const aDamage=a.meleeResolvedTurn===turn?0:tacticalMeleeRollDamage(a), bDamage=b.meleeResolvedTurn===turn?0:tacticalMeleeRollDamage(b);
    const result=()=>({damage:0,killed:[],wounded:[],notes:[]});
    applyDamagePointsToEnemy(b,aDamage,result());
    applyDamagePointsToEnemy(a,bDamage,result());
    // Одна общая вспышка обмена: в онлайн-бою она попадёт в тот же
    // визуальный канал, что выстрелы и лечение санитара.
    try {
        if (typeof spawnTacticalCombatFx === 'function') {
            const aSide = (appData.squads || []).includes(a) ? 'player' : 'enemy';
            spawnTacticalCombatFx(a, b, {
                kind: 'melee', side: aSide,
                label: (aDamage || bDamage) ? '-' + Math.max(aDamage, bDamage) : '',
                tone: (aDamage || bDamage) ? 'hit' : 'miss'
            });
        }
    } catch (e) {}
    a.meleeResolvedTurn=turn;b.meleeResolvedTurn=turn;
    tacticalChangeMorale(a,-1);tacticalChangeMorale(b,-1);
    if (!a.isDestroyed && (b.isDestroyed || aDamage>0)) tacticalChangeMorale(a,b.isDestroyed?3:1);
    if (!b.isDestroyed && (a.isDestroyed || bDamage>0)) tacticalChangeMorale(b,a.isDestroyed?3:1);
    [[a,b,aDamage],[b,a,bDamage]].forEach(([attacker,target,damage])=>{
        const index=(appData.squads || []).indexOf(attacker);
        if (index<0) return;
        target.lastAwardAttackerSquadName=attacker.name;target.lastAwardAttackerSquadIdx=index;
        if (typeof recordTacticalAwardCombatEvent==='function') recordTacticalAwardCombatEvent(attacker,'melee',target);
        if (target.isDestroyed && typeof recordTacticalAwardEnemyDefeat==='function')
            recordTacticalAwardEnemyDefeat(attacker,target,(appData.map.enemySquads || []).indexOf(target));
    });
    log(`⚔️ Рукопашная «${a.name}» ↔ «${b.name}»: одновременный урон ${aDamage} / ${bDamage}.`);
    if (typeof tacticalClearMeleeEngagement==='function') {
        if (a.isDestroyed) tacticalClearMeleeEngagement(a);
        if (b.isDestroyed) tacticalClearMeleeEngagement(b);
    }
    saveData();updateUI();redrawMap();
    return true;
}

// ⚡ v13.267 (доктрина, п.6): пехота у своих позиций бросает гранаты/бутылки КС
//    в проезжающую мимо бронетехнику — кататься через оборону безнаказанно нельзя.
//    Срабатывает при движении броны: на гексе отряда или на соседнем гексе.
//    • бутылки КС (effects.molotov) —90 %, расход1 из grenades;
//    • связка гранат —70 %, нужно ≥7 шт, расход7;
//    • подавленный (suppressed) или сломленный духом (<45 %) отряд не бросает;
//    • расчёты (пехота на броне/в машине) не бросают.
function tacticalVehiclePassGrenadeCheck(vehicle) {
    try {
        if (!vehicle || !(vehicle.armor || vehicle.isVehicle)) return false;
        if (vehicle.isDestroyed || vehicle.isRetreated || vehicle.isSurrendered) return false;
        const map = appData && appData.map;
        if (!map || !map.grid || typeof getBattleSquadHex !== 'function' || typeof hexGridDistance !== 'function') return false;
        const enemySide = (map.enemySquads || []).includes(vehicle);
        const ownList = enemySide ? (map.enemySquads || []) : (appData.squads || []);
        const foeList = enemySide ? (appData.squads || []) : (map.enemySquads || []);
        const vIdx = ownList.indexOf(vehicle);
        if (vIdx < 0) return false;
        const vHex = getBattleSquadHex(map.grid, vIdx, enemySide);
        if (!vHex) return false;
        let hit = null;
        foeList.forEach((inf, i) => {
            if (hit) return;
            if (!inf || inf.isDestroyed || inf.isRetreated || inf.isSurrendered) return;
            if (inf.armor || inf.isVehicle) return; // расчёты пулемётов/миномётов/орудий не бросают
            if (!(inf.fighters || []).some(f => f && f.hp > 0 && !f.isAway)) return;
            if (inf.suppressed) return; // подавлен — тихо
            const morale = typeof squadMoraleRatio === 'function' ? squadMoraleRatio(inf)
                : (Number.isFinite(Number(inf.currentMorale)) ? Number(inf.currentMorale) / 100 : 1);
            if (!(morale >= 0.45)) return; // дух сломлен — не бросает
            const iHex = getBattleSquadHex(map.grid, i, !enemySide);
            if (!iHex) return;
            if (hexGridDistance(vHex.col, vHex.row, iHex.col, iHex.row) > 1) return; // свой или соседний гекс
            const grenades = Number(inf.grenades || 0);
            const hasBottle = !!(inf.effects && inf.effects.molotov) && grenades > 0;
            if (hasBottle) {
                if (Math.random() < 0.9) hit = { inf, kind: 'molotov', cost: 1 };
            } else if (grenades >= 7) {
                if (Math.random() < 0.7) hit = { inf, kind: 'grenades', cost: 7 };
            }
        });
        if (!hit) return false;
        // Расход: бутылка или связка из7 гранат; не хватает — не бросили.
        const left = Number(hit.inf.grenades || 0);
        if (left < hit.cost) return false;
        hit.inf.grenades = left - hit.cost;
        const res = { notes: [] };
        const source = hit.kind === 'molotov' ? 'molotov' : 'grenades';
        const openTop = typeof armorIsOpenTop === 'function' && armorIsOpenTop(vehicle);
        if (typeof mapActionOpenTopStrike === 'function') mapActionOpenTopStrike(vehicle, source, 1, res);
        else if (openTop && typeof armorOpenTopCabinStrike === 'function') armorOpenTopCabinStrike(vehicle, source, 1, res);
        // Закрытая машина: связка рвётся об броню — шанс повредить ходовую.
        if (!openTop && hit.kind === 'grenades' && !vehicle.isImmobilized && Math.random() < 0.25) {
            vehicle.isImmobilized = true;
            try { log(`🛞 «${vehicle.name}»: связка гранат повредила ходовую — машина обездвижена.`); } catch (e) {}
        }
        try {
            log(hit.kind === 'molotov'
                ? `🍾 «${hit.inf.name || 'Пехота'}»: бутылка КС прилетела в проезжающую «${vehicle.name}»!`
                : `💣 «${hit.inf.name || 'Пехота'}»: связка гранат прилетела в проезжающую «${vehicle.name}»!`);
            if (res.notes && res.notes.length) log(`   ${res.notes.join('; ')}`);
        } catch (e) {}
        return true;
    } catch (e) { return false; }
}

// A movement event is local intelligence: only this observer and opposing
// infantry within two actual hexes may participate. Never rescan distant units.
function tacticalMovementContactChecks(observer) {
    // ⚡ v13.267 (доктрина, п.6): проезд бронетехники мимо пехоты — броски
    //    гранат/бутылок КС по движущейся машине (все пути движения проходят
    //    через эту функцию).
    if (typeof tacticalVehiclePassGrenadeCheck === 'function') tacticalVehiclePassGrenadeCheck(observer);
    const map=appData && appData.map;
    const alive=s=>s && !s.isDestroyed && !s.isRetreated && !s.isSurrendered &&
        !['destroyed','retreated','surrendered'].includes(s.status) &&
        (s.fighters || []).some(f=>f && f.hp>0 && !f.isAway);
    if (!map?.grid || !alive(observer)) return {checked:0,detected:0};
    const enemy=(map.enemySquads || []).includes(observer);
    const own=enemy?map.enemySquads:appData.squads;
    const pos=getBattleSquadHex(map.grid,own.indexOf(observer),enemy);
    const result={checked:0,detected:0};
    if (!pos) return result;
    if (typeof tacticalCheckRoutExitZones === 'function') tacticalCheckRoutExitZones();
    const night=typeof isNightTime==='function' && isNightTime() && !tacticalIlluminationActive();
    (enemy?appData.squads:map.enemySquads || []).forEach((target,index)=>{
        if (!alive(target) || (target.detected && !target.hidden) || target.camouflaged ||
            (typeof isArmoredTacticalSquad==='function' && isArmoredTacticalSquad(target))) return;
        const tp=getBattleSquadHex(map.grid,index,!enemy);
        if (!tp) return;
        const distance=hexGridDistance(pos.col,pos.row,tp.col,tp.row);
        if (distance>2) return;
        result.checked++;
        // Noise is evidence, not permission to see through hills or smoke.
        const visible=tacticalObserverCanSeeHex(observer,pos.key,tp.key,night,map);
        if (!visible && distance>0) return;
        // ⚡ v13.240: днём соседний гекс на виду — всегда; ночью — 99 %.
        const daylight=!night && !(typeof tacticalDaylightNow==='function' && !tacticalDaylightNow());
        const revealed=distance===0 || (distance===1 ? (daylight || Math.random()<0.99) :
            rollD10()+autoTacticalDetectionMod(target,observer)+(target.noiseMarker?2:0)>=8);
        if (!revealed) return;
        target.hidden=false;target.detected=true;target.noiseMarker=false;
        if (typeof tacticalClearArmoredNoise==='function') tacticalClearArmoredNoise(target);
        result.detected++;
        // Never expose names/coordinates of a still concealed player to the UI.
        log(enemy?'🔍 Противник обнаружил ваше отделение при сближении.':`🔍 При сближении обнаружен «${target.name || 'отряд'}».`);
    });
    return result;
}

function tacticalAISupplyAction(squad,index) {
    const map=appData.map;
    if (!squad || squad.hidden || squad.isDestroyed || squad.isRetreated || squad.isSurrendered || squad.isRouting ||
        (squad.fighters || []).some(f=>f && f.isAway && f.ammoRun) || tacticalIsMeleeEngaged(squad)) return false;
    const pos=getBattleSquadHex(map.grid,index,true);
    if (!pos || !activeSupplyPointKeys(map,'enemy').length) return false;
    const weapons=getFactionCrewWeapons(squad.faction) || [];
    const hasGun=(squad.crewInstances || []).some(ci=>ci && ci.active!==false &&
        weapons.some(w=>w.name===ci.weaponName && ['at_gun','tank_gun','mortar'].includes(w.type)));
    const fields=[...(hasGun?['ammoOrdnance']:[]),'ammoSmall'];
    const source=tacticalAmmoSourceUnit(squad,'enemy');
    const field=fields.find(f=>{
        const full=tacticalAmmoCapacity(squad,f,'enemy');
        const kind=f==='ammoOrdnance'?'ordnance':'small';
        return full>0 && Number(squad[f])<=full*0.2 && Number(source?.ammoReserve?.[kind])>0;
    });
    if (!field) return false;
    const context={side:'enemy',ai:true,squad,index};
    if (!tacticalActionAllowed(squad,'utility',true,context)) return false;
    const point=nearestSupplyPoint(map,pos.key,'enemy');
    if (!point) return false;
    const runners=mapActionEligibleAmmoRunners(squad);
    // Match player runner eligibility; never send the last available soldier.
    if (!runners.length ||
        (squad.fighters || []).filter(f=>f && f.hp>0 && !f.isAway).length<2) return false;
    const fighter=runners[0].fighter;
    if (!tacticalDispatchAmmoRunner(squad,fighter,'enemy',pos,point,field==='ammoOrdnance'?'2':'1')) return false;
    log('📦 Противник отправил бойца к своему пункту боепитания.');
    return true;
}

// Search actual evidence or unexamined terrain; do not read undiscovered
// opponents' positions to choose where to point binoculars.
function tacticalAIReconAction(squad,index) {
    const map=appData.map,turn=Number(currentTurn)||1;
    if (!squad || squad.hidden || squad.isDestroyed || squad.isSurrendered || squad.isRetreated || squad.isRouting ||
        !mapActionCanUseBinoculars(squad) || tacticalIsMeleeEngaged(squad) ||
        squad.tacticalAIReconTurn===turn || getTacticalSideAP(squad,'enemy')<2) return false;
    const pos=getBattleSquadHex(map.grid,index,true);
    if (!pos) return false;
    const noise=new Set((map.tacticalNoiseMarkers || []).filter(m=>m && m.viewerSide==='enemy' && Number(m.expiresTurn)>=turn)
        .map(m=>`${m.col},${m.row}`));
    const visible=(appData.squads || []).filter(s=>s && s.detected && !s.hidden && !s.camouflaged && !s.isDestroyed && !s.isRetreated);
    const known=visible.map(s=>getBattleSquadHex(map.grid,appData.squads.indexOf(s),false)).filter(Boolean);
    const examined=map.tacticalAIReconExamined || (map.tacticalAIReconExamined={});
    const candidates=Object.keys(map.grid).map(key=>{
        const [col,row]=key.split(',').map(Number),distance=hexGridDistance(pos.col,pos.row,col,row);
        const age=turn-Number(examined[key] ?? -100);
        const contact=known.some(p=>hexGridDistance(p.col,p.row,col,row)<=1);
        return {key,col,row,distance,score:(noise.has(key)?100:0)+(contact?10:0)+Math.min(10,age)-Math.abs(distance-4)};
    }).filter(p=>p.distance>0 && p.distance<=8 && (examined[p.key]==null || turn-Number(examined[p.key])>=2))
        .sort((a,b)=>b.score-a.score || a.key.localeCompare(b.key));
    for (const candidate of candidates) {
        if (!mapActionUseBinocularsForSide(index,candidate.key,'enemy')) continue;
        examined[candidate.key]=turn;squad.tacticalAIReconTurn=turn;return true;
    }
    return false;
}

// Finite platoon stocks. Tactical squads are snapshots; their owner's reserve
// remains on the operational unit and must never be cloned/re-created per trip.
function tacticalAmmoInitializeUnit(unit) {
    const reserve=platoonAmmoReserveInit(unit);
    if (!reserve) return null;
    const squads=operationalAmmoSquads(unit);
    if (!Number.isFinite(Number(reserve.grenades))) {
        reserve.grenades=Math.ceil(squads.reduce((n,s)=>n+Math.max(0,Number(s.grenades)||0),0)*PLATOON_AMMO_RESERVE_RATIO);
    }
    if (!Number.isFinite(Number(reserve.initialgrenades))) {
        reserve.initialgrenades=reserve.grenades+squads.reduce((n,s)=>n+Math.max(0,Number(s.grenades)||0),0);
    }
    squads.forEach((s,i)=>{
        const cap=reserve.caps[String(s.name || `squad${i}`)];
        if (cap && cap.grenades==null) cap.grenades=Math.max(0,Number(s.grenades)||0);
    });
    return reserve;
}

function tacticalAmmoSourceUnit(squad,side) {
    if (!squad) return null;
    const campaign=appData.campaign || {},map=appData.map;
    const units=side==='enemy'?(campaign.enemyOpUnits || []):(campaign.opUnits || []);
    const find=list=>{
        for (const unit of list) {
            if (!unit) continue;
            if (squad.opUnitName ? unit.name===squad.opUnitName : operationalAmmoSquads(unit).includes(squad)) return unit;
            const nested=find(unit.vehicleList || []);
            if (nested) return nested;
        }
        return null;
    };
    let unit=find(units);
    if (!unit && campaign.active) return null; // missing owner is NOT an unlimited supply point
    if (!unit && map) {
        // Standalone scenarios have no operational roster. Keep one finite pool
        // per side/platoon in the saved map, never a new pool per runner.
        const groups=map.tacticalAmmoReserves ||= {player:{},enemy:{}};
        const pools=groups[side] ||= {};
        const owner=String(squad.opUnitName || 'standalone');
        const squads=(side==='enemy'?(map.enemySquads || []):(appData.squads || []))
            .filter(s=>s && String(s.opUnitName || 'standalone')===owner);
        if (!pools[owner]) {
            const initial={name:owner,squads};
            tacticalAmmoInitializeUnit(initial);
            pools[owner]=initial.ammoReserve;
        }
        unit={name:owner,squads,ammoReserve:pools[owner]};
    }
    if (!unit || unit.isDestroyed || unit.isSurrendered) return null;
    tacticalAmmoInitializeUnit(unit);
    return unit;
}

function tacticalAmmoCapacity(squad,field,side) {
    const full=Number(squad[field+'Full']);
    if (Number.isFinite(full) && full>0) return full;
    const source=tacticalAmmoSourceUnit(squad,side);
    const kind={ammoSmall:'small',ammoOrdnance:'ordnance',grenades:'grenades'}[field];
    const recorded=Number(source?.ammoReserve?.caps?.[squad.name]?.[kind]) || 0;
    const capacity=typeof supplySquadCapacity==='function'?supplySquadCapacity(squad,field):0;
    return Math.max(recorded,capacity,Number(squad[field])||0);
}

// ⚡ v13.258 (тактика п.8): НАЧАЛО БОЯ — ОТРЯД С БОЕКОМПЛЕКТОМ ИЗ РЕЗЕРВА ВЗВОДА.
//    Отделение с опустошённой выкладкой выходит в бой со штатной нормой, если
//    у взвода есть общий боезапас (ammoReserve). Резерв конечен: сколько
//    выдано — столько списано. Без резерва (владелец не найден) боекомплект
//    НЕ доначисляется — «нет владельца» не является безлимитным складом.
function tacticalTopUpBattleSquadAmmo(squad, side) {
    if (!squad || squad.isDestroyed || squad.isSurrendered) return 0;
    if (typeof tacticalAmmoSourceUnit !== 'function') return 0;
    const source = tacticalAmmoSourceUnit(squad, side);
    const reserve = source && source.ammoReserve;
    if (!reserve) return 0;
    let given = 0;
    [['ammoSmall','small'],['ammoOrdnance','ordnance'],['grenades','grenades']].forEach(([field, kind]) => {
        const cap = (typeof tacticalAmmoCapacity === 'function') ? tacticalAmmoCapacity(squad, field, side) : 0;
        const have = Math.max(0, Math.floor(Number(squad[field]) || 0));
        if (!(cap > have)) return;
        const free = Math.max(0, Math.floor(Number(reserve[kind]) || 0));
        if (free <= 0) return;
        const give = Math.min(cap - have, free);
        reserve[kind] = free - give;
        squad[field] = have + give;
        given += give;
        if (field === 'ammoSmall' && Number(squad.ammoSmallFull) > 0) {
            squad.ammoSmallFull = Math.max(Number(squad.ammoSmallFull) || 0, squad.ammoSmall);
        }
    });
    return given;
}

// ⚡ v13.258 (тактика п.11): ПОПОЛНЕНИЕ НА ГЕКСЕ СКЛАДА.
//    Отделение, стоящее на гексе действующего пункта снабжения, пополняет
//    выкладку до штатной нормы: сначала из резерва своего взвода, затем — если
//    своего мало — из резерва того взвода, чей якорь-склад стоит на этом гексе
//    («склады любого взвода подходят любому отделению»). Резерв конечен.
function tacticalTopUpSquadAtDepot(squad, side, hexKey) {
    if (!squad || !hexKey) return 0;
    let given = (typeof tacticalTopUpBattleSquadAmmo === 'function') ? tacticalTopUpBattleSquadAmmo(squad, side) : 0;
    const units = side === 'player'
        ? ((typeof appData !== 'undefined' && appData.campaign && appData.campaign.opUnits) || [])
        : ((typeof appData !== 'undefined' && appData.campaign && appData.campaign.enemyOpUnits) || []);
    const depotOwners = units.filter(u => u && !u.isDestroyed && !u.isSurrendered &&
        u.ammoReserve && String(u.ammoReserveAnchor || '') === String(hexKey));
    [['ammoSmall', 'small'], ['ammoOrdnance', 'ordnance'], ['grenades', 'grenades']].forEach(([field, kind]) => {
        depotOwners.forEach(owner => {
            const cap = (typeof tacticalAmmoCapacity === 'function') ? tacticalAmmoCapacity(squad, field, side) : 0;
            const have = Math.max(0, Math.floor(Number(squad[field]) || 0));
            if (!(cap > have)) return;
            const free = Math.max(0, Math.floor(Number(owner.ammoReserve[kind]) || 0));
            if (free <= 0) return;
            const give = Math.min(cap - have, free);
            owner.ammoReserve[kind] = free - give;
            squad[field] = have + give;
            given += give;
        });
    });
    return given;
}

// ⚡ v13.258 (тактика п.11/12): АВТОПОПОЛНЕНИЕ НА СКЛАДЕ НА ГРАНИЦЕ ФАЗ.
//    Любой отряд (обеих сторон), стоящий на гексе своего склада, получает
//    выкладку; носитель осветительных ракет (штаб) на складе восстанавливает
//    ракеты до 6 — пополняемая механика осветительных снарядов (п.12).
function tacticalAutoRefillAtDepots(side) {
    if (typeof tacticalResupplyPointsForUnit !== 'function') return 0;
    const list = side === 'enemy'
        ? ((typeof appData !== 'undefined' && appData.map && appData.map.enemySquads) || [])
        : ((typeof appData !== 'undefined' && appData.squads) || []);
    let refilled = 0;
    list.forEach(squad => {
        if (!squad || squad.isDestroyed || squad.isSurrendered) return;
        if (!(squad.fighters || []).some(f => f && Number(f.hp) > 0)) return;
        let points;
        try { points = tacticalResupplyPointsForUnit(squad, side); } catch (e) { return; }
        if (!points || !points.size) return;
        const map = (typeof appData !== 'undefined' && appData.map) || null;
        if (!map || typeof getBattleSquadHex !== 'function') return;
        const idx = list.indexOf(squad);
        const pos = idx >= 0 ? getBattleSquadHex(map.grid, idx, side === 'enemy') : null;
        if (!pos || !points.has(pos.key)) return;
        const given = tacticalTopUpSquadAtDepot(squad, side, pos.key);
        if (given > 0) {
            refilled++;
            log(`📦 ${squad.name}: пополнение на складе (${pos.key}) — выкладка восстановлена.`);
        }
        // П.12: осветительные ракеты штаба-носителя пополняются на складе.
        if (typeof tacticalHQFlareOwnerKey === 'function' && tacticalHQFlareOwnerKey(squad)) {
            const stock = Number(squad.flares);
            if (Number.isFinite(stock) && stock >= 0 && stock < 6) {
                squad.flares = 6;
                refilled++;
                log(`✨ ${squad.name}: на складе пополнены осветительные ракеты (+${6 - stock}, теперь 6).`);
            }
        }
    });
    return refilled;
}

// Reserve cargo now, not when the soldier returns. Concurrent runners cannot
// promise the same ammunition, and saving/reloading never charges it twice.
function tacticalReserveRunnerCargo(squad,fighter,side) {
    if (fighter.ammoCargo?.version===1) return fighter.ammoCargo.amount>0;
    const spec={'1':['ammoSmall','small',30],'2':['ammoOrdnance','ordnance',10],'3':['grenades','grenades',5]}[String(fighter.ammoType || '1')];
    if (!spec) return false;
    const [field,kind,limit]=spec;
    let unit=tacticalAmmoSourceUnit(squad,side);
    const incoming=(squad.fighters || []).filter(f=>f && f!==fighter && f.isAway && f.ammoCargo?.field===field)
        .reduce((n,f)=>n+Math.max(0,Number(f.ammoCargo.amount)||0),0);
    const need=Math.max(0,tacticalAmmoCapacity(squad,field,side)-(Number(squad[field])||0)-incoming);
    let amount=unit&&unit.ammoReserve?Math.min(limit,Math.max(0,Math.floor(Number(unit.ammoReserve[kind])||0)),need):0;
    // ⚡ v13.258 (тактика п.11): СКЛАЛЫ ЛЮБОГО ВЗВОДА ПОДХОДЯТ ЛЮБОМУ ОТДЕЛЕНИЮ.
    //    Если резерв своего взвода пуст (или владелец не найден), груз берётся
    //    с резерва ЛЮБОГО нашего оперативного юнита — сколько есть, столько и
    //    списывается; возврат идёт по ownerName (см. tacticalRefundRunnerCargo).
    if (amount<=0 && need>0) {
        const units = side==='player'
            ? ((typeof appData!=='undefined' && appData.campaign && appData.campaign.opUnits) || [])
            : ((typeof appData!=='undefined' && appData.campaign && appData.campaign.enemyOpUnits) || []);
        for (const other of units) {
            if (!other || other===unit || other.isDestroyed || other.isSurrendered || !other.ammoReserve) continue;
            const free=Math.max(0,Math.floor(Number(other.ammoReserve[kind])||0));
            if (free>0) { unit=other; amount=Math.min(limit,free,need); break; }
        }
    }
    fighter.ammoCargo={version:1,field,kind,amount,ownerName:unit?.name || null,sourceSide:side};
    if (amount<=0) return false;
    unit.ammoReserve[kind]-=amount;
    return true;
}

function tacticalRefundRunnerCargo(squad,fighter,side) {
    const cargo=fighter.ammoCargo;
    if (!cargo || cargo.amount<=0) return;
    let unit=tacticalAmmoSourceUnit(squad,side);
    if (!(unit && unit.name===cargo.ownerName && side===cargo.sourceSide)) {
        // ⚡ v13.258 (тактика п.11): груз мог быть взят со склада ДРУГОГО взвода —
        //    возврат ищет владельца по имени среди юнитов своей стороны.
        const units = side==='player'
            ? ((typeof appData!=='undefined' && appData.campaign && appData.campaign.opUnits) || [])
            : ((typeof appData!=='undefined' && appData.campaign && appData.campaign.enemyOpUnits) || []);
        unit = units.find(u => u && u.name===cargo.ownerName && u.ammoReserve) || null;
    }
    if (unit && unit.ammoReserve && side===cargo.sourceSide) {
        unit.ammoReserve[cargo.kind]=(Number(unit.ammoReserve[cargo.kind])||0)+cargo.amount;
    }
    cargo.amount=0;
}

function tacticalDispatchAmmoRunner(squad,fighter,side,pos,supply,type) {
    if (!squad || !fighter || fighter.isAway || fighter.hp<=0 || !supply || !pos) return false;
    const present = (squad.fighters || []).filter(f => f && Number(f.hp) > 0 && !f.isAway);
    // ⚡ v13.206: последний живой боец НЕ уходит посыльным — отделение без
    //    бойцов не может себя оставить. Пополнение при ≤1 бойце решается
    //    БЕЗ посыльного: авто-пополнение на гексе склада (v13.258 п.11).
    if (!present.includes(fighter) || present.length < 2) return false;
    if (typeof mapActionEligibleAmmoRunners === 'function' &&
        !mapActionEligibleAmmoRunners(squad).some(entry => entry.fighter === fighter)) return false;
    // A runner may leave a multi-man squad, but not empty any assigned active crew.
    if ((squad.crewInstances || []).some(ci => ci && ci.active !== false && ci.status !== 'destroyed' &&
        (ci.fighterIndices || []).includes(squad.fighters.indexOf(fighter)) &&
        !(ci.fighterIndices || []).some(i => squad.fighters[i] !== fighter && present.includes(squad.fighters[i])))) return false;
    fighter.ammoType=String(type);
    if (!tacticalReserveRunnerCargo(squad,fighter,side)) {
        delete fighter.ammoCargo;delete fighter.ammoType;
        return false;
    }
    fighter.isAway=true;fighter.ammoSupplyHex=supply.key;
    fighter.turnsToReturn=Math.max(1,Math.ceil(supply.distance/4)*2);
    fighter.ammoRun={hex:pos.key,stage:'outbound',loaded:false,distance:supply.distance,side};
    return true;
}

// Include reserve + carried ammunition in the operational low-stock ratio.
function operationalAIAmmoSupplyStatus(unit) {
    const status=unitAmmoStatus(unit),reserve=tacticalAmmoInitializeUnit(unit);
    const reserves={};
    for (const [field,kind] of [['ammoSmall','small'],['ammoOrdnance','ordnance'],['grenades','grenades']]) {
        const initialCaps=Object.values(reserve.caps || {}).reduce((n,c)=>n+(Number(c[kind])||0),0);
        const max=Math.max(0,(Number(reserve['initial'+kind])||0)-initialCaps,Math.ceil(status[field].max*PLATOON_AMMO_RESERVE_RATIO));
        reserves[field]={kind,max};
        status[field]={cur:status[field].cur+Math.max(0,Number(reserve[kind])||0),max:status[field].max+max};
    }
    return {status,reserves};
}

function operationalAIReceiveSupply(unit,cargo) {
    const left=supplyDistributeCargo(unit,cargo),{reserves}=operationalAIAmmoSupplyStatus(unit);
    for (const field of ['ammoSmall','ammoOrdnance','grenades']) {
        const {kind,max}=reserves[field],have=Math.max(0,Number(unit.ammoReserve[kind])||0);
        const take=Math.min(Number(left[field])||0,Math.max(0,max-have));
        unit.ammoReserve[kind]=have+take;left[field]-=take;
    }
    return left;
}

// One-time issue of the requested DOT loadout to existing saves as well as the
// catalog. HP, casualties and reserve stock never change; the marker survives
// saves/imports so spending ammunition cannot cause repeated free refills.
function migrateDotAmmoLoadout(data) {
    const seen = new WeakSet(); let changed = 0;
    function visit(node) {
        if (!node || typeof node !== 'object' || seen.has(node)) return;
        seen.add(node);
        const dot = !Array.isArray(node) && /^ДОТ(?:\s|$)/i.test(String(node.name || ''));
        if (dot && (Number(node.dotAmmoLoadoutVersion) || 0) < 220 && ('ammoSmall' in node || 'ammoOrdnance' in node)) {
            if (!node.isDestroyed && !node.destroyed && !node.isSurrendered && !['destroyed','surrendered'].includes(node.status)) {
                node.ammoSmall = Math.max(350, Number(node.ammoSmall) || 0);
                node.ammoOrdnance = Math.max(100, Number(node.ammoOrdnance) || 0);
            }
            if ('ammoSmallFull' in node) node.ammoSmallFull = Math.max(350, Number(node.ammoSmallFull) || 0);
            if ('ammoOrdnanceFull' in node) node.ammoOrdnanceFull = Math.max(100, Number(node.ammoOrdnanceFull) || 0);
            node.dotAmmoLoadoutVersion = 220; changed++;
        }
        if (node.caps && typeof node.caps === 'object') Object.entries(node.caps).forEach(([name,cap]) => {
            if (/^ДОТ(?:\s|$)/i.test(name) && cap && typeof cap === 'object') {
                cap.small = Math.max(350,Number(cap.small)||0); cap.ordnance = Math.max(100,Number(cap.ordnance)||0);
            }
        });
        Object.values(node).forEach(visit);
    }
    visit(data); return changed;
}

// Preserve independent squads while sharing a ten-seat carrier (e.g. 4 HQ + 5 MG).
// Returns null when the whole platoon cannot fit; never silently drops a squad.
function tacticalPackBtrPassengers(squads, count) {
    const bins = Array.from({length:Math.max(0,Math.floor(count))},()=>({used:0,indices:[]}));
    const entries = (squads || []).map((s,index)=>({index,size:(s.fighters || []).filter(f=>f && Number(f.hp)>0).length}))
        .filter(x=>x.size>0).sort((a,b)=>b.size-a.size || a.index-b.index);
    for (const entry of entries) {
        const bin = bins.find(b=>b.used===0 && entry.size<=10) || bins.find(b=>b.used+entry.size<=10);
        if (!bin) return null;
        bin.used += entry.size; bin.indices.push(entry.index);
    }
    return bins.map(b=>b.indices);
}
function tacticalBtrPassengerIndices(carrier) {
    if (!carrier || carrier.embarkedSquadIndex == null) return [];
    return [...new Set([Number(carrier.embarkedSquadIndex), ...(carrier.embarkedAdditionalPassengers || []).map(p=>Number(p.index))])]
        .filter(i=>Number.isInteger(i) && i>=0);
}

// Resolve a platoon's operational transport link only when its battle is closed.
// During combat it must remain linked to include all passengers on resume.
function tacticalFinalizeOperationalBtrPassengers(battle) {
    const campaign=appData && appData.campaign;
    if (!campaign || campaign.online || !battle) return 0;
    let changed=0;
    for (const [roster,squads] of [[campaign.opUnits,battle.playerSquads],[campaign.enemyOpUnits,battle.enemySquads]]) {
        (roster || []).forEach(carrier=>{
            if (!carrier || !carrier.embarkedUnit) return;
            const passenger=(roster || []).find(u=>u && u.name===carrier.embarkedUnit);
            const participants=(squads || []).filter(s=>s && passenger && s.opUnitName===passenger.name);
            if (!passenger || !participants.length || !participants.some(s=>!s.hidden) && !carrier.isDestroyed) return;
            passenger.embarkedInBtr=false;passenger.hidden=false;passenger.btrIds=[];
            if (passenger.col == null || passenger.row == null) {
                const [col,row]=String(battle.hexKey || '').split(',').map(Number);
                passenger.col=Number.isFinite(col)?col:carrier.col;
                passenger.row=Number.isFinite(row)?row:carrier.row;
            }
            delete carrier.embarkedUnit;delete carrier.embarkedUnitId;
            changed++;
        });
    }
    return changed;
}
