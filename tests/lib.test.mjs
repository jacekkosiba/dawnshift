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

test('buildAlarmPlaylist: cisza trafia w opóźnienie, sygnał na końcu', async () => {
  const { buildAlarmPlaylist } = await import('../test/lib.js');
  const dur = { silence60: 60.046803, silence1: 1.068118 };
  const alarm = '#EXTM3U\n#EXTINF:10.0,\nalarm_000.ts\n#EXTINF:5.0,\nalarm_001.ts\n#EXT-X-ENDLIST\n';
  for (const delay of [0, 59, 120, 3600, 10 * 3600 + 17]) {
    const { text, seconds } = buildAlarmPlaylist(delay, dur, alarm, 'https://x/hls/');
    assert.ok(Math.abs(seconds - delay) <= dur.silence1 / 2 + 1e-9, `delay=${delay} seconds=${seconds}`);
    assert.match(text, /https:\/\/x\/hls\/alarm_000\.ts\n#EXTINF:5\.0,\nhttps:\/\/x\/hls\/alarm_001\.ts\n#EXT-X-ENDLIST\n$/);
  }
  const ten = buildAlarmPlaylist(10 * 3600, dur, alarm, 'https://x/hls/').text;
  assert.ok(ten.length < 200_000, `playlista ${ten.length} B`);
});

test('encodeWavParts = encodeWav sklejonych kawałków', async () => {
  const { encodeWavParts } = await import('../js/wav.js');
  const a = Float32Array.from([0.5, -0.5, 1]);
  const b = Float32Array.from([0.25]);
  const joined = Float32Array.from([...a, ...b, ...b]);
  assert.deepEqual(new Uint8Array(encodeWavParts(8000, [a, b, b])), new Uint8Array(encodeWav(8000, joined)));
});
