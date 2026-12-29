import { TYPES, analyze, lines, place, process, sections } from './dsp.js';

let guide = null; // analysis of the track that is replaced, which is slow enough to keep
let kind = 'voice';

onmessage = ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'guide') {
      kind = data.kind;
      guide = analyze(data.samples, data.sampleRate, kind);
      postMessage({ id, result: { f0: guide.f0, lines: TYPES[kind].pitched ? lines(guide.rms) : sections(guide.rms.length) } });
      return;
    }
    const { take, sampleRate, start, length, amounts } = data;
    const voice = place(take, sampleRate, start, length);
    const result = process(voice, sampleRate, guide, amounts, kind);
    postMessage({ id, result: { ...result, voice } }, [result.out.buffer, voice.buffer]);
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
