// The menu and the play disc of the detail page's own cards: the episodes of a season, the episodes
// beside the one on screen ("More Episodes") and the seasons of a series.
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { getCurrentFocusKey, HOLD_OK_MS, setFocus } from '../../app/nav';
import {
  episodeOf,
  itemDetail,
  rollup,
  seasonOf,
  serveDetail,
  serveUserActions,
} from '../../test/detailFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { holdOk, pressYellowKey } from '../../test/hold';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { signedInSession } from '../../test/spoilerFixtures';
import { DetailMemory } from '../detail/detailMemory';
import { DetailScreen } from '../detail/DetailScreen';
import type { Episode, ItemDetail, Season } from '../detail/info';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type WatchState = Episode['user_data'];

/** The show as the server has it: a write changes it, and the next read shows that. */
interface Show {
  episodes: Episode[];
  seasons: Season[];
  /** The watch state of the item whose page it is. */
  page: WatchState;
}

const PAGES = {
  ser: { type: 'series', title: 'A Show' },
  'season-1': { type: 'season', title: 'Season 1' },
  e11: { type: 'episode', title: 'Episode 1.1', episode_number: 1 },
} satisfies Record<string, Partial<ItemDetail>>;
type PageId = keyof typeof PAGES;

/** One of the page's cards, by what a test needs of it. */
interface Card {
  page: PageId;
  key: string;
  /** What the card calls itself, and what the menu is called. */
  title: string;
  id: string;
  plays: string;
}
const EPISODE: Card = {
  page: 'season-1',
  key: 'gcard:episodes:season-1:e12',
  title: 'S01E02 · Episode 1.2',
  id: 'e12',
  plays: 'e12',
};
const SIBLING: Card = { ...EPISODE, page: 'e11', key: 'card:more-episodes:e12' };
const SEASON: Card = {
  page: 'ser',
  key: 'card:seasons:2',
  title: 'Season 2',
  id: 'season-2',
  plays: 'e21',
};
const CARDS: [string, Card][] = [
  ['an episode of a season', EPISODE],
  ['an episode of "More Episodes"', SIBLING],
  ['a season', SEASON],
];

/** The page of a card with the focus on that card. */
async function open(card: Card, first: Partial<Show> = {}, fails = false) {
  const show: Show = {
    episodes: [episodeOf(1, 1), episodeOf(1, 2), episodeOf(1, 3)],
    seasons: [1, 2].map((n) => seasonOf(n, { play_content_id: `e${n}1` })),
    page: undefined,
    ...first,
  };
  serveDetail(server, {
    item: () =>
      itemDetail({
        content_id: card.page,
        ...(card.page === 'ser'
          ? { play_content_id: 'e11', play_season_number: 1 }
          : { series_id: 'ser', series_title: 'A Show', season_number: 1 }),
        user_data: show.page,
        ...PAGES[card.page],
      }),
    seasons: show.seasons,
    episodes: () => show.episodes,
  });
  const writes = serveUserActions(server, {
    // Called once the write is recorded: from here on the server knows the new state.
    fail: ({ method, id }) => {
      if (fails) return true;
      const played = method === 'POST';
      const mark = <Row extends Episode | Season>(row: Row): Row =>
        row.content_id !== id
          ? row
          : { ...row, user_data: rollup({ played, watched_count: played ? 3 : 0 }) };
      show.episodes = show.episodes.map(mark);
      // In place: the season list is handed out as it is.
      show.seasons.splice(0, show.seasons.length, ...show.seasons.map(mark));
      if (id === card.page || show.episodes.every((row) => row.user_data?.played)) {
        show.page = rollup({ played });
      }
      return false;
    },
  });
  const onPlay = vi.fn();
  const onOpenDetail = vi.fn();
  const view = renderWithSilo(
    <DetailScreen
      target={{ itemId: card.page }}
      memory={new DetailMemory().of({})}
      onPlay={onPlay}
      onOpenDetail={onOpenDetail}
      onOpenPerson={vi.fn()}
      onOpenBoxSet={vi.fn()}
      onOpenCollection={vi.fn()}
      onBack={vi.fn()}
    />,
    { session: signedInSession() },
  );
  await waitFor(() => expect(cardEl(card)).not.toBeNull());
  await focusCard(card);
  return { ...view, onPlay, onOpenDetail, writes };
}

