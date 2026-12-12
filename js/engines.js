// Silniki odtwarzania alarmu. Wspólny interfejs:
//   arm(at: Date, ring: { sr, intro, loop })  — wywołać w geście użytkownika (iOS wymaga gestu do startu dźwięku)
//   tick(now) → true, gdy właśnie zaczęło dzwonić
//   snooze(at: Date), stop()
// Haki: onEvent(text) do dziennika, onProblem(text) przy przerwaniu odtwarzania.
//
// Który silnik działa przy zablokowanym iPadzie, rozstrzyga strona test/ (sposób 2 = loop, 3 = webaudio).

import { encodeWav } from './wav.js';

const SILENT_SR = 8000;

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
    if (!this.armed || this.ringing || !this.at || now < this.at.getTime()) return false;
    this.ringing = true;
    this.startRing(now);
    return true;
  }
}

// Element <audio>: przez noc gra cicha pętla, o czasie JS podmienia źródło na dzwonienie.
export class LoopEngine extends Base {
  constructor(audio, hooks) {
    super(hooks);
    this.audio = audio;
    this.urls = [];
    this.switchedAt = 0; // zdarzenia 'pause' po naszej podmianie źródła przychodzą asynchronicznie
    audio.addEventListener('pause', () => {
      if (this.armed && !audio.ended && performance.now() - this.switchedAt > 1500) {
        this.problem('Odtwarzanie przerwane (rozłączone słuchawki albo inny dźwięk).');
      }
    });
    audio.addEventListener('ended', () => {
      if (this.armed && this.ringing && this.phase === 'intro') this.play(this.loopUrl, true, 'dzwonienie (pętla)');
    });
    audio.addEventListener('error', () => this.armed && this.problem(`Błąd odtwarzania (${audio.error?.code}).`));
  }
  url(samples, sr) {
    const u = URL.createObjectURL(new Blob([encodeWav(sr, samples)], { type: 'audio/wav' }));
    this.urls.push(u);
    return u;
  }
  play(src, loop, label) {
    this.switchedAt = performance.now();
    this.phase = label.startsWith('dzwonienie') ? (loop ? 'loop' : 'intro') : 'silence';
    this.audio.loop = loop;
    this.audio.src = src;
    this.audio.play().then(() => this.event(`${label}: gra`), (e) => this.problem(`${label}: nie można odtworzyć (${e.name}).`));
  }
  arm(at, ring) {
    this.stop();
    this.armed = true;
    this.at = at;
    this.silentUrl ??= this.url(new Float32Array(SILENT_SR * 10), SILENT_SR);
    this.play(this.silentUrl, true, 'cicha pętla'); // najpierw play() w geście, potem cięższa praca
    this.introUrl = ring.intro.length ? this.url(ring.intro, ring.sr) : null;
    this.loopUrl = this.url(ring.loop, ring.sr);
  }
  startRing() {
    if (this.introUrl) this.play(this.introUrl, false, 'dzwonienie (narastanie)');
    else this.play(this.loopUrl, true, 'dzwonienie (pętla)');
  }
  snooze(at) {
    this.ringing = false;
    this.at = at;
    this.play(this.silentUrl, true, 'drzemka');
  }
  stop() {
    this.armed = false;
    this.ringing = false;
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
export class WebAudioEngine extends Base {
  arm(at, ring) {
    this.stop();
    this.armed = true;
    this.at = at;
    if (navigator.audioSession) navigator.audioSession.type = 'playback';
    const ctx = new AudioContext();
    this.ctx = ctx;
    let wasRunning = false;
    ctx.onstatechange = () => {
      this.event(`AudioContext: ${ctx.state}`);
      if (ctx.state === 'running') wasRunning = true;
      else if (this.armed && wasRunning && ctx.state !== 'closed') this.problem('Dźwięk wstrzymany przez system.');
    };
    const keep = ctx.createBufferSource();
    keep.buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    keep.loop = true;
    keep.connect(ctx.destination);
    keep.start();
    ctx.resume();
    const buffer = (s) => {
      const b = ctx.createBuffer(1, s.length, ring.sr);
      b.copyToChannel(s, 0);
      return b;
    };
    this.introBuf = ring.intro.length ? buffer(ring.intro) : null;
    this.loopBuf = buffer(ring.loop);
    this.schedule(at);
  }
  schedule(at) {
    this.cancel();
    const ctx = this.ctx;
    let when = ctx.currentTime + Math.max(0, (at.getTime() - Date.now()) / 1000);
    this.event(`zaplanowano za ${Math.round(when - ctx.currentTime)} s`);
    this.sources = [];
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
    this.sources.push(l);
  }
  cancel() {
    for (const s of this.sources || []) try { s.stop(); } catch { /* jeszcze nie grał */ }
    this.sources = [];
  }
  startRing(now) {
    // Dźwięk startuje sam; jeśli zegar AudioContext stał (iPad uśpił kontekst), uruchom od razu.
    const late = (now - this.at.getTime()) / 1000;
    if (late > 5) { this.event(`spóźnienie ${Math.round(late)} s: start ręczny`); this.ctx.resume(); this.schedule(new Date(now)); }
  }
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
    this.ctx?.close();
    this.ctx = null;
  }
}

export const ENGINES = [
  { id: 'loop', name: 'Cicha pętla + zegar (sposób 2)', make: (audio, hooks) => new LoopEngine(audio, hooks) },
  { id: 'webaudio', name: 'Web Audio (sposób 3)', make: (audio, hooks) => new WebAudioEngine(hooks) },
];
