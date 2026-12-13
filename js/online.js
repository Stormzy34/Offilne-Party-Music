// Play a Spotify or YouTube link with that site's OWN player (their official embedded player).
// This needs internet. Nothing is downloaded or copied: the song plays inside Spotify's or YouTube's player, under their rules.
// Songs saved on this device are different: they play with no internet (Library, then Offline songs).

import { h, icon } from './ui.js';
import { state, setSettings } from './store.js';
import { P, toggle } from './player.js';
import { parseOnline } from './online-link.js';
import { fromFile } from './install.js';
import { volumeRow } from './volume.js';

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

// ---------- keep the screen on ----------
// A phone turns the screen off after a short time (often 30 seconds), and then the sound of a web page can stop.
// While a link plays, the screen is asked to stay on. Where the phone does not allow it, nothing breaks.

let lock = null;
let wantAwake = false;

/** Resolves true when the screen is now kept on. */
async function holdScreen() {
  wantAwake = true;
  if (lock) return true;
  if (!navigator.wakeLock?.request || document.visibilityState !== 'visible') return false;
  try {
    const l = await navigator.wakeLock.request('screen');
    if (!wantAwake) {
      l.release().catch(() => {});
      return false;
    }
    lock = l;
    l.addEventListener('release', () => {
      if (lock === l) lock = null;
    });
    return true;
  } catch {
    return false;
  }
}

function letGoOfScreen() {
  wantAwake = false;
  const l = lock;
  lock = null;
  try {
    l?.release().catch(() => {});
  } catch {}
}

// The phone lets go of the screen by itself when the app is hidden. Ask again when the app is back.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && wantAwake && !lock) holdScreen();
});

// ---------- YouTube's helper (volume buttons) ----------
// YouTube's own helper script lets this page change the volume of YouTube's player. It is loaded only when a YouTube link plays.

let ytScript = null;
let ytWaiting = [];

function loadYouTubeApi() {
  return new Promise((resolve, reject) => {
    if (window.YT && window.YT.Player) return resolve(window.YT);
    const timer = setTimeout(() => reject(new Error('slow')), 10000);
    ytWaiting.push(() => {
      clearTimeout(timer);
      resolve(window.YT);
    });
    if (ytScript) return;
    window.onYouTubeIframeAPIReady = () => ytWaiting.splice(0).forEach((f) => f());
    ytScript = document.createElement('script');
    ytScript.src = 'https://www.youtube.com/iframe_api';
    ytScript.async = true;
    ytScript.onerror = () => {
      clearTimeout(timer);
      ytScript?.remove();
      ytScript = null;
      ytWaiting = [];
      reject(new Error('blocked'));
    };
    document.head.append(ytScript);
  });
}

const PHONE_VOLUME = 'Use the volume buttons on your phone or computer.';

