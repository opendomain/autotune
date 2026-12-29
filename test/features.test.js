import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, guessType, process as correct, phraseShifts, onsets, hitShifts } from '../js/dsp.js';
import { correction, estimateKey, notesOf, PRESETS, midiOf, degree } from '../js/targets.js';
import { score, advice } from '../js/score.js';
import { parseLyrics, toLrc, lineNow } from '../js/lyrics.js';
import { overlay, split, change, assemble, History } from '../js/comp.js';
import { applyRack, harmonize, RACK } from '../js/rack.js';

const RATE = 48000;
function tone(hz, seconds, amp = 0.3, vibrato = 0) {
  let phase = 0;
  return Float32Array.from({ length: Math.round(seconds * RATE) }, (_, i) => {
    phase += 2 * Math.PI * hz * 2 ** (vibrato * Math.sin(2 * Math.PI * 5.5 * i / RATE) / 1200) / RATE;
    return amp * (Math.sin(phase) + 0.4 * Math.sin(2 * phase) + 0.2 * Math.sin(3 * phase)) / 1.6;
  });
}
const join = (...parts) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length; } return out; };
const rest = s => new Float32Array(Math.round(s * RATE));
const steady = f0 => { const v = [...f0].filter(Boolean).slice(20, -20).sort((a, b) => a - b); return v[v.length >> 1]; };
const cents = (a, b) => 1200 * Math.log2(a / b);

test('A02: guesses use whole words', () => {
  for (const [name, type] of [['custom', 'chords'], ['vox2', 'voice'], ['bass drum', 'drums'], ['Hi-Hat 3', 'drums'], ['A Cappella', 'voice'],
    ['Bass Guitar', 'bass'], ['Lead Guitar', 'melody'], ['lead_vocals', 'voice'], ['Synths', 'chords'], ['Tom 1', 'drums']]) assert.equal(guessType(name), type, name);
});

test('A06: every preset corrects 67 cents towards the reference', () => {
  const reference = analyze(tone(220, 2), RATE);
  const voice = tone(220 * 2 ** (67 / 1200), 2);
  for (const [name, preset] of Object.entries(PRESETS)) {
    const { out } = correct(voice, RATE, reference, { tune: 1 }, 'voice', preset);
    assert.ok(Math.abs(cents(steady(analyze(out, RATE).f0), 220)) <= 15, `${name}: ${cents(steady(analyze(out, RATE).f0), 220)}`);
  }
});

test('scale mode and edited notes need no reference', () => {
  const voice = tone(233, 2); // between A and B of C major, nearer to A#
  const scale = correct(voice, RATE, null, { tune: 1 }, 'voice', { mode: 'scale', allowed: notesOf(0, 'major') });
  assert.ok(Math.abs(cents(steady(analyze(scale.out, RATE).f0), 246.94)) < 15 || Math.abs(cents(steady(analyze(scale.out, RATE).f0), 220)) < 15);
  const edited = correct(voice, RATE, null, { tune: 1 }, 'voice', { edits: [{ start: 0, end: 5, midi: 60 }] });
  assert.ok(Math.abs(cents(steady(analyze(edited.out, RATE).f0), 261.63)) < 15);
  const none = correct(voice, RATE, null, { tune: 1 }, 'voice');
  assert.deepEqual(none.out, voice);
});

test('vibrato is kept or removed', () => {
  const sung = analyze(tone(225, 2, 0.3, 60), RATE).f0;
  const spread = keep => {
    const { ratios } = correction(sung, sung.map(f => (f ? 220 : 0)), 1, { vibrato: keep });
    const out = [...sung.map((f, i) => f * ratios[i])].filter(Boolean).slice(20, -20);
    return Math.max(...out.map(f => Math.abs(cents(f, 220))));
  };
  assert.ok(spread(100) > 35, `kept ${spread(100)}`);
  assert.ok(spread(0) < 20, `removed ${spread(0)}`);
});

test('key estimate and scale degrees', () => {
  const scale = [261.63, 293.66, 329.63, 349.23, 392, 440, 493.88];
  const f0 = [0, 1, 2, 3, 4, 5, 6, 0, 0, 4, 0, 2, 4].flatMap(i => new Array(60).fill(scale[i]));
  const key = estimateKey(f0);
  assert.deepEqual([key.tonic, key.scale], [0, 'major']);
  assert.ok(estimateKey([220, 220]).ambiguous);
  assert.equal(degree(60, 2, notesOf(0, 'major')), 64);
  assert.equal(degree(60, -2, notesOf(0, 'major')), 57);
});

test('A05: moved parts do not cross', () => {
  const env = blocks => { const x = new Float32Array(1000); for (const [a, b] of blocks) x.fill(0.2, a, b); return x; };
  const shifts = phraseShifts(env([[100, 160], [200, 290]]), env([[180, 240], [200, 290]]));
  for (let i = 1; i < shifts.length; i++) assert.ok(shifts[i].start + shifts[i].shift >= shifts[i - 1].end + shifts[i - 1].shift);
  const drums = hitShifts(env([[100, 104], [112, 116]]), env([[106, 110]]));
  assert.ok(drums.filter(d => d.shift).length <= 1);
});

