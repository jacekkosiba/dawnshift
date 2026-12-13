// Ustawienia w localStorage, własny dźwięk w IndexedDB.
// Klucze mają prefiks ścieżki, żeby podgląd gałęzi (/preview/...) nie mieszał się z wersją główną.

import { toISODate, addDays, SUGGESTED_STEP, isValidPlan } from './schedule.js';
import { isValidCheckin, DEFAULT_SLEEP_GOAL, SLEEP_GOAL_MIN, SLEEP_GOAL_MAX } from './score.js';
import { DEFAULT_LANG, LANGS } from './i18n.js';

const PREFIX = `dawnshift:${location.pathname.replace(/[^/]*$/, '')}`;
const KEY = `${PREFIX}settings`;

export function defaults(now = new Date()) {
  return {
    plan: { from: '10:00', to: '7:00', start: addDays(toISODate(now), 1), step: SUGGESTED_STEP, sleep: DEFAULT_SLEEP_GOAL },
    planActive: false,
    sound: 'chime',
    volume: 0.6,
    fade: true,
    maxRing: 10,
    engine: 'loop',
    checkins: {}, // { 'RRRR-MM-DD': { wake, target, bed?, sleepGoal? } } — realne pobudki i sen w bieżącym planie
    bedAt: null, // ms: ostatnie „Idę spać” (podpowiedź godziny snu przy porannym wpisie)
    sleepFrom: null, // dzień, od którego liczy się sen (starsze dni: same pobudki)
    bestEver: 0, // rekord punktów z zakończonych planów
    scoreFrom: null, // dzień, od którego liczą się punkty (włączenie planu)
    lang: DEFAULT_LANG,
  };
}

export function load() {
  const d = defaults();
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || '{}');
    let plan = { ...d.plan, ...(s.plan || {}) };
    let planActive = s.planActive ?? d.planActive;
    // Zły cel snu nie psuje planu: wróć do domyślnego.
    if (!(Number.isFinite(plan.sleep) && plan.sleep >= SLEEP_GOAL_MIN && plan.sleep <= SLEEP_GOAL_MAX)) plan.sleep = DEFAULT_SLEEP_GOAL;
    if (!isValidPlan(plan)) { plan = d.plan; planActive = false; } // uszkodzony zapis: zacznij od nowego planu
    const raw = s.checkins && typeof s.checkins === 'object' ? s.checkins : {};
    const checkins = Object.fromEntries(Object.entries(raw).filter(([k, c]) => /^\d{4}-\d{2}-\d{2}$/.test(k) && isValidCheckin(c)));
    const lang = LANGS.includes(s.lang) ? s.lang : DEFAULT_LANG;
    const scoreFrom = typeof s.scoreFrom === 'string' ? s.scoreFrom : plan.start;
    const sleepFrom = typeof s.sleepFrom === 'string' ? s.sleepFrom : null;
    const bedAt = Number.isFinite(s.bedAt) ? s.bedAt : null;
    delete s.snooze; // drzemka usunięta (decyzja użytkownika): stare zapisy bez znaczenia
    delete s.snoozeUntil;
    return { ...d, ...s, plan, planActive, checkins, lang, scoreFrom, sleepFrom, bedAt };
  } catch {
    return d;
  }
}

export const save = (s) => localStorage.setItem(KEY, JSON.stringify(s));

// ---- dziennik ----
const LOG = `${PREFIX}log`;
export function log(text) {
  const t = new Date().toLocaleString('pl-PL', { hour12: false });
  localStorage.setItem(LOG, ((localStorage.getItem(LOG) || '') + `${t} ${text}\n`).slice(-30000));
}
export const readLog = () => localStorage.getItem(LOG) || '';
export const clearLog = () => localStorage.removeItem(LOG);

// ---- własny dźwięk (IndexedDB) ----
function db() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(`${PREFIX}db`, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('files', mode);
    const req = fn(t.objectStore('files'));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
  });
}
export const saveCustomSound = (name, data) => tx('readwrite', (s) => s.put({ name, data }, 'custom'));
export const loadCustomSound = () => tx('readonly', (s) => s.get('custom'));
export const deleteCustomSound = () => tx('readwrite', (s) => s.delete('custom'));
