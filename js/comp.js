// The arrangement of takes: a list of regions that say which take sounds when. Takes are never changed.
// A region is { take, from, to, move, gain }: from..to are seconds of the song where the take's audio is read,
// move is how much later it is put, and gain is in dB. Every function returns a new list.

const MIN = 0.05;
const end = r => r.to + r.move;
const begin = r => r.from + r.move;

/** Puts a region on top: what was there before is cut away. */
export function overlay(regions, added) {
  const region = { move: 0, gain: 0, ...added };
  const out = [];
  for (const r of regions) {
    if (begin(r) < begin(region) - MIN) out.push({ ...r, to: Math.min(r.to, begin(region) - r.move) });
    if (end(r) > end(region) + MIN) out.push({ ...r, from: Math.max(r.from, end(region) - r.move) });
  }
  out.push(region);
  return out.filter(r => r.to - r.from >= MIN).sort((a, b) => begin(a) - begin(b));
}

export function split(regions, time) {
  return regions.flatMap(r => (time > begin(r) + MIN && time < end(r) - MIN
    ? [{ ...r, to: time - r.move }, { ...r, from: time - r.move }] : [r]));
}

export const indexAt = (regions, time) => regions.findIndex(r => time >= begin(r) && time < end(r));

/** Changes one region. A moved or resized region takes the place of what it covers. */
export function change(regions, index, patch) {
  const region = { ...regions[index], ...patch };
  if (region.to - region.from < MIN) return regions;
  return overlay(regions.filter((_, i) => i !== index), region);
}

export const remove = (regions, index) => regions.filter((_, i) => i !== index);

/**
 * Builds the audio. sources: id -> samples that start at song time 0. Joins are crossfaded over 15 ms.
 */
export function assemble(regions, sources, sampleRate, length) {
  const out = new Float32Array(length);
  const fade = Math.max(1, Math.round(0.015 * sampleRate));
  for (const region of regions) {
    const source = sources[region.take];
    if (!source) continue;
    const from = Math.round(region.from * sampleRate);
    const to = Math.round(region.to * sampleRate);
    const move = Math.round(region.move * sampleRate);
    const gain = 10 ** (region.gain / 20);
    const half = fade >> 1;
    for (let n = from - half; n < to + half; n++) {
      const at = n + move;
      if (at < 0 || at >= length || n < 0 || n >= source.length) continue;
      const weight = Math.max(0, Math.min(1, (n - from + half) / fade, (to + half - n) / fade));
      out[at] += source[n] * gain * weight;
    }
  }
  return out;
}

/** Undo and redo for plain data. */
export class History {
  #past = [];
  #future = [];
  constructor(state) { this.state = state; }
  push(state) {
    this.#past.push(this.state);
    if (this.#past.length > 100) this.#past.shift();
    this.#future = [];
    this.state = state;
  }
  undo() { if (this.#past.length) { this.#future.push(this.state); this.state = this.#past.pop(); } return this.state; }
  redo() { if (this.#future.length) { this.#past.push(this.state); this.state = this.#future.pop(); } return this.state; }
  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }
}
