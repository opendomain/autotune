// Web Audio: playback, the microphone and rendering. A "part" is { key, buffer, gain, pan }.

const RAMP = 0.015;

/** Connects the parts to the output. The same for playback and for export, so both sound alike. */
function graph(ctx, parts, limit = true) {
  let output = ctx.destination;
  if (limit) {
    output = new DynamicsCompressorNode(ctx, { threshold: -1, knee: 0, ratio: 20, attack: 0.003, release: 0.1 });
    output.connect(ctx.destination);
  }
  return new Map(parts.map(({ key, buffer, gain, pan }) => {
    const source = new AudioBufferSourceNode(ctx, { buffer });
    const level = new GainNode(ctx, { gain });
    // A part without pan goes straight to both sides: a panner would lower a mono voice by 3 dB.
    const panner = pan === undefined ? null : new StereoPannerNode(ctx, { pan });
    source.connect(level);
    if (panner) level.connect(panner).connect(output);
    else level.connect(output);
    return [key, { source, level, panner }];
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

  play(parts) {
    this.#silence();
    this.ctx.resume();
    this.#nodes = graph(this.ctx, parts);
    this.#startedAt = this.ctx.currentTime + 0.1;
    for (const { source } of this.#nodes.values()) {
      if (this.#offset < source.buffer.duration) source.start(this.#startedAt, this.#offset);
    }
    this.playing = true;
  }

  /** New levels for what is playing. */
  update(parts) {
    for (const { key, gain, pan } of parts) {
      const node = this.#nodes.get(key);
      node?.level.gain.setTargetAtTime(gain, this.ctx.currentTime, RAMP);
      node?.panner?.pan.setTargetAtTime(pan, this.ctx.currentTime, RAMP);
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

  record(parts, monitor) {
    const node = new AudioWorkletNode(this.ctx, 'recorder', {
      numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit',
    });
    const take = { node, chunks: [], first: null };
    take.done = new Promise(resolve => {
      node.port.onmessage = ({ data }) => {
        if (data.done) return resolve();
        take.first ??= data.first;
        take.chunks.push(data.samples);
      };
    });
    this.play(parts);
    this.#mic.source.connect(node);
    take.analyser = new AnalyserNode(this.ctx, { fftSize: 4096 }); // for the live pitch line
    this.#mic.source.connect(take.analyser);
    if (monitor) this.#mic.source.connect(this.ctx.destination);
    this.#take = take;
  }

  /** Ends the take. Returns { samples, sampleRate, start }, where start is the song time of the first sample. */
  async finish() {
    const take = this.#take;
    if (!take) return null;
    this.#take = null;
    const start = this.#startedAt;
    const offset = this.#offset;
    this.pause();
    take.node.port.postMessage('stop');
    await take.done;
    this.#mic.source.disconnect();
    const samples = new Float32Array(take.chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const chunk of take.chunks) { samples.set(chunk, at); at += chunk.length; }
    const { sampleRate } = this.ctx;
    return { samples, sampleRate, start: offset + (take.first ?? 0) / sampleRate - start };
  }

  decode(data) {
    return this.ctx.decodeAudioData(data);
  }

  async render(parts, limit) {
    const { sampleRate } = this.ctx;
    const ctx = new OfflineAudioContext(2, Math.ceil(this.duration * sampleRate), sampleRate);
    for (const { source } of graph(ctx, parts, limit).values()) source.start();
    return ctx.startRendering();
  }
}
