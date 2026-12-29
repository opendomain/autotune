// Files that leave the app, projects that come in, and what is stored on this device.
import { S, $, el, say, choose, dbToGain, download, workerClient, partName, rememberType } from './state.js';
import { place } from './dsp.js';
import { encodeWav } from './wav.js';
import { zipSync } from './vendor/fflate.js';
import { monoBuffer } from './engine.js';
import { parts, latency } from './render.js';
import { localSongs } from './store.js';
import { takeStore, saveProject, newProject } from './project.js';
import { update, storeSong, save } from './app.js';

const failed = () => say('The export could not start in this browser.');
let worker = workerClient(new URL('./render-worker.js', import.meta.url), failed);
let job = 0;
let cancelWork = null;

const QUALITY = { mp3: [['192 kbit/s', 192], ['128 kbit/s', 128], ['320 kbit/s', 320]], ogg: [['Good (5)', 5], ['Smaller (3)', 3], ['Best (8)', 8]] };
const format = () => $('#format').value;
const seconds = () => S.engine.duration + ($('#tail').checked ? 2 : 0);

/** Runs a job that can be cancelled. */
async function running(what, task) {
  const number = ++job;
  $('#export-cancel').hidden = false;
  say(`${what}…`);
  try {
    const cancelled = new Promise((_, reject) => { cancelWork = () => reject(new Error('cancelled')); });
    await Promise.race([task(() => number === job), cancelled]);
  } catch (error) {
    if (error.message === 'cancelled') say('Export cancelled.');
    else { console.error(error); say(`Could not export: ${error.message}`); }
  }
  if (number === job) $('#export-cancel').hidden = true;
}

async function encode(buffer) {
  if (format() === 'wav') return encodeWav(buffer);
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice());
  return worker({ format: format(), channels, sampleRate: buffer.sampleRate, quality: Number($('#quality').value) }, channels.map(c => c.buffer));
}

const peakOf = buffer => {
  let peak = 0;
  for (let c = 0; c < buffer.numberOfChannels; c++) for (const v of buffer.getChannelData(c)) peak = Math.max(peak, Math.abs(v));
  return peak;
};

/** The selected take where it belongs in the song, with nothing done to it. */
function dry() {
  const take = S.takes.get(S.selected);
  if (!take) throw new Error('Choose a take first.');
  const rate = take.sampleRate;
  return monoBuffer(place(take.samples, rate, take.start - latency(), Math.ceil(seconds() * rate)), rate);
}

/** The corrected part with its harmonies and effects, without the original. */
function adjustedParts() {
  const voice = dbToGain(S.knobs.voice.value);
  return parts('tuned', false, false).filter(p => p.key === 'tuned' || p.key.startsWith('harmony'))
    .map(p => ({ ...p, gain: p.key === 'tuned' ? voice : voice * S.knobs.chorus.value / 100 * dbToGain(S.result.voices.find(v => `harmony${v.i}` === p.key).gain) }));
}

const titleOf = what => {
  const changes = [S.key && `key ${S.key > 0 ? '+' : ''}${S.key}`, S.speed !== 1 && `${Math.round(S.speed * 100)}%`].filter(Boolean);
  return `${S.song.title}${changes.length ? ` (${changes.join(', ')})` : ''} - ${what}`;
};

function exportOne(which) {
  const name = { raw: 'my recording', adjusted: 'adjusted part', mix: 'full mix' }[which];
  return running('Exporting', async current => {
    const buffer = which === 'raw' ? dry()
      : await S.engine.render(which === 'mix' ? parts('tuned', false, false) : adjustedParts(), which === 'mix', seconds());
    if (!current()) return;
    // The mix is protected: if the limiter lets a peak through, the whole file is turned down, and you are told.
    let lowered = '';
    const peak = peakOf(buffer);
    if (which === 'mix' && peak > 0.99) {
      for (let c = 0; c < buffer.numberOfChannels; c++) {
        const data = buffer.getChannelData(c);
        for (let i = 0; i < data.length; i++) data[i] *= 0.99 / peak;
      }
      lowered = ` The mix was turned down by ${(20 * Math.log10(peak / 0.99)).toFixed(1)} dB so that it does not clip.`;
    }
    if (which !== 'mix' && peak > 1 && !await choose('The sound is louder than the file can hold, so it would distort. Lower MY VOICE or the faders, or export anyway.',
      [['Export anyway', true], ['Cancel', null]])) return say('Not exported.');
    const blob = await encode(buffer);
    if (!current()) return;
    const file = `${titleOf(name)}.${format()}`;
    download(blob, file);
    const tail = which !== 'raw' && S.knobs.reverb.value > 0 && !$('#tail').checked ? ' Echoes that ring past the end of the song are cut; tick "2 s tail" to keep them.' : '';
    say(`Exported ${file}.${lowered}${tail}`);
  });
}

