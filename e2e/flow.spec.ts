import { readFileSync } from 'node:fs';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { distIndexUrl } from './paths.ts';
import {
  startFakeSilo,
  pressPlayKey,
  routeControlSocket,
  stopFakeServers,
  type FakeOptions,
} from './fakeSilo.ts';

test.afterAll(stopFakeServers);

test('server entry, code sign-in, single profile and the first list, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);

  // Server screen: the input is pre-filled and focused; Down moves to Connect, Enter submits.
  await expect(page.getByLabel('Serveradresse')).toHaveValue(origin);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Verbinden' })).toBeFocused();
  await page.keyboard.press('Enter');

  // Sign-in screen: the code is grouped, and a QR code is shown.
  await expect(page.getByTestId('user-code')).toHaveText('4821 7730');
  await expect(page.getByTestId('qr')).toBeVisible();
  await expect(page.getByTestId('verification-url')).toHaveText(
    'https://silo.example.test/activate',
  );

  // Approved on the second poll: the single profile is selected and the shell shows, on Home.
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: /First Title/ })).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Weiterschauen', 'Kürzlich hinzugefügt']);
  // The hero shows the first card; the landscape card has a progress bar of a quarter.
  await expect(page.getByTestId('hero-title')).toHaveText('Second Title');
  await expect(page.getByTestId('hero-synopsis')).toHaveText('The second title, half way through.');
  await expect(page.getByTestId('card-progress')).toHaveAttribute('style', /width: 25%/);
  // The bar is 6 px high and inset 10 px from the art's left, right and bottom edge; the fill
  // follows the position (a quarter of the inner width).
  const geometry = await page.getByTestId('card-progress').evaluate((fill) => {
    const track = fill.parentElement!;
    const art = track.parentElement!.getBoundingClientRect();
    const t = track.getBoundingClientRect();
    return {
      height: t.height,
      left: t.left - art.left,
      right: art.right - t.right,
      bottom: art.bottom - t.bottom,
      ratio: fill.getBoundingClientRect().width / (t.width - 2),
    };
  });
  expect(geometry).toMatchObject({ height: 6, left: 10, right: 10, bottom: 10 });
  expect(geometry.ratio).toBeCloseTo(0.25, 1);
  await expect(page.getByTestId('server-name')).toHaveText('E2E Silo');
  // The server's accent is applied: it only colours the underline of the selected tab.
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await expect
    .poll(() =>
      page.evaluate(`getComputedStyle(document.documentElement).getPropertyValue('--accent')`),
    )
    .toBe('#e5a00d');
  // The Home tab has the focus; Down enters the first row (Continue Watching).
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  // Down to the next row: its first card has the focus, and the hero follows once it rests.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await expect(page.getByTestId('hero-title')).toHaveText('First Title');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Third Title/ })).toBeFocused();
  await expect(page.getByTestId('hero-title')).toHaveText('Third Title');

  // The row shows two of 40 titles and ends with Explore all: OK opens the row's grid.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Alle entdecken/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('section-grid-title')).toHaveText('Kürzlich hinzugefügt');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Third Title/ })).toBeFocused();
  const gridRequest = seen.find(
    (e) => e.path === '/api/v2/catalog' && e.search.includes('source=section'),
  );
  expect(gridRequest?.search).toContain('section_id=recently_added');
  expect(gridRequest?.search).toContain('scope=home');
  // Back returns to Home, on the Explore all card it was opened from.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /Alle entdecken/ })).toBeFocused();

  // Up to Continue Watching: OK on the movie opens its page (tapped, not held), which offers to
  // resume where the profile stopped.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.locator('.detail-chip')).toHaveText(['2021', '1 Std. 30 Min.']);
  // Like the web app: one Play button with the played share inside it; OK asks what to do.
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect(page.getByTestId('detail-primary')).toHaveText('Abspielen');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('resume-dialog')).toContainText(
    'Du bist bei 22:30, etwa 25 % geschafft.',
  );
  await expect(page.getByRole('button', { name: 'Bei 22:30 fortsetzen' })).toBeFocused();
  // Resume starts the playback without asking again, at that position minus the default rewind
  // of 7 s.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-cue')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/playback/start')).toBe(true);
  const resumeStart = seen.find((e) => e.path === '/api/v2/playback/start');
  expect(JSON.parse(resumeStart?.body ?? '{}')).toMatchObject({ start_position: 1343 });

  // Back leaves the player: the session is stopped and the page has its focus on Play again.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  // Back again returns to Home, on the card that opened the page.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  // Leaving while the start is still in flight ends the session when its answer arrives, 2 s after
  // the video was unloaded (STOP_AFTER_UNLOAD_MS); the default 5 s is too tight on a slow machine.
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      { timeout: 15_000 },
    )
    .toBe(true);

  // The authenticated calls carried the token and the profile.
  const home = seen.find((entry) => entry.path === '/api/v2/home/sections');
  expect(home?.authorization).toBe('Bearer fake-access');
  expect(home?.profileId).toBe('profile-1');
  // The rows do not wait for the capabilities, so the first request has no item_limit; the rows
  // were asked for at widths that fit the cards.
  expect(home?.search).not.toContain('item_limit');
  expect(home?.search).toContain('poster_width=195');
  // Playback went through protocol v3 with the same credentials.
  const start = seen.find((entry) => entry.path === '/api/v2/playback/start');
  expect(start?.authorization).toBe('Bearer fake-access');
  expect(start?.profileId).toBe('profile-1');
  // A video element cannot set headers: the media request carries the token as a query parameter.
  await expect
    .poll(() => seen.find((entry) => entry.path === '/api/v2/stream/e2e-session')?.search)
    .toBe('?st=x&token=fake-access');
  expect(seen.filter((entry) => entry.path === '/api/v2/auth/device/poll')).toHaveLength(2);

  // Shell, keyboard only: Back in a row moves the focus to the Home tab.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  // Right moves across the tabs; the content changes only on OK.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Serien', exact: true })).toBeFocused();
  await page.waitForTimeout(700);
  await expect(page.getByTestId('tab-home')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Serien', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Für dich', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Kalender', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('coming-soon')).toHaveText(/Kommt bald/);
  // Down reaches the placeholder in the content, Up returns to the tab.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Zur Startseite' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Kalender', exact: true })).toBeFocused();
  // Your Stuff, the magnifier, then the avatar; OK opens its menu, Back closes it.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const avatar = page.getByRole('button', { name: /Profilmenü für/ });
  await expect(avatar).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('avatar-menu')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Profil wechseln' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('avatar-menu')).toHaveCount(0);
  await expect(avatar).toBeFocused();
  // Back on the bar goes to Home, and on Home it asks to exit.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await expect(page.getByTestId('tab-home')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveText(/App beenden?/);
});

test('For You: into the second row, its full list and back to that card, and a title and back to its card', async ({
  page,
}) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  for (const name of ['Filme', 'Serien', 'Für dich']) {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Für dich' })).toBeVisible();
  await expect(page.getByTestId('taste-card')).toContainText('Krimi, Drama');
  await expect(page.getByTestId('row-title')).toHaveText([
    'Weil du Krimi magst',
    'Beliebt auf diesem Server',
    'Picked by hand',
  ]);

  // The first row leaves the heading and the bar where they are; the second one takes their place.
  await page.keyboard.press('ArrowDown');
  await expect(page.locator(':focus')).toContainText('First Title');
  await expect(page.getByTestId('topbar')).toHaveAttribute('data-hidden', 'false');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator(':focus')).toContainText('Second Title');
  await expect(page.getByTestId('topbar')).toHaveAttribute('data-hidden', 'true');

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const explore = page.getByRole('button', { name: 'Alle entdecken: Beliebt auf diesem Server' });
  await expect(explore).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('section-grid-title')).toHaveText('Beliebt auf diesem Server');
  await expect(page.locator(':focus')).toContainText('Pick 1');
  await page.keyboard.press('Escape');
  await expect(explore).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-hero')).toContainText('Second Title');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('row-popular:popular:').locator(':focus')).toContainText(
    'Second Title',
  );
});

