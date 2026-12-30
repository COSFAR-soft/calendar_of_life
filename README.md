# Календарь жизни (Life Calendar)

Десктопное приложение на Electron: сетка недель жизни, где **каждая ячейка — одна неделя**.
52 колонки — 52 недели в году, строка — год жизни. Можно отмечать разовые события (цветные точки
в углу ячейки) и периоды (полупрозрачная заливка недель), менять цвет и иконку, редактировать и
удалять записи, экспортировать и импортировать данные в JSON.

Работает полностью офлайн, без PHP/Composer и без фронтенд-фреймворков (Vanilla JS + CSS Grid).

## Стек

| Слой | Технология |
| --- | --- |
| Оболочка | Electron 45 (Chromium 156, Node 24) |
| Хранилище | SQLite через `better-sqlite3` 13 (N-API, готовые бинарники) |
| Интерфейс | Vanilla JS + CSS Grid, `<dialog>`, без сборщика |
| Сборка | `electron-builder` (target `portable`, x64) |
| Нативные модули | `@electron/rebuild` (`electron-rebuild`) |

## Структура проекта

```
main.js                  — основной процесс: окно, меню, IPC, путь к БД
preload.js               — contextBridge → window.api { query, run, get, ... }
db/schema.sql            — схема БД (settings, events, periods)
db/database.js           — better-sqlite3: init/query/get/run, защита SQL, импорт в транзакции
renderer/index.html      — разметка: сетка, панель недели, легенда, диалоги
renderer/style.css       — стили (CSS Grid, палитра, модальные окна)
renderer/app.js          — вся логика интерфейса
renderer/weeks.js        — чистая арифметика недель/возраста (используется и в тестах)
renderer/importer.js     — экспорт/импорт JSON (нормализация и алиасы полей)
scripts/generate-icon.js — генератор build/icon.ico + build/icon.png без зависимостей
scripts/postinstall.js   — «умный» postinstall (см. «Нативные модули»)
scripts/smoke-test.js    — E2E-прогон в реальном Electron
scripts/build.js         — сборка: проверки → тесты → electron-builder → контроль asar → SHA-256
scripts/build-portable.cmd — то же самое двойным кликом (Windows-обёртка над build.js)
test/*.test.js           — unit-тесты (node:test)
build/icon.ico           — иконка приложения (генерируется `npm run icon`)
LICENSE                  — текст лицензии MIT (включается в asar, едет вместе с приложением)
.vscode/settings.json    — исключает dist/ из наблюдения и поиска VS Code (иначе IDE держит app.asar)
```

## Быстрый старт

```powershell
npm install              # зависимости + postinstall
npm start                # запуск приложения (electron .)
npm test                 # unit-тесты: weeks / importer / database
npm run smoke            # E2E-прогон в Electron (БД во временном каталоге)
npm run build            # проверки → тесты → portable exe → контроль asar → SHA-256
npm run build:portable   # то же самое (алиас)
npm run build:dir        # только распакованный dist/win-unpacked (быстро, без exe)
npm run build:raw        # «сырой» electron-builder без проверок
npm run icon             # перегенерировать build/icon.ico и build/icon.png
npm run rebuild          # electron-rebuild вручную (если нативный модуль требует пересборки)
```

> На Windows в PowerShell вызывайте `npm.cmd` / `npx.cmd`, если политика выполнения скриптов
> запрещает `npm.ps1`.

## Как считается сетка недель

- Год `r` жизни — отрезок `[birth + r лет, birth + (r + 1) лет)` (29 февраля в невисокосный год → 28 февраля).
- Недели 1–51 — по 7 дней от начала года: `start = yearStart + 7·w`.
- **Неделя 52 «поглощает» остаток года** (8 дней в обычный год, 9 — в високосный): так в каждом году
  ровно 52 ячейки, а недели не пересекаются и не имеют разрывов.
- Горизонт планирования — от 1 до 120 лет (по умолчанию 80), итого до 6240 ячеек.
- Все даты — строки `YYYY-MM-DD`, вычисления в UTC (без сюрпризов часовых поясов и DST).

