import type { Page, WebSocketRoute } from '@playwright/test';
import type { Area } from './area.ts';

/** The playback protocol, its streams and its control socket, and the progress the end screen reads. */
export interface PlaybackOptions {
  /** With `playerTracks`: the playing plan has its subtitle track on, so the subtitle menu offers the delay row. */
  subtitleOn?: boolean;
  /**
   * The start's plan is an HLS transcode of 4 s segments that begins at this many seconds. The
   * playlist lists the whole title, but no segment exists: the requests for them are the test.
   */
  hlsStart?: number;
  /**
   * The server speaks the settings contract with the profile's `playback.buffering_quality_mode`
   * set to this value, and the playing plan delivers 10 Mbit/s with a 5 Mbit/s replan behind it.
   * Replans are recorded with their body.
   */
  buffering?: 'never' | 'ask' | 'always';
  /**
   * The Continue Watching rewatch (e9, the first of two episodes; use it with `rewatch`) is 2700 s
   * long, as its plan says, and the server speaks the settings contract with auto-play on. With
   * `autoPlay: false` the profile's auto-play is off. With `rich` the next episode (1.2) is the
   * tallest case of the end screen (a title of two lines, a date, 128 minutes, a long overview and
   * a still), and the On Deck row holds three more cards, episodes of another series that have all
   * three text lines (four cards in all, so the row has to scroll).
   */
  upNext?: { autoPlay?: boolean; rich?: boolean };
}

/** The tracks that play with `playerBar`; there is a subtitle to turn on when none does. */
const barPlan = (long: boolean) => ({
  effective_media_file_id: 'file-e9',
  selected_tracks: {
    audio: { id: 'file:file-e9:audio:0', index: 0 },
    ...(long ? { subtitle: { id: 'sub-pt', index: 0 } } : {}),
  },
  subtitle: {
    mode: 'off',
    inventory: [
      {
        track_id: 'sub-pt',
        combined_index: 0,
        language: 'pt-BR',
        source: 'embedded',
        codec: 'ass',
      },
      ...(long
        ? [
            {
              track_id: 'sub-es',
              combined_index: 1,
              language: 'es-419',
              source: 'downloaded',
              codec: 'ass',
              label: 'A Release Name That Is Longer than Any Line of the Menu Has Room for, 1080p',
              forced: true,
              hearing_impaired: true,
            },
          ]
        : []),
    ],
  },
});

