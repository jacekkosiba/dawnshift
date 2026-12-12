import { alarmSamples, encodeWav, buildAlarmPlaylist } from './lib.js';

const $ = (id) => document.getElementById(id);
const player = $('player');
const LOG_KEY = 'dawnshiftTest.log';
const HB_KEY = 'dawnshiftTest.heartbeat';
const SR = 8000;
const ALARM_SECONDS = 60;

let run = null; // { strategy, due, fired, urls[], ctx, timer, wakeLock }

// ---------- dziennik ----------
const hhmmss = (t = Date.now()) => new Date(t).toLocaleTimeString('pl-PL', { hour12: false });
function log(msg) {
  const line = `${hhmmss()} ${msg}`;
  const all = (localStorage.getItem(LOG_KEY) || '') + line + '\n';
  localStorage.setItem(LOG_KEY, all.slice(-20000));
  renderLog();
}
function renderLog() { $('log').textContent = localStorage.getItem(LOG_KEY) || '(pusty)'; }
function status(msg) { $('status').textContent = msg; }

// Znak życia JS co sekundę: przerwa > 3 s znaczy, że iPad wstrzymał JavaScript.
let lastBeat = Number(localStorage.getItem(HB_KEY)) || 0;
if (lastBeat) log(`strona otwarta ponownie (poprzedni znak życia ${hhmmss(lastBeat)})`);
lastBeat = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - lastBeat > 3000) log(`JS był wstrzymany ${Math.round((now - lastBeat) / 1000)} s (od ${hhmmss(lastBeat)})`);
  lastBeat = now;
  localStorage.setItem(HB_KEY, String(now));
  checkDue('zegar');
  if (run && !run.fired) status(`Sposób ${run.strategy}: alarm o ${hhmmss(run.due)} (za ${Math.max(0, Math.round((run.due - now) / 1000))} s)`);
}, 1000);

document.addEventListener('visibilitychange', () => log(`widoczność: ${document.visibilityState}`));
window.addEventListener('pagehide', () => log('pagehide'));
window.addEventListener('pageshow', (e) => log(`pageshow${e.persisted ? ' (z pamięci)' : ''}`));
for (const ev of ['play', 'playing', 'pause', 'ended', 'error', 'stalled', 'waiting']) {
  player.addEventListener(ev, () => log(`audio: ${ev}${ev === 'error' && player.error ? ' ' + player.error.code : ''}`));
}
player.addEventListener('timeupdate', () => checkDue('timeupdate'));

// ---------- pomocnicze ----------
const volume = () => Number($('vol').value);
$('volv').textContent = Math.round(volume() * 100) + '%';
$('vol').addEventListener('input', () => { $('volv').textContent = Math.round(volume() * 100) + '%'; });

function wavUrl(silenceSec, withAlarm) {
  const samples = withAlarm ? alarmSamples(SR, ALARM_SECONDS, volume()) : new Float32Array(0);
  const url = URL.createObjectURL(new Blob([encodeWav(SR, samples, silenceSec)], { type: 'audio/wav' }));
  run?.urls.push(url);
  return url;
}

function mediaSession() {
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({ title: 'Dawnshift', artist: run ? `alarm o ${hhmmss(run.due)}` : '' });
}

async function wakeLock() {
  if (!$('wake').checked) return;
  try {
    run.wakeLock = await navigator.wakeLock.request('screen');
    log('blokada wygaszania ekranu: włączona');
    run.wakeLock.addEventListener('release', () => log('blokada wygaszania ekranu: zwolniona'));
  } catch (e) { log(`blokada wygaszania ekranu: błąd ${e.name}`); }
}

function playSafe(label) {
  player.play().then(() => log(`${label}: play() OK`), (e) => log(`${label}: play() błąd ${e.name}`));
}

// ---------- start / stop ----------
function stop(quiet) {
  if (run) {
    clearTimeout(run.timer);
    run.ctx?.close();
    run.wakeLock?.release().catch(() => {});
    run.urls.forEach((u) => URL.revokeObjectURL(u));
    if (!quiet) log(`STOP sposób ${run.strategy}`);
  }
  run = null;
  player.pause();
  player.loop = false;
  player.removeAttribute('src');
  player.load();
  status('Zatrzymane.');
}

