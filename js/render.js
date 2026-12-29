// Turns the arrangement of takes into sound with all corrections, and says what is heard.
import { S, $, say, dbToGain, kind, own, pitched, regions, recording, workerClient, partName } from './state.js';
import { TYPES } from './dsp.js';
import { notesOf, SCALES } from './targets.js';
import { monoBuffer } from './engine.js';

export const ask = workerClient(new URL('./dsp-worker.js', import.meta.url),
  () => say('The audio processing could not start. Use a current version of Chrome, Edge, Firefox or Safari.'));

const sent = new Set();
export function forgetSent() { sent.clear(); }
export async function sendTake(take) {
  if (sent.has(take.id)) return;
  sent.add(take.id);
  await ask({ type: 'take', take: take.id, samples: take.samples, sampleRate: take.sampleRate, start: take.start });
}

export const projectLength = sampleRate => Math.ceil(S.engine.duration * sampleRate);
export const latency = () => S.knobs.latency.value / 1000;

/** The settings of this song, with what has not been chosen filled in. */
export function settings() {
  const s = S.project?.settings ?? {};
  return {
    preset: 'Studio', retune: 80, vibrato: 80, glide: 60, maxShift: 1, mode: null, tonic: 0, scale: 'major', allowed: null,
    rack: {}, match: false, voices: [{ steps: 2, gain: 0, pan: -0.4, mute: false }, { steps: -3, gain: 0, pan: 0.4, mute: true }],
    soloVoice: null, ...s,
  };
}

/** The notes that are allowed in scale modes. */
export function allowedNotes() {
  const s = settings();
  if (mode() === 'auto') return S.keyGuess && !S.keyGuess.ambiguous ? notesOf(S.keyGuess.tonic, S.keyGuess.scale) : null;
  return s.allowed ?? notesOf(s.tonic, s.scale);
}
/** reference, scale or auto. Without a reference it cannot be followed. */
export const mode = () => (own() && (settings().mode ?? 'reference') === 'reference' ? 'auto' : settings().mode ?? 'reference');

export function tuning() {
  const s = settings();
  const edits = (S.history?.state.notes[partName()] ?? []).map(n => ({ start: n.start / S.speed, end: n.end / S.speed, midi: n.midi }));
  const allowed = allowedNotes();
  return {
    retune: s.retune, vibrato: s.vibrato, glide: s.glide, edits,
    mode: mode() === 'reference' ? 'reference' : 'scale',
    allowed: allowed ?? SCALES.chromatic,
    skip: mode() === 'auto' && !allowed,
  };
}

let timer;
let job = 0;
let watchers = [];
export const onResult = callback => watchers.push(callback);
const changed = () => watchers.forEach(callback => callback());

export function cancelRender() { job++; clearTimeout(timer); S.busy = false; }

/** Renders again, shortly after the last change. */
export function reprocess(note = '') {
  if (S.guide === -1 || !S.project) return;
  const list = regions();
  if (!list.length) {
    cancelRender();
    S.result = null;
    if (S.mode !== 'original') S.mode = 'original';
    if (note) say(note);
    return changed();
  }
  S.busy = true;
  changed();
  clearTimeout(timer);
  const number = ++job;
  timer = setTimeout(async () => {
    const id = S.loadId;
    say('Rendering your part…');
    try {
      for (const take of new Set(list.map(r => S.takes.get(r.take)))) await sendTake(take);
      const sampleRate = S.engine.ctx.sampleRate;
      const s = settings();
      const t = tuning();
      const skipped = [];
      if (t.skip && pitched()) skipped.push('TUNE: the key is not clear. Choose a scale under Tuning.');
      if (own()) skipped.push('TIMING and LOUD: your own part has nothing to compare with.');
      const harmony = S.knobs.chorus.value > 0 && pitched() ? s.voices.map((v, i) => ({ ...v, i })).filter(v => !v.mute) : [];
      const allowed = allowedNotes();
      if (harmony.length && !allowed && !S.keyGuess) skipped.push('HARMONY: choose a scale under Tuning.');
      const harmonies = harmony.filter(() => allowed || S.keyGuess)
        .map(v => ({ steps: v.steps, allowed: allowed ?? notesOf(S.keyGuess.tonic, S.keyGuess.scale) }));
      const result = await ask({
        type: 'render', regions: list, latency: latency(), length: projectLength(sampleRate), sampleRate,
        amounts: { tune: t.skip ? 0 : S.knobs.tune.value / 100, loud: S.knobs.loud.value / 100, timing: S.knobs.timing.value / 100, maxShift: s.maxShift },
        tuning: t, rack: s.rack, match: s.match, harmonies,
      });
      if (number !== job || id !== S.loadId) return;
      S.result = {
        raw: monoBuffer(result.raw, sampleRate),
        out: monoBuffer(result.out, sampleRate),
        voices: result.voices.map((v, k) => ({ ...harmony[k], buffer: monoBuffer(v, sampleRate) })),
        pitch: result.pitch,
        shifts: result.shifts,
        skipped,
      };
      S.busy = false;
      S.live = null; // the result has the whole line
      const moved = result.shifts.filter(x => x.shift).length;
      const unit = TYPES[kind()].hits ? 'hits' : kind() === 'voice' ? 'phrases sung' : 'phrases';
      const summary = result.shifts.length ? `Ready. ${result.shifts.length} ${unit}, timing differs in ${moved}.`
        : result.raw.some(v => v) ? 'Ready.' : 'Your take is silent. Check which microphone the browser uses.';
      say(note ? `${summary} ${note}` : summary);
      $('#skipped').textContent = skipped.join(' ');
    } catch (error) {
      console.error(error);
      if (number === job) say(`Could not process the take: ${error.message}`);
    }
    changed();
  }, 200);
}

/** What sounds, for the chosen comparison. */
export function parts(what = S.mode, live = false, compare = true) {
  const anySolo = S.tracks.some(t => t.solo);
  const soloPart = compare && $('#solo-part').checked;
  const level = t => (t.mute || (anySolo && !t.solo) ? 0 : dbToGain(t.fader));
  const blend = S.knobs.harmony.value / 100;
  const list = S.tracks.map((t, i) => {
    let gain = level(t);
    if (i === S.guide) gain *= live ? S.knobs.guide.value / 100 : { original: 1, raw: 0, tuned: blend }[what];
    else if (soloPart && !live) gain = 0;
    return { key: `track${i}`, buffer: t.buffer, gain, pan: t.pan };
  });
  const { result } = S;
  if (!live && result) {
    const voice = dbToGain(S.knobs.voice.value);
    const reverb = S.knobs.reverb.value / 100;
    if (what === 'raw') list.push({ key: 'raw', buffer: result.raw, gain: voice });
    if (what === 'tuned') {
      const solo = compare ? settings().soloVoice : null;
      list.push({ key: 'tuned', buffer: result.out, gain: solo === null ? voice * (1 - blend) : 0, reverb });
      for (const h of result.voices) {
        const on = solo === null ? S.knobs.chorus.value / 100 : Number(solo === h.i);
        list.push({ key: `harmony${h.i}`, buffer: h.buffer, gain: voice * on * dbToGain(h.gain) * (solo === null ? 1 - blend : 1), pan: h.pan, reverb });
      }
    }
  }
  return list;
}

export const start = () => S.engine.play(parts());
export const restart = () => { if (S.engine.playing && !recording()) start(); };
export const relevel = () => S.engine.update(parts(S.mode, recording()));
