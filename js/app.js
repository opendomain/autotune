// The page: songs, tracks, the part that is replaced, key and speed, and the transport.
import './knob.js';
import { S, $, say, el, clock, OWN, own, hasPart, partName, kind, pitched, recording, working, choose, rememberedType, rememberType, compKey, matching, regions, toSource, warnUnsaved } from './state.js';
import { TYPES } from './dsp.js';
import { Engine, monoBuffer } from './engine.js';
import { transform } from './keyspeed.js';
import { onDrop } from './drop.js';
import { localSongs } from './store.js';
import { loadProject, saveProject, removeProject, takeStore } from './project.js';
import { History, overlay } from './comp.js';
import { ask, sendTake, forgetSent, reprocess, cancelRender, start, restart, relevel, parts, onResult, projectLength, latency } from './render.js';
import { initRecording, record, finish, endTest, recoverRecording } from './record.js';
import { initEditor, drawEditor } from './editor.js';
import { initPanels, showPanels } from './panels.js';
import { initPractice, showPractice, frame } from './practice.js';
import { initExports, showStorage, showOffline } from './export.js';

const VOCAL = /vocal|vox|voice|sing|choir|chorus|a ?c+ap+el+a/i;
const SETTINGS = 'autotune-knobs';
const DRUMS = /drum|percussion/i; // drums keep their sound when the key changes
export let library = [];

// ---- Saving the project ----
let saving = Promise.resolve();
export function save() {
  if (!S.project || !S.history) return saving;
  Object.assign(S.project, S.history.state);
  const snapshot = structuredClone(S.project);
  saving = saving.then(() => saveProject(snapshot)).then(() => warnUnsaved('project'), error => {
    console.error(error);
    warnUnsaved('project', `Your changes are not saved: ${error?.message || 'storage is full'}. Free some space, or export before you leave.`);
  });
  return saving;
}

/** One undoable change of the arrangement or the notes. */
export function edit(patch, note) {
  const { comp, notes } = S.history.state;
  S.history.push({ comp, notes, ...patch });
  save();
  reprocess(note);
  update();
}
export const editRegions = (list, note) => edit({ comp: { ...S.history.state.comp, [compKey()]: list.map(toSource) } }, note);

function undoRedo(way) {
  if (working()) return;
  S.history[way]();
  save();
  reprocess();
  update();
}

/** Adds a take to the list and, unless it is only kept, puts it into the arrangement. */
export async function addTake(take, { use = true, note } = {}) {
  S.takes.set(take.id, take);
  S.selected = take.id;
  let stored = true;
  try {
    await takeStore.put(take);
    S.project.takes.push(take.id);
    warnUnsaved(take.id);
  } catch (error) {
    console.error(error);
    stored = false;
    warnUnsaved(take.id, `${take.name} is not saved: ${error?.message || 'storage is full'}. Export it as Dry recording before you leave.`);
  }
  if (!use) {
    save();
    return stored;
  }
  const at = take.start - latency();
  const region = { take: take.id, from: Math.max(0, at), to: Math.min(S.engine.duration, at + take.samples.length / take.sampleRate) };
  S.mode = 'tuned';
  editRegions(overlay(regions(), region), note);
  return stored;
}

export const newTake = fields => ({
  id: crypto.randomUUID(),
  song: S.song.id,
  name: `Take ${Math.max(0, ...[...S.takes.values()].map(t => Number(t.name.match(/^Take (\d+)/)?.[1] ?? 0))) + 1}`,
  key: S.key,
  speed: S.speed,
  guide: partName(),
  kind: kind(),
  created: Date.now(),
  ...fields,
});

