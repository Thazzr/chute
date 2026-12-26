import { expect, test, type Locator, type Page } from '@playwright/test';
import { stopFakeServers } from '../fakeSilo.ts';
import { distIndexUrl } from '../paths.ts';
import { expectBarShown, openHome } from './support.ts';

test.afterAll(stopFakeServers);

const calendarTab = (page: Page) => page.getByRole('button', { name: 'Kalender', exact: true });
/** Puts the focus on an element and presses OK. */
const activate = async (target: Locator) => {
  await target.focus();
  await target.page().keyboard.press('Enter');
};

test('Calendar: another preset, into a day’s row, an entry and back', async ({ page }) => {
  await openHome(page, { series: true });
  const press = async (...keys: string[]) => {
    for (const key of keys) await page.keyboard.press(key);
  };
  const focused = page.locator(':focus');
  for (const name of ['Filme', 'Serien', 'Für dich', 'Kalender']) {
    await press('ArrowRight');
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
  }
  await press('Enter');
  await expect(page.getByTestId('row-title')).toHaveText([/Dienstag, /]);

  // Down enters at the week; the presets stand above it, under the bar. "All" has more days than
  // "Following".
  await press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Vorherige Woche' })).toBeFocused();
  await press('ArrowUp');
  await expect(page.getByRole('tab', { name: 'Gefolgt' })).toBeFocused();
  await press('ArrowUp');
  await expect(calendarTab(page)).toBeFocused();
  await press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Gefolgt' })).toBeFocused();
  await press('ArrowRight', 'ArrowRight', 'Enter');
  await expect(page.getByRole('tab', { name: 'Alle' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('row-title')).toHaveText([
    /Montag, /,
    /Dienstag, /,
    /Mittwoch, /,
    /Freitag, /,
    /Samstag, /,
    /Sonntag, /,
  ]);

  // In the rows the page moves up to the focused one and the bar leaves; Up brings both back.
  await press('ArrowDown', 'ArrowDown', 'ArrowDown');
  await expect(focused).toContainText('Release 0');
  await expectBarShown(page, false);
  // Back from a page lands on the card it was opened from, however far along its row.
  await press(...Array.from({ length: 13 }, () => 'ArrowRight'));
  await expect(focused).toContainText('Release 13');
  await press('Enter');
  await expect(page.getByTestId('calendar')).toHaveCount(0);
  await press('Escape');
  await expect(focused).toContainText('Release 13');
  await press('ArrowUp');
  await expect(focused).toHaveClass(/calendar-day/);
  await expectBarShown(page, true);
  await press('ArrowDown', 'ArrowDown', 'ArrowDown');
  await expect(focused).toContainText('S1 · F1 – Episode 1');
  await press('Enter');
  await expect(page.getByTestId('detail-hero')).toContainText('A Show');
  await press('Escape');
  await expect(focused).toContainText('S1 · F1 – Episode 1');

  // The same in the last row; on the way out Back stops at the row's day, then at the tab.
  await press('ArrowDown', 'ArrowDown', 'ArrowDown', 'Enter');
  await expect(page.getByTestId('detail-hero')).toContainText('A Show');
  await press('Escape');
  await expect(focused).toContainText('Staffel 2');
  await press('Escape');
  await expect(page.getByRole('button', { name: /^So, / })).toBeFocused();
  await press('Escape');
  await expect(calendarTab(page)).toBeFocused();
});

test('Calendar: the week holds while the app runs, the preset and the library also after a restart; a watched film has its tick', async ({
  page,
}) => {
  await openHome(page, { seriesLibrary: true, cardStates: true });
  const range = page.getByTestId('calendar-range');
  const presets = page.getByRole('tab');
  const libraryChoice = (name: string) => page.getByRole('button', { name, exact: true });
  await activate(calendarTab(page));
  const thisWeek = await range.textContent();

  await activate(page.getByRole('button', { name: 'Nächste Woche' }));
  await activate(presets.filter({ hasText: 'Alle' }));
  await activate(libraryChoice('Alle Mediatheken'));
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(libraryChoice('Shows')).toBeFocused();
  await expect(range).not.toHaveText(thisWeek!);
  const nextWeek = await range.textContent();

  const film = page.getByRole('button', { name: /Second Title/ }).first();
  await expect(film.getByRole('img', { name: 'Gesehen' })).toHaveCount(0);
  await activate(film);
  await activate(page.getByRole('button', { name: 'Als gesehen markieren' }));
  await expect(page.getByTestId('notice')).toHaveText('Als gesehen markiert');
  await page.keyboard.press('Escape');
  await expect(film).toBeFocused();
  await expect(range).toHaveText(nextWeek!);
  await expect(film.getByRole('img', { name: 'Gesehen' })).toBeVisible();

  await activate(page.getByRole('button', { name: 'Start', exact: true }));
  await activate(calendarTab(page));
  await expect(range).toHaveText(nextWeek!);

  await page.goto(distIndexUrl);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Wer schaut?');
  await page.keyboard.press('Enter');
  await activate(calendarTab(page));
  await expect(range).toHaveText(thisWeek!);
  await expect(presets.filter({ hasText: 'Alle' })).toHaveAttribute('aria-selected', 'true');
  await expect(libraryChoice('Shows')).toBeVisible();
});

test('Calendar with the Magic Remote: hover focuses a card where it is, the wheel goes to the next row, a click opens', async ({
  page,
}) => {
  await openHome(page, { series: true });
  await calendarTab(page).click();
  await page.getByRole('tab', { name: 'Alle' }).click();
  await page.getByRole('button', { name: /^Mo, / }).click();
  const focused = page.locator(':focus');
  await expect(focused).toContainText('Release 0');

  // A card of the row below.
  const film = page.getByRole('button', { name: /Second Title/ }).first();
  await expect.poll(async () => (await film.boundingBox())!.y).toBeLessThan(900);
  await page.waitForTimeout(400);
  const before = (await film.boundingBox())!;
  await page.mouse.move(before.x + 60, before.y + 40);
  await expect(film).toBeFocused();
  await page.waitForTimeout(400);
  expect((await film.boundingBox())!.y).toBeCloseTo(before.y, 0);

  await page.mouse.wheel(0, 100);
  await expect(focused).toContainText('S1 · F1 – Episode 1');
  await page.waitForTimeout(400);
  const episode = page.getByRole('button', { name: /Episode 2/ });
  await episode.click();
  await expect(page.getByTestId('detail-hero')).toContainText('A Show');
});
