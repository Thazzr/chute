import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';
import { buildNotices } from '../../scripts/third-party-notices.mjs';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, startFakeSilo, stopFakeServers, type Seen } from '../fakeSilo.ts';
import {
  armVideo,
  moveTo,
  openSettingsFromHome,
  playRewatchFromHome,
  pressUntilFocused,
} from './support.ts';

test.afterAll(stopFakeServers);

/** The writes of settings the server saw, each as "PUT <key> <query> <value>". */
const settingWrites = (seen: Seen[]) =>
  seen
    .filter((e) => e.method !== 'GET' && e.path.startsWith('/api/v2/settings/values/'))
    .map((e) =>
      [
        e.method,
        e.path.replace('/api/v2/settings/values/', ''),
        e.search,
        ...(e.method === 'PUT'
          ? [JSON.stringify((JSON.parse(e.body) as { value: unknown }).value)]
          : []),
      ].join(' '),
    );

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

  // Down over the bitrate and buffering rows, and the buttons under the first two, to Skip intros: Ask
  // is marked, Right and OK pick Automatically; the pill is marked once the server's answer has been
  // read again.
  for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowDown');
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
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowUp');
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

test('Settings: the preferred quality becomes this TV’s own, a pick then leaves the profile’s alone, and the button goes back to it', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true, subtitles: true });
  await openSettingsFromHome(page, origin);
  await page.keyboard.press('ArrowRight');
  const quality = page.getByTestId('settings-quality');
  const pill = (name: string) => quality.getByRole('radio', { name, exact: true });
  const row = page.locator('.settings-row').filter({ has: quality });
  const own = page.getByTestId('settings-quality-this-tv');
  await expect(pill('Auto')).toBeFocused();

  // The profile's value first: 480p.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(pill('480p')).toBeChecked();
  await expect(row).toContainText('Gilt für dieses Profil auf allen Geräten');

  await page.keyboard.press('ArrowDown');
  await expect(own).toBeFocused();
  await expect(own).toHaveText('Nur auf diesem TV');
  await expect(own).toHaveAccessibleDescription('Bevorzugte Qualität');
  await page.keyboard.press('Enter');
  await expect(own).toHaveText('Wert des Profils verwenden');
  await expect(own).toBeFocused();
  await expect(row).toContainText('Gilt nur für diesen TV');
  await expect(pill('480p')).toBeChecked();

  await page.keyboard.press('ArrowUp');
  await expect(pill('480p')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(pill('720p')).toBeChecked();
  await expect(row).toContainText('Gilt nur für diesen TV');

  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(own).toHaveText('Nur auf diesem TV');
  await expect(own).toBeFocused();
  await expect(pill('480p')).toBeChecked();
  await expect(row).toContainText('Gilt für dieses Profil auf allen Geräten');
  expect(settingWrites(seen)).toEqual([
    'PUT playback.preferred_quality ?scope=profile "480p"',
    'PUT playback.preferred_quality ?scope=profile_device "480p"',
    'PUT playback.preferred_quality ?scope=profile_device "720p"',
    'DELETE playback.preferred_quality ?scope=profile_device',
  ]);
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
  // metadata language, its exceptions, then the subtitle language.
  await expect(page.getByRole('button', { name: 'Wiedergabe', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Sprache & Untertitel' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Untertitel', { exact: true })).toBeVisible();
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  const subtitleLanguage = page.getByTestId('settings-subtitle-language');
  await expect(subtitleLanguage).toBeFocused();
  await expect(subtitleLanguage).toContainText('Keine');
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Untertitelsprache' });
  await expect(dialog.getByRole('radio', { name: 'Keine', exact: true })).toBeFocused();
  const german = dialog.getByRole('radio', { name: 'Deutsch', exact: true });
  await pressUntilFocused(page, 'ArrowDown', german, 60);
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

  // Down over quality and bitrate with their buttons, buffering and Skip intros to the confidence
  // row, then the source row; its marked pill is Off, Left moves to On and OK saves it.
  await page.keyboard.press('ArrowRight');
  await expect(
    page.getByTestId('settings-quality').getByRole('radio', { name: 'Auto', exact: true }),
  ).toBeFocused();
  for (let i = 0; i < 6; i += 1) await page.keyboard.press('ArrowDown');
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
  expect(Math.abs(lineBox.x + lineBox.width - (pillBox.x + pillBox.width))).toBeLessThanOrEqual(1);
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
  for (let i = 0; i < 7; i += 1) await page.keyboard.press('ArrowDown');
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

test('Settings: the Appearance section writes the title art for this TV, then for every device, and back to the default, and the date format reaches the episode list', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    seasons: 1,
    titleArt: true,
    posters: true,
  });
  await openSettingsFromHome(page, origin);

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
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: 'Darstellung' }));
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
  const dateFormat = page.getByTestId('settings-date-format');
  await pressUntilFocused(
    page,
    'ArrowDown',
    dateFormat.getByRole('radio', { name: 'Wie der Fernseher' }),
  );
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

