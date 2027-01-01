import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { toApiError, type SiloClient } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { catalogRead } from '../../app/catalogReads';
import { useNotify } from '../../app/notice';
import { useSilo } from '../../app/SiloContext';
import { useT } from '../../i18n';
import { featuredImageQuery, gridImageQuery, rowImageQuery } from '../../ui/media';
import { refreshCards } from '../cardMenu/refreshCards';
import { readRecommendations, RECOMMENDATIONS_FRESH_MS } from '../forYou/queries';
import type { ExploreTarget, SectionTarget } from '../library/targets';

export type HomeSection = components['schemas']['Section'];
export type HomeItem = components['schemas']['CatalogItem'];
type SectionPages = InfiniteData<components['schemas']['CatalogBrowseCollection']>;
export type DismissSurface = 'continue_watching' | 'next_up';

/** A Home row shows at most this many cards; "Explore all" opens the rest. */
export const ROW_ITEM_LIMIT = 20;
/** Cards a grid page asks for. */
export const GRID_PAGE_SIZE = 40;

/**
 * The item limit a request may carry: the row maximum, cut to what the server accepts, or none
 * when the server does not say (an older server rejects the parameter).
 */
export function itemLimitFor(serverMax: number | undefined): number | undefined {
  if (!serverMax || serverMax < 1) return undefined;
  return Math.min(ROW_ITEM_LIMIT, serverMax);
}

type HomeCapabilities = components['schemas']['HomeCapabilities'];

const homeCapabilitiesKey = (baseUrl: string) => ['home', 'capabilities', baseUrl];

/**
 * The `item_limit` a sections request carries, read from the capabilities only if they are
 * already in the cache when the request goes out. The rows never wait for them (the read can take
 * long or never answer), so the limit is not part of any row's query key either.
 */
export function useSectionLimit(): () => number | undefined {
  const queryClient = useQueryClient();
  const { baseUrl } = useSilo();
  return () => {
    const capabilities = queryClient.getQueryData<HomeCapabilities>(homeCapabilitiesKey(baseUrl));
    return itemLimitFor(capabilities?.section_item_limit_max);
  };
}

/** What the server accepts as `item_limit`. */
export function useHomeCapabilities() {
  const { client, baseUrl } = useSilo();
  return useQuery({
    queryKey: homeCapabilitiesKey(baseUrl),
    // Read once per server and session: the answer only changes with a server update. It is kept
    // for the whole session, so coming back from playback does not wait for a second read.
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/home/capabilities', {});
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

export const homeSectionsKey = (baseUrl: string, profileId: string) => [
  'home',
  'sections',
  baseUrl,
  profileId,
];

/**
 * The home sections in server order, each with its first cards. They load at once; the capabilities
 * are read alongside (so later requests can use their limit) but never waited for.
 */
export function useHomeSections() {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  useHomeCapabilities();
  // No limit known (yet, or the read failed) means the rows are cut to 20 cards on the client.
  const limit = useSectionLimit();

  const query = useQuery({
    queryKey: homeSectionsKey(baseUrl, profileId),
    meta: catalogRead('rows', baseUrl, profileId),
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/home/sections', {
        params: {
          query: { item_limit: limit(), ...rowImageQuery() },
        },
      });
      if (!data) throw toApiError(error, response);
      return data.sections;
    },
  });
  return { query, profileId };
}

/**
 * The featured section that is Home's hero carousel, read whole (its layout limit cuts the slides)
 * with the artwork widths of the hero. `sectionId` comes from the list of sections; without one
 * nothing is read.
 */
export function useFeaturedSection(sectionId: string | undefined) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['home', 'featured', baseUrl, profileId, sectionId],
    meta: catalogRead('row', baseUrl, profileId),
    enabled: sectionId !== undefined,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/home/sections/{id}/items', {
        params: { path: { id: sectionId! }, query: featuredImageQuery() },
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/**
 * Where a card can be removed from, by the card itself and not by the row it stands in, as the web
 * decides it; null for a card of neither kind.
 */
export function dismissSurface(item: HomeItem): DismissSurface | null {
  if (item.item_source === 'next_up') return item.series_id ? 'next_up' : null;
  return item.progress_updated_at ? 'continue_watching' : null;
}

/** A card and the surface it is removed from. */
export interface Dismissal {
  surface: DismissSurface;
  item: HomeItem;
}

/** The reads that hold a card as a row of Home or of a library, and as a row's full list. */
const ROW_READS = [
  ['home', 'sections'],
  ['library', 'sections'],
] as const;
const PAGE_READS = ['home', 'section-pages'] as const;

/**
 * Hides a card from Continue Watching or Next Up; an episode or a series drops its whole show from
 * both. What the server will hide leaves the rows and their full lists at once, before it has
 * answered; a refusal puts it back and says so. Either way the lists are then read again for what
 * the server holds.
 */
