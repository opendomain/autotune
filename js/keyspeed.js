// A track in another key, or faster or slower, made with Signalsmith Stretch as in Mixer.
import SignalsmithStretch from './vendor/signalsmith-stretch.js';

/** Returns the buffer played at speed (a factor) and moved by key (semitones). The two do not affect each other. */
export async function transform(buffer, speed, key) {
  if (speed === 1 && key === 0) return buffer;
  const { sampleRate } = buffer;
  const length = Math.ceil(buffer.length / speed);
  // Room for the delay of the shifter, which is at most a fraction of a second.
  const ctx = new OfflineAudioContext(2, length + sampleRate, sampleRate);
  const shifter = await SignalsmithStretch(ctx);
  shifter.connect(ctx.destination);
  const lead = Math.round(await shifter.latency() * sampleRate);
  await shifter.schedule({
    active: true,
    semitones: key - 12 * Math.log2(speed), // playing faster also raises the pitch, which this takes back
    tonalityHz: speed === 1 ? 8000 : 0,
  });
  const source = new AudioBufferSourceNode(ctx, { buffer, playbackRate: speed });
  source.connect(shifter);
  source.start();
  const rendered = await ctx.startRendering();
  const out = new AudioBuffer({ length, numberOfChannels: 2, sampleRate });
  for (let c = 0; c < 2; c++) out.copyToChannel(rendered.getChannelData(c).subarray(lead, lead + length), c);
  return out;
}
