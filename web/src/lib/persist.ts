// Small persistence helpers. Everything stored is public chain data (or the visitor's own preferences); nothing
// secret is ever written. bigint values are kept as {"$n":"123"}.

export function toJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? { $n: x.toString() } : x));
}
export function fromJson<T>(s: string): T {
  return JSON.parse(s, (_k, x) => (x && typeof x === 'object' && typeof x.$n === 'string' && Object.keys(x).length === 1 && /^-?\d+$/.test(x.$n) ? BigInt(x.$n) : x)) as T;
}

export function loadLocal<T>(key: string): T | undefined {
  try {
    const s = localStorage.getItem(key);
    return s ? fromJson<T>(s) : undefined;
  } catch {
    return undefined;
  }
}
export function saveLocal(key: string, v: unknown) {
  try {
    localStorage.setItem(key, toJson(v));
  } catch {
    /* quota or private mode: caching is optional */
  }
}

// ---------------------------------------------------------------- IndexedDB key/value (one store)
const DB = 'pquantum-cache';
const STORE = 'kv';
let dbp: Promise<IDBDatabase | null> | null = null;
function db(): Promise<IDBDatabase | null> {
  if (!dbp) {
    dbp = new Promise((resolve) => {
      try {
        if (typeof indexedDB === 'undefined') return resolve(null);
        const r = indexedDB.open(DB, 1);
        r.onupgradeneeded = () => r.result.createObjectStore(STORE);
        r.onsuccess = () => resolve(r.result);
        r.onerror = () => resolve(null);
        r.onblocked = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  return dbp;
}

export async function idbGetMany<T>(keys: string[]): Promise<(T | undefined)[]> {
  const d = await db();
  if (!d || !keys.length) return keys.map(() => undefined);
  return new Promise((resolve) => {
    const out: (T | undefined)[] = new Array(keys.length);
    try {
      const tx = d.transaction(STORE, 'readonly');
      const st = tx.objectStore(STORE);
      keys.forEach((k, i) => {
        const r = st.get(k);
        r.onsuccess = () => (out[i] = r.result === undefined ? undefined : fromJson<T>(r.result as string));
      });
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(keys.map(() => undefined));
    } catch {
      resolve(keys.map(() => undefined));
    }
  });
}
export async function idbGet<T>(key: string): Promise<T | undefined> {
  return (await idbGetMany<T>([key]))[0];
}
export async function idbSetMany(entries: [string, unknown][]): Promise<void> {
  const d = await db();
  if (!d || !entries.length) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = d.transaction(STORE, 'readwrite');
      const st = tx.objectStore(STORE);
      for (const [k, v] of entries) st.put(toJson(v), k);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}
export const idbSet = (key: string, v: unknown) => idbSetMany([[key, v]]);
