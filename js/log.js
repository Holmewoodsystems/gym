// log.js -- the active-workout editor: edit name, add exercises, log sets.

import {
  getWorkout,
  getLibrary,
  addExercise,
  addWorkoutExercise,
  removeWorkoutExercise,
  addSet,
  removeSet,
  updateWorkout,
  deleteWorkout,
  personalBest,
  lastExercise,
  repPRs,
  getUnit,
  addInterval,
  removeInterval,
  intervalTotalSec,
  toggleSupersetWithPrev,
  saveUserTemplate,
} from './storage.js';
import { $, esc, volume, trim, toast, todayISO, formatDate } from './utils.js';
import { startRest } from './rest-timer.js';
import { burst } from './confetti.js';

let nav;
let currentId = null;

export function initLog({ navigate }) {
  nav = navigate;
}

// Called by the router with the workout to edit.
export function openWorkout(id) {
  currentId = id;
}

export function renderLog() {
  const root = $('#view-log');
  const w = currentId && getWorkout(currentId);
  if (!w) {
    root.innerHTML = `<p class="empty">No workout selected.</p>`;
    return;
  }

  if (w.kind === 'cardio') {
    renderCardio(root, w);
    return;
  }

  const unit = getUnit();
  const totalSets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
  const totalVol = w.exercises.reduce((v, e) => v + volume(e.sets), 0);

  root.innerHTML = `
    <header class="view-header view-header-row">
      <button type="button" class="link-btn" data-act="back">‹ Back</button>
      <button type="button" class="link-btn danger" data-act="delete-workout">Delete</button>
    </header>

    <input id="w-name" class="title-input" value="${esc(w.name)}" maxlength="50" />
    <div class="log-meta-row">
      <input id="w-date" type="date" class="date-input" value="${esc(w.date)}" />
      <span class="log-meta dim">${totalSets} set${totalSets === 1 ? '' : 's'} · ${trim(totalVol)} ${unit} volume</span>
    </div>

    <div id="ex-list">
      ${exListHtml(w, unit)}
    </div>

    <div class="add-ex">
      <input id="ex-input" list="ex-options" placeholder="Add exercise…" maxlength="50" />
      <datalist id="ex-options">
        ${getLibrary().map((e) => `<option value="${esc(e.name)}"></option>`).join('')}
      </datalist>
      <button type="button" class="btn-small" data-act="add-ex">Add</button>
    </div>

    <label class="field">
      <span class="field-label">Session RPE (1–10)</span>
      <input id="w-rpe" class="num" inputmode="numeric" value="${w.sessionRpe ?? ''}" placeholder="how hard overall?" />
    </label>

    <label class="field">
      <span class="field-label">Notes</span>
      <textarea id="w-notes" rows="2" placeholder="How did it go?">${esc(w.notes || '')}</textarea>
    </label>

    <button type="button" class="btn-primary" data-act="finish">Done</button>
    <button type="button" class="btn-secondary" data-act="save-template" style="margin-top:8px">Save as template</button>
  `;

  wire(root, w, unit);
}

// Build the exercise list, wrapping consecutive same-group exercises as supersets.
function exListHtml(w, unit) {
  const exs = w.exercises;
  if (!exs.length) return `<p class="empty">No exercises yet. Add one below.</p>`;
  let html = '';
  let i = 0;
  const linkedAt = (k) => k > 0 && !!exs[k].group && exs[k].group === exs[k - 1].group;
  while (i < exs.length) {
    const g = exs[i].group;
    if (g) {
      let j = i;
      const members = [];
      while (j < exs.length && exs[j].group === g) { members.push(j); j += 1; }
      html += `<div class="superset"><div class="superset-badge">⛓ Superset</div>${members
        .map((idx) => exerciseCard(exs[idx], unit, idx > 0, linkedAt(idx)))
        .join('')}</div>`;
      i = j;
    } else {
      html += exerciseCard(exs[i], unit, i > 0, false);
      i += 1;
    }
  }
  return html;
}

