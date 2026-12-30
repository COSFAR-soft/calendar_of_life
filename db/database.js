'use strict';

/**
 * Слой доступа к SQLite (better-sqlite3).
 *
 * Экспортирует:
 *   init(dbPath)            — открыть/создать БД, применить schema.sql;
 *   query(sql, params)      — SELECT → массив строк;
 *   get(sql, params)        — SELECT → первая строка (или null);
 *   run(sql, params)        — INSERT/UPDATE/DELETE/REPLACE → { changes, lastInsertRowid };
 *   applyImport(payload)    — атомарная замена всех данных (импорт JSON);
 *   transaction(fn)         — выполнить функцию в транзакции;
 *   close()                 — закрыть соединение.
 *
 * Все SQL-запросы, приходящие из IPC (renderer), проходят проверку
 * assertSafeSql(): одно выражение, без DDL/PRAGMA/ATTACH и т.п.
 */

const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const READ_RE = /^\s*(SELECT|WITH|EXPLAIN)\b/i;
const WRITE_RE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;
const FORBIDDEN_RE = /\b(ATTACH|DETACH|PRAGMA|VACUUM|LOAD_EXTENSION|REINDEX|CREATE|DROP|ALTER)\b/i;

const MAX_TITLE_LENGTH = 200;
const MAX_ICON_LENGTH = 16;
const DEFAULT_EVENT_COLOR = '#3498db';
const DEFAULT_PERIOD_COLOR = '#e74c3c';
const MIN_HORIZON = 1;
const MAX_HORIZON = 120;
const DEFAULT_HORIZON = 80;

let db = null;

// ---------------------------------------------------------------------------
// Инициализация
// ---------------------------------------------------------------------------

/**
 * Открывает (или создаёт) базу данных и применяет схему.
 * @param {string} dbPath абсолютный путь к файлу *.db
 */
function init(dbPath) {
  if (db) return db;
  if (typeof dbPath !== 'string' || !dbPath.trim()) {
    throw new Error('Не указан путь к базе данных');
  }

  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const connection = new Database(dbPath);
  connection.pragma('journal_mode = WAL');
  connection.pragma('synchronous = NORMAL');
  connection.exec(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  connection.pragma('user_version = 1');

  db = connection;
  return db;
}

function getConnection() {
  if (!db) throw new Error('База данных не инициализирована');
  return db;
}

function close() {
  if (db) {
    db.close();
    db = null;
  }
}

// ---------------------------------------------------------------------------
// Проверка SQL и нормализация параметров
// ---------------------------------------------------------------------------

/** Убирает комментарии и строковые литералы, чтобы ключевые слова в тексте не мешали проверке. */
function stripLiteralsAndComments(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n\r]*/g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''");
}

function assertSafeSql(sql, kind) {
  if (typeof sql !== 'string' || !sql.trim()) {
    throw new Error('SQL-запрос должен быть непустой строкой');
  }
  const sanitized = stripLiteralsAndComments(sql);

  if (FORBIDDEN_RE.test(sanitized)) {
    throw new Error('Запрещённая SQL-конструкция (DDL/PRAGMA/ATTACH не допускаются из интерфейса)');
  }

  const pattern = kind === 'read' ? READ_RE : WRITE_RE;
  if (!pattern.test(sanitized)) {
    throw new Error(
      kind === 'read'
        ? 'Ожидался запрос на чтение (SELECT/WITH)'
        : 'Ожидалась операция изменения данных (INSERT/UPDATE/DELETE/REPLACE)'
    );
  }
  return sql;
}

/** better-sqlite3 принимает позиционные (массив) и именованные (объект) параметры. */
function normalizeParams(params) {
  if (params === undefined || params === null) return [];
  if (Array.isArray(params)) return params;
  if (typeof params === 'object') return [params];
  return [params];
}

// ---------------------------------------------------------------------------
// Запросы
// ---------------------------------------------------------------------------

function query(sql, params) {
  const stmt = getConnection().prepare(assertSafeSql(sql, 'read'));
  return stmt.all(...normalizeParams(params));
}

function get(sql, params) {
  const stmt = getConnection().prepare(assertSafeSql(sql, 'read'));
  const row = stmt.get(...normalizeParams(params));
  return row === undefined ? null : row;
}

function run(sql, params) {
  const stmt = getConnection().prepare(assertSafeSql(sql, 'write'));
  const info = stmt.run(...normalizeParams(params));
  return { changes: info.changes, lastInsertRowid: Number(info.lastInsertRowid) };
}

function transaction(fn) {
  if (typeof fn !== 'function') throw new Error('transaction() ожидает функцию');
  return getConnection().transaction(fn)();
}

