// What the pitch is moved towards: the reference track, a scale, or notes that were edited. Plain functions.

const HOP = 0.01;

export const midiOf = hz => 69 + 12 * Math.log2(hz / 440);
export const hzOf = midi => 440 * 2 ** ((midi - 69) / 12);
export const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  'harmonic minor': [0, 2, 3, 5, 7, 8, 11],
  'major pentatonic': [0, 2, 4, 7, 9],
  'minor pentatonic': [0, 3, 5, 7, 10],
  blues: [0, 3, 5, 6, 7, 10],
  chromatic: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
};

/** The pitch classes (0 = C) of a scale. */
export const notesOf = (tonic, scale) => SCALES[scale].map(step => (tonic + step) % 12);

/** retune: how fast the pitch moves to the note (ms). vibrato: how much is kept. glide: smoothing between notes (ms). */
export const PRESETS = {
  Natural: { strength: 60, retune: 200, vibrato: 100, glide: 120 },
  Studio: { strength: 100, retune: 80, vibrato: 80, glide: 60 },
  Strong: { strength: 100, retune: 30, vibrato: 40, glide: 30 },
  Robotic: { strength: 100, retune: 0, vibrato: 0, glide: 0 },
};

export function nearestAllowed(midi, allowed) {
  let best = null;
  for (let note = Math.floor(midi) - 12; note <= Math.ceil(midi) + 12; note++) {
    if (allowed.includes(((note % 12) + 12) % 12) && (best === null || Math.abs(note - midi) < Math.abs(best - midi))) best = note;
  }
  return best;
}

// Krumhansl-Kessler key profiles.
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function correlation(a, b) {
  const mean = list => list.reduce((s, v) => s + v, 0) / list.length;
  const ma = mean(a);
  const mb = mean(b);
  let dot = 0;
  let pa = 0;
  let pb = 0;
  a.forEach((v, i) => { dot += (v - ma) * (b[i] - mb); pa += (v - ma) ** 2; pb += (b[i] - mb) ** 2; });
  return dot / Math.sqrt(pa * pb || 1);
}

/** The key that the pitches fit best. confidence is 0..1, and ambiguous means that you should choose yourself. */
export function estimateKey(f0) {
  const counts = new Array(12).fill(0);
  let total = 0;
  for (const hz of f0) if (hz) { counts[((Math.round(midiOf(hz)) % 12) + 12) % 12]++; total++; }
  const scored = [];
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const [scale, profile] of [['major', MAJOR], ['minor', MINOR]]) {
      scored.push({ tonic, scale, score: correlation(counts, profile.map((_, i) => profile[(i - tonic + 12) % 12])) });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  const [best, next] = scored;
  const confidence = total ? Math.max(0, Math.min(1, (best.score - next.score) * 8 * Math.max(0, best.score))) : 0;
  return { tonic: best.tonic, scale: best.scale, confidence, ambiguous: total < 200 || best.score < 0.6 || confidence < 0.2 };
}

const average = (values, from, to) => {
  let sum = 0;
  let n = 0;
  for (let k = from; k <= to; k++) if (!Number.isNaN(values[k] ?? NaN)) { sum += values[k]; n++; }
  return n ? sum / n : NaN;
};

/**
 * The pitch ratio of every frame. amount is 0..1. reference: pitches of the reference track, or null.
 * tuning: { mode: 'reference' | 'scale', allowed: pitch classes, edits: [{ start, end, midi }] in seconds,
 * retune, vibrato, glide }. In reference mode a note is found in the octave nearest to the singer.
 * Also returns target: the wanted pitch in Hz of every frame, 0 where there is none.
 */
export function correction(mine, reference, amount, tuning = {}) {
  const { mode = 'reference', allowed = SCALES.chromatic, edits = [], retune = 0, vibrato = 0, glide = 0 } = tuning;
  const n = mine.length;
  const sung = Float64Array.from(mine, hz => (hz ? midiOf(hz) : NaN));
  // The slow part of the pitch is corrected; what is faster than it is vibrato, and part of it is kept.
  const slow = Float64Array.from(sung, (v, f) => (Number.isNaN(v) ? NaN : average(sung, f - 9, f + 9)));
  const wanted = new Float64Array(n).fill(NaN);
  const target = new Float32Array(n);
  let held = NaN;
  for (let f = 0; f < n; f++) {
    if (Number.isNaN(sung[f])) { held = NaN; continue; }
    const time = f * HOP;
    const edit = edits.find(e => time >= e.start && time < e.end);
    let note = null;
    if (edit) note = edit.midi;
    else if (mode === 'scale') {
      // Vibrato must not flip between two notes, so the note is chosen from the slow pitch, with some hold.
      const near = nearestAllowed(slow[f], allowed);
      note = !Number.isNaN(held) && Math.abs(slow[f] - held) < Math.abs(slow[f] - near) + 0.2 ? held : near;
      held = note;
    } else if (reference) {
      for (let k = 0; k <= 10 && note === null; k++) {
        const hz = reference[f - k] || reference[f + k];
        if (hz) note = midiOf(hz);
      }
      if (note !== null) note -= 12 * Math.round((note - sung[f]) / 12);
    }
    if (note === null) continue;
    wanted[f] = note;
    target[f] = hzOf(note);
  }

  const smooth = retune / 1000 ? 1 - Math.exp(-HOP / (retune / 1000)) : 1;
  const soften = Math.round(glide / 1000 / HOP / 2);
  const shift = new Float64Array(n);
  let current = 0;
  let fresh = true;
  for (let f = 0; f < n; f++) {
    if (Number.isNaN(sung[f])) { fresh = true; continue; }
    const aim = soften ? average(wanted, f - soften, f + soften) : wanted[f];
    if (Number.isNaN(wanted[f]) || Number.isNaN(aim)) { current *= 0.8; shift[f] = current; continue; }
    const keep = vibrato / 100;
    const from = slow[f] * keep + sung[f] * (1 - keep);
    const difference = aim - from;
    // The start of a note is taken at once; retune speed applies from there on.
    current = fresh ? difference * (retune ? 0.6 : 1) : current + smooth * (difference - current);
    fresh = false;
    shift[f] = current;
  }
  const ratios = Float32Array.from(shift, (v, f) => (Number.isNaN(sung[f]) ? 1 : 2 ** (amount * v / 12)));
  return { ratios, target };
}

/** Harmony: the note that is `steps` scale steps above (or below) a note. */
export function degree(midi, steps, allowed) {
  let note = nearestAllowed(midi, allowed);
  const way = Math.sign(steps);
  for (let left = Math.abs(steps); left; left--) {
    do note += way; while (!allowed.includes(((note % 12) + 12) % 12));
  }
  return note;
}