test('Settings: rewind 15 s from the avatar menu, then a Continue Watching rewatch resumes 15 s before its saved position without asking', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();

  // The avatar menu: Switch profile, Profile at launch, then Settings.
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Profilmenü für/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Profil wechseln' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Einstellungen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  // This server speaks no settings contract, so the screen has one section, This TV: Right enters
  // its rows on the profile at launch (Every time, the new TV's default), Down the time display, and
  // Down again reaches the rewind row on the saved pill (7 s). The arrows only move the highlight,
  // OK selects.
  await expect(page.getByRole('button', { name: 'Dieser TV' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Jedes Mal' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: 'Kombiniert' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: '7 s' })).toBeFocused();
  await expect(page.getByRole('radio', { name: '7 s' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '15 s' })).toBeFocused();
  await expect(page.getByRole('radio', { name: '7 s' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('radio', { name: '15 s' })).toHaveAttribute('aria-checked', 'true');
  // Back leaves the rows for the section list; the next Back returns to the shell with the avatar
  // focused, and the one after that goes to the Home tab.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Dieser TV' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /Profilmenü für/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  // Home's first row is in; a Down before that has no row to enter (the skeleton takes no focus).
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();

  // The Play key on the rewatch card of Continue Watching plays at once, 15 s before the saved 600 s.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('resume-prompt')).toHaveCount(0);
  await expect
    .poll(() => {
      const start = seen.find((e) => e.path === '/api/v2/playback/start');
      return start ? (JSON.parse(start.body) as { start_position?: number }).start_position : null;
    })
    .toBe(585);
});

test('Settings: the Playback section changes Skip intros and the maximum bitrate, each written for the profile', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, subtitles: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();

  // Playback is shown first, with its group headings; Right enters the rows.
  await expect(page.getByRole('button', { name: 'Wiedergabe', exact: true })).toBeFocused();
  await expect(page.getByText('Qualität', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  const quality = page.getByTestId('settings-quality');
  await expect(quality.getByRole('radio', { name: 'Auto', exact: true })).toBeFocused();

  // Down over the bitrate and buffering rows to Skip intros: Ask is marked, Right and OK pick
  // Automatically; the pill is marked once the server's answer has been read again.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  const intro = page.getByTestId('settings-intro-skip');
  await expect(intro.getByRole('radio', { name: 'Fragen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(intro.getByRole('radio', { name: 'Automatisch' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(
    seen.filter(
      (e) => e.method === 'PUT' && e.path === '/api/v2/settings/values/playback.intro_skip_mode',
    ),
  ).toMatchObject([{ search: '?scope=profile', body: JSON.stringify({ value: 'always' }) }]);

  // Up to the bitrate row: OK opens its list on No limit, five Downs and OK pick 10 Mbps.
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowUp');
  const bitrate = page.getByTestId('settings-bitrate');
  await expect(bitrate).toBeFocused();
  await expect(bitrate).toContainText('Kein Limit');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Maximale Bitrate' });
  await expect(dialog.getByRole('radio', { name: 'Kein Limit' })).toBeFocused();
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('radio', { name: '10 Mbps' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(bitrate).toBeFocused();
  await expect(bitrate).toContainText('10 Mbps');
  expect(
    seen.filter(
      (e) => e.method === 'PUT' && e.path === '/api/v2/settings/values/playback.max_bitrate_kbps',
    ),
  ).toMatchObject([{ search: '?scope=profile', body: JSON.stringify({ value: 10000 }) }]);
});

test('Settings: Left and Down past the last option stay in the open maximum bitrate list, and Back closes it onto its row', async ({
  page,
}) => {
  // The fake answers the settings contract, which brings the Playback section, with `subtitles`.
  const { origin } = await startFakeSilo({ rewatch: true, subtitles: true });
  await openSettingsFromHome(page, origin);
  await expect(page.getByRole('button', { name: 'Wiedergabe', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  const bitrate = page.getByTestId('settings-bitrate');
  await expect(bitrate).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Maximale Bitrate' });
  await expect(dialog.getByRole('radio', { name: 'Kein Limit' })).toBeFocused();

  await page.keyboard.press('ArrowLeft');
  // A focus that moved away would take this Down with it: it lands on the second option only from
  // the first one.
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('radio', { name: '1,5 Mbps' })).toBeFocused();
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowDown');
  const last = dialog.getByRole('radio', { name: '200 Mbps' });
  await expect(last).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(dialog.getByRole('radio', { name: '100 Mbps' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(last).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(bitrate).toBeFocused();
});

test('Settings: the Language & Subtitles section sets the subtitle language through its list and the behavior by pill, each written for the profile', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, subtitles: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();

  // Down from Playback to the section, OK selects it, Right into its rows: the app language, the spoken and the
  // metadata language, then the subtitle language.
  await expect(page.getByRole('button', { name: 'Wiedergabe', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Sprache & Untertitel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Untertitel', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  const subtitleLanguage = page.getByTestId('settings-subtitle-language');
  await expect(subtitleLanguage).toBeFocused();
  await expect(subtitleLanguage).toContainText('Keine');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Untertitelsprache' });
  await expect(dialog.getByRole('radio', { name: 'Keine', exact: true })).toBeFocused();
  const german = dialog.getByRole('radio', { name: 'Deutsch', exact: true });
  for (
    let i = 0;
    i < 60 && !(await german.evaluate((el) => el.ownerDocument.activeElement === el));
    i += 1
  ) {
    await page.keyboard.press('ArrowDown');
  }
  await expect(german).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(subtitleLanguage).toBeFocused();
  await expect(subtitleLanguage).toContainText('Deutsch');
  expect(
    seen.filter(
      (e) => e.method === 'PUT' && e.path === '/api/v2/settings/values/playback.subtitle_language',
    ),
  ).toMatchObject([{ search: '?scope=profile', body: JSON.stringify({ value: 'de' }) }]);

  // Down to the behavior pills: Automatisch is marked, Right and OK pick Immer an.
  await page.keyboard.press('ArrowDown');
  const mode = page.getByTestId('settings-subtitle-mode');
  await expect(mode.getByRole('radio', { name: 'Automatisch' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(mode.getByRole('radio', { name: 'Immer an' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(
    seen.filter(
      (e) => e.method === 'PUT' && e.path === '/api/v2/settings/values/playback.subtitle_mode',
    ),
  ).toMatchObject([{ search: '?scope=profile', body: JSON.stringify({ value: 'always' }) }]);
});

test('Settings: Show marker source writes for the profile, and the intro pill then carries the source above it, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    markers: true,
    playerTracks: true,
    subtitles: true,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({
    timeout: 10_000,
  });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();

  // Down over bitrate, buffering and Skip intros to the confidence row, then the source row; its
  // marked pill is Off, Left moves to On and OK saves it.
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByTestId('settings-quality').getByRole('radio', { name: 'Auto', exact: true }),
  ).toBeFocused();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  await expect(
    page.getByTestId('settings-marker-confidence').getByRole('radio', { name: 'Aus' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const source = page.getByTestId('settings-marker-source');
  await expect(source.getByRole('radio', { name: 'Aus' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(source.getByRole('radio', { name: 'An' })).toHaveAttribute('aria-checked', 'true');
  expect(
    seen.filter(
      (e) => e.method === 'PUT' && e.path === '/api/v2/settings/values/playback.show_marker_source',
    ),
  ).toMatchObject([{ search: '?scope=profile', body: JSON.stringify({ value: true }) }]);

  // Back to the list, Back to Home; the movie plays and enters the intro.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await page
    .getByRole('button', { name: /Second Title/ })
    .first()
    .focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await armVideo(page);
  await moveTo(page, 20);
  await expect(page.getByRole('button', { name: 'Intro überspringen' })).toBeFocused();
  const line = page.getByTestId('player-skip-provenance');
  await expect(line).toHaveText('Erkannt');
  const lineBox = (await line.boundingBox())!;
  const pillBox = (await page.getByTestId('player-skip').boundingBox())!;
  expect(lineBox.y + lineBox.height).toBeLessThanOrEqual(pillBox.y + 1);
  // The focused pill is scaled by 5 %, so its box reaches a few pixels past the label's edge.
  expect(Math.abs(lineBox.x + lineBox.width - (pillBox.x + pillBox.width))).toBeLessThanOrEqual(12);
});

test('Settings: subtitle appearance dialog from the avatar menu, change the size, Back lands on its entry and the change was written for the profile', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, subtitles: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();

  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Profilmenü für/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Einstellungen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();

  // The screen opens on its first section, Playback; Right enters its first row, Preferred quality.
  await expect(page.getByRole('button', { name: 'Wiedergabe', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByTestId('settings-quality').getByRole('radio', { name: 'Auto', exact: true }),
  ).toBeFocused();
  // Back out of the rows, down to Language & Subtitles and OK: the subtitle entry (with its one-line
  // summary) is the last of its seven rows.
  await page.keyboard.press('Escape');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Sprache & Untertitel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('settings-language').getByRole('radio').first()).toBeFocused();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowDown');
  const opener = page.getByTestId('settings-subtitles');
  await expect(opener).toBeFocused();
  await expect(opener).toContainText('Groß · Weiß · Box');
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'Darstellung der Untertitel' });
  await expect(dialog).toBeVisible();
  const size = page.getByTestId('subtitle-dialog-size');
  await expect(size).toBeFocused();
  await expect(size.getByRole('radio', { name: 'Groß', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  const sample = page.getByText('Franz jagt im komplett');
  await expect(sample).toBeVisible();
  // The preview draws the cues at their size over the video: Large is 48 px at 1080p.
  await expect(sample).toHaveCSS('font-size', '48px');
  await page.keyboard.press('ArrowRight');
  await expect(size.getByRole('radio', { name: 'Sehr groß' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(sample).toHaveCSS('font-size', '60px');
  // Move on to the font colour and change it too, as a viewer would before leaving.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByTestId('subtitle-dialog-fontColor').getByRole('radio', { name: 'Gelb' }),
  ).toHaveAttribute('aria-checked', 'true');

  // Back closes the dialog and the focus is on the entry again; each change was written for the
  // profile (all devices), and this TV's own value dropped.
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  await expect(opener).toBeFocused();
  await expect(opener).toContainText('Sehr groß · Gelb · Box');
  await expect
    .poll(() => {
      const write = seen.find(
        (e) =>
          e.method === 'PUT' && e.path === '/api/v2/settings/values/playback.subtitle_appearance',
      );
      return write
        ? write.search +
            ' ' +
            (JSON.parse(write.body) as { value: { fontSize: string } }).value.fontSize
        : null;
    })
    .toBe('?scope=profile xlarge');
  await expect
    .poll(() =>
      seen.some(
        (e) =>
          e.method === 'DELETE' &&
          e.path === '/api/v2/settings/values/playback.subtitle_appearance' &&
          e.search === '?scope=profile_device',
      ),
    )
    .toBe(true);
});

test('Settings: the app language comes from the profile, is written at once, survives a restart without a flip, and Match device returns to the TV', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, subtitles: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-title').first()).toHaveText('Weiterschauen');

  const openSettings = async (home: string, menu: RegExp, settings: string) => {
    await expect(page.getByRole('button', { name: home, exact: true })).toBeFocused();
    for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name: menu })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: settings })).toBeFocused();
    await page.keyboard.press('Enter');
  };
  const toLanguageRow = async (section: string) => {
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: section })).toBeFocused();
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight');
    // The row is entered on its marked pill.
    await expect(
      page.getByTestId('settings-language').getByRole('radio', { checked: true }),
    ).toBeFocused();
  };
  const languageWrites = () =>
    seen
      .filter((e) => e.method === 'PUT' && e.path === '/api/v2/settings/values/ui.app_language')
      .map((e) => `${e.search} ${(JSON.parse(e.body) as { value: unknown }).value}`);

  // The TV speaks German here and the profile has no language: "Match device" is marked.
  await openSettings('Start', /Profilmenü für/, 'Einstellungen');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  await toLanguageRow('Sprache & Untertitel');
  const row = page.getByTestId('settings-language');
  await expect(row.getByRole('radio', { name: 'Wie der Fernseher' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(row.getByRole('radio', { name: 'English' })).toBeFocused();
  await page.keyboard.press('Enter');

  // Written for the profile with `en`, and the screen's texts are English at once.
  await expect.poll(languageWrites).toEqual(['?scope=profile en']);
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  await expect(row.getByRole('radio', { name: 'Match device' })).toBeVisible();
  await expect(row.getByRole('radio', { name: 'English' })).toHaveAttribute('aria-checked', 'true');

  // A restart: Home appears in English from the first frame it has text, not first in German.
  await page.addInitScript(`
    window.__firstRowTitle = null;
    new MutationObserver(() => {
      const title = document.querySelector('[data-testid="row-title"]');
      if (title && window.__firstRowTitle === null) window.__firstRowTitle = title.textContent;
    }).observe(document, { childList: true, subtree: true, characterData: true });
  `);
  await expect
    .poll(async () => (await page.evaluate(`Object.keys(localStorage)`)) as string[])
    .toContain('chute.sealed.v1');
  await page.goto(distIndexUrl);
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-title').first()).toHaveText('Continue Watching');
  expect(await page.evaluate('window.__firstRowTitle')).toBe('Continue Watching');
  const record = JSON.parse(
    (await page.evaluate(`localStorage.getItem('chute.language.profiles')`)) as string,
  ) as Record<string, string>;
  expect(Object.values(record)).toEqual(['en']);

  // Match device: German again, and the remembered language is gone.
  await openSettings('Home', /Profile menu for/, 'Settings');
  await toLanguageRow('Language & Subtitles');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(
    page.getByTestId('settings-language').getByRole('radio', { name: 'Match device' }),
  ).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  await expect.poll(languageWrites).toEqual(['?scope=profile en', '?scope=profile null']);
  await expect
    .poll(
      async () =>
        await page.evaluate(
          `JSON.stringify(JSON.parse(localStorage.getItem('chute.language.profiles') ?? '{}'))`,
        ),
    )
    .toBe('{}');
});

test('Home to a series, a season, an episode and Back to each card, then play the season, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });

  // Down to Recently Added; its first card is the series, OK opens its page.
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  // Home's first row is in; a Down before that has no row to enter (the skeleton takes no focus).
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  // The server's play target (S1 E1) is on Play; the seasons are a row of cards, no grid.
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await expect(page.getByTestId('season-label')).toHaveText(['Staffel 1', 'Staffel 2']);
  await expect(page.getByTestId('season-count')).toHaveText(['2 Folgen', '2 Folgen']);
  await expect(page.getByTestId('seasons-head-total')).toHaveText('2 insgesamt');
  await expect(page.getByTestId('episode-grid')).toHaveCount(0);

  // Down to the first season, Right to the second, OK opens its page: the series title with the
  // path above it, the season's chips and overview, and the grid of its episodes.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Staffel 2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 2');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.locator('.detail-chip')).toHaveText(['2008', 'Staffel 2', '2 Folgen']);
  await expect(page.getByTestId('detail-synopsis')).toHaveText('What happens in season 2.');
  await expect(page.getByTestId('episode-title')).toHaveText([
    'S02F01 · Episode 2.1',
    'S02F02 · Episode 2.2',
  ]);
  await expect(page.getByTestId('episodes-head-total')).toHaveText('2 insgesamt');
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();

  // Down into the grid, onward to the second episode, OK opens that episode's page.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 2.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 2.2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 2.2');
  expect(seen.some((e) => e.path === '/api/v2/catalog/items/e22')).toBe(true);
  // Opening a page never plays.
  expect(seen.some((e) => e.path === '/api/v2/watch/e22')).toBe(false);

  // Back: the season page, and the same episode card has the focus.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 2');
  await expect(page.getByRole('button', { name: /Episode 2.2/ })).toBeFocused();
  // Back again: the series page, and the second season card has the focus.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await expect(page.getByRole('button', { name: /Staffel 2/ })).toBeFocused();

  // OK on the season again, then Play on the season page plays its first episode.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/e21')).toBe(true);
  // Back from the player: the season page, on its Play button.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 2');
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();
});

test('Season page to an episode page, its More Episodes row, a sibling and Back to the season page, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');

  // Down into the grid, OK on the first episode: its page, with the path, no poster and the
  // episode's own actions; the focus is on the primary button.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.1');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 1');
  await expect(page.getByTestId('detail-poster')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Folge abspielen' })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Weitere Folgen' })).toBeVisible();
  await expect(page.getByTestId('episode-now')).toHaveText('Aktuell');

  // Down: the pills row (this file has subtitles only); Down again: the current episode's card.
  // Right: the next one. OK opens its page.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 2');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');
  // A page opened from a sibling card starts on its own card in the row, not on Play.
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();

  // Playing from that page and coming back: the focus is on the button that started playback,
  // not on the card the page started on.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Folge abspielen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');
  await expect(page.getByRole('button', { name: 'Folge abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();

  // The sibling's page replaced the first episode's: one Back leaves for the season page, with
  // the focus on the card of the episode last viewed.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
});

/** Where the page and the focused card stand, to compare before leaving a page and after Back. */
async function pageGeometry(page: Page) {
  const focused = await page.locator('*:focus').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { key: el.getAttribute('data-focus-key'), top: box.top, bottom: box.bottom };
  });
  const transform = await page
    .locator('.detail-page')
    .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).transform);
  return { ...focused, transform };
}

/** The geometry once the page has stopped moving (its roll is a transition): two equal reads. */
async function settledGeometry(page: Page) {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await pageGeometry(page));
      const settled = now === last;
      last = now;
      return settled;
    })
    .toBe(true);
  return pageGeometry(page);
}

async function openSeasonPage(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
}

test('detail page: Back from an episode page puts the season page back as it was, the episode card in view', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({
    series: true,
    seasonCredits: true,
    episodeCredits: true,
    episodeCount: 6,
  });
  await openSeasonPage(page, origin);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  const before = await settledGeometry(page);
  expect(before.transform).not.toBe('matrix(1, 0, 0, 1, 0, 0)');

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 2');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  expect(await settledGeometry(page)).toEqual(before);
  expect(before.bottom).toBeLessThanOrEqual(1080);
});

test('detail page: Back from a crew card of an episode page lands on the episode card of the season page', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({
    series: true,
    seasonCredits: true,
    episodeCredits: true,
    episodeCount: 6,
  });
  await openSeasonPage(page, origin);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  const before = await settledGeometry(page);
  expect(before.transform).not.toBe('matrix(1, 0, 0, 1, 0, 0)');

  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1Folge 1');
  const crew = page.getByTestId('row-crew');
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('ArrowDown');
    if (
      await crew
        .getByRole('button')
        .first()
        .evaluate((el) => el.ownerDocument.activeElement === el)
    )
      break;
  }
  await expect(crew.getByRole('button').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  expect(await settledGeometry(page)).toEqual(before);
  expect(before.bottom).toBeLessThanOrEqual(1080);
});

test('Settings: the Appearance section writes the title art for this TV, then for every device, and back to the default, and the date format reaches the episode list', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    seasons: 1,
    titleArt: true,
    posters: true,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();

  const writes = () =>
    seen
      .filter(
        (e) =>
          (e.method === 'PUT' || e.method === 'DELETE') &&
          e.path.startsWith('/api/v2/settings/values/'),
      )
      .map(
        (e) =>
          `${e.method} ${e.path.replace('/api/v2/settings/values/', '')} ${e.search}${
            e.method === 'PUT' ? ` ${(JSON.parse(e.body) as { value: unknown }).value}` : ''
          }`,
      );

  // Down over Wiedergabe and Sprache & Untertitel to Darstellung; OK selects it, Right enters its first row.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Darstellung' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  const titleArt = page.getByTestId('settings-title-art');
  await expect(titleArt.getByRole('radio', { name: 'An' })).toBeFocused();
  const note = page.getByTestId('settings-title-art-note');
  await expect(note).toHaveText('Es gilt der Standard des Servers (An).');
  await expect(page.getByTestId('settings-title-art-reset')).toHaveCount(0);

  // Off: written for this TV only, the note says so and the reset row appears.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(note).toHaveText(
    'Gilt nur auf diesem TV. Deine anderen Geräte behalten ihre eigene Wahl.',
  );
  await expect(titleArt.getByRole('radio', { name: 'Aus' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByTestId('settings-title-art-reset')).toBeVisible();
  expect(writes()).toEqual(['PUT ui.title_art ?scope=profile_device false']);

  // Apply to all devices: the value in effect is written for the profile.
  await page.keyboard.press('ArrowDown');
  const all = page.getByTestId('settings-title-art-all');
  await expect(all.getByRole('radio', { name: 'Aus' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(note).toHaveText(
    'Gilt auf jedem Gerät dieses Profils. Eine Änderung hier gilt überall.',
  );
  expect(writes()).toEqual([
    'PUT ui.title_art ?scope=profile_device false',
    'PUT ui.title_art ?scope=profile false',
  ]);

  // Use the server's default: both values go, the row goes and the focus is on the first row.
  await page.keyboard.press('ArrowDown');
  const reset = page.getByTestId('settings-title-art-reset');
  await expect(reset).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reset).toHaveCount(0);
  await expect(note).toHaveText('Es gilt der Standard des Servers (An).');
  await expect(titleArt.getByRole('radio', { name: 'An' })).toBeFocused();
  expect(writes().slice(2)).toEqual([
    'DELETE ui.title_art ?scope=profile_device',
    'DELETE ui.title_art ?scope=profile',
  ]);

  // The date format: Year-month-day, written for the profile, and the preview follows.
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowDown');
  const dateFormat = page.getByTestId('settings-date-format');
  await expect(dateFormat.getByRole('radio', { name: 'Wie der Fernseher' })).toBeFocused();
  // The preview stands in this row, so it is on screen while the row has the focus.
  await expect(page.getByTestId('settings-datetime-preview')).toBeInViewport();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(dateFormat.getByRole('radio', { name: 'YYYY-MM-DD' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-datetime-preview')).toHaveText(
    /^Vorschau: \d{4}-\d{2}-\d{2} · /,
  );
  expect(writes().slice(4)).toEqual(['PUT ui.date_format ?scope=profile YYYY-MM-DD']);

  // Back to the list, Back to Home; the series' episode list writes its air dates that way.
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible();
  await page.getByRole('button', { name: /A Show/ }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await expect(page.getByTestId('episode-meta').first()).toContainText('2008-01-20');
});

/** Signs in to the fake server with the keys and opens the settings from the avatar menu. */
async function openSettingsFromHome(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
}

test('Settings: the Connection section measures the speed for 3 s of a 10 s download, saves the result for this TV and shows what the server stored', async ({
  page,
}) => {
  // The download runs 10 s, the save and the read after it a moment more.
  test.setTimeout(60_000);
  const { origin, seen } = await startFakeSilo({ series: true, seasons: 1, speedTest: true });
  await openSettingsFromHome(page, origin);

  // Down over Wiedergabe, Sprache & Untertitel, Darstellung and Start & Mediatheken; OK selects.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Verbindung' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  const button = page.getByTestId('settings-speed-test');
  await expect(button).toBeFocused();
  await expect(button).toHaveText('Geschwindigkeit testen');
  await expect(page.getByTestId('settings-speed-reading')).toHaveText('Noch nicht gemessen');
  await expect(page.getByTestId('settings-speed-auto')).toHaveText(
    'Auto spielt Videos bis 8 Mbps, ohne sie umzuwandeln.',
  );

  await page.keyboard.press('Enter');
  await expect(button).toHaveText('Teste …');
  await expect(button).toHaveAttribute('aria-disabled', 'true');
  // A second OK while it runs does nothing.
  await page.keyboard.press('Enter');
  const results = () => seen.filter((e) => e.path === '/api/v2/playback/bandwidth-probe/results');
  await expect.poll(() => results().length, { timeout: 30_000 }).toBe(1);
  expect(seen.filter((e) => e.path === '/api/v2/playback/bandwidth-probe')).toHaveLength(1);
  const probe = seen.find((e) => e.path === '/api/v2/playback/bandwidth-probe')!;
  expect(probe.search).toBe('?size=1000000000');
  const body = JSON.parse(results()[0]!.body) as Record<string, unknown>;
  expect(body).toMatchObject({
    manual: true,
    transport: 'other',
    duration_ms: 3000,
    lower_bound: false,
    connection_receipt: 'e2e-receipt',
  });
  // The fake streams 64 kB every 50 ms, about 10 486 kbit/s.
  expect(body.kbps as number).toBeGreaterThan(10_486 * 0.75);
  expect(body.kbps as number).toBeLessThan(10_486 * 1.25);
  expect(body.bytes as number).toBeGreaterThan(0);

  await expect(button).toHaveText('Geschwindigkeit testen');
  await expect(page.getByTestId('settings-speed-reading')).toHaveText(
    /^\d+(,\d)? Mbps · gemessen gerade eben über diese Verbindung$/,
  );
  await expect(page.getByTestId('settings-speed-status')).toHaveCount(0);
});

test('Settings: Down over the sections changes nothing on the right, OK shows the section, Right enters its rows and Left returns to it', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, seasons: 1, homeLibraries: true });
  await openSettingsFromHome(page, origin);
  const entry = (name: string) => page.getByRole('button', { name, exact: true });
  const heading = (name: string) => page.getByRole('heading', { level: 2, name, exact: true });
  const libraryReads = () =>
    seen.filter((e) => e.path === '/api/v2/user/libraries' && e.search.includes('include_hidden'));
  await expect(entry('Wiedergabe')).toBeFocused();
  await expect(page.getByTestId('settings-pane-playback')).toBeVisible();
  // Every change of the right pane from here on, whatever it is and however short.
  await page.evaluate(`
    window.__paneChanges = 0;
    new MutationObserver((changes) => { window.__paneChanges += changes.length; })
      .observe(document.querySelector('.settings-pane'),
        { childList: true, subtree: true, attributes: true, characterData: true });
  `);

  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(entry('Start & Mediatheken')).toBeFocused();
  await expect(entry('Wiedergabe')).toHaveAttribute('aria-current', 'page');
  await expect(entry('Start & Mediatheken')).not.toHaveAttribute('aria-current');
  await expect(heading('Wiedergabe')).toBeVisible();
  expect(await page.evaluate('window.__paneChanges')).toBe(0);
  expect(libraryReads()).toHaveLength(0);

  await page.keyboard.press('Enter');
  await expect(heading('Start & Mediatheken')).toBeVisible();
  await expect(heading('Wiedergabe')).toHaveCount(0);
  await expect(entry('Start & Mediatheken')).toHaveAttribute('aria-current', 'page');
  await expect(entry('Wiedergabe')).not.toHaveAttribute('aria-current');
  await expect(entry('Start & Mediatheken')).toBeFocused();
  await expect.poll(() => libraryReads().length).toBe(1);

  // One press lands on the first row's marked pill, not on its neighbour.
  await page.keyboard.press('ArrowRight');
  const mode = page.getByTestId('settings-next-up-mode');
  await expect(mode.getByRole('radio', { name: 'Bei „Weiterschauen“' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(entry('Start & Mediatheken')).toBeFocused();

  // From another section Right enters the same rows, and Left returns to the selected one.
  await page.keyboard.press('ArrowUp');
  await expect(entry('Darstellung')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('settings-pane-home').locator(':focus')).toHaveCount(1);
  await page.keyboard.press('ArrowLeft');
  await expect(entry('Start & Mediatheken')).toBeFocused();
});

test('Settings: a speed test the server refuses with 429 says when to try again, and the line goes', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { origin, seen } = await startFakeSilo({ series: true, seasons: 1, speedTest: 'limited' });
  await openSettingsFromHome(page, origin);
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Verbindung' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const status = page.getByTestId('settings-speed-status');
  await expect(status).toHaveText('Versuch es in 5 Sekunden noch einmal.');
  await expect(page.getByTestId('settings-speed-test')).toHaveText('Geschwindigkeit testen');
  await expect(status).toHaveCount(0, { timeout: 10_000 });
  expect(seen.filter((e) => e.path === '/api/v2/playback/bandwidth-probe/results')).toHaveLength(0);
});

test('Settings: the Home & Libraries section writes the Home preferences and goes back to the default, and hiding and ordering libraries reaches the Movies tab', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, seasons: 1, homeLibraries: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();

  const writes = () =>
    seen
      .filter(
        (e) =>
          (e.method === 'PUT' || e.method === 'DELETE') &&
          e.path.startsWith('/api/v2/settings/values/'),
      )
      .map(
        (e) =>
          `${e.method} ${e.path.replace('/api/v2/settings/values/', '')} ${e.search}${
            e.method === 'PUT'
              ? ` ${JSON.stringify((JSON.parse(e.body) as { value: unknown }).value)}`
              : ''
          }`,
      );
  const focusKey = () => page.locator(':focus').getAttribute('data-focus-key');

  // Down over Wiedergabe, Sprache & Untertitel and Darstellung to Start & Mediatheken; OK selects.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Start & Mediatheken' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  const mode = page.getByTestId('settings-next-up-mode');
  const modeNote = page.getByTestId('settings-next-up-mode-notice');
  await expect(mode.getByRole('radio', { name: 'Bei „Weiterschauen“' })).toBeFocused();
  await expect(modeNote).toHaveText('Es gilt der Standard des Servers (Bei „Weiterschauen“).');
  await expect(page.getByTestId('settings-next-up-mode-reset')).toHaveCount(0);

  // Separate row: written for the profile, the note goes and the reset row appears.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-next-up-mode-reset')).toBeVisible();
  await expect(modeNote).toHaveCount(0);
  await expect(mode.getByRole('radio', { name: 'Eigene Reihe' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(writes()).toEqual(['PUT ui.next_up_mode ?scope=profile "separate"']);

  // Use the server's default: the value goes, the row goes and the focus is on the setting's row.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('settings-next-up-mode-reset')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-next-up-mode-reset')).toHaveCount(0);
  await expect(modeNote).toHaveText('Es gilt der Standard des Servers (Bei „Weiterschauen“).');
  await expect(mode.locator(':focus')).toHaveCount(1);
  expect(writes().slice(1)).toEqual(['DELETE ui.next_up_mode ?scope=profile']);

  // Down over the other two Home rows reaches the libraries; the first row of that group is the summary.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  // Nothing is hidden: the row is entered on Hide all, the button that does something.
  expect(await focusKey()).toBe('settings-libraries-all-hide');
  await expect(page.getByTestId('settings-libraries-summary')).toHaveText(
    '3 von 3 Mediatheken sichtbar',
  );

  // Hide the second movie library.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  expect(await focusKey()).toBe('settings-library-2-show');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-library-2-state')).toHaveText('Ausgeblendet');
  await expect(page.getByTestId('settings-libraries-summary')).toHaveText(
    '2 von 3 Mediatheken sichtbar',
  );
  expect(writes().slice(2)).toEqual(['PUT ui.disabled_library_ids ?scope=profile [2]']);

  // Move the first movie library down: all ids in the new order, and the focus stays on its Down button.
  await page.keyboard.press('ArrowUp');
  expect(await focusKey()).toBe('settings-library-1-show');
  // Up is passed over: the first library cannot move up.
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowRight');
  expect(await focusKey()).toBe('settings-library-1-down');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings-library-1')).toBeVisible();
  await expect
    .poll(() =>
      page
        .locator('[data-testid^="settings-library-"][role="group"]')
        .evaluateAll((groups) => groups.map((group) => group.getAttribute('data-testid'))),
    )
    .toEqual(['settings-library-2', 'settings-library-1', 'settings-library-3']);
  await expect(page.locator('[data-focus-key="settings-library-1-down"]')).toBeFocused();
  expect(writes().slice(3)).toEqual(['PUT ui.library_order ?scope=profile [2,1,3]']);

  // Leave the settings; the Movies tab offers only the library that is shown (and reads only it).
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible();
  await page.getByRole('button', { name: 'Filme', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('library-screen')).toBeVisible();
  await expect(page.getByTestId('row-title').first()).toBeVisible();
  await expect(page.getByTestId('library-pills')).toHaveCount(0);
  const asked = seen.map((e) => e.path);
  expect(asked).toContain('/api/v2/library/1/sections');
  expect(asked).not.toContain('/api/v2/library/2/sections');
  // The list of the settings asked for the hidden libraries too; the app's own list did not.
  const lists = seen.filter((e) => e.path === '/api/v2/user/libraries').map((e) => e.search);
  expect(lists).toContain('?include_hidden=true');
  expect(lists).toContain('');
});

test('Home: OK on a Continue Watching episode opens its page, OK there resumes, Back returns step by step; the Play key plays the card at once', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // OK opens the episode's page (like the web's card), it does not play.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  expect(seen.some((e) => e.path === '/api/v2/watch/e9')).toBe(false);
  // The primary button has the focus; OK offers the saved position, OK again resumes 7 s before it.
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Bei 10:00 fortsetzen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect
    .poll(() => {
      const start = seen.find((e) => e.path === '/api/v2/playback/start');
      return start ? (JSON.parse(start.body) as { start_position?: number }).start_position : null;
    })
    .toBe(593);
  // Back from the player: the episode's page; Back again: Home on the card.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // The Play key on the card starts the player at once, without a page and without asking.
  const starts = () => seen.filter((e) => e.path === '/api/v2/playback/start').length;
  const before = starts();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('resume-prompt')).toHaveCount(0);
  await expect.poll(starts).toBe(before + 1);
  const last = seen.filter((e) => e.path === '/api/v2/playback/start').pop();
  expect(JSON.parse(last?.body ?? '{}')).toMatchObject({ start_position: 593 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
});

test('Home: the Play key on a movie card and on a series card with a target episode plays them, and Back returns to the card', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // The series' target episode (e11) plays; the series page is never opened.
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/e11')).toBe(true);
  expect(seen.some((e) => e.path === '/api/v2/catalog/items/s1')).toBe(false);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();

  // A movie of the same row plays itself.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/m1')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
});

test('Season page to episode 1, then Weitere Folgen to episodes 2 and 3: Back leaves the walk at once, onto the last episode of the season page, then the season card', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, episodeCount: 3 });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.1');

  // Down to the current card of the row (past the pills), then on to episode 2 and episode 3.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');
  await expect(page.getByRole('button', { name: /Episode 1.2/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Episode 1.3/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.3');

  // One Back: the season page, on the card of the last episode viewed.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: /Episode 1.3/ })).toBeFocused();
  // Another Back: the series page, on the season's card.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
});

/** Home, signed in, with the cards' states on the server and the focus on its first card. */
async function toHomeCard(page: Page, options: FakeOptions = {}) {
  const fake = await startFakeSilo({ cardStates: true, ...options });
  await page.goto(`${distIndexUrl}?server=${fake.origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const card = page
    .getByTestId('row-continue_watching')
    .getByRole('button', { name: /Second Title/ });
  await expect(card).toBeFocused();
  return { ...fake, card };
}

test('Home: OK held on a card opens its menu, the held key chooses nothing, and marking it watched shows on the card', async ({
  page,
}) => {
  const { seen } = await toHomeCard(page);
  await page.keyboard.press('ArrowDown');
  const card = page.getByRole('button', { name: /First Title/ });
  await expect(card).toBeFocused();
  await expect(card.getByTestId('watch-status-done')).toHaveCount(0);

  await page.keyboard.down('Enter');
  const menu = page.getByTestId('card-menu');
  await expect(menu).toContainText('First Title');
  await expect(menu.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  // Still down: a second `down` of the same key is a repeat, like the remote's. It would press Play.
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(menu.getByRole('button', { name: 'Abspielen' })).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('button', { name: 'Als gesehen markieren' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('notice')).toHaveText('Als gesehen markiert');
  await expect(card.getByTestId('watch-status-done')).toBeVisible();
  await expect(card).toBeFocused();
  expect(seen.some((e) => e.method === 'POST' && e.path === '/api/v2/watched/m1')).toBe(true);
  // The arrow keys go on from the card.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Third Title/ })).toBeFocused();
});

test('Home: the menu of a Continue Watching card resumes it without asking, and Back lands on the card', async ({
  page,
}) => {
  const { seen, card } = await toHomeCard(page);
  await page.keyboard.down('Enter');
  await expect(page.getByRole('button', { name: 'Fortsetzen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/playback/start')).toBe(true);
  const start = seen.find((e) => e.path === '/api/v2/playback/start');
  // 22:30, minus the default rewind of 7 s.
  expect(JSON.parse(start?.body ?? '{}')).toMatchObject({ start_position: 1343 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(card).toBeFocused();
});

test('series page: OK held on an episode opens its menu; marked watched it shows the check, and Play starts that episode', async ({
  page,
}) => {
  // One season: the series page lists its episodes itself.
  const { seen } = await toHomeCard(page, { series: true, seasons: 1 });
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const card = page.getByRole('button', { name: /Episode 1.2/ });
  await expect(card).toBeFocused();

  await page.keyboard.down('Enter');
  const menu = page.getByRole('dialog', { name: 'S01F02 · Episode 1.2' });
  await expect(menu.getByRole('button', { name: 'Abspielen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('button', { name: 'Als gesehen markieren' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('notice')).toHaveText('Als gesehen markiert');
  await expect(card.getByTestId('episode-watched')).toBeVisible();
  await expect(page.getByTestId('episode-watched')).toHaveCount(1);
  await expect(card).toBeFocused();
  expect(seen.some((e) => e.method === 'POST' && e.path === '/api/v2/watched/e12')).toBe(true);

  await page.keyboard.down('Enter');
  await expect(menu.getByRole('button', { name: 'Abspielen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  expect(seen.some((e) => e.path.startsWith('/api/v2/watch/'))).toBe(false);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/watch/e12')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(card).toBeFocused();
});

test('series page: an episode in progress goes on at its position without asking, from its menu, with the Play key and with the play disc', async ({
  page,
}) => {
  const { seen } = await toHomeCard(page, { series: true, seasons: 1, episodeInProgress: true });
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  const card = page.getByRole('button', { name: /Episode 1.2/ });
  await expect(card).toBeFocused();

  const starts = () => seen.filter((e) => e.path === '/api/v2/playback/start');
  /** The player is on the picture, from 22:30 minus the default rewind of 7 s; Back leaves it. */
  const resumedAndBack = async (count: number) => {
    await expect(page.getByTestId('player')).toBeVisible();
    await expect.poll(() => starts().length).toBe(count);
    await expect(page.getByTestId('resume-prompt')).toHaveCount(0);
    expect(JSON.parse(starts()[count - 1]?.body ?? '{}')).toMatchObject({ start_position: 1343 });
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('episode-grid')).toBeVisible();
    await expect(card).toBeFocused();
  };
  await page.keyboard.down('Enter');
  await expect(page.getByRole('button', { name: 'Fortsetzen', exact: true })).toBeFocused();
  await page.keyboard.up('Enter');
  await page.keyboard.press('Enter');
  await resumedAndBack(1);
  await pressPlayKey(page);
  await resumedAndBack(2);
  // Waits until the card stands still, and leaves the pointer on its picture's middle.
  await card.locator('.card-art').hover();
  await card.getByTestId('card-play').click();
  await resumedAndBack(3);
});

/** Removes the focused Continue Watching card with the last entry of its menu. */
async function removeCard(page: Page) {
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('card-menu')).toBeVisible();
  await page.keyboard.up('Enter');
  // The last of eight entries, the longest menu there is: seen without scrolling, or the pointer
  // could not get to it.
  const remove = page.getByRole('button', { name: 'Aus „Weiterschauen“ entfernen' });
  await expect(remove).toBeInViewport({ ratio: 1 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowDown');
  await expect(remove).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Aus „Weiterschauen“ entfernt' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rückgängig' })).toBeFocused();
  // It was the only card of its row: the row goes with it.
  await expect(page.getByTestId('row-continue_watching')).toHaveCount(0);
}
const dismissals = (seen: { method: string; path: string }[]) =>
  seen.filter((e) => e.path.includes('/dismissals/')).map((e) => `${e.method} ${e.path}`);

test('Home: a card removed with its menu comes back with Undo and has the focus again', async ({
  page,
}) => {
  const { seen, card } = await toHomeCard(page);
  await removeCard(page);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('notice')).toHaveCount(0);
  await expect(card).toBeFocused();
  expect(dismissals(seen)).toEqual([
    'PUT /api/v2/home/dismissals/continue_watching/m2',
    'DELETE /api/v2/home/dismissals/continue_watching/m2',
  ]);
  // The arrow keys go on from the card.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
});

test('Home: a removed card stays away when the notice runs out, and the next row has the focus', async ({
  page,
}) => {
  const { seen } = await toHomeCard(page);
  await removeCard(page);
  await expect(page.getByTestId('notice')).toHaveCount(0, { timeout: 10_000 });
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await expect(page.getByTestId('row-continue_watching')).toHaveCount(0);
  expect(dismissals(seen)).toEqual(['PUT /api/v2/home/dismissals/continue_watching/m2']);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Third Title/ })).toBeFocused();
});

test('Home: the pointer held on a card opens its menu, the release chooses nothing, and a click on an entry does', async ({
  page,
}) => {
  // The arrow key has scrolled the row into view; the pointer scrolls nothing.
  const { seen, card } = await toHomeCard(page);
  // Waits until the card stands still and does nothing else: the page slides to the row first.
  await card.hover({ trial: true });

  const box = (await card.boundingBox())!;
  const at = { x: box.x + box.width / 2, y: box.y + box.height / 3 };
  await page.mouse.move(at.x, at.y - 40);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await page.mouse.down();
  const menu = page.getByTestId('card-menu');
  await expect(menu).toContainText('Second Title');
  await page.mouse.up();
  // Longer than a click needs to choose an entry or to open the card's page.
  await page.waitForTimeout(300);
  await expect(menu).toBeVisible();

  await menu.getByRole('button', { name: 'Als gesehen markieren' }).click();
  await expect(menu).toHaveCount(0);
  await expect(page.getByTestId('notice')).toHaveText('Als gesehen markiert');
  await expect(card).toBeFocused();
  expect(seen.some((e) => e.method === 'POST' && e.path === '/api/v2/watched/m2')).toBe(true);
});

/** Home with the pointer beside the centre of the first card's picture, and where that centre is. */
async function toPointedCard(page: Page) {
  const { seen, card } = await toHomeCard(page);
  // Waits until the card stands still, and leaves the pointer on it: off the card again, the disc goes.
  await card.hover({ trial: true });
  const art = (await card.locator('.card-art').boundingBox())!;
  const centre = { x: art.x + art.width / 2, y: art.y + art.height / 2 };
  await page.mouse.move(art.x + 30, art.y - 30);
  await expect(page.getByTestId('card-play')).toHaveCount(0);
  await expect(card).toBeFocused();
  const beside = { x: art.x + 30, y: centre.y };
  await page.mouse.move(beside.x, beside.y - 20);
  await page.mouse.move(beside.x, beside.y, { steps: 4 });
  await expect(card.getByTestId('card-play')).toBeVisible();
  return { seen, card, centre, beside };
}

test('Home: under the pointer a card shows the play disc, and a click on it resumes without asking', async ({
  page,
}) => {
  const { seen, card, centre } = await toPointedCard(page);
  await expect(page.getByTestId('card-play')).toHaveCount(1);
  await page.mouse.move(centre.x, centre.y, { steps: 4 });
  await page.mouse.click(centre.x, centre.y);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('resume-prompt')).toHaveCount(0);
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/playback/start')).toBe(true);
  const start = seen.find((e) => e.path === '/api/v2/playback/start');
  // 22:30, minus the default rewind of 7 s: where the Play key and the menu resume it, too.
  expect(JSON.parse(start?.body ?? '{}')).toMatchObject({ start_position: 1343 });
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(card).toBeFocused();
  await expect(page.getByTestId('card-play')).toHaveCount(0);
});

test('Home: a click beside the play disc opens the page and plays nothing', async ({ page }) => {
  const { seen, beside } = await toPointedCard(page);
  await page.mouse.click(beside.x, beside.y);
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByTestId('player')).toHaveCount(0);
  expect(seen.some((e) => e.path === '/api/v2/playback/start')).toBe(false);
});

test('Home: a key press takes the play disc away, and only a moving pointer brings one back', async ({
  page,
}) => {
  const { beside } = await toPointedCard(page);
  // Down slides the next row under the resting pointer.
  await page.keyboard.press('ArrowDown');
  const next = page.getByRole('button', { name: /First Title/ });
  await expect(next).toBeFocused();
  await expect(page.getByTestId('card-play')).toHaveCount(0);
  await page.waitForTimeout(700);
  await expect(page.getByTestId('card-play')).toHaveCount(0);
  await expect(next).toBeFocused();
  await page.mouse.move(beside.x + 4, beside.y, { steps: 2 });
  await expect(page.getByTestId('card-play')).toHaveCount(1);
});

test('Home: a sibling hop from a Continue Watching episode replaces its page, and Back lands on Home on the original card', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');

  // Down to the row (its first card: the page's own episode is not in the season's list).
  const first = page.getByRole('button', { name: /Episode 1.1/ });
  for (let i = 0; i < 4; i += 1) {
    if (await first.evaluate('el => el === document.activeElement')) break;
    await page.keyboard.press('ArrowDown');
  }
  await expect(first).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.2');

  // Home does not show that episode, so its focus stays where it was.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
});

test('Movies: Browse filtered by watch state with the remote; an older server shows no Status section', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const posters = page.getByTestId('card-title');
  await expect(posters).toHaveCount(6);

  // Filter, then Status (the third facet): "Gesehen" is one choice; Back leaves it, Back applies.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Status/ })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Status/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: 'Alle', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'Gesehen', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: 'Gesehen', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Status/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await expect(page.getByTestId('filter-count')).toHaveText('1');
  // The grid shows the server's answer: the watched titles.
  await expect(posters).toHaveText(['Alpha Title', 'First Title', 'Third Title']);
  const sent = seen.filter((e) => e.path === '/api/v2/catalog' && e.search.includes('watched'));
  const last = new URLSearchParams(sent[sent.length - 1]?.search ?? '');
  expect(JSON.parse(last.get('groups') ?? '[]')).toEqual([
    { match: 'any', rules: [{ field: 'watched', op: 'is', value: true }] },
  ]);
});

test('Movies: a server that answers the watch-rule probe with 422 shows no Status section', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ noWatchRules: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title')).toHaveCount(6);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Altersfreigabe/ })).toBeVisible();
  expect(seen.some((e) => e.path === '/api/v2/catalog' && e.search.includes('watched'))).toBe(true);
  await expect(page.getByRole('button', { name: /^Status/ })).toHaveCount(0);
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('Movies: Browse filtered by two content ratings with the remote, then Back to the grid', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const posters = page.getByTestId('card-title');
  await expect(posters).toHaveCount(6);

  // Filter, then Altersfreigabe (the fourth facet, after the Status section the probe let in): two values; Back leaves the values, Back applies.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await expect(page.getByRole('button', { name: /^Status/ })).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /^Altersfreigabe/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'FSK 12' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'FSK 16' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('menuitemcheckbox', { name: 'FSK 18' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Altersfreigabe/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await expect(page.getByTestId('filter-count')).toHaveText('1');
  // The grid shows the server's answer: the titles rated FSK 16 or FSK 18.
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  const rated = seen.filter(
    (e) => e.path === '/api/v2/catalog' && e.search.includes('content_rating='),
  );
  const params = new URLSearchParams(rated[rated.length - 1]?.search ?? '');
  expect(params.getAll('content_rating')).toEqual(['FSK 16', 'FSK 18']);
  // Back closed the panel onto the Filter pill; the grid is one Down away.
  await expect(page.getByRole('button', { name: /^Filter/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Fourth Title/ })).toBeFocused();
});

/** Walks to a control that opens an overlay and returns it with the overlay's first focused entry. */
const OVERLAYS: Record<string, (page: Page) => Promise<{ opener: Locator; entry: Locator }>> = {
  'the More menu of a page': async (page) => {
    await openSecondTitle(page, (await startFakeSilo()).origin);
    await expect(page.getByTestId('detail-primary')).toBeFocused();
    for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
    return {
      opener: page.getByRole('button', { name: 'Weitere Aktionen' }),
      entry: page.getByTestId('more-menu').getByRole('button').first(),
    };
  },
  'the avatar menu': async (page) => {
    await openHome(page, {});
    for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
    return {
      opener: page.getByRole('button', { name: /Profilmenü für/ }),
      entry: page.getByRole('menuitem', { name: 'Profil wechseln' }),
    };
  },
  'the sort list': async (page) => {
    await openHome(page, {});
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('browse')).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowRight');
    return {
      opener: page.getByRole('button', { name: 'Sortierung · Titel' }),
      entry: page.getByRole('menuitemradio', { name: /^Titel/ }),
    };
  },
  'a choice of the settings': async (page) => {
    await openSettingsFromHome(
      page,
      (await startFakeSilo({ rewatch: true, subtitles: true })).origin,
    );
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    return {
      opener: page.getByTestId('settings-bitrate'),
      entry: page.getByRole('radio', { name: 'Kein Limit' }),
    };
  },
};

for (const [name, walk] of Object.entries(OVERLAYS)) {
  test(`OK held on the control that opens it presses nothing in ${name}, and a new press does`, async ({
    page,
  }) => {
    const { opener, entry } = await walk(page);
    await expect(opener).toBeFocused();
    await page.keyboard.down('Enter');
    await expect(entry).toBeFocused();
    // Still down: every further `down` of the same key is a repeat, like the remote's.
    for (let i = 0; i < 5; i += 1) {
      await page.keyboard.down('Enter');
      await page.waitForTimeout(60);
      await expect(entry).toBeFocused();
    }
    await page.keyboard.up('Enter');
    await page.waitForTimeout(100);
    await expect(entry).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(entry).toHaveCount(0);
  });
}

test('Browse: the focus stays on Filter and on Sort after their lists were closed with Back', async ({
  page,
}) => {
  // The navigation library restores the focus of a group 300 ms after an element left it.
  const RESTORE_PASSED_MS = 500;
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();

  const sort = page.getByRole('button', { name: 'Sortierung · Titel' });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(sort).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sort-list')).toHaveCount(0);
  await page.waitForTimeout(RESTORE_PASSED_MS);
  await expect(sort).toBeFocused();

  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await page.keyboard.press('ArrowRight');
  await expect(filter).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await page.waitForTimeout(RESTORE_PASSED_MS);
  await expect(filter).toBeFocused();
});

test('Movies: Browse sorted by year, filtered by genre, a letter jump, a detail and Back to the same poster; Series: Collections', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ seriesLibrary: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();

  // Movies: OK on the tab shows it at once; Down reaches the sub-view pills (Recommended is open).
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  // Right onto Browse and OK: the library's titles, A to Z.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const posters = page.getByTestId('card-title');
  await expect(posters).toHaveText([
    'Alpha Title',
    'First Title',
    'Fourth Title',
    'Second Title',
    'Seventh Title',
    'Third Title',
  ]);

  // Sort by year: the list marks the current sort; Year starts with the newest.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toBeFocused();
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: /^Jahr/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Sortierung · Jahr' })).toBeFocused();
  await expect(posters).toHaveText([
    'Second Title',
    'Third Title',
    'First Title',
    'Fourth Title',
    'Seventh Title',
    'Alpha Title',
  ]);
  expect(seen.some((e) => e.path === '/api/v2/catalog' && e.search.includes('sort=-year'))).toBe(
    true,
  );

  // Filter by genre: the facet's values are checkboxes; Back leaves them, Back again applies.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('filter-panel')).toHaveCount(0);
  await expect(page.getByTestId('filter-count')).toHaveText('1');
  await expect(posters).toHaveText(['Second Title', 'Fourth Title', 'Seventh Title']);
  const filtered = seen.filter((e) => e.path === '/api/v2/catalog' && e.search.includes('groups='));
  expect(decodeURIComponent(filtered[filtered.length - 1]?.search ?? '')).toContain('"Action"');

  // The alphabet rail only exists in title order: back to Title (the sort pill is a Left away).
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Sortierung · Jahr' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemradio', { name: /^Jahr/ })).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('menuitemradio', { name: /^Titel/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  // Only F and S have titles now. The rail's letters come with the filtered list's own answer;
  // until they do, no letter is a target and Right has nowhere to go.
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Springe zu B' })).toBeDisabled();
  // Right from the last poster reaches the rail.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Fourth Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Seventh Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate(`document.activeElement?.getAttribute('aria-label')`))
    .toMatch(/^Springe zu /);
  for (let i = 0; i < 30; i += 1) {
    const label = await page.evaluate(`document.activeElement?.getAttribute('aria-label')`);
    if (label === 'Springe zu S') break;
    await page.keyboard.press('ArrowDown');
  }
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Springe zu B' })).toBeDisabled();
  // OK jumps to S and leaves the list whole; the focus stays on the rail. Left enters the grid.
  await page.keyboard.press('Enter');
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Springe zu S' })).toHaveAttribute(
    'aria-current',
    'true',
  );
  expect(seen.some((e) => e.path === '/api/v2/catalog' && e.search.includes('name_prefix'))).toBe(
    false,
  );
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();

  // Open a title; Back returns to the same poster with the same sort and filter.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await expect(posters).toHaveText(['Fourth Title', 'Second Title', 'Seventh Title']);
  await expect(page.getByTestId('filter-count')).toHaveText('1');

  // Back from the poster: the sub-view pills, then the tab bar.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();

  // Series: the Collections view lists the library's collections; OK opens one as a page.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Sammlungen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('card-title')).toHaveText(['Space Saga']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Space Saga/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('collection-title')).toHaveText('Space Saga');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  // Back: the collection's poster has the focus again.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('collections')).toBeVisible();
  await expect(page.getByRole('button', { name: /Space Saga/ })).toBeFocused();
});

test('profiles: picker with a PIN profile, create a kids profile, choose it, open it automatically on the next start', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    profiles: [
      { id: 'profile-1', name: 'Alex', has_pin: false, is_primary: true, is_child: false },
      { id: 'profile-2', name: 'Sam', has_pin: true, is_primary: false, is_child: false },
    ],
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Verbinden' })).toBeFocused();
  await page.keyboard.press('Enter');

  // The picker has both profiles, a lock on the PIN profile, and the Add profile tile last.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wer schaut?');
  const alex = page.getByRole('button', { name: /Alex/ });
  const sam = page.getByRole('button', { name: /Sam/ });
  await expect(alex).toBeFocused();
  await expect(alex).toHaveClass(/is-focused/);
  await expect(sam.getByTestId('lock-badge')).toBeVisible();
  await expect(alex.getByTestId('lock-badge')).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(sam).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const add = page.getByRole('button', { name: 'Profil hinzufügen' });
  await expect(add).toBeFocused();

  // New profile: a name, a kids profile, Save with the keyboard only.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Neues Profil');
  await expect(page.getByLabel('Profilname')).toBeFocused();
  await page.keyboard.type('Mia');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel(/^PIN/)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  const kids = page.getByRole('switch', { name: /Kinderprofil/ });
  await expect(kids).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(kids).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Profil erstellen' })).toBeFocused();
  await page.keyboard.press('Enter');

  // Back on the picker: Mia is there with a Kids badge and has the focus.
  const mia = page.getByRole('button', { name: /Mia/ });
  await expect(mia).toBeFocused();
  await expect(mia.getByTestId('kids-badge')).toHaveText('Kinder');
  const created = seen.find((e) => e.method === 'POST' && e.path === '/api/v2/profiles');
  expect(created?.profileId).toBe('profile-1');
  expect(JSON.parse(created?.body ?? '{}')).toEqual({ name: 'Mia', is_child: true });

  // Choose her: the first pick asks whether to open her automatically; Yes.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('launch-offer')).toContainText(
    'Mia nächstes Mal automatisch öffnen?',
  );
  await expect(page.getByRole('button', { name: 'Ja' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('launch-offer')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();

  // A kids profile has no Switch server and no Sign out in the avatar menu.
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Profilmenü für Mia' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Profil wechseln' })).toBeFocused();
  await expect(page.getByRole('menuitem', { name: /Profil beim Start/ })).toContainText(
    'Automatisch',
  );
  await expect(page.getByRole('menuitem', { name: 'Server wechseln' })).toHaveCount(0);
  await expect(page.getByRole('menuitem', { name: 'Abmelden' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  // The next start (no server in the launch parameters) opens Mia without the picker.
  await page.goto(distIndexUrl);
  await expect(page.getByTestId('server-name')).toHaveText('E2E Silo', { timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Profilmenü für Mia' })).toBeVisible();
  await expect(page.getByTestId('profile-list')).toHaveCount(0);
  // Home's request of this start may still be on its way when the avatar shows: wait for it.
  await expect
    .poll(() => {
      const homes = seen.filter((e) => e.path === '/api/v2/home/sections');
      return homes[homes.length - 1]?.profileId;
    })
    .toBe('profile-3');
});

test('profiles: a PIN proof the server no longer accepts leads back to the picker, and the PIN opens Home again', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    profiles: [
      { id: 'profile-1', name: 'Alex', has_pin: false, is_primary: true, is_child: false },
      { id: 'profile-2', name: 'Sam', has_pin: true, is_primary: false, is_child: false },
    ],
    rejectProfileTokenOnce: true,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Verbinden' })).toBeFocused();
  await page.keyboard.press('Enter');

  // Enters Sam's PIN with the keyboard: the digits, then OK on the pad.
  const enterPin = async () => {
    await expect(page.getByTestId('pin-entry')).toBeVisible();
    await expect(page.getByRole('button', { name: '1', exact: true })).toBeFocused();
    await page.keyboard.type('1234');
    await expect(page.getByTestId('pin-dots')).toHaveText('••••');
    for (const name of ['4', '7', 'Löschen']) {
      await page.keyboard.press('ArrowDown');
      await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
    }
    for (const name of ['0', 'OK']) {
      await page.keyboard.press('ArrowRight');
      await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
    }
    await page.keyboard.press('Enter');
  };

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wer schaut?');
  const sam = page.getByRole('button', { name: /Sam/ });
  await expect(page.getByRole('button', { name: /Alex/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sam).toBeFocused();
  await page.keyboard.press('Enter');
  await enterPin();

  // Home's first request carries the proof and is refused: the picker is back, and Sam is asked again.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wer schaut?');
  await expect(page.getByRole('button', { name: /Sam/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await enterPin();
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await expect
    .poll(() => {
      const homes = seen.filter((e) => e.path === '/api/v2/home/sections');
      return homes[homes.length - 1]?.profileId;
    })
    .toBe('profile-2');
  expect(seen.filter((e) => e.path === '/api/v2/profiles/profile-2/verify-pin')).toHaveLength(2);
});

test('Back on the server screen (the root) opens the exit popup; Cancel closes it', async ({
  page,
}) => {
  await page.goto(distIndexUrl);
  await expect(page.getByTestId('server-screen')).toBeVisible();
  await expect(page.getByLabel('Serveradresse')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveText(/App beenden\?/);
  // Cancel has the focus first; the screen below no longer reacts to the pointer.
  await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  // The arrow keys cannot leave the popup.
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowUp']) {
    await page.keyboard.press(key);
    await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  }
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  for (const key of ['ArrowLeft', 'ArrowDown', 'ArrowUp']) {
    await page.keyboard.press(key);
    await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  }

  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The focus is back on the input.
  await expect(page.getByLabel('Serveradresse')).toBeFocused();

  // Back closes the popup as well.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
});

test('the sign-in is stored encrypted and survives a restart', async ({ page }) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });

  // The sealed record lands in the background; no plain session record is ever written.
  await expect
    .poll(async () => (await page.evaluate(`Object.keys(localStorage)`)) as string[])
    .toContain('chute.sealed.v1');
  const entries = (await page.evaluate(
    `Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)])`,
  )) as Array<[string, string]>;
  expect(entries.filter(([key]) => key.startsWith('chute.session.v1'))).toEqual([]);
  expect(entries.flat().join('\n')).not.toContain('-refresh');

  // A restart (without the server parameter) opens signed in: the key survived in IndexedDB.
  await page.goto(distIndexUrl);
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
});

test('a plain session record of an earlier version is adopted and its plain copy deleted', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo();
  await page.goto(distIndexUrl);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.evaluate(
    `(() => {
      const origin = ${JSON.stringify(origin)};
      localStorage.setItem(
        'chute.servers.v1',
        JSON.stringify({ v: 1, servers: [{ origin, name: 'E2E Silo', lastUsedAt: 1 }] }),
      );
      localStorage.setItem(
        'chute.session.v1.' + origin,
        JSON.stringify({ v: 2, session: { refreshToken: 'seeded-refresh', user: { id: 'user-1', username: 'viewer', role: 'user' } } }),
      );
    })()`,
  );
  await page.goto(distIndexUrl);
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  expect(seen.some((entry) => entry.path === '/api/v2/auth/refresh')).toBe(true);
  await expect
    .poll(async () => (await page.evaluate(`Object.keys(localStorage)`)) as string[])
    .not.toContain(`chute.session.v1.${origin}`);
  expect((await page.evaluate(`Object.keys(localStorage)`)) as string[]).toContain(
    'chute.sealed.v1',
  );
});

test('the Magic Remote pointer moves the focus and clicks, and the keys continue from there', async ({
  page,
}) => {
  await page.goto(distIndexUrl);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.getByRole('button', { name: 'Verbinden' }).hover();
  await expect(page.getByRole('button', { name: 'Verbinden' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
});

test('the bundled Inter font loads under file://', async ({ page }) => {
  await page.goto(distIndexUrl);
  await expect(page.getByTestId('server-screen')).toBeVisible();
  // A string, not a function: the e2e config has no DOM types.
  const result = (await page.evaluate(`(async () => {
    await document.fonts.ready;
    // Faces load on first use; ask for the four weights the design uses.
    await Promise.all(
      [400, 500, 600, 700].map((weight) => document.fonts.load(weight + ' 26px Inter', 'Aä')),
    );
    const loaded = Array.from(document.fonts)
      .filter((face) => face.family.replace(/["']/g, '') === 'Inter' && face.status === 'loaded')
      .map((face) => face.weight)
      .sort();
    return {
      check: document.fonts.check('600 26px Inter'),
      loaded,
      heading: getComputedStyle(document.querySelector('h1')).fontFamily,
    };
  })()`)) as { check: boolean; loaded: string[]; heading: string };
  expect(result.check).toBe(true);
  expect(result.loaded).toEqual(['400', '500', '600', '700']);
  expect(result.heading).toContain('Inter');
});

// The list row of a server (its Remove button's name starts with the same words).
const serverRow = (page: Page, name: string) => page.locator('button.server', { hasText: name });

// From the Home tab to the avatar (Home, Movies, Series, For you, Calendar, magnifier, avatar), then
// its menu: "Switch server" is the fourth item.
async function openServerListFromShell(page: Page) {
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Profilmenü für/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Profil wechseln' })).toBeFocused();
  // Profile at launch and Settings sit between Switch profile and Switch server.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: /Profil beim Start/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Einstellungen' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitem', { name: 'Server wechseln' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('server-list')).toBeVisible();
}

test('two servers: code sign-in on A, password sign-in on B, switching and removing, keyboard only', async ({
  page,
}) => {
  const a = await startFakeSilo({ name: 'Silo A', token: 'token-a' });
  const b = await startFakeSilo({ name: 'Silo B', token: 'token-b', code: false, password: true });
  await page.goto(distIndexUrl);

  // Add server A and sign in with a code.
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.type(a.origin);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('user-code')).toHaveText('4821 7730');
  await expect(page.getByTestId('server-name')).toHaveText('Silo A', { timeout: 10_000 });

  // Switch server: the list has A, focused; Add server is below it.
  await openServerListFromShell(page);
  await expect(serverRow(page, 'Silo A')).toBeFocused();
  await expect(page.getByTestId('server-security')).toHaveText('HTTP');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Server hinzufügen' })).toBeFocused();
  await page.keyboard.press('Enter');

  // Add server B: it has no code sign-in, so the password button is the way in and has the focus.
  await expect(page.getByLabel('Serveradresse')).toHaveValue('');
  await page.keyboard.type(b.origin);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('signin-unavailable')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mit Passwort anmelden' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('password-screen')).toBeVisible();
  await expect(page.getByLabel('Benutzername')).toBeFocused();
  await page.keyboard.type('test-viewer');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByLabel('Passwort')).toBeFocused();
  await page.keyboard.type('fake-password-0000');
  await expect(page.getByLabel('Passwort')).toHaveAttribute('type', 'password');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Anmelden' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('server-name')).toHaveText('Silo B', { timeout: 10_000 });

  // The sign-in call went to B only, with the typed values; A never saw them.
  const login = b.seen.find((entry) => entry.path === '/api/v2/auth/login');
  expect(JSON.parse(login?.body ?? '{}')).toEqual({
    username: 'test-viewer',
    password: 'fake-password-0000',
  });
  expect(a.seen.some((entry) => entry.path === '/api/v2/auth/login')).toBe(false);
  // B's catalog request carries B's token (the name shows before the titles are asked for).
  await expect
    .poll(() => b.seen.find((entry) => entry.path === '/api/v2/home/sections')?.authorization)
    .toBe('Bearer token-b');

  // Switch back to A through the list: B is current (first), A is the second row; A still has its session.
  await openServerListFromShell(page);
  await expect(serverRow(page, 'Silo B')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(serverRow(page, 'Silo A')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('server-name')).toHaveText('Silo A', { timeout: 10_000 });
  await expect
    .poll(() => {
      const homesOfA = a.seen.filter((entry) => entry.path === '/api/v2/home/sections');
      return homesOfA[homesOfA.length - 1]?.authorization;
    })
    .toBe('Bearer token-a');
  // A was not asked to sign in again: its code flow ran once.
  expect(a.seen.filter((entry) => entry.path === '/api/v2/auth/device/start')).toHaveLength(1);

  // Remove B: Right from its row reaches Remove, the dialog asks, Cancel keeps it, Remove ends it.
  await openServerListFromShell(page);
  await expect(serverRow(page, 'Silo A')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(serverRow(page, 'Silo B')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Silo B entfernen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveText(/Server entfernen\?/);
  await expect(page.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Silo B entfernen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Entfernen', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('server-list').locator('.server-row')).toHaveCount(1);
  await expect(serverRow(page, 'Silo B')).toHaveCount(0);
  // B was signed out on its server, and only B's session is gone from the storage.
  await expect
    .poll(
      () =>
        b.seen.find((entry) => entry.method === 'POST' && entry.path === '/api/v2/auth/logout')
          ?.authorization,
    )
    .toBe('Bearer token-b');
  // A is the one left: Back leaves the list for A's shell, still signed in.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('server-name')).toHaveText('Silo A');
  // B's session is gone: adding B again asks for a sign-in instead of opening its shell.
  await openServerListFromShell(page);
  await page.getByRole('button', { name: 'Server hinzufügen' }).click();
  await page.keyboard.type(b.origin);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('signin-unavailable')).toBeVisible();
});

test('player Info (blue key): two columns of readable rows, inside the safe area and above the overlay gradient', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  // The label no longer waits for the episodes (it follows the series' counts), so wait for the
  // pills and the strip before a key moves down to them.
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();

  // Blue is key code 406 on the remote; Playwright has no key name for it. It opens the overlay
  // and Info with the focus on the Info button; no separate diagnostics window exists.
  const blue =
    "document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 406, bubbles: true }))";
  await page.evaluate(blue);
  const panel = page.getByTestId('player-info');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('player-diagnostics')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Info' })).toBeFocused();

  // The probe screen's dl rules must not leak in: no 280 px grid, no break-anywhere values.
  const styles = await panel.evaluate((el) => {
    const view = el.ownerDocument.defaultView!;
    const dd = el.querySelector('dd')!;
    return {
      display: view.getComputedStyle(el).display,
      columns: view.getComputedStyle(el).gridTemplateColumns,
      wordBreak: view.getComputedStyle(dd).wordBreak,
    };
  });
  expect(styles.display).toBe('grid');
  expect(styles.columns).not.toContain('280px');
  expect(styles.wordBreak).not.toBe('break-all');

  // Two columns side by side: "now" on the left, the source file on the right.
  const columns = await panel.locator('.player-info-column').evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      return { left: box.left, right: box.right, title: el.querySelector('h2')!.textContent };
    }),
  );
  expect(columns.map((column) => column.title)).toEqual(['Jetzt', 'Quelldatei']);
  expect(columns[1]!.left).toBeGreaterThanOrEqual(columns[0]!.right);

  const rows = await panel.locator('.player-info-fact').evaluateAll((els) =>
    els.map((el) => {
      const dt = el.querySelector('dt')!.getBoundingClientRect();
      const dd = el.querySelector('dd')!.getBoundingClientRect();
      return {
        label: el.querySelector('dt')!.textContent ?? '',
        dtRight: dt.right,
        ddLeft: dd.left,
        dtTop: dt.top,
        ddTop: dd.top,
        height: el.getBoundingClientRect().height,
        fontSize: parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize),
      };
    }),
  );
  expect(rows.length).toBeGreaterThanOrEqual(10);
  for (const row of rows) {
    // Label and value sit side by side, in this order, on one compact row.
    expect(row.ddLeft, row.label).toBeGreaterThanOrEqual(row.dtRight);
    expect(Math.abs(row.ddTop - row.dtTop), row.label).toBeLessThan(10);
    expect(row.height, row.label).toBeLessThanOrEqual(31);
    expect(row.fontSize, row.label).toBeGreaterThanOrEqual(20);
  }

  // The panel lies inside the screen's safe area, below Exit, about 1100 px wide, and clear of
  // the scrubber and the button row.
  const box = (await panel.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(viewport.width * 0.05 - 1);
  expect(box.y).toBeGreaterThanOrEqual(viewport.height * 0.05 - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width * 0.95 + 1);
  expect(box.width).toBeGreaterThanOrEqual(1000);
  expect(box.width).toBeLessThanOrEqual(1100 + 1);
  const exit = (await page.getByRole('button', { name: 'Beenden' }).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(exit.y + exit.height);
  const scrubber = (await page.getByTestId('player-scrubber').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(scrubber.y);

  // The overlay fades in over 200 ms; measure colours once it is fully there.
  await expect(page.getByTestId('player-osd')).toHaveCSS('opacity', '1');
  // Nothing overflows the panel (the footer's rows included).
  expect(await panel.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

  // Above the overlay's gradient: the panel is a little see-through (78 % of #15171c over the
  // picture), so a spot inside it is at least 0.78 x (21, 23, 28); under the gradient's 88 % black
  // it would be near zero.
  const shot = await page.screenshot({
    clip: { x: box.x + 12, y: box.y + box.height - 10, width: 4, height: 4 },
  });
  const pixel = (await page.evaluate(`(async () => {
    const image = new Image();
    image.src = 'data:image/png;base64,${shot.toString('base64')}';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(1, 1, 1, 1).data);
  })()`)) as number[];
  expect(pixel[0]!).toBeGreaterThanOrEqual(14);
  expect(pixel[1]!).toBeGreaterThanOrEqual(15);
  expect(pixel[2]!).toBeGreaterThanOrEqual(18);
  expect(pixel[0]!).toBeLessThanOrEqual(30);

  // The blue key again closes it.
  await page.evaluate(blue);
  await expect(panel).toHaveCount(0);
});

async function openSeriesDetail(
  page: Page,
  tall = false,
  seasons?: number,
  titleArt?: boolean,
  spoilers?: boolean,
  posters?: boolean,
) {
  const { origin, seen } = await startFakeSilo({
    series: true,
    tall,
    seasons,
    titleArt,
    spoilers,
    posters,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  // The label no longer waits for the episodes (it follows the series' counts), so wait for the
  // seasons row (or the grid of a one-season series) before a key moves down to it.
  await expect(page.getByTestId(seasons === 1 ? 'episode-grid' : 'season-rail')).toBeVisible();
  return { seen };
}

test('detail page: a focused action pill is black on white, a focused season card shows its ring and grows', async ({
  page,
}) => {
  await openSeriesDetail(page);
  const paint = (locator: ReturnType<Page['locator']>) =>
    locator.evaluate((el) => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el);
      return { color: style.color, background: style.backgroundColor };
    });
  const white = { color: 'rgb(0, 0, 0)', background: 'rgb(255, 255, 255)' };

  // The focused action pill.
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  expect(await paint(play)).toEqual(white);

  // The focused season card: the ring is drawn and the poster has grown by 5 %.
  const ring = (card: ReturnType<Page['locator']>) =>
    card
      .locator('.card-ring')
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);
  const scale = (card: ReturnType<Page['locator']>) =>
    card.locator('.card-art').evaluate((el) => {
      const w = el.ownerDocument.defaultView!;
      return Math.round(new w.DOMMatrix(w.getComputedStyle(el).transform).a * 100);
    });
  await page.keyboard.press('ArrowDown');
  const season1 = page.getByRole('button', { name: /Staffel 1/ });
  await expect(season1).toBeFocused();
  await expect.poll(() => ring(season1)).toBe('1');
  await expect.poll(() => scale(season1)).toBe(105);

  // Another season focused: the first is back to its resting look.
  await page.keyboard.press('ArrowRight');
  const season2 = page.getByRole('button', { name: /Staffel 2/ });
  await expect(season2).toBeFocused();
  await expect.poll(() => ring(season2)).toBe('1');
  await expect.poll(() => ring(season1)).toBe('0');
  await expect.poll(() => scale(season1)).toBe(100);
});

test('detail page: the backdrop stays, the page snaps to the seasons row, the title block is narrow', async ({
  page,
}) => {
  await openSeriesDetail(page);
  const layer = page.getByTestId('detail-backdrop-layer');
  const before = await layer.boundingBox();
  expect(before).toEqual({ x: 0, y: 0, width: 1920, height: 1080 });

  // The hero's title block, beside the cover, ends inside the full-strength shade (1421 px);
  // the synopsis below runs at most 1300 px wide from the cover's left edge.
  const column = await page.locator('.detail-head').boundingBox();
  expect(column!.x + column!.width).toBeLessThanOrEqual(1421);
  const synopsis = await page.getByTestId('detail-synopsis').boundingBox();
  expect(synopsis!.width).toBeLessThanOrEqual(1300);

  // Down to the seasons: the actions are out of view, and no pill reaches into the top
  // safe-area band (54 px).
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  // The page has scrolled (400 ms) when the heading of the row sits on the safe line.
  const head = page.getByTestId('seasons-head');
  await expect.poll(async () => Math.round((await head.boundingBox())!.y)).toBe(54);
  const pills = await page
    .locator('.detail-actions .detail-pill')
    .evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect()).map((r) => [r.top, r.bottom]),
    );
  expect(pills.length).toBeGreaterThan(0);
  for (const [top, bottom] of pills) {
    expect(bottom <= 0 || top >= 54).toBe(true);
  }
  expect(Math.abs((await head.boundingBox())!.y - 54)).toBeLessThanOrEqual(2);
  expect(await layer.boundingBox()).toEqual(before);
  await expect(page.getByTestId('detail-dim')).toHaveAttribute('data-scrolled', 'true');
});

async function openMovieDetail(page: Page, size: { width: number; height: number }) {
  await page.setViewportSize(size);
  const { origin } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
}

/**
 * The cover top left, as tall as the title block beside it (from its first element's top to its
 * last element's bottom, at least 300 px, 2:3 wide), and the synopsis below both from the cover's
 * left edge. Returns the boxes.
 */
async function expectCoverBesideTitleBlock(page: Page) {
  const poster = (await page.getByTestId('detail-poster').boundingBox())!;
  const head = (await page.locator('.detail-head').boundingBox())!;
  const first = (await page.locator('.detail-head > :first-child').boundingBox())!;
  const last = (await page.locator('.detail-head > :last-child').boundingBox())!;
  const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
  const titleBlockHeight = last.y + last.height - first.y;
  expect(Math.abs(first.y - head.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.y - first.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.height - Math.max(300, titleBlockHeight))).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.width - (poster.height * 2) / 3)).toBeLessThanOrEqual(1);
  expect(Math.round(poster.x)).toBe(100);
  // 40 px between the cover and the title block.
  expect(Math.round(head.x - (poster.x + poster.width))).toBe(40);
  // The synopsis starts at the cover's left edge, below the cover and the title block.
  expect(Math.round(synopsis.x)).toBe(Math.round(poster.x));
  expect(synopsis.y).toBeGreaterThanOrEqual(poster.y + poster.height + 16 - 1);
  expect(synopsis.y).toBeGreaterThanOrEqual(last.y + last.height + 16 - 1);
  return { poster, head, first, last, synopsis };
}

/** The cover beside the title block, the synopsis below them in the wide width, inside the safe area. */
async function expectHeroLayout(page: Page, size: { width: number; height: number }) {
  const { poster, head, synopsis } = await expectCoverBesideTitleBlock(page);
  // The title block is 800 px wide, and in a 1280 px window it ends at the right safe margin (95 %).
  expect(head.x + head.width).toBeLessThanOrEqual(size.width * 0.95 + 1);
  expect(Math.round(head.width)).toBeLessThanOrEqual(800);
  // The synopsis is wider than the old 800 px column, at most 1300 px, and keeps the safe area.
  expect(synopsis.width).toBeGreaterThan(size.width === 1920 ? 800 : 700);
  expect(synopsis.width).toBeLessThanOrEqual(1300);
  expect(synopsis.x + synopsis.width).toBeLessThanOrEqual(size.width * 0.95 + 1);
  // The shade stays at full strength (0.92) up to 74 % of the width, past the widest text (1400 px).
  const shade = await page
    .locator('.detail-shade')
    .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundImage);
  expect(shade).toContain('rgba(0, 0, 0, 0.92) 74%');
  const image = page.getByTestId('detail-poster').locator('img');
  await expect(image).toBeVisible();
  // Nothing in the title block reaches under the cover.
  const left = await page.locator('.detail-head *').evaluateAll((els) =>
    Math.min(
      ...els
        .map((el) => el.getBoundingClientRect())
        // A `display: contents` list has no box of its own.
        .filter((rect) => rect.width > 0)
        .map((rect) => rect.left),
    ),
  );
  expect(left).toBeGreaterThanOrEqual(poster.x + poster.width + 40 - 1);
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`detail page: a movie hero has the web's parts, the cover beside the title block and the text below at ${size.width} px`, async ({
    page,
  }) => {
    await openMovieDetail(page, size);
    await expectHeroLayout(page, size);

    await expect(page.getByTestId('detail-kicker')).toHaveText('FilmStudio Ponoc');
    await expect(page.getByTestId('detail-tagline')).toHaveText(
      'Half way through is still on the way.',
    );
    await expect(page.locator('.detail-chip')).toHaveText(['2021', 'PG', '1 Std. 43 Min.']);
    await expect(page.locator('.detail-badge')).toHaveText(['2160P', 'HDR10', 'DTS']);
    await expect(page.locator('.detail-ratings li')).toHaveText([
      'IMDb 8.1',
      'TMDB 7.9',
      'RT 93%',
      'Metacritic 71',
    ]);
    await expect(page.getByTestId('detail-credits')).toHaveText(
      'Regie: Dana Director · Drehbuch: Wen Writer · Drama · Crime',
    );
    // The long synopsis is cut at six lines (36 px each), and Mehr appears. A 720 px window has
    // no room for them: the hero keeps the least, two lines.
    const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
    expect(Math.round(synopsis.height)).toBe(size.height === 1080 ? 216 : 72);
    await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  });

  test(`detail page: a series hero cuts the synopsis at three lines and counts its seasons at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await openSeriesDetail(page, true);
    await expectHeroLayout(page, size);

    await expect(page.getByTestId('detail-kicker')).toHaveText('SerieAMC');
    await expect(page.getByTestId('detail-tagline')).toHaveText('A show about a school.');
    await expect(page.locator('.detail-chip')).toHaveText([
      '2008–2013',
      '18',
      '2 Staffeln',
      '4 Folgen',
    ]);
    await expect(page.locator('.detail-badge')).toHaveCount(0);
    await expect(page.getByTestId('detail-credits')).toHaveText(
      'Erstellt von Vince Creator · Drama · Crime · Thriller',
    );
    // Three lines, or the least (two) in a 720 px window, which has no room for the third.
    const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
    expect(Math.round(synopsis.height)).toBe(size.height === 1080 ? 108 : 72);
    await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  });
}

test('detail page: a movie with a logo, tagline and ratings has its cover exactly as tall as the title block, and the text below it', async ({
  page,
}) => {
  await openLongMovie(page, {});
  const { poster, first, last, synopsis } = await expectCoverBesideTitleBlock(page);
  // The cover runs from the kicker's top to the ratings' bottom.
  const kicker = (await page.getByTestId('detail-kicker').boundingBox())!;
  const ratings = (await page.getByTestId('detail-ratings').boundingBox())!;
  expect(Math.abs(poster.y - kicker.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(poster.y + poster.height - (ratings.y + ratings.height))).toBeLessThanOrEqual(1);
  expect(poster.height).toBeGreaterThan(300);
  expect(first.y).toBe(kicker.y);
  expect(last.y + last.height).toBe(ratings.y + ratings.height);
  // The synopsis takes the wide width, not the title block's 800 px.
  expect(synopsis.width).toBeGreaterThan(800);
  expect(synopsis.width).toBeLessThanOrEqual(1300);
  expect((await heroFit(page)).pillsBottom).toBeLessThanOrEqual(1026);
});

test('detail page: a credit line longer than 1300 px wraps inside the text width', async ({
  page,
}) => {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    // Long names and many genres make one credit line far wider than 1300 px if nothing caps it
    // (the line names two directors and two writers at most).
    const name = (who: string) => `${who} with a remarkably long name of many parts`;
    item.crew = [
      { person_id: 'c1', name: name('Dana Director'), job: 'Director' },
      { person_id: 'c2', name: name('Dino Director'), job: 'Director' },
      { person_id: 'c3', name: name('Wen Writer'), job: 'Writer' },
      { person_id: 'c4', name: name('Wim Writer'), job: 'Writer' },
    ];
    item.genres = ['Drama', 'Crime', 'Thriller', 'Mystery', 'Adventure', 'Documentary'];
    await route.fulfill({ response, json: item });
  });
  await openLongMovie(page, {});
  // Only 1920 px discriminates: at 1280 px the body is narrower than 1300 px anyway.
  const credits = (await page.getByTestId('detail-credits').boundingBox())!;
  expect(credits.width).toBeLessThanOrEqual(1300);
  expect(credits.x + credits.width).toBeLessThanOrEqual(1400);
  // The line did wrap: it is more than one 31 px line high.
  expect(credits.height).toBeGreaterThan(62);
});

test('detail page: a movie with a short title block has a 300 px cover and the text 16 px below it', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({});
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('detail-tagline')).toHaveCount(0);
  await expect(page.getByTestId('detail-ratings')).toHaveCount(0);
  const { poster, head, synopsis } = await expectCoverBesideTitleBlock(page);
  expect(head.height).toBeLessThan(300);
  expect(Math.round(poster.height)).toBe(300);
  expect(Math.round(poster.width)).toBe(200);
  expect(Math.round(synopsis.y - (poster.y + poster.height))).toBe(16);
});

test('detail page: a series page and a season page have the cover beside the title block', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  const series = await expectCoverBesideTitleBlock(page);
  expect(series.poster.height).toBeGreaterThan(300);
  expect(series.synopsis.width).toBeGreaterThan(800);

  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  const season = await expectCoverBesideTitleBlock(page);
  // The breadcrumb is the title block's first element.
  const crumb = (await page.getByTestId('detail-breadcrumb').boundingBox())!;
  expect(Math.abs(season.poster.y - crumb.y)).toBeLessThanOrEqual(1);
});

test('detail page: an episode page has no cover and its text takes the wide width', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toContainText('Folge');
  await expect(page.getByTestId('detail-poster')).toHaveCount(0);
  const head = (await page.locator('.detail-head').boundingBox())!;
  const body = (await page.locator('.detail-body').boundingBox())!;
  expect(Math.round(head.x)).toBe(100);
  expect(Math.round(body.x)).toBe(100);
  expect(body.width).toBeGreaterThan(1300);
  expect(body.y).toBeGreaterThanOrEqual(head.y + head.height + 16 - 1);
  const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
  expect(Math.round(synopsis.x)).toBe(100);
});

test('detail page: the poster fades with the text column once the focus has left the hero', async ({
  page,
}) => {
  await openMovieDetail(page, { width: 1920, height: 1080 });
  const opacity = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);
  expect(await opacity('.detail-poster')).toBe('1');
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await expect.poll(() => opacity('.detail-poster')).toBe('0');
  await expect.poll(() => opacity('.detail-text')).toBe('0');
});

test('detail page: many chips and badges wrap inside the text column', async ({ page }) => {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    item.content_rating = 'UNRATED EXTENDED DIRECTORS CUT EDITION';
    await route.fulfill({ response, json: item });
  });
  await openMovieDetail(page, { width: 1920, height: 1080 });
  await expect(page.locator('.detail-chip')).toHaveCount(3);
  const column = (await page.locator('.detail-head').boundingBox())!;
  const boxes = await page
    .locator('.detail-chip, .detail-badge')
    .evaluateAll((els) => els.map((el) => el.getBoundingClientRect()).map((r) => [r.top, r.right]));
  expect(boxes).toHaveLength(6);
  // More than one line of chips, and none reaches out of the column.
  expect(new Set(boxes.map(([top]) => Math.round(top!))).size).toBeGreaterThan(1);
  for (const [, right] of boxes) expect(right!).toBeLessThanOrEqual(column.x + column.width + 1);
});

test('detail page: a tall hero holds its content, the page scrolls smoothly to measured tops and the hero fades', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  await expect(page.getByTestId('detail-logo')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  await expect(page.getByTestId('detail-credits')).toBeVisible();
  const box = (selector: string) => page.locator(selector).first().boundingBox();
  const opacity = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);
  const pageOffset = () =>
    page.locator('.detail-page').evaluate((el) => {
      const w = el.ownerDocument.defaultView!;
      return new w.DOMMatrix(w.getComputedStyle(el).transform).f;
    });

  // (a) On the hero the action pills end at least 40 px above the seasons row, and the hero is
  // taller than its 760 px minimum, so an absolutely placed column would have overflowed it.
  const seasonCard = page.getByRole('button', { name: /Staffel 1/ });
  const seasonsHead = page.getByTestId('seasons-head');
  const actions = (await box('.detail-actions'))!;
  const seasonsOnHero = (await seasonsHead.boundingBox())!;
  expect(actions.y + actions.height + 40).toBeLessThanOrEqual(seasonsOnHero.y);
  expect((await box('.detail-hero'))!.height).toBeGreaterThan(760);
  expect(await opacity('.detail-text')).toBe('1');

  // (e) The page scrolls over 400 ms, not the 150 ms of a focus effect.
  expect(
    await page
      .locator('.detail-page')
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).transitionDuration),
  ).toBe('0.4s');

  // The layers that animate over the 4K backdrop stay on permanent compositor layers, or each
  // transition start or end re-rasters the backdrop on the TV.
  const willChange = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).willChange);
  for (const selector of ['.detail-text', '[data-zone]', '.detail-dim', '.detail-backdrop-layer']) {
    expect(await willChange(selector), selector).toContain('opacity');
  }
  expect(await willChange('.detail-page')).toContain('transform');

  // (b) Down to the seasons: their heading ends on the top safe line, and the hero text is gone.
  await page.keyboard.press('ArrowDown');
  await expect(seasonCard).toBeFocused();
  await expect
    .poll(async () => Math.abs((await seasonsHead.boundingBox())!.y - 54))
    .toBeLessThanOrEqual(2);
  await expect.poll(() => opacity('.detail-text')).toBe('0');
  // The dim over the backdrop is at least 0.85 black once the focus has left the hero.
  await expect
    .poll(() =>
      page
        .getByTestId('detail-dim')
        .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity),
    )
    .toBe('1');
  expect(
    await page
      .getByTestId('detail-dim')
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).backgroundColor),
  ).toBe('rgba(0, 0, 0, 0.85)');

  // (c) Along the row: the block stays where it is, the hero stays faded.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Staffel 2/ })).toBeFocused();
  expect(Math.abs((await seasonsHead.boundingBox())!.y - 54)).toBeLessThanOrEqual(2);
  expect(await opacity('.detail-text')).toBe('0');

  // (d) Up to the action pills: the hero text is back and the page is at its origin.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect.poll(() => opacity('.detail-text')).toBe('1');
  await expect.poll(pageOffset).toBe(0);
});

test('detail page: spoiler protection blurs an unwatched episode without requesting its still, a watched one shows it', async ({
  page,
}) => {
  const { seen } = await openSeriesDetail(page, false, 1, undefined, true);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();

  const first = page.getByRole('button', { name: /Episode 1.1/ });
  const second = page.getByRole('button', { name: /Episode 1.2/ });
  // The unwatched episode: its decoded preview, the notice instead of the description.
  await expect(first.getByTestId('art-protected')).toBeVisible();
  await expect(first.getByTestId('episode-synopsis-hidden')).toHaveText(
    'Beschreibung ausgeblendet',
  );
  await expect(first.getByTestId('episode-synopsis')).toHaveCount(0);
  // The watched one shows its still and its description.
  await expect(second.locator('img[src$="/img/still-12.png"]')).toBeVisible();
  await expect(second.getByTestId('episode-synopsis')).toHaveText('Synopsis of 1.2.');
  // The server saw a request for the watched still and never one for the unwatched still.
  expect(seen.some((entry) => entry.path === '/img/still-12.png')).toBe(true);
  expect(seen.some((entry) => entry.path === '/img/still-11.png')).toBe(false);
});

test('detail page: the profile setting ui.title_art decides between the logo and the text title', async ({
  page,
}) => {
  // Off: the text title, and the logo image is never requested.
  const off = await openSeriesDetail(page, true, undefined, false);
  await expect(page.getByTestId('detail-title')).toBeVisible();
  await expect(page.getByTestId('detail-logo')).toHaveCount(0);
  expect(off.seen.some((entry) => entry.path === '/img/logo.png')).toBe(false);
  // The settings reads carried the profile and asked for the keys one by one.
  const read = off.seen.find((entry) => entry.path === '/api/v2/settings/values/effective');
  expect(read?.profileId).toBe('profile-1');
  expect(read?.search).toContain('keys=ui.title_art&keys=');

  // On: the logo, and no text title.
  await openSeriesDetail(page, true, undefined, true);
  await expect(page.getByTestId('detail-logo')).toBeVisible();
  await expect(page.getByTestId('detail-title')).toHaveCount(0);
});

test('detail page: a movie scrolls to the similar row, whose top meets the safe line, and the cast row fades', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByTestId('row-cast')).toBeVisible();
  await expect(page.getByTestId('row-similar')).toBeVisible();

  const top = async (testId: string) => (await page.getByTestId(testId).boundingBox())!.y;
  const opacity = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity);

  // Down from the action pills to the cast row, then to the similar row.
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await top('row-cast')) - 54)).toBeLessThanOrEqual(2);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Similar 1/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await top('row-similar')) - 54)).toBeLessThanOrEqual(2);
  await expect.poll(() => opacity('[data-zone="cast"]')).toBe('0');
  await expect.poll(() => opacity('.detail-text')).toBe('0');
  expect(await opacity('[data-zone="similar"]')).toBe('1');
});

test('detail page: Extras (one row per kind) play a local extra from its start and Trailer & mehr lists the YouTube videos; Back returns to the same card, keyboard only', async ({
  page,
}) => {
  const { origin, seen, stills } = await startFakeSilo({ extras: true }, page);
  const requested: string[] = [];
  page.on('request', (request) => requested.push(request.url()));
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // "Extras": the local extras, one row per kind in the server's order (a caption, else the kind).
  const extras = page.getByTestId('detail-extras');
  await expect(extras.getByRole('heading', { name: 'Extras', exact: true })).toBeVisible();
  await expect(extras.locator('.row-title')).toHaveText(['Trailer', 'Featurettes']);
  await expect(extras.getByTestId('extra-title')).toHaveText(['Official Trailer', 'Featurette']);
  await expect(extras.getByTestId('extra-runtime')).toHaveText(['2:05', '10:00']);
  // "Trailer & mehr": the YouTube video, its kind and the Official badge.
  const trailers = page.getByTestId('row-trailers');
  await expect(trailers.getByRole('heading', { name: 'Trailer & mehr' })).toBeVisible();
  await expect(trailers.getByTestId('extra-title')).toHaveText(['The Teaser']);
  await expect(trailers.getByTestId('extra-kind')).toHaveText(['Teaser']);
  await expect(trailers.getByTestId('extra-official')).toHaveText(['Offiziell']);

  // Down from Play through the three rows and back; OK on the first card plays the extra.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Featurette/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /The Teaser/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  // The playback is the extra's own, from the beginning (no resume prompt, position 0).
  await expect.poll(() => seen.some((e) => e.path === '/api/v2/playback/start')).toBe(true);
  expect(seen.some((e) => e.path === '/api/v2/watch/local-x1')).toBe(true);
  const start = JSON.parse(seen.find((e) => e.path === '/api/v2/playback/start')!.body) as {
    file_id: string;
    start_position: number;
  };
  expect(start.file_id).toBe('file-local-x1');
  expect(start.start_position).toBe(0);

  // Back: the detail page with the same extra focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  // Of YouTube and Google only the still of the listed video was requested (again when the page
  // came back, if at all), each time with nothing of ours.
  const outside = requested.filter((url) =>
    /youtube|youtu\.be|ytimg|google|gstatic|ggpht/i.test(url),
  );
  expect([...new Set(outside)]).toEqual(['https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg']);
  expect(new Set(stills.map((still) => still.url))).toEqual(new Set(outside));
  for (const still of stills) {
    expect(still.method).toBe('GET');
    // A header the browser always sends: the record is real, so what it lacks was not sent.
    expect(still.headers['user-agent']).toBeTruthy();
    expect(
      Object.keys(still.headers).filter((name) =>
        /^(authorization|referer|cookie|x-silo-.*|x-profile-.*)$/.test(name),
      ),
    ).toEqual([]);
  }
});

test('the fake Silo refuses to list YouTube videos without the page whose requests it has to answer', async () => {
  for (const options of [{ extras: true }, { moreVideos: true }]) {
    await expect(startFakeSilo(options)).rejects.toThrow(
      "pass the test's page, startFakeSilo(options, page)",
    );
  }
});

/** Walks from the title's Play button down to the first card of "Trailer & mehr". */
async function walkToTrailers(page: Page) {
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Featurette/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /The Teaser/ })).toBeFocused();
}

/** The picture of each trailer card once it is loaded: what it is, and how it sits in its art. */
const trailerPictures = (page: Page) =>
  page
    .getByTestId('row-trailers')
    .locator('.card-art img')
    .evaluateAll((images) =>
      images.map((img) => {
        const picture = img as unknown as {
          currentSrc: string;
          complete: boolean;
          naturalWidth: number;
          naturalHeight: number;
        };
        const own = img.getBoundingClientRect();
        const art = img.closest('.card-art')!.getBoundingClientRect();
        return {
          src: picture.currentSrc,
          natural: picture.complete ? [picture.naturalWidth, picture.naturalHeight] : null,
          offset: Math.max(
            Math.abs(own.left - art.left),
            Math.abs(own.top - art.top),
            Math.abs(own.right - art.right),
            Math.abs(own.bottom - art.bottom),
          ),
          fit: img.ownerDocument.defaultView!.getComputedStyle(img).objectFit,
        };
      }),
    );

test("detail page: each trailer card fills its art with its video's own still, and with the title's backdrop when YouTube has none, keyboard only", async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ extras: true, moreVideos: true, heroArt: true }, page);
  await openSecondTitle(page, origin);
  const trailers = page.getByTestId('row-trailers');
  await expect(trailers.getByTestId('extra-title')).toHaveText([
    'The Teaser',
    'The Clip',
    'The Lost One',
  ]);
  await walkToTrailers(page);
  await expect
    .poll(async () => (await trailerPictures(page)).map(({ src, natural }) => ({ src, natural })))
    .toEqual([
      { src: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg', natural: [480, 360] },
      { src: 'https://i.ytimg.com/vi/e2eStill-02/hqdefault.jpg', natural: [480, 360] },
      { src: `${origin}/img/bd-bright.svg`, natural: [1920, 1080] },
    ]);
  for (const picture of await trailerPictures(page)) {
    expect(picture.fit).toBe('cover');
  }
  // The focused card is scaled while its transition runs, its picture and its art alike.
  await expect
    .poll(async () => Math.max(...(await trailerPictures(page)).map(({ offset }) => offset)))
    .toBeLessThanOrEqual(1);
});

test("detail page: with YouTube's picture host unreachable every trailer card shows the backdrop, and OK still hands the video to YouTube, keyboard only", async ({
  page,
}) => {
  // The browser build opens the video in a new tab; the test only records it.
  await page.addInitScript(
    'window.opened = []; window.open = (...args) => { window.opened.push(args); return null; };',
  );
  const { origin, stills } = await startFakeSilo(
    { extras: true, moreVideos: true, heroArt: true, stillsUnreachable: true },
    page,
  );
  await openSecondTitle(page, origin);
  const backdrop = { src: `${origin}/img/bd-bright.svg`, natural: [1920, 1080] };
  await expect
    .poll(async () => (await trailerPictures(page)).map(({ src, natural }) => ({ src, natural })))
    .toEqual([backdrop, backdrop, backdrop]);
  // Each still was asked for once: a failure is not retried.
  expect(stills.map((still) => still.url).sort()).toEqual([
    'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    'https://i.ytimg.com/vi/e2eGone--03/hqdefault.jpg',
    'https://i.ytimg.com/vi/e2eStill-02/hqdefault.jpg',
  ]);

  await walkToTrailers(page);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /The Clip/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.evaluate('window.opened'))
    .toEqual([['https://www.youtube.com/watch?v=e2eStill-02', '_blank', 'noopener']]);
  expect(stills).toHaveLength(3);
});

test('detail page: Cast & Crew leads with the director, a rotated label stands before the writers and the cast, and Back returns to the writer, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  const strip = page.getByTestId('row-cast');
  await expect(strip.getByRole('heading', { name: 'Besetzung & Crew' })).toBeVisible();
  await expect(strip.getByTestId('card-title')).toHaveText([
    'Dana Director',
    'Wen Writer',
    'Ann Actor',
    'Bo Actor',
    'Cy Actor',
    'Di Actor',
  ]);
  await expect(strip.getByTestId('card-sub')).toHaveText([
    'Regie',
    'Drehbuch',
    'Role 0',
    'Role 1',
    'Role 2',
    'Role 3',
  ]);
  // The labels stand in the gap before the writers and before the cast, rotated, 20 px or more.
  const dividers = strip.getByTestId('credit-divider');
  await expect(dividers).toHaveCount(2);
  await expect(dividers.locator('.credit-divider-label')).toHaveText(['Drehbuch', 'Besetzung']);
  const label = dividers.locator('.credit-divider-label').first();
  expect(
    await label.evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).writingMode),
  ).toBe('vertical-rl');
  expect(
    await label.evaluate((el) =>
      parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize),
    ),
  ).toBeGreaterThanOrEqual(20);
  const writer = (await page.getByRole('button', { name: /Wen Writer/ }).boundingBox())!;
  const director = (await page.getByRole('button', { name: /Dana Director/ }).boundingBox())!;
  const gap = (await label.boundingBox())!;
  expect(gap.x).toBeGreaterThan(director.x + director.width);
  expect(gap.x + gap.width).toBeLessThan(writer.x);

  // Down to the director, Right across the "Drehbuch" label to the writer, OK opens the page.
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Wen Writer/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText('Wen Writer');

  // Back: the detail page with the same card focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByRole('button', { name: /Wen Writer/ })).toBeFocused();
});

/** A fake film's cast with `extra` more actors, so the "Cast & Crew" strip is wider than the screen. */
async function openWithLongCredits(page: Page, extra: number) {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    for (let i = 0; i < extra; i += 1) {
      item.cast.push({ person_id: `x${i}`, name: `Extra ${i}`, character: '', order: 10 + i });
    }
    await route.fulfill({ response, json: item });
  });
  const { origin } = await startFakeSilo({ tall: true });
  await openSecondTitle(page, origin);
}

test('detail page: a group marker of the Cast & Crew strip has room, and the focus stays inside the row, keyboard only', async ({
  page,
}) => {
  await openWithLongCredits(page, 12);
  const strip = page.getByTestId('row-cast');
  const dividers = strip.getByTestId('credit-divider');
  await expect(dividers).toHaveCount(2);
  // The marker spans the 120 px between the previous card's right edge and its own card; the
  // label starts 40 px in and is 24 px wide, the hairline stands 80 px in.
  const slots = strip.locator('.row-slot');
  for (const index of [0, 1]) {
    const divider = dividers.nth(index);
    const dividerBox = (await divider.boundingBox())!;
    const label = (await divider.locator('.credit-divider-label').boundingBox())!;
    const own = (await divider.locator('xpath=..').boundingBox())!;
    expect(dividerBox.width).toBeCloseTo(120, 1);
    expect(label.x - dividerBox.x).toBeCloseTo(40, 1);
    expect(label.width).toBeCloseTo(24, 1);
    expect(own.x - dividerBox.x).toBeCloseTo(120, 1);
    const hairline = await divider.evaluate((el) => {
      const style = el.ownerDocument.defaultView!.getComputedStyle(el, '::after');
      return [style.left, style.width];
    });
    expect(hairline).toEqual(['80px', '1px']);
  }
  // The previous card's right edge is the marker's left edge: 185 px art, then 120 px.
  const first = (await slots.nth(0).boundingBox())!;
  const second = (await slots.nth(1).boundingBox())!;
  expect(second.x - (first.x + first.width)).toBeCloseTo(120, 1);

  // The strip's limits are the detail inset (100 px) and the width the row guarantees at its
  // usual count: 8 cards of the 225 px step less the last gap, 100 + 8 * 225 - 40 = 1860 px.
  const LEFT_LIMIT = 100;
  const RIGHT_LIMIT = 100 + 8 * 225 - 40;
  const focusedSlot = async () => {
    const box = await page
      .locator(':focus')
      .locator('xpath=ancestor::*[contains(@class,"row-slot")]')
      .boundingBox();
    return { left: box!.x, right: box!.x + box!.width };
  };
  await page.getByRole('button', { name: /Dana Director/ }).focus();
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  let steps = 0;
  while (steps < 40) {
    const before = await page.locator(':focus').innerText();
    steps += 1;
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(150);
    const box = await focusedSlot();
    expect(box.left).toBeGreaterThanOrEqual(LEFT_LIMIT - 1);
    expect(box.right).toBeLessThanOrEqual(RIGHT_LIMIT + 1);
    // The last card has no right neighbour: the focus stayed.
    if ((await page.locator(':focus').innerText()) === before) break;
  }
  // The director, the writers and the strip's 12 cast cards: far more than fit the screen.
  expect(steps).toBeGreaterThan(12);
  for (let step = 1; step < steps; step += 1) await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.waitForTimeout(400);
  const back = (await slots.nth(0).boundingBox())!;
  expect(back.x).toBeCloseTo(100, 1);
});

test('detail page: a season shows Besetzung and a Crew row of person cards; a card opens the person page, and Back returns to the same card, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, seasonCredits: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  // Down to the seasons row, OK on the first season opens its page.
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toContainText('Staffel 1');
  await expect(page.getByTestId('episode-grid')).toBeVisible();

  // Besetzung: the cast only. Crew: a row of person cards, one group per job; Screenplay is no
  // writer here.
  await expect(
    page.getByTestId('row-cast').getByRole('heading', { name: 'Besetzung' }),
  ).toBeVisible();
  await expect(page.getByTestId('row-cast').getByTestId('card-title')).toHaveText([
    'Ann Actor',
    'Bo Actor',
  ]);
  const crew = page.getByTestId('row-crew');
  await expect(crew.getByRole('heading', { name: 'Crew', exact: true })).toBeVisible();
  await expect(crew.getByTestId('card-title')).toHaveText([
    'Dana Director',
    'Wen Writer',
    'Pia Producer',
    'Pat Producer',
  ]);
  await expect(crew.getByText('Sam Screen')).toHaveCount(0);
  await expect(crew.getByTestId('credit-divider')).toHaveText(['Drehbuch', 'Produktion']);

  // Down into the grid and past it to Besetzung, then to the first crew card.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Wen Writer/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Pia Producer/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Pat Producer/ })).toBeFocused();
  // OK opens the person page.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText(/./);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-breadcrumb')).toContainText('Staffel 1');
  await expect(page.getByRole('button', { name: /Pat Producer/ })).toBeFocused();
});

test('detail page: a mouse resting on a card the page scrolls under never takes the focus back while the arrow keys scroll the page between Besetzung and Crew', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, seasonCredits: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('A Show');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  // Down from Play has nothing to land on while the seasons' skeleton stands in: the row comes first.
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.1/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();

  // The mouse rests on the second crew card and never moves again. Up scrolls the page to
  // Besetzung and slides the second cast card under the mouse; Down slides the crew card back.
  // The keys decide where the focus goes, and the pointer's old position is no hover.
  await page.waitForTimeout(800);
  const crewCard = (await page.getByRole('button', { name: /Wen Writer/ }).boundingBox())!;
  await page.mouse.move(crewCard.x + crewCard.width / 2, crewCard.y + crewCard.height / 2);
  await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 4; i += 1) {
    await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
    await page.waitForTimeout(500);
    await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
    await page.waitForTimeout(500);
  }
});

test('detail page: Down from the last row of a scrolling episode grid lands on Besetzung, Up from it on the grid card it left', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, seasonCredits: true, episodeCount: 12 });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('episode-grid')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();

  // Down into the grid and through its three rows (the grid scrolls inside its viewport).
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1\.1(?!\d)/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1\.6(?!\d)/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1\.11(?!\d)/ })).toBeFocused();
  // Down again: the next block is Besetzung, not the Crew row.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  // Up: the grid, on the card it was left from, not the Play button.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: /Episode 1\.11(?!\d)/ })).toBeFocused();
});

test('detail page: a series scrolls to Extras and Trailer & mehr between its seasons and its cast', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, extras: true, tall: true }, page);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  const top = async (selector: string) => (await page.locator(selector).first().boundingBox())!.y;
  await expect(page.getByTestId('season-rail')).toBeVisible();
  // Down: the seasons, then the first row of extras.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Official Trailer/ })).toBeFocused();
  await expect
    .poll(async () => Math.abs((await top('[data-testid="detail-extras"]')) - 54))
    .toBeLessThanOrEqual(2);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /The Teaser/ })).toBeFocused();
  await expect
    .poll(async () => Math.abs((await top('[data-testid="row-trailers"]')) - 54))
    .toBeLessThanOrEqual(2);
  // The cast and crew of a series are one strip: its first card is the creator, the cast follows.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Vince Creator/ })).toBeFocused();
  await expect(page.getByTestId('row-cast').getByTestId('card-sub').first()).toHaveText('Idee');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
});

test('detail page: a cast card opens the person page; Movies, a title, and Back return to the same card and filter, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // Down to the strip (director, writer, then the cast), Right to the second actor, OK opens the
  // page; the name is there at once.
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Bo Actor/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText('Bo Actor');
  await expect(page.getByTestId('person-facts')).toContainText('Geboren am 25. April 1940');
  await expect(page.getByTestId('person-bio')).toHaveText('An actor from the fake server.');

  // The pills hold All, Movies and Series; All is selected and has the focus, its count shows.
  await expect(page.getByRole('tab')).toHaveText(['Alle', 'Filme', 'Serien']);
  await expect(page.getByRole('tab', { name: 'Alle', exact: true })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Alle', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('person-count')).toHaveText('3 Titel');
  await expect(page.getByTestId('card-title')).toHaveText([
    'First Title',
    'Second Title',
    'A Show',
  ]);
  expect(seen.some((e) => e.path === '/api/v2/catalog/people/p1' && e.search === '')).toBe(true);
  expect(seen.some((e) => e.path === '/api/v2/catalog' && e.search.includes('person_id=p1'))).toBe(
    true,
  );

  // Resting on Movies shows nothing; OK reads the movies.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('tab', { name: 'Filme' })).toBeFocused();
  await expect(page.getByRole('tab', { name: 'Alle', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByTestId('card-title')).toHaveCount(3);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('tab', { name: 'Filme' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('card-title')).toHaveText(['First Title', 'Second Title']);
  await expect(page.getByTestId('person-count')).toHaveText('2 Titel');

  // Down enters the grid: the page scrolls so the pills sit on the top safe line.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await expect
    .poll(async () => Math.abs((await page.getByTestId('person-pills').boundingBox())!.y - 54))
    .toBeLessThanOrEqual(2);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // Back: the person page with Movies selected and the same card focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('person-name')).toHaveText('Bo Actor');
  await expect(page.getByRole('tab', { name: 'Filme' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('card-title')).toHaveText(['First Title', 'Second Title']);
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();

  // Back once more: the detail page with the same cast card focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByRole('button', { name: /Bo Actor/ })).toBeFocused();
});

test('detail page: a movie in a box set shows its row; Explore all opens the box set page, a film opens its page, and Back returns step by step, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ boxSet: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // The row carries the box set's title; the film on screen is marked and the row ends with Explore all.
  const row = page.getByTestId('row-boxset');
  await expect(row).toBeVisible();
  await expect(row.getByRole('heading', { name: 'Saga Box Set' })).toBeVisible();
  await expect(row.getByTestId('card-title')).toHaveText([
    'Saga One',
    'Second Title',
    'Saga Three',
  ]);
  await expect(row.getByTestId('card-pill-foot')).toHaveText('DIESER FILM');
  expect(
    seen.some(
      (e) => e.path === '/api/v2/catalog/items/m2/box-set' && e.search.includes('poster_width=195'),
    ),
  ).toBe(true);

  // Down from Play to the row, Right to Explore all (after the three films), OK opens the page.
  await page.keyboard.press('ArrowDown');
  await expect(row.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await row.boundingBox())!.y - 54)).toBeLessThanOrEqual(2);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(row.getByRole('button', { name: /Alle entdecken/ })).toBeFocused();
  await page.keyboard.press('Enter');

  // The box set page: the title at once, then the chip line and the label of a set in progress.
  await expect(page.getByTestId('boxset-title')).toHaveText('Saga Box Set');
  await expect(page.getByTestId('boxset-meta')).toHaveText(
    'FILMREIHE · 3 Filme · 2001–2023 · 1 von 3 gesehen',
  );
  const play = page.getByRole('button', { name: 'Weiter · Second Title' });
  await expect(play).toBeFocused();
  expect(
    seen.some(
      (e) => e.path === '/api/v2/catalog/box-sets/bs1' && e.search.includes('library_id=lib-1'),
    ),
  ).toBe(true);

  // Down enters the grid; the films block scrolls to the safe line and the hero fades.
  const films = page.getByTestId('boxset-films');
  await page.keyboard.press('ArrowDown');
  await expect(films.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await expect
    .poll(async () => Math.abs((await films.getByRole('heading').boundingBox())!.y - 54))
    .toBeLessThanOrEqual(8);
  await expect
    .poll(() =>
      page
        .locator('.detail-text')
        .first()
        .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).opacity),
    )
    .toBe('0');
  await page.keyboard.press('ArrowRight');
  await expect(films.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');

  // Back: the box set page with the same film focused; Back again: the movie's page, Explore all focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('boxset-title')).toHaveText('Saga Box Set');
  await expect(films.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(
    page.getByTestId('row-boxset').getByRole('button', { name: /Alle entdecken/ }),
  ).toBeFocused();
});

test('person page: a 4,000-character biography opens in full; Down scrolls it to its last line, Back closes onto More', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ tall: true, longBio: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText('Ann Actor');

  // Up from the pills reaches More; OK opens the biography.
  await expect(page.getByRole('tab', { name: 'Alle', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeFocused();
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('synopsis-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('button', { name: 'Schließen' })).toBeFocused();

  // The dialog stays inside the safe area, the text is cut at the bottom, and the fade says so.
  const geometry = async () => {
    const box = (await page.getByTestId('synopsis-scroll').boundingBox())!;
    const text = (await page.getByTestId('synopsis-full').boundingBox())!;
    const dlg = (await dialog.boundingBox())!;
    return {
      boxBottom: box.y + box.height,
      textBottom: text.y + text.height,
      dlgTop: dlg.y,
      dlgBottom: dlg.y + dlg.height,
    };
  };
  const before = await geometry();
  expect(before.textBottom).toBeGreaterThan(before.boxBottom + 100);
  expect(before.dlgTop).toBeGreaterThanOrEqual(54 - 1);
  expect(before.dlgBottom).toBeLessThanOrEqual(1080 - 54 + 1);
  const scroll = page.getByTestId('synopsis-scroll');
  await expect(scroll).toHaveAttribute('data-more-below', 'true');
  await expect(scroll).toHaveAttribute('data-more-above', 'false');

  // Down moves the text; after enough presses the last line is inside the box.
  await page.keyboard.press('ArrowDown');
  await expect(scroll).toHaveAttribute('data-more-above', 'true');
  for (let i = 0; i < 40; i += 1) await page.keyboard.press('ArrowDown');
  await expect(scroll).toHaveAttribute('data-more-below', 'false');
  await expect
    .poll(async () => {
      const g = await geometry();
      return g.textBottom <= g.boxBottom + 1;
    })
    .toBe(true);
  await expect(page.getByTestId('synopsis-full')).toContainText('THE END');
  // The focus never left Close.
  await expect(page.getByRole('button', { name: 'Schließen' })).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeFocused();
});

test('detail page: the synopsis dialog gives the focus back to More and keeps it past the navigation restore', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  const more = page.getByRole('button', { name: 'Mehr' });
  const dialog = page.getByTestId('synopsis-dialog');
  const reopen = async () => {
    await page.keyboard.press('Enter');
    await expect(dialog).toBeVisible();
    await expect(page.getByRole('button', { name: 'Schließen' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // The navigation moves the focus 300 ms after a dialog went; it must not take it from More.
    await page.waitForTimeout(400);
    await expect(more).toBeFocused();
  };
  await page.keyboard.press('ArrowUp');
  await expect(more).toBeFocused();
  await reopen();

  // The same on a season page: the title is the series', the synopsis the season's.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Staffel 1/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-breadcrumb')).toHaveText('A ShowStaffel 1');
  await expect(page.getByRole('button', { name: 'Erste Folge abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(more).toBeFocused();
  await reopen();
});

test('detail page: going up animates the transform and never scrolls the clipping box natively', async ({
  page,
}) => {
  await openSeriesDetail(page, true);
  const seasonCard = page.getByRole('button', { name: /Staffel 1/ });
  await page.keyboard.press('ArrowDown');
  await expect(seasonCard).toBeFocused();
  await expect
    .poll(async () => Math.round((await page.getByTestId('seasons-head').boundingBox())!.y))
    .toBe(54);

  // Capture phase on the window, so the record is taken before the page's own scroll handler
  // resets the box. A sampler records the page transform on every frame.
  await page.evaluate(`
    window.__scrolls = [];
    window.__offsets = [];
    window.addEventListener('scroll', (e) => {
      if (e.target.classList && e.target.classList.contains('detail')) {
        window.__scrolls.push(e.target.scrollTop);
      }
    }, true);
    const pageEl = document.querySelector('.detail-page');
    const sample = () => {
      window.__offsets.push(new DOMMatrix(getComputedStyle(pageEl).transform).f);
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  `);
  const start = await page
    .locator('.detail-page')
    .evaluate(
      (el) =>
        new el.ownerDocument.defaultView!.DOMMatrix(
          el.ownerDocument.defaultView!.getComputedStyle(el).transform,
        ).f,
    );
  expect(start).toBeLessThan(-100);

  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect
    .poll(() =>
      page
        .locator('.detail-page')
        .evaluate((el) => el.ownerDocument.defaultView!.getComputedStyle(el).transform),
    )
    .toMatch(/^matrix\(1, 0, 0, 1, 0, -?0\)$|^none$/);

  const scrolls = (await page.evaluate('window.__scrolls')) as number[];
  const offsets = (await page.evaluate('window.__offsets')) as number[];
  // The box was never scrolled (a native scroll would have fired an event with a non-zero top).
  expect(scrolls.filter((top) => top !== 0)).toEqual([]);
  // The transform passed through values between the start and the origin: it animated.
  expect(offsets.some((f) => f < -1 && f > start + 1)).toBe(true);
});

test('detail page: with many seasons the focused card stays fully on screen at both ends', async ({
  page,
}) => {
  await openSeriesDetail(page, false, 12);
  await page.keyboard.press('ArrowDown');
  const first = page.locator('[data-focus-key="season:1"]');
  await expect(first).toBeFocused();
  for (let n = 2; n <= 12; n += 1) await page.keyboard.press('ArrowRight');
  const last = page.locator('[data-focus-key="season:12"]');
  await expect(last).toBeFocused();
  // Fully inside the screen (the focused poster is 5 % larger than its slot).
  await expect
    .poll(async () => {
      const box = (await last.locator('.card-art').boundingBox())!;
      return box.x >= 0 && box.x + box.width <= 1920;
    })
    .toBe(true);
  for (let n = 2; n <= 12; n += 1) await page.keyboard.press('ArrowLeft');
  await expect(first).toBeFocused();
  await expect
    .poll(async () => {
      const box = (await first.locator('.card-art').boundingBox())!;
      return box.x >= 0 && box.x + box.width <= 1920;
    })
    .toBe(true);
});

// Native focus scrolling is off (preventScroll); the navigation scrolls what really scrolls.
test('a long filter list scrolls so the focused genre is visible, Down and Up', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ seriesLibrary: true, genres: 40 });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title').first()).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toBeFocused();

  const inList = async (name: string) => {
    const item = page.getByRole('menuitemcheckbox', { name, exact: true });
    await expect(item).toBeFocused();
    await expect
      .poll(async () => {
        const box = (await item.boundingBox())!;
        const list = (await page.locator('.lib-panel-list').boundingBox())!;
        return box.y >= list.y - 1 && box.y + box.height <= list.y + list.height + 1;
      })
      .toBe(true);
  };
  for (let i = 0; i < 41; i += 1) await page.keyboard.press('ArrowDown');
  await inList('Genre 40');
  expect(await page.locator('.lib-panel-list').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  // The panel sits in a fixed backdrop; a step inside the visible part must not move the list.
  const listTop = () => page.locator('.lib-panel-list').evaluate((el) => el.scrollTop);
  const atEnd = await listTop();
  await page.keyboard.press('ArrowUp');
  await inList('Genre 39');
  expect(await listTop()).toBe(atEnd);
  await page.keyboard.press('ArrowDown');
  await inList('Genre 40');
  expect(await listTop()).toBe(atEnd);
  for (let i = 0; i < 41; i += 1) await page.keyboard.press('ArrowUp');
  await inList('Action');
  expect(await listTop()).toBe(0);
});

test('a screen taller than the window scrolls the document to the focused element', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Profilmenü für/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Profil wechseln' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  // A window much shorter than the settings: moving the focus brings its row into the pane.
  await expect(page.getByRole('button', { name: 'Dieser TV' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  // The rows of This TV: launch, time display, rewind, still watching.
  await expect(page.getByTestId('settings-launch').locator(':focus')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: '7 s' })).toBeFocused();
  await page.setViewportSize({ width: 1920, height: 620 });
  const inPane = () =>
    page.evaluate(
      `(() => { const box = document.activeElement.getBoundingClientRect(); const pane = document.querySelector('.settings-pane').getBoundingClientRect(); return box.top >= pane.top && box.bottom <= pane.bottom; })()`,
    );
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '10 s' })).toBeFocused();
  await expect.poll(inPane).toBe(true);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('settings-still-watching').locator(':focus')).toHaveCount(1);
  await expect.poll(inPane).toBe(true);
  // Back up to the first row: it is in the pane again.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('settings-launch').locator(':focus')).toHaveCount(1);
  await expect.poll(inPane).toBe(true);
});

test('Settings: the rows scroll with the focus and back up to the section heading, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, subtitles: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const title = page.getByRole('heading', { level: 1, name: 'Einstellungen' });
  await expect(title).toBeVisible();
  await page.setViewportSize({ width: 1920, height: 620 });
  const rowsTop = () =>
    page.evaluate<number>(`document.querySelector('.settings-rows').getBoundingClientRect().top`);
  const paneTop = () =>
    page.evaluate<number>(`document.querySelector('.settings-pane').getBoundingClientRect().top`);

  // Down to This TV, OK, and into its rows, down to the last one: the rows have moved up.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Dieser TV' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('settings-still-watching').locator(':focus')).toHaveCount(1);
  await expect.poll(async () => (await rowsTop()) < (await paneTop())).toBe(true);

  // Up to the first row: the section heading shows again, the rows are back at the pane's top.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('settings-launch').locator(':focus')).toHaveCount(1);
  await expect.poll(async () => (await rowsTop()) === (await paneTop())).toBe(true);
  // (Measured by boxes: the pane's top edge lies on a fraction of a pixel, which the viewport
  // check would count as a cut.)
  await expect(page.getByRole('heading', { level: 2, name: 'Dieser TV' })).toBeVisible();
  expect(
    await page.evaluate<number>(
      `document.querySelector('.settings-section-title').getBoundingClientRect().top - document.querySelector('.settings-pane').getBoundingClientRect().top`,
    ),
  ).toBeGreaterThanOrEqual(0);
  // Nothing scrolled natively: the page and the pane stay at their origin.
  expect(await page.evaluate<number>('window.scrollY')).toBe(0);
  expect(await page.evaluate<number>(`document.querySelector('.settings-pane').scrollTop`)).toBe(0);
});

test('Settings: Right on a section and the keys past the ends of the rows leave the focus where it should be, in a window where pills wrap', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, subtitles: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Wiedergabe', exact: true })).toBeFocused();

  // Right on the selected section lands on its first row, and on no other element.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Dieser TV' })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Jedes Mal' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: 'Kombiniert' })).toBeFocused();
  // Right to the last pill of the row (the row wraps in this window) and past it.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Endet um' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Endet um' })).toBeFocused();
  // Down to the last row and past it.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('settings-still-watching').locator(':focus')).toHaveCount(1);
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '20', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: '20', exact: true })).toBeFocused();
});

test('search: type with the on-screen keyboard, results with a box set, open a title and come back, clear again, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ boxSet: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });

  // The magnifier follows the last tab; Down from it lands on the keyboard, on "a".
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Deine Inhalte', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Suche', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-hint')).toContainText('Finde Filme, Serien und Personen');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();

  // "sag" with the arrow keys: s is in the third row (o p q r s t u), fifth column.
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  };
  await press('ArrowDown', 2);
  await press('ArrowRight', 4);
  await expect(page.getByTestId('osk-s')).toBeFocused();
  await page.keyboard.press('Enter');
  await press('ArrowUp', 2);
  await press('ArrowLeft', 4);
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('Enter');
  await press('ArrowRight', 6);
  await expect(page.getByTestId('osk-g')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  // Typing keeps the focus on the keyboard.
  await expect(page.getByTestId('osk-g')).toBeFocused();

  // One request after the pause: the box set row and the titles appear.
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();
  await expect(page.getByTestId('search-count')).toHaveText('2 Ergebnisse');
  await expect(page.getByTestId('grid-track').getByTestId('card-title')).toHaveText([
    'Saga One',
    'Saga Three',
  ]);
  expect(
    seen.filter((e) => e.path === '/api/v2/catalog' && e.search.includes('q=sag')),
  ).toHaveLength(1);

  // A short text starts at the left of the field, like the placeholder.
  const run = page.getByTestId('search-run');
  const fieldBox = (await page.getByTestId('search-field').boundingBox())!;
  const runBox = (await run.boundingBox())!;
  expect(runBox.x - fieldBox.x).toBeLessThan(40);
  await expect(run).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)');
  // With the box set row, the people row and the segments all present, the count line and the top
  // of the first title row are on screen before the focus moves into the results.
  await expect(page.getByTestId('search-count')).toHaveText('2 Ergebnisse');
  await expect(page.getByTestId('row-search-people')).toBeVisible();
  const countBox = (await page.getByTestId('search-count').boundingBox())!;
  expect(countBox.y + countBox.height).toBeLessThan(1080 - 54);
  const firstTitle = (await page
    .getByTestId('grid-track')
    .getByRole('button', { name: /Saga One/ })
    .boundingBox())!;
  expect(firstTitle.y).toBeLessThan(1080 - 54);
  const peopleBox = (await page.getByTestId('row-search-people').boundingBox())!;
  expect(peopleBox.height).toBeLessThanOrEqual(280);
  // Right from the keyboard's edge: the box set first. Down to the titles; OK opens the second.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('row-search-boxsets').getByRole('button')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('row-search-people').getByRole('button')).toBeFocused();
  await expect(page.getByTestId('row-search-people')).toContainText('Personen');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Saga Three/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toBeVisible();

  // Back: the search is as it was, with the same card focused.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByRole('button', { name: /Saga Three/ })).toBeFocused();

  // Left to the first column, then to the keyboard (the key last used); Delete three times: the
  // hint is back.
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: /Saga One/ })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('osk-g')).toBeFocused();
  await press('ArrowDown', 6);
  await press('ArrowLeft');
  await expect(page.getByTestId('osk-delete')).toBeFocused();
  await press('Enter', 3);
  await expect(page.getByTestId('search-hint')).toBeVisible();
  await expect(page.getByTestId('search-field')).toContainText('Suchen');
});

test('search: the magnifier opens it, Right leads on to the avatar, Back from the keyboard lands on the magnifier and the next Back on Home, keyboard only', async ({
  page,
}) => {
  await openHome(page, {});
  const home = page.getByRole('button', { name: 'Start', exact: true });
  const magnifier = page.getByRole('button', { name: 'Suche', exact: true });
  const avatar = page.getByRole('button', { name: /Profilmenü für/ });
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await expect(magnifier).toBeFocused();
  await expect(magnifier).not.toHaveAttribute('aria-current');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-hint')).toBeVisible();
  await expect(magnifier).toHaveAttribute('aria-current', 'page');
  await expect(home).not.toHaveAttribute('aria-current');

  // The clock between the two is no stop.
  await page.keyboard.press('ArrowRight');
  await expect(avatar).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(magnifier).toBeFocused();

  // Up from the keyboard's left edge, far from the magnifier, and Back both land on it.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(magnifier).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(magnifier).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(home).toBeFocused();
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(home).toHaveAttribute('aria-current', 'page');
});

test('search: OK on a box set card opens the box set, and Back lands on that card with the query and results as they were', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ boxSet: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();

  // "sag", as in the search flow above.
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  };
  await press('ArrowDown', 2);
  await press('ArrowRight', 4);
  await page.keyboard.press('Enter');
  await press('ArrowUp', 2);
  await press('ArrowLeft', 4);
  await page.keyboard.press('Enter');
  await press('ArrowRight', 6);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();

  await page.keyboard.press('ArrowRight');
  const card = page.getByTestId('row-search-boxsets').getByRole('button');
  await expect(card).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('boxset-title')).toHaveText('Saga Box Set');
  await expect(page.getByTestId('boxset-meta')).toContainText('FILMREIHE');

  await page.keyboard.press('Escape');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByTestId('search-count')).toHaveText('2 Ergebnisse');
  await expect(card).toBeFocused();
  await expect(page.getByRole('button', { name: 'Suche', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
});

test('search: a query wider than the field keeps its end and the caret in view', async ({
  page,
}) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  // "m" is in the second row, sixth column.
  await page.keyboard.press('ArrowDown');
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('osk-m')).toBeFocused();
  for (let i = 0; i < 40; i += 1) await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('m'.repeat(40));
  const field = page.getByTestId('search-field');
  const text = page.getByTestId('search-text');
  // The text is wider than the field and shifted left: the field's right edge shows its end.
  await expect
    .poll(async () => {
      const f = (await field.boundingBox())!;
      const t = (await text.boundingBox())!;
      return t.x < f.x && t.x + t.width <= f.x + f.width;
    })
    .toBe(true);
});

// The Magic Remote wheel presses Up and Down (one step per 100 px, at most one per 120 ms). The
// pointer is wherever it is; the wheel works on the window, not on an element.
const WHEEL_GAP_MS = 200;

test('Magic Remote wheel: on Home it moves the focus between the rows, down and up', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({});
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  // Home's first row is in; a Down before that has no row to enter (the skeleton takes no focus).
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();

  await page.mouse.wheel(0, 100);
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await page.waitForTimeout(WHEEL_GAP_MS);
  await page.mouse.wheel(0, -100);
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
});

test('Magic Remote wheel: a long biography dialog scrolls its text', async ({ page }) => {
  const { origin } = await startFakeSilo({ tall: true, longBio: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  // The pills row (this file has subtitles only) sits between the buttons and the strip.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Dana Director/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('person-name')).toHaveText('Ann Actor');
  await expect(page.getByRole('tab', { name: 'Alle', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeFocused();
  await page.keyboard.press('Enter');
  const scroll = page.getByTestId('synopsis-scroll');
  await expect(scroll).toHaveAttribute('data-more-below', 'true');
  await expect(scroll).toHaveAttribute('data-more-above', 'false');

  await page.mouse.wheel(0, 100);
  await expect(scroll).toHaveAttribute('data-more-above', 'true');
  await page.waitForTimeout(WHEEL_GAP_MS);
  await page.mouse.wheel(0, -100);
  await expect(scroll).toHaveAttribute('data-more-above', 'false');
  // The focus stayed on Close; the wheel only moved the text.
  await expect(page.getByRole('button', { name: 'Schließen' })).toBeFocused();
});

test('Magic Remote wheel: in a long filter list it moves the focus and the list follows', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ seriesLibrary: true, genres: 40, rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title').first()).toBeVisible();
  // Mediathek, Sammlungen, the sort button, the filter button.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  // The facets come from the server: until Genre is the focused row, OK would press whatever the
  // panel focused while it loaded (Done), not open Genre.
  await expect(page.getByRole('button', { name: /^Genre/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitemcheckbox', { name: 'Action' })).toBeFocused();
  for (let i = 0; i < 41; i += 1) {
    await page.mouse.wheel(0, 100);
    await page.waitForTimeout(130);
  }
  const item = page.getByRole('menuitemcheckbox', { name: 'Genre 40', exact: true });
  await expect(item).toBeFocused();
  await expect
    .poll(async () => {
      const box = (await item.boundingBox())!;
      const list = (await page.locator('.lib-panel-list').boundingBox())!;
      return box.y >= list.y - 1 && box.y + box.height <= list.y + list.height + 1;
    })
    .toBe(true);
  expect(await page.locator('.lib-panel-list').evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

test('Magic Remote wheel: on the settings screen in a small window nothing scrolls natively', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  // Down to This TV, into its rows and down to the last one (still watching).
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await page.setViewportSize({ width: 1920, height: 620 });
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: '5', exact: true })).toBeFocused();
  await page.evaluate('window.scrollTo(0, 0)');
  // The still-watching row is the last one: Down has nowhere to go, so the wheel must not fall back
  // to scrolling the page by itself.
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(WHEEL_GAP_MS);
  await page.mouse.wheel(0, 400);
  await expect(page.getByRole('radio', { name: '5', exact: true })).toBeFocused();
  expect(await page.evaluate<number>('window.scrollY')).toBe(0);
  expect(await page.evaluate<number>(`document.querySelector('.settings-pane').scrollTop`)).toBe(0);
});

async function openSecondTitleDetail(page: Page, themeMusic: boolean) {
  const { origin, seen } = await startFakeSilo({ themeMusic });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  return { seen };
}

test('detail page: with theme music on, the grant is requested for the title theme and the page stays quiet when the audio fails', async ({
  page,
}) => {
  const { seen } = await openSecondTitleDetail(page, true);
  const grants = () =>
    seen.filter((entry) => entry.path === '/api/v2/catalog/items/42/themes/5/playback');
  await expect.poll(() => grants().length).toBeGreaterThanOrEqual(1);
  const grant = seen.find((entry) => entry.path.endsWith('/themes/5/playback'));
  expect(grant?.method).toBe('POST');
  expect(grant?.profileId).toBe('profile-1');
  expect(JSON.parse(grant?.body ?? '{}')).toHaveProperty('accepted_formats');
  // The audio file answers 404: the stream is retried once with a new grant, then it stays quiet.
  await expect
    .poll(() => seen.filter((entry) => entry.path === '/audio/theme-grant.mp3').length)
    .toBe(2);
  await page.waitForTimeout(500);
  expect(grants().length).toBe(2);
  expect(seen.filter((entry) => entry.path === '/audio/theme-grant.mp3')).toHaveLength(2);
  // No credential is appended to the grant's URL.
  expect(seen.every((entry) => !entry.search.includes('token='))).toBe(true);
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
});

test('detail page: with theme music off, no capability or grant request is made', async ({
  page,
}) => {
  const { seen } = await openSecondTitleDetail(page, false);
  await page.waitForTimeout(500);
  expect(seen.some((entry) => entry.path.includes('/themes/'))).toBe(false);
});

async function openSecondTitle(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
}

/** Opens "Second Title" with a resume point of `position` of its 5400 s, and returns the pill's boxes. */
async function openWithPlayed(page: Page, position: number) {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    item.user_data = { ...item.user_data, position_seconds: position };
    await route.fulfill({ response, json: item });
  });
  const { origin } = await startFakeSilo({});
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect(page.getByTestId('detail-play-fill')).toBeVisible();
}

const boxOf = async (page: Page, testId: string) => {
  const box = await page.getByTestId(testId).boundingBox();
  if (box === null) throw new Error(`${testId} has no box`);
  return box;
};

test('detail page: the played share is a thin line near the bottom of an evenly coloured Play pill', async ({
  page,
}) => {
  // 1800 of 5400 s: a third.
  await openWithPlayed(page, 1800);
  // Take the focus off Play, so the pill is not scaled by 1.02 and the boxes are the CSS ones.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('detail-primary')).not.toBeFocused();
  await page.waitForTimeout(400);
  const pill = await boxOf(page, 'detail-primary');
  const track = await boxOf(page, 'detail-play-track');
  const fill = await boxOf(page, 'detail-play-fill');
  expect(track.height).toBeCloseTo(5, 1);
  expect(track.x - pill.x).toBeCloseTo(28, 1);
  expect(pill.x + pill.width - (track.x + track.width)).toBeCloseTo(28, 1);
  expect(pill.y + pill.height - (track.y + track.height)).toBeCloseTo(10, 1);
  expect(fill.x).toBeCloseTo(track.x, 1);
  expect(fill.height).toBeCloseTo(track.height, 1);
  expect(Math.abs(fill.width - track.width / 3)).toBeLessThanOrEqual(0.5);
  await expect(page.getByTestId('detail-play-fill')).toHaveCSS(
    'background-color',
    'rgb(20, 20, 23)',
  );
  await expect(page.getByTestId('detail-play-track')).toHaveCSS(
    'background-color',
    'rgba(20, 20, 23, 0.1)',
  );
  // Nothing covers the pill: it holds the track, the icon and the label, and no other element.
  type Node = { tagName: string; getAttribute(name: string): string | null };
  const children = await page
    .getByTestId('detail-primary')
    .evaluate((el) =>
      (Array.from((el as unknown as { children: Node[] }).children) as Node[]).map(
        (child) => `${child.tagName}.${child.getAttribute('class') ?? ''}`,
      ),
    );
  expect(children.map((name) => name.split('.')[0])).toEqual(['SPAN', 'svg', 'SPAN']);
  expect(children[0]).toBe('SPAN.detail-play-track');
  expect(children[2]).toBe('SPAN.detail-play-label');
});

test('detail page: the focused Play pill grows but does not reach over the next button', async ({
  page,
}) => {
  // Resume is the longest label the fake offers for the primary button: the pill is at its widest.
  await openWithPlayed(page, 1800);
  const primary = page.getByTestId('detail-primary');
  await expect(primary).toBeFocused();
  await page.waitForTimeout(400);
  const play = await boxOf(page, 'detail-primary');
  const next = await page.locator('.detail-play + *').boundingBox();
  if (next === null) throw new Error('the button after Play has no box');
  const layoutWidth = await primary.evaluate(
    (el) => (el as unknown as { offsetWidth: number }).offsetWidth,
  );
  // Still grown, so the scale is not simply gone.
  expect(play.width).toBeGreaterThan(layoutWidth + 1);
  // The 4 px ring stays clear of the neighbour.
  expect(play.x + play.width + 4).toBeLessThanOrEqual(next.x);
});

test('detail page: a share too small to see still shows a 7 px fill', async ({ page }) => {
  // 54 of 5400 s: one per cent of a track about 250 px wide.
  await openWithPlayed(page, 54);
  const fill = await boxOf(page, 'detail-play-fill');
  expect(fill.width).toBeGreaterThanOrEqual(6.5);
});

test('detail page: AI translation in auto mode shows the running state, then the translated text marked as AI', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ translation: 'auto' });
  await openSecondTitle(page, origin);
  // The run starts by itself; the first re-read comes a second after the request.
  await expect(page.getByTestId('detail-translation')).toHaveText('Wird übersetzt …');
  await expect(page.getByTestId('detail-synopsis')).toHaveText('Der übersetzte Text.', {
    timeout: 10_000,
  });
  await expect(page.getByTestId('detail-translation')).toHaveText('Von KI übersetzt');
  const posts = seen.filter((e) => e.path === '/api/v2/catalog/items/m2/translate-description');
  expect(posts).toHaveLength(1);
  expect(JSON.parse(posts[0]!.body)).toEqual({ target_language: 'de' });
  await expect(page.getByRole('button', { name: 'Beschreibung übersetzen' })).toHaveCount(0);
});

test('detail page: AI translation in button mode is started with the remote from the pill, and the focus ends on Play', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ translation: 'button' });
  await openSecondTitle(page, origin);
  const translate = page.getByRole('button', { name: 'Beschreibung übersetzen' });
  await expect(translate).toBeVisible();
  const play = page.getByTestId('detail-primary');
  await expect(play).toBeFocused();
  expect(seen.some((e) => e.path.endsWith('/translate-description'))).toBe(false);
  // Play, watched, favourite, rating, More, Translate description.
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
  await expect(translate).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(translate).toHaveCount(0);
  await expect(play).toBeFocused();
  await expect(page.getByTestId('detail-synopsis')).toHaveText('Der übersetzte Text.', {
    timeout: 10_000,
  });
  await expect(page.getByTestId('detail-translation')).toHaveText('Von KI übersetzt');
  await expect(play).toBeFocused();
});

// The Magic Remote pointer moves the focus and nothing else: a hovered card at the edge of the
// screen is focused where it sits, the page and the strip stay put, and only the next key scrolls
// (user decision 2026-11-09, TV test: the page ran away under a cursor near the edge).
const transformOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => (el as { style: { transform: string } }).style.transform);

test('the Magic Remote pointer focuses a half-visible card at the right edge of a row without scrolling the strip or the page', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ longRow: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  // Home's first row is in; a Down before that has no row to enter (the skeleton takes no focus).
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const second = page.getByRole('button', { name: /Second Title/ });
  await expect(second).toBeFocused();
  const rows = '.home-rows-inner';
  expect(await transformOf(page, rows)).toBe('translateY(0px)');

  // The row's right edge: the card that starts on the screen and ends past it.
  const track = page.locator('[data-testid="row-continue_watching"] [data-testid="row-track"]');
  const before = await track.evaluate(
    (el) => (el as { style: { transform: string } }).style.transform,
  );
  const edgeKey = await page.evaluate(`(() => {
    const cards = Array.from(document.querySelectorAll('[data-testid="row-continue_watching"] [data-focus-key]'));
    const hit = cards.find((el) => {
      const r = el.getBoundingClientRect();
      return r.left < 1880 && r.right > 1920;
    });
    return hit ? hit.getAttribute('data-focus-key') : null;
  })()`);
  expect(edgeKey).not.toBeNull();
  const edge = page.locator(`[data-focus-key="${edgeKey}"]`);
  const box = (await edge.boundingBox())!;
  await page.mouse.move(Math.min(box.x + 60, 1910), box.y + box.height / 2);
  await expect(edge).toBeFocused();
  await page.waitForTimeout(700);
  expect(
    await track.evaluate((el) => (el as { style: { transform: string } }).style.transform),
  ).toBe(before);
  expect(await transformOf(page, rows)).toBe('translateY(0px)');

  // The next key moves on from the hovered card and shifts the strip as before.
  await page.keyboard.press('ArrowRight');
  await expect(edge).not.toBeFocused();
  await expect
    .poll(() => track.evaluate((el) => (el as { style: { transform: string } }).style.transform))
    .not.toBe(before);
});

test('the Magic Remote pointer over the Movies tab does not lift Home back to its carousel; keys still move the rows', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ longRow: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const second = page.getByRole('button', { name: /Second Title/ });
  await expect(second).toBeFocused();
  const stage = page.locator('.home-stage');
  await expect(stage).toHaveAttribute('data-rows', 'true');
  const stageTransform = () =>
    page.evaluate("getComputedStyle(document.querySelector('.home-stage')).transform");
  const rows = '.home-rows-inner';
  // Let the stage's own move settle before taking its position.
  await page.waitForTimeout(700);
  const lifted = await stageTransform();
  const rowsAt = await transformOf(page, rows);

  // The pointer over the Movies tab highlights it and moves nothing. The bar is away with the rows:
  // the pointer reaches it through the top edge.
  await page.mouse.move(960, 20);
  const tab = page.getByRole('button', { name: 'Filme', exact: true });
  await tab.hover();
  await expect(tab).toBeFocused();
  await page.waitForTimeout(700);
  await expect(stage).toHaveAttribute('data-rows', 'true');
  expect(await stageTransform()).toBe(lifted);
  expect(await transformOf(page, rows)).toBe(rowsAt);

  // Back over a card, then a key: the rows move by keys as before.
  await second.hover();
  await expect(second).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(second).not.toBeFocused();
  await expect(stage).toHaveAttribute('data-rows', 'true');
});

test('the Magic Remote pointer focuses a card of a lower block on the detail page without scrolling the page', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ tall: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await expect(page.getByTestId('row-cast')).toBeVisible();
  const top = async (testId: string) => (await page.getByTestId(testId).boundingBox())!.y;
  const castTop = await top('row-cast');

  // The cast row is on screen below the hero: the pointer focuses its card, the page stays.
  const card = (await page.getByRole('button', { name: /Ann Actor/ }).boundingBox())!;
  await page.mouse.move(card.x + card.width / 2, Math.min(card.y + card.height / 2, 1070));
  await expect(page.getByRole('button', { name: /Ann Actor/ })).toBeFocused();
  await page.waitForTimeout(700);
  expect(await top('row-cast')).toBe(castTop);

  // The next key scrolls: Down brings the similar row to the top safe-area line.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Similar 1/ })).toBeFocused();
  await expect.poll(async () => Math.abs((await top('row-similar')) - 54)).toBeLessThanOrEqual(2);
});

test('rows do not wait for the home capabilities: Home and the Series tab show their rows while that request never answers', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    seriesLibrary: true,
    homeCapabilitiesNeverAnswer: true,
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 5000 });
  expect(seen.some((e) => e.path === '/api/v2/home/capabilities')).toBe(true);
  const sections = seen.find((e) => e.path === '/api/v2/home/sections');
  expect(sections?.search ?? '').not.toContain('item_limit');

  // Movies tab: its Recommended row shows although the capabilities are still pending.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich'], {
    timeout: 5000,
  });

  // Series tab: no skeleton is left waiting (the fake series library has no sections to show).
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await expect(page.getByTestId('row-skeleton')).toHaveCount(0, { timeout: 5000 });
});

/**
 * Tells the player's video that its first frame is there, and waits until the player shows it.
 * Before the first frame only Back works, so a key pressed too early is rightly ignored. The label
 * of Play/Pause is no sign of the frame (it reads Pause from the start, as the player autoplays);
 * the loading cue is: it shows while no frame is in and leaves in the render that takes it in.
 */
async function announceFirstFrame(page: Page) {
  await expect(page.getByTestId('player-cue')).toBeVisible();
  await page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
}

test('player controls: a key opens the overlay on the scrubber, Up reaches Exit, the gear menu opens and closes, Exit and Back leave, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  await expect(play).toBeFocused();
  // The episodes tell Play what the watch state is; before that the player asks for itself.
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();

  const osd = page.getByTestId('player-osd');
  await expect(osd).toHaveAttribute('data-visible', 'false');
  // Before the first frame only Back works: a key changes nothing.
  await page.keyboard.press('ArrowUp');
  await expect(osd).toHaveAttribute('data-visible', 'false');
  // Media never plays in this test; the engine is told the first frame is there.
  await announceFirstFrame(page);

  // The first key only opens the overlay, with the focus on the scrubber.
  await page.keyboard.press('ArrowUp');
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  // Up from the scrubber reaches Exit, top left; Down returns to the scrubber.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  // Down reaches the buttons on Play/Pause (showing what it does now: pause).
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: '30 Sekunden vor' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: '10 Sekunden zurück' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();

  // Down to the row, Right to the settings gear (the fake plan offers a quality), Enter opens its
  // menu above the button with the checked quality focused; Down moves in it, Back closes it with
  // the focus on the gear, and the overlay stays.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeFocused();
  await page.keyboard.press('Enter');
  const menu = page.getByTestId('player-menu-settings');
  await expect(menu).toBeVisible();
  const auto = page.getByRole('menuitemradio', { name: 'Automatisch', exact: true });
  await expect(auto).toBeFocused();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: '1080p' })).toBeFocused();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeFocused();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByTestId('player')).toBeVisible();

  // Back hides the overlay; Down with the overlay hidden only shows it again.
  await page.keyboard.press('Escape');
  await expect(osd).toHaveAttribute('data-visible', 'false');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  await expect(page.getByTestId('player-menu-settings')).toHaveCount(0);

  // Exit, reached with Up from the scrubber, leaves the player and stops the session.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(play).toBeVisible();
  // Leaving while the start is still in flight ends the session when its answer arrives, 2 s after
  // the video was unloaded (STOP_AFTER_UNLOAD_MS); the default 5 s is too tight on a slow machine.
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      { timeout: 15_000 },
    )
    .toBe(true);

  // Back with the overlay hidden leaves at once.
  await play.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
});

test('player: OK with the overlay hidden and a click on the picture pause and resume', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-cue')).toBeVisible();
  // No media plays here: the element is given a play state of its own, which the events follow.
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    let paused = false;
    Object.defineProperty(video, 'paused', { get: () => paused });
    video.play = () => {
      paused = false;
      video.dispatchEvent(new Event('play'));
      video.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
    video.pause = () => {
      paused = true;
      video.dispatchEvent(new Event('pause'));
    };
    video.dispatchEvent(new Event('playing'));
  })()`);

  const osd = page.getByTestId('player-osd');
  // The loading cue leaves in the render that takes the first frame in (the Pause label reads Pause
  // from the start and proves nothing).
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
  await expect(osd).toHaveAttribute('data-visible', 'false');

  // OK with the overlay hidden pauses at once and shows the overlay on Play/Pause; OK again resumes.
  await page.keyboard.press('Enter');
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();

  // The pointer opens the overlay by moving; a click in the middle of the picture then pauses, and
  // another click resumes. The overlay stays up throughout.
  await page.mouse.move(960, 400);
  await page.mouse.move(970, 420);
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await page.mouse.click(960, 400);
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await page.mouse.click(960, 400);
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  // The bottom part of the overlay is no control either: its empty space is the picture.
  await page.mouse.click(960, 1050);
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
});

test('player: Next episode stops the session, opens the next episode in its place, and Back leaves to where the first one was started, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  // The Play key on the rewatch card of Continue Watching plays at once.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await announceFirstFrame(page);
  // The first episode has no Previous (a spacer) and a Next once the season reads are in.
  await expect(
    page.getByRole('button', { name: 'Nächste Folge', includeHidden: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Vorherige Folge', includeHidden: true }),
  ).toHaveCount(0);

  // Up opens the overlay on the scrubber, Down moves to Pause, Right twice to Next episode.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Nächste Folge' })).toBeFocused();
  await page.keyboard.press('Enter');

  // The old session was ended, a new one started, and the player names the next episode.
  await expect
    .poll(
      () => seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/playback/start').length,
    )
    .toBe(2);
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      { timeout: 15_000 },
    )
    .toBe(true);
  expect(seen.some((e) => e.path === '/api/v2/watch/e12')).toBe(true);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.2');
  // Back (before the first frame) leaves the player for Continue Watching, where it started.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
});

test('player: repeated stalls ask to lower the quality, Lower sends a quality_change replan and the undo pill follows, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, buffering: 'ask' });
  // The stall rules run on real time (10 s grace); the clock is moved instead of waited for.
  await page.clock.install();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  await expect(play).toBeFocused();
  // The episodes tell Play what the watch state is; before that the player asks for itself.
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();

  await expect(page.getByTestId('player-cue')).toBeVisible();
  // Media never plays in this test: the first frame and the metadata are announced by hand, and
  // the element is told it is not paused (autoplay may be blocked in the test browser).
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    Object.defineProperty(video, 'paused', { value: false });
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('playing'));
  })()`);
  // The loading cue leaves in the render that takes the first frame in (the Pause label reads Pause
  // from the start and proves nothing).
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
  // The startup grace is over; then two stalls of 1.5 s.
  await page.clock.fastForward(11_000);
  const stall = async () => {
    // Media data arrived just before: the link is not silent.
    await page.evaluate("document.querySelector('video').dispatchEvent(new Event('progress'))");
    await page.evaluate("document.querySelector('video').dispatchEvent(new Event('waiting'))");
    await page.clock.fastForward(1_500);
    await page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");
  };
  await stall();
  await page.clock.fastForward(1_000);
  await stall();

  const prompt = page.getByTestId('player-buffering');
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Wiedergabe puffert immer wieder');
  const lower = page.getByTestId('player-buffering-lower');
  await expect(lower).toBeFocused();
  await expect(lower).toHaveText('Qualität senken');
  expect(seen.some((e) => e.path.endsWith('/replan'))).toBe(false);

  await page.keyboard.press('Enter');
  await expect.poll(() => seen.some((e) => e.path.endsWith('/replan'))).toBe(true);
  const replan = JSON.parse(seen.find((e) => e.path.endsWith('/replan'))!.body) as Record<
    string,
    unknown
  >;
  expect(replan).toMatchObject({
    operation: 'quality_change',
    quality_preference: 'auto',
    bandwidth_estimate_kbps: 7000,
  });
  await expect(page.getByTestId('player-buffering-restore')).toBeFocused();
  await expect(page.getByTestId('player-buffering-restore')).toHaveText(
    'Qualität wiederherstellen',
  );
});

test('detail page: Back from the More dialog returns the focus to More, from the resume dialog to Play', async ({
  page,
}) => {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    item.user_state = {
      in_watchlist: false,
      is_favorite: false,
      not_interested: false,
      played: false,
    };
    await route.fulfill({ response, json: item });
  });
  const { origin } = await startFakeSilo({});
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  // Play, watched, favourite, rating, More.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
  const more = page.getByRole('button', { name: 'Weitere Aktionen' });
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('more-menu')).toBeVisible();
  // The dialog has taken the focus; a viewer takes a moment before Back.
  await expect(page.getByTestId('more-menu').getByRole('button').first()).toBeFocused();
  await page.waitForTimeout(400);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('more-menu')).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(more).toBeFocused();
  // The resume dialog (the movie is half way through) gives the focus back to Play.
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('resume-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('resume-dialog')).toHaveCount(0);
  await expect(page.getByTestId('detail-primary')).toBeFocused();
});

test('detail page: the action row shows a selection effect on the primary button and the stars, and its colours', async ({
  page,
}) => {
  await page.route('**/api/v2/catalog/items/m2*', async (route) => {
    const response = await route.fetch();
    const item = await response.json();
    item.user_state = {
      in_watchlist: false,
      is_favorite: true,
      not_interested: false,
      played: false,
    };
    // 7 of 10: three full stars, a half star and an empty one.
    item.user_rating = 7;
    await route.fulfill({ response, json: item });
  });
  const { origin } = await startFakeSilo({});
  await openSecondTitle(page, origin);
  const primary = page.getByTestId('detail-primary');
  await expect(primary).toBeFocused();
  // LG's checklist wants a selection effect on every object: a ring and a slight growth.
  await expect(primary).toHaveCSS('transform', 'matrix(1.02, 0, 0, 1.02, 0, 0)');
  await expect(primary).toHaveCSS('box-shadow', /0px 0px 0px 4px/);
  // The red heart and the yellow stars.
  await expect(page.locator('.detail-heart[data-filled="true"]')).toHaveCSS(
    'color',
    'rgb(248, 113, 113)',
  );
  const fillOf = (fill: string) =>
    page.locator(`.detail-star[data-fill="${fill}"] > .detail-star-fill`);
  await expect(fillOf('full').first()).toHaveCSS('color', 'rgb(250, 204, 21)');
  await expect(fillOf('full').first()).toHaveCSS('display', 'block');
  // A half star is its filled copy cut to the left half; an empty star shows no filled copy.
  await expect(fillOf('half')).toHaveCSS('display', 'block');
  await expect(fillOf('half')).toHaveCSS('clip-path', 'inset(0px 50% 0px 0px)');
  await expect(fillOf('empty')).toHaveCSS('display', 'none');
  // The stars take the same kind of effect when they have the focus.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  const stars = page.locator('.detail-stars');
  await expect(stars).toBeFocused();
  await expect(stars).toHaveCSS('transform', 'matrix(1.04, 0, 0, 1.04, 0, 0)');
  await expect(stars).toHaveCSS('box-shadow', /0px 0px 0px 4px/);
});

test('detail page: scrolled down a long episode grid, no row above the viewport shows at its top edge', async ({
  page,
}) => {
  await page.route('**/api/v2/catalog/series/s1/seasons/1/episodes*', async (route) => {
    const items = Array.from({ length: 12 }, (_, i) => ({
      content_id: `e1${i + 1}`,
      season_number: 1,
      episode_number: i + 1,
      title: `Episode 1.${i + 1}`,
      runtime: 45,
      overview:
        'A synopsis that runs over the three lines of the caption and a bit further. '.repeat(3),
    }));
    await route.fulfill({ json: { items } });
  });
  await openSeriesDetail(page, false, 1);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Episode 1.11/ })).toBeFocused();
  await page.waitForTimeout(800);
  const top = (await page.locator('.detail-episode-grid .grid-viewport').boundingBox())!.y;
  // A card that starts above the viewport's top edge and is not drawn invisible.
  const above = await page
    .locator('.card-episode')
    .evaluateAll(
      (els, edge) =>
        els.filter(
          (el) =>
            el.getBoundingClientRect().top < edge &&
            el.ownerDocument.defaultView!.getComputedStyle(el.parentElement!).opacity !== '0',
        ).length,
      top,
    );
  expect(top).toBeGreaterThan(0);
  expect(above).toBe(0);
});

test('detail page: the version, audio and subtitle pills with the remote, and the focus stays on the pill', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ pills: true });
  await openSecondTitle(page, origin);
  const trackWrites = () =>
    seen.filter((entry) => entry.path.startsWith('/api/v2/audio-prefs/') && entry.method === 'PUT');
  // The sharpest file is the one the page describes: its runtime and its badges.
  await expect(page.locator('.detail-chip')).toHaveText(['2021', '1 Std. 35 Min.']);
  await expect(page.locator('.detail-badge')).toHaveText(['2160P', 'HDR', 'TrueHD']);

  // Down from the far right button of the row (More) and from Play: the pills row, on its first pill.
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Weitere Aktionen' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-version')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-version')).toBeFocused();
  await expect(page.getByTestId('pill-version')).toContainText('2160p · HEVC · HDR · TrueHD');
  await expect(page.getByTestId('pill-audio')).toContainText('Automatisch: Deutsch · EAC3 · 5.1');
  await expect(page.getByTestId('pill-subtitles')).toContainText(
    'Automatisch: Deutsch (Erzwungen) · SRT',
  );

  // OK opens the list on the checked file; Down and OK pick the other one. The chips and the
  // badges follow it, and nothing is written to the server.
  await page.keyboard.press('Enter');
  const versions = page.getByTestId('pill-version-dialog');
  await expect(versions).toBeVisible();
  await expect(versions.getByRole('radio')).toHaveCount(2);
  await expect(versions.getByRole('radio').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(versions).toHaveCount(0);
  await expect(page.locator('.detail-chip')).toHaveText(['2021', '1 Std. 30 Min.']);
  await expect(page.locator('.detail-badge')).toHaveText(['1080P', 'EAC3']);
  await expect(page.getByTestId('pill-version')).toContainText('1080p · H264 · AAC');
  // The screen's focus restore runs after about 300 ms: the focus must still be on the pill.
  await page.waitForTimeout(400);
  await expect(page.getByTestId('pill-version')).toBeFocused();
  expect(trackWrites()).toHaveLength(0);

  // Right to Audio: Down twice to the second track, OK picks it and saves it for the title.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('pill-audio')).toBeFocused();
  await page.keyboard.press('Enter');
  const audio = page.getByTestId('pill-audio-dialog');
  await expect(audio.getByRole('radio')).toHaveCount(3);
  await expect(audio.getByRole('radio').first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(audio).toHaveCount(0);
  await expect(page.getByTestId('pill-audio')).toContainText('Englisch · AAC · Stereo');
  await expect.poll(() => trackWrites().length).toBe(1);
  expect(trackWrites()[0]!.path).toBe('/api/v2/audio-prefs/m2');
  expect(JSON.parse(trackWrites()[0]!.body)).toMatchObject({
    audio_track_index: 1,
    audio_language: 'en',
  });
  await page.waitForTimeout(400);
  await expect(page.getByTestId('pill-audio')).toBeFocused();

  // Back closes a list onto the same pill, and the focus stays there.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  await page.keyboard.press('Enter');
  const subtitles = page.getByTestId('pill-subtitles-dialog');
  await expect(subtitles.getByRole('radio', { name: /Second.Title.2021.WEB/ })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(subtitles).toHaveCount(0);
  await page.waitForTimeout(400);
  await expect(page.getByTestId('pill-subtitles')).toBeFocused();
  // Up leaves the pills for the buttons above them, from any pill.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
});

const pageOffset = (page: Page) =>
  page.locator('.detail-page').evaluate((el) => {
    const w = el.ownerDocument.defaultView!;
    return new w.DOMMatrix(w.getComputedStyle(el).transform).f;
  });

async function openLongMovie(page: Page, options: FakeOptions) {
  const { origin } = await startFakeSilo({ longMovie: true, titleArt: true, ...options });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-logo')).toBeVisible();
  await expect(page.getByTestId('pill-subtitles')).toBeVisible();
  await expect(page.getByTestId('detail-primary')).toBeFocused();
}

/** The lines the synopsis draws and needs, and the bottom of the pills row in the window. */
async function heroFit(page: Page) {
  const synopsis = await page.getByTestId('detail-synopsis').evaluate((el) => {
    const lineHeight = parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).lineHeight);
    return {
      lines: Math.round(el.clientHeight / lineHeight),
      contentLines: Math.round(el.scrollHeight / lineHeight),
    };
  });
  const pills = (await page.locator('.detail-pills').boundingBox())!;
  return { ...synopsis, pillsBottom: pills.y + pills.height };
}

test('detail page: a long movie hero gives its synopsis lines up so the pills end in the safe area, and More opens the rest', async ({
  page,
}) => {
  await openLongMovie(page, {});
  // Many lines of text, six at the most on a movie: fewer are drawn, and the pills end above the
  // 5 % bottom safe line (1080 - 54 = 1026) with the page at its origin.
  const fit = await heroFit(page);
  expect(fit.contentLines).toBeGreaterThanOrEqual(9);
  expect(fit.lines).toBeGreaterThanOrEqual(2);
  expect(fit.lines).toBeLessThan(6);
  expect(fit.pillsBottom).toBeLessThanOrEqual(1026);
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeVisible();
  expect(await pageOffset(page)).toBe(0);

  // Down to the pills and Up again do not move the page.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-audio')).toBeFocused();
  await page.waitForTimeout(500);
  expect(await pageOffset(page)).toBe(0);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await page.waitForTimeout(500);
  expect(await pageOffset(page)).toBe(0);

  // What the lines cut is one OK away: Up to Mehr, and the dialog has the whole text.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Mehr' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('synopsis-full')).toContainText('THE END');
});

test('detail page: a long movie hero in a short window keeps two synopsis lines and scrolls the pills in, and back', async ({
  page,
}) => {
  // The pills no longer wrap at the hero's full width, so the window is short: even two synopsis
  // lines (the least) leave the hero ending below the bottom safe line (800 - 54 = 746).
  await page.setViewportSize({ width: 1920, height: 800 });
  await openLongMovie(page, { pills: true });
  const fit = await heroFit(page);
  expect(fit.lines).toBe(2);
  expect(fit.pillsBottom).toBeGreaterThan(746);
  expect(await pageOffset(page)).toBe(0);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('pill-version')).toBeFocused();
  await expect.poll(async () => (await heroFit(page)).pillsBottom).toBeLessThanOrEqual(746);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect.poll(async () => (await heroFit(page)).pillsBottom).toBeGreaterThan(746);
});

test('detail page: a movie with a short synopsis shows all of it and no More', async ({ page }) => {
  const { origin } = await startFakeSilo({ pills: true, titleArt: true });
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('detail-synopsis')).toHaveText(
    'The second title, half way through.',
  );
  await expect(page.getByRole('button', { name: 'Mehr' })).toHaveCount(0);
  const synopsis = (await page.getByTestId('detail-synopsis').boundingBox())!;
  expect(Math.round(synopsis.height)).toBe(36);
});

test('cards: a Home row card shows the profile badges top left and the watch state top right, 16 px round, 20 px text', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ badges: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const first = page.getByRole('button', { name: /First Title/ }).first();
  await expect(first).toBeVisible({ timeout: 10_000 });

  // The default badges of the server: resolution, range and audio top left, the release bottom left.
  const badges = first.locator('.badge-stack-top-left .badge');
  await expect(badges).toHaveText([/1080p/i, 'DV', 'EAC3']);
  // The pill preset draws a monitor before the resolution and a speaker before the audio codec,
  // none before the Dolby Vision wordmark.
  await expect(badges.nth(0).locator('svg')).toHaveCount(1);
  await expect(badges.nth(1).locator('svg')).toHaveCount(0);
  await expect(badges.nth(2).locator('svg')).toHaveCount(1);
  await expect(first.locator('.badge-stack-bottom-left .badge')).toHaveText('BluRay');
  // They read as upper case, in at least 20 px.
  const look = await badges.first().evaluate((el) => {
    const style = el.ownerDocument.defaultView!.getComputedStyle(el);
    return { size: parseFloat(style.fontSize), transform: style.textTransform };
  });
  expect(look.size).toBeGreaterThanOrEqual(20);
  expect(look.transform).toBe('uppercase');

  // A watched title has the green check in the top-right corner, the badges are on the left.
  const art = (await first.locator('.card-art').boundingBox())!;
  const check = (await first.getByTestId('watch-status-done').boundingBox())!;
  expect(check.x + check.width).toBeGreaterThan(art.x + art.width - 16);
  expect(check.y).toBeLessThan(art.y + 16);
  expect(check.width).toBeGreaterThanOrEqual(40);
  const badge = (await badges.first().boundingBox())!;
  expect(badge.x).toBeLessThan(art.x + 16);
  expect(badge.x + badge.width).toBeLessThan(check.x);

  // The art's corners are 16 px round.
  await expect(first.locator('.card-art')).toHaveCSS('border-radius', '16px');
  // Each card's art has its own compositor layer, so a focus move does not re-raster the row.
  await expect(first.locator('.card-art')).toHaveCSS('will-change', 'transform');
  await expect(first.locator('.art')).toHaveCSS('border-radius', '16px');

  // A started series shows how many episodes it has left, and has no file data for badges.
  const show = page.getByRole('button', { name: /A Show/ }).first();
  await expect(show.getByTestId('watch-status-left')).toHaveText('3');
  await expect(show.locator('.card-badges')).toHaveCount(0);
});

test('cards: the library grid draws badges on its posters', async ({ page }) => {
  const { origin } = await startFakeSilo({ badges: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('card-title')).toHaveCount(6);
  const grid = page.getByTestId('browse').locator('.card-grid');
  await expect(grid.first().locator('.badge-stack-top-left .badge')).toHaveText('4K');
  await expect(grid.first().locator('.card-art')).toHaveCSS('border-radius', '16px');
  await expect(grid.first().locator('.card-art')).toHaveCSS('will-change', 'transform');
});

test('cards: the seasons of a started series show the check and the episodes left', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true, posters: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('season-rail')).toBeVisible();
  const first = page.getByRole('button', { name: /Staffel 1/ });
  const second = page.getByRole('button', { name: /Staffel 2/ });
  await expect(first.getByTestId('watch-status-done')).toBeVisible();
  await expect(second.getByTestId('watch-status-left')).toHaveText('1');
  await expect(second.getByTestId('watch-status-done')).toHaveCount(0);
  await expect(first.locator('.card-art')).toHaveCSS('border-radius', '16px');
});

test('Home: the featured carousel turns every 8 s, stands still on its buttons, is paged from the indicator, and the hero shows the focused card in the rows, keyboard only', async ({
  page,
}) => {
  test.setTimeout(60_000);
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const carousel = page.getByTestId('hero-carousel');
  const slideNumber = page.getByTestId('hero-slide-number');
  await expect(carousel).toBeVisible({ timeout: 10_000 });

  // The featured section is the carousel, not a row; no kicker, the title as text, "01 -- 03".
  await expect(page.getByTestId('row-title')).toHaveText(['Weiterschauen', 'Kürzlich hinzugefügt']);
  await expect(slideNumber).toHaveText('01');
  await expect(page.getByTestId('hero-slide-count')).toHaveText('03');
  await expect(page.getByTestId('hero-title')).toHaveText('First Title');
  await expect(page.getByTestId('hero-synopsis')).toHaveText('First Title is on the carousel.');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Mehr Infos' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Diashow pausieren' })).toBeVisible();

  // The hero is 65 % of the window (702 px at 1080 p) below the top bar's 141 px, and it reaches the
  // top edge behind the bar, so it is 843 px high. The first row shows its title below it, inside
  // the safe area.
  const hero = await page.getByTestId('hero').boundingBox();
  expect(hero!.y).toBe(0);
  expect(hero!.height).toBe(843);
  const rowTitle = await page.getByTestId('row-title').first().boundingBox();
  expect(rowTitle!.y).toBeGreaterThanOrEqual(hero!.y + hero!.height - 1);
  expect(rowTitle!.y + rowTitle!.height).toBeLessThanOrEqual(1080 - 54);

  // Left alone, the carousel turns after 8 s.
  await expect(slideNumber).toHaveText('02', { timeout: 14_000 });
  await expect(page.getByTestId('hero-title')).toHaveText('Second Title');

  // Down from the tab bar lands on "Abspielen"; on the buttons the carousel stands still.
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.waitForTimeout(9000);
  await expect(slideNumber).toHaveText('02');

  // Right twice reaches the indicator; Right there pages to the next slide.
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Mehr Infos' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Diashow pausieren' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(slideNumber).toHaveText('03');

  // Down enters the first row; the hero shows the focused card and the carousel is out of sight.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '0');
  // Out of sight it also paints and animates nothing: no slide pictures, no running rail, so it
  // keeps no compositor layer (the card over it would need one too).
  await expect(page.getByTestId('hero-slide').first()).toHaveCSS('visibility', 'hidden');
  await expect(page.getByTestId('hero-rail-fill')).toHaveCSS('animation-name', 'none');
  await expect(page.getByTestId('hero-card').getByTestId('hero-title')).toHaveText('Second Title');

  // Up returns to the indicator it left, and the carousel to the slide it showed.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Diashow pausieren' })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '1');
  await expect(page.getByTestId('hero-slide').first()).toHaveCSS('visibility', 'visible');
  await expect(page.getByTestId('hero-rail-fill')).toHaveCSS('animation-name', 'hero-rail');
  await expect(slideNumber).toHaveText('03');
  await expect(page.getByTestId('hero-title')).toHaveText('Third Title');

  // OK on the indicator pauses; its name follows.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Diashow abspielen' })).toBeFocused();
});

test('Movies: Recommended opens with the carousel under the pills, Down reaches its buttons and then the rows, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const carousel = page.getByTestId('hero-carousel');
  await expect(carousel).toBeVisible();
  await expect(page.getByTestId('hero-slide-number')).toHaveText('01');
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);

  // The hero reaches the top edge of the window, behind the top bar and the pills (which stay on top
  // of it); below the bar it is what it was, 760 px.
  const hero = await page.getByTestId('hero').boundingBox();
  expect(hero!.y).toBeCloseTo(0, 0);
  expect(hero!.height).toBeCloseTo(760 + 141, 0);
  const pill = page.getByRole('tab', { name: 'Empfohlen' });
  const box = await pill.boundingBox();
  expect(box!.y).toBeGreaterThanOrEqual(hero!.y + 141);
  expect(box!.y + box!.height).toBeLessThanOrEqual(hero!.y + 141 + 200);
  const topmost = await page.evaluate(
    `document.elementFromPoint(${box!.x + box!.width / 2}, ${box!.y + box!.height / 2})?.closest('[role="tab"]')?.textContent ?? null`,
  );
  expect(topmost).toBe('Empfohlen');

  // Down from the pills reaches "Abspielen", Down again the first row, Up the button again.
  await page.keyboard.press('ArrowDown');
  await expect(
    page.getByTestId('library-screen').getByRole('tab', { name: 'Empfohlen' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /First Title/ })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '0');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expect(carousel).toHaveCSS('opacity', '1');
});

test("Home: the carousel's picture is as bright as the web's, only the left third and the bottom are shaded", async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible({ timeout: 10_000 });
  const brightnessAt = async (x: number, y: number) => {
    const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } });
    return page.evaluate(
      `(async () => {
        const img = new Image();
        img.src = 'data:image/png;base64,${png.toString('base64')}';
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 1;
        canvas.height = 1;
        const context = canvas.getContext('2d');
        context.drawImage(img, 0, 0);
        const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
        return (r + g + b) / 3;
      })()`,
    ) as Promise<number>;
  };
  // The right half, above the copy and below the top bar's gradient (240 px): the picture (200) at
  // 90 % brightness is 180; at least 85 % of it. The hero reaches the top edge, so the bottom fade
  // starts 141 px lower than it did under a band.
  await expect.poll(() => brightnessAt(1300, 300), { timeout: 10_000 }).toBeGreaterThanOrEqual(170);
  // The left third under the text is shaded.
  expect(await brightnessAt(100, 400)).toBeLessThan(100);
});

test('Home rows like the web: wide Continue Watching cards with three lines, the hero repeating them, posters with the year line and Explore all, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ }).first()).toBeVisible({
    timeout: 10_000,
  });

  const sizeOf = (card: ReturnType<typeof page.locator>) =>
    card.evaluate((el) => ({
      width: el.clientWidth,
      art: el.querySelector('.card-art')!.clientHeight,
    }));

  // Down into Continue Watching, then Right to the episode: a 315x177 card with its three lines.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  const episode = page.locator('.card-landscape:focus');
  await expect(episode).toBeFocused();
  expect(await sizeOf(episode)).toEqual({ width: 315, art: 177 });
  await expect(episode.getByTestId('card-title')).toHaveText('A Show');
  await expect(episode.getByTestId('card-episode')).toHaveText('Staffel 1 Folge 9 • Episode 1.9');
  await expect(episode.getByTestId('card-status')).toHaveText('Noch 35 Min.');
  // The hero repeats the lines once the focus has rested.
  await expect(page.getByTestId('hero-title')).toHaveText('A Show');
  await expect(page.getByTestId('hero-episode')).toHaveText('Staffel 1 Folge 9 • Episode 1.9');
  await expect(page.getByTestId('hero-status')).toHaveText('Noch 35 Min.');
  // The cards stand 335 px apart (315 + the web's 20 px gap).
  const lefts = await page
    .getByTestId('row-continue_watching')
    .locator('.row-slot')
    .evaluateAll((slots) => slots.map((slot) => slot.getBoundingClientRect().left));
  expect(lefts[1]! - lefts[0]!).toBe(335);

  // Down into Recently Added: 185x278 posters with the title and the year line; the hero follows
  // and drops the lines of the wide card.
  await page.keyboard.press('ArrowDown');
  const poster = page.locator('.card-poster:focus');
  await expect(poster).toBeFocused();
  expect(await sizeOf(poster)).toEqual({ width: 185, art: 278 });
  await expect(poster.getByTestId('card-title')).toBeVisible();
  await expect(poster.getByTestId('card-sub')).toHaveText(/^\d{4}( Serie)?$/);
  await expect(page.getByTestId('hero-title')).toHaveText(
    await poster.getByTestId('card-title').innerText(),
  );
  await expect(page.getByTestId('hero-episode')).toHaveCount(0);
  await expect(page.getByTestId('hero-status')).toHaveCount(0);

  // The row ends with the "Alle entdecken" card.
  // The series, the first and the third title come first.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /Alle entdecken/ })).toBeFocused();
});

test("Home: the focused wide card's hero shows the card's small picture and lays the full-HD one of the item read over it", async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ heroArt: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeFocused();

  const small = page.getByTestId('hero-backdrop');
  const large = page.getByTestId('hero-backdrop-full');
  await expect(small).toHaveAttribute('src', /\/img\/bd-card\.svg$/);
  await expect(large).toHaveAttribute('src', /\/img\/bd-bright\.svg$/);
  // It has loaded and is drawn: opaque, over the small picture, in the same box.
  await expect(large).toHaveAttribute('data-loaded', 'true');
  await expect(large).toHaveCSS('opacity', '1');
  const boxes = await Promise.all([small.boundingBox(), large.boundingBox()]);
  expect(boxes[1]).toEqual(boxes[0]);
  expect(boxes[0]!.width).toBeGreaterThan(1000);

  // The row asks for the 300 px backdrop; the item read for the hero's full-HD one.
  const sections = seen.find((e) => e.path === '/api/v2/home/sections');
  expect(sections?.search).toContain('backdrop_width=300');
  const read = seen.find((e) => e.path === '/api/v2/catalog/items/m2');
  expect(read?.search).toContain('backdrop_width=1920');
});

test('rows mode keeps the focused row inside the safe area: its last caption line ends at or above 1026 px, wide and poster rows on Home, a poster row on Movies', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, series: true, featured: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible({ timeout: 10_000 });
  // Where the focused card's caption ends, once the rows have settled under the focus.
  const captionEnd = async () => {
    await page.waitForTimeout(600);
    return page
      .locator('.card:focus .card-caption')
      .evaluate((el) => el.getBoundingClientRect().bottom);
  };

  // Down past the carousel's buttons into Continue Watching (wide), then into Recently Added.
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  expect(await captionEnd()).toBeLessThanOrEqual(1026);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  expect(await captionEnd()).toBeLessThanOrEqual(1026);

  // Movies: the Recommended view's first row.
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-slide-number')).toHaveText('01');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  expect(await captionEnd()).toBeLessThanOrEqual(1026);
});

/** The floating top bar: shown (fully opaque, on screen) or away (invisible and up out of the screen). */
async function expectBarShown(page: Page, shown: boolean) {
  const bar = page.getByTestId('topbar');
  await expect(bar).toHaveCSS('opacity', shown ? '1' : '0');
  await expect
    .poll(async () => {
      const box = (await bar.boundingBox())!;
      return box.y + box.height;
    })
    .toBe(shown ? 141 : 0);
}

/**
 * Rests the mouse inside the bar, like Playwright's mouse at (0, 0) on CI or a Magic Remote cursor
 * left at the top: the browser fires `mouseenter` when the layout under it changes, though nothing
 * moves, and the keys must hide the bar all the same.
 */
async function restPointerOnBar(page: Page) {
  await page.mouse.move(5, 5);
}

/** Opens the app on Home with the carousel showing, signed in as the fake server's one profile. */
async function openHome(page: Page, options: FakeOptions) {
  const { origin } = await startFakeSilo(options);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
}

test('floating top bar on Home: no band, the hero behind it from the top edge, the bar leaves with the rows and returns with the carousel, keyboard only', async ({
  page,
}) => {
  await openHome(page, { featured: true });
  await restPointerOnBar(page);
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  const bar = page.getByTestId('topbar');
  const at = async (loc: ReturnType<Page['locator']>) => (await loc.boundingBox())!;

  // At rest: nothing of its own behind the tabs but a gradient (black 72 % at the top, 56 % under the text,
  // nothing at the foot) that belongs to the bar; the hero starts at the top edge of the window.
  await expect(bar).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  const gradient = await page.evaluate(
    `getComputedStyle(document.querySelector('[data-testid="topbar"]'), '::before').backgroundImage`,
  );
  expect(gradient).toContain('linear-gradient');
  expect(gradient).toContain('rgba(0, 0, 0, 0.72) 0px');
  expect(gradient).toContain('rgba(0, 0, 0, 0.56) 112px');
  expect(gradient).toContain('rgba(0, 0, 0, 0) 100%');
  await expectBarShown(page, true);
  const hero = await at(page.getByTestId('hero'));
  expect(hero.y).toBe(0);
  expect(hero.height).toBe(843);
  // The bar's items sit where they did with a band: tabs on the 54 px safe line, 75 px high.
  const tab = await at(page.getByRole('button', { name: 'Start', exact: true }));
  expect([tab.y, tab.height]).toEqual([54, 75]);
  // The hero's text, buttons and pager stay at the screen positions they had below the band.
  expect((await at(page.getByTestId('hero-title'))).y).toBeCloseTo(546.4, 0);
  expect((await at(page.getByTestId('hero-synopsis'))).y).toBeCloseTo(677, 0);
  expect((await at(page.getByRole('button', { name: 'Abspielen' }))).y).toBeCloseTo(732, 0);
  expect((await at(page.getByRole('button', { name: 'Diashow pausieren' }))).y).toBeCloseTo(732, 0);

  // Down through the carousel's buttons into the rows: the bar leaves with the page, and the
  // focused row stays inside the safe area, with the rows where they were under the band.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  await expectBarShown(page, false);
  await page.waitForTimeout(600);
  const caption = await page.locator('.card:focus .card-caption').boundingBox();
  expect(caption!.y + caption!.height).toBeLessThanOrEqual(1026);
  expect((await at(page.getByTestId('row-title').first())).y).toBeCloseTo(605, 0);

  // Up to the carousel brings it back, Up again focuses the tab.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  await expectBarShown(page, true);
});

test('floating top bar on Home: a resting pointer in the top edge brings the bar back, hovering a tab moves nothing, and the bar leaves with the pointer', async ({
  page,
}) => {
  await openHome(page, { featured: true });
  await restPointerOnBar(page);
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  await expectBarShown(page, false);
  await page.waitForTimeout(600);
  const rowTitle = page.getByTestId('row-title').first();
  const rowsAt = (await rowTitle.boundingBox())!.y;

  // The pointer rests in the top edge: the bar returns; the content does not move.
  await page.mouse.move(960, 20);
  await expectBarShown(page, true);
  expect((await rowTitle.boundingBox())!.y).toBe(rowsAt);

  // Hover on a tab focuses it, and still nothing moves: the rows stay where the keys left them.
  const movies = page.getByRole('button', { name: 'Filme', exact: true });
  const movieBox = (await movies.boundingBox())!;
  await page.mouse.move(movieBox.x + movieBox.width / 2, movieBox.y + movieBox.height / 2);
  await expect(movies).toBeFocused();
  await page.waitForTimeout(600);
  expect((await rowTitle.boundingBox())!.y).toBe(rowsAt);
  await expectBarShown(page, true);

  // The pointer leaves the bar: it goes again, though the hovered tab still has the focus.
  await page.mouse.move(960, 600);
  await expectBarShown(page, false);
  expect((await rowTitle.boundingBox())!.y).toBe(rowsAt);

  // A key press that moves the focus back into the content leaves the bar away.
  await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
});

test('floating top bar on Home: a pointer that slips below the bar leaves it shown for a moment, and the wheel turned down hides it without the wait', async ({
  page,
}) => {
  await openHome(page, { featured: true });
  await restPointerOnBar(page);
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-landscape:focus')).toBeFocused();
  await expectBarShown(page, false);
  const bar = page.getByTestId('topbar');
  // The page's clock stands still from here on, so a slow machine cannot use up the grace period.
  await page.clock.install();
  await page.clock.pauseAt(Date.now() + 60_000);

  // The bar ends at 141 px: the pointer rests in it, then just below it.
  const slipBelow = async () => {
    await page.mouse.move(960, 20);
    await expectBarShown(page, true);
    await page.mouse.move(960, 135);
    await page.mouse.move(960, 143);
  };
  await slipBelow();
  await page.clock.runFor(799);
  await expect(bar).toHaveAttribute('data-hidden', 'false');
  await page.clock.runFor(1);
  await expectBarShown(page, false);

  // Again, and the wheel turned down: it goes though the clock stands still.
  await slipBelow();
  await expect(bar).toHaveAttribute('data-hidden', 'false');
  await page.mouse.wheel(0, 10);
  await expectBarShown(page, false);

  // Onto the top edge and off again without a pause: the browser may never see the pointer on the
  // bar, so it reports no leave. The bar goes all the same.
  await page.mouse.move(960, 20);
  await page.mouse.move(960, 143);
  await page.clock.runFor(799);
  await expect(bar).toHaveAttribute('data-hidden', 'false');
  await page.clock.runFor(1);
  await expectBarShown(page, false);
});

test('floating top bar on Movies: it stays over the carousel, leaves with the rows and with a scrolled Browse grid, and comes back at the top, keyboard only', async ({
  page,
}) => {
  await openHome(page, { featured: true, crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await expectBarShown(page, true);

  // Recommended: the switch lies 16 px below the bar, the hero reaches the top edge.
  const pills = (await page.getByRole('tab', { name: 'Empfohlen' }).boundingBox())!;
  expect(pills.y).toBe(157);
  expect((await page.getByTestId('hero').boundingBox())!.y).toBe(0);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  await expectBarShown(page, false);
  await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);

  // Browse: six titles and thirty more. At the top the bar is shown and the pills are below it.
  await page.keyboard.press('ArrowUp');
  await expect(
    page.getByTestId('library-screen').getByRole('tab', { name: 'Empfohlen' }),
  ).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(page.getByTestId('grid-track')).toBeVisible();
  await expectBarShown(page, true);
  // Down from the view switch enters the grid.
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  await expectBarShown(page, true);
  // Down the rows of the grid: once it has scrolled, the bar is gone.
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  // Back leaves the scrolled grid for its pill and then for the tab: the grid stays scrolled, but a
  // key has put the focus on the bar, so the bar is shown (an invisible tab must never have it).
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await expectBarShown(page, true);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  // Back up to the first row, the bar returns; Up again reaches the pills and the tabs.
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
});

/** What lies at a point: the class of the nearest library header or grid card, or null. */
async function topmostAt(page: Page, x: number, y: number) {
  return page.evaluate(
    `(() => {
      const el = document.elementFromPoint(${x}, ${y});
      if (el?.closest('.library-head')) return 'head';
      if (el?.closest('.grid-slot, .card')) return 'card';
      return el?.className ?? null;
    })()`,
  );
}

const centreOf = async (loc: Locator) => {
  const box = (await loc.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('library header on Movies, Recommended with a hero: it leaves with the top bar while the focus is in the rows, takes no pointer, and comes back with the carousel, the pointer at the top edge and a key', async ({
  page,
}) => {
  await openHome(page, { featured: true, crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  const head = page.locator('.library-head');
  const segment = page.getByRole('tab', { name: 'Mediathek' });
  const at = await centreOf(segment);
  await expect(head).toHaveCSS('opacity', '1');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card-poster:focus')).toBeFocused();
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  // Nothing of the header lies at the segment's place: the hero (or the rows) is there.
  expect(await topmostAt(page, at.x, at.y)).not.toBe('head');
  // A click where the segment was changes nothing.
  await page.mouse.click(at.x, at.y);
  await expect(page.getByTestId('browse')).toHaveCount(0);

  // The pointer resting at the top edge brings back the bar and the header together.
  await page.mouse.move(960, 5);
  await page.mouse.move(962, 6);
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  // It can travel from the bar to the header without either leaving.
  await page.mouse.move(at.x, at.y - 40, { steps: 4 });
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  // A key forgets the pointer, and the rows have the focus: both leave again.
  await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');

  // Up to the carousel: the header is back, and Up from the carousel reaches the selected segment.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await expect(head).toHaveCSS('opacity', '1');
  await expectBarShown(page, true);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await expect(head).toHaveCSS('opacity', '1');
});

test('library header on Movies, Recommended without a hero: it leaves with the top bar once the rows have scrolled, the row above is drawn in the band they left, and it comes back on the first row', async ({
  page,
}) => {
  await openMovies(page, { movieRows: 6 });
  await restPointerOnBar(page);
  const head = page.locator('.library-head');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  // At rest the first card sits at 310 px (measured with the reach rules removed): the reach moves
  // nothing.
  expect((await page.locator('.card:focus').boundingBox())!.y).toBe(310);
  await expect(head).toHaveCSS('opacity', '1');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  // The row above the focused one has scrolled up behind where the bar and the header were, and
  // is drawn there: a card of it lies under a point inside the 0-248 px band.
  const above = page.getByTestId('row-lib-1/rec3');
  const card = (await above.locator('.card').first().boundingBox())!;
  const bandY = (Math.max(card.y, 0) + Math.min(card.y + card.height, 248)) / 2;
  expect(card.y).toBeLessThan(248);
  expect(card.y + card.height).toBeGreaterThan(0);
  const hit = await page.evaluate(
    `document.elementFromPoint(${card.x + card.width / 2}, ${bandY})?.closest('[data-testid="row-lib-1/rec3"] .card') !== null`,
  );
  expect(hit).toBe(true);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  expect((await page.locator('.card:focus').boundingBox())!.y).toBe(310);
});

test('library header on Movies, Browse: it leaves with the top bar when the grid has scrolled, the grid is drawn up to the window edge with every card in place, and the pointer at the top edge brings back both', async ({
  page,
}) => {
  await openMovies(page, { crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('grid-track')).toBeVisible();
  const head = page.locator('.library-head');
  const segment = page.getByRole('tab', { name: 'Mediathek' });
  const sort = page.getByRole('button', { name: /^Sortierung/ });
  const segmentAt = await centreOf(segment);
  const sortAt = await centreOf(sort);
  const restBox = (await head.boundingBox())!;
  await expect(head).toHaveCSS('opacity', '1');
  await expectBarShown(page, true);

  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  const firstY = (await page.locator('.card:focus').boundingBox())!.y;
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  // It slides up like the bar: once the transition is done its box lies above where it rested.
  await expect
    .poll(async () => {
      const box = (await head.boundingBox())!;
      return box.y + box.height <= restBox.y + 1;
    })
    .toBe(true);
  // It takes no pointer where it actually sits now: over a grid card, in the translated box.
  const slid = (await head.boundingBox())!;
  expect(await topmostAt(page, 210, slid.y + slid.height / 2)).toBe('card');
  // The grid is drawn where the header and the bar were: a poster, not an empty strip. The
  // focused row sits where it sat before the grid reached up (262 px, measured on the old layout).
  expect(await topmostAt(page, sortAt.x, sortAt.y)).toBe('card');
  expect(await topmostAt(page, segmentAt.x, segmentAt.y)).toBe('card');
  const focusedY = (await page.locator('.card:focus').boundingBox())!.y;
  expect(firstY).toBe(262);
  expect(focusedY).toBe(262);

  // The pointer at the top edge brings back the bar and the header, over the grid; Sort opens.
  await page.mouse.move(960, 5);
  await page.mouse.move(962, 6);
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  await page.mouse.move(sortAt.x, sortAt.y - 60, { steps: 4 });
  await page.mouse.move(sortAt.x, sortAt.y, { steps: 4 });
  await expect(head).toHaveCSS('opacity', '1');
  await page.mouse.click(sortAt.x, sortAt.y);
  await expect(page.getByTestId('sort-list')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sort-list')).toHaveCount(0);

  // Back up the grid: the header is shown again with the bar, and Up from the first row reaches
  // it (the Sort button above the grid).
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  for (let i = 0; i < 15 && !(await sort.evaluate((el) => el.matches(':focus'))); i += 1)
    await page.keyboard.press('ArrowUp');
  await expect(sort).toBeFocused();
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
});

test('library header on Series, Collections: it leaves with the top bar when the grid has scrolled, the grid is drawn up to the window edge, and it comes back at the top', async ({
  page,
}) => {
  await openMovies(page, { seriesLibrary: true, collections: 30, crowded: true });
  await restPointerOnBar(page);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('collections')).toBeVisible();
  const head = page.locator('.library-head');
  const segment = page.getByRole('tab', { name: 'Sammlungen' });
  const segmentAt = await centreOf(segment);
  await expect(head).toHaveCSS('opacity', '1');
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('.card:focus')).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  await expect(head).toHaveCSS('opacity', '0');
  expect(await topmostAt(page, segmentAt.x, segmentAt.y)).toBe('card');
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
  await expect(head).toHaveCSS('opacity', '1');
  await page.keyboard.press('ArrowUp');
  await expect(segment).toBeFocused();
});

test('search: without CSS inset the screen fills the space below the top bar, keyboard only', async ({
  page,
}) => {
  // Drop the shorthand before Chromium parses it, so any fallback longhands still apply.
  let servedStylesheet = false;
  await page.route('**/*.css', async (route) => {
    const css = readFileSync(new URL(route.request().url()), 'utf-8');
    const body = css.replace(/([;{])\s*inset\s*:[^;}]*/gi, '$1');
    await route.fulfill({ contentType: 'text/css', body });
    servedStylesheet = true;
  });
  await openHome(page, {});
  expect(servedStylesheet).toBe(true);
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-field')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();

  const { width, height } = page.viewportSize()!;
  const bar = (await page.getByTestId('topbar').boundingBox())!;
  const top = bar.y + bar.height;
  expect(await page.getByTestId('search').boundingBox()).toEqual({
    x: 0,
    y: top,
    width,
    height: height - top,
  });
  expect((await page.getByTestId('search-field').boundingBox())!.y).toBeGreaterThanOrEqual(top);
  await expect(page.getByTestId('search-hint')).toBeInViewport({ ratio: 1 });
});

test('floating top bar on Search: nothing of the page lies under the tabs at rest, and the bar leaves when the results scroll', async ({
  page,
}) => {
  await openHome(page, { crowded: true });
  await restPointerOnBar(page);
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-hint')).toBeVisible();
  await expectBarShown(page, true);
  // At rest the field starts below the bar's band and the hint under it.
  expect((await page.getByTestId('search-field').boundingBox())!.y).toBeGreaterThanOrEqual(141);

  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('osk-a')).toBeFocused();
  const press = async (key: string, times = 1) => {
    for (let i = 0; i < times; i += 1) await page.keyboard.press(key);
  };
  // "sag": s is in the third row, fifth column of the keyboard.
  await press('ArrowDown', 2);
  await press('ArrowRight', 4);
  await page.keyboard.press('Enter');
  await press('ArrowUp', 2);
  await press('ArrowLeft', 4);
  await page.keyboard.press('Enter');
  await press('ArrowRight', 6);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('search-text')).toHaveText('sag');
  await expect(page.getByTestId('search-count')).toHaveText('32 Ergebnisse');
  await expectBarShown(page, true);

  // Into the titles and down their rows: the page scrolls, and the bar leaves.
  await page.keyboard.press('ArrowRight');
  await expect(page.locator('.card:focus')).toBeFocused();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowDown');
  await expectBarShown(page, false);
  // Back to the first row of the results: the bar comes back.
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowUp');
  await expectBarShown(page, true);
});

/**
 * No media plays in the fake server: the video element gets a playhead of its own, which the test
 * moves, and the events the player listens to are sent by hand. Call it once per episode that
 * starts (every episode has a new element).
 */
async function armVideo(page: Page) {
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    let time = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value; },
      configurable: true,
    });
    window.__moveTo = (seconds) => {
      time = seconds;
      video.dispatchEvent(new Event('timeupdate'));
    };
    window.__endVideo = () => video.dispatchEvent(new Event('ended'));
    video.dispatchEvent(new Event('playing'));
  })()`);
}
const moveTo = (page: Page, seconds: number) => page.evaluate(`window.__moveTo(${seconds})`);

/** Home to the rewatch card (the second card of Continue Watching), and the Play key on it. */
async function playRewatchFromHome(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
}

test('player: the end screen comes 30 s before the end, counts down after it and plays the next episode, and the last episode shows the finished state, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    rewatch: true,
    seasons: 1,
    upNext: { rich: true },
  });
  const starts = () =>
    seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/playback/start');
  await playRewatchFromHome(page, origin);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);

  // 40 s before the end nothing shows; at 30 s the end screen covers the picture and waits for the
  // credits to end.
  await moveTo(page, 2660);
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await expect(page.getByTestId('player-upnext')).toHaveCount(0);
  expect(seen.some((e) => e.path === '/api/v2/progress')).toBe(false);
  await moveTo(page, 2670);
  const end = page.getByTestId('player-end');
  await expect(end).toBeVisible();
  await expect(end.getByText('Als Nächstes', { exact: true })).toBeVisible();
  await expect(page.getByTestId('player-end-series')).toHaveText('A Show');
  await expect(page.getByTestId('player-end-code')).toHaveText('S1:F2');
  await expect(page.getByTestId('player-end-title')).toContainText(
    'The Long Night of the Patrol Car',
  );
  await expect(page.getByTestId('player-end-meta')).toHaveText('1. Januar 20262 Std. 8 Min.');
  await expect(page.getByTestId('player-end-waits')).toHaveText(
    'Startet automatisch nach dem Abspann',
  );
  await expect(page.getByRole('button', { name: 'Nächste Folge abspielen' })).toBeFocused();
  const covered = (await end.boundingBox())!;
  expect([covered.x, covered.y, covered.width, covered.height]).toEqual([0, 0, 1920, 1080]);

  // The layout of the web's wide end screen inside the safe area: the finishing episode plays in a
  // mini player on the left, one column of 640 px sits right of it, and nothing leaves 54..1026.
  // This is the tallest case: a title of two lines, an overview of two, the German note wrapped
  // under the button, and cards of three lines.
  const boxOf = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return [box.x, box.y, box.width, box.height].map(Math.round);
  };
  expect(await boxOf(page.locator('.player-video'))).toEqual([96, 306, 832, 468]);
  expect(await boxOf(page.getByTestId('player-end-mini'))).toEqual([96, 306, 832, 468]);
  await expect(page.getByTestId('player-end-mini')).toContainText(
    'Läuft noch · OK zum Zurückkehren',
  );
  const column = await boxOf(page.locator('.player-end-column'));
  expect(column[0]).toBeGreaterThanOrEqual(1024);
  expect(column[0]).toBe(1024);
  expect(column[2]).toBe(640);
  // The still is as wide as the column, 16:9 cropped to a capped height.
  const still = await boxOf(page.getByTestId('player-end-still'));
  expect(still[0]).toBe(1024);
  expect(still[2]).toBe(640);
  expect(still[3]).toBe(270);
  // The title wraps to two lines at most, and the German note wraps under the button.
  expect((await boxOf(page.getByTestId('player-end-title')))[3]).toBeLessThanOrEqual(64);
  const playBox = await boxOf(page.getByTestId('player-end-play'));
  const noteBox = await boxOf(page.getByTestId('player-end-waits'));
  expect(noteBox[1]!).toBeGreaterThanOrEqual(playBox[1]! + playBox[3]!);
  expect(noteBox[3]!).toBeGreaterThanOrEqual(28);
  // With the focus the button turns white and gets its ring; without it, it stays light (below).
  const playBackground = () =>
    page.evaluate(
      'getComputedStyle(document.querySelector(\'[data-testid="player-end-play"]\')).backgroundColor',
    );
  expect(await playBackground()).toBe('rgb(255, 255, 255)');
  // The row reads the progress list and the items' details, and leaves the playing series out.
  const ondeck = page.getByTestId('player-end-ondeck');
  const cards = ondeck.locator('.card-landscape');
  await expect(cards).toHaveCount(4);
  await expect(ondeck.getByTestId('card-title').first()).toHaveText('Second Title');
  await expect(ondeck.getByTestId('card-episode').first()).toHaveText(
    'S1:F4 · A Pilot With a Rather Long Title',
  );
  await expect(ondeck.getByTestId('card-status').nth(1)).toHaveText('noch 9 Min.');
  // 1350 s of 5400 s: a quarter of the bar's track.
  await expect(ondeck.getByTestId('card-progress').first()).toHaveAttribute('style', 'width: 25%;');
  const progressReads = seen.filter((e) => e.path === '/api/v2/progress');
  expect(progressReads).toHaveLength(1);
  expect(progressReads[0]!.search).toContain('status=in_progress');
  expect(progressReads[0]!.search).toContain('limit=20');
  // Three whole cards lie inside the column, the fourth waits outside it (the arrow keys bring it).
  for (let i = 0; i < 3; i += 1) {
    const card = await boxOf(cards.nth(i));
    expect(card[0]!).toBeGreaterThanOrEqual(1024);
    expect(card[0]! + card[2]!).toBeLessThanOrEqual(1024 + 640);
  }
  expect((await boxOf(cards.nth(3)))[0]!).toBeGreaterThanOrEqual(1024 + 640);
  expect((await boxOf(cards.first()))[2]).toBe(204);
  await expect(ondeck.getByTestId('card-badge')).toHaveCount(0);
  await expect(ondeck.locator('.watch-status')).toHaveCount(0);
  await expect(ondeck.getByTestId('card-progress').first()).toBeVisible();
  const heading = page.locator('.player-end-heading');
  const top = (await boxOf(heading))[1]!;
  expect(top).toBeGreaterThanOrEqual(54);
  // The last thing in the column is the On Deck row's captions: the bottom of each card's last
  // line is inside the row's visible box and inside the safe area, nothing is cut.
  const rowBox = await boxOf(ondeck.locator('.row-strip'));
  const rowBottom = rowBox[1]! + rowBox[3]!;
  // The whole column: from the heading down to the last card caption, inside the safe area.
  expect(rowBottom).toBeLessThanOrEqual(1026);
  const lines = ondeck.locator('.card-caption > :last-child');
  expect(await lines.count()).toBeGreaterThan(0);
  for (let i = 0; i < (await lines.count()); i += 1) {
    const line = await boxOf(lines.nth(i));
    expect(line[1]! + line[3]!).toBeLessThanOrEqual(rowBottom);
    expect(line[1]! + line[3]!).toBeLessThanOrEqual(1026);
  }
  // The row is as tall as its captions need: the card's art is 115 px, not the wide card's 177.
  expect((await boxOf(ondeck.locator('.card-art').first()))[3]).toBe(115);
  expect(await page.evaluate('document.documentElement.scrollHeight > window.innerHeight')).toBe(
    false,
  );

  // Down reaches the switch, Down again the On Deck row ("Laufend"), Up returns.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('player-end-autoplay')).toBeFocused();
  await expect(page.getByTestId('player-end-autoplay')).toHaveAttribute('aria-checked', 'true');
  expect(await playBackground()).toBe('rgb(245, 243, 239)');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('player-end-ondeck')).toBeVisible();
  await expect(page.getByTestId('player-end-ondeck').getByText('Laufend')).toBeVisible();
  await expect(page.getByTestId('player-end-ondeck').locator('[data-focus-key]:focus')).toHaveCount(
    1,
  );
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Nächste Folge abspielen' })).toBeFocused();
  // Still waiting for the end: nothing starts by itself.
  await page.waitForTimeout(1500);
  expect(starts()).toHaveLength(1);

  // Left reaches the mini player and Right goes back; OK on it returns to the full picture, the
  // 30 s do not bring the end screen back, and the stream's end does.
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('player-end-mini')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Nächste Folge abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('player-end-mini')).toBeFocused();
  // The video has no media here; its play and pause are counted. One OK is one action: the return
  // must not also toggle the playback it returns to.
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    window.__toggles = 0;
    video.play = () => { window.__toggles += 1; return Promise.resolve(); };
    video.pause = () => { window.__toggles += 1; };
  })()`);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await page.evaluate('window.__toggles')).toBe(0);
  expect(await boxOf(page.locator('.player-video'))).toEqual([0, 0, 1920, 1080]);
  await moveTo(page, 2600);
  await moveTo(page, 2680);
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await page.evaluate('window.__endVideo()');
  await expect(page.getByTestId('player-end')).toBeVisible();
  await expect(page.getByTestId('player-end-mini')).toBeDisabled();
  await expect(page.locator('.player')).toHaveAttribute('data-end', 'ended');

  // The countdown runs and the next episode starts by itself.
  await expect(page.getByTestId('player-end-startsin')).toContainText('Startet in');
  await expect.poll(() => starts().length, { timeout: 20_000 }).toBe(2);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.2');

  // The second episode is the last one of the series: the finished state, Back button first.
  await armVideo(page);
  await moveTo(page, 2670);
  await expect(page.getByTestId('player-end-finished')).toBeVisible();
  await expect(page.getByText('Du hast A Show beendet')).toBeVisible();
  await expect(page.getByTestId('player-end-hint')).toHaveText(
    'Es sind keine weiteren Folgen verfügbar. Wähle unten etwas anderes aus „Laufend“.',
  );
  await expect(page.getByTestId('player-end-back')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByTestId('home')).toBeVisible();
});

/** Signs in, opens Settings from the avatar menu and the Show Next Up dialog of the Playback section. */
async function openShowNextUp(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Einstellungen' })).toBeVisible();
  // Right enters the rows; Down over quality, bitrate, buffering, intro skip, the two marker rows,
  // recap and credits skip reaches the Next episode group's first row.
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 8; i += 1) await page.keyboard.press('ArrowDown');
  const row = page.getByTestId('settings-next-up');
  await expect(row).toBeFocused();
  await expect(row).toContainText('30 Sekunden vor dem Ende');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Nächste Folgen anzeigen' });
  await expect(dialog.getByRole('radio', { name: '30 Sekunden vor dem Ende' })).toBeFocused();
  return { row, dialog };
}

const settingPuts = (seen: { method: string; path: string; body?: string }[]) =>
  seen
    .filter((e) => e.method === 'PUT' && e.path.startsWith('/api/v2/settings/values/'))
    .map((e) => [e.path.replace('/api/v2/settings/values/', ''), e.body]);

test('Settings: Show Next Up "10 seconds before the end" writes the seconds and then the switch, and the end screen then comes at 10 s, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, seasons: 1, upNext: {} });
  const { row, dialog } = await openShowNextUp(page, origin);
  await expect(dialog.getByRole('radio')).toHaveText([
    'Aus',
    'Am Ende',
    '10 Sekunden vor dem Ende',
    '30 Sekunden vor dem Ende',
    '1 Minute vor dem Ende',
    '2 Minuten vor dem Ende',
  ]);
  await page.keyboard.press('ArrowUp');
  await expect(dialog.getByRole('radio', { name: '10 Sekunden vor dem Ende' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(row).toContainText('10 Sekunden vor dem Ende');
  expect(settingPuts(seen)).toEqual([
    ['playback.next_up_prompt_seconds', JSON.stringify({ value: 10 })],
    ['playback.next_up_enabled', JSON.stringify({ value: true })],
  ]);

  // The server keeps the values: a fresh start of the app plays the rewatch with them.
  await playRewatchFromHome(page, origin);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);
  await moveTo(page, 2669);
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await moveTo(page, 2689);
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await moveTo(page, 2690);
  await expect(page.getByTestId('player-end')).toBeVisible();
});

test('Settings: Show Next Up "Aus" writes the switch only, and the end of an episode then leads to its page and starts nothing, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, seasons: 1, upNext: {} });
  const { row, dialog } = await openShowNextUp(page, origin);
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
  await expect(dialog.getByRole('radio', { name: 'Aus' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(row).toContainText('Aus');
  expect(settingPuts(seen)).toEqual([
    ['playback.next_up_enabled', JSON.stringify({ value: false })],
  ]);

  // Home to the episode's page by the rewatch card, and Play from there.
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);
  await moveTo(page, 2690);
  await moveTo(page, 2699);
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await page.evaluate('window.__endVideo()');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      { timeout: 15_000 },
    )
    .toBe(true);
  expect(
    seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/playback/start'),
  ).toHaveLength(1);
});

test('player: Back on the end screen stops playback and leads to the episode page', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    rewatch: true,
    seasons: 1,
    upNext: {},
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);
  await moveTo(page, 2670);
  await expect(page.getByTestId('player-end')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);
});

test('Home: a row of a type the recipes mark does not repeat a card the row above shows, and the keys still walk the rows', async ({
  page,
}) => {
  await openHome(page, { avoidDuplicates: ['recently_added'] });
  const above = page.getByTestId('row-continue_watching');
  const below = page.getByTestId('row-recently_added');
  await expect(above.getByRole('button', { name: /Second Title/ })).toBeVisible();
  await expect(below.getByRole('button', { name: /First Title/ })).toBeVisible();
  await expect(below.getByRole('button', { name: /Second Title/ })).toHaveCount(0);
  await page.keyboard.press('ArrowDown');
  await expect(above.getByRole('button', { name: /Second Title/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(below.getByRole('button', { name: /First Title/ })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(below.getByRole('button', { name: /Third Title/ })).toBeFocused();
});

/** The pixels of a one-pixel-wide screenshot strip, one [r, g, b] per row. */
async function pixelStrip(page: Page, x: number, y: number, height: number) {
  const png = await page.screenshot({ clip: { x, y, width: 1, height } });
  return (await page.evaluate(
    `(async () => {
      const img = new Image();
      img.src = 'data:image/png;base64,${png.toString('base64')}';
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = ${height};
      const context = canvas.getContext('2d');
      context.drawImage(img, 0, 0);
      const data = context.getImageData(0, 0, 1, ${height}).data;
      return Array.from({ length: ${height} }, (_, row) => Array.from(data.slice(row * 4, row * 4 + 3)));
    })()`,
  )) as number[][];
}

/** The pixel at a point of the window. */
const pixelAt = async (page: Page, x: number, y: number) => (await pixelStrip(page, x, y, 1))[0]!;
/** The darkest channel of a pixel: 253 or more is the focus fill's plain white. */
const darkest = (pixel: number[]) => Math.min(...pixel);

/** Opens the Movies tab (Recommended) of a fresh fake server with the remote. */
async function openMovies(page: Page, options: FakeOptions = {}) {
  const { origin, seen } = await startFakeSilo(options);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('library-screen')).toBeVisible();
  // The tab's own rows have arrived; before that the content holds nothing to land on below the pills.
  await expect(page.getByTestId('row-title').first()).toBeVisible();
  return { origin, seen };
}

test('library header: one row with the view switch at the left and the Browse tools at the right, and the focus walk between them, keyboard only', async ({
  page,
}) => {
  await openMovies(page);
  const tabs = ['Empfohlen', 'Mediathek', 'Sammlungen'].map((name) =>
    page.getByTestId('view-pills').getByRole('tab', { name }),
  );
  const segmentBoxes = async () =>
    Promise.all(tabs.map(async (tab) => (await tab.boundingBox())!)).then((boxes) =>
      boxes.map(({ x, width }) => ({ x, width })),
    );

  // Down from the top bar lands on the selected segment.
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(tabs[0]!).toBeFocused();

  // The switch is one capsule at x 80, y 157 (16 px below the top bar), 75 px high.
  const sw = (await page.getByTestId('view-pills').boundingBox())!;
  expect([sw.x, sw.y, sw.height]).toEqual([80, 157, 75]);
  // The segments lie edge to edge, each 75 px high, the first at the capsule's left edge and the
  // last at its right edge; the capsule's outline is drawn over them.
  const segments = await Promise.all(tabs.map(async (tab) => (await tab.boundingBox())!));
  for (const box of segments) expect([box.y, box.height]).toEqual([157, 75]);
  expect(segments[0]!.x).toBe(80);
  for (let i = 1; i < segments.length; i += 1) {
    expect(Math.abs(segments[i]!.x - (segments[i - 1]!.x + segments[i - 1]!.width))).toBeLessThan(
      0.01,
    );
  }
  const last = segments[segments.length - 1]!;
  expect(Math.abs(last.x + last.width - (sw.x + sw.width))).toBeLessThan(0.01);
  const outline = (await page.evaluate(
    `(() => {
      const style = getComputedStyle(document.querySelector('[data-testid="view-pills"]'), '::after');
      return [style.borderTopWidth, style.borderTopColor];
    })()`,
  )) as string[];
  expect(outline).toEqual(['2px', 'rgba(255, 255, 255, 0.1)']);
  // Recommended has no tools.
  await expect(page.getByTestId('browse-count')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Filter', exact: true })).toHaveCount(0);

  // Picking another view moves no segment and changes no width.
  const before = await segmentBoxes();
  // The selected segment has the focus: the focus look, bold.
  await expect(tabs[0]!).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(tabs[0]!).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await page.keyboard.press('ArrowRight');
  await expect(tabs[1]!).toBeFocused();
  // An unselected segment with the focus has the same look.
  await expect(tabs[1]!).toHaveCSS('color', 'rgb(0, 0, 0)');
  await expect(tabs[1]!).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  // The selected one at rest: white on a light fill, bold.
  await expect(tabs[0]!).toHaveCSS('color', 'rgb(255, 255, 255)');
  await expect(tabs[0]!).toHaveCSS('background-color', 'rgba(255, 255, 255, 0.2)');
  await expect(tabs[0]!).toHaveCSS('font-weight', '700');
  // An unselected one at rest: the dimmer text colour, no fill of its own, semi-bold.
  await expect(tabs[2]!).toHaveCSS('color', 'rgba(237, 237, 237, 0.6)');
  await expect(tabs[2]!).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(tabs[2]!).toHaveCSS('font-weight', '600');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  await expect(tabs[1]!).toHaveAttribute('aria-selected', 'true');
  expect(await segmentBoxes()).toEqual(before);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(tabs[2]!).toHaveAttribute('aria-selected', 'true');
  expect(await segmentBoxes()).toEqual(before);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(tabs[1]!).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('browse')).toBeVisible();

  // Browse: the tools at the right end of the same row, the grid's box at y 248.
  const sort = page.getByRole('button', { name: 'Sortierung · Titel' });
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await expect(page.getByTestId('browse-count')).toHaveText('6 Filme');
  const filterBox = (await filter.boundingBox())!;
  const sortBox = (await sort.boundingBox())!;
  expect(filterBox.x + filterBox.width).toBe(1840);
  expect([filterBox.y, filterBox.height, sortBox.y, sortBox.height]).toEqual([157, 75, 157, 75]);
  expect(filterBox.x - (sortBox.x + sortBox.width)).toBe(12);
  const countBox = (await page.getByTestId('browse-count').boundingBox())!;
  expect(sortBox.x - (countBox.x + countBox.width)).toBe(28);
  expect((await page.locator('.browse-main').boundingBox())!.y).toBe(248);

  // The focus walk: the selected segment, Right to the last one, to the sort button and the
  // filter button; Left lands on the selected segment from the sort button.
  await expect(tabs[1]!).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(tabs[2]!).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(sort).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(filter).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(sort).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(tabs[1]!).toBeFocused();

  // Down enters the grid, Up from its first row lands on the tool that had the focus last.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Alpha Title/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(sort).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(filter).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: /Alpha Title/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(filter).toBeFocused();

  // Both tools scale on focus; Up from a tool goes to the top bar, and Down from there lands on
  // the selected segment again, not on the tool.
  await expect
    .poll(async () => (await filter.boundingBox())!.width / filterBox.width)
    .toBeCloseTo(1.04, 2);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(tabs[1]!).toBeFocused();
  // Up from a segment goes to the top bar too.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Filme', exact: true })).toBeFocused();
});

test('library header: Collections shows no tools, and Up from its grid lands on the selected segment', async ({
  page,
}) => {
  await openMovies(page, { seriesLibrary: true });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('collections')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Sortierung/ })).toHaveCount(0);
  await expect(page.getByTestId('browse-count')).toHaveCount(0);
  expect((await page.getByTestId('collections').boundingBox())!.y).toBe(248);
  await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('grid-track').getByRole('button').first()).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('tab', { name: 'Sammlungen' })).toBeFocused();
});

test("library header: the hero's scrim starts at the window's top and leaves no hard edge under the top bar", async ({
  page,
}) => {
  await openMovies(page, { featured: true, posters: true });
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await expect(page.getByTestId('row-title')).toHaveText(['Empfohlen für dich']);
  const scrim = page.locator('.library-stage .hero-top-scrim').first();
  await expect(scrim).toHaveCSS('top', '0px');
  await expect(scrim).toHaveCSS('height', '340px');
  expect((await scrim.boundingBox())!.y).toBe(0);
  // The picture has to be there, or there is no edge to look for.
  await expect
    .poll(async () => (await pixelStrip(page, 1300, 400, 1))[0]![0], { timeout: 10_000 })
    .toBeGreaterThan(60);
  // Two pixel rows either side of the bar's lower edge (y 141), well right of the avatar and the
  // tabs: the picture, the bar's own fade and the scrim must not step at that edge.
  const rows = await pixelStrip(page, 1600, 136, 8);
  for (let channel = 0; channel < 3; channel += 1) {
    expect(Math.abs(rows[3]![channel]! - rows[7]![channel]!)).toBeLessThanOrEqual(6);
  }
});

test("library header: a focused control is plain white, the top bar's fade does not dim it", async ({
  page,
}) => {
  await openMovies(page);
  const select = page.getByTestId('view-pills').getByRole('tab', { name: 'Mediathek' });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  // The selected segment: 6 px below its top edge and 6 px above its bottom edge.
  await expect(select).toBeFocused();
  const segment = (await select.boundingBox())!;
  const x = segment.x + 12;
  expect(darkest(await pixelAt(page, x, segment.y + 6))).toBeGreaterThanOrEqual(253);
  expect(darkest(await pixelAt(page, x, segment.y + segment.height - 6))).toBeGreaterThanOrEqual(
    253,
  );

  // The Filter button, once its scale transition has ended.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  const filter = page.getByRole('button', { name: 'Filter', exact: true });
  await expect(filter).toBeFocused();
  await expect
    .poll(async () => (await filter.boundingBox())!.width, { timeout: 5000 })
    .toBeGreaterThan(150);
  await page.waitForTimeout(400);
  const button = (await filter.boundingBox())!;
  expect(darkest(await pixelAt(page, button.x + 24, button.y + 6))).toBeGreaterThanOrEqual(253);
  expect(
    darkest(await pixelAt(page, button.x + 24, button.y + button.height - 6)),
  ).toBeGreaterThanOrEqual(253);
});

test('library header: a focused segment over the hero is plain white', async ({ page }) => {
  await openMovies(page, { featured: true, posters: true });
  await expect(page.getByTestId('hero-carousel')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  const tab = page.getByTestId('view-pills').getByRole('tab', { name: 'Empfohlen' });
  await expect(tab).toBeFocused();
  const box = (await tab.boundingBox())!;
  // The first segment's left end is rounded, so the points lie 24 px in.
  expect(darkest(await pixelAt(page, box.x + 24, box.y + 6))).toBeGreaterThanOrEqual(253);
  expect(darkest(await pixelAt(page, box.x + 24, box.y + box.height - 6))).toBeGreaterThanOrEqual(
    253,
  );
});

test('library header: the sort list and the filter panel open over the header row', async ({
  page,
}) => {
  await openMovies(page);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('browse')).toBeVisible();
  const head = page.getByTestId('library-head-row');
  const topmost = (x: number, y: number) =>
    page.evaluate(
      `document.elementFromPoint(${x}, ${y})?.closest('.dialog-backdrop, [data-testid="library-head-row"]')?.className ?? null`,
    );
  // Right, Right: the sort button; Enter opens the list. The header row is under its backdrop.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const sortList = page.getByTestId('sort-list');
  await expect(sortList).toBeVisible();
  const row = (await head.boundingBox())!;
  const sortBox = (await sortList.boundingBox())!;
  // Under the header's controls and in its empty middle the backdrop is on top. The panel does not
  // reach the header row (it is centred lower), so there is no point both cover.
  expect(sortBox.y).toBeGreaterThan(row.y + row.height);
  expect(await topmost(1840 - 60, row.y + 37)).toBe('dialog-backdrop');
  expect(await topmost(200, row.y + 37)).toBe('dialog-backdrop');
  await page.keyboard.press('Escape');
  await expect(sortList).toHaveCount(0);

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  const panel = page.getByTestId('filter-panel');
  await expect(panel).toBeVisible();
  const panelBox = (await panel.boundingBox())!;
  expect(panelBox.y).toBeGreaterThan(row.y + row.height);
  expect(await topmost(1840 - 60, row.y + 37)).toBe('dialog-backdrop');
  expect(await topmost(200, row.y + 37)).toBe('dialog-backdrop');
});

test('boot: with a stored sign-in the start screen runs on, as the same node, until the profile is opened', async ({
  page,
}) => {
  const { origin } = await startFakeSilo();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Verbinden' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });

  // The next start: the profiles answer is held back for 1.5 s.
  let asked!: () => void;
  const profilesAsked = new Promise<void>((resolve) => (asked = resolve));
  await page.route(`${origin}/api/v2/profiles`, async (route) => {
    asked();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
  await page.goto(distIndexUrl);
  await profilesAsked;
  await page.waitForTimeout(600);

  // One node and one running animation since the first paint: the cover's clock is that of the page.
  const during = (await page.evaluate(`(() => {
    const boot = document.getElementById('boot');
    const animation = boot.querySelector('.cover').getAnimations()[0];
    window.__bootNode = boot;
    return {
      beside: boot.parentElement === document.body,
      time: animation.currentTime,
      now: performance.now(),
      running: animation.playState,
    };
  })()`)) as { beside: boolean; time: number; now: number; running: string };
  expect(during.beside).toBe(true);
  expect(during.running).toBe('running');
  expect(during.time).toBeGreaterThan(during.now - 800);

  // The profile screen is mounted under it, and nothing of it can be seen or reached.
  const covered = await page.evaluate(`(() => {
    const points = [];
    for (let x = 40; x < 1920; x += 240) for (let y = 40; y < 1080; y += 200) points.push([x, y]);
    return points.every(([x, y]) => document.elementFromPoint(x, y)?.closest('#boot') !== null);
  })()`);
  expect(covered).toBe(true);
  await expect(page.getByRole('button', { name: /Second Title/ })).toHaveCount(0);

  // The answer comes: the single profile opens, and the boot view goes for good, still the one node.
  await expect(page.getByRole('button', { name: /Second Title/ })).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#boot')).toHaveCount(0);
  const same = await page.evaluate(`window.__bootNode.isConnected === false`);
  expect(same).toBe(true);
});

test('player: the control channel shows a server message, follows an administrator pause and ends on a stop with the reason, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  const control = await routeControlSocket(page);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  await expect(play).toBeFocused();
  await expect(page.getByTestId('season-rail')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-cue')).toBeVisible();
  // No media plays here: the element is given a play state of its own, which the events follow.
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    let paused = false;
    Object.defineProperty(video, 'paused', { get: () => paused });
    video.play = () => {
      paused = false;
      video.dispatchEvent(new Event('play'));
      video.dispatchEvent(new Event('playing'));
      return Promise.resolve();
    };
    video.pause = () => {
      paused = true;
      video.dispatchEvent(new Event('pause'));
    };
    video.dispatchEvent(new Event('playing'));
  })()`);
  await expect(page.getByTestId('player-cue')).toHaveCount(0);

  // The ticket was asked for the session and the socket said hello.
  await expect
    .poll(() => control.received.some((frame) => frame.type === 'hello'), { timeout: 10_000 })
    .toBe(true);
  expect(
    seen.some(
      (e) =>
        e.method === 'POST' && e.path === '/api/v2/playback/sessions/e2e-session/control/ws-ticket',
    ),
  ).toBe(true);
  expect(control.received[0]).toMatchObject({
    type: 'hello',
    session_id: 'e2e-session',
    client: { name: 'chute' },
  });

  // A message: the card shows the text, and the app answered ack, then completed.
  control.send({
    type: 'command',
    command_id: 'm1',
    session_id: 'e2e-session',
    name: 'display_message',
    payload: { title: 'Hinweis vom Admin', message: 'Das Essen ist fertig.' },
  });
  const notice = page.getByTestId('server-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Hinweis vom Admin');
  await expect(notice).toContainText('Das Essen ist fertig.');
  await expect
    .poll(() => control.received.filter((frame) => frame.command_id === 'm1').map((f) => f.type))
    .toEqual(['ack', 'result']);
  expect(control.received.find((frame) => frame.type === 'result')).toMatchObject({
    status: 'completed',
  });
  // It took no focus: the player's keys still work.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('player-osd')).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();

  // An administrator pauses: the picture and the bar follow, as after the remote's key.
  control.send({
    type: 'command',
    command_id: 'p1',
    session_id: 'e2e-session',
    name: 'pause',
    issued_by: { kind: 'admin' },
    payload: {},
  });
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  await expect
    .poll(() => control.received.some((f) => f.command_id === 'p1' && f.type === 'result'))
    .toBe(true);

  // An administrator stops with a reason: the notice screen shows it and OK leaves to the detail page.
  control.send({
    type: 'command',
    command_id: 's1',
    session_id: 'e2e-session',
    name: 'stop',
    reason: 'Wartung',
    issued_by: { kind: 'admin' },
    payload: {},
  });
  const ended = page.getByTestId('player-server-ended');
  await expect(ended).toBeVisible();
  await expect(ended.getByRole('heading')).toHaveText(
    'Ein Administrator hat diese Wiedergabesitzung beendet.',
  );
  await expect(ended).toContainText('Wartung');
  const back = page.getByRole('button', { name: 'Zurück' });
  await expect(back).toBeFocused();
  // The stop went out, then the app answered and closed the channel.
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);
  await expect
    .poll(() => control.received.some((f) => f.command_id === 's1' && f.type === 'result'), {
      timeout: 15_000,
    })
    .toBe(true);
  await expect.poll(() => control.closed()).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-server-ended')).toHaveCount(0);
  await expect(play).toBeVisible();
});

