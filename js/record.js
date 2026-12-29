// The microphone: recording takes, recording a line again, the test and the measurement of the delay.
import { S, $, say, own, hasPart, kind, regions, recording, choose } from './state.js';
import { analyze, TYPES } from './dsp.js';
import { overlay } from './comp.js';
import { parts, cancelRender, reprocess, latency } from './render.js';
import { chunkStore } from './project.js';
import { update, addTake, newTake, saveKnobs, editRegions, save } from './app.js';

const SETTINGS = 'autotune-knobs';
const CALIBRATION = 'autotune-calibration';
let lastLive = null;
let writes = Promise.resolve();

/** The line at the playhead, or else the next one; at most 8 seconds. */
export const lineAt = position => S.guideLines
  .map(line => ({ start: line.start, end: Math.min(line.end, line.start + 8) }))
  .find(line => line.end > position + 0.2) ?? null;

function micOpened() {
  const info = S.engine.micInfo(() => {
    say('The microphone was disconnected. What was recorded is kept. Connect it and press Record again.');
    endTest(false);
    if (recording()) finish(true);
    $('#mic-state').textContent = 'Microphone lost';
  });
  if (!info) return;
  $('#mic-state').textContent = 'Microphone on';
  $('#mic-state').className = 'mic-on';
  const shown = key => (info[key] === undefined ? 'not reported' : info[key] ? 'on' : 'off');
  $('#diagnostics').textContent = `${info.label || 'Microphone'}: ${S.engine.ctx.sampleRate} Hz. Echo cancellation ${shown('echoCancellation')}, `
    + `noise suppression ${shown('noiseSuppression')}, automatic gain ${shown('autoGainControl')}. `
    + `Reported delay ${Math.round(S.engine.reportedLatency * 1000)} ms.`;
  try {
    const measured = JSON.parse(localStorage.getItem(CALIBRATION));
    $('#calibration-note').textContent = measured && (measured.label !== info.label || measured.sampleRate !== S.engine.ctx.sampleRate)
      ? 'The device changed since the delay was measured. Measure it again.' : '';
  } catch { /* never measured */ }
}

/** Records from the playhead, or with a line, only that line again. */
export async function record(line = null) {
  if (recording()) return finish();
  if (S.starting || S.measuring || S.transforming) return;
  if (!hasPart()) return say('First choose a part in the Track menu.');
  const id = S.loadId;
  S.starting = true;
  endTest(false); // recording uses the same microphone
  update();
  try {
    S.engine.pause();
    await S.engine.ctx.resume();
    await S.engine.openMic();
    if (id !== S.loadId) return;
    micOpened();
    if (!localStorage.getItem(SETTINGS) && S.engine.reportedLatency > 0.02) {
      S.knobs.latency.value = S.engine.reportedLatency * 1000;
      saveKnobs();
    }
    if (line) S.engine.seek(line.start);
    else if (S.engine.position >= S.engine.duration - 0.5) S.engine.seek(0);
    S.redo = line && { ...line, latency: latency() };
    cancelRender();
    S.live = new Float32Array(Math.ceil(S.engine.duration * 100));
    lastLive = null;

    // Pieces are stored while you record, so that a closed tab does not lose them.
    let held = [];
    let size = 0;
    let n = 0;
    const meta = { song: S.song.id, key: S.key, speed: S.speed, kind: kind() };
    const songId = S.song.id;
    const keep = info => {
      const samples = new Float32Array(size);
      let at = 0;
      for (const chunk of held) { samples.set(chunk, at); at += chunk.length; }
      held = [];
      size = 0;
      const record = { id: `${songId}:${n}`, n: n++, ...meta, ...info, samples };
      writes = writes.then(() => chunkStore.put(record)).catch(console.error);
    };
    let first = null;
    const guide = $('#track').selectedOptions[0]?.textContent;
    S.engine.record(parts(S.mode, true), $('#monitor').checked, $('#count-in').checked ? 3 : 0, S.knobs.reverb.value / 100, (samples, info) => {
      first ??= info.first;
      held.push(samples);
      size += samples.length;
      if (size >= info.sampleRate * 3) {
        keep({ sampleRate: info.sampleRate, start: info.base + first / info.sampleRate, guide: own() ? 'My own part' : guide });
        first = null;
      }
    });
    say(line ? 'Record the line. It stops by itself.' : 'Recording. Press Stop when you are done.');
  } catch (error) {
    console.error(error);
    say(`Could not record: ${{
      NotAllowedError: 'allow the microphone for this page.',
      NotFoundError: 'no microphone was found.',
      NotReadableError: 'the microphone is busy. Close the other program that uses it.',
    }[error.name] ?? error.message}`);
  } finally {
    S.starting = false;
    update();
  }
}

