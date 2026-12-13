// Reads a Spotify or YouTube link well enough to PLAY it with that site's own embedded player (the "Play a link" screen).
// This file has no screen and no storage, so it can be tested without a browser.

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
