'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const W = require('../renderer/weeks.js');

test('isValidISODate', () => {
  assert.equal(W.isValidISODate('2024-02-29'), true);
  assert.equal(W.isValidISODate('2023-02-29'), false);
  assert.equal(W.isValidISODate('2024-13-01'), false);
  assert.equal(W.isValidISODate('2024-00-10'), false);
  assert.equal(W.isValidISODate('2024-1-1'), false);
  assert.equal(W.isValidISODate(''), false);
  assert.equal(W.isValidISODate(null), false);
});

test('арифметика дат (UTC, без DST)', () => {
  assert.equal(W.addDays('2024-02-28', 1), '2024-02-29');
  assert.equal(W.addDays('2024-02-28', 2), '2024-03-01');
  assert.equal(W.addDays('2023-02-28', 1), '2023-03-01');
  assert.equal(W.addDays('2024-01-01', -1), '2023-12-31');
  assert.equal(W.addYearsClamped('2000-02-29', 1), '2001-02-28');
  assert.equal(W.addYearsClamped('2000-02-29', 4), '2004-02-29');
  assert.equal(W.addMonthsClamped('2024-01-31', 1), '2024-02-29');
  assert.equal(W.addMonthsClamped('2023-01-31', 1), '2023-02-28');
  assert.equal(W.diffDays('2024-01-01', '2024-01-31'), 30);
  assert.equal(W.toDayNumber('1970-01-01'), 0);
  assert.equal(W.fromDayNumber(0), '1970-01-01');
});

test('buildWeeks: 52 колонки в году, горизонт 80 лет = 4160 недель', () => {
  const weeks = W.buildWeeks('1990-05-17', 80);
  assert.equal(weeks.length, 80 * 52);

  assert.equal(weeks[0].index, 0);
  assert.equal(weeks[0].yearIndex, 0);
  assert.equal(weeks[0].weekIndex, 0);
  assert.equal(weeks[0].start, '1990-05-17');

  assert.equal(weeks[51].yearIndex, 0);
  assert.equal(weeks[51].weekIndex, 51);
  assert.equal(weeks[51].end, '1991-05-16'); // неделя 52 поглощает остаток года

  assert.equal(weeks[52].yearIndex, 1);
  assert.equal(weeks[52].weekIndex, 0);
  assert.equal(weeks[52].start, '1991-05-17');
});

test('buildWeeks: недели непрерывны и не пересекаются (включая 29 февраля)', () => {
  const weeks = W.buildWeeks('2000-02-29', 12);
  for (let i = 1; i < weeks.length; i += 1) {
    assert.equal(weeks[i].startDay, weeks[i - 1].endDay + 1, `разрыв между неделями ${i - 1} и ${i}`);
  }
  const last = weeks[weeks.length - 1];
  assert.equal(last.end, '2012-02-28'); // 29.02.2012 − 1 день
});

test('неделя 52 длиннее 7 дней: 8 дней в обычный год и 9 дней в високосный', () => {
  const weeks = W.buildWeeks('1990-05-17', 2);

  // остальные недели — ровно 7 дней
  assert.equal(W.diffDays(weeks[0].start, weeks[0].end) + 1, 7);
  assert.equal(W.diffDays(weeks[50].start, weeks[50].end) + 1, 7);

  // год 0: 17.05.1990–16.05.1991 (365 дней) → неделя 52 = 8 дней
  assert.equal(W.diffDays(weeks[51].start, weeks[51].end) + 1, 8);

  // год 1: 17.05.1991–16.05.1992 (366 дней, содержит 29.02.1992) → неделя 52 = 9 дней
  assert.equal(W.diffDays(weeks[52 + 51].start, weeks[52 + 51].end) + 1, 9);
});

test('findWeekIndexForDate: границы недель и выход за горизонт', () => {
  const weeks = W.buildWeeks('1990-05-17', 3);

  assert.equal(W.findWeekIndexForDate(weeks, '1990-05-16'), -1);
  assert.equal(W.findWeekIndexForDate(weeks, '1990-05-17'), 0);
  assert.equal(W.findWeekIndexForDate(weeks, '1990-05-23'), 0); // последний день недели 0
  assert.equal(W.findWeekIndexForDate(weeks, '1990-05-24'), 1);
  assert.equal(W.findWeekIndexForDate(weeks, weeks[51].end), 51);
  assert.equal(W.findWeekIndexForDate(weeks, weeks[52].start), 52);

  const last = weeks[weeks.length - 1];
  assert.equal(W.findWeekIndexForDate(weeks, last.end), weeks.length - 1);
  assert.equal(W.findWeekIndexForDate(weeks, W.addDays(last.end, 1)), -1);
  assert.equal(W.findWeekIndexForDate(weeks, 'не дата'), -1);
});

