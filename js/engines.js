// Silniki odtwarzania alarmu. Wspólny interfejs:
//   arm(at: Date, ring: { sr, intro, loop }, { maxRingMin })  — wywołać w geście użytkownika
//   resumeAudio() — wznów dźwięk zatrzymany przez system (gest albo przycisk play)
//   preview(samples, sr, seconds) → true, jeśli odsłuch poszedł przez silnik (budzik włączony)
//       (iOS wymaga gestu do startu dźwięku)
//   next(at: Date)  — po dzwonieniu/drzemce: cisza do następnego alarmu, bez gestu (dźwięk już gra)
//   tick(now) → null | 'ring' (właśnie zaczęło dzwonić) | 'missed' (JS spał za długo)
//   isActive() → czy dźwięk naprawdę działa (do statusu „budzik włączony”)
//   stop()  — całkowite wyłączenie (koniec planu)
// Haki: onEvent(text) do dziennika, onProblem(key, params) (klucz i18n p_*), onChange() przy zmianie stanu.
//
// Zasada: alarm dzwoni zawsze. iPadOS sam kieruje dźwięk do słuchawek, gdy są połączone, inaczej do głośnika.
// Rozłączenie słuchawek pauzuje element <audio>, więc od razu wznawiamy odtwarzanie (pójdzie z głośnika).
//
// Tryb nocny (test nocny A na iPadzie, 2026-12-13, silnik loop): przez noc sesja „ambient”, więc cisza miesza się z YouTube
// i „Dźwiękami w tle”, zamiast je przerywać. O czasie alarmu sesja „playback” i sygnał w słuchawkach.
// Warunek: Dawnshift na ekranie, iPad niezablokowany (zablokowany iPad przy grającym YouTube usypia stronę).
// WebAudioEngine zostaje na „playback” (wariant ambient + AudioContext nie był sprawdzony na iPadzie).

import { encodeWavParts } from './wav.js';

const SILENT_SR = 8000;
const MAX_WAV_SECONDS = 600; // dzwonienie w jednym pliku (w pętli); 10 min ≈ 26 MB przy 22050 Hz
const MAX_LATE_MS = 60 * 60000; // silnik zależny od JS: alarm spóźniony o godzinę uznajemy za przepadły

// 'ambient': czekanie (miesza się z innymi aplikacjami), 'playback': dzwonienie
function session(type) {
  if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type;
}
const hm = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

class Base {
  constructor(hooks) {
    this.hooks = hooks;
    this.at = null;
    this.ringing = false;
    this.armed = false;
  }
  event(t) { this.hooks.onEvent?.(t); }
  problem(key, params) { this.hooks.onProblem?.(key, params); }
  changed() { this.hooks.onChange?.(); }
  tick(now = Date.now()) {
    if (!this.armed || this.ringing || !this.at || now < this.at.getTime()) return null;
    if (this.requiresJs && now - this.at.getTime() > MAX_LATE_MS) {
      this.problem('p_missedAsleep', { t: hm(this.at) });
      return 'missed';
    }
    this.ringing = true;
    this.startRing(now);
    return 'ring';
  }
}

