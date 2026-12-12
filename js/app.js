import * as S from './schedule.js';
import { planChartSVG } from './chart.js';
import { scorePlan, canCheckIn, EDITABLE_DAYS_BACK } from './score.js';
import { SOUNDS, SAMPLE_RATE, soundCycle, mixdown, normalize, buildRing, renderRing } from './sounds.js';
import { encodeWav } from './wav.js';
import { ENGINES } from './engines.js';
import { t, tHTML, setLang, getLang, locale, applyStatic } from './i18n.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const CUSTOM_MAX_SECONDS = 300;
const CUSTOM_MAX_BYTES = 40 * 1024 * 1024;

let settings = store.load();
setLang(settings.lang);
let draft = null; // edytowany plan na ekranie planu (zapisywany dopiero przyciskiem)
let custom = null; // { name, cycle }
let engine = null;
let engineId = null;
const engines = {}; // jeden obiekt na silnik: słuchacze zdarzeń na <audio> dodawane raz
let wakeLock = null;
let wakeLockPending = false;
let ringStartedAt = 0;
let snoozeUntil = null; // trwa drzemka: ponowne uzbrojenie (zmiana ustawień) jej nie kasuje
let checkinDay = null; // dzień, dla którego otwarto ręczny wpis pobudki (null = automatycznie dziś)
let wokeFilledFor = null; // dla którego dnia wypełniono pole godziny (render go potem nie nadpisuje)
let problem = null; // { key, params } bieżącego komunikatu (do przetłumaczenia po zmianie języka)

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
function ago(iso) {
  const back = S.daysBetween(iso, todayIso());
  return back === 0 ? t('today') : back === 1 ? t('yesterday') : back === 2 ? t('dayBeforeYesterday') : shortDate(iso);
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
const isArmed = () => engine?.armed;

// ---------- silnik ----------
const hooks = {
  onEvent: (text) => log(text),
  onProblem: (key, params) => { log(`PROBLEM: ${t(key, params, 'pl')}`); showProblem(key, params); },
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

function setMediaSession(at) {
  if ('mediaSession' in navigator && at) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Dawnshift', artist: t('mediaArtist', { t: hm(at) }) });
}

function arm() {
  hideProblem();
  $('lost').hidden = true;
  const at = snoozeUntil && snoozeUntil > new Date() ? snoozeUntil : S.nextAlarm(settings.plan).at;
  const ring = buildRing(currentCycle(), SAMPLE_RATE, settings.volume, settings.fade);
  ensureEngine().arm(at, ring, { maxRingMin: settings.maxRing });
  settings.armedFor = at.toISOString();
  save();
  log(`UZBROJONY na ${at.toLocaleString('pl-PL')} (silnik ${engineId}, dźwięk ${settings.sound}, głośność ${Math.round(settings.volume * 100)}%)`);
  setMediaSession(at);
  updateWakeLock();
  render();
}

function disarm(reason) {
  engine?.stop();
  settings.armedFor = null;
  save();
  $('ringing').hidden = true;
  ringStartedAt = 0;
  snoozeUntil = null;
  $('resume').hidden = true;
  log(`ROZBROJONY (${reason})`);
  updateWakeLock();
  render();
}

// Zmiana ustawień przy uzbrojonym budziku: uzbrój od nowa (handler zmiany to gest, więc dźwięk ruszy).
function changed() {
  save();
  if (isArmed() && !engine.ringing) arm();
  else render();
}

function showRingOverlay() {
  const d = S.planDay(settings.plan, todayIso());
  $('ringTime').textContent = hm(new Date());
  $('ringDay').textContent = d.days ? (d.done ? cap(t('goalReached')) : t('ringDay', { i: d.index, n: d.days })) : '';
  $('snoozeBtn').textContent = t('snoozeN', { n: settings.snooze });
}

function tick() {
  const now = Date.now();
  const r = engine?.tick(now);
  if (r === 'missed') { disarm('alarm przepadł'); return; }
  if (r === 'ring') {
    ringStartedAt = now;
    snoozeUntil = null;
    log('DZWONI');
    showRingOverlay();
    $('ringing').hidden = false;
  }
  if (engine?.ringing && now - ringStartedAt > settings.maxRing * 60000) disarm(`dzwonił ${settings.maxRing} min`);
}

const wantWakeLock = () => isArmed() && settings.keepScreen && document.visibilityState === 'visible';
async function updateWakeLock() {
  if (wantWakeLock() && !wakeLock && !wakeLockPending && 'wakeLock' in navigator) {
    wakeLockPending = true;
    try {
      const lock = await navigator.wakeLock.request('screen');
      lock.addEventListener('release', () => { if (wakeLock === lock) wakeLock = null; });
      wakeLock = lock;
      log('ekran nie wygaśnie');
    } catch (e) { log(`blokada wygaszania: ${e?.name}`); }
    wakeLockPending = false;
  }
  if (!wantWakeLock() && wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
}

// ---------- widok: wspólne ----------
function showProblem(key, params) {
  problem = { key, params };
  $('problemText').textContent = t(key, params);
  $('resume').hidden = !isArmed() || engine.ringing;
  $('problem').hidden = false;
}
function hideProblem() { problem = null; $('problem').hidden = true; }

function render() {
  const onSetup = !settings.planActive || draft;
  $('setup').hidden = !onSetup;
  $('dashboard').hidden = onSetup;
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
  if (problem) showProblem(problem.key, problem.params);
  if (engine?.ringing) showRingOverlay();
  if (isArmed()) setMediaSession(engine.at);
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
  checkinDay = null;
  save();
  log(`PLAN ${wasActive ? 'zmieniony' : 'włączony'}: ${settings.plan.from} → ${settings.plan.to}, ${num(settings.plan.step)} min/dzień, start ${settings.plan.start}`);
  if (!engine?.ringing) arm(); // przycisk = gest, więc od razu uzbrajamy
  else render();
}

// ---------- dashboard ----------
function renderDashboard() {
  const now = new Date();
  const armed = isArmed();
  const plan = settings.plan;
  const next = armed ? { at: engine.at, iso: S.toISODate(engine.at) } : S.nextAlarm(plan, now);

  $('nextTime').textContent = hm(next.at);
  $('nextWhen').textContent = `${relDay(next.at, now)}, ${countdown(next.at - now)}`;
  $('arm').hidden = armed;
  $('armedBox').hidden = !armed;
  if (armed) $('armedTime').textContent = t('armedAt', { t: hm(engine.at), rel: relDay(engine.at, now) });

  const d = S.planDay(plan, next.iso);
  const before = S.daysBetween(plan.start, next.iso) < 0;
  const delta = S.planDelta(plan);
  if (!d.days) {
    $('dayNo').textContent = '∞';
    $('dayOf').textContent = t('fixedTime');
  } else if (before) {
    $('dayNo').textContent = '–';
    $('dayOf').textContent = t('planStarts', { date: shortDate(plan.start) });
  } else {
    $('dayNo').textContent = d.index === 0 ? t('dayStart') : String(d.index);
    $('dayOf').textContent = d.done ? t('goalReached') : d.index === 0 ? t('daysToGoal', { n: d.days }) : t('ofN', { n: d.days });
  }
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
  $('preview').disabled = armed;
  // Punkty osobno: błąd w nich nie może zablokować budzika.
  try { renderScore(now); } catch (e) { log(`błąd punktów: ${e?.message || e}`); }
}

// ---------- punkty ----------
function renderScore(now = new Date()) {
  const plan = settings.plan;
  const today = S.toISODate(now);
  const from = settings.scoreFrom;
  const sc = scorePlan(plan, settings.checkins, today, from);

  // Karta wpisu: ręcznie wybrany dzień (o ile nadal w oknie) albo dziś, gdy pora pobudki blisko i brak wpisu.
  if (checkinDay && !canCheckIn(plan, checkinDay, today, from)) checkinDay = null;
  const todayTarget = S.planDay(plan, today).minutes;
  const autoToday = canCheckIn(plan, today, today, from) && !settings.checkins[today] && minutesOf(now) >= todayTarget - 120;
  const day = checkinDay ?? (autoToday ? today : null);
  $('checkinWin').hidden = !day;
  if (day) {
    const entry = settings.checkins[day];
    const target = entry?.target ?? S.planDay(plan, day).minutes;
    $('checkinTitle').textContent = day === today ? t('todaysWake') : t('wakeOn', { ago: ago(day), date: shortDate(day) });
    $('checkinTarget').textContent = t('checkinTarget', { t: S.formatHM(target) });
    $('wokeNow').hidden = day !== today;
    $('checkinCancel').hidden = !checkinDay;
    if (wokeFilledFor !== day) {
      // Wypełnij raz na dzień: istniejący wpis, dziś „teraz”, dla dni wstecz puste (świadomy wybór godziny).
      $('wokeAt').value = entry ? toInput(S.formatHM(entry.wake)) : day === today ? toInput(S.formatHM(minutesOf(now))) : '';
      wokeFilledFor = day;
    }
  } else wokeFilledFor = null;

  $('scoreTotal').textContent = String(sc.total);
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

  const last = [...sc.days].reverse().find((x) => x.wake !== null);
  if (!sc.days.length) $('scoreLast').textContent = t('scoreFrom', { date: shortDate(startIso) });
  else if (!last) $('scoreLast').textContent = t('noEntries');
  else {
    const parts = [t('lastEntry', { Ago: cap(ago(last.iso)), wake: S.formatHM(last.wake), target: S.formatHM(last.target), tier: t(`tier_${last.tier.id}`), base: last.base })
      + (last.multiplier > 1 ? ` ×${last.multiplier}` : '')];
    if (last.bonus) parts.push(t('goalBonus', { n: last.bonus }));
    if (last.reset) parts.push(t('scoreReset'));
    $('scoreLast').textContent = parts.join(' · ');
  }

  // Linki do wpisów w oknie EDITABLE_DAYS_BACK (bez dnia, który już jest otwarty w karcie).
  const links = [];
  for (let back = EDITABLE_DAYS_BACK; back >= 0; back--) {
    const iso = S.addDays(today, -back);
    if (!canCheckIn(plan, iso, today, from) || iso === day) continue;
    links.push(`<button class="btn small" type="button" data-checkin="${iso}">${esc(t(settings.checkins[iso] ? 'fix' : 'add', { ago: ago(iso) }))}</button>`);
  }
  $('checkinLinks').innerHTML = links.join('');
  $('badges').innerHTML = sc.badges.map((b) => `<span class="badge${b.earned ? ' on' : ''}">${b.earned ? '★' : '☆'} ${esc(t(`badge_${b.id}`))}</span>`).join('');
}

function saveCheckin(iso, wake) {
  const plan = settings.plan;
  if (!canCheckIn(plan, iso, todayIso(), settings.scoreFrom) || !Number.isFinite(wake)) { checkinDay = null; render(); return; }
  const target = settings.checkins[iso]?.target ?? S.planDay(plan, iso).minutes;
  settings.checkins[iso] = { wake, target };
  checkinDay = null;
  wokeFilledFor = null;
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
  $('keepScreen').checked = settings.keepScreen;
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

let previewTimer = null;
let previewUrl = null;
function preview() {
  const p = $('previewPlayer');
  clearTimeout(previewTimer);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const samples = renderRing(currentCycle(), SAMPLE_RATE, 6, settings.volume, 0);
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
  $('arm').addEventListener('click', arm);
  $('disarm').addEventListener('click', () => disarm('ręcznie'));
  $('editPlan').addEventListener('click', () => openSetup(settings.plan));
  $('endPlan').addEventListener('click', () => {
    if (!confirm(t('confirmEnd'))) return;
    disarm('koniec planu');
    const sc = scorePlan(settings.plan, settings.checkins, todayIso(), settings.scoreFrom);
    settings.bestEver = Math.max(settings.bestEver || 0, sc.best);
    settings.checkins = {}; // punkty należą do planu; rekord zostaje
    settings.planActive = false;
    checkinDay = null;
    save();
    openSetup({ ...settings.plan, start: S.addDays(todayIso(), 1) });
  });
  $('stopBtn').addEventListener('click', () => disarm('wyłączony'));
  $('snoozeBtn').addEventListener('click', () => {
    const at = new Date(Date.now() + settings.snooze * 60000);
    engine.snooze(at);
    snoozeUntil = at;
    $('ringing').hidden = true;
    settings.armedFor = at.toISOString();
    save();
    log(`DRZEMKA do ${hm(at)}`);
    render();
  });
  $('resume').addEventListener('click', () => { engine?.resume(); hideProblem(); log('WZNOWIONO'); });

  $('wokeNow').addEventListener('click', () => { const d = new Date(); saveCheckin(S.toISODate(d), minutesOf(d)); });
  $('wokeSave').addEventListener('click', () => {
    if (!$('wokeAt').value) { $('wokeAt').focus(); return; }
    saveCheckin(checkinDay ?? todayIso(), S.parseHM(fromInput($('wokeAt').value)));
  });
  $('checkinCancel').addEventListener('click', () => { checkinDay = null; render(); });
  $('checkinLinks').addEventListener('click', (e) => {
    const iso = e.target.closest('[data-checkin]')?.dataset.checkin;
    if (!iso) return;
    checkinDay = iso;
    wokeFilledFor = null;
    render();
    $('checkinWin').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  $('sound').addEventListener('change', () => { settings.sound = $('sound').value; changed(); });
  $('volume').addEventListener('input', () => { settings.volume = Number($('volume').value); $('volumeVal').textContent = `${Math.round(settings.volume * 100)}%`; });
  $('volume').addEventListener('change', changed);
  $('fade').addEventListener('change', () => { settings.fade = $('fade').checked; changed(); });
  $('snooze').addEventListener('change', () => { settings.snooze = Number($('snooze').value); save(); });
  $('maxRing').addEventListener('change', () => { settings.maxRing = Number($('maxRing').value); changed(); });
  $('engine').addEventListener('change', () => {
    const wasArmed = isArmed();
    settings.engine = $('engine').value;
    save();
    if (wasArmed) arm(); // arm() przełącza silnik (ensureEngine)
  });
  $('keepScreen').addEventListener('change', () => { settings.keepScreen = $('keepScreen').checked; save(); updateWakeLock(); });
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
      if (isArmed()) showProblem('p_rearmSound');
    } catch (e) {
      showProblem('p_fileError', { err: e?.message || e?.name || e });
    }
    $('customFile').value = '';
  });
  $('customDelete').addEventListener('click', () => {
    custom = null;
    if (settings.sound === 'custom') settings.sound = 'chime';
    fillSounds();
    changed(); // przed await: ponowne uzbrojenie musi paść w geście
    store.deleteCustomSound().catch((e) => log(`usuwanie dźwięku: ${e}`));
  });

  $('advanced').addEventListener('toggle', () => { $('log').textContent = store.readLog(); });
  $('logCopy').addEventListener('click', async () => {
    const text = `${navigator.userAgent}\nstandalone: ${navigator.standalone === true}\n\n${store.readLog()}`;
    try { await navigator.clipboard.writeText(text); log('dziennik skopiowany'); } catch { showProblem('p_copy'); }
  });
  $('logClear').addEventListener('click', () => { store.clearLog(); $('log').textContent = ''; });

  // Przyciski na słuchawkach / ekranie blokady: w czasie dzwonienia wyłączają alarm,
  // w nocy są ignorowane (przypadkowe wciśnięcie nie zatrzyma cichej pętli).
  if ('mediaSession' in navigator) {
    const press = (what) => () => {
      log(`przycisk: ${what}`);
      if (engine?.ringing) disarm(`przycisk ${what}`);
    };
    for (const a of ['pause', 'stop']) try { navigator.mediaSession.setActionHandler(a, press(a)); } catch { /* brak obsługi */ }
    try { navigator.mediaSession.setActionHandler('play', () => engine?.resume()); } catch { /* brak obsługi */ }
  }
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
  if (settings.armedFor) {
    // Strona załadowana od nowa przy uzbrojonym budziku = iPad zamknął aplikację; dźwięk przepadł.
    if (new Date(settings.armedFor) > new Date(Date.now() - 3600_000)) $('lost').hidden = false;
    log(`start: poprzednie uzbrojenie na ${new Date(settings.armedFor).toLocaleString('pl-PL')} przepadło`);
    settings.armedFor = null;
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
  render();
  loadCustom();
  document.addEventListener('visibilitychange', () => {
    log(`widoczność: ${document.visibilityState}`);
    if (document.visibilityState === 'visible') { tick(); render(); updateWakeLock(); }
  });
  let lastBeat = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - lastBeat > 5000 && isArmed()) log(`JS był wstrzymany ${Math.round((now - lastBeat) / 1000)} s`);
    lastBeat = now;
    tick();
  }, 1000);
  setInterval(() => { if (!draft) render(); }, 15000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => log(`service worker: ${e}`));
  log(`start (${navigator.standalone ? 'ikona' : 'przeglądarka'}, ${settings.lang})`);
}

start();
