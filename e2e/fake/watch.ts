import type { Area } from './area.ts';
import { HALF_WATCHED, trackedFiles } from './titles.ts';

/** What is known of a title's files before it plays: tracks, chapters, markers, subtitles and the remembered tracks. */
export interface WatchOptions {
  /**
   * The server lists marker segments (`marker_segments_v1`): the file of every title without its
   * own markers has an intro from 10 s to 60 s, which the player offers to skip.
   */
  markers?: boolean;
  /** The file of every title without its own versions has two audio and three subtitle tracks and three chapters. */
  playerTracks?: boolean;
}

/** The intro every file of a `markers` server has. The list carries no provenance: the singular marker holds the intro's. */
const INTRO_MARKERS = {
  marker_segments: [{ kind: 'intro', start_seconds: 10, end_seconds: 60 }],
  intro: { start_seconds: 10, end_seconds: 60, source: 'scanner', confidence: 0.9 },
} as const;

export const watchArea: Area = (options) => ({
  recordedBodies: /^\/api\/v2\/audio-prefs\//,
  answer({ method, path, send, sendNothing }) {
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
        return send(200, {
          content_id: 'e9',
          title: 'Episode 1.1',
          type: 'episode',
          series_id: 's1',
          series_title: 'A Show',
          season_number: 1,
          episode_number: 1,
          subtitles: [],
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
              resolution: '1080p',
              trickplay_available: false,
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
        title: 'Played',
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
    if (options.pills && method === 'GET' && stored) {
      return send(200, {
        subtitles: [
          {
            id: '7',
            media_file_id: path.split('/').pop(),
            language: 'es',
            format: 'srt',
            provider: 'opensubtitles',
            release_name: 'Second.Title.2021.WEB',
            hearing_impaired: false,
            score: 90,
            created_at: '2026-01-01T00:00:00.000Z',
            timing: { offset_ms: 0, scale: 1 },
          },
        ],
      });
    }
    if (options.pills && /^\/api\/v2\/(audio-prefs|subtitle-prefs)\/[\w-]+$/.test(path)) {
      return sendNothing();
    }
    return false;
  },
});
