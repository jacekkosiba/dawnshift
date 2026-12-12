import * as S from './schedule.js';
import { SOUNDS, SAMPLE_RATE, soundCycle, mixdown, normalize, buildRing, renderRing } from './sounds.js';
import { encodeWav } from './wav.js';
import { ENGINES } from './engines.js';
import * as store from './store.js';

const $ = (id) => document.getElementById(id);
const CUSTOM_MAX_SECONDS = 300;
const CUSTOM_MAX_BYTES = 40 * 1024 * 1024;

let settings = store.load();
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
const dayName = (d) => d.toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDate = (iso) => S.fromISODate(iso).toLocaleDateString('pl-PL', { weekday: 'short', day: 'numeric', month: 'short' });

function relDay(d, now = new Date()) {
  const diff = S.daysBetween(S.toISODate(now), S.toISODate(d));
  return diff === 0 ? 'dziś' : diff === 1 ? 'jutro' : dayName(d);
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
  const at = snoozeUntil && snoozeUntil > new Date() ? snoozeUntil : S.nextAlarm(settings).at;
  const ring = buildRing(currentCycle(), SAMPLE_RATE, settings.volume, settings.fade);
  ensureEngine().arm(at, ring, { maxRingMin: settings.maxRing });
  settings.armedFor = at.toISOString();
  save();
  log(`UZBROJONY na ${at.toLocaleString('pl-PL')} (silnik ${engineId}, dźwięk ${settings.sound}, głośność ${Math.round(settings.volume * 100)}%)`);
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: 'Dawnshift', artist: `Alarm o ${hm(at)}` });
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
    $('ringTime').textContent = hm(new Date());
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

// ---------- widok ----------
function showProblem(t) {
  $('problemText').textContent = `⚠︎ ${t}`;
  $('resume').hidden = !isArmed() || engine.ringing;
  $('problem').hidden = false;
}
function hideProblem() { $('problem').hidden = true; }

function render() {
  const now = new Date();
  const armed = isArmed();
  let next;
  try { next = armed ? { at: engine.at, iso: S.toISODate(engine.at) } : S.nextAlarm(settings, now); }
  catch { next = null; }

  $('nextTime').textContent = next ? hm(next.at) : '–';
  $('nextWhen').textContent = next ? `${relDay(next.at, now)}, ${countdown(next.at - now)}` : 'Sprawdź ustawienia celu.';
  $('arm').hidden = armed;
  $('armedBox').hidden = !armed;
  if (armed) $('armedTime').textContent = `${hm(engine.at)} (${relDay(engine.at, now)})`;

  if (settings.mode === 'goal' && next) {
    const d = S.goalDay(settings.goal, next.iso);
    $('goalProgress').textContent = d.done ? `Cel osiągnięty: ${settings.goal.to}`
      : S.daysBetween(settings.goal.start, next.iso) < 0 ? `Cel startuje ${shortDate(settings.goal.start)}`
      : d.index === 0 ? `Pierwszy dzień celu · cel ${settings.goal.to} za ${d.days} dni`
      : `Dzień ${d.index} z ${d.days} · cel ${settings.goal.to}`;
  } else $('goalProgress').textContent = '';

  document.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('on', b.dataset.mode === settings.mode));
  $('fixedBox').hidden = settings.mode !== 'fixed';
  $('goalBox').hidden = settings.mode !== 'goal';
  if (settings.mode === 'goal') renderGoal(next?.iso);
  $('volumeVal').textContent = `${Math.round(settings.volume * 100)}%`;
  $('preview').disabled = armed;
}

function renderGoal(nextIso) {
  const g = settings.goal;
  const step = S.goalStep(g);
  const abs = Math.abs(step);
  if (Math.abs(S.parseHM(g.to) - S.parseHM(g.from)) > 720) {
    $('goalSummary').textContent = '⚠︎ Cel przechodzi przez północ: plan pójdzie „przez dzień”. Ustaw godziny tego samego poranka.';
    $('plan').innerHTML = '';
    return;
  }
  const stepText = Number.isInteger(abs) ? `${abs}` : `średnio ${abs.toFixed(1).replace('.', ',')}`;
  $('goalSummary').textContent = step === 0 ? 'Godziny „teraz” i „chcę” są takie same.'
    : `Codziennie o ${stepText} min ${step < 0 ? 'wcześniej' : 'później'}. ${g.from} w ${shortDate(g.start)}, cel ${g.to} od ${shortDate(S.goalEndDate(g))}.`;
  $('plan').innerHTML = S.goalPlan(g)
    .map((p) => `<tr${p.iso === nextIso ? ' class="today"' : ''}><td>${p.index}</td><td>${shortDate(p.iso)}</td><td>${S.formatHM(p.minutes)}</td></tr>`)
    .join('');
}

