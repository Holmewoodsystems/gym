// gamify.js -- streaks, XP/levels, achievements and PR trophies, all derived
// from existing data. Pure helpers (exported for testing) + storage-bound
// aggregators used by the views.

import {
  getWorkouts,
  getWeightLog,
  getMeasurements,
  getGoal,
  getWeeklyTarget,
} from './storage.js';
import { todayISO, volume } from './utils.js';

/* ------------------------------ pure helpers ------------------------------ */

// Days-since-epoch for a 'YYYY-MM-DD' string (UTC-normalised; only relative
// gaps matter, and all dates use the same conversion).
function dayNum(s) {
  const [y, m, d] = s.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86400000);
}

// Current + longest run of consecutive training days.
export function computeStreaks(dateStrs, todayStr = todayISO()) {
  if (!dateStrs.length) return { current: 0, longest: 0 };
  const nums = new Set(dateStrs.map(dayNum));
  const sorted = [...nums].sort((a, b) => a - b);

  let longest = 1;
  let run = 1;
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i] === sorted[i - 1] + 1) { run += 1; longest = Math.max(longest, run); }
    else run = 1;
  }

  const today = dayNum(todayStr);
  let cursor = nums.has(today) ? today : nums.has(today - 1) ? today - 1 : null;
  let current = 0;
  while (cursor != null && nums.has(cursor)) { current += 1; cursor -= 1; }

  return { current, longest };
}

// Level from XP: level 1→2 costs 100, each level +50 more.
export function levelInfo(xp) {
  let level = 1;
  let need = 100;
  let acc = 0;
  while (xp >= acc + need) { acc += need; level += 1; need += 50; }
  return { level, xp, into: xp - acc, span: need, pct: need ? (xp - acc) / need : 0 };
}

export function computeXp(m) {
  return Math.max(
    0,
    m.weightsSessions * 15 +
      m.cardioSessions * 15 +
      m.totalSets * 3 +
      Math.round(m.cardioMin) +
      m.weighIns * 3 +
      Math.floor(m.volumeKg / 100)
  );
}

function e1rm(w, r) {
  const wt = Number(w) || 0;
  const reps = Number(r) || 0;
  return wt > 0 && reps > 0 ? wt * (1 + reps / 30) : 0;
}

// Roll up every metric the gamification layer needs from raw data.
export function deriveMetrics(workouts, weightLog, measurements, goal, todayStr = todayISO()) {
  const weights = workouts.filter((w) => w.kind !== 'cardio');
  const cardio = workouts.filter((w) => w.kind === 'cardio');
  let volumeKg = 0;
  let totalSets = 0;
  for (const w of weights) {
    for (const ex of w.exercises || []) {
      totalSets += ex.sets.length;
      volumeKg += volume(ex.sets);
    }
  }
  const cardioMin = cardio.reduce((s, w) => s + (Number(w.durationMin) || 0), 0);
  const cardioKm = cardio.reduce((s, w) => s + (Number(w.distanceKm) || 0), 0);
  const dates = [...new Set(workouts.map((w) => w.date))];
  const { current, longest } = computeStreaks(dates, todayStr);

  let hitGoal = false;
  if (goal && goal.targetKg != null && weightLog.length) {
    const sorted = [...weightLog].sort((a, b) => (a.date < b.date ? -1 : 1));
    const first = sorted[0].kg;
    const last = sorted[sorted.length - 1].kg;
    hitGoal =
      (first >= goal.targetKg && last <= goal.targetKg) ||
      (first <= goal.targetKg && last >= goal.targetKg) ||
      Math.abs(last - goal.targetKg) <= 0.7;
  }

  const m = {
    totalSessions: workouts.length,
    weightsSessions: weights.length,
    cardioSessions: cardio.length,
    totalSets,
    volumeKg,
    cardioMin,
    cardioKm,
    currentStreak: current,
    longestStreak: longest,
    weighIns: weightLog.length,
    measurements: measurements.length,
    hasWeights: weights.some((w) => (w.exercises || []).some((e) => e.sets.length)),
    hasCardio: cardio.length > 0,
    hasInterval: cardio.some((w) => w.cardioType === 'interval'),
    hitGoal,
  };
  m.xp = computeXp(m);
  return m;
}

