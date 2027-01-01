import { useMemo, useRef, useState } from 'react';
import { useQuery, type UseQueryResult } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { useSilo } from '../../app/SiloContext';
import {
  allHidden,
  hiddenAfterToggle,
  orderAfterMove,
  orderedLibraries,
} from '../library/libraryOrder';
import { useProfileSettings, useSetProfileSettingAt } from './profileSettings';

/**
 * A read that is tried again after a failure counts as failed until it answers: the query is
 * pending again meanwhile, and the error line with its Retry button must not give way to the
 * skeleton under the viewer's finger.
 */
export const readFailed = (query: UseQueryResult): boolean =>
  query.isError || (query.isPending && query.isFetching && query.errorUpdateCount > 0);

/** The row that was used last and whose write failed: a library's id, or `all` for the first row. */
export type LibraryStep = string;
export const ALL_LIBRARIES = 'all';

/**
 * The libraries of the profile for the settings, hidden ones included, in the profile's order, and
 * the writes that show, hide and order them. The list is read only while `enabled` (the section is
 * on show). Not optimistic: the lists in effect are the ones the server answered. One write runs at
 * a time for the whole group (`saving`); a press meanwhile does nothing. A failed write sets `failed`
 * to the row that was used.
 */
export function useLibrarySettings(enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const { values } = useProfileSettings();
  const setProfile = useSetProfileSettingAt('profile');
  const hidden = values['ui.disabled_library_ids'];
  const order = values['ui.library_order'];
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<LibraryStep | null>(null);
  // Set at once, where `saving` only shows after the next render: two presses in a row are one write.
  const running = useRef(false);

  const query = useQuery({
    queryKey: ['settings', 'libraries', baseUrl, profileId],
    enabled,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/user/libraries', {
        params: { query: { include_hidden: true } },
      });
      if (!data) throw toApiError(error, response);
      return data.items;
    },
  });
  const listed = query.data;
  const ordered = useMemo(() => (listed ? orderedLibraries(listed, order) : []), [listed, order]);
  const hiddenIds = useMemo(() => new Set((hidden ?? []).map(String)), [hidden]);

  const write = async (
    step: LibraryStep,
    key: 'ui.disabled_library_ids' | 'ui.library_order',
    ids: number[],
  ) => {
    if (running.current) return;
    running.current = true;
    setSaving(true);
    try {
      await setProfile(key, ids);
      setFailed(null);
    } catch {
      setFailed(step);
    } finally {
      running.current = false;
      setSaving(false);
    }
  };

  const libraries = listed ?? [];
  return {
    query,
    loadFailed: readFailed(query),
    ordered,
    isHidden: (id: string) => hiddenIds.has(id),
    /** How many of the listed libraries the profile shows. */
    visible: libraries.filter((library) => !hiddenIds.has(library.id)).length,
    saving,
    failed,
    setHidden: (id: string, hide: boolean) =>
      write(id, 'ui.disabled_library_ids', hiddenAfterToggle(libraries, hidden, id, hide)),
    showAll: () => write(ALL_LIBRARIES, 'ui.disabled_library_ids', []),
    hideAll: () => write(ALL_LIBRARIES, 'ui.disabled_library_ids', allHidden(libraries)),
    move: (id: string, step: -1 | 1) =>
      write(id, 'ui.library_order', orderAfterMove(ordered, id, step)),
  };
}

export type LibrarySettings = ReturnType<typeof useLibrarySettings>;
