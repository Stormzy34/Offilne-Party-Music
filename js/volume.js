// A volume control: speaker (mute), "-" and "+" buttons, a slider and the number.
// It works with anything that can read and set a volume from 0 to 1: the app's own player, or the YouTube player.

import { h, icon } from './ui.js';

const STEP = 0.1;
const clamp = (x) => Math.min(1, Math.max(0, Math.round(x * 100) / 100));

/**
 * get(): the volume now (0 to 1). set(v): changes it.
 * Returns { el, sync }. Call sync() when the player changed the volume by itself, so the row shows the new level.
 */
export function volumeRow({ get, set, label = 'Volume' }) {
  const read = () => {
    const x = Number(get());
    return Number.isFinite(x) ? clamp(x) : 1;
  };
  let v = read();
  let last = v > 0 ? v : 0.6; // where "Unmute" goes back to

  const mute = h('button', { type: 'button', class: 'ib vol-mute', onclick: () => change(v > 0 ? 0 : last) });
  const down = h('button', { type: 'button', class: 'ib vol-down', 'aria-label': label + ' down', onclick: () => change(v - STEP) }, icon('minus', 22));
  const up = h('button', { type: 'button', class: 'ib vol-up', 'aria-label': label + ' up', onclick: () => change(v + STEP) }, icon('plus', 22));
  const slider = h('input', { type: 'range', min: 0, max: 100, step: 1, class: 'vol-slider', 'aria-label': label, oninput: (e) => change(e.target.value / 100) });
  const num = h('span', { class: 'vol-num', 'aria-hidden': 'true' });

  function show() {
    mute.replaceChildren(icon(v > 0 ? 'vol' : 'mute', 22));
    mute.setAttribute('aria-label', v > 0 ? 'Mute' : 'Unmute');
    slider.value = String(Math.round(v * 100));
    num.textContent = Math.round(v * 100) + '%';
    down.disabled = v <= 0;
    up.disabled = v >= 1;
  }

  function change(x) {
    v = clamp(x);
    if (v > 0) last = v;
    set(v);
    show();
  }

  function sync() {
    v = read();
    if (v > 0) last = v;
    show();
  }

  show();
  return { el: h('div', { class: 'volrow', role: 'group', 'aria-label': label }, mute, down, slider, up, num), sync };
}
