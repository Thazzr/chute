import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  auditFailures,
  auditScreen,
  describeItem,
  type DirectionFinding,
  type KnownGap,
  type Screen,
} from './audit.ts';
import {
  pressPlayKey,
  routeControlSocket,
  startFakeSilo,
  stopFakeServers,
  type FakeOptions,
} from './fakeSilo.ts';
import { distIndexUrl } from './paths.ts';

// Reachability audit (LG's app QA: every interactive element is reachable with the 5-way keys).
// Each screen is entered the way a viewer lands on it and explored with the arrow keys only (see
// audit.ts); the test fails on every interactive element the keys never reach, unless it is listed
// in KNOWN_GAPS, on every key press that moves the focus out of a modal dialog
// or an overlay marked with `data-focus-trap` that stays open, on every overlay after whose close by
// Back the focus does not stay on its element, and on every KNOWN_GAPS entry that is reached now, so
// the list can only shrink.
//
// "Reached" means an arrow key moved the focus onto the element: the one that has the focus when a
// screen opens counts only when a key reaches it again from somewhere else (unless it is the only
// interactive element). The player's skip-pill state starts with the focus on the scrubber. The
// direction check (dead directions, skipped neighbours, reverse moves that do not return) is
// printed per screen and never fails a test. Every screen is walked at 1920x1080 and 1280x720.
// AUDIT_DUMP=1 prints each walk's counts, AUDIT_DUMP=all also every element it saw.

// At 1280x720 the Browse grid keeps its 1920-wide layout: the sixth column lies right of the window
// and the alphabet rail sits left of the last cards, so Right from the last column finds nothing.
const NARROW_GRID =
  'the grid is laid out 1920 px wide in a 1280 px window; Right from its last column never reaches the rail';

const KNOWN_GAPS: KnownGap[] = [
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu A"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu F"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu S"',
    note: NARROW_GRID,
  },
  {
    screen: 'movies browse at 1280x720',
    element: 'button "Springe zu T"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu A"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu F"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu S"',
    note: NARROW_GRID,
  },
  {
    screen: 'series browse at 1280x720',
    element: 'button "Springe zu T"',
    note: NARROW_GRID,
  },
];

// A walk replays its way back now and then, which takes a while on the big screens.
test.describe.configure({ timeout: 120_000 });
test.afterAll(stopFakeServers);

/** How many findings of one kind a screen's table lists before it only counts the rest. */
const ROWS_PER_KIND = 12;

/** The report-only direction check, one table per screen (it never fails a test). */
function printDirections(screen: string, findings: DirectionFinding[]) {
  if (findings.length === 0) return;
  const kinds = [...new Set(findings.map((f) => f.kind))];
  const rows = kinds.flatMap((kind) => {
    const ofKind = findings.filter((f) => f.kind === kind);
    const shown = ofKind
      .slice(0, ROWS_PER_KIND)
      .map(
        (f) =>
          `  ${f.kind.padEnd(17)} | ${f.key.replace('Arrow', '').padEnd(5)} | ${f.from} | ${f.detail}`,
      );
    const rest = ofKind.length - shown.length;
    return rest > 0 ? [...shown, `  ${kind.padEnd(17)} | ... and ${rest} more`] : shown;
  });
  console.log(
    `[direction check, report only] ${screen}: ${findings.length} finding(s)\n  ${'kind'.padEnd(17)} | key   | from | detail\n${rows.join('\n')}`,
  );
}

