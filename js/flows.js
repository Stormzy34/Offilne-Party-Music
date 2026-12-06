// Things you do from the screens: add files, song menus, playlist picker, save offline. (Importing a list lives in import-flow.js.)

import { h, icon, toast, menu, modal, ask, confirmBox } from './ui.js';
import { state, addFiles, removeSongs, newPlaylist, addToPlaylist, removeFromPlaylist, keepStorage, isFull, storageInfo } from './store.js';
import { lib, info, saveOffline, pending, sizeOf, dl } from './library.js';
import { addNext, addEnd } from './player.js';
import { isLiked, toggleLike } from './likes.js';
import { fmtBytes } from './util.js';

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
    const r = await addFiles(files, (i, n) => b.set(`Adding songs ${Math.min(i + 1, n)} of ${n}`));
    b.close();
    let msg = r.added ? `Added ${r.added} song${r.added === 1 ? '' : 's'}` : r.duplicates ? 'Those songs are already here' : 'No songs added';
    if (r.skipped) msg += `, ${r.skipped} not music`;
    if (r.failed) msg += `, ${r.failed} could not be read`;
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
  const saved = state.tracks.has(id);
  return menu(t.title, t.artist, [
    { label: 'Play next', icon: 'queue', run: () => (addNext([id]), toast('Will play next')) },
    { label: 'Add to queue', icon: 'plus', run: () => (addEnd([id]), toast('Added to the queue')) },
    { label: isLiked(id) ? 'Remove from liked songs' : 'Like this song', icon: 'heart', run: () => toast(toggleLike(id) ? 'Added to liked songs' : 'Removed from liked songs') },
    { label: 'Add to a playlist', icon: 'list', run: () => pickPlaylist([id]) },
    !saved && lib.index.has(id) ? { label: `Save on this device (${fmtBytes(t.size || 0)})`, icon: 'down', run: () => saveFlow([id], t.title) } : null,
    ctx.playlistId ? { label: 'Remove from this playlist', icon: 'x', run: () => removeFromPlaylist(ctx.playlistId, id) } : null,
    saved
      ? {
          label: 'Remove from this device',
          icon: 'trash',
          danger: true,
          run: async () => {
            if (await confirmBox('Remove this song?', 'It will be deleted from this device.', 'Remove', true)) removeSongs([id]);
          },
        }
      : null,
  ]);
}

/** Saves songs from the shared library onto this device, with a space check and a size warning. */
export async function saveFlow(ids, label = '') {
  const todo = pending(ids);
  if (!todo.length) return toast('Already saved on this device');
  if (dl.running) return toast('Another playlist is saving. Wait until it finishes.');
  const size = sizeOf(todo);
  const s = await storageInfo();
  if (s.quota && s.usage + size > s.quota * 0.95) return toast(`Not enough space on this device for ${fmtBytes(size)}.`);
  if (size > 1e9 && !(await confirmBox(`Save ${fmtBytes(size)}?`, `${todo.length} songs will be stored on this device.`, 'Save offline'))) return;
  toast(`Saving ${todo.length} song${todo.length === 1 ? '' : 's'}`);
  await saveOffline(todo, label);
  if (dl.stopped) toast('Stopped. The songs saved so far are on this device.');
  else if (dl.error === 'full') toast('This device is full. Remove some songs and try again.');
  else if (dl.failed) toast(`${dl.failed} song${dl.failed === 1 ? '' : 's'} could not be saved. Try again.`);
  else toast('Saved. These songs now play with no internet.');
}

/** Everything we can match against: songs on this device first, then the shared library. */
export function matchPool() {
  const pool = [...state.tracks.values()];
  const seen = new Set(pool.map((t) => t.id));
  for (const e of lib.index.values()) if (!seen.has(e.id)) pool.push(e);
  return pool;
}

export const toWanted = (w) => ({ title: w.title, artists: w.artists || [], album: w.album || '' });

/** "https://x.trycloudflare.com/?k=abc" -> the library address and key. */
export function parseJoinLink(text) {
  try {
    const u = new URL(String(text).trim());
    return { libUrl: u.searchParams.get('lib') || u.origin + u.pathname.replace(/[^/]*$/, ''), libKey: u.searchParams.get('k') || '' };
  } catch {
    return null;
  }
}
