import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { useCallback, useRef, type ComponentProps } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { components } from '../../../api/generated/schema';
import { Session } from '../../../api/session';
import { getCurrentFocusKey, setFocus, useBackHandler } from '../../../app/nav';
import { ShellBackContext, type ContentBack } from '../../../app/shell/ShellBack';
import { account, BASE_URL, problemResponse } from '../../../test/apiFixtures';
import { KEY, pressKey } from '../../../test/keys';
import { memoryStorage, renderWithSilo } from '../../../test/renderFlow';
import { serveSettings } from '../../../test/settingsFixtures';
import { LiveGuide } from './LiveGuide';
import { guideClock, halfHour, listings } from './listings';
import { HALF_HOUR, SPAN, type Channel, type Program } from './queries';

type TV = components['schemas'];
const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
const base = BASE_URL + '/api/v2/tv/';
const iso = (time: number) => new Date(time).toISOString();
const focus = (key: string) => act(async () => void (await setFocus(key)));
const focused = (key: string) => waitFor(() => expect(getCurrentFocusKey()).toBe(key));

function channel(id: string): Channel {
  return {
    id,
    name: 'Channel ' + id,
    mode: 'scheduled',
    listed: true,
    tags: [],
    number: id,
    favorite: false,
  };
}
function program(id: string, start: number, end: number): Program {
  return {
    id,
    channel_id: '1',
    title: 'Show ' + id,
    start_at: iso(start),
    end_at: iso(end),
    categories: [],
    is_new: false,
    is_live: false,
  };
}
function guide(start: number, count = 1): TV['TVGuide'] {
  const middle = start + HALF_HOUR;
  const end = start + SPAN;
  return {
    items: Array.from({ length: count }, (_, i) => ({
      channel: channel(String(i + 1)),
      cells: [
        {
          start_at: iso(start),
          end_at: iso(middle),
          status: 'program',
          program: program('A' + i, start, middle),
        },
        {
          start_at: iso(middle),
          end_at: iso(end),
          status: 'program',
          program: program('B' + i, middle, end),
        },
      ],
    })),
    start: iso(start),
    end: iso(end),
    server_time: iso(start + HALF_HOUR / 2),
    timezone: 'UTC',
    utc_offsets: [{ from: iso(start), utc_offset_seconds: 0 }],
    lineup_revision: 'rev',
  };
}
function onNow(start: number): TV['TVOnNow'] {
  return {
    items: [
      {
        channel: { ...channel('5'), mode: 'live', logo_url: '/signed/logo' },
        now: { program: { ...program('C', start, start + HALF_HOUR), image_url: '/signed/now' } },
        next: { program: program('D', start + HALF_HOUR, start + SPAN) },
      },
    ],
    server_time: iso(start + HALF_HOUR / 2),
    timezone: 'UTC',
    utc_offsets: [],
    lineup_revision: 'rev',
  };
}
function BackHost(props: ComponentProps<typeof LiveGuide>) {
  const handler = useRef<ContentBack | null>(null);
  const register = useCallback((next: ContentBack | null) => {
    handler.current = next;
  }, []);
  useBackHandler(() => {
    handler.current?.();
  });
  return (
    <ShellBackContext.Provider value={register}>
      <LiveGuide {...props} />
    </ShellBackContext.Provider>
  );
}

function setup(options: Partial<ComponentProps<typeof LiveGuide>> = {}) {
  const requests: URLSearchParams[] = [];
  const start = halfHour(Date.now());
  const onTune = vi.fn();
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'watcher',
  });
  serveSettings(server);
  server.use(
    http.get(base + 'guide', ({ request }) => {
      const params = new URL(request.url).searchParams;
      requests.push(params);
      const data = guide(Date.parse(params.get('start')!), 2);
      data.server_time = iso(start + HALF_HOUR / 2);
      return HttpResponse.json(data);
    }),
    http.get(base + 'on-now', ({ request }) => {
      requests.push(new URL(request.url).searchParams);
      return HttpResponse.json(onNow(start));
    }),
  );
  const render = () => renderWithSilo(<BackHost onTune={onTune} {...options} />, { session });
  return { start, requests, onTune, render };
}