export const playbackArea: Area = (options, { storedSubtitles }) => {
  // The plan's tracks for `playerTracks`; the replan after a subtitle pick keeps them.
  const playerTracksPlan = options.playerTracks
    ? {
        effective_media_file_id: 'file-m2',
        subtitle: {
          mode: 'off',
          inventory: [
            {
              combined_index: 0,
              default: false,
              delivery: 'embedded',
              forced: false,
              hearing_impaired: false,
              language: 'en',
              source: 'embedded',
              track_id: 'sub-1',
              codec: 'subrip',
              stream_index: 3,
            },
          ],
        },
      }
    : { subtitle: { mode: 'off', inventory: [] } };
  return {
    recordedBodies: /^\/api\/v2\/playback\/(start|e2e-session\/replan)$/,
    answer({ route, body, send, sendFile }) {
      switch (route) {
        case 'GET /api/v2/playback/capabilities':
          return send(200, {
            state: 'available',
            allowed: true,
            protocol_versions: [3],
            features: [
              'sequenced_progress_v1',
              ...(options.markers ? ['marker_segments_v1'] : []),
              ...(options.learnedLimit || options.speedTest ? ['buffering_quality_v1'] : []),
              ...(options.speedTest ? ['connection_speed_v1'] : []),
              ...(options.watchParty ? ['watch_party_source_fallback_v1'] : []),
            ],
            installation_id: 'install-1',
            deliveries: [],
            revision: 'r',
          });
        case 'POST /api/v2/playback/start': {
          const { start_position = 0 } = JSON.parse(body) as { start_position?: number };
          return send(201, {
            outcome: 'playable',
            protocol_version: 3,
            session_id: 'e2e-session',
            playback_plan: {
              plan_id: 'plan:1',
              plan_attempt_key: 'v3:1',
              delivery: 'original_http',
              session_id: 'e2e-session',
              selected_tracks: options.subtitleOn ? { subtitle: { id: 'sub-1', index: 0 } } : {},
              effective_recipe: options.buffering ? { bitrate_kbps: 10_000 } : {},
              // A quality choice, so the options panel has a Video tab.
              available_qualities: [{ label: '1080p', preserves_source: false }],
              ...(options.upNext ? { effective_media_file_id: 'file-e9' } : {}),
              ...playerTracksPlan,
              ...(options.playerBar ? barPlan(options.playerBar === 'long') : {}),
              source: { duration_seconds: options.upNext ? 2700 : 5400 },
              stream: { container: 'mp4', url: '/api/v2/stream/e2e-session?st=x' },
              timeline: { player_start_seconds: start_position, timeline_offset_seconds: 0 },
              ...(options.hlsStart === undefined
                ? {}
                : {
                    stream: { protocol: 'hls', url: '/api/v2/stream/e2e-session/index.m3u8?st=x' },
                    timeline: {
                      can_seek_anywhere: true,
                      player_start_seconds: options.hlsStart,
                      timeline_offset_seconds: 0,
                    },
                  }),
            },
          });
        }
        case 'POST /api/v2/playback/e2e-session/replan': {
          const embedded = playerTracksPlan.subtitle.inventory;
          const stored = storedSubtitles.map((label, index) => ({
            combined_index: embedded.length + index,
            default: false,
            delivery: 'sidecar',
            forced: false,
            hearing_impaired: false,
            language: 'de',
            label,
            source: 'downloaded',
            stored_subtitle_id: index + 1,
            track_id: `sub-stored-${index + 1}`,
            codec: 'srt',
          }));
          return send(200, {
            outcome: 'playable',
            protocol_version: 3,
            session_id: 'e2e-session',
            playback_plan: {
              plan_id: 'plan:2',
              plan_attempt_key: 'v3:2',
              delivery: 'original_http',
              session_id: 'e2e-session',
              selected_tracks: options.subtitleOn ? { subtitle: { id: 'sub-1', index: 0 } } : {},
              ...playerTracksPlan,
              // With a stored subtitle the plan plays the tracks it was asked for.
              ...(stored.length > 0
                ? {
                    selected_tracks: (JSON.parse(body) as { selected_tracks: unknown })
                      .selected_tracks,
                    subtitle: { mode: 'off', inventory: [...embedded, ...stored] },
                  }
                : {}),
              effective_recipe: { bitrate_kbps: 5000 },
              degradation_warnings: [],
              available_qualities: [{ label: '1080p', preserves_source: false }],
              source: { duration_seconds: 5400 },
              stream: { container: 'mp4', url: '/api/v2/stream/e2e-session?st=y' },
              timeline: { player_start_seconds: 0, timeline_offset_seconds: 0 },
            },
          });
        }
        case 'POST /api/v2/playback/e2e-session/progress':
          return send(200, { outcome: 'applied' });
        case 'DELETE /api/v2/playback/e2e-session':
          return send(200, { outcome: 'stopped' });
        case 'POST /api/v2/playback/sessions/e2e-session/control/ws-ticket':
          // The control socket's ticket: 43 base64url characters, as the app checks.
          return send(200, {
            ticket: 'e2e-control-ticket-e2e-control-ticket-e2e-0',
            protocol: 'silo.playback-control.v2',
            expires_in: 30,
            max_connection_seconds: 3600,
          });
        case 'GET /api/v2/stream/e2e-session/index.m3u8':
          return sendFile(
            'application/vnd.apple.mpegurl',
            [
              '#EXTM3U',
              '#EXT-X-VERSION:3',
              '#EXT-X-TARGETDURATION:4',
              '#EXT-X-PLAYLIST-TYPE:VOD',
              ...Array.from({ length: 5400 / 4 }, (_, n) => `#EXTINF:4.0,\nseg_${n}.ts`),
              '#EXT-X-ENDLIST',
            ].join('\n'),
          );
        case 'GET /api/v2/stream/e2e-session':
          // The media never answers: the player keeps its loading cue.
          return true;
        case 'GET /api/v2/progress':
          // What the end screen's On Deck row reads: the movie, and the rewatch episode of the
          // series that plays (which the row leaves out).
          return send(200, {
            items: [
              {
                media_item_id: 'm2',
                position_seconds: 1350,
                duration_seconds: 5400,
                completed: false,
                updated_at: '2026-01-02T03:04:05.000Z',
              },
              ...(options.rewatch
                ? [
                    {
                      media_item_id: 'e9',
                      position_seconds: 600,
                      duration_seconds: 2700,
                      completed: false,
                      updated_at: '2026-01-01T03:04:05.000Z',
                    },
                  ]
                : []),
              ...(options.upNext?.rich
                ? [1, 2, 3].map((n) => ({
                    media_item_id: `o${n}`,
                    position_seconds: 600,
                    duration_seconds: 1140,
                    completed: false,
                    updated_at: `2026-01-01T02:0${n}:05.000Z`,
                  }))
                : []),
            ],
          });
        default:
          return false;
      }
    },
  };
};

/** The page's playback control socket, served by the test instead of a server. */
export interface ControlSocketHandle {
  /** What the app sent, parsed, in order (hello first). */
  received: Record<string, unknown>[];
  /** Whether the app closed the socket (or it was never opened). */
  closed(): boolean;
  /** Sends a frame to the app; fails when the app has not connected. */
  send(frame: Record<string, unknown>): void;
}

/**
 * Takes over the page's control WebSocket with Playwright's `routeWebSocket` (no server behind it).
 * The hello and every answer are only recorded: the socket accepts whatever the app sends.
 */
export async function routeControlSocket(page: Page): Promise<ControlSocketHandle> {
  const received: Record<string, unknown>[] = [];
  let route: WebSocketRoute | null = null;
  let closed = true;
  await page.routeWebSocket(/\/api\/v2\/playback\/sessions\/[^/]+\/control\/ws$/, (ws) => {
    route = ws;
    closed = false;
    ws.onMessage((message) => {
      received.push(JSON.parse(String(message)) as Record<string, unknown>);
    });
    ws.onClose(() => {
      closed = true;
    });
  });
  return {
    received,
    closed: () => closed,
    send: (frame) => {
      if (!route) throw new Error('the app has not opened the control socket');
      route.send(JSON.stringify(frame));
    },
  };
}
