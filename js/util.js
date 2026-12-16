// Small helpers used across the app.
// Nothing in this file touches the DOM, so it can be unit-tested in Node.

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** 53-bit string hash (cyrb53). */
export function cyrb53(str, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** Short 8-character id (48 bits) made from any string. */
export function shortHash(str) {
  let n = cyrb53(String(str)) % 281474976710656;
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += B64[n % 64];
    n = Math.floor(n / 64);
  }
  return out;
}

const MARKS = /\p{M}+/gu;
const NOT_WORD = /[^\p{L}\p{N}]+/gu;

/** Lower-case, accent-free text for matching ("Σούρουπο" -> "σουρουπο"). */
export function norm(s) {
  return String(s ?? '')
    .normalize('NFKD')
    .replace(MARKS, '')
    .toLowerCase()
    .replace(/ς/g, 'σ')
    .replace(/ß/g, 'ss')
    .replace(/&/g, ' and ')
    .replace(NOT_WORD, ' ')
    .trim();
}

export function primaryArtist(s) {
  return String(s ?? '')
    .split(/\s*(?:;|,|&|\/|\+|\bfeat\.?\s|\bft\.?\s|\bfeaturing\b)\s*/i)[0]
    .trim();
}

/** Stable id for a song, built from its tags (so the same song gets the same id on every device). */
export function makeTrackId(artist, album, title) {
  return shortHash(norm(artist) + '|' + norm(album) + '|' + norm(title));
}

/** Albums are grouped by album name + album artist. Songs without an album are grouped per artist. */
export function albumKeyOf(t) {
  if (!t.album) return 'single-' + shortHash(norm(primaryArtist(t.artist)));
  return shortHash(norm(t.albumArtist || primaryArtist(t.artist)) + '|' + norm(t.album));
}

/** Cover art is shared per album; a song without an album keeps its own cover. */
export function coverKeyOf(t) {
  return t.album ? albumKeyOf(t) : 't' + (t.id || makeTrackId(t.artist, '', t.title));
}

// ---------- numbers: ONE format for each kind, on every screen ----------
//   counts     "0 songs", "1 song", "34 songs", "1,234 songs"
//   times      "0:00", "3:45", "59:59", "1:02:03"      (m:ss, and h:mm:ss from one hour on; seconds always have two digits)
//   sizes      "512 B", "19.3 MB", "10.7 GB"            (B without a decimal; KB, MB, GB and TB always with one decimal)
// The digits themselves are drawn with equal widths (css/app.css: the OPM Digits fonts), so these numbers do not jiggle when they change.

const COUNT = new Intl.NumberFormat('en-US');
const whole = (n) => Math.max(0, Math.round(Number(n) || 0));

/** 1234 -> "1,234" */
export const fmtCount = (n) => COUNT.format(whole(n));

/** plural(1, 'song') -> "1 song", plural(1234, 'song') -> "1,234 songs" */
export const plural = (n, word) => `${fmtCount(n)} ${word}${whole(n) === 1 ? '' : 's'}`;

/** A time in seconds as m:ss, or h:mm:ss from one hour on. */
export function fmtTime(sec) {
  let s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** A size in bytes: "512 B", "19.3 MB", "10.7 GB" (1000 bytes to the KB, like phones and Windows Explorer show it). */
export function fmtBytes(n) {
  n = Math.max(0, Number(n) || 0);
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  // 999.96 KB would show as "1000.0 KB": it moves up to "1.0 MB" instead
  while (i < units.length - 1 && (i === 0 ? n >= 1000 : Math.round(n * 10) / 10 >= 1000)) {
    n /= 1000;
    i++;
  }
  return i === 0 ? `${Math.round(n)} B` : `${n.toFixed(1)} ${units[i]}`;
}

export const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function uid(prefix = '') {
  return prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

export function debounce(fn, ms) {
  let t;
  return (...a) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function shuffled(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const extOf = (name) => (String(name).match(/\.([A-Za-z0-9]+)$/)?.[1] || '').toLowerCase();

const MIME = {
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  m4b: 'audio/mp4',
  mp4: 'audio/mp4',
  aac: 'audio/aac',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/ogg',
  wav: 'audio/wav',
  weba: 'audio/webm',
};
export const mimeFor = (name) => MIME[extOf(name)] || '';
export const isAudioName = (name) => extOf(name) in MIME && extOf(name) !== 'mp4';
