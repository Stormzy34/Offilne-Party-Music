// Home and Library: the two main screens, built like a streaming app.
// Songs saved on this device play with no internet. Nothing here needs a connection.

import { h, icon, cover, menu } from './ui.js';
import { state, songs } from './store.js';
import { lib, info, pending } from './library.js';
import { currentId, playIds } from './player.js';
import { recentIds, likedIds } from './likes.js';
import { fmtBytes, norm, coverKeyOf, debounce } from './util.js';
import { songRow, emptyState, plural, note, newPlaylistFlow, playlistRows, iosNote, fine, moreButton, STEP } from './views.js';
import { pickFiles } from './flows.js';
import { importFlow } from './import-flow.js';

/** The gear button that opens Settings. */
export const gearLink = () => h('a', { class: 'ib', href: '#/settings', 'aria-label': 'Settings' }, icon('gear', 24));

/** Marks the playing song in a list without rebuilding the list (so a scrolled row strip stays where it is). */
export function markPlaying(root) {
  const cur = currentId();
  for (const r of root.querySelectorAll('.row[data-id]')) {
    const on = r.dataset.id === cur;
    r.classList.toggle('playing', on);
    const b = r.querySelector('.row-play');
    if (on) b?.setAttribute('aria-current', 'true');
    else b?.removeAttribute('aria-current');
  }
}

/** Rebuild when one of `redo` changed; for a pure player change only move the "playing" mark. */
const refresher = (fill, root, redo) => (w) => {
  if ([...w].some((x) => redo.includes(x))) fill();
  else if (w.has('player')) markPlaying(root);
};

const chunk = (a, n) => {
  const out = [];
  for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n));
  return out;
};

const secHead = (title, linkText, href) => h('div', { class: 'sec-h' }, h('h2', { text: title }), href && linkText ? h('a', { href, text: linkText }) : null);

/** Square picture for a playlist: four different covers when there are that many, else one cover. */
function art(ids, fallbackId) {
  const recs = ids.map((id) => info(id)).filter(Boolean);
  const seen = new Set();
  const distinct = [];
  for (const t of recs) {
    const k = t.coverKey || coverKeyOf(t);
    if (k && state.covers.has(k) && !seen.has(k)) {
      seen.add(k);
      distinct.push(t);
    }
  }
  const box = h('div', { class: 'art' });
  if (distinct.length >= 4) {
    box.classList.add('quad');
    box.append(...distinct.slice(0, 4).map((t) => cover(t)));
  } else box.append(cover(distinct[0] || recs[0] || { id: fallbackId }));
  return box;
}

function card(href, ids, name, sub, fallbackId, badge) {
  const a = art(ids, fallbackId);
  if (badge) {
    a.append(h('span', { class: 'card-badge' + (badge === 'saved' ? ' ok' : ''), role: 'img', 'aria-label': badge === 'saved' ? 'Saved on this device' : 'Not saved yet' }, icon(badge === 'saved' ? 'saved' : 'dlcircle', 22)));
  }
  return h('a', { class: 'card', href }, a, h('div', { class: 'card-name', text: name }), h('div', { class: 'card-sub', text: sub }));
}

/** Rows in columns of three that you swipe sideways, like the quick picks of a streaming app. */
function pager(ids) {
  return h('div', { class: 'pager' }, chunk(ids, 3).map((c) => h('div', { class: 'page' }, c.map((id) => songRow(id, { ids })))));
}

// ---------- Home ----------

