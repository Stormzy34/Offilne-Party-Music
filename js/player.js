// The player: one <audio> element, a queue, shuffle/repeat, lock-screen controls and wave levels.
//
// Music that keeps playing when the screen locks or the app goes to the background (Android Chrome, iPhone Safari and Chrome):
//   - There is ONE <audio> element for the whole life of the app. A song change only sets a new src on it. A phone lets
//     an element that was started by a tap start the next song by itself, a brand new element it would block.
//   - The next saved song is read from the device while the current one plays (prepareNext). When a song ends, the next
//     one starts in the same moment, with nothing to wait for (a locked iPhone can freeze the page right after a song ends).
//   - The sound goes straight from the <audio> element to the phone. On phones it is NOT routed through Web Audio,
//     because Android and iOS can mute Web Audio when the screen is off.
//   - The lock screen / notification gets title, artist, cover, the playing or paused state, the position, and the buttons
//     play, pause, previous and next (+ the seek bar). Nothing is registered for "skip 10 s": on an iPhone those buttons
//     would replace previous and next.
//   - Nothing in the app pauses or removes the <audio> when the page is hidden (visibilitychange, pagehide).

import * as db from './db.js';
import { state, emit, coverOf, info } from './store.js';
import { shuffled } from './util.js';
import { notePlayed } from './likes.js';
import { ICON_BIG } from './assets.js';

const audio = new Audio();
audio.preload = 'auto';
audio.crossOrigin = 'anonymous';
export const el = audio;

// iPhones and iPads do not let a page change the volume: only the buttons on the side work there.
export const canSetVolume = (() => {
  try {
    const probe = new Audio();
    probe.volume = 0.5;
    return probe.volume === 0.5;
  } catch {
    return false;
  }
})();

export const P = { queue: [], base: [], index: -1, shuffle: false, repeat: 'off', playing: false, loading: false, error: '', volume: 1 };

const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
// A phone or tablet (also when the browser says "desktop site"): Android or iOS.
export const MOBILE = IOS || /Android|Mobile/i.test(navigator.userAgent) || navigator.userAgentData?.mobile === true || navigator.userAgentData?.platform === 'Android';
let objUrl = '';
let token = 0;
let fails = 0;
let ctx = null;
let analyser = null;
let bins = null;

export const currentId = () => P.queue[P.index] || null;
export const current = () => info(currentId());
export const hasQueue = () => P.queue.length > 0;

function ensureAudioContext() {
  if (MOBILE) return; // phones can mute Web Audio when the screen locks, so the sound is not routed through it there and the wave is simulated
  try {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      ctx = new AC();
      const src = ctx.createMediaElementSource(audio);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      src.connect(analyser);
      analyser.connect(ctx.destination);
      bins = new Uint8Array(analyser.frequencyBinCount);
    }
    if (ctx.state === 'suspended') ctx.resume();
  } catch {
    ctx = analyser = null;
  }
}

/** n numbers from 0 to 1 describing the sound right now, or null when it can't be measured. */
export function levels(n) {
  if (!analyser || !P.playing) return null;
  analyser.getByteFrequencyData(bins);
  const out = new Array(n);
  const top = Math.floor(bins.length * 0.8);
  for (let i = 0; i < n; i++) {
    const a = Math.floor(Math.pow(i / n, 1.6) * top);
    const b = Math.max(a + 1, Math.floor(Math.pow((i + 1) / n, 1.6) * top));
    let m = 0;
    for (let j = a; j < b; j++) m = Math.max(m, bins[j]);
    out[i] = m / 255;
  }
  return out;
}

// ---------- lock screen / notification (Media Session) ----------

const session = 'mediaSession' in navigator ? navigator.mediaSession : null;

/** Title, artist, album and cover of the song, for the lock screen. Without a cover of its own the song shows the app icon. */
function setMeta(t) {
  if (!session) return;
  if (!t) {
    try {
      session.metadata = null;
    } catch {}
    return;
  }
  const base = { title: t.title || '', artist: t.artist || '', album: t.album || '' };
  const cover = coverOf(t); // a small JPEG (data address) when the file has a picture
  const artwork = cover
    ? [192, 512].map((n) => ({ src: cover, sizes: `${n}x${n}`, type: 'image/jpeg' }))
    : [{ src: new URL(ICON_BIG, location.href).href, sizes: '512x512', type: 'image/png' }];
  try {
    session.metadata = new MediaMetadata({ ...base, artwork });
  } catch {
    try {
      session.metadata = new MediaMetadata(base); // a bad picture must never take the title away
    } catch {}
  }
}

/** Tells the lock screen what is happening: playing, paused, or nothing loaded. */
function syncSession() {
  if (!session) return;
  try {
    session.playbackState = !audio.src || audio.src === location.href ? 'none' : audio.paused ? 'paused' : 'playing';
  } catch {}
}

