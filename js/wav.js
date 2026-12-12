// Kodowanie WAV (wspólne dla aplikacji i strony testowej).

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

// WAV z kilku kawałków po kolei (ten sam kawałek można podać wiele razy), bez sklejania w pamięci.
export function encodeWavParts(sampleRate, parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const buf = new ArrayBuffer(44 + total * 2);
  const v = new DataView(buf);
  const head = new Uint8Array(encodeWav(sampleRate, new Float32Array(0)));
  new Uint8Array(buf).set(head.subarray(0, 44));
  v.setUint32(4, 36 + total * 2, true);
  v.setUint32(40, total * 2, true);
  let o = 44;
  for (const p of parts) {
    for (let i = 0; i < p.length; i++, o += 2) v.setInt16(o, Math.round(Math.max(-1, Math.min(1, p[i])) * 32767), true);
  }
  return buf;
}
