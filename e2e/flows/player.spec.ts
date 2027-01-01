import { expect, test, type Locator, type Page } from '@playwright/test';
import { distIndexUrl } from '../paths.ts';
import { pressPlayKey, routeControlSocket, startFakeSilo, stopFakeServers } from '../fakeSilo.ts';
import { textFaults } from '../textFit.ts';
import {
  armPlayState,
  armVideo,
  hold,
  moveTo,
  playRewatchFromHome,
  pressUntilFocused,
  stallTwice,
} from './support.ts';

test.afterAll(stopFakeServers);

test('player Info (blue key): two columns of readable rows, inside the safe area and above the overlay gradient', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  // The label no longer waits for the episodes (it follows the series' counts), so wait for the
  // pills and the strip before a key moves down to them.
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();

  // Blue is key code 406 on the remote; Playwright has no key name for it. It opens the overlay
  // and Info with the focus on the Info button; no separate diagnostics window exists.
  const blue =
    "document.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 406, bubbles: true }))";
  await page.evaluate(blue);
  const panel = page.getByTestId('player-info');
  await expect(panel).toBeVisible();
  await expect(page.getByTestId('player-diagnostics')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Info' })).toBeFocused();

  // The probe screen's dl rules must not leak in: no 280 px grid, no break-anywhere values.
  const styles = await panel.evaluate((el) => {
    const view = el.ownerDocument.defaultView!;
    const dd = el.querySelector('dd')!;
    return {
      display: view.getComputedStyle(el).display,
      columns: view.getComputedStyle(el).gridTemplateColumns,
      wordBreak: view.getComputedStyle(dd).wordBreak,
    };
  });
  expect(styles.display).toBe('grid');
  expect(styles.columns).not.toContain('280px');
  expect(styles.wordBreak).not.toBe('break-all');

  // Two columns side by side: "now" on the left, the source file on the right.
  const columns = await panel.locator('.player-info-column').evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect();
      return { left: box.left, right: box.right, title: el.querySelector('h2')!.textContent };
    }),
  );
  expect(columns.map((column) => column.title)).toEqual(['Wiedergabe', 'Quelldatei']);
  expect(columns[1]!.left).toBeGreaterThanOrEqual(columns[0]!.right);

  const rows = await panel.locator('.player-info-fact').evaluateAll((els) =>
    els.map((el) => {
      const dt = el.querySelector('dt')!.getBoundingClientRect();
      const dd = el.querySelector('dd')!.getBoundingClientRect();
      return {
        label: el.querySelector('dt')!.textContent ?? '',
        dtRight: dt.right,
        ddLeft: dd.left,
        dtTop: dt.top,
        ddTop: dd.top,
        height: el.getBoundingClientRect().height,
        fontSize: parseFloat(el.ownerDocument.defaultView!.getComputedStyle(el).fontSize),
      };
    }),
  );
  expect(rows.length).toBeGreaterThanOrEqual(10);
  for (const row of rows) {
    // Label and value sit side by side, in this order, on one compact row.
    expect(row.ddLeft, row.label).toBeGreaterThanOrEqual(row.dtRight);
    expect(Math.abs(row.ddTop - row.dtTop), row.label).toBeLessThan(10);
    expect(row.height, row.label).toBeLessThanOrEqual(31);
    expect(row.fontSize, row.label).toBeGreaterThanOrEqual(20);
  }

  // The panel lies inside the screen's safe area, below Exit, about 1100 px wide, and clear of
  // the scrubber and the button row.
  const box = (await panel.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(box.x).toBeGreaterThanOrEqual(viewport.width * 0.05 - 1);
  expect(box.y).toBeGreaterThanOrEqual(viewport.height * 0.05 - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width * 0.95 + 1);
  expect(box.width).toBeGreaterThanOrEqual(1000);
  expect(box.width).toBeLessThanOrEqual(1100 + 1);
  const exit = (await page.getByRole('button', { name: 'Beenden' }).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(exit.y + exit.height);
  const scrubber = (await page.getByTestId('player-scrubber').boundingBox())!;
  expect(box.y + box.height).toBeLessThanOrEqual(scrubber.y);

  // The overlay fades in over 200 ms; measure colours once it is fully there.
  await expect(page.getByTestId('player-osd')).toHaveCSS('opacity', '1');
  // Nothing overflows the panel (the footer's rows included).
  expect(await panel.evaluate((el) => el.scrollHeight <= el.clientHeight)).toBe(true);

  // Above the overlay's gradient: the panel is a little see-through (78 % of #15171c over the
  // picture), so a spot inside it is at least 0.78 x (21, 23, 28); under the gradient's 88 % black
  // it would be near zero.
  const shot = await page.screenshot({
    clip: { x: box.x + 12, y: box.y + box.height - 10, width: 4, height: 4 },
  });
  const pixel = (await page.evaluate(`(async () => {
    const image = new Image();
    image.src = 'data:image/png;base64,${shot.toString('base64')}';
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const context = canvas.getContext('2d');
    context.drawImage(image, 0, 0);
    return Array.from(context.getImageData(1, 1, 1, 1).data);
  })()`)) as number[];
  expect(pixel[0]!).toBeGreaterThanOrEqual(14);
  expect(pixel[1]!).toBeGreaterThanOrEqual(15);
  expect(pixel[2]!).toBeGreaterThanOrEqual(18);
  expect(pixel[0]!).toBeLessThanOrEqual(30);

  // The blue key again closes it.
  await page.evaluate(blue);
  await expect(panel).toHaveCount(0);
});

/**
 * Tells the player's video that its first frame is there, and waits until the player shows it.
 * Before the first frame only Back works, so a key pressed too early is rightly ignored. The label
 * of Play/Pause is no sign of the frame (it reads Pause from the start, as the player autoplays);
 * the loading cue is: it shows while no frame is in and leaves in the render that takes it in.
 */
