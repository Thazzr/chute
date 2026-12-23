import { useState, useSyncExternalStore } from 'react';
import { QueryClient } from '@tanstack/react-query';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { FocusTrackerContext, getCurrentFocusKey, setFocus } from '../../app/nav';
import { account } from '../../test/apiFixtures';
import { library } from '../../test/flowFixtures';
import { serveLibrary, titles, type LibraryServe } from '../../test/libraryFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import type { BrowseOverlay } from './BrowseFrame';
import { BrowseView } from './BrowseView';
import { LibraryScreen } from './LibraryScreen';
import { LibraryMemory, type LibraryView } from './libraryMemory';
import type { LibraryKind } from './queries';
import { createToolsSlot } from './toolsSlot';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function setup(
  options: {
    kind?: LibraryKind;
    view?: LibraryView;
    lang?: 'de' | 'en';
    memory?: LibraryMemory;
    onFocusReport?: (key: string) => void;
    queryClient?: QueryClient;
  } = {},
) {
  const kind = options.kind ?? 'movie';
  const memory = options.memory ?? new LibraryMemory();
  memory.selectView(kind, options.view ?? 'browse');
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const screenElement = (
    <LibraryScreen
      kind={kind}
      memory={memory}
      onPlay={vi.fn()}
      onOpenDetail={vi.fn()}
      onExploreSection={vi.fn()}
      onOpenCollection={vi.fn()}
    />
  );
  return renderWithSilo(
    options.onFocusReport ? (
      <FocusTrackerContext.Provider value={options.onFocusReport}>
        {screenElement}
      </FocusTrackerContext.Provider>
    ) : (
      screenElement
    ),
    { session, lang: options.lang, queryClient: options.queryClient },
  );
}

const SERIES: LibraryServe = {
  libraries: [library({ id: 'lib-1', name: 'Shows', type: 'series' })],
};

const answer = (total: number, exact = true) => ({
  items: titles('Title', 3),
  total,
  total_exact: exact,
  window_cursor: 'c',
});

