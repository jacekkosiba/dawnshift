// Ustawienia w localStorage, własny dźwięk w IndexedDB.
// Klucze mają prefiks ścieżki, żeby podgląd gałęzi (/preview/...) nie mieszał się z wersją główną.
//
// Dane użytkownika (punkty i historia) są najważniejsze (prośba użytkownika 2026-12-14):
// - normalize() przyjmuje stare i uszkodzone zapisy, odrzucając tylko złe pola, nigdy całej historii;
// - nieczytelny zapis trafia do osobnego klucza (…settings-broken-<ms>), zanim cokolwiek go nadpisze;
// - raz dziennie save() zostawia poprzedni stan w …backup;
// - zakończone plany zostają w `archive` (z wpisami), a nie są kasowane;
// - eksport/import pliku kopii oraz przeniesienie danych z innej ścieżki (np. podglądu) do pustej wersji.

import { toISODate, addDays, SUGGESTED_STEP, isValidPlan } from './schedule.js';
import { isValidCheckin, scorePlan, DEFAULT_SLEEP_GOAL, SLEEP_GOAL_MIN, SLEEP_GOAL_MAX } from './score.js';
import { DEFAULT_LANG, LANGS } from './i18n.js';

export const STORE_VERSION = 2;
const PREFIX = `dawnshift:${location.pathname.replace(/[^/]*$/, '')}`;
const KEY = `${PREFIX}settings`;
const BACKUP = `${PREFIX}backup`;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function defaults(now = new Date()) {
  return {
    version: STORE_VERSION,
    plan: { from: '10:00', to: '7:00', start: addDays(toISODate(now), 1), step: SUGGESTED_STEP, sleep: DEFAULT_SLEEP_GOAL },
    planActive: false,
    sound: 'chime',
    volume: 0.6,
    fade: true,
    maxRing: 10,
    engine: 'loop',
    checkins: {}, // { 'RRRR-MM-DD': { wake, target, bed?, sleepGoal? } } — realne pobudki i sen w bieżącym planie
    archive: [], // zakończone plany: { plan, checkins, scoreFrom, sleepFrom, ended, total, best }
    bedAt: null, // ms: ostatnie „Idę spać” (podpowiedź godziny snu przy porannym wpisie)
    sleepFrom: null, // dzień, od którego liczy się sen (starsze dni: same pobudki)
    bestEver: 0, // rekord punktów z zakończonych planów
    scoreFrom: null, // dzień, od którego liczą się punkty (włączenie planu)
    lang: DEFAULT_LANG,
  };
}

// Wpisy: zły dodatek (godzina snu, cel snu) wypada sam, wpis pobudki zostaje.
function cleanCheckin(c) {
  if (!c || typeof c !== 'object' || !Number.isFinite(c.wake)) return null;
  const out = { wake: c.wake };
  if (Number.isFinite(c.target)) out.target = c.target;
  for (const k of ['bed', 'sleepGoal']) if (isValidCheckin({ wake: c.wake, [k]: c[k] }) && c[k] !== undefined) out[k] = c[k];
  return out;
}
const cleanCheckins = (raw) => Object.fromEntries(Object.entries(raw && typeof raw === 'object' ? raw : {})
  .flatMap(([k, c]) => { const v = ISO.test(k) && cleanCheckin(c); return v ? [[k, v]] : []; }));

// Ostatni dzień z wpisem (bieżący plan albo archiwum), do porównań.
export function lastEntryDay(s) {
  const days = [...Object.keys(s?.checkins || {}), ...(s?.archive || []).flatMap((a) => Object.keys(a.checkins))];
  return days.sort().at(-1) || null;
}
export const entryCount = (s) => Object.keys(s?.checkins || {}).length + (s?.archive || []).reduce((n, a) => n + Object.keys(a.checkins).length, 0);

function cleanPlan(raw, fallback) {
  const plan = { ...fallback, ...(raw && typeof raw === 'object' ? raw : {}) };
  // Zły cel snu nie psuje planu: wróć do domyślnego.
  if (!(Number.isFinite(plan.sleep) && plan.sleep >= SLEEP_GOAL_MIN && plan.sleep <= SLEEP_GOAL_MAX)) plan.sleep = DEFAULT_SLEEP_GOAL;
  return isValidPlan(plan) ? plan : null;
}

