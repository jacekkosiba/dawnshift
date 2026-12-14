import * as S from './schedule.js';
import { planChartSVG } from './chart.js';
import { scorePlan, canCheckIn, sleepGoalOf, SLEEP_GOAL_MIN, SLEEP_GOAL_MAX, SLEEP_GOAL_STEP, STREAK_LEN, STREAK_MULT, RESET_AFTER_MISSES } from './score.js';
import { SOUNDS, SAMPLE_RATE, soundCycle, mixdown, normalize, buildRing, renderRing } from './sounds.js';
import { encodeWav } from './wav.js';
import { ENGINES } from './engines.js';
import { t, tHTML, setLang, getLang, locale, applyStatic } from './i18n.js';
import * as store from './store.js';
import { icon, applyIcons } from './icons.js';

// Model: uruchomiony plan = włączony budzik. Po każdym dzwonieniu budzik sam ustawia się na następny dzień.
// iPadOS wymaga dotknięcia, żeby włączyć dźwięk: każde dotknięcie ekranu włącza budzik, jeśli nie działa.

const $ = (id) => document.getElementById(id);
const CUSTOM_MAX_SECONDS = 300;
const CUSTOM_MAX_BYTES = 40 * 1024 * 1024;
const HISTORY_SHORT = 7;
const BED_PREFILL_MS = 18 * 3600000; // „Idę spać” podpowiada godzinę snu, gdy było najwyżej 18 h przed celem dnia
const BED_KEEP_MS = 6 * 3600000; // ponowne „Idę spać” w ciągu 6 h (np. wyjście z ekranu nocnego w nocy) nie nadpisuje godziny
const BED_SHOWN_MS = 12 * 3600000; // „Poszedłeś spać o …” na karcie Dziś

let settings = store.load();
setLang(settings.lang);
let draft = null; // edytowany plan na ekranie planu (zapisywany dopiero przyciskiem)
let custom = null; // { name, cycle }
let engine = null;
let engineId = null;
const engines = {}; // jeden obiekt na silnik: słuchacze zdarzeń na <audio> dodawane raz
let wakeLock = null;
let wakeLockPending = false;
let wakeLockFailedAt = 0; // po odmowie ponawiamy najwyżej co 30 s (albo przy dotknięciu)
let wakeLockState = ''; // do dziennika tylko zmiany stanu
let ringStartedAt = 0;
let editToday = false; // „Zmień” dzisiejszy wpis
let editDay = null; // dzień, dla którego kliknięto „Zmień” (po północy edycja wygasa)
let wokeTouched = false; // użytkownik ruszył pole godziny: render go już nie nadpisuje
let bedTouched = false; // to samo dla pola godziny snu
let needsRestart = false; // zmiana ustawień czeka na ponowne włączenie budzika (następne dotknięcie)
let problem = null; // { key, params } bieżącego komunikatu (do przetłumaczenia po zmianie języka)
let problemSeq = 0; // licznik komunikatów: odroczone odświeżenie nie chowa nowego komunikatu
let deferring = false; // dotknięcie w toku: bez zmian układu do kliknięcia
let tab = 'today'; // karta dashboardu

