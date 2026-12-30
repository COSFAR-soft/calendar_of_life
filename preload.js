'use strict';

/**
 * Preload-скрипт: безопасный мост между renderer и основным процессом.
 * contextIsolation: true + sandbox: true — в renderer попадает только window.api.
 */

const { contextBridge, ipcRenderer } = require('electron');

const api = {
  // --- Каналы работы с БД (ТЗ) ---
  query: (sql, params) => ipcRenderer.invoke('db:query', sql, params),
  run: (sql, params) => ipcRenderer.invoke('db:run', sql, params),
  get: (sql, params) => ipcRenderer.invoke('db:get', sql, params),

  // --- Экспорт / импорт ---
  exportData: (payload) => ipcRenderer.invoke('data:export', payload),
  importData: () => ipcRenderer.invoke('data:import'),
  applyImport: (payload) => ipcRenderer.invoke('data:applyImport', payload),

  // --- Служебное ---
  getAppInfo: () => ipcRenderer.invoke('app:getInfo'),
  openDataDir: () => ipcRenderer.invoke('app:openDataDir'),

  /**
   * Подписка на действия меню ('export' | 'import').
   * @returns {() => void} функция отписки
   */
  onMenuAction: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, action) => callback(action);
    ipcRenderer.on('menu:action', listener);
    return () => ipcRenderer.removeListener('menu:action', listener);
  }
};

contextBridge.exposeInMainWorld('api', api);