describe('Browse tools in the header row', () => {
  it('renders the count, the sort and the filter button into the views row, in that order', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    const head = await screen.findByTestId('library-head-row');
    const count = await within(head).findByTestId('browse-count');
    const sort = within(head).getByRole('button', { name: /^Sort/ });
    const filter = within(head).getByRole('button', { name: /^Filter/ });
    expect(within(head).getByTestId('view-pills')).toBeInTheDocument();
    expect(count.compareDocumentPosition(sort) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(sort.compareDocumentPosition(filter) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The count is text, not a focus target.
    expect(count).not.toHaveAttribute('data-focus-key');
    expect(count.tagName).toBe('SPAN');
    // Each button carries its icon in front of the label.
    expect(sort.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(filter.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it.each(['recommended', 'collections'] as const)('shows no tools in %s', async (view) => {
    serveLibrary(server, { browse: () => answer(3) });
    setup({ view });
    await screen.findByTestId('library-head-row');
    await screen.findByTestId(view === 'recommended' ? 'recommended' : 'collections-empty');
    expect(screen.queryByRole('button', { name: /^Sort/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    expect(screen.queryByTestId('browse-count')).toBeNull();
  });

  it('keeps the filter badge and its active state', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    const memory = new LibraryMemory();
    memory.setBrowse('movie', 'lib-1', {
      sort: 'title',
      descending: false,
      filters: { genre: ['Action'], content_rating: ['PG'] },
    });
    setup({ memory });
    const head = await screen.findByTestId('library-head-row');
    expect(await within(head).findByTestId('filter-count')).toHaveTextContent('2');
    expect(within(head).getByRole('button', { name: /^Filter/ })).toHaveClass('active');
  });

  it('puts the tools in the views row when there are two rows of switches', async () => {
    serveLibrary(server, {
      libraries: [
        library({ id: 'lib-1', name: 'Films A', type: 'movies' }),
        library({ id: 'lib-2', name: 'Films B', type: 'movies' }),
      ],
      browse: () => answer(3),
    });
    setup();
    const head = await screen.findByTestId('library-head-row');
    await within(head).findByRole('button', { name: /^Sort/ });
    expect(within(head).queryByTestId('library-pills')).toBeNull();
    expect(screen.getByTestId('library-pills')).toBeInTheDocument();
    expect(screen.getByTestId('library-screen')).toHaveAttribute('data-pill-rows', '2');
  });
});

describe('Browse count', () => {
  it.each([
    ['movie', 'en', 1, '1 movie'],
    ['movie', 'en', 5, '5 movies'],
    ['movie', 'en', 1248, '1,248 movies'],
    ['movie', 'en', 0, '0 movies'],
    ['movie', 'de', 1, '1 Film'],
    ['movie', 'de', 5, '5 Filme'],
    ['movie', 'de', 1248, '1.248 Filme'],
    ['movie', 'de', 0, '0 Filme'],
    ['series', 'en', 1, '1 series'],
    ['series', 'en', 1248, '1,248 series'],
    ['series', 'de', 1, '1 Serie'],
    ['series', 'de', 1248, '1.248 Serien'],
  ] as const)(
    'shows a %s list in %s with a total of %i as "%s"',
    async (kind, lang, total, text) => {
      serveLibrary(server, { ...(kind === 'series' ? SERIES : {}), browse: () => answer(total) });
      setup({ kind, lang });
      expect(await screen.findByTestId('browse-count')).toHaveTextContent(new RegExp(`^${text}$`));
    },
  );

  it('is not there until the first page has answered', async () => {
    serveLibrary(server, {
      browse: async () => {
        await new Promise((resolve) => setTimeout(resolve, 150));
        return answer(3);
      },
    });
    setup();
    await screen.findByRole('button', { name: /^Sort/ });
    expect(screen.queryByTestId('browse-count')).toBeNull();
    expect(await screen.findByTestId('browse-count')).toHaveTextContent('3 movies');
  });

  it('is not there when the total is only an estimate', async () => {
    serveLibrary(server, { browse: () => answer(1240, false) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    expect(screen.queryByTestId('browse-count')).toBeNull();
  });
});

async function focus(key: string) {
  await act(async () => {
    await setFocus(key);
  });
  await waitFor(() => expect(getCurrentFocusKey()).toBe(key));
}

describe('Browse tools focus', () => {
  it('goes from the last segment to the sort button and on to the filter button with Right', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('lib-view:collections');
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe('browse-sort');
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe('browse-filter');
    await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe('browse-sort');
  });

  it('lands on the selected segment with Left from the sort button', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-sort');
    await pressKey(KEY.left);
    expect(getCurrentFocusKey()).toBe('lib-view:browse');
  });

  it('goes to the sort button from the last segment even when the filter button was the last tool', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-filter');
    await focus('lib-view:collections');
    await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe('browse-sort');
  });

  it('goes from the grid up to the tool that had the focus last, and to the sort button the first time', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('gcard:browse:lib-1:movie:Title1');
    await pressKey(KEY.up);
    expect(getCurrentFocusKey()).toBe('browse-sort');
    await pressKey(KEY.right);
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe('gcard:browse:lib-1:movie:Title1');
    await pressKey(KEY.up);
    expect(getCurrentFocusKey()).toBe('browse-filter');
  });

  it('tells the shell the selected segment when a tool has the focus, so Down from the bar lands on it', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    const reported: string[] = [];
    setup({ onFocusReport: (key) => reported.push(key) });
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-filter');
    expect(reported.slice(-1)).toEqual(['lib-view:browse']);
    await focus('lib-view:collections');
    expect(reported.slice(-1)).toEqual(['lib-view:browse']);
    await focus('gcard:browse:lib-1:movie:Title1');
    expect(reported.slice(-1)).toEqual(['gcard:browse:lib-1:movie:Title1']);
  });
});

describe('Browse tools slot', () => {
  /** A BrowseView with its own slot, shown and counted by the test; `rerender` renders it again. */
  function setupSlot(memory = new LibraryMemory()) {
    const slot = createToolsSlot();
    const handles = {
      rerender: undefined as unknown as () => void,
      open: undefined as unknown as (overlay: BrowseOverlay) => void,
    };
    let notified = 0;
    slot.subscribe(() => {
      notified += 1;
    });
    function Outlet() {
      return <>{useSyncExternalStore(slot.subscribe, slot.get)}</>;
    }
    function Host() {
      const [, setTick] = useState(0);
      const [overlay, setOverlay] = useState<BrowseOverlay>(null);
      handles.rerender = () => setTick((n) => n + 1);
      handles.open = setOverlay;
      return (
        <>
          <Outlet />
          <BrowseView
            library={library({ id: 'lib-1', name: 'Movies', type: 'movies' })}
            kind="movie"
            memory={memory}
            overlay={overlay}
            toolsSlot={slot}
            onOverlay={setOverlay}
            onPlay={vi.fn()}
            onOpenDetail={vi.fn()}
          />
        </>
      );
    }
    const session = new Session(memoryStorage());
    session.set({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: Date.now() + 3600_000,
      user: account,
      profileId: 'p1',
    });
    renderWithSilo(<Host />, { session });
    return { handles, notified: () => notified };
  }

  it('does not notify when the view renders again with nothing the tools show changed', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    const { handles, notified } = setupSlot();
    await screen.findByTestId('browse-count');
    await screen.findByRole('button', { name: /Title 1/ });
    const before = notified();
    for (let i = 0; i < 3; i += 1) act(() => handles.rerender());
    expect(notified()).toBe(before);
  });

  it('notifies when the count arrives', async () => {
    serveLibrary(server, {
      browse: async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return answer(3);
      },
    });
    const { notified } = setupSlot();
    await screen.findByRole('button', { name: /^Sort/ });
    expect(screen.queryByTestId('browse-count')).toBeNull();
    const before = notified();
    await screen.findByTestId('browse-count');
    expect(notified()).toBeGreaterThan(before);
  });

  it('notifies when the sort changes', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    const { handles, notified } = setupSlot();
    await screen.findByTestId('browse-count');
    await screen.findByRole('button', { name: /Title 1/ });
    act(() => handles.open('sort'));
    const before = notified();
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Year/ }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Sort/ })).toHaveTextContent('Sort · Year'),
    );
    expect(notified()).toBeGreaterThan(before);
  });

  it('notifies when the filter count changes', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    const memory = new LibraryMemory();
    memory.setBrowse('movie', 'lib-1', {
      sort: 'title',
      descending: false,
      filters: { genre: ['Action'] },
    });
    const { handles, notified } = setupSlot(memory);
    expect(await screen.findByTestId('filter-count')).toHaveTextContent('1');
    await screen.findByRole('button', { name: /Title 1/ });
    act(() => handles.open('filter'));
    const panel = await screen.findByTestId('filter-panel');
    await waitFor(() =>
      expect(within(panel).getByRole('button', { name: /Clear filters/ })).toBeEnabled(),
    );
    const before = notified();
    fireEvent.click(within(panel).getByRole('button', { name: /Clear filters/ }));
    fireEvent.click(within(panel).getByRole('button', { name: /Done/ }));
    await waitFor(() => expect(screen.queryByTestId('filter-count')).toBeNull());
    expect(notified()).toBeGreaterThan(before);
  });
});

