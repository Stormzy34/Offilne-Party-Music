// The screens. Each view returns { title, actions, body, refresh, back?, getTitle? }.
// refresh() is called whenever the data changes, so a screen never has to be rebuilt from scratch.

import { h, icon, cover, zig, toast, menu, ask, confirmBox } from './ui.js';
import { state, songs, playlistById, newPlaylist, patchPlaylist, deletePlaylist, setSettings, storageInfo, keepStorage, wipeAll } from './store.js';
import { lib, info, loadCatalog, forgetLibrary, stopSaving, pending, sizeOf, removable, dl, baseUrl } from './library.js';
import { currentId, playIds } from './player.js';
import { fmtTime, fmtBytes, norm, debounce, collator } from './util.js';
import { matchItems } from './import-playlist.js';
import { songMenu, pickFiles, saveFlow, matchPool, toWanted, parseJoinLink } from './flows.js';
import { importFlow } from './import-flow.js';
import { resetLists } from './likes.js';
import { isIOS, isStandalone, canPrompt, promptInstall, fromFile } from './install.js';
import { ICON_BIG } from './assets.js';

export const fine = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
export const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
export const note = (...kids) => h('div', { class: 'note' }, h('div', null, kids));

/** One song: cover, title, artist, a status icon (saved on this device, or a button to save it) and a menu. */
export function songRow(id, { ids, ctx } = {}) {
  const t = info(id);
  if (!t) return null;
  const playing = currentId() === id;
  const saved = state.tracks.has(id);
  const canSave = !saved && lib.index.has(id);
  return h(
    'div',
    { class: 'row' + (playing ? ' playing' : ''), 'data-id': id },
    h(
      'button',
      { type: 'button', class: 'row-play', 'aria-current': playing ? 'true' : null, onclick: () => playIds(ids || [id], id) },
      cover(t),
      h('div', { class: 'row-text' }, h('div', { class: 'row-title', text: t.title }), h('div', { class: 'row-sub', text: t.artist || t.album || 'Unknown artist' }))
    ),
    h('span', { class: 'dur', text: t.d ? fmtTime(t.d) : '' }),
    saved
      ? h('span', { class: 'badge ok', role: 'img', title: 'Saved on this device. Plays with no internet.', 'aria-label': 'Saved on this device' }, icon('saved', 24))
      : canSave
        ? h('button', { type: 'button', class: 'ib dlb', title: 'Save on this device', 'aria-label': 'Save ' + t.title + ' on this device', onclick: () => saveFlow([id], t.title) }, icon('dlcircle', 24))
        : h('span', { class: 'badge', role: 'img', title: 'Not saved yet', 'aria-label': 'Not saved yet' }, icon('cloud', 22)),
    h('button', { type: 'button', class: 'ib', 'aria-label': 'More options for ' + t.title, onclick: () => songMenu(id, ctx) }, icon('more', 20))
  );
}

// Long lists show the first 400 songs and a button for more, so a slow phone stays quick.
// Playing a song still queues the whole list.
export const STEP = 400;
export const moreButton = (total, shown, again) =>
  total > shown ? [h('div', { class: 'sec' }, h('button', { type: 'button', class: 'btn', onclick: again }, `Show more (${total - shown} left)`))] : [];

export function emptyState(title, text, ...buttons) {
  return h('div', { class: 'empty' }, h('img', { src: ICON_BIG, alt: '', width: 132, height: 132 }), h('h2', { text: title }), h('p', { text }), h('div', { class: 'actions' }, buttons));
}

export const iosNote = () =>
  isIOS() && !isStandalone() ? note(h('b', { text: 'Keep your music safe. ' }), 'Add this app to your Home Screen: tap the Share button, then Add to Home Screen.') : null;

// ---------- Songs ----------

let query = '';
let sortBy = 'new';

function sortSongs(list) {
  const cmp = {
    new: (a, b) => (b.added || 0) - (a.added || 0),
    az: (a, b) => collator.compare(a.title, b.title),
    artist: (a, b) => collator.compare(a.artist || '~', b.artist || '~') || collator.compare(a.album, b.album) || (a.track || 0) - (b.track || 0) || collator.compare(a.title, b.title),
  }[sortBy];
  return list.sort(cmp);
}

