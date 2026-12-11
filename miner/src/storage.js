// Persistence behind a small key-value interface. Values are plain structured-clone data
// (strings, numbers, booleans, arrays, objects); BigInts are stored as hex strings.
//
// interface MinerStorage {
//   get(store, key): Promise<value | undefined>
//   put(store, key, value): Promise<void>
//   delete(store, key): Promise<void>
//   list(store, prefix?): Promise<Array<[key, value]>>   keys sorted ascending
//   deletePrefix(store, prefix): Promise<void>
// }
//
// Stores used by the job manager: 'jobs' (one record per job), 'dps' (append-only chunks of
// distinguished points, key `${root}:${seq}` with seq zero-padded) and 'solutions'.

export const STORES = ['jobs', 'dps', 'solutions'];

const clone = (v) => (v === undefined ? undefined : structuredClone(v));

/** In-memory storage (Node tests, private browsing fallback). Shares nothing between instances
 * unless you pass the same `data` map, which is how the tests simulate a page reload. */
export class MemoryStorage {
  constructor(data = new Map()) {
    this.data = data;
    for (const s of STORES) if (!data.has(s)) data.set(s, new Map());
  }
  st(store) {
    if (!this.data.has(store)) this.data.set(store, new Map());
    return this.data.get(store);
  }
  async get(store, key) { return clone(this.st(store).get(key)); }
  async put(store, key, value) { this.st(store).set(key, clone(value)); }
  async delete(store, key) { this.st(store).delete(key); }
  async list(store, prefix = '') {
    return [...this.st(store).entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, v]) => [k, clone(v)]);
  }
  async deletePrefix(store, prefix) {
    for (const k of [...this.st(store).keys()]) if (k.startsWith(prefix)) this.st(store).delete(k);
  }
}

/** IndexedDB storage for the browser. One database, one object store per STORES entry. */
export class IndexedDbStorage {
  constructor(name = 'pq-miner', { indexedDB: idb } = {}) {
    this.name = name;
    this.idb = idb ?? globalThis.indexedDB;
    this.db = null;
  }
  open() {
    if (this.db) return this.db;
    if (!this.idb) throw new Error('IndexedDB is not available');
    this.db = new Promise((resolve, reject) => {
      const req = this.idb.open(this.name, 1);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return this.db;
  }
  async tx(store, mode, fn) {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, mode);
      const os = t.objectStore(store);
      let result;
      Promise.resolve(fn(os, (r) => { result = r; })).catch(reject);
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error ?? new Error('transaction aborted'));
    });
  }
  get(store, key) {
    return this.tx(store, 'readonly', (os, set) => { const r = os.get(key); r.onsuccess = () => set(r.result); });
  }
  put(store, key, value) {
    return this.tx(store, 'readwrite', (os) => { os.put(value, key); });
  }
  delete(store, key) {
    return this.tx(store, 'readwrite', (os) => { os.delete(key); });
  }
  range(prefix) {
    return prefix ? IDBKeyRange.bound(prefix, prefix + '￿') : undefined;
  }
  list(store, prefix = '') {
    return this.tx(store, 'readonly', (os, set) => {
      const out = [];
      const r = os.openCursor(this.range(prefix));
      r.onsuccess = () => {
        const c = r.result;
        if (!c) { set(out); return; }
        out.push([c.key, c.value]);
        c.continue();
      };
    });
  }
  deletePrefix(store, prefix) {
    return this.tx(store, 'readwrite', (os) => { os.delete(this.range(prefix)); });
  }
  close() {
    if (this.db) this.db.then((d) => d.close());
    this.db = null;
  }
}

/** IndexedDB when available, else in-memory. */
export function defaultStorage(name) {
  return typeof globalThis.indexedDB !== 'undefined' ? new IndexedDbStorage(name) : new MemoryStorage();
}
