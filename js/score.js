// The practice score. It looks only at the calibrated raw recording and the reference, never at corrections.
//
// For every phrase of the reference:
//   pitch  = mean over frames where both have a pitch of 100 within 30 cents, falling to 0 at 200 cents (octaves ignored)
//   timing = 100 if your first sound is within 50 ms of the reference, falling to 0 at 500 ms
//   volume = 100 if your level differs by at most 3 dB (after the usual difference of the take), 0 at 18 dB
//   phrase = (0.5 pitch + 0.3 timing + 0.2 volume, without the missing ones) x coverage
// coverage is the share of the reference's sounding frames in which you also sound. The overall score is the mean
// of the phrases, weighted by their length, so a missed phrase counts as 0.
// Only phrases inside the time that was recorded are judged: what you never recorded is not a mistake.
import { phrases, gateOf, HOP } from './dsp.js';

export const SCORE_VERSION = 1;
export const WEIGHTS = { pitch: 0.5, timing: 0.3, volume: 0.2 };

const ramp = (value, good, bad) => Math.max(0, Math.min(100, 100 * (bad - value) / (bad - good)));
const mean = list => (list.length ? list.reduce((a, b) => a + b, 0) / list.length : null);
const median = list => [...list].sort((a, b) => a - b)[list.length >> 1] ?? 0;

export function score(mine, reference, pitched = true, from = 0, to = Infinity) {
  const myGate = gateOf(mine.rms);
  const refGate = gateOf(reference.rms);
  const sounding = f => mine.rms[f] >= myGate;
  const level = f => 20 * Math.log10(mine.rms[f] / reference.rms[f]);
  const offsets = [];
  for (let f = 0; f < reference.rms.length; f += 5) if (sounding(f) && reference.rms[f] >= refGate) offsets.push(level(f));
  const usual = median(offsets);

  let total = 0;
  let weight = 0;
  let covered = 0;
  const judged = phrases(reference.rms).filter(([s, e]) => (s + e) / 2 * HOP >= from && (s + e) / 2 * HOP <= to);
  const results = judged.map(([start, end]) => {
    const frames = [];
    for (let f = start; f < end; f++) if (reference.rms[f] >= refGate) frames.push(f);
    const heard = frames.filter(sounding);
    const coverage = frames.length ? heard.length / frames.length : 0;
    let pitch = null;
    if (pitched) {
      pitch = mean(heard.filter(f => mine.f0[f] && reference.f0[f]).map(f => {
        const cents = Math.abs(1200 * Math.log2(mine.f0[f] / reference.f0[f]));
        return ramp(Math.abs(cents - 1200 * Math.round(cents / 1200)), 30, 200);
      }));
    }
    let onset = null;
    for (let k = 0; k <= 60 && onset === null; k++) {
      if (sounding(start - k) && !sounding(start - k - 1)) onset = -k;
      else if (sounding(start + k) && !sounding(start + k - 1)) onset = k;
    }
    const timing = heard.length ? (onset === null ? 0 : ramp(Math.abs(onset) * HOP, 0.05, 0.5)) : null;
    const volume = heard.length ? ramp(Math.abs(mean(heard.map(level)) - usual), 3, 18) : null;
    const parts = { pitch, timing, volume };
    const used = Object.keys(WEIGHTS).filter(k => parts[k] !== null);
    const sum = used.reduce((a, k) => a + WEIGHTS[k], 0);
    const value = sum ? coverage * used.reduce((a, k) => a + WEIGHTS[k] * parts[k], 0) / sum : 0;
    total += value * frames.length;
    weight += frames.length;
    covered += heard.length;
    return { start: start * HOP, end: end * HOP, score: Math.round(value), coverage, onset: onset === null ? null : onset * HOP, ...parts };
  });
  const coverage = weight ? covered / weight : 0;
  const enough = coverage >= 0.25;
  const part = key => mean(results.map(r => r[key]).filter(v => v !== null));
  return {
    version: SCORE_VERSION,
    enough,
    coverage,
    overall: enough ? Math.round(total / weight) : null,
    pitch: part('pitch'),
    timing: part('timing'),
    volume: part('volume'),
    phrases: results,
  };
}

/** One observable thing to work on, with the phrase where it can be heard. */
export function advice(result) {
  const worst = [...result.phrases].sort((a, b) => a.score - b.score)[0];
  if (!worst) return null;
  let text = 'This phrase has the lowest score.';
  if (worst.coverage < 0.5) text = 'Most of this phrase is missing.';
  else if (worst.timing !== null && worst.timing < 60) text = `You start ${Math.abs(Math.round(worst.onset * 1000))} ms ${worst.onset > 0 ? 'late' : 'early'} here.`;
  else if (worst.pitch !== null && worst.pitch < 60) text = 'The pitch is off here. Listen to the original, then sing it slowly.';
  else if (worst.volume !== null && worst.volume < 60) text = 'The volume differs from the original here.';
  return { start: worst.start, end: worst.end, text };
}
