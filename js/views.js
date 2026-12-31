// The screens. Each view returns { title, actions, body, refresh, back?, getTitle? }.
// refresh() is called whenever the data changes, so a screen never has to be rebuilt from scratch.

import { h, icon, cover, photoCover, playlistArt, toast, menu, ask, confirmBox } from './ui.js';
import { state, songs, info, playlistById, newPlaylist, patchPlaylist, deletePlaylist, reorderPlaylist, setPlaylistCover, storageInfo, keepStorage, wipeAll } from './store.js';
import { currentId, playIds } from './player.js';
import { fmtTime, fmtBytes, fmtCount, plural, norm, debounce, collator } from './util.js';
import { songMenu, pickFiles, askNewPlaylist, choosePlaylistPhoto, photoItems, NO_ROOM } from './flows.js';
import { resetLists } from './likes.js';
import { resetStats } from './stats.js';
import { isIOS, isStandalone, canPrompt, promptInstall, fromFile } from './install.js';
import { ICON_BIG } from './assets.js';
import { THEMES, currentTheme, setTheme } from './theme.js';
import { LAYOUTS, currentLayout, setLayout } from './layout.js';
import { SECTIONS, isShown, setShown } from './sections.js';
import { isPicked, isSelecting, tagRow } from './select.js';
import { sortable } from './reorder.js';

export const fine = () => window.matchMedia?.('(hover: hover) and (pointer: fine)').matches;
export { plural };

/** "34 songs • 2:05:10": how many songs and how long they play, for a playlist (the same count and time format everywhere). */
export const playlistSub = (ids) => `${plural(ids.length, 'song')} • ${fmtTime(ids.reduce((sum, id) => sum + (info(id)?.d || 0), 0))}`;
export const note = (...kids) => h('div', { class: 'note' }, h('div', null, kids));

/**
 * One song: a circle for selecting (only drawn while you select many songs), cover, title, artist, a check mark (saved on this device) and a menu.
 * grip: true in a playlist that has 2 or more songs: the handle at the end of the row to drag the song to another place (js/reorder.js).
 */
export function songRow(id, { ids, ctx, rank, listen, grip } = {}) {
  const t = info(id);
  if (!t) return null;
  const playing = currentId() === id;
  const picked = isPicked(id);
  const row = h(
    'div',
    { class: 'row' + (playing ? ' playing' : '') + (rank ? ' ranked' : '') + (picked ? ' picked' : '') + (grip ? ' sortable' : ''), 'data-id': id },
    h('button', { type: 'button', class: 'pick', role: 'checkbox', 'aria-checked': picked ? 'true' : 'false', 'aria-label': 'Select ' + t.title }, h('span', { class: 'pick-dot' }, icon('check', 18))),
    // In the "Most played" list: the place (1 to 5) in front, and the time listened where the length of the song usually is.
    rank ? h('span', { class: 'rank', 'aria-hidden': 'true', text: String(rank) }) : null,
    h(
      'button',
      { type: 'button', class: 'row-play', 'aria-current': playing ? 'true' : null, onclick: () => playIds(ids || [id], id) },
      cover(t),
      h('div', { class: 'row-text' }, h('div', { class: 'row-title', text: t.title }), h('div', { class: 'row-sub', text: t.artist || t.album || 'Unknown artist' }))
    ),
    listen != null
      ? h('span', { class: 'dur', title: 'Time you listened to this song' }, h('span', { class: 'sr', text: 'Listened ' }), h('span', { class: 'dur-t', text: listen }))
      : h('span', { class: 'dur', text: t.d ? fmtTime(t.d) : '' }),
    h('span', { class: 'badge ok', role: 'img', title: 'Saved on this device. Plays with no internet.', 'aria-label': 'Saved on this device' }, icon('saved', 24)),
    h('button', { type: 'button', class: 'ib', 'aria-label': 'More options for ' + t.title, onclick: () => songMenu(id, ctx) }, icon('more', 20)),
    grip ? h('button', { type: 'button', class: 'ib grip', 'aria-label': 'Move ' + t.title, title: 'Drag to move this song. With the keyboard, press the up or down arrow.' }, icon('grip', 22)) : null
  );
  tagRow(row, ids || [id]);
  return row;
}

