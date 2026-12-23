// Things you do from the screens: add songs from this device, the song menu, and the playlist picker.

import { h, icon, toast, menu, modal, ask, confirmBox } from './ui.js';
import { state, info, addFiles, removeSongs, newPlaylist, addToPlaylist, removeFromPlaylist, playlistById, keepStorage, isFull } from './store.js';
import { addNext, addEnd } from './player.js';
import { isLiked, toggleLike } from './likes.js';
import { plural, fmtCount } from './util.js';

/** A message that stays on screen until close() is called. */
export function busy(text) {
  const t = h('div', { class: 'toast', 'data-busy': '1' }, h('span', { text }));
  document.getElementById('toasts').append(t);
  return { set: (s) => (t.firstChild.textContent = s), close: () => t.remove() };
}

export function pickFiles(folder = false) {
  const inp = h('input', { type: 'file', multiple: true, hidden: true, accept: folder ? null : 'audio/*,.mp3,.m4a,.aac,.flac,.ogg,.oga,.opus,.wav' });
  if (folder) inp.setAttribute('webkitdirectory', '');
  inp.addEventListener('change', () => {
    const files = [...inp.files];
    inp.remove();
    if (files.length) addFilesFlow(files);
  });
  inp.addEventListener('cancel', () => inp.remove());
  document.body.append(inp);
  inp.click();
}

export async function addFilesFlow(files) {
  const b = busy('Adding songs');
  try {
    const r = await addFiles(files, (i, n) => b.set(`Adding songs ${fmtCount(Math.min(i + 1, n))} of ${fmtCount(n)}`));
    b.close();
    let msg = r.added ? `Added ${plural(r.added, 'song')}` : r.duplicates ? 'Those songs are already here' : 'No songs added';
    if (r.skipped) msg += `, ${fmtCount(r.skipped)} not music`;
    if (r.failed) msg += `, ${fmtCount(r.failed)} could not be read`;
    toast(msg);
    keepStorage();
  } catch (e) {
    b.close();
    toast(isFull(e) ? 'This device is full. Remove some songs and try again.' : 'Could not add those songs.');
  }
}

const NEW_LIST = Symbol('new playlist');

/** Does this playlist already hold every one of these songs? Then there is nothing to add to it. */
const holdsAll = (p, ids) => ((have) => ids.every((id) => have.has(id)))(new Set(p.ids));

/**
 * "Add to a playlist" for one song (the song menu, the player) or for many (selecting songs): the playlists you made, and "New playlist".
 * A playlist that already holds ALL of the songs is left out, because nothing could be added to it. When you have playlists but every one of them
 * holds the songs already, a short message says so (and "New playlist" is still there).
 * Resolves with { name, added } once the songs are in a playlist, or null when nothing was added (closed, or the name was not given).
 */
export async function pickPlaylist(ids) {
  ids = [...new Set(ids)];
  const choice = await modal('menu', (close) => {
    const open = state.playlists.filter((p) => !holdsAll(p, ids));
    const full = state.playlists.length > 0 && !open.length;
    return [
      h('h2', { class: 'dlg-title', text: 'Add to a playlist' }),
      full ? h('p', { class: 'dlg-sub all-in', role: 'status', text: ids.length === 1 ? 'This song is already in all your playlists.' : 'These songs are already in all your playlists.' }) : null,
      h(
        'div',
        { class: 'menu' },
        h('button', { type: 'button', class: 'menu-item', onclick: () => close(NEW_LIST) }, icon('plus', 20), h('span', { text: 'New playlist' })),
        open.map((p) => h('button', { type: 'button', class: 'menu-item', 'data-playlist': p.id, onclick: () => close(p.id) }, icon('list', 20), h('span', { text: p.name })))
      ),
    ];
  });
  if (!choice) return null;
  const said = (n, name) => toast(!n ? `Already in "${name}"` : ids.length === 1 ? `Added to "${name}"` : `Added ${plural(n, 'song')} to "${name}"`);
  if (choice === NEW_LIST) {
    const name = await ask('New playlist', { ok: 'Create', placeholder: 'Playlist name' });
    if (!name) return null;
    const made = newPlaylist(name, ids);
    said(made.ids.length, made.name);
    return { name: made.name, added: made.ids.length };
  }
  const p = playlistById(choice);
  if (!p) return null; // the playlist was deleted while the list was open
  const added = addToPlaylist(p.id, ids);
  said(added, p.name);
  return { name: p.name, added };
}

export function songMenu(id, ctx = {}) {
  const t = info(id);
  if (!t) return;
  return menu(t.title, t.artist, [
    { label: 'Play next', icon: 'queue', run: () => (addNext([id]), toast('Will play next')) },
    { label: 'Add to queue', icon: 'plus', run: () => (addEnd([id]), toast('Added to the queue')) },
    { label: isLiked(id) ? 'Remove from liked songs' : 'Like this song', icon: 'heart', run: () => toast(toggleLike(id) ? 'Added to liked songs' : 'Removed from liked songs') },
    { label: 'Add to a playlist', icon: 'list', run: () => pickPlaylist([id]) },
    ctx.playlistId ? { label: 'Remove from this playlist', icon: 'x', run: () => removeFromPlaylist(ctx.playlistId, id) } : null,
    {
      label: 'Remove from this device',
      icon: 'trash',
      danger: true,
      run: async () => {
        if (await confirmBox('Remove this song?', 'It will be deleted from this device.', 'Remove', true)) removeSongs([id]);
      },
    },
  ]);
}
