// Listening time, kept on this device (in the app's own database). Nothing is sent anywhere.
//
// While the app's own player is really playing a song, that time is added to the song and to the total.
// The player is watched through its <audio> element:
//   - the song counts only while the sound runs: a paused song, a song that is still loading and an app that is
//     just open add nothing;
//   - a jump ahead or back in the song adds nothing (see counted() in stats-core.js);
//   - Spotify and YouTube links ("Play a link") play inside Spotify's and YouTube's own players. The app cannot
//     see them, so they are not counted.

import * as db from './db.js';
import { emit, info } from './store.js';
import { el as audio } from './player.js';
import { emptyStats, fromStored, toStored, addTime, applyDelta, prune, rankSongs, counted } from './stats-core.js';

let S = emptyStats(); //    everything we know: what is saved, and what is not saved yet
let pend = emptyStats(); //  only what happened since the last save
let saving = null;
let saveTimer = 0;

export async function loadStats() {
  try {
    S = fromStored(await db.kvGet('stats'));
  } catch {
    S = emptyStats();
  }
  pend = emptyStats();
}

/** Total listening time in milliseconds. */
export const totalMs = () => S.ms;

/** The songs listened to the longest that can be played now (the ones saved on this device). */
export const topSongs = (n = 5) => rankSongs(S, { limit: n, has: (id) => !!info(id) });

/** True while a song is really playing and being counted. */
export const isCounting = () => ref.on && !audio.paused && !audio.ended;

/** Forget everything (used by "Remove all music"). */
export async function resetStats() {
  S = emptyStats();
  pend = emptyStats();
  clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    await db.kvDel('stats');
  } catch {}
  emit('stats');
}

// ---------- saving ----------

function scheduleSave() {
  if (!saveTimer) saveTimer = setTimeout(save, 5000);
}

/** Saves what happened since the last save. The saved value is read and changed in one step, so a second open window loses nothing. */
export function save() {
  clearTimeout(saveTimer);
  saveTimer = 0;
  if (saving) return saving.then(save); // a save is running: when it is done, save what came in meanwhile
  if (!pend.ms) return Promise.resolve();
  const mine = pend;
  pend = emptyStats();
  saving = db
    .kvUpdate('stats', (cur) => toStored(prune(applyDelta(fromStored(cur), mine))))
    .then((stored) => {
      S = applyDelta(fromStored(stored), pend); // what is saved (maybe also by another window) plus what came in meanwhile
      emit('stats');
    })
    .catch(() => {
      pend = applyDelta(mine, pend); // try again later: nothing is lost
      scheduleSave();
    })
    .finally(() => {
      saving = null;
      if (pend.ms) scheduleSave();
    });
  return saving;
}

// ---------- telling the screens (a few times a second, so the seconds on the screen follow the real seconds) ----------

const PING_MS = 250;
let lastPing = 0;
let pingTimer = 0;
function ping() {
  const wait = PING_MS - (performance.now() - lastPing);
  if (wait <= 0) {
    lastPing = performance.now();
    emit('stats');
  } else if (!pingTimer) {
    pingTimer = setTimeout(() => {
      pingTimer = 0;
      lastPing = performance.now();
      emit('stats');
    }, wait);
  }
}

// ---------- watching the player ----------

const ref = { id: '', t: 0, at: 0, on: false }; // where the song was at the last look: which song, how far in, what time it was, and is it playing

function add(id, sec) {
  const meta = info(id);
  const now = Date.now();
  addTime(S, id, sec * 1000, meta, now);
  addTime(pend, id, sec * 1000, meta, now);
  scheduleSave();
  ping();
}

/** One look at the player: counts how far the song moved since the last look, when that looks like real playing. */
function look(last = false) {
  const now = performance.now();
  const t = audio.currentTime || 0;
  const id = audio.dataset.trackId || '';
  if (ref.on && id && id === ref.id && (last || !audio.paused)) {
    const sec = counted(t - ref.t, (now - ref.at) / 1000, audio.playbackRate || 1);
    if (sec > 0) add(id, sec);
  }
  ref.id = id;
  ref.t = t;
  ref.at = now;
}

function stopped() {
  look(true);
  ref.on = false;
  clearInterval(clock);
  clock = 0;
  save();
  emit('stats'); // right away: the screen should stop saying "Counting now" at once
}

let clock = 0;
let started = false;

/** Starts watching the player. Call once, after loadStats(). */
export function startTracking() {
  if (started) return;
  started = true;
  audio.addEventListener('playing', () => {
    ref.id = audio.dataset.trackId || '';
    ref.t = audio.currentTime || 0;
    ref.at = performance.now();
    ref.on = true;
    clock ||= setInterval(() => look(), 1000); // a background page may get fewer timeupdate events: this keeps counting
    ping();
  });
  audio.addEventListener('timeupdate', () => look());
  audio.addEventListener('pause', stopped);
  audio.addEventListener('ended', stopped);
  audio.addEventListener('error', stopped);
  audio.addEventListener('loadstart', () => {
    // a new song: the old one is over, and the new one counts only after it starts to play
    ref.id = audio.dataset.trackId || '';
    ref.t = 0;
    ref.at = performance.now();
    ref.on = false;
  });
  audio.addEventListener('seeking', () => {
    ref.t = audio.currentTime || 0;
    ref.at = performance.now();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      look();
      save();
    }
  });
  addEventListener('pagehide', () => {
    look();
    save();
  });
}
