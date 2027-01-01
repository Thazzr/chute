import type { components } from '../../src/api/generated/schema';
import type { FakeRequest } from './area.ts';

type S = components['schemas'];

/** The owner's rows of Home in their order. Those that Home's own answer does not hold are empty there. */
const OWNERS_ROWS: readonly [id: string, title: string, titleKey?: string][] = [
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

/** A row the profile built itself, before it arranges anything. */
export const OWN_ROW = override({
  id: 'c6b0f2a8-1a3e-4d55-9a6f-0b7e6c1d2f30',
  position: 4,
  user_section_type: 'hidden_gems',
  user_title: 'Hidden gems',
  user_config: { min_rating: 7 },
});

/** A profile's rows of Home: what it saved over the owner's, and the page that results. */
export function homeRows() {
  let saved = [OWN_ROW];

  const row = (
    id: string,
    title: string,
    index: number,
    titleKey?: string,
  ): S['ProfileSectionSetting'] => {
    const change = saved.find((entry) => (entry.section_id || entry.id) === id);
    return {
      id,
      section_type: id,
      title,
      default_title: change?.is_user_added ? '' : title,
      ...(titleKey ? { title_key: titleKey } : {}),
      featured: id === 'trending',
      item_limit: 20,
      hidden: change?.hidden ?? false,
      is_custom: change?.is_user_added ?? false,
      customized: change !== undefined && !change.is_user_added,
      position: change?.position ?? index,
    };
  };
  const page = () =>
    [
      ...OWNERS_ROWS.map(([id, title, key], index) => row(id, title, index, key)),
      ...saved
        .filter((entry) => entry.is_user_added)
        .map((entry) => row(entry.id, entry.user_title, OWNERS_ROWS.length)),
    ].sort((a, b) => a.position - b.position);

  return {
    /** The sections of Home as the profile has arranged them, without the hidden ones. */
    shown<Section extends { id: string }>(sections: Section[]): Section[] {
      return page().flatMap(({ id, hidden }) =>
        hidden ? [] : sections.filter((section) => section.id === id),
      );
    },
    answer({ route, body, send, sendNothing }: FakeRequest): boolean {
      switch (route) {
        case 'GET /api/v2/profile/sections/flags':
          return send(200, {
            allow_profile_custom_sections: true,
            home_layout_baseline: true,
            scoped_override_replace: true,
          } satisfies S['ProfileSectionFlags']);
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