const addButtons = () =>
  [
    h('button', { type: 'button', class: 'btn small fill', onclick: () => pickFiles(false) }, icon('plus', 18), 'Add songs'),
    fine() ? h('button', { type: 'button', class: 'btn small', onclick: () => pickFiles(true) }, icon('folder', 18), 'Add folder') : null,
  ].filter(Boolean);

export function viewSongs() {
  let shown = STEP;
  const listBox = h('div');
  const count = h('p', { class: 'count' });
  const search = h('input', { type: 'search', class: 'field', placeholder: 'Search songs', 'aria-label': 'Search songs', value: query, autocomplete: 'off' });
  const sort = h(
    'select',
    { class: 'sel', 'aria-label': 'Sort songs' },
    [['new', 'Newest'], ['az', 'A to Z'], ['artist', 'Artist']].map(([v, l]) => h('option', { value: v, selected: sortBy === v ? true : null, text: l }))
  );
  const tools = h('div', { class: 'tools' }, h('div', { class: 'search' }, icon('search', 18), search), sort);
  const ios = iosNote();

  function fill() {
    const all = songs();
    if (!all.length) {
      tools.hidden = true;
      count.textContent = '';
      listBox.replaceChildren(
        emptyState(
          'No songs on this device yet',
          'Add songs from this device, or connect to a friend’s shared library and save the playlists you want. Saved songs play with no internet.',
          h('button', { type: 'button', class: 'btn fill', onclick: () => pickFiles(false) }, icon('plus', 18), 'Add songs'),
          h('a', { class: 'btn', href: '#/shared' }, icon('cloud', 18), 'Shared library')
        )
      );
      return;
    }
    tools.hidden = false;
    const nq = norm(query);
    const list = sortSongs(nq ? all.filter((t) => (t._n ??= norm(`${t.title} ${t.artist} ${t.album}`)).includes(nq)) : all.slice());
    const ids = list.map((t) => t.id);
    count.textContent = nq ? `${list.length} of ${all.length} songs` : plural(all.length, 'song');
    listBox.replaceChildren(
      ...(list.length
        ? [...ids.slice(0, shown).map((id) => songRow(id, { ids })), ...moreButton(ids.length, shown, () => ((shown += STEP), fill()))]
        : [h('p', { class: 'hint', text: 'No songs match your search.' })])
    );
  }
  search.addEventListener('input', debounce(() => ((query = search.value), (shown = STEP), fill()), 120));
  sort.addEventListener('change', () => ((sortBy = sort.value), (shown = STEP), fill()));
  fill();
  return { title: 'Offline songs', back: '#/library', actions: addButtons(), body: h('div', null, ios, tools, count, listBox), refresh: fill };
}

// ---------- Playlists ----------

async function renamePlaylist(id) {
  const p = playlistById(id);
  const name = p && (await ask('Rename playlist', { value: p.name }));
  if (name) patchPlaylist(id, { name });
}

export function playlistMenu(id) {
  const p = playlistById(id);
  if (!p) return;
  return menu(p.name, plural(p.ids.length, 'song'), [
    { label: 'Rename', icon: 'edit', run: () => renamePlaylist(id) },
    {
      label: 'Delete playlist',
      icon: 'trash',
      danger: true,
      run: async () => {
        if (await confirmBox('Delete this playlist?', 'The songs stay on this device.', 'Delete', true)) {
          deletePlaylist(id);
          if (location.hash.startsWith('#/playlist/')) location.hash = '#/library';
        }
      },
    },
  ]);
}

export async function newPlaylistFlow() {
  const name = await ask('New playlist', { ok: 'Create', placeholder: 'Playlist name' });
  if (name) location.hash = '#/playlist/' + newPlaylist(name).id;
}

/** One row per playlist you made: cover, name, how many songs, and a menu. */
export function playlistRows() {
  return state.playlists.map((p) => {
    const ids = p.ids.filter((x) => info(x));
    const extra = p.wanted?.length ? `, ${p.wanted.length} not found` : '';
    return h(
      'div',
      { class: 'row' },
      h('a', { class: 'row-play', href: '#/playlist/' + p.id }, cover(info(ids[0]) || { id: p.id }), h('div', { class: 'row-text' }, h('div', { class: 'row-title', text: p.name }), h('div', { class: 'row-sub', text: plural(ids.length, 'song') + extra }))),
      h('button', { type: 'button', class: 'ib', 'aria-label': 'Options for ' + p.name, onclick: () => playlistMenu(p.id) }, icon('more', 20))
    );
  });
}