const clearChunks = async songId => {
  await writes;
  for (const c of await chunkStore.all()) if (c.song === songId) await chunkStore.remove(c.id);
};

export async function finish(lost = false) {
  const id = S.loadId;
  const recorded = await S.engine.finish();
  if (!recorded || id !== S.loadId) return;
  const redo = S.redo;
  let stored = true;
  S.redo = null;
  const gaps = recorded.gaps > 0.001 ? ` ${Math.round(recorded.gaps * 1000)} ms of audio was lost.` : '';
  const seconds = recorded.samples.length / recorded.sampleRate;
  const until = recorded.start + seconds;
  S.engine.seek(redo ? redo.start : recorded.origin);
  if (redo && (lost === true || until < redo.end + redo.latency - 0.05)) {
    S.live = null;
    reprocess('Stopped before the end of the line, so the old one is kept.');
  } else if (until - recorded.origin < 0.5) {
    S.live = null;
    reprocess();
    say('That take was too short, and was not kept.');
  } else {
    const take = newTake({ samples: recorded.samples, sampleRate: recorded.sampleRate, start: recorded.start });
    if (redo) {
      // Only the line goes into the arrangement; the rest of what was there stays.
      stored = await addTake(take, { use: false });
      S.mode = 'tuned';
      editRegions(overlay(regions(), { take: take.id, from: redo.start, to: redo.end }), `The line was replaced.${gaps}`);
    } else stored = await addTake(take, { note: gaps.trim() });
    save();
  }
  // A take that could not be saved keeps its pieces, so that it can still be recovered.
  if (stored) await clearChunks(S.song.id);
  update();
}

/** Offers what was recorded before the page was closed. */
export async function recoverRecording() {
  const pieces = (await chunkStore.all()).filter(c => c.song === S.song.id).sort((a, b) => a.n - b.n);
  if (!pieces.length) return;
  const answer = await choose('A recording was interrupted. Keep what was recorded?', [['Keep it as a take', true], ['Discard it', false]]);
  if (answer === true) {
    const { sampleRate, start, key, speed, guide, kind: type } = pieces[0];
    const samples = new Float32Array(pieces.reduce((n, p) => n + p.samples.length, 0));
    let at = 0;
    for (const p of pieces) { samples.set(p.samples, at); at += p.samples.length; }
    await addTake(newTake({ samples, sampleRate, start, key, speed, guide, kind: type, name: 'Recovered take' }), { use: key === S.key && speed === S.speed });
  }
  if (answer !== null) await clearChunks(S.song.id);
}

/** Adds the pitch that is sounding now to the live line, and says flat or sharp. */
let recent = [];
export let tuningText = '';
export const inOctaveOf = (hz, reference) => (reference ? hz * 2 ** Math.round(Math.log2(reference / hz)) : hz);
export function trackLive(position) {
  const analyser = S.engine.liveAnalyser;
  if (!analyser || !S.live || !TYPES[kind()].pitched) { tuningText = ''; recent = []; return; }
  const window = Math.max(0.06, 3 / TYPES[kind()].min);
  const samples = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(samples);
  const rate = S.engine.ctx.sampleRate;
  const found = [...analyze(samples.subarray(samples.length - Math.round(window * rate)), rate, kind()).f0].filter(Boolean).sort((a, b) => a - b);
  const hz = found[found.length >> 1] ?? 0;
  const frame = Math.round((position - latency() - window / 2) * 100);
  if (frame < 0 || frame >= S.live.length) return;
  S.live.fill(hz, lastLive === null || frame - lastLive > 20 ? frame : Math.min(frame, lastLive + 1), frame + 1);
  lastLive = frame;
  const target = S.guidePitch?.[frame];
  if (!hz || !target) { tuningText = ''; recent = []; return; }
  recent = [...recent.slice(-19), 1200 * Math.log2(inOctaveOf(hz, target) / target)];
  const cents = Math.round([...recent].sort((a, b) => a - b)[recent.length >> 1] / 10) * 10;
  tuningText = Math.abs(cents) <= 30 ? 'on the note' : `${cents > 0 ? 'sharp: sing lower' : 'flat: sing higher'} (${Math.abs(cents)} cents)`;
}

