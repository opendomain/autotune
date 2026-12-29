// Vocal effects as plain functions, so that playback and export are the same and they can be tested.
import { shiftPitch, analyze, HOP, TYPES } from './dsp.js';
import { degree, midiOf, hzOf } from './targets.js';

export const RACK = {
  denoise: { label: 'Noise reduction', amount: 40 },
  gate: { label: 'Gate', amount: 30 },
  eq: { label: 'EQ', amount: 50 },
  comp: { label: 'Compressor', amount: 40 },
  deess: { label: 'De-esser', amount: 40 },
  double: { label: 'Doubling', amount: 30 },
  chorus: { label: 'Chorus', amount: 30 },
  delay: { label: 'Delay', amount: 25 },
  limit: { label: 'Limiter', amount: 50 },
};
export const VOCAL_PRESETS = {
  Off: [],
  Clean: ['denoise', 'gate', 'eq', 'limit'],
  Studio: ['eq', 'comp', 'deess', 'limit'],
  Wide: ['eq', 'comp', 'double', 'chorus', 'delay', 'limit'],
};

/** A biquad from the Audio EQ Cookbook. */
function biquad(x, rate, type, freq, gain = 0, q = 0.707) {
  const w = 2 * Math.PI * Math.min(freq, rate * 0.45) / rate;
  const cos = Math.cos(w);
  const alpha = Math.sin(w) / (2 * q);
  const A = 10 ** (gain / 40);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'highpass') {
    [b0, b1, b2, a0, a1, a2] = [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha];
  } else { // peaking
    [b0, b1, b2, a0, a1, a2] = [1 + alpha * A, -2 * cos, 1 - alpha * A, 1 + alpha / A, -2 * cos, 1 - alpha / A];
  }
  const out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let n = 0; n < x.length; n++) {
    const y = (b0 * x[n] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[n]; y2 = y1; y1 = y; out[n] = y;
  }
  return out;
}

/** Gain from the level of a side signal. curve: level -> gain. Fast attack, slow release. */
function dynamics(x, side, rate, curve, attack, release) {
  const up = Math.exp(-1 / (rate * attack));
  const down = Math.exp(-1 / (rate * release));
  const out = new Float32Array(x.length);
  let level = 0;
  for (let n = 0; n < x.length; n++) {
    const v = Math.abs(side[n]);
    level = v + (level - v) * (v > level ? up : down);
    out[n] = x[n] * curve(level);
  }
  return out;
}

function fft(re, im, inverse) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const angle = (inverse ? 2 : -2) * Math.PI / size;
    for (let start = 0; start < n; start += size) {
      for (let k = 0; k < size / 2; k++) {
        const c = Math.cos(angle * k), s = Math.sin(angle * k);
        const i = start + k, j = i + size / 2;
        const tr = re[j] * c - im[j] * s, ti = re[j] * s + im[j] * c;
        re[j] = re[i] - tr; im[j] = im[i] - ti; re[i] += tr; im[i] += ti;
      }
    }
  }
}

/** Spectral subtraction: the noise is what the quietest tenth of the sounding time holds. */
function denoise(x, amount) {
  const size = 1024, hop = 256;
  const window = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / size));
  const frames = [];
  for (let at = 0; at + size <= x.length; at += hop) {
    let energy = 0;
    for (let i = 0; i < size; i++) energy += x[at + i] ** 2;
    if (energy > 1e-7) frames.push([at, energy]); // digital silence says nothing about the noise
  }
  if (!frames.length) return x.slice();
  const quiet = [...frames].sort((a, b) => a[1] - b[1]).slice(0, Math.max(1, frames.length / 10));
  const noise = new Float64Array(size);
  const re = new Float64Array(size), im = new Float64Array(size);
  const load = at => { for (let i = 0; i < size; i++) { re[i] = x[at + i] * window[i]; im[i] = 0; } fft(re, im); };
  for (const [at] of quiet) { load(at); for (let k = 0; k < size; k++) noise[k] += Math.hypot(re[k], im[k]) / quiet.length; }
  const out = new Float32Array(x.length);
  const over = 2 * amount;
  for (let at = 0; at + size <= x.length; at += hop) {
    load(at);
    for (let k = 0; k < size; k++) {
      const magnitude = Math.hypot(re[k], im[k]) || 1e-12;
      const gain = Math.max(1 - amount * 0.95, 1 - over * noise[k] / magnitude);
      re[k] *= gain; im[k] *= gain;
    }
    fft(re, im, true);
    for (let i = 0; i < size; i++) out[at + i] += re[i] / size * window[i] / 1.5; // Hann squared at 4x overlap sums to 1.5
  }
  return out;
}

