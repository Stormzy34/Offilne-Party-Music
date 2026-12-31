// Which parts Home shows (Settings > Show on Home). All are on until you switch one off. The choice is kept on this device
// (this browser's own storage), like the color theme and the layout.

const KEY = 'opm.home.off'; // the parts that are switched off, for example "picks,quick"

export const SECTIONS = [
  { id: 'picks', name: 'Quick picks' },
  { id: 'most', name: 'Most played songs' },
  { id: 'upnext', name: 'Up next', note: 'Performance layout only' },
  { id: 'quick', name: 'Quick actions', note: 'Performance layout only' },
];

let off = null;
function switchedOff() {
  if (off) return off;
  let saved = '';
  try {
    saved = localStorage.getItem(KEY) || '';
  } catch {} // storage blocked (a private window, for example): the choice is used for this visit only
  return (off = new Set(saved.split(',').filter((id) => SECTIONS.some((s) => s.id === id))));
}

export const isShown = (id) => !switchedOff().has(id);

export function setShown(id, on) {
  const set = switchedOff();
  if (on) set.delete(id);
  else set.add(id);
  try {
    localStorage.setItem(KEY, [...set].join(','));
  } catch {}
}
