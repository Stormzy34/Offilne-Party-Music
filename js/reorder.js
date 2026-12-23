// Drag a song to another place inside a playlist. This is used by the playlist screen only (views.js, viewPlaylist), never by another list.
//   Mouse:    press the handle at the end of a row and drag.
//   Phone:    touch the handle and drag. Only the handle has "touch-action: none" (css/app.css), so the rest of the row still scrolls the page,
//             and a touch on the handle never starts the long press that selects songs (select.js leaves handles alone).
//   Keyboard: focus the handle and press the up or down arrow.
// While you drag: the song is lifted (soft shadow, a tint of the theme), the songs it passes slide aside to open a gap, and a dashed slot shows where it lands.
// When you let go, onMove(order) is called at once, so the new order is saved at the drop (js/store.js, reorderPlaylist).

const START = 4; //  px a press on the handle has to travel before it is a drag (a plain tap on the handle does nothing)
const EDGE = 72; //  px from the top or the bottom of the page: dragging this close to an edge scrolls the page
const SPEED = 18; // px per frame at the very edge
const GLIDE = 170; // ms the dropped song takes to settle into its place

/**
 * box:       the element whose direct children are the rows (.row[data-id]), in the order of the playlist
 * onMove:    (order, how) the ids of all rows in the new order; `how` is set for a keyboard move: { id, said }
 * onIdle:    called whenever no drag is going on any more (the screen may redraw itself now)
 * canStart:  () => boolean, false while something else (selecting songs) owns the rows
 * Returns { busy() }: true from the first move of a drag until the song has settled. The screen must not rebuild its rows while it is busy.
 */
