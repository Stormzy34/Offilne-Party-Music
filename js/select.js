// Selecting many songs at once, like selecting photos in a phone gallery.
//   Phone: press and hold a song for half a second.     PC: the "Select" button, Ctrl-click, Shift-click, or right-click on a song.
// While you select, a bar at the top (cancel, "4 songs selected", Select all) and a bar at the bottom (the 3 things you can do with the songs) take over.
// This file keeps the selection and draws the two bars. Every song row gets its circle from songRow() (views.js), and css/app.css ("selecting many songs") draws it.
// What you see is what you act on: only selected songs that are in the lists on the screen count (a song that a search hides is not touched).

import { h, icon, toast, confirmBox } from './ui.js';
import { info, removeSongs, onChange } from './store.js';
import { likeMany } from './likes.js';
import { pickPlaylist } from './flows.js';
import { plural, fmtCount } from './util.js';

const HOLD_MS = 500; // press and hold this long to start selecting (phone)
const SLOP = 10; //     a finger that moves more than this many pixels is scrolling, not holding

const sel = { on: false, ids: new Set(), anchor: null };
const lists = new WeakMap(); // row -> the whole list of song ids it was shown in, so "Select all" selects the whole list (not only the rows that are drawn)
const fine = () => !!window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
const rowOf = (el) => el?.closest?.('#view .row[data-id]') || null;
const allRows = () => [...document.querySelectorAll('#view .row[data-id]')];

export const isSelecting = () => sel.on;
export const isPicked = (id) => sel.on && sel.ids.has(id);
/** songRow() tells which list a row belongs to. */
export const tagRow = (row, ids) => lists.set(row, ids);

/** Every song of the lists on the screen, in the order they are shown. A list that has more songs than rows drawn counts whole. */
function scope() {
  const out = [];
  const seen = new Set();
  const done = new Set();
  for (const row of allRows()) {
    const list = lists.get(row) || [row.dataset.id];
    if (done.has(list)) continue;
    done.add(list);
    for (const id of list) if (!seen.has(id) && info(id)) (seen.add(id), out.push(id));
  }
  return out;
}
/** The selected songs that are on the screen, in the order of the list. */
const chosen = () => scope().filter((id) => sel.ids.has(id));

// ---------- the two bars ----------

const bClose = h('button', { type: 'button', class: 'ib selbar-x', 'aria-label': 'Cancel selection', onclick: () => exit() }, icon('x', 24));
const count = h('div', { class: 'selbar-count', role: 'status', 'aria-live': 'polite' });
const bAll = h('button', { type: 'button', class: 'btn small selbar-all', onclick: () => toggleAll() }, 'Select all');
/** The bar at the top: it covers the normal title while you select. */
export const selbar = h('div', { class: 'selbar', role: 'toolbar', 'aria-label': 'Selected songs', hidden: true }, bClose, count, bAll);

const action = (name, ic, label, run, cls = '') => h('button', { type: 'button', class: 'selact-b' + cls, 'data-act': name, onclick: run }, icon(ic, 22), h('span', { text: label }));
const bPlaylist = action('playlist', 'listplus', 'Add to a playlist', () => addToPlaylist());
const bLike = action('like', 'heart', 'Add to liked songs', () => addToLiked());
const bRemove = action('remove', 'trash', 'Remove from this device', () => removeFromDevice(), ' danger');
/** The bar at the bottom (it takes the place of the tab bar on a phone; it floats above the player on a PC). Exactly 3 actions. */
export const selact = h('div', { class: 'selact', role: 'toolbar', 'aria-label': 'What to do with the selected songs', hidden: true }, bPlaylist, bLike, bRemove);

/** The small "Select" button of the PC (a phone selects with a long press). app.js puts it in the title bar of every screen that lists songs. */
export const selectBtn = h('button', { type: 'button', class: 'btn small quiet selbtn', hidden: true, onclick: () => (enter(), bClose.focus()) }, icon('check', 18), 'Select');
export const syncSelectButton = () => (selectBtn.hidden = !fine() || !document.querySelector('#view .row[data-id]'));