export function viewHome() {
  const search = h('input', { type: 'search', class: 'field', placeholder: 'Search songs', 'aria-label': 'Search songs', autocomplete: 'off' });
  const tools = h('div', { class: 'tools' }, h('div', { class: 'search' }, icon('search', 18), search));
  const body = h('div');
  let q = '';

  const results = (nq) => {
    const pool = [...songs(), ...[...lib.index.values()].filter((e) => !state.tracks.has(e.id))];
    return pool.filter((t) => (t._n ??= norm(`${t.title} ${t.artist} ${t.album}`)).includes(nq));
  };

  function fill() {
    const nq = norm(q);
    if (nq) {
      const ids = results(nq).map((t) => t.id);
      body.replaceChildren(
        ...[
          ids.length ? h('p', { class: 'count', text: `${plural(ids.length, 'song')} found` }) : null,
          ...(ids.length ? ids.slice(0, 60).map((id) => songRow(id, { ids })) : [h('p', { class: 'hint', text: 'No songs match your search.' })]),
          ids.length > 60 ? h('p', { class: 'hint', text: 'Showing the first 60. Type more to narrow it down.' }) : null,
        ].filter(Boolean)
      );
      return;
    }

    const have = songs();
    const mine = state.playlists;
    if (!have.length && !mine.length && !lib.index.size) {
      body.replaceChildren(
        ...[
          iosNote(),
          emptyState(
            'Add your first songs',
            'This app has no music inside. Add songs from this device, or connect to a friend’s library. Songs saved on this device play with no internet. With internet you can also play a Spotify or YouTube link.',
            h('button', { type: 'button', class: 'btn fill', onclick: () => pickFiles(false) }, icon('plus', 18), 'Add songs'),
            h('button', { type: 'button', class: 'btn', onclick: () => importFlow('any') }, icon('listplus', 18), 'Import a playlist'),
            h('a', { class: 'btn', href: '#/online' }, icon('link', 18), 'Play a link'),
            h('a', { class: 'btn', href: '#/shared' }, icon('cloud', 18), 'Shared library')
          ),
        ].filter(Boolean)
      );
      return;
    }

    const parts = [iosNote(), h('div', { class: 'tiles' }, onlineTile())];
    if (have.length) {
      const recent = recentIds().filter((id) => state.tracks.has(id));
      const rest = have
        .slice()
        .sort((a, b) => (b.added || 0) - (a.added || 0))
        .map((t) => t.id)
        .filter((id) => !recent.includes(id));
      parts.push(secHead('Quick picks', 'See all', '#/songs'), pager([...recent, ...rest].slice(0, 18)));
    }
    if (mine.length) {
      parts.push(
        secHead('Your playlists', 'See all', '#/library'),
        h('div', { class: 'cards' }, mine.slice(0, 12).map((p) => card('#/playlist/' + p.id, p.ids, p.name, plural(p.ids.filter((x) => info(x)).length, 'song'), p.id)))
      );
    } else if (have.length) {
      parts.push(
        h('div', { class: 'sec' },
          note(
            h('b', { text: 'Have a playlist on Spotify or YouTube? ' }),
            'Bring it in as a list. The app finds the songs in your music.',
            h('div', null, h('button', { type: 'button', class: 'btn small', onclick: () => importFlow('any') }, icon('listplus', 18), 'Import a playlist'))
          ))
      );
    }
    if (lib.index.size) {
      const all = { id: 'all', name: 'All songs', ids: [...lib.index.keys()] };
      parts.push(
        secHead('From ' + (lib.name || 'the shared library'), 'See all', '#/shared'),
        h('div', { class: 'cards' },
          [...lib.playlists.filter((p) => p.ids.length), all].slice(0, 13).map((p) => card('#/shared/' + encodeURIComponent(p.id), p.ids, p.name, plural(p.ids.length, 'song'), p.id, pending(p.ids).length ? 'dl' : 'saved')))
      );
    }
    body.replaceChildren(...parts.filter(Boolean));
  }

  search.addEventListener('input', debounce(() => ((q = search.value), fill()), 120));
  fill();
  const redo = ['songs', 'playlists', 'lib', 'all'];
  return { title: 'Home', actions: [gearLink()], body: h('div', null, tools, body), refresh: refresher(fill, body, redo) };
}

// ---------- Library ----------

function tile({ href, onclick, ic, cls = '', title, sub }) {
  const kids = [
    h('span', { class: 'ico' }, icon(ic, 26)),
    h('span', { class: 'tile-text' }, h('span', { class: 'tile-title', text: title }), h('span', { class: 'tile-sub', text: sub })),
    icon('right', 20),
  ];
  return href ? h('a', { class: 'tile ' + cls, href }, kids) : h('button', { type: 'button', class: 'tile ' + cls, onclick }, kids);
}

const onlineTile = () => tile({ href: '#/online', ic: 'link', cls: 'online', title: 'Play a link', sub: 'Spotify or YouTube. Needs internet.' });