export function sortable(box, { onMove, onIdle, canStart = () => true }) {
  let drag = null;
  const rowsNow = () => [...box.querySelectorAll(':scope > .row[data-id]')];
  const reduced = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

  function listen(on) {
    const act = on ? addEventListener : removeEventListener;
    act('pointermove', move, { passive: false });
    act('pointerup', up);
    act('pointercancel', abort);
    act('keydown', escape, true);
    (on ? document.addEventListener : document.removeEventListener).call(document, 'visibilitychange', abort);
  }

  box.addEventListener('pointerdown', (e) => {
    const grip = e.target.closest?.('.grip');
    if (!grip || drag || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0) || !canStart()) return;
    const row = grip.closest('.row[data-id]');
    if (!row || row.parentNode !== box) return;
    drag = { phase: 'press', row, id: e.pointerId, x0: e.clientX, y0: e.clientY, y: e.clientY };
    try {
      grip.setPointerCapture(e.pointerId);
    } catch {}
    if (e.pointerType === 'mouse') e.preventDefault(); // no text gets selected while you drag
    listen(true);
  });
  box.addEventListener('contextmenu', (e) => e.target.closest?.('.grip') && e.preventDefault()); // press and hold on the handle of a phone: no menu

  function move(e) {
    if (!drag || e.pointerId !== drag.id) return;
    drag.y = e.clientY;
    if (drag.phase === 'press') {
      if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < START) return;
      lift();
    }
    if (drag?.phase !== 'drag') return;
    e.preventDefault();
    place();
    if (!drag.raf) drag.raf = requestAnimationFrame(tick);
  }

  /** The press became a drag: measure every row once, lift the song, and open the first slot (where the song is now). */
  function lift() {
    const rows = rowsNow();
    const from = rows.indexOf(drag.row);
    if (from < 0) return end();
    box.classList.add('sorting'); // all rows are drawn for real while dragging (no content-visibility), so every size below is true
    const b = box.getBoundingClientRect();
    const items = rows.map((el) => {
      const q = el.getBoundingClientRect();
      return { el, top: q.top - b.top, h: q.height, shift: 0 }; // all in the coordinates of the box, so scrolling cannot mix them up
    });
    const slot = document.createElement('div');
    slot.className = 'drop-slot';
    slot.style.height = items[from].h + 'px';
    slot.style.top = items[from].top + 'px';
    box.append(slot);
    drag.row.classList.add('drag');
    const scroller = box.closest('.main') || document.scrollingElement;
    Object.assign(drag, { phase: 'drag', items, from, to: from, slot, scroller, grab: drag.y0 - (b.top + items[from].top), raf: 0 });
    scroller.addEventListener('scroll', place);
    try {
      navigator.vibrate?.(10);
    } catch {}
  }

  /** Puts the lifted song under the pointer and works out where it would land. */
  function place() {
    if (drag?.phase !== 'drag') return;
    const { items, from } = drag;
    const it = items[from];
    const b = box.getBoundingClientRect();
    const first = items[0].top;
    const last = items[items.length - 1].top + items[items.length - 1].h;
    const raw = drag.y - b.top - drag.grab; // where the song would be if it could leave the list
    const top = Math.max(first, Math.min(last - it.h, raw)); // it cannot leave the list
    it.el.style.transform = `translateY(${top - it.top}px)`;
    const mid = raw + it.h / 2; // (held at or beyond the end of the list it lands first or last)
    let to = 0;
    for (let i = 0; i < items.length; i++) {
      if (i === from) continue;
      const m = items[i].top + items[i].h / 2;
      if (i < from ? m < mid : m <= mid) to++; // the song is after every other song whose middle it has passed (a middle exactly level counts as passed)
    }
    if (to !== drag.to) {
      drag.to = to;
      gap();
    }
  }

  /** The songs between the old and the new place slide one place aside, and the slot moves to the place where the song lands. */
  function gap() {
    const { items, from, to, slot } = drag;
    const H = items[from].h;
    items.forEach((x, i) => {
      if (i === from) return;
      const s = from < to && i > from && i <= to ? -H : to < from && i >= to && i < from ? H : 0;
      if (s !== x.shift) {
        x.shift = s;
        x.el.style.transform = s ? `translateY(${s}px)` : '';
      }
    });
    slot.style.top = (to > from ? items[to].top + items[to].h - H : to < from ? items[to].top : items[from].top) + 'px';
  }

  /** Near the top or the bottom of the page the page scrolls by itself, faster the closer the pointer is to the edge. */
  function tick() {
    if (!drag || drag.phase !== 'drag') return;
    drag.raf = 0;
    const r = drag.scroller.getBoundingClientRect();
    const v = drag.y < r.top + EDGE ? -Math.min(1, (r.top + EDGE - drag.y) / EDGE) * SPEED : drag.y > r.bottom - EDGE ? Math.min(1, (drag.y - (r.bottom - EDGE)) / EDGE) * SPEED : 0;
    if (!v) return;
    const before = drag.scroller.scrollTop;
    drag.scroller.scrollTop += v;
    if (drag.scroller.scrollTop === before) return; // at the end of the page: nothing to do until the pointer moves
    place();
    drag.raf = requestAnimationFrame(tick);
  }

  function up(e) {
    if (!drag || e.pointerId !== drag.id) return;
    if (drag.phase === 'press') return end(); // a tap on the handle
    drop(true);
  }
  function abort() {
    if (!drag) return;
    if (drag.phase === 'drag') drop(false);
    else if (drag.phase === 'press') end();
  }
  function escape(e) {
    if (e.key !== 'Escape' || drag?.phase !== 'drag') return;
    e.preventDefault();
    e.stopPropagation();
    drop(false);
  }

  /** Let go (commit) or Escape / cancelled touch (no commit). The song glides into its place, then the page is put back in order. */
  function drop(commit) {
    const d = drag;
    d.phase = 'settle';
    cancelAnimationFrame(d.raf);
    d.scroller.removeEventListener('scroll', place);
    listen(false);
    const { items, from } = d;
    const to = commit ? d.to : from;
    const moved = to !== from;
    const H = items[from].h;
    const land = to > from ? items[to].top + items[to].h - H : to < from ? items[to].top : items[from].top;
    let order = null;
    if (moved) {
      order = items.map((x) => x.el.dataset.id);
      order.splice(to, 0, ...order.splice(from, 1));
      onMove(order); // saved now, at the drop (the screen waits to redraw until the song has settled)
    }
    d.row.classList.add('land');
    d.row.style.transform = `translateY(${land - items[from].top}px)`;
    if (!moved) for (const x of items) if (x.el !== d.row) x.el.style.transform = ''; // cancelled: everything glides back
    setTimeout(() => settle(moved), reduced() ? 0 : GLIDE);
  }

  function settle(moved) {
    const d = drag;
    box.classList.add('still'); // no gliding while the page is put back in order
    for (const x of d.items) x.el.style.transform = '';
    d.row.classList.remove('drag', 'land');
    d.slot.remove();
    if (moved) {
      const rest = d.items.map((x) => x.el).filter((el) => el !== d.row);
      if (d.to >= rest.length) rest[rest.length - 1].after(d.row);
      else rest[d.to].before(d.row);
    }
    box.classList.remove('sorting');
    void box.offsetHeight; // the new look is drawn once without transitions
    box.classList.remove('still');
    end();
  }

  function end() {
    if (!drag) return;
    drag = null;
    listen(false);
    onIdle?.();
  }

  // Keyboard: the up and down arrow on a focused handle move the song one place.
  box.addEventListener('keydown', (e) => {
    const grip = e.target.closest?.('.grip');
    if (!grip || drag || !canStart() || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    const rows = rowsNow();
    const row = grip.closest('.row[data-id]');
    const i = rows.indexOf(row);
    const j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (i < 0 || j < 0 || j >= rows.length) return;
    const order = rows.map((r) => r.dataset.id);
    order.splice(j, 0, ...order.splice(i, 1));
    if (j < i) rows[j].before(row);
    else rows[j].after(row);
    grip.focus(); // moving a node takes the focus away: give it back at once, so a second key press (key repeat) moves the same song again
    onMove(order, { id: row.dataset.id, said: `${row.querySelector('.row-title')?.textContent || 'Song'} moved to place ${j + 1} of ${rows.length}` });
  });

  return { busy: () => !!drag && drag.phase !== 'press' };
}

