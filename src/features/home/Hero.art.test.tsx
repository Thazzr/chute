import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { useEffect, useState } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { BASE_URL } from '../../test/apiFixtures';
import { itemDetail } from '../../test/detailFixtures';
import { catalogItem } from '../../test/flowFixtures';
import { renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession, spoilerValues } from '../../test/spoilerFixtures';
import type { components } from '../../api/generated/schema';
import type { CatalogItem } from '../../ui/media';
import { itemDetailKey } from '../detail/queries';
import { Hero, HERO_ART_IDLE_MS, HERO_ART_STALE_MS } from './Hero';
import { KEY } from '../../test/keys';

// The focused card's large picture: the item's detail read, over the small one of the row item.
// Real timers: the reads come through MSW and React Query.
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => {
  server.resetHandlers();
  vi.useRealTimers();
});
afterAll(() => server.close());

type Detail = components['schemas']['CatalogItemDetail'];

interface Read {
  id: string;
  query: URLSearchParams;
}

/** Answers the item reads; `answer` decides per id (a status number answers that error). */
function serveItems(answer: (id: string) => Detail | number) {
  const reads: Read[] = [];
  server.use(
    http.get(`${BASE_URL}/api/v2/catalog/items/:id`, ({ params, request }) => {
      const id = String(params.id);
      reads.push({ id, query: new URL(request.url).searchParams });
      const body = answer(id);
      return typeof body === 'number'
        ? new HttpResponse(null, { status: body })
        : HttpResponse.json(body);
    }),
  );
  return reads;
}

const heat = catalogItem({
  content_id: 'heat',
  title: 'Heat',
  backdrop_url: '/img/heat-small.webp',
});
const SMALL = `${BASE_URL}/img/heat-small.webp`;
const FULL = `${BASE_URL}/img/heat-full.webp`;
const heatDetail = () => itemDetail({ content_id: 'heat', backdrop_url: '/img/heat-full.webp' });

const card = (id: string) => catalogItem({ content_id: id, backdrop_url: `/img/${id}-s.webp` });

/** Moves the hero to a card (or to none) and, for a card, waits until its large layer is there. */
async function walkTo(id: string | null) {
  act(() => control.set(id === null ? null : card(id)));
  if (id === null) {
    await waitFor(() => expect(screen.queryByTestId('hero-card')).toBeNull());
    return;
  }
  await waitFor(() => expect(screen.getByTestId('hero')).toHaveAttribute('data-content-id', id));
  await screen.findByTestId('hero-backdrop-full');
}

const control: { set: (item: CatalogItem | null) => void } = { set: () => {} };
function Harness({ initial, restMs = 20 }: { initial: CatalogItem | null; restMs?: number }) {
  const [item, set] = useState<CatalogItem | null>(initial);
  useEffect(() => {
    control.set = set;
  }, [set]);
  return <Hero item={item} restMs={restMs} />;
}

/** The tests' default client forgets an entry at once; the hero's reuse needs it kept. */
const keepingClient = () => new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });

const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
/** Past the wait for the arrow keys, with the requests it starts given time to answer. */
const afterIdle = async () => {
  // Not inside act(): React holds back the state updates of an act scope until it ends.
  const end = Date.now() + HERO_ART_IDLE_MS + 300;
  await waitFor(() => expect(Date.now()).toBeGreaterThanOrEqual(end), {
    timeout: HERO_ART_IDLE_MS + 3000,
    interval: 50,
  });
};
const full = () => screen.queryByTestId('hero-backdrop-full');

/** Timers only, so the reads still come through the real event loop once the clock is let go. */
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));
/** Lets pending requests run their course while the clock stands still. */
const settle = () =>
  act(async () => {
    for (let i = 0; i < 50; i += 1) await new Promise((resolve) => setImmediate(resolve));
  });