function exerciseCard(ex, unit, canLink, linkedToPrev) {
  const pb = personalBest(ex.name);
  const last = lastExercise(ex.name, currentId);
  const lastTop = last ? last.sets.reduce((a, b) => (Number(b.weight) > Number(a.weight) ? b : a)) : null;
  const wPlaceholder = lastTop ? trim(lastTop.weight) : unit;
  const rPlaceholder = lastTop ? String(lastTop.reps) : 'reps';
  const rows = ex.sets
    .map(
      (s, i) => `
      <tr data-set="${s.id}" data-ex="${ex.id}">
        <td class="set-n">${i + 1}</td>
        <td class="num">${trim(s.weight)} ${unit}</td>
        <td class="num">${s.reps}</td>
        <td class="num dim">${s.rpe != null ? s.rpe : '–'}</td>
        <td><button type="button" class="x" data-act="del-set" aria-label="Remove set">×</button></td>
      </tr>`
    )
    .join('');

  return `
    <div class="ex-card" data-ex="${ex.id}">
      <div class="ex-head">
        <h3>${esc(ex.name)}</h3>
        <div class="ex-head-actions">
          ${canLink ? `<button type="button" class="link-chain ${linkedToPrev ? 'is-linked' : ''}" data-act="link" aria-label="${linkedToPrev ? 'Unlink superset' : 'Superset with previous'}" title="${linkedToPrev ? 'Unlink' : 'Superset with previous'}">⛓</button>` : ''}
          <button type="button" class="x" data-act="del-ex" aria-label="Remove exercise">×</button>
        </div>
      </div>
      ${ex.target ? `<p class="target">Target: ${esc(ex.target)}</p>` : ''}
      ${ex.note ? `<p class="ex-note dim">${esc(ex.note)}</p>` : ''}
      ${lastTop ? `<p class="ghost dim">Last (${formatDate(last.date)}): ${trim(lastTop.weight)} ${unit}×${lastTop.reps}${lastTop.rpe != null ? ` @${lastTop.rpe}` : ''} · ${last.sets.length} set${last.sets.length === 1 ? '' : 's'}</p>` : ''}
      ${pb ? `<p class="pb dim">Best: ${trim(pb)} ${unit}</p>` : ''}
      ${ex.sets.length ? `<table class="set-table"><thead><tr><th></th><th>Weight</th><th>Reps</th><th>RPE</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : ''}
      <div class="add-set">
        <input class="set-weight num" inputmode="decimal" placeholder="${esc(wPlaceholder)}" />
        <input class="set-reps num" inputmode="numeric" placeholder="${esc(rPlaceholder)}" />
        <input class="set-rpe num" inputmode="numeric" placeholder="RPE" />
        <button type="button" class="btn-small" data-act="add-set">+ Set</button>
      </div>
    </div>
  `;
}

function wire(root, w, unit) {
  const id = w.id;

  root.querySelector('[data-act="back"]').addEventListener('click', () => nav('home'));

  root.querySelector('[data-act="finish"]').addEventListener('click', () => {
    saveMeta(id);
    nav('home');
    toast('Workout saved');
  });

  root.querySelector('[data-act="delete-workout"]').addEventListener('click', () => {
    if (confirm('Delete this entire workout?')) {
      deleteWorkout(id);
      nav('home');
    }
  });

  root.querySelector('[data-act="save-template"]').addEventListener('click', () => {
    const names = w.exercises.map((e) => e.name).filter(Boolean);
    if (!names.length) { toast('Add exercises first'); return; }
    const name = prompt('Template name:', $('#w-name').value || 'My template');
    if (name === null) return;
    saveUserTemplate(name, names);
    toast('Template saved');
  });

  root.querySelector('#w-name').addEventListener('change', () => saveMeta(id));
  root.querySelector('#w-notes').addEventListener('change', () => saveMeta(id));
  root.querySelector('#w-rpe').addEventListener('change', () => saveMeta(id));
  root.querySelector('#w-date').addEventListener('change', (e) => {
    updateWorkout(id, { date: e.target.value || todayISO() });
  });

  // Add exercise (Enter or button).
  const exInput = root.querySelector('#ex-input');
  const addEx = () => {
    const name = exInput.value.trim();
    if (!name) return;
    addExercise(name); // remember in library
    addWorkoutExercise(id, name);
    // renderLog re-runs via gym:changed; focus handled there isn't needed.
  };
  root.querySelector('[data-act="add-ex"]').addEventListener('click', addEx);
  exInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addEx(); }
  });

  // Per-exercise actions (delegated).
  root.querySelector('#ex-list').addEventListener('click', (e) => {
    const card = e.target.closest('.ex-card');
    if (!card) return;
    const exId = card.dataset.ex;
    const act = e.target.dataset.act;

    if (act === 'del-ex') {
      removeWorkoutExercise(id, exId);
    } else if (act === 'link') {
      toggleSupersetWithPrev(id, exId);
    } else if (act === 'del-set') {
      const setId = e.target.closest('[data-set]').dataset.set;
      removeSet(id, exId, setId);
    } else if (act === 'add-set') {
      const wInput = card.querySelector('.set-weight');
      const rInput = card.querySelector('.set-reps');
      const rpeInput = card.querySelector('.set-rpe');
      const reps = Number(rInput.value);
      if (!reps) { rInput.focus(); return; }
      const rpeRaw = rpeInput.value.trim();
      const weight = Number(wInput.value) || 0;
      // PR check: heaviest for this rep count, before adding this set
      const exName = card.querySelector('h3').textContent;
      const prevBest = repPRs(exName)[reps] || 0;
      addSet(id, exId, { weight, reps, rpe: rpeRaw === '' ? null : Number(rpeRaw) });
      startRest(); // begin the rest countdown
      if (weight > 0 && weight > prevBest) { toast(`🎉 New ${reps}-rep PR: ${trim(weight)} ${unit}`); burst(); }
    }
  });
}

// Persist the editable name/notes/RPE without losing focus mid-typing.
function saveMeta(id) {
  const name = $('#w-name')?.value.trim();
  const notes = $('#w-notes')?.value ?? '';
  const rpeRaw = ($('#w-rpe')?.value ?? '').trim();
  updateWorkout(id, {
    name: name || 'Workout',
    notes,
    sessionRpe: rpeRaw === '' ? null : Number(rpeRaw),
  });
}

/* ----------------------------- cardio ----------------------------- */

function renderCardio(root, w) {
  const type = w.cardioType === 'interval' ? 'interval' : 'steady';
  root.innerHTML = `
    <header class="view-header view-header-row">
      <button type="button" class="link-btn" data-act="back">‹ Back</button>
      <button type="button" class="link-btn danger" data-act="delete-workout">Delete</button>
    </header>

    <input id="w-name" class="title-input" value="${esc(w.name)}" maxlength="50" />
    <div class="log-meta-row">
      <input id="w-date" type="date" class="date-input" value="${esc(w.date)}" />
      <span class="log-meta dim">Cardio</span>
    </div>

    <div class="seg seg-wide" role="group" aria-label="Cardio type">
      <button type="button" class="seg-btn ${type === 'steady' ? 'is-active' : ''}" data-ctype="steady">Steady</button>
      <button type="button" class="seg-btn ${type === 'interval' ? 'is-active' : ''}" data-ctype="interval">Interval</button>
    </div>

    ${type === 'steady' ? steadyFields(w) : intervalFields(w)}

    <div class="cardio-extra">
      <label class="field">
        <span class="field-label">Distance (km)</span>
        <input id="c-distance" class="num" inputmode="decimal" value="${w.distanceKm ?? ''}" placeholder="optional" />
      </label>
      <label class="field">
        <span class="field-label">Avg HR (bpm)</span>
        <input id="c-hr" class="num" inputmode="numeric" value="${w.avgHr ?? ''}" placeholder="optional" />
      </label>
    </div>

    <div class="cardio-extra">
      <label class="field">
        <span class="field-label">Max HR (bpm)</span>
        <input id="c-maxhr" class="num" inputmode="numeric" value="${w.maxHr ?? ''}" placeholder="optional" />
      </label>
      <label class="field">
        <span class="field-label">Calories (kcal)</span>
        <input id="c-cal" class="num" inputmode="numeric" value="${w.calories ?? ''}" placeholder="optional" />
      </label>
    </div>

    <label class="field">
      <span class="field-label">Session RPE (1–10)</span>
      <input id="w-rpe" class="num" inputmode="numeric" value="${w.sessionRpe ?? ''}" placeholder="how hard overall?" />
    </label>

    <label class="field">
      <span class="field-label">Notes</span>
      <textarea id="w-notes" rows="2" placeholder="How did it go?">${esc(w.notes || '')}</textarea>
    </label>

    <button type="button" class="btn-primary" data-act="finish">Done</button>
  `;

  const id = w.id;
  const num = (sel) => { const el = $(sel); if (!el) return null; const v = el.value.trim(); return v === '' ? null : Number(v); };
  const save = () => {
    const patch = {
      name: $('#w-name').value.trim() || 'Cardio',
      notes: $('#w-notes').value,
      date: $('#w-date').value || todayISO(),
      sessionRpe: num('#w-rpe'),
      distanceKm: num('#c-distance'),
      avgHr: num('#c-hr'),
      maxHr: num('#c-maxhr'),
      calories: num('#c-cal'),
    };
    if (type === 'steady') patch.durationMin = num('#c-duration') || 0; // interval duration is derived
    updateWorkout(id, patch);
  };

  for (const sel of ['#w-name', '#w-date', '#w-rpe', '#w-notes', '#c-distance', '#c-hr', '#c-maxhr', '#c-cal']) {
    root.querySelector(sel).addEventListener('change', save);
  }
  const dur = root.querySelector('#c-duration');
  if (dur) dur.addEventListener('change', save);

  // type toggle
  for (const btn of root.querySelectorAll('[data-ctype]')) {
    btn.addEventListener('click', () => { save(); updateWorkout(id, { cardioType: btn.dataset.ctype }); });
  }

  // interval add/remove
  const addBtn = root.querySelector('[data-act="add-interval"]');
  if (addBtn) {
    addBtn.addEventListener('click', () => {
      // Capture every field BEFORE save() — save() re-renders and clears the inputs.
      const reps = Number(root.querySelector('#iv-reps').value);
      const effort = Number(root.querySelector('#iv-effort').value);
      const rest = Number(root.querySelector('#iv-rest').value) || 0;
      const label = root.querySelector('#iv-label').value;
      if (!reps || !effort) { root.querySelector('#iv-effort').focus(); return; }
      save();
      addInterval(id, { label, effortSec: effort, restSec: rest, reps });
    });
  }
  const ivList = root.querySelector('#iv-list');
  if (ivList) {
    ivList.addEventListener('click', (e) => {
      if (e.target.dataset.act !== 'del-iv') return;
      const li = e.target.closest('[data-iv]');
      if (li) removeInterval(id, li.dataset.iv);
    });
  }

  root.querySelector('[data-act="back"]').addEventListener('click', () => { save(); nav('home'); });
  root.querySelector('[data-act="finish"]').addEventListener('click', () => {
    save();
    nav('home');
    toast('Cardio saved');
  });
  root.querySelector('[data-act="delete-workout"]').addEventListener('click', () => {
    if (confirm('Delete this cardio session?')) {
      deleteWorkout(id);
      nav('home');
    }
  });
}

function steadyFields(w) {
  return `
    <label class="field">
      <span class="field-label">Duration (minutes)</span>
      <input id="c-duration" class="big-input num" inputmode="decimal" value="${w.durationMin || ''}" placeholder="0" />
    </label>
  `;
}

function intervalFields(w) {
  const ivs = w.intervals || [];
  const totalSec = intervalTotalSec(ivs);
  const fmt = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
  const rows = ivs
    .map(
      (i) => `
      <li class="iv-row" data-iv="${i.id}">
        <span class="iv-main">${i.reps}× ${i.effortSec}s${i.restSec ? ` / ${i.restSec}s rest` : ''}${i.label ? ` — ${esc(i.label)}` : ''}</span>
        <button type="button" class="x" data-act="del-iv" aria-label="Remove">×</button>
      </li>`
    )
    .join('');
  return `
    <p class="log-meta dim">Total: ${fmt(totalSec)} (${ivs.length} block${ivs.length === 1 ? '' : 's'})</p>
    <ul class="iv-list" id="iv-list">
      ${rows || '<li class="empty">No intervals yet. Add a block below.</li>'}
    </ul>
    <div class="iv-add">
      <input id="iv-reps" class="num" inputmode="numeric" placeholder="reps" />
      <input id="iv-effort" class="num" inputmode="numeric" placeholder="effort s" />
      <input id="iv-rest" class="num" inputmode="numeric" placeholder="rest s" />
      <input id="iv-label" placeholder="label (optional)" maxlength="30" />
      <button type="button" class="btn-small" data-act="add-interval">+ Block</button>
    </div>
  `;
}
