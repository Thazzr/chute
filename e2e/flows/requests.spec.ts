import { expect, test, type Page } from '@playwright/test';
import { openGroup, pickEntry } from '../bar.ts';
import { startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { distIndexUrl } from '../paths.ts';
import { pressUntilFocused, watchLines } from './support.ts';

test.afterAll(stopFakeServers);

/** Signs in and goes along the bar to the tab whose menu has the Requests page. */
async function toDiscover(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  for (const name of ['Filme', 'Serien', 'Entdecken']) {
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('button', { name, exact: true })).toBeFocused();
  }
}

/** Signs in and opens the Requests page from the bar, where the focus stays. */
async function openRequests(page: Page, origin: string) {
  await toDiscover(page, origin);
  await pickEntry(page, 'Anfragen');
  await expect(page.getByRole('heading', { level: 1, name: 'Anfragen' })).toBeVisible();
}

test('Requests: a title of the library, a movie asked for and withdrawn, and a series with some of its seasons', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ requests: true }, page);
  const asked = () =>
    seen.filter(({ body }) => body).map(({ body }) => JSON.parse(body) as Record<string, unknown>);
  const focused = page.locator(':focus');
  const notice = page.getByTestId('notice');
  const send = page.getByTestId('request-actions').getByRole('button').first();

  await openRequests(page, origin);

  // The server's order, without its row of studios and the one that has no titles.
  await expect(page.getByTestId('row-title')).toHaveText(['Filme im Trend', 'Picked by hand']);
  await expect(page.getByTestId('row-trending_movies').locator('.card')).toContainText([
    /^VerfügbarSecond TitleFilm · 2023$/,
    /^The Seventh AllotmentFilm · 2026$/,
    /^AngefragtMoss and Signal/,
    /^In ArbeitPaper Lantern Hill/,
    /^Limit erreichtFields of Tin/,
    /^GesperrtBlue Kettle Road/,
  ]);

  // A title the library has opens its own page there.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Entdecken' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(focused).toContainText('Second Title');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('Second Title');

  // OK on the pill of a missing movie asks first. Back and "Abbrechen" lead back to it, and nothing was sent.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(send).toBeFocused();
  await expect(send).toHaveText('Film anfragen');
  await expect(page.getByTestId('detail-title')).toHaveText('The Seventh Allotment');
  await expect(page.getByTestId('detail-ratings')).toHaveText('TMDB 7.5');
  const question = page.getByRole('dialog', { name: 'Film anfragen?' });
  const answer = (name: string) => question.getByRole('button', { name, exact: true });
  await page.keyboard.press('Enter');
  await expect(question.getByText('The Seventh Allotment (2026)', { exact: true })).toBeVisible();
  await expect(answer('Anfragen')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(send).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(answer('Anfragen')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(answer('Abbrechen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(send).toBeFocused();
  await expect(question).toHaveCount(0);
  expect(asked()).toEqual([]);

  // "Anfragen" sends it: the pill then says so, and another OK on it does nothing.
  await page.keyboard.press('Enter');
  await expect(answer('Anfragen')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Anfrage gesendet');
  await expect(send).toHaveText('Angefragt');
  await expect(send).toBeFocused();
  await expect(question).toHaveCount(0);
  await page.keyboard.press('Enter');

  // It is taken back after a question, and can be asked for again.
  await page.keyboard.press('ArrowRight');
  await expect(focused).toHaveText('Anfrage zurückziehen');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Behalten');
  await page.keyboard.press('ArrowDown');
  await expect(focused).toHaveText('Zurückziehen');
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Anfrage zurückgezogen');
  await expect(send).toHaveText('Film anfragen');
  await expect(send).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('The Seventh Allotment');

  // What someone else has asked for can only be looked at, from the same pill.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Moss and Signal');
  await expect(send).toHaveText('Angefragt');
  await expect(send).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(focused).toContainText('Ada Quill');
  await page.keyboard.press('ArrowUp');
  await expect(send).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('Moss and Signal');

  // Of a series the viewer changes what is chosen, and exactly that is sent.
  await page.keyboard.press('ArrowDown');
  await expect(focused).toContainText('Lowland Weather Club');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Serie anfragen');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Staffeln 1–3 anfragen');
  const season = (number: number) => page.getByRole('checkbox', { name: `Staffel ${number}` });
  await expect(season(4)).toContainText('Kommt noch');
  await pressUntilFocused(page, 'ArrowDown', season(2));
  await page.keyboard.press('Enter');
  await expect(season(2)).not.toBeChecked();
  await pressUntilFocused(page, 'ArrowDown', season(4));
  await page.keyboard.press('Enter');
  await expect(season(4)).toBeChecked();
  await pressUntilFocused(
    page,
    'ArrowUp',
    page.getByRole('button', { name: 'Staffeln 1, 3–4 anfragen' }),
  );
  await page.keyboard.press('Enter');
  await expect(notice).toHaveText('Anfrage gesendet');
  await expect(page.getByTestId('request-seasons')).toHaveCount(0);
  await expect(send).toHaveText('Angefragt');
  await expect(send).toBeFocused();
  expect(asked()).toMatchObject([
    { media_type: 'movie', tmdb_id: 102, title: 'The Seventh Allotment' },
    { media_type: 'series', tmdb_id: 201, seasons: [1, 3, 4] },
  ]);
  expect(asked()[0]).not.toHaveProperty('seasons');

  // The card it came from now says so.
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('Lowland Weather Club');
  await expect(focused.getByTestId('card-pill-corner')).toHaveText('Angefragt');
});

test('Requests, Yours: the list by groups, a title and back, one request withdrawn and one removed, and a refresh', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ requests: true, requested: true }, page);
  const focused = page.locator(':focus');
  const notice = page.getByTestId('notice');
  const view = (name: string) => page.getByRole('tab', { name, exact: true });
  const groups = page.getByTestId('line-group');
  const row = (title: string) =>
    page.getByTestId('my-request').getByRole('button', { name: title });
  const press = (key: string) => page.keyboard.press(key);
  /** With the focus on it, a row is whole on the screen, and so is the heading of its group. */
  const expectInView = async (title: string, group: string) => {
    await expect(row(title)).toBeFocused();
    await expect(row(title)).toBeInViewport({ ratio: 1 });
    await expect(groups.filter({ hasText: group })).toBeInViewport({ ratio: 1 });
  };

  await page.clock.install();
  await openRequests(page, origin);
  await press('ArrowDown');
  await expect(view('Entdecken')).toBeFocused();
  // Discover is left with its second row as its place.
  const inPicked = page.getByTestId('row-picked').locator(':focus');
  await expect(page.getByTestId('row-picked')).toBeVisible();
  await press('ArrowDown');
  await press('ArrowDown');
  await expect(inPicked).toHaveCount(1);
  await press('Escape');
  await expect(view('Entdecken')).toBeFocused();
  await press('ArrowRight');
  await expect(view('Deine (8)')).toBeFocused();
  await press('Enter');
  await expect(groups).toHaveText([
    'Handlungsbedarf 2',
    'Unterwegs 4',
    'In der Mediathek 1',
    'Zurückgezogen 1',
  ]);

  // What the states mean, from the button on the switch's left.
  await press('ArrowLeft');
  await press('ArrowLeft');
  await expect(focused).toHaveText('Was heißt das?');
  const meanings = page.getByRole('dialog', { name: 'Was heißt das?' });
  for (const close of ['Escape', 'Enter']) {
    await press('Enter');
    await expect(meanings.getByRole('listitem')).toHaveText([
      /^AngefragtWartet auf die Genehmigung/,
      /^GenehmigtNoch nicht an den Download/,
      /^In ArbeitAn den Download/,
      /^Zum Teil daEin Teil/,
      /^VerfügbarIn der Mediathek/,
      /^AbgelehntDie Anfrage/,
      /^ZurückgezogenZurückgezogen, bevor/,
      /^FehlgeschlagenEtwas ist/,
    ]);
    await expect(focused).toHaveText('Schließen');
    await press(close);
    await expect(meanings).toHaveCount(0);
    await expect(focused).toHaveText('Was heißt das?');
  }

  // Down into the list, and Up out of it to the switch and the bar.
  await press('ArrowDown');
  await expectInView('The Long Ferry', 'Handlungsbedarf');
  await press('ArrowUp');
  await expect(view('Deine (8)')).toBeFocused();
  await press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Entdecken', exact: true })).toBeFocused();
  await press('ArrowDown');
  await press('ArrowDown');
  await pressUntilFocused(page, 'ArrowDown', row('Copper Valley'));
  await expectInView('Copper Valley', 'Unterwegs');
  await expect(page.locator('.for-you-head')).toHaveCSS('opacity', '0');
  await expect(focused).toContainText('Wird geladen · 43 % · noch etwa 12 Min.');

  // A title the library has opens its page there, any other the page to request it from.
  await pressUntilFocused(page, 'ArrowDown', row('Second Title'));
  await expectInView('Second Title', 'In der Mediathek');
  await press('Enter');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await press('Escape');
  await expectInView('Second Title', 'In der Mediathek');
  await pressUntilFocused(page, 'ArrowUp', row('Winter Orchard'));
  await press('Enter');
  await expect(page.getByTestId('request-actions')).toBeVisible();
  await press('Escape');
  await expect(row('Winter Orchard')).toBeFocused();

  // Withdrawn after a question, the request moves to its new group and takes the focus along. Until the
  // server has answered, OK asks no second time.
  let answer = () => undefined as void;
  const answered = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/cancel', async (route) => {
    await answered;
    await route.continue();
  });
  await press('ArrowRight');
  await expect(focused).toHaveText('Zurückziehen');
  await press('Enter');
  await expect(page.getByRole('dialog')).toContainText('Winter Orchard');
  await expect(focused).toHaveText('Behalten');
  await press('ArrowDown');
  await press('Enter');
  await expect(focused).toHaveText('Zurückziehen');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await press('Enter');
  answer();
  await expect(notice).toHaveText('Anfrage zurückgezogen');
  await expect(groups).toHaveText([
    'Handlungsbedarf 2',
    'Unterwegs 3',
    'In der Mediathek 1',
    'Zurückgezogen 2',
  ]);
  await expectInView('Winter Orchard', 'Zurückgezogen');

  // The pointer reaches a row's button as well.
  await page
    .getByTestId('my-request')
    .filter({ hasText: 'Quiet Machines' })
    .getByText('Zurückziehen')
    .click();
  await expect(page.getByRole('dialog', { name: 'Anfrage zurückziehen?' })).toContainText(
    'Quiet Machines',
  );
  await press('Escape');
  await expect(focused).toHaveText('Zurückziehen');
  await pressUntilFocused(page, 'ArrowDown', row('Winter Orchard'));

  // Back leads to the switch, over the top of the list, and Down to the row again.
  await press('Escape');
  await expect(view('Deine (8)')).toBeFocused();
  await expect(page.locator('.for-you-head')).toHaveCSS('opacity', '1');
  await expect(row('The Long Ferry')).toBeInViewport({ ratio: 1 });
  await press('ArrowDown');
  await expectInView('Winter Orchard', 'Zurückgezogen');

  // Each view has kept its own place.
  await press('Escape');
  await press('ArrowLeft');
  await press('Enter');
  await press('ArrowDown');
  await expect(inPicked).toHaveCount(1);
  await press('Escape');
  await press('ArrowRight');
  await press('Enter');
  await press('ArrowDown');
  await expectInView('Winter Orchard', 'Zurückgezogen');

  // One that failed is removed right after a look at its page, and its neighbour has the focus, not the row
  // that is drawn at the list's end in its place.
  await pressUntilFocused(page, 'ArrowUp', row('The Long Ferry'));
  await press('Enter');
  await expect(page.getByTestId('request-actions')).toBeVisible();
  await press('Escape');
  await expect(row('The Long Ferry')).toBeFocused();
  await press('ArrowRight');
  await expect(focused).toHaveText('Entfernen');
  await press('Enter');
  await expect(page.getByRole('dialog', { name: 'Anfrage entfernen?' })).toBeVisible();
  await expect(focused).toHaveText('Behalten');
  await press('ArrowDown');
  await press('Enter');
  await expect(notice).toHaveText('Anfrage entfernt');
  await expect(row('The Long Ferry')).toHaveCount(0);
  await expectInView('Harbour of Glass', 'Handlungsbedarf 1');
  await expect(view('Deine (7)')).toBeVisible();

  // While one is downloading the list is read again. One that is gone by then moves nothing on the screen.
  await pressUntilFocused(page, 'ArrowDown', row('Quiet Machines'));
  const top = async () => (await row('Quiet Machines').boundingBox())!.y;
  // The row stands in the middle of the window.
  await expect.poll(top).toBe(458);
  await page.request.delete(`${origin}/api/v2/requests/own-304`);
  await page.clock.fastForward(30_000);
  await expect(groups.nth(1)).toHaveText('Unterwegs 2');
  await expect(row('Quiet Machines')).toBeFocused();
  expect(await top()).toBe(458);
});