// ---------- pomocnicze ----------
const pad = (n) => String(n).padStart(2, '0');
const toInput = (hm) => { const m = S.parseHM(hm); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const fromInput = (v) => S.formatHM(S.parseHM(v));
const hm = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;
const minutesOf = (d) => d.getHours() * 60 + d.getMinutes();
const num = (x) => {
  const r = Math.round(x * 10) / 10;
  const s = Number.isInteger(r) ? String(r) : r.toFixed(1);
  return getLang() === 'pl' ? s.replace('.', ',') : s;
};
const shortDate = (iso) => S.fromISODate(iso).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
const longDate = (iso) => S.fromISODate(iso).toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long' });
const todayIso = () => S.toISODate(new Date());
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const dur = (m) => t('dur', { m: Math.round(m) });
const score = (today = todayIso()) => scorePlan(settings.plan, settings.checkins, today, settings.scoreFrom, settings.sleepFrom);
const recentBed = (ms) => (settings.bedAt && Date.now() - settings.bedAt > 0 && Date.now() - settings.bedAt <= ms ? new Date(settings.bedAt) : null);
// „Idę spać” z nocy przed dzisiejszą pobudką: przed celem dnia i najwyżej 18 h przed nim (nie dzisiejszy wieczór).
function bedForMorning(targetMin, now = new Date()) {
  if (!settings.bedAt) return null;
  const target = new Date(now);
  target.setHours(Math.floor(targetMin / 60), targetMin % 60, 0, 0);
  const before = target - settings.bedAt;
  return before > 0 && before <= BED_PREFILL_MS ? new Date(settings.bedAt) : null;
}
const chartLabels = () => ({ day: (n) => t('chartDay', { n }), daily: t('chartDaily') });

function relDay(d, now = new Date()) {
  const diff = S.daysBetween(S.toISODate(now), S.toISODate(d));
  return diff === 0 ? t('today') : diff === 1 ? t('tomorrow') : longDate(S.toISODate(d));
}
function countdown(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m >= 60 ? t('inHM', { h: Math.floor(m / 60), m: m % 60 }) : t('inM', { m });
}
function log(text) {
  store.log(text);
  if ($('log').offsetParent) $('log').textContent = store.readLog();
}
const save = () => {
  if (!store.save(settings)) showProblem('p_saveFailed');
};
const alarmActive = () => !!engine?.isActive();

// ---------- budzik ----------
const hooks = {
  onEvent: (text) => log(text),
  onProblem: (key, params) => { log(`PROBLEM: ${t(key, params, 'pl')}`); showProblem(key, params); },
  onChange: () => { if (!deferring) renderStatus(); updateWakeLock(); },
};
function ensureEngine() {
  if (engine && engineId === settings.engine) return engine;
  engine?.stop();
  const def = ENGINES.find((e) => e.id === settings.engine) || ENGINES[0];
  engine = engines[def.id] ??= def.make($('player'), hooks);
  engineId = def.id;
  return engine;
}

function currentCycle() {
  if (settings.sound === 'custom' && custom) return custom.cycle;
  return soundCycle(settings.sound === 'custom' ? 'chime' : settings.sound);
}

// Bez drzemki (decyzja użytkownika): następny alarm zawsze z planu.
const nextAt = () => S.nextAlarm(settings.plan).at;

function setMediaSession(at) {
  if ('mediaSession' in navigator && at) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Dawnshift', artist: t('mediaArtist', { t: hm(at) }) });
}

// Włącz budzik na najbliższy alarm. Musi paść w geście (dotknięcie), bo iOS inaczej nie puści dźwięku.
function turnOn({ deferRender = false } = {}) {
  if (!settings.planActive || engine?.ringing) return;
  needsRestart = false;
  if (!deferRender) hideProblem();
  const at = nextAt();
  const ring = buildRing(currentCycle(), SAMPLE_RATE, settings.volume, settings.fade);
  ensureEngine().arm(at, ring, { maxRingMin: settings.maxRing });
  log(`BUDZIK WŁĄCZONY na ${at.toLocaleString('pl-PL')} (silnik ${engineId}, dźwięk ${settings.sound}, głośność ${Math.round(settings.volume * 100)}%)`);
  setMediaSession(at);
  updateWakeLock();
  if (!deferRender) render();
}

function turnOff(reason) {
  engine?.stop();
  $('ringing').hidden = true;
  ringStartedAt = 0;
  log(`BUDZIK WYŁĄCZONY (${reason})`);
  updateWakeLock();
  render();
}

// Po dzwonieniu: cisza do następnego alarmu (bez gestu: dźwięk już gra).
function afterRing(reason) {
  $('ringing').hidden = true;
  showTab('today'); // rano: karta z wpisem pobudki
  ringStartedAt = 0;
  const at = S.nextAlarm(settings.plan).at;
  engine?.next(at);
  log(`KONIEC DZWONIENIA (${reason}), następny alarm ${at.toLocaleString('pl-PL')}`);
  setMediaSession(at);
  render();
}

// Zmiana ustawień: włącz od nowa z nowym dźwiękiem/planem (handler zmiany to gest).
function changed() {
  save();
  if (settings.planActive && !engine?.ringing) turnOn();
  else {
    if (engine?.ringing) needsRestart = true; // po dzwonieniu: następne dotknięcie włączy z nowymi ustawieniami
    render();
  }
}

function showRingOverlay() {
  const d = S.planDay(settings.plan, todayIso());
  $('ringTime').textContent = hm(new Date());
  $('ringDay').textContent = d.days ? (d.done ? cap(t('goalReached')) : d.index === 0 ? t('dayStart') : t('ringDay', { i: d.index, n: d.days })) : '';
  askUp(false);
}

// Wyłączenie w dwóch krokach: „Wstaję!” → „Tak, na pewno wstałem!” (przycisk w innym miejscu, aktywny po 1 s,
// żeby zaspane podwójne dotknięcie nie wyłączyło budzika). Bez potwierdzenia przez 30 s wraca do pierwszego kroku.
let upTimers = [];
function askUp(ask) {
  upTimers.forEach(clearTimeout);
  upTimers = [];
  $('upBtn').hidden = ask;
  $('confirmBox').hidden = !ask;
  $('confirmUpBtn').disabled = ask;
  if (ask) {
    upTimers.push(setTimeout(() => { $('confirmUpBtn').disabled = false; }, 1000));
    upTimers.push(setTimeout(() => askUp(false), 30000));
  }
}

function tick() {
  const now = Date.now();
  const r = engine?.tick(now);
  if (r === 'missed') { afterRing('alarm przepadł: JS spał'); return; }
  if (r === 'ring') {
    ringStartedAt = now;
    log('DZWONI');
    showRingOverlay();
    showTab('today');
    $('night').hidden = true;
    $('ringing').hidden = false;
  }
  if (engine?.ringing && now - ringStartedAt > settings.maxRing * 60000) afterRing(`dzwonił ${settings.maxRing} min`);
  renderNight();
  // system mógł zwolnić blokadę: poproś ponownie (po odmowie najwyżej co 30 s); po końcu planu zwolnij
  if ((wantWakeLock() && !wakeLock && now - wakeLockFailedAt > 30000) || (!wantWakeLock() && wakeLock)) updateWakeLock();
}

// Plan trwa = ekran nie gaśnie (zablokowany iPad przy grającym YouTube usypia stronę i alarm by nie zadzwonił).
const wantWakeLock = () => settings.planActive && document.visibilityState === 'visible';
function wakeLockLog(state) {
  if (state === wakeLockState) return;
  wakeLockState = state;
  log(`blokada wygaszania: ${state}`);
}
async function updateWakeLock() {
  if (wantWakeLock() && !wakeLock && !wakeLockPending) {
    if (!('wakeLock' in navigator)) {
      if (wakeLockState !== 'brak API') { wakeLockLog('brak API'); showProblem('p_screenLock'); }
      return;
    }
    if (Date.now() - wakeLockFailedAt < 1000) return; // seria dotknięć: jedna prośba
    wakeLockPending = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { if (wakeLock === lock) { wakeLock = null; wakeLockLog('zwolniona'); } });
      wakeLock = lock;
      if (problem?.key === 'p_screenLock') hideProblem();
      wakeLockLog('włączona');
    } catch (e) {
      wakeLockFailedAt = Date.now();
      if (!wakeLockState.startsWith('odmowa')) showProblem('p_screenLock');
      wakeLockLog(`odmowa ${e?.name}`);
    }
    wakeLockPending = false;
  }
  if (!wantWakeLock() && wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

// ---------- widok: wspólne ----------
function showProblem(key, params, { translateOnly = false } = {}) {
  problem = { key, params };
  if (!translateOnly) problemSeq++;
  $('problemText').textContent = t(key, params);
  $('problem').hidden = false;
}
function hideProblem() { problem = null; $('problem').hidden = true; }

function render() {
  const onSetup = !settings.planActive || draft;
  $('setup').hidden = !onSetup;
  $('dashboard').hidden = onSetup;
  renderStatus();
  try {
    if (onSetup) renderSetup(); else renderDashboard();
  } catch (e) {
    // Uszkodzony plan nie może zablokować aplikacji: przejdź do ekranu planu (bez nadpisywania zapisanego planu).
    log(`błąd widoku: ${e?.message || e}`);
    if (!draft) {
      draft = S.isValidPlan(settings.plan) ? { ...settings.plan } : store.defaults().plan;
      fillSetup();
      render();
    }
  }
}

function planTableHTML(rows, markIso) {
  return rows.map((p) => `<tr${p.iso === markIso ? ' class="now"' : ''}><td>${p.index}</td><td>${esc(shortDate(p.iso))}</td><td>${S.formatHM(p.minutes)}</td></tr>`).join('');
}

function applyLanguage() {
  setLang(settings.lang);
  document.documentElement.lang = settings.lang;
  applyStatic(document);
  document.querySelectorAll('[data-lang]').forEach((b) => b.classList.toggle('on', b.dataset.lang === settings.lang));
  fillSounds();
  $('engine').innerHTML = ENGINES.map((e) => `<option value="${e.id}">${esc(t(`engine_${e.id}`))}</option>`).join('');
  $('engine').value = settings.engine;
  if (problem) showProblem(problem.key, problem.params, { translateOnly: true });
  if (engine?.ringing) showRingOverlay();
  if (alarmActive()) setMediaSession(engine.at);
}

// ---------- ekran planu ----------
function openSetup(plan) {
  draft = { ...plan };
  fillSetup();
  render();
}

function fillSetup() {
  $('from').value = toInput(draft.from);
  $('to').value = toInput(draft.to);
  $('start').value = draft.start;
}

function renderSetup() {
  const p = draft || { ...settings.plan };
  draft = p;
  const editing = settings.planActive;
  $('setupTitle').textContent = t(editing ? 'changePlan' : 'newPlan');
  $('savePlan').textContent = t(editing ? 'savePlan' : 'startPlan');
  $('cancelEdit').hidden = !editing;
  $('fromCaption').textContent = t(editing ? 'fromStart' : 'fromNow');
  $('start').min = editing ? '' : todayIso();

  const delta = S.planDelta(p);
  const days = S.planDays(p);
  const fixed = delta === 0;
  const step = S.effectiveStep(p);
  const diff = Math.abs(delta);
  $('step').textContent = fixed ? '–' : num(step);
  $('days').textContent = fixed ? '–' : String(days);
  $('daysNote').textContent = t('daysWord', { n: fixed ? 2 : days });
  // Granice: krok od diff/365 (najdłuższy plan) do diff (jeden dzień).
  $('setup').querySelector('[data-step="-1"]').disabled = fixed || step <= diff / S.MAX_DAYS + 1e-9;
  $('setup').querySelector('[data-step="1"]').disabled = fixed || step >= S.maxStep(p) - 1e-9;
  $('setup').querySelector('[data-days="-1"]').disabled = fixed || days <= 1;
  $('setup').querySelector('[data-days="1"]').disabled = fixed || days >= Math.min(S.MAX_DAYS, diff);
  $('sleepGoal').textContent = dur(sleepGoalOf(p));
  $('setup').querySelector('[data-sleep="-1"]').disabled = sleepGoalOf(p) <= SLEEP_GOAL_MIN;
  $('setup').querySelector('[data-sleep="1"]').disabled = sleepGoalOf(p) >= SLEEP_GOAL_MAX;

  if (S.crossesMidnight(p)) {
    $('summary').textContent = t('crossesMidnight');
    $('savePlan').disabled = true;
    $('setupChart').innerHTML = '';
    $('planTable').innerHTML = '';
    return;
  }
  $('savePlan').disabled = false;
  $('setupChart').innerHTML = planChartSVG(p, null, chartLabels());
  $('summary').innerHTML = fixed
    ? tHTML('summaryFixed', { to: p.to, date: shortDate(p.start) })
    : tHTML('summary', { from: p.from, to: p.to, step: num(step), dir: t(delta < 0 ? 'earlier' : 'later'), date: longDate(S.planEndDate(p)), after: t('afterDays', { n: days }) });
  // Tabela (do 366 wierszy) tylko, gdy jest rozwinięta: przytrzymanie − / + nie przycina.
  $('planTable').innerHTML = $('planDetails').open ? planTableHTML(S.planList(p)) : '';
}

// Krok −/+ : do najbliższej pełnej minuty w danym kierunku, w granicach planu.
function nudgeStep(dir) {
  const eff = S.effectiveStep(draft);
  const diff = Math.abs(S.planDelta(draft));
  const next = dir < 0 ? Math.ceil(eff - 1e-9) - 1 : Math.floor(eff + 1e-9) + 1;
  draft.step = Math.min(S.maxStep(draft), Math.max(diff / S.MAX_DAYS, next));
  render();
}

function nudgeDays(dir) {
  const diff = Math.abs(S.planDelta(draft));
  const days = Math.min(Math.min(S.MAX_DAYS, diff), Math.max(1, S.planDays(draft) + dir));
  draft.step = S.stepForDays(draft, days);
  render();
}

function nudgeSleep(dir) {
  draft.sleep = Math.min(SLEEP_GOAL_MAX, Math.max(SLEEP_GOAL_MIN, sleepGoalOf(draft) + dir * SLEEP_GOAL_STEP));
  render();
}

function savePlan() {
  const wasActive = settings.planActive;
  // Ekran planu mógł być otwarty kilka dni: nowy plan nie startuje w przeszłości.
  if (!wasActive && draft.start < todayIso()) draft.start = S.addDays(todayIso(), 1);
  draft.step = S.effectiveStep(draft);
  if (wasActive) {
    // Zmiana planu: wpisy zostają (dni sprzed nowego startu też), rekord zostaje.
    settings.bestEver = Math.max(settings.bestEver || 0, score().best);
  } else {
    // Nowy plan: ewentualne wpisy poprzedniego idą do archiwum (nic nie jest kasowane).
    store.archiveCurrent(settings, todayIso());
    settings.scoreFrom = draft.start;
    settings.sleepFrom = draft.start;
  }
  settings.plan = { ...draft };
  settings.planActive = true;
  draft = null;
  editToday = false;
  showTab('today');
  save();
  log(`PLAN ${wasActive ? 'zmieniony' : 'uruchomiony'}: ${settings.plan.from} → ${settings.plan.to}, ${num(settings.plan.step)} min/dzień, start ${settings.plan.start}, sen ${dur(sleepGoalOf(settings.plan))}`);
  if (!engine?.ringing) turnOn(); // przycisk = gest, więc od razu włączamy budzik
  else render();
}

// ---------- dashboard ----------
function renderStatus() {
  $('status').hidden = !settings.planActive;
  if (!settings.planActive) return;
  const on = alarmActive() || !!engine?.ringing;
  $('alarmOnBox').hidden = !on;
  $('alarmOffBox').hidden = on;
  // Pasek menu: godzina włączonego budzika albo miganie „wyłączony”, jak zegar w rogu ekranu Maca.
  $('status').classList.toggle('off', !on);
  $('statusText').textContent = on ? hm(engine.at || nextAt()) : t('alarmOffShort');
}

// ---------- ekran nocny ----------
function renderNight() {
  if ($('night').hidden) return;
  $('nightTime').textContent = hm(new Date());
  const on = alarmActive();
  $('nightAlarm').textContent = on ? t('nightAlarm', { t: hm(engine.at || nextAt()) }) : t('alarmOffShort');
  $('nightAlarm').classList.toggle('off', !on);
}
function showNight(show) {
  $('night').hidden = !show;
  log(show ? 'ekran nocny' : 'ekran nocny: koniec');
  renderNight();
}

function showTab(name) {
  tab = name;
  if (name === 'sound' && $('advanced').open) $('log').textContent = store.readLog();
  document.querySelectorAll('[data-card]').forEach((c) => { c.hidden = c.dataset.card !== name; });
  document.querySelectorAll('[data-tab]').forEach((b) => b.classList.toggle('on', b.dataset.tab === name));
}

function renderDashboard() {
  const now = new Date();
  const plan = settings.plan;
  const nextDate = alarmActive() && engine.at ? engine.at : nextAt();
  const next = { at: nextDate, iso: S.toISODate(nextDate) };

  $('nextTime').textContent = hm(next.at);
  $('nextWhen').textContent = `${relDay(next.at, now)}, ${countdown(next.at - now)}`;
  $('bedtime').textContent = t('bedtime', { t: S.formatHM(S.bedtimeFor(plan, next.iso)) });
  const bed = recentBed(BED_SHOWN_MS);
  $('bedSaved').hidden = !bed;
  if (bed) $('bedSaved').textContent = t('bedSaved', { t: hm(bed) });
  renderStatus();

  const d = S.planDay(plan, next.iso);
  const before = S.toISODate(now) < plan.start;
  const delta = S.planDelta(plan);
  if (!d.days) {
    $('dayNo').innerHTML = icon('inf');
    $('dayOf').textContent = t('fixedTime');
  } else if (before) {
    $('dayNo').textContent = '–';
    $('dayOf').textContent = t('planStarts', { date: shortDate(plan.start) });
  } else {
    $('dayNo').textContent = d.index === 0 ? t('dayStart') : String(d.index);
    $('dayOf').textContent = d.done ? t('goalReached') : d.index === 0 ? t('daysToGoal', { n: d.days }) : t('ofN', { n: d.days });
  }
  $('miniDay').innerHTML = $('dayNo').innerHTML;
  $('progressFill').style.width = `${d.days ? (100 * d.index) / d.days : 100}%`;
  $('statFrom').textContent = plan.from;
  $('statNow').textContent = S.formatHM(d.minutes);
  $('statTo').textContent = plan.to;
  $('statStep').textContent = delta ? `${delta < 0 ? '−' : '+'}${num(S.effectiveStep(plan))} min` : '0 min';
  $('dashChart').innerHTML = planChartSVG(plan, d.days ? d.index : null, chartLabels());
  $('dashSummary').textContent = !d.days ? t('dashFixed', { t: plan.to })
    : d.done ? t('dashDone', { t: plan.to })
    : t('dashEnds', { date: longDate(S.planEndDate(plan)), t: plan.to });
  const rows = [];
  for (let i = 0; i < 5; i++) {
    const iso = S.addDays(next.iso, i);
    rows.push({ iso, ...S.planDay(plan, iso) });
  }
  $('upcoming').innerHTML = planTableHTML(rows, next.iso);
  $('volumeVal').textContent = `${Math.round(settings.volume * 100)}%`;
  // Punkty osobno: błąd w nich nie może zablokować budzika.
  try { renderScore(now); } catch (e) { log(`błąd punktów: ${e?.message || e}`); }
}

// ---------- punkty i historia ----------
function pointsText(x) {
  const parts = [];
  if (x.base) parts.push(`+${x.base}${x.multiplier > 1 ? ` ×${x.multiplier}` : ''}`);
  if (x.bonus) parts.push(`+${x.bonus}`);
  if (x.reset) parts.push(`${icon('arrow')} 0`);
  return parts.join(' ') || '0';
}

const streakText = (n) => (n >= STREAK_LEN ? `${n} ×${STREAK_MULT}` : `${n}/${STREAK_LEN}`);

// Komórka „Sen” w historii: czas snu i ocena; puste, gdy sen jeszcze się nie liczył.
function sleepCell(x) {
  if (!x.sleepTier) return '';
  const name = esc(t(`sleep_${x.sleepTier.id}`));
  return x.sleep === null ? `<span class="sub">${name}</span>` : `${esc(dur(x.sleep))}<span class="sub">${name}</span>`;
}

// Linia dnia: „Wstałeś 7:02 · Idealnie +100 · Sen 7 h 55 min · Wyspany +50 · Seria 3/5” (tylko liczby i słownik).
function dayLine(x, streak) {
  const parts = [`${esc(t('entryWake', { t: S.formatHM(x.wake) }))} · ${esc(t(`tier_${x.tier.id}`))} +${x.tier.points}`];
  if (x.sleepTier) {
    const name = esc(t(`sleep_${x.sleepTier.id}`));
    parts.push(x.sleep === null ? name : `${esc(t('entrySleep', { d: dur(x.sleep) }))} · ${name} +${x.sleepTier.points}`);
  }
  if (x.ideal) parts.push(esc(t('entryStreak', { s: streakText(streak) })));
  if (x.bonus) parts.push(`${icon('trophy')} +${x.bonus}`);
  if (x.reset) parts.push(`${icon('arrow')} 0`);
  return parts.join(' · ');
}

function historyRowsHTML(days) {
  const head = `<tr><th>${esc(t('histDate'))}</th><th>${esc(t('histTarget'))}</th><th>${esc(t('histWoke'))}</th><th></th><th>${esc(t('histSleep'))}</th><th>${esc(t('histPoints'))}</th></tr>`;
  return head + days.map((x) => {
    const miss = x.tier.id === 'miss' || x.tier.id === 'none';
    return `<tr${miss ? ' class="miss"' : ''}><td>${esc(shortDate(x.iso))}</td><td>${S.formatHM(x.target)}</td>`
      + `<td>${x.wake === null ? '–' : S.formatHM(x.wake)}</td><td>${esc(t(`tier_${x.tier.id}`))}</td><td class="sleep">${sleepCell(x)}</td><td class="pts">${pointsText(x)}</td></tr>`;
  }).join('');
}

function renderScore(now = new Date()) {
  const plan = settings.plan;
  const today = S.toISODate(now);
  const from = settings.scoreFrom;
  const sc = score(today);
  const entry = settings.checkins[today];

  // Karta poranna: dziś, od 3 h przed celem, dopóki nie ma wpisu (albo „Zmień”).
  const target = entry?.target ?? S.planDay(plan, today).minutes;
  const can = canCheckIn(plan, today, today, from);
  if (editToday && editDay !== today) editToday = false;
  const show = can && (editToday || (!entry && minutesOf(now) >= target - 180));
  $('checkinWin').hidden = !show;
  if (show) {
    $('checkinTarget').textContent = t('checkinTarget', { t: S.formatHM(target) });
    $('checkinCancel').hidden = !editToday;
    // Bieżąca godzina, dopóki użytkownik nie ruszy pola (karta wisi od 3 h przed celem).
    if (!wokeTouched) $('wokeAt').value = toInput(S.formatHM(editToday && entry ? entry.wake : minutesOf(now)));
    // Godzina snu: z „Idę spać” (do 18 h wstecz) albo z poprawianego wpisu; inaczej puste.
    const sleepCounts = !!settings.sleepFrom && today >= settings.sleepFrom;
    $('bedBox').hidden = !sleepCounts;
    $('bedFieldHint').hidden = !sleepCounts;
    if (!bedTouched) {
      const fromBtn = bedForMorning(target, now);
      const bed = editToday && entry ? (Number.isFinite(entry.bed) ? entry.bed : null) : (fromBtn ? minutesOf(fromBtn) : null);
      $('bedIn').value = bed === null ? '' : toInput(S.formatHM(bed));
    }
  } else { wokeTouched = false; bedTouched = false; }
  // rano godzina snu jest już w polu karty porannej, a wieczorna „pora spać” jeszcze nie ma sensu
  if (show) { $('bedSaved').hidden = true; $('bedtime').hidden = true; } else $('bedtime').hidden = false;

  $('scoreTotal').textContent = String(sc.total);
  $('miniScore').textContent = String(sc.total);
  $('miniStreak').textContent = streakText(sc.streak);
  // Pudła na mini-oknie dopiero od 3 z rzędu (ostrzeżenie przed zerowaniem).
  $('miniMissBox').hidden = sc.missRun < 3;
  $('miniMiss').textContent = `${sc.missRun}/${RESET_AFTER_MISSES}`;
  $('scoreStreak').textContent = streakText(sc.streak);
  $('scoreStreakNote').textContent = sc.streak ? t('streakNote', { n: sc.nextMultiplierIn }) : t('streakNoteBase');
  $('scoreMiss').textContent = `${sc.missRun}/${RESET_AFTER_MISSES}`;
  $('scoreBest').textContent = String(Math.max(sc.best, settings.bestEver || 0));
  $('scoreBestNote').textContent = t(settings.bestEver > sc.best ? 'bestPrev' : 'bestThis');

  // Pasek 14 dni: ostatnie dni punktacji do dziś, dalej dni przyszłe.
  const startIso = sc.days[0]?.iso ?? (from > plan.start ? from : plan.start);
  const byIso = Object.fromEntries(sc.days.map((x) => [x.iso, x]));
  const first = S.daysBetween(startIso, today) >= 13 ? S.addDays(today, -13) : startIso;
  const cells = [];
  for (let i = 0; i < 14; i++) {
    const iso = S.addDays(first, i);
    const x = byIso[iso];
    const cls = x ? `${x.tier.id}${x.reset ? ' reset' : ''}` : 'future';
    const m = x && x.multiplier > 1 ? `×${x.multiplier}` : '';
    const moon = x?.sleepTier?.id === 'rested' ? icon('moon') : '';
    cells.push(`<div class="day${iso === today ? ' today' : ''}"><span class="m">${m}</span><span class="box ${cls}"></span><span class="s">${moon}</span><span class="d">${S.fromISODate(iso).getDate()}</span></div>`);
  }
  $('scoreDays').innerHTML = cells.join('');

  const todayDay = byIso[today];
  if (todayDay && todayDay.wake !== null) {
    $('scoreLast').innerHTML = dayLine(todayDay, sc.streak);
    $('changeToday').hidden = editToday;
  } else {
    $('scoreLast').textContent = !sc.days.length ? t('scoreFrom', { date: shortDate(startIso) }) : '';
    $('changeToday').hidden = true;
  }
  const badgeIcon = { run5: 'flame', week: 'star', rested7: 'moon', half: 'chart', goal: 'trophy', keep: 'trophy' };
  $('badges').innerHTML = sc.badges.map((b) => `<span class="badge${b.earned ? ' on' : ''}">${icon(badgeIcon[b.id] || 'star')} ${esc(t(`badge_${b.id}`))}</span>`).join('');

  // Historia: najnowsze dni na górze; krótka lista + wszystkie po rozwinięciu.
  const hist = [...sc.days].reverse();
  $('history').innerHTML = hist.length ? historyRowsHTML(hist.slice(0, HISTORY_SHORT)) : `<tr><td class="empty">${esc(t('noEntries'))}</td></tr>`;
  $('historyMore').hidden = hist.length <= HISTORY_SHORT;
  $('historyAllTable').innerHTML = $('historyMore').open ? historyRowsHTML(hist.slice(HISTORY_SHORT)) : '';
  try { renderPast(); } catch (e) { log(`błąd poprzednich planów: ${e?.message || e}`); }
}

// Poprzednie plany: wynik z chwili zakończenia i historia dni (przebudowa tylko po zmianie, żeby nie zamykać rozwiniętych).
let pastSig = '';
function renderPast() {
  const arch = settings.archive || [];
  const sig = `${arch.length}|${arch.at(-1)?.ended}|${getLang()}`;
  if (sig === pastSig) return;
  pastSig = sig;
  $('pastWin').hidden = !arch.length;
  if (!arch.length) return;
  const sum = arch.reduce((n, a) => n + a.total, 0);
  $('pastTotal').textContent = t('pastTotal', { n: sum, k: arch.length });
  $('pastList').innerHTML = [...arch].reverse().map((a) => {
    const days = scorePlan(a.plan, a.checkins, a.ended, a.scoreFrom, a.sleepFrom).days;
    const first = days[0]?.iso ?? a.plan.start;
    const head = t('pastRow', { d1: shortDate(first), d2: shortDate(a.ended), a: a.plan.from, b: a.plan.to, n: a.total });
    return `<details class="plain past"><summary>${esc(head)}</summary><table class="plan hist">${days.length ? historyRowsHTML([...days].reverse()) : ''}</table></details>`;
  }).join('');
}

// Kopia w pliku: udostępnij (iPad: „Zapisz w Plikach” / iCloud Drive), inaczej pobierz.
async function exportBackup() {
  const name = `dawnshift-${todayIso()}.json`;
  const file = new File([store.exportData(settings)], name, { type: 'application/json' });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); log('kopia: udostępniona'); return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  log('kopia: pobrana');
}

