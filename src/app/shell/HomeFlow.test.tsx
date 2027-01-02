import { QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import { SectionGridScreen } from '../../features/home/SectionGridScreen';
import type { ExploreTarget } from '../../features/library/targets';
import { SettingsScreen } from '../../features/settings/SettingsScreen';
import { I18nProvider } from '../../i18n';
import { BASE_URL, account } from '../../test/apiFixtures';
import { branding, catalogPage, profile, profileCollection } from '../../test/flowFixtures';
import { restoreDelayPassed } from '../../test/focusRestore';
import { pressYellowKey } from '../../test/hold';
import { homeSection, resumeEpisode, serveHome } from '../../test/homeFixtures';
import { KEY, pressKey } from '../../test/keys';
import { memoryStorage, newQueryClient, testDevice, withCardMenu } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { cardFocusKey, FocusIndexMemory, gridCardKey } from '../../ui/media';
import { getCurrentFocusKey, Navigator, type NavApi } from '../nav';
import { NoticeProvider } from '../notice';
import { SiloProvider } from '../SiloContext';
import { ShellScreen } from './ShellScreen';
import { ShellMemory } from './tabs';
import { CardPrefsProvider } from '../../ui/media';
import { launchProps } from '../../test/launchFixtures';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type Screen = { name: 'shell' } | { name: 'settings' } | { name: 'grid'; target: ExploreTarget };

/** The shell with Home and the row grid on a screen stack, like the app flow has them. */
function renderHome({ strict = false }: { strict?: boolean } = {}) {
  const session = new Session(memoryStorage());
  session.set({
    accessToken: 'a',
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const memory = new ShellMemory();
  const gridMemory = new FocusIndexMemory();
  const onPlay = vi.fn();
  const onOpenDetail = vi.fn();
  const renderScreen = (screen: Screen, nav: NavApi<Screen>) =>
    screen.name === 'shell' ? (
      <ShellScreen
        memory={memory}
        onPlay={onPlay}
        onOpenDetail={onOpenDetail}
        onExploreSection={(target) => nav.push({ name: 'grid', target })}
        onWatchTonight={() => undefined}
        onOpenRequest={() => undefined}
        onOpenCollection={() => undefined}
        onOpenPerson={() => undefined}
        onOpenBoxSet={() => undefined}
        onEnterRoom={() => undefined}
        onSwitchProfile={() => undefined}
        onSwitchServer={() => undefined}
        onOpenSettings={() => nav.push({ name: 'settings' })}
        launchMode="every"
        onLaunchMode={() => undefined}
      />
    ) : screen.name === 'settings' ? (
      <SettingsScreen onBack={nav.pop} {...launchProps()} />
    ) : (
      <SectionGridScreen
        target={screen.target}
        memory={gridMemory}
        onPlay={onPlay}
        onOpenDetail={onOpenDetail}
        onBack={nav.pop}
      />
    );
  const app = (
    <QueryClientProvider client={newQueryClient()}>
      <I18nProvider lang="en">
        <SiloProvider baseUrl={BASE_URL} session={session} device={testDevice}>
          <NoticeProvider>
            <CardPrefsProvider>
              <Navigator<Screen>
                initial={{ name: 'shell' }}
                renderScreen={withCardMenu(renderScreen)}
              />
            </CardPrefsProvider>
          </NoticeProvider>
        </SiloProvider>
      </I18nProvider>
    </QueryClientProvider>
  );
  // The development build of the app runs in StrictMode, which runs every effect twice.
  render(strict ? <StrictMode>{app}</StrictMode> : app);
  return { onPlay, onOpenDetail };
}

function serve(sections: ReturnType<typeof homeSection>[]) {
  const calls = serveHome(server, {
    sections,
    page: () => ({
      ...catalogPage(
        Array.from({ length: 40 }, (_, i) => ({
          content_id: `p${i + 1}`,
          genres: [],
          status: 'matched',
          title: `Page Title ${i + 1}`,
          type: 'movie',
        })),
      ),
      page: { has_more: true, next_cursor: 'c2' },
    }),
  });
  server.use(
    http.get(`${BASE_URL}/api/v2/profiles`, () =>
      HttpResponse.json(profileCollection([profile({ id: 'p1', name: 'Alex' })])),
    ),
    http.get(`${BASE_URL}/api/v2/theme/branding`, () => HttpResponse.json(branding())),
  );
  return calls;
}

const homeTab = () => screen.getByRole('button', { name: 'Home' });
const key = (row: string, id: string) => cardFocusKey(row, id);

describe('Home in the shell', () => {
  it.each([false, true])(
    'Back from the subtitle appearance dialog lands on its row in Settings, not on the first row (StrictMode %s)',
    async (strict) => {
      serve([homeSection('a', 2)]);
      serveSettings(server);
      server.use(
        http.put(`${BASE_URL}/api/v2/settings/values/:key`, async ({ request }) =>
          HttpResponse.json({
            key: 'playback.subtitle_appearance',
            scope: 'profile',
            value: ((await request.json()) as { value: unknown }).value,
            revision: 1,
          }),
        ),
        http.delete(
          `${BASE_URL}/api/v2/settings/values/:key`,
          () => new HttpResponse(null, { status: 204 }),
        ),
      );
      renderHome({ strict });
      await screen.findByTestId('row-a', {}, { timeout: 10_000 });
      await waitFor(() => expect(homeTab()).toHaveFocus());
      for (let i = 0; i < 7; i += 1) await pressKey(KEY.right);
      await pressKey(KEY.enter);
      await screen.findByTestId('avatar-menu');
      await pressKey(KEY.down);
      await pressKey(KEY.down);
      await pressKey(KEY.enter);
      // The screen opens on its first section; Playback can arrive after the screen. Go to
      // Language & Subtitles, select it with OK, enter its rows (the app language first), then down to
      // the entry, however many rows stand before it.
      const language = await screen.findByRole('button', { name: 'Language & Subtitles' });
      await screen.findByRole('button', { name: 'Playback' });
      await waitFor(() => expect(document.activeElement?.closest('nav')).not.toBeNull());
      if (document.activeElement !== language) await pressKey(KEY.down);
      await waitFor(() => expect(language).toHaveFocus());
      await pressKey(KEY.enter);
      await pressKey(KEY.right);
      const opener = await screen.findByTestId('settings-subtitles');
      for (let i = 0; i < 20 && document.activeElement !== opener; i += 1) await pressKey(KEY.down);
      expect(opener).toHaveFocus();
      await pressKey(KEY.enter);
      await screen.findByTestId('subtitle-dialog-size');
      await pressKey(KEY.right);
      // Coming back must not touch the language row (the first row of the section), nor the list.
      const focused: (string | null)[] = [];
      const onFocusIn = (e: FocusEvent) => {
        focused.push((e.target as HTMLElement).getAttribute('data-focus-key'));
      };
      document.addEventListener('focusin', onFocusIn);
      await pressKey(KEY.back);
      await waitFor(() => expect(screen.queryByTestId('subtitle-dialog')).toBeNull());
      await waitFor(() => expect(screen.getByTestId('settings-subtitles')).toHaveFocus());
      // And it stays there once the screen has settled.
      await new Promise((resolve) => setTimeout(resolve, 100));
      document.removeEventListener('focusin', onFocusIn);
      expect(
        focused.filter(
          (k) => k?.startsWith('settings-language') || k?.startsWith('settings-section-'),
        ),
      ).toEqual([]);
      expect(screen.getByTestId('settings-subtitles')).toHaveFocus();
      // Back leaves the rows for the section list, the next Back leaves Settings.
      await pressKey(KEY.back);
      await waitFor(() => expect(language).toHaveFocus());
      expect(screen.getByTestId('settings-screen')).toBeInTheDocument();
      await pressKey(KEY.back);
      await screen.findByTestId('shell');
      expect(screen.queryByTestId('settings-screen')).toBeNull();
    },
  );

  it('opens Settings from the avatar menu, and Back returns to the shell with the avatar focused', async () => {
    serve([homeSection('a', 2)]);
    renderHome();
    await screen.findByTestId('row-a', {}, { timeout: 10_000 });
    await waitFor(() => expect(homeTab()).toHaveFocus());
    for (let i = 0; i < 7; i += 1) await pressKey(KEY.right);
    await pressKey(KEY.enter);
    await screen.findByTestId('avatar-menu');
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    expect(screen.getByRole('menuitem', { name: 'Settings' })).toHaveFocus();
    await pressKey(KEY.enter);
    await screen.findByTestId('settings-screen');
    await pressKey(KEY.back);
    await screen.findByTestId('shell');
    await waitFor(() => expect(screen.getByRole('button', { name: /Profile menu/ })).toHaveFocus());
    expect(screen.queryByTestId('settings-screen')).toBeNull();
  });

  it('Down enters the first row, Up leaves it for the tab bar, Back from a row goes to the tab bar', async () => {
    serve([homeSection('a', 3), homeSection('b', 3)]);
    renderHome();
    await screen.findByTestId('row-a', {}, { timeout: 10_000 });
    await waitFor(() => expect(homeTab()).toHaveFocus());
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(key('a', 'a-1'));
    await pressKey(KEY.up);
    expect(homeTab()).toHaveFocus();
    await pressKey(KEY.down);
    await pressKey(KEY.right);
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(key('b', 'b-1'));
    await pressKey(KEY.back);
    expect(homeTab()).toHaveFocus();
    expect(screen.queryByTestId('exit-dialog')).toBeNull();
  });

  it('Explore all opens the row as a grid, and Back returns to the same card', async () => {
    const calls = serve([
      homeSection('a', 2),
      homeSection('more', 3, { title: 'More', total_count: 90 }),
    ]);
    renderHome();
    await screen.findByTestId('row-more', {}, { timeout: 10_000 });
    await waitFor(() => expect(homeTab()).toHaveFocus());
    // Into the second row, onto Explore all.
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    for (let i = 0; i < 3; i += 1) await pressKey(KEY.right);
    expect(getCurrentFocusKey()).toBe(key('more', 'explore'));
    await pressKey(KEY.enter);

    // The grid: the row's title, its first page, the first card focused.
    expect(await screen.findByTestId('section-grid-title')).toHaveTextContent('More');
    await waitFor(() => expect(getCurrentFocusKey()).toBe(gridCardKey('more', 'p1')));
    const request = calls.pages[0]!;
    expect(request.get('source')).toBe('section');
    expect(request.get('scope')).toBe('home');
    expect(request.get('section_id')).toBe('more');
    expect(request.get('limit')).toBe('40');
    expect(request.get('poster_width')).toBe('273');
    await pressKey(KEY.down);

    // Back: Home again, on the Explore all card it was opened from.
    await pressKey(KEY.back);
    await screen.findByTestId('row-more', {}, { timeout: 10_000 });
    await waitFor(() => expect(getCurrentFocusKey()).toBe(key('more', 'explore')));
    expect(screen.queryByTestId('section-grid')).toBeNull();
  });

  it('Back closes the menu of a card first, and hands the focus to the tab bar only then', async () => {
    serve([homeSection('a', 2)]);
    renderHome();
    await screen.findByTestId('row-a', {}, { timeout: 10_000 });
    await waitFor(() => expect(homeTab()).toHaveFocus());
    await pressKey(KEY.down);
    await pressYellowKey();
    await screen.findByTestId('card-menu');
    await pressKey(KEY.back);
    expect(screen.queryByTestId('card-menu')).toBeNull();
    expect(getCurrentFocusKey()).toBe(key('a', 'a-1'));
    // The next Back is the shell's: to the tab bar.
    await pressKey(KEY.back);
    expect(homeTab()).toHaveFocus();
  });

  it('hands the focus to the tab bar when the only card of Home was removed', async () => {
    const sections = [
      homeSection('cw', 1, { section_type: 'continue_watching', items: [resumeEpisode('e1')] }),
    ];
    serve(sections);
    renderHome();
    await screen.findByTestId('row-cw', {}, { timeout: 10_000 });
    await waitFor(() => expect(homeTab()).toHaveFocus());
    await pressKey(KEY.down);
    expect(getCurrentFocusKey()).toBe(key('cw', 'e1'));
    expect(screen.getByTestId('topbar')).toHaveAttribute('data-hidden', 'true');
    await pressYellowKey();
    const menu = await screen.findByTestId('card-menu');
    fireEvent.click(within(menu).getByRole('button', { name: 'Remove from Continue Watching' }));
    sections.pop();
    await screen.findByTestId('home-empty');
    // Nothing is left on Home, and the notice still keeps the focus.
    await restoreDelayPassed();
    expect(screen.getByRole('button', { name: 'Undo' })).toHaveFocus();
    expect(screen.getByTestId('topbar')).toHaveAttribute('data-hidden', 'false');
    await pressKey(KEY.back);
    await waitFor(() => expect(homeTab()).toHaveFocus());
    await restoreDelayPassed();
    expect(homeTab()).toHaveFocus();
  });
});