function paintBars() {
  const s = scope();
  const n = s.reduce((k, id) => k + (sel.ids.has(id) ? 1 : 0), 0);
  selbar.hidden = selact.hidden = !sel.on;
  count.textContent = `${plural(n, 'song')} selected`;
  const full = s.length > 0 && n === s.length;
  bAll.textContent = full ? 'Deselect all' : 'Select all';
  bAll.disabled = !s.length;
  for (const b of [bPlaylist, bLike, bRemove]) b.disabled = !n;
}

function paintRows(only) {
  for (const r of allRows()) {
    if (only && !only.has(r.dataset.id)) continue;
    const on = isPicked(r.dataset.id);
    r.classList.toggle('picked', on);
    r.querySelector('.pick')?.setAttribute('aria-checked', on ? 'true' : 'false');
  }
}

// ---------- the selection ----------

export function enter(id) {
  if (!sel.on) {
    sel.on = true;
    document.documentElement.setAttribute('data-select', '');
  }
  if (id) (sel.ids.add(id), (sel.anchor = id));
  paintRows(id ? new Set([id]) : null);
  paintBars();
}

export function exit() {
  if (!sel.on && !sel.ids.size) return;
  const inBars = selbar.contains(document.activeElement) || selact.contains(document.activeElement);
  const was = new Set(sel.ids);
  sel.on = false;
  sel.ids.clear();
  sel.anchor = null;
  document.documentElement.removeAttribute('data-select');
  paintRows(was);
  paintBars();
  syncSelectButton();
  if (inBars && !selectBtn.hidden) selectBtn.focus(); // a keyboard user does not lose their place when the bars go away
}

function toggle(id) {
  if (sel.ids.has(id)) sel.ids.delete(id);
  else sel.ids.add(id);
  sel.anchor = id;
  paintRows(new Set([id]));
  paintBars();
}

/** Shift-click: every song from the last one you picked to this one. */
function rangeTo(id) {
  const rows = allRows();
  const a = rows.findIndex((r) => r.dataset.id === sel.anchor);
  const b = rows.findIndex((r) => r.dataset.id === id);
  if (a < 0 || b < 0) return toggle(id);
  const added = new Set();
  for (const r of rows.slice(Math.min(a, b), Math.max(a, b) + 1)) (sel.ids.add(r.dataset.id), added.add(r.dataset.id));
  paintRows(added);
  paintBars();
}

function toggleAll() {
  const s = scope();
  if (s.length && s.every((id) => sel.ids.has(id))) sel.ids.clear();
  else for (const id of s) sel.ids.add(id);
  paintRows();
  paintBars();
}

/** Ctrl+A: every song of the screen (it never un-selects). */
function selectEverything() {
  for (const id of scope()) sel.ids.add(id);
  paintRows();
  paintBars();
}

// ---------- how you start, and how you pick ----------
//   Phone (finger or pen): press and hold a song for half a second. That song is picked and the selecting bars appear.
//   PC (mouse):            the "Select" button, Ctrl-click or Shift-click on a song, or right-click on a song.
//   While you select, a tap or a click on a song picks or un-picks it (it does not play), and Shift-click picks everything between two songs.

let press = null; //       a finger that is down on a song: { id, x, y, pointerId, timer }
let held = null; //        the song that a long press just picked: the click that follows the lifting of the finger must not play it
let heldTimer = 0;
let lastPointer = 'mouse'; // what the last touch of the screen was made with ("mouse", "touch" or "pen")

const hold = (id) => {
  held = id;
  clearTimeout(heldTimer);
  heldTimer = setTimeout(() => (held = null), 2500); // (a click that never comes must not swallow a later one)
};
const letGo = () => {
  if (!held) return;
  clearTimeout(heldTimer);
  heldTimer = setTimeout(() => (held = null), 400); // the click of a lifted finger comes right away
};
function cancelPress() {
  if (press) clearTimeout(press.timer);
  press = null;
}