async function importBackup(file) {
  let data;
  try { data = store.parseExport(await file.text()); } catch (e) { showProblem('p_importError'); log(`kopia: zły plik (${e?.message})`); return; }
  // Porównanie: ile wpisów i do kiedy teraz, a ile w pliku (stara kopia nie nadpisze niechcący nowszych danych).
  const day = (s) => (store.lastEntryDay(s) ? shortDate(store.lastEntryDay(s)) : '–');
  const msg = t('confirmImport', { n: store.entryCount(data), d: day(data), m: store.entryCount(settings), e: day(settings) });
  if (!confirm(msg)) return;
  store.backupBeforeImport(); // obecne dane zostają w osobnym kluczu
  engine?.stop();
  store.save(data);
  log(`kopia: wczytana (${store.entryCount(data)} wpisów)`);
  location.reload();
}

function saveCheckin(wake, bed = null) {
  const plan = settings.plan;
  const iso = todayIso();
  if (!canCheckIn(plan, iso, iso, settings.scoreFrom) || !Number.isFinite(wake)) return;
  const old = settings.checkins[iso];
  const target = old?.target ?? S.planDay(plan, iso).minutes;
  const sleepGoal = old?.sleepGoal ?? sleepGoalOf(plan);
  settings.checkins[iso] = Number.isFinite(bed) ? { wake, target, bed, sleepGoal } : { wake, target, sleepGoal };
  if (bedForMorning(target)) settings.bedAt = null; // „Idę spać” z tej nocy wykorzystane; wieczorne zostaje na jutro
  editToday = false;
  wokeTouched = false;
  bedTouched = false;
  save();
  log(`POBUDKA ${iso}: ${S.formatHM(wake)} (cel ${S.formatHM(target)}), sen od ${Number.isFinite(bed) ? S.formatHM(bed) : '–'}`);
  render();
}