describe('Live TV guide', () => {
  it('opens on a timed grid, tunes with OK, and restores a future cell after reading its details', async () => {
    const { render, start, requests, onTune } = setup();
    server.use(
      http.get(base + 'programs/B0', () =>
        HttpResponse.json({
          ...program('B0', start + HALF_HOUR, start + SPAN),
          description: 'A preview of the next program.',
        }),
      ),
    );
    render();
    expect(screen.getByRole('status', { name: 'Loading channels …' })).toBeInTheDocument();
    await screen.findByText('Channel 1');
    expect(requests[0]?.get('include')).toBe('summary');
    expect(requests[0]?.get('end')).toBe(iso(start + SPAN));
    expect(requests[0]?.get('backdrop_width')).toBe('300');
    await focus('live:1:0');
    await pressKey(KEY.enter);
    expect(onTune).toHaveBeenCalledWith({ channel: channel('1'), initialFilter: {} });
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    expect(await screen.findByText('A preview of the next program.')).toBeInTheDocument();
    await pressKey(KEY.back);
    await focused('live:1:1');
    await pressKey(KEY.down);
    await focused('live:2:1');
    expect(onTune).toHaveBeenCalledTimes(1);
  });
  it('steps forward and backward through guide windows and jumps back to now', async () => {
    const { render, requests, start } = setup();
    render();
    await screen.findByText('Channel 1');
    await focus('live-later');
    await pressKey(KEY.enter);
    await waitFor(() => expect(requests[1]?.get('start')).toBe(iso(start + SPAN)));
    await pressKey(KEY.left);
    await pressKey(KEY.enter);
    await waitFor(() => expect(requests[2]?.get('start')).toBe(iso(start)));
    await pressKey(KEY.left);
    await pressKey(KEY.enter);
    await waitFor(() => expect(requests[3]?.get('start')).toBe(iso(start - SPAN)));
  });
  it.each(['restore', 'escape', 'empty', 'failure'] as const)(
    'advances from the last timed cell and handles %s',
    async (outcome) => {
      const { render, start } = setup();
      const next = start + SPAN;
      let requestedNext!: () => void;
      const started = new Promise<void>((resolve) => {
        requestedNext = resolve;
      });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      server.use(
        http.get(base + 'guide', async ({ request }) => {
          const requested = Date.parse(new URL(request.url).searchParams.get('start')!);
          const data = guide(requested, 2);
          data.server_time = iso(start + HALF_HOUR / 2);
          if (requested === next) {
            requestedNext();
            await gate;
            if (outcome === 'failure') return HttpResponse.json({}, { status: 400 });
            if (outcome === 'empty') data.items = [];
            data.items.reverse();
          }
          return HttpResponse.json(data);
        }),
      );
      render();
      await screen.findByText('Channel 2');
      await focus('live:2:1');
      await pressKey(KEY.right);
      await started;
      expect(screen.queryByText('Channel 2')).not.toBeInTheDocument();
      await focused('live-full');
      if (outcome === 'escape') await pressKey(KEY.right);
      release();
      if (outcome === 'restore' || outcome === 'escape') await screen.findByText('Channel 2');
      await focused(
        outcome === 'restore' ? 'live:2:0' : outcome === 'escape' ? 'live-now' : 'live-guide-retry',
      );
    },
  );
  it('moves left from a later window back to the previous last cell on the same channel', async () => {
    const { render, start } = setup();
    server.use(
      http.get(base + 'guide', ({ request }) => {
        const requested = Date.parse(new URL(request.url).searchParams.get('start')!);
        const data = guide(requested, 2);
        data.server_time = iso(start + HALF_HOUR / 2);
        const item = data.items[1]?.cells[0]?.program;
        if (item) item.title = requested === start ? 'Current channel 2' : 'Future channel 2';
        if (requested !== start) data.items.reverse();
        return HttpResponse.json(data);
      }),
    );
    render();
    await screen.findByRole('button', { name: /^Current channel 2/ });
    await focus('live:2:1');
    await pressKey(KEY.right);
    await screen.findByRole('button', { name: /^Future channel 2/ });
    await focused('live:2:0');
    await pressKey(KEY.left);
    await screen.findByRole('button', { name: /^Current channel 2/ });
    await focused('live:2:1');
    await pressKey(KEY.left);
    await focused('live:2:0');
    await pressKey(KEY.left);
    await focused('live:2:-1');
    await pressKey(KEY.left);
    await focused('live:2:-2');
  });
  it('restores the same channel when the next window is already cached', async () => {
    const { render, start } = setup();
    const next = start + SPAN;
    server.use(
      http.get(base + 'guide', ({ request }) => {
        const requested = Date.parse(new URL(request.url).searchParams.get('start')!);
        const data = guide(requested, 2);
        data.server_time = iso(start + HALF_HOUR / 2);
        const item = data.items[1]?.cells[0]?.program;
        if (item) item.title = requested === next ? 'Later on channel 2' : 'Now on channel 2';
        return HttpResponse.json(data);
      }),
    );
    render();
    await screen.findByRole('button', { name: /^Now on channel 2/ });
    await focus('live-later');
    await pressKey(KEY.enter);
    await screen.findByRole('button', { name: /^Later on channel 2/ });
    await focus('live-earlier');
    await pressKey(KEY.enter);
    await screen.findByRole('button', { name: /^Now on channel 2/ });
    await focus('live:2:1');
    await pressKey(KEY.right);
    await focused('live:2:0');
    expect(screen.getByRole('button', { name: /^Later on channel 2/ })).toHaveFocus();
  });

  it('finds the same channel on a later page of the next window', async () => {
    const { render, start } = setup();
    server.use(
      http.get(base + 'guide', ({ request }) => {
        const params = new URL(request.url).searchParams;
        const requested = Date.parse(params.get('start')!);
        if (requested === start) return HttpResponse.json(guide(start, 2));
        const data = guide(requested, 15);
        if (params.get('cursor')) data.items = data.items.slice(1, 2);
        else {
          data.items = data.items.slice(2);
          data.page = { has_more: true, next_cursor: 'following-page' };
        }
        return HttpResponse.json(data);
      }),
    );
    render();
    await screen.findByText('Channel 2');
    await focus('live:2:1');
    await pressKey(KEY.right);
    await focused('live:2:0');
    expect(screen.getByText('Channel 2')).toBeInTheDocument();
  });

  it('shows the current and next program, signed art, progress', async () => {
    const { render, requests, onTune } = setup();
    const { container } = render();
    await screen.findByText('Channel 1');
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await screen.findByText('Show D');
    await focus('live:5:0');
    const before = requests.length;
    await pressKey(KEY.right);
    await focused('live:5:0');
    expect(requests).toHaveLength(before);
    expect(container.querySelector('.live-guide-progress')).toHaveStyle({ width: '50%' });
    expect(container.querySelector('.live-guide-on-now img')).toHaveAttribute(
      'src',
      BASE_URL + '/signed/now',
    );
    fireEvent.error(container.querySelector('.live-guide-logo img')!);
    expect(screen.getByText('CH')).toBeInTheDocument();
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(onTune).toHaveBeenCalledWith({
      channel: expect.objectContaining({ id: '5' }),
      initialFilter: {},
    });
  });
  it('starts On Now in the row opened from Home', async () => {
    const { render, requests } = setup({ initialFilter: { source: 'group', group: 'Late night' } });
    render();
    await screen.findByText('Show D');
    expect(requests[0]?.get('group')).toBe('Late night');
    expect(screen.getByText('On Now')).toHaveAttribute('aria-pressed', 'true');
  });
  it('combines search, source and favorites filters, and cancels an edit on Back or a click beside it', async () => {
    const { render, requests, onTune } = setup();
    server.use(
      http.get(base + 'collections', () =>
        HttpResponse.json<TV['TVCollectionList']>({
          lineup_revision: 'rev',
          uncollected_count: 0,
          items: [
            { id: '11', name: 'Science', channel_count: 1, channel_ids: ['1'], hidden: false },
          ],
        }),
      ),
      http.get(base + 'groups', () =>
        HttpResponse.json<TV['TVGroupList']>({
          lineup_revision: 'rev',
          items: [{ name: 'Regional', channel_count: 3 }],
        }),
      ),
    );
    render();
    await screen.findByText('Channel 1');
    await focus('live-favorites');
    await pressKey(KEY.enter);
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Regional')).toBeInTheDocument();
    expect(within(dialog).getByText('Live channels')).toBeInTheDocument();
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await focused('live-filter');
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await focused('osk:a');
    await pressKey(KEY.enter);
    await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await pressKey(KEY.up);
    await pressKey(KEY.enter);
    await waitFor(() => expect(requests.at(-1)?.get('q')).toBe('ab'));
    expect(requests.at(-1)?.get('favorites_only')).toBe('true');
    expect(requests.at(-1)?.get('collection_id')).toBe('11');
    await focused('live-search');
    await pressKey(KEY.enter);
    fireEvent.click(await screen.findByTestId('osk-clear'));
    await pressKey(KEY.back);
    await focused('live-search');
    expect(screen.getByText('ab')).toBeInTheDocument();
    await pressKey(KEY.enter);
    const edit = await screen.findByRole('dialog');
    fireEvent.click(edit);
    expect(edit).toBeInTheDocument();
    fireEvent.click(edit.parentElement!);
    await focused('live-search');
    await focus('live:1:0');
    await pressKey(KEY.enter);
    expect(onTune).toHaveBeenCalledWith({
      channel: channel('1'),
      initialFilter: { collection_id: '11', favorites_only: true },
    });
  });
  it('persists favorites for the active profile, reloads the lineup and reports a failed write', async () => {
    const { render, start } = setup();
    const writes: string[] = [];
    let selected = false;
    server.use(
      http.get(base + 'guide', () => {
        const data = guide(start);
        data.items[0]!.channel.favorite = selected;
        return HttpResponse.json(data);
      }),
      http.put(base + 'favorites/1', ({ request }) => {
        writes.push(request.headers.get('X-Profile-Id')!);
        selected = true;
        return new HttpResponse(null, { status: 204 });
      }),
      http.delete(base + 'favorites/1', () => problemResponse('invalid', 400)),
    );
    render();
    await screen.findByText('Channel 1');
    await pressKey(KEY.down);
    await pressKey(KEY.left);
    await pressKey(KEY.left);
    await pressKey(KEY.enter);
    const star = await screen.findByRole('button', { name: 'Remove Channel 1 from favorites' });
    expect(star).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toEqual(['watcher']);
    fireEvent.click(star);
    expect(await screen.findByText('Couldn’t update your favorites.')).toBeInTheDocument();
  });
  it('returns focus to the filter when removing the last favorite leaves no channels', async () => {
    const { render, start } = setup({ initialFilter: { source: 'favorites' } });
    let selected = true;
    server.use(
      http.get(base + 'on-now', () => {
        const data = onNow(start);
        data.items[0]!.channel.favorite = true;
        if (!selected) data.items = [];
        return HttpResponse.json(data);
      }),
      http.delete(base + 'favorites/5', () => {
        selected = false;
        return new HttpResponse(null, { status: 204 });
      }),
    );
    render();
    await screen.findByText('Channel 5');
    await focus('live:5:-2');
    await pressKey(KEY.enter);
    await screen.findByText('No channels found.');
    await focused('live-favorites');
  });
  it('keeps off-air and unsupported channels visible and tunes a live channel with no listing', async () => {
    const { render, start, onTune } = setup();
    const data = onNow(start);
    data.items[0]!.now!.program.listing = 'none';
    data.items.push({ channel: channel('6'), reason: 'no_program' });
    data.items.push({
      channel: { ...channel('7'), unplayable: 'unsupported' },
      now: { program: program('E', start, start + SPAN) },
    });
    server.use(http.get(base + 'on-now', () => HttpResponse.json(data)));
    render();
    fireEvent.click(screen.getByText('On Now'));
    await screen.findByText('Channel 5');
    expect(screen.getAllByText('No listings').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText('Nothing on'));
    fireEvent.click(screen.getByText('Show E'));
    expect(await screen.findByText('This channel can’t be played.')).toBeInTheDocument();
    expect(onTune).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByText('No listings').at(-1)!);
    expect(onTune).toHaveBeenCalledWith({ channel: data.items[0]!.channel, initialFilter: {} });
  });
  it('restarts a changed lineup, follows the next cursor and only mounts nearby rows', async () => {
    const { render, start } = setup();
    const cursors: (string | null)[] = [];
    server.use(
      http.get(base + 'guide', ({ request }) => {
        const cursor = new URL(request.url).searchParams.get('cursor');
        cursors.push(cursor);
        if (cursor === 'old') return problemResponse('invalid_cursor', 400);
        const data = guide(start, cursor ? 18 : 2);
        if (!cursor)
          data.page = { has_more: true, next_cursor: cursors.length === 1 ? 'old' : 'new' };
        else data.items = data.items.slice(2);
        return HttpResponse.json(data);
      }),
    );
    render();
    await screen.findByText('Channel 7');
    expect(cursors).toEqual([null, 'old', null, 'new']);
    expect(screen.queryByText('Channel 10')).not.toBeInTheDocument();
    for (let i = 0; i < 10; i++) await pressKey(KEY.down);
    await focused('live:10:0');
    expect(screen.queryByText('Channel 1')).not.toBeInTheDocument();
    expect(screen.getByText('Channel 10')).toBeInTheDocument();
  });
  it('renders an error and retries into an empty lineup', async () => {
    const { render, start } = setup();
    let fail = true;
    server.use(
      http.get(base + 'guide', () =>
        fail ? problemResponse('busy', 503) : HttpResponse.json(guide(start, 0)),
      ),
    );
    render();
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t load the guide.');
    fail = false;
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(await screen.findByText('No channels found.')).toBeInTheDocument();
  });
  it('clips earlier pages at the shortest end and renders daylight changes in the profile’s zone', () => {
    const start = Date.parse('2026-10-25T00:30:00Z');
    const page = guide(start);
    const view = listings([page, { ...page, end: iso(start + HALF_HOUR), items: [] }]);
    expect(view.rows[0]!.slots).toHaveLength(1);
    expect(view.end).toBe(start + HALF_HOUR);
    page.timezone = 'Europe/Berlin';
    expect(guideClock(page, 'de').time(start)).toBe('02:30');
    expect(guideClock(page, 'en', '24h').time(start)).toBe('02:30');
    page.timezone = 'Unavailable/Zone';
    page.utc_offsets = [
      { from: iso(start), utc_offset_seconds: 7200 },
      { from: iso(start + HALF_HOUR), utc_offset_seconds: 3600 },
    ];
    const clock = guideClock(page, 'de');
    expect(clock.time(start)).toBe('02:30');
    expect(clock.time(start + HALF_HOUR)).toBe('02:00');
  });
});
