import { TYPES, analyze, lines, place, process, sections } from './dsp.js';
import { assemble } from './comp.js';
import { estimateKey } from './targets.js';
import { applyRack, harmonize } from './rack.js';
import { score, advice } from './score.js';

let guide = null; // analysis of the track that is replaced, which is slow enough to keep
let kind = 'voice';
const takes = new Map(); // id -> { samples, sampleRate, start }: sent once, used by every render

const placed = (id, latency, length) => {
  const { samples, sampleRate, start } = takes.get(id);
  return place(samples, sampleRate, start - latency, length);
};

function render({ regions, latency, length, sampleRate, amounts, tuning, rack, match, harmonies }) {
  const sources = {};
  for (const id of new Set(regions.map(r => r.take))) sources[id] = placed(id, latency, length);
  const raw = assemble(regions, sources, sampleRate, length);
  const { out, shifts, pitch } = process(raw, sampleRate, guide, amounts, kind, tuning);
  const voices = harmonies.map(h => applyRack(harmonize(out, sampleRate, pitch.tuned, h.steps, h.allowed, kind), sampleRate, rack, match));
  return { raw, out: applyRack(out, sampleRate, rack, match), voices, shifts, pitch };
}

onmessage = ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'take') {
      takes.set(data.take, { samples: data.samples, sampleRate: data.sampleRate, start: data.start });
      postMessage({ id });
    } else if (type === 'guide') {
      kind = data.kind;
      guide = data.samples ? analyze(data.samples, data.sampleRate, kind) : null;
      const found = guide && (TYPES[kind].pitched ? lines(guide.rms) : sections(guide.rms.length));
      postMessage({ id, result: {
        f0: guide?.f0 ?? null,
        lines: found ?? sections(Math.ceil(data.seconds * 100)),
        key: guide && TYPES[kind].pitched ? estimateKey(guide.f0) : null,
      } });
    } else if (type === 'key') { // for a part of your own: the key of what was sung
      const pitch = analyze(placed(data.take, 0, data.length), data.sampleRate, kind);
      postMessage({ id, result: estimateKey(pitch.f0) });
    } else if (type === 'score') {
      if (!guide) throw new Error('There is no reference to compare with.');
      const mine = analyze(placed(data.take, data.latency, data.length), data.sampleRate, kind);
      const { samples, sampleRate, start } = takes.get(data.take);
      const from = start - data.latency;
      const result = score(mine, guide, TYPES[kind].pitched, from, from + samples.length / sampleRate);
      postMessage({ id, result: { ...result, advice: advice(result) } });
    } else {
      const result = render(data);
      postMessage({ id, result }, [result.raw.buffer, result.out.buffer, ...result.voices.map(v => v.buffer)]);
    }
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
