// body.js -- bodyweight tracking: daily weigh-in, rolling-average trend line,
// and the mid-October deadline anchor (countdown + target weight).

import {
  getWeightLog,
  addWeight,
  deleteWeight,
  getGoal,
  setGoal,
  getBodyUnit,
  setBodyUnit,
  getUnit,
  getMeasurements,
  getMeasurementTypes,
  addMeasurement,
  deleteMeasurement,
  getWeeklyTarget,
  setWeeklyTarget,
} from './storage.js';
import { getLiftsWithData, liftE1rmTrend } from './progress.js';
import { addPhoto, getAllPhotos, deletePhoto, downscaleImage } from './photos-db.js';
import { $, esc, uid, todayISO, formatDate, trim, fromKg, toKg, fmtWeight, daysUntil, toast } from './utils.js';

const WINDOW = 7; // rolling-average window, days
let selCorrLift = null; // remembered lift for the correlation chart
let selMeasureType = 'Waist'; // remembered measurement type
let measureNew = false; // showing the "new type" input
let photoUrls = []; // object URLs to revoke on re-render

export function renderBody() {
  const root = $('#view-body');
  const unit = getBodyUnit();
  const log = getWeightLog(); // oldest first
  const goal = getGoal();
  const series = rollingSeries(log);

  root.innerHTML = `
    <header class="view-header"><h1>Body</h1></header>

    ${anchorCard(series, goal, unit)}

    <div class="add-weight">
      <input id="bw-date" type="date" value="${todayISO()}" />
      <input id="bw-value" class="num" inputmode="decimal" placeholder="weight (${unit})" />
      <button type="button" class="btn-small" id="bw-add">Add</button>
    </div>

    ${statsRow(series, unit)}

    ${chart(series, goal, unit)}

    ${correlation(series, unit)}

    ${measurements()}

    ${photosSection()}

    <h2 class="section-title">Entries</h2>
    <ul class="bw-list">
      ${
        log.length
          ? [...log].reverse().map((w) => entryRow(w, unit)).join('')
          : `<li class="empty">No weigh-ins yet.</li>`
      }
    </ul>

    <details class="ai-settings">
      <summary>Goal &amp; units</summary>
      <label class="field">
        <span class="field-label">Target weight (${unit})</span>
        <input id="goal-weight" class="num" inputmode="decimal"
          value="${goal.targetKg != null ? trim(fromKg(goal.targetKg, unit)) : ''}" placeholder="e.g. 23" />
      </label>
      <label class="field">
        <span class="field-label">Target date</span>
        <input id="goal-date" type="date" value="${esc(goal.targetDate || '')}" />
      </label>
      <label class="field">
        <span class="field-label">Weekly session target</span>
        <input id="goal-weekly" class="num" inputmode="numeric" value="${getWeeklyTarget()}" placeholder="4" />
      </label>
      <div class="field">
        <span class="field-label">Bodyweight unit</span>
        <div class="seg">
          ${['st', 'kg', 'lb']
            .map(
              (u) => `<button type="button" class="seg-btn ${u === unit ? 'is-active' : ''}" data-unit="${u}">${u}</button>`
            )
            .join('')}
        </div>
      </div>
    </details>
  `;

  wire(root, unit);
  refreshPhotoGallery();
}

/* ------------------------------ wiring ------------------------------ */

