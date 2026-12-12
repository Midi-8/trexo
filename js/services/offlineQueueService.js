// Capacitor-ready Persistent Offline Upload Queue (IndexedDB)
// Stores photo Blobs/DataURLs + BeReal telemetry when signal drops outdoors and auto-syncs on 'online'.

const DB_NAME = 'trexo_offline_queue_db';
const DB_VERSION = 1;
const STORE_NAME = 'pending_uploads';
const MAX_AUTO_RETRY_ATTEMPTS = 8;

let cachedDbPromise = null;

function openDb() {
    if (cachedDbPromise) return cachedDbPromise;
    cachedDbPromise = new Promise((resolve, reject) => {
        if (typeof indexedDB === 'undefined') {
            cachedDbPromise = null;
            reject(new Error('IndexedDB indisponível neste browser.'));
            return;
        }
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
                store.createIndex('createdAt', 'createdAt', { unique: false });
            }
        };
        req.onsuccess = () => {
            const db = req.result;
            db.onclose = () => {
                cachedDbPromise = null;
            };
            db.onversionchange = () => {
                db.close();
                cachedDbPromise = null;
            };
            resolve(db);
        };
        req.onerror = () => {
            cachedDbPromise = null;
            reject(req.error || new Error('Erro ao abrir IndexedDB.'));
        };
    });
    return cachedDbPromise;
}

async function runTx(mode, fn) {
    const db = await openDb();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, mode);
        const store = tx.objectStore(STORE_NAME);
        let result;
        try {
            result = fn(store);
        } catch (err) {
            reject(err);
            return;
        }
        tx.oncomplete = () => {
            resolve(result?.result ?? result);
        };
        tx.onerror = () => {
            reject(tx.error || new Error('Erro na transação IndexedDB.'));
        };
        tx.onabort = () => {
            reject(tx.error || new Error('Transação IndexedDB cancelada.'));
        };
    });
}

let isFlushing = false;
let onlineListenerBound = false;

export const offlineQueueService = {
    isOnline() {
        return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
    },

    async enqueue(payload) {
        const record = {
            id: payload.id || `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            createdAt: payload.createdAt || new Date().toISOString(),
            attempts: 0,
            status: 'pending',
            ...payload
        };
        await runTx('readwrite', (store) => store.put(record));
        return record;
    },

    async getAll() {
        try {
            const items = await runTx('readonly', (store) => store.getAll());
            return Array.isArray(items)
                ? items.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
                : [];
        } catch (err) {
            console.warn('Falha ao ler fila offline:', err);
            return [];
        }
    },

    async getCount() {
        try {
            const count = await runTx('readonly', (store) => store.count());
            return Number(count) || 0;
        } catch {
            return 0;
        }
    },

    async remove(id) {
        if (!id) return;
        await runTx('readwrite', (store) => store.delete(id));
    },

    async update(id, patch) {
        if (!id) return null;
        try {
            const existing = await runTx('readonly', (store) => store.get(id));
            if (!existing) return null;
            const next = { ...existing, ...patch };
            await runTx('readwrite', (store) => store.put(next));
            return next;
        } catch {
            return null;
        }
    },

    /**
     * Drains queued uploads sequentially using the provided async uploader function.
     */
    async flush(uploaderFn, { onItemSynced, onQueueChange } = {}) {
        if (isFlushing || !this.isOnline() || typeof uploaderFn !== 'function') {
            return { synced: 0, remaining: await this.getCount() };
        }

        isFlushing = true;
        let synced = 0;

        try {
            const pending = await this.getAll();
            // Process oldest first
            const ordered = [...pending].reverse();

            for (const item of ordered) {
                if (!this.isOnline()) break;
                if ((Number(item.attempts) || 0) >= MAX_AUTO_RETRY_ATTEMPTS) continue;
                try {
                    const result = await uploaderFn(item);
                    await this.remove(item.id);
                    synced += 1;
                    onItemSynced?.(item, result);
                } catch (err) {
                    console.warn('Falha ao sincronizar item da fila offline:', item.id, err);
                    await this.update(item.id, {
                        attempts: (Number(item.attempts) || 0) + 1,
                        lastError: err?.message || 'Erro de rede'
                    });
                }
            }
        } finally {
            isFlushing = false;
        }

        const remaining = await this.getCount();
        onQueueChange?.(remaining);
        return { synced, remaining };
    },

    bindAutoSync(onOnlineFlush) {
        if (onlineListenerBound || typeof window === 'undefined') return;
        onlineListenerBound = true;
        window.addEventListener('online', () => {
            onOnlineFlush?.();
        });
    }
};
