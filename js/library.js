// The shared library: a list of songs on a friend's PC (library.json) that can be played
// over the internet or saved onto this device, one playlist at a time.

import * as db from './db.js';
import { state, emit, storeSong, isFull, keepStorage } from './store.js';
import { makeTrackId, coverKeyOf, mapLimit } from './util.js';
import { readTags } from './tags.js';
import { fromFile } from './install.js';
import { itemsFromYouTube } from './import-playlist.js';

// status: idle | loading | ready | offline (showing the last copy) | locked (wrong/missing key) | none (no library here)
// import: the playlist links the sharing program can read, for example 'spotify' and 'youtube'
export const lib = { status: 'idle', name: '', index: new Map(), playlists: [], import: new Set() };

export function baseUrl() {
  const s = (state.settings.libUrl || '').trim();
  const u = s ? new URL(s, location.href) : new URL('./', location.href);
  u.search = '';
  u.hash = '';
  return u.href.endsWith('/') ? u.href : u.href + '/';
}
const keyQuery = () => (state.settings.libKey ? '?k=' + encodeURIComponent(state.settings.libKey) : '');
export const urlFor = (entry) => new URL(entry.url, baseUrl()).href + keyQuery();

function ingest(cat) {
  lib.name = cat.name || 'Shared music';
  lib.import = new Set(Array.isArray(cat.features?.import) ? cat.features.import.filter((x) => typeof x === 'string') : []);
  lib.index = new Map();
  const byLibId = new Map();
  for (const t of cat.tracks || []) {
    const e = { ...t, id: makeTrackId(t.artist, t.album, t.title), libId: t.id, d: Number(t.duration) || 0 };
    byLibId.set(t.id, e);
    if (!lib.index.has(e.id)) lib.index.set(e.id, e);
  }
  lib.playlists = (cat.playlists || []).map((p) => ({
    id: p.id,
    name: p.name,
    ids: [...new Set((p.tracks || []).map((i) => byLibId.get(i)?.id).filter(Boolean))],
  }));
}

export async function loadCatalog() {
  // A page opened from a file has no library of its own. Only a pasted link can connect it.
  if (fromFile && !(state.settings.libUrl || '').trim()) {
    lib.status = 'none';
    emit('lib');
    return lib.status;
  }
  lib.status = 'loading';
  emit('lib');
  let cached = null;
  try {
    cached = await db.kvGet('catalog');
  } catch {}
  let status = 'none';
  try {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 9000);
    const res = await fetch(baseUrl() + 'library.json' + keyQuery(), { cache: 'no-store', signal: ctl.signal });
    clearTimeout(timer);
    if (res.status === 403) status = 'locked';
    else if (res.ok) {
      const cat = await res.json();
      if (!cat || !Array.isArray(cat.tracks)) throw new Error('not a library');
      ingest(cat);
      db.kvSet('catalog', cat).catch(() => {});
      lib.status = 'ready';
      emit('lib');
      return lib.status;
    }
  } catch {
    status = cached ? 'offline' : 'none';
  }
  if (cached) {
    ingest(cached);
    if (status === 'none') status = 'offline';
  }
  lib.status = status;
  emit('lib');
  return status;
}

/** Disconnect: forget the shared library's list. Songs already saved on this device stay. */
export async function forgetLibrary() {
  lib.index = new Map();
  lib.playlists = [];
  lib.import = new Set();
  lib.name = '';
  lib.status = 'none';
  try {
    await db.kvDel('catalog');
  } catch {}
  emit('lib');
}

// ---------- reading a Spotify or YouTube playlist link (through the sharing program) ----------

/** '' when a link of this kind can be read right now, otherwise a plain sentence saying why not. */
export function linkProblem(kind) {
  if (lib.status === 'ready') {
    if (!lib.import.size) return 'This sharing program cannot read links yet. Ask your friend to update it, or use a file or the song names below.';
    if (kind && !lib.import.has(kind)) {
      return kind === 'youtube'
        ? 'The sharing program has no YouTube key yet. Ask your friend to add one (the guide explains how), or use a file or the song names below.'
        : 'The sharing program cannot read Spotify links. Use a file or the song names below.';
    }
    return '';
  }
  if (lib.status === 'loading') return 'Connecting to the shared library. Try again in a moment.';
  if (lib.status === 'offline' || lib.status === 'locked') return 'Not connected to the shared library right now. Check your internet, or ask your friend for a new link.';
  return 'Reading a link needs the sharing program on a PC (the folder “Share music with friends”). Do not have it? Type the song names or choose a file below. That works with no setup.';
}