test("Settings: a text size chosen for this TV redraws the app around the focused row, and the profile's values take it back", async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, titleArt: true });
  await openSettingsFromHome(page, origin);
  const title = page.getByRole('heading', { level: 1, name: 'Einstellungen' });
  const titleSize = () =>
    title.evaluate((el) => parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize));
  const standard = await titleSize();

  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: 'Darstellung' }));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  const row = page.getByTestId('settings-text-size');
  await pressUntilFocused(page, 'ArrowDown', row.getByRole('radio', { name: 'Standard' }));
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect.poll(titleSize).toBe(standard * 1.25);
  // The rows above it have grown, and the row is still on screen.
  await expect(row.getByRole('radio', { name: 'Sehr groß' })).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 1 });

  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowDown');
  await expect(page.getByTestId('settings-readability-profile')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect.poll(titleSize).toBe(standard);
  await expect(row.getByRole('radio', { name: 'Standard' })).toBeFocused();
  expect(
    seen
      .filter((e) => e.path === '/api/v2/settings/values/ui.text_scale')
      .map((e) => `${e.method} ${e.search}`),
  ).toEqual(['PUT ?scope=profile_device', 'DELETE ?scope=profile_device']);
});

test('Settings: the Connection section measures the speed for 3 s of a 10 s download, saves the result for this TV and shows what the server stored', async ({
  page,
}) => {
  // The download runs 10 s, the save and the read after it a moment more.
  test.setTimeout(60_000);
  const { origin, seen } = await startFakeSilo({ series: true, seasons: 1, speedTest: true });
  await openSettingsFromHome(page, origin);

  // Down over Wiedergabe, Sprache & Untertitel, Darstellung and Start & Mediatheken; OK selects.
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: 'Verbindung' }));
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

  await pressUntilFocused(page, 'ArrowDown', entry('Start & Mediatheken'));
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
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: 'Verbindung' }));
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
  await openSettingsFromHome(page, origin);

  const writes = () => settingWrites(seen);
  const focusKey = () => page.locator(':focus').getAttribute('data-focus-key');

  // Down over Wiedergabe, Sprache & Untertitel and Darstellung to Start & Mediatheken; OK selects.
  await pressUntilFocused(
    page,
    'ArrowDown',
    page.getByRole('button', { name: 'Start & Mediatheken' }),
  );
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

