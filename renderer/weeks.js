/**
 * Чистая арифметика календаря жизни (без DOM и Node-API).
 * Работает и в браузере (window.LifeWeeks), и в Node (module.exports) — для тестов.
 *
 * Модель сетки:
 *   - 52 колонки = 52 недели в году, строка r — r-й год жизни;
 *   - год r занимает [birth + r лет, birth + (r + 1) лет);
 *   - недели 1..51 — по 7 дней от начала года;
 *   - неделя 52 «поглощает» оставшиеся 1–2 дня года (365/366 не делятся на 7),
 *     поэтому каждый год — ровно 52 ячейки, а недели не пересекаются и не имеют разрывов.
 *
 * Все даты — строки 'YYYY-MM-DD', вычисления в UTC (без влияния часовых поясов и DST).
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.LifeWeeks = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const WEEKS_PER_YEAR = 52;
  const DAY_MS = 86400000;
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

  const MIN_DATE = '1900-01-01';
  const MAX_EVENT_DATE = '2200-12-31';
  const DEFAULT_HORIZON_YEARS = 80;
  const MIN_HORIZON_YEARS = 1;
  const MAX_HORIZON_YEARS = 120;

  function pad2(num) {
    return num < 10 ? `0${num}` : String(num);
  }

  function pad4(num) {
    return String(num).padStart(4, '0');
  }

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function daysInMonth(year, month) {
    const days = [31, isLeapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    return days[month - 1] || 0;
  }

  /** Проверяет, что строка — существующая календарная дата 'YYYY-MM-DD'. */
  function isValidISODate(value) {
    if (typeof value !== 'string') return false;
    const match = ISO_RE.exec(value);
    if (!match) return false;
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month < 1 || month > 12) return false;
    return day >= 1 && day <= daysInMonth(year, month);
  }

  /** Номер дня (дней от 1970-01-01 UTC) — целочисленная арифметика дат. */
  function toDayNumber(iso) {
    const match = ISO_RE.exec(iso);
    const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return Math.round(utc / DAY_MS);
  }

  function fromDayNumber(dayNumber) {
    const date = new Date(dayNumber * DAY_MS);
    return `${pad4(date.getUTCFullYear())}-${pad2(date.getUTCMonth() + 1)}-${pad2(date.getUTCDate())}`;
  }

  function addDays(iso, days) {
    return fromDayNumber(toDayNumber(iso) + days);
  }

  /** Прибавляет месяцы с «прижатием» дня к концу месяца (31.01 + 1 мес = 28/29.02). */
  function addMonthsClamped(iso, months) {
    const match = ISO_RE.exec(iso);
    const total = Number(match[1]) * 12 + (Number(match[2]) - 1) + months;
    const year = Math.floor(total / 12);
    const month = total - year * 12 + 1;
    const day = Math.min(Number(match[3]), daysInMonth(year, month));
    return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
  }

  /** Годовщина даты; 29 февраля в невисокосный год превращается в 28 февраля. */
  function addYearsClamped(iso, years) {
    const match = ISO_RE.exec(iso);
    const year = Number(match[1]) + years;
    const month = Number(match[2]);
    const day = Math.min(Number(match[3]), daysInMonth(year, month));
    return `${pad4(year)}-${pad2(month)}-${pad2(day)}`;
  }

  /** Количество дней от a до b (b - a). */
  function diffDays(a, b) {
    return toDayNumber(b) - toDayNumber(a);
  }

  /** Локальная «сегодняшняя» дата пользователя в формате 'YYYY-MM-DD'. */
  function todayISO(now) {
    const date = now instanceof Date ? now : new Date();
    return `${pad4(date.getFullYear())}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }

  function clampHorizon(years) {
    const num = Number(years);
    if (!Number.isFinite(num)) return DEFAULT_HORIZON_YEARS;
    return Math.min(MAX_HORIZON_YEARS, Math.max(MIN_HORIZON_YEARS, Math.round(num)));
  }

  // -------------------------------------------------------------------------
  // Валидация пользовательского ввода
  // -------------------------------------------------------------------------

  /** @returns {string|null} текст ошибки или null, если дата корректна. */
  function validateBirthDate(birthIso, todayIso) {
    if (!isValidISODate(birthIso)) return 'Укажите корректную дату рождения';
    if (birthIso < MIN_DATE) return 'Дата рождения не может быть раньше 01.01.1900';
    if (birthIso > (todayIso || todayISO())) return 'Дата рождения не может быть позже сегодняшнего дня';
    return null;
  }

  /** @returns {string|null} текст ошибки или null, если горизонт корректен. */
  function validateHorizon(value) {
    const num = Number(value);
    if (!Number.isFinite(num) || !Number.isInteger(num)) {
      return 'Горизонт планирования должен быть целым числом';
    }
    if (num < MIN_HORIZON_YEARS || num > MAX_HORIZON_YEARS) {
      return `Горизонт планирования: от ${MIN_HORIZON_YEARS} до ${MAX_HORIZON_YEARS} лет`;
    }
    return null;
  }

  /** @returns {string|null} текст ошибки или null, если дата события допустима. */
  function validateEventDate(dateIso) {
    if (!isValidISODate(dateIso)) return 'Укажите корректную дату';
    if (dateIso < MIN_DATE) return 'Дата не может быть раньше 01.01.1900';
    if (dateIso > MAX_EVENT_DATE) return 'Дата не может быть позже 31.12.2200';
    return null;
  }

  // -------------------------------------------------------------------------
  // Сетка недель
  // -------------------------------------------------------------------------

  /**
   * Строит сетку недель жизни.
   * @param {string} birthDate 'YYYY-MM-DD'
   * @param {number} horizonYears горизонт планирования (1..120), по умолчанию 80
   * @returns {Array<{index:number, yearIndex:number, weekIndex:number,
   *                  start:string, end:string, startDay:number, endDay:number}>}
   */
  function buildWeeks(birthDate, horizonYears) {
    if (!isValidISODate(birthDate)) {
      throw new Error(`Некорректная дата рождения: ${birthDate}`);
    }
    const years = clampHorizon(horizonYears);
    const weeks = new Array(years * WEEKS_PER_YEAR);
    let index = 0;

    for (let yearIndex = 0; yearIndex < years; yearIndex += 1) {
      const yearStartDay = toDayNumber(addYearsClamped(birthDate, yearIndex));
      const yearEndDay = toDayNumber(addYearsClamped(birthDate, yearIndex + 1));

      for (let weekIndex = 0; weekIndex < WEEKS_PER_YEAR; weekIndex += 1) {
        const startDay = yearStartDay + weekIndex * 7;
        const isLastWeek = weekIndex === WEEKS_PER_YEAR - 1;
        // Неделя 52 поглощает остаток года (1–2 дня), чтобы год был ровно 52 ячейки.
        const endDay = isLastWeek ? yearEndDay - 1 : Math.min(startDay + 6, yearEndDay - 1);

        weeks[index] = {
          index,
          yearIndex,
          weekIndex,
          start: fromDayNumber(startDay),
          end: fromDayNumber(endDay),
          startDay,
          endDay
        };
        index += 1;
      }
    }

    return weeks;
  }

  /**
   * Индекс недели, в диапазон которой попадает дата (двоичный поиск).
   * @returns {number} индекс недели или -1, если дата вне горизонта
   */
  function findWeekIndexForDate(weeks, dateIso) {
    if (!Array.isArray(weeks) || !weeks.length || !isValidISODate(dateIso)) return -1;
    const day = toDayNumber(dateIso);
    let low = 0;
    let high = weeks.length - 1;

    while (low <= high) {
      const mid = (low + high) >> 1;
      const week = weeks[mid];
      if (day < week.startDay) high = mid - 1;
      else if (day > week.endDay) low = mid + 1;
      else return mid;
    }
    return -1;
  }

  /**
   * Индексы всех недель, перекрывающихся с интервалом [startIso, endIso] (включительно).
   * @returns {number[]} отсортированный массив индексов
   */
  function weeksOverlapping(weeks, startIso, endIso) {
    const result = [];
    if (!Array.isArray(weeks) || !weeks.length) return result;
    if (!isValidISODate(startIso) || !isValidISODate(endIso)) return result;
    if (endIso < startIso) return result;

    const from = toDayNumber(startIso);
    const to = toDayNumber(endIso);

    // Первая неделя, конец которой >= from.
    let low = 0;
    let high = weeks.length - 1;
    let first = weeks.length;
    while (low <= high) {
      const mid = (low + high) >> 1;
      if (weeks[mid].endDay >= from) {
        first = mid;
        high = mid - 1;
      } else {
        low = mid + 1;
      }
    }

    for (let i = first; i < weeks.length && weeks[i].startDay <= to; i += 1) {
      result.push(i);
    }
    return result;
  }

  /** Дата окончания последней недели горизонта (или null для пустой сетки). */
  function horizonEndDate(weeks) {
    if (!Array.isArray(weeks) || !weeks.length) return null;
    return weeks[weeks.length - 1].end;
  }

  // -------------------------------------------------------------------------
  // Возраст
  // -------------------------------------------------------------------------

  /**
   * Полный возраст на дату.
   * @returns {{years:number, months:number, days:number, beforeBirth:boolean}|null}
   */
  function ageAt(birthDate, dateIso) {
    if (!isValidISODate(birthDate) || !isValidISODate(dateIso)) return null;
    if (dateIso < birthDate) return { years: 0, months: 0, days: 0, beforeBirth: true };

    let years = Number(dateIso.slice(0, 4)) - Number(birthDate.slice(0, 4));
    if (addYearsClamped(birthDate, years) > dateIso) years -= 1;

    let months = 0;
    while (months < 11 && addMonthsClamped(birthDate, years * 12 + months + 1) <= dateIso) {
      months += 1;
    }

    const afterMonths = addMonthsClamped(birthDate, years * 12 + months);
    const days = diffDays(afterMonths, dateIso);
    return { years, months, days, beforeBirth: false };
  }

  /** Русская форма множественного числа: plural(5, 'год', 'года', 'лет') → 'лет'. */
  function plural(count, one, few, many) {
    const n10 = count % 10;
    const n100 = count % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
    return many;
  }

  /** formatAge({years:30, months:4, days:5}) → '30 лет 4 месяца 5 дней' */
  function formatAge(age) {
    if (!age) return '';
    if (age.beforeBirth) return 'ещё не родился';
    const parts = [];
    if (age.years > 0) parts.push(`${age.years} ${plural(age.years, 'год', 'года', 'лет')}`);
    if (age.months > 0 || parts.length > 0) {
      parts.push(`${age.months} ${plural(age.months, 'месяц', 'месяца', 'месяцев')}`);
    }
    if (age.days > 0 || parts.length === 0) {
      parts.push(`${age.days} ${plural(age.days, 'день', 'дня', 'дней')}`);
    }
    return parts.join(' ');
  }

  return {
    WEEKS_PER_YEAR,
    MIN_DATE,
    MAX_EVENT_DATE,
    DEFAULT_HORIZON_YEARS,
    MIN_HORIZON_YEARS,
    MAX_HORIZON_YEARS,
    isLeapYear,
    daysInMonth,
    isValidISODate,
    toDayNumber,
    fromDayNumber,
    addDays,
    addMonthsClamped,
    addYearsClamped,
    diffDays,
    todayISO,
    clampHorizon,
    validateBirthDate,
    validateHorizon,
    validateEventDate,
    buildWeeks,
    findWeekIndexForDate,
    weeksOverlapping,
    horizonEndDate,
    ageAt,
    plural,
    formatAge
  };
});
