import { expect, test } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';

test.afterAll(stopFakeServers);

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
