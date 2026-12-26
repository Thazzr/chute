import { expect, type Page } from '@playwright/test';
import { pressPlayKey, routeControlSocket, type FakeOptions } from '../fakeSilo.ts';
import { activate, byKey, RICH, screenTest, setUpAudits, tab } from './harness.ts';

setUpAudits();

/** No media plays in the fake server: the video gets a playhead of its own (see flows/support.ts). */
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

// --- The next episode ----------------------------------------------------------------------------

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
const openShuffleEnd = async (page: Page, end = 'window.__endVideo()') => {
  await activate(page, tab(page, 'Filme'));
  await activate(page, page.getByRole('button', { name: 'Zufallswiedergabe', exact: true }));
  await expect(page.locator('video')).toHaveCount(1);
  await expect(page.getByTestId('player-cue')).toBeVisible();
  await armVideo(page);
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
  await page.evaluate(end);
  await expect(page.getByTestId('player-end-stop')).toBeVisible();
};
screenTest('player end screen of a shuffle', { ...NEXT_EPISODE, shuffle: true }, (page) =>
  openShuffleEnd(page),
);
screenTest(
  'player end screen of a shuffle in large text',
  { ...NEXT_EPISODE, upNext: {}, shuffle: true, largeText: true },
  async (page) => {
    // In the credits: the note that the next title follows takes a line, and nothing counts down.
    await openShuffleEnd(page, 'window.__moveTo(2670)');
    await expect(page.getByTestId('player-end-waits')).toBeVisible();
    // The third pick has the tallest texts.
    const pick = page.getByTestId('player-end-pick');
    const title = page.getByTestId('player-end-series');
    await activate(page, pick);
    await expect(title).toHaveText('Second Title');
    await activate(page, pick);
    await expect(title).toHaveText('A Show');
    await page.getByTestId('player-end-play').focus();
  },
);