// ---- Microphone test ----
let test = null;
let testStarting = false;
const NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const noteName = hz => {
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return `${NOTES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
};

async function testMic() {
  if (test) return endTest(true);
  if (testStarting || recording() || S.measuring) return;
  testStarting = true;
  $('#mic-status').textContent = 'Allow the microphone if the browser asks.';
  try {
    const { analyser, name } = await S.engine.startTest();
    test = { analyser, samples: new Float32Array(analyser.fftSize), shown: 0, clipped: 0 };
    micOpened();
    $('#mic-status').textContent = `${name || 'Microphone'} is on. Sing or speak. Nothing is stored.`;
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

export function endTest(release) {
  if (!test) return;
  S.engine.stopTest(test.analyser, release);
  test = null;
  $('#mic-status').textContent = '';
  if (release) { $('#mic-state').textContent = 'Microphone off'; $('#mic-state').className = 'mic-off'; }
  showTest();
}

function showTest() {
  $('#mic-test').setAttribute('aria-pressed', String(Boolean(test)));
  $('#mic-test').textContent = test ? 'Stop test' : 'Test microphone';
  $('#mic-live').hidden = !test;
}

export function drawTest(now) {
  if (!test || now - test.shown < 100) return;
  test.shown = now;
  test.analyser.getFloatTimeDomainData(test.samples);
  let peak = 0;
  for (const v of test.samples) peak = Math.max(peak, Math.abs(v));
  if (peak >= 0.99) test.clipped = now;
  $('#clipping').hidden = !test.clipped || now - test.clipped > 2000;
  $('#mic-level').value = 20 * Math.log10(peak || 1e-6);
  const found = [...analyze(test.samples, S.engine.ctx.sampleRate).f0].filter(Boolean).sort((a, b) => a - b);
  const hz = found[found.length >> 1];
  $('#mic-note').textContent = hz ? `${noteName(hz)} ${Math.round(hz)} Hz` : '';
}

// ---- Mic delay ----
async function measureDelay() {
  if (S.measuring || recording() || S.starting) return;
  if (!await choose('The app will play five chirps and listen for them. Take headphones off your ears and hold one to the microphone, or use speakers. Keep quiet for 6 seconds.',
    [['Start', true], ['Cancel', null]])) return;
  S.engine.pause();
  endTest(false);
  S.measuring = true;
  update();
  const report = text => { $('#calibration-note').textContent = text; };
  report('Listening for the chirps…');
  try {
    const delay = await S.engine.measureLatency();
    micOpened();
    if (delay === null || delay > 0.8) {
      report('The chirps were not heard clearly, so Mic delay is unchanged. Turn the volume up, move the headphone closer, and try again.');
    } else {
      S.knobs.latency.value = delay * 1000;
      S.knobs.latency.querySelector('input').value = Math.round(delay * 1000);
      saveKnobs();
      try {
        localStorage.setItem(CALIBRATION, JSON.stringify({ label: S.engine.micInfo(() => {}).label, sampleRate: S.engine.ctx.sampleRate }));
      } catch { /* not kept */ }
      report(`Mic delay is now ${Math.round(delay * 1000)} ms. You can put your headphones on again.`);
      reprocess();
    }
  } catch (error) {
    console.error(error);
    report(error.name === 'NotAllowedError' ? 'Allow the microphone for this page, then try again.' : `Could not measure the delay: ${error.message}`);
  }
  S.measuring = false;
  update();
}

export function initRecording() {
  $('#record').addEventListener('click', () => record());
  $('#karaoke-record').addEventListener('click', () => record());
  $('#redo-line').addEventListener('click', () => record(lineAt(S.engine.position)));
  $('#mic-test').addEventListener('click', testMic);
  $('#measure').addEventListener('click', measureDelay);
  $('#mute-monitor').addEventListener('click', () => { S.engine.muteMonitor(); $('#monitor').checked = false; update(); });
}
