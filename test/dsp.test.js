// node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { HOP, analyze, place, process, retime, phraseShifts } from '../js/dsp.js';

const SR = 48000;

/** A sung-like tone: a few harmonics, in notes of [start, seconds, Hz, level]. */
function song(notes, seconds = 6) {
  const x = new Float32Array(seconds * SR);
  for (const [start, length, hz, level = 0.3] of notes) {
    for (let i = 0; i < length * SR; i++) {
      const t = i / SR;
      const envelope = Math.min(1, t / 0.03, (length - t) / 0.05);
      let v = 0;
      for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * hz * h * t) / h;
      x[Math.round(start * SR) + i] = v * level * envelope / 2;
    }
  }
  return x;
}

const middle = (values, from, to) => {
  const part = [...values.slice(Math.round(from / HOP), Math.round(to / HOP))].filter(Boolean).sort((a, b) => a - b);
  return part[part.length >> 1];
};
const cents = (a, b) => 1200 * Math.log2(a / b);

const guide = song([[1, 0.8, 220], [2.5, 0.5, 262], [3.8, 1.1, 196]]);
const reference = analyze(guide, SR);

test('finds pitch', () => {
  assert.ok(Math.abs(cents(middle(reference.f0, 1.1, 1.7), 220)) < 5);
  assert.ok(Math.abs(cents(middle(reference.f0, 3.9, 4.8), 196)) < 5);
});

test('auto tune moves the pitch to the guide, by the chosen amount', () => {
  const flat = song([[1, 0.8, 208], [2.5, 0.5, 275], [3.8, 1.1, 185]]);
  for (const [tune, left] of [[1, 0], [0.5, 0.5]]) {
    const { out } = process(flat, SR, reference, { tune });
    const got = analyze(out, SR).f0;
    for (const [from, to, sung, target] of [[1.1, 1.7, 208, 220], [2.6, 2.9, 275, 262], [3.9, 4.8, 185, 196]]) {
      const error = cents(middle(got, from, to), target) - left * cents(sung, target);
      assert.ok(Math.abs(error) < 15, `tune ${tune} at ${from}s is off by ${error.toFixed(1)} cents`);
    }
  }
});

test('auto tune keeps the octave of the singer', () => {
  const { out } = process(song([[1, 0.8, 104]]), SR, reference, { tune: 1 });
  assert.ok(Math.abs(cents(middle(analyze(out, SR).f0, 1.1, 1.7), 110)) < 15);
});

const onset = x => x.findIndex(v => Math.abs(v) > 0.02) / SR;

test('auto timing delays an early singer and advances a late one', () => {
  for (const offset of [-0.3, 0.25]) {
    const sung = song([[1 + offset, 0.8, 220], [2.5 + offset, 0.5, 262], [3.8 + offset, 1.1, 196]]);
    const shifts = phraseShifts(analyze(sung, SR).rms, reference.rms);
    for (const { shift } of shifts) assert.ok(Math.abs(shift * HOP + offset) <= 0.02, `shift ${shift * HOP}`);
    assert.ok(Math.abs(onset(retime(sung, SR, shifts, 1)) - onset(guide)) < 0.03);
    assert.ok(Math.abs(onset(retime(sung, SR, shifts, 0.5)) - onset(guide) - offset / 2) < 0.03);
  }
});

test('auto loud moves the level to the guide', () => {
  const quiet = guide.map(v => v * 0.25);
  const level = x => analyze(x, SR).rms[140];
  assert.ok(Math.abs(level(process(quiet, SR, reference, { loud: 1 }).out) / level(guide) - 1) < 0.1);
  assert.ok(Math.abs(level(process(quiet, SR, reference, { loud: 0.5 }).out) / level(guide) - 0.5) < 0.05);
});

test('all amounts at 0 leave the recording as it is', () => {
  assert.deepEqual(process(guide, SR, reference, {}).out, guide);
});

test('places a take on the song timeline', () => {
  const take = Float32Array.from([1, 2, 3, 4]);
  assert.deepEqual([...place(take, 1, 2, 5)], [0, 0, 1, 2, 3]);
  assert.deepEqual([...place(take, 1, -2, 5)], [3, 4, 0, 0, 0]);
  assert.deepEqual([...place(take, 1, 9, 3)], [0, 0, 0]);
});
