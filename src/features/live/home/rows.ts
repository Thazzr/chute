import { useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { toApiError } from '../../../api/client';
import type { components } from '../../../api/generated/schema';
import { useSilo } from '../../../app/SiloContext';
import { rowImageQuery } from '../../../ui/media';
import { tvKey, useAccessCheck, type TVHomeRow } from '../capabilities';
import { rowFilter } from '../guide/queries';

export type OnNowItem = components['schemas']['TVOnNowItem'];

export interface LiveRow {
  id: string;
  /** As the server names it; it can be empty. */
  title: string;
  shape: 'landscape';
  /** The section it stands right after; null for the top. */
  after: string | null;
  row: TVHomeRow;
  items: OnNowItem[];
  serverTime: string;
  hasMore: boolean;
}

function visibleRows(results: UseQueryResult<LiveRow>[]) {
  return results.flatMap(({ data, isLoadingError }) =>
    !isLoadingError && data?.items.length ? [data] : [],
  );
}

/** TV rows are independent of the library. A slow or empty group never holds up its neighbors. */
export function useLiveRows(enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  const key = tvKey('home', baseUrl, session.get()?.profileId);
  const rows = useQuery({
    queryKey: key,
    enabled,
    retry: false,
    refetchInterval: 60_000,
    queryFn: async ({ signal }) => {
      const { data, error, response } = await client.GET('/api/v2/tv/home-rows', { signal });
      if (!data) throw toApiError(error, response);
      return data.items.filter((row) => row.available && !row.hidden);
    },
  });
  useAccessCheck(rows);
  const shown = enabled && !rows.isLoadingError ? (rows.data ?? []) : [];
  return useQueries({
    queries: shown.map((row) => ({
      // Only what the request asks for: a row that is moved or renamed keeps its channels.
      queryKey: [...key, row.id, rowFilter(row), row.item_limit],
      retry: false,
      refetchInterval: 30_000,
      queryFn: async ({ signal }: { signal: AbortSignal }) => {
        const { data, error, response } = await client.GET('/api/v2/tv/on-now', {
          signal,
          params: { query: { ...rowFilter(row), limit: row.item_limit, ...rowImageQuery() } },
        });
        if (!data) throw toApiError(error, response);
        return data;
      },
      select: (data: components['schemas']['TVOnNow']): LiveRow => ({
        id: `tv:${row.id}`,
        title: row.title,
        shape: 'landscape',
        after: row.after,
        row,
        items: data.items.slice(0, row.item_limit),
        serverTime: data.server_time,
        hasMore: !!data.page?.has_more || data.items.length > row.item_limit,
      }),
    })),
    combine: visibleRows,
  });
}

/** Missing anchors (including a section drawn only as the hero) put their rows at the top. */
export function withLiveRows<T extends { id: string }, L extends { after: string | null }>(
  sections: readonly T[],
  live: readonly L[],
): readonly (T | L)[] {
  if (!live.length) return sections;
  const ids = new Set(sections.map(({ id }) => id));
  const rows: (T | L)[] = live.filter(({ after }) => after === null || !ids.has(after));
  for (const section of sections) {
    rows.push(section, ...live.filter(({ after }) => after === section.id));
  }
  return rows;
}