export function viewPlaylists() {
  const box = h('div');
  function fill() {
    if (!state.playlists.length) {
      box.replaceChildren(
        emptyState(
          'No playlists yet',
          'Make a playlist, or import a Spotify or YouTube playlist. The app finds those songs in your music.',
          h('button', { type: 'button', class: 'btn fill', onclick: newPlaylistFlow }, icon('plus', 18), 'New playlist'),
          h('button', { type: 'button', class: 'btn', onclick: () => importFlow('any') }, icon('listplus', 18), 'Import list')
        )
      );
      return;
    }
    box.replaceChildren(...playlistRows());
  }
  fill();
  return {
    title: 'Playlists',
    back: '#/library',
    actions: [
      h('button', { type: 'button', class: 'btn small fill', onclick: newPlaylistFlow }, icon('plus', 18), 'New'),
      h('button', { type: 'button', class: 'btn small', onclick: () => importFlow('any') }, icon('listplus', 18), 'Import list'),
    ],
    body: box,
    refresh: fill,
  };
}

function checkAgain(pid) {
  const p = playlistById(pid);
  if (!p?.wanted?.length) return;
  const { found, missing } = matchItems(p.wanted.map(toWanted), matchPool());
  if (!found.length) return toast('Still not found. Add more music and try again.');
  patchPlaylist(pid, { ids: [...new Set([...p.ids, ...found.map((f) => f.track.id)])], wanted: missing.map(toWanted) });
  toast(`Found ${plural(found.length, 'more song')}`);
}

async function copyMissing(pid) {
  const p = playlistById(pid);
  const text = (p?.wanted || []).map((w) => [(w.artists || []).join(', '), w.title].filter(Boolean).join(' - ')).join('\n');
  try {
    await navigator.clipboard.writeText(text);
    toast('List copied. Send it to your friend so they can add these songs.');
  } catch {
    toast('Could not copy the list.');
  }
}

export function viewPlaylist(id) {
  if (!playlistById(id)) {
    location.replace('#/library');
    return { title: '', actions: [], body: h('div'), refresh() {} };
  }
  const box = h('div');
  let shown = STEP;
  const ids = () => (playlistById(id)?.ids || []).filter((x) => info(x));
  function fill() {
    const p = playlistById(id);
    if (!p) return void (location.hash = '#/library');
    const list = ids();
    const todo = pending(list);
    const parts = [h('p', { class: 'count', text: plural(list.length, 'song') })];
    if (todo.length) {
      parts.push(
        note(
          h('b', { text: `${plural(todo.length, 'song')} not on this device yet. ` }),
          'They play over the internet. Save them to play with no internet.',
          h('br'),
          dl.running ? h('button', { type: 'button', class: 'btn small', onclick: stopSaving }, `Saving ${dl.done} of ${dl.total}. Stop`) : h('button', { type: 'button', class: 'btn small fill', onclick: () => saveFlow(list, p.name) }, icon('down', 18), `Save offline (${fmtBytes(sizeOf(todo))})`)
        )
      );
    }
    if (list.length) parts.push(...list.slice(0, shown).map((x) => songRow(x, { ids: list, ctx: { playlistId: id } })), ...moreButton(list.length, shown, () => ((shown += STEP), fill())));
    else parts.push(h('p', { class: 'hint', text: 'This playlist is empty. Use the song menu to add songs.' }));
    if (p.wanted?.length) {
      parts.push(
        h('div', { class: 'sec' },
          h('h2', { class: 'h2', text: `Not found yet (${p.wanted.length})` }),
          h('div', { class: 'actions' },
            h('button', { type: 'button', class: 'btn small', onclick: () => checkAgain(id) }, 'Check again'),
            h('button', { type: 'button', class: 'btn small', onclick: () => copyMissing(id) }, icon('copy', 18), 'Copy list')),
          ...p.wanted.map((w) => h('div', { class: 'row gone' }, h('div', { class: 'row-play' }, h('div', { class: 'row-text' }, h('div', { class: 'row-title', text: w.title }), h('div', { class: 'row-sub', text: (w.artists || []).join(', ') })))))
        )
      );
    }
    box.replaceChildren(...parts);
  }
  fill();
  return {
    title: playlistById(id).name,
    getTitle: () => playlistById(id)?.name || '',
    back: '#/library',
    actions: [
      h('button', { type: 'button', class: 'btn small fill', onclick: () => ids().length && playIds(ids(), undefined, { shuffle: false }) }, icon('play', 18), 'Play'),
      h('button', { type: 'button', class: 'btn small', onclick: () => ids().length && playIds(ids(), undefined, { shuffle: true }) }, icon('shuffle', 18), 'Shuffle'),
      h('button', { type: 'button', class: 'ib', 'aria-label': 'Playlist options', onclick: () => playlistMenu(id) }, icon('more', 20)),
    ],
    body: box,
    refresh: fill,
  };
}