// ---- The part that is replaced ----
async function analyzeGuide() {
  S.guidePitch = null;
  S.guideLines = [];
  S.keyGuess = null;
  if (!hasPart()) return;
  const id = S.loadId;
  let message = { type: 'guide', kind: kind(), samples: null, seconds: S.engine.duration };
  if (S.guide >= 0) {
    const { buffer } = S.tracks[S.guide];
    const samples = new Float32Array(buffer.length);
    for (let c = 0; c < buffer.numberOfChannels; c++) {
      const data = buffer.getChannelData(c);
      for (let i = 0; i < data.length; i++) samples[i] += data[i] / buffer.numberOfChannels;
    }
    message = { ...message, samples, sampleRate: buffer.sampleRate };
  }
  const found = await ask(message, message.samples ? [message.samples.buffer] : []);
  if (id !== S.loadId) return;
  S.guidePitch = found.f0;
  S.guideLines = found.lines;
  S.keyGuess = found.key;
  // Without a reference, the key is estimated from what you sang.
  if (own() && S.selected && S.takes.has(S.selected)) {
    const sampleRate = S.engine.ctx.sampleRate;
    await sendTake(S.takes.get(S.selected));
    const guess = await ask({ type: 'key', take: S.selected, length: projectLength(sampleRate), sampleRate });
    if (id === S.loadId) S.keyGuess = guess;
  }
}

export async function chooseGuide(i, note) {
  cancelRender();
  S.guide = i;
  S.result = null;
  S.project.settings.part = partName();
  if (S.mode !== 'original') S.mode = 'original';
  S.selected = matching().at(-1)?.id ?? null;
  arrangeLanes();
  restart();
  update();
  say(`Analyzing ${partName()}…`);
  await analyzeGuide().catch(error => say(`Could not analyze the part: ${error.message}`));
  if (regions().length) S.mode = 'tuned';
  say(note || (matching().length ? 'Ready.' : `Ready. "${partName()}" has no take yet. Press Record.`));
  reprocess(note);
  save();
  update();
}

/** When you pick a part that has no take yet, but another part has one. */
async function pickTrack(i) {
  if (working()) return update();
  await chooseGuide(i);
  const others = [...S.takes.values()].filter(t => t.key === S.key && t.speed === S.speed && t.guide !== partName());
  if (matching().length || !others.length) return;
  const source = others.at(-1);
  const answer = await choose(`"${source.name}" was recorded for ${source.guide}. Use a copy of it for ${partName()}? The original take stays.`,
    [['Use a copy', 'copy'], ['Start fresh', null]]);
  if (answer) await addTake(newTake({ samples: source.samples.slice(), sampleRate: source.sampleRate, start: source.start, name: `${source.name} copy` }));
}

// ---- Key and speed ----
const keyText = value => `${value > 0 ? '+' : ''}${value}`;
function showKeySpeed() {
  $('#key-value').textContent = `${keyText(Number($('#key').value))} semitones`;
  $('#speed-value').textContent = `${$('#speed').value}%`;
}
export function setSliders(key, speed) {
  $('#key').value = key;
  $('#speed').value = Math.round(speed * 100);
  showKeySpeed();
}

/** Makes all tracks again in a key and speed. Returns whether that worked. */
export async function remake(key, speed) {
  const id = S.loadId;
  S.transforming = true;
  update();
  try {
    const list = S.tracks;
    const made = [];
    let started = 0;
    let done = 0;
    const next = async () => {
      while (started < list.length && id === S.loadId) {
        const i = started++;
        made[i] = await transform(list[i].original, speed, DRUMS.test(list[i].name) ? 0 : key);
        if (id === S.loadId) say(`Changing key and speed: ${++done} of ${list.length} tracks…`);
      }
    };
    say(`Changing key and speed: 0 of ${list.length} tracks…`);
    // Several tracks at once, one for each spare core, but no more than 4 to limit memory.
    await Promise.all(Array.from({ length: Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) }, next));
    if (id !== S.loadId) return false;
    [S.key, S.speed] = [key, speed];
    list.forEach((t, i) => { t.buffer = made[i]; });
    S.engine.duration = Math.max(...made.map(b => Math.round(b.duration * 1000) / 1000));
    return true;
  } catch (error) {
    console.error(error);
    if (id === S.loadId) { setSliders(S.key, S.speed); say(`Could not change key or speed: ${error.message}`); }
    return false;
  } finally {
    if (id === S.loadId) { S.transforming = false; update(); }
  }
}

