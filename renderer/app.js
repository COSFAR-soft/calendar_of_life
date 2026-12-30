'use strict';

/**
 * Renderer «Календаря жизни».
 * Вся работа с БД — через window.api (preload.js):
 *   api.query / api.run / api.get  → IPC-каналы db:query / db:run / db:get.
 */
(function () {
  const API = window.api;
  const W = window.LifeWeeks;
  const IMP = window.LifeCalendarImporter;

  // ---------------------------------------------------------------------------
  // Константы
  // ---------------------------------------------------------------------------

  // Палитра в духе Tailwind CSS
  const PALETTE = [
    { name: 'slate', hex: '#64748b' },
    { name: 'red', hex: '#ef4444' },
    { name: 'orange', hex: '#f97316' },
    { name: 'amber', hex: '#f59e0b' },
    { name: 'lime', hex: '#84cc16' },
    { name: 'emerald', hex: '#10b981' },
    { name: 'teal', hex: '#14b8a6' },
    { name: 'sky', hex: '#0ea5e9' },
    { name: 'blue', hex: '#3b82f6' },
    { name: 'indigo', hex: '#6366f1' },
    { name: 'violet', hex: '#8b5cf6' },
    { name: 'rose', hex: '#f43f5e' }
  ];
  const QUICK_EMOJI = ['⭐', '🎂', '💍', '🎓', '✈️', '🏠', '💼', '❤️', '🎉', '🏆', '👶', '📚'];
  const CELL_SIZES = [10, 12, 14, 16, 18, 20, 24];
  const DEFAULT_CELL_SIZE = 16;
  const STORAGE_KEYS = {
    cellSize: 'lifeCalendar.cellSize',
    legendVisible: 'lifeCalendar.legendVisible'
  };
  const HEX6_RE = /^#[0-9a-f]{6}$/;
  const MAX_DOTS = 3;
  const DEFAULT_EVENT_COLOR = '#3498db';
  const DEFAULT_PERIOD_COLOR = '#e74c3c';
  const MAX_TITLE = 200;

  // ID элементов интерфейса (см. index.html)
  const ELEMENT_IDS = [
    'btnZoomOut', 'btnZoomIn', 'zoomLabel', 'btnLegend', 'btnExport', 'btnImport', 'btnSettings',
    'statsText', 'gridPlaceholder', 'gridScroll', 'grid',
    'weekPanel', 'wpTitle', 'wpSub', 'wpRange', 'wpAge', 'wpEvents', 'wpEventsEmpty',
    'wpPeriods', 'wpPeriodsEmpty', 'wpClose', 'btnAddEvent', 'btnAddPeriod',
    'legendPanel', 'legendPeriods', 'legendPeriodsEmpty', 'tooltip', 'toasts',
    'dialogFirstRun', 'firstRunForm', 'frBirthDate', 'frHorizon', 'frError',
    'dialogSettings', 'settingsForm', 'stBirthDate', 'stHorizon', 'stError', 'stDbPath', 'stVersion',
    'stCancel', 'btnOpenDataDir',
    'dialogEvent', 'eventForm', 'evHeading', 'evId', 'evTitleInput', 'evDate',
    'evSwatches', 'evColor', 'evColorHex', 'evIcon', 'evEmojiQuick', 'evHint', 'evError', 'evSubmit',
    'dialogPeriod', 'periodForm', 'peHeading', 'peId', 'peTitleInput', 'peStart', 'peEnd',
    'peSwatches', 'peColor', 'peColorHex', 'peHint', 'peError', 'peSubmit',
    'dialogConfirm', 'cfText', 'cfOk', 'cfCancel'
  ];

  // ---------------------------------------------------------------------------
  // Состояние
  // ---------------------------------------------------------------------------

  let els = {};

  const state = {
    settings: null,          // { birth_date, horizon_years }
    events: [],              // строки таблицы events
    periods: [],             // строки таблицы periods
    weeks: [],               // результат W.buildWeeks()
    weekEvents: new Map(),   // индекс недели → массив событий
    weekPeriod: new Map(),   // индекс недели → период-«победитель» (позже начавшийся)
    today: null,             // 'YYYY-MM-DD' (локальная дата)
    todayDay: 0,             // номер дня для state.today
    currentWeekIndex: -1,
    activeWeekIndex: null,   // открытая в панели неделя
    cellSize: DEFAULT_CELL_SIZE,
    editingEventId: null,
    editingPeriodId: null,
    pickers: null            // { event, period } — см. createColorPicker()
  };

  // ---------------------------------------------------------------------------
  // Утилиты
  // ---------------------------------------------------------------------------

  const $ = (id) => document.getElementById(id);

  function cacheElements() {
    els = {};
    ELEMENT_IDS.forEach((id) => {
      els[id] = $(id);
    });
  }

  /** 'YYYY-MM-DD' → '31.12.2026' */
  function fmtShort(iso) {
    if (!W.isValidISODate(iso)) return String(iso || '');
    return `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  }

  const longDateFormatter = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });

  /** 'YYYY-MM-DD' → '31 декабря 2026 г.' */
  function fmtLong(iso) {
    if (!W.isValidISODate(iso)) return String(iso || '');
    const [year, month, day] = iso.split('-').map(Number);
    return longDateFormatter.format(new Date(year, month - 1, day));
  }

  function ageText(birth, iso) {
    return W.formatAge(W.ageAt(birth, iso));
  }

  function daysText(count) {
    return `${count} ${W.plural(count, 'день', 'дня', 'дней')}`;
  }

  /** Чистит сообщение ошибки IPC от служебных префиксов Electron. */
  function describeError(error) {
    const raw = error && error.message ? error.message : String(error);
    return raw
      .replace(/^Error invoking remote method '[^']+':\s*/i, '')
      .replace(/^Error:\s*/i, '');
  }

  function normalizeHex(value) {
    if (typeof value !== 'string') return null;
    let text = value.trim().toLowerCase();
    if (!text) return null;
    if (!text.startsWith('#')) text = `#${text}`;
    if (/^#[0-9a-f]{3}$/.test(text)) {
      text = `#${text[1]}${text[1]}${text[2]}${text[2]}${text[3]}${text[3]}`;
    }
    return HEX6_RE.test(text) ? text : null;
  }

  function normalizeIcon(value) {
    const text = String(value || '').trim();
    return text ? text.slice(0, 16) : null;
  }

  function basename(filePath) {
    return String(filePath || '').split(/[\\/]/).pop();
  }

  function setError(errorEl, message) {
    errorEl.textContent = message;
  }

  function clearError(errorEl) {
    errorEl.textContent = '';
  }

  function failField(inputEl, errorEl, message) {
    inputEl.classList.add('invalid');
    setError(errorEl, message);
    inputEl.focus();
  }

  function toast(message, type) {
    const el = document.createElement('div');
    el.className = `toast${type === 'success' ? ' success' : type === 'error' ? ' error' : ''}`;
    el.textContent = message;
    els.toasts.appendChild(el);
    while (els.toasts.children.length > 4) els.toasts.firstElementChild.remove();
    const timeout = type === 'error' ? 6500 : 3200;
    setTimeout(() => {
      el.classList.add('leaving');
      setTimeout(() => el.remove(), 220);
    }, timeout);
  }

  // ---------------------------------------------------------------------------
  // Работа с БД (IPC)
  // ---------------------------------------------------------------------------

  async function loadSettings() {
    const row = await API.get('SELECT id, birth_date, horizon_years FROM settings WHERE id = 1');
    if (!row || !row.birth_date) return null;
    return {
      birth_date: row.birth_date,
      horizon_years: W.clampHorizon(row.horizon_years || W.DEFAULT_HORIZON_YEARS)
    };
  }

  async function saveSettings(birthDate, horizonYears) {
    await API.run(
      'INSERT OR REPLACE INTO settings (id, birth_date, horizon_years) VALUES (1, ?, ?)',
      [birthDate, horizonYears]
    );
    state.settings = { birth_date: birthDate, horizon_years: horizonYears };
  }

  async function reloadEvents() {
    state.events = await API.query(
      'SELECT id, title, event_date, color, icon, z_index FROM events ORDER BY event_date ASC, id ASC'
    );
  }

  async function reloadPeriods() {
    state.periods = await API.query(
      'SELECT id, title, start_date, end_date, color FROM periods ORDER BY start_date ASC, id ASC'
    );
  }

  async function loadData() {
    await Promise.all([reloadEvents(), reloadPeriods()]);
  }

  // ---------------------------------------------------------------------------
  // Расчёт сетки и индексация событий/периодов
  // ---------------------------------------------------------------------------

  function rebuildWeeks() {
    state.today = W.todayISO();
    state.todayDay = W.toDayNumber(state.today);
    state.weeks = W.buildWeeks(state.settings.birth_date, state.settings.horizon_years);
    state.currentWeekIndex = W.findWeekIndexForDate(state.weeks, state.today);
    indexEvents();
    indexPeriods();
  }

  function indexEvents() {
    state.weekEvents = new Map();
    if (!state.weeks.length) return;

    for (const event of state.events) {
      const index = W.findWeekIndexForDate(state.weeks, event.event_date);
      if (index < 0) continue;
      let bucket = state.weekEvents.get(index);
      if (!bucket) {
        bucket = [];
        state.weekEvents.set(index, bucket);
      }
      bucket.push(event);
    }

    // Порядок точек: по z_index, затем по дате.
    for (const bucket of state.weekEvents.values()) {
      bucket.sort(
        (a, b) =>
          (Number(a.z_index) || 0) - (Number(b.z_index) || 0) ||
          a.event_date.localeCompare(b.event_date) ||
          a.id - b.id
      );
    }
  }

  function indexPeriods() {
    state.weekPeriod = new Map();
    if (!state.weeks.length) return;

    for (const period of state.periods) {
      const indexes = W.weeksOverlapping(state.weeks, period.start_date, period.end_date);
      for (const index of indexes) {
        const existing = state.weekPeriod.get(index);
        // При наложении побеждает период с более поздней датой начала
        // (при равенстве — с большим id, т.е. созданный позже).
        const wins =
          !existing ||
          period.start_date > existing.start_date ||
          (period.start_date === existing.start_date && period.id > existing.id);
        if (wins) state.weekPeriod.set(index, period);
      }
    }
  }

  /** Перерисовка после изменения событий/периодов (сетка строится заново). */
  function refreshAfterDataChange() {
    indexEvents();
    indexPeriods();
    renderGrid();
    renderLegend();
    if (state.activeWeekIndex !== null) renderWeekPanel();
  }

  // ---------------------------------------------------------------------------
  // Рендеринг
  // ---------------------------------------------------------------------------

  function renderAll() {
    renderGrid();
    renderStats();
    renderLegend();
    updateButtons();
  }

  function updateButtons() {
    const hasGrid = Boolean(state.settings && state.weeks.length);
    els.btnExport.disabled = !hasGrid;
    els.btnSettings.disabled = !hasGrid;
  }

  function renderGrid() {
    const weeks = state.weeks;
    if (!weeks.length) {
      els.grid.replaceChildren();
      return;
    }

    const fragment = document.createDocumentFragment();
    const todayDay = state.todayDay;

    // Шапка: номера недель 1..52
    const corner = document.createElement('div');
    corner.className = 'grid-corner';
    fragment.appendChild(corner);
    for (let w = 0; w < W.WEEKS_PER_YEAR; w += 1) {
      const head = document.createElement('div');
      head.className = 'week-head';
      head.textContent = String(w + 1);
      fragment.appendChild(head);
    }

    const rows = Math.ceil(weeks.length / W.WEEKS_PER_YEAR);
    for (let row = 0; row < rows; row += 1) {
      const label = document.createElement('div');
      label.className = row % 10 === 0 ? 'year-label decade' : 'year-label';
      label.textContent = String(row);
      label.title = `${row} ${W.plural(row, 'год', 'года', 'лет')} жизни`;
      fragment.appendChild(label);

      for (let col = 0; col < W.WEEKS_PER_YEAR; col += 1) {
        const index = row * W.WEEKS_PER_YEAR + col;
        const cell = document.createElement('div');
        if (index >= weeks.length) {
          cell.className = 'week filler';
          fragment.appendChild(cell);
          continue;
        }
        fillCell(cell, index, todayDay);
        fragment.appendChild(cell);
      }
    }

    els.grid.replaceChildren(fragment);
    if (state.activeWeekIndex !== null) markSelectedCell();
  }

  function fillCell(cell, index, todayDay) {
    const week = state.weeks[index];
    const classes = ['week'];
    if (week.endDay < todayDay) {
      classes.push('past');
    } else if (week.startDay <= todayDay) {
      classes.push('past', 'current');
    }
    cell.className = classes.join(' ');
    cell.dataset.index = String(index);

    // Период — полупрозрачный слой поверх базового цвета недели
    const period = state.weekPeriod.get(index);
    if (period) {
      const fill = document.createElement('span');
      fill.className = 'period-fill';
      fill.style.background = period.color || DEFAULT_PERIOD_COLOR;
      cell.appendChild(fill);
    }

    // События — цветные точки в углу; одиночное событие с иконкой — эмодзи по центру
    const events = state.weekEvents.get(index);
    if (events && events.length) {
      if (events.length === 1 && events[0].icon) {
        const emoji = document.createElement('span');
        emoji.className = 'event-emoji';
        emoji.textContent = events[0].icon;
        cell.appendChild(emoji);
      } else {
        const dots = document.createElement('span');
        dots.className = 'event-dots';
        events.slice(0, MAX_DOTS).forEach((event) => {
          const dot = document.createElement('span');
          dot.className = 'event-dot';
          dot.style.background = event.color || DEFAULT_EVENT_COLOR;
          dots.appendChild(dot);
        });
        cell.appendChild(dots);
      }
    }
  }

  function renderStats() {
    if (!state.settings) {
      els.statsText.textContent = '';
      return;
    }
    const birth = state.settings.birth_date;
    const total = state.weeks.length;
    let lived = 0;
    if (total) {
      if (state.todayDay > state.weeks[total - 1].endDay) lived = total;
      else if (state.todayDay < state.weeks[0].startDay) lived = 0;
      else lived = Math.max(0, state.currentWeekIndex + 1);
    }
    const percent = total ? Math.round((lived / total) * 100) : 0;

    els.statsText.replaceChildren();
    const strong = document.createElement('strong');
    strong.textContent = ageText(birth, state.today);
    els.statsText.append(
      strong,
      document.createTextNode(
        ` · прожито ${lived} из ${total} недель (${percent}%) · дата рождения ${fmtShort(birth)}`
      )
    );
  }

  function renderLegend() {
    els.legendPeriods.replaceChildren();
    const periods = state.periods || [];
    els.legendPeriodsEmpty.hidden = periods.length > 0;

    periods.forEach((period) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'legend-period';
      btn.dataset.periodId = String(period.id);
      btn.title = 'Показать период на сетке';

      const swatch = document.createElement('span');
      swatch.className = 'legend-period-swatch';
      swatch.style.background = period.color || DEFAULT_PERIOD_COLOR;

      const main = document.createElement('span');
      main.className = 'legend-period-main';
      const title = document.createElement('span');
      title.className = 'legend-period-title';
      title.textContent = period.title;
      const dates = document.createElement('span');
      dates.className = 'legend-period-dates';
      dates.textContent = `${fmtShort(period.start_date)} — ${fmtShort(period.end_date)}`;
      main.append(title, document.createElement('br'), dates);

      btn.append(swatch, main);
      li.appendChild(btn);
      els.legendPeriods.appendChild(li);
    });
  }

  // ---------------------------------------------------------------------------
  // Масштаб сетки и легенда
  // ---------------------------------------------------------------------------

  function readStoredCellSize() {
    try {
      const value = Number(localStorage.getItem(STORAGE_KEYS.cellSize));
      if (CELL_SIZES.includes(value)) return value;
    } catch (error) {
      /* localStorage может быть недоступен */
    }
    return DEFAULT_CELL_SIZE;
  }

  function applyZoom(size) {
    const requested = Number(size);
    const resolved = CELL_SIZES.includes(requested) ? requested : DEFAULT_CELL_SIZE;

    state.cellSize = resolved;
    document.documentElement.style.setProperty('--cell', `${resolved}px`);
    document.documentElement.style.setProperty('--gap', resolved <= 12 ? '2px' : '3px');
    els.grid.classList.toggle('compact', resolved < 13);
    els.zoomLabel.textContent = `${resolved} px`;

    const position = CELL_SIZES.indexOf(resolved);
    els.btnZoomOut.disabled = position <= 0;
    els.btnZoomIn.disabled = position >= CELL_SIZES.length - 1;

    try {
      localStorage.setItem(STORAGE_KEYS.cellSize, String(resolved));
    } catch (error) {
      /* не критично */
    }
  }

  function changeZoom(direction) {
    const position = CELL_SIZES.indexOf(state.cellSize);
    const next = CELL_SIZES[Math.max(0, Math.min(CELL_SIZES.length - 1, position + direction))];
    if (next === state.cellSize) return;
    applyZoom(next);
  }

  function applyLegendVisibility(visible) {
    els.legendPanel.classList.toggle('collapsed', !visible);
    els.btnLegend.setAttribute('aria-pressed', visible ? 'true' : 'false');
    try {
      localStorage.setItem(STORAGE_KEYS.legendVisible, visible ? '1' : '0');
    } catch (error) {
      /* не критично */
    }
  }

  function readStoredLegendVisibility() {
    try {
      return localStorage.getItem(STORAGE_KEYS.legendVisible) !== '0';
    } catch (error) {
      return true;
    }
  }

  function toggleLegend() {
    applyLegendVisibility(els.legendPanel.classList.contains('collapsed'));
  }

  function markSelectedCell() {
    if (state.activeWeekIndex === null) return;
    const cell = els.grid.querySelector(`.week[data-index="${state.activeWeekIndex}"]`);
    if (cell) cell.classList.add('selected');
  }

  function clearSelectedCell() {
    const cell = els.grid.querySelector('.week.selected');
    if (cell) cell.classList.remove('selected');
  }

  // ---------------------------------------------------------------------------
  // Всплывающая подсказка (tooltip) при наведении на неделю
  // ---------------------------------------------------------------------------

  let tooltipIndex = null;
  let tooltipRaf = 0;
  let pointerX = 0;
  let pointerY = 0;

  function tooltipItem(color, title, sub) {
    const row = document.createElement('div');
    row.className = 'tt-item';
    const dot = document.createElement('span');
    dot.className = 'tt-dot';
    dot.style.background = color;
    const titleEl = document.createElement('span');
    titleEl.className = 'tt-item-title';
    titleEl.textContent = title;
    const subEl = document.createElement('span');
    subEl.className = 'tt-item-sub';
    subEl.textContent = sub;
    row.append(dot, titleEl, subEl);
    return row;
  }

  function showTooltip(index, x, y) {
    const week = state.weeks[index];
    if (!week || !state.settings) return;
    tooltipIndex = index;
    pointerX = x;
    pointerY = y;

    const birth = state.settings.birth_date;
    const fragment = document.createDocumentFragment();

    const title = document.createElement('div');
    title.className = 'tt-title';
    title.textContent = `Неделя ${index + 1} · ${week.yearIndex} г., ${week.weekIndex + 1}-я неделя`;
    fragment.appendChild(title);

    const range = document.createElement('div');
    range.className = 'tt-line';
    range.textContent = `${fmtShort(week.start)} — ${fmtShort(week.end)}`;
    fragment.appendChild(range);

    const age = document.createElement('div');
    age.className = 'tt-line';
    age.textContent = `Возраст: ${ageText(birth, week.start)}`;
    fragment.appendChild(age);

    const events = state.weekEvents.get(index) || [];
    const periods = state.periods.filter(
      (period) => period.start_date <= week.end && period.end_date >= week.start
    );

    if (periods.length || events.length) {
      const section = document.createElement('div');
      section.className = 'tt-section';

      periods.forEach((period) => {
        section.appendChild(
          tooltipItem(
            period.color || DEFAULT_PERIOD_COLOR,
            period.title,
            `${fmtShort(period.start_date)} — ${fmtShort(period.end_date)}`
          )
        );
      });
      events.forEach((event) => {
        section.appendChild(
          tooltipItem(
            event.color || DEFAULT_EVENT_COLOR,
            `${event.icon ? `${event.icon} ` : ''}${event.title}`,
            fmtShort(event.event_date)
          )
        );
      });
      fragment.appendChild(section);
    }

    els.tooltip.replaceChildren(fragment);
    els.tooltip.classList.add('visible');
    els.tooltip.setAttribute('aria-hidden', 'false');
    positionTooltip(x, y);
  }

  function positionTooltip(x, y) {
    const rect = els.tooltip.getBoundingClientRect();
    const margin = 14;
    let left = x + margin;
    let top = y + 16;
    if (left + rect.width > window.innerWidth - 8) left = x - rect.width - margin;
    if (top + rect.height > window.innerHeight - 8) top = y - rect.height - 12;
    els.tooltip.style.left = `${Math.max(8, left)}px`;
    els.tooltip.style.top = `${Math.max(8, top)}px`;
  }

  function hideTooltip() {
    if (tooltipIndex === null) return;
    tooltipIndex = null;
    els.tooltip.classList.remove('visible');
    els.tooltip.setAttribute('aria-hidden', 'true');
  }

  // ---------------------------------------------------------------------------
  // Панель недели (правая выдвижная колонка)
  // ---------------------------------------------------------------------------

  function openWeekPanel(index) {
    if (!state.weeks[index]) return;
    clearSelectedCell();
    state.activeWeekIndex = index;
    renderWeekPanel();
    els.weekPanel.classList.add('open');
    els.weekPanel.setAttribute('aria-hidden', 'false');
    markSelectedCell();
  }

  function closeWeekPanel() {
    if (state.activeWeekIndex === null) return;
    state.activeWeekIndex = null;
    els.weekPanel.classList.remove('open');
    els.weekPanel.setAttribute('aria-hidden', 'true');
    clearSelectedCell();
  }

  function buildItem({ color, title, sub, actions }) {
    const li = document.createElement('li');
    li.className = 'item';

    const bar = document.createElement('span');
    bar.className = 'item-color';
    bar.style.background = color;

    const main = document.createElement('div');
    main.className = 'item-main';
    const titleEl = document.createElement('div');
    titleEl.className = 'item-title';
    titleEl.textContent = title;
    const subEl = document.createElement('div');
    subEl.className = 'item-sub';
    subEl.textContent = sub;
    main.append(titleEl, subEl);

    li.append(bar, main);

    if (actions && actions.length) {
      const actionsEl = document.createElement('div');
      actionsEl.className = 'item-actions';
      actions.forEach(({ label, title: ariaTitle, action, id }) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn small ghost';
        btn.textContent = label;
        btn.title = ariaTitle || label;
        btn.dataset.action = action;
        btn.dataset.id = String(id);
        actionsEl.appendChild(btn);
      });
      li.appendChild(actionsEl);
    }

    return li;
  }

  function renderWeekPanel() {
    const index = state.activeWeekIndex;
    if (index === null || !state.settings) return;
    const week = state.weeks[index];
    if (!week) return;

    const birth = state.settings.birth_date;
    els.wpTitle.textContent = `Неделя ${index + 1}`;
    els.wpSub.textContent = `Год жизни ${week.yearIndex} · неделя ${week.weekIndex + 1} из 52`;
    els.wpRange.textContent = `${fmtLong(week.start)} — ${fmtLong(week.end)}`;
    els.wpAge.textContent = `Возраст на начало недели: ${ageText(birth, week.start)}`;

    // События недели
    const events = state.weekEvents.get(index) || [];
    els.wpEvents.replaceChildren();
    events.forEach((event) => {
      els.wpEvents.appendChild(
        buildItem({
          color: event.color || DEFAULT_EVENT_COLOR,
          title: `${event.icon ? `${event.icon} ` : ''}${event.title}`,
          sub: `${fmtShort(event.event_date)} · ${ageText(birth, event.event_date)}`,
          actions: [
            { label: '✎', title: 'Редактировать событие', action: 'edit-event', id: event.id },
            { label: '🗑', title: 'Удалить событие', action: 'delete-event', id: event.id }
          ]
        })
      );
    });
    els.wpEventsEmpty.hidden = events.length > 0;

    // Периоды, пересекающие неделю (включая перекрытые другими периодами)
    const periods = state.periods.filter(
      (period) => period.start_date <= week.end && period.end_date >= week.start
    );
    els.wpPeriods.replaceChildren();
    periods.forEach((period) => {
      const duration = W.diffDays(period.start_date, period.end_date) + 1;
      els.wpPeriods.appendChild(
        buildItem({
          color: period.color || DEFAULT_PERIOD_COLOR,
          title: period.title,
          sub: `${fmtShort(period.start_date)} — ${fmtShort(period.end_date)} · ${daysText(duration)}`,
          actions: [
            { label: '✎', title: 'Редактировать период', action: 'edit-period', id: period.id },
            { label: '🗑', title: 'Удалить период', action: 'delete-period', id: period.id }
          ]
        })
      );
    });
    els.wpPeriodsEmpty.hidden = periods.length > 0;
  }

  // ---------------------------------------------------------------------------
  // Палитра цветов и быстрый выбор эмодзи
  // ---------------------------------------------------------------------------

  function createColorPicker({ swatchesId, colorId, hexId, fallback }) {
    const swatchesEl = $(swatchesId);
    const colorEl = $(colorId);
    const hexEl = $(hexId);
    let current = normalizeHex(colorEl.value) || fallback;

    swatchesEl.replaceChildren();
    PALETTE.forEach((entry) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch';
      btn.style.background = entry.hex;
      btn.dataset.hex = entry.hex;
      btn.title = `${entry.name} · ${entry.hex}`;
      btn.setAttribute('aria-label', `Цвет ${entry.name} ${entry.hex}`);
      swatchesEl.appendChild(btn);
    });

    function highlight(hex) {
      swatchesEl.querySelectorAll('.swatch').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.hex === hex);
      });
    }

    function set(value) {
      const hex = normalizeHex(value) || fallback;
      current = hex;
      hexEl.value = hex;
      colorEl.value = hex;
      hexEl.classList.remove('invalid');
      highlight(hex);
    }

    swatchesEl.addEventListener('click', (event) => {
      const btn = event.target.closest('.swatch');
      if (btn) set(btn.dataset.hex);
    });

    // Выбор в системном color picker
    colorEl.addEventListener('input', () => set(colorEl.value));

    // Ручной ввод HEX: обновляем всё, как только значение становится корректным
    hexEl.addEventListener('input', () => {
      const hex = normalizeHex(hexEl.value);
      if (!hex) return;
      current = hex;
      colorEl.value = hex;
      hexEl.classList.remove('invalid');
      highlight(hex);
    });

    // При уходе из поля невалидный/неполный HEX заменяется последним корректным
    hexEl.addEventListener('blur', () => set(current));

    set(fallback);

    return {
      set,
      get() {
        return normalizeHex(hexEl.value) || current;
      },
      isValidHex() {
        return Boolean(normalizeHex(hexEl.value));
      }
    };
  }

  function initColorPickers() {
    state.pickers = {
      event: createColorPicker({
        swatchesId: 'evSwatches',
        colorId: 'evColor',
        hexId: 'evColorHex',
        fallback: DEFAULT_EVENT_COLOR
      }),
      period: createColorPicker({
        swatchesId: 'peSwatches',
        colorId: 'peColor',
        hexId: 'peColorHex',
        fallback: DEFAULT_PERIOD_COLOR
      })
    };
  }

  function buildEmojiQuick() {
    els.evEmojiQuick.replaceChildren();
    QUICK_EMOJI.forEach((emoji) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'emoji-btn';
      btn.textContent = emoji;
      btn.title = `Вставить ${emoji}`;
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        els.evIcon.value = emoji;
        els.evIcon.focus();
      });
      els.evEmojiQuick.appendChild(btn);
    });
  }

  // ---------------------------------------------------------------------------
  // Диалог подтверждения и удаление
  // ---------------------------------------------------------------------------

  function confirmDialog(message, okLabel) {
    return new Promise((resolve) => {
      els.cfText.textContent = message;
      els.cfOk.textContent = okLabel || 'Подтвердить';

      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        els.cfOk.onclick = null;
        els.cfCancel.onclick = null;
        els.dialogConfirm.oncancel = null;
        if (els.dialogConfirm.open) els.dialogConfirm.close();
        resolve(value);
      };

      els.cfOk.onclick = () => finish(true);
      els.cfCancel.onclick = () => finish(false);
      els.dialogConfirm.oncancel = (event) => {
        event.preventDefault();
        finish(false);
      };

      els.dialogConfirm.showModal();
      els.cfCancel.focus();
    });
  }

  async function deleteEvent(id) {
    const event = state.events.find((item) => item.id === id);
    if (!event) return;

    const ok = await confirmDialog(
      `Удалить событие «${event.title}» (${fmtShort(event.event_date)})?`,
      'Удалить'
    );
    if (!ok) return;

    try {
      await API.run('DELETE FROM events WHERE id = ?', [id]);
      await reloadEvents();
      refreshAfterDataChange();
      toast('Событие удалено', 'success');
    } catch (error) {
      toast(`Не удалось удалить событие: ${describeError(error)}`, 'error');
    }
  }

  async function deletePeriod(id) {
    const period = state.periods.find((item) => item.id === id);
    if (!period) return;

    const ok = await confirmDialog(
      `Удалить период «${period.title}» (${fmtShort(period.start_date)} — ${fmtShort(period.end_date)})?`,
      'Удалить'
    );
    if (!ok) return;

    try {
      await API.run('DELETE FROM periods WHERE id = ?', [id]);
      await reloadPeriods();
      refreshAfterDataChange();
      toast('Период удалён', 'success');
    } catch (error) {
      toast(`Не удалось удалить период: ${describeError(error)}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Диалог события
  // ---------------------------------------------------------------------------

  /** Дата по умолчанию для нового события: сегодня, если оно попадает в открытую неделю. */
  function defaultEventDate() {
    const today = W.todayISO();
    const week = state.activeWeekIndex !== null ? state.weeks[state.activeWeekIndex] : null;
    if (!week) return today;
    if (today < week.start) return week.start;
    if (today > week.end) return week.end;
    return today;
  }

  function formatDateHint(dateIso) {
    if (!state.settings || !W.isValidISODate(dateIso)) return '';
    const end = W.horizonEndDate(state.weeks);
    if (dateIso < state.settings.birth_date) return 'Дата раньше даты рождения — на сетке ничего не отобразится.';
    if (end && dateIso > end) return 'Дата вне горизонта планирования — на сетке ничего не отобразится.';
    return '';
  }

  function updateEventHint() {
    const text = formatDateHint(els.evDate.value);
    els.evHint.textContent = text;
    els.evHint.hidden = !text;
  }

  function updatePeriodHint() {
    const start = els.peStart.value;
    const end = els.peEnd.value;
    let text = '';
    if (state.settings && W.isValidISODate(start) && W.isValidISODate(end)) {
      const horizonEnd = W.horizonEndDate(state.weeks);
      if (end < state.settings.birth_date || (horizonEnd && start > horizonEnd)) {
        text = 'Период вне горизонта планирования — на сетке он не отобразится.';
      }
    }
    els.peHint.textContent = text;
    els.peHint.hidden = !text;
  }

  function openEventDialog(event) {
    state.editingEventId = event ? event.id : null;
    els.evHeading.textContent = event ? 'Редактирование события' : 'Новое событие';
    els.evId.value = event ? String(event.id) : '';
    els.evTitleInput.value = event ? event.title : '';
    els.evIcon.value = event && event.icon ? event.icon : '';
    els.evDate.value = event ? event.event_date : defaultEventDate();
    state.pickers.event.set(event && event.color ? event.color : DEFAULT_EVENT_COLOR);
    els.evTitleInput.classList.remove('invalid');
    els.evDate.classList.remove('invalid');
    clearError(els.evError);
    updateEventHint();
    els.dialogEvent.showModal();
    els.evTitleInput.focus();
    els.evTitleInput.select();
  }

  async function submitEventForm(submitEvent) {
    submitEvent.preventDefault();
    clearError(els.evError);

    const editingId = state.editingEventId;
    const title = els.evTitleInput.value.trim().slice(0, MAX_TITLE);
    const date = els.evDate.value;

    if (!title) {
      failField(els.evTitleInput, els.evError, 'Введите название события');
      return;
    }
    const dateError = W.validateEventDate(date);
    if (dateError) {
      failField(els.evDate, els.evError, dateError);
      return;
    }
    if (!state.pickers.event.isValidHex()) {
      els.evColorHex.classList.add('invalid');
      setError(els.evError, 'Некорректный HEX-цвет (пример: #3b82f6)');
      els.evColorHex.focus();
      return;
    }

    const payload = [title, date, state.pickers.event.get(), normalizeIcon(els.evIcon.value)];

    try {
      if (editingId) {
        await API.run(
          'UPDATE events SET title = ?, event_date = ?, color = ?, icon = ? WHERE id = ?',
          [...payload, editingId]
        );
      } else {
        await API.run(
          'INSERT INTO events (title, event_date, color, icon, z_index) VALUES (?, ?, ?, ?, 0)',
          payload
        );
      }
      els.dialogEvent.close();
      await reloadEvents();
      refreshAfterDataChange();
      toast(editingId ? 'Событие сохранено' : 'Событие добавлено', 'success');
    } catch (error) {
      setError(els.evError, `Не удалось сохранить: ${describeError(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Диалог периода
  // ---------------------------------------------------------------------------

  function openPeriodDialog(period) {
    state.editingPeriodId = period ? period.id : null;
    els.peHeading.textContent = period ? 'Редактирование периода' : 'Новый период';
    els.peId.value = period ? String(period.id) : '';
    els.peTitleInput.value = period ? period.title : '';

    const week = state.activeWeekIndex !== null ? state.weeks[state.activeWeekIndex] : null;
    if (period) {
      els.peStart.value = period.start_date;
      els.peEnd.value = period.end_date;
    } else if (week) {
      // По умолчанию период покрывает открытую неделю целиком
      els.peStart.value = week.start;
      els.peEnd.value = week.end;
    } else {
      const today = W.todayISO();
      els.peStart.value = today;
      els.peEnd.value = W.addDays(today, 1);
    }

    state.pickers.period.set(period && period.color ? period.color : DEFAULT_PERIOD_COLOR);
    els.peTitleInput.classList.remove('invalid');
    els.peStart.classList.remove('invalid');
    els.peEnd.classList.remove('invalid');
    clearError(els.peError);
    updatePeriodHint();
    els.dialogPeriod.showModal();
    els.peTitleInput.focus();
    els.peTitleInput.select();
  }

  async function submitPeriodForm(submitEvent) {
    submitEvent.preventDefault();
    clearError(els.peError);

    const editingId = state.editingPeriodId;
    const title = els.peTitleInput.value.trim().slice(0, MAX_TITLE);
    const start = els.peStart.value;
    const end = els.peEnd.value;

    if (!title) {
      failField(els.peTitleInput, els.peError, 'Введите название периода');
      return;
    }
    if (!W.isValidISODate(start)) {
      failField(els.peStart, els.peError, 'Укажите корректную дату начала');
      return;
    }
    if (!W.isValidISODate(end)) {
      failField(els.peEnd, els.peError, 'Укажите корректную дату окончания');
      return;
    }
    // Валидация диапазона: окончание строго позже начала
    if (end <= start) {
      failField(els.peEnd, els.peError, 'Дата окончания должна быть позже даты начала');
      return;
    }
    if (!state.pickers.period.isValidHex()) {
      els.peColorHex.classList.add('invalid');
      setError(els.peError, 'Некорректный HEX-цвет (пример: #e74c3c)');
      els.peColorHex.focus();
      return;
    }

    const payload = [title, start, end, state.pickers.period.get()];

    try {
      if (editingId) {
        await API.run(
          'UPDATE periods SET title = ?, start_date = ?, end_date = ?, color = ? WHERE id = ?',
          [...payload, editingId]
        );
      } else {
        await API.run('INSERT INTO periods (title, start_date, end_date, color) VALUES (?, ?, ?, ?)', payload);
      }
      els.dialogPeriod.close();
      await reloadPeriods();
      refreshAfterDataChange();
      toast(editingId ? 'Период сохранён' : 'Период добавлен', 'success');
    } catch (error) {
      setError(els.peError, `Не удалось сохранить: ${describeError(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Настройки
  // ---------------------------------------------------------------------------

  function validateSettingsInputs(birthDate, horizonRaw, errorEl, birthInput, horizonInput) {
    const birthError = W.validateBirthDate(birthDate, W.todayISO());
    if (birthError) {
      failField(birthInput, errorEl, birthError);
      return null;
    }
    const numeric = String(horizonRaw).trim() === '' ? NaN : Number(horizonRaw);
    const horizonError = W.validateHorizon(numeric);
    if (horizonError) {
      failField(horizonInput, errorEl, horizonError);
      return null;
    }
    return { birthDate, horizon: numeric };
  }

  async function openSettingsDialog() {
    if (!state.settings) return;
    els.stBirthDate.value = state.settings.birth_date;
    els.stHorizon.value = String(state.settings.horizon_years);
    els.stBirthDate.classList.remove('invalid');
    els.stHorizon.classList.remove('invalid');
    clearError(els.stError);
    els.dialogSettings.showModal();

    try {
      const info = await API.getAppInfo();
      els.stDbPath.textContent = info.dbPath || '—';
      els.stVersion.textContent = `LifeCalendar ${info.version} · Electron ${info.electron}`;
    } catch (error) {
      els.stDbPath.textContent = '—';
      els.stVersion.textContent = '—';
    }
  }

  async function submitSettingsForm(submitEvent) {
    submitEvent.preventDefault();
    clearError(els.stError);

    const validated = validateSettingsInputs(
      els.stBirthDate.value,
      els.stHorizon.value,
      els.stError,
      els.stBirthDate,
      els.stHorizon
    );
    if (!validated) return;

    try {
      await saveSettings(validated.birthDate, validated.horizon);
      els.dialogSettings.close();

      rebuildWeeks();
      if (state.activeWeekIndex !== null && state.activeWeekIndex >= state.weeks.length) closeWeekPanel();
      renderAll();
      if (state.activeWeekIndex !== null) renderWeekPanel();
      toast('Настройки сохранены', 'success');
    } catch (error) {
      setError(els.stError, `Не удалось сохранить: ${describeError(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Первый запуск
  // ---------------------------------------------------------------------------

  function openFirstRunDialog() {
    els.frBirthDate.value = '';
    els.frHorizon.value = String(W.DEFAULT_HORIZON_YEARS);
    els.frBirthDate.classList.remove('invalid');
    els.frHorizon.classList.remove('invalid');
    clearError(els.frError);
    els.dialogFirstRun.showModal();
    els.frBirthDate.focus();
  }

  async function submitFirstRun(submitEvent) {
    submitEvent.preventDefault();
    clearError(els.frError);

    const validated = validateSettingsInputs(
      els.frBirthDate.value,
      els.frHorizon.value,
      els.frError,
      els.frBirthDate,
      els.frHorizon
    );
    if (!validated) return;

    try {
      await saveSettings(validated.birthDate, validated.horizon);
      els.dialogFirstRun.close();
      els.gridPlaceholder.hidden = true;
      rebuildWeeks();
      renderAll();
      toast('Календарь построен', 'success');
    } catch (error) {
      setError(els.frError, `Не удалось сохранить: ${describeError(error)}`);
    }
  }

  // ---------------------------------------------------------------------------
  // Экспорт / импорт JSON
  // ---------------------------------------------------------------------------

  async function handleExport() {
    if (!state.settings) return;
    try {
      const payload = IMP.buildExportPayload(state.settings, state.events, state.periods);
      const result = await API.exportData(payload);
      if (!result || result.canceled) return;
      if (result.error) throw new Error(result.error);
      toast(`Данные экспортированы: ${result.path}`, 'success');
    } catch (error) {
      toast(`Ошибка экспорта: ${describeError(error)}`, 'error');
    }
  }

  async function handleImport() {
    try {
      const result = await API.importData();
      if (!result || result.canceled) return;
      if (result.error) throw new Error(result.error);

      let raw;
      try {
        raw = JSON.parse(result.content);
      } catch (parseError) {
        throw new Error('Файл не является корректным JSON');
      }

      const normalized = IMP.normalizeImportData(raw);

      const lines = [
        `Файл: ${basename(result.path)}`,
        '',
        `Дата рождения: ${fmtShort(normalized.settings.birth_date)}, горизонт: ${normalized.settings.horizon_years} лет`,
        `Событий: ${normalized.events.length}, периодов: ${normalized.periods.length}`
      ];
      if (normalized.skipped.length) {
        lines.push(`Пропущено записей: ${normalized.skipped.length} (${normalized.skipped.slice(0, 3).join('; ')}${normalized.skipped.length > 3 ? '…' : ''})`);
      }
      lines.push('', 'Текущие данные (события, периоды, настройки) будут заменены. Продолжить?');

      const ok = await confirmDialog(lines.join('\n'), 'Импортировать');
      if (!ok) return;

      const applied = await API.applyImport(normalized);

      els.dialogFirstRun.close();
      els.gridPlaceholder.hidden = true;
      state.settings = null;
      state.settings = await loadSettings();
      await loadData();
      if (!state.settings) {
        els.gridPlaceholder.hidden = false;
        updateButtons();
        openFirstRunDialog();
        return;
      }
      closeWeekPanel();
      rebuildWeeks();
      renderAll();
      toast(`Импорт завершён: события — ${applied.events}, периоды — ${applied.periods}`, 'success');
    } catch (error) {
      toast(`Ошибка импорта: ${describeError(error)}`, 'error');
    }
  }

  // ---------------------------------------------------------------------------
  // Обработчики событий
  // ---------------------------------------------------------------------------

  function handlePanelClick(event) {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const id = Number(btn.dataset.id);
    const action = btn.dataset.action;

    if (action === 'edit-event') {
      const item = state.events.find((entry) => entry.id === id);
      if (item) openEventDialog(item);
    } else if (action === 'delete-event') {
      deleteEvent(id);
    } else if (action === 'edit-period') {
      const item = state.periods.find((entry) => entry.id === id);
      if (item) openPeriodDialog(item);
    } else if (action === 'delete-period') {
      deletePeriod(id);
    }
  }

  function handleGridClick(event) {
    const cell = event.target.closest('.week[data-index]');
    if (!cell) return;
    const index = Number(cell.dataset.index);
    hideTooltip();
    // Повторный клик по открытой неделе закрывает панель
    if (state.activeWeekIndex === index) {
      closeWeekPanel();
      return;
    }
    openWeekPanel(index);
  }

  function handleGridPointerOver(event) {
    const cell = event.target.closest('.week[data-index]');
    if (!cell) return;
    showTooltip(Number(cell.dataset.index), event.clientX, event.clientY);
  }

  function handleGridPointerMove(event) {
    if (tooltipIndex === null) return;
    pointerX = event.clientX;
    pointerY = event.clientY;
    if (tooltipRaf) return;
    tooltipRaf = requestAnimationFrame(() => {
      tooltipRaf = 0;
      positionTooltip(pointerX, pointerY);
    });
  }

  function handleLegendClick(event) {
    const btn = event.target.closest('.legend-period');
    if (!btn) return;
    const period = state.periods.find((entry) => entry.id === Number(btn.dataset.periodId));
    if (!period) return;

    const indexes = W.weeksOverlapping(state.weeks, period.start_date, period.end_date);
    if (!indexes.length) {
      toast('Период вне горизонта планирования — на сетке он не отображается', 'error');
      return;
    }
    const first = indexes[0];
    openWeekPanel(first);
    const cell = els.grid.querySelector(`.week[data-index="${first}"]`);
    if (cell) cell.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' });
  }

  function handleKeyDown(event) {
    if (event.key !== 'Escape') return;
    // Открытые <dialog> закрываются браузером самостоятельно
    if (document.querySelector('dialog[open]')) return;
    if (state.activeWeekIndex !== null) {
      closeWeekPanel();
      event.preventDefault();
    }
  }

  function handleWindowFocus() {
    if (!state.settings || !state.weeks.length) return;
    const today = W.todayISO();
    if (today === state.today) return;
    // Приложение могло «пережить» полночь — пересчитываем текущую неделю
    rebuildWeeks();
    renderAll();
    if (state.activeWeekIndex !== null) renderWeekPanel();
  }

  function bindEvents() {
    els.btnZoomOut.addEventListener('click', () => changeZoom(-1));
    els.btnZoomIn.addEventListener('click', () => changeZoom(1));
    els.btnLegend.addEventListener('click', toggleLegend);
    els.btnExport.addEventListener('click', handleExport);
    els.btnImport.addEventListener('click', handleImport);
    els.btnSettings.addEventListener('click', openSettingsDialog);

    els.wpClose.addEventListener('click', closeWeekPanel);
    els.btnAddEvent.addEventListener('click', () => openEventDialog(null));
    els.btnAddPeriod.addEventListener('click', () => openPeriodDialog(null));
    els.weekPanel.addEventListener('click', handlePanelClick);

    els.grid.addEventListener('pointerover', handleGridPointerOver);
    els.grid.addEventListener('pointermove', handleGridPointerMove);
    els.grid.addEventListener('pointerleave', hideTooltip);
    els.grid.addEventListener('pointercancel', hideTooltip);
    els.grid.addEventListener('click', handleGridClick);

    els.legendPeriods.addEventListener('click', handleLegendClick);

    // Первый запуск: диалог нельзя закрыть Esc — без даты рождения сетки нет
    els.firstRunForm.addEventListener('submit', submitFirstRun);
    els.dialogFirstRun.addEventListener('cancel', (event) => event.preventDefault());

    els.settingsForm.addEventListener('submit', submitSettingsForm);
    els.stCancel.addEventListener('click', () => els.dialogSettings.close());
    els.btnOpenDataDir.addEventListener('click', async () => {
      try {
        const result = await API.openDataDir();
        if (result && result.error) toast(`Не удалось открыть папку: ${result.error}`, 'error');
      } catch (error) {
        toast(`Не удалось открыть папку: ${describeError(error)}`, 'error');
      }
    });

    els.eventForm.addEventListener('submit', submitEventForm);
    els.dialogEvent.addEventListener('close', () => {
      state.editingEventId = null;
    });
    els.evTitleInput.addEventListener('input', () => els.evTitleInput.classList.remove('invalid'));
    els.evDate.addEventListener('input', () => {
      els.evDate.classList.remove('invalid');
      updateEventHint();
    });

    els.periodForm.addEventListener('submit', submitPeriodForm);
    els.dialogPeriod.addEventListener('close', () => {
      state.editingPeriodId = null;
    });
    els.peTitleInput.addEventListener('input', () => els.peTitleInput.classList.remove('invalid'));
    els.peStart.addEventListener('input', () => {
      els.peStart.classList.remove('invalid');
      updatePeriodHint();
    });
    els.peEnd.addEventListener('input', () => {
      els.peEnd.classList.remove('invalid');
      updatePeriodHint();
    });

    // Кнопки «Отмена» в диалогах событий/периодов
    document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dialog = $(btn.dataset.closeDialog);
        if (dialog && dialog.open) dialog.close();
      });
    });

    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('focus', handleWindowFocus);

    API.onMenuAction((action) => {
      if (action === 'export') handleExport();
      else if (action === 'import') handleImport();
    });
  }

  // ---------------------------------------------------------------------------
  // Инициализация
  // ---------------------------------------------------------------------------

  async function init() {
    cacheElements();
    state.today = W.todayISO();
    state.todayDay = W.toDayNumber(state.today);

    initColorPickers();
    buildEmojiQuick();
    applyZoom(readStoredCellSize());
    applyLegendVisibility(readStoredLegendVisibility());
    bindEvents();

    try {
      state.settings = await loadSettings();
    } catch (error) {
      toast(`Не удалось прочитать настройки: ${describeError(error)}`, 'error');
      return;
    }

    // Первый запуск: нет даты рождения — показываем заглушку и модальное окно;
    // сетка не рендерится до сохранения настроек.
    if (!state.settings) {
      els.gridPlaceholder.hidden = false;
      updateButtons();
      openFirstRunDialog();
      return;
    }

    try {
      await loadData();
    } catch (error) {
      toast(`Не удалось загрузить данные: ${describeError(error)}`, 'error');
    }

    rebuildWeeks();
    renderAll();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
