import { expect, test, type Page } from '@playwright/test';
import { auditFailures, auditScreen, describeItem, type Arrow, type AuditItem } from './audit.ts';

// The audit's own test. On a correct app a blinded audit passes like a working one, so each kind of
// failure is planted here on a small static page and has to be reported.

/** What an arrow key does from an element: focuses another one, or leaves nothing focused. */
type Moves = Record<string, Partial<Record<Arrow, string | null>>>;
/** The entry of `Moves` for the keys pressed while nothing has the focus. */
const NOTHING = 'nothing';

const button = (id: string) => `<button id="${id}" data-focus-key="${id}">${id}</button>`;
const dialog = (id: string, buttons: string, style = '') =>
  `<div id="${id}" role="dialog" aria-modal="true" aria-label="${id}" style="${style}">${buttons}</div>`;

/** Audits a static page: `first` has the focus when it opens, and the keys do what `moves` says. */
function auditPage(
  page: Page,
  setup: { html: string; first: string; moves: Moves; closes?: string; scope?: string },
) {
  const { html, first, moves, closes = null, scope } = setup;
  return auditScreen(page, {
    name: 'self-test',
    ...(scope ? { scope } : {}),
    open: () =>
      page.setContent(`${html}<script>
        const moves = ${JSON.stringify(moves)};
        const closes = ${JSON.stringify(closes)};
        const byId = (id) => document.getElementById(id);
        document.addEventListener('keydown', (event) => {
          const to = moves[document.activeElement.id || '${NOTHING}']?.[event.key];
          if (to === undefined) return;
          if (to === null) document.activeElement.blur();
          else byId(to).focus();
          // A dialog closes once the focus has left it.
          if (closes && !byId(closes).contains(document.activeElement)) byId(closes).hidden = true;
        });
        byId('${first}').focus();
      </script>`),
  });
}

const everyKey = (to: string): Moves[string] => ({
  ArrowUp: to,
  ArrowDown: to,
  ArrowLeft: to,
  ArrowRight: to,
});

test('a key that moves the focus out of an open modal dialog is reported with its element', async ({
  page,
}) => {
  const result = await auditPage(page, {
    html: dialog('box', button('one') + button('two')) + button('behind'),
    first: 'one',
    moves: { one: { ArrowDown: 'two', ArrowRight: 'behind' }, two: { ArrowUp: 'one' } },
    scope: '#box',
  });
  expect(result.leftDialog).toEqual(['ArrowRight from button "one"']);
  expect(result.lost).toEqual([]);
});

test('leaving an open dialog is reported on a screen without a scope too', async ({ page }) => {
  const result = await auditPage(page, {
    html: dialog('box', button('one')) + button('behind'),
    first: 'one',
    moves: { one: { ArrowRight: 'behind' }, behind: everyKey('one') },
  });
  expect(result.leftDialog).toEqual(['ArrowRight from button "one"']);
  expect(result.left).toEqual([]);
});

for (const hidden of ['display: none', 'visibility: hidden', 'opacity: 0']) {
  test(`a dialog with ${hidden} is not open: moves on the page are fine`, async ({ page }) => {
    const result = await auditPage(page, {
      html: dialog('box', button('inside'), hidden) + button('one') + button('two'),
      first: 'one',
      moves: { one: { ArrowRight: 'two' }, two: { ArrowLeft: 'one' } },
    });
    expect([...result.reached].sort()).toEqual(['k:one', 'k:two']);
    expect(result.leftDialog).toEqual([]);
  });
}

test('a move from one open dialog into another is not reported', async ({ page }) => {
  const result = await auditPage(page, {
    html: dialog('box', button('one')) + dialog('over', button('two')),
    first: 'one',
    moves: { one: { ArrowRight: 'two' }, two: { ArrowLeft: 'one' } },
  });
  expect([...result.reached].sort()).toEqual(['k:one', 'k:two']);
  expect(result.leftDialog).toEqual([]);
});

