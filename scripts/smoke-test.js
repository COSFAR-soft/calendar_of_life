'use strict';

/**
 * E2E smoke-тест в реальном Electron: запускает приложение (main.js),
 * проверяет первый запуск, сохранение даты рождения через IPC, отрисовку сетки,
 * создание события и периода через UI, наложение периодов и сохранность данных
 * после перезагрузки renderer.
 *
 * Запуск: `npm run smoke`
 * Данные пишутся во временный каталог (LIFE_CALENDAR_DATA_DIR), реальная БД не затрагивается.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserWindow } = require('electron');

if (!process.env.LIFE_CALENDAR_DATA_DIR) {
  process.env.LIFE_CALENDAR_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'life-calendar-smoke-'));
}

// Запускаем настоящее приложение (окно, меню, IPC, БД)
require('../main.js');

let failures = 0;

function check(name, condition, details) {
  if (!condition) failures += 1;
  console.log(`${condition ? 'OK  ' : 'FAIL'} ${name}${details ? ` — ${details}` : ''}`);
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate, timeoutMs = 15000, stepMs = 100) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await predicate();
      if (value) return value;
    } catch (error) {
      /* пробуем ещё раз */
    }
    await delay(stepMs);
  }
  return null;
}

function evaluate(win, expression) {
  return win.webContents.executeJavaScript(expression, true);
}

