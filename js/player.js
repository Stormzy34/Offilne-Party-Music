// The player: one <audio> element, a queue, shuffle/repeat, lock-screen controls and wave levels.

import * as db from './db.js';
import { state, emit, coverOf } from './store.js';
import { info, urlFor } from './library.js';
import { shuffled } from './util.js';
import { notePlayed } from './likes.js';
import { ICON_BIG } from './assets.js';

const audio = new Audio();
audio.preload = 'auto';
audio.crossOrigin = 'anonymous';
export const el = audio;

export const P = { queue: [], base: [], index: -1, shuffle: false, repeat: 'off', playing: false, loading: false, error: '', volume: 1 };

const IOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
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
  if (IOS) return; // iOS can pause Web Audio in the background, so the wave is simulated there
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

function setMeta(t) {
  if (!('mediaSession' in navigator) || !t) return;
  const cover = coverOf(t);
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: t.title || '',
      artist: t.artist || '',
      album: t.album || '',
      artwork: cover
        ? [{ src: cover, sizes: '192x192', type: 'image/jpeg' }]
        : [{ src: new URL(ICON_BIG, location.href).href, sizes: '512x512', type: 'image/png' }],
    });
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
    if (state.tracks.has(id)) {
      const blob = await db.audioGet(id);
      if (mine !== token) return;
      if (!blob) throw new Error('unavailable');
      src = URL.createObjectURL(blob);
    } else if (t?.url) {
      if (!navigator.onLine) throw new Error('offline');
      src = urlFor(t);
    } else throw new Error('unavailable');
  } catch (e) {
    if (mine !== token) return;
    P.loading = false;
    P.playing = false;
    P.error = e.message === 'offline' ? 'offline' : 'unavailable';
    emit('player');
    if (autoplay && ++fails < P.queue.length) setTimeout(() => mine === token && next(true), 500);
    return;
  }
  if (objUrl) URL.revokeObjectURL(objUrl);
  objUrl = src.startsWith('blob:') ? src : '';
  audio.src = src;
  setMeta(t);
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

export function toggle() {
  if (!P.queue.length) return;
  if (!audio.src || P.error) {
    fails = 0;
    load(Math.max(0, P.index), true);
    return;
  }
  if (audio.paused) {
    ensureAudioContext();
    audio.play().catch(() => {});
  } else audio.pause();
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
}

export function cycleRepeat() {
  P.repeat = P.repeat === 'off' ? 'all' : P.repeat === 'all' ? 'one' : 'off';
  emit('player');
  saveQueue();
}

export function addNext(ids) {
  if (!P.queue.length) return playIds(ids);
  const id = currentId();
  P.queue.splice(P.index + 1, 0, ...ids);
  P.base.splice(Math.max(0, P.base.indexOf(id)) + 1, 0, ...ids);
  emit('player');
  saveQueue();
}

export function addEnd(ids) {
  if (!P.queue.length) return playIds(ids);
  P.queue.push(...ids);
  P.base.push(...ids);
  emit('player');
  saveQueue();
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
    emit('player');
  } catch {}
}

audio.addEventListener('play', () => ((P.playing = true), (P.error = ''), emit('player')));
audio.addEventListener('playing', () => ((fails = 0), (P.loading = false), emit('player')));
audio.addEventListener('pause', () => ((P.playing = false), emit('player')));
audio.addEventListener('waiting', () => ((P.loading = true), emit('player')));
audio.addEventListener('ended', () => {
  if (P.repeat === 'one') {
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } else next(true);
});
audio.addEventListener('error', () => {
  if (!audio.src || audio.src === location.href) return;
  P.playing = false;
  P.loading = false;
  P.error = navigator.onLine ? 'unavailable' : 'offline';
  emit('player');
  if (++fails < P.queue.length) setTimeout(() => next(true), 600);
});
audio.addEventListener('durationchange', () => emit('time'));
let lastPos = 0;
audio.addEventListener('timeupdate', () => {
  emit('time');
  const now = Date.now();
  if (now - lastPos > 1000 && 'mediaSession' in navigator && Number.isFinite(audio.duration) && audio.duration > 0) {
    lastPos = now;
    try {
      navigator.mediaSession.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate });
    } catch {}
  }
});

if ('mediaSession' in navigator) {
  const set = (name, fn) => {
    try {
      navigator.mediaSession.setActionHandler(name, fn);
    } catch {}
  };
  set('play', () => toggle());
  set('pause', () => audio.pause());
  set('previoustrack', () => prev());
  set('nexttrack', () => next());
  set('seekto', (d) => seek(d.seekTime));
  set('seekbackward', (d) => seek(audio.currentTime - (d.seekOffset || 10)));
  set('seekforward', (d) => seek(audio.currentTime + (d.seekOffset || 10)));
}