// Long lists show the first 400 songs and a button for more, so a slow phone stays quick.
// Playing a song still queues the whole list.
export const STEP = 400;
export const moreButton = (total, shown, again) =>
  total > shown ? [h('div', { class: 'sec' }, h('button', { type: 'button', class: 'btn', onclick: again }, `Show more (${fmtCount(total - shown)} left)`))] : [];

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
          'Add songs from this device. Saved songs play with no internet.',
          h('button', { type: 'button', class: 'btn fill', onclick: () => pickFiles(false) }, icon('plus', 18), 'Add songs')
        )
      );
      return;
    }
    tools.hidden = false;
    const nq = norm(query);
    const list = sortSongs(nq ? all.filter((t) => (t._n ??= norm(`${t.title} ${t.artist} ${t.album}`)).includes(nq)) : all.slice());
    const ids = list.map((t) => t.id);
    count.textContent = nq ? `${fmtCount(list.length)} of ${plural(all.length, 'song')}` : plural(all.length, 'song');
    listBox.replaceChildren(
      ...(list.length
        ? [...ids.slice(0, shown).map((id) => songRow(id, { ids })), ...moreButton(ids.length, shown, () => ((shown += STEP), fill()))]
        : [h('p', { class: 'hint', text: 'No songs match your search.' })])
    );
  }
  search.addEventListener('input', debounce(() => ((query = search.value), (shown = STEP), fill()), 120));
  sort.addEventListener('change', () => ((sortBy = sort.value), (shown = STEP), fill()));
  fill();
  return { title: 'Offline songs', back: '#/library', actions: addButtons(), body: h('div', null, ios, tools, count, listBox), refresh: fill, selectable: true };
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
  return menu(p.name, playlistSub(p.ids.filter((x) => info(x))), [
    { label: 'Rename', icon: 'edit', run: () => renamePlaylist(id) },
    ...photoItems(p),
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
  const wish = await askNewPlaylist();
  if (!wish) return;
  const made = newPlaylist(wish.name);
  location.hash = '#/playlist/' + made.id;
  if (wish.photo && !(await setPlaylistCover(made.id, wish.photo))) toast(NO_ROOM);
}

/** One row per playlist you made: cover, name, how many songs, and a menu. */
export function playlistRows() {
  return state.playlists.map((p) => {
    const ids = p.ids.filter((x) => info(x));
    return h(
      'div',
      { class: 'row' },
      h('a', { class: 'row-play', href: '#/playlist/' + p.id }, p.cover ? photoCover(p.cover) : cover(info(ids[0]) || { id: p.id }), h('div', { class: 'row-text' }, h('div', { class: 'row-title', text: p.name }), h('div', { class: 'row-sub', text: playlistSub(ids) }))),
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
          'Make a playlist to keep songs together. The songs stay on this device.',
          h('button', { type: 'button', class: 'btn fill', onclick: newPlaylistFlow }, icon('plus', 18), 'New playlist')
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
    actions: [h('button', { type: 'button', class: 'btn small fill', onclick: newPlaylistFlow }, icon('plus', 18), 'New')],
    body: box,
    refresh: fill,
  };
}

export function viewPlaylist(id) {
  if (!playlistById(id)) {
    location.replace('#/library');
    return { title: '', actions: [], body: h('div'), refresh() {} };
  }
  const box = h('div');
  const said = h('p', { class: 'sr', role: 'status' }); // tells a keyboard user where a song went
  let shown = STEP;
  const ids = () => (playlistById(id)?.ids || []).filter((x) => info(x));
  // Dragging a song to another place: only here, in a playlist you made (js/reorder.js). The new order is saved at the drop.
  // The screen does not redraw its rows while a song is being dragged; it catches up when the song has settled.
  let late = false;
  let refocus = null;
  const sorter = sortable(box, {
    canStart: () => !isSelecting(),
    onMove: (order, how) => {
      if (how) (refocus = how.id), (said.textContent = how.said);
      reorderPlaylist(id, [...order, ...ids().slice(shown)]); // the songs below "Show more" are not drawn, and they stay where they are
    },
    onIdle: () => late && ((late = false), fill()),
  });
  // The picture at the top: your own photo, or else the covers of the songs. Tap it to add, change or remove your photo.
  const coverBtn = h('button', { type: 'button', class: 'pl-cover', onclick: () => tapCover() });
  let drawn = '';
  function paintCover(p, list) {
    coverBtn.setAttribute('aria-label', p.cover ? 'Change the playlist photo' : 'Add a photo to the playlist');
    const art = playlistArt(list, p.id, p.cover);
    // only a new picture is put in, so it does not blink while songs play
    if (art.outerHTML !== drawn) (drawn = art.outerHTML), coverBtn.replaceChildren(art, h('span', { class: 'pl-badge', 'aria-hidden': 'true' }, icon('image', 18)));
  }
  function tapCover() {
    const p = playlistById(id);
    if (p?.cover) menu(p.name, '', photoItems(p));
    else if (p) choosePlaylistPhoto(id);
  }
  function fill() {
    const p = playlistById(id);
    if (!p) return void (location.hash = '#/library');
    const list = ids();
    paintCover(p, list);
    const parts = [h('p', { class: 'count', text: playlistSub(list) })];
    if (list.length) parts.push(...list.slice(0, shown).map((x) => songRow(x, { ids: list, ctx: { playlistId: id }, grip: list.length > 1 })), ...moreButton(list.length, shown, () => ((shown += STEP), fill())));
    else parts.push(h('p', { class: 'hint', text: 'This playlist is empty. Use the song menu to add songs.' }));
    box.replaceChildren(...parts);
    if (refocus) {
      box.querySelector(`.row[data-id="${CSS.escape(refocus)}"] .grip`)?.focus();
      refocus = null;
    }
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
    body: h('div', null, h('div', { class: 'pl-head' }, coverBtn), box, said),
    refresh: () => (sorter.busy() ? (late = true) : fill()),
    selectable: true,
  };
}

// ---------- Settings ----------

/** The theme picker: one choice per color theme, each drawn in its own colors. The choice is kept on this device (js/theme.js). */
function themePicker() {
  const now = currentTheme();
  const group = h('div', { class: 'themes', role: 'radiogroup', 'aria-label': 'Color theme' },
    THEMES.map((t) =>
      h('label', { class: 'theme' },
        h('input', { class: 'sr', type: 'radio', name: 'theme', value: t.id, checked: t.id === now }),
        // The little preview carries its own data-theme, so it shows that theme's real colors whatever theme is on now.
        h('span', { class: 'sw-wrap' },
          h('span', { class: 'swatch', 'data-theme': t.id, 'aria-hidden': 'true' },
            h('i', { class: 'sw-card' }, h('i', { class: 'sw-line' }), h('i', { class: 'sw-line short' })),
            h('i', { class: 'sw-dot' }, icon('check', 14)),
            h('i', { class: 'sw-bar' }))),
        h('span', { class: 'theme-name', text: t.name }),
        h('span', { class: 'theme-note', text: t.note }))));
  group.addEventListener('change', (e) => setTheme(e.target.value));
  return h('div', { class: 'setting' }, h('h3', { text: 'Theme' }), h('p', { class: 'hint', text: 'Pick the colors you like. Your choice is saved on this device.' }), group);
}

/**
 * The Performance layout switch, right under Theme: Off (the clean layout) or On (the party deck: quick actions, the queue, and the full player
 * controls). It looks like the theme picker (a radio group, so the arrow keys work). The choice is kept on this device (js/layout.js).
 * The selected side shows a check mark, the other an empty circle; the colors come from the active theme.
 */
function layoutPicker() {
  const now = currentLayout();
  const group = h('div', { class: 'seg', role: 'radiogroup', 'aria-label': 'Performance layout' },
    LAYOUTS.map((l) =>
      h('label', { class: 'seg-opt' },
        h('input', { class: 'sr', type: 'radio', name: 'layout', value: l.id, checked: l.id === now }),
        h('span', { class: 'seg-face' },
          h('span', { class: 'seg-ic seg-off', 'aria-hidden': 'true' }, icon('circle', 18)),
          h('span', { class: 'seg-ic seg-on', 'aria-hidden': 'true' }, icon('saved', 18)),
          h('span', { text: l.name })))));
  group.addEventListener('change', (e) => setLayout(e.target.value));
  return h('div', { class: 'setting layout-setting' },
    h('h3', { text: 'Performance layout' }),
    h('p', { class: 'hint', text: 'Toggle on for the full party deck layout with quick actions, queue, and player controls.' }),
    group);
}

/** Small switches, under the layout switch: which parts Home shows. All are on until you switch one off (js/sections.js). */
function homeSections() {
  const row = ({ id, name, note }) =>
    h('label', { class: 'mini-row' },
      h('span', { class: 'mini-name' }, name, note ? h('span', { class: 'mini-note', text: note }) : null),
      h('input', { class: 'sr', type: 'checkbox', role: 'switch', checked: isShown(id), onchange: (e) => setShown(id, e.target.checked) }),
      h('span', { class: 'mini-sw', 'aria-hidden': 'true' }));
  return h('div', { class: 'setting home-sections', role: 'group', 'aria-labelledby': 'home-sections-title' },
    h('h4', { class: 'mini-h', id: 'home-sections-title', text: 'Show on Home' }),
    SECTIONS.map(row));
}

export function viewSettings() {
  const box = h('div');
  const themes = themePicker();
  const layout = layoutPicker();
  const onHome = homeSections();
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
          if (await confirmBox('Remove all music from this device?', 'Songs, covers, playlists, likes and your listening time on this device will be deleted.', 'Remove everything', true)) {
            await wipeAll();
            resetLists();
            resetStats();
            fillStorage();
          }
        },
      }, icon('trash', 18), 'Remove all music')
    );
  }

  function fill() {
    const install = h('div', { class: 'setting' }, h('h3', { text: fromFile ? 'On this computer' : 'Install on this device' }));
    if (fromFile) install.append(h('p', { class: 'hint', text: 'You opened this app from a file, so it works with no internet. Your music is saved in this browser: keep opening the app with the same browser, and do not clear its site data.' }), h('p', { class: 'hint', text: 'To use it on your phone, open the app link there and add it to the Home Screen. The README file explains how.' }));
    else if (isStandalone()) install.append(h('p', { class: 'hint', text: 'The app is installed. It opens with no internet.' }));
    else if (canPrompt()) install.append(h('p', { class: 'hint', text: 'Install it to open it like any other app and keep your music safe.' }), h('button', { type: 'button', class: 'btn fill', onclick: () => promptInstall() }, icon('phone', 18), 'Install app'));
    else if (isIOS()) install.append(h('p', { class: 'hint', text: 'Tap the Share button in Safari, then choose Add to Home Screen.' }));
    else install.append(h('p', { class: 'hint', text: 'In Chrome or Edge, open the browser menu and choose Install app, or Add to Home screen.' }));

    const about = h('div', { class: 'setting' }, h('h3', { text: 'About' }),
      h('p', { class: 'hint', text: 'Offline Party Music is a private player for you and your friends. Please only use music you have the right to use.' }),
      fine() ? h('p', { class: 'hint', text: 'Keys: Space play or pause, Left and Right skip 5 seconds, N next, P previous.' }) : null);
    const offline = h('div', { class: 'setting' }, h('h3', { text: 'No internet needed to listen' }),
      h('p', { class: 'hint', text: 'Songs saved on this device play with no internet, even in airplane mode. You need internet only to open the app link the first time.' }));
    box.replaceChildren(themes, layout, onHome, offline, install, storage, about);
    fillStorage();
  }
  fill();
  return {
    title: 'Settings',
    back: '#/home',
    actions: [],
    body: box,
    refresh: (w) => {
      if (w.has('settings') || w.has('install')) fill();
      else if (w.has('songs')) fillStorage();
    },
  };
}
