import type { components } from '../../src/api/generated/schema';
import type { Area } from './area.ts';

export interface LiveOptions {
  /**
   * A server without TV support is the default. With `arrangeRows` Home has more On Now rows, which the
   * profile can arrange.
   */
  live?: 'allowed' | 'denied';
}

type TV = components['schemas'];
const time = (at: number) => new Date(at).toISOString();
const step = 30 * 60_000;
const names = [
  'Harbor Films',
  'City News and Weather Around the Clock', // Wider than the box of a channel.
  'Travel',
  'Field Notes',
  'Family',
  'Arena',
  'Culture',
];
const shows = [
  'Northern Lights',
  'Morning Edition',
  'Coast to Coast',
  'Life in the Alps',
  'The Inventors',
  'Match Day',
  'Open Studio',
];
const coming = [
  'The Last Crossing',
  'Weather Report',
  'Island Stories',
  'The Great Migration',
  'Luna’s Workshop',
  'The Highlights',
  'On Stage',
];

function lineup(start: number) {
  const items = names.map((name, index): TV['TVGuideRow'] => {
    const id = String(index + 1);
    const middle = start + (index % 2 ? 2 : 1) * step;
    const channel: TV['TVChannel'] = {
      id,
      name,
      number: String(101 + index),
      mode: index === 0 ? 'scheduled' : 'live',
      listed: true,
      favorite: index % 3 === 0,
      tags: [],
    };
    const cell = (title: string, begin: number, end: number): TV['TVGuideCell'] => ({
      start_at: time(begin),
      end_at: time(end),
      status: 'program',
      program: {
        id: id + '-' + begin,
        channel_id: id,
        title,
        categories: [],
        is_live: false,
        is_new: false,
        start_at: time(begin),
        end_at: time(end),
      },
    });
    return {
      channel,
      cells: [cell(shows[index]!, start, middle), cell(coming[index]!, middle, start + 3 * step)],
    };
  });
  const guide: TV['TVGuide'] = {
    start: time(start),
    end: time(start + 3 * step),
    server_time: time(start + 10 * 60_000),
    timezone: 'UTC',
    utc_offsets: [{ from: time(start), utc_offset_seconds: 0 }],
    lineup_revision: 'one',
    items,
  };
  const now: TV['TVOnNow'] = {
    server_time: guide.server_time,
    timezone: guide.timezone,
    utc_offsets: guide.utc_offsets,
    lineup_revision: 'one',
    items: items.map(({ channel, cells }) => ({
      channel,
      now: { program: cells[0]!.program! },
      next: { program: cells[1]!.program! },
    })),
  };
  return { guide, now };
}

/** The administrator's On Now row. */
const AIR: TV['TVHomeRow'] = {
  id: 'air',
  title: 'On Now',
  source: 'group',
  group: 'City',
  own: false,
  available: true,
  after: null,
  hidden: false,
  item_limit: 6,
};
/** The rows of a profile that can arrange them: one without a title, and two of its own. */
const ARRANGED: TV['TVHomeRow'][] = [
  { ...AIR, title: '' },
  { ...AIR, id: 'evening', title: 'Evening News', own: true, after: 'continue_watching' },
  {
    id: 'sports',
    title: 'Sports Bar',
    source: 'collection',
    collection_id: '9',
    own: true,
    available: false,
    after: 'recently_added',
    hidden: false,
    item_limit: 20,
  },
];