test('detail page: the marker of the film on screen sits at the foot of its poster and covers no badge, tick or text', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ boxSet: true, badges: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const second = page.getByRole('button', { name: /Second Title/ }).first();
  await second.waitFor({ timeout: 10_000 });
  await second.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  const row = page.getByTestId('row-boxset');
  const current = row.getByRole('button', { name: /Second Title/ });
  const neighbour = row.getByRole('button', { name: /Saga One/ });
  await expect(current.locator('.badge-stack-top-left')).toBeVisible();
  await expect(neighbour.locator('.badge-stack-bottom-left')).toBeVisible();

  const rects = await current.evaluate((card) => {
    const box = (selector: string) => {
      const el = card.querySelector(selector);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right, top: r.top, bottom: r.bottom };
    };
    const pill = card.querySelector('.card-pill')!;
    const picture = card.querySelector('.art')!;
    const ring = card.querySelector('.card-current-ring')!;
    const style = (el: typeof ring) => card.ownerDocument.defaultView!.getComputedStyle(el);
    return {
      art: box('.card-art'),
      ring: box('.card-current-ring'),
      pill: box('.card-pill'),
      tick: box('.watch-status'),
      topLeft: box('.badge-stack-top-left'),
      bottomLeft: box('.badge-stack-bottom-left'),
      bottomRight: box('.badge-stack-bottom-right'),
      pillOverflow: pill.scrollWidth - pill.clientWidth,
      shadow: style(ring).boxShadow,
      ringZ: style(ring).zIndex,
      pictureZ: style(picture).zIndex,
      ringAfterPicture:
        (picture.compareDocumentPosition(ring) & picture.DOCUMENT_POSITION_FOLLOWING) !== 0,
      ringRadius: style(ring).borderTopLeftRadius,
      pictureRadius: style(picture).borderTopLeftRadius,
    };
  });
  const art = rects.art!;
  const pill = rects.pill!;
  const touches = (a: typeof art, b: typeof art) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  expect(Math.abs((pill.left + pill.right) / 2 - (art.left + art.right) / 2)).toBeLessThanOrEqual(
    1,
  );
  expect(Math.abs(art.bottom - pill.bottom - 10)).toBeLessThanOrEqual(1);
  expect(pill.left).toBeGreaterThanOrEqual(art.left);
  expect(pill.right).toBeLessThanOrEqual(art.right);
  expect(pill.top).toBeGreaterThanOrEqual(art.top);
  expect(touches(rects.tick!, pill)).toBe(false);
  expect(touches(rects.topLeft!, pill)).toBe(false);
  expect(rects.bottomLeft).toBeNull();
  expect(rects.bottomRight).toBeNull();
  expect(rects.pillOverflow).toBeLessThanOrEqual(0);
  expect(rects.shadow).toMatch(/^rgba\(255, 255, 255, 0\.8\) 0px 0px 0px 2px inset$/);
  // The ring covers the whole art, rounded like the picture.
  const ring = rects.ring!;
  for (const edge of ['left', 'right', 'top', 'bottom'] as const) {
    expect(Math.abs(ring[edge] - art[edge]), `ring, ${edge} edge`).toBeLessThanOrEqual(1);
  }
  expect(rects.ringRadius).not.toBe('0px');
  expect(rects.ringRadius).toBe(rects.pictureRadius);
  // It paints over the picture: at an equal z-index the later element is on top.
  expect(rects.ringZ).toMatch(/^\d+$/);
  expect(Number(rects.ringZ)).toBeGreaterThanOrEqual(Number(rects.pictureZ));
  expect(rects.ringAfterPicture).toBe(true);
  await expect(neighbour.locator('.card-current-ring')).toHaveCount(0);
  await expect(row.locator('.card-current-ring')).toHaveCount(1);
});

