import { analyze, lines, place, process } from './dsp.js';

let guide = null; // analysis of the vocal track, which is slow enough to keep

onmessage = ({ data }) => {
  const { id, type } = data;
  try {
    if (type === 'guide') {
      guide = analyze(data.samples, data.sampleRate);
      postMessage({ id, result: { f0: guide.f0, lines: lines(guide.rms) } });
      return;
    }
    const { take, sampleRate, start, length, amounts } = data;
    const voice = place(take, sampleRate, start, length);
    const result = process(voice, sampleRate, guide, amounts);
    postMessage({ id, result: { ...result, voice } }, [result.out.buffer, voice.buffer]);
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
