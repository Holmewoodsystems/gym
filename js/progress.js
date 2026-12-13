// progress.js -- per-lift and per-category progress graphs (estimated 1RM and
// volume trends). Also folds in exercise-library management (setup-once) under
// a collapsible section, since "Progress" is the day-to-day screen.

import {
  getWorkouts,
  getLibrary,
  addExercise,
  deleteExercise,
  getUnit,
  setUnit,
  exportJSON,
  importJSON,
  repPRs,
} from './storage.js';
import { $, esc, formatDate, volume, trim, todayISO, toast } from './utils.js';
import { getProgressExtras } from './gamify.js';

// View state persists across re-renders within a session.
let mode = 'lift'; // 'lift' | 'category'
let metric = 'e1rm'; // 'e1rm' | 'vol'
let selLift = null;
let selCat = null;

// Epley estimated 1-rep max for a single set.
function e1rm(weight, reps) {
  const w = Number(weight) || 0;
  const r = Number(reps) || 0;
  if (w <= 0 || r <= 0) return 0;
  return w * (1 + r / 30);
}

export function renderProgress() {
  const root = $('#view-progress');
  const unit = getUnit();
  const workouts = getWorkouts().filter((w) => w.kind !== 'cardio');
  const libMap = muscleMap();

  const lifts = liftsWithData(workouts);
  const cats = categoriesWithData(workouts, libMap);

  // Resolve current selection / sensible defaults.
  if (mode === 'lift' && (!selLift || !lifts.includes(selLift))) selLift = lifts[0] || null;
  if (mode === 'category' && (!selCat || !cats.includes(selCat))) selCat = cats[0] || null;

  const series =
    mode === 'lift'
      ? liftSeries(workouts, selLift)
      : categorySeries(workouts, libMap, selCat);

  const metricLabel = metric === 'e1rm' ? `est. 1RM (${unit})` : `volume (${unit})`;

  root.innerHTML = `
    <header class="view-header"><h1>Progress</h1></header>

    <div class="seg seg-wide" role="group" aria-label="Mode">
      <button type="button" class="seg-btn ${mode === 'lift' ? 'is-active' : ''}" data-mode="lift">By lift</button>
      <button type="button" class="seg-btn ${mode === 'category' ? 'is-active' : ''}" data-mode="category">By category</button>
    </div>

    ${selectorHtml(mode, lifts, cats)}

    <div class="seg seg-wide" role="group" aria-label="Metric">
      <button type="button" class="seg-btn ${metric === 'e1rm' ? 'is-active' : ''}" data-metric="e1rm">Est. 1RM</button>
      <button type="button" class="seg-btn ${metric === 'vol' ? 'is-active' : ''}" data-metric="vol">Volume</button>
    </div>

    ${statsHtml(series, unit)}
    ${chart(series, metricLabel)}
    ${mode === 'lift' ? repPrTable(selLift, unit) : ''}

    ${gamifySections(unit)}

    <details class="ai-settings">
      <summary>Manage exercises</summary>

      <div class="unit-toggle" role="group" aria-label="Weight unit">
        <span class="field-label">Weight unit</span>
        <div class="seg">
          <button type="button" class="seg-btn ${unit === 'kg' ? 'is-active' : ''}" data-unit="kg">kg</button>
          <button type="button" class="seg-btn ${unit === 'lb' ? 'is-active' : ''}" data-unit="lb">lb</button>
        </div>
      </div>

      <div class="add-ex">
        <input id="lib-name" placeholder="Exercise name" maxlength="50" />
        <input id="lib-muscle" placeholder="Muscle (optional)" maxlength="30" />
        <button type="button" class="btn-small" data-act="add">Add</button>
      </div>

      <ul class="lib-list">
        ${
          getLibrary().length
            ? getLibrary()
                .map(
                  (e) => `
          <li class="lib-row" data-id="${e.id}">
            <div>
              <span class="lib-name">${esc(e.name)}</span>
              ${e.muscle ? `<span class="lib-muscle dim">${esc(e.muscle)}</span>` : ''}
            </div>
            <button type="button" class="x" data-act="del" aria-label="Delete">×</button>
          </li>`
                )
                .join('')
            : `<li class="empty">No exercises.</li>`
        }
      </ul>
    </details>

    <details class="ai-settings">
      <summary>Backup &amp; restore</summary>
      <p class="ai-note dim">
        Your data lives only on this device. Export a backup file regularly —
        importing replaces everything currently stored.
      </p>
      <div class="cta-row">
        <button type="button" class="btn-small" data-act="export">Export backup</button>
        <button type="button" class="btn-small" data-act="import">Import backup</button>
      </div>
      <input id="import-file" type="file" accept="application/json,.json" hidden />
    </details>
  `;

  wire(root);
}

/* ------------------------------ wiring ------------------------------ */