function start(strategy) {
  stop(true);
  const delaySec = Number($('delay').value) * 60;
  run = { strategy, due: Date.now() + delaySec * 1000, fired: false, urls: [] };
  log(`START sposób ${strategy}, alarm o ${hhmmss(run.due)}, głośność ${Math.round(volume() * 100)}%`);

  if (strategy === 1) {
    // Cały alarm w jednym pliku: cisza + sygnał. Po starcie JS nie jest potrzebny.
    player.src = wavUrl(delaySec, true);
    playSafe('plik');
  } else if (strategy === 2) {
    // Cicha pętla; o czasie JS podmienia źródło na sygnał.
    run.alarmUrl = wavUrl(0, true);
    player.src = wavUrl(10, false);
    player.loop = true;
    playSafe('pętla ciszy');
    run.timer = setTimeout(() => checkDue('setTimeout'), delaySec * 1000);
  } else if (strategy === 3) {
    // Web Audio: sygnał zaplanowany na zegarze AudioContext + cicha pętla podtrzymująca.
    if (navigator.audioSession) { navigator.audioSession.type = 'playback'; log('audioSession.type = playback'); }
    else log('brak navigator.audioSession');
    const ctx = new AudioContext();
    run.ctx = ctx;
    ctx.onstatechange = () => log(`AudioContext: ${ctx.state}`);
    const keep = ctx.createBufferSource();
    keep.buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    keep.loop = true;
    keep.connect(ctx.destination);
    keep.start();
    const a = alarmSamples(ctx.sampleRate, ALARM_SECONDS, volume());
    const ab = ctx.createBuffer(1, a.length, ctx.sampleRate);
    ab.copyToChannel(a, 0);
    const src = ctx.createBufferSource();
    src.buffer = ab;
    src.connect(ctx.destination);
    src.start(ctx.currentTime + delaySec);
    src.onended = () => log('Web Audio: sygnał skończony');
    ctx.resume().then(() => log(`AudioContext start: ${ctx.state}`));
  } else if (strategy === 4) {
    // Strumień HLS z serwera (cisza + sygnał), głośność stała.
    if (![1, 2, 5, 10].includes(delaySec / 60)) {
      log('sposób 4 ma gotowe strumienie tylko na 1, 2, 5 i 10 minut');
      stop(true);
      status('Sposób 4: wybierz 1, 2, 5 albo 10 minut.');
      return;
    }
    player.src = `hls/alarm-${$('delay').value}min.m3u8`;
    playSafe('HLS');
  } else if (strategy === 5) {
    // Playlista składana w przeglądarce z klocków ciszy (60 s, 1 s) i sygnału.
    // Pobranie klocków trwa chwilę, a play() musi paść w geście: najpierw cicha pętla, potem podmiana źródła.
    player.src = wavUrl(10, false);
    player.loop = true;
    playSafe('pętla ciszy (5)');
    const r = run;
    Promise.all([fetch('hls/segments.json').then((x) => x.json()), fetch('hls/alarm.m3u8').then((x) => x.text())])
      .then(([dur, alarm]) => {
        if (run !== r) return;
        const base = new URL('hls/', location.href).href;
        const left = Math.max(0, (r.due - Date.now()) / 1000);
        const { text, seconds } = buildAlarmPlaylist(left, dur, alarm, base);
        log(`playlista: ${text.length} B, cisza ${seconds.toFixed(1)} s`);
        const kinds = [
          ['data:', 'data:application/vnd.apple.mpegurl;base64,' + btoa(text)],
          ['blob:', URL.createObjectURL(new Blob([text], { type: 'application/vnd.apple.mpegurl' }))],
        ];
        r.urls.push(kinds[1][1]);
        const tryNext = (i) => {
          if (run !== r) return;
          if (i >= kinds.length) { log('HLS składany: żaden wariant nie działa'); status('Sposób 5: nie działa na tym iPadzie.'); return; }
          const [name, url] = kinds[i];
          const onErr = () => { player.removeEventListener('playing', onOk); log(`HLS ${name}: błąd, próbuję dalej`); tryNext(i + 1); };
          const onOk = () => { player.removeEventListener('error', onErr); log(`HLS ${name}: gra`); };
          player.addEventListener('error', onErr, { once: true });
          player.addEventListener('playing', onOk, { once: true });
          player.loop = false;
          player.src = url;
          playSafe(`HLS ${name}`);
        };
        tryNext(0);
      })
      .catch((e) => log(`HLS składany: błąd pobierania ${e}`));
  }
  mediaSession();
  wakeLock();
}

