// Hands the microphone samples to the page, with the frame of the context at which the first one arrived.
class Recorder extends AudioWorkletProcessor {
  #alive = true;
  #chunk = new Float32Array(4096);
  #used = 0;
  #first = null;
  #next = 0; // the frame that should come next
  #gaps = 0;

  constructor() {
    super();
    this.port.onmessage = () => {
      this.#send();
      this.port.postMessage({ done: true, gaps: this.#gaps });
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
    if (this.#first === null) this.#first = currentFrame;
    else if (currentFrame > this.#next) { // blocks were lost: silence keeps what follows in its place
      this.#gaps += currentFrame - this.#next;
      for (let left = currentFrame - this.#next; left > 0;) {
        const size = Math.min(left, this.#chunk.length - this.#used);
        this.#chunk.fill(0, this.#used, this.#used += size);
        left -= size;
        if (this.#used === this.#chunk.length) this.#send();
      }
      if (this.#used + channel.length > this.#chunk.length) this.#send();
    }
    this.#next = currentFrame + channel.length;
    this.#chunk.set(channel, this.#used);
    this.#used += channel.length;
    if (this.#used + channel.length > this.#chunk.length) this.#send();
    return true;
  }
}

registerProcessor('recorder', Recorder);