test('Requests of a barred profile: its own list alone, which stays when the last one goes', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo(
    { requests: true, requested: true, barred: true },
    page,
  );
  const focused = page.locator(':focus');
  const row = (title: string) =>
    page.getByTestId('my-request').getByRole('button', { name: title });
  const press = (key: string) => page.keyboard.press(key);
  const tab = page.getByRole('button', { name: 'Entdecken', exact: true });

  await openRequests(page, origin);
  await expect(page.getByText(/^Dieses Profil kann nichts anfragen\./)).toBeVisible();
  await expect(page.getByTestId('line-group')).toHaveText([
    'Handlungsbedarf 1',
    'Unterwegs 1',
    'In der Mediathek 1',
  ]);
  await expect(page.getByRole('tab')).toHaveCount(0);

  // OK opens what the library has, and nothing else.
  await press('ArrowDown');
  await expect(row('The Long Ferry')).toBeFocused();
  await press('ArrowDown');
  await expect(row('Winter Orchard')).toBeFocused();
  await expect(row('Winter Orchard')).toHaveAttribute('aria-disabled', 'true');
  await press('Enter');
  await press('ArrowDown');
  await expect(row('Second Title')).toBeFocused();
  await press('Enter');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await press('Escape');
  await expect(row('Second Title')).toBeFocused();

  // It can still be withdrawn.
  await pressUntilFocused(page, 'ArrowUp', row('Winter Orchard'));
  await press('ArrowRight');
  await press('Enter');
  await press('ArrowDown');
  await press('Enter');
  await expect(page.getByTestId('notice')).toHaveText('Anfrage zurückgezogen');
  await expect(row('Winter Orchard')).toBeFocused();

  // Back leads to the bar at once; Up goes there over the one button of the heading.
  await press('Escape');
  await expect(tab).toBeFocused();
  await press('ArrowDown');
  await pressUntilFocused(page, 'ArrowUp', row('The Long Ferry'));
  await press('ArrowUp');
  await expect(focused).toHaveText('Was heißt das?');
  await press('ArrowUp');
  await expect(tab).toBeFocused();

  // With the last request gone the page stays, and its entry goes once the viewer has left it.
  for (const id of [305, 307]) await page.request.delete(`${origin}/api/v2/requests/own-${id}`);
  await press('ArrowDown');
  await press('ArrowDown');
  await expect(row('The Long Ferry')).toBeFocused();
  await press('ArrowRight');
  await press('Enter');
  await press('ArrowDown');
  await press('Enter');
  await expect(page.getByTestId('my-requests-empty')).toHaveText(
    'Hier wurde noch nichts angefragt.',
  );
  await expect(focused).toHaveText('Was heißt das?');
  await press('ArrowUp');
  await expect(tab).toBeFocused();
  expect((await openGroup(page)).names).toContain('Anfragen');
  await press('Escape');
  await press('Escape');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused();
  for (let i = 0; i < 3; i += 1) await press('ArrowRight');
  await expect(tab).toBeFocused();
  expect((await openGroup(page)).names).not.toContain('Anfragen');
  expect(seen.filter(({ path }) => /requests\/(discover|detail)/.test(path))).toEqual([]);
});

