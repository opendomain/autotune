// Lyrics, the karaoke view, the pitch graph and the practice score.
import { S, $, el, say, clock, kind, pitched, partName, recording, working } from './state.js';
import { TYPES } from './dsp.js';
import { midiOf } from './targets.js';
import { parseLyrics, toLrc, lineNow } from './lyrics.js';
import { ask, sendTake, projectLength, latency, start } from './render.js';
import { trackLive, drawTest, tuningText, inOctaveOf, lineAt } from './record.js';
import { save, togglePlay, seek } from './app.js';
import { download } from './state.js';

let tapIndex = null;
let middle = 57;
let shown = '';

// ---- Lyrics ----
const lines = () => S.project?.lyrics ?? [];
/** Where the song is, in seconds at its own speed, with the offset of the lyrics. */
const lyricTime = position => position * S.speed - (S.project?.lyricsOffset ?? 0);

function setLyrics(list) {
  S.project.lyrics = list;
  tapIndex = null;
  shown = '';
  $('#lyrics-text').value = toLrc(list);
  save();
}

export function showPractice() {
  shown = '';
  tapIndex = null;
  $('#lyrics-text').value = toLrc(lines());
  $('#lyrics-offset').value = S.project.lyricsOffset;
  $('#score-result').replaceChildren();
  showHistory();
}

function tap() {
  if (!lines().length) return say('First add the lyrics.');
  if (working()) return;
  if (!S.engine.playing) {
    tapIndex = lines().findIndex(l => l.time === null || l.time > lyricTime(S.engine.position));
    if (tapIndex < 0) tapIndex = 0;
    start();
    return say('Press "Tap to time" (or L) as each line starts.');
  }
  tapIndex ??= Math.max(0, lineNow(lines(), lyricTime(S.engine.position)) + 1);
  if (tapIndex >= lines().length) return say('All lines are timed.');
  const list = lines().map((l, i) => (i === tapIndex ? { ...l, time: Math.max(0, lyricTime(S.engine.position)) } : l));
  const next = tapIndex + 1;
  setLyrics(list);
  tapIndex = next;
  say(next < list.length ? `Next: ${list[next].text}` : 'All lines are timed.');
}

function showLyrics(position) {
  const list = lines();
  const at = lineNow(list, lyricTime(position));
  const timed = list.some(l => l.time !== null);
  const text = timed ? list[at]?.text ?? '' : list.map(l => l.text).join('\n');
  const next = timed ? list[at + 1]?.text ?? '' : '';
  const key = `${text}|${next}`;
  if (key === shown) return;
  shown = key;
  $('#lyrics-now').replaceChildren(el('p', { className: 'now', textContent: text }), el('p', { className: 'hint', textContent: next }));
  $('#karaoke-line').textContent = text;
  $('#karaoke-next').textContent = next;
}

// ---- Pitch graph, 8 seconds around the playhead ----
let merged = null;
/** The reference, with the target of the correction where it differs (another scale, an edited note). */
function targetLine() {
  const chosen = recording() ? null : S.result?.pitch.target;
  if (!chosen) return S.guidePitch;
  if (merged?.chosen !== chosen || merged.guide !== S.guidePitch) {
    merged = { chosen, guide: S.guidePitch, values: chosen.map((hz, f) => hz || S.guidePitch?.[f] || 0) };
  }
  return merged.values;
}
function drawPitch(canvas, position) {
  const show = pitched() || S.engine.countdown;
  canvas.hidden = !show;
  if (!show) return;
  const width = canvas.clientWidth;
  if (canvas.width !== width) canvas.width = width;
  const height = canvas.height = canvas.id === 'karaoke-pitch' ? 260 : 200;
  const g = canvas.getContext('2d');
  const from = position - 3;
  const target = targetLine();

  const notes = [];
  for (let f = Math.max(0, Math.round(from * 100)); f < Math.round((from + 8) * 100); f += 5) if (target?.[f]) notes.push(midiOf(target[f]));
  if (notes.length) middle += 0.08 * (notes.sort((a, b) => a - b)[notes.length >> 1] - middle);
  const y = hz => Math.max(5, Math.min(height - 5, height / 2 - (midiOf(hz) - middle) / 24 * height));

  g.fillStyle = '#ffffff12';
  for (let note = Math.ceil(middle - 12); note <= middle + 12; note++) g.fillRect(0, height / 2 - (note - middle) / 24 * height, width, 1);
  const line = (values, color, near, size = 3) => {
    g.fillStyle = color;
    for (let x = 0; x < width; x += 2) {
      const f = Math.round((from + x / width * 8) * 100);
      const hz = values?.[f];
      if (hz) g.fillRect(x, y(near ? inOctaveOf(hz, target?.[f]) : hz) - size / 2, 2.5, size);
    }
  };
  const chosen = S.redo ?? (S.result && lineAt(position));
  if (chosen) {
    g.fillStyle = '#4cc38a26';
    g.fillRect((chosen.start - from) / 8 * width, 0, (chosen.end - chosen.start) / 8 * width, height);
  }
  if (pitched()) line(target, '#e0b341', false, 9);
  if (S.live) line(S.live, '#fff', true);
  else {
    line(S.result?.pitch.raw, '#8b929c', true);
    line(S.result?.pitch.tuned, '#4cc38a', true);
  }
  g.fillStyle = '#fff6';
  g.fillRect(width * 3 / 8, 0, 1, height);
  g.font = '14px system-ui, sans-serif';
  g.fillStyle = tuningText === 'on the note' ? '#4cc38a' : '#fff';
  g.fillText(tuningText, width * 3 / 8 + 8, 18);
  if (S.engine.countdown) {
    g.font = 'bold 96px system-ui, sans-serif';
    g.textAlign = 'center';
    g.fillStyle = '#fff';
    g.fillText(Math.ceil(S.engine.countdown), width / 2, height / 2 + 34);
    g.textAlign = 'start';
  }
}

