/**
 * Экспорт / импорт данных «Календаря жизни» (чистые функции, без DOM).
 * Работает и в браузере (window.LifeCalendarImporter), и в Node (module.exports).
 *
 * Формат экспорта:
 * {
 *   "app": "life-calendar-electron", "format": "life-calendar", "version": 1,
 *   "exportedAt": "2026-01-01T00:00:00.000Z",
 *   "settings": { "birth_date": "1990-05-17", "horizon_years": 80 },
 *   "events":   [ { "title": "...", "event_date": "2020-01-01", "color": "#3498db", "icon": "🎓", "z_index": 0 } ],
 *   "periods":  [ { "title": "...", "start_date": "2015-09-01", "end_date": "2020-06-30", "color": "#e74c3c" } ]
 * }
 *
 * Импорт намеренно «всеядный»: понимает альтернативные имена полей
 * (birthDate/birthday, name/title, date, startDate/endDate), даты DD.MM.YYYY,
 * ISO-даты со временем — чтобы принимать файлы сторонних календарей (например, lifecalendar.io).
 */
(function (root, factory) {
  const isCommonJS = typeof module === 'object' && module.exports;
  const weeks = isCommonJS ? require('./weeks.js') : root.LifeWeeks;
  const api = factory(weeks);
  if (isCommonJS) module.exports = api;
  if (root) root.LifeCalendarImporter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (W) {
  'use strict';

  const EXPORT_FORMAT_VERSION = 1;
  const EVENT_COLOR_FALLBACK = '#3498db';
  const PERIOD_COLOR_FALLBACK = '#e74c3c';
  const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
  const MAX_TITLE = 200;
  const MAX_ICON = 16;

  const BIRTH_KEYS = ['birth_date', 'birthDate', 'birthday', 'birth', 'dateOfBirth', 'dob'];
  const HORIZON_KEYS = ['horizon_years', 'horizonYears', 'horizon', 'years', 'lifeExpectancy'];
  const TITLE_KEYS = ['title', 'name', 'text', 'label'];
  const EVENT_DATE_KEYS = ['event_date', 'date', 'startDate', 'start_date', 'day', 'when'];
  const START_KEYS = ['start_date', 'start', 'startDate', 'from', 'begin'];
  const END_KEYS = ['end_date', 'end', 'endDate', 'to', 'finish'];
  const COLOR_KEYS = ['color', 'colour', 'backgroundColor', 'bg'];
  const ICON_KEYS = ['icon', 'emoji', 'symbol'];
  const Z_KEYS = ['z_index', 'zIndex'];

  function pick(source, keys) {
    if (!source || typeof source !== 'object') return undefined;
    for (const key of keys) {
      const value = source[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return undefined;
  }

  function firstArray(source, keys) {
    if (!source || typeof source !== 'object') return [];
    for (const key of keys) {
      if (Array.isArray(source[key])) return source[key];
    }
    return [];
  }

  /** '#abc' → '#aabbcc'; невалидный цвет → fallback. */
  function normalizeColor(value, fallback) {
    if (typeof value !== 'string') return fallback;
    const text = value.trim();
    if (!HEX_RE.test(text)) return fallback;
    if (text.length === 4) {
      return `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`.toLowerCase();
    }
    return text.toLowerCase();
  }

  function normalizeIcon(value) {
    if (value === undefined || value === null) return null;
    const text = String(value).trim();
    return text ? text.slice(0, MAX_ICON) : null;
  }

  /** Приводит строку/число к 'YYYY-MM-DD' или null. */
  function normalizeDateish(value) {
    if (typeof value !== 'string' && typeof value !== 'number') return null;
    let text = String(value).trim();
    if (!text) return null;
    // ISO-дата со временем: '2024-05-01T10:00:00Z' или '2024-05-01 10:00:00'
    if (/^\d{4}-\d{2}-\d{2}[T ]/.test(text)) text = text.slice(0, 10);
    // DD.MM.YYYY / DD/MM/YYYY
    let match = /^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(text);
    if (match) {
      text = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    } else {
      // YYYY/MM/DD
      match = /^(\d{4})[./](\d{1,2})[./](\d{1,2})$/.exec(text);
      if (match) text = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
    }
    return W.isValidISODate(text) ? text : null;
  }

  /**
   * Нормализует произвольный JSON импорта к внутреннему формату.
   * @returns {{settings:{birth_date:string, horizon_years:number},
   *            events:Array<object>, periods:Array<object>, skipped:string[]}}
   */
  function normalizeImportData(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Файл не содержит JSON-объекта с данными календаря');
    }

    const settingsSource =
      (raw.settings && typeof raw.settings === 'object' ? raw.settings : null) ||
      (raw.config && typeof raw.config === 'object' ? raw.config : null) ||
      (raw.data && typeof raw.data === 'object' ? raw.data : null);

    const birthRaw = pick(settingsSource, BIRTH_KEYS) ?? pick(raw, BIRTH_KEYS);
    const horizonRaw = pick(settingsSource, HORIZON_KEYS) ?? pick(raw, HORIZON_KEYS);

    const birthDate = normalizeDateish(birthRaw);
    if (!birthDate) {
      throw new Error('В файле не найдена дата рождения (birth_date / birthDate)');
    }
    const horizon = horizonRaw === undefined ? W.DEFAULT_HORIZON_YEARS : W.clampHorizon(horizonRaw);

    const eventsSource = firstArray(raw, ['events', 'eventList', 'event_list', 'items']);
    const periodsSource = firstArray(raw, ['periods', 'periodList', 'period_list', 'ranges', 'intervals']);

    const events = [];
    const periods = [];
    const skipped = [];

    eventsSource.forEach((item, index) => {
      const label = `Событие №${index + 1}`;
      if (!item || typeof item !== 'object') {
        skipped.push(`${label}: некорректная запись`);
        return;
      }
      const title = String(pick(item, TITLE_KEYS) ?? '').trim();
      const date = normalizeDateish(pick(item, EVENT_DATE_KEYS));
      if (!title) {
        skipped.push(`${label}: не указано название`);
        return;
      }
      if (!date) {
        skipped.push(`${label}: некорректная дата`);
        return;
      }
      const zIndexRaw = Number(pick(item, Z_KEYS) ?? 0);
      events.push({
        title: title.slice(0, MAX_TITLE),
        event_date: date,
        color: normalizeColor(pick(item, COLOR_KEYS), EVENT_COLOR_FALLBACK),
        icon: normalizeIcon(pick(item, ICON_KEYS)),
        z_index: Number.isFinite(zIndexRaw) ? Math.trunc(zIndexRaw) : 0
      });
    });

    periodsSource.forEach((item, index) => {
      const label = `Период №${index + 1}`;
      if (!item || typeof item !== 'object') {
        skipped.push(`${label}: некорректная запись`);
        return;
      }
      const title = String(pick(item, TITLE_KEYS) ?? '').trim();
      let start = normalizeDateish(pick(item, START_KEYS));
      let end = normalizeDateish(pick(item, END_KEYS));
      if (!title) {
        skipped.push(`${label}: не указано название`);
        return;
      }
      if (!start || !end) {
        skipped.push(`${label}: некорректные даты`);
        return;
      }
      if (end < start) {
        const swap = start;
        start = end;
        end = swap;
      }
      // Период из одного дня расширяем на сутки: в UI окончание строго позже начала.
      if (end === start) end = W.addDays(start, 1);
      periods.push({
        title: title.slice(0, MAX_TITLE),
        start_date: start,
        end_date: end,
        color: normalizeColor(pick(item, COLOR_KEYS), PERIOD_COLOR_FALLBACK)
      });
    });

    return {
      settings: { birth_date: birthDate, horizon_years: horizon },
      events,
      periods,
      skipped
    };
  }

  /** Формирует payload для экспорта в JSON. */
  function buildExportPayload(settings, events, periods) {
    return {
      app: 'life-calendar-electron',
      format: 'life-calendar',
      version: EXPORT_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      settings: {
        birth_date: settings.birth_date,
        horizon_years: settings.horizon_years
      },
      events: (events || []).map((event) => ({
        title: event.title,
        event_date: event.event_date,
        color: event.color || EVENT_COLOR_FALLBACK,
        icon: event.icon || null,
        z_index: Number.isFinite(Number(event.z_index)) ? Math.trunc(Number(event.z_index)) : 0
      })),
      periods: (periods || []).map((period) => ({
        title: period.title,
        start_date: period.start_date,
        end_date: period.end_date,
        color: period.color || PERIOD_COLOR_FALLBACK
      }))
    };
  }

  return {
    EXPORT_FORMAT_VERSION,
    EVENT_COLOR_FALLBACK,
    PERIOD_COLOR_FALLBACK,
    normalizeColor,
    normalizeDateish,
    normalizeImportData,
    buildExportPayload
  };
});