async function expectAudit(page: Page, screen: Screen) {
  const result = await auditScreen(page, screen);
  if (process.env.AUDIT_DUMP) {
    const detail = result.unreached.map(
      (item) =>
        `${describeItem(item)} testid=${item.testId} box=${JSON.stringify(item.box)} id=${item.id}`,
    );
    console.log(
      `[${screen.name}] presses=${result.presses} reloads=${result.reloads} seen=${result.seen.length} reached=${result.reached.size} lost=${JSON.stringify(result.lost)} left=${JSON.stringify(result.left)} leftDialog=${JSON.stringify(result.leftDialog)} unsettled=${JSON.stringify(result.unsettled)} closed=${result.closed} unprobed=${result.unprobed}\n  unreached:\n    ${detail.join('\n    ')}`,
    );
  }
  printDirections(screen.name, result.directions);
  if (process.env.AUDIT_DUMP === 'all') {
    console.log(
      `[${screen.name}] seen:\n    ${result.seen.map((item) => `${result.reached.has(item.id) ? '+' : '-'} ${describeItem(item)}`).join('\n    ')}`,
    );
  }
  const { unexpected, fixed } = auditFailures(screen.name, result, KNOWN_GAPS);
  expect(
    unexpected,
    `${screen.name}: interactive elements the arrow keys never reach (or that strand the focus, leave an open dialog, or do not settle after Back)`,
  ).toEqual([]);
  expect(fixed, `${screen.name}: KNOWN_GAPS entries that are reached now (remove them)`).toEqual(
    [],
  );
}

/** Server entry, code sign-in, and the first profile: lands on Home. */
async function toHome(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  const start = page.getByRole('button', { name: 'Start', exact: true });
  const server = page.getByLabel('Serveradresse');
  await server.or(start).first().waitFor();
  if (await server.isVisible()) {
    await expect(server).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  }
  await expect(start).toBeFocused({ timeout: 10_000 });
  await page.waitForTimeout(500);
}

// One server for the screens that need content: every optional part of the fake is on.
const RICH: FakeOptions = {
  featured: true,
  series: true,
  seriesLibrary: true,
  boxSet: true,
  extras: true,
  pills: true,
  seasonCredits: true,
  posters: true,
  badges: true,
  rewatch: true,
  crowded: true,
  tall: true,
  genres: 3,
  markers: true,
  playerTracks: true,
  translation: 'button',
};

const byKey = (page: Page, key: string) => page.locator(`[data-focus-key="${key}"]`);
const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Puts the focus on an element and presses OK, like a viewer who got there with the keys. */
async function activate(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press('Enter');
}
const DIALOG = '[role="dialog"]';
/** The layout is designed for 1920x1080 and scales down to 1280x720: every screen is walked at both. */
const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
] as const;

/**
 * Registers the audit of one screen as a test. `open` runs after Home (signed in, tab focused).
 * Every screen starts from a page load, so the audit can come back to it.
 */
function screenTest(
  name: string,
  options: FakeOptions,
  open: (page: Page, origin: string) => Promise<void>,
  scope?: string,
) {
  for (const size of SIZES) {
    // Screen names carry the window, so a KNOWN_GAPS entry says where it happens.
    const label = size === SIZES[0] ? name : `${name} at ${size.width}x${size.height}`;
    test(label, async ({ page }) => {
      await page.setViewportSize(size);
      const { origin } = await startFakeSilo(options, page);
      await expectAudit(page, {
        name: label,
        ...(scope ? { scope } : {}),
        open: async () => {
          await toHome(page, origin);
          await open(page, origin);
        },
      });
    });
  }
}

// --- Sign-in -------------------------------------------------------------------------------------

test('server entry', async ({ page }) => {
  const { origin } = await startFakeSilo();
  await expectAudit(page, {
    name: 'server entry',
    open: async () => {
      await page.goto(`${distIndexUrl}?server=${origin}`);
      await expect(page.getByLabel('Serveradresse')).toBeFocused();
    },
  });
});

async function toCodeScreen(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('user-code')).toBeVisible();
}

test('code sign-in', async ({ page }) => {
  const { origin } = await startFakeSilo({ codePending: true, password: true });
  await expectAudit(page, {
    name: 'code sign-in',
    open: () => toCodeScreen(page, origin),
  });
});

