import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useSilo } from '../../app/SiloContext';
import { overridesToSave, type SectionOverrideWrite } from './overrides';

export type HomeRow = components['schemas']['ProfileSectionSetting'];

const HOME = { params: { query: { scope: 'home' } } } as const;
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

interface HomeRowsPage {
  /** Every row of Home in its order, the hidden ones too. */
  rows: readonly HomeRow[];
  /** The changes the profile has saved; of several for one row the last counts. */
  saved: readonly SectionOverrideWrite[];
}

interface Change {
  body: components['schemas']['SectionOverrideSet'];
  /** The page once the server has taken `body`. */
  saved: HomeRowsPage;
}

/**
 * All rows of the profile's Home with the changes the profile has saved, and the writes: `arrange`
 * saves the rows as given, `reset` goes back to the server's. One write runs at a time, until the rows
 * are read again: `saving` draws it, and a press asks `isSaving`, which knows it before the next render.
 * `failed` is the step whose write did not go through: a row's id, or `reset`.
 */
export function useHomeRows() {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const queryKey = ['homeRows', 'page', baseUrl, session.get()?.profileId ?? ''];
  const saving = useIsMutating({ mutationKey: WRITE_KEY }) > 0;

  const read = async (): Promise<HomeRowsPage> => {
    const [rows, saved] = await Promise.all([
      client.GET('/api/v2/profile/sections/settings', HOME),
      client.GET('/api/v2/profile/sections', HOME),
    ]);
    if (!rows.data) throw toApiError(rows.error, rows.response);
    if (!saved.data) throw toApiError(saved.error, saved.response);
    return {
      rows: [...rows.data.items].sort((a, b) => a.position - b.position),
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
        ? await client.PUT('/api/v2/profile/sections', { ...HOME, body: change.body })
        : await client.DELETE('/api/v2/profile/sections', HOME);
      if (!response.ok) throw toApiError(error, response);
      // Home is not on screen: its rows are read now, so that it opens in the new order.
      void queryClient.refetchQueries({ queryKey: ['home', 'sections'], type: 'inactive' });

      // When the rows cannot be read again, the page goes on from what was saved. After a reset only the
      // server knows the rows: they are loaded as on opening, with the page's error line and Retry.
      const page = await read().catch(() => change?.saved);
      // Not for a page that was left meanwhile: the next visit reads for itself.
      if (page) queryClient.setQueryData<HomeRowsPage>(queryKey, (old) => old && page);
      else await queryClient.resetQueries({ queryKey });
    },
  });

  return {
    query,
    saving,
    isSaving: () => queryClient.isMutating({ mutationKey: WRITE_KEY }) > 0,
    failed: write.isError ? write.variables.step : null,
    arrange: (step: string, rows: readonly HomeRow[], onSettled?: () => void) => {
      const before = query.data!;
      const body = overridesToSave(
        rows,
        before.rows.map((row) => row.id),
        before.saved,
      );
      const saved = { rows, saved: [...before.saved, ...body.overrides] };
      write.mutate({ step, change: { body, saved } }, { onSettled });
    },
    reset: () => write.mutate({ step: 'reset', change: null }),
  };
}
