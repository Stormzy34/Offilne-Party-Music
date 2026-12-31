// Offline Party Music: starts the app, builds the frame (side rail, tab bar, player), and routes between screens.

import { h, icon, cover, toast, ringSvg } from './ui.js';
import { loadAll, state, onChange, emit, setSettings, info } from './store.js';
import * as player from './player.js';
import { P, el as audio, currentId, current, hasQueue, canSetVolume } from './player.js';
import { volumeRow } from './volume.js';
import { Pulse } from './pulse.js';
import { fmtTime, fmtBytes, plural } from './util.js';
import * as V from './views.js';
import * as H from './views-home.js';
import { loadLists, isLiked, toggleLike } from './likes.js';
import { loadStats, startTracking } from './stats.js';
import { addFilesFlow, pickPlaylist } from './flows.js';
import { initInstall, fromFile } from './install.js';
import { initTheme, paintBrowserBar } from './theme.js';
import { initLayout, onLayout, isPerformance } from './layout.js';
import { queueBlock } from './deck.js';
import { selbar, selact, selectBtn, watchView } from './select.js';

// The saved color theme and layout (standard or performance) go on the page first, before any screen or seek wave is drawn.
initTheme();
initLayout();

const $app = document.getElementById('app');
// Phone: two tabs (Settings is the gear in the corner). Desktop: the side rail also lists Settings.
const NAV = [['home', 'Home', 'home', false], ['library', 'Library', 'library', false], ['settings', 'Settings', 'gear', true]];

// ---------- frame ----------

const title = h('h1', { class: 'title', id: 'title' });
const actions = h('div', { class: 'top-actions' });
const back = h('a', { class: 'btn small quiet', hidden: true }, icon('back', 18), 'Back');
const view = h('div', { id: 'view' });
watchView(view); // selecting many songs (js/select.js) follows whatever the screen draws
const meter = h('div', { class: 'rail-foot' });

const rail = h(
  'aside',
  { class: 'rail' },
  h('a', { class: 'brand', href: '#/home', 'aria-label': 'Offline Party Music' }, h('div', { class: 'logo brand-mark', 'aria-hidden': 'true' }), h('span', { class: 'brand-name' }, 'Offline', h('br'), 'Party Music')),
  h('nav', { class: 'nav', 'aria-label': 'Main' }, NAV.map(([key, label, ic, wide]) => h('a', { href: '#/' + key, 'data-nav': key, class: wide ? 'wide' : null }, icon(ic, 22), h('span', { text: label })))),
  meter
);
const main = h(
  'main',
  { class: 'main' },
  h('header', { class: 'top' }, h('div', { class: 'mbrand' }, h('div', { class: 'logo', 'aria-hidden': 'true' }), h('span', { text: 'Offline Party Music' })), back, h('div', { class: 'titlebar' }, title, actions)),
  view
);

// ---------- the queue panel (Performance layout, on a wide PC screen: it is a column on the right; css/app.css hides it otherwise) ----------

const upNext = queueBlock();
const $queue = h('aside', { class: 'queue-panel', 'aria-label': 'Up next' }, upNext.el);
const wide = window.matchMedia('(min-width: 1180px)'); // the same width as the panel's media query in css/app.css
const paintQueue = () => isPerformance() && wide.matches && upNext.paint();
onLayout(paintQueue);
wide.addEventListener?.('change', paintQueue);

// ---------- player bar and Now Playing ----------

const btn = (name, label, fn, cls = 'ib', size = 22) => h('button', { type: 'button', class: cls, 'aria-label': label, onclick: fn }, icon(name, size));

function makeSeek() {
  const canvas = h('canvas', { class: 'pulse', 'aria-hidden': 'true' });
  const input = h('input', { class: 'seek-in', type: 'range', min: 0, max: 1000, step: 1, value: 0, 'aria-label': 'Seek' });
  const s = { canvas, input, wrap: h('div', { class: 'seek' }, canvas, input), pulse: new Pulse(canvas), dragging: false };
  input.addEventListener('pointerdown', () => (s.dragging = true));
  addEventListener('pointerup', () => (s.dragging = false));
  input.addEventListener('input', () => Number.isFinite(audio.duration) && player.seek((input.value / 1000) * audio.duration));
  return s;
}

