// Everything that must survive closing the app lives in the browser's IndexedDB:
//   kv      small settings, playlists, the last queue
//   saved   one small record per song stored on this device (size, date, song info)
//   audio   the audio files themselves (kept apart so lists never have to load them)
//   covers  album art thumbnails for songs added from this device

const NAME = 'offline-party-music';
let opening;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
      if (!db.objectStoreNames.contains('covers')) db.createObjectStore('covers');
      if (!db.objectStoreNames.contains('saved')) db.createObjectStore('saved', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('audio')) db.createObjectStore('audio', { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Storage is blocked by another tab'));
  });
  return opening;
}

const wrap = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

async function tx(stores, mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(stores, mode);
    const list = [].concat(stores).map((s) => t.objectStore(s));
    let result;
    Promise.resolve(fn(...list)).then((v) => (result = v), reject);
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Storage write was cancelled'));
  });
}

export const kvGet = (key) => tx('kv', 'readonly', (s) => wrap(s.get(key)));
export const kvSet = (key, value) => tx('kv', 'readwrite', (s) => wrap(s.put(value, key)));
export const kvDel = (key) => tx('kv', 'readwrite', (s) => wrap(s.delete(key)));
/** Reads a value, changes it with fn and writes it back in ONE step, so two open windows cannot overwrite each other. Gives back what was written. */
export const kvUpdate = (key, fn) =>
  tx('kv', 'readwrite', async (s) => {
    const next = fn(await wrap(s.get(key)));
    await wrap(s.put(next, key));
    return next;
  });

export const savedAll = () => tx('saved', 'readonly', (s) => wrap(s.getAll()));

export const savePut = (record, blob) =>
  tx(['saved', 'audio'], 'readwrite', (saved, audio) =>
    Promise.all([wrap(saved.put(record)), wrap(audio.put({ id: record.id, blob }))])
  );

export const saveDelete = (ids) =>
  tx(['saved', 'audio'], 'readwrite', (saved, audio) =>
    Promise.all(ids.flatMap((id) => [wrap(saved.delete(id)), wrap(audio.delete(id))]))
  );

export const savedPatch = (id, patch) =>
  tx('saved', 'readwrite', async (s) => {
    const rec = await wrap(s.get(id));
    if (rec) await wrap(s.put({ ...rec, ...patch }));
  });

export const audioGet = (id) => tx('audio', 'readonly', (s) => wrap(s.get(id))).then((r) => r?.blob || null);

export const coverPut = (key, dataUrl) => tx('covers', 'readwrite', (s) => wrap(s.put(dataUrl, key)));

export const coversAll = () =>
  tx('covers', 'readonly', async (s) => {
    const [keys, values] = await Promise.all([wrap(s.getAllKeys()), wrap(s.getAll())]);
    return keys.map((k, i) => [k, values[i]]);
  });

export const clearEverything = () =>
  tx(['kv', 'saved', 'audio', 'covers'], 'readwrite', (...stores) => Promise.all(stores.map((s) => wrap(s.clear()))));
