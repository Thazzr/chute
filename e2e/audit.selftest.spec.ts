import { expect, test, type Page } from '@playwright/test';
import { auditFailures, auditScreen, describeItem, type Arrow, type AuditItem } from './audit.ts';

// The audit's own test. On a correct app a blinded audit passes like a working one, so each kind of
// failure is planted here on a small static page and has to be reported.

/** What an arrow key does from an element: focuses another one, or leaves nothing focused. */
type Moves = Record<string, Partial<Record<Arrow, string | null>>>;
/** The entry of `Moves` for the keys pressed while nothing has the focus. */
const NOTHING = 'nothing';

const button = (id: string, label = id) =>
  `<button id="${id}" data-focus-key="${id}">${label}</button>`;
const menu = (id: string, content: string) =>
  `<div id="${id}" role="menu" aria-label="${id}">${content}</div>`;
const dialog = (id: string, buttons: string, style = '') =>
  `<div id="${id}" role="dialog" aria-modal="true" aria-label="${id}" style="${style}">${buttons}</div>`;
/** An overlay that is no modal dialog but keeps the focus while it is shown (a menu), marked as React renders it. */
const trap = (id: string, buttons: string, style = '') =>
  `<div id="${id}" data-focus-trap="true" style="${style}">${buttons}</div>`;

/** What Back does while the focus is in `closes`: closes it and focuses `to`, then after `lateMs` runs `late` in the page. */
interface Back {
  closes: string;
  to: string;
  late?: { ms: number; run: string };
  /** The arrow keys do nothing until an element is focused anew (the library lost its place). */
  deadKeys?: boolean;
}

