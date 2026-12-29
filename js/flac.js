// A small FLAC encoder: 16 bits, fixed predictors and Rice coding. Lossless, and every FLAC player reads it.

const BLOCK = 4096;

const table = (bits, poly) => Array.from({ length: 256 }, (_, i) => {
  let c = i << (bits - 8);
  for (let k = 0; k < 8; k++) c = c & (1 << (bits - 1)) ? (c << 1) ^ poly : c << 1;
  return c & ((1 << bits) - 1);
});
const CRC8 = table(8, 0x07);
const CRC16 = table(16, 0x8005);

class Bits {
  bytes = [];
  #held = 0;
  #count = 0;
  put(value, width) {
    for (let i = width - 1; i >= 0; i--) {
      this.#held = (this.#held << 1) | (Math.floor(value / 2 ** i) & 1);
      if (++this.#count === 8) { this.bytes.push(this.#held); this.#held = this.#count = 0; }
    }
  }
  align() { if (this.#count) this.put(0, 8 - this.#count); }
}

function residuals(x, order) {
  let r = Int32Array.from(x);
  for (let pass = 0; pass < order; pass++) {
    const next = r.slice();
    for (let i = r.length - 1; i > pass; i--) next[i] = r[i] - r[i - 1];
    r = next;
  }
  return r.subarray(order);
}

function subframe(bits, x) {
  let best = null;
  for (let order = 0; order <= Math.min(4, x.length - 1); order++) {
    const rest = residuals(x, order);
    let sum = 0;
    for (const v of rest) sum += Math.abs(v);
    if (!best || sum < best.sum) best = { order, rest, sum };
  }
  const { order, rest, sum } = best;
  const k = Math.max(0, Math.min(14, Math.floor(Math.log2(sum / rest.length || 1)) + 1));
  bits.put(0b001000 | order, 8); // fixed predictor
  for (let i = 0; i < order; i++) bits.put(x[i] & 0xffff, 16);
  bits.put(0, 6); // Rice coding, one partition
  bits.put(k, 4);
  for (const v of rest) {
    const u = v >= 0 ? v * 2 : -v * 2 - 1;
    for (let q = u >>> k; q > 0; q--) bits.put(0, 1);
    bits.put(1, 1);
    bits.put(u & ((1 << k) - 1), k);
  }
}

/** channels: Float32Arrays of one length. Returns the bytes of a .flac file. */
export function encodeFlac(channels, sampleRate) {
  const length = channels[0].length;
  const pcm = channels.map(c => Int32Array.from(c, v => Math.round(Math.max(-1, Math.min(1, v)) * 32767)));
  const header = new Bits();
  for (const c of 'fLaC') header.put(c.charCodeAt(0), 8);
  header.put(0x80, 8); // the only metadata block: STREAMINFO
  header.put(34, 24);
  header.put(BLOCK, 16);
  header.put(BLOCK, 16);
  header.put(0, 24);
  header.put(0, 24);
  header.put(sampleRate, 20);
  header.put(channels.length - 1, 3);
  header.put(15, 5);
  header.put(length, 36);
  for (let i = 0; i < 16; i++) header.put(0, 8); // no MD5
  const out = [new Uint8Array(header.bytes)];

  for (let at = 0, number = 0; at < length; at += BLOCK, number++) {
    const size = Math.min(BLOCK, length - at);
    const frame = new Bits();
    frame.put(0xfff8, 16);
    frame.put(0b0111, 4); // block size follows in 16 bits
    frame.put(0, 4); // sample rate as in STREAMINFO
    frame.put(channels.length - 1, 4);
    frame.put(0b100, 3); // 16 bits
    frame.put(0, 1);
    if (number < 128) frame.put(number, 8); // the frame number, coded like UTF-8
    else {
      let count = 2;
      while (number >= 2 ** (5 * count + 1)) count++;
      frame.put(((0xff << (8 - count)) & 0xff) | Math.floor(number / 2 ** (6 * (count - 1))), 8);
      for (let i = count - 2; i >= 0; i--) frame.put(0x80 | (Math.floor(number / 2 ** (6 * i)) & 0x3f), 8);
    }
    frame.put(size - 1, 16);
    let crc = 0;
    for (const b of frame.bytes) crc = CRC8[crc ^ b];
    frame.put(crc, 8);
    for (const channel of pcm) subframe(frame, channel.subarray(at, at + size));
    frame.align();
    let crc16 = 0;
    for (const b of frame.bytes) crc16 = ((crc16 << 8) ^ CRC16[(crc16 >> 8) ^ b]) & 0xffff;
    frame.put(crc16, 16);
    out.push(new Uint8Array(frame.bytes));
  }
  const bytes = new Uint8Array(out.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const part of out) { bytes.set(part, at); at += part.length; }
  return bytes;
}