describe('Hero: the large picture waits for the arrow keys to rest', () => {
  it('reads and shows nothing before HERO_ART_IDLE_MS, then both', async () => {
    expect(HERO_ART_IDLE_MS).toBe(600);
    const reads = serveItems(heatDetail);
    fakeClock();
    renderWithSilo(<Harness initial={heat} />);
    advance(HERO_ART_IDLE_MS - 1);
    await settle();
    expect(reads).toHaveLength(0);
    expect(full()).toBeNull();
    advance(1);
    vi.useRealTimers();
    await screen.findByTestId('hero-backdrop-full');
    expect(reads).toHaveLength(1);
  });

  it('starts the wait again on an arrow key', async () => {
    const reads = serveItems(heatDetail);
    fakeClock();
    renderWithSilo(<Harness initial={heat} />);
    advance(500);
    fireEvent.keyDown(window, { keyCode: KEY.right });
    advance(HERO_ART_IDLE_MS - 1);
    await settle();
    expect(reads).toHaveLength(0);
    expect(full()).toBeNull();
    advance(1);
    vi.useRealTimers();
    await screen.findByTestId('hero-backdrop-full');
    expect(reads).toHaveLength(1);
  });

  it('keeps a cached picture back until the wait is over, and then asks for nothing', async () => {
    const reads = serveItems(heatDetail);
    const queryClient = keepingClient();
    queryClient.setQueryData(itemDetailKey(BASE_URL, '', 'heat'), heatDetail());
    fakeClock();
    renderWithSilo(<Harness initial={heat} />, { queryClient });
    advance(HERO_ART_IDLE_MS - 1);
    expect(full()).toBeNull();
    advance(1);
    expect(full()).toHaveAttribute('src', FULL);
    expect(reads).toHaveLength(0);
  });

  it('drops the large layer of the previous card at once and waits again for the new one', async () => {
    const reads = serveItems((id) =>
      itemDetail({ content_id: id, backdrop_url: `/img/${id}.webp` }),
    );
    const card = (id: string) => catalogItem({ content_id: id, backdrop_url: `/img/${id}-s.webp` });
    fakeClock();
    renderWithSilo(<Harness initial={card('a')} />);
    advance(HERO_ART_IDLE_MS);
    vi.useRealTimers();
    await screen.findByTestId('hero-backdrop-full');
    fakeClock();
    act(() => control.set(card('b')));
    advance(20);
    expect(screen.getByTestId('hero')).toHaveAttribute('data-content-id', 'b');
    expect(full()).toBeNull();
    advance(HERO_ART_IDLE_MS - 1);
    await settle();
    expect(reads.map((r) => r.id)).toEqual(['a']);
    expect(full()).toBeNull();
    advance(1);
    vi.useRealTimers();
    await screen.findByTestId('hero-backdrop-full');
    expect(reads.map((r) => r.id)).toEqual(['a', 'b']);
  });
});