// ---------- dźwięk ----------
function fillSoundForm() {
  $('volume').value = settings.volume;
  $('fade').checked = settings.fade;
  $('maxRing').value = String(settings.maxRing);
}

function fillSounds() {
  const opts = SOUNDS.map((s) => `<option value="${s.id}">${esc(t(`sound_${s.id}`))}</option>`);
  if (custom) opts.push(`<option value="custom">${esc(t('own', { name: custom.name }))}</option>`);
  $('sound').innerHTML = opts.join('');
  // Nie zmieniaj settings.sound: własny plik wczytuje się asynchronicznie (zapasowy dźwięk wybiera currentCycle).
  $('sound').value = settings.sound === 'custom' && !custom ? 'chime' : settings.sound;
  $('customName').textContent = custom ? custom.name : '';
  $('customDelete').hidden = !custom;
}

async function decodeCustom(name, data) {
  const ctx = new OfflineAudioContext(1, 1, SAMPLE_RATE);
  const audio = await ctx.decodeAudioData(data.slice(0));
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  let cycle = mixdown(channels);
  if (cycle.length > CUSTOM_MAX_SECONDS * SAMPLE_RATE) cycle = normalize(cycle.slice(0, CUSTOM_MAX_SECONDS * SAMPLE_RATE));
  if (cycle.length < SAMPLE_RATE / 2 || !cycle.some((x) => x !== 0)) throw new Error(t('p_fileEmpty'));
  return { name, cycle };
}

