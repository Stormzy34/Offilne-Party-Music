// Reads song info (title, artist, album, cover picture, length) from audio files.
// Supports MP3 (ID3v1/v2), M4A/AAC (MP4), FLAC, Ogg Vorbis/Opus and WAV. No libraries.
// Works with any Blob/File: it only uses blob.size and blob.slice(a, b).arrayBuffer().

const decoder = (label, fatal = false) => {
  try {
    return new TextDecoder(label, { fatal });
  } catch {
    return null;
  }
};
const LATIN1 = decoder('windows-1252') || decoder('iso-8859-1');
const UTF8 = decoder('utf-8');
const UTF8_STRICT = decoder('utf-8', true);
const UTF16LE = decoder('utf-16le');
const UTF16BE = decoder('utf-16be');

const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u32le = (b, o) => ((b[o + 3] << 24) | (b[o + 2] << 16) | (b[o + 1] << 8) | b[o]) >>> 0;
const u24 = (b, o) => (b[o] << 16) | (b[o + 1] << 8) | b[o + 2];
const synchsafe = (b, o) => (b[o] << 21) | (b[o + 1] << 14) | (b[o + 2] << 7) | b[o + 3];
const ascii = (b, o, n) => {
  let s = '';
  for (let i = 0; i < n && o + i < b.length; i++) s += String.fromCharCode(b[o + i]);
  return s;
};

async function bytes(blob, start, len) {
  if (start >= blob.size || len <= 0) return new Uint8Array(0);
  return new Uint8Array(await blob.slice(start, Math.min(blob.size, start + len)).arrayBuffer());
}