test('Settings: a library gets a spoken language of its own, "None" for its subtitles, and all of the profile\'s back, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, homeLibraries: true });
  await openSettingsFromHome(page, origin);
  await pressUntilFocused(page, 'ArrowDown', page.getByTestId('settings-nav-home'));
  await page.keyboard.press('Enter');
  const state = page.getByTestId('settings-library-2-state');
  await expect(state).toHaveText('Sichtbar');
  await page.keyboard.press('ArrowRight');
  await pressUntilFocused(
    page,
    'ArrowDown',
    page.locator('[data-focus-key="settings-library-2-show"]'),
  );
  const pill = page.locator('[data-focus-key="settings-library-2-languages"]');
  await pressUntilFocused(page, 'ArrowRight', pill);
  await page.keyboard.press('Enter');

  const dialog = page.getByRole('dialog', { name: 'More Movies' });
  const spoken = dialog.getByRole('button', { name: /^Gesprochene Sprache/ });
  const reset = dialog.getByRole('button', { name: 'Auf Profilstandard zurücksetzen' });
  await expect(spoken).toBeFocused();
  await expect(spoken).toContainText('Profilstandard (Originalsprache)');
  await expect(reset).toHaveCount(0);

  // A language of its own: written for the library, and the focus is back on the row.
  await page.keyboard.press('Enter');
  const languages = page.getByRole('dialog', { name: 'Gesprochene Sprache' });
  await expect(
    languages.getByRole('radio', { name: 'Profilstandard (Originalsprache)' }),
  ).toBeFocused();
  await pressUntilFocused(
    page,
    'ArrowDown',
    languages.getByRole('radio', { name: 'Japanisch', exact: true }),
    60,
  );
  await page.keyboard.press('Enter');
  await expect(languages).toHaveCount(0);
  await expect(spoken).toBeFocused();
  await expect(spoken).toContainText('Japanisch');

  // "None" is a choice of its own, not the profile's default. Back closes the list alone.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const subtitles = page.getByRole('dialog', { name: 'Untertitelsprache' });
  await expect(subtitles.getByRole('radio', { name: 'Profilstandard (Keine)' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(subtitles).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Untertitelsprache/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(state).toHaveText('Sichtbar · Ton: Japanisch · Untertitel: Keine');
  // The other libraries and the profile keep theirs.
  await expect(page.getByTestId('settings-library-1-state')).toHaveText('Sichtbar');

  // The button goes with the last value, and hands the focus to the row above it.
  await pressUntilFocused(page, 'ArrowDown', reset);
  await page.keyboard.press('Enter');
  await expect(reset).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Erzwungene Untertitel/ })).toBeFocused();
  await expect(spoken).toContainText('Profilstandard (Originalsprache)');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(pill).toBeFocused();
  await expect(state).toHaveText('Sichtbar');
  const at = '?scope=profile_library&library_id=2';
  expect(settingWrites(seen)).toEqual([
    `PUT playback.audio_language ${at} "ja"`,
    `PUT playback.subtitle_language ${at} null`,
    `DELETE playback.audio_language ${at}`,
    `DELETE playback.subtitle_language ${at}`,
    `DELETE playback.subtitle_mode ${at}`,
    `DELETE playback.show_forced_subtitles ${at}`,
  ]);
});

test('Settings: exceptions to the metadata language are added with two lists, changed and removed one by one, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, subtitles: true });
  await openSettingsFromHome(page, origin);
  await pressUntilFocused(page, 'ArrowDown', page.getByTestId('settings-nav-language'));
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowRight');
  const row = page.getByTestId('settings-language-exceptions');
  const add = row.getByRole('button', { name: 'Ausnahme hinzufügen' });
  await pressUntilFocused(page, 'ArrowDown', add);

  /** Adds an exception with the two lists; the focus is on the button before and after it. */
  const addException = async (source: string, target: string) => {
    await expect(add).toBeFocused();
    await page.keyboard.press('Enter');
    const sources = page.getByRole('dialog', { name: 'Originalsprache wählen' });
    await pressUntilFocused(
      page,
      'ArrowDown',
      sources.getByRole('radio', { name: source, exact: true }),
      60,
    );
    await page.keyboard.press('Enter');
    const targets = page.getByRole('dialog', { name: `Sprache der Metadaten für ${source}` });
    await expect(targets.getByRole('radio', { name: 'Originalsprache' })).toBeFocused();
    await expect(targets.getByRole('button', { name: 'Ausnahme entfernen' })).toHaveCount(0);
    await pressUntilFocused(
      page,
      'ArrowDown',
      targets.getByRole('radio', { name: target, exact: true }),
      60,
    );
    await page.keyboard.press('Enter');
    await expect(targets).toHaveCount(0);
    await expect(row.getByRole('button', { name: `${source} → ${target}` })).toBeVisible();
  };
  await addException('Japanisch', 'Englisch');
  await addException('Französisch', 'Originalsprache');
  await expect(add).toBeFocused();

  // A language that has one is not offered again. Back writes nothing and lands on the button.
  await page.keyboard.press('Enter');
  const sources = page.getByRole('dialog', { name: 'Originalsprache wählen' });
  await expect(sources.getByRole('radio', { name: 'Koreanisch' })).toHaveCount(1);
  await expect(sources.getByRole('radio', { name: 'Japanisch' })).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(sources).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(add).toBeFocused();

  // OK on one opens its list on the present language; the button over the list removes it.
  const japanese = row.getByRole('button', { name: 'Japanisch → Englisch' });
  const french = row.getByRole('button', { name: 'Französisch → Originalsprache' });
  for (const pill of [japanese, french]) {
    await pressUntilFocused(page, 'ArrowLeft', pill);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('dialog').getByRole('radio', { checked: true })).toBeFocused();
    await pressUntilFocused(
      page,
      'ArrowUp',
      page.getByRole('button', { name: 'Ausnahme entfernen' }),
      60,
    );
    await page.keyboard.press('Enter');
    await expect(pill).toHaveCount(0);
    await expect(row.locator(':focus')).toHaveCount(1);
    if (pill === japanese) await pressUntilFocused(page, 'ArrowRight', add);
  }
  const at = 'catalog.metadata_language_overrides ?scope=profile';
  expect(settingWrites(seen)).toEqual([
    `PUT ${at} {"ja":"en"}`,
    `PUT ${at} {"ja":"en","fr":"x-silo-original"}`,
    `PUT ${at} {"fr":"x-silo-original"}`,
    `DELETE ${at}`,
  ]);
});