const TWO_LIBRARIES: LibraryServe = {
  libraries: [
    library({ id: 'lib-1', name: 'Films A', type: 'movies' }),
    library({ id: 'lib-2', name: 'Films B', type: 'movies' }),
  ],
};
const isCard = (key: string) => key.startsWith('gcard:');
/** The fake layout cannot see an empty group below the header; this puts it there. */
async function belowHeader() {
  document.querySelector('.browse-main')!.setAttribute('data-rect', '0,5000,100,100');
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

describe('what the header tells the shell', () => {
  it('reports nothing of the sort list or the filter panel', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    const reported: string[] = [];
    setup({ onFocusReport: (key) => reported.push(key) });
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-sort');
    await pressKey(KEY.enter);
    await focus('lib-dialog-sort-year');
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.queryByTestId('sort-list')).toBeNull());
    await focus('browse-filter');
    await pressKey(KEY.enter);
    await screen.findByTestId('filter-panel');
    await focus('lib-dialog-done');
    expect(reported.length).toBeGreaterThan(0);
    expect(reported.filter((key) => key.startsWith('lib-dialog-'))).toEqual([]);
  });

  it('reports the selected library for the library segment that has the focus', async () => {
    serveLibrary(server, { ...TWO_LIBRARIES, browse: () => answer(3) });
    const reported: string[] = [];
    setup({ onFocusReport: (key) => reported.push(key) });
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('lib-pill:lib-2');
    expect(reported.slice(-1)).toEqual(['lib-pill:lib-1']);
  });

  it('reports the selected view for the sort button', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    const reported: string[] = [];
    setup({ onFocusReport: (key) => reported.push(key) });
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-sort');
    expect(reported.slice(-1)).toEqual(['lib-view:browse']);
  });
});