const cardEl = ({ key }: Card) => document.querySelector<HTMLElement>(`[data-focus-key="${key}"]`)!;
async function focusCard(card: Card) {
  await act(async () => void (await setFocus(card.key)));
  await waitFor(() => expect(getCurrentFocusKey()).toBe(card.key));
}
/** The focus is on the card, on a live element, and still is once a late restore has run. */
async function focusStays(card: Card) {
  expect(getCurrentFocusKey()).toBe(card.key);
  expect(cardEl(card)).toHaveFocus();
  await restoreDelayPassed();
  expect(getCurrentFocusKey()).toBe(card.key);
  expect(cardEl(card)).toHaveFocus();
}
const entries = (menu: HTMLElement) =>
  within(menu)
    .getAllByRole('button')
    .map((button) => button.textContent);
async function openMenu() {
  await pressYellowKey();
  return screen.findByTestId('card-menu');
}
/** Goes down to the entry with the remote and presses OK. */
async function pick(label: string) {
  const menu = await openMenu();
  const index = entries(menu).indexOf(label);
  expect(index).toBeGreaterThanOrEqual(0);
  for (let i = 0; i < index; i += 1) await pressKey(KEY.down);
  expect(within(menu).getByRole('button', { name: label })).toHaveFocus();
  await pressKey(KEY.enter);
  expect(screen.queryByTestId('card-menu')).toBeNull();
}
async function holdPointer(card: Card) {
  fireEvent.mouseMove(cardEl(card));
  fireEvent.mouseDown(cardEl(card));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve, HOLD_OK_MS + 50)));
  fireEvent.mouseUp(cardEl(card));
  fireEvent.click(cardEl(card));
}

describe.each(CARDS)('%s', (_name, card) => {
  it.each<[string, (on: Card) => Promise<void>]>([
    ['a held OK', () => holdOk()],
    ['the yellow key', () => pressYellowKey()],
    ["the pointer's held button", holdPointer],
  ])('%s opens the menu under the title of the card, and nothing else', async (_how, hold) => {
    const { onPlay, onOpenDetail } = await open(card);
    await hold(card);
    const menu = screen.getByRole('dialog', { name: card.title });
    expect(menu).toHaveAttribute('data-testid', 'card-menu');
    expect(within(menu).getByRole('button', { name: 'Play' })).toHaveFocus();
    expect(onPlay).not.toHaveBeenCalled();
    expect(onOpenDetail).not.toHaveBeenCalled();
  });

  it('a tapped OK still opens its page, and a click does, too', async () => {
    const { onPlay, onOpenDetail } = await open(card);
    await pressKey(KEY.enter);
    fireEvent.click(cardEl(card));
    expect(onOpenDetail.mock.calls.map(([target]) => target.itemId)).toEqual([card.id, card.id]);
    expect(onPlay).not.toHaveBeenCalled();
    expect(screen.queryByTestId('card-menu')).toBeNull();
  });

  it('Back closes the menu onto the card', async () => {
    await open(card);
    await openMenu();
    await pressKey(KEY.back);
    expect(screen.queryByTestId('card-menu')).toBeNull();
    await focusStays(card);
  });

  it('Play does what the Play key does, with the focus on the card again', async () => {
    const { onPlay, onOpenDetail } = await open(card);
    // The player covers the screen at this moment, and Back returns to what had the focus.
    const left: string[] = [];
    onPlay.mockImplementation(() => left.push(getCurrentFocusKey()));
    fireEvent.keyDown(cardEl(card), { keyCode: 415 });
    await pick('Play');
    await waitFor(() => expect(onPlay).toHaveBeenCalledTimes(2));
    const request = { contentId: card.plays, title: 'A Show', intent: { kind: 'resume' } };
    expect(onPlay.mock.calls).toEqual([[request], [request]]);
    expect(left).toEqual([card.key, card.key]);
    expect(onOpenDetail).not.toHaveBeenCalled();
    await focusStays(card);
  });

  it('shows the play disc under the pointer: a click on it plays, one beside it does not', async () => {
    const { onPlay, onOpenDetail } = await open(card);
    expect(screen.queryByTestId('card-play')).toBeNull();
    fireEvent.mouseMove(cardEl(card));
    fireEvent.click(within(cardEl(card)).getByTestId('card-play'));
    expect(onPlay).toHaveBeenCalledExactlyOnceWith({
      contentId: card.plays,
      title: 'A Show',
      intent: { kind: 'resume' },
    });
    expect(onOpenDetail).not.toHaveBeenCalled();
    fireEvent.click(within(cardEl(card)).getByTestId('art-tile'));
    expect(onOpenDetail).toHaveBeenCalledTimes(1);
    expect(onPlay).toHaveBeenCalledTimes(1);
  });

  it('a change the server refuses says so and leaves the card as it was', async () => {
    const { queryClient, writes } = await open(card, {}, true);
    await pick(card === SEASON ? 'Mark Season Watched' : 'Mark Watched');
    expect(await screen.findByTestId('notice')).toHaveTextContent('Failed to update watched state');
    await waitFor(() => expect(queryClient.isMutating()).toBe(0));
    expect(writes).toHaveLength(1);
    expect(tick(card)).toBeNull();
    await focusStays(card);
  });
});