/** A take that was made again for another key and speed, always from the recording itself. */
async function derive(take, key, speed) {
  const source = S.takes.get(take.source) ?? take;
  const placed = monoBuffer(source.samples, source.sampleRate);
  const factor = speed / source.speed;
  const semitones = DRUMS.test(source.guide) ? 0 : key - source.key;
  const made = await transform(placed, factor, semitones);
  return newTake({
    samples: made.getChannelData(0).slice(), sampleRate: made.sampleRate, start: (source.start - latency()) / factor + latency(),
    key, speed, source: source.id, guide: source.guide, name: `${source.name} (${keyText(key)}, ${Math.round(speed * 100)}%)`,
  });
}

async function applyKeySpeed() {
  const key = Number($('#key').value);
  const speed = Number($('#speed').value) / 100;
  showKeySpeed();
  if (key === S.key && speed === S.speed) return;
  if (working()) return setSliders(S.key, S.speed);
  const used = [...new Set(regions().map(r => r.take))].map(id => S.takes.get(id));
  let answer = 'keep';
  const there = (S.history.state.comp[`${partName()}|${key}/${speed}`] ?? []).length;
  if (used.length && !there) {
    answer = await choose('Your takes were recorded in the old key and speed. They are kept either way.',
      [['Keep them for the old setting', 'keep'], ['Also make transformed copies', 'copy'], ['Cancel', null]]);
    if (!answer) return setSliders(S.key, S.speed);
  }
  S.engine.pause();
  const songSeconds = S.engine.position * S.speed;
  const oldComp = regions().map(toSource);
  cancelRender();
  S.result = null;
  if (!await remake(key, speed)) return;
  S.engine.seek(songSeconds / speed);
  if (answer === 'copy') {
    const copies = new Map();
    for (const take of used) {
      const copy = await derive(take, key, speed);
      copies.set(take.id, copy.id);
      await addTake(copy, { use: false });
    }
    const list = oldComp.map(r => ({ ...r, take: copies.get(r.take) }));
    S.history.push({ ...S.history.state, comp: { ...S.history.state.comp, [compKey()]: list } });
  }
  say('Ready.');
  await chooseGuide(S.guide);
}

// ---- Tracks ----
function buildLane(t, i) {
  const row = el('section', { className: 'lane' });
  // Names come from files, so they are set as text and never as HTML.
  row.innerHTML = `<div class="strip">
      <div><strong></strong><label title="Replace this track with your own recording"><input type="radio" name="guide"> Replace</label></div>
      <div><input type="range" data-key="fader" min="-60" max="6" step="0.5" value="0" title="Volume. Double-click for 0 dB">
        <button data-key="solo" aria-pressed="false">SOLO</button><button data-key="mute" aria-pressed="false">MUTE</button></div>
      <div><span class="hint">PAN</span><input type="range" data-key="pan" min="-1" max="1" step="0.05" value="0" title="Left or right. Double-click for the middle"></div>
    </div><div class="wave"><canvas></canvas><div class="head"></div></div>`;
  row.querySelector('strong').textContent = row.querySelector('strong').title = t.name;
  for (const input of row.querySelectorAll('input[type="range"]')) {
    const { key } = input.dataset;
    input.setAttribute('aria-label', `${t.name} ${key}`);
    const apply = () => { t[key] = input.valueAsNumber; relevel(); };
    input.addEventListener('input', apply);
    input.addEventListener('dblclick', () => { input.value = 0; apply(); });
  }
  for (const button of row.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      const { key } = button.dataset;
      t[key] = !t[key];
      button.setAttribute('aria-pressed', String(t[key]));
      relevel();
    });
  }
  row.querySelector('[type="radio"]').addEventListener('change', () => pickTrack(i));
  row.querySelector('.wave').addEventListener('click', e => {
    const box = e.currentTarget.getBoundingClientRect();
    seek((e.clientX - box.left) / box.width * S.engine.duration);
  });
  t.row = row;
  t.head = row.querySelector('.head');
}