Состояния ячейки: прожитая неделя — `#2c3e50`, текущая — пульсирующая красная рамка, будущая — `#ecf0f1`.
Период рисуется полупрозрачным слоем поверх базового цвета недели; если периоды накладываются,
показывается тот, у которого **дата начала позже** (при равенстве — созданный позже).
События — цветные точки в левом верхнем углу ячейки (до трёх; остальные видны в подсказке и панели недели).
Если на неделе ровно одно событие и у него задана иконка (эмодзи), она рисуется по центру ячейки.

## Интерфейс

- **Первый запуск** — модальное окно с вводом даты рождения и горизонта; без них сетка не строится.
- **Наведение на ячейку** — подсказка: номер недели, год и неделя, диапазон дат, возраст, события и периоды.
- **Клик по ячейке** — выдвижная панель недели: даты, возраст, списки событий и периодов, кнопки
  «+ Событие», «+ Период», редактирование (✎) и удаление (🗑). Повторный клик по той же ячейке или `Esc` закрывает панель.
- **Формы события/периода** — валидация (название обязательно, дата окончания периода строго позже начала),
  палитра из 12 цветов + произвольный цвет (`<input type="color">` и HEX-поле), быстрый выбор эмодзи.
  Даты вне горизонта сохраняются, но помечаются предупреждением (на сетке не отображаются).
- **Легенда** — состояния недель и список периодов; клик по периоду прокручивает сетку к его первой неделе.
- **Масштаб** — кнопки `−` / `+` (10–24 px на ячейку), значение запоминается в `localStorage`.
- **Настройки** — смена даты рождения и горизонта (сетка пересчитывается, события/периоды привязаны к датам),
  путь к БД, кнопка «Открыть папку с данными».
- **Экспорт/импорт** — `Ctrl+E` / `Ctrl+I` или кнопки на панели; импорт показывает сводку и заменяет данные атомарно.
- **Меню приложения** — Файл (экспорт, импорт, папка с данными, выход), Правка, Вид (масштаб интерфейса, DevTools), Справка.

## База данных

Путь по умолчанию: `app.getPath('userData')/calendar.db` (Windows: `%APPDATA%\LifeCalendar\calendar.db`).

Схема (`db/schema.sql`):

```sql
settings (id INTEGER PRIMARY KEY, birth_date TEXT NOT NULL, horizon_years INTEGER DEFAULT 80)
events   (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, event_date TEXT NOT NULL,
          color TEXT DEFAULT '#3498db', icon TEXT, z_index INTEGER DEFAULT 0)
periods  (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, start_date TEXT NOT NULL,
          end_date TEXT NOT NULL, color TEXT DEFAULT '#e74c3c')
```

Строка `settings` одна (`id = 1`); отсутствие строки = первый запуск.

### Каналы IPC

| Канал | Назначение |
| --- | --- |
| `db:query` | SELECT → массив строк |
| `db:get` | SELECT → одна строка или `null` |
| `db:run` | INSERT/UPDATE/DELETE/REPLACE → `{ changes, lastInsertRowid }` |
| `data:export` | диалог сохранения + запись JSON |
| `data:import` | диалог открытия + чтение JSON (лимит 20 МБ) |
| `data:applyImport` | замена всех данных в одной транзакции |
| `app:getInfo` | версии и пути к данным |
| `app:openDataDir` | открыть каталог с БД в проводнике |

