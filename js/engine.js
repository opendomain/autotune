// Web Audio: playback, the microphone and rendering. A "part" is { key, buffer, gain, pan }.

import { chirp, findDelay } from './dsp.js';

const RAMP = 0.015;
const PICKUP = 0.5; // seconds kept from before the end of a count-in, for a singer who starts early

const REVERB_SECONDS = 2;

/** A synthetic room: noise that fades by 60 dB and gets duller. The same every time, so exports match playback. */
function roomImpulse(ctx) {
  const { sampleRate } = ctx;
  const room = new AudioBuffer({ length: REVERB_SECONDS * sampleRate, numberOfChannels: 2, sampleRate });
  let seed = 1;
  const noise = () => { seed = seed * 16807 % 2147483647; return seed / 1073741823 - 1; };
  for (let c = 0; c < 2; c++) {
    const samples = room.getChannelData(c);
    let smooth = 0;
    for (let i = Math.round(0.012 * sampleRate); i < samples.length; i++) { // 12 ms before the first echo
      const t = i / samples.length;
      smooth += (0.08 + 0.6 * (1 - t) ** 3) * (noise() - smooth);
      samples[i] = smooth * 10 ** (-3 * t);
    }
  }
  return room;
}

/** Returns the input of a room reverb that sounds into output. */
function reverbInto(ctx, output) {
  const input = new BiquadFilterNode(ctx, { type: 'highpass', frequency: 180 }); // keeps it clear
  const room = new ConvolverNode(ctx, { buffer: roomImpulse(ctx) });
  input.connect(room).connect(output);
  return { input, room };
}

/** How much goes to the reverb, for an amount of 0 to 1. Finer control of small amounts. */
const sendGain = amount => 2.5 * amount ** 2;

/**
 * Connects the parts to the output. The same for playback and for export, so both sound alike.
 * A part with a reverb (0 to 1) also sounds in the room.
 */
function graph(ctx, parts, limit = true) {
  let output = ctx.destination;
  if (limit) {
    output = new DynamicsCompressorNode(ctx, { threshold: -1, knee: 0, ratio: 20, attack: 0.003, release: 0.1 });
    output.connect(ctx.destination);
  }
  let room;
  return new Map(parts.map(({ key, buffer, gain, pan, reverb }) => {
    const source = new AudioBufferSourceNode(ctx, { buffer });
    const level = new GainNode(ctx, { gain });
    // A part without pan goes straight to both sides: a panner would lower a mono voice by 3 dB.
    const panner = pan === undefined ? null : new StereoPannerNode(ctx, { pan });
    source.connect(level);
    if (panner) level.connect(panner).connect(output);
    else level.connect(output);
    let send = null;
    if (reverb !== undefined) {
      room ??= reverbInto(ctx, output);
      send = new GainNode(ctx, { gain: sendGain(reverb) });
      level.connect(send).connect(room.input);
    }
    return [key, { source, level, panner, send }];
  }));
}

export function monoBuffer(samples, sampleRate) {
  const buffer = new AudioBuffer({ length: samples.length, sampleRate });
  buffer.copyToChannel(samples, 0);
  return buffer;
}

export class Engine {
  playing = false;
  duration = 0;
  #nodes = new Map();
  #startedAt = 0;
  #offset = 0;
  #mic = null; // { stream, source }
  #take = null;