document.addEventListener(
  'pointerdown',
  (e) => {
    lastPointer = e.pointerType || lastPointer;
    cancelPress();
    if (!e.isPrimary) return; // a second finger: a pinch or a scroll, not a long press
    held = null;
    if (e.pointerType === 'mouse' || sel.on || (e.button && e.button !== 0)) return;
    const row = rowOf(e.target);
    if (!row || e.target.closest('.grip')) return; // (the handle of a playlist song has its own touch: js/reorder.js)
    const id = row.dataset.id;
    press = {
      id,
      x: e.clientX,
      y: e.clientY,
      pointerId: e.pointerId,
      timer: setTimeout(() => {
        press = null;
        hold(id);
        try {
          navigator.vibrate?.(15);
        } catch {}
        enter(id);
      }, HOLD_MS),
    };
  },
  true
);
document.addEventListener(
  'pointermove',
  (e) => {
    if (press && e.pointerId === press.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) cancelPress(); // the finger moved: it is scrolling
  },
  true
);
const lifted = (e) => {
  if (press && e.pointerId === press.pointerId) cancelPress();
  letGo();
};
document.addEventListener('pointerup', lifted, true);
document.addEventListener('pointercancel', lifted, true);
addEventListener('scroll', cancelPress, true);

// A click on a song. While you select: it picks or un-picks (and never plays). Otherwise Ctrl-click and Shift-click start selecting.
document.addEventListener(
  'click',
  (e) => {
    const row = rowOf(e.target);
    if (!row || e.target.closest('.grip')) return;
    const id = row.dataset.id;
    if (held === id) {
      held = null; // the end of the long press that just picked this song
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    if (sel.on) {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) rangeTo(id);
      else toggle(id);
    } else if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      e.stopPropagation();
      enter(id);
    }
  },
  true
);

// Right-click on a song (PC) picks it and starts selecting. A long press on a phone also sends this message: it is the same thing, so it picks the song once.
document.addEventListener(
  'contextmenu',
  (e) => {
    const row = rowOf(e.target);
    if (!row) return;
    e.preventDefault();
    if (e.target.closest('.grip')) return;
    enter(row.dataset.id);
    if (lastPointer !== 'mouse') hold(row.dataset.id);
  },
  true
);

addEventListener('keydown', (e) => {
  if (!sel.on || e.defaultPrevented) return;
  if (e.target.closest?.('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open], .now:not([hidden])')) return; // a field, a dialog or the player owns the keys now
  if (e.key === 'Escape') {
    e.preventDefault();
    exit();
  } else if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
    e.preventDefault();
    selectEverything();
  }
});

addEventListener('hashchange', () => exit()); // going to another screen ends selecting

// ---------- keeping the bars right when the songs change ----------
onChange((what) => {
  if (!sel.on || !['songs', 'all'].includes(what)) return;
  for (const id of [...sel.ids]) if (!info(id)) sel.ids.delete(id);
  later();
});
let queued = 0;
function later() {
  if (!sel.on || queued) return;
  queued = requestAnimationFrame(() => ((queued = 0), paintBars()));
}
export function watchView(el) {
  new MutationObserver(() => (later(), syncSelectButton())).observe(el, { childList: true, subtree: true });
}

// ---------- the 3 things you can do ----------

async function addToPlaylist() {
  const ids = chosen();
  if (!ids.length) return;
  if (await pickPlaylist(ids)) exit(); // closed with nothing chosen: the songs stay selected
}

function addToLiked() {
  const ids = chosen();
  if (!ids.length) return;
  const added = likeMany(ids); // the songs that are already liked are skipped
  const skipped = ids.length - added;
  toast(
    added
      ? `Added ${plural(added, 'song')} to Liked songs${skipped ? `, ${fmtCount(skipped)} already liked` : ''}`
      : ids.length === 1
        ? 'This song is already in Liked songs'
        : 'These songs are already in Liked songs'
  );
  exit();
}

async function removeFromDevice() {
  const ids = chosen();
  if (!ids.length) return;
  const one = ids.length === 1;
  if (!(await confirmBox(one ? 'Remove this song?' : `Remove ${plural(ids.length, 'song')}?`, one ? 'It will be deleted from this device.' : 'They will be deleted from this device.', 'Remove', true))) return; // cancelled: stay in selecting
  try {
    await removeSongs(ids);
  } catch (e) {
    console.error(e);
    return void toast('Could not remove those songs.');
  }
  toast(`Removed ${plural(ids.length, 'song')} from this device`);
  exit();
}