function wire(root, unit) {
  const add = () => {
    const date = root.querySelector('#bw-date').value || todayISO();
    const raw = root.querySelector('#bw-value').value.trim();
    if (raw === '') { root.querySelector('#bw-value').focus(); return; }
    const kg = toKg(raw, unit);
    if (kg == null || kg <= 0) { toast('Enter a valid weight'); return; }
    addWeight(date, kg);
    toast('Weigh-in saved');
  };
  root.querySelector('#bw-add').addEventListener('click', add);
  root.querySelector('#bw-value').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); add(); }
  });

  root.querySelector('.bw-list').addEventListener('click', (e) => {
    if (e.target.dataset.act !== 'del') return;
    const li = e.target.closest('[data-id]');
    if (li) deleteWeight(li.dataset.id);
  });

  root.querySelector('#goal-weight').addEventListener('change', (e) => {
    const v = e.target.value.trim();
    setGoal({ targetKg: v === '' ? null : toKg(v, unit) });
  });
  root.querySelector('#goal-date').addEventListener('change', (e) => {
    setGoal({ targetDate: e.target.value || null });
  });
  const wk = root.querySelector('#goal-weekly');
  if (wk) wk.addEventListener('change', (e) => setWeeklyTarget(e.target.value));
  for (const btn of root.querySelectorAll('[data-unit]')) {
    btn.addEventListener('click', () => setBodyUnit(btn.dataset.unit));
  }

  const corr = root.querySelector('#corr-select');
  if (corr) corr.addEventListener('change', () => { selCorrLift = corr.value; renderBody(); });

  // Measurements
  const mType = root.querySelector('#m-type');
  if (mType) {
    mType.addEventListener('change', () => {
      if (mType.value === '__new__') { measureNew = true; }
      else { measureNew = false; selMeasureType = mType.value; }
      renderBody();
    });
  }
  const mAdd = root.querySelector('#m-add');
  if (mAdd) {
    mAdd.addEventListener('click', () => {
      const date = root.querySelector('#m-date').value || todayISO();
      const raw = root.querySelector('#m-value').value.trim();
      if (raw === '') { root.querySelector('#m-value').focus(); return; }
      const val = Number(raw);
      if (!Number.isFinite(val) || val <= 0) { toast('Enter a valid number'); return; }
      let type = selMeasureType;
      if (measureNew) {
        const nt = (root.querySelector('#m-newtype')?.value || '').trim();
        if (!nt) { root.querySelector('#m-newtype')?.focus(); return; }
        type = nt;
      }
      addMeasurement(date, type, val);
      selMeasureType = type;
      measureNew = false;
      toast('Measurement saved');
    });
  }
  const mList = root.querySelector('#m-list');
  if (mList) {
    mList.addEventListener('click', (e) => {
      if (e.target.dataset.act !== 'm-del') return;
      const li = e.target.closest('[data-mid]');
      if (li) deleteMeasurement(li.dataset.mid);
    });
  }

  // Progress photos
  const phAdd = root.querySelector('#ph-add');
  const phFile = root.querySelector('#ph-file');
  if (phAdd && phFile) {
    phAdd.addEventListener('click', () => phFile.click());
    phFile.addEventListener('change', async () => {
      const f = phFile.files && phFile.files[0];
      if (!f) return;
      const date = root.querySelector('#ph-date').value || todayISO();
      try {
        const blob = await downscaleImage(f);
        await addPhoto({ id: uid(), date, blob });
        toast('Photo added');
        refreshPhotoGallery();
      } catch {
        toast('Could not add photo');
      }
      phFile.value = '';
    });
  }
  const gal = root.querySelector('#photo-gallery');
  if (gal) {
    gal.addEventListener('click', async (e) => {
      if (e.target.dataset.act !== 'ph-del') return;
      const cell = e.target.closest('[data-pid]');
      if (cell && confirm('Delete this photo?')) {
        await deletePhoto(cell.dataset.pid);
        refreshPhotoGallery();
      }
    });
  }
}

/* --------------------------- computation --------------------------- */

// For each weigh-in, the mean of all weigh-ins in the trailing WINDOW days.
function rollingSeries(log) {
  return log.map((w, i) => {
    const cutoff = addDays(w.date, -(WINDOW - 1));
    let sum = 0;
    let n = 0;
    for (let j = 0; j <= i; j++) {
      if (log[j].date >= cutoff) { sum += log[j].kg; n += 1; }
    }
    return { date: w.date, kg: w.kg, avg: sum / n };
  });
}