describe('Hero: the large picture of the focused card', () => {
  it('shows the small picture of the row item at once, before the read has answered', async () => {
    serveItems(heatDetail);
    renderWithSilo(<Harness initial={heat} />);
    expect(screen.getByTestId('hero-backdrop')).toHaveAttribute('src', SMALL);
    expect(full()).toBeNull();
    // The read is let finish, so it does not answer into the next test.
    await screen.findByTestId('hero-backdrop-full');
    expect(screen.getByTestId('hero-backdrop')).toHaveAttribute('src', SMALL);
  });

  it('reads the detail of the shown card once, asking for the 1920 backdrop', async () => {
    const reads = serveItems(heatDetail);
    renderWithSilo(<Harness initial={heat} />, { queryClient: keepingClient() });
    await screen.findByTestId('hero-backdrop-full');
    expect(reads).toHaveLength(1);
    expect(reads[0]!.id).toBe('heat');
    expect(reads[0]!.query.get('backdrop_width')).toBe('1920');
  });

  it('reads nothing for a card that is replaced before it has rested', async () => {
    const reads = serveItems((id) =>
      itemDetail({ content_id: id, backdrop_url: `/img/${id}.webp` }),
    );
    const other = (id: string) =>
      catalogItem({ content_id: id, backdrop_url: `/img/${id}-s.webp` });
    renderWithSilo(<Harness initial={other('a')} restMs={150} />);
    await pause(10);
    act(() => control.set(other('b')));
    await pause(30);
    act(() => control.set(other('c')));
    await waitFor(() => expect(screen.getByTestId('hero')).toHaveAttribute('data-content-id', 'c'));
    await screen.findByTestId('hero-backdrop-full');
    expect(reads.map((r) => r.id)).toEqual(['c']);
  });

  it('mounts the large layer unloaded and loads it on its load event; an error leaves it unloaded', async () => {
    serveItems(heatDetail);
    renderWithSilo(<Harness initial={heat} />);
    const layer = await screen.findByTestId('hero-backdrop-full');
    expect(layer).toHaveAttribute('src', FULL);
    expect(layer).toHaveAttribute('data-loaded', 'false');
    fireEvent.load(layer);
    expect(layer).toHaveAttribute('data-loaded', 'true');
  });

  it('keeps the large layer unloaded after an error and the small one in place', async () => {
    serveItems(heatDetail);
    renderWithSilo(<Harness initial={heat} />);
    const layer = await screen.findByTestId('hero-backdrop-full');
    fireEvent.error(layer);
    expect(layer).toHaveAttribute('data-loaded', 'false');
    expect(screen.getByTestId('hero-backdrop')).toHaveAttribute('src', SMALL);
  });

  describe('the field it comes from', () => {
    const episode = catalogItem({
      content_id: 'ep',
      type: 'episode',
      title: 'Pilot',
      series_title: 'Show',
      backdrop_url: '/img/ep-still.webp',
      series_backdrop_url: '/img/series-small.webp',
      position_seconds: 300,
    });

    it('takes the detail series backdrop when the small picture is the series one', async () => {
      serveItems(() =>
        itemDetail({
          content_id: 'ep',
          backdrop_url: '/img/ep-still-full.webp',
          series_backdrop_url: '/img/series-full.webp',
        }),
      );
      renderWithSilo(<Harness initial={episode} />);
      expect(screen.getByTestId('hero-backdrop')).toHaveAttribute(
        'src',
        `${BASE_URL}/img/series-small.webp`,
      );
      expect(await screen.findByTestId('hero-backdrop-full')).toHaveAttribute(
        'src',
        `${BASE_URL}/img/series-full.webp`,
      );
    });

    it('takes the detail backdrop when the small picture is the own one', async () => {
      serveItems(() =>
        itemDetail({
          content_id: 'heat',
          backdrop_url: '/img/heat-full.webp',
          series_backdrop_url: '/img/never.webp',
        }),
      );
      renderWithSilo(<Harness initial={heat} />);
      expect(await screen.findByTestId('hero-backdrop-full')).toHaveAttribute('src', FULL);
    });

    it('shows no large layer when the detail lacks the field, even with the other one', async () => {
      const reads = serveItems(() =>
        itemDetail({ content_id: 'ep', backdrop_url: '/img/ep-still-full.webp' }),
      );
      renderWithSilo(<Harness initial={episode} />);
      await afterIdle();
      expect(reads).toHaveLength(1);
      expect(full()).toBeNull();
      expect(screen.getByTestId('hero-backdrop')).toBeInTheDocument();
    });

    it.each(['movie', 'series'])(
      'keeps to the own backdrop of a %s that carries a series backdrop too',
      async (type) => {
        serveItems(() =>
          itemDetail({
            content_id: 'x',
            backdrop_url: '/img/x-full.webp',
            series_backdrop_url: '/img/x-series-full.webp',
          }),
        );
        renderWithSilo(
          <Harness
            initial={catalogItem({
              content_id: 'x',
              type,
              backdrop_url: '/img/x-small.webp',
              series_backdrop_url: '/img/x-series-small.webp',
            })}
          />,
        );
        expect(screen.getByTestId('hero-backdrop')).toHaveAttribute(
          'src',
          `${BASE_URL}/img/x-small.webp`,
        );
        expect(await screen.findByTestId('hero-backdrop-full')).toHaveAttribute(
          'src',
          `${BASE_URL}/img/x-full.webp`,
        );
      },
    );

    it('shows no large layer for a non-episode whose detail has only a series backdrop', async () => {
      const reads = serveItems(() =>
        itemDetail({ content_id: 'heat', series_backdrop_url: '/img/series-full.webp' }),
      );
      renderWithSilo(<Harness initial={heat} />);
      await afterIdle();
      expect(reads).toHaveLength(1);
      expect(full()).toBeNull();
    });
  });

  describe('when there is no small picture', () => {
    it('reads nothing and shows no layer for a card without a backdrop', async () => {
      const reads = serveItems(heatDetail);
      renderWithSilo(<Harness initial={catalogItem({ content_id: 'heat', title: 'Heat' })} />);
      await afterIdle();
      expect(reads).toHaveLength(0);
      expect(screen.queryByTestId('hero-backdrop')).toBeNull();
      expect(full()).toBeNull();
    });

    it('reads nothing and shows no layer while the spoiler protection hides the backdrop', async () => {
      serveSettings(server, { values: spoilerValues(true, true) });
      const reads = serveItems(() => itemDetail({ content_id: 'ep', backdrop_url: '/img/f.webp' }));
      const unwatched = catalogItem({
        content_id: 'ep',
        type: 'episode',
        title: 'Pilot',
        series_title: 'Show',
        backdrop_url: '/img/ep-still.webp',
      });
      renderWithSilo(<Harness initial={null} />, { session: signedInSession() });
      // The settings are known by the time the card appears.
      await pause(400);
      act(() => control.set(unwatched));
      await waitFor(() => expect(screen.queryByTestId('hero-backdrop')).toBeNull());
      await afterIdle();
      expect(reads).toHaveLength(0);
      expect(full()).toBeNull();
    });

    it('does not show a cached detail picture while the backdrop is hidden', async () => {
      serveSettings(server, { values: spoilerValues(true, true) });
      const reads = serveItems(() => itemDetail({ content_id: 'ep', backdrop_url: '/img/f.webp' }));
      const unwatched = catalogItem({
        content_id: 'ep',
        type: 'episode',
        title: 'Pilot',
        series_title: 'Show',
        backdrop_url: '/img/ep-still.webp',
      });
      const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
      queryClient.setQueryData(
        itemDetailKey(BASE_URL, 'p1', 'ep'),
        itemDetail({ content_id: 'ep', backdrop_url: '/img/f.webp' }),
      );
      renderWithSilo(<Harness initial={null} />, { session: signedInSession(), queryClient });
      await pause(400);
      act(() => control.set(unwatched));
      await waitFor(() => expect(screen.queryByTestId('hero-backdrop')).toBeNull());
      await afterIdle();
      expect(full()).toBeNull();
      expect(reads).toHaveLength(0);
    });
  });

  describe('the cache', () => {
    it('files the read under the detail page key', async () => {
      serveItems(heatDetail);
      const { queryClient, session } = renderWithSilo(<Harness initial={heat} />, {
        queryClient: keepingClient(),
      });
      await screen.findByTestId('hero-backdrop-full');
      const profileId = session.get()?.profileId ?? '';
      expect(queryClient.getQueryData(itemDetailKey(BASE_URL, profileId, 'heat'))).toMatchObject({
        content_id: 'heat',
      });
    });

    // A, then B (or nothing at all, which unmounts the card), then A again.
    it.each([
      ['another card', 'b'],
      ['no card', null],
    ])(
      'asks once for a card the focus comes back to after %s within the stale time',
      async (_, between) => {
        const reads = serveItems((id) =>
          itemDetail({ content_id: id, backdrop_url: `/img/${id}.webp` }),
        );
        renderWithSilo(<Harness initial={card('a')} />, { queryClient: keepingClient() });
        await screen.findByTestId('hero-backdrop-full');
        await walkTo(between);
        await walkTo('a');
        await afterIdle();
        expect(reads.filter((r) => r.id === 'a')).toHaveLength(1);
      },
    );

    it.each([
      ['another card', 'b'],
      ['no card', null],
    ])(
      'asks again for a card the focus comes back to after %s once the entry is stale',
      async (_, between) => {
        const reads = serveItems((id) =>
          itemDetail({ content_id: id, backdrop_url: `/img/${id}.webp` }),
        );
        renderWithSilo(<Harness initial={card('a')} />, { queryClient: keepingClient() });
        await screen.findByTestId('hero-backdrop-full');
        await walkTo(between);
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.now() + HERO_ART_STALE_MS + 1000);
        act(() => control.set(card('a')));
        await waitFor(() => expect(reads.filter((r) => r.id === 'a')).toHaveLength(2));
      },
    );

    it('lets the layer load again when the detail of the same card brings another URL', async () => {
      serveItems(heatDetail);
      const { queryClient } = renderWithSilo(<Harness initial={heat} />, {
        queryClient: keepingClient(),
      });
      const layer = await screen.findByTestId('hero-backdrop-full');
      fireEvent.load(layer);
      expect(layer).toHaveAttribute('data-loaded', 'true');
      act(() => {
        queryClient.setQueryData(
          itemDetailKey(BASE_URL, '', 'heat'),
          itemDetail({ content_id: 'heat', backdrop_url: '/img/heat-newer.webp' }),
        );
      });
      await waitFor(() =>
        expect(screen.getByTestId('hero-backdrop-full')).toHaveAttribute(
          'src',
          `${BASE_URL}/img/heat-newer.webp`,
        ),
      );
      expect(screen.getByTestId('hero-backdrop-full')).toHaveAttribute('data-loaded', 'false');
    });
  });

  describe('a failed read', () => {
    it.each([500, 404])(
      'leaves the small picture alone when the read answers %s',
      async (status) => {
        const reads = serveItems(() => status);
        renderWithSilo(<Harness initial={heat} />);
        await afterIdle();
        expect(reads).toHaveLength(1);
        expect(full()).toBeNull();
        expect(screen.getByTestId('hero-backdrop')).toHaveAttribute('src', SMALL);
        expect(screen.queryByText(/error|retry|try again|failed/i)).toBeNull();
        expect(screen.queryByRole('button')).toBeNull();
      },
    );
  });
});
