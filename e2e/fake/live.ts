import type { components } from '../../src/api/generated/schema';
import type { Area } from './area.ts';

export interface LiveOptions {
  /** A server without TV support is the default. */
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

/** A lineup with one scheduled library file and one live channel for guide navigation. */
export const liveArea: Area = ({ live }) => {
  if (!live) return { answer: () => false };
  const start = Math.floor(Date.now() / step) * step;
  const { now } = lineup(start);
  return {
    answer({ route, params, send }) {
      switch (route) {
        case 'GET /api/v2/tv/capabilities':
          return send(200, {
            state: 'available',
            revision: 'one',
            allowed: live === 'allowed',
            home_rows: true,
            supported_modes: ['scheduled', 'live'],
            live_stall_reports: false,
            live_hevc: false,
            timeshift_window_seconds: 60,
          } satisfies TV['TVCapabilities']);
        case 'GET /api/v2/tv/on-now':
          return send(200, params.has('group') ? { ...now, items: now.items.slice(1) } : now);
        case 'GET /api/v2/tv/guide':
          return send(200, {
            ...lineup(Date.parse(params.get('start')!)).guide,
            server_time: now.server_time,
          });
        default:
          return false;
      }
    },
  };
};