async function announceFirstFrame(page: Page) {
  await expect(page.getByTestId('player-cue')).toBeVisible();
  await page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
}

test('player controls: a key opens the overlay on the scrubber, Up reaches Exit, the gear menu opens and closes, Exit and Back leave, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  await expect(play).toBeFocused();
  // The episodes tell Play what the watch state is; before that the player asks for itself.
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();

  const osd = page.getByTestId('player-osd');
  await expect(osd).toHaveAttribute('data-visible', 'false');
  // Before the first frame only Back works: a key changes nothing.
  await page.keyboard.press('ArrowUp');
  await expect(osd).toHaveAttribute('data-visible', 'false');
  // Media never plays in this test; the engine is told the first frame is there.
  await announceFirstFrame(page);

  // The first key only opens the overlay, with the focus on the scrubber.
  await page.keyboard.press('ArrowUp');
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  // Up from the scrubber reaches Exit, top left; Down returns to the scrubber.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  // Down reaches the buttons on Play/Pause (showing what it does now: pause).
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: '30 Sekunden vor' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('button', { name: '10 Sekunden zurück' })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();

  // Down to the row, Right to the settings gear (the fake plan offers a quality), Enter opens its
  // menu above the button with the checked quality focused; Down moves in it, Back closes it with
  // the focus on the gear, and the overlay stays.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeFocused();
  await page.keyboard.press('Enter');
  const menu = page.getByTestId('player-menu-settings');
  await expect(menu).toBeVisible();
  const auto = page.getByRole('menuitemradio', { name: 'Auto', exact: true });
  await expect(auto).toBeFocused();
  await expect(auto).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: '1080p' })).toBeFocused();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Einstellungen' })).toBeFocused();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByTestId('player')).toBeVisible();

  // Back hides the overlay; Down with the overlay hidden only shows it again.
  await page.keyboard.press('Escape');
  await expect(osd).toHaveAttribute('data-visible', 'false');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  await expect(page.getByTestId('player-menu-settings')).toHaveCount(0);

  // Exit, reached with Up from the scrubber, leaves the player and stops the session.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('button', { name: 'Beenden' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(play).toBeVisible();
  // Leaving while the start is still in flight ends the session when its answer arrives, 2 s after
  // the video was unloaded (STOP_AFTER_UNLOAD_MS); the default 5 s is too tight on a slow machine.
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      { timeout: 15_000 },
    )
    .toBe(true);

  // Back with the overlay hidden leaves at once.
  await play.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await page.evaluate("document.querySelector('video').dispatchEvent(new Event('playing'))");
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
});

/**
 * The bar's buttons and Exit as they are drawn once their transitions have ended (Play grows with the
 * focus): the box with its ring, the fill, the content.
 */
const drawnButtons = (page: Page) =>
  page.locator('.player-exit, .player-osd-row button').evaluateAll(async (all) => {
    const moves = all.flatMap((el) => el.getAnimations({ subtree: true }));
    await Promise.allSettled(moves.map((one) => one.finished));
    return all.map((el) => {
      const view = el.ownerDocument.defaultView!;
      const face = view.getComputedStyle(el, el.matches('.player-exit') ? null : '::before');
      // A ring has neither offset nor blur; the shadow under Play is none.
      const ring = Number(/ 0px 0px 0px ([\d.]+)px$/.exec(face.boxShadow)?.[1] ?? 0);
      const edges = (
        { left, right, top, bottom }: Record<'left' | 'right' | 'top' | 'bottom', number>,
        out = 0,
      ) => ({ left: left - out, right: right + out, top: top - out, bottom: bottom + out });
      return {
        key: el.getAttribute('data-focus-key')!,
        focused: el.ownerDocument.activeElement === el && el.matches("[data-focused='true']"),
        fill: face.backgroundColor,
        ring: face.boxShadow,
        scale: view.getComputedStyle(el).transform,
        box: edges(el.getBoundingClientRect(), ring),
        content: [...el.children].map((child) => edges(child.getBoundingClientRect())),
      };
    });
  });

/**
 * Walks the focus from Play over the whole row and up to Exit, and back to Play: each button is
 * drawn otherwise than at rest and stays off its neighbours' content, and in high contrast it is
 * the white fill with the ring.
 */
async function expectFocusInItsPlace(page: Page, strong: boolean, at: string) {
  const row = await page.locator('.player-osd-row button').count();
  const walk = [
    ...Array<string>(2).fill('ArrowLeft'),
    ...Array<string>(row - 1).fill('ArrowRight'),
    'ArrowUp',
    'ArrowUp',
    'ArrowDown',
    'ArrowDown',
  ];
  const steps = [];
  for (const key of walk) {
    await page.keyboard.press(key);
    steps.push(await drawnButtons(page));
  }
  const reached = new Set<string>();
  for (const buttons of steps) {
    const focused = buttons.find((button) => button.focused);
    if (!focused) continue; // The scrubber, between the row and Exit.
    const { key, box, fill, ring, scale } = focused;
    reached.add(key);
    const rest = steps.flat().find((button) => button.key === key && !button.focused)!;
    expect([fill, ring, scale], `${key} ${at}`).not.toEqual([rest.fill, rest.ring, rest.scale]);
    if (strong) {
      expect(fill, `${key} ${at}`).toBe('rgb(255, 255, 255)');
      expect(ring, `${key} ${at}`).toMatch(/ 0px 0px 0px [\d.]+px$/);
    }
    const covered = buttons.filter(
      (other) =>
        other !== focused &&
        other.content.some(
          (part) =>
            part.left < box.right &&
            part.right > box.left &&
            part.top < box.bottom &&
            part.bottom > box.top,
        ),
    );
    expect(
      covered.map((other) => other.key),
      `under ${key} ${at}`,
    ).toEqual([]);
  }
  expect(reached.size, `reached ${at}`).toBe(row + 1);
}