/** A second voice from a slowly moving delay. */
function modulated(x, rate, base, depth, speed, mix) {
  const out = x.slice();
  for (let n = 0; n < x.length; n++) {
    const at = n - (base + depth * Math.sin(2 * Math.PI * speed * n / rate)) * rate;
    const i = Math.floor(at);
    if (i < 0) continue;
    out[n] += mix * (x[i] + (x[i + 1] - x[i]) * (at - i));
  }
  return out;
}

const EFFECTS = {
  denoise: (x, rate, a) => denoise(x, a),
  gate: (x, rate, a) => dynamics(x, x, rate, level => {
    const threshold = 0.002 + 0.03 * a;
    return level >= threshold ? 1 : (level / threshold) ** 2;
  }, 0.002, 0.08),
  eq: (x, rate, a) => biquad(biquad(biquad(x, rate, 'highpass', 90), rate, 'peak', 300, -4 * a, 1), rate, 'peak', 4000, 7 * a, 0.8),
  comp: (x, rate, a) => {
    const threshold = 10 ** ((-12 - 18 * a) / 20);
    const makeup = 10 ** (6 * a / 20);
    return dynamics(x, x, rate, level => makeup * (level > threshold ? (level / threshold) ** -0.67 : 1), 0.005, 0.12);
  },
  deess: (x, rate, a) => {
    const high = biquad(biquad(x, rate, 'highpass', 5000), rate, 'highpass', 5000);
    const reduced = dynamics(high, high, rate, level => (level > 0.02 ? Math.max(1 - a, (level / 0.02) ** -0.8) : 1), 0.001, 0.05);
    return x.map((v, n) => v - high[n] + reduced[n]);
  },
  double: (x, rate, a) => modulated(x, rate, 0.028, 0.003, 0.3, 0.9 * a),
  chorus: (x, rate, a) => modulated(x, rate, 0.015, 0.006, 1.1, 0.8 * a),
  delay: (x, rate, a) => {
    const out = x.slice();
    const gap = Math.round(0.28 * rate);
    for (let n = gap; n < x.length; n++) out[n] += 0.6 * a * (x[n - gap] + 0.45 * (out[n - gap] - x[n - gap]));
    return out;
  },
  limit: (x, rate, a) => {
    const ceiling = 10 ** (-6 * a / 20);
    const limited = dynamics(x, x, rate, level => (level > ceiling ? ceiling / level : 1), 0.0005, 0.05);
    return limited.map(v => Math.max(-ceiling, Math.min(ceiling, v)));
  },
};

/** rack: { name: { on, amount 0..100 } }. Effects run in the order of RACK. With match, the loudness is kept. */
export function applyRack(x, rate, rack = {}, match = false) {
  let out = x;
  let used = false;
  for (const name of Object.keys(RACK)) {
    const effect = rack[name];
    if (!effect?.on) continue;
    out = EFFECTS[name](out, rate, effect.amount / 100);
    used = true;
  }
  if (!used) return x.slice();
  if (match) {
    let before = 0, after = 0;
    for (let n = 0; n < x.length; n++) { before += x[n] ** 2; after += out[n] ** 2; }
    const gain = after ? Math.sqrt(before / after) : 1;
    out = out.map(v => v * gain);
  }
  return out;
}

/**
 * One harmony voice from the corrected take, `steps` scale steps away. pitch: corrected pitch of every frame.
 * Where the pitch is not known, the voice is silent.
 */
export function harmonize(x, rate, pitch, steps, allowed, type = 'voice') {
  if (!TYPES[type].pitched) return new Float32Array(x.length);
  const { f0 } = analyze(x, rate, type);
  const ratios = Float32Array.from(f0, (hz, f) => (hz ? hzOf(degree(midiOf(pitch[f] || hz), steps, allowed)) / hz : 1));
  const out = shiftPitch(x, rate, f0, ratios);
  const hop = rate * HOP;
  let gain = 0;
  for (let n = 0; n < out.length; n++) {
    gain += 0.004 * ((f0[Math.min(f0.length - 1, Math.round(n / hop))] ? 1 : 0) - gain);
    out[n] *= gain;
  }
  return out;
}
