import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  auditFailures,
  auditScreen,
  describeItem,
  type DirectionFinding,
  type KnownGap,
  type Screen,
} from '../audit.ts';
import { textFaults } from '../textFit.ts';
import { distIndexUrl } from '../paths.ts';
import { startFakeSilo, stopFakeServers, type FakeOptions } from '../fakeSilo.ts';

// Reachability audit (LG's app QA: every interactive element is reachable with the 5-way keys).
// Each screen is entered the way a viewer lands on it and explored with the arrow keys only (see
// audit.ts); the test fails on every interactive element the keys never reach, unless it is listed
// as a known gap of the area, on every key press that moves the focus out of a modal dialog
// or an overlay marked with `data-focus-trap` that stays open, on every overlay after whose close by
// Back the focus does not stay on its element, and on every known gap that is reached now, so
// the list can only shrink.
//
// "Reached" means an arrow key moved the focus onto the element: the one that has the focus when a
// screen opens counts only when a key reaches it again from somewhere else (unless it is the only
// interactive element). The player's skip-pill state starts with the focus on the scrubber. The
// direction check (dead directions, skipped neighbours, reverse moves that do not return) is
// printed per screen and never fails a test. Every screen is walked at 1920x1080 and 1280x720.
// AUDIT_DUMP=1 prints each walk's counts, AUDIT_DUMP=all also every element it saw.

/** The set-up every area file calls once at its top. */
export function setUpAudits() {
  // A walk replays its way back now and then, which takes a while on the big screens.
  test.describe.configure({ timeout: 120_000 });
  test.afterAll(stopFakeServers);
}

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

export async function expectAudit(page: Page, screen: Screen, knownGaps: KnownGap[] = []) {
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
  const { unexpected, fixed } = auditFailures(screen.name, result, knownGaps);
  expect(
    unexpected,
    `${screen.name}: interactive elements the arrow keys never reach (or that strand the focus, leave an open dialog, or do not settle after Back)`,
  ).toEqual([]);
  expect(fixed, `${screen.name}: KNOWN_GAPS entries that are reached now (remove them)`).toEqual(
    [],
  );
}

/** Walks down the screen from where the focus is; at every stop the focus is on screen and all text is whole and lies free. */
async function expectTextFits(page: Page, label: string) {
  const focused = () =>
    page.evaluate<string | null>(`document.activeElement?.getAttribute('data-focus-key') ?? null`);
  for (let last: string | null = null, at = await focused(); at !== last; at = await focused()) {
    await page.waitForTimeout(400);
    // The whole control, less what a fraction of a pixel takes. Only cards and an opened notification
    // may run past the lower edge, and only in the low window.
    const mayRunPast =
      page.viewportSize()!.height < 1080 &&
      (await page.locator('.card:focus, .line-row:focus').count()) > 0;
    await expect(page.locator(':focus')).toBeInViewport({ ratio: mayRunPast ? 0 : 0.99 });
    expect(await textFaults(page), `${label}: text with the focus on ${at}`).toEqual([]);
    last = at;
    await page.keyboard.press('ArrowDown');
  }
}

/** Server entry, code sign-in, and the first profile: lands on Home. */
export async function toHome(page: Page, origin: string) {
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
export const RICH: FakeOptions = {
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
  justSaid: true,
  shuffle: true,
  translation: 'button',
};

export const byKey = (page: Page, key: string) => page.locator(`[data-focus-key="${key}"]`);
export const tab = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
/** Puts the focus on an element and presses OK, like a viewer who got there with the keys. */
export async function activate(page: Page, target: Locator) {
  await target.focus();
  await page.keyboard.press('Enter');
}
export const DIALOG = '[role="dialog"]';
/** The layout is designed for 1920x1080 and scales down to 1280x720: every screen is walked at both. */
const SIZES = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
] as const;

/**
 * Gives an area its `screenTest`, which registers the audit of one screen as a test. `knownGaps` is
 * the area's own list, kept in its file beside the screens. `open` runs after Home (signed in, tab
 * focused). Every screen starts from a page load, so the audit can come back to it. A screen in
 * large text (`largeText`) is also checked for text that is cut off or lies over other text.
 */
export const screenTests =
  (knownGaps: KnownGap[]) =>
  (
    name: string,
    options: FakeOptions,
    open: (page: Page, origin: string) => Promise<void>,
    scope?: string,
  ) => {
    for (const size of SIZES) {
      // Screen names carry the window, so a known gap says where it happens.
      const label = size === SIZES[0] ? name : `${name} at ${size.width}x${size.height}`;
      test(label, async ({ page }) => {
        await page.setViewportSize(size);
        const { origin } = await startFakeSilo(options, page);
        const enter = async () => {
          await toHome(page, origin);
          await open(page, origin);
        };
        if (options.largeText) {
          await enter();
          await expectTextFits(page, label);
        }
        await expectAudit(
          page,
          { name: label, ...(scope ? { scope } : {}), open: enter },
          knownGaps,
        );
      });
    }
  };
/** The `screenTest` of an area without known gaps. */
export const screenTest = screenTests([]);

/** Opens the menu of a title card with the held OK, and lets go. */
export async function holdCard(page: Page, card: Locator) {
  await card.focus();
  await page.keyboard.down('Enter');
  await expect(page.getByTestId('card-menu')).toBeVisible();
  await page.keyboard.up('Enter');
}

export async function openBrowse(page: Page, libraryTab: string) {
  await activate(page, tab(page, libraryTab));
  await expect(page.getByRole('tab', { name: 'Mediathek' })).toBeVisible();
  await activate(page, page.getByRole('tab', { name: 'Mediathek' }));
  await expect(page.getByTestId('browse')).toBeVisible();
  await page.waitForTimeout(300);
}

export const openMovie = async (page: Page) => {
  await activate(page, page.getByRole('button', { name: /Second Title/ }).first());
  // A title with a logo has no title text, so the primary button tells the page is there.
  await expect(page.getByTestId('detail-primary')).toBeVisible();
  await expect(page.getByTestId('row-boxset')).toBeVisible();
};
export const openSeries = async (page: Page) => {
  await activate(
    page,
    page.getByTestId('row-recently_added').getByRole('button', { name: /A Show/ }),
  );
  // The tall fake gives the series a logo in place of the title text.
  await expect(page.getByTestId('detail-primary')).toBeVisible();
  await expect(page.getByTestId('row-seasons')).toBeVisible();
};

/** The same server for a profile that reads in extra large, bolder text and high contrast. */
export const LARGE_TEXT: FakeOptions = { ...RICH, shuffle: true, largeText: true };

/** The retry button of an error screen (every request to one path fails). */
export const RETRY = () => '[data-focus-key*="retry"], button:has-text("Erneut versuchen")';
