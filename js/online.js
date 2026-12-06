// Play a Spotify or YouTube link with that site's OWN player (their official embedded player).
// This needs internet. Nothing is downloaded or copied: the song plays inside Spotify's or YouTube's player, under their rules.
// Songs saved on this device are different: they play with no internet (Library, then Offline songs).

import { h, icon } from './ui.js';
import { state, setSettings } from './store.js';
import { P, toggle } from './player.js';
import { parseOnline } from './import-playlist.js';
import { fromFile } from './install.js';

const MAX = 30; // links that are remembered

export const savedLinks = () => (Array.isArray(state.settings.onlineLinks) ? state.settings.onlineLinks : []);

let pendingLink = '';
let netHandler = null; // the "back online" listener of the screen that is open now

/** Opens the Play a link screen and starts this link (used by the "Play online" buttons). */
export function openOnline(text) {
  pendingLink = String(text || '');
  if (location.hash === '#/online') dispatchEvent(new HashChangeEvent('hashchange'));
  else location.hash = '#/online';
}

/** Asks the site for the name of the song or playlist. Best effort: when it does not answer, the link keeps a plain name. */
async function nameFor(it) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const res = await fetch(it.oembed, { signal: ctl.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!res.ok) return null;
    const j = await res.json();
    const title = String(j?.title || '').trim().slice(0, 120);
    const by = String(j?.author_name || '').trim().slice(0, 80);
    return title ? { title, by } : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function remember(it) {
  const old = savedLinks().find((l) => l.key === it.key);
  const rec = { key: it.key, open: it.open, label: old?.label || it.label, sub: old?.sub || it.label, added: Date.now() };
  setSettings({ onlineLinks: [rec, ...savedLinks().filter((l) => l.key !== it.key)].slice(0, MAX) }).catch(() => {});
  if (!old || old.label === it.label) {
    nameFor(it).then((n) => {
      if (!n) return;
      setSettings({ onlineLinks: savedLinks().map((l) => (l.key === it.key ? { ...l, label: n.title, sub: n.by || it.label } : l)) }).catch(() => {});
    });
  }
}

const siteName = (it) => (it.site === 'youtube' ? 'YouTube' : 'Spotify');

export function viewOnline() {
  const input = h('input', { class: 'field', type: 'text', placeholder: 'Spotify or YouTube link', 'aria-label': 'Online link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const status = h('p', { class: 'hint', role: 'status' });
  const say = (s) => (status.textContent = s);
  const stage = h('div', { class: 'stage' });
  const list = h('div', { class: 'olinks' });
  let current = null;

  const card = (title, text, ...buttons) => h('div', { class: 'stage-card' }, h('h2', { text: title }), h('p', { text }), buttons.length ? h('div', { class: 'stage-actions' }, buttons) : null);
  const openLink = (it, label) => h('a', { class: 'btn small', href: it.open, target: '_blank', rel: 'noopener noreferrer' }, icon('link', 18), label || `Open in ${siteName(it)}`);

  function stop() {
    current = null;
    delete stage.dataset.offline;
    stage.replaceChildren();
  }

  function play(text) {
    const it = parseOnline(text);
    if (!it) return say('That is not a Spotify or YouTube link. Open a song or playlist, copy its link, and paste it here.');
    say('');
    stop();
    input.value = it.open;
    remember(it);
    if (!navigator.onLine) {
      stage.dataset.offline = '1';
      return stage.replaceChildren(
        card('No internet right now', 'Spotify and YouTube links need internet. Songs saved on this device still play with no internet.', h('a', { class: 'btn fill small', href: '#/songs' }, icon('saved', 18), 'Offline songs'))
      );
    }
    if (it.site === 'youtube' && fromFile) {
      return stage.replaceChildren(
        card('YouTube cannot play inside this file', 'A page opened from a file on your computer is not allowed to show YouTube. Open the app from its link (the guide shows how), or play it on YouTube.', openLink(it, 'Play on YouTube'))
      );
    }
    if (P.playing) toggle(); // two songs at once would be a mess: pause the one from this device
    current = it;
    stage.replaceChildren(
      h('iframe', {
        class: 'oframe ' + it.site,
        src: it.embed,
        title: it.site === 'youtube' ? 'YouTube player' : 'Spotify player',
        allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write',
        allowfullscreen: it.site === 'youtube' ? true : null,
        referrerpolicy: 'strict-origin-when-cross-origin',
        style: it.height ? `height:${it.height}px` : null,
      }),
      h('div', { class: 'stage-actions' }, openLink(it)),
      h('p', {
        class: 'hint',
        text:
          (it.site === 'spotify' ? 'Spotify plays the full song only if you are logged in to Spotify in this browser. If not, you hear 30 seconds. ' : 'If the video says it cannot be played here, tap Open in YouTube. ') +
          'Keep this screen open: the sound stops when you leave it.',
      })
    );
  }

  function renderList() {
    const links = savedLinks();
    list.replaceChildren(
      ...(links.length
        ? links.map((l) =>
            h('div', { class: 'olink' },
              h('button', { type: 'button', class: 'tile flat', onclick: () => play(l.open) },
                h('span', { class: 'ico' }, icon('play', 24)),
                h('span', { class: 'tile-text' }, h('span', { class: 'tile-title', text: l.label || 'Link' }), h('span', { class: 'tile-sub', text: l.sub || '' })),
                icon('right', 20)),
              h('button', { type: 'button', class: 'ib', 'aria-label': 'Remove ' + (l.label || 'link'), onclick: () => setSettings({ onlineLinks: savedLinks().filter((x) => x.key !== l.key) }).catch(() => {}) }, icon('x', 20)))
          )
        : [h('p', { class: 'hint', text: 'Links you play are saved here, so you can play them again.' })])
    );
  }

  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      play(input.value);
    }
  });

  const body = h('div', { class: 'online' },
    h('p', { class: 'hint online-intro', text: 'Paste a Spotify or YouTube link to play it here with their own player. This needs internet. With no internet, your saved songs still play (Library, then Offline songs).' }),
    h('div', { class: 'link-row' }, input, h('button', { type: 'button', class: 'btn fill', onclick: () => play(input.value) }, icon('play', 18), 'Play')),
    status,
    stage,
    h('div', { class: 'sec-h' }, h('h2', { text: 'Your links' })),
    list
  );
  renderList();

  const net = () => {
    if (navigator.onLine && stage.dataset.offline) {
      stop();
      say('You are back online. Tap Play.');
    }
  };
  if (netHandler) removeEventListener('online', netHandler);
  netHandler = net;
  addEventListener('online', net);

  if (pendingLink) {
    const text = pendingLink;
    pendingLink = '';
    queueMicrotask(() => play(text));
  }

  return {
    title: 'Play a link',
    back: '#/library',
    actions: [],
    body,
    refresh: (w) => {
      if (w.has('settings') || w.has('all')) renderList();
      if (w.has('player') && P.playing && current) {
        stop();
        say('Stopped, because a song from this device started to play.');
      }
    },
  };
}