test('password sign-in', async ({ page }) => {
  const { origin } = await startFakeSilo({ codePending: true, password: true });
  await expectAudit(page, {
    name: 'password sign-in',
    open: async () => {
      await toCodeScreen(page, origin);
      await activate(page, byKey(page, 'signin-password'));
      await expect(page.getByRole('button', { name: 'Anmelden' })).toBeVisible();
    },
  });
});

// --- Profiles ------------------------------------------------------------------------------------

const PROFILES = [
  { id: 'profile-1', name: 'Alex', has_pin: false, is_primary: true, is_child: false },
  { id: 'profile-2', name: 'Sam', has_pin: true, is_primary: false, is_child: false },
  { id: 'profile-3', name: 'Kim', has_pin: false, is_primary: false, is_child: true },
];

async function toPicker(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  const list = page.getByTestId('profile-list');
  const server = page.getByLabel('Serveradresse');
  await server.or(list).first().waitFor();
  if (await server.isVisible()) {
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
  }
  await expect(list).toBeVisible({ timeout: 10_000 });
}

for (const [name, enter, ready] of [
  ['profile picker', null, 'profile-list'],
  ['profile PIN entry', 'profile-profile-2', 'pin-entry'],
  ['profile create form', 'profile-add', 'create-profile'],
] as const) {
  test(name, async ({ page }) => {
    const { origin } = await startFakeSilo({ profiles: PROFILES });
    await expectAudit(page, {
      name,
      open: async () => {
        await toPicker(page, origin);
        if (enter) await activate(page, byKey(page, enter));
        await expect(page.getByTestId(ready)).toBeVisible();
      },
    });
  });
}

// --- Home and the shell --------------------------------------------------------------------------

screenTest('home', RICH, async () => undefined);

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

/** Opens the menu of a title card with the held OK, and lets go. */
async function holdCard(page: Page, card: Locator) {
  await card.focus();
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('card-menu')).toBeVisible();
  await page.keyboard.up('Enter');
}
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
  'avatar menu',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await expect(page.getByTestId('avatar-menu')).toBeVisible();
  },
  '[data-testid="avatar-menu"]',
);

screenTest(
  'exit dialog',
  RICH,
  async (page) => {
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  DIALOG,
);

screenTest(
  'home, long row',
  { featured: true, longRow: true, rewatch: true, series: true },
  async () => undefined,
);
screenTest('home section grid', RICH, async (page) => {
  await activate(page, page.getByRole('button', { name: /Alle entdecken/ }).first());
  await expect(page.getByTestId('section-grid')).toBeVisible();
});
// --- Your Stuff ----------------------------------------------------------------------------------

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

screenTest('for you', RICH, async (page) => {
  await activate(page, tab(page, 'Für dich'));
  await expect(page.getByTestId('taste-card')).toBeVisible();
  await expect(page.getByTestId('row-popular:popular:')).toBeVisible();
});
screenTest('for you, explore all', RICH, async (page) => {
  await activate(page, tab(page, 'Für dich'));
  await activate(page, page.getByRole('button', { name: /Alle entdecken/ }).first());
  await expect(page.getByTestId('section-grid')).toBeVisible();
});
screenTest('placeholder tab', RICH, async (page) => {
  await activate(page, tab(page, 'Kalender'));
  await expect(page.getByTestId('coming-soon')).toBeVisible();
});
screenTest(
  'avatar menu, launch choices',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await activate(page, byKey(page, 'avatar-menu-launch'));
    await expect(byKey(page, 'avatar-menu-launch-every')).toBeVisible();
  },
  '[data-testid="avatar-menu"]',
);
screenTest(
  'sign-out dialog',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await activate(page, byKey(page, 'avatar-menu-signout'));
    await expect(page.getByTestId('signout-dialog')).toBeVisible();
  },
  DIALOG,
);
screenTest('server list', RICH, async (page) => {
  await activate(page, byKey(page, 'shell-avatar'));
  await activate(page, byKey(page, 'avatar-menu-server'));
  await expect(page.getByTestId('server-list')).toBeVisible();
});
screenTest('add server', RICH, async (page) => {
  await activate(page, byKey(page, 'shell-avatar'));
  await activate(page, byKey(page, 'avatar-menu-server'));
  await activate(page, page.getByRole('button', { name: 'Server hinzufügen' }));
  await expect(page.getByLabel('Serveradresse')).toBeVisible();
});
screenTest(
  'remove server dialog',
  RICH,
  async (page) => {
    await activate(page, byKey(page, 'shell-avatar'));
    await activate(page, byKey(page, 'avatar-menu-server'));
    await activate(page, page.locator('[data-focus-key^="server-remove-"]'));
    await expect(page.getByTestId('remove-server-dialog')).toBeVisible();
  },
  DIALOG,
);