function wire(root) {
  for (const btn of root.querySelectorAll('[data-mode]')) {
    btn.addEventListener('click', () => { mode = btn.dataset.mode; renderProgress(); });
  }
  for (const btn of root.querySelectorAll('[data-metric]')) {
    btn.addEventListener('click', () => { metric = btn.dataset.metric; renderProgress(); });
  }
  const sel = root.querySelector('#prog-select');
  if (sel) {
    sel.addEventListener('change', () => {
      if (mode === 'lift') selLift = sel.value;
      else selCat = sel.value;
      renderProgress();
    });
  }

  // Library management (unit toggle uses live storage, so re-render to reflect).
  for (const btn of root.querySelectorAll('[data-unit]')) {
    btn.addEventListener('click', () => { setUnit(btn.dataset.unit); });
  }
  const nameInput = root.querySelector('#lib-name');
  if (nameInput) {
    const add = () => {
      if (!nameInput.value.trim()) { nameInput.focus(); return; }
      addExercise(nameInput.value, root.querySelector('#lib-muscle').value);
    };
    root.querySelector('[data-act="add"]').addEventListener('click', add);
    nameInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); add(); }
    });
  }
  const libList = root.querySelector('.lib-list');
  if (libList) {
    libList.addEventListener('click', (e) => {
      if (e.target.dataset.act !== 'del') return;
      const li = e.target.closest('[data-id]');
      if (li && confirm('Delete this exercise from the library?')) deleteExercise(li.dataset.id);
    });
  }

  // Backup & restore
  const exportBtn = root.querySelector('[data-act="export"]');
  if (exportBtn) {
    exportBtn.addEventListener('click', () => {
      const blob = new Blob([exportJSON()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `gym-backup-${todayISO()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast('Backup downloaded');
    });
  }
  const fileInput = root.querySelector('#import-file');
  const importBtn = root.querySelector('[data-act="import"]');
  if (importBtn && fileInput) {
    importBtn.addEventListener('click', () => fileInput.click());
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (!confirm('Replace ALL current data with this backup? This cannot be undone.')) {
          fileInput.value = '';
          return;
        }
        try {
          importJSON(String(reader.result));
          toast('Backup restored');
        } catch (err) {
          alert(err.message || 'Import failed');
        }
        fileInput.value = '';
      };
      reader.readAsText(file);
    });
  }
}

/* --------------------------- data shaping --------------------------- */

function muscleMap() {
  const m = {};
  for (const e of getLibrary()) m[e.name.toLowerCase()] = e.muscle || 'Uncategorised';
  return m;
}

function liftsWithData(workouts) {
  const names = new Set();
  for (const w of workouts) {
    for (const ex of w.exercises || []) {
      if (ex.sets && ex.sets.length) names.add(ex.name);
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

function categoriesWithData(workouts, libMap) {
  const cats = new Set();
  for (const w of workouts) {
    for (const ex of w.exercises || []) {
      if (ex.sets && ex.sets.length) cats.add(libMap[ex.name.toLowerCase()] || 'Uncategorised');
    }
  }
  return [...cats].sort((a, b) => a.localeCompare(b));
}

// One point per workout that contains the lift.
function liftSeries(workouts, name) {
  if (!name) return [];
  const lower = name.toLowerCase();
  const pts = [];
  for (const w of [...workouts].reverse()) {
    for (const ex of w.exercises || []) {
      if (ex.name.toLowerCase() !== lower || !ex.sets.length) continue;
      const best = Math.max(...ex.sets.map((s) => e1rm(s.weight, s.reps)));
      pts.push({ date: w.date, e1rm: best, vol: volume(ex.sets) });
    }
  }
  return pts.map((p) => ({ date: p.date, value: metric === 'e1rm' ? p.e1rm : p.vol }));
}

// One point per workout: best e1RM (or total volume) across the category.
function categorySeries(workouts, libMap, cat) {
  if (!cat) return [];
  const pts = [];
  for (const w of [...workouts].reverse()) {
    let bestE = 0;
    let totVol = 0;
    let found = false;
    for (const ex of w.exercises || []) {
      if ((libMap[ex.name.toLowerCase()] || 'Uncategorised') !== cat || !ex.sets.length) continue;
      found = true;
      bestE = Math.max(bestE, ...ex.sets.map((s) => e1rm(s.weight, s.reps)));
      totVol += volume(ex.sets);
    }
    if (found) pts.push({ date: w.date, value: metric === 'e1rm' ? bestE : totVol });
  }
  return pts;
}

/* ----------------------------- render bits ----------------------------- */

function selectorHtml(m, lifts, cats) {
  const opts = m === 'lift' ? lifts : cats;
  const sel = m === 'lift' ? selLift : selCat;
  if (!opts.length) return `<p class="empty">No logged ${m === 'lift' ? 'lifts' : 'categories'} yet.</p>`;
  return `
    <label class="field">
      <select id="prog-select" class="select">
        ${opts.map((o) => `<option value="${esc(o)}" ${o === sel ? 'selected' : ''}>${esc(o)}</option>`).join('')}
      </select>
    </label>
  `;
}

function gamifySections(unit) {
  const { achievements, trophies } = getProgressExtras();
  const unlocked = achievements.filter((a) => a.unlocked).length;

  const trophyHtml = trophies.length
    ? `<div class="trophy-grid">${trophies
        .map(
          (t) => `
          <div class="trophy">
            <span class="trophy-lift">${esc(t.name)}</span>
            <span class="trophy-e1rm num">${trim(t.e1rm)} ${unit}</span>
            <span class="trophy-sub dim">${trim(t.weight)}${unit}×${t.reps} · est. 1RM</span>
          </div>`
        )
        .join('')}</div>`
    : `<p class="empty">Log some lifts to fill your trophy case.</p>`;

  const achHtml = `<div class="ach-grid">${achievements
    .map((a) => {
      const bar =
        a.numeric && !a.unlocked
          ? `<div class="ach-bar"><span style="width:${Math.round(a.pct * 100)}%"></span></div>`
          : '';
      return `
        <div class="ach ${a.unlocked ? 'is-unlocked' : 'is-locked'}">
          <span class="ach-icon">${a.icon}</span>
          <span class="ach-name">${esc(a.name)}</span>
          <span class="ach-desc dim">${esc(a.desc)}</span>
          ${bar}
        </div>`;
    })
    .join('')}</div>`;

  return `
    <h2 class="section-title">Trophy case</h2>
    ${trophyHtml}
    <h2 class="section-title">Achievements <span class="dim" style="font-weight:400">${unlocked}/${achievements.length}</span></h2>
    ${achHtml}
  `;
}

function repPrTable(name, unit) {
  if (!name) return '';
  const prs = repPRs(name);
  const reps = Object.keys(prs).map(Number).sort((a, b) => a - b);
  if (!reps.length) return '';
  return `
    <h2 class="section-title">Rep PRs</h2>
    <table class="set-table pr-table">
      <thead><tr><th>Reps</th><th>Best weight</th></tr></thead>
      <tbody>
        ${reps.map((r) => `<tr><td class="num">${r}</td><td class="num">${trim(prs[r])} ${unit}</td></tr>`).join('')}
      </tbody>
    </table>
  `;
}

function statsHtml(series, unit) {
  if (!series.length) return '';
  const values = series.map((p) => p.value);
  const best = Math.max(...values);
  const latest = values[values.length - 1];
  return `
    <div class="stat-row">
      <div class="stat-card">
        <span class="stat-num num">${trim(latest)}</span>
        <span class="stat-label">latest (${unit})</span>
      </div>
      <div class="stat-card">
        <span class="stat-num num">${trim(best)}</span>
        <span class="stat-label">best (${unit})</span>
      </div>
      <div class="stat-card">
        <span class="stat-num num">${series.length}</span>
        <span class="stat-label">sessions</span>
      </div>
    </div>
  `;
}

/* ----------------- shared helpers (used by the Body correlation view) ----------------- */

// Exercises that have at least one logged set, sorted.
export function getLiftsWithData() {
  return liftsWithData(getWorkouts().filter((w) => w.kind !== 'cardio'));
}

// Best estimated-1RM per workout for a lift, oldest first: [{ date, value }].
export function liftE1rmTrend(name) {
  if (!name) return [];
  const lower = name.toLowerCase();
  const out = [];
  const ws = getWorkouts().filter((w) => w.kind !== 'cardio');
  for (const w of [...ws].reverse()) {
    for (const ex of w.exercises || []) {
      if (ex.name.toLowerCase() !== lower || !ex.sets.length) continue;
      out.push({ date: w.date, value: Math.max(...ex.sets.map((s) => e1rm(s.weight, s.reps))) });
    }
  }
  return out;
}

function chart(series, metricLabel) {
  if (series.length < 2) {
    return `<p class="empty">Log this at least twice to see a trend.</p>`;
  }
  const W = 320;
  const H = 170;
  const pad = { l: 6, r: 6, t: 10, b: 18 };

  const xs = series.map((p) => new Date(p.date + 'T00:00:00').getTime());
  const xMin = xs[0];
  const xMax = xs[xs.length - 1] || xMin + 1;
  const xSpan = xMax - xMin || 1;

  const vals = series.map((p) => p.value);
  let yMin = Math.min(...vals);
  let yMax = Math.max(...vals);
  const yPad = (yMax - yMin) * 0.1 || 1;
  yMin -= yPad;
  yMax += yPad;

  const px = (t) => pad.l + ((t - xMin) / xSpan) * (W - pad.l - pad.r);
  const py = (v) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);

  const path = series
    .map((p, i) => `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)} ${py(p.value).toFixed(1)}`)
    .join(' ');
  const dots = series
    .map((p, i) => `<circle cx="${px(xs[i]).toFixed(1)}" cy="${py(p.value).toFixed(1)}" r="2.5" class="bw-dot" />`)
    .join('');

  return `
    <div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="bw-chart" preserveAspectRatio="none" role="img" aria-label="Progress trend">
        <path d="${path}" class="bw-line" fill="none" />
        ${dots}
      </svg>
      <div class="chart-legend dim">
        <span>${formatDate(series[0].date)}</span>
        <span>${esc(metricLabel)}</span>
        <span>${formatDate(series[series.length - 1].date)}</span>
      </div>
    </div>
  `;
}
