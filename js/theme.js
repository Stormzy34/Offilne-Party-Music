// Color themes.
//
// What every theme looks like is written in css/app.css, in the [data-theme="..."] blocks: each color of the app
// comes from those tokens. This file picks the theme, keeps the choice on this device (in this browser's own storage),
// and tells the few parts that draw their own colors: the cover placeholders and the seek wave.
// The saved theme is also put on the page before the first paint (a small script in index.html), so nothing flashes.

import { buildPlaceholders } from './ui.js';

const KEY = 'opm.theme';

export const THEMES = [
  { id: 'neon-night', name: 'Neon Night', note: 'The original look' },
  { id: 'black-cherry', name: 'Black Cherry', note: 'Dark wine, cherry red' },
  { id: 'metallic-black', name: 'Metallic Black', note: 'Gunmetal, silver chrome' },
  { id: 'mint-green', name: 'Mint Green', note: 'Deep forest, fresh mint' },
  { id: 'neon-berry', name: 'Neon Berry', note: 'Hot pink to deep purple' },
];
export const DEFAULT_THEME = THEMES[0].id;
const known = (id) => THEMES.some((t) => t.id === id);

/** The colors of the seek wave (read from --ring-a, --ring-b, --track and the text color --text of the theme: the dot at the playhead). Changed in place when the theme changes. */
export const waveColors = { a: [123, 239, 251], b: [255, 147, 245], track: 'rgba(185, 196, 255, .3)', dot: '#eef1ff' };

const listeners = new Set();
/** fn(themeId) runs after every theme change (and once at start). Returns a function that stops it. */
export function onTheme(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function saved() {
  try {
    const v = localStorage.getItem(KEY);
    return known(v) ? v : '';
  } catch {
    return ''; // storage blocked (a private window, for example): the theme is used for this visit only
  }
}

export function currentTheme() {
  const t = document.documentElement.dataset.theme;
  return known(t) ? t : DEFAULT_THEME;
}

function rgbOf(color, fallback) {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(String(color).trim());
  if (!m) return fallback;
  const hex = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1];
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
}

/** "#abc" or "#AABBCC" as "#aabbcc" ("" when it is not a color). */
function hexOf(color) {
  const rgb = rgbOf(color, null);
  return rgb ? '#' + rgb.map((n) => n.toString(16).padStart(2, '0')).join('') : '';
}

// The bar that the PHONE draws under the app (on Android: the bar with the three buttons) is not part of the page, so no CSS can color it.
// Android takes its color from the manifest of the app, and a page cannot change the manifest while it runs. So the color of the chosen theme
// (--sysbar, the color of the tab bar) is left in a small box in this browser's cache storage (one color, no songs), and the service worker
// (sw.js) writes it into the manifest it hands out. A new install of the app gets the color of the theme at once. An app that is already on the
// home screen gets it when Android refreshes the app (about once a day, when the app is closed).
export const BAR_BOX = 'opm-theme';
export const BAR_KEY = 'bar-color';
function leaveBarColor(color) {
  const hex = hexOf(color);
  if (!hex) return;
  try {
    if (!('caches' in window)) return; // a page opened from a file has no cache storage: nothing to leave
    caches.open(BAR_BOX).then((box) => box.put(new URL(BAR_KEY, document.baseURI).href, new Response(hex, { headers: { 'content-type': 'text/plain' } }))).catch(() => {});
  } catch {}
}

/**
 * The color of the browser bar (Chrome on Android, Safari on iPhone): the darkest color of the theme. While the start screen is still up, its own
 * flat color (--sysbar), so the two are one surface.
 */
export function paintBrowserBar() {
  const css = getComputedStyle(document.documentElement);
  const starting = document.getElementById('splash') && !document.body?.classList.contains('ready');
  const color = css.getPropertyValue(starting ? '--sysbar' : '--ink').trim();
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta && color) meta.setAttribute('content', color);
}

/** The theme is on the page: let everything that does not follow CSS by itself know. */
function applied() {
  const css = getComputedStyle(document.documentElement);
  const v = (name) => css.getPropertyValue(name).trim();
  paintBrowserBar();
  // the color of the bar under the app on the phone: the manifest, through the service worker
  leaveBarColor(v('--sysbar') || v('--ink'));
  waveColors.a = rgbOf(v('--ring-a'), waveColors.a);
  waveColors.b = rgbOf(v('--ring-b'), waveColors.b);
  waveColors.track = v('--track') || waveColors.track;
  waveColors.dot = v('--text') || waveColors.dot;
  buildPlaceholders();
  for (const fn of listeners) fn(currentTheme());
}

/** Switches to a theme and remembers it on this device. */
export function setTheme(id) {
  if (!known(id)) return false;
  document.documentElement.dataset.theme = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {}
  applied();
  return true;
}

/** Call once, before the first screen is drawn. */
export function initTheme() {
  document.documentElement.dataset.theme = saved() || DEFAULT_THEME;
  applied();
}