`preload.js` отдаёт в renderer только `window.api` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`).
SQL из renderer проверяется в `db/database.js`: одно выражение, без `ATTACH/PRAGMA/VACUUM/CREATE/DROP/ALTER/…`;
для чтения допускаются только `SELECT/WITH/EXPLAIN`, для записи — только `INSERT/UPDATE/DELETE/REPLACE`.

### Портативность

По умолчанию данные лежат в профиле пользователя (как требует ТЗ). Чтобы portable-exe хранил данные рядом с собой:

1. положите рядом с `LifeCalendar-1.0.0-portable.exe` пустой файл `portable.flag`;
2. приложение создаст папку `LifeCalendarData\calendar.db` рядом с exe.

Дополнительно путь к данным переопределяется переменной окружения `LIFE_CALENDAR_DATA_DIR`
(используется smoke-тестом и удобно для скриптов).

## Формат JSON экспорта/импорта

```json
{
  "app": "life-calendar-electron",
  "format": "life-calendar",
  "version": 1,
  "exportedAt": "2026-12-30T10:00:00.000Z",
  "settings": { "birth_date": "1990-05-17", "horizon_years": 80 },
  "events": [
    { "title": "Окончание университета", "event_date": "2012-06-30", "color": "#3b82f6", "icon": "🎓", "z_index": 0 }
  ],
  "periods": [
    { "title": "Учёба", "start_date": "2007-09-01", "end_date": "2012-06-30", "color": "#e74c3c" }
  ]
}
```

Импорт «всеядный» (`renderer/importer.js`): понимает альтернативные имена полей (`birthDate`/`birthday`,
`name`/`title`/`text`, `date`, `startDate`/`endDate`, `color`/`colour`), даты `DD.MM.YYYY`, `YYYY/MM/DD`
и ISO-даты со временем. Некорректные записи пропускаются и перечисляются в сводке перед подтверждением;
перепутанные местами границы периода меняются местами, однодневный период расширяется до суток.
Пустой/чужой файл без даты рождения отклоняется с понятным сообщением, текущие данные не меняются
(замена выполняется в одной транзакции после валидации).

## Нативные модули (важно)

`better-sqlite3` начиная с версии 13 собирается на **N-API** и поставляется с готовыми бинарниками
`node_modules/better-sqlite3/prebuilds/<platform>-<arch>.node`, которые работают и в Node.js, и в Electron
без перекомпиляции. Поэтому `scripts/postinstall.js` запускает `electron-rebuild` **только если** у нативного
модуля нет N-API-пребилда под текущую платформу; иначе просто пишет об этом в консоль.
`npm run rebuild` (`electron-rebuild`) остаётся доступным вручную — например, если вы откатитесь
на `better-sqlite3` 12.x (там потребуются Visual Studio Build Tools и пересборка под ABI Electron).

По той же причине в конфиге `electron-builder` стоит `"npmRebuild": false`: иначе он сам запускает
`@electron/rebuild` для нативных зависимостей и пытается собрать better-sqlite3 через node-gyp
(падает на машинах без Visual Studio, хотя готовый N-API-пребилд уже лежит в пакете).

## Тесты

- `npm test` — unit-тесты на встроенном `node:test`:
  - `test/weeks.test.js` — арифметика дат, 52 колонки, «поглощение» остатка года неделей 52,
    непрерывность и непересечение недель, поиск недели по дате, перекрытие периодов, возраст, валидация;
  - `test/importer.test.js` — round-trip экспорта/импорта, алиасы полей, `DD.MM.YYYY`, пропуск битых записей;
  - `test/database.test.js` — схема, CRUD, запрет опасных SQL-конструкций, атомарный `applyImport`.
- `npm run smoke` — E2E в настоящем Electron: первый запуск → ввод даты рождения → 4160 ячеек →
  создание события и двух периодов через UI → проверка слоёв периодов → перезагрузка renderer и проверка,
  что всё сохранилось в БД.

## Сборка portable exe

```powershell
npm.cmd run build:portable     # то же, что `npm run build`
```

или двойным кликом по `scripts\build-portable.cmd` (Windows-обёртка: ставит кодовую страницу UTF-8,
поднимается в корень проекта, запускает `node scripts\build.js` и ждёт нажатия клавиши; при заданной
переменной окружения `CI` не ждёт).

Что делает `scripts/build.js`:

1. **Проверки окружения** — установлены ли `electron` / `electron-builder`, есть ли `build/icon.ico`
   (если нет — генерирует через `scripts/generate-icon.js`), есть ли N-API-пребилд
   `node_modules/better-sqlite3/prebuilds/win32-x64.node` (без него portable-сборка не стартует).
2. **Unit-тесты** — `node --test test/*.test.js` (отключается флагом `--skip-tests`; E2E добавляет `--smoke`).
3. **electron-builder** — `--win portable --x64` (или `--dir`, если передан `--dir-only`).
4. **Контроль результата** — читает `dist/win-unpacked/resources/app.asar` через `@electron/asar` и сверяет:
   `main.js`, `preload.js`, `package.json` и `renderer/*` на месте; `better-sqlite3` с пребилдом лежит
   в архиве или в `app.asar.unpacked`; в архиве нет посторонних `*.log` / `*.txt`; содержимое
   `main.js`, `preload.js`, `db/database.js`, `renderer/index.html`, `renderer/app.js` **побайтово совпадает**
   с исходниками (защита от «сдвига смещений» в asar — именно это ломало запуск раньше).
5. **Итог** — размер `dist/LifeCalendar-1.0.0-portable.exe`, SHA-256 и файл `dist/SHA256SUMS.txt`
   (формат `sha256sum`: `<хеш> *<имя файла>`, проверка — `certutil -hashfile LifeCalendar-1.0.0-portable.exe SHA256`).

Флаги скрипта: `--skip-tests`, `--smoke`, `--clean` (удалить `dist/` перед сборкой), `--dir-only`
(только распакованный `dist/win-unpacked`, без exe — быстро для проверки), `--out <dir>` (собрать
в другой каталог), `--help`.

Результат — `dist/LifeCalendar-1.0.0-portable.exe` (один файл, x64, `asar: true`; нативный модуль
автоматически распаковывается в `app.asar.unpacked`). Иконка берётся из `build/icon.ico`
(генерируется скриптом `scripts/generate-icon.js` без внешних зависимостей).

В asar попадает только код приложения — за это отвечает `files` в конфиге сборки
(`main.js`, `preload.js`, `db/**/*`, `renderer/**/*`, `package.json`, `LICENSE`); каталог `build/` (buildResources)
туда не входит, поэтому `main.js` передаёт `icon` окну только если файл реально существует (в упакованном
приложении иконка берётся из exe). `node_modules` с продакшн-зависимостями electron-builder добавляет сам.

> Не направляйте вывод сборки в файл внутри каталога проекта (например, `npm run build:portable > build.log`):
> electron-builder сканирует каталог проекта и может включить растущий лог в asar — смещения файлов в архиве
> разъедутся, и приложение упадёт при запуске. Логи сборки держите вне проекта (в `%TEMP%`), а `files`-фильтр
> в конфиге уже отсекает лишние файлы. `scripts/build.js` поэтому пишет только в консоль и в `dist/`.
>
> Если сборка падает с `EBUSY: resource busy or locked, unlink '...\dist\win-unpacked\resources\app.asar'`
> (`ERROR_SHARING_VIOLATION`), значит старый `app.asar` держит другой процесс — чаще всего IDE с открытым
> файлом из `dist/` или запущенный `LifeCalendar.exe`. Закройте его либо соберите в отдельный каталог:
> `node scripts/build.js --out %TEMP%\lc-dist`. В `.vscode/settings.json` проекта `dist/` уже исключён
> из наблюдения и поиска VS Code.

> Если загрузка Electron/electron-builder падает с `SELF_SIGNED_CERT_IN_CHAIN` (корпоративный/антивирусный
> TLS-перехват), задайте `NODE_EXTRA_CA_CERTS=<путь к pem с корневыми сертификатами Windows>` перед запуском сборки.
> Повторные сборки используют кэш (`%LOCALAPPDATA%\electron\Cache`, `%LOCALAPPDATA%\electron-builder\Cache`).

## Лицензия

[MIT](LICENSE) © 2026 Vladimir (COSFAR-soft) — полный текст в файле [`LICENSE`](LICENSE).

Условия MIT требуют, чтобы текст лицензии и уведомление об авторских правах входили в поставку, поэтому
`LICENSE` добавлен в `build.files` и лежит внутри `app.asar` (проверка «LICENSE в архиве» есть в
`scripts/build.js`). Лицензии сторонних компонентов electron-builder кладёт рядом с exe:
`dist/win-unpacked/LICENSE.electron.txt` (Electron, MIT) и `LICENSES.chromium.html` (Chromium и другие
компоненты); `better-sqlite3` распространяется по MIT.