// Element <audio>: przez noc gra cicha pętla, o czasie JS podmienia źródło na dzwonienie.
export class LoopEngine extends Base {
  requiresJs = true;
  constructor(audio, hooks) {
    super(hooks);
    this.audio = audio;
    this.urls = [];
    this.resumes = []; // czasy wznowień po pauzie z zewnątrz (ochrona przed pętlą)
    audio.addEventListener('pause', () => {
      // Nasza własna podmiana źródła: play() od razu zeruje „paused”, więc spóźnione zdarzenie nic nie robi.
      if (!this.armed || audio.ended || !audio.paused) return;
      // System zatrzymał dźwięk (rozłączone słuchawki, inny dźwięk): wznów od razu — pójdzie z głośnika.
      const now = performance.now();
      this.resumes = this.resumes.filter((t) => now - t < 10000);
      if (this.resumes.length >= 5) { this.event('pauza z zewnątrz: za często, stop'); this.problem('p_alarmOff'); this.changed(); return; }
      this.resumes.push(now);
      this.event('pauza z zewnątrz: wznawiam');
      audio.play().then(
        () => { this.event('wznowione'); this.changed(); },
        (e) => { if (e.name === 'AbortError') return; this.event(`wznowienie nieudane: ${e.name}`); this.problem('p_alarmOff'); this.changed(); },
      );
    });
    audio.addEventListener('playing', () => this.changed());
    audio.addEventListener('error', () => this.armed && this.problem('p_error', { err: audio.error?.code }));
  }
  url(parts, sr) {
    const u = URL.createObjectURL(new Blob([encodeWavParts(sr, parts)], { type: 'audio/wav' }));
    this.urls.push(u);
    return u;
  }
  play(src, label) {
    this.audio.loop = true;
    this.audio.src = src;
    this.audio.play().then(
      () => { this.event(`${label}: gra`); this.changed(); },
      (e) => {
        if (e.name === 'AbortError') return;
        this.event(`${label}: błąd ${e.name}`);
        this.problem('p_alarmOff');
        this.changed();
      },
    );
  }
  arm(at, ring, { maxRingMin = 10 } = {}) {
    this.release();
    session('ambient');
    this.armed = true;
    this.ringing = false;
    this.at = at;
    this.silentUrl ??= this.url([new Float32Array(SILENT_SR * 10)], SILENT_SR);
    this.play(this.silentUrl, 'cicha pętla'); // najpierw play() w geście, potem cięższa praca
    // Jeden plik: narastanie + pełna głośność, odtwarzany w pętli (bez zależności od zdarzenia 'ended').
    const seconds = Math.min(MAX_WAV_SECONDS, maxRingMin * 60);
    const parts = ring.intro.length ? [ring.intro] : [];
    let len = ring.intro.length;
    do { parts.push(ring.loop); len += ring.loop.length; } while (len < seconds * ring.sr);
    this.ringUrl = this.url(parts, ring.sr);
  }
  isActive() { return this.armed && !this.audio.paused; }
  startRing() { session('playback'); this.play(this.ringUrl, 'dzwonienie'); }
  // W geście albo przyciskiem play: wznów dźwięk, który zatrzymał system (także w czasie dzwonienia).
  resumeAudio() {
    if (!this.armed || !this.audio.paused) return;
    this.resumes = [];
    const want = this.ringing ? this.ringUrl : this.silentUrl;
    session(this.ringing ? 'playback' : 'ambient');
    if (this.audio.src !== want) { this.play(want, 'wznowienie'); return; }
    // To samo źródło: wznów od miejsca przerwania (dzwonienie bez ponownego cichego wejścia).
    this.audio.play().then(() => { this.event('wznowione'); this.changed(); }, (e) => { if (e.name !== 'AbortError') { this.problem('p_alarmOff'); this.changed(); } });
  }
  // Odsłuch przez ten sam element: drugi <audio> mógłby zatrzymać cichą pętlę.
  preview(samples, sr, seconds) {
    if (!this.isActive() || this.ringing) return false;
    if (this.previewUrl) { URL.revokeObjectURL(this.previewUrl); this.urls = this.urls.filter((u) => u !== this.previewUrl); }
    const url = this.url([samples], sr);
    this.previewUrl = url;
    this.play(url, 'odsłuch');
    clearTimeout(this.previewTimer);
    this.previewTimer = setTimeout(() => {
      if (this.armed && !this.ringing && this.audio.src === url) this.play(this.silentUrl, 'koniec odsłuchu');
    }, seconds * 1000);
    return true;
  }
  next(at) {
    this.ringing = false;
    this.at = at;
    session('ambient');
    this.play(this.silentUrl, 'cisza do następnego alarmu');
  }
  release() {
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    for (const u of this.urls) if (u !== this.silentUrl) URL.revokeObjectURL(u);
    this.urls = this.silentUrl ? [this.silentUrl] : [];
  }
  stop() {
    this.armed = false;
    this.ringing = false;
    this.at = null;
    this.release();
    this.changed();
  }
}

