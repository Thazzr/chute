import { expect, test, type Page } from '@playwright/test';
import { startFakeSilo, stopFakeServers, type FakeOptions, type Seen } from '../fakeSilo.ts';
import { pickEntry } from '../bar.ts';
import { distIndexUrl } from '../paths.ts';

test.afterAll(stopFakeServers);

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Signs in, opens For You and stands on its first stop. */
async function openForYou(page: Page, options: FakeOptions = {}) {
  const fake = await startFakeSilo(options);
  await page.goto(`${distIndexUrl}?server=${fake.origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  if (options.profiles) {
    // The first pick asks whether this profile opens by itself from now on.
    await expect(button(page, options.profiles[0]!.name)).toBeFocused({ timeout: 10_000 });
    await page.keyboard.press('Enter');
    await expect(button(page, 'Ja')).toBeFocused();
    await page.keyboard.press('Enter');
  }
  await walkToForYou(page);
  return fake;
}

/** From the Home tab to For You's first stop. */
async function walkToForYou(page: Page) {
  await expect(button(page, 'Start')).toBeFocused({ timeout: 10_000 });
  for (const name of ['Filme', 'Serien', 'Entdecken']) {
    await page.keyboard.press('ArrowRight');
    await expect(button(page, name)).toBeFocused();
  }
  await pickEntry(page, 'Für dich');
  await expect(page.getByTestId('for-you')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(button(page, 'Heute Abend')).toBeFocused();
}

/** What every read of cards asked for under this name. */
const asked = (seen: Seen[], name: string) =>
  seen
    .filter(({ path }) => path.endsWith('/watch-tonight/cards'))
    .map(({ search }) => new URLSearchParams(search).getAll(name));

test('Watch Tonight: from For You through the suggestions into the player and a title, and back step by step', async ({
  page,
}) => {
  const { seen } = await openForYou(page);
  await page.keyboard.press('Enter');

  await expect(page.getByRole('heading', { name: 'Worauf hast du Lust?' })).toBeVisible();
  await expect(button(page, 'Etwas weiterschauen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');

  const title = page.getByTestId('suggestion').getByRole('heading');
  await expect(title).toHaveText('Second Title');
  await expect(button(page, 'Abspielen')).toBeFocused();
  // The next picture is loaded before it is asked for.
  await expect.poll(() => seen.some(({ path }) => path === '/img/bd-card.svg')).toBe(true);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(title).toHaveText(/^A Title That Takes Two Lines/);
  await expect(button(page, 'Etwas anderes')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Saga Three');
  await expect(button(page, 'Etwas anderes')).toBeFocused();

  // The player and the title's page both give back the suggestion they were opened from.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(title).toHaveText('Saga Three');
  await expect(button(page, 'Abspielen')).toBeFocused();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Mehr Infos')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Saga Three');
  await page.keyboard.press('Escape');
  await expect(title).toHaveText('Saga Three');
  await expect(button(page, 'Mehr Infos')).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(button(page, 'Etwas Neues')).toBeFocused();
  // Choosing again starts afresh.
  await page.keyboard.press('Enter');
  await expect(title).toHaveText('Second Title');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Etwas Neues')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button(page, 'Heute Abend')).toBeFocused();

  expect(asked(seen, 'exclude_ids')).toEqual([[], ['m2', 'm3'], []]);
});

test('Watch Tonight: genres for something new, no suggestion for them, the end and a new start, and none for the next profile', async ({
  page,
}) => {
  const { seen } = await openForYou(page, {
    profiles: [
      { id: 'profile-1', name: 'Alex', has_pin: false, is_primary: true, is_child: false },
      { id: 'profile-2', name: 'Sam', has_pin: false, is_primary: false, is_child: false },
    ],
  });
  await page.keyboard.press('Enter');
  const pills = page.getByTestId('mood-genres').getByRole('button');
  await expect(pills).toHaveCount(8);
  await expect(button(page, 'Etwas weiterschauen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Etwas Neues')).toBeFocused();
  // Down to the genres and back up to the card left; the cursor's click works like OK.
  await page.keyboard.press('ArrowDown');
  await expect(button(page, 'Krimi')).toBeFocused();
  await button(page, 'Dokumentation').hover();
  await expect(button(page, 'Dokumentation')).toBeFocused();
  await button(page, 'Dokumentation').click();
  await expect(button(page, 'Dokumentation')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('ArrowUp');
  await expect(button(page, 'Etwas Neues')).toBeFocused();

  // The genres are not for what the viewer has begun; that list ends after its one card.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Fortsetzen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: "Das war's fürs Erste" })).toBeVisible();
  await expect(button(page, 'Von vorn')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Fortsetzen')).toBeFocused();
  await page.keyboard.press('Escape');

  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('heading', { name: 'Gerade gibt es nichts vorzuschlagen' }),
  ).toBeVisible();
  await expect(button(page, 'Zurück')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Second Title' })).toBeVisible();
  expect(asked(seen, 'genres')).toEqual([[], [], ['Dokumentation'], []]);

  // "Ohne Genres" has taken the choice back for good.
  await page.keyboard.press('Escape');
  await expect(button(page, 'Etwas Neues')).toBeFocused();
  await expect(button(page, 'Dokumentation')).toHaveAttribute('aria-pressed', 'false');

  // Chosen again, and left with the profile: the next one starts without genres.
  await button(page, 'Dokumentation').click();
  await expect(button(page, 'Dokumentation')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Heute Abend')).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(button(page, 'Entdecken')).toBeFocused();
  for (let i = 0; i < 2; i += 1) await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Profilmenü für Alex')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('menuitem', { name: 'Profil wechseln' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(button(page, 'Alex')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Sam')).toBeFocused();
  await page.keyboard.press('Enter');
  await walkToForYou(page);
  await page.keyboard.press('Enter');
  await expect(pills).toHaveCount(8);
  await expect(button(page, 'Dokumentation')).toHaveAttribute('aria-pressed', 'false');
  await expect(button(page, 'Etwas weiterschauen')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Second Title' })).toBeVisible();
  expect(asked(seen, 'genres').slice(4)).toEqual([[]]);
});

test('Watch Tonight on a server without it: said once, back on For You, and the button is gone', async ({
  page,
}) => {
  // Without rows the button is all the page has to focus.
  await page.route('**/recommendations/discover?*', (route) =>
    route.fulfill({ json: { items: [] }, headers: { 'Access-Control-Allow-Origin': '*' } }),
  );
  await openForYou(page, { watchTonight: 'missing' });
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('notice')).toContainText('Dieser Server bietet');
  await expect(button(page, 'Entdecken')).toBeFocused();
  await expect(button(page, 'Heute Abend')).toHaveCount(0);
  // Nothing is left below the tab, and the focus is not lost there.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(button(page, 'Deine Inhalte')).toBeFocused();
});

test('Watch Tonight: read afresh after the way over the server list, which keeps what was read', async ({
  page,
}) => {
  const { seen } = await openForYou(page);
  const suggest = async () => {
    await page.keyboard.press('Enter');
    await expect(button(page, 'Etwas weiterschauen')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(button(page, 'Fortsetzen')).toBeFocused();
  };
  await suggest();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(button(page, 'Heute Abend')).toBeFocused();

  await button(page, 'Profilmenü für Alex').focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: 'Server wechseln' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('button.server')).toBeFocused();
  await page.keyboard.press('Enter');
  await walkToForYou(page);
  await suggest();
  await expect.poll(() => asked(seen, 'exclude_ids')).toEqual([[], []]);
});
