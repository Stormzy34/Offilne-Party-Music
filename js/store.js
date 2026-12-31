// App data: songs saved on this device, playlists and settings.
// Everything is kept in memory for fast screens and mirrored to IndexedDB (see db.js).

import * as db from './db.js';
import { readTags, guessFromPath } from './tags.js';
import { makeTrackId, coverKeyOf, isAudioName, mimeFor, uid } from './util.js';

export const state = {
  tracks: new Map(), // id -> record of a song stored on this device
  covers: new Map(), // coverKey -> small JPEG data URL
  playlists: [], //     { id, name, ids: [], made, cover? }  (cover: your own photo, a small JPEG data URL)
  settings: {},
  ready: false,
};

const listeners = new Set();
export const onChange = (fn) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
export function emit(what = 'all') {
  for (const fn of listeners) {
    try {
      fn(what);
    } catch (e) {
      console.error(e);
    }
  }
}

export async function loadAll() {
  const [saved, covers, playlists, settings] = await Promise.all([
    db.savedAll(),
    db.coversAll(),
    db.kvGet('playlists'),
    db.kvGet('settings'),
  ]);
  for (const r of saved) state.tracks.set(r.id, r);
  for (const [k, v] of covers) state.covers.set(k, v);
  state.playlists = Array.isArray(playlists) ? playlists : [];
  state.settings = { ...(settings || {}) };
  forgetOldFeatures(settings);
  state.ready = true;
}

/**
 * Older versions also kept the address and key of a friend's shared library, a copy of its song list, the address used
 * for playlist links, a "not found" list on playlists, and the links of the removed "Play a link" screen. Those features
 * are gone, so their leftovers are removed once.
 * Songs that were saved on this device from a shared library stay: they are ordinary songs now.
 */
const OLD_SETTINGS = ['libUrl', 'libKey', 'appUrl', 'onlineLinks'];
function forgetOldFeatures(saved) {
  for (const k of OLD_SETTINGS) delete state.settings[k];
  if (OLD_SETTINGS.some((k) => saved && k in saved)) {
    db.kvUpdate('settings', (s) => {
      const next = { ...(s || {}) };
      for (const k of OLD_SETTINGS) delete next[k];
      return next;
    }).catch(() => {});
  }
  if (state.playlists.some((p) => p && 'wanted' in p)) {
    for (const p of state.playlists) delete p.wanted;
    db.kvSet('playlists', state.playlists).catch(() => {});
  }
  db.kvGet('catalog').then((c) => c && db.kvDel('catalog')).catch(() => {});
}

export const isFull = (e) => e?.name === 'QuotaExceededError' || /quota|full/i.test(String(e?.message || ''));

export async function setSettings(patch) {
  state.settings = { ...state.settings, ...patch };
  await db.kvSet('settings', state.settings);
  emit('settings');
}

// ---------- songs ----------

export const songs = () => [...state.tracks.values()];

/** The record of a song saved on this device, or null. */
export const info = (id) => state.tracks.get(id) || null;

export function coverOf(rec) {
  if (!rec) return '';
  return state.covers.get(rec.coverKey || coverKeyOf(rec)) || '';
}

/** Cover image bytes -> small square JPEG data URL (so lists stay light). */
export async function pictureToDataUrl(pic, size = 192) {
  try {
    const bmp = await createImageBitmap(new Blob([pic.data], { type: pic.mime }));
    const side = Math.min(bmp.width, bmp.height);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, size, size);
    bmp.close?.();
    return c.toDataURL('image/jpeg', 0.82);
  } catch {
    return '';
  }
}

/** Length of a song in seconds, measured by the browser (used when the file has no length tag). */
export function probeDuration(blob) {
  return new Promise((resolve) => {
    const a = new Audio();
    const url = URL.createObjectURL(blob);
    let timer;
    const done = (v) => {
      clearTimeout(timer);
      a.onloadedmetadata = a.onerror = null;
      a.removeAttribute('src');
      a.load();
      URL.revokeObjectURL(url);
      resolve(v);
    };
    timer = setTimeout(() => done(0), 5000);
    a.preload = 'metadata';
    a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : 0);
    a.onerror = () => done(0);
    a.src = url;
  });
}

async function recordFromFile(file) {
  const t = await readTags(file);
  const g = guessFromPath(file.name, file.webkitRelativePath || file.name);
  const title = t.title || g.title || file.name;
  const artist = t.artist || g.artist || '';
  const album = t.album || g.album || '';
  const rec = {
    id: makeTrackId(artist, album, title),
    title,
    artist,
    album,
    albumArtist: t.albumArtist || '',
    track: t.track || g.n || 0,
    year: t.year || 0,
    d: t.duration || (await probeDuration(file)),
    size: file.size,
    mime: file.type || mimeFor(file.name),
    added: Date.now(),
    from: 'device',
  };
  rec.coverKey = coverKeyOf(rec);
  return { rec, picture: t.picture };
}

/** Stores one song (and its cover) on this device. */
export async function storeSong(rec, blob, picture) {
  if (picture && !state.covers.has(rec.coverKey)) {
    const url = await pictureToDataUrl(picture);
    if (url) {
      await db.coverPut(rec.coverKey, url);
      state.covers.set(rec.coverKey, url);
    }
  }
  await db.savePut(rec, blob);
  state.tracks.set(rec.id, rec);
}

