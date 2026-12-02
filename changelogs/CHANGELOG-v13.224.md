# v13.224 — отдельный онлайн-бой (этап 2)

## Новый режим

- Отдельный онлайн-бой (`js/online_standalone.js`) параллелен кампании. Хост открывает режим из лобби боя; гость автоматически следует режиму комнаты. Режим отделён от кампанейского онлайн-синхрона: `onlineApplyCloudBattles` игнорирует комнаты отдельного боя (защитное прерывание `onlineStandaloneRoom()`), поэтому кампания не перехватывает и не пишет состояние отдельного боя.
- Жизненный цикл: создание комнаты, сессия, `canDraft`, транзакции, `gameModeControl`, проверка состава (`validateDraft`), `setFaction`/`setConfig`/`setReady`/`resetReady`, payload местности, публикация, `terrainChanged`, `restoreOffline`/`ensureSession`/`applySetup`, `openPreparation`/`showLobby`/`resume`/`renderLobby`/`renderPanel`, `createBattle`/`openBattle`/`onSnapshot`, `mapActionAllowed`, `updateBattleUI`, `finish`.
- Готовность: обе стороны готовы → статус комнаты `'placing'` + battleId. Финал/победа/сдача/ничья пишут статус `'finished'` + результат. `RPTX_PHASES_PER_WINDOW` для отдельного боя → `Infinity` (операционная пауза после 10 фаз отменена). `syncBattleLossesToCampaign` ранним выходом не трогает кампанию. `returnToCampaign` → лобби отдельного боя.
- Авто-восстановление offline-режима при старте `startBattleModule` через backup-snapshot.

## Подготовка и ограничения

- Редактирование карты только у хоста; добавление игрока только в собственную фракцию; удаление противника и редактирование его карточек запрещены.
- Конструктор сил для отдельного боя: хост выбирает кампанию либо отдельный бой; состав по взводам; собственный состав и карточки у каждого игрока; переключатель включения карточек и перевыбор закреплённых карточек не нужен — выборы вынуждаются (`player`/own faction, disabled selects).
- Готовность требует `terrainJson` и соответствия `battleSetup.revision`.

## Синхрон

- Используется существующий snapshot-контракт: `onlineBattleSnapshot` отдаёт placed/attacker/absolute activeSide/phaseRevision/tacticalPhasesCompleted/squads/ledger урона/эффекты карты. `onlineAcceptBattlePhase` требует свежую revision. `onlinePushBattles` пишет `state.<role>.battles` из `campaign.activeBattles` в фазах placing/playing.

## Проверки

- `npm test`: check PASS (blocks 8 bad 0, CACHE_VERSION v13.224, Build verification PASS), 27/27 регрессенов.
- Превью на 8080: `/`, `/index.html`, `/js/online_standalone.js`, `/js/online_battles.js`, `/js/battle_setup.js`, `/service-worker.js`, `/manifest.json` — HTTP 200.
- Браузерный регресс-набор v13.222–223 проходит без изменений (27/27).

## Не входит в этот этап

Не проводились: реальный двухклиентный Firestore-бой, Android/WebView, installed-phone PWA-обновление. Клиентские проверки — это UX, а не аутентификация: нет `firestore.rules`, `playerId` клиента не является юридической властью.
