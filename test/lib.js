// Czyste funkcje audio (bez DOM) — testowane w tests/lib.test.mjs (node --test).

// Wzór sygnału: 4 krótkie piknięcia, potem przerwa. Zwraca Float32Array [-1..1].
export function alarmSamples(sampleRate, seconds, volume = 1, freq = 1000) {
  const n = Math.round(sampleRate * seconds);
  const out = new Float32Array(n);
  const beep = 0.12, gap = 0.08, pause = 0.6;
  const period = 4 * (beep + gap) + pause;
  const fade = 0.005;
  const amp = Math.max(0, Math.min(1, volume));
  for (let i = 0; i < n; i++) {
    const t = i / sampleRate;
    const tp = t % period;
    const slot = Math.floor(tp / (beep + gap));
    if (slot > 3) continue;
    const tb = tp - slot * (beep + gap);
    if (tb >= beep) continue;
    const env = Math.min(1, tb / fade, (beep - tb) / fade);
    out[i] = amp * env * Math.sin(2 * Math.PI * freq * t);
  }
  return out;
}

// WAV 16-bit PCM mono: najpierw `silenceSeconds` ciszy, potem próbki `samples`.
export function encodeWav(sampleRate, samples = new Float32Array(0), silenceSeconds = 0) {
  const silent = Math.round(sampleRate * silenceSeconds);
  const total = silent + samples.length;
  const buf = new ArrayBuffer(44 + total * 2);
  const v = new DataView(buf);
  const str = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + total * 2, true); str(8, 'WAVE');
  str(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, 'data'); v.setUint32(40, total * 2, true);
  // cisza = zera, ArrayBuffer już je zawiera
  let o = 44 + silent * 2;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(o, Math.round(s * 32767), true);
  }
  return buf;
}

// Playlista HLS „cisza do godziny alarmu + sygnał”, złożona z gotowych klocków.
// dur: { silence60, silence1 } w sekundach; alarmM3u8: tekst playlisty sygnału; base: absolutny URL katalogu hls/.
export function buildAlarmPlaylist(delaySec, dur, alarmM3u8, base) {
  const n60 = Math.max(0, Math.floor(delaySec / dur.silence60));
  const n1 = Math.max(0, Math.round((delaySec - n60 * dur.silence60) / dur.silence1));
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${Math.ceil(dur.silence60) + 1}`,
    '#EXT-X-MEDIA-SEQUENCE:0', '#EXT-X-PLAYLIST-TYPE:VOD'];
  const seg = (d, name) => lines.push('#EXT-X-DISCONTINUITY', `#EXTINF:${d.toFixed(6)},`, base + name);
  for (let i = 0; i < n60; i++) seg(dur.silence60, 'silence60.ts');
  for (let i = 0; i < n1; i++) seg(dur.silence1, 'silence1.ts');
  lines.push('#EXT-X-DISCONTINUITY');
  for (const l of alarmM3u8.split(/\r?\n/)) {
    if (l.startsWith('#EXTINF')) lines.push(l);
    else if (l && !l.startsWith('#')) lines.push(base + l);
  }
  lines.push('#EXT-X-ENDLIST');
  return { text: lines.join('\n') + '\n', seconds: n60 * dur.silence60 + n1 * dur.silence1 };
}