const seekA = makeSeek();
const seekB = makeSeek();
const pTitle = h('div', { class: 'p-title' });
const pArtist = h('div', { class: 'p-artist' });
const ring = ringSvg();
const bLike = btn('heart', 'Like this song', () => toggleLike(currentId()), 'ib like');
const nLike = btn('heart', 'Like this song', () => toggleLike(currentId()), 'ib like');
// "Add to a playlist", right next to the heart: the player bar (PC, and phone with the Performance layout) and the full-screen player. Same menu as the song menu.
const addToList = () => currentId() && pickPlaylist([currentId()]);
const bAdd = btn('listplus', 'Add to a playlist', addToList);
const nAdd = btn('listplus', 'Add to a playlist', addToList);
const tCur = h('span', { text: '0:00' });
const tDur = h('span', { text: '0:00' });
const bShuffle = btn('shuffle', 'Shuffle', () => player.toggleShuffle(), 'ib opt');
const bPrev = btn('prev', 'Previous song', () => player.prev(), 'ib opt');
const bPlay = btn('play', 'Play', () => player.toggle(), 'play-btn');
const bNext = btn('next', 'Next song', () => player.next());
const bRepeat = btn('repeat', 'Repeat', () => player.cycleRepeat(), 'ib opt');
const vol = h('input', { type: 'range', min: 0, max: 100, value: 100, 'aria-label': 'Volume', oninput: (e) => player.setVolume(e.target.value / 100) });

const $player = h(
  'section',
  { class: 'player', hidden: true, 'aria-label': 'Player' },
  h('button', { type: 'button', class: 'p-info', 'aria-label': 'Open the player', onclick: () => openNow(false) }, h('div', { class: 'cover' }), h('div', null, pTitle, pArtist)),
  h('div', { class: 'p-center' }, h('div', { class: 'p-ctl' }, bShuffle, bPrev, h('span', { class: 'ring' }, ring, bPlay), bNext, bRepeat), h('div', { class: 'p-seek' }, tCur, seekA.wrap, tDur)),
  h('div', { class: 'p-right' }, bLike, bAdd, icon('vol', 20), vol, btn('queue', 'Show the queue', () => openNow(true)))
);

const nTitle = h('h2', { class: 'now-title' });
const nArtist = h('p', { class: 'now-artist' });
const nErr = h('p', { class: 'now-err', role: 'status' });
const nCur = h('span', { text: '0:00' });
const nDur = h('span', { text: '0:00' });
let nCover = h('div', { class: 'cover now-cover' });
const nMain = h('div', { class: 'now-main' });
const nShuffle = btn('shuffle', 'Shuffle', () => player.toggleShuffle());
const nPrev = btn('prev', 'Previous song', () => player.prev(), 'ib', 28);
const nPlay = btn('play', 'Play', () => player.toggle(), 'play-btn big', 30);
const nNext = btn('next', 'Next song', () => player.next(), 'ib', 28);
const nRepeat = btn('repeat', 'Repeat', () => player.cycleRepeat());
const nClose = btn('chevron', 'Close the player', () => closeNow());
// Volume up and down. Where a page cannot change the volume (iPhone), the buttons on the side of the phone do it.
const nVol = canSetVolume ? volumeRow({ get: () => P.volume, set: (v) => player.setVolume(v), label: 'Volume' }) : null;
let showQueue = false;
const $now = h(
  'div',
  { class: 'now', hidden: true, role: 'dialog', 'aria-label': 'Now playing' },
  h('div', { class: 'now-top' }, nClose, h('span', { class: 'now-label', text: 'Now playing' }), h('div', { class: 'now-top-r' }, nLike, nAdd, btn('queue', 'Show or hide the queue', () => ((showQueue = !showQueue), paintNowMain())))),
  nMain,
  h(
    'div',
    { class: 'now-bottom' },
    nErr,
    seekB.wrap,
    h('div', { class: 'times' }, nCur, nDur),
    h('div', { class: 'now-ctl' }, nShuffle, nPrev, nPlay, nNext, nRepeat),
    nVol ? nVol.el : h('p', { class: 'hint now-vol-hint', text: 'To change the volume, use the volume buttons on the side of your phone.' })
  )
);

function paintNowMain() {
  if (!showQueue) return nMain.replaceChildren(nCover, h('div', { class: 'now-meta' }, nTitle, nArtist));
  // A queue of thousands of songs shows a window around the current one, so it opens fast on a slow phone.
  const from = Math.max(0, Math.min(P.index - 30, P.queue.length - 300));
  const to = Math.min(P.queue.length, from + 300);
  const rows = P.queue.slice(from, to).map((id, k) => {
    const i = from + k;
    const t = info(id);
    if (!t) return null;
    return h(
      'div',
      { class: 'row' + (i === P.index ? ' playing' : '') },
      h('button', { type: 'button', class: 'row-play', onclick: () => player.jump(i) }, cover(t), h('div', { class: 'row-text' }, h('div', { class: 'row-title', text: t.title }), h('div', { class: 'row-sub', text: t.artist || t.album || '' })))
    );
  });
  const hidden = P.queue.length - (to - from);
  nMain.replaceChildren(h('div', { class: 'now-queue' }, rows, hidden > 0 ? h('p', { class: 'hint', text: `${plural(hidden, 'more song')} in the queue` }) : null));
  nMain.querySelector('.playing')?.scrollIntoView({ block: 'center' });
}

