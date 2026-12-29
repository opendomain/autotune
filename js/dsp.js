// The four corrections, as plain functions on mono Float32Arrays. No Web Audio, so they run in a worker and in Node.

import { correction } from './targets.js';

export const HOP = 0.01; // seconds between analysis frames

/** What can be replaced. min and max are the pitches that are looked for, in Hz; hits are timed one by one. */
export const TYPES = {
  voice: { min: 70, max: 1000, pitched: true },
  melody: { min: 70, max: 2000, pitched: true },
  bass: { min: 30, max: 400, pitched: true },
  chords: { pitched: false },
  drums: { pitched: false, hits: true },
};

// The first row that matches wins.
const TOKENS = [
  ['voice', ['vocal', 'vocals', 'vox', 'voice', 'sing', 'choir', 'chorus', 'acappella', 'acapella']],
  ['drums', ['drum', 'drums', 'percussion', 'kick', 'snare', 'hihat', 'cymbal', 'cymbals', 'tom', 'toms']],
  ['bass', ['bass']],
  ['melody', ['lead', 'solo', 'melody', 'sax', 'flute', 'violin', 'trumpet', 'whistle', 'harmonica']],
];

/** The likely type of a track, from the whole words of its name. */
export function guessType(name) {
  const words = name.toLowerCase().replace(/hi[\s_-]*hat/g, 'hihat').replace(/a[\s_-]+c+ap+el+a/g, 'acappella').split(/[^a-z]+/);
  return TOKENS.find(([, list]) => list.some(token => words.includes(token)))?.[0] ?? 'chords';
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const median = values => [...values].sort((a, b) => a - b)[values.length >> 1];

function rmsAt(x, center, half) {
  const from = Math.max(0, center - half);
  const to = Math.min(x.length, center + half);
  let sum = 0;
  for (let i = from; i < to; i++) sum += x[i] * x[i];
  return to > from ? Math.sqrt(sum / (to - from)) : 0;
}

/** Level below which a frame counts as silence: relative to the loud parts, and never below -54 dB. */
export function gateOf(rms) {
  const sorted = Float32Array.from(rms).sort();
  return Math.max(0.002, sorted[Math.floor(sorted.length * 0.95)] * 0.1 || 0);
}

/** Pitch (Hz, 0 = none) and loudness of every frame. Pitch is found with the YIN method. */
export function analyze(x, sampleRate, type = 'voice') {
  const { min: FMIN, max: FMAX, pitched } = TYPES[type];
  // Pitch needs a rate of about 12 times the highest note.
  const step = Math.max(1, Math.floor(sampleRate / Math.max(6000, (FMAX ?? 0) * 12)));
  const rate = sampleRate / step;
  const low = new Float32Array(Math.floor(x.length / step));
  for (let i = 0; i < low.length; i++) {
    let sum = 0;
    for (let k = 0; k < step; k++) sum += x[i * step + k];
    low[i] = sum / step;
  }
  const hop = sampleRate * HOP;
  const frames = Math.ceil(x.length / hop);
  const rms = new Float32Array(frames);
  const f0 = new Float32Array(frames);
  for (let f = 0; f < frames; f++) rms[f] = rmsAt(x, Math.round(f * hop), Math.round(hop));
  const gate = gateOf(rms);
  if (!pitched) return { f0, rms };

  const minLag = Math.floor(rate / FMAX);
  const maxLag = Math.ceil(rate / FMIN);
  const size = Math.round(rate * Math.max(0.025, 1.5 / FMIN)); // at least one and a half periods
  const d = new Float32Array(maxLag + 1);
  for (let f = 0; f < frames; f++) {
    if (rms[f] < gate) continue;
    const start = Math.round(f * HOP * rate - (size + maxLag) / 2);
    if (start < 0 || start + size + maxLag >= low.length) continue;
    let running = 0;
    d[0] = 1;
    for (let lag = 1; lag <= maxLag; lag++) {
      let sum = 0;
      for (let i = start; i < start + size; i++) {
        const diff = low[i] - low[i + lag];
        sum += diff * diff;
      }
      running += sum;
      d[lag] = running ? sum * lag / running : 1;
    }
    let lag = minLag;
    while (lag < maxLag && d[lag] > 0.15) lag++;
    while (lag < maxLag && d[lag + 1] < d[lag]) lag++;
    if (lag >= maxLag || d[lag] > 0.3) continue;
    const [a, b, c] = [d[lag - 1], d[lag], d[lag + 1]];
    const bend = a - 2 * b + c;
    const exact = lag + (bend ? (a - c) / (2 * bend) : 0); // between the samples
    f0[f] = rate / exact;
  }
  return { f0, rms };
}

/** Stretches of sound, as [first frame, end frame]. Long ones are cut at their quietest place. */
export function phrases(rms) {
  const gate = gateOf(rms);
  const found = [];
  for (let f = 0; f < rms.length; f++) {
    if (rms[f] < gate) continue;
    const last = found.at(-1);
    if (last && f - last[1] < 25) last[1] = f + 1; // gaps under 0.25 s are part of the phrase
    else found.push([f, f + 1]);
  }
  const split = ([s, e]) => {
    if (e - s <= 600) return [[s, e]];
    let cut = s + 200;
    for (let f = cut; f < Math.min(s + 600, e - 100); f++) if (rms[f] < rms[cut]) cut = f;
    return [[s, cut], ...split([cut, e])];
  };
  return found.filter(([s, e]) => e - s >= 12).flatMap(split);
}

/**
 * For each sung phrase, how many frames it must move to match the guide: positive means later (the singer was early),
 * negative means earlier (the singer was late).
 */
export function phraseShifts(mine, guide, maxShift = 1) {
  const reach = Math.round(maxShift / HOP);
  const shape = (rms, f) => Math.sqrt(rms[f] ?? 0);
  // Loudness, and how it rises: the rise marks the start of notes, which is what the ear times by.
  const features = (rms, from, to) => {
    const values = [];
    for (let f = from; f < to; f++) values.push(shape(rms, f), 2 * Math.max(0, shape(rms, f) - shape(rms, f - 3)));
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const centered = values.map(v => v - mean);
    const norm = Math.hypot(...centered);
    return norm ? centered.map(v => v / norm) : centered;
  };
  return phrases(mine).map(([start, end]) => {
    const from = start - 15;
    const to = end + 15;
    const sung = features(mine, from, to);
    let best = 0;
    let bestScore = 0.35; // below this the two do not look alike, and the phrase stays where it is
    const scores = [];
    for (let shift = -reach; shift <= reach; shift++) {
      const target = features(guide, from + shift, to + shift);
      let score = 0;
      for (let i = 0; i < sung.length; i++) score += sung[i] * target[i];
      score -= 0.15 * Math.abs(shift) / reach; // of two equal matches, the nearer one
      scores.push([shift, score]);
      if (score > bestScore) [best, bestScore] = [shift, score];
    }
    // Another place, well away from the best one, that fits as well: it is not clear which is meant.
    const rival = scores.some(([shift, score]) => Math.abs(shift - best) > 20 && score > bestScore - 0.01);
    return { start, end, shift: best && rival ? 0 : best };
  }).reduce(inOrder, []);
}

/** Shortens a move that would cross or overlap the part before. */
function inOrder(done, part) {
  const before = done.at(-1);
  if (before) {
    const least = before.end + before.shift - part.start;
    if (part.shift < least) {
      if (part.shift < 0) part.shift = Math.min(0, least);
      if (part.shift < least) before.shift = part.start + part.shift - before.end;
    }
  }
  done.push(part);
  return done;
}

/** Where notes or hits start: the frames where the level jumps up. */
export function onsets(rms) {
  const jump = 2 * gateOf(rms);
  const rise = f => rms[f] - (rms[f - 2] ?? 0);
  const found = [];
  for (let f = 0; f < rms.length; f++) {
    if (rise(f) < jump || (found.length && f - found.at(-1) < 8)) continue;
    found.push(f);
  }
  return found;
}

/** Like phraseShifts, but for every hit: it moves to the nearest hit of the guide, if that is close. */
export function hitShifts(mine, guide, maxShift = 0.25) {
  const reach = Math.round(maxShift / HOP);
  const targets = onsets(guide);
  let used = -1; // hits are matched in order, each one once
  const hits = onsets(mine);
  return hits.map((hit, i) => {
    let best = null;
    for (const target of targets) {
      if (target > used && Math.abs(target - hit) <= reach && (best === null || Math.abs(target - hit) < Math.abs(best - hit))) best = target;
    }
    if (best !== null) used = best;
    const start = Math.max(0, hit - 2); // cut a moment before the hit, never through it
    const end = i + 1 < hits.length ? Math.max(start, hits[i + 1] - 2) : mine.length;
    return { start, end, shift: best === null ? 0 : best - hit };
  });
}

/** Moves every phrase by its shift times amount (0..1). The cuts are in the gaps between phrases. */
export function retime(x, sampleRate, shifts, amount) {
  if (!amount || !shifts.length) return x.slice();
  const out = new Float32Array(x.length);
  const hop = sampleRate * HOP;
  const fade = Math.round(sampleRate * 0.008);
  shifts.forEach(({ start, end, shift }, i) => {
    const before = shifts[i - 1];
    const after = shifts[i + 1];
    const from = before ? Math.round((before.end + start) / 2 * hop) : 0;
    const to = after ? Math.round((end + after.start) / 2 * hop) : x.length;
    const move = Math.round(shift * amount * hop);
    for (let n = Math.max(0, from - fade); n < Math.min(x.length, to + fade); n++) {
      const at = n + move;
      if (at < 0 || at >= out.length) continue;
      const gain = Math.min(1, before ? (n - from + fade) / (2 * fade) : 1, after ? (to + fade - n) / (2 * fade) : 1);
      out[at] += x[n] * gain;
    }
  });
  return out;
}

/**
 * Changes pitch without changing length or the character of the voice (TD-PSOLA): single periods of the voice are cut
 * out and put down again closer together (higher) or further apart (lower). Unvoiced sound is left as it is.
 */
export function shiftPitch(x, sampleRate, f0, ratios) {
  const out = x.slice();
  const hop = sampleRate * HOP;
  const frameAt = n => clamp(Math.round(n / hop), 0, f0.length - 1);
  const fade = Math.round(sampleRate * 0.01);
  for (let first = 0; first < f0.length; first++) {
    if (!f0[first]) continue;
    let end = first;
    while (end < f0.length && f0[end]) end++;
    const from = Math.round(first * hop);
    const to = Math.min(x.length, Math.round(end * hop));
    const periodAt = n => Math.round(sampleRate / (f0[clamp(frameAt(n), first, end - 1)]));

    // Marks: one per period, each at the place that looks most like the one before.
    const marks = [];
    let mark = from;
    for (let n = from; n < Math.min(to, from + periodAt(from)); n++) if (x[n] > x[mark]) mark = n;
    while (mark < to) {
      marks.push(mark);
      const period = periodAt(mark);
      const half = period >> 1;
      let best = mark + period;
      let bestScore = -Infinity;
      const stride = Math.max(2, period >> 7); // long periods need no more points than short ones
      for (let next = mark + Math.round(period * 0.85); next <= mark + Math.round(period * 1.15); next++) {
        let dot = 0;
        let power = 1e-12;
        for (let k = -half; k < half; k += stride) {
          const b = x[next + k] ?? 0;
          dot += (x[mark + k] ?? 0) * b;
          power += b * b;
        }
        const score = dot / Math.sqrt(power);
        if (score > bestScore) [best, bestScore] = [next, score];
      }
      mark = best;
    }

    const length = to - from;
    if (!marks.length || length <= 0) { first = end; continue; }
    const sum = new Float32Array(length);
    const weight = new Float32Array(length);
    let nearest = 0;
    for (let at = marks[0]; at < to;) {
      while (nearest + 1 < marks.length && Math.abs(marks[nearest + 1] - at) <= Math.abs(marks[nearest] - at)) nearest++;
      const source = marks[nearest];
      const period = periodAt(source);
      const center = Math.round(at);
      for (let k = -period; k < period; k++) {
        const i = center + k - from;
        if (i < 0 || i >= length) continue;
        const window = 0.5 + 0.5 * Math.cos(Math.PI * k / period);
        sum[i] += (x[source + k] ?? 0) * window;
        weight[i] += window;
      }
      at += period / ratios[frameAt(at)];
    }
    for (let i = 0; i < length; i++) {
      const mix = Math.min(1, i / fade, (length - 1 - i) / fade);
      out[from + i] = x[from + i] * (1 - mix) + sum[i] / Math.max(1, weight[i]) * mix;
    }
    first = end;
  }
  return out;
}

/** Brings the loudness of the singer towards that of the guide, by at most 18 dB. */
export function matchLoudness(x, sampleRate, mine, guide, amount) {
  if (!amount) return x.slice();
  const half = 15; // compare 0.3 s around each frame, so that the gain follows phrases and not every syllable
  const average = (rms, f) => {
    let sum = 0;
    for (let k = Math.max(0, f - half); k <= f + half; k++) sum += (rms[k] ?? 0) ** 2;
    return Math.sqrt(sum / (2 * half + 1));
  };
  const myGate = gateOf(mine);
  const guideGate = gateOf(guide);
  const gains = new Float32Array(mine.length);
  for (let f = 0; f < mine.length; f++) {
    if (mine[f] < myGate) continue; // never turn up the noise between phrases
    const level = average(guide, f);
    if (level >= guideGate) gains[f] = clamp(level / average(mine, f), 1 / 8, 8);
  }
  const known = gains.filter(Boolean);
  let gain = known.length ? median(known) : 1; // where the guide is silent, the usual gain
  const usual = gain;
  for (let f = 0; f < gains.length; f++) {
    const target = gains[f] || (mine[f] >= myGate ? usual : gain);
    gain += 0.15 * (target - gain);
    gains[f] = gain ** amount;
  }
  const hop = sampleRate * HOP;
  return x.map((v, n) => {
    const f = n / hop;
    const i = Math.floor(f);
    const a = gains[Math.min(i, gains.length - 1)];
    const b = gains[Math.min(i + 1, gains.length - 1)];
    return v * (a + (b - a) * (f - i));
  });
}

/** Puts a recording on the timeline of the song. start: the song time of its first sample, after latency. */
export function place(take, sampleRate, start, length) {
  const out = new Float32Array(length);
  const at = Math.round(start * sampleRate);
  const skip = Math.max(0, -at);
  const part = take.subarray(skip, Math.max(skip, Math.min(take.length, length - at)));
  if (part.length) out.set(part, at + skip);
  return out;
}

/**
 * All corrections in order: timing, pitch, loudness. amounts are 0..1; tuning is as in correction().
 * guide is null when there is nothing to compare with, and then only a scale or edited notes can correct.
 */
export function process(voice, sampleRate, guide, { tune = 0, loud = 0, timing = 0, maxShift = 1 }, type = 'voice', tuning = {}) {
  const { pitched, hits } = TYPES[type];
  if (!pitched) tune = 0;
  const before = analyze(voice, sampleRate, type);
  const shifts = guide ? (hits ? hitShifts(before.rms, guide.rms, Math.min(0.25, maxShift)) : phraseShifts(before.rms, guide.rms, maxShift)) : [];
  let out = retime(voice, sampleRate, shifts, timing);
  const timed = timing ? analyze(out, sampleRate, type) : before;
  const { ratios, target } = correction(timed.f0, guide?.f0, tune, tuning);
  if (tune && ratios.some(r => Math.abs(r - 1) > 1e-4)) out = shiftPitch(out, sampleRate, timed.f0, ratios);
  if (guide) out = matchLoudness(out, sampleRate, timed.rms, guide.rms, loud);
  const pitch = timed.f0.map((f, i) => f * ratios[i]);
  return { out, shifts, pitch: { raw: before.f0, tuned: pitch, target } };
}

/** The sung lines of the vocal track, as { start, end } in seconds: phrases with only short breaths between them. */
export function lines(rms) {
  const found = [];
  for (const [start, end] of phrases(rms)) {
    const last = found.at(-1);
    if (last && start - last[1] < 50 && end - last[0] <= 800) last[1] = end; // at most 8 seconds
    else found.push([start, end]);
  }
  // A little room before and after, but never into the neighbouring line.
  return found.map(([start, end], i) => {
    const before = i ? (start - found[i - 1][1]) / 2 : start;
    const after = i + 1 < found.length ? (found[i + 1][0] - end) / 2 : 30;
    return { start: (start - Math.min(30, before)) * HOP, end: (end + Math.min(30, after)) * HOP };
  });
}

/**
 * Replaces the part from..to (in seconds) of a take with that part of a new recording, with short fades. Both are
 * { samples, sampleRate, start }, with start on the same clock as from and to.
 */
export function splice(take, patch, from, to) {
  const { sampleRate } = take;
  const start = Math.min(take.start, from);
  const end = Math.max(take.start + take.samples.length / sampleRate, to);
  const out = new Float32Array(Math.round((end - start) * sampleRate));
  out.set(take.samples.subarray(0, out.length), Math.round((take.start - start) * sampleRate));
  const first = Math.round((from - start) * sampleRate);
  const last = Math.min(out.length, Math.round((to - start) * sampleRate));
  const offset = Math.round((start - patch.start) * sampleRate);
  const fade = Math.round(0.015 * sampleRate);
  for (let n = first; n < last; n++) {
    const mix = Math.min(1, (n - first) / fade, (last - n) / fade);
    out[n] = out[n] * (1 - mix) + (patch.samples[n + offset] ?? 0) * mix;
  }
  return { samples: out, sampleRate, start };
}

/** A short rising chirp, which is easy to find again among other sounds. */
export function chirp(sampleRate) {
  const length = Math.round(0.03 * sampleRate);
  return Float32Array.from({ length }, (_, i) => {
    const t = i / sampleRate;
    const phase = 2 * Math.PI * (2000 * t + 4000 / (2 * 0.03) * t * t); // 2 to 6 kHz
    return 0.6 * Math.sin(phase) * Math.sin(Math.PI * i / length) ** 2;
  });
}

/**
 * How many seconds after it was played the chirp is heard. times: when each one was played, in seconds from the start
 * of the recording. Returns null unless at least four chirps are found and they agree.
 */
export function findDelay(recording, sampleRate, times, maxDelay = 0.8) {
  const click = chirp(sampleRate);
  const power = Math.hypot(...click);
  const found = [];
  for (const time of times) {
    const from = Math.round(time * sampleRate);
    const to = Math.min(recording.length - click.length, from + Math.round(maxDelay * sampleRate));
    if (to <= from) continue;
    let heard = 0; // energy of the stretch that is compared
    for (let i = 0; i < click.length; i++) heard += recording[from + i] ** 2;
    let best = 0;
    let at = 0;
    for (let n = from; n < to; n++) {
      let dot = 0;
      for (let i = 0; i < click.length; i++) dot += recording[n + i] * click[i];
      const score = Math.abs(dot) / (power * Math.sqrt(Math.max(heard, 1e-4)));
      if (score > best) [best, at] = [score, n];
      heard += recording[n + click.length] ** 2 - recording[n] ** 2;
    }
    if (best > 0.25) found.push((at - from) / sampleRate);
  }
  // At least four that lie within 20 ms of each other.
  const sorted = [...found].sort((x, y) => x - y);
  let group = [];
  for (let i = 0; i < sorted.length; i++) {
    const close = sorted.slice(i).filter(d => d - sorted[i] <= 0.02);
    if (close.length > group.length) group = close;
  }
  if (group.length < 4) return null;
  return group.length % 2 ? group[group.length >> 1] : (group[group.length / 2 - 1] + group[group.length / 2]) / 2;
}

/** For parts without clear lines: pieces of 8 seconds, to record again. */
export const sections = (frames, length = 8) =>
  Array.from({ length: Math.ceil(frames * HOP / length) }, (_, i) => ({ start: i * length, end: Math.min(frames * HOP, (i + 1) * length) }));
