import type { components } from '../../src/api/generated/schema';
import type { FakeRequest } from './area.ts';

type S = components['schemas'];

type OwnersRows = readonly [id: string, title: string, titleKey?: string][];

/** The owner's rows of Home in their order. Those that Home's own answer does not hold are empty there. */
const HOME_ROWS: OwnersRows = [
  ['trending', 'Trending'],
  ['continue_watching', 'Continue Watching', 'home.section.continueWatching'],
  ['recently_added', 'Recently Added', 'home.section.recentlyAdded'],
  ['shelf', 'Shelf'],
  ['next_up', 'Next Up', 'home.section.nextUp'],
  ['top_rated', 'Top Rated', 'home.section.topRated'],
  ['returning', 'Returning Series', 'home.section.returningShows'],
  // Longer than any row is wide.
  [
    'documentaries',
    'Documentaries of the National Archive, restored for this library, with the commentary of everyone who made them',
  ],
  ['classics', 'Classics'],
  ['short', 'Under 90 Minutes'],
  ['family', 'Family Night'],
];

const override = (given: S['SectionOverrideWrite']): S['SectionOverride'] => ({
  id: '',
  section_id: '',
  position: null,
  hidden: false,
  removed: false,
  section_type: '',
  title: '',
  featured: null,
  item_limit: null,
  is_user_added: !given.section_id,
  user_section_type: '',
  user_title: '',
  created_at: '2026-01-02T03:04:05.000Z',
  updated_at: '2026-01-02T03:04:05.000Z',
  ...given,
});

/** The owner's rows of every library. */
const LIBRARY_ROWS: OwnersRows = [
  ['lib-trending', 'Trending'],
  ['rec', 'Recommended for You', 'home.section.recommendedForYou'],
  ['lib-shelf', 'Shelf'],
  ['rec2', 'More 2'],
  ['rec3', 'More 3'],
];

/** The rows the owner made the banner of their page. */
const BANNERS = ['trending', 'lib-trending'];
/** The rows of collections, which cannot be one. */
const COLLECTIONS = ['shelf', 'lib-shelf'];

/** A row the profile built itself, before it arranges anything. */
export const OWN_ROW = override({
  id: 'c6b0f2a8-1a3e-4d55-9a6f-0b7e6c1d2f30',
  position: 4,
  user_section_type: 'hidden_gems',
  user_title: 'Hidden gems',
  user_config: { min_rating: 7 },
});

/** A profile's rows of one page: what it saved over the owner's, and the page that results. */
function pageRows(owners: OwnersRows, saved: S['SectionOverride'][]) {
  const row = (
    id: string,
    title: string,
    index: number,
    titleKey?: string,
  ): S['ProfileSectionSetting'] => {
    const change = saved.find((entry) => (entry.section_id || entry.id) === id);
    return {
      id,
      section_type: COLLECTIONS.includes(id) ? 'collection_posters' : id,
      title,
      default_title: change?.is_user_added ? '' : title,
      ...(titleKey ? { title_key: titleKey } : {}),
      featured: !change?.hidden && (change?.featured ?? BANNERS.includes(id)),
      item_limit: 20,
      hidden: change?.hidden ?? false,
      is_custom: change?.is_user_added ?? false,
      customized: change !== undefined && !change.is_user_added,
      position: change?.position ?? index,
    };
  };
  const page = () =>
    [
      ...owners.map(([id, title, key], index) => row(id, title, index, key)),
      ...saved
        .filter((entry) => entry.is_user_added)
        .map((entry) => row(entry.id, entry.user_title, owners.length)),
    ].sort((a, b) => a.position - b.position);

  return {
    /** The sections of the page as the profile has arranged them, without the hidden ones. */
    shown<Section extends { id: string }>(sections: Section[]) {
      return page().flatMap(({ id, hidden, featured }) =>
        hidden
          ? []
          : sections
              .filter((section) => section.id === id)
              .map((section) => ({ ...section, featured })),
      );
    },
    answer({ route, body, send, sendNothing }: FakeRequest): boolean {
      switch (route) {
        case 'GET /api/v2/profile/sections/settings':
          return send(200, { items: page() });
        case 'GET /api/v2/profile/sections':
          return send(200, { items: saved });
        case 'PUT /api/v2/profile/sections': {
          const { listed_ids = [], overrides } = JSON.parse(body) as S['SectionOverrideSet'];
          saved = [
            ...saved.filter((entry) => !listed_ids.includes(entry.section_id || entry.id)),
            ...overrides.map(override),
          ];
          return sendNothing();
        }
        case 'DELETE /api/v2/profile/sections':
          saved = [];
          return sendNothing();
        default:
          return false;
      }
    },
  };
}

/** What a profile has arranged, page by page: Home under `home`, a library under its id. */
export function arrangedRows() {
  const pages = new Map([['home', pageRows(HOME_ROWS, [OWN_ROW])]]);
  const of = (page: string) => {
    if (!pages.has(page)) pages.set(page, pageRows(LIBRARY_ROWS, []));
    return pages.get(page)!;
  };
  return {
    shown: <Section extends { id: string }>(page: string, sections: Section[]) =>
      of(page).shown(sections),
    answer(request: FakeRequest): boolean {
      const { route, path, params, send } = request;
      if (route === 'GET /api/v2/profile/sections/flags') {
        return send(200, {
          allow_profile_custom_sections: true,
          home_layout_baseline: true,
          scoped_override_replace: true,
        } satisfies S['ProfileSectionFlags']);
      }
      if (!path.startsWith('/api/v2/profile/sections')) return false;
      const library = params.get('library_id');
      // The server wants a library's id for its page, and refuses one for Home.
      if ((params.get('scope') === 'library') !== (library !== null)) {
        return send(400, { title: 'bad request', status: 400 });
      }
      return of(library ?? 'home').answer(request);
    },
  };
}
