// Takes and the arrangement: choose a time, use a take there, split, trim, move, level, and notes.
import { S, $, el, regions, matching, partName, working, recording, say } from './state.js';
import { overlay, split, change, remove, indexAt } from './comp.js';
import { NAMES, midiOf } from './targets.js';
import { start, latency } from './render.js';
import { takeStore } from './project.js';
import { edit, editRegions, update, seek } from './app.js';

const ROW = 46;
const NOTES = 140;
let drag = null;

const selection = () => {
  const from = Number($('#sel-from').value);
  const to = Number($('#sel-to').value);
  return $('#sel-to').value !== '' && to > from ? { from: Math.max(0, from), to: Math.min(to, S.engine.duration) } : null;
};
const need = () => selection() ?? void say('First select a time: drag over the timeline, or fill in From and To.');
const here = () => {
  const list = regions();
  const index = indexAt(list, S.engine.position);
  if (index < 0) say('Put the playhead on a part of the arrangement first (click its row).');
  return { list, index };
};

function setSelection(from, to) {
  $('#sel-from').value = from.toFixed(2);
  $('#sel-to').value = to.toFixed(2);
  S.loop = { from, to };
  drawEditor();
}

const noteName = midi => `${NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;

export function drawEditor() {
  drawTakeList();
  if (!$('#editor').open || !S.engine?.duration) return;
  const canvas = $('#timeline');
  const takes = matching();
  const px = Math.min(Number($('#zoom').value), 16000 / S.engine.duration);
  const width = canvas.width = Math.ceil(S.engine.duration * px);
  const height = canvas.height = (takes.length + 1) * ROW + NOTES;
  canvas.style.width = `${width}px`;
  const g = canvas.getContext('2d');
  const rate = S.engine.ctx.sampleRate;

  const wave = (take, top, from, to, move, gain, color) => {
    const at = take.start - latency();
    const scale = 10 ** (gain / 20);
    g.fillStyle = color;
    for (let x = Math.floor((from + move) * px); x < (to + move) * px; x++) {
      const i = Math.floor((x / px - move - at) * take.sampleRate);
      let peak = 0;
      for (let k = Math.max(0, i); k < Math.min(take.samples.length, i + take.sampleRate / px); k += 16) peak = Math.max(peak, Math.abs(take.samples[k]));
      peak = Math.min(1, peak * scale);
      g.fillRect(x, top + ROW / 2 - peak * (ROW / 2 - 3), 1, Math.max(1, peak * (ROW - 6)));
    }
  };
  const label = (text, y) => { g.fillStyle = '#fff'; g.font = '12px system-ui, sans-serif'; g.fillText(text, 4, y + 12); };

  takes.forEach((take, row) => {
    const top = row * ROW;
    g.fillStyle = take.id === S.selected ? '#4cc38a22' : row % 2 ? '#ffffff08' : '#ffffff04';
    g.fillRect(0, top, width, ROW - 2);
    const at = take.start - latency();
    wave(take, top, Math.max(0, at), Math.min(S.engine.duration, at + take.samples.length / take.sampleRate), 0, 0, '#8b929c');
    label(`${take.id === S.selected ? '▶ ' : ''}${take.name}`, top);
  });

  const used = takes.length * ROW;
  g.fillStyle = '#e0b34114';
  g.fillRect(0, used, width, ROW - 2);
  for (const r of regions()) {
    const take = S.takes.get(r.take);
    wave(take, used, r.from, r.to, r.move, r.gain, '#4cc38a');
    g.strokeStyle = '#e0b341';
    g.strokeRect((r.from + r.move) * px + 0.5, used + 0.5, (r.to - r.from) * px - 1, ROW - 3);
    g.fillStyle = '#fff';
    g.fillText(`${take.name}${r.gain ? ` ${r.gain > 0 ? '+' : ''}${r.gain} dB` : ''}${r.move ? ` ${Math.round(r.move * 1000)} ms` : ''}`, Math.max((r.from + r.move) * px + 4, 44), used + ROW - 8);
  }
  label('Used', used);

  // Notes: the target wide and yellow, what you sang in grey, the result in green.
  const top = used + ROW;
  const series = [[S.guidePitch, '#e0b341', 5], [S.result?.pitch.raw, '#8b929c', 2], [S.result?.pitch.tuned, '#4cc38a', 2]];
  const all = series.flatMap(([v]) => (v ? [...v].filter(Boolean).map(midiOf) : [])).sort((a, b) => a - b);
  const low = Math.floor((all[Math.floor(all.length * 0.02)] ?? 55) - 2);
  const high = Math.ceil((all[Math.floor(all.length * 0.98)] ?? 72) + 2);
  const y = midi => top + NOTES - (midi - low) / (high - low) * NOTES;
  for (const [values, color, size] of series) {
    if (!values) continue;
    g.fillStyle = color;
    for (let x = 0; x < width; x++) {
      const hz = values[Math.round(x / px * 100)];
      if (hz) g.fillRect(x, y(midiOf(hz)) - size / 2, 1.5, size);
    }
  }
  for (const n of S.history?.state.notes[partName()] ?? []) {
    g.fillStyle = '#b48cffaa';
    g.fillRect(n.start / S.speed * px, y(n.midi) - 3, (n.end - n.start) / S.speed * px, 6);
  }
  label('Notes', top);

  const sel = selection();
  if (sel) {
    g.fillStyle = '#ffffff22';
    g.fillRect(sel.from * px, 0, (sel.to - sel.from) * px, height);
  }
}

let listed = '';
function drawTakeList() {
  const all = [...S.takes.values()];
  const signature = JSON.stringify(all.map(t => [t.id, t.name, t.guide, t.key, t.speed, t.id === S.selected]));
  if (signature === listed) return;
  listed = signature;
  const here = new Set(matching().map(t => t.id));
  $('#take-list').replaceChildren(...all.map(take => {
    const name = el('input', { value: take.name, ariaLabel: 'Take name' });
    name.addEventListener('change', async () => {
      take.name = name.value.trim() || take.name;
      await takeStore.put(take);
      update();
    });
    const pick = el('input', { type: 'radio', name: 'take', checked: take.id === S.selected, disabled: !here.has(take.id) });
    pick.addEventListener('change', () => { S.selected = take.id; update(); });
    const where = here.has(take.id) ? '' : `for ${take.guide}, key ${take.key}, ${Math.round(take.speed * 100)}%`;
    return el('div', { className: 'row' }, el('label', {}, pick, ' Choose'), name,
      el('span', { className: 'hint', textContent: `${(take.samples.length / take.sampleRate).toFixed(1)} s ${where}` }));
  }));
}

export function initEditor() {
  const canvas = $('#timeline');
  const time = e => Math.max(0, (e.clientX - canvas.getBoundingClientRect().left) / canvas.clientWidth * S.engine.duration);
  canvas.addEventListener('pointerdown', e => {
    const row = Math.floor((e.clientY - canvas.getBoundingClientRect().top) / ROW);
    const take = matching()[row];
    if (take) S.selected = take.id;
    drag = time(e);
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointerup', e => {
    if (drag === null) return;
    const to = time(e);
    if (Math.abs(to - drag) < 0.1) seek(to);
    else setSelection(Math.min(drag, to), Math.max(drag, to));
    drag = null;
    update();
  });
  $('#editor').addEventListener('toggle', drawEditor);
  $('#zoom').addEventListener('input', drawEditor);
  for (const id of ['#sel-from', '#sel-to']) $(id).addEventListener('change', () => { S.loop = selection(); drawEditor(); });
  $('#audition').addEventListener('click', () => {
    const sel = need();
    if (!sel || recording()) return;
    S.loop = sel;
    S.engine.seek(sel.from);
    start();
    if (!$('#loop').checked) {
      const length = (sel.to - sel.from) * 1000 + 100;
      const at = S.loadId;
      setTimeout(() => { if (at === S.loadId && S.engine.position >= sel.to - 0.1) S.engine.pause(); }, length);
    }
  });

  const action = (id, run) => $(id).addEventListener('click', () => { if (!working()) run(); });
  action('#use-selection', () => {
    const sel = need();
    if (!sel) return;
    const take = S.takes.get(S.selected);
    if (!take) return say('First choose a take.');
    const at = take.start - latency();
    const from = Math.max(sel.from, at);
    const to = Math.min(sel.to, at + take.samples.length / take.sampleRate);
    if (to <= from) return say('That take has no sound in the selected time.');
    S.mode = 'tuned';
    editRegions(overlay(regions(), { take: take.id, from, to }));
  });
  action('#split', () => editRegions(split(regions(), S.engine.position)));
  action('#trim', () => {
    const sel = need();
    if (!sel) return;
    const { list, index } = here();
    if (index < 0) return;
    const r = list[index];
    editRegions(change(list, index, { from: Math.max(r.from, sel.from - r.move), to: Math.min(r.to, sel.to - r.move) }));
  });
  const adjust = (id, patch) => action(id, () => {
    const { list, index } = here();
    if (index < 0) return;
    const values = patch(list[index]);
    // The playhead moves with the part, so that the next press is about the same one.
    if (values.move !== undefined) S.engine.seek(S.engine.position + values.move - list[index].move);
    editRegions(change(list, index, values));
  });
  adjust('#earlier', r => ({ move: r.move - 0.02 }));
  adjust('#later', r => ({ move: r.move + 0.02 }));
  adjust('#quieter', r => ({ gain: Math.max(-24, r.gain - 1) }));
  adjust('#louder', r => ({ gain: Math.min(12, r.gain + 1) }));
  action('#cut', () => {
    const { list, index } = here();
    if (index >= 0) editRegions(remove(list, index));
  });

  $('#note').replaceChildren(...Array.from({ length: 61 }, (_, i) => new Option(noteName(36 + i), 36 + i)));
  $('#note').value = 60;
  const notes = keep => {
    const sel = need();
    if (!sel) return;
    const [start, end] = [sel.from * S.speed, sel.to * S.speed];
    const old = S.history.state.notes[partName()] ?? [];
    const rest = old.flatMap(n => [{ ...n, end: Math.min(n.end, start) }, { ...n, start: Math.max(n.start, end) }]).filter(n => n.end - n.start > 0.02);
    edit({ notes: { ...S.history.state.notes, [partName()]: keep ? [...rest, { start, end, midi: Number($('#note').value) }] : rest } });
  };
  action('#set-note', () => notes(true));
  action('#clear-notes', () => notes(false));
}