function openNow(queue) {
  showQueue = !!queue;
  $now.hidden = false;
  paintNowMain();
  seekB.pulse.start();
  seekB.pulse.resize();
  nClose.focus();
}
function closeNow() {
  $now.hidden = true;
  seekB.pulse.stop();
}

let paintedId = null;
function paintPlayer() {
  const id = currentId();
  const t = current();
  $player.hidden = !t;
  if (!t) return;
  if (id !== paintedId) {
    paintedId = id;
    $player.querySelector('.p-info .cover').replaceWith(cover(t));
    pTitle.textContent = nTitle.textContent = t.title;
    pArtist.textContent = nArtist.textContent = t.artist || t.album || '';
    const c = cover(t, 'now-cover');
    nCover.replaceWith(c);
    nCover = c;
    seekA.pulse.setSeed(id);
    seekB.pulse.setSeed(id);
    document.title = `${t.title} - Offline Party Music`;
  }
  seekA.pulse.start();
  const liked = isLiked(id);
  for (const b of [bLike, nLike]) {
    b.classList.toggle('on', liked);
    b.replaceChildren(icon(liked ? 'heartfill' : 'heart', 22));
    b.setAttribute('aria-label', liked ? 'Unlike this song' : 'Like this song');
  }
  for (const b of [bPlay, nPlay]) {
    b.replaceChildren(icon(P.playing ? 'pause' : 'play', b === nPlay ? 30 : 22));
    b.setAttribute('aria-label', P.playing ? 'Pause' : 'Play');
  }
  for (const b of [bShuffle, nShuffle]) b.classList.toggle('on', P.shuffle);
  for (const b of [bRepeat, nRepeat]) {
    b.classList.toggle('on', P.repeat !== 'off');
    b.replaceChildren(icon(P.repeat === 'one' ? 'repeat1' : 'repeat', 22));
  }
  nErr.textContent = P.error ? 'This song is not available right now.' : '';
  vol.value = Math.round(P.volume * 100);
  nVol?.sync();
  if (!$now.hidden && showQueue) paintNowMain();
}

function paintTime() {
  const d = audio.duration;
  const c = audio.currentTime || 0;
  const ok = Number.isFinite(d) && d > 0;
  const frac = ok ? Math.min(1, c / d) : 0;
  ring.setPct(frac);
  tCur.textContent = nCur.textContent = fmtTime(c);
  tDur.textContent = nDur.textContent = fmtTime(ok ? d : current()?.d || 0);
  for (const s of [seekA, seekB]) if (!s.dragging) s.input.value = Math.round(frac * 1000);
}

// ---------- routing ----------