test('A12: a correct take outscores detuned, late and incomplete ones; silence has no score', () => {
  const song = shift => join(rest(1 + shift), tone(220, 1), rest(1), tone(330, 1), rest(1 - shift));
  const reference = analyze(song(0), RATE);
  const of = x => score(analyze(x, RATE), reference);
  const good = of(song(0));
  const detuned = of(join(rest(1), tone(233, 1), rest(1), tone(349, 1), rest(1)));
  const late = of(song(0.3));
  const half = of(join(rest(1), tone(220, 1), rest(3)));
  assert.ok(good.overall >= 95, `good ${good.overall}`);
  for (const bad of [detuned, late, half]) assert.ok(bad.overall < good.overall - 10, `${bad.overall}`);
  assert.equal(of(rest(5)).overall, null);
  // Only what was recorded is judged.
  const first = score(analyze(song(0), RATE), reference, true, 0, 2.5);
  assert.equal(first.phrases.length, 1);
  assert.ok(advice(half).text.includes('missing'));
});

test('lyrics: LRC and plain text', () => {
  const lines = parseLyrics('[ar:someone]\n[offset:500]\n[00:12.50]Second\n[00:02.00][00:20.00]First');
  assert.deepEqual(lines.map(l => [l.time, l.text]), [[1.5, 'First'], [12, 'Second'], [19.5, 'First']]);
  assert.equal(toLrc(lines).split('\n')[1], '[00:12.00]Second');
  assert.equal(lineNow(lines, 13), 1);
  assert.equal(lineNow(lines, 0), -1);
  assert.deepEqual(parseLyrics('one\n\ntwo'), [{ time: null, text: 'one' }, { time: null, text: 'two' }]);
});

test('A09: comping keeps sources intact and can be undone', () => {
  const a = new Float32Array(4000).fill(0.5);
  const b = new Float32Array(4000).fill(-0.5);
  const history = new History([{ take: 'a', from: 0, to: 4, move: 0, gain: 0 }]);
  history.push(overlay(history.state, { take: 'b', from: 1, to: 2 }));
  assert.equal(history.state.length, 3);
  const mix = assemble(history.state, { a, b }, 1000, 4000);
  assert.deepEqual([mix[500], mix[1500], mix[3000]], [0.5, -0.5, 0.5]);
  assert.ok(Math.abs(mix[1000]) < 0.1, 'crossfade');
  assert.ok(a.every(v => v === 0.5));
  assert.equal(history.undo().length, 1);
  assert.equal(history.redo().length, 3);
  assert.equal(split(history.state, 3).length, 4);
  const moved = change(history.state, 1, { move: 1 });
  assert.equal(moved.find(r => r.take === 'b').move, 1);
});

test('A08: the rack bypasses, stays finite and limits', () => {
  const x = tone(220, 1, 0.9);
  assert.deepEqual(applyRack(x, RATE, {}), x);
  for (const name of Object.keys(RACK)) {
    const out = applyRack(x, RATE, { [name]: { on: true, amount: 60 } });
    assert.ok(out.length === x.length && out.every(Number.isFinite), name);
  }
  const limited = applyRack(x, RATE, { limit: { on: true, amount: 100 } });
  assert.ok(Math.max(...limited.map(Math.abs)) <= 0.502);
  const noisy = tone(220, 1, 0.3).map((v, i) => (i < RATE / 2 ? 0 : v) + 0.01 * Math.sin(i * 12.9898) * Math.sin(i * 78.233));
  const clean = applyRack(noisy, RATE, { denoise: { on: true, amount: 80 } });
  const rms = v => Math.hypot(...v.subarray(2000, 20000)) / Math.sqrt(18000);
  assert.ok(rms(clean) < rms(noisy) * 0.6, `${rms(clean)} ${rms(noisy)}`);
});

test('A08: a harmony voice is a third up and silent in rests', () => {
  const x = join(tone(261.63, 1), rest(1));
  const out = harmonize(x, RATE, analyze(x, RATE).f0, 2, notesOf(0, 'major'));
  assert.ok(Math.abs(cents(steady(analyze(out, RATE).f0), 329.63)) < 20);
  assert.ok(Math.max(...out.subarray(RATE * 1.5).map(Math.abs)) < 0.001);
  assert.ok(midiOf(440) === 69);
});

test('A05: phrases 250 ms off are brought within 20 ms', () => {
  const notes = at => { const x = new Float32Array(RATE * 9); [[1, 0.6, 220], [3, 1.1, 262], [6, 0.8, 196]].forEach(([s, d, hz], i) => x.set(tone(hz, d), Math.round((s + at[i]) * RATE))); return x; };
  const reference = analyze(notes([0, 0, 0]), RATE);
  const { out } = correct(notes([0.25, -0.25, 0.25]), RATE, reference, { timing: 1 });
  const starts = x => onsets(analyze(x, RATE).rms);
  const errors = starts(out).map((f, i) => Math.abs(f - starts(notes([0, 0, 0]))[i]) * 10).sort((a, b) => a - b);
  assert.ok(errors.length === 3 && errors[1] <= 20, `${errors}`);
});

test('A07: a take 7.7 dB quieter is brought within 1 dB', () => {
  const x = join(rest(1), tone(220, 2, 0.3), rest(1));
  const { out } = correct(x.map(v => v * 10 ** (-7.7 / 20)), RATE, analyze(x, RATE), { loud: 1 });
  const level = v => Math.hypot(...v.subarray(RATE * 1.5, RATE * 2.5));
  assert.ok(Math.abs(20 * Math.log10(level(out) / level(x))) < 1);
});