// ---------- test nocny: budzik obok YouTube i „Dźwięków w tle” ----------
// A/C: cicha pętla <audio>, B/D: Web Audio. A/B: sesja „ambient” (miesza się z innymi aplikacjami),
// C/D: sesja „playback” (jak dziś w aplikacji). O czasie alarmu każdy wariant przełącza się na „playback”
// i włącza sygnał, żeby przejąć dźwięk od YouTube. Pauz nie wznawiamy: zapisujemy je tylko w dzienniku.
const NIGHT = { A: ['audio', 'ambient'], B: ['webaudio', 'ambient'], C: ['audio', 'playback'], D: ['webaudio', 'playback'] };
function setSession(type) {
  if (!navigator.audioSession) { log('brak navigator.audioSession'); return; }
  try { navigator.audioSession.type = type; log(`audioSession.type = ${navigator.audioSession.type}`); }
  catch (e) { log(`audioSession.type ${type}: błąd ${e.name}`); }
}
function startNight(v) {
  stop(true);
  const [kind, session] = NIGHT[v];
  const delaySec = Number($('delay').value) * 60;
  run = { strategy: `6${v}`, night: v, kind, due: Date.now() + delaySec * 1000, fired: false, urls: [] };
  log(`START test nocny ${v} (${kind}, ${session}), alarm o ${hhmmss(run.due)}`);
  setSession(session);
  if (kind === 'audio') {
    run.alarmUrl = wavUrl(0, true);
    player.src = wavUrl(10, false);
    player.loop = true;
    playSafe('pętla ciszy');
  } else {
    const ctx = new AudioContext();
    run.ctx = ctx;
    ctx.onstatechange = () => log(`AudioContext: ${ctx.state}`);
    const keep = ctx.createBufferSource();
    keep.buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    keep.loop = true;
    keep.connect(ctx.destination);
    keep.start();
    const a = alarmSamples(ctx.sampleRate, ALARM_SECONDS, volume());
    run.alarmBuf = ctx.createBuffer(1, a.length, ctx.sampleRate);
    run.alarmBuf.copyToChannel(a, 0);
    // zapas: sygnał zaplanowany na zegarze audio (zagra, nawet jeśli JS śpi)
    const src = ctx.createBufferSource();
    src.buffer = run.alarmBuf;
    src.connect(ctx.destination);
    src.start(ctx.currentTime + delaySec);
    run.scheduled = src;
    ctx.resume().then(() => log(`AudioContext start: ${ctx.state}`));
  }
  run.timer = setTimeout(() => checkDue('setTimeout'), delaySec * 1000);
  mediaSession();
  wakeLock();
  status($('wake').checked ? `Test nocny ${v}: włącz YouTube i „Dźwięki w tle”, wróć tutaj i NIE blokuj iPada.`
    : `Test nocny ${v}: teraz włącz YouTube i „Dźwięki w tle”, zablokuj iPada.`);
}
function ringNight() {
  setSession('playback');
  if (run.kind === 'audio') {
    player.loop = false;
    player.src = run.alarmUrl;
    playSafe('sygnał (nocny)');
  } else {
    const ctx = run.ctx;
    log(`AudioContext przy alarmie: ${ctx.state}`);
    ctx.resume().then(() => {
      log(`AudioContext po resume: ${ctx.state}`);
      if (ctx.currentTime < 1) return;
      const s = ctx.createBufferSource(); // drugi sygnał teraz: zegar audio mógł stać
      s.buffer = run.alarmBuf;
      s.connect(ctx.destination);
      s.start();
      run.scheduled?.stop();
      log('Web Audio: sygnał teraz');
    }, (e) => log(`AudioContext resume: błąd ${e.name}`));
  }
}

function checkDue(source) {
  if (!run || run.fired || Date.now() < run.due) return;
  run.fired = true;
  const late = Math.round((Date.now() - run.due) / 1000);
  log(`czas alarmu (wykrył: ${source}, opóźnienie ${late} s)`);
  status(`Sposób ${run.strategy}: czas alarmu minął o ${hhmmss(run.due)}.`);
  if (run.night) { ringNight(); return; }
  if (run.strategy === 2) {
    player.loop = false;
    player.src = run.alarmUrl;
    playSafe('sygnał');
  }
}

// ---------- przyciski ----------
document.querySelectorAll('button[data-s]').forEach((b) => b.addEventListener('click', () => start(Number(b.dataset.s))));
document.querySelectorAll('button[data-n]').forEach((b) => b.addEventListener('click', () => startNight(b.dataset.n)));
$('stop').addEventListener('click', () => stop(false));
$('now').addEventListener('click', () => {
  stop(true);
  run = { strategy: 0, due: Date.now(), fired: true, urls: [] };
  player.src = wavUrl(0, true);
  playSafe('dźwięk teraz');
  setTimeout(() => { if (run?.strategy === 0) stop(true); }, 4000);
});
$('copy').addEventListener('click', async () => {
  const text = `${navigator.userAgent}\nstandalone: ${navigator.standalone === true}\n\n${localStorage.getItem(LOG_KEY) || ''}`;
  try { await navigator.clipboard.writeText(text); status('Dziennik skopiowany.'); }
  catch { status('Nie udało się skopiować: zaznacz dziennik ręcznie.'); }
});
$('clear').addEventListener('click', () => { localStorage.removeItem(LOG_KEY); renderLog(); });

renderLog();
log(`gotowe (${navigator.standalone ? 'ikona na ekranie' : 'Safari'})`);
