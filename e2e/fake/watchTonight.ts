import type { Area } from './area.ts';

export interface WatchTonightOptions {
  /** The server has no suggestion at all, or (an older one) no such endpoint. */
  watchTonight?: 'empty' | 'missing';
}

const PAGE_SIZE = 2;

const movie = {
  type: 'movie',
  watch_tonight_source: 'recommendation',
  status: 'matched',
  backdrop_url: '/img/bd-bright.svg',
  runtime: 100,
  content_rating: 'FSK 12',
  genres: ['Drama', 'Krimi', 'Thriller', 'Action'],
  overview:
    'A long evening in a quiet town, a patrol car with two tired officers and one call that does not end where the radio said it would. '.repeat(
      6,
    ),
  cast: ['Ann Actor', 'Bo Actor', 'Cy Actor', 'Di Actor'].map((name) => ({ name })),
};

const CARDS = {
  discover: [
    { ...movie, content_id: 'm2', title: 'Second Title', year: 2021 },
    {
      ...movie,
      content_id: 'm3',
      backdrop_url: '/img/bd-card.svg',
      title: 'A Title That Takes Two Lines On Every Screen',
      year: 2020,
    },
    { ...movie, content_id: 'f3', title: 'Saga Three', year: 2023 },
  ],
  continue: [
    {
      ...movie,
      content_id: 'e11',
      type: 'episode',
      watch_tonight_source: 'continue_watching',
      title: 'Pilot',
      series_id: 's1',
      series_title: 'A Show',
      season_number: 1,
      episode_number: 1,
      logo_url: '/img/logo.png',
      position_seconds: 600,
      duration_seconds: 6000,
    },
  ],
};

/** Watch Tonight: each page holds the first cards that the request does not name as shown. */
export const watchTonightArea: Area = ({ watchTonight }) => ({
  answer({ route, params, send }) {
    if (route !== 'GET /api/v2/recommendations/watch-tonight/cards') return false;
    if (watchTonight === 'missing') return send(404, { title: 'not found', status: 404 });
    const genres = params.getAll('genres');
    const shown = params.getAll('exclude_ids');
    const left = CARDS[params.get('mode') as keyof typeof CARDS].filter(
      (card) =>
        watchTonight !== 'empty' &&
        !shown.includes(card.content_id) &&
        (genres.length === 0 || genres.some((genre) => card.genres.includes(genre))),
    );
    return send(200, {
      items: left.slice(0, PAGE_SIZE),
      has_more: left.length > PAGE_SIZE,
      is_cold: false,
      paging_limited: false,
    });
  },
});
