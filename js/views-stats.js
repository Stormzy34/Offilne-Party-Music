// Home: "Total Time Listened" and "Your Most Played Songs".
// Both fill in by themselves while a song plays: the minutes go up, and a song that has been listened to longer than
// the song in 5th place moves into the top 5 (the one that drops to 6th leaves the list).

import { h, icon } from './ui.js';
import { songRow, note } from './views.js';
import { topSongs, totalMs, isCounting } from './stats.js';
import { minsText, secsPart, listenText } from './stats-core.js';

const SHOWN = 5;

export function statsBlock() {
  // ----- the total -----
  const mins = h('b', { class: 'stat-val' });
  const secs = h('span', { class: 'stat-secs' });
  const live = h('span');
  const stat = h(
    'div',
    { class: 'stat', role: 'group', 'aria-label': 'Total Time Listened' },
    h('span', { class: 'ico' }, icon('history', 24)),
    h(
      'div',
      { class: 'stat-body' },
      h('div', { class: 'stat-main' }, h('span', { class: 'stat-label', text: 'Total Time Listened:' }), ' ', mins, ' ', secs),
      h('div', { class: 'stat-note' }, h('span', { class: 'eq', 'aria-hidden': 'true' }, h('i'), h('i'), h('i')), live)
    )
  );

  // ----- the top 5 -----
  const list = h('div', { class: 'top5-box' });
  const top5 = h(
    'section',
    { 'aria-labelledby': 'top5-title' },
    h('div', { class: 'sec-h' }, h('h2', { id: 'top5-title', text: 'Your Most Played Songs' })),
    list,
    h('p', { class: 'hint top5-foot', text: 'Ranked by the time you listened, not by how many times you played a song. Only songs played in this app count.' })
  );
  const el = h('div', { class: 'listen' }, stat, top5);

  let shown = null; // the songs on screen, in order, joined with "|" (null: nothing built yet)

  function paintStat() {
    const ms = totalMs();
    mins.textContent = minsText(ms);
    secs.textContent = secsPart(ms) + ' s';
    const on = isCounting();
    stat.classList.toggle('live', on);
    live.textContent = on ? 'Counting now' : 'Counts only while a song is playing';
  }

  function paintList(rebuild) {
    const top = topSongs(SHOWN);
    const key = top.map((t) => t.id).join('|');
    if (!rebuild && key === shown) {
      // same songs in the same order: only the times move
      const rows = list.querySelectorAll('.row[data-id]');
      top.forEach((t, i) => {
        const x = rows[i]?.querySelector('.dur-t');
        if (x) x.textContent = listenText(t.ms);
      });
      return;
    }
    const before = shown ? shown.split('|') : [];
    shown = key;
    if (!top.length) {
      list.replaceChildren(note(h('b', { text: 'Nothing here yet. ' }), 'Play a song. The 5 songs you listen to the longest show up here.'));
      return;
    }
    const ids = top.map((t) => t.id);
    list.replaceChildren(
      h(
        'ol',
        { class: 'top5' },
        top.map((t, i) => {
          const row = songRow(t.id, { ids, rank: i + 1, listen: listenText(t.ms) });
          const was = before.indexOf(t.id);
          if (row && before.length && (was < 0 || was > i)) row.classList.add('rise'); // a song that just came in or moved up
          return h('li', null, row);
        })
      )
    );
  }

  return {
    el,
    /** "Most played songs" can be switched off in Settings. The total time above it stays. */
    showTop(on) {
      if (on) el.append(top5);
      else top5.remove();
    },
    /** Paints everything again (when the block is put on the screen, or the songs changed). */
    repaint() {
      paintStat();
      paintList(true);
    },
    /** Moves what changed: the minutes, the times, and the order when a song passes another. */
    update(w) {
      paintStat();
      paintList(['songs', 'all'].some((x) => w?.has(x)));
    },
  };
}
