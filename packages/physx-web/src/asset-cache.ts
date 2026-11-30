/** IndexedDB content-addressed byte cache for the existing delivery manager. */
export interface AssetCache {
  get(sha256: string): Promise<Uint8Array | null>;
  put(sha256: string, bytes: Uint8Array): Promise<void>;
  delete(sha256: string): Promise<void>;
  clear(): Promise<void>;
  inspect(): Promise<{ entries: number; bytes: number; budgetBytes: number }>;
  close(): void;
}

export interface AssetCacheOptions {
  name?: string;
  budgetBytes?: number;
  indexedDB?: IDBFactory;
}

interface Row { hash: string; bytes: ArrayBuffer; size: number; used: number }
const STORE = 'chunks';
function validHash(hash: string): void {
  if (!/^[0-9a-f]{64}$/.test(hash)) throw new TypeError('invalid SHA-256 asset identity');
}
function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('asset cache transaction aborted'));
    tx.onerror = () => { /* onabort carries the final transaction result */ };
  });
}

/** All eviction and insertion occurs in one IndexedDB transaction, including
 * across tabs. Values are copied on write/read and remain independently hashed
 * by the delivery manager. Browser quota failures reject without partial writes. */
export async function createIndexedDBAssetCache(options: AssetCacheOptions = {}): Promise<AssetCache> {
  const factory = options.indexedDB ?? globalThis.indexedDB;
  const budget = options.budgetBytes ?? 128 * 1024 * 1024;
  if (!factory) throw new Error('IndexedDB is unavailable');
  if (!Number.isSafeInteger(budget) || budget < 0) throw new RangeError('invalid asset cache budget');
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(options.name ?? 'physx-web-asset-cache-v1', 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'hash' });
    };
    request.onerror = () => reject(request.error ?? new Error('asset cache open failed'));
    request.onblocked = () => reject(new Error('asset cache database upgrade blocked'));
    request.onsuccess = () => resolve(request.result);
  });
  db.onversionchange = () => db.close();
  return {
    async get(hash) {
      validHash(hash);
      const tx = db.transaction(STORE, 'readwrite');
      const done = transactionDone(tx);
      const store = tx.objectStore(STORE);
      let result: Uint8Array | null = null;
      const request = store.get(hash);
      request.onsuccess = () => {
        const row = request.result as Row | undefined;
        if (!row) return;
        if (!(row.bytes instanceof ArrayBuffer) || row.size !== row.bytes.byteLength) {
          store.delete(hash);
          return;
        }
        result = new Uint8Array(row.bytes).slice();
        row.used = Date.now();
        store.put(row);
      };
      await done;
      return result;
    },
    async put(hash, bytes) {
      validHash(hash);
      if (!(bytes instanceof Uint8Array)) throw new TypeError('asset cache expects bytes');
      if (bytes.byteLength > budget) return;
      const value = bytes.slice().buffer as ArrayBuffer;
      const tx = db.transaction(STORE, 'readwrite');
      const done = transactionDone(tx);
      const store = tx.objectStore(STORE);
      const request = store.openCursor();
      const rows: Array<Pick<Row, 'hash' | 'size' | 'used'>> = [];
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) {
          const row = cursor.value as Row;
          if (row.hash !== hash) rows.push({ hash: row.hash, size: row.size, used: row.used });
          cursor.continue();
          return;
        }
        rows.sort((a, b) => a.used - b.used || a.hash.localeCompare(b.hash));
        let used = rows.reduce((total, row) => total + row.size, 0);
        for (const row of rows) {
          if (used + value.byteLength <= budget) break;
          store.delete(row.hash);
          used -= row.size;
        }
        store.put({ hash, bytes: value, size: value.byteLength, used: Date.now() } satisfies Row);
      };
      await done;
    },
    async delete(hash) {
      validHash(hash);
      const tx = db.transaction(STORE, 'readwrite');
      const done = transactionDone(tx);
      tx.objectStore(STORE).delete(hash);
      await done;
    },
    async clear() {
      const tx = db.transaction(STORE, 'readwrite');
      const done = transactionDone(tx);
      tx.objectStore(STORE).clear();
      await done;
    },
    async inspect() {
      const tx = db.transaction(STORE, 'readonly');
      const done = transactionDone(tx);
      const request = tx.objectStore(STORE).openCursor();
      let entries = 0, bytes = 0;
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        const row = cursor.value as Row;
        entries++;
        bytes += row.size;
        cursor.continue();
      };
      await done;
      return { entries, bytes, budgetBytes: budget };
    },
    close() { db.close(); },
  };
}
