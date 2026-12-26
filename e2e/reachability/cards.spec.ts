import { expect, test } from '@playwright/test';
import { auditFailures, auditScreen } from '../audit.ts';
import { startFakeSilo } from '../fakeSilo.ts';
import {
  activate,
  byKey,
  holdCard,
  openBrowse,
  openSeries,
  RICH,
  screenTest,
  setUpAudits,
  toHome,
} from './harness.ts';

setUpAudits();

test('a card that shows its play disc under the pointer', async ({ page }) => {
  const { origin } = await startFakeSilo(RICH, page);
  const name = 'play disc';
  const result = await auditScreen(page, {
    name,
    scope: '[data-testid="row-continue_watching"]',
    // The audit's first look sees the disc; its own hovers bring it back during the walk.
    open: async () => {
      await toHome(page, origin);
      const card = page.getByTestId('row-continue_watching').locator('.card').first();
      await card.focus();
      await card.hover();
      await expect(page.getByTestId('card-play')).toBeVisible();
    },
  });
  expect(auditFailures(name, result, []).unexpected).toEqual([]);
  expect(result.reached.size).toBeGreaterThan(0);
  // Every stop the audit saw is a card or a control of the row, none the disc.
  expect(result.seen.filter((item) => !item.id.startsWith('k:'))).toEqual([]);
});

screenTest(
  'menu of a Continue Watching card',
  { ...RICH, cardStates: true },
  (page) =>
    holdCard(
      page,
      page.getByTestId('row-continue_watching').getByRole('button', { name: /Second Title/ }),
    ),
  '[data-testid="card-menu"]',
);

// Every arrow key closes it, so each look at it starts from Home again. It stays 6 s, and the walk
// presses its key right after it has opened.
screenTest(
  'notice with Undo',
  { ...RICH, cardStates: true },
  async (page, origin) => {
    await holdCard(
      page,
      page.getByTestId('row-continue_watching').getByRole('button', { name: /Second Title/ }),
    );
    const readAgain = page.waitForResponse((r) => r.url().includes('/api/v2/home/sections'));
    await activate(page, page.getByRole('button', { name: 'Aus „Weiterschauen“ entfernen' }));
    await expect(byKey(page, 'notice-action')).toBeFocused();
    await readAgain;
    // The server forgets the removal, so that the card is there again for the next look.
    await page.request.delete(`${origin}/api/v2/home/dismissals/continue_watching/m2`);
  },
  '[data-testid="notice"]',
);

screenTest(
  'menu of a library card',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await holdCard(page, page.getByTestId('browse').getByRole('button', { name: /First Title/ }));
  },
  '[data-testid="card-menu"]',
);

screenTest(
  'menu of an episode card',
  RICH,
  async (page) => {
    await openSeries(page);
    await activate(page, page.getByTestId('season-rail').getByRole('button').first());
    await holdCard(page, page.getByTestId('episode-grid').getByRole('button').first());
  },
  '[data-testid="card-menu"]',
);
