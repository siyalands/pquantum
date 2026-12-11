// Small persistence helpers. Everything stored is public chain data (or the visitor's own preferences); nothing
// secret is ever written. bigint values are kept as {"$n":"123"}.
export function toJson(v) {
    return JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? { $n: x.toString() } : x));
}
export function fromJson(s) {
    return JSON.parse(s, (_k, x) => (x && typeof x === 'object' && typeof x.$n === 'string' && Object.keys(x).length === 1 && /^-?\d+$/.test(x.$n) ? BigInt(x.$n) : x));
}
export function loadLocal(key) {
    try {
        const s = localStorage.getItem(key);
        return s ? fromJson(s) : undefined;
    }
    catch {
        return undefined;
    }
}
export function saveLocal(key, v) {
    try {
        localStorage.setItem(key, toJson(v));
    }
    catch {
        /* quota or private mode: caching is optional */
    }
}
// ---------------------------------------------------------------- IndexedDB key/value (one store)
const DB = 'pquantum-cache';
const STORE = 'kv';
let dbp = null;
function db() {
    if (!dbp) {
        dbp = new Promise((resolve) => {
            try {
                if (typeof indexedDB === 'undefined')
                    return resolve(null);
                const r = indexedDB.open(DB, 1);
                r.onupgradeneeded = () => r.result.createObjectStore(STORE);
                r.onsuccess = () => resolve(r.result);
                r.onerror = () => resolve(null);
                r.onblocked = () => resolve(null);
            }
            catch {
                resolve(null);
            }
        });
    }
    return dbp;
}
export async function idbGetMany(keys) {
    const d = await db();
    if (!d || !keys.length)
        return keys.map(() => undefined);
    return new Promise((resolve) => {
        const out = new Array(keys.length);
        try {
            const tx = d.transaction(STORE, 'readonly');
            const st = tx.objectStore(STORE);
            keys.forEach((k, i) => {
                const r = st.get(k);
                r.onsuccess = () => (out[i] = r.result === undefined ? undefined : fromJson(r.result));
            });
            tx.oncomplete = () => resolve(out);
            tx.onerror = () => resolve(keys.map(() => undefined));
        }
        catch {
            resolve(keys.map(() => undefined));
        }
    });
}
export async function idbGet(key) {
    return (await idbGetMany([key]))[0];
}
export async function idbSetMany(entries) {
    const d = await db();
    if (!d || !entries.length)
        return;
    await new Promise((resolve) => {
        try {
            const tx = d.transaction(STORE, 'readwrite');
            const st = tx.objectStore(STORE);
            for (const [k, v] of entries)
                st.put(toJson(v), k);
            tx.oncomplete = () => resolve();
            tx.onerror = () => resolve();
            tx.onabort = () => resolve();
        }
        catch {
            resolve();
        }
    });
}
export const idbSet = (key, v) => idbSetMany([[key, v]]);