function exportStems() {
  return running('Exporting stems', async current => {
    const files = {};
    const add = async (name, list) => {
      const buffer = await S.engine.render(list, false, seconds());
      const blob = await encode(buffer);
      files[`${name.replace(/[\\/:*?"<>|]/g, '_')}.${format()}`] = [new Uint8Array(await blob.arrayBuffer()), { level: 0 }];
    };
    const all = parts('tuned', false, false);
    for (const [i, t] of S.tracks.entries()) {
      if (i === S.guide) continue;
      await add(`${String(i + 1).padStart(2, '0')} ${t.name}`, [{ ...all[i], gain: dbToGain(t.fader) }]);
      if (!current()) return;
    }
    for (const p of adjustedParts()) await add(p.key === 'tuned' ? `${partName()} (mine)` : `Harmony ${Number(p.key.slice(7)) + 1}`, [p]);
    if (!current()) return;
    download(new Blob([zipSync(files)], { type: 'application/zip' }), `${titleOf('stems')}.zip`);
    say(`Exported ${Object.keys(files).length} stems.`);
  });
}

function exportProject() {
  return running('Packing the project', async current => {
    await save();
    const tracks = [];
    for (const t of S.song.tracks) {
      let bytes;
      if (t.blob) bytes = new Uint8Array(await t.blob.arrayBuffer());
      else {
        const response = await fetch(t.url);
        if (!response.ok) throw new Error(`${t.name}: HTTP ${response.status}`);
        bytes = new Uint8Array(await response.arrayBuffer());
      }
      const ext = (t.blob?.name ?? t.url ?? '').split('.').pop().toLowerCase();
      tracks.push({ name: t.name, ext, bytes });
    }
    const offsets = S.song.tracks.map(t => t.offset ?? 0);
    const types = Object.fromEntries(S.tracks.map(t => [t.name, t.kind]));
    const knobs = Object.fromEntries(Object.entries(S.knobs).map(([k, knob]) => [k, knob.value]));
    const zip = await worker({ task: 'pack', song: { title: S.song.title, credit: S.song.credit, tracks }, takes: [...S.takes.values()], project: { ...S.project, offsets, types, knobs } });
    if (!current()) return;
    download(new Blob([zip], { type: 'application/zip' }), `${S.song.title} - project.zip`);
    say('Exported the project.');
  });
}

/** A project always becomes a new song, so nothing that is here changes. */
async function importProject(file) {
  if (file.size > 1.5e9) return say('That archive is too large.');
  say('Checking the archive…');
  try {
    const { song, takes, project } = await worker({ task: 'unpack', zip: new Uint8Array(await file.arrayBuffer()) });
    const id = `local-${crypto.randomUUID()}`;
    const ids = new Map(takes.map(t => [t.id, crypto.randomUUID()]));
    const kept = takes.map(t => ({ ...t, id: ids.get(t.id), source: ids.get(t.source), song: id }));
    const comp = Object.fromEntries(Object.entries(project.comp ?? {}).map(([k, list]) => [k, list.filter(r => ids.has(r.take)).map(r => ({ ...r, take: ids.get(r.take) }))]));
    for (const take of kept) await takeStore.put(take);
    const { offsets = [], types = {}, knobs, ...data } = project;
    await saveProject({ ...newProject(id), ...data, id, comp, takes: kept.map(t => t.id), migrated: true });
    for (const [name, type] of Object.entries(types)) rememberType(id, name, type);
    await storeSong({
      id, title: song.title, local: true, credit: song.credit,
      tracks: song.tracks.map((t, i) => ({ name: t.name, offset: Number(offsets[i]) || 0, blob: new Blob([t.bytes]) })),
    });
    say(`Imported "${song.title}" as a new song.`);
  } catch (error) {
    console.error(error);
    say(`Could not import: ${error.message}`);
  }
}

