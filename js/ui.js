// Small UI helpers: element builder, icons, cover art, toasts and dialogs.
// Text from files is always added with textContent, never as HTML.

import { state, info } from './store.js';
import { coverKeyOf, cyrb53 } from './util.js';

const NS = 'http://www.w3.org/2000/svg';

export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2).toLowerCase(), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const kid of kids.flat(2)) if (kid != null && kid !== false) el.append(kid);
  return el;
}

// ---------- icons: ONE set ----------
// Every icon in the app (side rail, tab bar, Settings, quick actions, song rows, menus, the player bar) comes from this table and is drawn by
// icon() below: the same 24 x 24 grid, the same outline (2 units wide, round ends, round corners) in the color of the text around it
// (currentColor). A few icons (play, pause, next, previous, a liked heart) are also filled with that color; their outline is the same one.
// Nothing else is used as an icon: no pictures, no letters, no emoji.
const ICONS = {
  songs: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  cloud: 'M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z',
  sliders: 'M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.35-4.35',
  plus: 'M12 5v14M5 12h14',
  more: 'M5 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0M19 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0-2 0',
  down: 'M12 3v12M7 11l5 5 5-5M5 21h14',
  check: 'M20 6 9 17l-5-5',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6',
  chevron: 'M6 9l6 6 6-6',
  back: 'M15 18l-6-6 6-6',
  vol: 'M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
  mute: 'M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6',
  minus: 'M5 12h14',
  share: 'M12 15V3M7.5 7.5 12 3l4.5 4.5M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7',
  x: 'M6 6l12 12M18 6 6 18',
  phone: 'M7 2h10a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2zM12 18h.01',
  folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  copy: 'M9 9h11v11H9zM5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1',
  file: 'M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zM14 3v6h6M8 13h8M8 17h6',
  shuffle: 'M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5',
  repeat: 'M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3',
  repeat1: 'M17 1l4 4-4 4M3 11V9a4 4 0 0 1 4-4h14M7 23l-4-4 4-4M21 13v2a4 4 0 0 1-4 4H3M11 10h1v4',
  queue: 'M3 6h13M3 12h13M3 18h8M18 12v8l5-4z',
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z',
  library: 'M16 6l4 14M12 6v14M8 8v12M4 4v16',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z',
  heart: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z',
  history: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 6v6l4 2',
  saved: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM7.8 12.3l3 3 5.6-6.3',
  dlcircle: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 7v8M8.5 11.8l3.5 3.5 3.5-3.5',
  listplus: 'M3 6h13M3 12h9M3 18h9M18 14v6M15 17h6',
  link: 'M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71',
  right: 'M9 6l6 6-6 6',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8.5 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM21 15l-5-5L5 21',
  grip: 'M9 5m-.5 0a.5.5 0 1 0 1 0a.5.5 0 1 0-1 0M15 5m-.5 0a.5.5 0 1 0 1 0a.5.5 0 1 0-1 0M9 12m-.5 0a.5.5 0 1 0 1 0a.5.5 0 1 0-1 0M15 12m-.5 0a.5.5 0 1 0 1 0a.5.5 0 1 0-1 0M9 19m-.5 0a.5.5 0 1 0 1 0a.5.5 0 1 0-1 0M15 19m-.5 0a.5.5 0 1 0 1 0a.5.5 0 1 0-1 0',
  circle: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
  // the filled ones: the outline is drawn like every other icon, and the inside is filled
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5h2v14H8zM14 5h2v14h-2z',
  next: 'M6 5l10 7-10 7zM19 5v14',
  prev: 'M18 5 8 12l10 7zM5 5v14',
  heartfill: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z',
};
const FILLED = new Set(['play', 'pause', 'next', 'prev', 'heartfill']);

export function icon(name, size = 22) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'ic'); // css/app.css sets the one stroke width of every icon (--icon-stroke)
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('fill', FILLED.has(name) ? 'currentColor' : 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('focusable', 'false');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name] || '');
  s.append(p);
  return s;
}

