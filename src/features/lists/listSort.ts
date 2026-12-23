// Which sort a view of the viewer's own lists asks for, and where a chosen one is kept: on the server
// for the profile, as in Silo's web app, or for the session when the server does not save it.
import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import { useT } from '../../i18n';
import type { ListOrder, PersonalList } from './lists';
import type { ListsMemory, ListVisit } from './listsMemory';
import { serverOrderKey } from './queries';

/** What the server's collections can do; `sort_preference_kinds` names the lists it saves a sort for. */
function useCollectionCapabilities() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    // Not under `library`, which every change to a title renews; the answer is the profile's own.
    queryKey: ['capabilities', 'collections', baseUrl, profileId],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/collections/capabilities', {});
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

interface SortWrite {
  kind: Exclude<PersonalList, 'history'>;
  order: ListOrder;
  /** The stay on the view in which it was chosen. */
  visit: ListVisit;
}

export interface ListSortState {
  /** The sort to ask for; undefined leaves it to the server, which applies the saved one. */
  asked: ListOrder | undefined;
  /** A chosen sort is on its way to the server. */
  saving: boolean;
  choose: (order: ListOrder) => void;
}

export function useListSort(list: PersonalList, memory: ListsMemory): ListSortState {
  const { client, baseUrl, session } = useSilo();
  const queryClient = useQueryClient();
  const t = useT();
  const notify = useNotify();
  const profileId = session.get()?.profileId ?? '';
  const kinds = useCollectionCapabilities().data?.sort_preference_kinds;

  const mutationKey = ['list-sort', baseUrl, profileId, list];
  const { mutate } = useMutation({
    mutationKey,
    // One after another, so that a slow earlier write cannot win over a later choice.
    scope: { id: mutationKey.join(' ') },
    mutationFn: async ({ kind, order }: SortWrite) => {
      // A write that has waited must not land on the profile that is open by now.
      if (session.get()?.profileId !== profileId) return;
      const own = order.sort === 'list';
      const { error, response } = await client.PUT('/api/v2/collections/sort-preference', {
        body: {
          collection_kind: kind,
          // Both empty stand for the list's own order.
          field: own ? '' : order.sort,
          order: own ? '' : order.descending ? 'desc' : 'asc',
        },
      });
      if (!response.ok) throw toApiError(error, response);
    },
    onSuccess: (_data, { order, visit }) => {
      visit.order = order;
      // Dropped, not only marked as old: the next visit would first show the order before this one.
      void queryClient.resetQueries({ queryKey: serverOrderKey(list, baseUrl, profileId) });
    },
    // The web says nothing here; on a TV the old order would be back on the next visit without a word.
    onError: () => notify(t('lists.sort.saveFailed')),
  });
  // A choice shows while its write runs; a refused one is gone with it.
  const writes = useMutationState({
    filters: { mutationKey, status: 'pending' },
    select: (mutation) => (mutation.state.variables as SortWrite).order,
  });

  const kind = list !== 'history' && kinds?.includes(list) ? list : undefined;
  return {
    // The memory is read on every render; a choice closes its list, which renders the view.
    asked:
      writes[writes.length - 1] ?? memory.visit.order ?? (kind ? undefined : memory.orderOf(list)),
    saving: writes.length > 0,
    choose: (order) => {
      if (kind) mutate({ kind, order, visit: memory.visit });
      else memory.setOrder(list, order);
    },
  };
}