// ---------------------------------------------------------------------------
// Импорт: атомарная замена данных
// ---------------------------------------------------------------------------

function clampHorizon(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return DEFAULT_HORIZON;
  return Math.min(MAX_HORIZON, Math.max(MIN_HORIZON, Math.round(num)));
}

function sanitizeText(value, label, maxLength) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (!text) throw new Error(`Поле «${label}» не может быть пустым`);
  return text.slice(0, maxLength);
}

function sanitizeDate(value, label) {
  const text = String(value === undefined || value === null ? '' : value).trim();
  if (!ISO_DATE_RE.test(text)) {
    throw new Error(`Поле «${label}» должно быть датой в формате YYYY-MM-DD`);
  }
  return text;
}

function sanitizeColor(value, fallback) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!HEX_COLOR_RE.test(text)) return fallback;
  if (text.length === 4) {
    return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`.toLowerCase();
  }
  return text.toLowerCase();
}

function sanitizeIcon(value) {
  if (value === undefined || value === null) return null;
  const text = String(value).trim();
  return text ? text.slice(0, MAX_ICON_LENGTH) : null;
}

/**
 * Полностью заменяет содержимое БД данными импорта в одной транзакции.
 * @param {{settings?: {birth_date: string, horizon_years: number},
 *          events?: Array<object>, periods?: Array<object>}} payload
 * @returns {{events: number, periods: number, settings: boolean}}
 */
function applyImport(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Некорректные данные импорта');
  }
  const settings = payload.settings && typeof payload.settings === 'object' ? payload.settings : null;
  const events = Array.isArray(payload.events) ? payload.events : [];
  const periods = Array.isArray(payload.periods) ? payload.periods : [];

  // Валидация до открытия транзакции: при ошибке данные остаются нетронутыми.
  const birthDate = settings ? sanitizeDate(settings.birth_date, 'Дата рождения') : null;
  const horizon = settings ? clampHorizon(settings.horizon_years) : DEFAULT_HORIZON;

  const cleanEvents = events.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`Событие №${index + 1}: некорректная запись`);
    const zIndexRaw = Number(item.z_index);
    return {
      title: sanitizeText(item.title, `Событие №${index + 1}: название`, MAX_TITLE_LENGTH),
      event_date: sanitizeDate(item.event_date, `Событие №${index + 1}: дата`),
      color: sanitizeColor(item.color, DEFAULT_EVENT_COLOR),
      icon: sanitizeIcon(item.icon),
      z_index: Number.isFinite(zIndexRaw) ? Math.trunc(zIndexRaw) : 0
    };
  });

  const cleanPeriods = periods.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`Период №${index + 1}: некорректная запись`);
    const start = sanitizeDate(item.start_date, `Период №${index + 1}: дата начала`);
    const end = sanitizeDate(item.end_date, `Период №${index + 1}: дата окончания`);
    if (end <= start) throw new Error(`Период №${index + 1}: дата окончания должна быть позже даты начала`);
    return {
      title: sanitizeText(item.title, `Период №${index + 1}: название`, MAX_TITLE_LENGTH),
      start_date: start,
      end_date: end,
      color: sanitizeColor(item.color, DEFAULT_PERIOD_COLOR)
    };
  });

  const conn = getConnection();
  const apply = conn.transaction(() => {
    conn.prepare('DELETE FROM events').run();
    conn.prepare('DELETE FROM periods').run();
    // Сбрасываем AUTOINCREMENT, чтобы id после импорта начинались с 1.
    conn.prepare("DELETE FROM sqlite_sequence WHERE name IN ('events', 'periods')").run();

    const insertEvent = conn.prepare(
      'INSERT INTO events (title, event_date, color, icon, z_index) VALUES (?, ?, ?, ?, ?)'
    );
    for (const event of cleanEvents) {
      insertEvent.run(event.title, event.event_date, event.color, event.icon, event.z_index);
    }

    const insertPeriod = conn.prepare(
      'INSERT INTO periods (title, start_date, end_date, color) VALUES (?, ?, ?, ?)'
    );
    for (const period of cleanPeriods) {
      insertPeriod.run(period.title, period.start_date, period.end_date, period.color);
    }

    if (birthDate) {
      conn
        .prepare('INSERT OR REPLACE INTO settings (id, birth_date, horizon_years) VALUES (1, ?, ?)')
        .run(birthDate, horizon);
    }

    return { events: cleanEvents.length, periods: cleanPeriods.length, settings: Boolean(birthDate) };
  });

  return apply();
}

module.exports = {
  init,
  query,
  get,
  run,
  transaction,
  applyImport,
  close,
  // Экспорт для тестов и переиспользования:
  _internals: { assertSafeSql, stripLiteralsAndComments, clampHorizon, sanitizeColor }
};
