// ⚡ BUILD-МАРКЕР: v13.319 — синхронизируется с APP_VERSION (см. index.html, самопроверка сборки)
// ⚡ v13.319 (п.11): вынесено из index.html — построение гексовой прямой и
//    проверка прямой видимости (LOS) тактической карты. Функции глобальные,
//    вызываются в рантайме движком, биноклем и действиями карты.
// ⚡ v13.319 (п.1): tacticalHasLineOfSight(observer, target, info) — необязательный
//    info-объект получает {blockerKey, reason} при отказе (причина «не видит»).
    function tacticalHexCube(col, row) {
      const x = col - (row - (row & 1)) / 2, z = row;
      return { x, y: -x-z, z };
    }
    function tacticalCubeToOddR(cube) { return { col: cube.x + (cube.z - (cube.z & 1)) / 2, row: cube.z }; }
    function tacticalHexLine(from, to) {
      const a = tacticalHexCube(from.col, from.row), b = tacticalHexCube(to.col, to.row);
      const n = Math.max(Math.abs(a.x-b.x), Math.abs(a.y-b.y), Math.abs(a.z-b.z));
      const out = [];
      for (let i=0; i<=n; i++) {
        const t = n ? i/n : 0;
        let x=a.x+(b.x-a.x)*t, y=a.y+(b.y-a.y)*t, z=a.z+(b.z-a.z)*t;
        let rx=Math.round(x), ry=Math.round(y), rz=Math.round(z);
        const dx=Math.abs(rx-x), dy=Math.abs(ry-y), dz=Math.abs(rz-z);
        if (dx>dy && dx>dz) rx=-ry-rz; else if (dy>dz) ry=-rx-rz; else rz=-rx-ry;
        out.push(tacticalCubeToOddR({x:rx,y:ry,z:rz}));
      }
      return out;
    }
    function tacticalCellHeight(cell) {
      const type = String(cell && cell.type || 'grass');
      const explicit = cell && Number.isFinite(Number(cell.level)) ? Number(cell.level) :
        (cell && Number.isFinite(Number(cell.elevation)) ? Number(cell.elevation) : 0);
      // `hill` is a surface type, not an automatic line-of-sight wall. Legacy
      // mountain cells retain an implicit high elevation.
      return Math.max(explicit, /mountain/i.test(type) ? 2 : 0);
    }
    // ⚡ v13.184 (п.4): ОБЗОР ИЗ-ПОД ХОЛМА.
    //    Боец, стоящий ниже уровня, раньше видел только кромку склона: любой
    //    промежуточный гекс выше его глаз обрывал линию обзора. Но с нижней
    //    террасы склон и ближайшая кромка плато реально просматриваются —
    //    поэтому гребень не «глухая стена»: за ним открыто ещё
    //    TACTICAL_SLOPE_SIGHT_DEPTH гекса в глубину (по умолчанию 2). Дальше
    //    плато снова закрывает обзор, как и раньше.
    const TACTICAL_SLOPE_SIGHT_DEPTH = 2;
    function tacticalHasLineOfSight(observer, target, info) {
  // ⚡ v13.319 (п.1): info (необязательный объект) получает {blockerKey, reason}:
  //    UI объясняет игроку, ПОЧЕМУ цель не видна («гребень на гексе X» и т.п.).
  const block = (key, reason) => {
    if (info && typeof info === 'object') { info.blockerKey = key; info.reason = reason; }
    return false;
  };
      const line = tacticalHexLine(observer, target);
      const sourceCell = appData.map.grid[`${observer.col},${observer.row}`] || {};
      const eye = tacticalCellHeight(sourceCell);
      const lastIdx = line.length - 1;
      const targetHeight = tacticalCellHeight(appData.map.grid[`${target.col},${target.row}`] || {});
      let ridgeIdx = -1, ridgeHeight = 0;
      let descended = false; // уже спустились ниже глаз наблюдателя (для подъёма за спуском)
      for (let i=1; i<lastIdx; i++) {
        const p=line[i], key=`${p.col},${p.row}`;
        const cell=appData.map.grid[key] || {};
        const type=String(cell.type || 'grass');
        const height=tacticalCellHeight(cell);
        const forest=(type === 'forest' || type === 'shelled_forest');
        // ⚡ v13.318 (п.1/10): взгляд ВНИЗ идёт по прямой от глаз наблюдателя
        //    к цели. Раньше любой гекс ниже глаз дальше 3 гексов резал обзор
        //    целиком — бинокль со склона на низину и огонь ДОТа через низину
        //    «не видели» даже при чистой линии. Теперь промежуточный гекс
        //    закрывает обзор только если он выше самой прямой к цели
        //    (мёртвая зона за гребнем на спуске по-прежнему работает).
        if (height < eye) {
          descended = true;
          const lineH = eye + (targetHeight - eye) * (i / lastIdx);
          if (height > lineH + 0.001) return block(key, 'ridge-downhill');
        } else if (descended) {
          // После спуска подъём (к уровню глаз и выше) снова выше прямой к
          // цели внизу — стена: из низины за второй грядой цели не видно.
          const lineH = eye + (targetHeight - eye) * (i / lastIdx);
          if (height > lineH + 0.001) return block(key, 'rise-after-descent');
        }
        // Лес закрывает обзор всегда (высота тут не спасает).
        if (forest && height >= eye) return block(key, 'forest');
        if (height > eye) {
          // Первый гребень запоминаем; всё, что за ним выше гребня — стена.
          if (ridgeIdx < 0) { ridgeIdx = i; ridgeHeight = height; continue; }
          if (height > ridgeHeight) return block(key, 'ridge');
          // Даже равное плато глубже допустимой полосы закрывает обзор.
          if (i - ridgeIdx > TACTICAL_SLOPE_SIGHT_DEPTH) return block(key, 'slope-depth');
        }
      }
      if (ridgeIdx < 0) return true;
      // Цель за гребнем: видна, если она на плато не глубже допустимой полосы.
      const targetCell = appData.map.grid[`${target.col},${target.row}`] || {};
      const targetType = String(targetCell.type || 'grass');
      if (targetType === 'forest' || targetType === 'shelled_forest') {
        if (tacticalCellHeight(targetCell) >= eye) return block(`${target.col},${target.row}`, 'target-forest');
      }
      if ((lastIdx - ridgeIdx) > TACTICAL_SLOPE_SIGHT_DEPTH) {
      const deep = line[Math.min(lastIdx, ridgeIdx + TACTICAL_SLOPE_SIGHT_DEPTH + 1)];
      return block(deep ? `${deep.col},${deep.row}` : `${target.col},${target.row}`, 'slope-depth');
    }
    return true;
    }
    window.tacticalHasLineOfSight = tacticalHasLineOfSight;