screenTest('search', RICH, async (page) => {
  await activate(page, tab(page, 'Suche'));
  await expect(page.getByTestId('search-hint')).toBeVisible();
});

screenTest('search results', RICH, async (page) => {
  await activate(page, tab(page, 'Suche'));
  for (const letter of ['s', 'a', 'g']) await activate(page, page.getByTestId(`osk-${letter}`));
  await expect(page.getByTestId('row-search-boxsets')).toBeVisible();
});

// --- Libraries -----------------------------------------------------------------------------------

async function openMovies(page: Page) {
  await activate(page, tab(page, 'Filme'));
  await expect(page.getByTestId('tab-movies')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeVisible();
}
async function openBrowse(page: Page, libraryTab: string) {
  await activate(page, tab(page, libraryTab));
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeVisible();
  await activate(page, page.getByRole('tab', { name: 'Mediathek' }));
  await expect(page.getByTestId('browse')).toBeVisible();
  await page.waitForTimeout(300);
}

screenTest('movies recommended', RICH, openMovies);
screenTest('movies browse', RICH, (page) => openBrowse(page, 'Filme'));
screenTest(
  'movies sort list',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: /^Sortierung/ }));
    await expect(page.getByRole('menuitemradio').first()).toBeVisible();
  },
  '[data-testid="sort-list"]',
);
screenTest(
  'movies filter panel',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
    await expect(page.getByRole('button', { name: /^Genre/ })).toBeVisible();
  },
  '[data-testid="filter-panel"]',
);
screenTest(
  'movies filter genre values',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
    await activate(page, page.getByRole('button', { name: /^Genre/ }));
    await expect(page.getByRole('menuitemcheckbox').first()).toBeVisible();
  },
  '[data-testid="filter-panel"]',
);
screenTest('series recommended', RICH, async (page) => {
  await activate(page, tab(page, 'Serien'));
  await expect(page.getByTestId('tab-series')).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Empfohlen' })).toBeVisible();
});
screenTest(
  'menu of a library card',
  RICH,
  async (page) => {
    await openBrowse(page, 'Filme');
    await holdCard(page, page.getByTestId('browse').getByRole('button', { name: /First Title/ }));
  },
  '[data-testid="card-menu"]',
);
screenTest('series browse', RICH, (page) => openBrowse(page, 'Serien'));
screenTest('series collections', RICH, async (page) => {
  await activate(page, tab(page, 'Serien'));
  await activate(page, page.getByRole('tab', { name: 'Sammlungen' }));
  await expect(page.getByTestId('collections')).toBeVisible();
});

// The fake lists collections for its series library only: the movies library shows the error state.
screenTest('movies collections, failed', RICH, async (page) => {
  await activate(page, tab(page, 'Filme'));
  await activate(page, page.getByRole('tab', { name: 'Sammlungen' }));
  await expect(page.getByRole('button', { name: 'Erneut versuchen' })).toBeVisible();
});
for (const facet of ['Jahrzehnt', 'Status', 'Altersfreigabe']) {
  screenTest(
    `movies filter ${facet} values`,
    RICH,
    async (page) => {
      await openBrowse(page, 'Filme');
      await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
      await activate(page, page.getByRole('button', { name: new RegExp(`^${facet}`) }));
      await expect(page.getByTestId('facet-values')).toBeVisible();
    },
    '[data-testid="filter-panel"]',
  );
}

