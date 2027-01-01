import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { SiloApiError } from '../../api/problem';
import { useSilo } from '../../app/SiloContext';
import { tvKey } from '../live/capabilities';
import { withLiveRows } from '../live/home/rows';
import { isSection, onNowToSave, type PageRow } from './onNow';
import { overridesByRow, overridesToSave, type SectionOverrideWrite } from './overrides';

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

/** The server had another version of the On Now rows than the one their save named. */
const isOutdated = (error: unknown) => error instanceof SiloApiError && error.status === 412;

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
  /** The changes of sections the profile has saved; of several for one row the last counts. */
  saved: readonly SectionOverrideWrite[];
  /** The version of the On Now rows, which their save names. */
  etag: string;
}

interface Write {
  step: string;
  /** The requests, one after the other; the first that fails ends the write. */
  requests: (() => Promise<{ error?: unknown; response: Response }>)[];
  /** The page once all are through, where that is known. */
  saved?: PageRows;
}

/**
 * All rows of a page with the changes the profile has saved, and the writes: `arrange` saves the rows
 * as given, `reset` goes back to the server's. With `onNow` the page has the On Now rows of Live TV among
 * its sections. One write runs at a time (`useRowsSaving`), until the rows are read again. `failed` is the
 * step whose write did not go through: a row's id, `banner` or `reset`; `outdated` when the On Now rows
 * had been changed elsewhere. A component uses it for one page as long as it lives.
 */
export function usePageRows(page: string, onNow: boolean) {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const profileId = session.get()?.profileId ?? '';
  const queryKey = ['homeRows', 'page', baseUrl, profileId, page, onNow];
  const { saving } = useRowsSaving();
  const request = requestFor(page);

  const read = async (): Promise<PageRows> => {
    const [rows, saved, live] = await Promise.all([
      client.GET('/api/v2/profile/sections/settings', request),
      client.GET('/api/v2/profile/sections', request),
      onNow ? client.GET('/api/v2/tv/home-rows', { params: { query: { editing: true } } }) : null,
    ]);
    if (!rows.data) throw toApiError(rows.error, rows.response);
    if (!saved.data) throw toApiError(saved.error, saved.response);
    if (live && !live.data) throw toApiError(live.error, live.response);
    const savedFor = overridesByRow(saved.data.items);
    // The server never flags a hidden row as the banner; what the profile chose for it stands beside.
    const sections = rows.data.items
      .map((row) =>
        row.hidden ? { ...row, featured: savedFor.get(row.id)?.featured ?? row.featured } : row,
      )
      .sort((a, b) => a.position - b.position);
    return {
      rows: withLiveRows(sections, live?.data.items ?? []),
      saved: saved.data.items,
      etag: live?.response.headers.get('ETag') ?? '',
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
    mutationFn: async ({ requests, saved }: Write) => {
      let through = 0;
      let failure: unknown;
      try {
        for (const send of requests) {
          const { error, response } = await send();
          if (!response.ok) throw toApiError(error, response);
          through += 1;
        }
      } catch (error) {
        failure = error;
      }
      // The server has what it had.
      if (failure && through === 0 && !isOutdated(failure)) throw failure;

      // The page itself is read now, so that it opens in the new order. It may be open already, when
      // the viewer did not wait for the write; a read from before the write must not stand. A hidden
      // section moves the On Now rows below it, so they are read after every write.
      const views =
        page === HOME_PAGE
          ? [
              ['home', 'sections'],
              ...(onNow
                ? [tvKey('home', baseUrl, profileId), tvKey('capabilities', baseUrl, profileId)]
                : []),
            ]
          : [['library', 'sections', baseUrl, profileId, page]];
      for (const view of views) {
        void queryClient
          .cancelQueries({ queryKey: view })
          .then(() => queryClient.refetchQueries({ queryKey: view }));
      }

      // When the rows cannot be read again, the page goes on from what was saved. Where only the server
      // knows the rows, they are loaded as on opening, with the page's error line and Retry.
      const rows = await read().catch(() => saved);
      // Not for a page that was left meanwhile: the next visit reads for itself.
      if (rows) queryClient.setQueryData<PageRows>(queryKey, (old) => old && rows);
      else await queryClient.resetQueries({ queryKey });
      if (failure) throw failure;
    },
  });

  return {
    query,
    failed: write.isError
      ? { step: write.variables.step, outdated: isOutdated(write.error) }
      : undefined,
    arrange: (step: string, rows: readonly PageRow[], onSettled?: () => void) => {
      const { rows: before, saved, etag } = query.data!;
      const requests: Write['requests'] = [];
      // The On Now rows first: they name sections, which stay what they are wherever these stand.
      const items = onNowToSave(rows, before);
      if (items) {
        requests.push(() =>
          client.PUT('/api/v2/tv/home-rows', {
            params: { header: { 'If-Match': etag } },
            body: { items },
          }),
        );
      }
      const sections = rows.filter(isSection);
      const old = before.filter(isSection);
      const body = overridesToSave(sections, old, saved);
      if (sections.some((row, at) => row !== old[at])) {
        requests.push(() => client.PUT('/api/v2/profile/sections', { ...request, body }));
      }
      write.mutate(
        {
          step,
          requests,
          // Without the version of its On Now rows, only a new read can be saved from.
          saved: items ? undefined : { rows, saved: [...saved, ...body.overrides], etag },
        },
        { onSettled },
      );
    },
    reset: () =>
      write.mutate({
        step: 'reset',
        requests: [
          () => client.DELETE('/api/v2/profile/sections', request),
          ...(onNow ? [() => client.DELETE('/api/v2/tv/home-rows', {})] : []),
        ],
      }),
  };
}