export function viewLibrary() {
  const box = h('div');
  function fill() {
    const nRecent = recentIds().filter((id) => info(id)).length;
    const nLiked = likedIds().filter((id) => info(id)).length;
    const n = state.tracks.size;
    let bytes = 0;
    for (const t of state.tracks.values()) bytes += t.size || 0;
    box.replaceChildren(
      h('div', { class: 'tiles' },
        tile({ href: '#/recent', ic: 'history', cls: 'recent', title: 'Recently played', sub: plural(nRecent, 'song') }),
        tile({ href: '#/liked', ic: 'heart', cls: 'liked', title: 'Liked songs', sub: plural(nLiked, 'song') }),
        tile({ href: '#/songs', ic: 'saved', cls: 'offline', title: 'Offline songs', sub: n ? `${plural(n, 'song')} on this device, ${fmtBytes(bytes)}. No internet needed.` : 'Nothing saved yet. Saved songs play with no internet.' }),
        onlineTile()),
      secHead('Bring in your music'),
      h('div', { class: 'tiles' },
        tile({ onclick: () => importFlow('spotify'), ic: 'listplus', cls: 'flat', title: 'Import from Spotify', sub: 'Paste a song or playlist link, or use a file' }),
        tile({ onclick: () => importFlow('youtube'), ic: 'listplus', cls: 'flat', title: 'Import from YouTube', sub: 'Paste a song or playlist link, or use a file' }),
        tile({ href: '#/shared', ic: 'cloud', cls: 'flat', title: 'Shared library', sub: lib.index.size ? `${lib.name || 'Shared music'}: ${plural(lib.index.size, 'song')}` : 'Connect to a friend’s music' })),
      secHead('Playlists', state.playlists.length ? 'See all' : '', '#/playlists'),
      h('div', { class: 'tiles' }, tile({ onclick: newPlaylistFlow, ic: 'plus', cls: 'flat', title: 'New playlist', sub: 'Start an empty playlist' })),
      ...playlistRows()
    );
  }
  fill();
  const plus = h(
    'button',
    {
      type: 'button',
      class: 'ib',
      'aria-label': 'Add to your library',
      onclick: () =>
        menu('Add to your library', '', [
          { label: 'Add songs from this device', icon: 'plus', run: () => pickFiles(false) },
          fine() ? { label: 'Add a folder', icon: 'folder', run: () => pickFiles(true) } : null,
          { label: 'New playlist', icon: 'list', run: newPlaylistFlow },
          { label: 'Play a Spotify or YouTube link', icon: 'link', run: () => (location.hash = '#/online') },
          { label: 'Import from Spotify', icon: 'listplus', run: () => importFlow('spotify') },
          { label: 'Import from YouTube', icon: 'listplus', run: () => importFlow('youtube') },
          { label: 'Connect to a shared library', icon: 'cloud', run: () => (location.hash = '#/shared') },
        ]),
    },
    icon('plus', 26)
  );
  return { title: 'Library', actions: [plus, gearLink()], body: box, refresh: (w) => ['songs', 'playlists', 'lib', 'likes', 'recent', 'all'].some((x) => w.has(x)) && fill() };
}

// ---------- Recently played and Liked songs ----------

function listView({ title, getIds, emptyTitle, emptyText, redo }) {
  const box = h('div');
  let shown = STEP;
  const ids = () => getIds().filter((id) => info(id));
  function fill() {
    const list = ids();
    if (!list.length) return box.replaceChildren(emptyState(emptyTitle, emptyText, h('a', { class: 'btn fill', href: '#/home' }, icon('home', 18), 'Back to Home')));
    box.replaceChildren(h('p', { class: 'count', text: plural(list.length, 'song') }), ...list.slice(0, shown).map((id) => songRow(id, { ids: list })), ...moreButton(list.length, shown, () => ((shown += STEP), fill())));
  }
  fill();
  const play = (shuffle) => ids().length && playIds(ids(), undefined, { shuffle });
  return {
    title,
    back: '#/library',
    actions: [
      h('button', { type: 'button', class: 'btn small fill', onclick: () => play(false) }, icon('play', 18), 'Play'),
      h('button', { type: 'button', class: 'btn small', onclick: () => play(true) }, icon('shuffle', 18), 'Shuffle'),
    ],
    body: box,
    refresh: refresher(fill, box, redo),
  };
}

export const viewRecent = () =>
  listView({ title: 'Recently played', getIds: recentIds, emptyTitle: 'Nothing played yet', emptyText: 'Songs you play show up here.', redo: ['songs', 'lib', 'recent', 'all'] });

export const viewLiked = () =>
  listView({ title: 'Liked songs', getIds: likedIds, emptyTitle: 'No liked songs yet', emptyText: 'Tap the heart in the player to like a song. Liked songs stay on this device.', redo: ['songs', 'lib', 'likes', 'all'] });
