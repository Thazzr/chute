// The server's subtitle providers: whether they can be searched, a search, and a download, which
// the server stores with the media file.
import { useEffect, useRef } from 'react';
import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toApiError } from '../../api/client';
import type { components } from '../../api/generated/schema';
import { useSilo } from '../../app/SiloContext';

export type SubtitleResult = components['schemas']['SubtitleSearchResult'];

/** Whether the server can search subtitle providers for this viewer; no while it has not said so. */
export function useSubtitleProviders(): boolean {
  const { client, baseUrl, session } = useSilo();
  const profileId = session.get()?.profileId ?? '';
  const { data } = useQuery({
    queryKey: ['capabilities', 'subtitle-providers', baseUrl, profileId],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const answer = await client.GET('/api/v2/subtitles/providers/status', {});
      if (!answer.data) throw toApiError(answer.error, answer.response);
      return answer.data;
    },
  });
  return data?.state === 'available' && data.enabled && data.allowed;
}

/** One search of the providers for a file, in one language. */
export function useSubtitleSearch(mediaFileId: string) {
  const { client } = useSilo();
  return useMutation({
    mutationFn: async (language: string) => {
      const { data, error, response } = await client.POST('/api/v2/subtitles/search', {
        body: { media_file_id: mediaFileId, languages: [language] },
      });
      if (!data) throw toApiError(error, response);
      return data;
    },
  });
}

/**
 * Told when a download begins; the function it returns gets the id of the stored subtitle. That is
 * also called when the dialog has been closed meanwhile: the server has the subtitle all the same.
 * It gets null for a download that failed after that, because the dialog can no longer say so.
 */
export type OnDownload = () => (storedId: string | null) => void;

/**
 * Downloads one search result, however often it is asked for, and one at a time per file: every
 * request makes the server load the subtitle from its provider again. For the same reason it is
 * not repeated and does not wait for a lost connection to come back. Only the API client sends it
 * again, after a 401: the server refuses an old token before it looks at the request.
 */
export function useSubtitleDownload(mediaFileId: string, onDownload: OnDownload) {
  const { client, baseUrl } = useSilo();
  const queryClient = useQueryClient();
  const mutationKey = ['subtitle-download', baseUrl, mediaFileId];
  // It is through, and the dialog is about to close: a press until then must not send another.
  const through = useRef(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);
  const { mutate, isError, variables, reset } = useMutation({
    mutationKey,
    networkMode: 'always',
    mutationFn: async (result: SubtitleResult) => {
      const settled = onDownload();
      try {
        const { data, error, response } = await client.POST('/api/v2/subtitles/download', {
          body: {
            media_file_id: mediaFileId,
            provider: result.provider,
            subtitle_id: result.id,
            language: result.language,
            release_name: result.release_name,
            score: result.score,
            hearing_impaired: result.hearing_impaired,
          },
        });
        if (!data) throw toApiError(error, response);
        through.current = true;
        settled(data.subtitle.id);
      } catch (failure) {
        if (!open.current) settled(null);
        throw failure;
      }
    },
  });
  return {
    /** Also true for a download that a dialog closed since then has started. */
    isRunning: useIsMutating({ mutationKey }) > 0,
    isError,
    /** Forgets a failure; only while none runs. */
    reset,
    /** The result that was asked for last. */
    result: variables,
    /** `onDone` is not called once the dialog has been closed. */
    start: (result: SubtitleResult, onDone: () => void) => {
      // Asked of the client: the hook's own state is a render behind a second press.
      if (through.current || queryClient.isMutating({ mutationKey }) > 0) return;
      mutate(result, { onSuccess: onDone });
    },
  };
}