export function seek(seconds) {
  if (working()) return;
  S.engine.seek(seconds);
  restart();
}

const isVocal = (t, i) => i === S.guide || VOCAL.test(t.name);

/** The replaced track is on top, then the other vocals. */
export function arrangeLanes() {
  const rank = i => (i === S.guide ? 0 : isVocal(S.tracks[i], i) ? 1 : 2);
  const order = S.tracks.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || a - b);
  $('#lanes').replaceChildren(...order.map(i => {
    const { row } = S.tracks[i];
    row.classList.toggle('vocal', isVocal(S.tracks[i], i));
    row.classList.toggle('guide', i === S.guide);
    row.querySelector('[type="radio"]').checked = i === S.guide;
    return row;
  }));
  drawWaves();
}

function drawWaves() {
  for (const { row, buffer } of S.tracks) {
    const canvas = row.querySelector('canvas');
    const width = canvas.width = Math.max(1, canvas.clientWidth);
    const height = canvas.height = 52;
    const g = canvas.getContext('2d');
    g.fillStyle = row.classList.contains('vocal') ? '#e0b341' : '#6b7280';
    const data = buffer.getChannelData(0);
    const per = buffer.sampleRate * S.engine.duration / width;
    for (let x = 0; x < width; x++) {
      let peak = 0;
      for (let i = Math.floor(x * per); i < Math.min(data.length, (x + 1) * per); i += 8) peak = Math.max(peak, Math.abs(data[i]));
      g.fillRect(x, height / 2 * (1 - peak), 1, Math.max(1, height * peak));
    }
  }
}

// ---- What the controls show ----
export function update() {
  const ready = S.tracks.length > 0;
  const rec = recording();
  const busy = working();
  const choice = new Option(ready ? 'Choose a track…' : 'Loading…', '-1');
  choice.disabled = true;
  $('#track').replaceChildren(choice, ...S.tracks.map((t, i) => new Option(t.name, i)), ...(ready ? [new Option('My own part (keep all tracks)', OWN)] : []));
  $('#track').value = String(S.guide);
  $('#kind').value = kind();
  const type = TYPES[kind()];
  for (const key of ['tune', 'chorus']) S.knobs[key].hidden = !type.pitched;
  S.knobs.guide.hidden = S.guide < 0;
  S.knobs.voice.querySelector('span').textContent = kind() === 'voice' ? 'MY VOICE' : 'MY PART';
  $('.legend').hidden = !type.pitched;

  $('#play').disabled = $('#stop').disabled = !ready || S.starting || S.transforming || S.measuring;
  $('#key').disabled = $('#speed').disabled = !ready || busy;
  $('#track').disabled = !ready || busy;
  $('#kind').disabled = !hasPart() || busy;
  $('#record').disabled = !ready || !hasPart() || S.starting || S.transforming || S.measuring;
  $('#record').textContent = $('#karaoke-record').textContent = rec ? '■ Finish take' : '● Record';
  $('#record').setAttribute('aria-pressed', String(rec));
  $('#mic-test').disabled = rec || S.starting || S.measuring;
  $('#measure').disabled = rec || S.starting || S.measuring;
  $('#mute-monitor').hidden = !(rec && $('#monitor').checked);
  $('#undo').disabled = busy || !S.history?.canUndo;
  $('#redo').disabled = busy || !S.history?.canRedo;
  $('#delete-take').disabled = busy || !S.selected;
  $('#redo-line').textContent = kind() === 'voice' ? 'Re-sing line' : type.pitched ? 'Re-record line' : 'Re-record section';
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.disabled = !ready || rec || (button.dataset.mode !== 'original' && !S.result);
    button.setAttribute('aria-pressed', String(button.dataset.mode === S.mode));
  }
  for (const radio of document.querySelectorAll('[name="guide"]')) radio.disabled = busy;
  for (const id of ['raw', 'adjusted', 'mix', 'stems']) $(`#export-${id}`).disabled = !S.result || S.busy || busy;
  $('#export-project').disabled = !ready || busy;
  $('#score').disabled = !S.selected || S.guide < 0 || busy;
  showPanels();
  drawEditor();
}

