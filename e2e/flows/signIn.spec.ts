import { expect, test, type Page } from '@playwright/test';
import { pickEntry } from '../bar.ts';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';

test.afterAll(stopFakeServers);

test('server entry: a plain HTTP address says that it is not encrypted, an HTTPS one does not, and Connect goes on, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ codePending: true });
  const field = page.getByLabel('Serveradresse');
  const plain = page.getByTestId('server-plain');
  await page.goto(`${distIndexUrl}?server=https://silo.example.test`);
  await expect(field).toBeFocused();
  await expect(plain).toHaveCount(0);

  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(field).toBeFocused();
  await expect(plain).toContainText('unverschlüsselt');
  // The viewer can change the address: with https:// the hint goes, with http:// it is back.
  await field.fill(origin.replace('http:', 'https:'));
  await expect(plain).toHaveCount(0);
  await field.fill(origin);
  await expect(plain).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Verbinden' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('user-code')).toBeVisible();
});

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
  await expect(page.getByRole('button', { name: 'Entdecken', exact: true })).toBeFocused();
  await pickEntry(page, 'Kalender');
  await expect(page.getByTestId('calendar')).toBeVisible();
  // Down reaches the content, Up returns to the tab past the presets.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Vorherige Woche' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Entdecken', exact: true })).toBeFocused();
  // Your Stuff, then the avatar; OK opens its menu, Back closes it.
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

// The list row of a server (its Remove button's name starts with the same words).
const serverRow = (page: Page, name: string) => page.locator('button.server', { hasText: name });

// From the Home tab to the avatar (Movies, Series, Discover, Your Stuff, avatar), then
// its menu: "Switch server" is the fourth item.
async function openServerListFromShell(page: Page) {
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowRight');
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
  // The row goes a moment before the dialog, which ignores Back until the removal is through.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(serverRow(page, 'Silo A')).toBeFocused();
  // A is the one left: Back leaves the list for A's shell, still signed in, and lands on the avatar
  // whose menu opened the list.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('server-name')).toHaveText('Silo A');
  await expect(page.getByRole('button', { name: /Profilmenü für/ })).toBeFocused();
  // Back on the bar leads to the Home tab.
  await page.keyboard.press('Escape');
  // B's session is gone: adding B again asks for a sign-in instead of opening its shell.
  await openServerListFromShell(page);
  await page.getByRole('button', { name: 'Server hinzufügen' }).click();
  await page.keyboard.type(b.origin);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('signin-unavailable')).toBeVisible();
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
