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

/** Title without "(feat. x)", "[Remastered]", "- Live" and similar noise. */
export function looseTitle(t) {
  let s = String(t ?? '');
  s = s.replace(/\s*[([{][^)\]}]*[)\]}]/g, ' ');
  s = s.replace(
    /\s+-\s+(?:\d{4}\s+)?(?:remaster(?:ed)?|live|mono|stereo|radio edit|single version|album version|bonus track|acoustic|demo|remix|version|edit|deluxe)\b.*$/i,
    ''
  );
  s = s.replace(/\s+(?:feat\.?|ft\.?|featuring)\s.+$/i, '');
  return norm(s) || norm(t);
}

/** Splits "A feat. B, C & D" into normalised names. */
export function artistKeys(s) {
  return String(s ?? '')
    .split(/\s*(?:;|,|&|\/|\+|\bfeat\.?\s|\bft\.?\s|\bfeaturing\b|\bwith\b|\bx\b|\band\b)\s*/i)
    .map(norm)
    .filter(Boolean);
}

export function artistsOverlap(a, b) {
  for (const x of a) {
    for (const y of b) {
      if (x === y) return true;
      if (x.length >= 4 && y.length >= 4 && (x.includes(y) || y.includes(x))) return true;
    }
  }
  return false;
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

export function fmtTime(sec) {
  let s = Number.isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function fmtDuration(sec) {
  const min = Math.round((sec || 0) / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return `${h} h ${min % 60} min`;
}

export function fmtBytes(n) {
  n = Number(n) || 0;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  const v = i === 0 || n >= 100 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${v} ${units[i]}`;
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

/** Runs fn over items with at most `limit` running at once. */
export async function mapLimit(items, limit, fn) {
  let next = 0;
  const out = new Array(items.length);
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

export function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64urlDecode(s) {
  s = String(s).replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  const bin = atob(s);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Percent-encodes each part of a relative path, leaving "/" alone. */
export const encodePath = (p) => String(p).split('/').map(encodeURIComponent).join('/');
