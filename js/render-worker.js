// Encoding and the project archive, away from the page.
import { createEncoder } from './vendor/wasm-media-encoders.js';
import { encodeFlac } from './flac.js';
import { packProject, unpackProject } from './archive.js';

async function lossy(type, channels, sampleRate, quality) {
  const mime = type === 'mp3' ? 'audio/mpeg' : 'audio/ogg';
  const wasm = await (await fetch(new URL(`./vendor/${type}.wasm`, import.meta.url))).arrayBuffer();
  const encoder = await createEncoder(mime, wasm);
  encoder.configure({ sampleRate, channels: channels.length, ...(type === 'mp3' ? { bitrate: quality } : { vbrQuality: quality }) });
  const parts = [];
  for (let at = 0; at < channels[0].length; at += 65536) {
    parts.push(encoder.encode(channels.map(c => c.subarray(at, at + 65536))).slice());
  }
  parts.push(encoder.finalize().slice());
  return new Blob(parts, { type: mime });
}

onmessage = async ({ data }) => {
  const { id, task } = data;
  try {
    let result;
    if (task === 'pack') result = await packProject(data);
    else if (task === 'unpack') result = await unpackProject(data.zip);
    else if (data.format === 'flac') result = new Blob([encodeFlac(data.channels, data.sampleRate)], { type: 'audio/flac' });
    else result = await lossy(data.format, data.channels, data.sampleRate, data.quality);
    postMessage({ id, result });
  } catch (error) {
    postMessage({ id, error: error.message });
  }
};
