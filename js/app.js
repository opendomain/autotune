import './knob.js';
import { HOP, TYPES, analyze, guessType, splice } from './dsp.js';
import { Engine, monoBuffer } from './engine.js';
import { encodeWav } from './wav.js';
import { transform } from './keyspeed.js';
import { onDrop } from './drop.js';
import { localSongs, takes } from './store.js';

const $ = selector => document.querySelector(selector);
const say = (text = '') => { $('#status').textContent = text; };
const dbToGain = db => (db <= -60 ? 0 : 10 ** (db / 20));
const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
const VOCAL = /vocal|vox|voice|sing|choir|chorus|a ?c+ap+el+a/i;

const engine = new Engine();
const knobs = Object.fromEntries([...document.querySelectorAll('rotary-knob')].map(k => [k.dataset.key, k]));
const SETTINGS = 'autotune-knobs';
const DRUMS = /drum|percussion/i; // drums keep their sound when the key changes

let library = [];
let song = null;
let tracks = [];      // { name, buffer, fader, pan, mute, solo, row, head }
let guide = -1;       // index of the vocal track that you replace
let mode = 'original';
let take = null;      // the recording: { samples, sampleRate, start }
let result = null;    // the processed take: { voice, out (buffers), pitch }
let guidePitch = null;
let unsaved = false;  // a take that could not be saved here, and was not exported
let loadId = 0;
let jobTimer;
let jobNumber = 0;
let busy = false;     // the result does not match the knobs yet
let live = null;      // pitch of the take while it is sung, one value per frame of the song
let starting = false;
let key = 0;          // semitones that the song is moved
let speed = 1;
let transforming = false;
let guideLines = [];  // the sung lines of the vocal track, { start, end }
let measuring = false; // while the mic delay is measured
let redo = null;      // the line that is being sung again
let previous = null;  // the take from before the last re-sung line

const kind = () => tracks[guide]?.kind ?? 'voice';

/** Shows the controls and words that fit what is being replaced. */
// A type that you chose yourself is kept in this browser, in place of the guess from the name.
const typeKey = (songId, name) => `autotune-type:${songId}:${name}`;
function rememberedType(songId, name) {
  try {
    const type = localStorage.getItem(typeKey(songId, name));
    if (Object.hasOwn(TYPES, type)) return type;
  } catch { /* storage is blocked: guess */ }
  return guessType(name);
}
function rememberType(songId, track) {
  try { localStorage.setItem(typeKey(songId, track.name), track.kind); } catch { /* kept for this visit only */ }
}
function showKind() {
  const type = kind();
  const voice = type === 'voice';
  const choice = new Option(tracks.length ? 'Choose a track…' : 'Loading…', '');
  choice.disabled = true;
  $('#track').replaceChildren(choice, ...tracks.map((t, i) => new Option(t.name, i)));
  $('#track').value = guide < 0 ? '' : String(guide);
  $('#kind').value = type;
  knobs.tune.hidden = !TYPES[type].pitched;
  $('.legend').hidden = !TYPES[type].pitched;
  knobs.voice.querySelector('span').textContent = voice ? 'MY VOICE' : 'MY PART';
  $('#export-adjusted').textContent = voice ? 'Adjusted vocal' : 'Adjusted part';
  $('.c-guide').textContent = voice ? '■ vocal track' : '■ original part';
}