function fillForm() {
  $('time').value = toInput(settings.time);
  $('goalFrom').value = toInput(settings.goal.from);
  $('goalTo').value = toInput(settings.goal.to);
  $('goalStart').value = settings.goal.start;
  $('goalDays').value = settings.goal.days;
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

// ---------- własny dźwięk ----------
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

// ---------- podsłuch ----------
let previewTimer = null;
let previewUrl = null;
function preview() {
  const p = $('previewPlayer');
  clearTimeout(previewTimer);
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  const samples = renderRing(currentCycle(), SAMPLE_RATE, 6, settings.volume, 0);
  previewUrl = URL.createObjectURL(new Blob([encodeWav(SAMPLE_RATE, samples)], { type: 'audio/wav' }));
  p.src = previewUrl;
  p.play().catch((e) => showProblem(`Nie można odtworzyć (${e.name}).`));
  previewTimer = setTimeout(() => p.pause(), 6000);
}

// ---------- zdarzenia ----------
function bind() {
  $('arm').addEventListener('click', arm);
  $('disarm').addEventListener('click', () => disarm('ręcznie'));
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

  document.querySelectorAll('.seg button').forEach((b) => b.addEventListener('click', () => { settings.mode = b.dataset.mode; changed(); }));
  const onTime = (id, set) => $(id).addEventListener('change', () => { if ($(id).value) { set(fromInput($(id).value)); changed(); } });
  onTime('time', (v) => { settings.time = v; });
  onTime('goalFrom', (v) => { settings.goal.from = v; });
  onTime('goalTo', (v) => { settings.goal.to = v; });
  $('goalStart').addEventListener('change', () => { if ($('goalStart').value) { settings.goal.start = $('goalStart').value; changed(); } });
  $('goalDays').addEventListener('change', () => {
    const n = Math.round(Number($('goalDays').value));
    if (n >= 1 && n <= 365) { settings.goal.days = n; changed(); } else $('goalDays').value = settings.goal.days;
  });

  $('sound').addEventListener('change', () => { settings.sound = $('sound').value; changed(); });
  $('volume').addEventListener('input', () => { settings.volume = Number($('volume').value); render(); });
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
  $('resume').addEventListener('click', () => { engine?.resume(); hideProblem(); log('WZNOWIONO'); });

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

  document.querySelector('details.card').addEventListener('toggle', () => { $('log').textContent = store.readLog(); });
  $('logCopy').addEventListener('click', async () => {
    const text = `${navigator.userAgent}\nstandalone: ${navigator.standalone === true}\n\n${store.readLog()}`;
    try { await navigator.clipboard.writeText(text); log('dziennik skopiowany'); } catch { showProblem('Nie udało się skopiować dziennika.'); }
  });
  $('logClear').addEventListener('click', () => { store.clearLog(); $('log').textContent = ''; });

  document.addEventListener('visibilitychange', () => {
    log(`widoczność: ${document.visibilityState}`);
    if (document.visibilityState === 'visible') { tick(); render(); updateWakeLock(); }
  });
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
  fillForm();
  bind();
  render();
  loadCustom();
  let lastBeat = Date.now();
  setInterval(() => {
    const now = Date.now();
    if (now - lastBeat > 5000 && isArmed()) log(`JS był wstrzymany ${Math.round((now - lastBeat) / 1000)} s`);
    lastBeat = now;
    tick();
  }, 1000);
  setInterval(render, 15000);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch((e) => log(`service worker: ${e}`));
  log(`start (${navigator.standalone ? 'ikona' : 'przeglądarka'})`);
}

start();