function cleanArchive(raw) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((a) => {
    const plan = a && cleanPlan(a.plan, {});
    if (!plan || !ISO.test(a.ended)) return [];
    return [{
      plan,
      checkins: cleanCheckins(a.checkins),
      scoreFrom: ISO.test(a.scoreFrom) ? a.scoreFrom : plan.start,
      sleepFrom: ISO.test(a.sleepFrom) ? a.sleepFrom : null,
      ended: a.ended,
      total: Number.isFinite(a.total) ? a.total : 0,
      best: Number.isFinite(a.best) ? a.best : 0,
    }];
  });
}

// Zapis z dowolnej wersji aplikacji → bieżący format. Złe pola wracają do domyślnych, dobre zostają.
export function normalize(s, now = new Date()) {
  const d = defaults(now);
  if (!s || typeof s !== 'object' || Array.isArray(s)) return d;
  const out = { ...d, ...s };
  delete out.snooze; // drzemka usunięta (decyzja użytkownika): stare zapisy bez znaczenia
  delete out.snoozeUntil;
  delete out.keepScreen;
  delete out.armedFor;
  const plan = cleanPlan(s.plan, d.plan);
  out.plan = plan || d.plan;
  out.planActive = !!plan && s.planActive === true; // uszkodzony plan: ekran planu, ale wpisy zostają
  out.checkins = cleanCheckins(s.checkins);
  out.archive = cleanArchive(s.archive);
  out.lang = LANGS.includes(s.lang) ? s.lang : DEFAULT_LANG;
  out.scoreFrom = ISO.test(s.scoreFrom) ? s.scoreFrom : out.plan.start;
  out.sleepFrom = ISO.test(s.sleepFrom) ? s.sleepFrom : null;
  out.bedAt = Number.isFinite(s.bedAt) ? s.bedAt : null;
  out.bestEver = Number.isFinite(s.bestEver) ? s.bestEver : 0;
  if (!Number.isFinite(out.volume) || out.volume <= 0 || out.volume > 1) out.volume = d.volume;
  if (!Number.isFinite(out.maxRing) || out.maxRing <= 0) out.maxRing = d.maxRing;
  if (typeof out.fade !== 'boolean') out.fade = d.fade;
  if (typeof out.sound !== 'string') out.sound = d.sound;
  if (typeof out.engine !== 'string') out.engine = d.engine;
  out.version = STORE_VERSION;
  return out;
}

// Koniec planu (albo nowy plan): wpisy bieżącego planu przechodzą do archiwum z wynikiem, nic nie jest kasowane.
// Zwraca wpis archiwum albo null, gdy plan nie miał wpisów.
export function archiveCurrent(s, todayIso) {
  const checkins = s.checkins || {};
  s.checkins = {};
  if (!Object.keys(checkins).length) return null;
  const sc = scorePlan(s.plan, checkins, todayIso, s.scoreFrom, s.sleepFrom);
  const entry = { plan: { ...s.plan }, checkins, scoreFrom: s.scoreFrom, sleepFrom: s.sleepFrom, ended: todayIso, total: sc.total, best: sc.best };
  s.archive = [...(s.archive || []), entry];
  s.bestEver = Math.max(s.bestEver || 0, sc.best);
  return entry;
}

// Czy zapis ma dane, których szkoda (wpisy albo zakończone plany).
export const hasProgress = (s) => !!s && (Object.keys(s.checkins || {}).length > 0 || (s.archive || []).length > 0);

let loadNote = null; // co się stało przy wczytaniu (do dziennika i komunikatu): 'broken' | 'imported:<ścieżka>'
export const takeLoadNote = () => { const n = loadNote; loadNote = null; return n; };