export function setMode(mode) {
  S.mode = mode;
  restart();
  update();
}

function stop() {
  if (recording()) return finish();
  S.engine.pause();
  S.engine.seek(0);
}
export function togglePlay() {
  if (S.transforming || S.measuring || !S.tracks.length) return;
  if (recording()) return finish();
  if (S.engine.playing) return S.engine.pause();
  if (S.engine.position >= S.engine.duration) S.engine.seek(0);
  start();
}

// ---- Songs ----
export async function refreshLibrary() {
  let server = [];
  try {
    const response = await fetch('songs.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    server = (await response.json()).songs;
  } catch (error) {
    console.warn('Could not read songs.json', error);
  }
  library = [...server, ...await localSongs.all().catch(() => [])];
  renderSongs();
}

function renderSongs() {
  $('#songs').replaceChildren(...library.map(s => {
    const button = el('button', { textContent: s.title, onclick: () => selectSong(s) });
    button.setAttribute('aria-current', String(s.id === S.song?.id));
    return el('li', {}, button);
  }));
  $('#remove').hidden = $('#edit-song').hidden = !S.song?.local;
}

/** Creative Commons licenses require visible credit. */
function renderCredit({ title, credit }) {
  $('#credit').hidden = !credit;
  if (!credit) return;
  const link = (textContent, href) => el('a', { textContent, href: href || '#', target: '_blank', rel: 'noopener' });
  $('#credit').replaceChildren(link(`“${title}”`, credit.url), ` by ${credit.artist}, licensed under `,
    link(credit.license, credit.licenseUrl), '. Credit it when you share a mix.');
}

function unload() {
  S.loadId++;
  cancelRender();
  if (recording()) S.engine.finish();
  S.engine.pause();
  S.engine.seek(0);
  S.engine.duration = 0;
  forgetSent();
  Object.assign(S, {
    tracks: [], guide: -1, mode: 'original', project: null, takes: new Map(), selected: null, history: null, result: null,
    guidePitch: null, guideLines: [], keyGuess: null, key: 0, speed: 1, live: null, redo: null, transforming: false, busy: false, loop: null,
  });
  setSliders(0, 1);
  $('#lanes').replaceChildren();
  $('#skipped').textContent = '';
  $('#score-result').replaceChildren();
  update();
}

/** A track of your own songs can start later (or earlier) than the others. */
function shifted(buffer, seconds) {
  if (!seconds) return buffer;
  const move = Math.round(seconds * buffer.sampleRate);
  const out = new AudioBuffer({ length: Math.max(1, buffer.length + move), numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  for (let c = 0; c < buffer.numberOfChannels; c++) out.copyToChannel(buffer.getChannelData(c).subarray(Math.max(0, -move)), c, Math.max(0, move));
  return out;
}

export async function selectSong(next) {
  await saving;
  unload();
  S.song = next;
  renderSongs();
  renderCredit(next);
  const id = S.loadId;
  try {
    const buffers = [];
    const failed = [];
    const names = [];
    for (const [i, track] of next.tracks.entries()) { // one at a time, to limit memory
      say(`Loading ${i + 1} of ${next.tracks.length}…`);
      try {
        let data;
        if (track.blob) data = await track.blob.arrayBuffer();
        else {
          const response = await fetch(track.url);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          data = await response.arrayBuffer();
        }
        buffers.push(shifted(await S.engine.decode(data), track.offset));
        names.push(track.name);
      } catch (error) {
        console.error(error);
        failed.push(track.name);
      }
      if (id !== S.loadId) return;
    }
    if (!buffers.length) throw new Error('No track could be read.');
    const project = await loadProject(next.id);
    const takes = (await takeStore.all()).filter(t => t.song === next.id).sort((a, b) => a.created - b.created);
    if (id !== S.loadId) return;
    S.project = project;
    S.takes = new Map(takes.map(t => [t.id, t]));
    S.engine.duration = Math.max(...buffers.map(b => b.duration));
    S.tracks = buffers.map((buffer, i) => ({ name: names[i], buffer, original: buffer, kind: rememberedType(next.id, names[i]), fader: 0, pan: 0, mute: false, solo: false }));
    S.tracks.forEach(buildLane);

    // A take of the earlier version has no arrangement yet: it gets one.
    for (const take of takes) {
      const key = `${take.guide}|${take.key}/${take.speed}`;
      if (take.created === 0 && !project.comp[key]) {
        const at = take.start - latency();
        project.comp[key] = [toSourceAt({ take: take.id, from: Math.max(0, at), to: at + take.samples.length / take.sampleRate, move: 0, gain: 0 }, take.speed)];
      }
    }
    S.history = new History({ comp: project.comp, notes: project.notes && !Array.isArray(project.notes) ? project.notes : {} });

    const vocal = S.tracks.findIndex(t => VOCAL.test(t.name));
    const named = S.tracks.findIndex(t => t.name === project.settings.part);
    let part = named >= 0 ? named : project.settings.part === 'My own part' || next.tracks.length === 1 ? OWN : vocal;
    const last = takes.at(-1);
    if (last && (last.key !== 0 || last.speed !== 1) && !takes.some(t => !t.key && t.speed === 1)) {
      setSliders(last.key, last.speed);
      if (!await remake(last.key, last.speed)) return;
    }
    say(part === -1 ? 'No track is named as a vocal. Choose one in the Track menu.'
      : `Ready. You will record "${part === OWN ? 'My own part' : names[part]}". To record another part, pick it in the Track menu.`);
    if (failed.length) say(`Could not read: ${failed.join(', ')}. The other tracks are loaded.`);
    showPractice();
    if (part === -1) { arrangeLanes(); update(); }
    else await chooseGuide(part, takes.length ? 'Your saved takes are back.' : '');
    await recoverRecording();
    showOffline();
    showStorage();
  } catch (error) {
    console.error(error);
    if (id === S.loadId) say(`Could not load "${next.title}": ${error.message}`);
  }
  update();
}
const toSourceAt = (r, speed) => ({ ...r, from: r.from * speed, to: r.to * speed });

const audioFile = f => f.type.startsWith('audio/') || /\.(mp3|wav|m4a|flac|ogg|opus|aac)$/i.test(f.name);

async function addSong(files) {
  files = files.filter(audioFile);
  if (!files.length) return say('No audio files in what you chose.');
  const title = files.length === 1 ? files[0].name.replace(/\.[^.]+$/, '') : prompt('Name of the song:', files[0].webkitRelativePath?.split('/')[0] || 'My song');
  if (!title) return;
  const added = {
    id: `local-${crypto.randomUUID()}`, title, local: true,
    tracks: files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })).map(f => ({ name: f.name.replace(/\.[^.]+$/, ''), blob: f })),
  };
  await storeSong(added);
}
export async function storeSong(added) {
  try {
    await localSongs.put(added);
    navigator.storage?.persist?.();
  } catch (error) {
    console.error(error);
    return say(`Could not keep the song in this browser: ${error?.message ?? 'storage is full'}. Nothing was changed.`);
  }
  await refreshLibrary();
  await selectSong(added);
}

