// storage.js -- the single source of truth. Everything lives in localStorage
// under one key; views read/write through these helpers and listen for the
// 'gym:changed' event to re-render.

import { uid, todayISO } from './utils.js';

const KEY = 'gym-data-v1';

const DEFAULT_EXERCISES = [
  { id: uid(), name: 'Barbell Squat', muscle: 'Legs' },
  { id: uid(), name: 'Bench Press', muscle: 'Chest' },
  { id: uid(), name: 'Deadlift', muscle: 'Back' },
  { id: uid(), name: 'Overhead Press', muscle: 'Shoulders' },
  { id: uid(), name: 'Pull-up', muscle: 'Back' },
  { id: uid(), name: 'Barbell Row', muscle: 'Back' },
];

function seed() {
  return {
    workouts: [],
    library: DEFAULT_EXERCISES,
    unit: 'kg',
    bodyUnit: 'st',
    restDefaultSec: 90,
    weeklyTarget: 4,
    weightLog: [], // [{ id, date, kg }]
    measurements: [], // [{ id, date, type, value }] (value in cm)
    userTemplates: [], // [{ id, name, exercises: [{ name }] }]
    goal: { targetKg: null, targetDate: '2026-10-15' },
    ai: { apiKey: '', model: 'claude-opus-4-8', lastSummary: null, lastSummaryAt: null },
  };
}

let cache = null;

function read() {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(KEY);
    cache = raw ? { ...seed(), ...JSON.parse(raw) } : seed();
  } catch {
    cache = seed();
  }
  // Forward-compat: ensure newer fields exist on older saved data.
  const base = seed();
  cache.ai = { ...base.ai, ...(cache.ai || {}) };
  cache.goal = { ...base.goal, ...(cache.goal || {}) };
  cache.bodyUnit = cache.bodyUnit || base.bodyUnit;
  cache.restDefaultSec = cache.restDefaultSec || base.restDefaultSec;
  cache.weeklyTarget = cache.weeklyTarget || base.weeklyTarget;
  cache.weightLog = cache.weightLog || [];
  cache.measurements = cache.measurements || [];
  cache.userTemplates = cache.userTemplates || [];
  cache.workouts = cache.workouts.map((w) => {
    const nw = { kind: 'weights', ...w };
    if (nw.kind === 'cardio') {
      if (!Array.isArray(nw.intervals)) nw.intervals = [];
      if (!nw.cardioType) nw.cardioType = 'steady';
    }
    return nw;
  });
  return cache;
}

function write(data) {
  cache = data;
  localStorage.setItem(KEY, JSON.stringify(data));
  document.dispatchEvent(new CustomEvent('gym:changed'));
}

/* ---------------------------- settings ---------------------------- */

export function getUnit() {
  return read().unit || 'kg';
}

export function setUnit(unit) {
  const data = read();
  data.unit = unit === 'lb' ? 'lb' : 'kg';
  write(data);
}

export function getRestDefault() {
  return read().restDefaultSec || 90;
}

export function setRestDefault(sec) {
  const data = read();
  const n = Number(sec);
  if (Number.isFinite(n) && n > 0) data.restDefaultSec = Math.round(n);
  write(data);
}

export function getWeeklyTarget() {
  return read().weeklyTarget || 4;
}

export function setWeeklyTarget(n) {
  const data = read();
  const v = Math.round(Number(n));
  if (Number.isFinite(v) && v >= 1 && v <= 14) data.weeklyTarget = v;
  write(data);
}

export function getBodyUnit() {
  return read().bodyUnit || 'st';
}

export function setBodyUnit(unit) {
  const data = read();
  data.bodyUnit = ['kg', 'lb', 'st'].includes(unit) ? unit : 'st';
  write(data);
}

/* --------------------- bodyweight + goal --------------------- */

// Weigh-ins, oldest first (handy for charting).
export function getWeightLog() {
  return [...read().weightLog].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// One weigh-in per day: a second entry on the same date overwrites the first.
export function addWeight(date, kg) {
  if (kg == null || !Number.isFinite(kg)) return;
  const data = read();
  const existing = data.weightLog.find((w) => w.date === date);
  if (existing) existing.kg = kg;
  else data.weightLog.push({ id: uid(), date, kg });
  write(data);
}

export function deleteWeight(id) {
  const data = read();
  data.weightLog = data.weightLog.filter((w) => w.id !== id);
  write(data);
}

// Trailing 7-day average of the most recent weigh-in, in kg (null if none).
// The single source of truth for "current weight" so trend, not a noisy daily
// number, is shown everywhere.
export function currentWeightTrend() {
  const log = [...read().weightLog].sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!log.length) return null;
  const last = log[log.length - 1].date;
  const cutoff = new Date(last + 'T00:00:00');
  cutoff.setDate(cutoff.getDate() - 6);
  const cutoffIso = cutoff.toISOString().slice(0, 10);
  const recent = log.filter((w) => w.date >= cutoffIso);
  return recent.reduce((s, w) => s + w.kg, 0) / recent.length;
}