/** A lineup with one scheduled library file and one live channel that can be tuned. */
export const liveArea: Area = ({ live, arrangeRows }) => {
  if (!live) return { answer: () => false };
  const start = Math.floor(Date.now() / step) * step;
  const { guide, now } = lineup(start);
  let homeRows = arrangeRows ? ARRANGED : [AIR];
  let version = 1;
  const shownRows = () => homeRows.filter((row) => row.available && !row.hidden);
  const session: TV['TVLiveSession'] = {
    id: 'air',
    channel_id: '2',
    mode: 'live',
    state: 'ready',
    expires_at: time(start + 3 * step),
    heartbeat_interval_seconds: 1,
    master_url: '/api/v2/tv/media/master.m3u8',
    timeshift_window_seconds: 60,
    inventory: { captions: [] },
  };
  return {
    recordedBodies: /^\/api\/v2\/tv\/home-rows$/,
    answer({ route, params, headers, body, send, sendFile, sendNothing, res, cors }) {
      switch (route) {
        case 'GET /api/v2/tv/capabilities':
          return send(200, {
            state: 'available',
            revision: 'one',
            allowed: live === 'allowed',
            home_rows: shownRows().length > 0,
            supported_modes: ['scheduled', 'live'],
            live_stall_reports: false,
            live_hevc: false,
            timeshift_window_seconds: 60,
          } satisfies TV['TVCapabilities']);
        case 'GET /api/v2/tv/home-rows':
          res.writeHead(200, {
            ...cors,
            'Access-Control-Expose-Headers': 'ETag',
            'Content-Type': 'application/json',
            ETag: `"${version}"`,
          });
          res.end(
            JSON.stringify({
              items: params.get('editing') === 'true' ? homeRows : shownRows(),
            } satisfies TV['TVHomeRowList']),
          );
          return true;
        case 'PUT /api/v2/tv/home-rows': {
          if (headers['if-match'] !== `"${version}"`) {
            return send(412, { title: 'precondition failed', status: 412 });
          }
          const { items } = JSON.parse(body) as TV['TVHomeRowReplace'];
          homeRows = items.map(({ id, after, hidden = false }) => ({
            ...homeRows.find((row) => row.id === id)!,
            after,
            hidden,
          }));
          version += 1;
          return sendNothing();
        }
        case 'DELETE /api/v2/tv/home-rows':
          homeRows = [{ ...AIR, title: '' }];
          version += 1;
          return sendNothing();
        case 'GET /api/v2/tv/on-now':
          return send(200, params.has('group') ? { ...now, items: now.items.slice(1) } : now);
        case 'GET /api/v2/tv/collections':
          return send(200, {
            items: [],
            uncollected_count: 0,
            lineup_revision: now.lineup_revision,
          } satisfies TV['TVCollectionList']);
        case 'GET /api/v2/tv/groups':
          return send(200, {
            items: [{ name: 'City', channel_count: now.items.length - 1 }],
            lineup_revision: now.lineup_revision,
          } satisfies TV['TVGroupList']);
        case 'GET /api/v2/tv/channels': {
          const items = now.items
            .map(({ channel }) => channel)
            .filter(
              (channel) =>
                (!params.has('group') || channel.mode === 'live') &&
                (!params.has('favorites_only') || channel.favorite),
            );
          if (params.has('around') && !items.some(({ id }) => id === params.get('around')))
            return send(404, {});
          return send(200, {
            items,
            lineup_revision: now.lineup_revision,
          } satisfies TV['TVChannelList']);
        }
        case 'GET /api/v2/tv/guide':
          return send(200, {
            ...lineup(Date.parse(params.get('start')!)).guide,
            server_time: now.server_time,
          });
        case 'POST /api/v2/tv/channels/1/tune':
          return send(200, {
            status: 'on_air',
            mode: 'scheduled',
            lineup_revision: 'one',
            server_time: guide.server_time,
            program: now.items[0]!.now!.program,
            file_id: 'file-m2',
            media_item_id: 'm2',
            start_position_seconds: 600,
            slot_end_at: time(start + step),
          } satisfies TV['TVTune']);
        case 'POST /api/v2/tv/channels/2/tune':
          return send(200, {
            status: 'session_required',
            mode: 'live',
            lineup_revision: 'one',
            server_time: guide.server_time,
            program: now.items[1]!.now!.program,
          } satisfies TV['TVTune']);
        case 'POST /api/v2/tv/channels/2/session':
          return send(201, session);
        case 'POST /api/v2/tv/sessions/air/heartbeat':
          return send(200, session);
        case 'GET /api/v2/tv/media/master.m3u8':
          // The fake library stream keeps the segments waiting until the player closes.
          return sendFile(
            'application/vnd.apple.mpegurl',
            [
              '#EXTM3U',
              '#EXT-X-TARGETDURATION:6',
              '#EXT-X-MEDIA-SEQUENCE:0',
              ...[0, 1, 2, 3].flatMap((i) => [
                '#EXTINF:6,',
                '/api/v2/stream/e2e-session?segment=' + i,
              ]),
            ].join('\n'),
          );
        case 'DELETE /api/v2/tv/sessions/air':
          return sendNothing();
        default:
          return false;
      }
    },
  };
};
