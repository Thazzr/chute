import { useQuery } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { useSilo } from '../../app/SiloContext';
import { homeSectionsKey, type HomeSection } from './queries';

/**
 * Every section of Home's layout, in its order and without cards. `useHomeSections` is not sent the
 * sections that have none. The key lies under that read's, so what reads the sections again or
 * changes their cards in the cache does it here too; for the latter these are whole sections.
 */
export function useHomeLayout(enabled: boolean) {
  const { client, baseUrl, session } = useSilo();
  return useQuery({
    queryKey: [...homeSectionsKey(baseUrl, session.get()?.profileId ?? ''), 'layout'],
    enabled,
    // Rows wait for the answer, and have a place without it.
    retry: false,
    queryFn: async ({ signal }): Promise<HomeSection[]> => {
      const { data, error, response } = await client.GET('/api/v2/home/layout', { signal });
      if (!data) throw toApiError(error, response);
      return data.sections.map((section) => ({ ...section, items: [], total_count: 0 }));
    },
  });
}

/** `sections` with those only the layout has, each right after the one before it there. */
export function withLayout(
  sections: readonly HomeSection[],
  layout: readonly HomeSection[],
): readonly HomeSection[] {
  const all = [...sections];
  layout.forEach((section, index) => {
    if (all.some(({ id }) => id === section.id)) return;
    const before = all.findIndex(({ id }) => id === layout[index - 1]?.id);
    all.splice(before + 1, 0, section);
  });
  return all;
}
