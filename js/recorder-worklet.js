// Hands the microphone samples to the page, with the frame of the context at which the first one arrived.
class Recorder extends AudioWorkletProcessor {
  #alive = true;
  #chunk = new Float32Array(4096);
  #used = 0;
  #first = null;

  constructor() {
    super();
    this.port.onmessage = () => {
      this.#send();
      this.port.postMessage({ done: true });
      this.#alive = false;
    };
  }

  #send() {
    if (this.#used) this.port.postMessage({ samples: this.#chunk.slice(0, this.#used), first: this.#first });
    this.#used = 0;
  }

  process([input]) {
    if (!this.#alive) return false;
    const channel = input[0];
    if (!channel) return true;
    this.#first ??= currentFrame;
    this.#chunk.set(channel, this.#used);
    this.#used += channel.length;
    if (this.#used + channel.length > this.#chunk.length) this.#send();
    return true;
  }
}

registerProcessor('recorder', Recorder);