// ---- Worker ----
const worker = new Worker(new URL('./dsp-worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
let messages = 0;
worker.onmessage = ({ data }) => {
  const { resolve, reject } = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error) reject(new Error(data.error));
  else resolve(data.result);
};
worker.onerror = () => say('The audio processing could not start. Use a current version of Chrome, Edge, Firefox or Safari.');
const ask = (message, transfer) => new Promise((resolve, reject) => {
  const id = ++messages;
  waiting.set(id, { resolve, reject });
  worker.postMessage({ ...message, id }, transfer);
});

function mono({ length, numberOfChannels }, buffer) {
  const out = new Float32Array(length);
  for (let c = 0; c < numberOfChannels; c++) {
    const data = buffer.getChannelData(c);
    for (let i = 0; i < length; i++) out[i] += data[i] / numberOfChannels;
  }
  return out;
}

async function analyzeGuide() {
  guidePitch = null;
  guideLines = [];
  if (guide < 0) return;
  const id = loadId;
  const { buffer } = tracks[guide];
  const samples = mono(buffer, buffer);
  const found = await ask({ type: 'guide', kind: kind(), samples, sampleRate: buffer.sampleRate }, [samples.buffer]);
  if (id !== loadId) return;
  guidePitch = found.f0;
  guideLines = found.lines;
}

/** Applies the knobs to the take, shortly after the last change. */
function reprocess(note = '') {
  if (!take || guide < 0) return;
  busy = true;
  updateControls();
  clearTimeout(jobTimer);
  const number = ++jobNumber;
  jobTimer = setTimeout(async () => {
    const id = loadId;
    say('Tuning your take…');
    try {
      const { voice, out, shifts, pitch } = await ask({
        type: 'process',
        take: take.samples,
        sampleRate: take.sampleRate,
        start: take.start - knobs.latency.value / 1000,
        length: Math.ceil(engine.duration * take.sampleRate),
        amounts: { tune: knobs.tune.value / 100, loud: knobs.loud.value / 100, timing: knobs.timing.value / 100 },
      });
      if (number !== jobNumber || id !== loadId) return;
      result = { voice: monoBuffer(voice, take.sampleRate), out: monoBuffer(out, take.sampleRate), pitch };
      busy = false;
      live = null; // the result has the whole line
      if (engine.playing && !engine.recording) start();
      const moved = shifts.filter(s => s.shift).length;
      const unit = TYPES[kind()].hits ? 'hits' : kind() === 'voice' ? 'phrases sung' : 'phrases';
      const summary = shifts.length ? `Ready. ${shifts.length} ${unit}, timing differs in ${moved}.`
        : 'Your take is silent. Check which microphone the browser uses.';
      say(note ? `${summary} ${note}` : summary);
    } catch (error) {
      console.error(error);
      if (number === jobNumber) say(`Could not process the take: ${error.message}`);
    }
    updateControls();
  }, 200);
}

// ---- The saved take ----
/** Keeps the take on this computer, with what it was sung with. */
function saveTake() {
  if (!take || guide < 0) return;
  unsaved = true; // until it is stored
  const saved = { id: song.id, ...take, key, speed, guide: tracks[guide].name, kind: kind() };
  takes.put(saved).then(() => { unsaved = false; }).catch(error => {
    console.error(error);
    say(`Could not save your take, so export it before you leave: ${error?.message ?? 'storage is full'}`);
  });
}

/** Forgets the take, here and in storage. */
function dropTake() {
  jobNumber++; // drop work on it
  clearTimeout(jobTimer);
  take = result = live = previous = null;
  unsaved = busy = false;
  mode = 'original';
  takes.remove(song.id).catch(console.error);
}

function deleteTake() {
  if (!take || !confirm('Delete your take? This cannot be undone.')) return;
  engine.pause();
  dropTake();
  say('Your take was deleted.');
  updateControls();
}

/** A saved take at the sample rate of this computer, which can change with the audio device. */
async function atOurRate({ samples, sampleRate, start }) {
  const rate = engine.ctx.sampleRate;
  if (sampleRate === rate) return { samples, sampleRate, start };
  const ctx = new OfflineAudioContext(1, Math.ceil(samples.length * rate / sampleRate), rate);
  const source = new AudioBufferSourceNode(ctx, { buffer: monoBuffer(samples, sampleRate) });
  source.connect(ctx.destination);
  source.start();
  return { samples: (await ctx.startRendering()).getChannelData(0), sampleRate: rate, start };
}

// ---- What is heard ----
function parts(what = mode, recording = false) {
  const anySolo = tracks.some(t => t.solo);
  const level = t => (t.mute || (anySolo && !t.solo) ? 0 : dbToGain(t.fader));
  const harmony = knobs.harmony.value / 100;
  const list = tracks.map((t, i) => {
    let gain = level(t);
    if (i === guide) gain *= recording ? knobs.guide.value / 100 : { original: 1, raw: 0, tuned: harmony }[what];
    return { key: `track${i}`, buffer: t.buffer, gain, pan: t.pan };
  });
  if (!recording && result) {
    const voice = dbToGain(knobs.voice.value);
    const reverb = knobs.reverb.value / 100;
    if (what === 'raw') list.push({ key: 'raw', buffer: result.voice, gain: voice, reverb });
    if (what === 'tuned') list.push({ key: 'tuned', buffer: result.out, gain: voice * (1 - harmony), reverb });
  }
  return list;
}

const start = () => engine.play(parts());

function setMode(next) {
  mode = next;
  if (engine.playing && !engine.recording) start();
  updateControls();
}

/** The line at the playhead, or else the next one. */
const lineAt = position => guideLines.find(line => line.end > position + 0.2) ?? null;

/** Records a new take from the playhead, or with a line, only that line again. */
async function record(line = null) {
  if (engine.recording) return finish();
  if (starting || measuring) return;
  if (guide < 0) return say('First choose the vocal track that you want to sing: "Replace" on its row.');
  if (!line && take && !confirm('Replace your take? The old one is deleted when the new one is kept.')) return;
  const id = loadId;
  starting = true;
  endTest(false); // recording uses the same microphone
  updateControls();
  try {
    engine.pause();
    await engine.ctx.resume();
    await engine.openMic();
    if (id !== loadId) return;
    if (!localStorage.getItem(SETTINGS) && engine.reportedLatency > 0.02) {
      knobs.latency.value = engine.reportedLatency * 1000;
      saveKnobs(); // or a saved take would come back out of time
    }
    if (line) engine.seek(line.start);
    else if (engine.position >= engine.duration - 0.5) engine.seek(0);
    redo = line && { ...line, latency: knobs.latency.value / 1000 };
    jobNumber++; // drop work on the old take
    clearTimeout(jobTimer);
    busy = false;
    live = new Float32Array(Math.ceil(engine.duration / HOP));
    lastLive = null;
    engine.record(parts(mode, true), $('#monitor').checked, $('#count-in').checked ? 3 : 0, knobs.reverb.value / 100);
    say(line ? 'Sing the line. Recording stops by itself.' : 'Recording. Sing! Press Stop when you are done.');
  } catch (error) {
    console.error(error);
    say(`Could not record: ${error.name === 'NotAllowedError' ? 'allow the microphone for this page.' : error.message}`);
  } finally {
    starting = false;
    updateControls();
  }
}

async function finish() {
  const id = loadId;
  const recorded = await engine.finish();
  if (!recorded || id !== loadId) return;
  if (redo) return finishLine(recorded);
  engine.seek(recorded.origin);
  if (recorded.start + recorded.samples.length / recorded.sampleRate - recorded.origin < 0.5) {
    live = null;
    say('That take was too short, and was not kept.');
  } else {
    take = recorded;
    result = previous = null;
    unsaved = true;
    mode = 'tuned';
    saveTake();
    reprocess();
  }
  updateControls();
}

function finishLine(recorded) {
  const { start, end, latency } = redo;
  redo = live = null;
  engine.seek(start);
  const until = recorded.start + recorded.samples.length / recorded.sampleRate;
  let note = 'Stopped before the end of the line, so the old one is kept.';
  if (until >= end + latency - 0.05) {
    note = 'The line was replaced.';
    previous = take;
    take = splice(take, recorded, start + latency, end + latency);
    mode = 'tuned';
    saveTake();
  }
  reprocess(note); // also when kept: recording may have dropped work that was not finished
  updateControls();
}

function undoLine() {
  if (!previous) return;
  take = previous;
  previous = null;
  saveTake();
  reprocess();
}

function stop() {
  if (engine.recording) return finish();
  engine.pause();
  engine.seek(0);
}

function togglePlay() {
  if (transforming || measuring) return;
  if (engine.recording) return finish();
  if (engine.playing) return engine.pause();
  if (engine.position >= engine.duration) engine.seek(0);
  start();
}

// ---- Microphone test ----
let test = null; // { analyser, samples, shown } while testing
let testStarting = false;

const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
function noteName(hz) {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NOTES[midi % 12]}${Math.floor(midi / 12) - 1}`;
}

async function testMic() {
  if (test) return endTest(true);
  if (testStarting || engine.recording || measuring) return;
  testStarting = true;
  $('#mic-status').textContent = 'Allow the microphone if the browser asks.';
  try {
    const { analyser, name } = await engine.startTest();
    test = { analyser, samples: new Float32Array(analyser.fftSize), shown: 0, heard: false };
    $('#mic-status').textContent = `${name || 'Microphone'} is on. Sing or speak.`;
  } catch (error) {
    console.error(error);
    $('#mic-status').textContent = {
      NotAllowedError: 'The microphone is blocked. Allow it with the icon next to the address, then try again.',
      NotFoundError: 'No microphone was found. Connect one, then try again.',
      NotReadableError: 'The microphone could not be opened. Another program may be using it.',
    }[error.name] ?? `Could not use the microphone: ${error.message}`;
  }
  testStarting = false;
  showTest();
}

function endTest(release) {
  if (!test) return;
  engine.stopTest(test.analyser, release);
  test = null;
  $('#mic-status').textContent = '';
  showTest();
}

function showTest() {
  $('#mic-test').setAttribute('aria-pressed', String(Boolean(test)));
  $('#mic-test').textContent = test ? 'Stop test' : 'Test microphone';
  $('#mic-live').hidden = !test;
}

/** Shows how loud the microphone is and which note it hears, ten times a second. */
function drawTest(now) {
  if (!test || now - test.shown < 100) return;
  test.shown = now;
  test.analyser.getFloatTimeDomainData(test.samples);
  let peak = 0;
  for (const v of test.samples) peak = Math.max(peak, Math.abs(v));
  $('#mic-level').value = 20 * Math.log10(peak || 1e-6);
  const found = [...analyze(test.samples, engine.ctx.sampleRate).f0].filter(Boolean).sort((a, b) => a - b);
  const hz = found[found.length >> 1];
  $('#mic-note').textContent = hz ? `${noteName(hz)} ${Math.round(hz)} Hz` : '';
}

// ---- Key and speed ----
const keyText = value => `${value > 0 ? '+' : ''}${value}`;

function showKeySpeed() {
  $('#key-value').textContent = `${keyText(Number($('#key').value))} semitones`;
  $('#speed-value').textContent = `${$('#speed').value}%`;
}

function setSliders(nextKey, nextSpeed) {
  $('#key').value = nextKey;
  $('#speed').value = Math.round(nextSpeed * 100);
  showKeySpeed();
}

/** Makes all tracks again in a key and speed. Returns whether that worked. */
async function remake(nextKey, nextSpeed) {
  const id = loadId;
  transforming = true;
  updateControls();
  try {
    // Several tracks at once, one for each spare core, but no more than 4 to limit memory.
    const list = tracks;
    const made = [];
    let started = 0;
    let done = 0;
    const makeNext = async () => {
      while (started < list.length && id === loadId) {
        const i = started++;
        const t = list[i];
        made[i] = await transform(t.original, nextSpeed, DRUMS.test(t.name) ? 0 : nextKey);
        if (id === loadId) say(`Changing key and speed: ${++done} of ${list.length} tracks…`);
      }
    };
    say(`Changing key and speed: 0 of ${list.length} tracks…`);
    await Promise.all(Array.from({ length: Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) }, makeNext));
    if (id !== loadId) return false;
    [key, speed] = [nextKey, nextSpeed];
    tracks.forEach((t, i) => { t.buffer = made[i]; });
    engine.duration = Math.max(...made.map(b => b.duration));
    guidePitch = null;
    transforming = false;
    return true;
  } catch (error) {
    console.error(error);
    if (id !== loadId) return false;
    setSliders(key, speed);
    say(`Could not change key or speed: ${error.message}`);
    transforming = false;
    updateControls();
    return false;
  }
}

/** For the sliders. A take belongs to the old key and speed, so it is removed. */
async function applyKeySpeed() {
  const nextKey = Number($('#key').value);
  const nextSpeed = Number($('#speed').value) / 100;
  showKeySpeed();
  if (nextKey === key && nextSpeed === speed) return;
  if (take && !confirm('Change key or speed? Your take was sung with the old ones, and will be deleted.')) {
    return setSliders(key, speed);
  }
  engine.pause();
  const songSeconds = engine.position * speed;
  if (!await remake(nextKey, nextSpeed)) return;
  engine.seek(songSeconds / speed);
  if (take) dropTake();
  mode = 'original';
  say('Ready.');
  if (guide >= 0) chooseGuide(guide);
  else arrangeLanes();
  updateControls();
}

// ---- Mic delay ----
async function measureDelay() {
  if (measuring || engine.recording || starting) return;
  if (!confirm('The app will play five chirps and listen for them.\n\nTake headphones off your ears and hold one to the '
    + 'microphone, or use speakers. Turn the volume up, and keep quiet for 6 seconds.')) return;
  engine.pause();
  endTest(false);
  measuring = true;
  updateControls();
  const report = text => { $('#mic-status').textContent = text; };
  report('Listening for the chirps…');
  try {
    const delay = await engine.measureLatency();
    if (delay === null) {
      report('The chirps were not heard clearly, so Mic delay is unchanged. Turn the volume up, move the headphone '
        + 'closer to the microphone, and try again.');
    } else {
      knobs.latency.value = delay * 1000;
      saveKnobs();
      report(`Mic delay is now ${Math.round(knobs.latency.value)} ms. You can put your headphones on again.`);
      reprocess();
    }
  } catch (error) {
    console.error(error);
    report(error.name === 'NotAllowedError' ? 'Allow the microphone for this page, then try again.'
      : `Could not measure the delay: ${error.message}`);
  }
  measuring = false;
  updateControls();
}

// ---- Export ----
async function exportWav(which) {
  const names = { raw: 'my recording', adjusted: kind() === 'voice' ? 'adjusted vocal' : 'adjusted part', mix: 'full mix' };
  const changes = [key && `key ${keyText(key)}`, speed !== 1 && `${Math.round(speed * 100)}%`].filter(Boolean);
  const title = `${song.title}${changes.length ? ` (${changes.join(', ')})` : ''} - ${names[which]}`.replace(/[\\/:*?"<>|]/g, '_');
  say('Exporting…');
  try {
    let buffer = result.voice;
    if (which !== 'raw') {
      const all = parts('tuned');
      // The adjusted vocal is your tuned voice with the blend of the original, and nothing else.
      const vocal = all.filter(p => p.key === 'tuned' || p.key === `track${guide}`);
      // Its level does not depend on MUTE and SOLO of the tracks.
      for (const p of vocal) if (p.key !== 'tuned') p.gain = dbToGain(tracks[guide].fader) * knobs.harmony.value / 100;
      buffer = await engine.render(which === 'mix' ? all : vocal, which === 'mix');
    }
    const href = URL.createObjectURL(encodeWav(buffer));
    Object.assign(document.createElement('a'), { href, download: `${title}.wav` }).click();
    setTimeout(() => URL.revokeObjectURL(href), 60_000);
    unsaved = false;
    say(`Exported ${title}.wav`);
  } catch (error) {
    console.error(error);
    say(`Could not export: ${error.message}`);
  }
}

// ---- Tracks ----
const isVocal = (t, i) => i === guide || VOCAL.test(t.name);

function buildLane(t, i) {
  const row = document.createElement('section');
  row.className = 'lane';
  // Names come from files, so they are set as text and never as HTML.
  row.innerHTML = `<div class="strip">
      <div><strong></strong><label title="Replace this vocal with your own voice"><input type="radio" name="guide"> Replace</label></div>
      <div><input type="range" data-key="fader" min="-60" max="6" step="0.5" value="0" title="Volume. Double-click for 0 dB">
        <button data-key="solo" aria-pressed="false">SOLO</button><button data-key="mute" aria-pressed="false">MUTE</button></div>
      <div><span class="hint">PAN</span><input type="range" data-key="pan" min="-1" max="1" step="0.05" value="0" title="Left or right. Double-click for the middle"></div>
    </div><div class="wave"><canvas></canvas><div class="head"></div></div>`;
  row.querySelector('strong').textContent = row.querySelector('strong').title = t.name;
  for (const input of row.querySelectorAll('input[type="range"]')) {
    const { key } = input.dataset;
    input.setAttribute('aria-label', `${t.name} ${key}`);
    const apply = () => { t[key] = input.valueAsNumber; engine.update(parts(mode, engine.recording)); };
    input.addEventListener('input', apply);
    input.addEventListener('dblclick', () => { input.value = 0; apply(); });
  }
  for (const button of row.querySelectorAll('button')) {
    button.addEventListener('click', () => {
      const { key } = button.dataset;
      t[key] = !t[key];
      button.setAttribute('aria-pressed', String(t[key]));
      engine.update(parts(mode, engine.recording));
    });
  }
  row.querySelector('[type="radio"]').addEventListener('change', () => chooseGuide(i));
  row.querySelector('.wave').addEventListener('click', e => {
    if (engine.recording || starting || measuring) return;
    const box = e.currentTarget.getBoundingClientRect();
    engine.seek((e.clientX - box.left) / box.width * engine.duration);
    if (engine.playing) start();
  });
  t.row = row;
  t.head = row.querySelector('.head');
}

/** Vocal tracks are on top and highlighted, the one you sing first of all. */
function arrangeLanes() {
  const rank = i => (i === guide ? 0 : isVocal(tracks[i], i) ? 1 : 2);
  const order = tracks.map((_, i) => i).sort((a, b) => rank(a) - rank(b) || a - b);
  $('#lanes').replaceChildren(...order.map(i => {
    const { row } = tracks[i];
    row.classList.toggle('vocal', isVocal(tracks[i], i));
    row.classList.toggle('guide', i === guide);
    row.querySelector('[type="radio"]').checked = i === guide;
    return row;
  }));
  drawWaves();
}

function drawWaves() {
  for (const { row, buffer } of tracks) {
    const canvas = row.querySelector('canvas');
    const width = canvas.width = Math.max(1, canvas.clientWidth);
    const height = canvas.height = 52;
    const g = canvas.getContext('2d');
    g.fillStyle = row.classList.contains('vocal') ? '#e0b341' : '#6b7280';
    const data = buffer.getChannelData(0);
    const per = buffer.sampleRate * engine.duration / width;
    for (let x = 0; x < width; x++) {
      let peak = 0;
      for (let i = Math.floor(x * per); i < Math.min(data.length, (x + 1) * per); i += 8) peak = Math.max(peak, Math.abs(data[i]));
      g.fillRect(x, height / 2 * (1 - peak), 1, Math.max(1, height * peak));
    }
  }
}

async function chooseGuide(i, note) {
  guide = i;
  result = null;
  if (mode === 'tuned' || mode === 'raw') mode = 'original';
  arrangeLanes();
  showKind();
  if (engine.playing) start();
  const analysed = analyzeGuide().catch(error => say(`Could not analyze the vocal: ${error.message}`));
  if (take) {
    saveTake();
    reprocess(note); // the worker handles messages in order, so the analysis is there first
  }
  updateControls();
  await analysed;
}

// ---- Pitch graph, 8 seconds around the playhead ----
let lastLive = null;      // the frame that was filled last
let middle = 57;          // the note in the middle of the graph, as a MIDI number
let tuning = '';          // flat, sharp or on the note, shown while singing
let recent = [];          // the last differences in cents, so that the text does not flicker

const midiOf = hz => 69 + 12 * Math.log2(hz / 440);
/** The same note in the octave nearest to the vocal track, to compare them. */
const inOctaveOf = (hz, reference) => (reference ? hz * 2 ** Math.round(Math.log2(reference / hz)) : hz);

/** Adds the pitch that is sung now to the live line. */
function trackLive(position) {
  const analyser = engine.liveAnalyser;
  if (!analyser || !live || !TYPES[kind()].pitched) { tuning = ''; recent = []; return; }
  const window = Math.max(0.06, 3 / TYPES[kind()].min); // seconds that one value is found in
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  const rate = engine.ctx.sampleRate;
  const found = [...analyze(samples.subarray(samples.length - Math.round(window * rate)), rate, kind()).f0]
    .filter(Boolean).sort((a, b) => a - b);
  const hz = found[found.length >> 1] ?? 0;
  // The sound was sung before now: by the delay of the devices, and by half of the window.
  const frame = Math.round((position - knobs.latency.value / 1000 - window / 2) / HOP);
  if (frame < 0 || frame >= live.length) return;
  live.fill(hz, lastLive === null || frame - lastLive > 20 ? frame : Math.min(frame, lastLive + 1), frame + 1);
  lastLive = frame;
  const target = guidePitch?.[frame];
  if (!hz || !target) { tuning = ''; recent = []; return; }
  recent = [...recent.slice(-19), 1200 * Math.log2(inOctaveOf(hz, target) / target)]; // about a third of a second
  const cents = Math.round([...recent].sort((a, b) => a - b)[recent.length >> 1] / 10) * 10;
  tuning = Math.abs(cents) <= 30 ? 'on the note' : `${cents > 0 ? 'sharp: sing lower' : 'flat: sing higher'} (${Math.abs(cents)} cents)`;
}

function drawPitch(position) {
  const canvas = $('#pitch');
  const { pitched } = TYPES[kind()];
  canvas.hidden = !pitched && !engine.countdown; // without pitch, only the count-in is shown
  const width = canvas.clientWidth;
  if (canvas.width !== width) canvas.width = width;
  const height = canvas.height = 200;
  const g = canvas.getContext('2d');
  const from = position - 3;

  // Two octaves, following the notes of the vocal track, so that flat and sharp can be seen.
  const notes = [];
  for (let f = Math.max(0, Math.round(from / HOP)); f < Math.round((from + 8) / HOP); f += 5) {
    if (guidePitch?.[f]) notes.push(midiOf(guidePitch[f]));
  }
  if (notes.length) middle += 0.08 * (notes.sort((a, b) => a - b)[notes.length >> 1] - middle);
  const y = hz => height / 2 - (midiOf(hz) - middle) / 24 * height;

  g.fillStyle = '#ffffff12';
  for (let note = Math.ceil(middle - 12); note <= middle + 12; note++) g.fillRect(0, height / 2 - (note - middle) / 24 * height, width, 1);

  const line = (values, color, nearGuide, size = 3) => {
    g.fillStyle = color;
    for (let x = 0; x < width; x += 2) {
      const f = Math.round((from + x / width * 8) / HOP);
      const hz = values?.[f];
      if (hz) g.fillRect(x, y(nearGuide ? inOctaveOf(hz, guidePitch?.[f]) : hz) - size / 2, 2.5, size);
    }
  };
  const chosen = redo ?? (result && lineAt(position));
  if (chosen) { // the line that Re-sing line is about
    g.fillStyle = '#4cc38a26';
    g.fillRect((chosen.start - from) / 8 * width, 0, (chosen.end - chosen.start) / 8 * width, height);
  }
  if (pitched) line(guidePitch, '#e0b341', false, 9); // wide, to stay visible behind your voice
  if (live) line(live, '#fff', true);
  else {
    line(result?.pitch.raw, '#8b929c', true);
    line(result?.pitch.tuned, '#4cc38a', true);
  }
  g.fillStyle = '#fff6';
  g.fillRect(width * 3 / 8, 0, 1, height);
  g.font = '14px system-ui, sans-serif';
  g.fillStyle = tuning === 'on the note' ? '#4cc38a' : '#fff';
  g.fillText(tuning, width * 3 / 8 + 8, 18);
  if (engine.countdown) {
    g.font = 'bold 96px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.fillText(Math.ceil(engine.countdown), width / 2, height / 2 + 34);
    g.textAlign = 'start';
  }
}

// ---- Songs ----
async function refreshLibrary() {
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
    const button = Object.assign(document.createElement('button'), { textContent: s.title });
    button.setAttribute('aria-current', String(s.id === song?.id));
    button.addEventListener('click', () => selectSong(s));
    const li = document.createElement('li');
    li.append(button);
    return li;
  }));
  $('#remove').hidden = !song?.local;
}

/** Creative Commons licenses require visible credit. */
function renderCredit({ title, credit }) {
  $('#credit').hidden = !credit;
  if (!credit) return;
  const link = (textContent, href) => Object.assign(document.createElement('a'), { textContent, href, target: '_blank', rel: 'noopener' });
  $('#credit').replaceChildren(link(`“${title}”`, credit.url), ` by ${credit.artist}, licensed under `,
    link(credit.license, credit.licenseUrl), '. Credit it when you share a mix.');
}

function unload() {
  loadId++;
  jobNumber++;
  clearTimeout(jobTimer);
  if (engine.recording) engine.finish();
  engine.pause();
  engine.seek(0);
  engine.duration = 0;
  tracks = [];
  guide = -1;
  mode = 'original';
  take = result = guidePitch = live = redo = previous = null;
  guideLines = [];
  unsaved = busy = transforming = false;
  [key, speed] = [0, 1];
  setSliders(key, speed);
  $('#lanes').replaceChildren();
  showKind();
  updateControls();
}

async function selectSong(next) {
  if (unsaved && !confirm('Leave this song? Your take could not be saved, and will be lost.')) return;
  unload();
  song = next;
  renderSongs();
  renderCredit(next);
  const id = loadId;
  try {
    const buffers = [];
    for (const [i, track] of next.tracks.entries()) { // one at a time, to limit memory
      say(`Loading ${i + 1} of ${next.tracks.length}…`);
      let data;
      if (track.blob) data = await track.blob.arrayBuffer();
      else {
        const response = await fetch(track.url);
        if (!response.ok) throw new Error(`${track.name}: HTTP ${response.status}`);
        data = await response.arrayBuffer();
      }
      const buffer = await engine.decode(data);
      if (id !== loadId) return;
      buffers.push(buffer);
    }
    const saved = await takes.get(next.id).catch(console.error);
    if (id !== loadId) return;
    engine.duration = Math.max(...buffers.map(b => b.duration));
    tracks = buffers.map((buffer, i) => ({ name: next.tracks[i].name, buffer, original: buffer, kind: rememberedType(next.id, next.tracks[i].name), fader: 0, pan: 0, mute: false, solo: false }));
    tracks.forEach(buildLane);
    const vocal = tracks.findIndex(t => VOCAL.test(t.name));
    if (saved && await restore(saved, vocal)) return;
    if (id !== loadId) return;
    say(vocal < 0 ? 'No track is named as a vocal. Choose one in the Track menu.'
      : `Ready. You will sing "${tracks[vocal].name}". To play another part, pick it in the Track menu.`);
    if (vocal < 0) { arrangeLanes(); showKind(); }
    else chooseGuide(vocal);
  } catch (error) {
    console.error(error);
    if (id === loadId) say(`Could not load "${next.title}": ${error.message}`);
  }
  updateControls();
}

/** Puts a saved take back, with its key, speed and vocal track. Returns whether it did. */
async function restore(saved, vocal) {
  const id = loadId;
  const named = tracks.findIndex(t => t.name === saved.guide);
  const sung = named >= 0 ? named : vocal;
  if (sung < 0) return false;
  if (saved.key !== 0 || saved.speed !== 1) {
    setSliders(saved.key, saved.speed);
    arrangeLanes();
    if (!await remake(saved.key, saved.speed)) return false;
  }
  const restored = await atOurRate(saved);
  if (id !== loadId) return false;
  take = restored;
  if (saved.kind) tracks[sung].kind = saved.kind;
  engine.seek(take.start);
  chooseGuide(sung, 'Your saved take is back.');
  mode = 'tuned';
  updateControls();
  return true;
}

async function importSong(files, suggestion = 'My song') {
  if (!files.length || engine.recording) return;
  const title = prompt(`Title of the song with these ${files.length} tracks`, suggestion)?.trim();
  if (!title) return;
  const tracks = [...files].map(file => ({ name: file.name.replace(/\.[^.]+$/, '').replace(/_/g, ' '), blob: file }));
  const added = { id: crypto.randomUUID(), title, tracks, local: true };
  try {
    await localSongs.put(added);
  } catch (error) {
    say(`Could not store the song: ${error?.message ?? 'storage is full'}`);
  }
  library.push(added);
  renderSongs();
  await selectSong(added);
}

function updateControls() {
  const ready = tracks.length > 0;
  const recording = engine.recording;
  $('#play').disabled = $('#stop').disabled = !ready || starting || transforming || measuring;
  $('#key').disabled = $('#speed').disabled = !ready || recording || starting || transforming;
  $('#track').disabled = !ready || recording || starting || transforming || measuring;
  $('#kind').disabled = guide < 0 || recording || starting || transforming || measuring;
  $('#record').disabled = !ready || guide < 0 || starting || transforming || measuring;
  $('#mic-test').disabled = recording || starting || measuring;
  $('#measure').disabled = recording || starting || measuring;
  $('#record').textContent = recording ? '■ Finish take' : '● Record';
  $('#record').setAttribute('aria-pressed', String(recording));
  for (const button of document.querySelectorAll('[data-mode]')) {
    button.disabled = !ready || recording || (button.dataset.mode !== 'original' && !result);
    button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  }
  for (const radio of document.querySelectorAll('[name="guide"]')) radio.disabled = recording || starting || transforming;
  for (const id of ['#export-raw', '#export-adjusted', '#export-mix']) $(id).disabled = !result || busy || recording || transforming;
}

/** Says on the button which line it is about. */
function showLine(position) {
  const chosen = redo ?? (take && lineAt(position));
  const what = kind() === 'voice' ? 'Re-sing line' : TYPES[kind()].pitched ? 'Re-record line' : 'Re-record section';
  const text = chosen ? `${what} ${clock(chosen.start)} – ${clock(chosen.end)}` : what;
  const button = $('#redo-line');
  if (button.textContent !== text) button.textContent = text;
  button.disabled = !chosen || !result || busy || engine.recording || starting || transforming || measuring;
  $('#undo-line').disabled = !previous || busy || engine.recording || starting || transforming;
  $('#delete-take').disabled = !take || engine.recording || starting || transforming;
}

function frame(now) {
  if (engine.playing && engine.position >= engine.duration) {
    if (engine.recording) finish();
    else engine.pause();
  }
  const position = engine.position;
  $('#time').textContent = `${clock(position)} / ${clock(engine.duration)}`;
  $('#play').textContent = engine.playing && !engine.recording ? 'Pause' : 'Play';
  for (const t of tracks) if (t.head) t.head.style.left = `${position / (engine.duration || 1) * 100}%`;
  trackLive(position);
  drawPitch(position);
  drawTest(now);
  showLine(position);
  // A line that is sung again ends by itself, a moment after its last sound has arrived.
  if (redo && engine.recording && !engine.countdown && position >= redo.end + redo.latency + 0.15) finish();
  requestAnimationFrame(frame);
}

function saveKnobs() {
  try {
    localStorage.setItem(SETTINGS, JSON.stringify(Object.fromEntries(Object.entries(knobs).map(([k, v]) => [k, v.value]))));
  } catch { /* not remembered */ }
}

async function main() {
  await engine.init();
  try {
    for (const [key, value] of Object.entries(JSON.parse(localStorage.getItem(SETTINGS)) ?? {})) {
      if (knobs[key] && Number.isFinite(value)) knobs[key].value = value;
    }
  } catch { /* the defaults */ }

  for (const [key, knob] of Object.entries(knobs)) {
    knob.addEventListener('input', () => {
      saveKnobs();
      if (['tune', 'loud', 'timing', 'latency'].includes(key)) {
        if (!engine.recording) reprocess();
      } else {
        engine.update(parts(mode, engine.recording));
        engine.setMonitorReverb(knobs.reverb.value / 100);
      }
    });
  }
  $('#play').addEventListener('click', togglePlay);
  $('#stop').addEventListener('click', stop);
  $('#record').addEventListener('click', () => record());
  $('#redo-line').addEventListener('click', () => record(lineAt(engine.position)));
  $('#undo-line').addEventListener('click', undoLine);
  $('#delete-take').addEventListener('click', deleteTake);
  $('#mic-test').addEventListener('click', testMic);
  $('#measure').addEventListener('click', measureDelay);
  $('#track').addEventListener('change', () => chooseGuide(Number($('#track').value)));
  $('#kind').addEventListener('change', () => {
    if (guide < 0) return;
    tracks[guide].kind = $('#kind').value;
    rememberType(song.id, tracks[guide]);
    const was = mode;
    chooseGuide(guide);
    if (take) mode = was;
    updateControls();
  });
  for (const slider of [$('#key'), $('#speed')]) {
    slider.addEventListener('input', showKeySpeed);
    slider.addEventListener('change', applyKeySpeed); // on release, because all tracks are made again
    slider.addEventListener('dblclick', () => { slider.value = slider.defaultValue; showKeySpeed(); applyKeySpeed(); });
  }
  for (const button of document.querySelectorAll('[data-mode]')) button.addEventListener('click', () => setMode(button.dataset.mode));
  for (const kind of ['raw', 'adjusted', 'mix']) $(`#export-${kind}`).addEventListener('click', () => exportWav(kind));
  $('#files').addEventListener('change', async e => {
    await importSong(e.target.files);
    e.target.value = '';
  });
  onDrop(async drop => {
    const { files, folder } = await drop;
    if (files.length) await importSong(files, folder || undefined);
  });
  $('#remove').addEventListener('click', async () => {
    if (!confirm(`Remove "${song.title}" from this device?`)) return;
    await localSongs.remove(song.id);
    await takes.remove(song.id);
    unload();
    song = null;
    $('#credit').hidden = true;
    await refreshLibrary();
  });
  addEventListener('keydown', e => {
    if (e.code !== 'Space' || e.target.closest('button, input, label, .dial') || !tracks.length) return;
    e.preventDefault();
    togglePlay();
  });
  addEventListener('beforeunload', e => { if (unsaved || engine.recording) e.preventDefault(); });
  addEventListener('resize', drawWaves);

  updateControls();
  requestAnimationFrame(frame);
  await refreshLibrary();
  const first = library.find(s => s.tracks.some(t => VOCAL.test(t.name)));
  if (first) await selectSong(first);
  else say('Add a song with a vocal track to start.');
}

main().catch(error => {
  console.error(error);
  say(`This browser could not start the app: ${error.message}`);
});