test('a key that closes the dialog and focuses the page is not reported', async ({ page }) => {
  const result = await auditPage(page, {
    html: dialog('box', button('one')) + button('page'),
    first: 'one',
    moves: { one: { ArrowRight: 'page' } },
    closes: 'box',
  });
  expect(result.reached.has('k:page')).toBe(true);
  expect(result.leftDialog).toEqual([]);
});

test('a focus that is gone for one key and comes back into the dialog is not reported', async ({
  page,
}) => {
  const result = await auditPage(page, {
    html: dialog('box', button('one') + button('two')),
    first: 'one',
    moves: {
      one: { ArrowDown: 'two', ArrowRight: null },
      two: { ArrowUp: 'one' },
      [NOTHING]: everyKey('two'),
    },
  });
  expect(result.leftDialog).toEqual([]);
  expect(result.lost).toEqual([]);
});

test('a focus that is gone for one key and comes back behind the dialog has left it, once', async ({
  page,
}) => {
  const result = await auditPage(page, {
    html: dialog('box', button('one') + button('two')) + button('behind'),
    first: 'one',
    moves: {
      one: { ArrowDown: 'two', ArrowRight: null },
      two: { ArrowUp: 'one' },
      [NOTHING]: everyKey('behind'),
    },
    scope: '#box',
  });
  // The key that took the focus away is named, not the one pressed to see whether it comes back.
  expect(result.leftDialog).toEqual(['ArrowRight from button "one"']);
  expect(result.lost).toEqual([]);
});

test('an interactive element no key reaches is unreached', async ({ page }) => {
  const result = await auditPage(page, {
    html: button('one') + button('two') + button('island'),
    first: 'one',
    moves: { one: { ArrowRight: 'two' }, two: { ArrowLeft: 'one' } },
  });
  expect(result.unreached.map(describeItem)).toEqual(['button "island"']);
});

test('a key that leaves nothing focused for good is a lost focus', async ({ page }) => {
  const result = await auditPage(page, {
    html: button('one') + button('two'),
    first: 'one',
    moves: { one: { ArrowRight: 'two', ArrowUp: null }, two: { ArrowLeft: 'one' } },
  });
  expect(result.lost).toEqual(['ArrowUp from button "one"']);
  expect(result.unreached).toEqual([]);
});

// --- The failure messages ------------------------------------------------------------------------

const item = (name: string): AuditItem => ({
  id: `k:${name}`,
  name,
  role: 'button',
  testId: '',
  box: { x: 0, y: 0, width: 100, height: 100 },
  card: null,
});
const nothingFound = { unreached: [], lost: [], leftDialog: [] };
const gap = (screen: string, element: string) => ({ screen, element, note: 'a reason' });

test('every kind of finding becomes a failure with its message', () => {
  const found = {
    unreached: [item('A')],
    lost: ['ArrowUp from button "B"'],
    leftDialog: ['ArrowLeft from radio "C"'],
  };
  expect(auditFailures('home', found, [])).toEqual({
    unexpected: [
      'button "A"',
      'focus lost: ArrowUp from button "B"',
      'focus left the open dialog: ArrowLeft from radio "C"',
    ],
    fixed: [],
  });
});

test('a known gap of the screen is no failure, the same gap of another screen is', () => {
  const found = { ...nothingFound, unreached: [item('A'), item('B')] };
  const gaps = [gap('home', 'button "A"'), gap('search', 'button "B"')];
  expect(auditFailures('home', found, gaps)).toEqual({ unexpected: ['button "B"'], fixed: [] });
});

test('a known gap that is none any more is reported, for its own screen only', () => {
  const gaps = [gap('home', 'button "A"'), gap('search', 'button "B"')];
  expect(auditFailures('home', nothingFound, gaps)).toEqual({
    unexpected: [],
    fixed: ['button "A"'],
  });
});
