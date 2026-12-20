/** Where the sealed store keeps its encryption key: IndexedDB can hold a CryptoKey without ever exposing its bytes. */
export interface KeyVault {
  /** The stored key, or null when there is none under that id. */
  load(id: string): Promise<CryptoKey | null>;
  save(id: string, key: CryptoKey): Promise<void>;
}

const DATABASE = 'silo-tv-keys';
const STORE = 'keys';

function openDatabase(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () =>
      reject(new Error('The key database is blocked by another connection.'));
  });
}

/** Opens the key database; rejects when it cannot be opened. */
export async function openKeyVault(factory: IDBFactory): Promise<KeyVault> {
  const db = await openDatabase(factory);
  return {
    load: (id) =>
      new Promise((resolve, reject) => {
        const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(id);
        request.onsuccess = () => resolve((request.result as CryptoKey | undefined) ?? null);
        request.onerror = () => reject(request.error);
      }),
    save: (id, key) =>
      new Promise((resolve, reject) => {
        const transaction = db.transaction(STORE, 'readwrite');
        transaction.objectStore(STORE).put(key, id);
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      }),
  };
}