function concat(parts) {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function sniffImage(d) {
  if (d[0] === 0xff && d[1] === 0xd8) return 'image/jpeg';
  if (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) return 'image/png';
  if (d[0] === 0x47 && d[1] === 0x49 && d[2] === 0x46) return 'image/gif';
  if (ascii(d, 0, 4) === 'RIFF' && ascii(d, 8, 4) === 'WEBP') return 'image/webp';
  return '';
}
const toPicture = (data) => {
  const mime = sniffImage(data);
  return mime && data.length > 64 ? { mime, data } : null;
};

// ---------- text decoding ----------

function decodeLatinOrUtf8(b) {
  let high = false;
  for (let i = 0; i < b.length; i++) {
    if (b[i] >= 0x80) {
      high = true;
      break;
    }
  }
  const latin = () => (LATIN1 ? LATIN1.decode(b) : ascii(b, 0, b.length));
  if (!high) return latin();
  // Many taggers write UTF-8 but label it "Latin-1". Valid UTF-8 is a strong sign that's what it is.
  try {
    return UTF8_STRICT.decode(b);
  } catch {
    return latin();
  }
}

function decodeID3Text(b, enc) {
  let s;
  if (enc === 1) {
    if (b[0] === 0xfe && b[1] === 0xff) s = UTF16BE.decode(b.subarray(2));
    else if (b[0] === 0xff && b[1] === 0xfe) s = UTF16LE.decode(b.subarray(2));
    else s = UTF16LE.decode(b);
  } else if (enc === 2) s = UTF16BE.decode(b);
  else if (enc === 3) s = UTF8.decode(b);
  else s = decodeLatinOrUtf8(b);
  return s.replace(/^﻿/, '').replace(/\u0000+$/, '').replace(/\u0000/g, '; ').trim();
}

// ---------- ID3 (MP3) ----------

function unsync(b) {
  const out = new Uint8Array(b.length);
  let j = 0;
  for (let i = 0; i < b.length; i++) {
    out[j++] = b[i];
    if (b[i] === 0xff && b[i + 1] === 0x00) i++;
  }
  return out.subarray(0, j);
}

const validNext = (buf, pos) => pos >= buf.length || buf[pos] === 0 || /^[A-Z0-9]{4}$/.test(ascii(buf, pos, 4));

function parseAPIC(d, v22) {
  let p = 0;
  const enc = d[p++];
  if (v22) p += 3;
  else {
    const e = d.indexOf(0, p);
    if (e < 0) return null;
    p = e + 1;
  }
  const type = d[p++];
  if (enc === 1 || enc === 2) {
    while (p + 1 < d.length && !(d[p] === 0 && d[p + 1] === 0)) p += 2;
    p += 2;
  } else {
    while (p < d.length && d[p] !== 0) p++;
    p++;
  }
  const pic = toPicture(d.subarray(p));
  return pic && { ...pic, type };
}

const ID3_TEXT = {
  TIT2: 'title', TT2: 'title',
  TPE1: 'artist', TP1: 'artist',
  TALB: 'album', TAL: 'album',
  TPE2: 'albumArtist', TP2: 'albumArtist',
  TRCK: 'track', TRK: 'track',
  TPOS: 'disc', TPA: 'disc',
  TYER: 'year', TYE: 'year', TDRC: 'year', TDRL: 'year',
};

async function readID3v2(blob) {
  const head = await bytes(blob, 0, 10);
  if (head.length < 10 || ascii(head, 0, 3) !== 'ID3') return null;
  const ver = head[3];
  const flags = head[5];
  const size = synchsafe(head, 6);
  if (ver < 2 || ver > 4) return null;
  let buf = await bytes(blob, 10, Math.min(size, 24 * 1024 * 1024));
  if (ver < 4 && flags & 0x80) buf = unsync(buf);
  let p = 0;
  if (flags & 0x40 && ver >= 3) p = ver === 4 ? synchsafe(buf, 0) : u32(buf, 0) + 4;

  const tags = {};
  let picture = null;
  const idLen = ver === 2 ? 3 : 4;
  const hdrLen = ver === 2 ? 6 : 10;
  while (p + hdrLen <= buf.length) {
    if (buf[p] === 0) break;
    const id = ascii(buf, p, idLen);
    if (!/^[A-Z0-9]+$/.test(id)) break;
    let fsize;
    if (ver === 2) fsize = u24(buf, p + 3);
    else if (ver === 3) fsize = u32(buf, p + 4);
    else {
      fsize = synchsafe(buf, p + 4);
      if (!validNext(buf, p + 10 + fsize)) {
        const alt = u32(buf, p + 4); // some old taggers write plain sizes in v2.4
        if (validNext(buf, p + 10 + alt)) fsize = alt;
      }
    }
    const f1 = ver === 2 ? 0 : buf[p + 8];
    const f2 = ver === 2 ? 0 : buf[p + 9];
    let data = buf.subarray(p + hdrLen, p + hdrLen + fsize);
    p += hdrLen + fsize;
    if (fsize <= 0) continue;

    let skip = false;
    if (ver === 3) {
      if (f2 & 0xc0) skip = true; // compressed or encrypted
      else if (f2 & 0x20) data = data.subarray(1);
    } else if (ver === 4) {
      if (f2 & 0x0c) skip = true;
      else {
        if (f2 & 0x40) data = data.subarray(1);
        if (f2 & 0x01) data = data.subarray(4);
        if (f2 & 0x02) data = unsync(data);
      }
    }
    void f1;
    if (skip || !data.length) continue;

    const key = ID3_TEXT[id];
    if (key) {
      const text = decodeID3Text(data.subarray(1), data[0]);
      if (!text) continue;
      if (key === 'track' || key === 'disc') tags[key] ??= parseInt(text, 10) || 0;
      else if (key === 'year') tags.year ??= Number(text.match(/\d{4}/)?.[0] || 0);
      else tags[key] ??= text;
    } else if (id === 'APIC' || id === 'PIC') {
      const pic = parseAPIC(data, ver === 2);
      if (pic && (!picture || (pic.type === 3 && picture.type !== 3))) picture = pic;
    }
  }
  const audioStart = 10 + size + (flags & 0x10 ? 10 : 0);
  return { tags, picture, audioStart };
}

async function readID3v1(blob) {
  if (blob.size < 128) return null;
  const b = await bytes(blob, blob.size - 128, 128);
  if (ascii(b, 0, 3) !== 'TAG') return null;
  const s = (o, n) => decodeLatinOrUtf8(b.subarray(o, o + n)).replace(/\u0000.*$/, '').trim();
  const t = { title: s(3, 30), artist: s(33, 30), album: s(63, 30), year: Number(s(93, 4)) || 0 };
  if (b[125] === 0 && b[126] !== 0) t.track = b[126];
  return t;
}

const BR_V1_L3 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BR_V2_L3 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SR = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

async function mp3Duration(blob, audioStart, hasV1) {
  const win = await bytes(blob, audioStart, 64 * 1024);
  for (let i = 0; i + 4 <= win.length; i++) {
    if (win[i] !== 0xff || (win[i + 1] & 0xe0) !== 0xe0) continue;
    const verBits = (win[i + 1] >> 3) & 3;
    const layerBits = (win[i + 1] >> 1) & 3;
    if (verBits === 1 || layerBits !== 1) continue; // only MPEG Layer III
    const brIdx = win[i + 2] >> 4;
    const srIdx = (win[i + 2] >> 2) & 3;
    if (brIdx === 0 || brIdx === 15 || srIdx === 3) continue;
    const v1 = verBits === 3;
    const bitrate = (v1 ? BR_V1_L3 : BR_V2_L3)[brIdx] * 1000;
    const sr = SR[verBits][srIdx];
    const mono = ((win[i + 3] >> 6) & 3) === 3;
    const spf = v1 ? 1152 : 576;
    const xo = i + 4 + (v1 ? (mono ? 17 : 32) : mono ? 9 : 17);
    const tag = ascii(win, xo, 4);
    if ((tag === 'Xing' || tag === 'Info') && xo + 12 <= win.length && u32(win, xo + 4) & 1) {
      return (u32(win, xo + 8) * spf) / sr;
    }
    const vb = i + 4 + 32;
    if (ascii(win, vb, 4) === 'VBRI' && vb + 18 <= win.length) return (u32(win, vb + 14) * spf) / sr;
    const dataBytes = blob.size - (audioStart + i) - (hasV1 ? 128 : 0);
    return (dataBytes * 8) / bitrate;
  }
  return 0;
}

async function readMP3(blob) {
  const v2 = await readID3v2(blob);
  const v1 = await readID3v1(blob);
  const out = {};
  put(out, v1);
  if (v2) {
    put(out, v2.tags);
    if (v2.picture) out.picture = v2.picture;
  }
  out.duration = await mp3Duration(blob, v2?.audioStart || 0, !!v1);
  return out;
}

// ---------- FLAC / Ogg (Vorbis comments) ----------

function parseVorbisComments(b, start = 0) {
  const out = {};
  let p = start;
  if (p + 4 > b.length) return out;
  p += 4 + u32le(b, p);
  if (p + 4 > b.length) return out;
  const n = u32le(b, p);
  p += 4;
  for (let i = 0; i < n && p + 4 <= b.length; i++) {
    const l = u32le(b, p);
    p += 4;
    if (p + l > b.length) break;
    const s = UTF8.decode(b.subarray(p, p + l));
    p += l;
    const eq = s.indexOf('=');
    if (eq < 1) continue;
    const k = s.slice(0, eq).toUpperCase();
    const v = s.slice(eq + 1).trim();
    if (!v) continue;
    if (k === 'TITLE') out.title ??= v;
    else if (k === 'ARTIST') out.artist = out.artist ? `${out.artist}; ${v}` : v;
    else if (k === 'ALBUM') out.album ??= v;
    else if (k === 'ALBUMARTIST') out.albumArtist ??= v;
    else if (k === 'TRACKNUMBER') out.track ??= parseInt(v, 10) || 0;
    else if (k === 'DISCNUMBER') out.disc ??= parseInt(v, 10) || 0;
    else if (k === 'DATE' || k === 'YEAR') out.year ??= Number(v.match(/\d{4}/)?.[0] || 0);
  }
  return out;
}

function parseFlacPicture(b) {
  let p = 0;
  const type = u32(b, p);
  p += 4;
  p += 4 + u32(b, p);
  p += 4 + u32(b, p);
  p += 16;
  const len = u32(b, p);
  p += 4;
  const pic = toPicture(b.subarray(p, p + len));
  return pic && { ...pic, type };
}

async function readFLAC(blob) {
  const out = {};
  let pos = 4;
  while (pos + 4 <= blob.size) {
    const h = await bytes(blob, pos, 4);
    const last = h[0] & 0x80;
    const type = h[0] & 0x7f;
    const len = u24(h, 1);
    pos += 4;
    if (type === 0 && len >= 18) {
      const b = await bytes(blob, pos, 18);
      const sr = (b[10] << 12) | (b[11] << 4) | (b[12] >> 4);
      const total = (b[13] & 0x0f) * 2 ** 32 + u32(b, 14);
      if (sr && total) out.duration = total / sr;
    } else if (type === 4 && len < 4e6) {
      put(out, parseVorbisComments(await bytes(blob, pos, len)));
    } else if (type === 6 && len < 12e6) {
      const pic = parseFlacPicture(await bytes(blob, pos, len));
      if (pic && (!out.picture || pic.type === 3)) out.picture = pic;
    }
    pos += len;
    if (last) break;
  }
  return out;
}

async function readOgg(blob) {
  const buf = await bytes(blob, 0, 256 * 1024);
  const packets = [];
  let cur = [];
  let p = 0;
  while (p + 27 <= buf.length && ascii(buf, p, 4) === 'OggS' && packets.length < 2) {
    const nseg = buf[p + 26];
    const segs = buf.subarray(p + 27, p + 27 + nseg);
    let dp = p + 27 + nseg;
    for (const sl of segs) {
      cur.push(buf.subarray(dp, dp + sl));
      dp += sl;
      if (sl < 255) {
        packets.push(concat(cur));
        cur = [];
        if (packets.length >= 2) break;
      }
    }
    p = dp;
  }
  if (cur.length && packets.length < 2) packets.push(concat(cur));
  const out = {};
  const comm = packets[1];
  if (!comm) return out;
  if (ascii(comm, 0, 8) === 'OpusTags') put(out, parseVorbisComments(comm, 8));
  else if (comm[0] === 3 && ascii(comm, 1, 6) === 'vorbis') put(out, parseVorbisComments(comm, 7));
  return out;
}

// ---------- MP4 / M4A ----------

function* atoms(b, start, end) {
  let p = start;
  while (p + 8 <= end) {
    let len = u32(b, p);
    const type = ascii(b, p + 4, 4);
    let hl = 8;
    if (len === 1) {
      len = u32(b, p + 8) * 2 ** 32 + u32(b, p + 12);
      hl = 16;
    } else if (len === 0) len = end - p;
    if (len < hl || p + len > end) return;
    yield { type, start: p + hl, end: p + len };
    p += len;
  }
}

function child(b, atom, type, skip = 0) {
  for (const x of atoms(b, atom.start + skip, atom.end)) if (x.type === type) return x;
  return null;
}

function parseMoov(b) {
  const out = {};
  const root = { start: 0, end: b.length };
  const mvhd = child(b, root, 'mvhd');
  if (mvhd) {
    const v = b[mvhd.start];
    const o = mvhd.start + (v === 1 ? 20 : 12);
    const ts = u32(b, o);
    const dur = v === 1 ? u32(b, o + 4) * 2 ** 32 + u32(b, o + 8) : u32(b, o + 4);
    if (ts && dur) out.duration = dur / ts;
  }
  const udta = child(b, root, 'udta');
  const meta = udta && child(b, udta, 'meta');
  const ilst = meta && child(b, meta, 'ilst', 4);
  if (!ilst) return out;
  for (const it of atoms(b, ilst.start, ilst.end)) {
    const d = child(b, it, 'data');
    if (!d || d.end - d.start < 8) continue;
    const payload = b.subarray(d.start + 8, d.end);
    const text = () => UTF8.decode(payload).trim();
    switch (it.type) {
      case '\xA9nam': out.title = text(); break;
      case '\xA9ART': out.artist = text(); break;
      case 'aART': out.albumArtist = text(); break;
      case '\xA9alb': out.album = text(); break;
      case '\xA9day': out.year = Number(text().match(/\d{4}/)?.[0] || 0); break;
      case 'trkn': if (payload.length >= 4) out.track = (payload[2] << 8) | payload[3]; break;
      case 'disk': if (payload.length >= 4) out.disc = (payload[2] << 8) | payload[3]; break;
      case 'covr': {
        const pic = toPicture(payload);
        if (pic && !out.picture) out.picture = pic;
        break;
      }
      default:
    }
  }
  return out;
}

async function readMP4(blob) {
  let pos = 0;
  const size = blob.size;
  while (pos + 8 <= size) {
    const h = await bytes(blob, pos, 16);
    let len = u32(h, 0);
    const type = ascii(h, 4, 4);
    let hl = 8;
    if (len === 1) {
      len = u32(h, 8) * 2 ** 32 + u32(h, 12);
      hl = 16;
    } else if (len === 0) len = size - pos;
    if (len < hl) break;
    if (type === 'moov') {
      if (len > 48e6) break;
      return parseMoov(await bytes(blob, pos + hl, len - hl));
    }
    pos += len;
  }
  return {};
}

// ---------- WAV ----------

async function readWAV(blob) {
  const out = {};
  let pos = 12;
  let byteRate = 0;
  let dataLen = 0;
  while (pos + 8 <= blob.size) {
    const h = await bytes(blob, pos, 8);
    const id = ascii(h, 0, 4);
    const len = u32le(h, 4);
    if (id === 'fmt ') byteRate = u32le(await bytes(blob, pos + 8, 16), 8);
    else if (id === 'data') {
      dataLen = Math.min(len, blob.size - pos - 8);
      break;
    }
    pos += 8 + len + (len & 1);
  }
  if (byteRate && dataLen) out.duration = dataLen / byteRate;
  return out;
}

// ---------- public API ----------

function put(out, src) {
  for (const [k, v] of Object.entries(src || {})) {
    if (v !== undefined && v !== null && v !== '' && v !== 0) out[k] = v;
  }
}

/**
 * Reads whatever tags it can find. Never throws: unreadable files just give empty fields.
 * Returns { title, artist, album, albumArtist, track, disc, year, duration, picture }.
 */
export async function readTags(blob) {
  const out = { title: '', artist: '', album: '', albumArtist: '', track: 0, disc: 0, year: 0, duration: 0, picture: null };
  try {
    const head = await bytes(blob, 0, 12);
    let found;
    if (ascii(head, 0, 4) === 'fLaC') found = await readFLAC(blob);
    else if (ascii(head, 0, 4) === 'OggS') found = await readOgg(blob);
    else if (ascii(head, 4, 4) === 'ftyp') found = await readMP4(blob);
    else if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 4) === 'WAVE') found = await readWAV(blob);
    else found = await readMP3(blob);
    put(out, found);
  } catch {
    // Unreadable tags are fine: the caller falls back to the file name.
  }
  return out;
}

/** Best guess from "Artist/Album/01 - Title.mp3" style paths, used when a file has no tags. */
export function guessFromPath(name, relPath = '') {
  const base = String(name).replace(/\.[^.]+$/, '');
  const dirs = String(relPath).split('/').filter(Boolean);
  dirs.pop();
  let title = base;
  let artist = '';
  let n = 0;
  let m = base.match(/^\s*(\d{1,3})\s*[-._)]?\s+(.+)$/) || base.match(/^\s*(\d{1,3})\s*[-._)]\s*(.+)$/);
  if (m) {
    n = Number(m[1]);
    title = m[2];
  }
  m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m) {
    artist = m[1];
    title = m[2];
  }
  const album = dirs.length ? dirs[dirs.length - 1] : '';
  if (!artist && dirs.length >= 2) artist = dirs[dirs.length - 2];
  return { title: title.trim(), artist: artist.trim(), album: album.trim(), n };
}