// --- Detail pages --------------------------------------------------------------------------------

const openMovie = async (page: Page) => {
  await activate(page, page.getByRole('button', { name: /Second Title/ }).first());
  // A title with a logo has no title text, so the primary button tells the page is there.
  await expect(page.getByTestId('detail-primary')).toBeVisible();
  await expect(page.getByTestId('row-boxset')).toBeVisible();
};
const openSeries = async (page: Page) => {
  await activate(
    page,
    page.getByTestId('row-recently_added').getByRole('button', { name: /A Show/ }),
  );
  // The tall fake gives the series a logo in place of the title text.
  await expect(page.getByTestId('detail-primary')).toBeVisible();
  await expect(page.getByTestId('season-rail')).toBeVisible();
};

screenTest('movie detail', RICH, openMovie);
screenTest(
  'movie detail resume dialog',
  {},
  async (page) => {
    await activate(page, page.getByRole('button', { name: /Second Title/ }).first());
    await expect(page.getByTestId('detail-title')).toHaveText('Second Title');
    await activate(page, page.getByTestId('detail-primary'));
    await expect(page.getByTestId('resume-dialog')).toBeVisible();
  },
  DIALOG,
);
screenTest(
  'movie detail synopsis dialog',
  RICH,
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: 'Mehr', exact: true }));
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  DIALOG,
);
for (const [label, pill] of [
  ['version', /^Version/],
  ['audio', /^Ton|^Audio/],
  ['subtitle', /^Untertitel/],
] as const) {
  screenTest(
    `movie detail ${label} dialog`,
    RICH,
    async (page) => {
      await openMovie(page);
      await activate(page, page.getByRole('button', { name: pill }).first());
      await expect(page.getByRole('dialog')).toBeVisible();
    },
    DIALOG,
  );
}
screenTest(
  'movie detail more actions menu',
  RICH,
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: 'Weitere Aktionen' }));
    await expect(page.getByTestId('more-menu')).toBeVisible();
  },
  '[data-testid="more-menu"]',
);
screenTest('series detail', RICH, openSeries);
screenTest('season page', RICH, async (page) => {
  await openSeries(page);
  await activate(page, page.getByTestId('season-rail').getByRole('button').first());
  await expect(page.getByTestId('episode-grid')).toBeVisible();
});
screenTest('episode page', RICH, async (page) => {
  await openSeries(page);
  await activate(page, page.getByTestId('season-rail').getByRole('button').first());
  await activate(page, page.getByTestId('episode-grid').getByRole('button').first());
  await expect(page.getByTestId('detail-title')).toContainText('Episode');
});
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
screenTest('person page', RICH, async (page) => {
  await openMovie(page);
  await activate(page, page.getByRole('button', { name: /Ann Actor/ }).first());
  await expect(page.getByTestId('person-name')).toBeVisible();
});
screenTest('box set page', RICH, async (page) => {
  await openMovie(page);
  await activate(
    page,
    page.getByTestId('row-boxset').getByRole('button', { name: /Alle entdecken/ }),
  );
  await expect(page.getByTestId('boxset-title')).toBeVisible();
});

screenTest('collection page', RICH, async (page) => {
  await activate(page, tab(page, 'Serien'));
  await activate(page, page.getByRole('tab', { name: 'Sammlungen' }));
  await activate(page, page.getByTestId('collections').getByRole('button').first());
  await expect(page.getByTestId('collection-page')).toBeVisible();
  await expect(page.getByTestId('collection-page').getByRole('button').first()).toBeVisible();
});
screenTest(
  'person biography dialog',
  { ...RICH, longBio: true },
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: /Ann Actor/ }).first());
    await expect(page.getByTestId('person-name')).toBeVisible();
    await activate(page, page.getByRole('button', { name: 'Mehr', exact: true }));
    await expect(page.getByTestId('synopsis-dialog')).toBeVisible();
  },
  DIALOG,
);
screenTest(
  'movie detail, long synopsis',
  { longMovie: true, pills: true, boxSet: true },
  async (page) => {
    await openMovie(page);
  },
);

