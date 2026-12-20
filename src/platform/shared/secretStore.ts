import type { KeyValueStore } from '../types';
import { openKeyVault } from './keyVault';
import { openSealedStore } from './sealedStore';
import { localKeyValueStore } from './storage';

/** How long the first render waits for the encrypted store before the app falls back to `plain`. */
export const SECRET_STORE_TIMEOUT_MS = 3000;

export interface SecretStoreEnv {
  plain: KeyValueStore;
  /**
   * Looked up per call because touching the globals can throw. A missing global or a throwing
   * lookup fails inside the open and ends in the fallback.
   */
  crypto: () => Crypto;
  indexedDB: () => IDBFactory;
}

/**
 * The store for sign-ins: encrypted where WebCrypto and IndexedDB exist, `plain` itself where they
 * do not or opening fails or takes too long. It never rejects: the first render waits for it.
 */
export function openSecretStore(env: SecretStoreEnv): Promise<KeyValueStore> {
  async function open(): Promise<KeyValueStore> {
    const crypto = env.crypto();
    const factory = env.indexedDB();
    return openSealedStore({
      backing: env.plain,
      subtle: crypto.subtle,
      randomBytes: (length) => crypto.getRandomValues(new Uint8Array(length)),
      vault: await openKeyVault(factory),
    });
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<KeyValueStore>((resolve) => {
    timer = setTimeout(() => resolve(env.plain), SECRET_STORE_TIMEOUT_MS);
  });
  return Promise.race([open().catch(() => env.plain), timeout]).finally(() => clearTimeout(timer));
}

/** The sealed store over localStorage, WebCrypto and IndexedDB of this web engine. */
export function openLocalSecretStore(): Promise<KeyValueStore> {
  return openSecretStore({
    plain: localKeyValueStore,
    crypto: () => globalThis.crypto,
    indexedDB: () => globalThis.indexedDB,
  });
}