// ---- What is stored here ----
const SONG_CACHE = 'autotune-songs';
const megabytes = n => `${(n / 1e6).toFixed(n < 1e7 ? 1 : 0)} MB`;

export async function showStorage() {
  const estimate = await navigator.storage?.estimate?.();
  $('#storage').textContent = estimate ? `Stored here: ${megabytes(estimate.usage)} of about ${megabytes(estimate.quota)}.` : '';
}

export async function showOffline() {
  const button = $('#offline');
  const urls = S.song?.local ? [] : S.song?.tracks.map(t => t.url) ?? [];
  button.hidden = !urls.length || !('caches' in window);
  if (button.hidden) return;
  const cache = await caches.open(SONG_CACHE);
  const kept = (await Promise.all(urls.map(u => cache.match(u)))).every(Boolean);
  button.textContent = kept ? 'Remove offline copy' : 'Save for offline';
  button.dataset.kept = kept ? 'yes' : '';
}

async function toggleOffline() {
  const urls = S.song.tracks.map(t => t.url);
  const cache = await caches.open(SONG_CACHE);
  try {
    if ($('#offline').dataset.kept) for (const u of urls) await cache.delete(u);
    else { say('Downloading the song to keep it…'); await cache.addAll(urls); say('The song works without a connection now.'); }
  } catch (error) {
    say(`Could not keep the song: ${error.message}`);
  }
  showOffline();
  showStorage();
}

async function clearData() {
  if (!await choose('Delete every song you added, all takes, lyrics, scores and settings from this browser? This cannot be undone.',
    [['Delete everything', true], ['Cancel', null]])) return;
  for (const name of ['autotune', 'autotune-takes', 'autotune-projects', 'autotune-recordings', 'autotune-chunks']) {
    await new Promise(resolve => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = resolve; });
  }
  for (const key of Object.keys(localStorage)) if (key.startsWith('autotune-')) localStorage.removeItem(key);
  await caches?.delete(SONG_CACHE);
  location.reload();
}

function showQuality() {
  const list = QUALITY[format()];
  $('#quality-label').hidden = !list;
  if (list) $('#quality').replaceChildren(...list.map(([text, value]) => new Option(text, value)));
  showInfo();
}
function showInfo() {
  if (!S.engine?.duration) return;
  const rate = S.engine.ctx.sampleRate;
  const s = seconds();
  const bytes = format() === 'wav' ? s * rate * 4 : format() === 'flac' ? s * rate * 2.4 : s * 1000 * (format() === 'mp3' ? Number($('#quality').value) : 160) / 8;
  $('#export-info').textContent = `Full mix: stereo, ${rate} Hz, ${s.toFixed(1)} s, about ${megabytes(bytes)}.`;
}

export function initExports() {
  for (const which of ['raw', 'adjusted', 'mix']) $(`#export-${which}`).addEventListener('click', () => exportOne(which));
  $('#export-stems').addEventListener('click', exportStems);
  $('#export-project').addEventListener('click', exportProject);
  $('#export-cancel').addEventListener('click', () => {
    cancelWork?.();
    job++;
    worker = workerClient(new URL('./render-worker.js', import.meta.url), failed);
    $('#export-cancel').hidden = true;
  });
  $('#import').addEventListener('change', e => { const [file] = e.target.files; e.target.value = ''; if (file) importProject(file); });
  $('#format').addEventListener('change', showQuality);
  for (const id of ['#quality', '#tail']) $(id).addEventListener('change', showInfo);
  $('#view').addEventListener('click', () => { showInfo(); showStorage(); });
  $('#offline').addEventListener('click', toggleOffline);
  $('#clear-data').addEventListener('click', clearData);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready)
      .then(() => { $('#offline-state').textContent = 'The app is ready to open without a connection.'; })
      .catch(error => console.warn('No offline support', error));
  }
  update();
  showStorage();
}