screenTest(
  'series detail, one season of 30 episodes',
  { ...RICH, seasons: 1, episodeCount: 30 },
  async (page) => {
    await activate(
      page,
      page.getByTestId('row-recently_added').getByRole('button', { name: /A Show/ }),
    );
    await expect(page.getByTestId('episode-grid')).toBeVisible();
  },
);
screenTest(
  'movies filter genre values, 40 genres',
  { ...RICH, genres: 40 },
  async (page) => {
    await openBrowse(page, 'Filme');
    await activate(page, page.getByRole('button', { name: 'Filter', exact: true }));
    await activate(page, page.getByRole('button', { name: /^Genre/ }));
    await expect(page.getByRole('menuitemcheckbox').first()).toBeVisible();
  },
  '[data-testid="filter-panel"]',
);

// --- Error screens (every request to one path fails) -----------------------------------------------

const RETRY = () => '[data-focus-key*="retry"], button:has-text("Erneut versuchen")';
screenTest(
  'home, sections failed',
  { ...RICH, failing: ['/api/v2/home/sections'] },
  async (page) => {
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
screenTest(
  'movies tab, libraries failed',
  { ...RICH, failing: ['/api/v2/user/libraries'] },
  async (page) => {
    await activate(page, tab(page, 'Filme'));
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
screenTest(
  'movie detail, item failed',
  { ...RICH, failing: ['/api/v2/catalog/items/m2'] },
  async (page) => {
    await activate(page, page.getByRole('button', { name: /Second Title/ }).first());
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
screenTest(
  'series detail, seasons failed',
  { ...RICH, failing: ['/api/v2/catalog/series/s1/seasons'] },
  async (page) => {
    await activate(
      page,
      page.getByTestId('row-recently_added').getByRole('button', { name: /A Show/ }),
    );
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);
screenTest(
  'person page, person failed',
  { ...RICH, failing: ['/api/v2/catalog/people/p0'] },
  async (page) => {
    await openMovie(page);
    await activate(page, page.getByRole('button', { name: /Ann Actor/ }).first());
    await expect(page.locator(RETRY()).first()).toBeVisible({ timeout: 15_000 });
  },
);

// --- Settings ------------------------------------------------------------------------------------

const openSettings = async (page: Page) => {
  await activate(page, byKey(page, 'shell-avatar'));
  await activate(page, byKey(page, 'avatar-menu-settings'));
  await expect(page.getByTestId('settings-nav-language')).toBeVisible();
};
/** The settings screen with the focus entered in one section's rows (OK on its list entry, Right). */
const settingsSection = (section: string) => async (page: Page) => {
  await openSettings(page);
  await activate(page, page.getByTestId(`settings-nav-${section}`));
  await expect(page.getByTestId(`settings-pane-${section}`)).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByTestId(`settings-pane-${section}`).locator(':focus')).toHaveCount(1);
};
// Only OK shows another section, and the walk never presses it: the walk of the whole screen
// (`settings`) covers the section list and the rows of the first section, Playback. Every other
// section is a state of its own below, where only its pane is walked.
const pane = (section: string) => `[data-testid="settings-pane-${section}"]`;
screenTest('settings', RICH, openSettings);
screenTest(
  'settings, Language & Subtitles section',
  RICH,
  settingsSection('language'),
  pane('language'),
);
screenTest('settings, This TV section', RICH, settingsSection('tv'), pane('tv'));
screenTest(
  'settings bitrate dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-playback'));
    await activate(page, page.getByTestId('settings-bitrate'));
    await expect(page.getByRole('dialog', { name: 'Maximale Bitrate' })).toBeVisible();
  },
  DIALOG,
);
screenTest(
  'settings Show Next Up dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-playback'));
    await activate(page, page.getByTestId('settings-next-up'));
    await expect(page.getByRole('dialog', { name: 'Nächste Folgen anzeigen' })).toBeVisible();
  },
  DIALOG,
);
// The learned-limit row sits under the buffering row only when the server offers one.
screenTest(
  'settings, playback section with a learned limit',
  { ...RICH, learnedLimit: true },
  settingsSection('playback'),
  pane('playback'),
);
screenTest(
  'settings, appearance section with its own title art value',
  { ...RICH, titleArt: true },
  async (page) => {
    await settingsSection('appearance')(page);
    // OK on Off writes this TV's value, and the reset row joins the audit.
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-title-art-reset')).toBeVisible();
  },
  pane('appearance'),
);
// The libraries group needs the server's three libraries (numeric ids).
const HOME_LIBRARIES: FakeOptions = { ...RICH, homeLibraries: true };
screenTest(
  'settings, Home & Libraries section',
  HOME_LIBRARIES,
  settingsSection('home'),
  pane('home'),
);
screenTest(
  'settings, Home & Libraries section with its own values',
  HOME_LIBRARIES,
  async (page) => {
    await settingsSection('home')(page);
    // OK on Separate row stores a value, and the reset rows join the audit (the second one after
    // OK on On in its own row).
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-next-up-mode-reset')).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('settings-new-episodes-first-reset')).toBeVisible();
  },
  pane('home'),
);
// The Connection section exists only where the server offers speed tests. It is walked with the whole
// screen, because its entry in the section list is on no other walk.
screenTest(
  'settings, Connection section',
  { ...RICH, speedTest: true },
  settingsSection('connection'),
);
screenTest(
  'settings language dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-language'));
    await activate(page, page.getByTestId('settings-subtitle-language'));
    await expect(page.getByRole('dialog', { name: 'Untertitelsprache' })).toBeVisible();
  },
  DIALOG,
);
screenTest(
  'settings subtitle appearance dialog',
  RICH,
  async (page) => {
    await openSettings(page);
    await activate(page, page.getByTestId('settings-nav-language'));
    await activate(page, page.getByTestId('settings-subtitles'));
    await expect(page.getByRole('dialog')).toBeVisible();
  },
  DIALOG,
);

