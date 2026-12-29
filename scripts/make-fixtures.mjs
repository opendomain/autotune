// Writes synthetic test audio: node scripts/make-fixtures.mjs [folder]   (default: fixtures/)
// Every file is made from sines, clicks and noise, so it can be shared freely.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const RATE = 44100;
const folder = process.argv[2] ?? 'fixtures';
const seconds = s => new Float32Array(Math.round(s * RATE));

/** A voice-like tone: three harmonics with short fades, added into x at `at` seconds. */
function note(x, at, length, hz, level = 0.3) {
  for (let i = 0; i < length * RATE; i++) {
    const t = i / RATE;
    const fade = Math.min(1, t / 0.02, (length - t) / 0.02);
    x[Math.round(at * RATE) + i] += level * fade * [1, 0.5, 0.25].reduce((sum, a, h) => sum + a * Math.sin(2 * Math.PI * hz * (h + 1) * t), 0) / 1.75;
  }
}

const phrases = (late = 0, sharp = 0, level = 0.3) => {
  const x = seconds(9);
  for (const [at, length, hz] of [[1, 0.6, 220], [3, 1.1, 261.63], [6, 0.8, 196]]) note(x, at + late, length, hz * 2 ** (sharp / 1200), level);
  return x;
};
const clicks = () => {
  const x = seconds(8);
  for (let beat = 0; beat < 16; beat++) for (let i = 0; i < 200; i++) x[Math.round(beat * 0.5 * RATE) + i] = 0.8 * (1 - i / 200) * Math.sin(i);
  return x;
};
let seed = 1;
const noise = () => seconds(4).map(() => ((seed = (seed * 48271) % 2147483647) / 2147483647 - 0.5) * 0.02);

function wav(samples) {
  const out = Buffer.alloc(44 + samples.length * 2);
  out.write('RIFF', 0); out.writeUInt32LE(36 + samples.length * 2, 4); out.write('WAVEfmt ', 8);
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22);
  out.writeUInt32LE(RATE, 24); out.writeUInt32LE(RATE * 2, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34);
  out.write('data', 36); out.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => out.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));
  return out;
}

mkdirSync(folder, { recursive: true });
for (const [name, samples] of Object.entries({
  'reference-vocal': phrases(),
  'sung-late-250ms': phrases(0.25),
  'sung-sharp-67-cents': phrases(0, 67),
  'sung-quiet-7.7db': phrases(0, 0, 0.3 * 10 ** (-7.7 / 20)),
  'drum-clicks': clicks(),
  'room-noise': noise(),
})) {
  writeFileSync(join(folder, `${name}.wav`), wav(samples));
  console.log(join(folder, `${name}.wav`));
}