test("Settings: a library's languages and the exceptions work with the pointer as with the keys", async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    series: true,
    homeLibraries: true,
    languageExceptions: { ja: 'en' },
  });
  await openSettingsFromHome(page, origin);
  const dialogs = page.getByRole('dialog');
  await page.getByTestId('settings-nav-home').click();
  const pill = page.locator('[data-focus-key="settings-library-2-languages"]');
  await pill.click();
  const spoken = dialogs.getByRole('button', { name: /^Gesprochene Sprache/ });
  await spoken.click();
  await dialogs.getByRole('radio', { name: 'Deutsch', exact: true }).click();
  await expect(spoken).toContainText('Deutsch');
  await page.keyboard.press('Escape');
  await expect(dialogs).toHaveCount(0);
  await expect(pill).toBeFocused();

  await page.getByTestId('settings-nav-language').click();
  const row = page.getByTestId('settings-language-exceptions');
  await row.getByRole('button', { name: 'Ausnahme hinzufügen' }).click();
  await dialogs.getByRole('radio', { name: 'Koreanisch', exact: true }).click();
  await dialogs.getByRole('radio', { name: 'Deutsch', exact: true }).click();
  await expect(row.getByRole('button', { name: 'Koreanisch → Deutsch' })).toBeVisible();
  await row.getByRole('button', { name: 'Japanisch → Englisch' }).click();
  await dialogs.getByRole('button', { name: 'Ausnahme entfernen' }).click();
  await expect(row.getByRole('button', { name: 'Japanisch → Englisch' })).toHaveCount(0);
  await expect(dialogs).toHaveCount(0);
  const exceptions = 'PUT catalog.metadata_language_overrides ?scope=profile';
  expect(settingWrites(seen)).toEqual([
    'PUT playback.audio_language ?scope=profile_library&library_id=2 "de"',
    `${exceptions} {"ja":"en","ko":"de"}`,
    `${exceptions} {"ko":"de"}`,
  ]);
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
  // The rows of This TV: launch, time display, rewind, still watching, less motion.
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
  await openSettingsFromHome(page, origin);
  await page.setViewportSize({ width: 1920, height: 620 });
  const rowsTop = () =>
    page.evaluate<number>(`document.querySelector('.settings-rows').getBoundingClientRect().top`);
  const paneTop = () =>
    page.evaluate<number>(`document.querySelector('.settings-pane').getBoundingClientRect().top`);

  // Down to This TV, OK, and into its rows, down to the fourth: the rows have moved up.
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: 'Dieser TV' }));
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
  await openSettingsFromHome(page, origin);
  await expect(page.getByRole('button', { name: 'Wiedergabe', exact: true })).toBeFocused();

  // Right on the selected section lands on its first row, and on no other element.
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('button', { name: 'Dieser TV' }));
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
  // Down to Less motion and past its end, then to the last row and past it.
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowDown');
  const off = page.getByTestId('settings-less-motion').getByRole('radio', { name: 'Aus' });
  await expect(off).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(off).toBeFocused();
  const last = page.getByTestId('settings-log');
  await pressUntilFocused(page, 'ArrowDown', last);
  await page.keyboard.press('ArrowDown');
  await expect(last).toBeFocused();
});