// --- Player --------------------------------------------------------------------------------------

/** No media plays in the fake server: the video gets a playhead of its own (see flow.spec.ts). */
async function armVideo(page: Page) {
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    let time = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => time,
      set: (value) => { time = value; },
      configurable: true,
    });
    window.__moveTo = (seconds) => {
      time = seconds;
      video.dispatchEvent(new Event('timeupdate'));
    };
    window.__endVideo = () => video.dispatchEvent(new Event('ended'));
    video.dispatchEvent(new Event('playing'));
  })()`);
}

async function playMovie(page: Page) {
  await page
    .getByRole('button', { name: /Second Title/ })
    .first()
    .focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-cue')).toBeVisible();
  await armVideo(page);
  // The loading cue leaves in the render that takes the first frame in (the Pause label reads
  // Pause from the start and proves nothing).
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
}
/** The player keeps its own focus: OK on a button of the overlay is reached with the keys. */
async function pressPlayerButton(page: Page, name: string) {
  await page.keyboard.press('ArrowDown');
  const label = () => page.evaluate('document.activeElement.getAttribute("aria-label")');
  for (let step = 0; step < 12 && (await label()) !== name; step += 1) {
    await page.keyboard.press('ArrowRight');
  }
  expect(await label()).toBe(name);
  await page.keyboard.press('Enter');
}

/** The first key only shows the overlay, with the focus on the scrubber. */
async function showOverlay(page: Page) {
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('player-osd')).toHaveAttribute('data-visible', 'true');
}

screenTest('player overlay', RICH, async (page) => {
  await playMovie(page);
  await showOverlay(page);
});
// The pill takes the focus when it appears; the audit starts with the focus back on the scrubber,
// so the pill has to be reached with the arrow keys.
screenTest('player skip pill', RICH, async (page) => {
  await playMovie(page);
  await showOverlay(page);
  // Inside the intro: the pill appears (and takes the focus from the overlay).
  await page.evaluate('window.__moveTo(20)');
  await expect(page.getByTestId('player-skip')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Intro überspringen' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  await expect(page.getByTestId('player-skip')).toBeVisible();
});
for (const [label, button] of [
  ['audio menu', 'Ton'],
  ['chapters menu', 'Kapitel'],
  ['subtitles menu', 'Untertitel'],
  ['settings menu', 'Einstellungen'],
] as const) {
  screenTest(
    `player ${label}`,
    RICH,
    async (page) => {
      await playMovie(page);
      await showOverlay(page);
      await pressPlayerButton(page, button);
      await expect(page.locator('[data-testid^="player-menu-"]')).toBeVisible();
    },
    '[data-testid^="player-menu-"]',
  );
}
screenTest(
  'player subtitles menu, subtitle on (delay row)',
  { ...RICH, subtitleOn: true },
  async (page) => {
    await playMovie(page);
    await showOverlay(page);
    await pressPlayerButton(page, 'Untertitel');
    await expect(
      page.getByRole('button', { name: /Untertitelverzögerung .* später/ }),
    ).toBeVisible();
  },
  '[data-testid^="player-menu-"]',
);
screenTest(
  'player subtitle appearance dialog',
  RICH,
  async (page) => {
    await playMovie(page);
    await showOverlay(page);
    await pressPlayerButton(page, 'Untertitel');
    // The menu takes the focus into itself when it opens; the key must come after that.
    await expect(page.getByTestId('player-menu-subtitles').locator(':focus')).toHaveCount(1);
    await activate(page, byKey(page, 'player-menu-appearance'));
    await expect(page.getByTestId('subtitle-dialog')).toBeVisible();
  },
  '[data-testid="subtitle-dialog"]',
);
screenTest('player error', { ...RICH, failing: ['/api/v2/playback/start'] }, async (page) => {
  await page
    .getByRole('button', { name: /Second Title/ })
    .first()
    .focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player-error')).toBeVisible();
});
// An administrator's stop with a message: the notice screen, whose one button is the way out.
screenTest('player ended by the server', RICH, async (page) => {
  const control = await routeControlSocket(page);
  await playMovie(page);
  await expect.poll(() => control.received.some((frame) => frame.type === 'hello')).toBe(true);
  control.send({
    type: 'command',
    command_id: 's1',
    session_id: 'e2e-session',
    name: 'stop',
    issued_by: { kind: 'admin' },
    payload: { message: 'Wartung' },
  });
  await expect(page.getByTestId('player-server-ended')).toBeVisible();
});
// The Info panel has no controls of its own: the walk covers the overlay behind it.
screenTest('player info', RICH, async (page) => {
  await playMovie(page);
  await showOverlay(page);
  await pressPlayerButton(page, 'Info');
  await expect(page.getByTestId('player-info')).toBeVisible();
});

// --- Player: the next episode ----------------------------------------------------------------------

const NEXT_EPISODE: FakeOptions = {
  rewatch: true,
  seasons: 1,
  upNext: { autoPlay: false },
};
async function playRewatch(page: Page) {
  // The rewatch is the second card of Continue Watching.
  await page
    .getByTestId('row-continue_watching')
    .getByRole('button', { name: /A Show/ })
    .focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await expect(page.getByTestId('player-cue')).toBeVisible();
  await armVideo(page);
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
}

screenTest('player end screen', NEXT_EPISODE, async (page) => {
  await playRewatch(page);
  await page.evaluate('window.__endVideo()');
  await expect(page.getByTestId('player-end')).toBeVisible();
});
