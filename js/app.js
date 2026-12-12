import * as S from './schedule.js';
import { planChartSVG } from './chart.js';
import { SOUNDS, SAMPLE_RATE, soundCycle, mixdown, normalize, buildRing, renderRing } from './sounds.js';
import { encodeWav } from './wav.js';
import { ENGINES } from './engines.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const CUSTOM_MAX_SECONDS = 300;
const CUSTOM_MAX_BYTES = 40 * 1024 * 1024;

let settings = store.load();
let draft = null; // edytowany plan na ekranie planu (zapisywany dopiero przyciskiem)
let custom = null; // { name, cycle }
let engine = null;
let engineId = null;
const engines = {}; // jeden obiekt na silnik: słuchacze zdarzeń na <audio> dodawane raz
let wakeLock = null;
let wakeLockPending = false;
let ringStartedAt = 0;
let snoozeUntil = null; // trwa drzemka: ponowne uzbrojenie (zmiana ustawień) jej nie kasuje

// ---------- pomocnicze ----------
const pad = (n) => String(n).padStart(2, '0');
const toInput = (hm) => { const m = S.parseHM(hm); return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`; };
const fromInput = (v) => S.formatHM(S.parseHM(v));
const hm = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;
const num = (x) => (Number.isInteger(x) ? String(x) : x.toFixed(1).replace('.', ','));
const shortDate = (iso) => S.fromISODate(iso).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });
const longDate = (iso) => S.fromISODate(iso).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

function relDay(d, now = new Date()) {
  const diff = S.daysBetween(S.toISODate(now), S.toISODate(d));
  return diff === 0 ? 'dziś' : diff === 1 ? 'jutro' : longDate(S.toISODate(d));
}
function countdown(ms) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m >= 60 ? `za ${Math.floor(m / 60)} h ${m % 60} min` : `za ${m} min`;
}
function log(text) {
  store.log(text);
  if ($('log').offsetParent) $('log').textContent = store.readLog();
}
const save = () => store.save(settings);
const isArmed = () => engine?.armed;

// ---------- silnik ----------
const hooks = {
  onEvent: (t) => log(t),
  onProblem: (t) => { log(`PROBLEM: ${t}`); showProblem(t); },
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

function arm() {
  hideProblem();
  $('lost').hidden = true;
  const at = snoozeUntil && snoozeUntil > new Date() ? snoozeUntil : S.nextAlarm(settings.plan).at;
  const ring = buildRing(currentCycle(), SAMPLE_RATE, settings.volume, settings.fade);
  ensureEngine().arm(at, ring, { maxRingMin: settings.maxRing });
  settings.armedFor = at.toISOString();
  save();
  log(`UZBROJONY na ${at.toLocaleString('pl-PL')} (silnik ${engineId}, dźwięk ${settings.sound}, głośność ${Math.round(settings.volume * 100)}%)`);
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Dawnshift', artist: `Pobudka o ${hm(at)}` });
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

function tick() {
  const now = Date.now();
  const t = engine?.tick(now);
  if (t === 'missed') { disarm('alarm przepadł'); return; }
  if (t === 'ring') {
    ringStartedAt = now;
    snoozeUntil = null;
    log('DZWONI');
    const d = S.planDay(settings.plan, S.toISODate(new Date()));
    $('ringTime').textContent = hm(new Date());
    $('ringDay').textContent = d.days ? (d.done ? 'Cel osiągnięty' : `Dzień ${d.index} z ${d.days}`) : '';
    $('snoozeBtn').textContent = `Drzemka ${settings.snooze} min`;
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
function showProblem(t) {
  $('problemText').textContent = t;
  $('resume').hidden = !isArmed() || engine.ringing;
  $('problem').hidden = false;
}
function hideProblem() { $('problem').hidden = true; }

function render() {
  const onSetup = !settings.planActive || draft;
  $('setup').hidden = !onSetup;
  $('dashboard').hidden = onSetup;
  if (onSetup) renderSetup(); else renderDashboard();
}

function planTableHTML(plan, rows, markIso) {
  return rows.map((p) => `<tr${p.iso === markIso ? ' class="now"' : ''}><td>${p.index}</td><td>${shortDate(p.iso)}</td><td>${S.formatHM(p.minutes)}</td></tr>`).join('');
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
  $('setupTitle').textContent = editing ? 'Zmiana planu' : 'Nowy plan pobudki';
  $('savePlan').textContent = editing ? 'Zapisz plan' : 'Włącz plan';
  $('cancelEdit').hidden = !editing;

  const delta = S.planDelta(p);
  const days = S.planDays(p);
  const fixed = delta === 0;
  $('step').textContent = fixed ? '–' : num(Math.round(p.step * 10) / 10);
  $('days').textContent = fixed ? '–' : String(days);
  document.querySelectorAll('[data-step],[data-days]').forEach((b) => { b.disabled = fixed; });
  $('stepNote').textContent = p.step === S.SUGGESTED_STEP || fixed ? 'minut dziennie · sugerowane 5' : 'minut dziennie · sugerowane 5 (dotknij − / +)';

  if (S.crossesMidnight(p)) {
    $('summary').innerHTML = 'Plan przechodzi przez północ. Ustaw obie godziny tego samego poranka.';
    $('savePlan').disabled = true;
    $('setupChart').innerHTML = '';
    $('planTable').innerHTML = '';
    return;
  }
  $('savePlan').disabled = false;
  $('setupChart').innerHTML = planChartSVG(p);
  $('summary').innerHTML = fixed
    ? `Stała pobudka o <b>${p.to}</b> codziennie od ${shortDate(p.start)}.`
    : `Od <b>${p.from}</b> do <b>${p.to}</b>: codziennie o <b>${num(Math.round(p.step * 10) / 10)} min</b> ${delta < 0 ? 'wcześniej' : 'później'}.<br>`
      + `Cel osiągniesz w ${longDate(S.planEndDate(p))}, po <b>${days}</b> dniach.`;
  $('planTable').innerHTML = planTableHTML(p, S.planList(p));
}

function savePlan() {
  const wasActive = settings.planActive;
  settings.plan = { ...draft };
  settings.planActive = true;
  draft = null;
  snoozeUntil = null;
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
  if (armed) $('armedTime').textContent = `${hm(engine.at)}, ${relDay(engine.at, now)}`;

  const d = S.planDay(plan, next.iso);
  const before = S.daysBetween(plan.start, next.iso) < 0;
  const delta = S.planDelta(plan);
  if (!d.days) {
    $('dayNo').textContent = '∞';
    $('dayOf').textContent = 'stała godzina';
  } else if (before) {
    $('dayNo').textContent = '–';
    $('dayOf').textContent = `plan rusza ${shortDate(plan.start)}`;
  } else {
    $('dayNo').textContent = d.index === 0 ? 'Start' : String(d.index);
    $('dayOf').textContent = d.done ? 'cel osiągnięty' : d.index === 0 ? `${d.days} dni do celu` : `z ${d.days}`;
  }
  $('progressFill').style.width = `${d.days ? (100 * d.index) / d.days : 100}%`;
  $('statFrom').textContent = plan.from;
  $('statNow').textContent = S.formatHM(d.minutes);
  $('statTo').textContent = plan.to;
  $('statStep').textContent = delta ? `${delta < 0 ? '−' : '+'}${num(Math.round(plan.step * 10) / 10)} min` : '0 min';
  $('dashChart').innerHTML = planChartSVG(plan, d.days ? d.index : null);
  $('dashSummary').textContent = !d.days ? `Pobudka codziennie o ${plan.to}.`
    : d.done ? `Plan zakończony. Budzik zostaje na ${plan.to}.`
    : `Koniec planu: ${longDate(S.planEndDate(plan))}. Potem budzik zostaje na ${plan.to}.`;
  const rows = [];
  for (let i = 0; i < 5; i++) {
    const iso = S.addDays(next.iso, i);
    rows.push({ iso, ...S.planDay(plan, iso) });
  }
  $('upcoming').innerHTML = planTableHTML(plan, rows, next.iso);
  $('volumeVal').textContent = `${Math.round(settings.volume * 100)}%`;
  $('preview').disabled = armed;
}

// ---------- dźwięk ----------
function fillSoundForm() {
  $('volume').value = settings.volume;
  $('fade').checked = settings.fade;
  $('snooze').value = String(settings.snooze);
  $('maxRing').value = String(settings.maxRing);
  $('keepScreen').checked = settings.keepScreen;
  $('engine').innerHTML = ENGINES.map((e) => `<option value="${e.id}">${e.name}</option>`).join('');
  $('engine').value = settings.engine;
  fillSounds();
}

function fillSounds() {
  const opts = SOUNDS.map((s) => `<option value="${s.id}">${s.name}</option>`);
  if (custom) opts.push(`<option value="custom">Własny: ${custom.name.replace(/[<>&"]/g, '')}</option>`);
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
  if (cycle.length < SAMPLE_RATE / 2 || !cycle.some((x) => x !== 0)) throw new Error('plik jest pusty albo cichy');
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
  p.play().catch((e) => showProblem(`Nie można odtworzyć (${e?.name}).`));
  previewTimer = setTimeout(() => p.pause(), 6000);
}

// ---------- zdarzenia ----------
// Przycisk − / + : dotknięcie = jeden krok, przytrzymanie = powtarzanie.
function holdRepeat(btn, fn) {
  let t1 = null, t2 = null;
  const stop = () => { clearTimeout(t1); clearInterval(t2); };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    fn();
    t1 = setTimeout(() => { t2 = setInterval(fn, 90); }, 450);
  });
  for (const ev of ['pointerup', 'pointerleave', 'pointercancel']) btn.addEventListener(ev, stop);
}

function bindSetup() {
  const onTime = (id, key) => $(id).addEventListener('change', () => {
    if (!$(id).value) return;
    draft[key] = fromInput($(id).value);
    render();
  });
  onTime('from', 'from');
  onTime('to', 'to');
  $('start').addEventListener('change', () => { if ($('start').value) { draft.start = $('start').value; render(); } });
  document.querySelectorAll('[data-step]').forEach((b) => holdRepeat(b, () => {
    draft.step = clamp(Math.round(draft.step) + Number(b.dataset.step), 1, 60);
    render();
  }));
  document.querySelectorAll('[data-days]').forEach((b) => holdRepeat(b, () => {
    const days = clamp(S.planDays(draft) + Number(b.dataset.days), 1, S.MAX_DAYS);
    draft.step = S.stepForDays(draft, days);
    render();
  }));
  $('savePlan').addEventListener('click', savePlan);
  $('cancelEdit').addEventListener('click', () => { draft = null; render(); });
}

function bindDashboard() {
  $('arm').addEventListener('click', arm);
  $('disarm').addEventListener('click', () => disarm('ręcznie'));
  $('editPlan').addEventListener('click', () => openSetup(settings.plan));
  $('endPlan').addEventListener('click', () => {
    if (!confirm('Zakończyć plan? Budzik zostanie rozbrojony.')) return;
    disarm('koniec planu');
    settings.planActive = false;
    save();
    openSetup({ ...settings.plan, start: S.addDays(S.toISODate(new Date()), 1) });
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
      showProblem('Plik jest za duży (najwyżej 40 MB). Wybierz krótszy dźwięk.');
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
      if (isArmed()) showProblem('Nowy dźwięk zadziała po ponownym uzbrojeniu: naciśnij Rozbrój i Uzbrój.');
    } catch (e) {
      showProblem(`Nie udało się wczytać pliku (${e?.message || e?.name || e}).`);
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
    try { await navigator.clipboard.writeText(text); log('dziennik skopiowany'); } catch { showProblem('Nie udało się skopiować dziennika.'); }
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
    const tomorrow = S.addDays(S.toISODate(new Date()), 1);
    if (settings.plan.start < tomorrow) settings.plan.start = tomorrow;
    draft = { ...settings.plan };
    fillSetup();
  }
  fillSoundForm();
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
  log(`start (${navigator.standalone ? 'ikona' : 'przeglądarka'})`);
}

start();
