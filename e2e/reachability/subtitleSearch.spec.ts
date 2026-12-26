import { expect, type Page } from '@playwright/test';
import { pressPlayKey, type FakeOptions } from '../fakeSilo.ts';
import {
  activate,
  byKey,
  DIALOG,
  LARGE_TEXT,
  openMovie,
  RICH,
  screenTest,
  setUpAudits,
} from './harness.ts';

setUpAudits();

async function openSearch(page: Page) {
  await page
    .getByRole('button', { name: /Second Title/ })
    .first()
    .focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  // No media plays in the fake server: the first frame is announced by hand.
  await page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
  await page.keyboard.press('ArrowUp');
  await page.getByRole('button', { name: 'Untertitel', exact: true }).click();
  await expect(page.getByTestId('player-menu-subtitles').locator(':focus')).toHaveCount(1);
  await activate(page, byKey(page, 'player-menu-subtitle-search'));
  await expect(page.getByRole('button', { name: 'Suchen', exact: true })).toBeFocused();
}

const states: [name: string, options: FakeOptions, shown: string][] = [
  ['results', { subtitleSearch: 'results' }, 'subsource did not answer.'],
  [
    'results in large text',
    { subtitleSearch: 'results', largeText: true },
    'subsource did not answer.',
  ],
  ['none', { subtitleSearch: 'none' }, 'Für diese Sprache wurden keine Untertitel gefunden.'],
  [
    'failed',
    { subtitleSearch: 'results', failing: ['/api/v2/subtitles/search'] },
    'Die Suche ist fehlgeschlagen.',
  ],
];
for (const [state, options, shown] of states) {
  screenTest(
    `subtitle search, ${state}`,
    { ...RICH, ...options },
    async (page) => {
      await openSearch(page);
      await page.keyboard.press('Enter');
      await expect(page.getByText(shown)).toBeVisible();
      await expect(page.getByTestId('subtitle-result')).toHaveCount(
        shown === states[0]![2] ? 12 : 0,
      );
    },
    '[data-testid="subtitle-search"]',
  );
}

/** The subtitle list of a title's page, which ends with the search. */
async function openList(page: Page) {
  await openMovie(page);
  await activate(page, page.getByTestId('pill-subtitles'));
  await expect(byKey(page, 'detail-subtitle-search')).toHaveCount(1);
}
screenTest(
  'subtitle list with the search on a title page, in large text',
  { ...LARGE_TEXT, subtitleSearch: 'results' },
  openList,
  DIALOG,
);
// The dialog's other states are walked over the player.
screenTest(
  'subtitle search over a title page',
  { ...RICH, subtitleSearch: 'results' },
  async (page) => {
    await openList(page);
    await activate(page, byKey(page, 'detail-subtitle-search'));
    await expect(page.getByRole('button', { name: 'Suchen', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('subtitle-result')).toHaveCount(12);
  },
  '[data-testid="subtitle-search"]',
);
