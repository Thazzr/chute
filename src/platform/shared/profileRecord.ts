import type { KeyValueStore } from '../types';

// Choices that belong to a profile but only to this TV: one stored record per kind of choice, with
// an entry per profile. An unusable storage is no memory, never an error.

function readRecord(store: KeyValueStore, key: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(store.get(key) ?? '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return parsed as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** What the record holds for a profile, whatever its form; undefined without an entry. */
export function readProfileEntry(store: KeyValueStore, key: string, profileId: string): unknown {
  return readRecord(store, key)[profileId];
}

/** Keeps a profile's entry; null takes it out. */
export function writeProfileEntry(
  store: KeyValueStore,
  key: string,
  profileId: string,
  entry: unknown,
): void {
  const record = readRecord(store, key);
  if (entry === null) delete record[profileId];
  else record[profileId] = entry;
  try {
    store.set(key, JSON.stringify(record));
  } catch {
    // The choice holds until the app is closed.
  }
}
