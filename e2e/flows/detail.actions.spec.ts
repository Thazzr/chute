import { expect, test, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { openSecondTitle, openSeriesDetail } from './support.ts';

test.afterAll(stopFakeServers);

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

test('detail page: the ring of the focused Play pill does not reach over the next button', async ({
  page,
}) => {
  // Resume is the longest label the fake offers for the primary button: the pill is at its widest.
  await openWithPlayed(page, 1800);
  const play = await boxOf(page, 'detail-primary');
  const next = await page.locator('.detail-play + *').boundingBox();
  if (next === null) throw new Error('the button after Play has no box');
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

test('detail page: Back from the player lands on More when its menu started the title from the beginning', async ({
  page,
}) => {
  // Two files and half the film played: the button resumes, and the start is in the More menu.
  const { origin } = await startFakeSilo({ pills: true });
  await openSecondTitle(page, origin);
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('ArrowRight');
  const more = page.getByRole('button', { name: 'Weitere Aktionen' });
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Von vorne abspielen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(more).toBeFocused();
  // The navigation moves the focus 300 ms after a menu went; it must not take it from More.
  await page.waitForTimeout(400);
  await expect(more).toBeFocused();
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
  // LG's checklist wants a selection effect on every object: here a ring.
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
  await expect(stars).toHaveCSS('box-shadow', /0px 0px 0px 4px/);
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