async function run() {
  const win = await waitFor(() => BrowserWindow.getAllWindows()[0], 10000);
  if (!win) {
    console.error('Окно не создано');
    app.exit(1);
    return;
  }

  const rendererErrors = [];
  win.webContents.on('console-message', (...args) => {
    const event = args[0];
    const isEventObject = event && typeof event === 'object' && 'message' in event;
    const level = isEventObject && 'level' in event ? event.level : args[1];
    const message = isEventObject ? event.message : args[2];
    const isError = level === 'error' || level === 3;
    if (isError) rendererErrors.push(String(message));
  });
  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    rendererErrors.push(`preload-error ${preloadPath}: ${error.message}`);
  });

  await waitFor(() => !win.webContents.isLoading(), 15000);

  // --- Сценарий 1: первый запуск (чистая БД) ---
  const firstRun = await waitFor(async () => {
    const probe = await evaluate(
      win,
      `(() => {
        const dialog = document.getElementById('dialogFirstRun');
        return {
          open: Boolean(dialog && dialog.open),
          placeholder: !document.getElementById('gridPlaceholder').hidden,
          cells: document.querySelectorAll('.week[data-index]').length,
          api: Boolean(window.api && typeof window.api.query === 'function' && typeof window.api.run === 'function' && typeof window.api.get === 'function' && typeof window.api.onMenuAction === 'function')
        };
      })()`
    );
    return probe && probe.open ? probe : null;
  }, 15000);

  check('диалог первого запуска открыт', Boolean(firstRun && firstRun.open));
  check('заглушка вместо сетки до ввода даты рождения', Boolean(firstRun && firstRun.placeholder));
  check('сетка не отрисована до ввода даты рождения', Boolean(firstRun && firstRun.cells === 0), `ячеек: ${firstRun ? firstRun.cells : '?'}`);
  check('preload: window.api доступен', Boolean(firstRun && firstRun.api));

  // --- Сценарий 2: ввод даты рождения через форму первого запуска ---
  const saved = await evaluate(
    win,
    `(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));
      document.getElementById('frBirthDate').value = '1990-05-17';
      document.getElementById('frHorizon').value = '80';
      document.getElementById('firstRunForm').requestSubmit();
      await wait(700);
      return {
        dialogOpen: document.getElementById('dialogFirstRun').open,
        placeholderHidden: document.getElementById('gridPlaceholder').hidden,
        cells: document.querySelectorAll('.week[data-index]').length,
        current: document.querySelectorAll('.week.current').length,
        stats: document.getElementById('statsText').textContent,
        settings: await window.api.get('SELECT birth_date, horizon_years FROM settings WHERE id = 1')
      };
    })()`
  );

  check('диалог закрыт после сохранения настроек', saved.dialogOpen === false);
  check('сетка 80 лет = 4160 ячеек', saved.cells === 4160, `ячеек: ${saved.cells}`);
  check('текущая неделя подсвечена', saved.current === 1, `current: ${saved.current}`);
  check(
    'настройки сохранены в БД (каналы db:run / db:get)',
    Boolean(saved.settings && saved.settings.birth_date === '1990-05-17' && saved.settings.horizon_years === 80),
    JSON.stringify(saved.settings)
  );
  check('статистика содержит число прожитых недель', /прожито \d+ из 4160 недель/.test(saved.stats || ''), saved.stats);

  // --- Сценарий 3: панель недели, создание события и периодов через UI ---
  const created = await evaluate(
    win,
    `(async () => {
      const wait = (ms) => new Promise((r) => setTimeout(r, ms));

      document.querySelector('.week[data-index="10"]').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await wait(250);
      const panelOpen = document.getElementById('weekPanel').classList.contains('open');
      const panelTitle = document.getElementById('wpTitle').textContent;

      // Событие в нулевой неделе (17–23 мая 1990) с иконкой
      document.getElementById('btnAddEvent').click();
      await wait(120);
      document.getElementById('evTitleInput').value = 'Окончание университета';
      document.getElementById('evDate').value = '1990-05-20';
      document.getElementById('evIcon').value = '🎓';
      document.getElementById('eventForm').requestSubmit();
      await wait(500);

      // Период №1: 17.05.1990 — 01.06.1995 (цвет по умолчанию)
      document.getElementById('btnAddPeriod').click();
      await wait(120);
      document.getElementById('peTitleInput').value = 'Учёба';
      document.getElementById('peStart').value = '1990-05-17';
      document.getElementById('peEnd').value = '1995-06-01';
      document.getElementById('periodForm').requestSubmit();
      await wait(500);

      // Период №2 (перекрывает №1 и начался позже) — синий
      document.getElementById('btnAddPeriod').click();
      await wait(120);
      document.getElementById('peTitleInput').value = 'Аспирантура';
      document.getElementById('peStart').value = '1993-01-01';
      document.getElementById('peEnd').value = '1996-01-01';
      const hex = document.getElementById('peColorHex');
      hex.value = '#3b82f6';
      hex.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('periodForm').requestSubmit();
      await wait(500);

      const weeks = window.LifeWeeks.buildWeeks('1990-05-17', 80);
      const laterWeek = window.LifeWeeks.findWeekIndexForDate(weeks, '1994-06-01');
      const fill = document.querySelector('.week[data-index="' + laterWeek + '"] .period-fill');

      return {
        panelOpen,
        panelTitle,
        emojiCells: document.querySelectorAll('.event-emoji').length,
        periodFills: document.querySelectorAll('.period-fill').length,
        laterWeek,
        laterFill: fill ? getComputedStyle(fill).backgroundColor : null,
        legendItems: document.querySelectorAll('.legend-period').length,
        events: await window.api.query('SELECT title, event_date, icon, color FROM events ORDER BY id'),
        periods: await window.api.query('SELECT title, start_date, end_date, color FROM periods ORDER BY id')
      };
    })()`
  );

  check('панель недели открывается по клику', created.panelOpen === true && created.panelTitle === 'Неделя 11', created.panelTitle);
  check('событие с иконкой отрисовано эмодзи', created.emojiCells === 1, `эмодзи-ячеек: ${created.emojiCells}`);
  check('событие и два периода записаны в БД', created.events.length === 1 && created.periods.length === 2, `события: ${created.events.length}, периоды: ${created.periods.length}`);
  check('у события сохранены дата и иконка', Boolean(created.events[0] && created.events[0].icon === '🎓' && created.events[0].event_date === '1990-05-20'), JSON.stringify(created.events[0]));
  check('периоды окрашивают недели (заливка есть)', created.periodFills > 0, `ячеек с периодом: ${created.periodFills}`);
  check('в легенде два периода', created.legendItems === 2, `элементов легенды: ${created.legendItems}`);
  check(
    'при наложении показывается период с более поздней датой начала',
    created.laterFill === 'rgb(59, 130, 246)',
    `неделя ${created.laterWeek}: ${created.laterFill}`
  );

  // --- Сценарий 4: данные сохраняются после перезагрузки renderer ---
  win.webContents.reload();
  await waitFor(() => !win.webContents.isLoading(), 15000);
  const restored = await waitFor(async () => {
    const probe = await evaluate(
      win,
      `(() => ({
        cells: document.querySelectorAll('.week[data-index]').length,
        emojiCells: document.querySelectorAll('.event-emoji').length,
        periodFills: document.querySelectorAll('.period-fill').length,
        legendItems: document.querySelectorAll('.legend-period').length,
        dialogOpen: Boolean(document.getElementById('dialogFirstRun').open)
      }))()`
    );
    return probe && probe.cells === 4160 ? probe : null;
  }, 15000);

  check('после перезагрузки сетка строится из БД', Boolean(restored), restored ? `ячеек: ${restored.cells}` : 'нет данных');
  check('после перезагрузки событие на месте', Boolean(restored && restored.emojiCells === 1), restored ? `эмодзи: ${restored.emojiCells}` : '');
  check('после перезагрузки периоды на месте', Boolean(restored && restored.periodFills > 0 && restored.legendItems === 2), restored ? `заливок: ${restored.periodFills}, легенда: ${restored.legendItems}` : '');
  check('диалог первого запуска не появляется повторно', Boolean(restored && restored.dialogOpen === false));

  check('ошибок в консоли renderer нет', rendererErrors.length === 0, rendererErrors.join(' | '));
}

app.whenReady().then(async () => {
  try {
    await run();
  } catch (error) {
    failures += 1;
    console.error('SMOKE TEST ERROR:', error);
  } finally {
    console.log(failures === 0 ? '\nSMOKE: все проверки пройдены' : `\nSMOKE: провалено проверок — ${failures}`);
    try {
      require('../db/database').close();
    } catch (error) {
      /* игнорируем */
    }
    app.exit(failures === 0 ? 0 : 1);
  }
});