// ---------- Shared library ----------

function connectCard(status, { have = false } = {}) {
  const field = h('input', { class: 'field', type: 'text', placeholder: 'Paste the link from your friend', 'aria-label': 'Library link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const go = async () => {
    const j = parseJoinLink(field.value);
    if (!j) return toast('That does not look like a link.');
    await setSettings(j);
    toast('Connecting...');
    const st = await loadCatalog();
    toast(st === 'ready' ? 'Connected' : st === 'locked' ? 'The link was not accepted. Ask for a new one.' : 'Could not reach the library.');
  };
  field.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  return h('div', { class: 'sec' },
    h('h2', { class: 'h2', text: have ? 'Use a new link' : 'Connect to a shared library' }),
    h('p', { class: 'hint', text: have ? 'Paste the new link when your friend sends it. Songs you saved stay on this device.' : status === 'locked' ? 'This library needs a new link. Ask your friend to send it again.' : 'A friend can share their music with you. Paste the link they sent, then save only the playlists you want.' }),
    h('div', { class: 'cols' }, field, h('button', { type: 'button', class: 'btn fill', onclick: go }, 'Connect')));
}

function plRow(p) {
  const n = p.ids.length;
  const savedN = p.ids.filter((x) => state.tracks.has(x)).length;
  const todo = n - savedN;
  const active = dl.running && dl.label === p.name;
  let pct = n ? (savedN / n) * 100 : 0;
  if (active) {
    const f = dl.totalBytes ? dl.bytes / dl.totalBytes : dl.total ? dl.done / dl.total : 0;
    pct = ((n - dl.total + dl.total * Math.min(1, f)) / Math.max(1, n)) * 100;
  }
  const status = active ? `Saving ${dl.done} of ${dl.total}` : todo === 0 ? 'Saved on this device' : savedN ? `${savedN} of ${n} saved` : 'Not saved';
  const btn = active
    ? h('button', { type: 'button', class: 'btn small', onclick: stopSaving }, 'Stop')
    : todo === 0
      ? h('span', { class: 'badge ok' }, icon('check', 22))
      : h('button', { type: 'button', class: 'btn small fill', onclick: () => saveFlow(p.ids, p.name) }, icon('down', 18), `Save ${fmtBytes(sizeOf(pending(p.ids)))}`);
  return h('div', { class: 'pl' },
    h('div', { class: 'pl-head' },
      h('a', { class: 'pl-open', href: '#/shared/' + encodeURIComponent(p.id) }, h('div', { class: 'pl-name', text: p.name }), h('div', { class: 'pl-meta', text: `${plural(n, 'song')}, ${fmtBytes(sizeOf(p.ids))}. ${status}` })),
      btn),
    zig(pct));
}

export function viewShared() {
  const box = h('div');
  function fill() {
    const st = lib.status;
    const parts = [];
    if (st === 'loading' && !lib.index.size) parts.push(h('p', { class: 'hint', text: 'Connecting to the shared library...' }));
    if (lib.index.size) {
      if (st === 'offline') parts.push(note(h('b', { text: 'Not connected. ' }), 'This is the last list we saw. Songs saved on this device still play.'));
      if (st === 'locked') parts.push(note(h('b', { text: 'This library needs a new link. ' }), 'Ask your friend to send it again.'));
      parts.push(h('p', { class: 'count', text: `${lib.name}: ${plural(lib.index.size, 'song')}` }));
      for (const p of lib.playlists) parts.push(plRow(p));
      parts.push(plRow({ id: 'all', name: 'All songs', ids: [...lib.index.keys()] }));
    }
    if (!lib.index.size && st !== 'loading') parts.push(connectCard(st));
    else if (st === 'ready' || st === 'offline' || st === 'locked') {
      if (st !== 'ready') parts.push(connectCard(st, { have: true }));
      parts.push(h('div', { class: 'sec' }, h('a', { class: 'btn small quiet', href: '#/settings' }, icon('sliders', 18), 'Library link and storage')));
    }
    box.replaceChildren(...parts);
  }
  fill();
  return {
    title: 'Shared',
    back: '#/library',
    actions: [h('button', { type: 'button', class: 'btn small', onclick: () => loadCatalog() }, 'Refresh')],
    body: box,
    refresh: fill,
  };
}

export function viewSharedPlaylist(pid) {
  const find = () => (pid === 'all' ? { id: 'all', name: 'All songs', ids: [...lib.index.keys()] } : lib.playlists.find((x) => x.id === pid));
  if (!find()) {
    location.replace('#/shared');
    return { title: '', actions: [], body: h('div'), refresh() {} };
  }
  const box = h('div');
  let shown = STEP;
  function fill() {
    const p = find();
    if (!p) return;
    const todo = pending(p.ids);
    const parts = [h('p', { class: 'count', text: `${plural(p.ids.length, 'song')}, ${fmtBytes(sizeOf(p.ids))}` })];
    const active = dl.running && dl.label === p.name;
    if (todo.length || active) {
      parts.push(
        h('div', { class: 'actions' },
          active
            ? h('button', { type: 'button', class: 'btn small', onclick: stopSaving }, `Saving ${dl.done} of ${dl.total}. Stop`)
            : h('button', { type: 'button', class: 'btn small fill', onclick: () => saveFlow(p.ids, p.name) }, icon('down', 18), `Save offline (${fmtBytes(sizeOf(todo))})`))
      );
    }
    parts.push(...p.ids.slice(0, shown).map((x) => songRow(x, { ids: p.ids })), ...moreButton(p.ids.length, shown, () => ((shown += STEP), fill())));
    box.replaceChildren(...parts);
  }
  fill();
  const first = () => find()?.ids || [];
  return {
    title: find().name,
    back: '#/shared',
    actions: [
      h('button', { type: 'button', class: 'btn small fill', onclick: () => first().length && playIds(first(), undefined, { shuffle: false }) }, icon('play', 18), 'Play'),
      h('button', { type: 'button', class: 'btn small', onclick: () => first().length && playIds(first(), undefined, { shuffle: true }) }, icon('shuffle', 18), 'Shuffle'),
    ],
    body: box,
    refresh: fill,
  };
}

// ---------- Settings ----------

export function viewSettings() {
  const box = h('div');
  const storage = h('div', { class: 'setting' }, h('h3', { text: 'Storage' }), h('p', { class: 'hint', text: 'Checking...' }));

  async function fillStorage() {
    const s = await storageInfo();
    const used = s.quota ? Math.min(100, (s.usage / s.quota) * 100) : 0;
    storage.replaceChildren(
      h('h3', { text: 'Storage' }),
      h('p', { class: 'hint', text: `${plural(s.count, 'song')} saved on this device, ${fmtBytes(s.songBytes)}.` }),
      s.quota ? h('div', { class: 'meter-bar', role: 'img', 'aria-label': `${Math.round(used)} percent of the space this app may use` }, h('i', { style: `width:${Math.max(1, used).toFixed(1)}%` })) : null,
      s.quota ? h('p', { class: 'hint', text: `About ${fmtBytes(Math.max(0, s.quota - s.usage))} free for this app.` }) : null,
      s.persisted ? h('p', { class: 'hint', text: 'Your browser will keep your music and not clear it when space gets low.' }) : h('button', { type: 'button', class: 'btn small', onclick: async () => (toast((await keepStorage()) ? 'Your music is now protected from automatic clean-up.' : fromFile ? 'The browser did not agree. Your music is still saved here. Just do not clear this browser’s site data.' : 'The browser did not agree. Installing the app usually helps.'), fillStorage()) }, 'Keep my music safe'),
      h('button', {
        type: 'button', class: 'btn small danger',
        onclick: async () => {
          if (await confirmBox('Remove all music from this device?', 'Songs, covers, playlists and likes on this device will be deleted. The shared library is not touched.', 'Remove everything', true)) {
            await wipeAll();
            resetLists();
            fillStorage();
          }
        },
      }, icon('trash', 18), 'Remove all music')
    );
  }

  function fill() {
    const key = state.settings.libKey;
    const lk = h('input', { class: 'field', type: 'text', value: state.settings.libUrl ? baseUrl() : '', placeholder: 'This app’s own address (default)', 'aria-label': 'Library address', autocapitalize: 'off', spellcheck: 'false' });
    const kk = h('input', { class: 'field', type: 'text', value: key, placeholder: 'Access key (from the link)', 'aria-label': 'Access key', autocapitalize: 'off', spellcheck: 'false' });
    const library = h('div', { class: 'setting' },
      h('h3', { text: 'Shared library' }),
      h('p', { class: 'hint', text: { ready: 'Connected.', offline: 'Not reachable right now.', locked: 'Locked. The key is missing or wrong.', none: 'No shared library found here.', loading: 'Connecting...', idle: '' }[lib.status] || '' }),
      h('div', { class: 'cols' }, lk, kk,
        h('div', { class: 'actions' },
          h('button', { type: 'button', class: 'btn small fill', onclick: async () => { await setSettings({ libUrl: lk.value.trim() ? parseJoinLink(lk.value)?.libUrl || lk.value.trim() : '', libKey: parseJoinLink(lk.value)?.libKey || kk.value.trim() }); const st = await loadCatalog(); toast(st === 'ready' ? 'Connected' : 'Could not connect'); } }, 'Save and connect'),
          h('button', { type: 'button', class: 'btn small', onclick: async () => { await setSettings({ libUrl: '', libKey: '' }); await forgetLibrary(); toast('Disconnected'); } }, 'Disconnect'))));

    const install = h('div', { class: 'setting' }, h('h3', { text: fromFile ? 'On this computer' : 'Install on this device' }));
    if (fromFile) install.append(h('p', { class: 'hint', text: 'You opened this app from a file, so it works with no internet. Your music is saved in this browser: keep opening the app with the same browser, and do not clear its site data.' }), h('p', { class: 'hint', text: 'To use it on your phone, open the app link there and add it to the Home Screen. The README file explains how.' }));
    else if (isStandalone()) install.append(h('p', { class: 'hint', text: 'The app is installed. It opens with no internet.' }));
    else if (canPrompt()) install.append(h('p', { class: 'hint', text: 'Install it to open it like any other app and keep your music safe.' }), h('button', { type: 'button', class: 'btn fill', onclick: () => promptInstall() }, icon('phone', 18), 'Install app'));
    else if (isIOS()) install.append(h('p', { class: 'hint', text: 'Tap the Share button in Safari, then choose Add to Home Screen.' }));
    else install.append(h('p', { class: 'hint', text: 'In Chrome or Edge, open the browser menu and choose Install app, or Add to Home screen.' }));

    const about = h('div', { class: 'setting' }, h('h3', { text: 'About' }),
      h('p', { class: 'hint', text: 'Offline Party Music is a private player for you and your friends. Please only share music you have the right to share.' }),
      fine() ? h('p', { class: 'hint', text: 'Keys: Space play or pause, Left and Right skip 5 seconds, N next, P previous.' }) : null);
    const offline = h('div', { class: 'setting' }, h('h3', { text: 'No internet needed to listen' }),
      h('p', { class: 'hint', text: 'Songs saved on this device play with no internet, even in airplane mode. You need internet only to open the app link the first time, to save songs from a friend’s library, and to read or play a Spotify or YouTube link.' }),
      h('p', { class: 'hint', text: 'Importing a Spotify or YouTube link only brings in names. The app plays the songs you have saved. To hear a link itself, use Play a link (needs internet).' }));
    box.replaceChildren(offline, library, install, storage, about);
    fillStorage();
  }
  fill();
  return {
    title: 'Settings',
    back: '#/home',
    actions: [],
    body: box,
    refresh: (w) => {
      if (w.has('settings') || w.has('lib') || w.has('install')) fill();
      else if (w.has('songs')) fillStorage();
    },
  };
}
