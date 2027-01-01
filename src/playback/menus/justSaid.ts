// "Just said": whether the server offers it, and the lines said before a place in the playing file.
// The lines are subtitle text: they stay in the query and the menu, and nothing logs or stores them.
import { useState } from 'react';
import { skipToken, useQuery } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import { SiloApiError } from '../../api/problem';
import { useSilo } from '../../app/SiloContext';
import type { Plan } from '../session/types';
import { isBitmap } from '../subtitleAuto';

/** How long after "preparing" the lines are asked for again. */
const PREPARING_MS = 3_000;

/** Whether the server answers "Just said" for this viewer; no while it has not said so. */
function useJustSaidOffered(): boolean {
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

/** The server will not answer this request, however often it is asked. */
const isRefusal = (error: unknown) =>
  error instanceof SiloApiError &&
  error.status >= 400 &&
  error.status < 500 &&
  error.status !== 429;

/**
 * "Just said" as the player screen holds it, above the playing view: a stream that loads anew under
 * the open menu keeps the place and the lines of the opening. The menu asks with `look` when it opens;
 * nothing is read, and the text is gone, as soon as it is no longer `open`.
 */
export function useJustSaid(open: boolean) {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const offered = useJustSaidOffered();
  const [asked, look] = useState<JustSaidRead | null>(null);
  const read = open ? asked : null;
  const { data, error } = useQuery({
    queryKey: ['playback', 'just-said', baseUrl, profileId, read],
    gcTime: 0,
    // A repeat that fails is asked again: the server still reads the subtitles.
    refetchInterval: ({ state }) =>
      state.data?.state === 'preparing' && !isRefusal(state.error) ? PREPARING_MS : false,
    queryFn: read
      ? async () => {
          const { contentId, fileId, at, language } = read;
          const answer = await client.GET('/api/v2/watch/{id}/dialogue/lines', {
            params: { path: { id: contentId }, query: { file_id: fileId, at, language } },
          });
          if (!Array.isArray(answer.data?.lines)) throw toApiError(answer.error, answer.response);
          return answer.data;
        }
      : skipToken,
  });
  return {
    offered,
    look,
    at: read?.at ?? 0,
    lines: data?.lines ?? [],
    /** The language of the lines when it is not the viewer's own first choice. */
    otherLanguage: data?.fallback ? data.language : undefined,
    state: error && (!data || isRefusal(error)) ? 'failed' : (data?.state ?? 'preparing'),
  };
}
export type JustSaid = ReturnType<typeof useJustSaid>;
