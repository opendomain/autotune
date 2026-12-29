// What the parts of the page share: the song that is open, and small helpers.
import { TYPES, guessType } from './dsp.js';

export const $ = selector => document.querySelector(selector);
export const say = (text = '') => { $('#status').textContent = text; };
export const dbToGain = db => (db <= -60 ? 0 : 10 ** (db / 20));
export const clock = s => `${String(Math.floor(s / 60)).padStart(2, '0')}:${(s % 60).toFixed(1).padStart(4, '0')}`;
export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
export const OWN = -2; // the part is your own: no track is replaced

export const S = {
  engine: null,
  knobs: {},
  song: null,
  tracks: [],
  guide: -1,       // index of the replaced track, OWN, or -1 for none
  mode: 'original',
  project: null,
  takes: new Map(), // id -> take with samples
  selected: null,   // id of the take that the score and the dry export of one take are about
  history: null,
  result: null,     // { raw, out, voices: AudioBuffers, pitch, shifts, settings }
  guidePitch: null,
  guideLines: [],
  keyGuess: null,
  key: 0,
  speed: 1,
  live: null,
  redo: null,
  starting: false,
  transforming: false,
  measuring: false,
  busy: false,
  loadId: 0,
  loop: null,       // { from, to } in playback seconds
};

export const own = () => S.guide === OWN;
export const hasPart = () => S.guide >= 0 || own();
export const partName = () => (own() ? 'My own part' : S.tracks[S.guide]?.name ?? '');
export const kind = () => (own() ? S.project?.settings.ownKind ?? 'voice' : S.tracks[S.guide]?.kind ?? 'voice');
export const pitched = () => TYPES[kind()].pitched;
export const recording = () => Boolean(S.engine?.recording);
export const working = () => recording() || S.starting || S.transforming || S.measuring;

// A type that you chose yourself is kept in this browser, in place of the guess from the name.
const typeKey = (songId, name) => `autotune-type:${songId}:${name}`;
export function rememberedType(songId, name) {
  try {
    const type = localStorage.getItem(typeKey(songId, name));
    if (Object.hasOwn(TYPES, type)) return type;
  } catch { /* storage is blocked: guess */ }
  return guessType(name);
}
export function rememberType(songId, name, type) {
  try { localStorage.setItem(typeKey(songId, name), type); } catch { /* kept for this visit only */ }
}

// Arrangements are kept per part, key and speed, in seconds of the song at its own speed.
export const compKey = () => `${partName()}|${S.key}/${S.speed}`;
export const toPlayback = r => ({ ...r, from: r.from / S.speed, to: r.to / S.speed, move: r.move / S.speed });
export const toSource = r => ({ ...r, from: r.from * S.speed, to: r.to * S.speed, move: r.move * S.speed });
export const regions = () => (S.history?.state.comp[compKey()] ?? []).map(toPlayback).filter(r => S.takes.has(r.take));
/** The takes that were recorded for this part, key and speed. */
export const matching = () => [...S.takes.values()].filter(t => t.guide === partName() && t.key === S.key && t.speed === S.speed);

/** A question with named answers. Resolves to the chosen value, or null. */
export function choose(text, options) {
  return new Promise(resolve => {
    const dialog = el('dialog', {}, el('p', { textContent: text }));
    const answer = value => { dialog.close(); dialog.remove(); resolve(value); };
    dialog.append(el('div', { className: 'row' }, ...options.map(([label, value]) => el('button', { textContent: label, onclick: () => answer(value) }))));
    dialog.addEventListener('cancel', () => answer(null));
    document.body.append(dialog);
    dialog.showModal();
  });
}

export function workerClient(url, failed) {
  const worker = new Worker(url, { type: 'module' });
  const waiting = new Map();
  let messages = 0;
  worker.onmessage = ({ data }) => {
    const { resolve, reject } = waiting.get(data.id);
    waiting.delete(data.id);
    if (data.error) reject(new Error(data.error));
    else resolve(data.result);
  };
  worker.onerror = failed;
  return (message, transfer) => new Promise((resolve, reject) => {
    const id = ++messages;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ ...message, id }, transfer);
  });
}

export function download(blob, name) {
  const href = URL.createObjectURL(blob);
  el('a', { href, download: name.replace(/[\\/:*?"<>|]/g, '_') }).click();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
}

// What could not be saved stays on screen until it is saved; the status line is soon overwritten.
const unsaved = new Map();
export function warnUnsaved(what, message) {
  if (message) unsaved.set(what, message);
  else unsaved.delete(what);
  const line = $('#save-warning');
  line.textContent = [...unsaved.values()].join(' ');
  line.hidden = !unsaved.size;
}
