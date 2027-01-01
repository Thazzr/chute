import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useSilo } from '../../app/SiloContext';
import { overridesByRow, overridesToSave, type SectionOverrideWrite } from './overrides';

export type PageRow = components['schemas']['ProfileSectionSetting'];

/** A page with rows to arrange: Home, or a library by its id. */
export const HOME_PAGE = 'home';

const requestFor = (page: string) => ({
  params: {
    query:
      page === HOME_PAGE
        ? { scope: 'home' as const }
        : { scope: 'library' as const, library_id: page },
  },
});

const WRITE_KEY = ['homeRows', 'write'];

/** Whether the server lets a profile arrange its rows; false until it says so. */
export function useCanArrangeRows(): boolean {
  const { client, baseUrl, session } = useSilo();
  const flags = useQuery({
    queryKey: ['homeRows', 'flags', baseUrl, session.get()?.profileId ?? ''],
    // The answer only changes with a server update.
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/profile/sections/flags', {});
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
  return flags.data?.scoped_override_replace === true;
}

/** Whether a write runs, for any page: `saving` draws it, and a press asks `isSaving`, which knows it before the next render. */
export function useRowsSaving() {
  const queryClient = useQueryClient();
  return {
    saving: useIsMutating({ mutationKey: WRITE_KEY }) > 0,
    isSaving: () => queryClient.isMutating({ mutationKey: WRITE_KEY }) > 0,
  };
}

interface PageRows {
  /** Every row of the page in its order, the hidden ones too, with the flag they have once shown. */
  rows: readonly PageRow[];
  /** The changes the profile has saved; of several for one row the last counts. */
  saved: readonly SectionOverrideWrite[];
}

interface Change {
  body: components['schemas']['SectionOverrideSet'];
  /** The page once the server has taken `body`. */
  saved: PageRows;
}

/**
 * All rows of a page with the changes the profile has saved, and the writes: `arrange` saves the rows
 * as given, `reset` goes back to the server's. One write runs at a time (`useRowsSaving`), until the rows
 * are read again. `failed` is the step whose write did not go through: a row's id, `banner` or `reset`.
 * A component uses it for one page as long as it lives.
 */
export function usePageRows(page: string) {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const profileId = session.get()?.profileId ?? '';
  const queryKey = ['homeRows', 'page', baseUrl, profileId, page];
  const { saving } = useRowsSaving();
  const request = requestFor(page);

  const read = async (): Promise<PageRows> => {
    const [rows, saved] = await Promise.all([
      client.GET('/api/v2/profile/sections/settings', request),
      client.GET('/api/v2/profile/sections', request),
    ]);
    if (!rows.data) throw toApiError(rows.error, rows.response);
    if (!saved.data) throw toApiError(saved.error, saved.response);
    const savedFor = overridesByRow(saved.data.items);
    return {
      // The server never flags a hidden row as the banner; what the profile chose for it stands beside.
      rows: rows.data.items
        .map((row) =>
          row.hidden ? { ...row, featured: savedFor.get(row.id)?.featured ?? row.featured } : row,
        )
        .sort((a, b) => a.position - b.position),
      saved: saved.data.items,
    };
  };

  const query = useQuery({
    queryKey,
    // A save writes every row of the page, so a visit never starts from what an earlier one has read,
    // and waits for a write that is still running from there.
    gcTime: 0,
    enabled: !saving,
    // Read once per visit; then every write brings the new state.
    staleTime: Infinity,
    queryFn: read,
  });

  const write = useMutation({
    mutationKey: WRITE_KEY,
    mutationFn: async ({ change }: { step: string; change: Change | null }) => {
      const { error, response } = change
        ? await client.PUT('/api/v2/profile/sections', { ...request, body: change.body })
        : await client.DELETE('/api/v2/profile/sections', request);
      if (!response.ok) throw toApiError(error, response);
      // The page itself is read now, so that it opens in the new order. It may be open already, when
      // the viewer did not wait for the write; a read from before the write must not stand.
      const view =
        page === HOME_PAGE
          ? ['home', 'sections']
          : ['library', 'sections', baseUrl, profileId, page];
      void queryClient
        .cancelQueries({ queryKey: view })
        .then(() => queryClient.refetchQueries({ queryKey: view }));

      // When the rows cannot be read again, the page goes on from what was saved. After a reset only the
      // server knows the rows: they are loaded as on opening, with the page's error line and Retry.
      const rows = await read().catch(() => change?.saved);
      // Not for a page that was left meanwhile: the next visit reads for itself.
      if (rows) queryClient.setQueryData<PageRows>(queryKey, (old) => old && rows);
      else await queryClient.resetQueries({ queryKey });
    },
  });

  return {
    query,
    failed: write.isError ? write.variables.step : null,
    arrange: (step: string, rows: readonly PageRow[], onSettled?: () => void) => {
      const before = query.data!;
      const body = overridesToSave(rows, before.rows, before.saved);
      const saved = { rows, saved: [...before.saved, ...body.overrides] };
      write.mutate({ step, change: { body, saved } }, { onSettled });
    },
    reset: () => write.mutate({ step: 'reset', change: null }),
  };
}