  constructor() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
  }

  async init() {
    await this.ctx.audioWorklet.addModule(new URL('./recorder-worklet.js', import.meta.url));
  }

  get position() {
    if (!this.playing) return this.#offset;
    return Math.min(this.duration, this.#offset + Math.max(0, this.ctx.currentTime - this.#startedAt));
  }

  /** What the microphone hears during a take, or null. */
  get liveAnalyser() {
    return this.#take?.analyser ?? null;
  }

  get recording() {
    return Boolean(this.#take);
  }

  play(parts, delay = 0.1) {
    this.#silence();
    this.ctx.resume();
    this.#nodes = graph(this.ctx, parts);
    this.#startedAt = this.ctx.currentTime + delay;
    for (const { source } of this.#nodes.values()) {
      if (this.#offset < source.buffer.duration) source.start(this.#startedAt, this.#offset);
    }
    this.playing = true;
  }

  /** New levels for what is playing. */
  update(parts) {
    for (const { key, gain, pan, reverb } of parts) {
      const node = this.#nodes.get(key);
      node?.level.gain.setTargetAtTime(gain, this.ctx.currentTime, RAMP);
      node?.panner?.pan.setTargetAtTime(pan, this.ctx.currentTime, RAMP);
      node?.send?.gain.setTargetAtTime(sendGain(reverb), this.ctx.currentTime, RAMP);
    }
  }

  #silence() {
    for (const { source, level } of this.#nodes.values()) {
      try { source.stop(); } catch { /* it never started */ }
      level.disconnect();
    }
    this.#nodes.clear();
  }

  pause() {
    this.#offset = this.position;
    this.playing = false;
    this.#silence();
  }

  seek(seconds) {
    this.#offset = Math.min(this.duration, Math.max(0, seconds));
  }

  /** Asks for the microphone, once. All processing of the browser is off, because it would spoil singing. */
  async openMic() {
    if (this.#mic?.stream.active) return;
    if (!navigator.mediaDevices) throw new Error('The microphone needs https or localhost.');
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
    this.#mic = { stream, source: new MediaStreamAudioSourceNode(this.ctx, { mediaStream: stream }) };
  }

  /** Listens to the microphone without playing it. Returns its name and an analyser of what it hears. */
  async startTest() {
    this.ctx.resume();
    await this.openMic();
    const analyser = new AnalyserNode(this.ctx, { fftSize: 4096 });
    this.#mic.source.connect(analyser);
    return { analyser, name: this.#mic.stream.getAudioTracks()[0].label };
  }

  /** Ends the test. With release, the microphone is given back, so the browser stops showing it as in use. */
  stopTest(analyser, release) {
    this.#mic.source.disconnect(analyser);
    if (!release) return;
    this.#mic.stream.getTracks().forEach(t => t.stop());
    this.#mic.source.disconnect();
    this.#mic = null;
  }

  /** The delay that the browser reports, in seconds. Often less than the real one. */
  get reportedLatency() {
    const input = this.#mic?.stream.getAudioTracks()[0].getSettings().latency ?? 0;
    return (this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0) + input;
  }

  /** Silences what you hear of yourself, at once. */
  muteMonitor() {
    this.#take?.dry?.gain.setValueAtTime(0, this.ctx.currentTime);
    this.#take?.send?.gain.setValueAtTime(0, this.ctx.currentTime);
  }

  /** What the microphone is really doing, and a call when it goes away. */
  micInfo(onLost) {
    const track = this.#mic?.stream.getAudioTracks()[0];
    if (!track) return null;
    track.onended = onLost;
    return { label: track.label, ...track.getSettings() };
  }

  setMonitorReverb(amount) {
    this.#take?.send?.gain.setTargetAtTime(sendGain(amount), this.ctx.currentTime, RAMP);
  }

  /** A recorder, with what it needs to collect the samples. The microphone still has to be connected to it. */
  #capture() {
    const node = new AudioWorkletNode(this.ctx, 'recorder', {
      numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit',
    });
    const take = { node, chunks: [], first: null, gaps: 0 };
    take.done = new Promise(resolve => {
      node.port.onmessage = ({ data }) => {
        if (data.done) { take.gaps = data.gaps; return resolve(); }
        take.first ??= data.first;
        take.chunks.push(data.samples);
        take.onChunk?.(data.samples, data.first);
      };
    });
    return take;
  }

  async #collect(take) {
    take.node.port.postMessage('stop');
    await take.done;
    const samples = new Float32Array(take.chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const chunk of take.chunks) { samples.set(chunk, at); at += chunk.length; }
    return samples;
  }

  /**
   * Plays chirps and listens for them. Returns the delay of speakers and microphone together in seconds, on the same
   * clock as a take, or null if they were not heard.
   */
  async measureLatency() {
    await this.ctx.resume();
    await this.openMic();
    const capture = this.#capture();
    this.#mic.source.connect(capture.node);
    const { sampleRate } = this.ctx;
    const buffer = monoBuffer(chirp(sampleRate), sampleRate);
    const times = Array.from({ length: 5 }, (_, i) => this.ctx.currentTime + 0.4 + i);
    for (const time of times) {
      const source = new AudioBufferSourceNode(this.ctx, { buffer });
      source.connect(this.ctx.destination);
      source.start(time);
    }
    await new Promise(resolve => setTimeout(resolve, (times.at(-1) + 1.1 - this.ctx.currentTime) * 1000));
    const samples = await this.#collect(capture);
    this.#mic.source.disconnect(capture.node);
    const start = (capture.first ?? 0) / sampleRate;
    return findDelay(samples, sampleRate, times.map(t => t - start));
  }

  /** Seconds until the singer is to start, or 0. */
  get countdown() {
    return this.#take ? Math.max(0, this.#take.goAt - this.ctx.currentTime) : 0;
  }

  #beep(at) {
    const tone = new OscillatorNode(this.ctx, { frequency: 1000 });
    const level = new GainNode(this.ctx, { gain: 0.2 });
    tone.connect(level).connect(this.ctx.destination);
    tone.start(at);
    tone.stop(at + 0.08);
    return tone;
  }

  /**
   * Records from the playhead. A count-in of some seconds gives one beep each second, and the music starts that much
   * before the playhead, as far as the song goes back.
   */
  record(parts, monitor, countIn = 0, reverb = 0, onChunk) {
    const take = this.#capture();
    const origin = this.#offset;
    const lead = Math.min(countIn, origin);
    this.#offset = origin - lead;
    this.play(parts, countIn - lead + 0.1);
    Object.assign(take, { origin, countIn, goAt: this.#startedAt + lead });
    // For a recording that is interrupted: song time = base + frame / sampleRate.
    const base = this.#offset - this.#startedAt;
    take.onChunk = (samples, first) => onChunk?.(samples, { base, first, sampleRate: this.ctx.sampleRate });
    take.beeps = Array.from({ length: countIn }, (_, i) => this.#beep(take.goAt - countIn + i));
    this.#mic.source.connect(take.node);
    take.analyser = new AnalyserNode(this.ctx, { fftSize: 8192 }); // for the live pitch line
    this.#mic.source.connect(take.analyser);
    if (monitor) { // the reverb is only in your ears; the recording stays dry
      take.dry = new GainNode(this.ctx, { gain: 1 });
      this.#mic.source.connect(take.dry).connect(this.ctx.destination);
      take.room = reverbInto(this.ctx, this.ctx.destination);
      take.send = new GainNode(this.ctx, { gain: sendGain(reverb) });
      this.#mic.source.connect(take.send).connect(take.room.input);
    }
    this.#take = take;
  }

  /**
   * Ends the take. Returns { samples, sampleRate, start, origin }: the song times of the first sample, and of where
   * the singer was to start.
   */
  async finish() {
    const take = this.#take;
    if (!take) return null;
    this.#take = null;
    const start = this.#startedAt;
    const offset = this.#offset;
    this.pause();
    for (const beep of take.beeps) beep.stop();
    const samples = await this.#collect(take);
    this.#mic.source.disconnect();
    take.room?.room.disconnect();
    take.dry?.disconnect();
    const { sampleRate } = this.ctx;
    let first = offset + (take.first ?? 0) / sampleRate - start;
    // What was said or coughed during the count-in is not part of the take.
    const skip = take.countIn ? Math.max(0, Math.round((take.origin - PICKUP - first) * sampleRate)) : 0;
    first += skip / sampleRate;
    return { samples: samples.slice(skip), sampleRate, start: first, origin: take.origin, gaps: take.gaps / sampleRate };
  }

  decode(data) {
    return this.ctx.decodeAudioData(data);
  }

  async render(parts, limit, seconds = this.duration) {
    const { sampleRate } = this.ctx;
    const ctx = new OfflineAudioContext(2, Math.ceil(seconds * sampleRate), sampleRate);
    for (const { source } of graph(ctx, parts, limit).values()) source.start();
    return ctx.startRendering();
  }
}
