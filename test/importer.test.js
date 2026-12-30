'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const IMP = require('../renderer/importer.js');

test('normalizeColor', () => {
  assert.equal(IMP.normalizeColor('#ABC', '#000000'), '#aabbcc');
  assert.equal(IMP.normalizeColor(' #3b82f6 ', '#000000'), '#3b82f6');
  assert.equal(IMP.normalizeColor('blue', '#000000'), '#000000');
  assert.equal(IMP.normalizeColor(null, '#000000'), '#000000');
  assert.equal(IMP.normalizeColor('#12345', '#000000'), '#000000');
});

test('normalizeDateish', () => {
  assert.equal(IMP.normalizeDateish('2020-02-29'), '2020-02-29');
  assert.equal(IMP.normalizeDateish('2020-02-29T10:20:30Z'), '2020-02-29');
  assert.equal(IMP.normalizeDateish('29.02.2020'), '2020-02-29');
  assert.equal(IMP.normalizeDateish('29/02/2020'), '2020-02-29');
  assert.equal(IMP.normalizeDateish('2020/2/9'), '2020-02-09');
  assert.equal(IMP.normalizeDateish('2021-02-29'), null);
  assert.equal(IMP.normalizeDateish('не дата'), null);
  assert.equal(IMP.normalizeDateish(null), null);
});

test('экспорт → импорт round-trip', () => {
  const payload = IMP.buildExportPayload(
    { birth_date: '1990-05-17', horizon_years: 85 },
    [{ title: 'Событие', event_date: '2020-01-01', color: '#3b82f6', icon: '🎓', z_index: 2 }],
    [{ title: 'Период', start_date: '2015-09-01', end_date: '2020-06-30', color: '#10b981' }]
  );

  assert.equal(payload.format, 'life-calendar');
  assert.equal(payload.app, 'life-calendar-electron');
  assert.equal(payload.version, 1);
  assert.ok(payload.exportedAt);

  const normalized = IMP.normalizeImportData(JSON.parse(JSON.stringify(payload)));

  assert.deepEqual(normalized.settings, { birth_date: '1990-05-17', horizon_years: 85 });
  assert.deepEqual(normalized.events, [
    { title: 'Событие', event_date: '2020-01-01', color: '#3b82f6', icon: '🎓', z_index: 2 }
  ]);
  assert.deepEqual(normalized.periods, [
    { title: 'Период', start_date: '2015-09-01', end_date: '2020-06-30', color: '#10b981' }
  ]);
  assert.deepEqual(normalized.skipped, []);
});

test('импорт «чужого» формата: алиасы полей, даты DD.MM.YYYY, пропуск некорректных записей', () => {
  const raw = {
    birthDate: '17.05.1990',
    years: 200,
    events: [
      { name: 'Родился', date: '17.05.1990', color: '#f00', emoji: '👶' },
      { title: '', date: '2020-01-01' },
      { title: 'Без даты' },
      'строка вместо объекта'
    ],
    periods: [
      { name: 'Школа', startDate: '1997-09-01', endDate: '2007-06-01' },
      { name: 'Один день', start: '2020-01-01', end: '2020-01-01' },
      { name: 'Перепутаны даты', start: '2021-01-01', end: '2020-01-01' },
      { name: 'Без дат' }
    ]
  };

  const normalized = IMP.normalizeImportData(raw);

  assert.equal(normalized.settings.birth_date, '1990-05-17');
  assert.equal(normalized.settings.horizon_years, 120); // ограничено максимумом

  assert.equal(normalized.events.length, 1);
  assert.deepEqual(normalized.events[0], {
    title: 'Родился',
    event_date: '1990-05-17',
    color: '#ff0000',
    icon: '👶',
    z_index: 0
  });
  assert.equal(normalized.skipped.length, 4);

  assert.equal(normalized.periods.length, 3);
  assert.deepEqual(normalized.periods[0], {
    title: 'Школа',
    start_date: '1997-09-01',
    end_date: '2007-06-01',
    color: '#e74c3c'
  });
  // период из одного дня расширяется до суток (окончание строго позже начала)
  assert.equal(normalized.periods[1].end_date, '2020-01-02');
  // перепутанные даты меняются местами
  assert.deepEqual(normalized.periods[2], {
    title: 'Перепутаны даты',
    start_date: '2020-01-01',
    end_date: '2021-01-01',
    color: '#e74c3c'
  });
});

test('импорт: ошибки входных данных', () => {
  assert.throws(() => IMP.normalizeImportData(null), /JSON-объекта/);
  assert.throws(() => IMP.normalizeImportData([]), /JSON-объекта/);
  assert.throws(() => IMP.normalizeImportData('строка'), /JSON-объекта/);
  assert.throws(() => IMP.normalizeImportData({ events: [] }), /дата рождения/);
  assert.throws(() => IMP.normalizeImportData({ birthDate: '2020-13-40' }), /дата рождения/);
});
