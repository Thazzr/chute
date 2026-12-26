import type { Area } from './area.ts';

/** The For You tab: its rows, a row's full list and the taste profile. */
export const recommendationsArea: Area = () => ({
  answer({ route, send }) {
    switch (route) {
      case 'GET /api/v2/recommendations/discover': {
        const titles = [
          { content_id: 'm1', title: 'First Title', type: 'movie', year: 2019 },
          { content_id: 'm2', title: 'Second Title', type: 'movie', year: 2018 },
          { content_id: 'm3', title: 'Third Title', type: 'movie', year: 2020 },
        ];
        const rows = [
          {
            type: 'cluster',
            kind: 'cluster',
            key: '0',
            title: 'Because you enjoy Crime',
            title_key: 'home.section.becauseYouEnjoy',
            title_args: { genres: 'Krimi' },
            items: titles,
          },
          {
            type: 'popular',
            kind: 'popular',
            title: 'Popular on This Server',
            title_key: 'home.section.popularOnServer',
            items: titles.slice(1),
          },
          { type: 'editorial', title: 'Picked by hand', items: titles.slice(0, 2) },
        ];
        return send(200, { items: rows });
      }
      case 'GET /api/v2/recommendations/section/cluster':
      case 'GET /api/v2/recommendations/section/popular':
        return send(200, {
          type: 'popular',
          title: 'Popular on This Server',
          items: Array.from({ length: 14 }, (_, i) => ({
            content_id: `rec${i + 1}`,
            title: `Pick ${i + 1}`,
            type: 'movie',
            year: 2020,
          })),
        });
      case 'GET /api/v2/recommendations/taste-profile':
        return send(200, {
          top_genres: [
            'Krimi',
            'Drama',
            'Science-Fiction',
            'Dokumentation',
            'Abenteuer',
            'Liebesfilm',
            'Familie',
            'Historie',
            'Western',
          ],
          favorite_directors: ['Ann Example', 'Bo Sample', 'Cleo Specimen'],
          signal_counts: { watched: 12 },
        });
      default:
        return false;
    }
  },
});
