// The project ZIP: a manifest, the audio of the tracks, the raw takes and everything that was decided about them.
import { zipSync, unzipSync, strToU8, strFromU8 } from './vendor/fflate.js';

export const FORMAT = 'sing-along-project';
const MAX_ENTRIES = 300;
const MAX_BYTES = 1.5e9;
const SAFE = /^(manifest\.json|(tracks|takes)\/[\w-]+\.[a-z0-9]{1,5})$/;

export async function sha256(bytes) {
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** song: { title, credit, tracks: [{ name, bytes, ext }] }. takes: with samples. project: plain data. */
export async function packProject({ song, takes, project }) {
  const files = {};
  const add = async (path, bytes) => {
    files[path] = [bytes, { level: 0 }]; // audio hardly compresses
    return { file: path, bytes: bytes.length, sha256: await sha256(bytes) };
  };
  const tracks = [];
  for (const [i, t] of song.tracks.entries()) {
    const ext = /^[a-z0-9]{1,5}$/.test(t.ext) ? t.ext : 'audio';
    tracks.push({ name: t.name, ...await add(`tracks/${i}.${ext}`, t.bytes) });
  }
  const recorded = [];
  for (const [i, { samples, ...meta }] of takes.entries()) {
    const bytes = new Uint8Array(samples.buffer.slice(samples.byteOffset, samples.byteOffset + samples.byteLength));
    recorded.push({ ...meta, ...await add(`takes/${i}.f32`, bytes) });
  }
  const manifest = { format: FORMAT, version: 1, song: { title: song.title, credit: song.credit ?? null, tracks }, takes: recorded, project };
  files['manifest.json'] = strToU8(JSON.stringify(manifest));
  return zipSync(files);
}

/** Checks everything before anything is used. Throws with a reason. */
export async function unpackProject(zip) {
  const seen = new Set();
  let total = 0;
  const files = unzipSync(zip, {
    filter(entry) {
      if (!SAFE.test(entry.name)) throw new Error(`Unsafe or unknown file in the archive: ${entry.name.slice(0, 80)}`);
      if (seen.has(entry.name)) throw new Error(`The archive holds ${entry.name} twice.`);
      seen.add(entry.name);
      total += entry.originalSize;
      if (seen.size > MAX_ENTRIES || total > MAX_BYTES) throw new Error('The archive is too large.');
      return true;
    },
  });
  if (!files['manifest.json']) throw new Error('This is not a project archive: it has no manifest.');
  const manifest = JSON.parse(strFromU8(files['manifest.json']));
  if (manifest?.format !== FORMAT || manifest.version !== 1 || !Array.isArray(manifest.song?.tracks) || !Array.isArray(manifest.takes)) {
    throw new Error('This project archive has a format that this version does not read.');
  }
  const load = async entry => {
    const bytes = files[entry.file];
    if (!bytes) throw new Error(`The archive is missing ${String(entry.file).slice(0, 80)}.`);
    if (bytes.length !== entry.bytes || await sha256(bytes) !== entry.sha256) throw new Error(`${entry.file} is damaged.`);
    return bytes;
  };
  const tracks = [];
  for (const t of manifest.song.tracks) tracks.push({ name: String(t.name).slice(0, 200), bytes: await load(t) });
  const takes = [];
  for (const { file, bytes, sha256: hash, ...meta } of manifest.takes) {
    const data = await load({ file, bytes, sha256: hash });
    if (data.length % 4 || !(meta.sampleRate >= 8000 && meta.sampleRate <= 192000) || !Number.isFinite(meta.start)) {
      throw new Error(`${file} does not describe a recording.`);
    }
    takes.push({ ...meta, samples: new Float32Array(data.slice().buffer) });
  }
  const credit = manifest.song.credit;
  const link = url => (/^https:\/\//.test(url) ? url : '');
  return {
    song: {
      title: String(manifest.song.title).slice(0, 200),
      tracks,
      credit: credit ? { artist: String(credit.artist), license: String(credit.license), url: link(credit.url), licenseUrl: link(credit.licenseUrl) } : null,
    },
    takes,
    project: manifest.project ?? {},
  };
}
