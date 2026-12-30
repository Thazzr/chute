import type { InfiniteData, Query, QueryClient } from '@tanstack/react-query';
import type { components } from '../api/generated/schema';
import { notLosingTitles } from '../features/lists/removals';

type Card = Pick<components['schemas']['CatalogItem'], 'content_id' | 'series_id'>;
type Row = { items: Card[]; library_id?: string };
type CatalogChanges = Map<string, Set<string | undefined>>;

/** Only inspect the card slots a query declares, never the rest of a detail or unrelated reads. */
export function catalogRead(
  catalog: 'item' | 'items' | 'row' | 'rows' | 'pages',
  baseUrl: string,
  profileId: string,
  libraryId?: string,
) {
  return { catalog, baseUrl, profileId, libraryId };
}

function matches(
  data: unknown,
  meta: ReturnType<typeof catalogRead>,
  changes: CatalogChanges,
  visible?: Set<string>,
) {
  const changed = (id: string, library?: string) => {
    visible?.add(id);
    const libraries = changes.get(id);
    return !!libraries && (!library || libraries.has(undefined) || libraries.has(library));
  };
  const card = (item: Card, library = meta.libraryId) =>
    changed(item.content_id, library) || (!!item.series_id && changed(item.series_id, library));
  const row = ({ items, library_id }: Row) => items.some((item) => card(item, library_id));
  switch (meta.catalog) {
    case 'item':
      return card(data as Card);
    case 'items':
      return (data as Card[]).some((item) => card(item));
    case 'row':
      return row(data as Row);
    case 'rows':
      return (data as Row[]).some(row);
    case 'pages':
      return (data as InfiniteData<Row>).pages.some(row);
  }
}

const SWEEP_MS = 2000;
const HOME_ROWS_MS = 10_000;

/** A library scan can outpace a deep grid. Remember one more read per busy query, not every edit. */
export function catalogRefreshes(client: QueryClient, baseUrl: string, profileId: string) {
  const cache = client.getQueryCache();
  const changes: CatalogChanges = new Map();
  const pending = new Set<Query>();
  let visible: Set<string> | undefined;
  let nextSweep = 0;
  let nextHome = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function schedule() {
    if (timer !== undefined) return;
    const wait = nextSweep - Date.now();
    if (wait > 0) timer = setTimeout(sweep, wait);
    else sweep();
  }

  function sweep(gap = false) {
    timer = undefined;
    const now = Date.now();
    // An edit off screen must not cost the first visible edit its immediate read. Keep the IDs
    // encountered on a miss for this window, so a scan of unrelated titles costs one lookup each.
    visible = !gap && !pending.size && now >= nextSweep ? new Set() : undefined;
    nextSweep = now + SWEEP_MS;
    if (changes.size || gap) {
      for (const query of cache.getAll()) {
        const meta = query.meta as ReturnType<typeof catalogRead> | undefined;
        if (!meta?.catalog || meta.baseUrl !== baseUrl || meta.profileId !== profileId) continue;
        const { data } = query.state;
        if (!data) continue;
        const ids = visible && query.isActive() ? visible : undefined;
        if (gap || matches(data, meta, changes, ids)) {
          pending.add(query);
          if (ids) visible = undefined;
        }
      }
      changes.clear();
    }
    const canRefresh = notLosingTitles(client);
    for (const query of pending) {
      if (cache.get(query.queryHash) !== query || !canRefresh(query)) {
        pending.delete(query);
        continue;
      }
      if (query.state.fetchStatus !== 'idle') continue;
      const active = query.isActive();
      if (active && query.queryKey[0] === 'home' && query.meta?.catalog === 'rows') {
        if (now < nextHome) continue;
        nextHome = now + HOME_ROWS_MS;
      }
      pending.delete(query);
      query.invalidate();
      if (active) void query.fetch().catch(() => {});
    }
    if (pending.size) schedule();
    else if (visible?.size) {
      timer = setTimeout(() => {
        timer = undefined;
        visible = undefined;
        if (changes.size) sweep();
      }, SWEEP_MS);
    }
  }

  function reset() {
    clearTimeout(timer);
    timer = undefined;
    visible = undefined;
    nextHome = nextSweep = 0;
    pending.clear();
    changes.clear();
  }

  return {
    edit(id: string, library?: string) {
      const libraries = changes.get(id) ?? new Set<string | undefined>();
      changes.set(id, libraries.add(library));
      if (visible?.has(id)) {
        clearTimeout(timer);
        sweep();
      } else schedule();
    },
    catchUp() {
      reset();
      sweep(true);
    },
    reset,
  };
}