async function loadCustom() {
  try {
    const rec = await store.loadCustomSound();
    if (rec) custom = await decodeCustom(rec.name, rec.data);
  } catch (e) { log(`własny dźwięk: błąd odczytu ${e}`); }
  fillSounds();
}

// Odsłuch przez ten sam silnik byłby ryzykowny (przerwałby ciszę budzika), więc osobny element.
let previewTimer = null;
let previewUrl = null;
function preview() {
  const p = $('previewPlayer');
  clearTimeout(previewTimer);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const samples = renderRing(currentCycle(), SAMPLE_RATE, 6, settings.volume, 0);
  if (engine?.preview(samples, SAMPLE_RATE, 6)) { log('odsłuch przez silnik budzika'); return; }
  previewUrl = URL.createObjectURL(new Blob([encodeWav(SAMPLE_RATE, samples)], { type: 'audio/wav' }));
  p.src = previewUrl;
  p.play().catch((e) => showProblem('p_cantPlay', { err: e?.name }));
  previewTimer = setTimeout(() => p.pause(), 6000);
}

// ---------- zdarzenia ----------
// Przycisk − / + : dotknięcie = jeden krok, przytrzymanie = powtarzanie.
function holdRepeat(btn, fn) {
  let t1 = null, t2 = null;
  const stop = () => { clearTimeout(t1); clearInterval(t2); };
  btn.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary || btn.disabled) return;
    e.preventDefault();
    stop();
    try { btn.setPointerCapture(e.pointerId); } catch { /* brak obsługi */ }
    fn();
    t1 = setTimeout(() => { t2 = setInterval(() => { if (btn.disabled) stop(); else fn(); }, 120); }, 450);
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, stop);
  // VoiceOver i klawiatura wysyłają sam 'click' (detail 0), bez zdarzeń wskaźnika.
  btn.addEventListener('click', (e) => { if (e.detail === 0) fn(); });
}

