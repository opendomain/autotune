import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { encodeFlac } from '../js/flac.js';
import { packProject, unpackProject } from '../js/archive.js';
import { zipSync, strToU8 } from '../js/vendor/fflate.js';
import { findDelay, chirp } from '../js/dsp.js';

test('FLAC: writes a file (decoded by the browser test)', () => {
  const x = Float32Array.from({ length: 700000 }, (_, i) => 0.5 * Math.sin(i / 20) * Math.sin(i / 9000));
  const bytes = encodeFlac([x, x], 48000);
  assert.equal(String.fromCharCode(...bytes.slice(0, 4)), 'fLaC');
  assert.ok(bytes.length < x.length * 4 * 0.8);
  writeFileSync('/tmp/test.flac', bytes);
});

test('project ZIP: round trip, damage and hostile names', async () => {
  const samples = Float32Array.from({ length: 100 }, (_, i) => i / 100);
  const zip = await packProject({
    song: { title: 'T', tracks: [{ name: 'Vocals', ext: 'mp3', bytes: new Uint8Array([1, 2, 3]) }] },
    takes: [{ id: 'a', name: 'Take 1', sampleRate: 48000, start: 1.5, samples }],
    project: { notes: [] },
  });
  const back = await unpackProject(zip);
  assert.deepEqual(back.takes[0].samples, samples);
  assert.equal(back.song.tracks[0].name, 'Vocals');
  const damaged = zip.slice();
  damaged[damaged.findIndex((v, i) => v === 1 && damaged[i + 1] === 2 && damaged[i + 2] === 3)] = 9;
  await assert.rejects(unpackProject(damaged), /damaged/);
  await assert.rejects(unpackProject(zipSync({ '../evil.js': strToU8('x') })), /Unsafe/);
  await assert.rejects(unpackProject(zipSync({ 'tracks/0.mp3': strToU8('x') })), /manifest/);
});

test('A04: four close chirps and an outlier give the median; three do not', () => {
  const rate = 48000;
  const times = [0.4, 1.4, 2.4, 3.4, 4.4];
  const record = delays => {
    const out = new Float32Array(rate * 6);
    delays.forEach((d, i) => { if (d !== null) out.set(chirp(rate), Math.round((times[i] + d) * rate)); });
    return findDelay(out, rate, times);
  };
  assert.ok(Math.abs(record([0.2, 0.205, 0.21, 0.212, 0.5]) - 0.2075) < 0.004);
  assert.equal(record([0.2, 0.2, 0.2, null, null]), null);
  assert.equal(record([0.2, 0.2, 0.3, 0.3, 0.4]), null);
  assert.equal(record([0.19, 0.2, 0.212, 0.224, 0.5]), null);
});
