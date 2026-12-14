import test from 'node:test';
import assert from 'node:assert/strict';
import { SOUNDS, soundCycle, renderRing, volumeGain, mixdown, SAMPLE_RATE } from '../js/sounds.js';

const peak = (a, from = 0, to = a.length) => {
  let p = 0;
  for (let i = from; i < to; i++) p = Math.max(p, Math.abs(a[i]));
  return p;
};

test('każdy sygnał: niepusty cykl, szczyt 1, bez NaN', () => {
  for (const { id } of SOUNDS) {
    const c = soundCycle(id);
    assert.ok(c.length > SAMPLE_RATE, id);
    assert.ok(Math.abs(peak(c) - 1) < 1e-6, id);
    assert.ok(c.every(Number.isFinite), id);
  }
  assert.throws(() => soundCycle('nie-ma'));
});

test('renderRing: długość, głośność, narastanie', () => {
  const sr = 1000;
  const cycle = new Float32Array(100).fill(1);
  const flat = renderRing(cycle, sr, 10, 0.5, 0);
  assert.equal(flat.length, 10_000);
  assert.ok(Math.abs(peak(flat) - volumeGain(0.5)) < 1e-6);
  const fade = renderRing(cycle, sr, 10, 1, 5);
  assert.ok(Math.abs(fade[0] - 0.1) < 1e-6);
  assert.ok(fade[2500] > 0.5 && fade[2500] < 0.6);
  assert.equal(fade[6000], 1);
  assert.equal(peak(renderRing(cycle, sr, 1, 0, 0)), 0);
});

test('volumeGain: zakres i monotoniczność', () => {
  assert.equal(volumeGain(0), 0);
  assert.equal(volumeGain(1), 1);
  assert.equal(volumeGain(2), 1);
  assert.ok(volumeGain(0.3) < volumeGain(0.6));
});

test('mixdown: średnia kanałów, znormalizowana', () => {
  const out = mixdown([Float32Array.from([0.2, -0.4]), Float32Array.from([0.2, 0])]);
  assert.deepEqual(Array.from(out), [1, -1]);
});

test('buildRing: wielokrotność cyklu, intro narasta, loop pełny', async () => {
  const { buildRing } = await import('../js/sounds.js');
  const sr = 1000;
  const cycle = new Float32Array(700).fill(1); // 0,7 s
  const r = buildRing(cycle, sr, 1, true);
  assert.equal(r.loop.length % 700, 0);
  assert.ok(r.loop.length >= 30 * sr);
  assert.equal(r.intro.length, r.loop.length);
  assert.ok(r.intro[0] < 0.2 && r.intro.at(-1) === 1);
  assert.equal(r.loop[0], 1);
  assert.equal(buildRing(cycle, sr, 1, false).intro.length, 0);
});
