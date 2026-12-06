// Importing a Spotify or YouTube playlist as a LIST of songs, then finding those songs on this device or in the shared library.
// Nothing is downloaded from Spotify or YouTube and no audio is copied from them: only names are read.

import { h, icon, toast, modal } from './ui.js';
import { state, newPlaylist, patchPlaylist } from './store.js';
import { lib, pending, sizeOf, readLink, linkProblem } from './library.js';
import { parseCSV, itemsFromCSV, itemsFromText, matchItems, dedupeItems, detectLink, parseOnline } from './import-playlist.js';
import { openOnline } from './online.js';
import { playIds } from './player.js';
import { matchPool, toWanted, saveFlow } from './flows.js';
import { fmtBytes } from './util.js';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** Songs from single links that are not in your music yet wait on this list. */
const WISHLIST = 'Songs to find';

const TEXT = {
  spotify: { title: 'Import from Spotify', link: 'Song or playlist link', file: 'Choose a CSV file', fileHint: 'A CSV file from a tool like Exportify lists every song of a playlist. You can choose more than one file.' },
  youtube: { title: 'Import from YouTube', link: 'Song or playlist link', file: 'Choose a text file', fileHint: 'A .txt file with one song per line. You can choose more than one file.' },
  any: { title: 'Import from a link or file', link: 'Spotify or YouTube link', file: 'Choose a CSV or text file', fileHint: 'A CSV file from a tool like Exportify, or a .txt file with one song per line. You can choose more than one file.' },
};

/** Asks where the list comes from. Resolves with { items, name } or null when cancelled. */
function askSheet(kind) {
  const t = TEXT[kind] || TEXT.any;
  return modal('import', (close) => {
    let linkItems = [];
    let single = false; // the link was one song, not a playlist
    let files = [];

    const link = h('input', { class: 'field', type: 'text', placeholder: t.link, 'aria-label': 'Playlist link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const status = h('p', { class: 'hint', role: 'status' });
    const setStatus = (s) => (status.textContent = s);
    const readBtn = h('button', { type: 'button', class: 'btn small', onclick: () => readIt() }, icon('link', 18), 'Read link');
    const file = h('input', { type: 'file', accept: '.csv,.txt,text/csv,text/plain', multiple: true, hidden: true });
    const chosen = h('p', { class: 'hint' });
    const text = h('textarea', { class: 'field', placeholder: 'One song per line: Artist - Title', 'aria-label': 'Pasted songs' });
    const name = h('input', { class: 'field', type: 'text', placeholder: 'Playlist name', 'aria-label': 'Playlist name', maxlength: '80' });

    const startProblem = linkProblem(kind === 'any' ? '' : kind);
    if (startProblem) setStatus(startProblem);

    async function readIt() {
      const url = link.value.trim();
      if (!url) return setStatus('Paste a link first.');
      const site = detectLink(url);
      if (!site) return setStatus('That is not a Spotify or YouTube song or playlist link. Open the song or playlist, copy its link, and paste it here.');
      const why = linkProblem(site);
      if (why) return setStatus(why);
      readBtn.disabled = true;
      setStatus('Reading the link...');
      try {
        const r = await readLink(url);
        linkItems = r.items;
        single = !!r.single && r.items.length === 1;
        if (r.single) {
          const it = r.items[0];
          if (it) setStatus(`Read the song "${it.title}"${it.artists?.length ? ' by ' + it.artists.join(', ') : ''}.`);
          else setStatus('We could not read a song from that link.');
        } else {
          if (!name.value.trim() && r.name) name.value = r.name;
          setStatus(r.items.length ? `Read ${plural(r.items.length, 'song')} from "${r.name || 'the playlist'}".${r.note ? ' ' + r.note : ''}` : 'That playlist has no songs we can read.');
        }
      } catch (e) {
        linkItems = [];
        single = false;
        setStatus(e.message || 'Could not read that link.');
      }
      readBtn.disabled = false;
    }

    link.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        readIt();
      }
    });
    file.addEventListener('change', async () => {
      files = [];
      for (const f of file.files) files.push({ name: f.name, text: await f.text() });
      chosen.textContent = files.map((f) => f.name).join(', ');
      if (files.length && !name.value.trim()) name.value = files[0].name.replace(/\.[^.]+$/, '');
    });

    const collect = () => {
      const items = [...linkItems];
      for (const f of files) {
        let got = itemsFromCSV(parseCSV(f.text));
        if (!got.length) got = itemsFromText(f.text);
        items.push(...got);
      }
      if (text.value.trim()) items.push(...itemsFromText(text.value));
      return dedupeItems(items);
    };

    async function go() {
      if (link.value.trim() && !linkItems.length) {
        await readIt();
        if (!linkItems.length) return; // the message above says why; nothing is lost
      }
      const items = collect();
      if (!items.length) return setStatus('Paste a link, choose a file, or type some song names first.');
      const typed = link.value.trim();
      close({ items, name: name.value.trim(), single: single && items.length === 1, url: parseOnline(typed) ? typed : '' });
    }

    return [
      h('h2', { class: 'dlg-title', text: t.title }),
      h('p', { class: 'dlg-sub', text: 'Paste the link of a song or a playlist. This brings in the song names only. No music is downloaded. The app finds those songs in the music you added (or in a friend’s shared library), and they play with no internet.' }),
      h('h3', { class: 'sub-h', text: 'From a link' }),
      h('div', { class: 'link-row' }, link, readBtn),
      status,
      h('h3', { class: 'sub-h', text: 'From a file' }),
      h('div', { class: 'file-row' }, h('button', { type: 'button', class: 'btn small', onclick: () => file.click() }, icon('file', 18), t.file), file),
      chosen,
      h('p', { class: 'hint', text: t.fileHint }),
      h('h3', { class: 'sub-h', text: 'Or type song names' }),
      text,
      h('h3', { class: 'sub-h', text: 'Name' }),
      name,
      h('div', { class: 'dlg-actions' },
        h('button', { type: 'button', class: 'btn quiet', onclick: () => close(null) }, 'Cancel'),
        h('button', { type: 'button', class: 'btn fill', onclick: () => go() }, 'Find my songs')),
    ];
  });
}