async function editSong() {
  const song = S.song;
  const rows = song.tracks.map(t => el('div', { className: 'row' },
    el('input', { value: t.name, ariaLabel: 'Track name' }),
    el('label', {}, 'starts later by (s) ', el('input', { type: 'number', step: 0.01, value: t.offset ?? 0 }))));
  const dialog = el('dialog', {}, el('p', { textContent: 'Track names and offsets' }), ...rows);
  const done = keep => { dialog.close(); dialog.remove(); return keep; };
  dialog.append(el('div', { className: 'row' },
    el('button', { textContent: 'Save', onclick: async () => {
      done();
      const tracks = song.tracks.map((t, i) => {
        const [name, offset] = rows[i].querySelectorAll('input');
        return { ...t, name: name.value.trim() || t.name, offset: Number(offset.value) || 0 };
      });
      await storeSong({ ...song, tracks });
    } }),
    el('button', { textContent: 'Cancel', onclick: () => done() })));
  document.body.append(dialog);
  dialog.showModal();
}

async function removeSong() {
  const answer = await choose(`Remove "${S.song.title}" and all its takes, lyrics and scores from this browser? Export the project first to keep a backup.`,
    [['Export the project first', 'export'], ['Remove', 'remove'], ['Cancel', null]]);
  if (answer === 'export') return $('#export-project').click();
  if (answer !== 'remove') return;
  const { id } = S.song;
  unload();
  S.song = null;
  await localSongs.remove(id);
  await removeProject(id);
  await refreshLibrary();
  if (library.length) selectSong(library[0]);
  else say('Add a song to begin.');
}

