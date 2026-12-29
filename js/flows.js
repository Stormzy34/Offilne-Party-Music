// Things you do from the screens: add songs from this device, the song menu, the playlist picker, and your own photo for a playlist.

import { h, icon, cover, photoCover, toast, menu, modal, confirmBox } from './ui.js';
import { state, info, addFiles, removeSongs, newPlaylist, addToPlaylist, removeFromPlaylist, playlistById, setPlaylistCover, keepStorage, isFull } from './store.js';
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

// ---------- your own photo for a playlist ----------

export const NO_ROOM = 'This device is full. The photo was not saved.';
const BAD_PHOTO = 'That photo could not be opened. Try a JPG or PNG photo.';

/** A square piece of a picture, drawn at `size` pixels. `fill` shows through the see-through parts of a picture. */
function square(src, x, y, side, size, fill) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  if (fill) {
    g.fillStyle = fill;
    g.fillRect(0, 0, size, size);
  }
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, x, y, side, side, 0, 0, size, size);
  return c;
}

/** A photo of yours as a small square JPEG (the middle of it, at most 600 px), so it takes little room and works offline. '' if it cannot be opened. */
export async function photoToCover(file, max = 600) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise((resolve, reject) => ((img.onload = resolve), (img.onerror = reject), (img.src = url)));
    let side = Math.min(img.naturalWidth, img.naturalHeight);
    if (!side) return '';
    const size = Math.min(max, side);
    let pic = img;
    let x = (img.naturalWidth - side) / 2;
    let y = (img.naturalHeight - side) / 2;
    while (side > size * 2) {
      // a big photo is halved first: one big step down looks rough
      const half = Math.round(side / 2);
      pic = square(pic, x, y, side, half);
      side = half;
      x = y = 0;
    }
    const behind = getComputedStyle(document.documentElement).getPropertyValue('--cover-bg').trim() || '#1e2352';
    const data = square(pic, x, y, side, size, behind).toDataURL('image/jpeg', 0.84);
    return data.startsWith('data:image/jpeg') ? data : '';
  } catch {
    return '';
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Opens the photo picker of the phone or the PC. done(data) gets the small picture, or '' when the file is not a picture this device can open. */
function pickPhoto(done, host = document.body) {
  const inp = h('input', { type: 'file', accept: 'image/*', hidden: true });
  inp.addEventListener('change', async () => {
    const file = inp.files[0];
    inp.remove();
    if (file) done(await photoToCover(file));
  });
  inp.addEventListener('cancel', (e) => (e.stopPropagation(), inp.remove()));
  host.append(inp);
  inp.click();
}

/** Picks a photo for a playlist you already have. */
export function choosePlaylistPhoto(id) {
  pickPhoto(async (data) => {
    if (!playlistById(id)) return; // the playlist was deleted while the picker was open
    if (!data) return toast(BAD_PHOTO);
    toast((await setPlaylistCover(id, data)) ? 'Photo saved' : NO_ROOM);
  });
}

export async function removePlaylistPhoto(id) {
  const before = playlistById(id)?.cover;
  if (!before) return;
  await setPlaylistCover(id, '');
  toast('Photo removed', { action: 'Undo', onAction: () => setPlaylistCover(id, before) });
}

/** The choices about the photo of a playlist, for its menus. */
export const photoItems = (p) => [
  { label: p.cover ? 'Change photo' : 'Add photo', icon: 'image', run: () => choosePlaylistPhoto(p.id) },
  p.cover ? { label: 'Remove photo', icon: 'x', run: () => removePlaylistPhoto(p.id) } : null,
];

/** "New playlist": a name, and your own photo if you like. Resolves with { name, photo }, or null (closed, or no name). */
export function askNewPlaylist() {
  return modal('ask', (close) => {
    let photo = '';
    const input = h('input', { type: 'text', class: 'field', placeholder: 'Playlist name', 'aria-label': 'New playlist', maxlength: '80' });
    const art = h('div', { class: 'pl-pick-art' });
    const said = h('p', { class: 'hint pl-said', role: 'status' });
    const got = (data) => {
      said.textContent = data ? '' : BAD_PHOTO;
      if (data) photo = data;
      paint();
    };
    const choose = h('button', { type: 'button', class: 'btn small', onclick: () => pickPhoto(got, form) });
    const remove = h('button', { type: 'button', class: 'btn small quiet', onclick: () => ((photo = ''), paint(), choose.focus()) }, 'Remove photo');
    function paint() {
      art.replaceChildren(photo ? photoCover(photo) : cover({ id: 'new playlist' }));
      choose.replaceChildren(icon('image', 18), photo ? 'Change photo' : 'Choose photo');
      remove.hidden = !photo;
    }
    const form = h(
      'form',
      {
        onsubmit: (e) => {
          e.preventDefault();
          const name = input.value.trim();
          if (!name && photo) return (said.textContent = 'Give your playlist a name.'), input.focus(); // the chosen photo is not thrown away
          close(name ? { name, photo } : null);
        },
      },
      h('h2', { class: 'dlg-title', text: 'New playlist' }),
      h('div', { class: 'pl-pick' }, art, h('div', { class: 'pl-pick-btns' }, choose, remove)),
      said,
      input,
      h('div', { class: 'dlg-actions' }, h('button', { type: 'button', class: 'btn quiet', onclick: () => close(null) }, 'Cancel'), h('button', { type: 'submit', class: 'btn fill' }, 'Create'))
    );
    paint();
    setTimeout(() => input.focus(), 50);
    return form;
  });
}

// ---------- the playlist picker ----------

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
    const wish = await askNewPlaylist();
    if (!wish) return null;
    const made = newPlaylist(wish.name, ids);
    said(made.ids.length, made.name);
    if (wish.photo && !(await setPlaylistCover(made.id, wish.photo))) toast(NO_ROOM);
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
