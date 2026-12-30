'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const database = require('../db/database.js');

function tempDbPath(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-calendar-test-'));
  return path.join(dir, name || 'calendar.db');
}

function cleanup(dbPath) {
  database.close();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
}

test('init + схема + CRUD', (t) => {
  const dbPath = tempDbPath();
  database.init(dbPath);
  t.after(() => cleanup(dbPath));

  const tables = database
    .query("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .map((row) => row.name);
  assert.ok(tables.includes('settings'));
  assert.ok(tables.includes('events'));
  assert.ok(tables.includes('periods'));

  // settings: одна строка, повторная запись — upsert
  database.run('INSERT OR REPLACE INTO settings (id, birth_date, horizon_years) VALUES (1, ?, ?)', ['1990-05-17', 80]);
  assert.deepEqual(database.get('SELECT birth_date, horizon_years FROM settings WHERE id = 1'), {
    birth_date: '1990-05-17',
    horizon_years: 80
  });
  database.run('INSERT OR REPLACE INTO settings (id, birth_date, horizon_years) VALUES (1, ?, ?)', ['1991-01-01', 90]);
  assert.equal(database.get('SELECT COUNT(*) AS count FROM settings').count, 1);
  assert.equal(database.get('SELECT birth_date FROM settings WHERE id = 1').birth_date, '1991-01-01');

  // events
  const inserted = database.run(
    'INSERT INTO events (title, event_date, color, icon, z_index) VALUES (?, ?, ?, ?, ?)',
    ['Событие', '2020-01-01', '#3b82f6', '🎓', 1]
  );
  assert.equal(inserted.changes, 1);
  assert.equal(inserted.lastInsertRowid, 1);
  const event = database.get('SELECT * FROM events WHERE id = ?', [1]);
  assert.equal(event.title, 'Событие');
  assert.equal(event.icon, '🎓');

  database.run('UPDATE events SET title = ? WHERE id = ?', ['Новое имя', 1]);
  assert.equal(database.get('SELECT title FROM events WHERE id = 1').title, 'Новое имя');

  database.run('DELETE FROM events WHERE id = ?', [1]);
  assert.equal(database.get('SELECT COUNT(*) AS count FROM events').count, 0);
  assert.equal(database.get('SELECT * FROM events WHERE id = 999'), null);

  // periods
  database.run('INSERT INTO periods (title, start_date, end_date, color) VALUES (?, ?, ?, ?)', [
    'Учёба',
    '2010-09-01',
    '2015-06-30',
    '#10b981'
  ]);
  assert.equal(database.get('SELECT COUNT(*) AS count FROM periods').count, 1);
});

test('защита SQL: запрещённые конструкции и неверный тип запроса', () => {
  const dbPath = tempDbPath();
  database.init(dbPath);
  try {
    assert.throws(() => database.query('DROP TABLE events'), /Запрещённая/);
    assert.throws(() => database.run('DROP TABLE events'), /Запрещённая/);
    assert.throws(() => database.query('PRAGMA table_info(events)'), /Запрещённая/);
    assert.throws(() => database.run('ATTACH DATABASE ? AS x', ['evil.db']), /Запрещённая/);
    assert.throws(() => database.run('SELECT 1'), /Ожидалась операция изменения/);
    assert.throws(() => database.query('DELETE FROM events'), /Ожидался запрос на чтение/);
    assert.throws(() => database.get(''), /непустой строкой/);

    // «опасные» слова внутри строковых литералов не считаются конструкцией
    assert.equal(database.get("SELECT 'drop table events' AS text").text, 'drop table events');

    // название события с ключевыми словами сохраняется через параметр
    database.run('INSERT INTO events (title, event_date, color) VALUES (?, ?, ?)', [
      'CREATE TABLE party',
      '2020-01-01',
      '#ffffff'
    ]);
    assert.equal(database.get('SELECT COUNT(*) AS count FROM events').count, 1);
  } finally {
    cleanup(dbPath);
  }
});

test('applyImport: атомарная замена данных', () => {
  const dbPath = tempDbPath();
  database.init(dbPath);
  try {
    database.run('INSERT INTO events (title, event_date) VALUES (?, ?)', ['Старое', '2000-01-01']);
    database.run('INSERT INTO periods (title, start_date, end_date) VALUES (?, ?, ?)', [
      'Старый период',
      '2000-01-01',
      '2000-02-01'
    ]);
    database.run('INSERT OR REPLACE INTO settings (id, birth_date, horizon_years) VALUES (1, ?, ?)', ['1980-01-01', 70]);

    const applied = database.applyImport({
      settings: { birth_date: '1990-05-17', horizon_years: 500 },
      events: [
        { title: ' Событие 1 ', event_date: '2020-01-01', color: '#ABC', icon: '🎓', z_index: 3 },
        { title: 'Событие 2', event_date: '2021-01-01', color: 'не цвет' }
      ],
      periods: [{ title: 'Период', start_date: '2010-01-01', end_date: '2011-01-01', color: '#10B981' }]
    });

    assert.deepEqual(applied, { events: 2, periods: 1, settings: true });

    assert.deepEqual(database.query('SELECT id, title, color, icon, z_index FROM events ORDER BY id'), [
      { id: 1, title: 'Событие 1', color: '#aabbcc', icon: '🎓', z_index: 3 },
      { id: 2, title: 'Событие 2', color: '#3498db', icon: null, z_index: 0 }
    ]);
    assert.deepEqual(database.get('SELECT * FROM settings WHERE id = 1'), {
      id: 1,
      birth_date: '1990-05-17',
      horizon_years: 120
    });
    assert.equal(database.get('SELECT COUNT(*) AS count FROM periods').count, 1);
    assert.equal(database.get('SELECT color FROM periods WHERE id = 1').color, '#10b981');

    // ошибка валидации не меняет данные (транзакция не начинается)
    assert.throws(
      () =>
        database.applyImport({
          settings: { birth_date: '1990-05-17', horizon_years: 80 },
          events: [{ title: '', event_date: '2020-01-01' }]
        }),
      /не может быть пустым/
    );
    assert.throws(
      () =>
        database.applyImport({
          events: [{ title: 'X', event_date: '2020-01-01' }],
          periods: [{ title: 'P', start_date: '2020-01-02', end_date: '2020-01-01' }]
        }),
      /позже даты начала/
    );

    assert.equal(database.get('SELECT COUNT(*) AS count FROM events').count, 2);
    assert.equal(database.get('SELECT COUNT(*) AS count FROM periods').count, 1);
  } finally {
    cleanup(dbPath);
  }
});