/** The mark of a watched card: a check beside an episode's title, a tick on a season's poster. */
const tick = (card: Card) =>
  within(cardEl(card)).queryByTestId(card === SEASON ? 'watch-status-done' : 'episode-watched');
const sent = (writes: { method: string; group: string; id: string }[]) =>
  writes.map(({ method, group, id }) => `${method} ${group} ${id}`);
const inProgress = rollup({ position_seconds: 900, duration_seconds: 2700, in_progress_count: 1 });
/** The three episodes, the second one in this state. */
const second = (user_data: WatchState) => [
  episodeOf(1, 1),
  episodeOf(1, 2, { user_data }),
  episodeOf(1, 3),
];

describe('the entries of an episode', () => {
  it('Mark Watched shows the check on the card', async () => {
    const { writes } = await open(EPISODE);
    await pick('Mark Watched');
    await waitFor(() => expect(tick(EPISODE)).not.toBeNull());
    expect(sent(writes)).toEqual(['POST watched e12']);
    expect(screen.getByTestId('notice')).toHaveTextContent('Marked as watched');
    await focusStays(EPISODE);
    expect(entries(await openMenu())).toEqual(['Play', 'Play from Beginning', 'Mark Unwatched']);
  });

  it('Mark Unwatched takes the check away', async () => {
    const { writes } = await open(EPISODE, { episodes: second(rollup({ played: true })) });
    expect(tick(EPISODE)).not.toBeNull();
    await pick('Mark Unwatched');
    await waitFor(() => expect(tick(EPISODE)).toBeNull());
    expect(sent(writes)).toEqual(['DELETE watched e12']);
    expect(screen.getByTestId('notice')).toHaveTextContent('Marked as unwatched');
    await focusStays(EPISODE);
  });

  it.each([
    ['Mark Watched', 'POST', true],
    ['Mark Unwatched', 'DELETE', false],
  ])('in progress, %s takes the bar away', async (label, method, played) => {
    const { writes } = await open(EPISODE, { episodes: second(inProgress) });
    expect(within(cardEl(EPISODE)).getByTestId('card-progress')).toBeInTheDocument();
    await pick(label);
    await waitFor(() => expect(within(cardEl(EPISODE)).queryByTestId('card-progress')).toBeNull());
    expect(tick(EPISODE) !== null).toBe(played);
    expect(sent(writes)).toEqual([`${method} watched e12`]);
    await focusStays(EPISODE);
  });

  it('in progress, it resumes and plays from the beginning, neither with a question', async () => {
    const { onPlay } = await open(EPISODE, { episodes: second(inProgress) });
    await pick('Resume');
    await waitFor(() => expect(onPlay).toHaveBeenCalledTimes(1));
    await pick('Play from Beginning');
    await waitFor(() => expect(onPlay).toHaveBeenCalledTimes(2));
    expect(onPlay.mock.calls.map(([request]) => request)).toEqual([
      { contentId: 'e12', title: 'A Show', intent: { kind: 'resume' } },
      { contentId: 'e12', title: 'A Show', intent: { kind: 'beginning' } },
    ]);
    await focusStays(EPISODE);
  });

  it("the last one marked watched changes the season page's own button", async () => {
    const played = { user_data: rollup({ played: true }) };
    await open(EPISODE, {
      episodes: [episodeOf(1, 1, played), episodeOf(1, 2), episodeOf(1, 3, played)],
    });
    expect(screen.getByRole('button', { name: 'Mark Season Watched' })).toBeInTheDocument();
    await pick('Mark Watched');
    expect(
      await screen.findByRole('button', { name: 'Mark Season Unwatched' }),
    ).toBeInTheDocument();
    await focusStays(EPISODE);
  });

  it("the one whose page it is changes the page's own button, though OK on it does nothing", async () => {
    const current: Card = { ...SIBLING, key: 'card:more-episodes:e11', id: 'e11', plays: 'e11' };
    const { onOpenDetail } = await open(current);
    await pressKey(KEY.enter);
    expect(onOpenDetail).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Mark Watched' })).toBeInTheDocument();
    await pick('Mark Watched');
    expect(await screen.findByRole('button', { name: 'Mark Unwatched' })).toBeInTheDocument();
    expect(tick(current)).not.toBeNull();
    await focusStays(current);
  });

  it('whose files cannot be read has no play entry and no disc, and the Play key does nothing', async () => {
    const files = [{ file_id: 'f', file_size: 1, hdr: false, unreadable: true }];
    const { onPlay } = await open(EPISODE, {
      episodes: [episodeOf(1, 1), episodeOf(1, 2, { files })],
    });
    fireEvent.keyDown(cardEl(EPISODE), { keyCode: 415 });
    expect(onPlay).not.toHaveBeenCalled();
    fireEvent.mouseMove(cardEl(EPISODE));
    expect(screen.queryByTestId('card-play')).toBeNull();
    expect(entries(await openMenu())).toEqual(['Mark Watched']);
  });
});