describe('entering the header and the content', () => {
  it('lands on the selected segment when the header is entered after a tool had the focus', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-filter');
    await focus('gcard:browse:lib-1:movie:Title1');
    await act(async () => {
      await setFocus('library-head');
    });
    expect(getCurrentFocusKey()).toBe('lib-view:browse');
  });

  it('goes up from the grid to the filter button when that was the last tool', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-filter');
    await pressKey(KEY.down);
    expect(isCard(getCurrentFocusKey() ?? '')).toBe(true);
    await pressKey(KEY.up);
    expect(getCurrentFocusKey()).toBe('browse-filter');
  });

  it('enters the grid, not the rail, from a segment and from the filter button', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup();
    await screen.findByRole('button', { name: /Title 1/ });
    await screen.findByTestId('alpha-rail');
    await focus('lib-view:browse');
    await pressKey(KEY.down);
    expect(isCard(getCurrentFocusKey() ?? '')).toBe(true);
    await focus('browse-filter');
    await pressKey(KEY.down);
    expect(isCard(getCurrentFocusKey() ?? '')).toBe(true);
  });

  it('keeps the focus on the header while the list loads', async () => {
    serveLibrary(server, {
      letters: 'fail',
      browse: async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
        return answer(3);
      },
    });
    setup();
    await screen.findByTestId('grid-skeleton');
    await focus('lib-view:browse');
    await belowHeader();
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe('lib-view:browse');
  });

  it('keeps the focus on the header when the list is empty', async () => {
    serveLibrary(server, {
      letters: 'fail',
      browse: () => ({ items: [], total: 0, total_exact: true, window_cursor: 'c' }),
    });
    setup();
    await screen.findByTestId('browse-empty');
    await focus('lib-view:browse');
    await belowHeader();
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe('lib-view:browse');
  });

  it('enters the retry button from the header when the first page fails', async () => {
    // No rail: the fake layout puts a rail without posters at the top of the screen.
    serveLibrary(server, { browse: () => new Response(null, { status: 500 }), letters: 'fail' });
    setup();
    await screen.findByTestId('browse-error');
    await focus('lib-view:browse');
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe('browse-retry');
  });

  it('leaves Right on the last segment where it is outside Browse', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    for (const view of ['recommended', 'collections'] as const) {
      const { unmount } = setup({ view });
      await screen.findByTestId('library-head-row');
      await focus('lib-view:collections');
      await pressKey(KEY.right);
      expect(getCurrentFocusKey()).toBe('lib-view:collections');
      unmount();
    }
  });
});

describe('Browse tools leave with the view', () => {
  it.each(['recommended', 'collections'] as const)(
    'leave the header when %s is picked',
    async (next) => {
      serveLibrary(server, { browse: () => answer(3) });
      setup();
      await screen.findByTestId('browse-count');
      await focus(`lib-view:${next}`);
      await pressKey(KEY.enter);
      await waitFor(() => expect(screen.queryByTestId('browse')).toBeNull());
      expect(screen.queryByTestId('browse-count')).toBeNull();
      expect(screen.queryByRole('button', { name: /^Sort/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /^Filter/ })).toBeNull();
    },
  );
});

// A list that was read before is still cached when it comes back, so its total is there at once.
const keepingCache = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } });

describe('tools that follow the sort and the filters', () => {
  it('names the first sort again when it comes back from the cache with the same total', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup({ queryClient: keepingCache() });
    await screen.findByRole('button', { name: /Title 1/ });
    const sortButton = () => screen.getByRole('button', { name: /^Sort/ });
    await focus('browse-sort');
    await pressKey(KEY.enter);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Year/ }));
    await waitFor(() => expect(sortButton()).toHaveTextContent('Sort · Year'));
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-sort');
    await pressKey(KEY.enter);
    fireEvent.click(await screen.findByRole('menuitemradio', { name: /^Title/ }));
    await waitFor(() => expect(sortButton()).toHaveTextContent('Sort · Title'));
  });

  it('drops the badge and the active look when the filters are cleared on a cached list with the same total', async () => {
    serveLibrary(server, { browse: () => answer(3) });
    setup({ queryClient: keepingCache() });
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-filter');
    await pressKey(KEY.enter);
    await focus('lib-dialog-facet-genre');
    await pressKey(KEY.enter);
    await screen.findByTestId('facet-values');
    await pressKey(KEY.enter);
    await focus('lib-dialog-all');
    await pressKey(KEY.enter);
    await focus('lib-dialog-done');
    await pressKey(KEY.enter);
    expect(await screen.findByTestId('filter-count')).toHaveTextContent('1');
    await screen.findByRole('button', { name: /Title 1/ });
    await focus('browse-filter');
    await pressKey(KEY.enter);
    await focus('lib-dialog-clear');
    await pressKey(KEY.enter);
    await focus('lib-dialog-done');
    await pressKey(KEY.enter);
    await waitFor(() => expect(screen.queryByTestId('filter-count')).toBeNull());
    expect(screen.getByRole('button', { name: /^Filter/ })).not.toHaveClass('active');
  });
});

describe('segment labels', () => {
  it('carry their text as data-label, which sets the segment width', async () => {
    serveLibrary(server, { ...TWO_LIBRARIES, browse: () => answer(3) });
    setup();
    await screen.findByTestId('library-pills');
    const labels = document.querySelectorAll<HTMLElement>('.lib-switch .lib-pill-label');
    expect(labels).toHaveLength(5);
    for (const label of labels) {
      expect(label.textContent).not.toBe('');
      expect(label.dataset.label).toBe(label.textContent);
    }
  });
});
