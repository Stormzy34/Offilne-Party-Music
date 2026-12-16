// The layout: "standard" (the clean layout the app always had) or "performance" (the party deck: quick actions, the queue,
// and the full player controls always on the screen). Settings has the switch (Off / On, under Theme).
//
// The choice is kept on this device (this browser's own storage), like the color theme. <html data-layout="performance"> turns the
// party deck on; css/app.css shows the extra parts only then, and draws every one of them with the tokens of the active color theme,
// so it follows every theme by itself. A small script in index.html puts the saved choice on the page before the first paint
// (nothing flashes), and initLayout() checks it again when the app starts.

const KEY = 'opm.layout';

export const LAYOUTS = [
  { id: 'standard', name: 'Off' },
  { id: 'performance', name: 'On' },
];
export const DEFAULT_LAYOUT = LAYOUTS[0].id;
const known = (id) => LAYOUTS.some((l) => l.id === id);

const listeners = new Set();
/** fn(layoutId) runs after every change of the layout. Returns a function that stops it. */
export function onLayout(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function saved() {
  try {
    const v = localStorage.getItem(KEY);
    return known(v) ? v : '';
  } catch {
    return ''; // storage blocked (a private window, for example): the choice is used for this visit only
  }
}

export function currentLayout() {
  const l = document.documentElement.dataset.layout;
  return known(l) ? l : DEFAULT_LAYOUT;
}

export const isPerformance = () => currentLayout() === 'performance';

/** Switches the layout and remembers it on this device. */
export function setLayout(id) {
  if (!known(id)) return false;
  document.documentElement.dataset.layout = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {}
  for (const fn of listeners) fn(id);
  return true;
}

/** Call once, before the first screen is drawn. */
export function initLayout() {
  document.documentElement.dataset.layout = saved() || DEFAULT_LAYOUT;
}
