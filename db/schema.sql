-- Схема базы данных «Календарь жизни».
-- Выполняется при каждом старте приложения (идемпотентно).

CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY,
    birth_date TEXT NOT NULL,          -- YYYY-MM-DD
    horizon_years INTEGER DEFAULT 80
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    event_date TEXT NOT NULL,          -- YYYY-MM-DD
    color TEXT DEFAULT '#3498db',
    icon TEXT,
    z_index INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS periods (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT NOT NULL,
    color TEXT DEFAULT '#e74c3c'
);

CREATE INDEX IF NOT EXISTS idx_events_date ON events (event_date);
CREATE INDEX IF NOT EXISTS idx_periods_range ON periods (start_date, end_date);