test('Settings: the error log shows what failed on this TV, and Report a problem a QR code; Back closes each onto its row', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true });
  await openSettingsFromHome(page, origin);
  await page.evaluate((address) => {
    setTimeout(() => {
      throw new RangeError(`GET ${address}/api/v2/items?token=abc failed`);
    });
  }, origin);
  await page.keyboard.press('ArrowRight');
  const report = page.getByTestId('settings-report');
  await pressUntilFocused(page, 'ArrowDown', report);
  await page.keyboard.press('Enter');
  const form = page.getByRole('dialog', { name: 'Problem melden' });
  await expect(form.getByRole('img', { name: 'QR-Code zum Meldeformular' })).toBeInViewport({
    ratio: 1,
  });
  await expect(form.getByText('App-Version:')).toBeVisible();
  await expect(form.getByRole('button', { name: 'Schließen' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  await expect(report).toBeFocused();

  await page.keyboard.press('ArrowDown');
  const log = page.getByTestId('settings-log');
  await expect(log).toBeFocused();
  await page.keyboard.press('Enter');
  const entries = page.getByRole('dialog', { name: 'Fehlerprotokoll' });
  await expect(entries).toContainText('RangeError: GET <url> failed');
  await page.keyboard.press('Escape');
  await expect(entries).toHaveCount(0);
  await expect(log).toBeFocused();
  // The row counts when it is drawn, and it was on the screen before the error.
  await expect(log).toContainText('Einträge: 1');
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
  // Right enters the rows; Down over quality and bitrate with their buttons, buffering, intro skip,
  // the two marker rows, recap and credits skip reaches the Next episode group's first row.
  await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 10; i += 1) await page.keyboard.press('ArrowDown');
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
  // The row shows the time once the first write is answered, and opens again after the last one.
  await expect(row).toHaveAttribute('aria-disabled', 'false');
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
  await expect(row).toHaveAttribute('aria-disabled', 'false');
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

test('Settings: About Chute shows attribution, source and the bundled notices, with remote scrolling and Back', async ({
  page,
}) => {
  // Keep the complete About section visible, even in the narrow window with the largest text.
  const { origin } = await startFakeSilo({ subtitles: true, rewatch: true, largeText: true });
  await page.setViewportSize({ width: 1280, height: 720 });
  await openSettingsFromHome(page, origin);
  const about = page.getByRole('button', { name: 'Über Chute' });
  await pressUntilFocused(page, 'ArrowDown', about);
  await page.keyboard.press('Enter');

  const pane = page.getByTestId('settings-pane-about');
  const logo = pane.getByRole('img', { name: 'TMDB' });
  await expect
    .poll(() => logo.evaluate((img: { naturalWidth: number }) => img.naturalWidth))
    .toBeGreaterThan(0);
  await expect(logo).toBeInViewport({ ratio: 1 });
  await expect(
    pane.getByText(
      'This application uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.',
    ),
  ).toBeInViewport({ ratio: 1 });

  await expect(pane.getByText('MPL-2.0', { exact: false })).toBeInViewport({ ratio: 1 });
  await expect(pane.getByText('https://github.com/Thazzr/chute', { exact: false })).toBeInViewport({
    ratio: 1,
  });
  await expect(pane.getByRole('img', { name: 'QR-Code zum Quellcode-Repository' })).toBeInViewport({
    ratio: 1,
  });
  await page.keyboard.press('ArrowRight');
  const entry = pane.getByRole('button', { name: 'Drittanbieterhinweise' });
  await expect(entry).toBeFocused();
  await expect(entry).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: 'Drittanbieterhinweise' });
  const scroll = dialog.getByTestId('synopsis-scroll');
  await expect(dialog.getByRole('button', { name: 'Schließen' })).toBeFocused();
  const expected = readFileSync(
    new URL('../../dist/THIRD_PARTY_NOTICES.txt', import.meta.url),
    'utf-8',
  );
  const generated = buildNotices(fileURLToPath(new URL('../..', import.meta.url)));
  expect(generated.problems).toEqual([]);
  expect(expected).toBe(generated.text);
  expect(await dialog.getByTestId('synopsis-full').textContent()).toBe(expected);
  await expect(scroll).toHaveAttribute('data-more-above', 'false');
  await expect(scroll).toHaveAttribute('data-more-below', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(scroll).toHaveAttribute('data-more-above', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(scroll).toHaveAttribute('data-more-above', 'false');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(entry).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(about).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Dieser TV' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(entry).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(about).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
});