/** Asks the sharing program to read a playlist, song or video link. Resolves with { name, source, items, note, single } or throws an Error with a plain message. */
export async function readLink(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 40000);
  let res;
  try {
    res = await fetch(baseUrl() + 'import?url=' + encodeURIComponent(url) + (state.settings.libKey ? '&k=' + encodeURIComponent(state.settings.libKey) : ''), { cache: 'no-store', signal: ctl.signal });
  } catch {
    throw new Error('Could not reach the shared library. Check your internet and try again.');
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 403) throw new Error('The library link was not accepted. Ask your friend for a new one.');
  let j = null;
  try {
    j = await res.json();
  } catch {}
  if (!res.ok || !j?.ok) throw new Error(j?.message || 'Could not read that link.');
  const raw = Array.isArray(j.items) ? j.items : [];
  const items =
    j.source === 'youtube'
      ? itemsFromYouTube(raw)
      : raw
          .map((x) => ({ title: String(x?.title || '').trim(), artists: (Array.isArray(x?.artists) ? x.artists : []).map((a) => String(a).trim()).filter(Boolean), album: String(x?.album || '') }))
          .filter((x) => x.title);
  return { name: String(j.name || '').trim(), source: j.source, items, note: String(j.note || ''), single: !!j.single };
}

/** Info about a song, whether it is saved on this device or only in the shared library. */
export const info = (id) => state.tracks.get(id) || lib.index.get(id) || null;
export const isSaved = (id) => state.tracks.has(id);
export const pending = (ids) => ids.filter((id) => !state.tracks.has(id) && lib.index.has(id));
export const sizeOf = (ids) => ids.reduce((n, id) => n + (lib.index.get(id)?.size || 0), 0);

// ---------- saving songs onto this device ----------

export const dl = { running: false, done: 0, total: 0, bytes: 0, totalBytes: 0, current: '', error: '', failed: 0, ctl: null, label: '' };
let lastEmit = 0;
const tick = (force) => {
  const now = Date.now();
  if (force || now - lastEmit > 150) {
    lastEmit = now;
    emit('dl');
  }
};

async function fetchOne(e) {
  const res = await fetch(urlFor(e), { signal: dl.ctl.signal });
  if (!res.ok) throw new Error('http ' + res.status);
  const parts = [];
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      dl.bytes += value.length;
      tick();
    }
  } else {
    const b = await res.blob();
    parts.push(b);
    dl.bytes += b.size;
  }
  const blob = new Blob(parts, { type: e.mime || res.headers.get('content-type') || '' });
  const rec = {
    id: e.id,
    title: e.title,
    artist: e.artist,
    album: e.album,
    albumArtist: e.albumArtist || '',
    track: e.track || 0,
    year: e.year || 0,
    d: e.d,
    size: blob.size,
    mime: blob.type,
    added: Date.now(),
    from: 'library',
  };
  rec.coverKey = coverKeyOf(rec);
  let picture = null;
  if (!state.covers.has(rec.coverKey)) {
    try {
      picture = (await readTags(blob)).picture;
    } catch {}
  }
  await storeSong(rec, blob, picture);
}

/** Saves the given songs (skipping ones already on this device) two at a time. */
export async function saveOffline(ids, label = '') {
  if (dl.running) return;
  const todo = pending(ids);
  if (!todo.length) return;
  Object.assign(dl, { running: true, done: 0, total: todo.length, bytes: 0, totalBytes: sizeOf(todo), current: '', error: '', failed: 0, stopped: false, label, ctl: new AbortController() });
  tick(true);
  try {
    await mapLimit(todo, 2, async (id) => {
      if (dl.ctl.signal.aborted) return;
      const e = lib.index.get(id);
      dl.current = e.title;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          await fetchOne(e);
          dl.done++;
          emit('songs');
          tick(true);
          return;
        } catch (err) {
          if (dl.ctl.signal.aborted) return;
          if (isFull(err)) {
            dl.ctl.abort();
            throw err;
          }
          if (attempt) {
            dl.failed++;
            dl.done++;
            tick(true);
          }
        }
      }
    });
  } catch (err) {
    dl.error = isFull(err) ? 'full' : 'error';
  }
  dl.running = false;
  dl.ctl = null;
  tick(true);
  keepStorage();
}

export const stopSaving = () => {
  dl.stopped = true;
  dl.ctl?.abort();
};

/** Songs that no playlist you made needs any more (safe to delete from this device). */
export function removable(ids) {
  const keep = new Set(state.playlists.flatMap((p) => p.ids));
  return ids.filter((id) => state.tracks.has(id) && !keep.has(id));
}
