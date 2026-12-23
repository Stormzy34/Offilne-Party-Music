// Liked songs and recently played songs. Both are only lists of song ids, kept on this device.

import * as db from './db.js';
import { emit } from './store.js';

const likes = new Set();
let recent = []; // newest first
const MAX_RECENT = 60;

export async function loadLists() {
  const [l, r] = await Promise.all([db.kvGet('likes'), db.kvGet('recent')]);
  likes.clear();
  for (const id of Array.isArray(l) ? l : []) if (typeof id === 'string') likes.add(id);
  recent = (Array.isArray(r) ? r : []).filter((x) => typeof x === 'string').slice(0, MAX_RECENT);
}

/** Forget both lists (used by "Remove all music"). */
export function resetLists() {
  likes.clear();
  recent = [];
  emit('likes');
  emit('recent');
}

export const isLiked = (id) => likes.has(id);
/** Newest like first. */
export const likedIds = () => [...likes].reverse();

export function toggleLike(id) {
  if (!id) return false;
  if (likes.has(id)) likes.delete(id);
  else likes.add(id);
  db.kvSet('likes', [...likes]).catch(console.error);
  emit('likes');
  return likes.has(id);
}

/**
 * Likes many songs at once (the "Add to liked songs" button of selecting many songs). Songs that are already liked are skipped.
 * The new likes are added so that they show in the same order as the list they came from (the newest like is on top, as always).
 * One save and one message to the screens for all of them. Returns how many songs were newly liked.
 */
export function likeMany(ids) {
  const fresh = [...new Set(ids)].filter((id) => typeof id === 'string' && id && !likes.has(id));
  if (!fresh.length) return 0;
  for (const id of fresh.reverse()) likes.add(id);
  db.kvSet('likes', [...likes]).catch(console.error);
  emit('likes');
  return fresh.length;
}

export const recentIds = () => recent.slice();

export function notePlayed(id) {
  if (!id || recent[0] === id) return;
  recent = [id, ...recent.filter((x) => x !== id)].slice(0, MAX_RECENT);
  db.kvSet('recent', recent).catch(() => {});
  emit('recent');
}
