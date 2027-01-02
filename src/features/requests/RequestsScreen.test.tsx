// The Requests page in the shell, by the remote's keys.
import { act, screen } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { components } from '../../api/generated/schema';
import { ShellScreen } from '../../app/shell/ShellScreen';
import { ShellMemory } from '../../app/shell/tabs';
import { problemResponse } from '../../test/apiFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { serveForYou } from '../../test/forYouFixtures';
import { serveHome } from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import { renderWithSilo } from '../../test/renderFlow';
import { REQUESTS, requestsStatus } from '../../test/requestsFixtures';
import { serveSettings } from '../../test/settingsFixtures';
import { signedInSession } from '../../test/spoilerFixtures';
import { pickFromGroup } from '../../test/topBar';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** The server's one row, with these movies. */
const suggests = (...names: string[]) => {
  const row = { key: 'picked', title: 'Picked by hand' };
  const results = names.map((title, index): S['RequestMediaResult'] => ({
    media_type: 'movie',
    tmdb_id: index + 1,
    title,
    availability: 'missing',
    in_watchlist: false,
    request: { requestable: true, following: false, requested_by_viewer: false },
  }));
  const answer: S['DiscoverSectionCollection'] = {
    row_order: [{ ...row, type: 'tmdb_list' }],
    items: [{ ...row, results, page: 1, total_pages: 1, total_results: names.length }],
  };
  return () => HttpResponse.json(answer);
};

it('keeps its rows when a refresh fails, and leaves the focus to the switch once there is nothing to suggest', async () => {
  const ignore = () => undefined;
  serveSettings(server);
  serveHome(server);
  serveForYou(server);
  server.use(
    http.get(`${REQUESTS}/status`, () => HttpResponse.json(requestsStatus())),
    http.get(`${REQUESTS}/discover`, suggests('Moss and Signal')),
    http.get(`${REQUESTS}/mine`, () => HttpResponse.json({ items: [] })),
  );
  const { queryClient } = renderWithSilo(
    <ShellScreen
      memory={new ShellMemory()}
      onPlay={ignore}
      onOpenDetail={ignore}
      onExploreSection={ignore}
      onWatchTonight={ignore}
      onOpenRequest={ignore}
      onOpenCollection={ignore}
      onOpenPerson={ignore}
      onOpenBoxSet={ignore}
      onEnterRoom={() => undefined}
      onSwitchProfile={ignore}
      onSwitchServer={ignore}
      onOpenSettings={ignore}
      launchMode="every"
      onLaunchMode={ignore}
    />,
    { session: signedInSession() },
  );
  const readAgain = async (discover: () => Response) => {
    server.use(http.get(`${REQUESTS}/discover`, discover));
    await act(() => queryClient.refetchQueries({ queryKey: ['requests', 'discover'] }));
  };
  const pill = () => screen.getByRole('tab', { name: 'Discover' });

  await pickFromGroup('Discover', 'Requests');
  const card = await screen.findByRole('button', { name: /Moss and Signal/ });
  await pressKey(KEY.down);
  expect(pill()).toHaveFocus();
  await pressKey(KEY.down);
  expect(card).toHaveFocus();

  await readAgain(() => problemResponse('unavailable', 503));
  expect(await screen.findByText("Couldn't refresh the suggestions.")).toBeInTheDocument();
  expect(card).toHaveFocus();

  await readAgain(suggests());
  expect(await screen.findByText('There is nothing to suggest right now.')).toBeInTheDocument();
  await restoreDelayPassed();
  expect(pill()).toHaveFocus();
  await pressKey(KEY.down);
  expect(pill()).toHaveFocus();
  await pressKey(KEY.back);
  expect(screen.getByRole('button', { name: 'Discover' })).toHaveFocus();
});