/** A round progress ring (used around the play button). Returns the <svg>; call .setPct(0-100). */
export function ringSvg() {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'ring-svg');
  s.setAttribute('viewBox', '0 0 48 48');
  s.setAttribute('aria-hidden', 'true');
  const C = 2 * Math.PI * 21;
  s.innerHTML =
    // The colors come from the theme (css/app.css: --ring-a, --ring-b, --track), so a theme change repaints the ring at once.
    `<defs><linearGradient id="ring-g" gradientUnits="userSpaceOnUse" x1="0" y1="24" x2="48" y2="24"><stop offset="0" style="stop-color:var(--ring-a)"/><stop offset="1" style="stop-color:var(--ring-b)"/></linearGradient></defs>` +
    `<circle cx="24" cy="24" r="21" fill="none" style="stroke:var(--track)" stroke-width="3"/>` +
    `<circle class="ring-fg" cx="24" cy="24" r="21" fill="none" stroke="url(#ring-g)" stroke-width="3" stroke-linecap="round" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${C.toFixed(2)}"/>`;
  const fg = s.querySelector('.ring-fg');
  s.setPct = (p) => fg.setAttribute('stroke-dashoffset', (C * (1 - Math.max(0, Math.min(1, p)))).toFixed(2));
  return s;
}

// ---------- cover art ----------

// A song with no picture of its own gets a placeholder: the zigzag from the logo on a dark tile. A picture cannot read
// the CSS colors of the page, so the placeholders are drawn here from the theme's cover colors (--cov-a, --cov-b, --cov-c,
// --cov-bg-a, --cov-bg-b) and kept in CSS variables (--ph0 ... --ph4). When the theme changes they are drawn again,
// and every cover on the screen changes with them.
const PH_COUNT = 5;
export function buildPlaceholders() {
  const root = document.documentElement;
  const css = getComputedStyle(root);
  const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
  const a = v('--cov-a', '#7BEFFB');
  const b = v('--cov-b', '#FF93F5');
  const c = v('--cov-c', '#B9B4FF');
  const tile1 = v('--cov-bg-a', '#2c366f');
  const tile2 = v('--cov-bg-b', '#171a44');
  [[a, b], [b, c], [a, c], [c, b], [c, a]].forEach(([x, y], i) => {
    const svg =
      `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><defs>` +
      `<linearGradient id='g' x1='0' y1='0' x2='1' y2='0'><stop offset='0' stop-color='${x}'/><stop offset='1' stop-color='${y}'/></linearGradient>` +
      `<linearGradient id='b' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='${tile1}'/><stop offset='1' stop-color='${tile2}'/></linearGradient></defs>` +
      `<rect width='100' height='100' fill='url(#b)'/>` +
      `<path d='M14 62h12l10-26 12 30 12-30 10 26h16' fill='none' stroke='url(#g)' stroke-width='5' stroke-linecap='round' stroke-linejoin='round'/></svg>`;
    root.style.setProperty('--ph' + i, `url("data:image/svg+xml,${encodeURIComponent(svg)}")`);
  });
}

const coverUrls = new Map();
function dataUrlToBlobUrl(key, data) {
  let u = coverUrls.get(key);
  if (!u) {
    try {
      const [head, b64] = data.split(',');
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      u = URL.createObjectURL(new Blob([bytes], { type: head.slice(5, head.indexOf(';')) || 'image/jpeg' }));
    } catch {
      return '';
    }
    coverUrls.set(key, u);
  }
  return u;
}

/** CSS background-image for a song: its own cover, or a neon placeholder. */
export function coverCss(rec) {
  const key = rec ? rec.coverKey || coverKeyOf(rec) : '';
  const data = key && state.covers.get(key);
  const u = data && dataUrlToBlobUrl(key, data);
  if (u) return `url("${u}")`;
  return `var(--ph${cyrb53(String(rec?.id || key || 'x')) % PH_COUNT})`;
}

export function cover(rec, cls = '') {
  const d = h('div', { class: 'cover ' + cls, role: 'img', 'aria-label': rec?.album ? `Cover of ${rec.album}` : 'Cover' });
  d.style.backgroundImage = coverCss(rec);
  return d;
}

