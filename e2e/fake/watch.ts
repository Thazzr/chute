import type { Area } from './area.ts';
import { HALF_WATCHED, trackedFiles } from './titles.ts';

/** What is known of a title's files before it plays: tracks, chapters, markers, subtitles and the remembered tracks. */
export interface WatchOptions {
  /**
   * The server lists marker segments (`marker_segments_v1`): the file of every title without its
   * own markers has an intro from 10 s to 60 s, which the player offers to skip.
   */
  markers?: boolean;
  /** The rewatch (e9; use it with `rewatch`) has credits from 2580 s to its end at 2700 s. */
  credits?: boolean;
  /** The file of every title without its own versions has two audio and three subtitle tracks and three chapters. */
  playerTracks?: boolean;
  /**
   * The rewatch (e9; use it with `rewatch`) has a choice of audio and chapters, and it plays German
   * 5.1 without a subtitle, or, with `long`, titles and languages with names as long as they get
   * (the movies' titles too).
   */
  playerBar?: 'usual' | 'long';
  /** The server answers "Just said", with three lines that ended before 42:10. */
  justSaid?: boolean;
}

/** What `justSaid` answers: a line of two speakers, a long one and a short one. */
const JUST_SAID = [
  { start_seconds: 2503.4, end_seconds: 2506, text: '- Where is the key?\n- Under the lamp.' },
  {
    start_seconds: 2511.2,
    end_seconds: 2517.9,
    text: 'Nobody has opened that door since the winter the river froze, and nobody will open it tonight.',
  },
  { start_seconds: 2526.5, end_seconds: 2528, text: 'Then we wait.' },
];

/** The intro every file of a `markers` server has. The list carries no provenance: the singular marker holds the intro's. */
const INTRO_MARKERS = {
  marker_segments: [{ kind: 'intro', start_seconds: 10, end_seconds: 60 }],
  intro: { start_seconds: 10, end_seconds: 60, source: 'scanner', confidence: 0.9 },
} as const;

export const watchArea: Area = (options, { storedSubtitles }) => ({
  recordedBodies: /^\/api\/v2\/(audio|subtitle)-prefs\//,
  answer({ method, path, route, send, sendNothing }) {
    if (options.justSaid && route === 'GET /api/v2/capabilities/watch-companion') {
      return send(200, {
        state: 'available',
        allowed: true,
        just_said: true,
        recaps: false,
        text_provider: 'none',
        revision: 'r1',
      });
    }
    if (options.justSaid && route === 'GET /api/v2/watch/m2/dialogue/lines') {
      return send(200, { state: 'ready', lines: JUST_SAID, language: 'en', fallback: false });
    }
    const watch = /^\/api\/v2\/watch\/(.+)$/.exec(path);
    if (method === 'GET' && watch) {
      if (watch[1] === 'e12') {
        // The second episode of the series: the one Next opens from the rewatch below.
        return send(200, {
          content_id: 'e12',
          title: 'Episode 1.2',
          type: 'episode',
          series_id: 's1',
          series_title: 'A Show',
          season_number: 1,
          episode_number: 2,
          subtitles: [],
          versions: [{ file_id: 'file-e12' }],
          ...(options.episodeInProgress ? { user_data: HALF_WATCHED } : {}),
        });
      }
      if (watch[1] === 'e9') {
        // The server counts a rewatch as played but keeps its position (the TV finding). It is
        // the first episode of the series, so the player has a next one.
        const long = options.playerBar === 'long';
        return send(200, {
          content_id: 'e9',
          title: long ? 'The One with the Title That Is Longer than Its Line' : 'Episode 1.1',
          type: 'episode',
          series_id: 's1',
          series_title: long
            ? 'A Show with a Name That Is Longer than Any Bar Has Room for'
            : 'A Show',
          season_number: 1,
          episode_number: 1,
          subtitles: [],
          ...(long
            ? { effective_subtitle_mode: 'always', effective_subtitle_language: 'pt-BR' }
            : {}),
          versions: [
            {
              file_id: 'file-e9',
              added_at: '2026-01-01T00:00:00.000Z',
              bitrate: 8000,
              codec_audio: 'aac',
              codec_video: 'h264',
              container: 'mp4',
              duration_seconds: 2700,
              file_size: 1000,
              hdr: false,
              marker_segments: [],
              ...(options.credits ? { credits: { start_seconds: 2580, end_seconds: 2700 } } : {}),
              resolution: '1080p',
              trickplay_available: false,
              ...(options.playerBar
                ? {
                    audio_tracks: [
                      {
                        default: true,
                        language: long ? 'es-419' : 'de',
                        codec: 'eac3',
                        channels: 6,
                      },
                      { default: false, language: 'en', codec: 'aac', channels: 2 },
                    ],
                    chapters: [{ title: 'Opening', start_seconds: 0, end_seconds: 2700 }],
                  }
                : {}),
            },
          ],
          user_data: {
            played: true,
            position_seconds: 600,
            duration_seconds: 2700,
            watched_count: 1,
            unplayed_count: 0,
            in_progress_count: 1,
          },
        });
      }
      return send(200, {
        content_id: watch[1],
        title:
          options.playerBar === 'long'
            ? 'A Movie with a Name That Is Longer than Any Bar Has Room for'
            : 'Played',
        type: 'movie',
        subtitles: [],
        versions: [
          {
            file_id: `file-${watch[1]}`,
            ...(options.playerTracks
              ? {
                  // The tracked file's audio and subtitle tracks, and three chapters.
                  ...trackedFiles(watch[1]!)[0],
                  file_id: `file-${watch[1]}`,
                  duration_seconds: 5400,
                  chapters: [0, 1800, 3600].map((start, n) => ({
                    title: `Chapter ${n + 1}`,
                    start_seconds: start,
                    end_seconds: start + 1800,
                  })),
                }
              : {}),
            ...(options.markers
              ? {
                  duration_seconds: 5400,
                  ...INTRO_MARKERS,
                }
              : {}),
          },
          ...(options.watchParty ? [{ file_id: `file-${watch[1]}-sd` }] : []),
        ],
        // The movie of the detail page is half way through; the player reads it fresh.
        ...(watch[1] === 'm2'
          ? {
              user_data: {
                position_seconds: 1350,
                duration_seconds: 5400,
                played: false,
                watched_count: 0,
                unplayed_count: 1,
                in_progress_count: 1,
              },
            }
          : {}),
      });
    }
    // The downloaded subtitles of a file, and the remembered tracks of a title.
    const stored = /^\/api\/v2\/subtitles\/[\w-]+$/.test(path);
    if ((options.pills || options.subtitleSearch) && method === 'GET' && stored) {
      const subtitle = (id: string, language: string, release: string) => ({
        id,
        media_file_id: path.split('/').pop(),
        language,
        format: 'srt',
        provider: 'opensubtitles',
        release_name: release,
        hearing_impaired: false,
        score: 90,
        created_at: '2026-01-01T00:00:00.000Z',
        timing: { offset_ms: 0, scale: 1 },
      });
      return send(200, {
        subtitles: [
          ...(options.pills ? [subtitle('7', 'es', 'Second.Title.2021.WEB')] : []),
          ...storedSubtitles.map((release, index) => subtitle(String(index + 1), 'de', release)),
        ],
      });
    }
    if (
      (options.pills || options.subtitleSearch) &&
      /^\/api\/v2\/(audio-prefs|subtitle-prefs)\/[\w-]+$/.test(path)
    ) {
      return sendNothing();
    }
    return false;
  },
});
