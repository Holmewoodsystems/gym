// dashboard.js -- home screen: quick start, this-week stats, recent workouts.

import {
  getWorkouts,
  createWorkout,
  createCardio,
  getGoal,
  getBodyUnit,
  currentWeightTrend,
} from './storage.js';
import { $, esc, formatDate, volume, trim, fromKg, fmtWeight, daysUntil } from './utils.js';
import { openWorkout } from './log.js';
import { getGameState } from './gamify.js';

let nav;

export function initDashboard({ navigate }) {
  nav = navigate;
}

function startOfWeekISO() {
  const d = new Date();
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  const off = d.getTimezoneOffset();
  return new Date(d.getTime() - off * 60000).toISOString().slice(0, 10);
}

export function renderDashboard() {
  const root = $('#view-home');
  const workouts = getWorkouts();
  const weekStart = startOfWeekISO();
  const thisWeek = workouts.filter((w) => w.date >= weekStart);
  const weekVol = thisWeek
    .filter((w) => w.kind !== 'cardio')
    .reduce((v, w) => v + w.exercises.reduce((s, e) => s + volume(e.sets), 0), 0);
  const weekCardioMin = thisWeek
    .filter((w) => w.kind === 'cardio')
    .reduce((m, w) => m + (Number(w.durationMin) || 0), 0);

  const recent = workouts.slice(0, 8);

  root.innerHTML = `
    <header class="dash-head">
      <h1>Gym</h1>
      <span class="dash-month">${new Date().toLocaleDateString(undefined, { weekday: 'long' })}</span>
    </header>

    ${gamifyStrip()}

    ${deadlineBanner()}

    <div class="stat-row">
      <div class="stat-card">
        <span class="stat-num num">${thisWeek.length}</span>
        <span class="stat-label">sessions this week</span>
      </div>
      <div class="stat-card">
        <span class="stat-num num">${trim(weekVol)}</span>
        <span class="stat-label">volume this week</span>
      </div>
      <div class="stat-card">
        <span class="stat-num num">${trim(weekCardioMin)}</span>
        <span class="stat-label">cardio min this week</span>
      </div>
    </div>

    <div class="cta-row">
      <button type="button" class="btn-primary big" data-act="start">＋ Weights</button>
      <button type="button" class="btn-secondary big" data-act="cardio">＋ Cardio</button>
    </div>

    <h2 class="section-title">Recent</h2>
    <ul class="w-list">
      ${
        recent.length
          ? recent.map(workoutRow).join('')
          : `<li class="empty">No workouts yet. Tap “Start workout”.</li>`
      }
    </ul>
  `;

  root.querySelector('[data-act="start"]').addEventListener('click', () => {
    const w = createWorkout('Workout');
    openWorkout(w.id);
    nav('log');
  });

  root.querySelector('[data-act="cardio"]').addEventListener('click', () => {
    const w = createCardio('Cardio');
    openWorkout(w.id);
    nav('log');
  });

  const banner = root.querySelector('[data-act="body"]');
  if (banner) banner.addEventListener('click', () => nav('body'));

  root.querySelector('.w-list').addEventListener('click', (e) => {
    const li = e.target.closest('[data-id]');
    if (!li) return;
    openWorkout(li.dataset.id);
    nav('log');
  });
}

// Level + XP bar, current streak, and a weekly session-target ring.
function gamifyStrip() {
  const g = getGameState();
  const pct = Math.round(g.level.pct * 100);
  const wk = g.week;
  const wpct = Math.min(1, wk.target ? wk.count / wk.target : 0);
  const R = 20;
  const C = 2 * Math.PI * R;
  const dash = `${(wpct * C).toFixed(1)} ${C.toFixed(1)}`;
  return `
    <div class="gamify-strip">
      <div class="g-level">
        <div class="g-level-top">
          <span class="g-badge">Lv ${g.level.level}</span>
          <span class="g-xp dim">${g.level.into} / ${g.level.span} XP</span>
        </div>
        <div class="g-xp-bar"><span style="width:${pct}%"></span></div>
      </div>
      <div class="g-streak">
        <span class="g-streak-num num">${g.streak}</span>
        <span class="g-streak-lbl">🔥 day${g.streak === 1 ? '' : 's'}</span>
      </div>
      <div class="g-ring" aria-label="Weekly sessions ${wk.count} of ${wk.target}">
        <svg viewBox="0 0 48 48">
          <circle class="g-ring-bg" cx="24" cy="24" r="${R}" />
          <circle class="g-ring-fg" cx="24" cy="24" r="${R}" stroke-dasharray="${dash}" transform="rotate(-90 24 24)" />
        </svg>
        <span class="g-ring-label">${wk.count}/${wk.target}</span>
      </div>
    </div>
  `;
}

// Compact, glanceable countdown to the October target. Tap → Body tab.
function deadlineBanner() {
  const goal = getGoal();
  if (!goal.targetDate && goal.targetKg == null) return '';
  const unit = getBodyUnit();
  const days = daysUntil(goal.targetDate);
  const current = currentWeightTrend(); // trend, not the raw daily number

  let toGo = '';
  if (current != null && goal.targetKg != null) {
    const d = fromKg(current - goal.targetKg, unit);
    toGo = ` · ${trim(Math.abs(d))} ${unit} ${d >= 0 ? 'to lose' : 'to gain'}`;
  }
  const targetTxt = goal.targetKg != null ? ` to ${fmtWeight(goal.targetKg, unit)}` : '';

  return `
    <button type="button" class="deadline-banner" data-act="body">
      <span class="dl-days num">${days != null ? days : '—'}</span>
      <span class="dl-text">
        <strong>days left${targetTxt}</strong>
        <small class="dim">${current != null ? `trend ${fmtWeight(current, unit)}${toGo}` : 'tap to log your weight'}</small>
      </span>
      <span class="dl-chev">›</span>
    </button>
  `;
}

function workoutRow(w) {
  if (w.kind === 'cardio') {
    const dist = w.distanceKm ? ` · ${trim(w.distanceKm)} km` : '';
    const ivl = w.cardioType === 'interval' ? 'intervals · ' : '';
    const hr = w.avgHr ? ` · ${w.avgHr} bpm` : '';
    return `
      <li class="w-row" data-id="${w.id}">
        <div class="w-row-main">
          <span class="w-row-name">🫀 ${esc(w.name)}</span>
          <span class="w-row-sub dim">${ivl}${trim(w.durationMin || 0)} min${dist}${hr}</span>
        </div>
        <div class="w-row-meta">
          <span class="dim">${formatDate(w.date)}</span>
          <span class="dim">cardio</span>
        </div>
      </li>
    `;
  }
  const sets = w.exercises.reduce((n, e) => n + e.sets.length, 0);
  const exNames = w.exercises.map((e) => e.name).slice(0, 3).join(', ');
  return `
    <li class="w-row" data-id="${w.id}">
      <div class="w-row-main">
        <span class="w-row-name">${esc(w.name)}</span>
        <span class="w-row-sub dim">${exNames ? esc(exNames) : 'empty'}</span>
      </div>
      <div class="w-row-meta">
        <span class="dim">${formatDate(w.date)}</span>
        <span class="dim">${sets} set${sets === 1 ? '' : 's'}</span>
      </div>
    </li>
  `;
}