/** Your own photo, drawn like a cover (css/app.css: it fills the rounded square and is cropped, never stretched). */
export const photoCover = (data) => h('img', { class: 'cover pl-photo', src: data, alt: '', draggable: 'false', decoding: 'sync' });

/** The square picture of a playlist: your own photo if you gave it one; else four different covers when there are that many, else one cover. */
export function playlistArt(ids, fallbackId, photo) {
  const box = h('div', { class: 'art' });
  if (photo) {
    box.append(photoCover(photo));
    return box;
  }
  const recs = ids.map((id) => info(id)).filter(Boolean);
  const seen = new Set();
  const distinct = [];
  for (const t of recs) {
    const k = t.coverKey || coverKeyOf(t);
    if (k && state.covers.has(k) && !seen.has(k)) {
      seen.add(k);
      distinct.push(t);
    }
  }
  if (distinct.length >= 4) {
    box.classList.add('quad');
    box.append(...distinct.slice(0, 4).map((t) => cover(t)));
  } else box.append(cover(distinct[0] || recs[0] || { id: fallbackId }));
  return box;
}

// ---------- toast and dialogs ----------

export function toast(msg, { action, onAction, ms = 4200 } = {}) {
  const box = document.getElementById('toasts');
  if (!box) return;
  for (const old of box.querySelectorAll('.toast:not([data-busy])')) old.remove(); // the newest message wins
  const t = h(
    'div',
    { class: 'toast' },
    h('span', { text: msg }),
    action ? h('button', { type: 'button', class: 'toast-act', onclick: () => (onAction?.(), t.remove()) }, action) : null
  );
  box.append(t);
  setTimeout(() => t.remove(), ms);
}

/** Opens a dialog (a bottom sheet on phones). build(close) returns its content; resolves with close(value). */
export function modal(cls, build) {
  return new Promise((resolve) => {
    const d = h('dialog', { class: 'dlg ' + cls });
    let result;
    const close = (v) => {
      result = v;
      d.close();
    };
    d.addEventListener('close', () => {
      d.remove();
      resolve(result);
    });
    d.addEventListener('click', (e) => e.target === d && close());
    d.append(h('div', { class: 'dlg-body' }, build(close)));
    document.body.append(d);
    d.showModal();
  });
}

/** A list of actions: items are { label, icon, run, danger }. */
export function menu(title, sub, items) {
  return modal('menu', (close) => [
    h('h2', { class: 'dlg-title', text: title }),
    sub ? h('p', { class: 'dlg-sub', text: sub }) : null,
    h(
      'div',
      { class: 'menu' },
      items
        .filter(Boolean)
        .map((it) =>
          h('button', { type: 'button', class: 'menu-item' + (it.danger ? ' danger' : ''), onclick: () => (close(), it.run?.()) }, icon(it.icon || 'chevron', 20), h('span', { text: it.label }))
        )
    ),
  ]);
}

export function ask(title, { label = '', value = '', ok = 'Save', placeholder = '' } = {}) {
  return modal('ask', (close) => {
    const input = h('input', { type: 'text', class: 'field', value, placeholder, 'aria-label': label || title, maxlength: '80' });
    const form = h(
      'form',
      {
        onsubmit: (e) => {
          e.preventDefault();
          close(input.value.trim() || null);
        },
      },
      h('h2', { class: 'dlg-title', text: title }),
      input,
      h('div', { class: 'dlg-actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => close(null) }, 'Cancel'), h('button', { type: 'submit', class: 'btn fill' }, ok))
    );
    setTimeout(() => (input.focus(), input.select()), 50);
    return form;
  });
}

export function confirmBox(title, text, ok = 'OK', danger = false) {
  return modal('ask', (close) => [
    h('h2', { class: 'dlg-title', text: title }),
    text ? h('p', { class: 'dlg-sub', text }) : null,
    h('div', { class: 'dlg-actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => close(false) }, 'Cancel'), h('button', { type: 'button', class: 'btn fill' + (danger ? ' danger' : ''), onclick: () => close(true) }, ok)),
  ]).then(Boolean);
}