// Web Audio: dzwonienie zaplanowane na zegarze AudioContext; cicha pętla podtrzymuje sesję.
// Web Audio nie jest pauzowane przy rozłączeniu słuchawek: dźwięk sam przechodzi na głośnik.
export class WebAudioEngine extends Base {
  requiresJs = false;
  ensureContext() {
    if (this.ctx) return this.ctx;
    const ctx = new AudioContext();
    this.ctx = ctx;
    let wasRunning = false;
    ctx.onstatechange = () => {
      this.event(`AudioContext: ${ctx.state}`);
      if (ctx.state === 'running') {
        // Po wstrzymaniu zegar audio stał: zaplanuj od nowa względem prawdziwej godziny.
        if (wasRunning && this.armed) this.schedule(this.ringing ? new Date() : this.at);
        wasRunning = true;
      } else if (this.armed) this.problem('p_alarmOff');
      this.changed();
    };
    const keep = ctx.createBufferSource();
    keep.buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    keep.loop = true;
    keep.connect(ctx.destination);
    keep.start();
    return ctx;
  }
  wake() {
    const ctx = this.ctx;
    ctx.resume().catch(() => {}).finally(() => {
      if (this.armed && ctx.state !== 'running') this.problem('p_alarmOff');
      this.changed();
    });
  }
  arm(at, ring, { maxRingMin = 10 } = {}) {
    this.cancel();
    session('playback');
    const ctx = this.ensureContext();
    this.armed = true;
    this.ringing = false;
    this.at = at;
    this.maxRingSec = maxRingMin * 60;
    const buffer = (s) => {
      const b = ctx.createBuffer(1, s.length, ring.sr);
      b.copyToChannel(s, 0);
      return b;
    };
    this.introBuf = ring.intro.length ? buffer(ring.intro) : null;
    this.loopBuf = buffer(ring.loop);
    this.wake();
    this.schedule(at);
  }
  isActive() { return this.armed && this.ctx?.state === 'running'; }
  resumeAudio() { if (this.armed && this.ctx?.state !== 'running') this.wake(); }
  preview(samples, sr, seconds) {
    if (!this.isActive() || this.ringing) return false;
    const b = this.ctx.createBuffer(1, samples.length, sr);
    b.copyToChannel(samples, 0);
    const s = this.ctx.createBufferSource();
    s.buffer = b;
    s.connect(this.ctx.destination);
    s.start();
    s.stop(this.ctx.currentTime + seconds);
    return true;
  }
  schedule(at) {
    this.cancel();
    const ctx = this.ctx;
    const start = ctx.currentTime + Math.max(0, (at.getTime() - Date.now()) / 1000);
    this.startWhen = start;
    this.event(`zaplanowano za ${Math.round(start - ctx.currentTime)} s`);
    let when = start;
    if (this.introBuf) {
      const s = ctx.createBufferSource();
      s.buffer = this.introBuf;
      s.connect(ctx.destination);
      s.start(when);
      this.sources.push(s);
      when += this.introBuf.duration;
    }
    const l = ctx.createBufferSource();
    l.buffer = this.loopBuf;
    l.loop = true;
    l.connect(ctx.destination);
    l.start(when);
    l.stop(start + this.maxRingSec); // limit dzwonienia działa też, gdy JS śpi
    this.sources.push(l);
  }
  cancel() {
    for (const s of this.sources || []) try { s.stop(); } catch { /* jeszcze nie grał */ }
    this.sources = [];
  }
  startRing(now) {
    // Decyduje zegar audio: jeśli dzwonienie już trwa, nie ruszaj go (JS mógł po prostu spać).
    const ctx = this.ctx;
    if (ctx.state !== 'running' || ctx.currentTime < this.startWhen - 1) {
      this.event('zegar audio nie dotarł do alarmu: start od razu');
      this.wake();
      this.schedule(new Date(now));
    }
  }
  next(at) {
    this.ringing = false;
    this.at = at;
    session('playback');
    this.schedule(at);
  }
  stop() {
    this.armed = false;
    this.ringing = false;
    this.at = null;
    this.cancel();
    this.ctx?.suspend().catch(() => {});
    this.changed();
  }
}

// Nazwy w UI: i18n engine_<id>.
export const ENGINES = [
  { id: 'loop', make: (audio, hooks) => new LoopEngine(audio, hooks) },
  { id: 'webaudio', make: (audio, hooks) => new WebAudioEngine(hooks) },
];