export function frame(position) {
  drawTest(performance.now());
  if (recording()) trackLive(position);
  const karaoke = !$('#karaoke').hidden;
  drawPitch($(karaoke ? '#karaoke-pitch' : '#pitch'), position);
  showLyrics(position);
  $('#karaoke-count').textContent = S.engine.countdown ? Math.ceil(S.engine.countdown) : recording() ? '● Recording' : '';
  const line = S.tracks.length && lineAt(position);
  $('#redo-line').disabled = !line || !S.result || S.busy || working();
  const what = kind() === 'voice' ? 'Re-sing line' : TYPES[kind()].pitched ? 'Re-record line' : 'Re-record section';
  const text = line && S.result ? `${what} ${clock(line.start)} – ${clock(line.end)}` : what;
  if ($('#redo-line').textContent !== text) $('#redo-line').textContent = text;
}

// ---- Karaoke view ----
function karaoke(open) {
  $('#karaoke').hidden = !open;
  if (open) {
    $('#karaoke').requestFullscreen?.().catch(() => { /* the view covers the page anyway */ });
    $('#karaoke-close').focus();
  } else if (document.fullscreenElement) document.exitFullscreen();
}

// ---- Score ----
const percent = v => (v === null ? '–' : Math.round(v));

async function scoreTake() {
  const take = S.takes.get(S.selected);
  if (!take || S.guide < 0) return;
  const id = S.loadId;
  say('Scoring…');
  try {
    await sendTake(take);
    const sampleRate = S.engine.ctx.sampleRate;
    const result = await ask({ type: 'score', take: take.id, latency: latency(), length: projectLength(sampleRate), sampleRate });
    if (id !== S.loadId) return;
    say('Scored.');
    if (!result.enough) {
      $('#score-result').replaceChildren(el('p', { textContent: `Not enough to score: the take covers ${Math.round(result.coverage * 100)}% of the part, and 25% is needed.` }));
      return;
    }
    S.project.scores = [...S.project.scores, {
      date: new Date().toISOString(), take: take.name, part: partName(), key: S.key, speed: S.speed, version: result.version,
      overall: result.overall, pitch: result.pitch, timing: result.timing, volume: result.volume,
    }].slice(-200);
    save();
    const replay = p => el('button', { textContent: `▶ ${clock(p.start)} (${p.score})`, onclick: () => {
      if (recording()) return;
      seek(p.start);
      S.loop = { from: p.start, to: p.end };
      if (!S.engine.playing) togglePlay();
    } });
    $('#score-result').replaceChildren(
      el('p', { className: 'now', textContent: `Score ${result.overall} of 100` }),
      el('p', { textContent: `Pitch ${percent(result.pitch)}, timing ${percent(result.timing)}, volume ${percent(result.volume)}, coverage ${Math.round(result.coverage * 100)}%. Phrases judged inside your recording: ${result.phrases.length}.` }),
      el('p', {}, result.advice ? `${result.advice.text} ` : '', ...(result.advice ? [replay({ ...result.advice, score: 'listen' })] : [])),
      el('div', { className: 'row' }, ...result.phrases.map(replay)));
    showHistory();
  } catch (error) {
    console.error(error);
    say(`Could not score: ${error.message}`);
  }
}

function showHistory() {
  const list = (S.project?.scores ?? []).filter(s => s.part === partName() && s.key === S.key && s.speed === S.speed).slice(-10).reverse();
  $('#score-history').replaceChildren(...(list.length ? [el('p', { textContent: 'Earlier scores for this part, key and speed:' })] : []),
    ...list.map(s => el('div', { textContent: `${new Date(s.date).toLocaleString()} — ${s.take}: ${s.overall}` })));
}

export function initPractice() {
  $('#lyrics-file').addEventListener('change', async e => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file || !S.project) return;
    if (file.size > 200_000) return say('That file is too large for lyrics.');
    setLyrics(parseLyrics(await file.text()));
  });
  $('#lyrics-text').addEventListener('change', () => S.project && setLyrics(parseLyrics($('#lyrics-text').value)));
  $('#lyrics-offset').addEventListener('change', () => { S.project.lyricsOffset = Number($('#lyrics-offset').value) || 0; shown = ''; save(); });
  $('#lyrics-export').addEventListener('click', () => {
    const off = S.project.lyricsOffset;
    download(new Blob([toLrc(lines().map(l => ({ ...l, time: l.time === null ? null : Math.max(0, l.time + off) })))], { type: 'text/plain' }), `${S.song.title}.lrc`);
  });
  $('#tap').addEventListener('click', tap);
  $('#score').addEventListener('click', scoreTake);
  $('#clear-scores').addEventListener('click', () => { S.project.scores = []; save(); showHistory(); $('#score-result').replaceChildren(); });
  $('#karaoke-open').addEventListener('click', () => karaoke(true));
  $('#karaoke-close').addEventListener('click', () => karaoke(false));
  $('#karaoke-play').addEventListener('click', togglePlay);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#karaoke').hidden) karaoke(false); });
  document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement) $('#karaoke').hidden = true; });
}