let lastPos = 0;
/** Tells the lock screen how long the song is and where it is now (the seek bar). Cleared while a new song loads. */
function syncPosition(force = false) {
  if (!session?.setPositionState) return;
  const now = Date.now();
  if (!force && now - lastPos < 1000) return;
  lastPos = now;
  const d = audio.duration;
  try {
    if (!Number.isFinite(d) || d <= 0) session.setPositionState();
    else session.setPositionState({ duration: d, position: Math.min(Math.max(audio.currentTime || 0, 0), d), playbackRate: audio.playbackRate || 1 });
  } catch {}
}

// ---------- the next song, ready before it is needed ----------

let ahead = null; //    { id, url }: the next saved song, already read from the device
let aheadToken = 0; //  changes whenever what was being read is no longer wanted

/** The place in the queue that plays after this song ends by itself (-1: the queue is over, or the same song repeats). */
function indexAfter() {
  if (!P.queue.length || P.repeat === 'one') return -1;
  const i = P.index + 1;
  if (i < P.queue.length) return i;
  return P.repeat === 'all' ? 0 : -1;
}

function dropAhead() {
  aheadToken++;
  if (ahead) URL.revokeObjectURL(ahead.url);
  ahead = null;
}

/** Reads the next saved song from the device now, while there is time, so that it can start the moment this one ends. */
async function prepareNext() {
  const i = indexAfter();
  const id = i < 0 ? '' : P.queue[i];
  if (!id || !state.tracks.has(id)) return dropAhead();
  if (ahead?.id === id) return;
  dropAhead();
  const mine = aheadToken;
  try {
    const blob = await db.audioGet(id);
    if (mine === aheadToken && blob) ahead = { id, url: URL.createObjectURL(blob) }; // not if the queue changed meanwhile
  } catch {}
}

let saveTimer;
function saveQueue() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const { queue, base, index, shuffle, repeat, volume } = P;
    db.kvSet('queue', { queue, base, index, shuffle, repeat, volume }).catch(() => {});
  }, 400);
}

async function load(i, autoplay = true) {
  if (i < 0 || i >= P.queue.length) return;
  P.index = i;
  const id = P.queue[i];
  const t = info(id);
  const mine = ++token;
  P.loading = true;
  P.error = '';
  emit('player');
  let src = '';
  try {
    if (ahead && ahead.id === id) {
      // Already read from the device while the song before was playing: no waiting, so this song starts in this very moment.
      src = ahead.url;
      ahead = null;
    } else if (state.tracks.has(id)) {
      const blob = await db.audioGet(id);
      if (mine !== token) return;
      if (!blob) throw new Error('unavailable');
      src = URL.createObjectURL(blob);
    } else throw new Error('unavailable');
  } catch (e) {
    if (mine !== token) return;
    P.loading = false;
    P.playing = false;
    P.error = 'unavailable';
    syncSession();
    emit('player');
    if (autoplay && ++fails < P.queue.length) setTimeout(() => mine === token && next(true), 500);
    return;
  }
  if (objUrl) URL.revokeObjectURL(objUrl);
  objUrl = src.startsWith('blob:') ? src : '';
  audio.dataset.trackId = id; // which song this sound is (the listening counter reads it)
  audio.src = src;
  setMeta(t);
  syncPosition(true); // the length of the song before must not stay on the lock screen
  if (autoplay) {
    notePlayed(id);
    ensureAudioContext();
    try {
      await audio.play();
    } catch (e) {
      if (e.name !== 'AbortError') P.playing = false;
    }
  }
  if (mine !== token) return;
  P.loading = false;
  emit('player');
  saveQueue();
}

export function playIds(ids, startId, { shuffle } = {}) {
  if (!ids.length) return;
  if (shuffle !== undefined) P.shuffle = shuffle;
  const start = ids.includes(startId) ? startId : P.shuffle ? shuffled(ids)[0] : ids[0];
  P.base = [...ids];
  P.queue = P.shuffle ? [start, ...shuffled(ids.filter((x) => x !== start))] : [...ids];
  fails = 0;
  load(P.queue.indexOf(start), true);
}

export function next(auto = false) {
  if (!P.queue.length) return;
  let i = P.index + 1;
  if (i >= P.queue.length) {
    if (P.repeat === 'all' || !auto) i = 0;
    else {
      audio.pause();
      audio.currentTime = 0;
      return;
    }
  }
  load(i, !auto || P.playing || true);
}

export function prev() {
  if (!P.queue.length) return;
  if (audio.currentTime > 3) {
    audio.currentTime = 0;
    return;
  }
  load(P.index > 0 ? P.index - 1 : P.repeat === 'all' ? P.queue.length - 1 : 0, true);
}

/** Plays (and loads the song again when nothing is loaded or it failed). The lock screen's "play" button uses this, so it can never pause by mistake. */
export function resume() {
  if (!P.queue.length) return;
  if (!audio.src || P.error) {
    fails = 0;
    load(Math.max(0, P.index), true);
    return;
  }
  if (audio.paused) {
    ensureAudioContext();
    audio.play().catch(() => {});
  }
}