/**
 * The contrast of each text found by `selector`, as the bar is drawn now over a white frame: its own
 * colour on the brightest pixel behind it. The pixels are read from a picture without the glyphs.
 */
async function contrastOverWhite(page: Page, selector: string) {
  const picture = await page.screenshot({
    style: `* { transition: none !important; -webkit-text-fill-color: transparent !important; }
      .player { background: #fff !important; }
      .player-video, .player svg { opacity: 0 !important; }`,
  });
  return page.locator(selector).evaluateAll(async (all, png) => {
    const doc = all[0]!.ownerDocument;
    const img = doc.createElement('img');
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = doc.createElement('canvas');
    canvas.width = img.width;
    canvas.height = img.height;
    const pen = canvas.getContext('2d')!;
    pen.drawImage(img, 0, 0);
    const luminance = (rgb: number[]) => {
      const [r, g, b] = rgb.map((c) =>
        c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4,
      );
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    return all.map((el) => {
      const range = doc.createRange();
      range.selectNodeContents(el);
      const { left, top, width, height } = range.getBoundingClientRect();
      const { data } = pen.getImageData(left, top, width, height);
      let ground = [0, 0, 0];
      for (let i = 0; i < data.length; i += 4) {
        const pixel = [...data.slice(i, i + 3)];
        if (luminance(pixel) > luminance(ground)) ground = pixel;
      }
      const [r, g, b, alpha = 1] = doc
        .defaultView!.getComputedStyle(el)
        .color.match(/[\d.]+/g)!
        .map(Number);
      const text = [r!, g!, b!].map((c, i) => c * alpha + ground[i]! * (1 - alpha));
      return {
        text: el.textContent,
        contrast: (luminance(text) + 0.05) / (luminance(ground) + 0.05),
      };
    });
  }, picture.toString('base64'));
}

for (const size of [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
]) {
  test(`player bar: every text keeps 4.5:1 over a white frame, in the three text sizes, at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const { origin } = await startFakeSilo({ rewatch: true, playerBar: 'usual' });
    await playRewatchFromHome(page, origin);
    await armVideo(page);
    await expect(page.getByTestId('player-cue')).toHaveCount(0);
    await page.keyboard.press('ArrowUp');
    await expect(page.getByTestId('player-osd')).toHaveCSS('opacity', '1');
    for (const scale of [1, 1.125, 1.25]) {
      await page.evaluate(`document.documentElement.style.setProperty('--text-scale', '${scale}')`);
      // Up to Exit and back: each key keeps the overlay open for the next picture.
      await page.keyboard.press('ArrowUp');
      await page.keyboard.press('ArrowDown');
      const texts = await contrastOverWhite(
        page,
        '.player-exit span, .player-osd-clock, .player-osd-title, .player-osd-detail, .player-btn-label',
      );
      // Exit, the clock, the title, the meta line and the four labels of the menu buttons.
      expect(texts).toHaveLength(8);
      for (const { text, contrast } of texts) {
        expect(contrast, `${text} at ${scale}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test(`player bar: the menu buttons say their choices, whole for a usual episode, and the longest names push nothing, nor does the focus cover a neighbour, at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    for (const playerBar of ['usual', 'long'] as const) {
      const { origin } = await startFakeSilo({ rewatch: true, playerBar });
      await playRewatchFromHome(page, origin);
      await armVideo(page);
      await expect(page.getByTestId('player-cue')).toHaveCount(0);
      await page.keyboard.press('ArrowUp');
      const labels = page.locator('.player-osd-menus .player-btn-label');
      await expect(labels).toHaveText(
        playerBar === 'long'
          ? ['Spanisch (Lateinamerika) 5.1', 'Kapitel', 'Portugiesisch (Brasilien)', 'Auto']
          : ['Deutsch 5.1', 'Kapitel', 'Aus', 'Auto'],
      );
      await expect(page.getByRole('button', { name: 'Nächste Folge' })).toBeVisible();
      if (playerBar === 'usual') {
        const cut = await labels.evaluateAll((all) =>
          all.filter((el) => el.scrollWidth > el.clientWidth).map((el) => el.textContent),
        );
        expect(cut).toEqual([]);
      }
      // The three text sizes of the profile (ProfileReadability).
      for (const scale of [1, 1.125, 1.25]) {
        await page.evaluate(
          `document.documentElement.style.setProperty('--text-scale', '${scale}')`,
        );
        expect(await textFaults(page), `${playerBar} text at ${scale}`).toEqual([]);
        const boxes = await page.locator('.player-osd-row button').evaluateAll((all) =>
          all.map((el) => {
            const { left, right, top, bottom } = el.getBoundingClientRect();
            return { key: el.getAttribute('data-focus-key'), left, right, top, bottom };
          }),
        );
        const play = boxes.find(({ key }) => key === 'playPause')!;
        expect((play.left + play.right) / 2).toBeCloseTo(size.width / 2, 0);
        boxes.forEach((box, i) => {
          const at = `${playerBar} ${box.key} at ${scale}`;
          expect(box.right - box.left, at).toBeGreaterThanOrEqual(75);
          expect(box.bottom - box.top, at).toBeGreaterThanOrEqual(75);
          expect(box.left, at).toBeGreaterThanOrEqual(96);
          expect(box.right, at).toBeLessThanOrEqual(size.width - 96);
          const next = boxes[i + 1];
          if (next) expect(next.left >= box.right || next.top >= box.bottom, at).toBe(true);
        });
      }
      if (playerBar === 'usual') continue;
      await page.keyboard.press('ArrowDown');
      for (const scale of [1, 1.125, 1.25]) {
        for (const strong of [false, true]) {
          await page.evaluate(
            `document.documentElement.style.setProperty('--text-scale', '${scale}');
             document.documentElement.setAttribute('data-high-contrast', '${strong}')`,
          );
          await expectFocusInItsPlace(
            page,
            strong,
            `at ${scale}${strong ? ', high contrast' : ''}`,
          );
        }
      }
      await page.evaluate("document.documentElement.removeAttribute('data-high-contrast')");
      // The menu's fullest row: every badge beside a long language, and a label longer than its line.
      await page.getByRole('button', { name: 'Untertitel' }).click();
      const row = page.getByRole('menuitemradio', { name: /Spanisch/ });
      await expect(row.locator('.player-badge')).toHaveText([
        'Erzwungen',
        'SDH',
        'ASS',
        'Heruntergeladen',
      ]);
      for (const scale of [1, 1.125, 1.25]) {
        await page.evaluate(
          `document.documentElement.style.setProperty('--text-scale', '${scale}')`,
        );
        expect(await textFaults(page), `menu text at ${scale}`).toEqual([]);
        const language = row.getByTestId('subtitle-language');
        expect(
          await language.evaluate((el) => el.scrollWidth - el.clientWidth),
          `language cut at ${scale}`,
        ).toBe(0);
      }
    }
  });

  test(`player: every menu opens inside the safe area beside the longest choices, at ${size.width} px`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    const { origin } = await startFakeSilo({ rewatch: true, playerBar: 'long' });
    await playRewatchFromHome(page, origin);
    await armVideo(page);
    await expect(page.getByTestId('player-cue')).toHaveCount(0);
    await page.keyboard.press('ArrowUp');
    const popover = page.locator('.player-popover');
    for (const menu of ['episodes', 'audio', 'chapters', 'subtitles', 'settings']) {
      await page.locator(`.player-menu-anchor[data-menu='${menu}'] > button`).click();
      await expect(popover.locator(':focus')).toHaveCount(1);
      for (const scale of [1, 1.125, 1.25]) {
        await page.evaluate(
          `document.documentElement.style.setProperty('--text-scale', '${scale}')`,
        );
        const box = (await popover.boundingBox())!;
        const at = `${menu} at ${scale}`;
        expect(box.x, at).toBeGreaterThanOrEqual(96);
        expect(box.x + box.width, at).toBeLessThanOrEqual(size.width - 96);
      }
      await page.keyboard.press('Escape');
      await expect(popover).toHaveCount(0);
    }
  });
}

test('player: OK with the overlay hidden and a click on the picture pause and resume', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ series: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Ab Folge 1 starten' })).toBeFocused();
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await armPlayState(page);

  const osd = page.getByTestId('player-osd');
  await expect(osd).toHaveAttribute('data-visible', 'false');

  // OK with the overlay hidden pauses at once and shows the overlay on Play/Pause; OK again resumes.
  await page.keyboard.press('Enter');
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();

  // The pointer opens the overlay by moving; a click in the middle of the picture then pauses, and
  // another click resumes. The overlay stays up throughout.
  await page.mouse.move(960, 400);
  await page.mouse.move(970, 420);
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await page.mouse.click(960, 400);
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  await page.mouse.click(960, 400);
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(osd).toHaveAttribute('data-visible', 'true');
  // The bottom part of the overlay is no control either: its empty space is the picture.
  await page.mouse.click(960, 1050);
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
});

/** Plays "Second Title" from Home, a file of 90 minutes that can be sought in as a whole. */
async function playSeekable(page: Page, origin: string) {
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const card = page.getByRole('button', { name: /Second Title/ }).first();
  await card.waitFor({ timeout: 10_000 });
  await card.focus();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await armVideo(page);
  // The media is known and can be sought in as a whole, so a seek is the element's own.
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    Object.defineProperty(video, 'seekable', {
      value: { length: 1, start: () => 0, end: () => 5400 },
    });
    video.dispatchEvent(new Event('loadedmetadata'));
  })()`);
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
}

/** Opens the bar, goes to one of its buttons and holds OK on it. */
async function holdOkOnButton(page: Page, name: string) {
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowDown');
  const button = page.getByRole('button', { name, exact: true });
  await pressUntilFocused(page, 'ArrowRight', button);
  await hold(page, 'Enter');
  return button;
}

test('player: OK, held on, opens the Chapters menu or seeks to a chapter and closes it, once per press, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ playerTracks: true });
  await playSeekable(page, origin);
  const button = await holdOkOnButton(page, 'Kapitel');
  const menu = page.getByTestId('player-menu-chapters');
  await expect(menu.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('ArrowDown');
  await expect(menu.getByRole('menuitem', { name: /Chapter 2/ })).toBeFocused();
  await hold(page, 'Enter');
  await expect.poll(() => page.evaluate("document.querySelector('video').currentTime")).toBe(1800);
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('player: "Just said" lists the lines before the place of the video, and OK plays one from a second before it, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    playerTracks: true,
    subtitleOn: true,
    justSaid: true,
  });
  await playSeekable(page, origin);
  await moveTo(page, 2530.6);
  const button = await holdOkOnButton(page, 'Gerade gesagt');
  const menu = page.getByTestId('player-menu-justSaid');
  await expect(menu).toContainText('Vor 42:10');
  await expect(menu.getByRole('menuitem', { name: /Then we wait/ })).toBeFocused();
  const reads = seen.filter(({ path }) => path.endsWith('/dialogue/lines'));
  expect(reads.map(({ search }) => search)).toEqual(['?file_id=file-m2&at=2530&language=en']);
  await page.keyboard.press('ArrowUp');
  await expect(menu.getByRole('menuitem', { name: /Nobody has opened/ })).toBeFocused();
  await hold(page, 'Enter');
  await expect
    .poll(() => page.evaluate("document.querySelector('video').currentTime"))
    .toBe(2510.2);
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('player: Next episode stops the session, opens the next episode in its place, and Back leaves to where the first one was started, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ rewatch: true });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  // The Play key on the rewatch card of Continue Watching plays at once.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await pressPlayKey(page);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await announceFirstFrame(page);
  // The first episode has no Previous (a spacer) and a Next once the season reads are in.
  await expect(
    page.getByRole('button', { name: 'Nächste Folge', includeHidden: true }),
  ).toHaveCount(1);
  await expect(
    page.getByRole('button', { name: 'Vorherige Folge', includeHidden: true }),
  ).toHaveCount(0);

  // Up opens the overlay on the scrubber, Down moves to Pause, Right twice to Next episode.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('button', { name: 'Pause' })).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Nächste Folge' })).toBeFocused();
  await page.keyboard.press('Enter');

  // The old session was ended, a new one started, and the player names the next episode.
  await expect
    .poll(
      () => seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/playback/start').length,
    )
    .toBe(2);
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      { timeout: 15_000 },
    )
    .toBe(true);
  expect(seen.some((e) => e.path === '/api/v2/watch/e12')).toBe(true);
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.2');
  // Back (before the first frame) leaves the player for Continue Watching, where it started.
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByTestId('row-continue_watching')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
});

test('player: repeated stalls ask to lower the quality, Lower sends a quality_change replan and the undo pill follows, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true, buffering: 'ask' });
  await page.clock.install();
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  await expect(play).toBeFocused();
  // The episodes tell Play what the watch state is; before that the player asks for itself.
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();

  await expect(page.getByTestId('player-cue')).toBeVisible();
  // Media never plays in this test: the first frame and the metadata are announced by hand, and
  // the element is told it is not paused (autoplay may be blocked in the test browser).
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    Object.defineProperty(video, 'paused', { value: false });
    video.dispatchEvent(new Event('loadedmetadata'));
    video.dispatchEvent(new Event('playing'));
  })()`);
  // The loading cue leaves in the render that takes the first frame in (the Pause label reads Pause
  // from the start and proves nothing).
  await expect(page.getByTestId('player-cue')).toHaveCount(0);
  await stallTwice(page);

  const prompt = page.getByTestId('player-buffering');
  await expect(prompt).toBeVisible();
  await expect(prompt).toContainText('Wiedergabe puffert immer wieder');
  const lower = page.getByTestId('player-buffering-lower');
  await expect(lower).toBeFocused();
  await expect(lower).toHaveText('Qualität senken');
  expect(seen.some((e) => e.path.endsWith('/replan'))).toBe(false);

  await page.keyboard.press('Enter');
  await expect.poll(() => seen.some((e) => e.path.endsWith('/replan'))).toBe(true);
  const replan = JSON.parse(seen.find((e) => e.path.endsWith('/replan'))!.body) as Record<
    string,
    unknown
  >;
  expect(replan).toMatchObject({
    operation: 'quality_change',
    quality_preference: 'auto',
    bandwidth_estimate_kbps: 7000,
  });
  await expect(page.getByTestId('player-buffering-restore')).toBeFocused();
  await expect(page.getByTestId('player-buffering-restore')).toHaveText(
    'Qualität wiederherstellen',
  );
});

test('player: OK on the button in the credits plays the next episode, keyboard only', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, seasons: 1, upNext: {}, credits: true });
  await playRewatchFromHome(page, origin);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);
  await moveTo(page, 2590);
  await expect(page.getByTestId('player-skip')).toHaveText('Nächste Folge');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.2');
});

test('player: the count runs beside the mini player, and the next episode starts with the end', async ({
  page,
}) => {
  const { origin } = await startFakeSilo({ rewatch: true, seasons: 1, upNext: {} });
  await playRewatchFromHome(page, origin);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);
  await moveTo(page, 2670);
  await expect(page.getByTestId('player-end-startsin')).toHaveText('Startet in 30 Sek.');
  await moveTo(page, 2688);
  await expect(page.getByTestId('player-end-startsin')).toHaveText('Startet in 12 Sek.');
  await page.evaluate('window.__endVideo()');
  // Well within the 10 s an end screen counts that comes only with the end.
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.2', { timeout: 5_000 });
});

test('player: the end screen comes 30 s before the end, counts down and plays the next episode, and the last episode shows the finished state, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    rewatch: true,
    seasons: 1,
    upNext: { rich: true },
  });
  const starts = () =>
    seen.filter((e) => e.method === 'POST' && e.path === '/api/v2/playback/start');
  await playRewatchFromHome(page, origin);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);

  // 40 s before the end nothing shows; at 30 s the end screen covers the picture and counts
  // what is left.
  await moveTo(page, 2660);
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await expect(page.getByTestId('player-upnext')).toHaveCount(0);
  expect(seen.some((e) => e.path === '/api/v2/progress')).toBe(false);
  await moveTo(page, 2670);
  const end = page.getByTestId('player-end');
  await expect(end).toBeVisible();
  await expect(end.getByText('Als Nächstes', { exact: true })).toBeVisible();
  await expect(page.getByTestId('player-end-episode')).toHaveText('A ShowS1:F2');
  await expect(page.getByTestId('player-end-title')).toContainText(
    'The Long Night of the Patrol Car',
  );
  await expect(page.getByTestId('player-end-meta')).toHaveText('1. Januar 20262 Std. 8 Min.');
  await expect(page.getByTestId('player-end-startsin')).toHaveText('Startet in 30 Sek.');
  await expect(page.getByRole('button', { name: 'Nächste Folge abspielen' })).toBeFocused();
  const covered = (await end.boundingBox())!;
  expect([covered.x, covered.y, covered.width, covered.height]).toEqual([0, 0, 1920, 1080]);

  // The finishing episode plays in a mini player on the left with the On Deck row under it, the next
  // one stands in a column of 736 px on the right, level with it, and nothing leaves 54..1026. This is
  // the tallest case: a title of two lines, an overview of three and cards of three lines.
  const boxOf = async (locator: Locator) => {
    const box = (await locator.boundingBox())!;
    return [box.x, box.y, box.width, box.height].map(Math.round);
  };
  expect(await boxOf(page.locator('.player-video'))).toEqual([96, 168, 832, 468]);
  const mini = page.getByTestId('player-end-mini');
  expect(await boxOf(mini)).toEqual([96, 168, 832, 468]);
  const caption = mini.getByText('Läuft noch · OK zum Zurückkehren');
  await expect(caption).toBeVisible();
  // Chromium 79 can centre the caption and its gradient over the credits instead of along the bottom.
  const bottomEdge = (locator: Locator) =>
    locator.evaluate((el) => {
      const { left, right, bottom } = el.getBoundingClientRect();
      return { left, right, bottom };
    });
  expect(await bottomEdge(caption)).toEqual(await bottomEdge(mini));
  expect(await boxOf(page.getByTestId('player-end-still'))).toEqual([1024, 168, 736, 272]);
  // The title wraps to two lines at most.
  expect((await boxOf(page.getByTestId('player-end-title')))[3]).toBeLessThanOrEqual(80);
  const autoPlay = page.getByTestId('player-end-autoplay');
  const switchBox = await boxOf(autoPlay);
  expect(switchBox[1]! + switchBox[3]!).toBeLessThanOrEqual(1026);
  // With the focus the button turns white and gets its ring; without it, it stays light (below).
  const playBackground = () =>
    page.evaluate(
      'getComputedStyle(document.querySelector(\'[data-testid="player-end-play"]\')).backgroundColor',
    );
  expect(await playBackground()).toBe('rgb(255, 255, 255)');
  // The row reads the progress list and the items' details, and leaves the playing series out.
  const ondeck = page.getByTestId('player-end-ondeck');
  const cards = ondeck.locator('.card-landscape');
  await expect(cards).toHaveCount(4);
  await expect(ondeck.getByTestId('card-title').first()).toHaveText('Second Title');
  await expect(ondeck.getByTestId('card-episode').first()).toHaveText(
    'S1:F4 · A Pilot With a Rather Long Title',
  );
  await expect(ondeck.getByTestId('card-status').nth(1)).toHaveText('noch 9 Min.');
  // 1350 s of 5400 s: a quarter of the bar's track.
  await expect(ondeck.getByTestId('card-progress').first()).toHaveAttribute('style', 'width: 25%;');
  const progressReads = seen.filter((e) => e.path === '/api/v2/progress');
  expect(progressReads).toHaveLength(1);
  expect(progressReads[0]!.search).toContain('status=in_progress');
  expect(progressReads[0]!.search).toContain('limit=20');
  // Three whole cards are as wide as the mini player; the fourth waits (the arrow keys bring it).
  const places = await Promise.all([0, 1, 2].map((i) => boxOf(cards.nth(i))));
  expect(places.map(([x, , width]) => [x, width])).toEqual([
    [96, 264],
    [380, 264],
    [664, 264],
  ]);
  await expect(ondeck.getByTestId('card-badge')).toHaveCount(0);
  await expect(ondeck.locator('.watch-status')).toHaveCount(0);
  await expect(ondeck.getByTestId('card-progress').first()).toBeVisible();
  expect((await boxOf(page.locator('.player-end-heading')))[1]!).toBeGreaterThanOrEqual(54);
  // The bottom of each card's last line is inside the row's visible box and inside the safe area.
  const rowBox = await boxOf(ondeck.locator('.row-strip'));
  const rowBottom = rowBox[1]! + rowBox[3]!;
  expect(rowBottom).toBeLessThanOrEqual(1026);
  const lines = ondeck.locator('.card-caption > :last-child');
  expect(await lines.count()).toBeGreaterThan(0);
  for (const line of await lines.all()) {
    const [, y, , height] = await boxOf(line);
    expect(y! + height!).toBeLessThanOrEqual(rowBottom);
  }
  expect(await page.evaluate('document.documentElement.scrollHeight > window.innerHeight')).toBe(
    false,
  );

  // Down reaches the switch, Left the mini player and Down from there the On Deck row ("Laufend").
  // Right leads nowhere from Play and from the switch, each the last of its line: from the close
  // button, the nearest thing it could reach, the Down after it would lead to Play.
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(autoPlay).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowDown');
  await expect(autoPlay).toBeFocused();
  await expect(autoPlay).toHaveAttribute('aria-checked', 'true');
  expect(await playBackground()).toBe('rgb(245, 243, 239)');
  await page.keyboard.press('ArrowLeft');
  await expect(mini).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(ondeck.getByText('Laufend')).toBeVisible();
  await expect(cards.first()).toBeFocused();
  // The pointer's arrows stand beside the row, clear of a focused card and of the right column, and
  // the way from the card to its arrow never loses it.
  const reach = async (card: Locator, arrow: Locator) => {
    await card.hover();
    await expect(card).toBeFocused();
    await page.waitForTimeout(500);
    const art = (await card.locator('.card-art').boundingBox())!;
    const box = (await arrow.boundingBox())!;
    const side = Math.sign(box.x - art.x);
    const gap = side > 0 ? box.x - art.x - art.width : art.x - box.x - box.width;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(1024);
    for (let x = art.x + art.width / 2; Math.abs(x - box.x - box.width / 2) > 5; x += side * 5) {
      await page.mouse.move(x, box.y + box.height / 2);
      expect(await arrow.locator('svg').isVisible(), `at ${x}`).toBe(true);
    }
  };
  const on = ondeck.getByTestId('page-on');
  await reach(cards.nth(2), on);
  await on.click();
  await expect.poll(async () => (await boxOf(cards.nth(3)))[0]).toBe(664);
  await expect(on.locator('svg')).toBeHidden();
  // One click too many plays nothing (the starts are counted below) and takes no focus.
  await on.click();
  await expect(cards.nth(2)).toBeFocused();
  await reach(cards.nth(1), ondeck.getByTestId('page-back'));
  await page.keyboard.press('ArrowUp');
  await expect(mini).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Nächste Folge abspielen' })).toBeFocused();
  // The picture stands still, and the count with it: nothing starts by itself.
  await page.waitForTimeout(1500);
  expect(starts()).toHaveLength(1);

  // Left reaches the mini player and Right goes back; OK on it returns to the full picture, the
  // 30 s do not bring the end screen back, and the stream's end does.
  await page.keyboard.press('ArrowLeft');
  await expect(mini).toBeFocused();
  expect(await bottomEdge(caption)).toEqual(await bottomEdge(mini));
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: 'Nächste Folge abspielen' })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(mini).toBeFocused();
  // The video has no media here; its play and pause are counted. One OK is one action, held on too:
  // the return must not also toggle the playback it returns to.
  await page.evaluate(`(() => {
    const video = document.querySelector('video');
    window.__toggles = 0;
    video.play = () => { window.__toggles += 1; return Promise.resolve(); };
    video.pause = () => { window.__toggles += 1; };
  })()`);
  await hold(page, 'Enter');
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await page.waitForTimeout(1000);
  expect(await page.evaluate('window.__toggles')).toBe(0);
  expect(await boxOf(page.locator('.player-video'))).toEqual([0, 0, 1920, 1080]);
  await moveTo(page, 2600);
  await moveTo(page, 2680);
  await expect(page.getByTestId('player-end')).toHaveCount(0);
  await page.evaluate('window.__endVideo()');
  await expect(page.getByTestId('player-end')).toBeVisible();
  await expect(mini).toBeDisabled();
  await expect(page.locator('.player')).toHaveAttribute('data-end', 'ended');

  // The countdown after the end stands where the one before it stood, so nothing moves, and the next
  // episode starts by itself.
  await expect(page.getByTestId('player-end-startsin')).toContainText('Startet in');
  expect(await boxOf(autoPlay)).toEqual(switchBox);
  await expect.poll(() => starts().length, { timeout: 20_000 }).toBe(2);
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.2');

  // The second episode is the last one of the series: the finished state, Back button first.
  await armVideo(page);
  await moveTo(page, 2670);
  await expect(page.getByTestId('player-end-finished')).toBeVisible();
  await expect(page.getByText('Du hast A Show beendet')).toBeVisible();
  await expect(page.getByTestId('player-end-hint')).toHaveText(
    'Es sind keine weiteren Folgen verfügbar. Wähle etwas anderes aus „Laufend“.',
  );
  await expect(page.getByTestId('player-end-back')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByTestId('home')).toBeVisible();
});

test('player: More like this opens the selected title’s details and Back returns to Home', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    rewatch: true,
    seasons: 1,
    episodeCount: 1,
    upNext: {},
  });
  const headers = { 'Access-Control-Allow-Origin': '*' };
  await page.route('**/api/v2/progress?*', (route) =>
    route.fulfill({ headers, json: { items: [] } }),
  );
  const items = [
    { content_id: 'm2', title: 'Second Title', type: 'movie' },
    { content_id: 'f3', title: 'Saga Three', type: 'movie' },
  ];
  await page.route('**/api/v2/recommendations/similar/s1?*', (route) =>
    route.fulfill({ headers, json: { items } }),
  );
  await playRewatchFromHome(page, origin);
  await armVideo(page);
  await moveTo(page, 2670);
  await expect(page.getByTestId('player-end-back')).toBeFocused();
  const choice = page.getByTestId('player-end').getByRole('button', { name: /Saga Three/ });
  await expect(choice).toBeVisible();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(choice).toBeFocused();
  await pressPlayKey(page);
  await expect(choice).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Saga Three');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('home')).toBeVisible();
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  expect(seen.filter((e) => e.path === '/api/v2/playback/start')).toHaveLength(1);
});

test('player: the sleep timer runs on into another episode, pauses it when its time is up and says so, and nothing starts by itself, keyboard only', async ({
  page,
}) => {
  await page.clock.install();
  const { origin, seen } = await startFakeSilo({ rewatch: true, seasons: 2, upNext: {} });
  const gear = page.getByRole('button', { name: 'Einstellungen' });
  const menu = page.getByTestId('player-menu-settings');
  const quarter = menu.getByRole('menuitemradio', { name: '15 Minuten' });
  /**
   * The first picture of an episode, which then moves on with the page's clock: a load without data
   * is given up after 20 s, and a picture that stands still for 5 s is loaded anew.
   */
  const plays = async (episode: string) => {
    await expect(page.getByTestId('player-detail')).toContainText(episode);
    await armPlayState(page);
    await page.locator('video').evaluate((video) => {
      const from = Date.now();
      Object.defineProperty(video, 'currentTime', {
        get: () => (Date.now() - from) / 1000,
        set: () => undefined,
      });
      video.dispatchEvent(new Event('loadedmetadata'));
    });
  };
  const pressInBar = async (name: string) => {
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('ArrowDown');
    const button = page.getByRole('button', { name, exact: true });
    await pressUntilFocused(page, 'ArrowRight', button);
    await page.keyboard.press('Enter');
  };
  await playRewatchFromHome(page, origin);
  await plays('EPISODE 1.1');
  await pressInBar('Einstellungen');
  await expect(menu.getByRole('menuitemradio', { name: 'Aus' })).toBeChecked();
  await pressUntilFocused(page, 'ArrowDown', quarter);
  await page.keyboard.press('Enter');
  await expect(menu).toHaveCount(0);
  await expect(gear).toBeFocused();
  // Five seconds without a key: the bar goes, and the next press opens it afresh.
  await page.clock.fastForward('05:00');
  await expect(page.getByTestId('player-osd')).toBeHidden();
  await pressInBar('Nächste Folge');
  await plays('EPISODE 1.2');

  await pressInBar('Einstellungen');
  await expect(quarter).toBeChecked();
  await expect(menu.getByText('Sleep-Timer · noch 10 Min.')).toBeVisible();
  await page.clock.fastForward('01:00');
  await expect(menu.getByText('Sleep-Timer · noch 9 Min.')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.clock.fastForward('00:06');
  await expect(page.getByTestId('player-osd')).toBeHidden();

  await page.clock.fastForward('09:00');
  await expect(page.getByText('Der Sleep-Timer hat die Wiedergabe pausiert.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  // There is one to come, and it does not.
  await expect(page.getByRole('button', { name: 'Nächste Folge' })).toBeVisible();
  await page.clock.fastForward('10:00');
  expect(seen.filter((e) => e.path === '/api/v2/playback/start')).toHaveLength(2);
});

test('player: Back on the end screen stops playback and leads to the episode page', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({
    rewatch: true,
    seasons: 1,
    upNext: {},
  });
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeFocused({
    timeout: 10_000,
  });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await expect(page.getByTestId('player-detail')).toContainText('EPISODE 1.1');
  await armVideo(page);
  await moveTo(page, 2670);
  await expect(page.getByTestId('player-end')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('player')).toHaveCount(0);
  await expect(page.getByTestId('detail-title')).toHaveText('Episode 1.9');
  await expect(page.getByTestId('detail-primary')).toBeFocused();
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);
});

test('player: the control channel shows a server message, follows an administrator pause and ends on a stop with the reason, keyboard only', async ({
  page,
}) => {
  const { origin, seen } = await startFakeSilo({ series: true });
  const control = await routeControlSocket(page);
  await page.goto(`${distIndexUrl}?server=${origin}`);
  await expect(page.getByLabel('Serveradresse')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /A Show/ })).toBeVisible({ timeout: 10_000 });
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  const play = page.getByRole('button', { name: 'Ab Folge 1 starten' });
  await expect(play).toBeFocused();
  await expect(page.getByTestId('row-seasons')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player')).toBeVisible();
  await armPlayState(page);

  // The ticket was asked for the session and the socket said hello.
  await expect
    .poll(() => control.received.some((frame) => frame.type === 'hello'), { timeout: 10_000 })
    .toBe(true);
  expect(
    seen.some(
      (e) =>
        e.method === 'POST' && e.path === '/api/v2/playback/sessions/e2e-session/control/ws-ticket',
    ),
  ).toBe(true);
  expect(control.received[0]).toMatchObject({
    type: 'hello',
    session_id: 'e2e-session',
    client: { name: 'chute' },
  });

  // A message: the card shows the text, and the app answered ack, then completed.
  control.send({
    type: 'command',
    command_id: 'm1',
    session_id: 'e2e-session',
    name: 'display_message',
    payload: { title: 'Hinweis vom Admin', message: 'Das Essen ist fertig.' },
  });
  const notice = page.getByTestId('server-notice');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Hinweis vom Admin');
  await expect(notice).toContainText('Das Essen ist fertig.');
  await expect
    .poll(() => control.received.filter((frame) => frame.command_id === 'm1').map((f) => f.type))
    .toEqual(['ack', 'result']);
  expect(control.received.find((frame) => frame.type === 'result')).toMatchObject({
    status: 'completed',
  });
  // It took no focus: the player's keys still work.
  await page.keyboard.press('ArrowUp');
  await expect(page.getByTestId('player-osd')).toHaveAttribute('data-visible', 'true');
  await expect(page.getByRole('slider', { name: 'Position' })).toBeFocused();

  // An administrator pauses: the picture and the bar follow, as after the remote's key.
  control.send({
    type: 'command',
    command_id: 'p1',
    session_id: 'e2e-session',
    name: 'pause',
    issued_by: { kind: 'admin' },
    payload: {},
  });
  await expect(page.getByRole('button', { name: 'Abspielen' })).toBeVisible();
  await expect
    .poll(() => control.received.some((f) => f.command_id === 'p1' && f.type === 'result'))
    .toBe(true);

  // An administrator stops with a reason: the notice screen shows it and OK leaves to the detail page.
  control.send({
    type: 'command',
    command_id: 's1',
    session_id: 'e2e-session',
    name: 'stop',
    reason: 'Wartung',
    issued_by: { kind: 'admin' },
    payload: {},
  });
  const ended = page.getByTestId('player-server-ended');
  await expect(ended).toBeVisible();
  await expect(ended.getByRole('heading')).toHaveText(
    'Ein Administrator hat diese Wiedergabesitzung beendet.',
  );
  await expect(ended).toContainText('Wartung');
  const back = page.getByRole('button', { name: 'Zurück' });
  await expect(back).toBeFocused();
  // The stop went out, then the app answered and closed the channel.
  await expect
    .poll(
      () => seen.some((e) => e.method === 'DELETE' && e.path === '/api/v2/playback/e2e-session'),
      {
        timeout: 15_000,
      },
    )
    .toBe(true);
  await expect
    .poll(() => control.received.some((f) => f.command_id === 's1' && f.type === 'result'), {
      timeout: 15_000,
    })
    .toBe(true);
  await expect.poll(() => control.closed()).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('player-server-ended')).toHaveCount(0);
  await expect(play).toBeVisible();
});
