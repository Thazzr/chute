// What the pause view tells of an episode and of a film, that an episode's waits for its series, and
// what is left when a part is missing or cannot be read. When else it comes, and that nothing in it
// overlaps, is in e2e/flows/player.pause.spec.ts.
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import { Session } from '../../api/session';
import type { ItemDetail } from '../../features/detail/info';
import { useProfileSettings } from '../../features/settings/profileSettings';
import { account, BASE_URL } from '../../test/apiFixtures';
import { itemDetail, rollup, serveDetail } from '../../test/detailFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { useEpisodeNaming } from '../../ui/media';
import { PauseView } from './PauseView';
import { usePauseView } from './usePauseView';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const actor = (name: string, order = 0) => ({ name, character: `Role of ${name}`, order });
const TWELVE = Array.from({ length: 12 }, (_, order) => actor(`Extra ${order + 1}`, order));

const SERIES = itemDetail({
  content_id: 's1',
  type: 'series',
  title: 'A Show',
  logo_url: '/img/show.png',
  overview: 'What the show is about.',
  cast: [actor('Sam')],
});
const EPISODE = itemDetail({
  content_id: 'e1',
  type: 'episode',
  title: 'Pilot',
  season_number: 1,
  episode_number: 2,
  runtime: 45,
  air_date: '2026-01-01',
  logo_url: '/img/episode.png',
  overview: 'What happens in the episode.',
  cast: [actor('Ann')],
  user_data: rollup(),
});
const FILM = itemDetail({
  logo_url: '/img/film.png',
  genres: ['Drama', 'Crime'],
  crew: [
    { name: 'Wes', job: 'Writer' },
    { name: 'Dana', job: 'Director' },
  ],
  cast: [actor('Ben')],
});

/** The player's part: `title` is paused at its first picture, and nothing is in the view's way. */
function Paused({ title, lastNumber }: { title: ItemDetail; lastNumber: number | undefined }) {
  const { values, known } = useProfileSettings();
  const episode = title.type === 'episode';
  const { shown, detail, series } = usePauseView({
    contentId: title.content_id,
    seriesId: episode ? 's1' : undefined,
    framed: known,
    paused: true,
    free: true,
    seeking: false,
  });
  return (
    <PauseView
      visible={shown}
      pill={false}
      detail={detail}
      series={series}
      title={episode ? 'A Show' : title.title}
      duration={0}
      settings={values}
      nameEpisode={useEpisodeNaming()}
      lastNumber={lastNumber}
    />
  );
}

/** What the server has other than the episode, the series and the settings' defaults above. */
interface Case {
  title?: ItemDetail;
  own?: Partial<ItemDetail> | 'gone';
  series?: Partial<ItemDetail> | 'gone';
  settings?: Record<string, unknown>;
  /** Of a file that holds several episodes; the player knows it from the season's list. */
  lastNumber?: number;
  /** The series' answer waits for this. */
  held?: Promise<void>;
}

async function pause({ title = EPISODE, own = {}, series = {}, settings, lastNumber, held }: Case) {
  const { items } = serveDetail(server, {
    item: (id) => {
      const [base, change] = id === 's1' ? [SERIES, series] : [title, own];
      return change === 'gone' ? change : { ...base, ...change };
    },
    settings: { values: settings },
  });
  // It gives no answer itself: the read then goes on to the one above.
  if (held) server.use(http.get(`${BASE_URL}/api/v2/catalog/items/s1`, () => held));
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const { queryClient } = renderWithSilo(<Paused title={title} lastNumber={lastNumber} />, {
    session,
    cardPrefs: false,
  });
  await waitFor(() => {
    expect(items).toContain(title.content_id);
    expect(queryClient.isFetching()).toBe(held ? 1 : 0);
  });
  return screen.getByTestId('player-pause');
}

/** All the view tells, from its top: the art by its address, the cast's list by its label. */
const told = (view: HTMLElement) =>
  [...view.querySelectorAll('img, h2, p, ul')].map(
    (el) => el.getAttribute('src') ?? el.getAttribute('aria-label') ?? el.textContent,
  );

const ART = `${BASE_URL}/img/show.png`;
const NAME = 'S1:E2 · Pilot';
const FACTS = '45m · Jan 1, 2026';
const ANN = ['Cast', 'Ann', 'Role of Ann'];
const SAM = ['Cast', 'Sam', 'Role of Sam'];
const hide = { 'catalog.hide_unwatched_episode_overviews': true };

it.each<[string, Case, string[]]>([
  [
    'an episode under the art of its series',
    {},
    [ART, NAME, FACTS, 'What happens in the episode.', ...ANN],
  ],
  [
    'the range of a file that holds several episodes',
    { lastNumber: 3 },
    [ART, 'S1:E2–E3 · Pilot', FACTS, 'What happens in the episode.', ...ANN],
  ],
  [
    'the date once when it names the episode',
    { own: { episode_labels: 'air_date' } },
    [ART, 'Jan 1, 2026 · Pilot', '45m', 'What happens in the episode.', ...ANN],
  ],
  [
    "the series' name, description and cast where there is nothing else",
    { own: { overview: undefined, cast: [] }, series: { logo_url: undefined } },
    ['A Show', NAME, FACTS, 'What the show is about.', ...SAM],
  ],
  [
    'the name without title art, and nothing that spoils an unwatched episode',
    { settings: { 'ui.title_art': false, ...hide } },
    ['A Show', NAME, FACTS, 'What the show is about.', ...ANN],
  ],
  [
    'the description of a watched episode, and nine people at most',
    { own: { user_data: rollup({ played: true }), cast: TWELVE }, settings: hide },
    [
      ...[ART, NAME, FACTS, 'What happens in the episode.', 'Cast'],
      ...TWELVE.slice(0, 9).flatMap(({ name, character }) => [name, character]),
    ],
  ],
  [
    'no empty line for a description, facts and a cast that are missing',
    {
      own: { overview: undefined, runtime: undefined, air_date: undefined, cast: [] },
      series: { overview: undefined, cast: [] },
    },
    [ART, NAME],
  ],
  [
    'an episode without its series when that cannot be read',
    { own: { overview: undefined, cast: [] }, series: 'gone' },
    ['A Show', NAME, FACTS],
  ],
  ['nothing, and does not come, when the title cannot be read', { own: 'gone' }, []],
  [
    'a film, whose description spoils nothing',
    { title: FILM, settings: hide },
    [
      `${BASE_URL}/img/film.png`,
      '2019 · PG-13 · 1h 32m · Drama, Crime · Directed by Dana',
      'A short synopsis.',
      ...['Cast', 'Ben', 'Role of Ben'],
    ],
  ],
])('tells %s', async (_, what, lines) => {
  const view = await pause(what);
  expect(told(view)).toEqual(lines);
  expect(view).toHaveAttribute('data-visible', String(lines.length > 0));
});

it('shows nothing of an episode before its series has answered, and then all of it at once', async () => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  const view = await pause({ own: { overview: undefined, cast: [] }, held });
  expect(view).toHaveAttribute('data-visible', 'false');
  release();
  await waitFor(() => expect(view).toHaveAttribute('data-visible', 'true'));
  expect(told(view)).toEqual([ART, NAME, FACTS, 'What the show is about.', ...SAM]);
});

it('tells the name when the art does not load', async () => {
  const view = await pause({});
  fireEvent.error(screen.getByRole('img', { name: 'A Show', hidden: true }));
  expect(told(view).slice(0, 2)).toEqual(['A Show', NAME]);
});