/** Audits a static page: `first` has the focus when it opens, and the keys do what `moves` says. */
function auditPage(
  page: Page,
  setup: {
    html: string;
    first: string;
    moves: Moves;
    closes?: string;
    back?: Back[];
    scope?: string;
  },
) {
  const { html, first, moves, closes = null, back = [], scope } = setup;
  return auditScreen(page, {
    name: 'self-test',
    ...(scope ? { scope } : {}),
    open: () =>
      // In a block: a reload runs the script again in the same window, where a second top-level
      // declaration of a name throws.
      page.setContent(`${html}<script>{
        const moves = ${JSON.stringify(moves)};
        const closes = ${JSON.stringify(closes)};
        const backs = ${JSON.stringify(back)};
        const byId = (id) => document.getElementById(id);
        let dead = false;
        document.addEventListener('focusin', () => { dead = false; });
        document.addEventListener('keydown', (event) => {
          if (event.key === 'Escape') {
            const back = backs.find((one) => byId(one.closes).contains(document.activeElement));
            if (!back) return;
            byId(back.closes).hidden = true;
            byId(back.to).focus();
            dead = Boolean(back.deadKeys);
            if (back.late) setTimeout(() => (0, eval)(back.late.run), back.late.ms);
            return;
          }
          if (dead) return;
          const to = moves[document.activeElement.id || '${NOTHING}']?.[event.key];
          if (to === undefined) return;
          if (to === null) document.activeElement.blur();
          else byId(to).focus();
          // A dialog closes once the focus has left it.
          if (closes && !byId(closes).contains(document.activeElement)) byId(closes).hidden = true;
        });
        byId('${first}').focus();
      }</script>`),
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

test('a key that moves the focus out of an open overlay with the marker is reported', async ({
  page,
}) => {
  const result = await auditPage(page, {
    html: trap('box', button('one') + button('two')) + button('behind'),
    first: 'one',
    moves: {
      one: { ArrowDown: 'two', ArrowRight: 'behind' },
      two: { ArrowUp: 'one' },
      behind: everyKey('one'),
    },
  });
  expect(result.leftDialog).toEqual(['ArrowRight from button "one"']);
});

for (const hidden of ['display: none', 'visibility: hidden', 'opacity: 0']) {
  test(`a marked overlay with ${hidden} is not open: moves on the page are fine`, async ({
    page,
  }) => {
    const result = await auditPage(page, {
      html: trap('box', button('inside'), hidden) + button('one') + button('two'),
      first: 'one',
      moves: { one: { ArrowRight: 'two' }, two: { ArrowLeft: 'one' } },
    });
    expect([...result.reached].sort()).toEqual(['k:one', 'k:two']);
    expect(result.leftDialog).toEqual([]);
  });
}

test('a key that closes the marked overlay and focuses the page is not reported', async ({
  page,
}) => {
  const result = await auditPage(page, {
    html: trap('box', button('one')) + button('page'),
    first: 'one',
    moves: { one: { ArrowRight: 'page' } },
    closes: 'box',
  });
  expect(result.reached.has('k:page')).toBe(true);
  expect(result.leftDialog).toEqual([]);
});

test('a key that leaves a modal dialog for the marked overlay behind it is reported', async ({
  page,
}) => {
  const result = await auditPage(page, {
    html: trap('menu', button('behind')) + dialog('box', button('one')),
    first: 'one',
    moves: { one: { ArrowRight: 'behind' }, behind: everyKey('one') },
  });
  expect(result.leftDialog).toEqual(['ArrowRight from button "one"']);
});

test('a move from one marked overlay into another, and back, is not reported', async ({ page }) => {
  const result = await auditPage(page, {
    html: trap('box', button('one')) + trap('over', button('two')),
    first: 'one',
    moves: { one: { ArrowRight: 'two' }, two: { ArrowLeft: 'one' } },
  });
  expect([...result.reached].sort()).toEqual(['k:one', 'k:two']);
  expect(result.leftDialog).toEqual([]);
});

test('a marked overlay is watched while a modal dialog is mounted but hidden', async ({ page }) => {
  const result = await auditPage(page, {
    html:
      dialog('hidden', button('inside'), 'display: none') +
      trap('box', button('one')) +
      button('behind'),
    first: 'one',
    moves: { one: { ArrowRight: 'behind' }, behind: everyKey('one') },
  });
  expect(result.leftDialog).toEqual(['ArrowRight from button "one"']);
});

test('a marked overlay inside a hidden element is not open', async ({ page }) => {
  const result = await auditPage(page, {
    html:
      `<div style="display: none">${trap('box', button('inside'))}</div>` +
      button('one') +
      button('two'),
    first: 'one',
    moves: { one: { ArrowRight: 'two' }, two: { ArrowLeft: 'one' } },
  });
  expect([...result.reached].sort()).toEqual(['k:one', 'k:two']);
  expect(result.leftDialog).toEqual([]);
});

for (const role of ['dialog', 'menu', 'group']) {
  test(`a ${role} with neither the marker nor aria-modal is not watched`, async ({ page }) => {
    const result = await auditPage(page, {
      html: `<div role="${role}" aria-label="box">${button('one')}</div>${button('behind')}`,
      first: 'one',
      moves: { one: { ArrowRight: 'behind' }, behind: { ArrowLeft: 'one' } },
    });
    expect(result.reached.has('k:behind')).toBe(true);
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

// --- The focus after an overlay is closed ---------------------------------------------------------

/** A dialog over a page of two buttons; Back closes it onto its opener. */
const overPage = (back: Partial<Back> = {}, moves: Moves = {}) => ({
  html: dialog('box', button('one') + button('two')) + button('opener') + button('other'),
  first: 'one',
  moves: {
    one: { ArrowDown: 'two' },
    two: { ArrowUp: 'one' },
    opener: { ArrowRight: 'other' },
    ...moves,
  },
  back: [{ closes: 'box', to: 'opener', ...back }],
  scope: '#box',
});

test('an overlay that closes onto its opener, where the focus stays, is fine', async ({ page }) => {
  const result = await auditPage(page, overPage());
  // One close for the whole dialog, not one per element in it.
  expect(result).toMatchObject({ unsettled: [], closed: 1, unprobed: 0, reloads: 0 });
  // What lies behind the overlay is no part of the screen.
  expect(result.seen.map((one) => one.id)).toEqual(['k:one', 'k:two']);
});

test('a focus that a timer moves off the opener after the close is unsettled', async ({ page }) => {
  const result = await auditPage(
    page,
    overPage({ late: { ms: 300, run: 'document.getElementById("other").focus()' } }),
  );
  expect(result.unsettled).toEqual([
    'from button "one" (keys: Back) the focus was on button "opener" and went to button "other"',
  ]);
});

// 400 ms counted from Back always lie before the second look, which starts 400 ms after the first; a
// wait that ends before the library's 300 ms does not see this move.
test('a focus that leaves the opener only after the restore delay is unsettled', async ({
  page,
}) => {
  const result = await auditPage(
    page,
    overPage({ late: { ms: 400, run: 'document.getElementById("other").focus()' } }),
  );
  expect(result.unsettled).toHaveLength(1);
});

test('a focus that goes to another element of the same name is unsettled', async ({ page }) => {
  const result = await auditPage(page, {
    ...overPage({ late: { ms: 300, run: 'document.getElementById("other").focus()' } }),
    html:
      dialog('box', button('one') + button('two')) + button('opener') + button('other', 'opener'),
  });
  expect(result.unsettled).toHaveLength(1);
});

test('an overlay whose element is named like its opener is checked', async ({ page }) => {
  const result = await auditPage(page, {
    ...overPage(),
    html:
      dialog('box', button('one', 'opener') + button('two')) + button('opener') + button('other'),
  });
  expect(result).toMatchObject({ unsettled: [], closed: 1 });
});

test('what only the arrow keys after Back reach stays unreached', async ({ page }) => {
  const { html, first, moves, back } = overPage();
  const result = await auditPage(page, { html, first, moves, back });
  expect(result).toMatchObject({ closed: 1, unprobed: 0 });
  expect(result.unreached.map((one) => one.id)).toEqual(['k:opener', 'k:other']);
});

test('every overlay the walk enters is closed', async ({ page }) => {
  const result = await auditPage(page, {
    html:
      menu('first', button('one')) + menu('second', button('two')) + button('page') + button('end'),
    first: 'one',
    moves: {
      one: { ArrowRight: 'two' },
      two: { ArrowLeft: 'one', ArrowRight: 'page' },
      page: { ArrowLeft: 'two', ArrowRight: 'end' },
    },
    back: [
      { closes: 'first', to: 'page' },
      { closes: 'second', to: 'page' },
    ],
  });
  expect(result).toMatchObject({ unsettled: [], closed: 2, unprobed: 0 });
});

test('a menu inside a dialog is closed, and so is the dialog', async ({ page }) => {
  const result = await auditPage(page, {
    ...overPage(),
    html:
      dialog('box', button('one') + menu('inner', button('two')) + button('three')) +
      button('opener') +
      button('other'),
    moves: {
      one: { ArrowDown: 'two', ArrowRight: 'three' },
      two: { ArrowUp: 'one' },
      three: { ArrowLeft: 'one' },
      opener: { ArrowRight: 'other' },
    },
    back: [
      { closes: 'inner', to: 'one' },
      { closes: 'box', to: 'opener' },
    ],
  });
  expect(result).toMatchObject({ unsettled: [], leftDialog: [], closed: 2, unprobed: 0 });
});

test('an opener that is hidden after the close, but keeps the focus, is unsettled', async ({
  page,
}) => {
  const result = await auditPage(
    page,
    overPage({ late: { ms: 100, run: 'document.getElementById("opener").style.opacity = 0' } }),
  );
  expect(result.unsettled).toEqual([
    'from button "one" (keys: Back) the focus was on button "opener" and went to nothing visible',
  ]);
});

test('an overlay whose close leaves nothing focused is unsettled', async ({ page }) => {
  const result = await auditPage(page, {
    ...overPage({ to: 'gone' }),
    html: `${overPage().html}<button id="gone" hidden>gone</button>`,
  });
  expect(result.unsettled).toEqual([
    'from button "one" (keys: Back) the focus was on nothing visible and went to nothing visible',
  ]);
});

test('an opener that keeps the focus but whose arrow keys are dead is unsettled', async ({
  page,
}) => {
  const result = await auditPage(page, overPage({ deadKeys: true }));
  expect(result.unsettled).toEqual([
    'from button "one" (keys: Back) the focus was on button "opener", and no arrow key moved the focus until it was set again',
  ]);
  expect(result.unprobed).toBe(0);
});

test('an opener no arrow key ever leads away from is counted, not reported', async ({ page }) => {
  const result = await auditPage(page, overPage({}, { opener: {} }));
  expect(result).toMatchObject({ unsettled: [], closed: 1, unprobed: 1 });
});

test('Back that closes nothing and leaves the focus alone is not checked', async ({ page }) => {
  const result = await auditPage(page, { ...overPage(), back: [] });
  expect(result).toMatchObject({ unsettled: [], closed: 0, unprobed: 0 });
});

test('Back is not tried where no overlay is open', async ({ page }) => {
  const result = await auditPage(page, {
    ...overPage(),
    // Back would close this too, but it is no dialog and no menu.
    html: `<div id="box">${button('one')}${button('two')}</div>${button('opener')}${button('other')}`,
  });
  expect(result.closed).toBe(0);
});

test('an overlay an arrow key leads into is closed too, and the message has the keys to it', async ({
  page,
}) => {
  const result = await auditPage(page, {
    html: menu('menu', button('one')) + button('start') + button('other'),
    first: 'start',
    moves: { start: { ArrowRight: 'one' }, one: { ArrowLeft: 'start', ArrowRight: 'other' } },
    back: [
      {
        closes: 'menu',
        to: 'start',
        late: { ms: 300, run: 'document.getElementById("other").focus()' },
      },
    ],
  });
  expect(result.unsettled).toEqual([
    'from button "one" (keys: ArrowRight, Back) the focus was on button "start" and went to button "other"',
  ]);
});

test('an overlay the walk cannot get back to is counted, not closed', async ({ page }) => {
  let opened = 0;
  const result = await auditScreen(page, {
    name: 'self-test',
    open: () => {
      opened += 1;
      // The menu goes for good once the focus leaves it, and a reload does not bring it back.
      const gone = opened === 1 ? menu('menu', button('one')) : '';
      return page.setContent(`${button('page')}${gone}<script>{
        const one = document.getElementById('one');
        document.addEventListener('keydown', () => {
          document.getElementById('page').focus();
          document.getElementById('menu')?.remove();
        });
        (one ?? document.getElementById('page')).focus();
      }</script>`);
    },
  });
  expect(result).toMatchObject({ unsettled: [], closed: 0, unprobed: 1 });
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
const nothingFound = { unreached: [], lost: [], leftDialog: [], unsettled: [] };
const gap = (screen: string, element: string) => ({ screen, element, note: 'a reason' });

test('every kind of finding becomes a failure with its message', () => {
  const found = {
    unreached: [item('A')],
    lost: ['ArrowUp from button "B"'],
    leftDialog: ['ArrowLeft from radio "C"'],
    unsettled: ['from button "D" (keys: Back) the focus was on tab "E" and went to tab "F"'],
  };
  expect(auditFailures('home', found, [])).toEqual({
    unexpected: [
      'button "A"',
      'focus lost: ArrowUp from button "B"',
      'focus left the open dialog: ArrowLeft from radio "C"',
      'focus did not settle on "home": from button "D" (keys: Back) the focus was on tab "E" and went to tab "F"',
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

test('a close that does not settle can be a known gap, and is reported once it is none', () => {
  const close = 'from button "A" (keys: Back) the focus was on tab "B" and went to tab "C"';
  const gaps = [gap('home', `focus did not settle on "home": ${close}`)];
  expect(auditFailures('home', { ...nothingFound, unsettled: [close] }, gaps)).toEqual({
    unexpected: [],
    fixed: [],
  });
  expect(auditFailures('home', nothingFound, gaps)).toEqual({
    unexpected: [],
    fixed: [`focus did not settle on "home": ${close}`],
  });
});
