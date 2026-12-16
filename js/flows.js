// Things you do from the screens: add songs from this device, the song menu, and the playlist picker.

import { h, icon, toast, menu, modal, ask, confirmBox } from './ui.js';
import { state, info, addFiles, removeSongs, newPlaylist, addToPlaylist, removeFromPlaylist, keepStorage, isFull } from './store.js';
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

export function pickPlaylist(ids) {
  return modal('menu', (close) => [
    h('h2', { class: 'dlg-title', text: 'Add to a playlist' }),
    h(
      'div',
      { class: 'menu' },
      h(
        'button',
        {
          type: 'button',
          class: 'menu-item',
          onclick: async () => {
            close();
            const name = await ask('New playlist', { ok: 'Create', placeholder: 'Playlist name' });
            if (name) {
              newPlaylist(name, ids);
              toast(`Added to "${name}"`);
            }
          },
        },
        icon('plus', 20),
        h('span', { text: 'New playlist' })
      ),
      state.playlists.map((p) =>
        h(
          'button',
          {
            type: 'button',
            class: 'menu-item',
            onclick: () => {
              close();
              addToPlaylist(p.id, ids);
              toast(`Added to "${p.name}"`);
            },
          },
          icon('list', 20),
          h('span', { text: p.name })
        )
      )
    ),
  ]);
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