export function toggle() {
  if (!P.queue.length) return;
  if (audio.paused || !audio.src || P.error) resume();
  else audio.pause();
}

export const seek = (sec) => {
  if (Number.isFinite(sec)) audio.currentTime = Math.max(0, sec);
};
export function setVolume(v) {
  P.volume = Math.min(1, Math.max(0, v));
  audio.volume = P.volume;
  emit('player');
  saveQueue();
}

export function toggleShuffle() {
  P.shuffle = !P.shuffle;
  const id = currentId();
  if (P.shuffle) P.queue = id ? [id, ...shuffled(P.queue.filter((x) => x !== id))] : shuffled(P.queue);
  else P.queue = [...P.base];
  P.index = Math.max(0, P.queue.indexOf(id));
  emit('player');
  saveQueue();
  prepareNext();
}

export function cycleRepeat() {
  P.repeat = P.repeat === 'off' ? 'all' : P.repeat === 'all' ? 'one' : 'off';
  emit('player');
  saveQueue();
  prepareNext();
}

export function addNext(ids) {
  if (!P.queue.length) return playIds(ids);
  const id = currentId();
  P.queue.splice(P.index + 1, 0, ...ids);
  P.base.splice(Math.max(0, P.base.indexOf(id)) + 1, 0, ...ids);
  emit('player');
  saveQueue();
  prepareNext();
}

export function addEnd(ids) {
  if (!P.queue.length) return playIds(ids);
  P.queue.push(...ids);
  P.base.push(...ids);
  emit('player');
  saveQueue();
  prepareNext();
}

export function jump(i) {
  fails = 0;
  load(i, true);
}

/** Puts back what was playing last time, paused. */
export async function restore() {
  try {
    const q = await db.kvGet('queue');
    if (!q || !Array.isArray(q.queue) || !q.queue.length) return;
    Object.assign(P, { queue: q.queue, base: q.base || q.queue, index: Math.min(q.index ?? 0, q.queue.length - 1), shuffle: !!q.shuffle, repeat: q.repeat || 'off', volume: q.volume ?? 1 });
    audio.volume = P.volume;
    setMeta(current());
    syncSession();
    emit('player');
  } catch {}
}

// ---------- the one <audio> element: its events ----------

audio.addEventListener('play', () => {
  P.playing = true;
  P.error = '';
  syncSession();
  emit('player');
});
audio.addEventListener('playing', () => {
  fails = 0;
  P.loading = false;
  syncSession();
  syncPosition(true);
  emit('player');
  prepareNext(); // read the next saved song now, while this one plays
});
audio.addEventListener('pause', () => {
  P.playing = false;
  if (!audio.ended) syncSession(); // at the end of a song the "ended" handler decides (the next song may start at once)
  syncPosition(true);
  emit('player');
});
audio.addEventListener('waiting', () => ((P.loading = true), emit('player')));
audio.addEventListener('ended', () => {
  // This runs in the same moment the song ends. The next song is started right here: nothing is awaited before play().
  if (P.repeat === 'one') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } else next(true);
  if (!P.loading) syncSession(); // the queue is over: the lock screen shows "paused"
});
audio.addEventListener('error', () => {
  if (!audio.src || audio.src === location.href) return;
  P.playing = false;
  P.loading = false;
  P.error = 'unavailable';
  syncSession();
  emit('player');
  if (++fails < P.queue.length) setTimeout(() => next(true), 600);
});
audio.addEventListener('loadedmetadata', () => syncPosition(true));
audio.addEventListener('durationchange', () => (emit('time'), syncPosition(true)));
audio.addEventListener('seeked', () => syncPosition(true));
audio.addEventListener('ratechange', () => syncPosition(true));
audio.addEventListener('timeupdate', () => {
  emit('time');
  syncPosition(); // at most once a second
});

// Hidden page, locked screen, app switch: the music goes on. Nothing here pauses it or removes the <audio>.
// When the page is shown again, the lock screen and the screen are made to agree with what is really playing.
function comeBack() {
  syncSession();
  syncPosition(true);
  emit('player');
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && comeBack());
addEventListener('pageshow', comeBack);

// The buttons of the lock screen / notification. Only these: "skip 10 seconds" is left out on purpose,
// because an iPhone shows those buttons INSTEAD of previous and next when they are registered.
if (session) {
  const set = (name, fn) => {
    try {
      session.setActionHandler(name, fn);
    } catch {}
  };
  set('play', () => resume());
  set('pause', () => audio.pause());
  set('previoustrack', () => prev());
  set('nexttrack', () => next());
  set('seekto', (d) => {
    if (d.fastSeek && 'fastSeek' in audio) audio.fastSeek(d.seekTime);
    else seek(d.seekTime);
    syncPosition(true);
  });
}
