import { expect, type Page } from '@playwright/test';
import { activate, holdCard, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

/** Opens a view of the viewer's own lists and waits for its cards, or for the line that says there are none. */
async function openList(page: Page, view: string, filled = true) {
  await activate(page, tab(page, 'Deine Inhalte'));
  await activate(page, page.getByRole('tab', { name: view, exact: true }));
  await expect(page.getByRole('tab', { name: view, exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(
    filled ? page.getByTestId('browse').locator('.card') : page.getByTestId('browse-empty'),
  ).toHaveCount(filled ? 3 : 1);
}
for (const view of ['Favoriten', 'Merkliste', 'Verlauf']) {
  screenTest(`your stuff, ${view}`, { ...RICH, lists: true }, (page) => openList(page, view));
  screenTest(`your stuff, ${view}, empty`, RICH, (page) => openList(page, view, false));
}
screenTest(
  'your stuff, sort list of the history',
  { ...RICH, lists: true },
  async (page) => {
    await openList(page, 'Verlauf');
    await activate(page, page.getByRole('button', { name: /^Sortierung/ }));
    await expect(page.getByTestId('sort-list')).toBeVisible();
  },
  '[data-testid="sort-list"]',
);
screenTest(
  'your stuff, media types',
  { ...RICH, lists: true },
  async (page) => {
    await openList(page, 'Favoriten');
    await activate(page, page.getByRole('button', { name: 'Alle Medien', exact: true }));
    await expect(page.getByTestId('type-list')).toBeVisible();
  },
  '[data-testid="type-list"]',
);
screenTest(
  'removal from the history',
  { ...RICH, lists: true },
  async (page) => {
    await openList(page, 'Verlauf');
    await holdCard(page, page.getByTestId('browse').getByRole('button', { name: /A Show/ }));
    await activate(page, page.getByRole('button', { name: 'Aus dem Verlauf entfernen' }));
    await expect(page.getByTestId('history-remove')).toBeVisible();
  },
  '[data-testid="history-remove"]',
);
