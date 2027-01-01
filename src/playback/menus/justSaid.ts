// "Just said": whether the server offers it, and the lines said before a place in the playing file.
// The lines are subtitle text: they stay in the query and the menu, and nothing logs or stores them.
import { useQuery } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { useSilo } from '../../app/SiloContext';
import type { Plan } from '../session/types';
import { isBitmap } from '../subtitleAuto';

/** How long after "preparing" the lines are asked for again. */
const PREPARING_MS = 3_000;

/** Whether the server answers "Just said" for this viewer; no while it has not said so. */
export function useJustSaidOffered(): boolean {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const { data } = useQuery({
    queryKey: ['capabilities', 'watch-companion', baseUrl, profileId],
    staleTime: 30 * 60_000,
    retry: false,
    queryFn: async () => {
      const answer = await client.GET('/api/v2/capabilities/watch-companion', {});
      if (!answer.data) throw toApiError(answer.error, answer.response);
      return answer.data;
    },
  });
  return data?.state === 'available' && data.allowed && data.just_said;
}

/** The language of the text subtitles that are on; the server cannot read pictures. */
export function textSubtitleLanguage(plan: Plan): string | undefined {
  const playing = plan.selected_tracks.subtitle?.id;
  const item = plan.subtitle.inventory.find(({ track_id }) => track_id === playing);
  return item && !isBitmap(item) ? item.language || undefined : undefined;
}

export interface JustSaidRead {
  contentId: string;
  fileId: string;
  /** Whole seconds on the source's timeline. */
  at: number;
  language: string | undefined;
}

/** The last lines before `at`, asked for again while the server still reads the subtitles. */
export function useJustSaid({ contentId, fileId, at, language }: JustSaidRead) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  return useQuery({
    queryKey: ['playback', 'just-said', baseUrl, profileId, contentId, fileId, at, language],
    // Every opening reads anew, and the text leaves the memory with the menu.
    gcTime: 0,
    refetchInterval: ({ state }) =>
      state.status === 'success' && state.data?.state === 'preparing' ? PREPARING_MS : false,
    queryFn: async () => {
      const { data, error, response } = await client.GET('/api/v2/watch/{id}/dialogue/lines', {
        params: { path: { id: contentId }, query: { file_id: fileId, at, language } },
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}
