// Sygnały alarmu syntezowane w przeglądarce (bez plików) i składanie dzwonienia.
// Każdy sygnał to jeden „cykl” (Float32Array, szczyt = 1), powtarzany w renderRing.

export const SAMPLE_RATE = 22050; // Safari nie zawsze przyjmuje AudioBuffer < 22050 Hz

function addTone(out, sr, start, dur, freqs, { attack = 0.005, release = 0.01, decay = 0, amps } = {}) {
  const s0 = Math.round(start * sr);
  const n = Math.round(dur * sr);
  for (let i = 0; i < n && s0 + i < out.length; i++) {
    const t = i / sr;
    let env = Math.min(1, t / attack, (dur - t) / release);
    if (decay) env *= Math.exp(-t / decay);
    let v = 0;
    for (let k = 0; k < freqs.length; k++) v += (amps ? amps[k] : 1) * Math.sin(2 * Math.PI * freqs[k] * t);
    out[s0 + i] += env * v;
  }
}

export function normalize(buf) {
  let peak = 0;
  for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
  if (peak > 0) for (let i = 0; i < buf.length; i++) buf[i] /= peak;
  return buf;
}

const cycles = {
  // Klasyczne pikanie: 4 krótkie sygnały i przerwa.
  beep(sr) {
    const out = new Float32Array(Math.round(1.4 * sr));
    for (let k = 0; k < 4; k++) addTone(out, sr, k * 0.2, 0.12, [1000]);
    return out;
  },
  // Dzwonki: trzy tony o barwie dzwonu, wolno gasnące.
  chime(sr) {
    const out = new Float32Array(Math.round(3.2 * sr));
    const notes = [1318.5, 1046.5, 784];
    notes.forEach((f, k) => addTone(out, sr, k * 0.45, 2.2, [f, f * 2.76, f * 5.4], { decay: 0.7, release: 0.3, amps: [1, 0.35, 0.12] }));
    return out;
  },
  // Łagodny: spokojna melodia pentatoniczna, miękki atak.
  gentle(sr) {
    const out = new Float32Array(Math.round(4 * sr));
    const notes = [523.25, 587.33, 659.25, 783.99, 880, 783.99];
    notes.forEach((f, k) => addTone(out, sr, k * 0.45, 0.7, [f, f * 2], { attack: 0.08, release: 0.4, amps: [1, 0.15] }));
    return out;
  },
  // Dzwonek: szybkie drganie jak w starym budziku.
  bell(sr) {
    const out = new Float32Array(Math.round(2.2 * sr));
    for (const start of [0, 0.6]) {
      const s0 = Math.round(start * sr);
      const n = Math.round(0.45 * sr);
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const trem = 0.5 + 0.5 * Math.sign(Math.sin(2 * Math.PI * 22 * t));
        const env = Math.min(1, t / 0.005, (0.45 - t) / 0.02);
        out[s0 + i] += env * trem * (Math.sin(2 * Math.PI * 1800 * t) + 0.5 * Math.sin(2 * Math.PI * 2650 * t));
      }
    }
    return out;
  },
  // Ptaki: krótkie ćwierknięcia (przemiatanie częstotliwości).
  birds(sr) {
    const out = new Float32Array(Math.round(3 * sr));
    const chirps = [[0, 2600, 4200], [0.14, 2800, 4400], [0.28, 2700, 4000], [1.2, 3400, 2400], [1.36, 3500, 2500], [2.0, 2400, 3900]];
    for (const [start, f0, f1] of chirps) {
      const s0 = Math.round(start * sr);
      const dur = 0.09;
      let phase = 0;
      for (let i = 0; i < Math.round(dur * sr); i++) {
        const t = i / sr;
        const f = f0 + ((f1 - f0) * t) / dur;
        phase += (2 * Math.PI * f) / sr;
        out[s0 + i] += Math.sin(Math.PI * (t / dur)) * Math.sin(phase);
      }
    }
    return out;
  },
};

export const SOUNDS = [
  { id: 'chime', name: 'Dzwonki' },
  { id: 'gentle', name: 'Łagodna melodia' },
  { id: 'birds', name: 'Ptaki' },
  { id: 'beep', name: 'Pikanie' },
  { id: 'bell', name: 'Dzwonek budzika' },
];

export function soundCycle(id, sr = SAMPLE_RATE) {
  const make = cycles[id];
  if (!make) throw new Error(`nieznany sygnał: ${id}`);
  return normalize(make(sr));
}

// Głośność z suwaka (0..1) → wzmocnienie. Kwadrat daje równiejszą skalę dla ucha.
export const volumeGain = (v) => Math.max(0, Math.min(1, v)) ** 2;

// Dzwonienie: cykl powtarzany przez `seconds`, z głośnością i opcjonalnym narastaniem
// (od 10% do pełnej w `fadeSeconds`).
export function renderRing(cycle, sr, seconds, volume, fadeSeconds = 0) {
  const n = Math.round(seconds * sr);
  const out = new Float32Array(n);
  const gain = volumeGain(volume);
  const fadeN = Math.round(fadeSeconds * sr);
  for (let i = 0; i < n; i++) {
    const f = fadeN > 0 && i < fadeN ? 0.1 + (0.9 * i) / fadeN : 1;
    out[i] = cycle[i % cycle.length] * gain * f;
  }
  return out;
}

// Mono z wielu kanałów (np. z decodeAudioData), znormalizowane.
export function mixdown(channels) {
  const n = channels[0].length;
  const out = new Float32Array(n);
  for (const ch of channels) for (let i = 0; i < n; i++) out[i] += ch[i] / channels.length;
  return normalize(out);
}

// Dzwonienie jako dwa kawałki: `intro` (narastanie, gra raz) i `loop` (pełna głośność, w pętli).
// Długości to wielokrotności cyklu, więc przejście jest płynne. Pamięć nie zależy od czasu dzwonienia.
export function buildRing(cycle, sr, volume, fade, minSeconds = 30) {
  const cycleSec = cycle.length / sr;
  const reps = Math.max(1, Math.ceil(minSeconds / cycleSec));
  const loop = renderRing(cycle, sr, reps * cycleSec, volume, 0);
  const intro = fade ? renderRing(cycle, sr, reps * cycleSec, volume, Math.min(30, reps * cycleSec)) : new Float32Array(0);
  return { sr, intro, loop };
}
