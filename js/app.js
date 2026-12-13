import * as S from './schedule.js';
import { planChartSVG } from './chart.js';
import { scorePlan, canCheckIn } from './score.js';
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
const save = () => store.save(settings);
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

// Drzemka (settings.snoozeUntil) przetrwa przeładowanie i ponowne włączenie budzika.
const nextAt = () => (settings.snoozeUntil > Date.now() ? new Date(settings.snoozeUntil) : S.nextAlarm(settings.plan).at);
function setSnooze(ms) {
  if ((settings.snoozeUntil ?? null) === ms) return;
  settings.snoozeUntil = ms;
  save();
}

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
  setSnooze(null);
  log(`BUDZIK WYŁĄCZONY (${reason})`);
  updateWakeLock();
  render();
}

// Po dzwonieniu: cisza do następnego alarmu (bez gestu: dźwięk już gra).
function afterRing(reason) {
  $('ringing').hidden = true;
  showTab('today'); // rano: karta z wpisem pobudki
  ringStartedAt = 0;
  setSnooze(null);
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
  $('snoozeBtn').textContent = t('snoozeN', { n: settings.snooze });
}

function tick() {
  const now = Date.now();
  const r = engine?.tick(now);
  if (r === 'missed') { afterRing('alarm przepadł: JS spał'); return; }
  if (r === 'ring') {
    ringStartedAt = now;
    setSnooze(null);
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

function savePlan() {
  const wasActive = settings.planActive;
  // Ekran planu mógł być otwarty kilka dni: nowy plan nie startuje w przeszłości.
  if (!wasActive && draft.start < todayIso()) draft.start = S.addDays(todayIso(), 1);
  draft.step = S.effectiveStep(draft);
  if (wasActive) {
    // Zmiana planu może przesunąć start: zachowaj dotychczasowy rekord.
    const sc = scorePlan(settings.plan, settings.checkins, todayIso(), settings.scoreFrom);
    settings.bestEver = Math.max(settings.bestEver || 0, sc.best);
  } else {
    settings.scoreFrom = draft.start;
    settings.checkins = {};
  }
  settings.plan = { ...draft };
  settings.planActive = true;
  draft = null;
  editToday = false;
  showTab('today');
  save();
  log(`PLAN ${wasActive ? 'zmieniony' : 'uruchomiony'}: ${settings.plan.from} → ${settings.plan.to}, ${num(settings.plan.step)} min/dzień, start ${settings.plan.start}`);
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
  if (x.penalty) parts.push(`−${x.penalty}`);
  if (x.reset) parts.push(`${icon('arrow')} 0`);
  return parts.join(' ') || '0';
}

function historyRowsHTML(days) {
  const head = `<tr><th>${esc(t('histDate'))}</th><th>${esc(t('histTarget'))}</th><th>${esc(t('histWoke'))}</th><th></th><th>${esc(t('histPoints'))}</th></tr>`;
  return head + days.map((x) => {
    const miss = x.tier.id === 'miss' || x.tier.id === 'none';
    return `<tr${miss ? ' class="miss"' : ''}><td>${esc(shortDate(x.iso))}</td><td>${S.formatHM(x.target)}</td>`
      + `<td>${x.wake === null ? '–' : S.formatHM(x.wake)}</td><td>${esc(t(`tier_${x.tier.id}`))}</td><td class="pts">${pointsText(x)}</td></tr>`;
  }).join('');
}

function renderScore(now = new Date()) {
  const plan = settings.plan;
  const today = S.toISODate(now);
  const from = settings.scoreFrom;
  const sc = scorePlan(plan, settings.checkins, today, from);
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
  } else wokeTouched = false;

  $('scoreTotal').textContent = String(sc.total);
  $('miniScore').textContent = String(sc.total);
  $('miniStreak').textContent = sc.streak ? `${sc.streak}${sc.multiplier > 1 ? ` ×${sc.multiplier}` : ''}` : '–';
  $('scoreStreak').textContent = sc.streak ? t('nDays', { n: sc.streak }) : '–';
  $('scoreStreakNote').textContent = sc.multiplier > 1 ? t('streakNote', { m: sc.multiplier, n: sc.nextMultiplierIn }) : t('streakNoteBase');
  $('scoreMiss').textContent = `${sc.missRun}/5`;
  $('scoreBest').textContent = String(Math.max(sc.best, settings.bestEver || 0));
  $('scoreBestNote').textContent = t(settings.bestEver > sc.best ? 'bestPrev' : 'bestThis');

  // Pasek 14 dni: ostatnie dni punktacji do dziś, dalej dni przyszłe.
  const startIso = from > plan.start ? from : plan.start;
  const byIso = Object.fromEntries(sc.days.map((x) => [x.iso, x]));
  const first = S.daysBetween(startIso, today) >= 13 ? S.addDays(today, -13) : startIso;
  const cells = [];
  for (let i = 0; i < 14; i++) {
    const iso = S.addDays(first, i);
    const x = byIso[iso];
    const cls = x ? `${x.tier.id}${x.reset ? ' reset' : ''}` : 'future';
    const m = x && x.multiplier > 1 ? `×${x.multiplier}` : '';
    cells.push(`<div class="day${iso === today ? ' today' : ''}"><span class="m">${m}</span><span class="box ${cls}"></span><span class="d">${S.fromISODate(iso).getDate()}</span></div>`);
  }
  $('scoreDays').innerHTML = cells.join('');

  const todayDay = byIso[today];
  if (todayDay && todayDay.wake !== null) {
    // pointsText: tylko liczby i ikona, bez danych użytkownika
    $('scoreLast').innerHTML = t('todayEntry', { wake: S.formatHM(todayDay.wake), tier: esc(t(`tier_${todayDay.tier.id}`)), pts: pointsText(todayDay) });
    $('changeToday').hidden = editToday;
  } else {
    $('scoreLast').textContent = !sc.days.length ? t('scoreFrom', { date: shortDate(startIso) }) : '';
    $('changeToday').hidden = true;
  }
  $('badges').innerHTML = sc.badges.map((b) => `<span class="badge${b.earned ? ' on' : ''}">${icon(b.id === 'goal' ? 'trophy' : 'star')} ${esc(t(`badge_${b.id}`))}</span>`).join('');

  // Historia: najnowsze dni na górze; krótka lista + wszystkie po rozwinięciu.
  const hist = [...sc.days].reverse();
  $('history').innerHTML = hist.length ? historyRowsHTML(hist.slice(0, HISTORY_SHORT)) : `<tr><td class="empty">${esc(t('noEntries'))}</td></tr>`;
  $('historyMore').hidden = hist.length <= HISTORY_SHORT;
  $('historyAllTable').innerHTML = $('historyMore').open ? historyRowsHTML(hist.slice(HISTORY_SHORT)) : '';
}

function saveCheckin(wake) {
  const plan = settings.plan;
  const iso = todayIso();
  if (!canCheckIn(plan, iso, iso, settings.scoreFrom) || !Number.isFinite(wake)) return;
  const target = settings.checkins[iso]?.target ?? S.planDay(plan, iso).minutes;
  settings.checkins[iso] = { wake, target };
  editToday = false;
  wokeTouched = false;
  save();
  log(`POBUDKA ${iso}: ${S.formatHM(wake)} (cel ${S.formatHM(target)})`);
  render();
}

// ---------- dźwięk ----------
function fillSoundForm() {
  $('volume').value = settings.volume;
  $('fade').checked = settings.fade;
  $('snooze').value = String(settings.snooze);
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
  $('savePlan').addEventListener('click', savePlan);
  $('cancelEdit').addEventListener('click', () => { draft = null; render(); });
}

function bindDashboard() {
  $('editPlan').addEventListener('click', () => openSetup(settings.plan));
  $('endPlan').addEventListener('click', () => {
    if (!confirm(t('confirmEnd'))) return;
    turnOff('koniec planu');
    $('night').hidden = true;
    const sc = scorePlan(settings.plan, settings.checkins, todayIso(), settings.scoreFrom);
    settings.bestEver = Math.max(settings.bestEver || 0, sc.best);
    settings.checkins = {}; // punkty należą do planu; rekord zostaje
    settings.planActive = false;
    editToday = false;
    save();
    updateWakeLock();
    openSetup({ ...settings.plan, start: S.addDays(todayIso(), 1) });
  });
  $('stopBtn').addEventListener('click', () => afterRing('wyłączony'));
  $('snoozeBtn').addEventListener('click', () => {
    const at = new Date(Date.now() + settings.snooze * 60000);
    $('ringing').hidden = true;
    ringStartedAt = 0;
    engine.next(at);
    setSnooze(at.getTime());
    log(`DRZEMKA do ${hm(at)}`);
    setMediaSession(at);
    render();
  });

  $('wokeSave').addEventListener('click', () => {
    if (!$('wokeAt').value) { $('wokeAt').focus(); return; }
    saveCheckin(S.parseHM(fromInput($('wokeAt').value)));
  });
  for (const ev of ['focus', 'input', 'change']) $('wokeAt').addEventListener(ev, () => { wokeTouched = true; });
  $('checkinCancel').addEventListener('click', () => { editToday = false; wokeTouched = false; render(); });
  $('changeToday').addEventListener('click', () => {
    editToday = true;
    editDay = todayIso();
    wokeTouched = false;
    showTab('today');
    render();
    window.scrollTo(0, 0);
  });
  $('historyMore').addEventListener('toggle', render);
  $('nightBtn').addEventListener('click', () => showNight(true));
  $('night').addEventListener('click', () => showNight(false));

  $('sound').addEventListener('change', () => { settings.sound = $('sound').value; changed(); });
  $('volume').addEventListener('input', () => { settings.volume = Number($('volume').value); $('volumeVal').textContent = `${Math.round(settings.volume * 100)}%`; });
  $('volume').addEventListener('change', changed);
  $('fade').addEventListener('change', () => { settings.fade = $('fade').checked; changed(); });
  $('snooze').addEventListener('change', () => { settings.snooze = Number($('snooze').value); save(); });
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

  // Przyciski na słuchawkach / ekranie blokady: w czasie dzwonienia wyłączają alarm,
  // poza tym są ignorowane (przypadkowe wciśnięcie nie wyłączy budzika).
  if ('mediaSession' in navigator) {
    const press = (what) => () => {
      log(`przycisk: ${what}`);
      if (engine?.ringing) afterRing(`przycisk ${what}`);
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
