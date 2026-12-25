// LightCore session sync: IndexedDB custody for the MV3 worker.
// Classic script, no import/export. Lives on the extension origin, which content
// scripts cannot read (unlike chrome.storage.local). Holds the client's state
// (outbox, cursor, dedupe, shared view) and, in a separate object store, the
// device credential. Nothing here logs values.
//
// store.transact(key, syncMutate) -> Promise<value>
//   syncMutate(current) must be synchronous and return { next, value }.
//   next === null deletes the key; otherwise next is written. Commit is atomic:
//   the read and the write share one readwrite transaction, so a concurrent
//   transact on the same key waits. A throw aborts the transaction and rejects;
//   nothing is written.
// credentials.get/set/clear -> Promise

const LC_IDB_NAME = 'lightcore-peer-rolls';
const LC_IDB_VERSION = 1;
const LC_IDB_STATE = 'state';
const LC_IDB_CRED = 'credentials';

function lcIdbOpen(idb = (typeof indexedDB !== 'undefined' ? indexedDB : null), name = LC_IDB_NAME) {
    return new Promise((resolve, reject) => {
        if (!idb) { reject(Object.assign(new Error('indexeddb-unavailable'), { code: 'STORAGE_UNAVAILABLE' })); return; }
        const req = idb.open(name, LC_IDB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(LC_IDB_STATE)) db.createObjectStore(LC_IDB_STATE);
            if (!db.objectStoreNames.contains(LC_IDB_CRED)) db.createObjectStore(LC_IDB_CRED);
        };
        req.onsuccess = () => {
            const db = req.result;
            // Another version wants the database: let it, and reopen on next use.
            db.onversionchange = () => db.close();
            resolve(db);
        };
        req.onerror = () => reject(Object.assign(new Error('indexeddb-open-failed'), { code: 'STORAGE_UNAVAILABLE' }));
        req.onblocked = () => reject(Object.assign(new Error('indexeddb-blocked'), { code: 'STORAGE_UNAVAILABLE' }));
    });
}

function lcIdbClone(v) { return v === undefined ? undefined : structuredClone(v); }

function lcIdbCreate(options = {}) {
    let dbp = null;
    const db = () => {
        if (!dbp) dbp = lcIdbOpen(options.indexedDB, options.name).catch(e => { dbp = null; throw e; });
        return dbp;
    };
    function run(storeName, mode, body) {
        return db().then(d => new Promise((resolve, reject) => {
            let tx;
            try { tx = d.transaction(storeName, mode); } catch (e) { dbp = null; reject(e); return; }
            let out, failed = null;
            tx.oncomplete = () => failed ? reject(failed) : resolve(out);
            tx.onabort = () => reject(failed || tx.error || Object.assign(new Error('transaction-aborted'), { code: 'STORAGE_ABORTED' }));
            tx.onerror = ev => { if (ev && ev.preventDefault) ev.preventDefault(); };
            try {
                body(tx.objectStore(storeName), v => { out = v; }, e => { failed = e; try { tx.abort(); } catch (_) {} });
            } catch (e) { failed = e; try { tx.abort(); } catch (_) {} }
        }));
    }
    const store = {
        transact(key, mutate) {
            if (typeof key !== 'string' || !key) return Promise.reject(new TypeError('key'));
            if (typeof mutate !== 'function') return Promise.reject(new TypeError('mutate'));
            return run(LC_IDB_STATE, 'readwrite', (os, done, fail) => {
                const g = os.get(key);
                g.onsuccess = () => {
                    let r;
                    try {
                        // The mutator gets a private copy; a thrown error or a bad
                        // result aborts the transaction before anything is written.
                        r = mutate(lcIdbClone(g.result));
                        if (r && typeof r.then === 'function') throw new TypeError('transact mutate must be synchronous');
                        if (!r || typeof r !== 'object' || !('next' in r)) throw new TypeError('transact mutate must return {next, value}');
                    } catch (e) { fail(e); return; }
                    const w = r.next === null ? os.delete(key) : os.put(lcIdbClone(r.next), key);
                    w.onsuccess = () => done(lcIdbClone(r.value));
                };
            });
        },
        get(key) {
            return run(LC_IDB_STATE, 'readonly', (os, done) => { const g = os.get(key); g.onsuccess = () => done(g.result); });
        }
    };
    const CRED_KEY = 'device';
    const credentials = {
        get() { return run(LC_IDB_CRED, 'readonly', (os, done) => { const g = os.get(CRED_KEY); g.onsuccess = () => done(g.result === undefined ? null : g.result); }); },
        set(value) {
            if (value === null || value === undefined) return credentials.clear();
            return run(LC_IDB_CRED, 'readwrite', (os, done) => { const w = os.put(lcIdbClone(value), CRED_KEY); w.onsuccess = () => done(undefined); });
        },
        clear() { return run(LC_IDB_CRED, 'readwrite', (os, done) => { const w = os.delete(CRED_KEY); w.onsuccess = () => done(undefined); }); }
    };
    function close() { const p = dbp; dbp = null; return p ? p.then(d => d.close(), () => {}) : Promise.resolve(); }
    return { store, credentials, close };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { lcIdbCreate, LC_IDB_NAME };
