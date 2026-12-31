// The parts that only the Performance layout (the party deck) shows: the quick actions on Home and the "Up next" queue.
// Both are drawn with the same classes as the rest of the app, and css/app.css colors them with the tokens of the active theme.

import { h, icon, cover, toast } from './ui.js';
import { songs, info } from './store.js';
import { P, playIds, jump } from './player.js';
import { likedIds, recentIds } from './likes.js';
import { pickFiles } from './flows.js';
import { plural, fmtTime } from './util.js';

// ---------- quick actions ----------

/** Four big buttons for the things you do at a party: shuffle everything, your liked songs, what you played last, add songs. */
export function quickActions() {
  const grid = h('div', { class: 'quick-grid' });
  const item = ({ ic, cls, title, sub, run }) =>
    h(
      'button',
      { type: 'button', class: 'qa ' + cls, onclick: run },
      h('span', { class: 'ico' }, icon(ic, 24)),
      h('span', { class: 'qa-text' }, h('span', { class: 'qa-title', text: title }), h('span', { class: 'qa-sub', text: sub }))
    );

  function fill() {
    const all = songs().map((t) => t.id);
    const liked = likedIds().filter((id) => info(id));
    const recent = recentIds().filter((id) => info(id));
    grid.replaceChildren(
      item({ ic: 'shuffle', cls: 'shuffle', title: 'Shuffle all', sub: plural(all.length, 'song'), run: () => all.length && playIds(all, undefined, { shuffle: true }) }),
      item({
        ic: 'heart', cls: 'liked', title: 'Liked songs', sub: plural(liked.length, 'song'),
        run: () => (liked.length ? playIds(liked, undefined, { shuffle: false }) : toast('No liked songs yet. Tap the heart in the player.')),
      }),
      item({
        ic: 'history', cls: 'recent', title: 'Recently played', sub: plural(recent.length, 'song'),
        run: () => (recent.length ? playIds(recent, undefined, { shuffle: false }) : toast('Nothing played yet.')),
      }),
      item({ ic: 'plus', cls: 'add', title: 'Add songs', sub: 'From this device', run: () => pickFiles(false) })
    );
  }
  fill();
  return {
    el: h('section', { class: 'quick', 'aria-label': 'Quick actions' }, h('div', { class: 'sec-h' }, h('h2', { text: 'Quick actions' })), grid),
    refresh: fill,
  };
}

// ---------- the queue ----------

const AHEAD = 50; // the song that plays now and the 50 after it (a queue of thousands must not slow the screen down)

function queueRow(i) {
  const t = info(P.queue[i]);
  if (!t) return null;
  const now = i === P.index;
  return h(
    'li',
    { class: 'uq-row' + (now ? ' playing' : '') },
    h(
      'button',
      { type: 'button', class: 'uq-play', 'aria-current': now ? 'true' : null, onclick: () => jump(i) },
      cover(t, 'uq-cover'),
      h('span', { class: 'uq-text' }, h('span', { class: 'uq-title', text: t.title }), h('span', { class: 'uq-sub', text: t.artist || t.album || 'Unknown artist' })),
      h('span', { class: 'uq-dur', text: t.d ? fmtTime(t.d) : '' })
    )
  );
}

// The "Up next" card on Home can be folded to its heading. The choice is kept on this device (this browser's own storage).
const FOLD_KEY = 'opm.upnext';
function keptOpen() {
  try {
    return localStorage.getItem(FOLD_KEY) !== 'closed';
  } catch {
    return true; // storage blocked: open, and the choice is used for this visit only
  }
}
function keepOpen(open) {
  try {
    localStorage.setItem(FOLD_KEY, open ? 'open' : 'closed');
  } catch {}
}

/**
 * "Up next": the song that plays now, then the songs that come after it. Click a song to jump to it. paint() draws it again from the player's queue.
 * With folds, the whole heading row is a button that opens and closes the list.
 */
export function queueBlock(cls = '', { folds = false } = {}) {
  const body = h('div', { class: 'uq-body' });
  const head = h('h2', { class: 'uq-h' });
  const el = h('section', { class: 'uq ' + cls, 'aria-label': 'Up next' }, head, body);
  let drawn = null;
  if (folds) {
    body.id = 'uq-home-body';
    const button = h('button', { type: 'button', class: 'uq-fold', 'aria-controls': body.id }, h('span', { text: 'Up next' }), icon('chevdown', 20));
    const show = (open) => {
      button.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
      el.classList.toggle('shut', !open);
    };
    button.addEventListener('click', () => {
      const open = body.hidden;
      show(open);
      keepOpen(open);
    });
    show(keptOpen());
    head.append(button);
  } else head.textContent = 'Up next';

  function paint() {
    const n = P.queue.length;
    // nothing to redo when the same songs are queued from the same place
    const key = n ? `${P.index}|${n}|${songs().length}|${P.queue.slice(P.index, P.index + AHEAD + 1).join(',')}` : '';
    if (key === drawn) return;
    drawn = key;
    if (!n || P.index < 0 || !info(P.queue[P.index])) {
      body.replaceChildren(h('p', { class: 'hint', text: 'Nothing in the queue yet. Play a song and the queue shows here.' }));
      return;
    }
    const to = Math.min(n, P.index + 1 + AHEAD);
    const next = [];
    for (let i = P.index + 1; i < to; i++) next.push(queueRow(i));
    const after = n - P.index - 1;
    // (replaceChildren would write the word "null" for a missing part, so the parts that may be missing are filtered out first)
    body.replaceChildren(...[
      h('p', { class: 'uq-label', text: 'Now playing' }),
      h('ol', { class: 'uq-list' }, queueRow(P.index)),
      h('div', { class: 'uq-label-row' }, h('span', { class: 'uq-label', text: 'Next' }), h('span', { class: 'uq-count', text: plural(after, 'song') })),
      after ? h('ol', { class: 'uq-list' }, next) : h('p', { class: 'hint', text: 'This is the last song in the queue.' }),
      n > to ? h('p', { class: 'hint', text: `${plural(n - to, 'more song')} after these` }) : null,
    ].filter(Boolean));
  }
  paint();
  return { el, paint };
}