describe('the entries of a season', () => {
  const partly = rollup({ watched_count: 1, unplayed_count: 2 });
  const withSecond = (over: Partial<Season>) => [
    seasonOf(1, { play_content_id: 'e11' }),
    seasonOf(2, { play_content_id: 'e21', ...over }),
  ];
  const count = () => within(cardEl(SEASON)).getByTestId('season-count').textContent;

  it('Mark Season Watched shows the tick and the full count', async () => {
    const { writes } = await open(SEASON, { seasons: withSecond({ user_data: partly }) });
    expect(count()).toBe('1 of 3 episodes');
    await pick('Mark Season Watched');
    await waitFor(() => expect(tick(SEASON)).not.toBeNull());
    expect(count()).toBe('3 episodes');
    expect(sent(writes)).toEqual(['POST watched season-2']);
    expect(screen.getByTestId('notice')).toHaveTextContent('Marked as watched');
    await focusStays(SEASON);
  });

  it('Mark Season Unwatched takes the tick away', async () => {
    const watched = { user_data: rollup({ played: true, watched_count: 3 }) };
    const { writes } = await open(SEASON, { seasons: withSecond(watched) });
    expect(tick(SEASON)).not.toBeNull();
    await pick('Mark Season Unwatched');
    await waitFor(() => expect(tick(SEASON)).toBeNull());
    expect(sent(writes)).toEqual(['DELETE watched season-2']);
    expect(screen.getByTestId('notice')).toHaveTextContent('Marked as unwatched');
    await focusStays(SEASON);
  });

  it('without anything to play it has no play entry and no disc', async () => {
    await open(SEASON, { seasons: withSecond({ play_content_id: undefined }) });
    fireEvent.mouseMove(cardEl(SEASON));
    expect(screen.queryByTestId('card-play')).toBeNull();
    expect(entries(await openMenu())).toEqual(['Mark Season Watched']);
  });
});