test('Your Stuff: the three lists, a title and back onto its card, one off the watchlist and one off the history, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ lists: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const view = (name: string) => page.getByRole('tab', { name, exact: true });
  const card = (name: RegExp) => page.getByTestId('browse').getByRole('button', { name });
  const count = page.getByTestId('browse-count');
  /** The types the app can open, which "Alle Medien" asks for. */
  const openable = {
    match: 'any',
    rules: ['movie', 'series', 'season', 'episode'].map((value) => ({
      field: 'type',
      op: 'is',
      value,
    })),
  };
  /** The bodies the server got under a path. */
  const bodies = (path: string): unknown[] =>
    seen.filter((entry) => entry.path === path).map((entry) => JSON.parse(entry.body!) as unknown);
  const lastRead = () => bodies('/api/v2/catalog/query').pop();
  /** Opens the menu of the focused card with the held OK and goes down to an entry. */
  const choose = async (name: string) => {
    await page.keyboard.down('Enter');
    await expect(page.getByTestId('card-menu')).toBeVisible();
    await page.keyboard.up('Enter');
    const entries = page.getByTestId('card-menu').getByRole('button');
    await expect(entries.first()).toBeFocused();
    const at = (await entries.allTextContents()).indexOf(name);
    for (let i = 1; i <= at; i += 1) {
      await press('ArrowDown');
      await expect(entries.nth(i)).toBeFocused();
    }
    await expect(entries.nth(at)).toHaveText(name);
    await press('Enter');
  };

  // The sixth tab, last before the magnifier; it opens on the favourites.
  for (let i = 0; i < 5; i += 1) await press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Deine Inhalte', exact: true })).toBeFocused();
  await press('Enter');
  await expect(count).toHaveText('3 Ergebnisse');
  expect(lastRead()).toEqual({ source: 'favorites', limit: 40, groups: [openable] });

  // A title of the favourites and back onto its card.
  await press('ArrowDown');
  await expect(view('Favoriten')).toBeFocused();
  await press('ArrowDown', 'ArrowRight', 'ArrowRight');
  await expect(card(/A Show/)).toBeFocused();
  await press('Enter');
  await expect(page.getByTestId('detail-title')).toBeVisible();
  await press('Escape');
  await expect(card(/A Show/)).toBeFocused();
  await page.waitForTimeout(500);
  await expect(card(/A Show/)).toBeFocused();

  // The watchlist by title: the first one leaves, and the next has the focus.
  await press('Escape');
  await expect(view('Favoriten')).toBeFocused();
  await press('ArrowRight', 'Enter');
  await expect(view('Merkliste')).toHaveAttribute('aria-selected', 'true');
  await expect(count).toHaveText('3 Ergebnisse');
  await press('ArrowRight', 'ArrowRight');
  await expect(page.getByRole('button', { name: /^Sortierung/ })).toBeFocused();
  await press('Enter', 'ArrowDown', 'Enter');
  await expect(page.getByRole('button', { name: 'Sortierung · Titel' })).toBeFocused();
  await expect
    .poll(lastRead)
    .toEqual({ source: 'watchlist', sort: 'title', order: 'asc', limit: 40, groups: [openable] });
  // Until the answer is drawn there is no card for Down to land on.
  await expect(page.getByTestId('browse').locator('.card').first()).toContainText('A Show');
  await press('ArrowDown');
  await expect(card(/A Show/)).toBeFocused();
  await choose('Von der Merkliste entfernen');
  await expect(card(/A Show/)).toHaveCount(0);
  await expect(count).toHaveText('2 Ergebnisse');
  await expect(card(/First Title/)).toBeFocused();
  await expect(page.getByTestId('notice')).toBeVisible();
  expect(seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/watchlist/s1')).toBe(true);

  // The history asks first; Back keeps the title, the second button takes it off.
  await press('Escape', 'ArrowRight', 'Enter');
  await expect(view('Verlauf')).toHaveAttribute('aria-selected', 'true');
  await expect(count).toHaveText('3 Ergebnisse');
  await press('ArrowDown');
  await expect(card(/A Show/)).toBeFocused();
  const dialog = page.getByTestId('history-remove');
  await choose('Aus dem Verlauf entfernen');
  await expect(dialog).toContainText('Wiedergabedaten der Serie entfernen?');
  await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(card(/A Show/)).toBeFocused();
  await choose('Aus dem Verlauf entfernen');
  await expect(dialog.getByRole('button', { name: 'Abbrechen' })).toBeFocused();
  await press('ArrowDown');
  await expect(dialog.getByRole('button', { name: 'Entfernen' })).toBeFocused();
  await press('Enter');
  await expect(card(/A Show/)).toHaveCount(0);
  await expect(count).toHaveText('2 Ergebnisse');
  await expect(card(/First Title/)).toBeFocused();
  await expect(page.getByTestId('notice')).toHaveText('Wiedergabedaten entfernt');
  expect(bodies('/api/v2/history/remove')).toEqual([
    { targets: [{ content_id: 's1', scope: 'show' }] },
  ]);
});

