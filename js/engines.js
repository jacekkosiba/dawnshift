// Silniki odtwarzania alarmu. Wspólny interfejs:
//   arm(at: Date, ring: { sr, intro, loop }, { maxRingMin })  — wywołać w geście użytkownika
//       (iOS wymaga gestu do startu dźwięku)
//   tick(now) → null | 'ring' (właśnie zaczęło dzwonić) | 'missed' (alarm nie zagrał; powód w hakach)
//   snooze(at: Date), stop(), resume() (gest: wznów po przerwaniu)
// Haki: onEvent(text) do dziennika, onProblem(text) przy przerwaniu odtwarzania.
//
// Zasada: alarm gra tylko w słuchawkach. Rozłączenie słuchawek Bluetooth zatrzymuje element <audio>;
// wtedy nie wznawiamy go sami, bo dźwięk poszedłby z głośnika iPada.
//
// Który silnik działa przy zablokowanym iPadzie, rozstrzyga strona test/ (sposób 2 = loop, 3 = webaudio).

import { encodeWavParts } from './wav.js';

const SILENT_SR = 8000;
const MAX_WAV_SECONDS = 600; // dzwonienie w jednym pliku (w pętli); 10 min ≈ 26 MB przy 22050 Hz
const MAX_LATE_MS = 60 * 60000; // silnik zależny od JS: alarm spóźniony o godzinę uznajemy za przepadły

function playbackSession() {
  if (navigator.audioSession) navigator.audioSession.type = 'playback';
}

class Base {
  constructor(hooks) {
    this.hooks = hooks;
    this.at = null;
    this.ringing = false;
    this.armed = false;
  }
  event(t) { this.hooks.onEvent?.(t); }
  problem(t) { this.hooks.onProblem?.(t); }
  tick(now = Date.now()) {
    if (!this.armed || this.ringing || !this.at || now < this.at.getTime()) return null;
    const late = now - this.at.getTime();
    if (this.requiresJs && late > MAX_LATE_MS) {
      this.problem(`Alarm o ${this.at.toLocaleTimeString('pl-PL', { hour: 'numeric', minute: '2-digit' })} nie zagrał: iPad uśpił aplikację.`);
      this.stop();
      return 'missed';
    }
    if (this.startRing(now) === false) { this.stop(); return 'missed'; }
    this.ringing = true;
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
    this.halted = false;
    this.switchedAt = 0; // zdarzenia 'pause' po naszej podmianie źródła przychodzą asynchronicznie
    audio.addEventListener('pause', () => {
      if (this.armed && !audio.ended && performance.now() - this.switchedAt > 1500) {
        this.halted = true;
        this.problem('Odtwarzanie przerwane (rozłączone słuchawki albo inny dźwięk). Alarm nie zagra z głośnika: połącz słuchawki i naciśnij „Wznów”.');
      }
    });
    audio.addEventListener('error', () => this.armed && this.problem(`Błąd odtwarzania (${audio.error?.code}).`));
  }
  url(parts, sr) {
    const u = URL.createObjectURL(new Blob([encodeWavParts(sr, parts)], { type: 'audio/wav' }));
    this.urls.push(u);
    return u;
  }
  play(src, label) {
    this.switchedAt = performance.now();
    this.halted = false;
    this.audio.loop = true;
    this.audio.src = src;
    this.audio.play().then(
      () => this.event(`${label}: gra`),
      (e) => { if (e.name !== 'AbortError') this.problem(`${label}: nie można odtworzyć (${e.name}).`); },
    );
  }
  arm(at, ring, { maxRingMin = 10 } = {}) {
    this.stop();
    playbackSession();
    this.armed = true;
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
  startRing() {
    if (this.halted) {
      this.problem('Alarm nie zagrał: odtwarzanie było przerwane (słuchawki rozłączone?).');
      return false;
    }
    this.play(this.ringUrl, 'dzwonienie');
    return true;
  }
  resume() {
    if (this.armed && !this.ringing) this.play(this.silentUrl, 'wznowienie');
  }
  snooze(at) {
    this.ringing = false;
    this.at = at;
    this.play(this.silentUrl, 'drzemka');
  }
  stop() {
    this.armed = false;
    this.ringing = false;
    this.halted = false;
    this.at = null;
    this.switchedAt = performance.now();
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    for (const u of this.urls) if (u !== this.silentUrl) URL.revokeObjectURL(u);
    this.urls = this.silentUrl ? [this.silentUrl] : [];
  }
}

// Web Audio: dzwonienie zaplanowane na zegarze AudioContext; cicha pętla podtrzymuje sesję.
// Uwaga: Web Audio nie jest pauzowane przy rozłączeniu słuchawek, więc może zagrać z głośnika.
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
        if (wasRunning && this.armed && !this.ringing) this.schedule(this.at);
        wasRunning = true;
      } else if (this.armed) this.problem('Dźwięk wstrzymany przez system.');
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
      if (this.armed && ctx.state !== 'running') this.problem('Nie udało się włączyć dźwięku: naciśnij „Rozbrój” i „Uzbrój”.');
    });
  }
  arm(at, ring, { maxRingMin = 10 } = {}) {
    this.cancel();
    playbackSession();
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
    return true;
  }
  resume() { if (this.armed) this.wake(); }
  snooze(at) {
    this.ringing = false;
    this.at = at;
    this.schedule(at);
  }
  stop() {
    this.armed = false;
    this.ringing = false;
    this.at = null;
    this.cancel();
    this.ctx?.suspend().catch(() => {});
  }
}

export const ENGINES = [
  { id: 'loop', name: 'Cicha pętla + zegar (sposób 2)', make: (audio, hooks) => new LoopEngine(audio, hooks) },
  { id: 'webaudio', name: 'Web Audio (sposób 3; może zagrać z głośnika)', make: (audio, hooks) => new WebAudioEngine(hooks) },
];