test('weeksOverlapping: период пересекает недели', () => {
  const weeks = W.buildWeeks('1990-05-17', 2);

  // 20–28 мая: неделя 0 (17–23) и неделя 1 (24–30)
  assert.deepEqual(W.weeksOverlapping(weeks, '1990-05-20', '1990-05-28'), [0, 1]);
  // до рождения
  assert.deepEqual(W.weeksOverlapping(weeks, '1990-05-01', '1990-05-16'), []);
  // после горизонта
  assert.deepEqual(W.weeksOverlapping(weeks, '2030-01-01', '2030-02-01'), []);
  // частичное перекрытие первой недели
  assert.deepEqual(W.weeksOverlapping(weeks, '1990-05-10', '1990-05-17'), [0]);
  // некорректный диапазон
  assert.deepEqual(W.weeksOverlapping(weeks, '1990-05-20', '1990-05-10'), []);
});

test('horizonEndDate', () => {
  const weeks = W.buildWeeks('1990-05-17', 2);
  assert.equal(W.horizonEndDate(weeks), '1992-05-16');
  assert.equal(W.horizonEndDate([]), null);
});

test('ageAt', () => {
  assert.deepEqual(W.ageAt('2000-01-31', '2000-03-01'), { years: 0, months: 1, days: 1, beforeBirth: false });
  assert.deepEqual(W.ageAt('1990-05-17', '1990-05-17'), { years: 0, months: 0, days: 0, beforeBirth: false });
  assert.deepEqual(W.ageAt('1990-05-17', '2020-05-17'), { years: 30, months: 0, days: 0, beforeBirth: false });
  assert.deepEqual(W.ageAt('1990-05-17', '2020-05-16'), { years: 29, months: 11, days: 29, beforeBirth: false });
  assert.equal(W.ageAt('1990-05-17', '1990-05-16').beforeBirth, true);
  assert.equal(W.ageAt('2000-02-29', '2001-02-28').years, 1);
  assert.equal(W.ageAt('не дата', '2001-02-28'), null);
});

test('validateBirthDate / validateHorizon / validateEventDate', () => {
  const today = '2026-12-30';
  assert.equal(W.validateBirthDate('1990-05-17', today), null);
  assert.equal(typeof W.validateBirthDate('2027-01-01', today), 'string');
  assert.equal(typeof W.validateBirthDate('1899-12-31', today), 'string');
  assert.equal(typeof W.validateBirthDate('', today), 'string');

  assert.equal(W.validateHorizon(80), null);
  assert.equal(W.validateHorizon(120), null);
  assert.equal(typeof W.validateHorizon(0), 'string');
  assert.equal(typeof W.validateHorizon(121), 'string');
  assert.equal(typeof W.validateHorizon(80.5), 'string');
  assert.equal(typeof W.validateHorizon('abc'), 'string');
  assert.equal(typeof W.validateHorizon(NaN), 'string');

  assert.equal(W.validateEventDate('2020-02-29'), null);
  assert.equal(typeof W.validateEventDate('1899-01-01'), 'string');
  assert.equal(typeof W.validateEventDate('2201-01-01'), 'string');
});

test('clampHorizon', () => {
  assert.equal(W.clampHorizon(80), 80);
  assert.equal(W.clampHorizon(500), 120);
  assert.equal(W.clampHorizon(-5), 1);
  assert.equal(W.clampHorizon('abc'), 80);
  assert.equal(W.clampHorizon(undefined), 80);
});

test('plural / formatAge', () => {
  assert.equal(W.plural(1, 'год', 'года', 'лет'), 'год');
  assert.equal(W.plural(2, 'год', 'года', 'лет'), 'года');
  assert.equal(W.plural(5, 'год', 'года', 'лет'), 'лет');
  assert.equal(W.plural(11, 'год', 'года', 'лет'), 'лет');
  assert.equal(W.plural(21, 'год', 'года', 'лет'), 'год');

  assert.equal(W.formatAge({ years: 30, months: 4, days: 5, beforeBirth: false }), '30 лет 4 месяца 5 дней');
  assert.equal(W.formatAge({ years: 0, months: 0, days: 1, beforeBirth: false }), '1 день');
  assert.equal(W.formatAge({ years: 31, months: 0, days: 0, beforeBirth: false }), '31 год 0 месяцев');
  assert.equal(W.formatAge({ years: 0, months: 0, days: 0, beforeBirth: true }), 'ещё не родился');
});