function addDays(iso, n) {
  const d = new Date(iso + 'T00:00:00');
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

// Average closest to `daysBack` days before the latest entry.
function avgNear(series, daysBack) {
  if (!series.length) return null;
  const target = addDays(series[series.length - 1].date, -daysBack);
  let best = null;
  for (const p of series) {
    if (best === null || Math.abs(diff(p.date, target)) < Math.abs(diff(best.date, target))) best = p;
  }
  return best ? best.avg : null;
}

function diff(a, b) {
  return (new Date(a + 'T00:00:00') - new Date(b + 'T00:00:00')) / 86400000;
}

/* ----------------------------- render bits ----------------------------- */

function anchorCard(series, goal, unit) {
  const days = daysUntil(goal.targetDate);
  const current = series.length ? series[series.length - 1].avg : null;
  const target = goal.targetKg;
  let toGo = '';
  if (current != null && target != null) {
    const d = fromKg(current - target, unit);
    toGo = `<span class="anchor-stat"><span class="num">${trim(Math.abs(d))} ${unit}</span><small>${d > 0 ? 'to lose' : 'to gain'}</small></span>`;
  }
  const dateLabel = goal.targetDate ? formatDate(goal.targetDate) : 'set a date';
  return `
    <div class="anchor-card">
      <div class="anchor-head">
        <span class="anchor-label">Deadline</span>
        <span class="dim">${esc(dateLabel)}</span>
      </div>
      <div class="anchor-row">
        <span class="anchor-stat">
          <span class="num">${days != null ? days : '—'}</span><small>days left</small>
        </span>
        <span class="anchor-stat">
          <span class="num">${target != null ? fmtWeight(target, unit) : '—'}</span><small>target</small>
        </span>
        <span class="anchor-stat">
          <span class="num">${current != null ? fmtWeight(current, unit) : '—'}</span><small>current (avg)</small>
        </span>
        ${toGo}
      </div>
    </div>
  `;
}

function statsRow(series, unit) {
  if (!series.length) return '';
  const latest = series[series.length - 1];
  const wk = avgNear(series, 7);
  const mo = avgNear(series, 30);
  const delta = (now, then) =>
    then == null ? '—' : `${now - then >= 0 ? '+' : ''}${trim(fromKg(now - then, unit))}`;
  return `
    <div class="stat-row">
      <div class="stat-card">
        <span class="stat-num num">${trim(fromKg(latest.avg, unit))}</span>
        <span class="stat-label">trend (${unit})</span>
      </div>
      <div class="stat-card">
        <span class="stat-num num">${delta(latest.avg, wk)}</span>
        <span class="stat-label">7-day change</span>
      </div>
      <div class="stat-card">
        <span class="stat-num num">${delta(latest.avg, mo)}</span>
        <span class="stat-label">30-day change</span>
      </div>
    </div>
  `;
}

// SVG: raw weigh-ins as dots, rolling average as a line, target as a dashed line.
function chart(series, goal, unit) {
  if (series.length < 2) {
    return `<p class="empty">Log at least two weigh-ins to see your trend.</p>`;
  }
  const W = 320;
  const H = 170;
  const pad = { l: 6, r: 6, t: 10, b: 18 };

  const xs = series.map((p) => new Date(p.date + 'T00:00:00').getTime());
  const xMin = xs[0];
  const xMax = xs[xs.length - 1] || xMin + 1;
  const xSpan = xMax - xMin || 1;

  const vals = series.flatMap((p) => [p.kg, p.avg]);
  if (goal.targetKg != null) vals.push(goal.targetKg);
  let yMin = Math.min(...vals);
  let yMax = Math.max(...vals);
  const yPad = (yMax - yMin) * 0.1 || 1;
  yMin -= yPad;
  yMax += yPad;

  const px = (t) => pad.l + ((t - xMin) / xSpan) * (W - pad.l - pad.r);
  const py = (kg) => pad.t + (1 - (kg - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);

  const avgPath = series
    .map((p, i) => `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)} ${py(p.avg).toFixed(1)}`)
    .join(' ');
  const dots = series
    .map((p, i) => `<circle cx="${px(xs[i]).toFixed(1)}" cy="${py(p.kg).toFixed(1)}" r="2" class="bw-dot" />`)
    .join('');
  const targetLine =
    goal.targetKg != null && goal.targetKg >= yMin && goal.targetKg <= yMax
      ? `<line x1="${pad.l}" y1="${py(goal.targetKg).toFixed(1)}" x2="${W - pad.r}" y2="${py(goal.targetKg).toFixed(1)}" class="bw-target" />`
      : '';

  return `
    <div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="bw-chart" preserveAspectRatio="none" role="img" aria-label="Bodyweight trend">
        ${targetLine}
        <path d="${avgPath}" class="bw-line" fill="none" />
        ${dots}
      </svg>
      <div class="chart-legend dim">
        <span>${formatDate(series[0].date)}</span>
        <span>● raw · — ${WINDOW}-day avg${goal.targetKg != null ? ' · - - target' : ''}</span>
        <span>${formatDate(series[series.length - 1].date)}</span>
      </div>
    </div>
  `;
}

/* --------------------- strength vs weight (correlation) --------------------- */

// Plots the bodyweight trend against a chosen lift's estimated 1RM on a shared
// timeline — a diverging pair means the cut is starting to cost strength.
function correlation(weightRolling, bodyUnit) {
  const lifts = getLiftsWithData();
  if (!lifts.length) return '';
  if (selCorrLift == null || !lifts.includes(selCorrLift)) selCorrLift = lifts[0];

  const liftUnit = getUnit();
  const wPts = weightRolling.map((p) => ({ date: p.date, value: fromKg(p.avg, bodyUnit) }));
  const lPts = liftE1rmTrend(selCorrLift);

  return `
    <h2 class="section-title">Strength vs weight</h2>
    <label class="field">
      <select id="corr-select" class="select">
        ${lifts.map((l) => `<option ${l === selCorrLift ? 'selected' : ''}>${esc(l)}</option>`).join('')}
      </select>
    </label>
    ${dualChart(wPts, lPts, bodyUnit, liftUnit, selCorrLift)}
  `;
}

function dualChart(wPts, lPts, wUnit, lUnit, liftName) {
  if (wPts.length < 2 || lPts.length < 2) {
    return `<p class="empty">Log at least two weigh-ins and two ${esc(liftName)} sessions to compare.</p>`;
  }
  const W = 320;
  const H = 180;
  const pad = { l: 6, r: 6, t: 10, b: 22 };
  const ms = (d) => new Date(d + 'T00:00:00').getTime();

  const allT = [...wPts, ...lPts].map((p) => ms(p.date));
  const xMin = Math.min(...allT);
  const xMax = Math.max(...allT);
  const xSpan = xMax - xMin || 1;
  const px = (t) => pad.l + ((t - xMin) / xSpan) * (W - pad.l - pad.r);

  const scale = (pts) => {
    let mn = Math.min(...pts.map((p) => p.value));
    let mx = Math.max(...pts.map((p) => p.value));
    const pd = (mx - mn) * 0.12 || 1;
    mn -= pd;
    mx += pd;
    return (v) => pad.t + (1 - (v - mn) / (mx - mn)) * (H - pad.t - pad.b);
  };
  const pyW = scale(wPts);
  const pyL = scale(lPts);

  const line = (pts, py) =>
    pts.map((p, i) => `${i ? 'L' : 'M'}${px(ms(p.date)).toFixed(1)} ${py(p.value).toFixed(1)}`).join(' ');
  const dots = (pts, py, cls) =>
    pts.map((p) => `<circle cx="${px(ms(p.date)).toFixed(1)}" cy="${py(p.value).toFixed(1)}" r="2" class="${cls}" />`).join('');

  return `
    <div class="chart-wrap">
      <svg viewBox="0 0 ${W} ${H}" class="bw-chart" preserveAspectRatio="none" role="img" aria-label="Strength vs weight">
        <path d="${line(wPts, pyW)}" class="corr-weight" fill="none" />
        <path d="${line(lPts, pyL)}" class="corr-lift" fill="none" />
        ${dots(wPts, pyW, 'corr-weight-dot')}
        ${dots(lPts, pyL, 'corr-lift-dot')}
      </svg>
      <div class="chart-legend dim">
        <span><b class="corr-key-w">●</b> weight (${wUnit})</span>
        <span><b class="corr-key-l">●</b> ${esc(liftName)} 1RM (${lUnit})</span>
      </div>
    </div>
  `;
}

/* ----------------------------- measurements ----------------------------- */

function measurements() {
  const types = getMeasurementTypes();
  if (!types.includes(selMeasureType)) selMeasureType = types[0];
  const all = getMeasurements();
  const pts = all.filter((m) => m.type === selMeasureType).map((m) => ({ date: m.date, value: m.value, id: m.id }));
  const latest = pts.length ? pts[pts.length - 1].value : null;
  const change = pts.length > 1 ? pts[pts.length - 1].value - pts[0].value : null;

  return `
    <h2 class="section-title">Measurements</h2>
    <div class="add-weight">
      <select id="m-type" class="select">
        ${types.map((t) => `<option ${t === selMeasureType ? 'selected' : ''}>${esc(t)}</option>`).join('')}
        <option value="__new__" ${measureNew ? 'selected' : ''}>+ New type…</option>
      </select>
      <input id="m-date" type="date" value="${todayISO()}" />
      <input id="m-value" class="num" inputmode="decimal" placeholder="cm" />
      <button type="button" class="btn-small" id="m-add">Add</button>
    </div>
    ${measureNew ? `<input id="m-newtype" class="select" placeholder="New measurement name (e.g. Chest)" maxlength="24" style="margin-bottom:12px" />` : ''}

    ${
      pts.length
        ? `<p class="log-meta dim">${esc(selMeasureType)}: ${trim(latest)} cm${change != null ? ` · ${change >= 0 ? '+' : ''}${trim(change)} cm since ${formatDate(pts[0].date)}` : ''}</p>
           ${measureChart(pts)}
           <ul class="bw-list" id="m-list">
             ${[...pts].reverse().map((p) => `
               <li class="bw-row" data-mid="${p.id}">
                 <span>${formatDate(p.date)}</span>
                 <span class="num">${trim(p.value)} cm</span>
                 <button type="button" class="x" data-act="m-del" aria-label="Delete">×</button>
               </li>`).join('')}
           </ul>`
        : `<p class="empty">No ${esc(selMeasureType)} entries yet.</p>`
    }
  `;
}

function measureChart(pts) {
  if (pts.length < 2) return '';
  const W = 320;
  const H = 120;
  const pad = { l: 6, r: 6, t: 8, b: 8 };
  const xs = pts.map((p) => new Date(p.date + 'T00:00:00').getTime());
  const xMin = xs[0];
  const xSpan = xs[xs.length - 1] - xMin || 1;
  const vals = pts.map((p) => p.value);
  let yMin = Math.min(...vals);
  let yMax = Math.max(...vals);
  const yPad = (yMax - yMin) * 0.12 || 1;
  yMin -= yPad;
  yMax += yPad;
  const px = (t) => pad.l + ((t - xMin) / xSpan) * (W - pad.l - pad.r);
  const py = (v) => pad.t + (1 - (v - yMin) / (yMax - yMin)) * (H - pad.t - pad.b);
  const path = pts.map((p, i) => `${i ? 'L' : 'M'}${px(xs[i]).toFixed(1)} ${py(p.value).toFixed(1)}`).join(' ');
  const dots = pts.map((p, i) => `<circle cx="${px(xs[i]).toFixed(1)}" cy="${py(p.value).toFixed(1)}" r="2.5" class="bw-dot" />`).join('');
  return `<div class="chart-wrap"><svg viewBox="0 0 ${W} ${H}" class="bw-chart" preserveAspectRatio="none" role="img" aria-label="Measurement trend"><path d="${path}" class="bw-line" fill="none" />${dots}</svg></div>`;
}

/* ----------------------------- progress photos ----------------------------- */

function photosSection() {
  return `
    <h2 class="section-title">Progress photos</h2>
    <div class="add-weight">
      <input id="ph-date" type="date" value="${todayISO()}" />
      <input id="ph-file" type="file" accept="image/*" capture="environment" hidden />
      <button type="button" class="btn-small" id="ph-add" style="flex:1">Add photo</button>
    </div>
    <p class="ai-note dim" style="margin-top:-4px">Stored on this device only — not included in the JSON backup.</p>
    <div id="photo-gallery" class="photo-grid"><span class="dim">Loading…</span></div>
  `;
}

async function refreshPhotoGallery() {
  const el = $('#photo-gallery');
  if (!el) return;
  photoUrls.forEach((u) => URL.revokeObjectURL(u));
  photoUrls = [];
  let photos = [];
  try {
    photos = await getAllPhotos();
  } catch {
    if ($('#photo-gallery')) $('#photo-gallery').innerHTML = '<span class="dim">Photos unavailable on this browser.</span>';
    return;
  }
  const live = $('#photo-gallery');
  if (!live) return; // view changed during the await
  if (!photos.length) {
    live.innerHTML = '<span class="empty">No photos yet.</span>';
    return;
  }
  photos.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  live.innerHTML = photos
    .map((p) => {
      const url = URL.createObjectURL(p.blob);
      photoUrls.push(url);
      return `
        <figure class="photo-cell" data-pid="${esc(p.id)}">
          <img src="${url}" alt="${esc(p.date)}" loading="lazy" />
          <figcaption>${formatDate(p.date)}<button type="button" class="x" data-act="ph-del" aria-label="Delete photo">×</button></figcaption>
        </figure>`;
    })
    .join('');
}

function entryRow(w, unit) {
  return `
    <li class="bw-row" data-id="${w.id}">
      <span>${formatDate(w.date)}</span>
      <span class="num">${trim(fromKg(w.kg, unit))} ${unit}</span>
      <button type="button" class="x" data-act="del" aria-label="Delete">×</button>
    </li>
  `;
}
