import test from 'node:test';
import assert from 'node:assert/strict';
import { alarmSamples, encodeWav } from '../test/lib.js';

test('alarmSamples: długość i głośność', () => {
  const s = alarmSamples(8000, 2, 0.5);
  assert.equal(s.length, 16000);
  const peak = s.reduce((m, x) => Math.max(m, Math.abs(x)), 0);
  assert.ok(peak > 0.45 && peak <= 0.5, `peak=${peak}`);
  assert.equal(alarmSamples(8000, 1, 0).every((x) => x === 0), true);
});

test('encodeWav: nagłówek i cisza przed sygnałem', () => {
  const alarm = alarmSamples(8000, 1, 1);
  const buf = encodeWav(8000, alarm, 3);
  const v = new DataView(buf);
  const tag = (o) => String.fromCharCode(...new Uint8Array(buf, o, 4));
  assert.equal(tag(0), 'RIFF');
  assert.equal(tag(8), 'WAVE');
  assert.equal(v.getUint32(24, true), 8000);
  assert.equal(v.getUint32(40, true), (3 * 8000 + 8000) * 2);
  assert.equal(buf.byteLength, 44 + (4 * 8000) * 2);
  // pierwsze 3 s to cisza
  for (let i = 0; i < 3 * 8000; i += 997) assert.equal(v.getInt16(44 + i * 2, true), 0);
  // potem jest dźwięk
  let nonZero = false;
  for (let i = 3 * 8000; i < 4 * 8000; i++) if (v.getInt16(44 + i * 2, true) !== 0) { nonZero = true; break; }
  assert.ok(nonZero);
});
