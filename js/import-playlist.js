// Turns a playlist list (a CSV exported from Spotify, a list read from a playlist link, or pasted text)
// into songs from your own library. It never looks anything up online and never copies any audio:
// it only matches names against the songs you already have.

import { norm, looseTitle, artistKeys, artistsOverlap } from './util.js';

/** Small CSV parser: quotes, escaped quotes, line breaks inside quotes, , ; or tab separators. */
export function parseCSV(text) {
  text = String(text).replace(/^﻿/, '');
  const firstLine = text.split(/\r?\n/, 1)[0] || '';
  const delim = [',', ';', '\t']
    .map((d) => [d, firstLine.split(d).length])
    .sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += c;
    } else if (c === '"') quoted = true;
    else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (c !== '\r') field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.length > 1 || (r[0] ?? '').trim() !== '');
}

const TITLE_COLS = ['track name', 'song name', 'title', 'song', 'track', 'name'];
const ARTIST_COLS = ['artist name s', 'artist names', 'artist name', 'artists', 'artist s', 'artist', 'performer'];

/** Reads a Spotify-style CSV (for example from Exportify) or any CSV with title + artist columns. */
export function itemsFromCSV(rows) {
  if (!rows.length) return [];
  const head = rows[0].map((h) => norm(h));
  const find = (names) => {
    for (const n of names) {
      const i = head.indexOf(n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const iT = find(TITLE_COLS);
  if (iT < 0) return [];
  const iA = find(ARTIST_COLS);
  const iAl = find(['album name', 'album']);
  const iD = find(['duration ms', 'duration']);
  const items = [];
  for (const r of rows.slice(1)) {
    const title = (r[iT] || '').trim();
    if (!title) continue;
    const artists = iA >= 0 ? (r[iA] || '').split(/\s*[;,]\s*/).map((s) => s.trim()).filter(Boolean) : [];
    const dur = iD >= 0 ? Number(r[iD]) : 0;
    items.push({
      title,
      artists,
      album: iAl >= 0 ? (r[iAl] || '').trim() : '',
      durationMs: dur > 1000 ? dur : 0, // seconds-style durations are ignored
    });
  }
  return items;
}

/** Reads pasted lines such as "Artist - Title" or "Title by Artist". */
export function itemsFromText(text) {
  const items = [];
  for (let line of String(text).split(/\r?\n/)) {
    line = line.trim().replace(/^(?:\d{1,3}[.)]|[-*•])\s+/, '');
    if (!line || /^https?:\/\//i.test(line) || line.length > 300) continue;
    const by = line.match(/^(.+?)\s+by\s+(.+)$/i);
    const dash = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (dash) {
      // Most people write "Artist - Title"; we also try the other order if that finds nothing.
      items.push({
        title: dash[2].trim(),
        artists: [dash[1].trim()],
        alt: { title: dash[1].trim(), artists: [dash[2].trim()] },
      });
    } else if (by) items.push({ title: by[1].trim(), artists: [by[2].trim()] });
    else items.push({ title: line, artists: [] });
  }
  return items;
}

/** Which site a link to a PLAYLIST or ALBUM is from: 'spotify', 'youtube', or ''. */
function playlistLink(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 500) return '';
  if (/^spotify:(?:playlist|album):[0-9A-Za-z]{22}$/.test(s)) return 'spotify';
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const host = u.hostname.toLowerCase();
  if (host === 'open.spotify.com') return /\/(?:playlist|album)\/[0-9A-Za-z]{22}(?:\/|$)/.test(u.pathname) ? 'spotify' : '';
  if (/^(?:www\.|m\.|music\.)?youtube\.com$|^youtu\.be$/.test(host)) {
    const list = u.searchParams.get('list') || '';
    return /^[\w-]{10,80}$/.test(list) && !list.startsWith('RD') ? 'youtube' : ''; // a "Mix" (RD...) is made up on the fly and cannot be read
  }
  return '';
}

/** 'spotify' or 'youtube' when the text is a link to ONE song or video (not a playlist). '' for anything else. */
export function singleSongLink(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 500) return '';
  if (/^spotify:track:[0-9A-Za-z]{22}$/.test(s)) return 'spotify';
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return '';
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
  const host = u.hostname.toLowerCase();
  if (host === 'open.spotify.com') return /\/track\/[0-9A-Za-z]{22}(?:\/|$)/.test(u.pathname) ? 'spotify' : '';
  if (/^(?:www\.|m\.|music\.)?youtube\.com$/.test(host)) return /^[\w-]{11}$/.test(u.searchParams.get('v') || '') || /^\/(?:shorts|embed|live)\/[\w-]{11}(?:\/|$)/.test(u.pathname) ? 'youtube' : '';
  if (host === 'youtu.be') return /^\/[\w-]{11}(?:\/|$)/.test(u.pathname) ? 'youtube' : '';
  return '';
}

/** Which site a link to a playlist, album, song or video is from: 'spotify', 'youtube', or '' when it is neither. */
/**
 * Reads a Spotify or YouTube link well enough to PLAY it with that site's own embedded player (online only).
 * Only strictly checked ids are used to build the addresses, so they can only ever point to youtube.com or open.spotify.com.
 * Returns { site, kind, key, label, embed, open, oembed, height } or null when the text is not a link we can play.
 *   site: 'youtube' or 'spotify'. kind: 'video' or 'playlist' (YouTube); 'track', 'album', 'playlist', 'artist', 'episode' or 'show' (Spotify).
 */
export function parseOnline(text) {
  const s = String(text || '').trim();
  if (!s || s.length > 500) return null;
  const KINDS = 'track|album|playlist|artist|episode|show';
  const spotify = (kind, id) => {
    const open = `https://open.spotify.com/${kind}/${id}`;
    return {
      site: 'spotify',
      kind,
      key: `spotify:${kind}:${id}`,
      label: { track: 'Spotify song', album: 'Spotify album', playlist: 'Spotify playlist', artist: 'Spotify artist', episode: 'Spotify episode', show: 'Spotify show' }[kind],
      embed: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
      open,
      oembed: 'https://open.spotify.com/oembed?url=' + encodeURIComponent(open),
      height: kind === 'track' || kind === 'episode' ? 152 : 352,
    };
  };
  let m = s.match(new RegExp(`^spotify:(${KINDS}):([0-9A-Za-z]{22})$`));
  if (m) return spotify(m[1], m[2]);
  let u;
  try {
    u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.toLowerCase();

  if (host === 'open.spotify.com') {
    const parts = u.pathname.split('/').filter(Boolean);
    let i = 0;
    if (/^intl-[a-z]{2}(?:-[A-Za-z]{2,4})?$/.test(parts[0] || '')) i++; // open.spotify.com/intl-gr/track/ID
    if (parts[i] === 'embed') i++;
    const kind = parts[i] || '';
    const id = parts[i + 1] || '';
    return new RegExp(`^(?:${KINDS})$`).test(kind) && /^[0-9A-Za-z]{22}$/.test(id) ? spotify(kind, id) : null;
  }

  if (/^(?:www\.|m\.|music\.)?youtube\.com$/.test(host) || host === 'youtu.be') {
    const segs = u.pathname.split('/').filter(Boolean);
    let vid = '';
    if (host === 'youtu.be') vid = segs[0] || '';
    else if (segs[0] === 'watch') vid = u.searchParams.get('v') || '';
    else if (/^(?:shorts|embed|live|v)$/.test(segs[0] || '')) vid = segs[1] || '';
    if (!/^[\w-]{11}$/.test(vid)) vid = '';
    let list = u.searchParams.get('list') || '';
    if (!/^[\w-]{10,80}$/.test(list) || list.startsWith('RD')) list = ''; // a "Mix" (RD...) is made up on the fly and cannot be embedded
    if (!vid && !list) return null;
    const play = 'autoplay=1&playsinline=1&rel=0';
    if (list) {
      const playlistUrl = `https://www.youtube.com/playlist?list=${list}`;
      return {
        site: 'youtube',
        kind: 'playlist',
        key: `youtube:playlist:${list}`,
        label: 'YouTube playlist',
        embed: vid ? `https://www.youtube.com/embed/${vid}?list=${list}&${play}` : `https://www.youtube.com/embed/videoseries?list=${list}&${play}`,
        open: vid ? `https://www.youtube.com/watch?v=${vid}&list=${list}` : playlistUrl,
        oembed: 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(playlistUrl),
        height: 0,
      };
    }
    const watch = `https://www.youtube.com/watch?v=${vid}`;
    return {
      site: 'youtube',
      kind: 'video',
      key: `youtube:video:${vid}`,
      label: 'YouTube video',
      embed: `https://www.youtube.com/embed/${vid}?${play}`,
      open: watch,
      oembed: 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(watch),
      height: 0,
    };
  }
  return null;
}

export const detectLink = (text) => playlistLink(text) || singleSongLink(text);

// "Song (Official Video)", "Song [Lyrics]", "Song | Artist Official" -> "Song"
const VIDEO_NOISE = /\s*[(\[{][^)\]}]*\b(?:official|lyrics?|lyric video|audio|video|visuali[sz]er|music video|hd|hq|4k|m\/v|mv|video oficial|videoclip)\b[^)\]}]*[)\]}]/gi;