async function deleteTake() {
  const take = S.takes.get(S.selected);
  if (!take || !await choose(`Delete "${take.name}" for good? This cannot be undone.`, [['Delete', true], ['Cancel', null]])) return;
  S.engine.pause();
  const without = comp => Object.fromEntries(Object.entries(comp).map(([k, list]) => [k, list.filter(r => r.take !== take.id)]));
  S.takes.delete(take.id);
  S.project.takes = S.project.takes.filter(t => t !== take.id);
  S.history = new History({ comp: without(S.history.state.comp), notes: S.history.state.notes });
  S.selected = matching().at(-1)?.id ?? null;
  await takeStore.remove(take.id);
  warnUnsaved(take.id);
  save();
  say('The take was deleted.');
  reprocess();
  update();
}

// ---- Start ----
function setView(advanced) {
  document.body.classList.toggle('simple', !advanced);
  $('#view').setAttribute('aria-pressed', String(advanced));
  $('#view').textContent = advanced ? 'Simple' : 'Advanced';
  try { localStorage.setItem('autotune-view', advanced ? 'advanced' : 'simple'); } catch { /* not kept */ }
  drawWaves();
  drawEditor();
}

async function init() {
  S.engine = new Engine();
  S.knobs = Object.fromEntries([...document.querySelectorAll('rotary-knob')].map(k => [k.dataset.key, k]));
  await S.engine.init();
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS)) ?? {};
    for (const [key, value] of Object.entries(stored)) if (S.knobs[key]) S.knobs[key].value = value;
  } catch { /* start with the defaults */ }

  for (const [name, knob] of Object.entries(S.knobs)) {
    const number = el('input', { type: 'number', className: 'adv', min: knob.min, max: knob.max, step: 1, ariaLabel: `${knob.getAttribute('label')} value` });
    knob.append(number);
    number.value = Math.round(knob.value);
    number.addEventListener('change', () => { knob.value = Number(number.value); knob.dispatchEvent(new Event('input')); });
    knob.addEventListener('input', e => {
      if (e.target === number) return;
      number.value = Math.round(knob.value);
      saveKnobs();
      if (['tune', 'loud', 'timing', 'latency', 'chorus'].includes(name)) reprocess();
      else { S.engine.setMonitorReverb(S.knobs.reverb.value / 100); relevel(); }
    });
  }

  $('#play').addEventListener('click', togglePlay);
  $('#stop').addEventListener('click', stop);
  $('#view').addEventListener('click', () => setView(document.body.classList.contains('simple')));
  for (const b of document.querySelectorAll('[data-mode]')) b.addEventListener('click', () => setMode(b.dataset.mode));
  $('#solo-part').addEventListener('change', relevel);
  $('#undo').addEventListener('click', () => undoRedo('undo'));
  $('#redo').addEventListener('click', () => undoRedo('redo'));
  $('#delete-take').addEventListener('click', deleteTake);
  $('#track').addEventListener('change', () => pickTrack(Number($('#track').value)));
  $('#kind').addEventListener('change', () => {
    if (!hasPart()) return;
    if (own()) S.project.settings.ownKind = $('#kind').value;
    else {
      S.tracks[S.guide].kind = $('#kind').value;
      rememberType(S.song.id, S.tracks[S.guide].name, $('#kind').value);
    }
    chooseGuide(S.guide);
  });
  for (const slider of [$('#key'), $('#speed')]) {
    slider.addEventListener('input', showKeySpeed);
    slider.addEventListener('change', applyKeySpeed);
    slider.addEventListener('dblclick', () => { slider.value = slider.id === 'key' ? 0 : 100; applyKeySpeed(); });
  }
  $('#files').addEventListener('change', e => { addSong([...e.target.files]); e.target.value = ''; });
  onDrop(addSong);
  $('#remove').addEventListener('click', removeSong);
  $('#edit-song').addEventListener('click', editSong);

  document.addEventListener('keydown', e => {
    if (e.target.closest('input[type="number"], input[type="text"], input:not([type]), textarea, select, dialog')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return undoRedo(e.shiftKey ? 'redo' : 'undo'); }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space' && !e.target.closest('button, summary, input')) { e.preventDefault(); togglePlay(); }
    else if (e.key.toLowerCase() === 'r' && !$('#record').disabled) record();
    else if (e.key.toLowerCase() === 'l') $('#tap').click();
  });
  window.addEventListener('beforeunload', e => { if (recording()) e.preventDefault(); });
  new ResizeObserver(() => { if (S.tracks.length) drawWaves(); }).observe($('#lanes'));

  onResult(update);
  initRecording();
  initEditor();
  initPanels();
  initPractice();
  initExports();
  let advanced = false;
  try { advanced = localStorage.getItem('autotune-view') === 'advanced'; } catch { /* simple */ }
  setView(advanced);

  const tick = () => {
    const at = S.engine.position;
    $('#time').textContent = `${clock(at)} / ${clock(S.engine.duration)}`;
    $('#play').textContent = $('#karaoke-play').textContent = S.engine.playing && !recording() ? 'Pause' : 'Play';
    const fraction = S.engine.duration ? at / S.engine.duration : 0;
    for (const t of S.tracks) t.head.style.left = `${fraction * 100}%`;
    frame(at);
    if (S.loop && $('#loop').checked && S.engine.playing && !recording() && (at >= S.loop.to || at >= S.engine.duration)) {
      S.engine.seek(S.loop.from);
      start();
    } else if (S.redo && recording() && at >= S.redo.end + S.redo.latency + 0.15) finish();
    else if (S.engine.playing && at >= S.engine.duration) {
      if (recording()) finish();
      else S.engine.pause();
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  update();
  await refreshLibrary();
  if (library.length) await selectSong(library[0]);
  else say('Add a song to begin.');
}

export function saveKnobs() {
  try {
    localStorage.setItem(SETTINGS, JSON.stringify(Object.fromEntries(Object.entries(S.knobs).map(([k, knob]) => [k, knob.value]))));
  } catch { /* not kept */ }
}

init().catch(error => {
  console.error(error);
  say(`The app could not start: ${error.message}`);
});
