// Lyrics as lines of { time, text }. time is in seconds of the song at its own speed, or null if not timed yet.

const STAMP = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

export function parseLyrics(source) {
  let offset = 0;
  const lines = [];
  for (const raw of source.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const tag = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
    if (tag) { offset = Number(tag[1]) / 1000; continue; }
    if (/^\s*\[[a-z]+:.*\]\s*$/i.test(raw)) continue; // title, artist and the like
    const times = [...raw.matchAll(STAMP)].map(m => Number(m[1]) * 60 + Number(m[2].replace(':', '.')));
    const text = raw.replace(STAMP, '').trim();
    if (times.length) for (const time of times) lines.push({ time, text });
    else if (text) lines.push({ time: null, text });
  }
  // In LRC a positive offset shows the lines sooner.
  for (const line of lines) if (line.time !== null) line.time = Math.max(0, line.time - offset);
  return lines.every(l => l.time !== null) ? lines.sort((a, b) => a.time - b.time) : lines;
}

export const toLrc = lines => lines.map(({ time, text }) => {
  if (time === null) return text;
  const hundredths = Math.round(time * 100);
  const pad = n => String(n).padStart(2, '0');
  return `[${pad(Math.floor(hundredths / 6000))}:${pad(Math.floor(hundredths / 100) % 60)}.${pad(hundredths % 100)}]${text}`;
}).join('\n');

/** The index of the line that is sung at a time, or -1. */
export function lineNow(lines, time) {
  let found = -1;
  lines.forEach((line, i) => { if (line.time !== null && line.time <= time && (found < 0 || line.time >= lines[found].time)) found = i; });
  return found;
}