/** One song from a link: look for it, then offer to play it, save it, or keep it on a list for later. */
async function songFlow(item, url = '') {
  const { found } = matchItems([item], matchPool());
  const track = found[0]?.track || null;
  const by = (item.artists || []).join(', ');
  const wanted = by ? `${item.title} - ${by}` : item.title;

  if (!track) {
    const haveMusic = state.tracks.size > 0 || lib.index.size > 0;
    const canPlay = !!(url && parseOnline(url));
    const keep = await modal('import', (close) => [
      h('h2', { class: 'dlg-title', text: 'Not found' }),
      h('p', { class: 'count', text: wanted }),
      h('p', { class: 'hint', text: haveMusic
        ? 'This song is not in your music yet. Add it with Add songs, or ask your friend to put it in the shared library.'
        : 'You have no music in the app yet, so nothing can be found. This app has no music inside. It looks for the song in the music you add with Add songs, or in a friend’s shared library.' }),
      h('p', { class: 'hint', text: `You can keep it on the list “${WISHLIST}” and check again after you add music.${canPlay ? ' Or play it now from Spotify or YouTube. That needs internet.' : ''}` }),
      h('div', { class: 'dlg-actions' },
        h('button', { type: 'button', class: 'btn quiet', onclick: () => close(false) }, 'Cancel'),
        h('button', { type: 'button', class: canPlay ? 'btn' : 'btn fill', onclick: () => close(true) }, 'Keep on a list'),
        canPlay ? h('button', { type: 'button', class: 'btn fill', onclick: () => close('online') }, 'Play online') : null),
    ]);
    if (keep === 'online') return openOnline(url);
    if (!keep) return;
    const list = state.playlists.find((p) => p.name === WISHLIST);
    let id;
    if (list) {
      id = list.id;
      patchPlaylist(id, { wanted: dedupeItems([...(list.wanted || []), toWanted(item)]) });
    } else {
      id = newPlaylist(WISHLIST, [], [toWanted(item)]).id;
    }
    location.hash = '#/playlist/' + id;
    toast('Saved on the list. Add the music, then use Check again.');
    return;
  }

  const saved = state.tracks.has(track.id);
  const choice = await modal('import', (close) => [
    h('h2', { class: 'dlg-title', text: 'Found it' }),
    h('p', { class: 'count', text: track.artist ? `${track.title} - ${track.artist}` : track.title }),
    h('p', { class: 'hint', text: saved
      ? 'This song is saved on this device. It plays with no internet.'
      : `This song is in the shared library (${fmtBytes(sizeOf([track.id]))}). Playing it needs internet. Tap Save offline to keep it on this device.` }),
    h('div', { class: 'dlg-actions' },
      h('button', { type: 'button', class: 'btn quiet', onclick: () => close(null) }, 'Cancel'),
      saved ? null : h('button', { type: 'button', class: 'btn', onclick: () => close('save') }, 'Save offline'),
      h('button', { type: 'button', class: 'btn fill', onclick: () => close('play') }, 'Play now')),
  ]);
  if (choice === 'play') playIds([track.id], track.id);
  else if (choice === 'save') saveFlow([track.id], track.title);
}