let cur = null;
const ROUTES = [
  [/^#\/home$/, () => H.viewHome(), 'home'],
  [/^#\/library$/, () => H.viewLibrary(), 'library'],
  [/^#\/recent$/, () => H.viewRecent(), 'library'],
  [/^#\/liked$/, () => H.viewLiked(), 'library'],
  [/^#\/songs$/, () => V.viewSongs(), 'library'],
  [/^#\/playlists$/, () => V.viewPlaylists(), 'library'],
  [/^#\/playlist\/([^/]+)$/, (m) => V.viewPlaylist(decodeURIComponent(m[1])), 'library'],
  [/^#\/settings$/, () => V.viewSettings(), 'settings'],
];

function go() {
  const hash = location.hash || '#/home';
  let v = null;
  let nav = 'home';
  for (const [re, make, n] of ROUTES) {
    const m = hash.match(re);
    if (m) {
      v = make(m);
      nav = n;
      break;
    }
  }
  if (!v) return location.replace('#/home');
  cur = v;
  title.textContent = v.title;
  back.hidden = !v.back;
  if (v.back) back.href = v.back;
  actions.replaceChildren(...v.actions, ...(v.selectable ? [selectBtn] : [])); // the small "Select" button (PC) is on every screen that lists songs
  view.replaceChildren(v.body);
  main.scrollTop = 0;
  for (const a of rail.querySelectorAll('[data-nav]')) {
    if (a.dataset.nav === nav) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  }
}

function updateMeter() {
  let bytes = 0;
  for (const t of state.tracks.values()) bytes += t.size || 0;
  meter.textContent = state.tracks.size ? `${plural(state.tracks.size, 'song')} on this device, ${fmtBytes(bytes)}` : 'No songs on this device yet';
}

const pending = new Set();
let raf = 0;
onChange((what) => {
  if (what === 'time') return paintTime();
  pending.add(what);
  cancelAnimationFrame(raf);
  raf = requestAnimationFrame(() => {
    const w = new Set(pending);
    pending.clear();
    if (w.has('player') || w.has('all') || w.has('likes')) paintPlayer();
    if (w.has('player') || w.has('all') || w.has('songs')) paintQueue();
    if (cur?.refresh) {
      cur.refresh(w);
      if (cur.getTitle) title.textContent = cur.getTitle();
    }
    if (w.has('songs') || w.has('all')) updateMeter();
  });
});

// ---------- keyboard, drag and drop, updates ----------

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t.closest?.('input, textarea, select, dialog')) return;
  if (e.key === 'Escape' && !$now.hidden) closeNow();
  else if (e.key === ' ' && !t.closest?.('button, a')) {
    e.preventDefault();
    player.toggle();
  } else if (e.key === 'ArrowRight') player.seek(audio.currentTime + 5);
  else if (e.key === 'ArrowLeft') player.seek(audio.currentTime - 5);
  else if (e.key === 'n' || e.key === 'N') player.next();
  else if (e.key === 'p' || e.key === 'P') player.prev();
});

async function filesFromDrop(dt) {
  const entries = [...dt.items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  const plain = [...dt.files];
  if (!entries.length) return plain;
  const out = [];
  const walk = async (en) => {
    if (en.isFile) out.push(await new Promise((res, rej) => en.file(res, rej)));
    else if (en.isDirectory) {
      const r = en.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => r.readEntries(res, rej));
        if (!batch.length) break;
        for (const x of batch) await walk(x);
      }
    }
  };
  for (const en of entries) await walk(en);
  return out;
}

let depth = 0;
let dropEl = null;
const hasFiles = (e) => e.dataTransfer?.types?.includes('Files');
addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  if (++depth === 1) document.body.append((dropEl = h('div', { class: 'drop', text: 'Drop music here to add it' })));
});
addEventListener('dragover', (e) => hasFiles(e) && e.preventDefault());
addEventListener('dragleave', () => {
  if (--depth <= 0) {
    depth = 0;
    dropEl?.remove();
  }
});
addEventListener('drop', async (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  depth = 0;
  dropEl?.remove();
  const files = await filesFromDrop(e.dataTransfer);
  if (files.length) addFilesFlow(files);
});

addEventListener('offline', () => toast('You are offline. Songs saved on this device still play.'));
addEventListener('online', () => toast('Back online'));

function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  if (!secure) return;
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => had && toast('The app was updated.', { action: 'Reload', onAction: () => location.reload(), ms: 12000 }));
  navigator.serviceWorker.register('sw.js').catch((e) => console.warn('Service worker failed', e));
  // Tell people once that the app is ready to open with no internet.
  if (!had && !state.settings.offlineSeen) {
    navigator.serviceWorker.ready
      .then(() => {
        setSettings({ offlineSeen: true });
        toast('Ready for offline. This app now opens with no internet.');
      })
      .catch(() => {});
  }
}

// ---------- start ----------

async function boot() {
  $app.replaceChildren(rail, main, $queue, $player, $now, selbar, selact, h('div', { id: 'toasts', class: 'toasts', role: 'status', 'aria-live': 'polite' }));
  try {
    await loadAll();
  } catch (e) {
    console.error(e);
    $app.replaceChildren(h('p', { class: 'nojs', text: fromFile ? 'This browser does not let a file on your computer save music. Please open Offline Party Music with Chrome or Edge.' : 'Your browser could not open its storage. Please use a normal window (not a private one) and reload.' }));
    document.body.classList.add('ready');
    return;
  }
  await loadLists().catch(() => {});
  await loadStats();
  startTracking();
  await player.restore();
  initInstall(() => emit('install'));
  addEventListener('hashchange', go);
  go();
  paintPlayer();
  paintQueue();
  paintTime();
  updateMeter();
  hideSplash();
  registerSW();
}

// The start screen stays until the short pulse of its logo is over (there is none with "reduce motion"), then it fades into Home.
function hideSplash() {
  const splash = document.getElementById('splash');
  const pulse = splash?.querySelector('.splash-logo')?.getAnimations?.().map((a) => a.finished) || [];
  Promise.race([Promise.allSettled(pulse), new Promise((done) => setTimeout(done, 1000))]).then(() => {
    document.body.classList.add('ready');
    paintBrowserBar();
    setTimeout(() => splash?.remove(), 400);
  });
}

boot();