test('Requests, a long list: every step shows its row whole and moves the others with it, none is empty, also after Back', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const { origin } = await startFakeSilo({ requests: true, requested: 'many' }, page);
  await openRequests(page, origin);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('my-requests')).toBeVisible();
  // The longest step is 314 px.
  await watchLines(page, 314);
  const row = (index: number) => page.locator(`[data-focus-key="request-open:own-${401 + index}"]`);
  const step = async (key: string, index: number) => {
    await page.keyboard.press(key);
    await expect(row(index)).toBeFocused();
    await expect
      .poll(() => page.getByTestId('my-requests').evaluate((list) => list.getAnimations().length))
      .toBe(0);
    await expect(row(index)).toBeInViewport({ ratio: 1 });
  };
  const jumps = () => page.evaluate('window.jumps');

  for (let index = 0; index < 60; index += 1) await step('ArrowDown', index);
  expect(await jumps()).toEqual([]);

  // Back leads to the switch, and the rows under it are drawn; Down leads to the place in the list again.
  await step('ArrowUp', 58);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tab', { name: 'Deine (60)' })).toBeFocused();
  for (const index of [0, 1]) await expect(row(index)).toBeInViewport();
  // The first one has failed, and this server removes none.
  await expect(row(0)).toContainText('Fehlgeschlagen');
  await expect(page.getByRole('button', { name: 'Entfernen' })).toHaveCount(0);
  await step('ArrowDown', 58);

  // After Back from a title the list is at its place at once, without a slide from its top.
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('request-actions')).toBeVisible();
  await page.evaluate('window.highest = Infinity');
  await page.keyboard.press('Escape');
  await expect(row(58)).toBeInViewport({ ratio: 1 });
  await expect(row(58)).toBeFocused();
  expect(await page.evaluate('window.highest')).toBeGreaterThan(50);

  // The rows above have not been drawn yet, and those with a reason are higher than their strips.
  await page.evaluate('window.jumps.length = 0');
  for (let index = 57; index >= 0; index -= 1) await step('ArrowUp', index);
  expect(await jumps()).toEqual([]);
  expect(await page.evaluate('[...window.empty]')).toEqual([]);
});