/**
 * The whole import: ask for the list, find the songs, show what was found, and make the playlist.
 * A link to one song gets its own short answer. kind: 'spotify', 'youtube' or 'any'.
 */
export async function importFlow(kind = 'any') {
  const input = await askSheet(typeof kind === 'string' ? kind : 'any');
  if (!input) return;
  const { items } = input;
  if (input.single && items.length === 1) return songFlow(items[0], input.url);

  const { found, missing } = matchItems(items, matchPool());
  const ids = found.map((f) => f.track.id);
  const onDevice = ids.filter((id) => state.tracks.has(id)).length;
  const inShared = pending(ids);
  const line = (s) => h('p', { class: 'count', text: s });
  const haveMusic = state.tracks.size > 0 || lib.index.size > 0;
  const hint = !found.length
    ? haveMusic
      ? 'None of these songs are in your music yet. Add them, then open the playlist and tap Check again.'
      : 'You have no music in the app yet, so nothing can be found. This app has no music inside. It looks for these songs in the music you add with Add songs, or in a friend’s shared library. Add songs first, then open the playlist and tap Check again.'
    : missing.length
      ? 'Songs that are not found stay on the playlist as a list. Check again after you add more music. Only songs you have can play.'
      : 'Songs saved on this device play with no internet.';
  const choice = await modal('import', (close) => [
    h('h2', { class: 'dlg-title', text: `Found ${found.length} of ${items.length} songs` }),
    h('div', { class: 'cols' },
      onDevice ? line(`${onDevice} already on this device`) : null,
      inShared.length ? line(`${inShared.length} in the shared library (${fmtBytes(sizeOf(inShared))})`) : null,
      missing.length ? line(`${missing.length} not found`) : null),
    h('p', { class: 'hint', text: hint }),
    h('div', { class: 'dlg-actions' },
      h('button', { type: 'button', class: 'btn quiet', onclick: () => close(null) }, 'Cancel'),
      inShared.length ? h('button', { type: 'button', class: 'btn', onclick: () => close('save') }, 'Create and save offline') : null,
      input.url && missing.length ? h('button', { type: 'button', class: 'btn', onclick: () => close('online') }, 'Play online') : null,
      h('button', { type: 'button', class: 'btn fill', onclick: () => close('make') }, 'Create playlist')),
  ]);
  if (choice === 'online') return openOnline(input.url);
  if (!choice) return;
  const p = newPlaylist(input.name || 'Imported playlist', ids, missing.map(toWanted));
  location.hash = '#/playlist/' + p.id;
  if (choice === 'save') saveFlow(ids, p.name);
  else if (!ids.length) toast('The playlist is saved as a list. Add music, then use Check again.');
}