export function useDismissItem() {
  const { client } = useSilo();
  const queryClient = useQueryClient();
  const t = useT();
  const notify = useNotify();
  return useMutation({
    mutationFn: async ({ surface, item }: Dismissal) => {
      const { error, response } = await client.PUT('/api/v2/home/dismissals/{surface}/{item_id}', {
        params: {
          path: { surface, item_id: item.content_id },
        },
        // Continue Watching holds until the item is played again; Next Up drops the series.
        body:
          surface === 'continue_watching'
            ? { progress_updated_at: item.progress_updated_at }
            : { series_id: item.series_id },
      });
      if (!response.ok) throw toApiError(error, response);
    },
    onMutate: async (dismissal) => {
      const reads = [...ROW_READS, PAGE_READS];
      // An answer from before the removal would bring the card back.
      await Promise.all(reads.map((queryKey) => queryClient.cancelQueries({ queryKey })));
      const before = reads.flatMap((queryKey) => queryClient.getQueriesData({ queryKey }));
      const stays = (item: HomeItem) => !isDismissed(item, dismissal);
      for (const queryKey of ROW_READS) {
        queryClient.setQueriesData<HomeSection[]>({ queryKey }, (sections) =>
          sections?.map((section) => {
            const items = section.items.filter(stays);
            const total_count = section.total_count - (section.items.length - items.length);
            return { ...section, items, total_count };
          }),
        );
      }
      queryClient.setQueriesData<SectionPages>({ queryKey: PAGE_READS }, (list) =>
        list
          ? {
              ...list,
              pages: list.pages.map((page) => ({ ...page, items: page.items.filter(stays) })),
            }
          : list,
      );
      return () => before.forEach(([key, data]) => queryClient.setQueryData(key, data));
    },
    onError: (_error, _dismissal, putBack) => {
      putBack?.();
      notify(t('home.remove.failed'));
    },
    onSettled: () => {
      void refreshCards(queryClient);
    },
  });
}

/** Whether the server drops the whole show of a dismissed card, from both surfaces. */
export function dropsShow(card: HomeItem): boolean {
  return ['episode', 'series'].includes(card.type.trim().toLowerCase());
}

const showOf = (item: HomeItem) => item.series_id ?? item.content_id;

/** What a dismissal hides. A card on neither surface (a title among the new ones) always stays. */
function isDismissed(item: HomeItem, { surface, item: card }: Dismissal): boolean {
  const on = dismissSurface(item);
  if (dropsShow(card)) return on !== null && showOf(item) === showOf(card);
  return on === surface && item.content_id === card.content_id;
}

/** Takes a removal back. The card returns with the lists, which are read again. */
export function useUndoDismissal() {
  const { client } = useSilo();
  const queryClient = useQueryClient();
  const t = useT();
  const notify = useNotify();
  return useMutation({
    mutationFn: async ({ surface, item }: Dismissal) => {
      const { error, response } = await client.DELETE(
        '/api/v2/home/dismissals/{surface}/{item_id}',
        { params: { path: { surface, item_id: item.content_id } } },
      );
      if (!response.ok) throw toApiError(error, response);
    },
    onSuccess: () => {
      void refreshCards(queryClient);
    },
    onError: () => notify(t('home.remove.undoFailed')),
  });
}

/**
 * One page of a section's full list, 40 cards at a time. A row of a library's Recommended view is
 * read as that library's section; a mixed library's row also carries the kind its tab shows.
 */
async function readSectionPage(
  client: SiloClient,
  { id, library }: SectionTarget,
  cursor: string | undefined,
) {
  const { data, error, response } = await client.GET('/api/v2/catalog', {
    params: {
      query: {
        source: 'section',
        scope: library ? 'library' : 'home',
        section_id: id,
        library_id: library?.id,
        type: library?.type,
        limit: GRID_PAGE_SIZE,
        cursor,
        ...gridImageQuery(),
      },
    },
  });
  if (!data) throw toApiError(error, response);
  return data;
}

interface ExplorePage {
  items: HomeItem[];
  page?: components['schemas']['PageInfo'];
}

/**
 * The full list behind "Explore all". A section follows the server's cursor; a row of For You is one
 * page without a cursor, so nothing follows it.
 */
export function useExplorePages(target: ExploreTarget) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const reader =
    'kind' in target
      ? {
          queryKey: [
            'recommendations',
            'section',
            baseUrl,
            profileId,
            target.kind,
            target.key ?? '',
          ],
          staleTime: RECOMMENDATIONS_FRESH_MS,
          read: (): Promise<ExplorePage> => readRecommendations(client, target),
        }
      : {
          queryKey: [
            'home',
            'section-pages',
            baseUrl,
            profileId,
            target.id,
            target.library?.id ?? '',
            target.library?.type ?? '',
          ],
          read: (cursor?: string): Promise<ExplorePage> => readSectionPage(client, target, cursor),
        };
  return useInfiniteQuery({
    queryKey: reader.queryKey,
    meta: catalogRead(
      'pages',
      baseUrl,
      profileId,
      'library' in target ? target.library?.id : undefined,
    ),
    staleTime: reader.staleTime,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => reader.read(pageParam),
    getNextPageParam: (last) => (last.page?.has_more ? last.page.next_cursor : undefined),
  });
}