/* --------------------- measurements --------------------- */

export function getMeasurements() {
  return [...read().measurements].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export function getMeasurementTypes() {
  const s = new Set(['Waist']);
  for (const m of read().measurements) s.add(m.type);
  return [...s];
}

// One entry per (date, type): a repeat overwrites.
export function addMeasurement(date, type, value) {
  if (value == null || !Number.isFinite(value)) return;
  const data = read();
  const t = (type || '').trim() || 'Waist';
  const existing = data.measurements.find((m) => m.date === date && m.type.toLowerCase() === t.toLowerCase());
  if (existing) existing.value = value;
  else data.measurements.push({ id: uid(), date, type: t, value });
  write(data);
}

export function deleteMeasurement(id) {
  const data = read();
  data.measurements = data.measurements.filter((m) => m.id !== id);
  write(data);
}

export function getGoal() {
  return { ...read().goal };
}

export function setGoal(patch) {
  const data = read();
  data.goal = { ...data.goal, ...patch };
  write(data);
}

/* ------------------------ exercise library ------------------------ */

export function getLibrary() {
  return [...read().library].sort((a, b) => a.name.localeCompare(b.name));
}

export function addExercise(name, muscle = '') {
  const data = read();
  const clean = name.trim();
  if (!clean) return null;
  const exists = data.library.find((e) => e.name.toLowerCase() === clean.toLowerCase());
  if (exists) return exists;
  const ex = { id: uid(), name: clean, muscle: muscle.trim() };
  data.library.push(ex);
  write(data);
  return ex;
}

export function deleteExercise(id) {
  const data = read();
  data.library = data.library.filter((e) => e.id !== id);
  write(data);
}

/* ---------------------------- workouts ---------------------------- */

export function getWorkouts() {
  // Newest first.
  return [...read().workouts].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

export function getWorkout(id) {
  return read().workouts.find((w) => w.id === id) || null;
}

export function createWorkout(name = 'Workout') {
  const data = read();
  const workout = {
    id: uid(),
    kind: 'weights',
    date: todayISO(),
    name: name.trim() || 'Workout',
    notes: '',
    sessionRpe: null,
    exercises: [],
  };
  data.workouts.push(workout);
  write(data);
  return workout;
}

// A cardio session tracks time (minutes) plus optional distance and avg HR.
export function createCardio(name = 'Cardio') {
  const data = read();
  const workout = {
    id: uid(),
    kind: 'cardio',
    date: todayISO(),
    name: name.trim() || 'Cardio',
    notes: '',
    sessionRpe: null,
    cardioType: 'steady', // 'steady' | 'interval'
    intervals: [], // [{ id, label, effortSec, restSec, reps }]
    durationMin: 0,
    distanceKm: null,
    avgHr: null,
    maxHr: null,
    calories: null,
  };
  data.workouts.push(workout);
  write(data);
  return workout;
}

// Bulk-create cardio sessions from normalized Apple Health workout objects.
// Each item: { name, date, durationMin, distanceKm, avgHr, maxHr, calories }.
export function importAppleWorkouts(items) {
  const data = read();
  let added = 0;
  let skipped = 0;
  for (const it of items || []) {
    if (!it) continue;
    const date = it.date || todayISO();
    const name = it.name || 'Apple workout';
    const dur = Math.round(Number(it.durationMin) || 0);
    // de-dupe: same day + name + duration already imported
    const dupe = data.workouts.some(
      (w) => w.kind === 'cardio' && w.date === date && (w.name || '') === name && Math.round(w.durationMin || 0) === dur
    );
    if (dupe) { skipped += 1; continue; }
    data.workouts.push({
      id: uid(),
      kind: 'cardio',
      date,
      name,
      notes: it.notes || 'Imported from Apple Health',
      source: 'apple-health',
      sessionRpe: null,
      cardioType: 'steady',
      intervals: [],
      durationMin: Number(it.durationMin) || 0,
      distanceKm: it.distanceKm == null ? null : Number(it.distanceKm),
      avgHr: it.avgHr == null ? null : Number(it.avgHr),
      maxHr: it.maxHr == null ? null : Number(it.maxHr),
      calories: it.calories == null ? null : Number(it.calories),
    });
    added += 1;
  }
  if (added) write(data);
  return { added, skipped };
}

// Total seconds across all interval blocks (effort + rest) × reps.
export function intervalTotalSec(intervals) {
  return (intervals || []).reduce(
    (s, i) => s + ((Number(i.effortSec) || 0) + (Number(i.restSec) || 0)) * (Number(i.reps) || 0),
    0
  );
}

export function addInterval(workoutId, block) {
  const data = read();
  const w = data.workouts.find((x) => x.id === workoutId);
  if (!w) return;
  if (!w.intervals) w.intervals = [];
  w.intervals.push({
    id: uid(),
    label: (block.label || '').trim(),
    effortSec: Number(block.effortSec) || 0,
    restSec: Number(block.restSec) || 0,
    reps: Number(block.reps) || 1,
  });
  w.durationMin = intervalTotalSec(w.intervals) / 60; // keep duration in sync for stats
  write(data);
}

export function removeInterval(workoutId, intervalId) {
  const data = read();
  const w = data.workouts.find((x) => x.id === workoutId);
  if (!w || !w.intervals) return;
  w.intervals = w.intervals.filter((i) => i.id !== intervalId);
  w.durationMin = intervalTotalSec(w.intervals) / 60;
  write(data);
}

export function updateWorkout(id, patch) {
  const data = read();
  const w = data.workouts.find((x) => x.id === id);
  if (!w) return;
  Object.assign(w, patch);
  write(data);
}

export function deleteWorkout(id) {
  const data = read();
  data.workouts = data.workouts.filter((w) => w.id !== id);
  write(data);
}

/* ---- exercise entries within a workout ---- */

export function addWorkoutExercise(workoutId, name, extra = {}) {
  const data = read();
  const w = data.workouts.find((x) => x.id === workoutId);
  if (!w) return;
  w.exercises.push({
    id: uid(),
    name: name.trim(),
    sets: [],
    target: extra.target || '',
    note: extra.note || '',
    group: null,
  });
  write(data);
}

// Link/unlink an exercise with the one directly above it into a superset group.
export function toggleSupersetWithPrev(workoutId, exId) {
  const data = read();
  const w = data.workouts.find((x) => x.id === workoutId);
  if (!w) return;
  const idx = w.exercises.findIndex((e) => e.id === exId);
  if (idx <= 0) return; // nothing above to link to
  const cur = w.exercises[idx];
  const prev = w.exercises[idx - 1];
  const alreadyLinked = cur.group && cur.group === prev.group;
  if (alreadyLinked) {
    const g = cur.group;
    cur.group = null;
    const members = w.exercises.filter((e) => e.group === g);
    if (members.length < 2) members.forEach((m) => (m.group = null)); // dissolve singletons
  } else {
    const g = prev.group || uid();
    prev.group = g;
    cur.group = g;
  }
  write(data);
}

// Start a workout pre-loaded from a plan session (templates.js). Each exercise
// carries its prescribed target (e.g. "5 × 4–6") and note; sets start empty so
// you just log the weights. Also folds any new exercises into the library.
export function createWorkoutFromTemplate(tpl) {
  const data = read();
  const workout = {
    id: uid(),
    date: todayISO(),
    name: tpl.name,
    notes: '',
    exercises: [],
  };
  for (const ex of tpl.exercises) {
    workout.exercises.push({
      id: uid(),
      name: ex.name,
      sets: [],
      target: `${ex.sets} × ${ex.reps}`,
      note: ex.note || '',
    });
    if (!data.library.some((e) => e.name.toLowerCase() === ex.name.toLowerCase())) {
      data.library.push({ id: uid(), name: ex.name, muscle: ex.muscle || '' });
    }
  }
  data.workouts.push(workout);
  write(data);
  return workout;
}

/* ----------------------- user templates ----------------------- */

export function getUserTemplates() {
  return [...read().userTemplates];
}

export function saveUserTemplate(name, exerciseNames) {
  const data = read();
  const clean = (name || '').trim() || 'My template';
  const exercises = (exerciseNames || []).filter(Boolean).map((n) => ({ name: n }));
  if (!exercises.length) return null;
  const tpl = { id: uid(), name: clean, exercises };
  data.userTemplates.push(tpl);
  write(data);
  return tpl;
}

export function deleteUserTemplate(id) {
  const data = read();
  data.userTemplates = data.userTemplates.filter((t) => t.id !== id);
  write(data);
}

export function createWorkoutFromUserTemplate(id) {
  const data = read();
  const tpl = data.userTemplates.find((t) => t.id === id);
  if (!tpl) return null;
  const workout = {
    id: uid(),
    kind: 'weights',
    date: todayISO(),
    name: tpl.name,
    notes: '',
    sessionRpe: null,
    exercises: tpl.exercises.map((e) => ({
      id: uid(),
      name: e.name,
      sets: [],
      target: '',
      note: '',
      group: null,
    })),
  };
  data.workouts.push(workout);
  write(data);
  return workout;
}

export function removeWorkoutExercise(workoutId, exerciseId) {
  const data = read();
  const w = data.workouts.find((x) => x.id === workoutId);
  if (!w) return;
  w.exercises = w.exercises.filter((e) => e.id !== exerciseId);
  write(data);
}

export function addSet(workoutId, exerciseId, set) {
  const data = read();
  const w = data.workouts.find((x) => x.id === workoutId);
  const ex = w && w.exercises.find((e) => e.id === exerciseId);
  if (!ex) return;
  ex.sets.push({
    id: uid(),
    weight: Number(set.weight) || 0,
    reps: Number(set.reps) || 0,
    rpe: set.rpe == null || set.rpe === '' || Number.isNaN(Number(set.rpe)) ? null : Number(set.rpe),
  });
  write(data);
}

export function removeSet(workoutId, exerciseId, setId) {
  const data = read();
  const w = data.workouts.find((x) => x.id === workoutId);
  const ex = w && w.exercises.find((e) => e.id === exerciseId);
  if (!ex) return;
  ex.sets = ex.sets.filter((s) => s.id !== setId);
  write(data);
}

/* ----------------------------- stats ----------------------------- */

// Best-ever single-set weight for an exercise name, across all workouts.
export function personalBest(name) {
  const lower = name.toLowerCase();
  let best = 0;
  for (const w of read().workouts) {
    for (const ex of w.exercises || []) {
      // cardio workouts have no exercises
      if (ex.name.toLowerCase() !== lower) continue;
      for (const s of ex.sets) best = Math.max(best, Number(s.weight) || 0);
    }
  }
  return best;
}

// Most recent previous performance of a lift (for live "ghosting"): the newest
// workout other than `exceptId` that has this exercise with sets.
export function lastExercise(name, exceptId) {
  const lower = name.toLowerCase();
  const ws = [...read().workouts]
    .filter((w) => w.id !== exceptId && w.kind !== 'cardio')
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  for (const w of ws) {
    const ex = (w.exercises || []).find((e) => e.name.toLowerCase() === lower && e.sets.length);
    if (ex) return { date: w.date, sets: ex.sets };
  }
  return null;
}

// Heaviest weight lifted for each rep count of a lift: { reps: bestWeight }.
export function repPRs(name) {
  const lower = name.toLowerCase();
  const prs = {};
  for (const w of read().workouts) {
    if (w.kind === 'cardio') continue;
    for (const ex of w.exercises || []) {
      if (ex.name.toLowerCase() !== lower) continue;
      for (const s of ex.sets) {
        const r = Number(s.reps) || 0;
        const wt = Number(s.weight) || 0;
        if (r <= 0 || wt <= 0) continue;
        if (!prs[r] || wt > prs[r]) prs[r] = wt;
      }
    }
  }
  return prs;
}

/* --------------------------- AI settings -------------------------- */

export function getAiSettings() {
  return { ...read().ai };
}

export function setApiKey(key) {
  const data = read();
  data.ai.apiKey = (key || '').trim();
  write(data);
}

export function setModel(model) {
  const data = read();
  data.ai.model = model;
  write(data);
}

export function saveSummary(text) {
  const data = read();
  data.ai.lastSummary = text;
  data.ai.lastSummaryAt = new Date().toISOString();
  write(data);
}

/* ----------------------------- backup ----------------------------- */

// Full data snapshot as pretty JSON, for download.
export function exportJSON() {
  return JSON.stringify(read(), null, 2);
}

// Replace all data from a backup file's text. Validates the basic shape, then
// resets the cache so everything re-reads (and re-normalises) the new data.
export function importJSON(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error('That file is not valid JSON.');
  }
  if (!obj || !Array.isArray(obj.workouts) || !Array.isArray(obj.library)) {
    throw new Error('That does not look like a Gym backup.');
  }
  localStorage.setItem(KEY, JSON.stringify(obj));
  cache = null;
  read(); // re-normalise forward-compat fields
  document.dispatchEvent(new CustomEvent('gym:changed'));
}
