import type { Area } from './area.ts';

export interface CalendarOptions {
  /** No week has an entry. */
  emptyCalendar?: boolean;
}

/** The day `count` days after `day`, both as YYYY-MM-DD. */
const after = (day: string, count: number) =>
  new Date(Date.parse(day) + count * 86_400_000).toISOString().slice(0, 10);

/** The Calendar tab: every week has the same entries, more of them with "All" than with "Following". */
export const calendarArea: Area = (options, { watched }) => ({
  answer({ route, params, send }) {
    if (route !== 'GET /api/v2/calendar') return false;
    if (options.emptyCalendar) return send(200, { events: [] });
    const start = params.get('start')!;
    const day = (count: number, ...items: object[]) => {
      const date = after(start, count);
      return {
        date,
        items: items.map((item) => ({
          air_date: date,
          local_air_date: date,
          badges: [],
          watched: false,
          ...item,
        })),
      };
    };
    const film = {
      content_id: 'm2',
      title: 'Second Title',
      type: 'movie',
      badges: ['digital'],
      watched: watched.has('m2'),
    };
    const episode = (n: number, more = {}) => ({
      content_id: `cal-e${n}`,
      series_id: 's1',
      title: 'A Show',
      type: 'episode',
      season_number: 1,
      episode_number: n,
      episode_title: `Episode ${n}`,
      air_at: `${after(start, 2)}T19:00:00Z`,
      ...more,
    });
    if (params.get('filter') !== 'everything') return send(200, { events: [day(1, film)] });
    return send(200, {
      events: [
        day(
          0,
          ...Array.from({ length: 14 }, (_, i) => ({
            content_id: `cal-m${i}`,
            title: `Release ${i}`,
            type: 'movie',
            badges: i % 2 ? ['physical'] : ['digital', 'physical'],
            watched: i === 1,
          })),
        ),
        day(1, film, { ...film, content_id: 'cal-watched', watched: true }),
        day(2, episode(1, { badges: ['series_premiere'] }), episode(2)),
        day(4, { ...film, content_id: 'cal-friday' }),
        day(5, { ...film, content_id: 'cal-saturday' }),
        day(
          6,
          {
            content_id: 'cal-s2',
            series_id: 's1',
            title: 'A Show',
            type: 'season_premiere',
            season_number: 2,
            badges: ['season_premiere'],
          },
          episode(9, { badges: ['finale'] }),
        ),
      ],
    });
  },
});