export function load() {
  const raw = localStorage.getItem(KEY);
  if (raw === null) {
    // Pusta wersja (np. główna po testach na podglądzie): przenieś dane z innej ścieżki tej samej strony.
    const other = findOtherData();
    if (other) {
      loadNote = `imported:${other.key}`;
      return normalize(other.data);
    }
    return defaults();
  }
  try {
    return normalize(JSON.parse(raw));
  } catch {
    // Nieczytelny zapis: zachowaj go, zanim zapis domyślnych ustawień go nadpisze.
    try { localStorage.setItem(`${KEY}-broken-${Date.now()}`, raw); } catch { /* brak miejsca */ }
    loadNote = 'broken';
    return defaults();
  }
}

// Dane z innej ścieżki tej samej strony (np. /preview/app/), z największą liczbą wpisów.
export function findOtherData() {
  let best = null;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (!key || key === KEY || !/^dawnshift:.*settings$/.test(key)) continue;
    try {
      const data = normalize(JSON.parse(localStorage.getItem(key)));
      // Najnowsze dane (czas zapisu, a w starych zapisach ostatni dzień z wpisem), nie największe.
      const when = `${Number.isFinite(data.savedAt) ? new Date(data.savedAt).toISOString() : ''}|${lastEntryDay(data)}`;
      if (hasProgress(data) && (!best || when > best.when)) best = { key, data, when };
    } catch { /* nieczytelne: pomiń */ }
  }
  return best;
}

// Zwraca false, gdy zapis się nie udał (np. brak miejsca): aplikacja pokazuje komunikat, ale działa dalej.
export function save(s) {
  try {
    s.savedAt = Date.now();
    write(s);
    return true;
  } catch {
    // brak miejsca: usuń stare kopie awaryjne (zostaw najnowszą każdego rodzaju) i spróbuj jeszcze raz
    prune(1);
    try { write(s); return true; } catch { return false; }
  }
}

function write(s) {
  const prev = localStorage.getItem(KEY);
  const today = toISODate(new Date());
  // Raz dziennie: poprzedni stan do kopii (ochrona przed błędem w nowej wersji aplikacji).
  if (prev && localStorage.getItem(`${BACKUP}-date`) !== today) {
    try {
      localStorage.setItem(BACKUP, prev);
      localStorage.setItem(`${BACKUP}-date`, today);
    } catch { /* brak miejsca: kopia niekonieczna */ }
  }
  localStorage.setItem(KEY, JSON.stringify(s));
}

// ---- kopia w pliku ----
export function exportData(s, now = new Date()) {
  return JSON.stringify({ app: 'dawnshift', version: STORE_VERSION, exported: now.toISOString(), settings: s }, null, 1);
}

// Plik kopii → ustawienia (albo wyjątek, gdy to nie kopia Dawnshift). Przyjmuje też surowy zapis ustawień.
export function parseExport(text) {
  const j = JSON.parse(text);
  const s = j && j.app === 'dawnshift' ? j.settings : j;
  if (!s || typeof s !== 'object' || !('plan' in s || 'checkins' in s)) throw new Error('not a Dawnshift backup');
  return normalize(s);
}

// Przed wczytaniem kopii: obecny stan do osobnego klucza (można wrócić).
export function backupBeforeImport() {
  const prev = localStorage.getItem(KEY);
  if (prev) localStorage.setItem(`${KEY}-before-import-${Date.now()}`, prev);
  prune(2);
}

// Kopie awaryjne (…-before-import-*, …-broken-*): zostaw `keep` najnowszych każdego rodzaju.
function prune(keep) {
  for (const kind of ['before-import', 'broken']) {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k?.startsWith(`${KEY}-${kind}-`)) keys.push(k);
    }
    keys.sort((a, b) => Number(a.split('-').at(-1)) - Number(b.split('-').at(-1)));
    keys.slice(0, Math.max(0, keys.length - keep)).forEach((k) => localStorage.removeItem(k));
  }
}

// ---- dziennik ----
const LOG = `${PREFIX}log`;
export function log(text) {
  const t = new Date().toLocaleString('pl-PL', { hour12: false });
  try {
    localStorage.setItem(LOG, ((localStorage.getItem(LOG) || '') + `${t} ${text}\n`).slice(-30000));
  } catch { /* brak miejsca: dziennik nie może zatrzymać budzika */ }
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