function bindSetup() {
  const onTime = (id, key) => $(id).addEventListener('change', () => {
    if (!$(id).value) { fillSetup(); return; } // „Wyczyść” w iOS: przywróć wartość
    draft[key] = fromInput($(id).value);
    render();
  });
  onTime('from', 'from');
  onTime('to', 'to');
  $('start').addEventListener('change', () => {
    if ($('start').value) { draft.start = $('start').value; render(); } else fillSetup();
  });
  $('planDetails').addEventListener('toggle', render);
  document.querySelectorAll('[data-step]').forEach((b) => holdRepeat(b, () => nudgeStep(Number(b.dataset.step))));
  document.querySelectorAll('[data-days]').forEach((b) => holdRepeat(b, () => nudgeDays(Number(b.dataset.days))));
  document.querySelectorAll('[data-sleep]').forEach((b) => holdRepeat(b, () => nudgeSleep(Number(b.dataset.sleep))));
  $('savePlan').addEventListener('click', savePlan);
  $('cancelEdit').addEventListener('click', () => { draft = null; render(); });
}

function bindDashboard() {
  $('editPlan').addEventListener('click', () => openSetup(settings.plan));
  $('endPlan').addEventListener('click', () => {
    if (!confirm(t('confirmEnd'))) return;
    turnOff('koniec planu');
    $('night').hidden = true;
    const a = store.archiveCurrent(settings, todayIso()); // punkty i historia zostają w „Poprzednich planach”
    if (a) log(`PLAN ZAKOŃCZONY: ${a.total} pkt, ${Object.keys(a.checkins).length} wpisów → archiwum`);
    settings.planActive = false;
    editToday = false;
    save();
    updateWakeLock();
    openSetup({ ...settings.plan, start: S.addDays(todayIso(), 1) });
  });
  $('upBtn').addEventListener('click', () => { log('„Wstaję!”'); askUp(true); });
  $('confirmUpBtn').addEventListener('click', () => { askUp(false); afterRing('wstałem, potwierdzone'); });

  $('wokeSave').addEventListener('click', () => {
    if (!$('wokeAt').value) { $('wokeAt').focus(); return; }
    const bed = !$('bedBox').hidden && $('bedIn').value ? S.parseHM(fromInput($('bedIn').value)) : null;
    saveCheckin(S.parseHM(fromInput($('wokeAt').value)), bed);
  });
  for (const ev of ['focus', 'input', 'change']) {
    $('wokeAt').addEventListener(ev, () => { wokeTouched = true; });
    $('bedIn').addEventListener(ev, () => { bedTouched = true; });
  }
  $('checkinCancel').addEventListener('click', () => { editToday = false; wokeTouched = false; bedTouched = false; render(); });
  $('changeToday').addEventListener('click', () => {
    editToday = true;
    editDay = todayIso();
    wokeTouched = false;
    bedTouched = false;
    showTab('today');
    render();
    window.scrollTo(0, 0);
  });
  $('historyMore').addEventListener('toggle', render);
  $('backupSave').addEventListener('click', exportBackup);
  $('backupFile').addEventListener('change', () => {
    const f = $('backupFile').files[0];
    $('backupFile').value = '';
    if (f) importBackup(f);
  });
  // „Idę spać”: zapamiętaj godzinę snu (rano podpowie się przy wpisie) i pokaż ekran nocny.
  $('nightBtn').addEventListener('click', () => {
    // Nie nadpisuj: świeżego „Idę spać” (powrót na ekran nocny w nocy) ani rano, gdy czeka wpis pobudki.
    const today = todayIso();
    const target = settings.checkins[today]?.target ?? S.planDay(settings.plan, today).minutes;
    const morning = canCheckIn(settings.plan, today, today, settings.scoreFrom) && !settings.checkins[today] && minutesOf(new Date()) >= target - 180;
    if (!recentBed(BED_KEEP_MS) && !morning) {
      settings.bedAt = Date.now();
      save();
      log(`IDĘ SPAĆ ${hm(new Date())}`);
    } else log('ekran nocny (godzina snu bez zmian)');
    render();
    showNight(true);
  });
  $('night').addEventListener('click', () => showNight(false));

  $('sound').addEventListener('change', () => { settings.sound = $('sound').value; changed(); });
  $('volume').addEventListener('input', () => { settings.volume = Number($('volume').value); $('volumeVal').textContent = `${Math.round(settings.volume * 100)}%`; });
  $('volume').addEventListener('change', changed);
  $('fade').addEventListener('change', () => { settings.fade = $('fade').checked; changed(); });
  $('maxRing').addEventListener('change', () => { settings.maxRing = Number($('maxRing').value); changed(); });
  $('engine').addEventListener('change', () => { settings.engine = $('engine').value; changed(); });
  $('preview').addEventListener('click', preview);

  $('customFile').addEventListener('change', async () => {
    const file = $('customFile').files[0];
    if (!file) return;
    if (file.size > CUSTOM_MAX_BYTES) {
      showProblem('p_fileTooBig');
      $('customFile').value = '';
      return;
    }
    try {
      const data = await file.arrayBuffer();
      custom = await decodeCustom(file.name, data);
      await store.saveCustomSound(file.name, data);
      settings.sound = 'custom';
      save();
      log(`własny dźwięk: ${file.name}, ${(custom.cycle.length / SAMPLE_RATE).toFixed(1)} s`);
      fillSounds();
      render();
      // Bez gestu nie można włączyć budzika od nowa: nowy dźwięk wejdzie przy następnym dotknięciu ekranu.
      needsRestart = true;
      showProblem('p_rearmSound');
    } catch (e) {
      showProblem('p_fileError', { err: e?.message || e?.name || e });
    }
    $('customFile').value = '';
  });
  $('customDelete').addEventListener('click', () => {
    custom = null;
    if (settings.sound === 'custom') settings.sound = 'chime';
    fillSounds();
    changed(); // przed await: ponowne włączenie musi paść w geście
    store.deleteCustomSound().catch((e) => log(`usuwanie dźwięku: ${e}`));
  });

  $('advanced').addEventListener('toggle', () => { $('log').textContent = store.readLog(); });
  $('logCopy').addEventListener('click', async () => {
    const text = `${navigator.userAgent}\nstandalone: ${navigator.standalone === true}\n\n${store.readLog()}`;
    try { await navigator.clipboard.writeText(text); log('dziennik skopiowany'); } catch { showProblem('p_copy'); }
  });
  $('logClear').addEventListener('click', () => { store.clearLog(); $('log').textContent = ''; });

  // Przyciski na słuchawkach / ekranie blokady nie wyłączają budzika: tylko „Wstaję!” + potwierdzenie na ekranie.
  // W czasie dzwonienia pauza z przycisku wznawia dźwięk.
  if ('mediaSession' in navigator) {
    const press = (what) => () => {
      log(`przycisk: ${what} (ignorowany)`);
      if (engine?.ringing && !alarmActive()) engine.resumeAudio();
    };
    for (const a of ['pause', 'stop']) try { navigator.mediaSession.setActionHandler(a, press(a)); } catch { /* brak obsługi */ }
    try { navigator.mediaSession.setActionHandler('play', () => { log('przycisk: play'); engine?.resumeAudio(); }); } catch { /* brak obsługi */ }
  }
}

