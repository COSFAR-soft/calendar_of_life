'use strict';

/**
 * Основной процесс Electron: окно, меню, IPC и доступ к SQLite.
 *
 * IPC-каналы:
 *   'db:query'         → SELECT, массив строк
 *   'db:get'           → SELECT, одна строка (или null)
 *   'db:run'           → INSERT/UPDATE/DELETE/REPLACE
 *   'data:export'      → диалог сохранения + запись JSON
 *   'data:import'      → диалог открытия + чтение JSON
 *   'data:applyImport' → атомарная замена данных (транзакция)
 *   'app:getInfo'      → пути, версии
 *   'app:openDataDir'  → открыть каталог с БД в проводнике
 */

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');

const database = require('./db/database');

const APP_ID = 'com.example.lifecalendar';
const DB_FILE = 'calendar.db';
const PORTABLE_FLAG = 'portable.flag';
const PORTABLE_DATA_DIR = 'LifeCalendarData';
const MAX_IMPORT_FILE_SIZE = 20 * 1024 * 1024; // 20 МБ

let mainWindow = null;
let dataDir = null;
let dbPath = null;

// ---------------------------------------------------------------------------
// Пути к данным
// ---------------------------------------------------------------------------

/**
 * Каталог с базой данных.
 *   1) LIFE_CALENDAR_DATA_DIR — явное переопределение (тесты, скрипты).
 *   2) «Истинная портативность»: portable-сборка + файл-маркер portable.flag
 *      рядом с exe → данные хранятся рядом с exe (./LifeCalendarData).
 *   3) По умолчанию — app.getPath('userData') (как требует ТЗ).
 */
function resolveDataDir() {
  const override = process.env.LIFE_CALENDAR_DATA_DIR;
  if (override && override.trim()) return path.resolve(override.trim());

  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir && fs.existsSync(path.join(portableDir, PORTABLE_FLAG))) {
    return path.join(portableDir, PORTABLE_DATA_DIR);
  }

  return app.getPath('userData');
}

function initDatabase() {
  dataDir = resolveDataDir();
  dbPath = path.join(dataDir, DB_FILE);
  database.init(dbPath);
}

// ---------------------------------------------------------------------------
// IPC
// ---------------------------------------------------------------------------

function registerIpc() {
  ipcMain.handle('db:query', (_event, sql, params) => database.query(sql, params));
  ipcMain.handle('db:get', (_event, sql, params) => database.get(sql, params));
  ipcMain.handle('db:run', (_event, sql, params) => database.run(sql, params));

  ipcMain.handle('data:export', async (_event, payload) => {
    if (!payload || typeof payload !== 'object') {
      return { error: 'Нет данных для экспорта' };
    }
    const stamp = new Date().toISOString().slice(0, 10);
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: 'Экспорт данных',
      defaultPath: path.join(app.getPath('documents'), `life-calendar-${stamp}.json`),
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePath) return { canceled: true };
    fs.writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
    return { ok: true, path: filePath };
  });

  ipcMain.handle('data:import', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Импорт данных',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }]
    });
    if (canceled || !filePaths || !filePaths.length) return { canceled: true };

    const filePath = filePaths[0];
    try {
      const stat = fs.statSync(filePath);
      if (stat.size > MAX_IMPORT_FILE_SIZE) {
        return { error: 'Файл слишком большой (более 20 МБ)' };
      }
      return { ok: true, path: filePath, content: fs.readFileSync(filePath, 'utf8') };
    } catch (error) {
      return { error: `Не удалось прочитать файл: ${error.message}` };
    }
  });

  ipcMain.handle('data:applyImport', (_event, payload) => database.applyImport(payload));

  ipcMain.handle('app:getInfo', () => ({
    name: app.getName(),
    version: app.getVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    platform: process.platform,
    dataDir,
    dbPath,
    portable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR)
  }));

  ipcMain.handle('app:openDataDir', async () => {
    if (!dataDir) return { error: 'Каталог данных ещё не определён' };
    fs.mkdirSync(dataDir, { recursive: true });
    const error = await shell.openPath(dataDir);
    return error ? { error } : { ok: true };
  });
}

