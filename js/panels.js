// Tuning, effects and harmony controls. Their values belong to the song.
import { S, $, el, own, kind } from './state.js';
import { NAMES, SCALES, PRESETS } from './targets.js';
import { RACK, VOCAL_PRESETS } from './rack.js';
import { settings, mode, allowedNotes, reprocess, relevel } from './render.js';
import { save, update } from './app.js';

function set(patch, { render = true } = {}) {
  if (!S.project) return;
  S.project.settings = { ...S.project.settings, ...patch };
  save();
  if (render) reprocess();
  else relevel();
  update();
}

const show = (selector, value) => { const node = $(selector); if (node !== document.activeElement) node.value = value; };
const STEPS = [[2, '3rd above'], [4, '5th above'], [7, 'Octave above'], [-2, '3rd below'], [-3, '4th below'], [-5, '6th below'], [-7, 'Octave below']];

export function showPanels() {
  const s = settings();
  show('#preset', s.preset);
  show('#target-mode', mode());
  $('#target-mode').options[0].disabled = own();
  show('#tonic', mode() === 'auto' && S.keyGuess ? S.keyGuess.tonic : s.tonic);
  show('#scale', mode() === 'auto' && S.keyGuess ? S.keyGuess.scale : s.scale);
  $('#tonic').disabled = $('#scale').disabled = mode() !== 'scale';
  for (const key of ['retune', 'vibrato', 'glide']) show(`#${key}`, s[key]);
  show('#max-shift', s.maxShift);
  const allowed = allowedNotes() ?? SCALES.chromatic;
  for (const box of document.querySelectorAll('#allowed input')) {
    box.checked = allowed.includes(Number(box.value));
    box.disabled = mode() !== 'scale';
  }
  const guess = S.keyGuess;
  $('#key-guess').textContent = guess ? `Estimated key: ${NAMES[guess.tonic]} ${guess.scale}, confidence ${Math.round(guess.confidence * 100)}%.`
    + (guess.ambiguous ? ' Not clear enough: choose a manual scale.' : '') : '';

  for (const [name, effect] of Object.entries(RACK)) {
    const state = s.rack[name] ?? { on: false, amount: effect.amount };
    $(`#rack-${name}`).checked = state.on;
    show(`#rack-${name}-amount`, state.amount);
  }
  $('#match').checked = s.match;
  const on = Object.keys(RACK).filter(n => s.rack[n]?.on).join();
  show('#vocal-preset', Object.entries(VOCAL_PRESETS).find(([, list]) => list.join() === on)?.[0] ?? 'Custom');
  s.voices.forEach((v, i) => {
    show(`#voice-${i}-steps`, v.steps);
    show(`#voice-${i}-gain`, v.gain);
    show(`#voice-${i}-pan`, v.pan);
    $(`#voice-${i}-mute`).checked = v.mute;
    $(`#voice-${i}-solo`).checked = s.soloVoice === i;
  });
  $('#voices').hidden = kind() === 'chords' || kind() === 'drums';
}

function buildRack() {
  $('#rack').replaceChildren(...Object.entries(RACK).map(([name, effect]) => {
    const on = el('input', { type: 'checkbox', id: `rack-${name}` });
    const amount = el('input', { type: 'range', id: `rack-${name}-amount`, min: 0, max: 100, ariaLabel: `${effect.label} amount` });
    const change = () => set({ rack: { ...settings().rack, [name]: { on: on.checked, amount: Number(amount.value) } } });
    on.addEventListener('change', change);
    amount.addEventListener('change', change);
    const reset = el('button', { textContent: 'Reset', onclick: () => { amount.value = effect.amount; change(); } });
    return el('div', { className: 'row' }, el('label', { className: 'name' }, on, ` ${effect.label}`), amount, reset);
  }));
}

function buildVoices() {
  $('#voices').replaceChildren(...settings().voices.map((_, i) => {
    const steps = el('select', { id: `voice-${i}-steps` }, ...STEPS.map(([v, text]) => new Option(text, v)));
    const gain = el('input', { type: 'number', id: `voice-${i}-gain`, min: -24, max: 6 });
    const pan = el('input', { type: 'range', id: `voice-${i}-pan`, min: -1, max: 1, step: 0.1 });
    const mute = el('input', { type: 'checkbox', id: `voice-${i}-mute` });
    const solo = el('input', { type: 'checkbox', id: `voice-${i}-solo` });
    const change = render => {
      const voices = settings().voices.map((v, k) => (k === i ? { steps: Number(steps.value), gain: Number(gain.value), pan: Number(pan.value), mute: mute.checked } : v));
      set({ voices }, { render });
    };
    for (const input of [steps, mute]) input.addEventListener('change', () => change(true));
    for (const input of [gain, pan]) input.addEventListener('change', () => change(true));
    solo.addEventListener('change', () => set({ soloVoice: solo.checked ? i : null }, { render: false }));
    return el('div', { className: 'row' }, el('strong', { textContent: `Voice ${i + 1}` }), steps,
      el('label', {}, 'dB ', gain), el('label', {}, 'pan ', pan), el('label', {}, mute, ' mute'), el('label', {}, solo, ' solo'));
  }));
}

export function initPanels() {
  $('#tonic').replaceChildren(...NAMES.map((n, i) => new Option(n, i)));
  $('#scale').replaceChildren(...Object.keys(SCALES).map(n => new Option(n, n)));
  $('#allowed').append(...NAMES.map((n, i) => el('label', {}, el('input', { type: 'checkbox', value: i }), ` ${n}`)));
  buildRack();
  buildVoices();

  $('#preset').addEventListener('change', () => {
    const { strength, ...values } = PRESETS[$('#preset').value];
    S.knobs.tune.value = strength;
    S.knobs.tune.querySelector('input').value = strength;
    set({ preset: $('#preset').value, ...values });
  });
  $('#vocal-preset').addEventListener('change', () => {
    const list = VOCAL_PRESETS[$('#vocal-preset').value] ?? [];
    set({ rack: Object.fromEntries(Object.entries(RACK).map(([n, e]) => [n, { on: list.includes(n), amount: e.amount }])) });
  });
  $('#target-mode').addEventListener('change', () => set({ mode: $('#target-mode').value }));
  const scale = () => set({ tonic: Number($('#tonic').value), scale: $('#scale').value, allowed: null });
  $('#tonic').addEventListener('change', scale);
  $('#scale').addEventListener('change', scale);
  $('#allowed').addEventListener('change', () => {
    const allowed = [...document.querySelectorAll('#allowed input:checked')].map(b => Number(b.value));
    set({ allowed: allowed.length ? allowed : null });
  });
  for (const [id, key] of [['#retune', 'retune'], ['#vibrato', 'vibrato'], ['#glide', 'glide'], ['#max-shift', 'maxShift']]) {
    $(id).addEventListener('change', () => set({ [key]: Math.max(0, Number($(id).value) || 0) }));
  }
  $('#match').addEventListener('change', () => set({ match: $('#match').checked }));
  $('#rack-reset').addEventListener('click', () => set({ rack: {}, match: false }));
}