// Każde dotknięcie ekranu (gest) włącza budzik, jeśli plan trwa, a dźwięk nie działa
// albo czekają nowe ustawienia. Faza „capture”: zanim zadziała przycisk, w który trafiono.
// Widok odświeżamy dopiero po kliknięciu: przesunięcie układu w trakcie dotknięcia zgubiłoby kliknięcie.
function bindTapToTurnOn() {
  document.addEventListener('pointerdown', () => {
    if (!settings.planActive || draft) return;
    if (!wakeLock) updateWakeLock(); // w geście: blokada wygaszania ekranu
    if (engine?.ringing) { if (!alarmActive()) engine.resumeAudio(); return; }
    if (alarmActive() && !needsRestart) return;
    const seq = problemSeq;
    deferring = true;
    turnOn({ deferRender: true });
    let done = false;
    const later = () => {
      if (done) return;
      done = true;
      deferring = false;
      if (problemSeq === seq) hideProblem(); // stary komunikat znika, nowy (np. play odrzucone) zostaje
      render();
    };
    document.addEventListener('click', later, { once: true });
    document.addEventListener('pointercancel', later, { once: true });
    setTimeout(later, 2000);
  }, true);
}

function bindTabs() {
  document.querySelectorAll('[data-tab]').forEach((b) => b.addEventListener('click', () => { showTab(b.dataset.tab); window.scrollTo(0, 0); render(); }));
  document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => { showTab(b.dataset.goto); window.scrollTo(0, 0); render(); }));
}