export function viewOnline() {
  const input = h('input', { class: 'field', type: 'text', placeholder: 'Spotify or YouTube link', 'aria-label': 'Online link', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const status = h('p', { class: 'hint', role: 'status' });
  const say = (s) => (status.textContent = s);
  const stage = h('div', { class: 'stage' });
  const list = h('div', { class: 'olinks' });
  let current = null;
  let run = 0; // numbers each start, so a late answer for an older link is ignored
  let yt = null; // YouTube's player controller, once it is ready
  let verifyTimer = 0;

  const card = (title, text, ...buttons) => h('div', { class: 'stage-card' }, h('h2', { text: title }), h('p', { text }), buttons.length ? h('div', { class: 'stage-actions' }, buttons) : null);
  const openLink = (it, label) => h('a', { class: 'btn small', href: it.open, target: '_blank', rel: 'noopener noreferrer' }, icon('link', 18), label || `Open in ${siteName(it)}`);

  function stop() {
    run++;
    clearTimeout(verifyTimer);
    if (yt) {
      try {
        yt.destroy();
      } catch {}
      yt = null;
    }
    current = null;
    delete stage.dataset.offline;
    stage.replaceChildren();
    letGoOfScreen();
  }

  /** YouTube's player is ready: show the volume buttons. If the phone does not obey them, say so and hide them. */
  function showVolume(p, slot, mine) {
    let wanted = null;
    const level = () => {
      try {
        return p.isMuted() ? 0 : p.getVolume() / 100;
      } catch {
        return 1;
      }
    };
    const row = volumeRow({
      label: 'YouTube volume',
      get: level,
      set: (v) => {
        wanted = Math.round(v * 100);
        try {
          if (v === 0) p.mute();
          else {
            if (p.isMuted()) p.unMute();
            p.setVolume(wanted);
          }
        } catch {}
        clearTimeout(verifyTimer);
        verifyTimer = setTimeout(verify, 1200);
      },
    });
    function verify() {
      if (mine !== run || wanted === null) return;
      let worked = false;
      try {
        worked = wanted === 0 ? p.isMuted() || p.getVolume() === 0 : !p.isMuted() && Math.abs(p.getVolume() - wanted) <= 3;
      } catch {}
      if (worked) return;
      slot.replaceChildren(h('p', { class: 'hint', text: 'This device does not let the app change the volume of YouTube. ' + PHONE_VOLUME }));
    }
    slot.replaceChildren(row.el);
  }

  function play(text) {
    const it = parseOnline(text);
    if (!it) return say('That is not a Spotify or YouTube link. Open a song or playlist, copy its link, and paste it here.');
    say('');
    stop();
    const mine = run;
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
    const isYT = it.site === 'youtube';
    const iframe = h('iframe', {
      class: 'oframe ' + it.site,
      src: isYT ? `${it.embed}&enablejsapi=1&origin=${encodeURIComponent(location.origin)}` : it.embed,
      title: isYT ? 'YouTube player' : 'Spotify player',
      allow: 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write',
      allowfullscreen: isYT ? true : null,
      referrerpolicy: 'strict-origin-when-cross-origin',
      style: it.height ? `height:${it.height}px` : null,
    });
    // Spotify's player cannot be controlled by any other page, so it has no volume buttons here.
    // YouTube's can: the buttons appear when YouTube's player is ready.
    const volume = h('div', { class: 'vol-slot' }, h('p', { class: 'hint', text: isYT ? PHONE_VOLUME : 'Spotify does not let other apps change its volume, so there is no volume button here. ' + PHONE_VOLUME }));
    const awake = h('p', { class: 'hint awake' });
    const actions = h('div', { class: 'stage-actions' }, openLink(it));
    const advice = h('p', {
      class: 'hint',
      text: (isYT ? 'If the video says it cannot be played here, tap Open in YouTube. ' : 'Spotify often plays only a 30 second preview here. For the full song, tap Open in Spotify, or log in to Spotify in this browser. ') + 'Keep this screen open: the sound stops when you leave it.',
    });
    // YouTube: the volume buttons come right under the player. Spotify: the way to the full song comes first, then the note.
    stage.replaceChildren(...(isYT ? [iframe, volume, actions, advice, awake] : [iframe, actions, volume, advice, awake]));
    holdScreen().then((ok) => {
      if (mine === run) awake.textContent = ok ? 'The screen stays on while this plays.' : 'Your phone may turn the screen off after a while. Then the sound can stop.';
    });
    if (isYT) {
      loadYouTubeApi()
        .then((YT) => {
          if (mine !== run) return;
          const p = new YT.Player(iframe, {
            events: {
              onReady: () => {
                if (mine !== run) return;
                yt = p;
                showVolume(p, volume, mine);
              },
            },
          });
        })
        .catch(() => {}); // the note about the phone's volume buttons stays
    }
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

  // Leaving this screen ends the sound, so let go of the screen too.
  const leave = () => {
    if (location.hash === '#/online') return;
    removeEventListener('hashchange', leave);
    stop();
  };
  addEventListener('hashchange', leave);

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