/** Adds music files picked from this device. Returns counts and the ids of every song found. */
export async function addFiles(files, onProgress = () => {}) {
  const list = [...files].filter((f) => isAudioName(f.name));
  const out = { added: 0, duplicates: 0, skipped: files.length - list.length, failed: 0, ids: [] };
  for (let i = 0; i < list.length; i++) {
    onProgress(i, list.length, list[i].name);
    try {
      const { rec, picture } = await recordFromFile(list[i]);
      out.ids.push(rec.id);
      if (state.tracks.has(rec.id)) {
        out.duplicates++;
        continue;
      }
      await storeSong(rec, list[i], picture);
      out.added++;
    } catch (e) {
      if (isFull(e)) {
        emit('songs');
        throw e;
      }
      out.failed++;
    }
  }
  onProgress(list.length, list.length, '');
  emit('songs');
  return out;
}

export async function removeSongs(ids) {
  ids = ids.filter((id) => state.tracks.has(id));
  if (!ids.length) return;
  await db.saveDelete(ids);
  for (const id of ids) state.tracks.delete(id);
  emit('songs');
}

// ---------- playlists ----------

const persistPlaylists = () => {
  const saved = db.kvSet('playlists', state.playlists);
  saved.catch(console.error);
  emit('playlists');
  return saved; // (only a photo waits for this: it is the one thing big enough to meet a full device)
};

export const playlistById = (id) => state.playlists.find((p) => p.id === id);

export function newPlaylist(name, ids = []) {
  const p = { id: uid('p'), name: String(name || '').trim() || 'New playlist', ids: [...new Set(ids)], made: Date.now() };
  state.playlists.unshift(p);
  persistPlaylists();
  return p;
}

export function patchPlaylist(id, patch) {
  const p = playlistById(id);
  if (!p) return;
  Object.assign(p, patch);
  persistPlaylists();
}

/**
 * Puts your own photo on a playlist ('' takes it off). It is kept on the playlist itself, so it is saved, kept offline and deleted with it.
 * Gives back false when this device has no room left, and then the playlist keeps the picture it had.
 */
export async function setPlaylistCover(id, data) {
  const p = playlistById(id);
  if (!p) return false;
  const before = p.cover;
  const put = (value) => (value ? (p.cover = value) : delete p.cover);
  put(data);
  try {
    await persistPlaylists();
    return true;
  } catch {
    put(before);
    emit('playlists');
    return false;
  }
}

export function deletePlaylist(id) {
  state.playlists = state.playlists.filter((p) => p.id !== id);
  persistPlaylists();
}

export function addToPlaylist(id, ids) {
  const p = playlistById(id);
  if (!p) return 0;
  const before = p.ids.length;
  p.ids = [...new Set([...p.ids, ...ids])];
  persistPlaylists();
  return p.ids.length - before;
}


/**
 * Puts the songs of a playlist in a new order and saves it at once (the same "playlists" record as every other playlist change).
 * `order` holds the songs you see on the screen, in the order you want. A song that is still in the playlist but is not on this device any more
 * (so you do not see it) keeps its own place: the songs you see only trade places with each other. A song is never lost or doubled.
 * Returns false when nothing moved.
 */
export function reorderPlaylist(id, order) {
  const p = playlistById(id);
  if (!p) return false;
  const have = new Set(p.ids);
  const want = order.filter((x) => have.has(x)); // (a song that a very old version put in twice stays twice)
  const wanted = new Set(want);
  const places = [];
  p.ids.forEach((x, i) => wanted.has(x) && places.push(i));
  let next;
  if (places.length === want.length) {
    next = p.ids.slice();
    places.forEach((at, k) => (next[at] = want[k]));
  } else {
    // the screen and the playlist do not agree (the playlist changed while you dragged): every song stays as often as it is in the playlist, the ones you ordered first
    const left = new Map();
    for (const x of p.ids) left.set(x, (left.get(x) || 0) + 1);
    next = [];
    for (const x of [...want, ...p.ids]) if (left.get(x) > 0) (next.push(x), left.set(x, left.get(x) - 1));
  }
  if (next.length === p.ids.length && next.every((x, i) => x === p.ids[i])) return false;
  p.ids = next;
  persistPlaylists();
  return true;
}

export function removeFromPlaylist(id, songId) {
  const p = playlistById(id);
  if (!p) return;
  p.ids = p.ids.filter((x) => x !== songId);
  persistPlaylists();
}

// ---------- storage ----------

export async function storageInfo() {
  let usage = 0;
  let quota = 0;
  let persisted = false;
  try {
    const e = await navigator.storage.estimate();
    usage = e.usage || 0;
    quota = e.quota || 0;
  } catch {}
  try {
    persisted = await navigator.storage.persisted();
  } catch {}
  let songBytes = 0;
  for (const t of state.tracks.values()) songBytes += t.size || 0;
  return { usage, quota, persisted, songBytes, count: state.tracks.size };
}

export async function keepStorage() {
  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function wipeAll() {
  await db.clearEverything();
  state.tracks.clear();
  state.covers.clear();
  state.playlists = [];
  await db.kvSet('settings', state.settings);
  emit('all');
}