function bindLanguage() {
  document.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => {
    if (settings.lang === b.dataset.lang) return;
    settings.lang = b.dataset.lang;
    save();
    applyLanguage();
    render();
  }));
}

// ---------- start ----------
function start() {
  // Co się stało z zapisem przy wczytaniu: przeniesione z podglądu albo nieczytelne (kopia zachowana).
  const note = store.takeLoadNote();
  if (note?.startsWith('imported:')) {
    save(); // od teraz dane są w tej wersji (oryginał zostaje pod starym kluczem)
    log(`DANE PRZENIESIONE z ${note.slice(9)}`);
  } else if (note === 'broken') log('ZAPIS NIECZYTELNY: zachowany jako kopia, start od zera');
  // Prośba o trwały zapis (przeglądarka nie usunie danych przy braku miejsca).
  navigator.storage?.persist?.().then((ok) => log(`trwały zapis: ${ok ? 'tak' : 'nie'}`)).catch(() => {});
  // Sen liczy się od dnia, w którym aplikacja go zna: trwający plan sprzed tej wersji liczy sen od jutra
  // (pierwsza noc z przyciskiem „Idę spać”), żeby aktualizacja nie przerwała serii.
  if (settings.planActive && !settings.sleepFrom) {
    settings.sleepFrom = S.addDays(todayIso(), 1);
    if (settings.sleepFrom < settings.plan.start) settings.sleepFrom = settings.plan.start;
    save();
  }
  if (!settings.planActive) {
    // Nowy plan zaczyna się jutro, chyba że zapisany szkic ma późniejszą datę.
    const tomorrow = S.addDays(todayIso(), 1);
    if (settings.plan.start < tomorrow) settings.plan.start = tomorrow;
    draft = { ...settings.plan };
    fillSetup();
  }
  fillSoundForm();
  applyLanguage();
  bindLanguage();
  bindSetup();
  bindDashboard();
  bindTapToTurnOn();
  bindTabs();
  applyIcons();
  showTab('today');
  render();
  if (note?.startsWith('imported:')) showProblem('p_imported');
  else if (note === 'broken') showProblem('p_broken');
  loadCustom();
  document.addEventListener('visibilitychange', () => {
    log(`widoczność: ${document.visibilityState}`);
    if (document.visibilityState === 'visible') { tick(); render(); updateWakeLock(); }
  });
  let lastBeat = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - lastBeat > 5000 && alarmActive()) log(`JS był wstrzymany ${Math.round((now - lastBeat) / 1000)} s`);
    lastBeat = now;
    tick();
  }, 1000);
  setInterval(() => { if (!draft) render(); }, 15000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => log(`service worker: ${e}`));
  log(`start (${navigator.standalone ? 'ikona' : 'przeglądarka'}, ${settings.lang})`);
}

start();