test('Your Stuff: a sort of the watchlist is saved on the server and found on the next visit, and so is the own order, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ lists: true, series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const tab = (name: string) => page.getByRole('button', { name, exact: true });
  const watchlist = page.getByRole('tab', { name: 'Merkliste', exact: true });
  const sort = page.getByRole('button', { name: /^Sortierung/ });
  const cards = page.getByTestId('browse').locator('.card');
  const shows = async (name: string, titles: RegExp[]) => {
    await expect(cards).toHaveText(titles);
    await expect(sort).toHaveText(`Sortierung · ${name}`);
  };
  const writes = (): unknown[] =>
    seen
      .filter((entry) => entry.path === '/api/v2/collections/sort-preference')
      .map(({ method, profileId, body }) => [method, profileId, JSON.parse(body!)]);
  /** Goes from the watchlist's segment to the Sort button and opens its list. */
  const openSort = async () => {
    await press('ArrowRight', 'ArrowRight');
    await expect(sort).toBeFocused();
    await press('Enter');
    await expect(page.getByTestId('sort-list')).toBeVisible();
  };
  /** From the Sort button to the calendar's tab and back to the watchlist, which is still the view. */
  const comeBack = async () => {
    await press('Escape');
    await expect(watchlist).toBeFocused();
    await press('Escape');
    await expect(tab('Deine Inhalte')).toBeFocused();
    await press('ArrowLeft', 'Enter');
    await expect(page.getByTestId('browse')).toHaveCount(0);
    await press('ArrowRight', 'Enter');
    await expect(watchlist).toHaveAttribute('aria-selected', 'true');
  };
  const own = [/Third Title/, /A Show/, /First Title/];
  const byTitle = [/A Show/, /First Title/, /Third Title/];

  for (let i = 0; i < 5; i += 1) await press('ArrowRight');
  await press('Enter', 'ArrowDown', 'ArrowRight', 'Enter');
  await expect(watchlist).toHaveAttribute('aria-selected', 'true');
  await shows('Listenreihenfolge', own);

  await openSort();
  await press('ArrowDown', 'Enter');
  await shows('Titel', byTitle);
  await expect(sort).toBeFocused();
  await expect.poll(writes).toHaveLength(1);
  await comeBack();
  await shows('Titel', byTitle);

  await press('ArrowDown');
  await expect(watchlist).toBeFocused();
  await openSort();
  await press('ArrowUp', 'Enter');
  await shows('Listenreihenfolge', own);
  await comeBack();
  await shows('Listenreihenfolge', own);
  expect(writes()).toEqual([
    ['PUT', 'profile-1', { collection_kind: 'watchlist', field: 'title', order: 'asc' }],
    ['PUT', 'profile-1', { collection_kind: 'watchlist', field: '', order: '' }],
  ]);
});