// Achievement catalogue. Numeric ones show a progress bar; boolean ones unlock outright.
export const ACHIEVEMENTS = [
  { id: 'first', icon: '🏁', name: 'First Steps', desc: 'Log your first workout', value: (m) => m.totalSessions, need: 1 },
  { id: 's10', icon: '💪', name: 'Getting Serious', desc: '10 sessions logged', value: (m) => m.totalSessions, need: 10 },
  { id: 's50', icon: '🥉', name: 'Half Century', desc: '50 sessions logged', value: (m) => m.totalSessions, need: 50 },
  { id: 's100', icon: '🏆', name: 'Centurion', desc: '100 sessions logged', value: (m) => m.totalSessions, need: 100 },
  { id: 'streak7', icon: '🔥', name: 'On a Roll', desc: '7-day training streak', value: (m) => m.longestStreak, need: 7 },
  { id: 'streak30', icon: '⚡', name: 'Unbreakable', desc: '30-day training streak', value: (m) => m.longestStreak, need: 30 },
  { id: 'vol10', icon: '🏋️', name: 'Ten Tonnes', desc: 'Lift 10,000 kg total', value: (m) => m.volumeKg, need: 10000 },
  { id: 'vol50', icon: '🦾', name: 'Fifty Tonnes', desc: 'Lift 50,000 kg total', value: (m) => m.volumeKg, need: 50000 },
  { id: 'cardio100', icon: '🏃', name: 'Century Rider', desc: '100 km of cardio', value: (m) => m.cardioKm, need: 100 },
  { id: 'interval', icon: '🫁', name: 'Interval Beast', desc: 'Log an interval session', done: (m) => m.hasInterval },
  { id: 'hybrid', icon: '🔀', name: 'Hybrid Athlete', desc: 'Log both weights and cardio', done: (m) => m.hasWeights && m.hasCardio },
  { id: 'weigh30', icon: '⚖️', name: 'Scale Habit', desc: '30 weigh-ins logged', value: (m) => m.weighIns, need: 30 },
  { id: 'goal', icon: '🎯', name: 'Goal Crusher', desc: 'Reach your target weight', done: (m) => m.hitGoal },
];

export function computeAchievements(m) {
  return ACHIEVEMENTS.map((a) => {
    if (a.done) return { ...a, unlocked: !!a.done(m), numeric: false };
    const v = a.value(m);
    return { ...a, numeric: true, value: v, unlocked: v >= a.need, pct: Math.min(1, v / a.need) };
  });
}

// Best estimated-1RM per lift, for the trophy case.
export function topLifts(workouts, limit = 6) {
  const best = {};
  for (const w of workouts) {
    if (w.kind === 'cardio') continue;
    for (const ex of w.exercises || []) {
      for (const s of ex.sets) {
        const est = e1rm(s.weight, s.reps);
        if (est <= 0) continue;
        const cur = best[ex.name];
        if (!cur || est > cur.e1rm) best[ex.name] = { name: ex.name, e1rm: est, weight: Number(s.weight) || 0, reps: Number(s.reps) || 0 };
      }
    }
  }
  return Object.values(best).sort((a, b) => b.e1rm - a.e1rm).slice(0, limit);
}

/* --------------------------- storage-bound views --------------------------- */

function weekStartISO(todayStr = todayISO()) {
  const d = new Date(todayStr + 'T00:00:00');
  const day = (d.getDay() + 6) % 7; // Monday = 0
  d.setDate(d.getDate() - day);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function getGameState() {
  const workouts = getWorkouts();
  const m = deriveMetrics(workouts, getWeightLog(), getMeasurements(), getGoal());
  const ws = weekStartISO();
  const target = getWeeklyTarget();
  const weekCount = workouts.filter((w) => w.date >= ws).length;
  return { metrics: m, level: levelInfo(m.xp), streak: m.currentStreak, week: { count: weekCount, target } };
}

export function getProgressExtras() {
  const workouts = getWorkouts();
  const m = deriveMetrics(workouts, getWeightLog(), getMeasurements(), getGoal());
  return { achievements: computeAchievements(m), trophies: topLifts(workouts), metrics: m };
}