// ---------------------------------------------------------------------------
// Меню приложения
// ---------------------------------------------------------------------------

function sendMenuAction(action) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu:action', action);
  }
}

function showAbout() {
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: 'О программе',
    message: `Календарь жизни ${app.getVersion()}`,
    detail:
      `Каждая ячейка сетки — одна неделя жизни.\n\n` +
      `Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}\n` +
      `База данных: ${dbPath}`,
    buttons: ['OK'],
    noLink: true
  });
}

function createMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: 'Файл',
      submenu: [
        {
          label: 'Экспорт данных…',
          accelerator: 'CmdOrCtrl+E',
          click: () => sendMenuAction('export')
        },
        {
          label: 'Импорт данных…',
          accelerator: 'CmdOrCtrl+I',
          click: () => sendMenuAction('import')
        },
        { type: 'separator' },
        {
          label: 'Открыть папку с данными',
          click: () => {
            if (dataDir) shell.openPath(dataDir);
          }
        },
        { type: 'separator' },
        isMac ? { role: 'close', label: 'Закрыть окно' } : { role: 'quit', label: 'Выход' }
      ]
    },
    {
      label: 'Правка',
      submenu: [
        { role: 'undo', label: 'Отменить' },
        { role: 'redo', label: 'Повторить' },
        { type: 'separator' },
        { role: 'cut', label: 'Вырезать' },
        { role: 'copy', label: 'Копировать' },
        { role: 'paste', label: 'Вставить' },
        { role: 'selectAll', label: 'Выделить всё' }
      ]
    },
    {
      label: 'Вид',
      submenu: [
        { role: 'resetZoom', label: 'Масштаб интерфейса: 100%' },
        { role: 'zoomIn', label: 'Увеличить интерфейс' },
        { role: 'zoomOut', label: 'Уменьшить интерфейс' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: 'Полноэкранный режим' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: 'Инструменты разработчика' }
      ]
    },
    {
      label: 'Справка',
      submenu: [{ label: 'О программе', click: showAbout }]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------------------
// Окно
// ---------------------------------------------------------------------------

/**
 * Путь к иконке окна. В dev-режиме это build/icon.ico. В упакованном приложении
 * каталог build/ (buildResources) в asar не попадает — иконка берётся из exe,
 * поэтому при отсутствии файла параметр icon просто не передаётся
 * (несуществующий путь роняет создание окна).
 */
function resolveIconPath() {
  const candidates = [path.join(__dirname, 'build', 'icon.ico'), path.join(__dirname, 'build', 'icon.png')];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch (error) {
      /* ошибки чтения внутри asar игнорируем */
    }
  }
  return null;
}

function createWindow() {
  const windowOptions = {
    width: 1200,
    height: 800,
    minWidth: 800,
    minHeight: 600,
    show: false,
    title: 'Календарь жизни',
    backgroundColor: '#f4f6f9',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false
    }
  };

  const iconPath = resolveIconPath();
  if (iconPath) windowOptions.icon = iconPath;

  mainWindow = new BrowserWindow(windowOptions);

  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  // Внешние ссылки — в системный браузер, а не в новое окно Electron.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ---------------------------------------------------------------------------
// Жизненный цикл
// ---------------------------------------------------------------------------

if (!app.requestSingleInstanceLock()) {
  // Второй экземпляр приложения не нужен: он мог бы повредить БД.
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    app.setAppUserModelId(APP_ID);

    try {
      initDatabase();
    } catch (error) {
      dialog.showErrorBox(
        'Не удалось открыть базу данных',
        `${error.message}\n\nПроверьте права на запись в каталог данных.`
      );
      app.quit();
      return;
    }

    registerIpc();
    createMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    database.close();
  });
}