test('search for titles to request: from the Requests page and back to it, under the titles of the library and in their place, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ requests: true }, page);
  const focused = page.locator(':focus');
  const cards = page.getByTestId('grid-track').locator('.card');
  const hint = page.getByText('Finde Filme und Serien zum Anfragen', { exact: true });
  const magnifier = page.getByRole('button', { name: 'Suche', exact: true });
  const key = (id: string) => page.getByTestId(`osk-${id}`);
  const typeWith = async (id: string, ...path: [arrow: string, past: string][]) => {
    for (const [arrow, past] of path) await pressUntilFocused(page, arrow, key(past));
    await expect(key(id)).toBeFocused();
    await page.keyboard.press('Enter');
  };
  await openRequests(page, origin);

  // The button before the switch opens the search on its keyboard.
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('tab', { name: 'Entdecken' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(focused).toHaveText('Suchen');
  await page.keyboard.press('Enter');
  await expect(key('a')).toBeFocused();
  await expect(page.getByRole('heading', { name: 'Titel zum Anfragen suchen' })).toBeVisible();
  await expect(hint).toBeVisible();

  // "ti": what the library has of it is left out, and its own search is not asked.
  await typeWith('t', ['ArrowDown', 'o'], ['ArrowRight', 't']);
  await expect(page.getByRole('tab', { name: 'Anfragen' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(hint).toBeVisible();
  await expect(cards).toHaveCount(0);
  await typeWith('i', ['ArrowUp', 'm'], ['ArrowLeft', 'i']);
  await expect(cards).toContainText([
    /^Limit erreichtFields of TinFilm · 2024$/,
    /^Nicht verfügbarTidewater Clerk/,
    /^Orchard on StiltsFilm · 2026$/,
  ]);
  expect(seen.filter(({ path }) => path === '/api/v2/catalog')).toEqual([]);

  // A title is asked for on its page, and its card says so once the viewer is back on it.
  await pressUntilFocused(page, 'ArrowRight', key('n'));
  await page.keyboard.press('ArrowRight');
  await expect(focused).toContainText('Fields of Tin');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Orchard on Stilts');
  await expect(focused).toHaveText('Film anfragen');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Anfragen');
  await page.keyboard.press('Enter');
  await expect(focused).toHaveText('Angefragt');
  await page.keyboard.press('Escape');
  await expect(focused).toContainText(/^AngefragtOrchard on Stilts/);
  await expect(page.getByTestId('search-text')).toHaveText('ti');

  // Up to the filter and on to "Alle": what can be requested follows the two rows the library has.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('tab', { name: 'Anfragen' })).toBeFocused();
  await pressUntilFocused(page, 'ArrowLeft', page.getByRole('tab', { name: 'Alle' }));
  await page.keyboard.press('Enter');
  await expect(cards.first()).toContainText('First Title');
  const row = page.getByTestId('row-search-requests');
  await expect(row.locator('.card')).toContainText([/Fields of Tin/, /Tidewater Clerk/]);
  await page.keyboard.press('ArrowDown');
  await expect(focused).toContainText('First Title');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await expect(row.locator(':focus')).toContainText('Fields of Tin');
  await expect(row).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Tidewater Clerk');
  await page.keyboard.press('Escape');
  await expect(row.locator(':focus')).toContainText('Tidewater Clerk');
  await expect(row).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('ArrowLeft');

  // "til" is in no title of the library: what can be requested takes their place.
  await page.keyboard.press('ArrowLeft');
  await expect(key('n')).toBeFocused();
  await typeWith('l', ['ArrowLeft', 'l']);
  await expect(page.getByTestId('search-count')).toHaveText(
    'Kein Titel in der Mediathek. Zum Anfragen:',
  );
  await expect(cards).toContainText([/^AngefragtOrchard on Stilts/]);
  await pressUntilFocused(page, 'ArrowRight', key('n'));
  await page.keyboard.press('ArrowRight');
  await expect(focused).toContainText('Orchard on Stilts');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Orchard on Stilts');
  await page.keyboard.press('Escape');
  await expect(focused).toContainText('Orchard on Stilts');

  // Back leads to the keyboard and on to the button it all began with.
  await page.keyboard.press('Escape');
  await expect(key('n')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(focused).toHaveText('Suchen');
  await expect(page.getByRole('heading', { level: 1, name: 'Anfragen' })).toBeVisible();

  // Not once the viewer has left the search by the bar.
  await page.keyboard.press('Enter');
  await expect(key('n')).toBeFocused();
  await pressUntilFocused(page, 'ArrowUp', magnifier);
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await expect(key('g')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(magnifier).toBeFocused();
});

test('search for titles to request: Back leads to the top bar once the profile may no longer request, though its Requests page is still there', async ({
  page,
}) => {
  const server = { requests: true, requested: true, barred: true };
  const { origin } = await startFakeSilo(server, page);
  const search = page.getByRole('button', { name: 'Suchen', exact: true });
  await toDiscover(page, origin);
  await openGroup(page);
  await pressUntilFocused(page, 'ArrowDown', page.getByRole('menuitem', { name: 'Anfragen' }));

  // The search joins a read of the page that is still under way. So the profile may request only from here
  // on: once the page offers its search, the app has that read's answer, and the search makes its own.
  server.barred = false;
  await page.keyboard.press('Enter');
  await expect(search).toBeVisible();
  server.barred = true;
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowLeft');
  await expect(search).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Suche in E2E Silo' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Suche', exact: true })).toBeFocused();
});

test('search for titles to request with the pointer: the row under the titles stands still until a click, turns by its arrows, and its cards and those of the grid open', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ requests: true }, page);
  // More titles than the row has room for.
  await page.route('**/api/v2/requests/search?*', async (route) => {
    const response = await route.fetch();
    const answer = (await response.json()) as { results: { library_content_id?: string }[] };
    const [like] = answer.results.filter((title) => !title.library_content_id);
    const more = Array.from({ length: 6 }, (_, index) => ({
      ...like,
      tmdb_id: 901 + index,
      title: `Further ${index + 1}`,
    }));
    await route.fulfill({ response, json: { ...answer, results: [...answer.results, ...more] } });
  });
  await openRequests(page, origin);
  await page.getByRole('button', { name: 'Suche', exact: true }).click();
  for (const letter of ['t', 'i']) await page.getByTestId(`osk-${letter}`).click();
  const row = page.getByTestId('row-search-requests');
  const titles = page.getByTestId('grid-track');
  const title = page.getByTestId('detail-title');
  await expect(row).toBeAttached();

  // With the focus in the last of the library's titles the row's upper part shows below them.
  await titles.locator('.card').first().hover();
  await page.keyboard.press('ArrowDown');
  const card = row.locator('.card', { hasText: 'Tidewater Clerk' });
  await expect(titles).toHaveCSS('transform', /, -\d+\)$/);
  await page.waitForTimeout(500);
  const at = async () => (await card.boundingBox())!;
  const before = await at();
  await page.mouse.move(before.x + 40, before.y + 60, { steps: 4 });
  await expect(card).toBeFocused();
  await page.mouse.down();
  await page.waitForTimeout(300);
  expect((await at()).y).toBeCloseTo(before.y, 0);
  await page.mouse.up();
  await expect(title).toHaveText('Tidewater Clerk');
  await page.keyboard.press('Escape');
  await expect(card).toBeFocused();
  await expect(row).toBeInViewport({ ratio: 1 });

  await page.mouse.move(before.x, before.y - 300, { steps: 4 });
  await row.getByTestId('page-on').click();
  await expect(row.locator('.card', { hasText: 'Further 6' })).toBeInViewport({ ratio: 1 });
  await row.getByTestId('page-back').click();
  await expect(card).toBeInViewport({ ratio: 1 });

  await page.getByRole('tab', { name: 'Anfragen' }).click();
  await titles.locator('.card', { hasText: 'Fields of Tin' }).click();
  await expect(title).toHaveText('Fields of Tin');
});

