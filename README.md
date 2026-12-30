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
test/*.test.js           — unit-тесты (node:test)
build/icon.ico           — иконка приложения (генерируется `npm run icon`)
```

## Быстрый старт

```powershell
npm install              # зависимости + postinstall
npm start                # запуск приложения (electron .)
npm test                 # unit-тесты: weeks / importer / database
npm run smoke            # E2E-прогон в Electron (БД во временном каталоге)
npm run build:portable   # сборка dist/LifeCalendar-1.0.0-portable.exe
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
npm run build:portable
```

Результат — `dist/LifeCalendar-1.0.0-portable.exe` (один файл, x64, `asar: true`; нативный модуль
автоматически распаковывается в `app.asar.unpacked`). Иконка берётся из `build/icon.ico`
(генерируется скриптом `scripts/generate-icon.js` без внешних зависимостей).

