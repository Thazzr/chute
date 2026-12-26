import type { Area } from './area.ts';

/** The person pages, and the search for people. */
export interface PeopleOptions {
  /** A biography of about 4,000 characters on the person pages (the last line says THE END). */
  longBio?: boolean;
}

const LONG_BIO =
  Array.from({ length: 80 }, (_, i) => `Sentence ${i + 1} of the long biography.`).join(' ') +
  ' THE END';

export const peopleArea: Area = (options) => ({
  answer({ method, path, route, params, send }) {
    if (options.boxSet && route === 'GET /api/v2/catalog/people') {
      const text = (params.get('q') ?? '').toLowerCase();
      return send(200, {
        items: 'sage actor'.includes(text) ? [{ id: 'p9', name: 'Sage Actor' }] : [],
      });
    }
    // The person page of a cast member (the tall movie's cast has the ids p0 to p3) or of a
    // crew member (c1 to c6).
    const person = /^\/api\/v2\/catalog\/people\/([pc])(\d)$/.exec(path);
    if (method === 'GET' && person) {
      const names: Record<string, string[]> = {
        p: ['Ann Actor', 'Bo Actor', 'Cy Actor', 'Di Actor'],
        c: [
          '',
          'Dana Director',
          'Wen Writer',
          'Vince Creator',
          'Pia Producer',
          'Sam Screen',
          'Pat Producer',
        ],
      };
      return send(200, {
        id: `${person[1]}${person[2]}`,
        name: names[person[1]!]![Number(person[2])],
        birth_date: '1940-04-25',
        birthplace: 'Springfield, USA',
        bio: options.longBio ? LONG_BIO : 'An actor from the fake server.',
      });
    }
    return false;
  },
});