export function cleanVideoTitle(title) {
  return String(title || '')
    .replace(VIDEO_NOISE, '')
    .replace(/\s*[|｜].*$/, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * YouTube gives video titles and channel names, not song data. This makes the best guess:
 * "Artist - Song" titles are split, and a channel named "Artist - Topic" or "ArtistVEVO" is trusted as the artist.
 * When the artist is unclear the song is only matched if its title is unique in your music, so a wrong song is never added.
 */
export function itemsFromYouTube(list) {
  const out = [];
  for (const v of list || []) {
    const title = cleanVideoTitle(v?.title);
    if (!title) continue;
    const rawChannel = String(v?.channel || '').trim();
    const strong = /\s-\s*Topic$|VEVO$/i.test(rawChannel);
    const channel = rawChannel.replace(/\s*-\s*Topic$/i, '').replace(/\s*VEVO$/i, '').trim();
    const chan = strong && channel ? [channel] : [];
    const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
    if (dash) {
      const a = dash[1].trim();
      const b = dash[2].trim();
      out.push({ title: b, artists: [a, ...chan], alt: { title: a, artists: [b, ...chan] } });
    } else out.push({ title, artists: chan });
  }
  return out;
}

/** Drops songs that appear twice in a list (same title and artists). */
export function dedupeItems(items) {
  const seen = new Set();
  const out = [];
  for (const w of items) {
    const key = norm(w.title) + '|' + norm((w.artists || []).join(' '));
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(w);
  }
  return out;
}

/**
 * Finds each wanted song in `tracks` (objects with title, artist, album, d).
 * A song only matches when the title AND an artist agree, so a wrong song is never added.
 * Returns { found: [{ want, track }], missing: [want] }.
 */
export function matchItems(items, tracks) {
  const index = new Map();
  for (const t of tracks) {
    t._lk ??= looseTitle(t.title);
    t._tk ??= norm(t.title);
    t._ak ??= artistKeys(`${t.artist} ; ${t.albumArtist || ''}`);
    const list = index.get(t._lk);
    if (list) list.push(t);
    else index.set(t._lk, [t]);
  }

  const best = (w) => {
    const cands = index.get(looseTitle(w.title)) || [];
    const wantArtists = (w.artists || []).flatMap(artistKeys);
    let pick = null;
    let top = 0;
    for (const t of cands) {
      let score = 1;
      if (wantArtists.length) {
        if (!artistsOverlap(wantArtists, t._ak)) continue;
        score += 4;
      } else if (cands.length > 1) continue; // no artist given and several songs share the title: don't guess
      if (t._tk === norm(w.title)) score += 2;
      if (w.album && norm(t.album) === norm(w.album)) score += 1;
      if (w.durationMs && t.d && Math.abs(t.d - w.durationMs / 1000) <= 3) score += 1;
      if (score > top) {
        top = score;
        pick = t;
      }
    }
    return pick;
  };

  const found = [];
  const missing = [];
  const seen = new Set();
  for (const w of items) {
    const t = best(w) || (w.alt && best(w.alt));
    if (!t) missing.push(w);
    else if (!seen.has(t.id)) {
      seen.add(t.id);
      found.push({ want: w, track: t });
    }
  }
  return { found, missing };
}