test('search for titles to request in a 1280x720 window with the largest text: every segment and the row under the titles are on screen with the focus', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ requests: true, largeText: true }, page);
  await openRequests(page, origin);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: 'Suche', exact: true }).click();
  for (const letter of ['t', 'i']) await page.getByTestId(`osk-${letter}`).click();
  const row = page.getByTestId('row-search-requests');
  await expect(row).toBeAttached();
  const focused = page.locator(':focus');

  await page.getByRole('tab', { name: 'Alle' }).focus();
  for (const [key, name] of [
    ['ArrowRight', 'Filme'],
    ['ArrowRight', 'Serien'],
    ['ArrowRight', 'Anfragen'],
    ['ArrowLeft', 'Serien'],
    ['ArrowLeft', 'Filme'],
    ['ArrowLeft', 'Alle'],
  ] as const) {
    await page.keyboard.press(key);
    await expect(focused).toHaveText(name);
    await expect(focused).toBeInViewport({ ratio: 1 });
  }

  for (let step = 0; step < 3; step += 1) await page.keyboard.press('ArrowDown');
  await expect(row.locator(':focus')).toContainText('Fields of Tin');
  await expect(row.locator(':focus').getByTestId('card-sub')).toBeInViewport({ ratio: 1 });
  const segments = (await page.getByTestId('search-segments').boundingBox())!;
  const heading = (await row.getByTestId('row-title').boundingBox())!;
  expect(heading.y).toBeGreaterThanOrEqual(segments.y + segments.height);
});
