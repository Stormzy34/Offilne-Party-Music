// Listening time: the maths only. No screen and no storage in here, so it can be tested on its own.
//
// "Listening time" is time that a song was really playing. Time while it is paused, while it loads, while
// someone jumps ahead in the song, and time while the app is simply open adds nothing.

/** Stats in memory: the total, and one record per song (id -> { ms, last, title, artist }). Times are in milliseconds. */
export const emptyStats = () => ({ ms: 0, songs: new Map() });

const pos = (x) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0);
const txt = (x) => (typeof x === 'string' ? x.slice(0, 200) : '');

/** What is saved on the device: plain lists only ([id, ms, last, title, artist] for every song). */
export function toStored(s) {
  return { v: 1, ms: Math.round(s.ms), songs: [...s.songs].map(([id, r]) => [id, Math.round(r.ms), r.last, r.title, r.artist]) };
}

/** Stats read from the device, made safe: bad entries are dropped, numbers must make sense. */
export function fromStored(raw) {
  const s = emptyStats();
  if (!raw || typeof raw !== 'object') return s;
  s.ms = pos(raw.ms);
  for (const e of Array.isArray(raw.songs) ? raw.songs : []) {
    if (!Array.isArray(e) || typeof e[0] !== 'string' || !e[0]) continue;
    const ms = pos(e[1]);
    if (!ms) continue;
    s.songs.set(e[0], { ms, last: pos(e[2]), title: txt(e[3]), artist: txt(e[4]) });
  }
  return s;
}

/** Adds listening time to a stats object (in place). */
export function addTime(s, id, ms, meta = {}, now = Date.now()) {
  if (!id || !(ms > 0)) return;
  s.ms += ms;
  let r = s.songs.get(id);
  if (!r) s.songs.set(id, (r = { ms: 0, last: 0, title: '', artist: '' }));
  r.ms += ms;
  r.last = now;
  if (meta?.title) r.title = txt(meta.title);
  if (meta?.artist != null) r.artist = txt(meta.artist);
}

/** Puts a delta (time collected since the last save) on top of stats read from the device. Changes and returns `base`. */
export function applyDelta(base, delta) {
  base.ms += delta.ms;
  for (const [id, d] of delta.songs) {
    const r = base.songs.get(id);
    if (!r) base.songs.set(id, { ...d });
    else {
      r.ms += d.ms;
      r.last = Math.max(r.last, d.last);
      if (d.title) r.title = d.title;
      if (d.artist != null) r.artist = d.artist;
    }
  }
  return base;
}

/** A very long history keeps the songs with the most time (so what is saved stays small). */
export function prune(s, max = 3000, keep = 2000) {
  if (s.songs.size <= max) return s;
  const top = [...s.songs].sort((a, b) => b[1].ms - a[1].ms).slice(0, keep);
  s.songs = new Map(top);
  return s;
}

/**
 * The songs with the most listening time, best first. Only the time counts, never the number of plays.
 * Equal time: the song played most recently first, then by title. `has(id)` leaves out songs that cannot be played now.
 */
export function rankSongs(s, { limit = 5, has = () => true } = {}) {
  const all = [];
  for (const [id, r] of s.songs) if (r.ms > 0 && has(id)) all.push({ id, ms: r.ms, last: r.last, title: r.title, artist: r.artist });
  all.sort((a, b) => b.ms - a.ms || b.last - a.last || (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) || (a.id < b.id ? -1 : 1));
  return all.slice(0, limit);
}

/**
 * How many seconds of listening one look at the player is worth.
 *   mediaSec: how far the song moved since the last look
 *   wallSec:  how much real time went by
 *   rate:     playback speed (1 = normal)
 * A song that really plays moves about as far as the clock does. A jump ahead (a seek) moves it much further,
 * and a jump back or a stall moves it by nothing or less: those add nothing.
 */
export function counted(mediaSec, wallSec, rate = 1) {
  if (!(mediaSec > 0) || !(wallSec >= 0)) return 0;
  return mediaSec <= wallSec * (rate > 0 ? rate : 1) + 0.6 ? mediaSec : 0;
}

// ---------- words ----------

export const wholeMinutes = (ms) => Math.floor(Math.max(0, ms) / 60000);
/** "145 mins", "1 min", "0 mins" */
export const minsText = (ms) => {
  const m = wholeMinutes(ms);
  return `${m} ${m === 1 ? 'min' : 'mins'}`;
};
/** Seconds after the whole minutes: 0 to 59. */
export const secsPart = (ms) => Math.floor((Math.max(0, ms) % 60000) / 1000);
/** Time for one song in a list: "45 s", "12 min 05 s", "1 h 12 min". */
export function listenText(ms) {
  const s = Math.floor(Math.max(0, ms) / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ${String(s % 60).padStart(2, '0')} s`;
  return `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')} min`;
}
