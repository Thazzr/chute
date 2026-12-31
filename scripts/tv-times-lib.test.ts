import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  EXIT_BUDGET_MISSED,
  checkBudgets,
  exitCodeOf,
  formatBudgetTable,
  loadBudgets,
  parseBudgetsFile,
} from './tv-budgets-lib.mjs';
import { HOME_READY_EXPRESSION, MEASURE_BUDGETS } from './tv-measure-lib.mjs';
import {
  BACK_EXPRESSION,
  FOCUS_CARD_EXPRESSION,
  OPEN_EXPRESSION,
  READ_LAUNCH_EXPRESSION,
  SEEK_EXPRESSION,
  SEEK_REASON,
  TIMES_BUDGETS,
  TIMES_HELPER_SOURCE,
  TIMES_HELPER_VERSION,
  budgetMedians,
  buildTimesResult,
  describeFailure,
  formatPass,
  formatSummary,
  formatTimesComparison,
  installTimesHelper,
  parseTimesArgs,
  parseTimesResultFile,
  playExpression,
  runPass,
  runTimes,
  serializeTimesResult,
  summarizeTimes,
} from './tv-times-lib.mjs';
import { runTvScript } from './tv-testing.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
// The tools config has no DOM types (adding them would change how e2e/ is type-checked), so the
// page the helper runs in is typed loosely here.
declare const document: any;
type Dom = any;
/* eslint-enable @typescript-eslint/no-explicit-any */

const page = (expression: string): unknown => (0, eval)(expression);

describe('parseTimesArgs', () => {
  it('has defaults and needs a label', () => {
    expect(parseTimesArgs(['--label', 'base'], {})).toEqual({
      label: 'base',
      passes: 3,
      launch: true,
      compare: null,
      out: 'perf-results/tv-times-base.json',
      device: 'tv',
      waitSec: 60,
      checkBudgets: true,
      budgets: null,
    });
    expect(() => parseTimesArgs([], {})).toThrow('--label is required');
  });

  it('reads every flag', () => {
    const args = parseTimesArgs(
      [
        '--label',
        'a.b_c-1',
        '--passes',
        '9',
        '--no-launch',
        '--compare',
        'old.json',
        '--out',
        'x/out.json',
        '--device',
        'other',
        '--wait',
        '12.5',
        '--budgets',
        'b.json',
      ],
      { WEBOS_DEVICE: 'ignored' },
    );
    expect(args).toEqual({
      label: 'a.b_c-1',
      passes: 9,
      launch: false,
      compare: 'old.json',
      out: 'x/out.json',
      device: 'other',
      waitSec: 12.5,
      checkBudgets: true,
      budgets: 'b.json',
    });
  });

  it('skips the budgets with --no-budgets', () => {
    const args = parseTimesArgs(['--label', 'a', '--no-budgets'], {});
    expect(args.checkBudgets).toBe(false);
    expect(args.budgets).toBeNull();
  });

  it('refuses --budgets together with --no-budgets, in either order', () => {
    expect(() =>
      parseTimesArgs(['--label', 'a', '--budgets', 'b.json', '--no-budgets'], {}),
    ).toThrow('exclude each other');
    expect(() =>
      parseTimesArgs(['--label', 'a', '--no-budgets', '--budgets', 'b.json'], {}),
    ).toThrow('exclude each other');
  });

  it('takes the device from WEBOS_DEVICE', () => {
    expect(parseTimesArgs(['--label', 'a'], { WEBOS_DEVICE: 'lg' }).device).toBe('lg');
  });

  it.each([
    [['--label', 'a b'], '--label may only use'],
    [['--label', 'a', '--passes', '0'], '--passes needs a whole number from 1 to 9'],
    [['--label', 'a', '--passes', '10'], '--passes needs a whole number from 1 to 9'],
    [['--label', 'a', '--passes', '1.5'], '--passes needs a whole number from 1 to 9'],
    [['--label', 'a', '--wait', '0'], '--wait needs a positive number'],
    [['--label', 'a', '--wait', 'x'], '--wait needs a positive number'],
    [['--label', 'a', '--bogus'], 'Unknown option --bogus'],
    [['--label', 'a', 'stray'], 'Unexpected argument "stray"'],
    [['--label'], '--label needs a value'],
    [['--label', 'a', '--out'], '--out needs a value'],
    [['--label', 'a', '--budgets'], '--budgets needs a value'],
  ])('refuses %j', (argv, message) => {
    expect(() => parseTimesArgs(argv, {})).toThrow(message);
  });
});

describe('Home-ready expression', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });
  const ready = () => page(HOME_READY_EXPRESSION);

  it('is false while Home loads: skeleton rows with skeleton cards', () => {
    document.body.innerHTML = `
      <div data-testid="home">
        <div role="status" data-testid="home-loading">
          <div data-testid="row-skeleton"><div class="card card-skeleton"></div></div>
        </div>
      </div>`;
    expect(ready()).toBe(false);
  });

  it('is true with a real card and no loading body', () => {
    document.body.innerHTML = `
      <div data-testid="home"><div data-testid="row-continue"><button class="card"></button></div></div>`;
    expect(ready()).toBe(true);
  });

  it('is false with a real card while home-loading is still there', () => {
    document.body.innerHTML = `
      <div data-testid="home">
        <div data-testid="home-loading"></div>
        <div data-testid="row-continue"><button class="card"></button></div>
      </div>`;
    expect(ready()).toBe(false);
  });

  it('is false with skeleton cards only and no loading body', () => {
    document.body.innerHTML = `
      <div data-testid="home"><div data-testid="row-a"><div class="card card-skeleton"></div></div></div>`;
    expect(ready()).toBe(false);
  });
});

// ---- The helper in the page, against a scripted fake of the app ----

interface Script {
  startView?: 'home' | 'detail' | 'player';
  // Down presses until a card has the focus (Infinity: never).
  downsToCard?: number;
  openMs?: number;
  playsAtOnce?: boolean;
  resume?: 'dialog' | 'prompt' | null;
  hls?: boolean;
  scrubber?: boolean;
  seekMode?: 'same' | 'buffered' | 'reload';
  neverPlays?: boolean;
  noLoadEvents?: boolean;
  src?: string;
  // The player loads before the resume prompt is answered (a loadstart before the clock restart).
  loadBeforeAnswer?: boolean;
  // Every event of playback fires a second time later.
  repeatEvents?: boolean;
  readyState?: number;
  // A second <video> without the player's class that plays early (a preview, an ad slot).
  strayVideo?: boolean;
  dialogMs?: number;
  // After the seek landed, this property of the video says "not yet" for 600 ms.
  afterSeek?: 'readyState' | 'paused' | 'seeking';
  neverSeeks?: boolean;
  neverResumes?: boolean;
  stuckPlayer?: boolean;
  homeMounted?: boolean;
}

interface VideoState {
  seeking: boolean;
  paused: boolean;
  readyState: number;
  currentTime: number;
}

const HOME =
  '<div data-testid="home"><div data-testid="row-a"><button class="card" id="card"></button></div></div>';

// A delay that never elapses within a test (a fake timer given Infinity would fire at once).
const NEVER = 1e9;

let cleanups: (() => void)[] = [];

/**
 * A small fake of the app: it reacts to the synthetic keys the helper sends by inserting the
 * elements the helper looks for and by firing the media events, on timers of the fake clock.
 * Times follow the trial on the TV: the title page 513 ms after the card's keyup, the dialog 71 ms
 * after OK, loadstart/loadedmetadata/playing 1880/4279/4296 ms after playback starts.
 */
function startApp(script: Script = {}) {
  const s = {
    startView: 'home',
    downsToCard: 1,
    openMs: 513,
    resume: null,
    scrubber: true,
    seekMode: 'same',
    ...script,
  } as Script &
    Required<Pick<Script, 'startView' | 'downsToCard' | 'openMs' | 'scrubber' | 'seekMode'>>;
  const log: string[] = [];
  const backs: string[] = [];
  const okUps: number[] = [];
  let view: 'home' | 'detail' | 'player' = s.startView;
  let downs = 0;
  let onScrubber = false;
  let video: { el: Dom; state: VideoState } | null = null;
  const after = (ms: number, fn: () => void) => void setTimeout(fn, ms);
  const fire = (el: Dom, type: string) => el.dispatchEvent(new Event(type));

  const mountVideo = (src: string, state: Partial<VideoState> = {}) => {
    const el = document.createElement('video');
    el.className = 'player-video';
    const full: VideoState = {
      seeking: false,
      paused: false,
      readyState: 4,
      currentTime: 10,
      ...state,
    };
    Object.defineProperties(el, {
      currentSrc: { get: () => src },
      videoWidth: { value: 1920 },
      videoHeight: { value: 1080 },
      seeking: { get: () => full.seeking },
      paused: { get: () => full.paused },
      readyState: { get: () => full.readyState },
      currentTime: { get: () => full.currentTime },
    });
    document.querySelector('[data-testid="player"]')?.appendChild(el);
    video = { el, state: full };
    return video;
  };
  const showHome = () => {
    view = 'home';
    document.body.innerHTML = HOME;
  };
  const showDetail = () => {
    view = 'detail';
    document.body.innerHTML = `${s.homeMounted ? HOME : ''}<main data-testid="detail"><button data-testid="detail-primary" id="primary"></button></main>`;
    document.getElementById('primary')!.focus();
  };
  const showPlayer = () => {
    view = 'player';
    document.body.innerHTML = '<div data-testid="player"></div>';
  };
  const startPlayback = () => {
    showPlayer();
    const v = mountVideo(s.src ?? (s.hls ? 'blob:fake' : 'https://example.invalid/stream'), {
      readyState: s.readyState ?? 4,
    });
    if (s.strayVideo) {
      const stray = document.createElement('video');
      document.querySelector('[data-testid="player"]')!.appendChild(stray);
      after(1000, () => fire(stray, 'playing'));
    }
    if (!s.noLoadEvents) {
      after(1880, () => fire(v.el, 'loadstart'));
      after(4279, () => fire(v.el, 'loadedmetadata'));
    }
    if (!s.neverPlays) after(4296, () => fire(v.el, 'playing'));
    if (s.repeatEvents) {
      after(3000, () => fire(v.el, 'loadstart'));
      after(5000, () => fire(v.el, 'loadedmetadata'));
      after(6000, () => fire(v.el, 'playing'));
    }
  };
  // The title page's dialog sits on the title page, the prompt replaces the title page by the player.
  const askToResume = () => {
    if (s.resume === 'prompt') showPlayer();
    const id = s.resume === 'dialog' ? 'resume-dialog' : 'resume-prompt';
    const host = document.querySelector('[data-testid="player"]') ?? document.body;
    host.insertAdjacentHTML(
      'beforeend',
      `<div data-testid="${id}"><button id="option"></button></div>`,
    );
    document.getElementById('option')!.focus();
    if (s.loadBeforeAnswer) {
      const early = document.createElement('video');
      early.className = 'player-video';
      host.appendChild(early);
      fire(early, 'loadstart');
    }
  };
  const play = () => (s.resume ? askToResume() : startPlayback());
  const seekFromKey = () => {
    if (s.neverSeeks) return;
    const v = video!;
    if (s.seekMode === 'reload') {
      // The app loads a new stream for the seek: a new element, loadstart, ready, then advancing.
      after(300, () => {
        v.el.remove();
        const next = mountVideo('blob:next', { currentTime: 0, readyState: 1 });
        fire(next.el, 'loadstart');
        after(700, () => (next.state.readyState = 4));
        after(900, () => (next.state.currentTime = 1.5));
      });
      return;
    }
    v.state.seeking = true;
    after(520, () => {
      v.state.seeking = false;
      v.state.currentTime = 100;
      if (s.afterSeek === 'readyState') v.state.readyState = 2;
      if (s.afterSeek === 'paused') v.state.paused = true;
      if (s.afterSeek === 'seeking') v.state.seeking = true;
      fire(v.el, 'seeked');
      if (s.neverResumes) return;
      after(300, () => {
        v.state.currentTime = 100.4;
        if (s.afterSeek) {
          after(600, () =>
            Object.assign(v.state, { readyState: 4, paused: false, seeking: false }),
          );
        }
        if (s.seekMode === 'same') fire(v.el, 'playing');
      });
    });
  };

  const onKeyDown = (e: { keyCode: number }) => {
    log.push(`down:${e.keyCode}`);
    const active = document.activeElement;
    if (e.keyCode === 40 && view === 'home' && !active?.classList.contains('card')) {
      downs += 1;
      if (downs >= s.downsToCard) document.getElementById('card')?.focus();
    }
    if (e.keyCode === 39 && view === 'player') {
      onScrubber = active?.getAttribute('data-testid') === 'player-scrubber';
      if (!onScrubber && s.scrubber) {
        document
          .querySelector('[data-testid="player"]')!
          .insertAdjacentHTML(
            'beforeend',
            '<div tabindex="0" data-testid="player-scrubber" id="scrubber"></div>',
          );
        document.getElementById('scrubber')!.focus();
      }
    }
  };
  const onKeyUp = (e: { keyCode: number }) => {
    log.push(`up:${e.keyCode}`);
    const active = document.activeElement;
    if (e.keyCode === 13) {
      okUps.push(performance.now());
      if (view === 'home' && active?.classList.contains('card')) {
        after(s.openMs, () => (s.playsAtOnce ? play() : showDetail()));
      } else if (active?.id === 'primary') {
        after(s.dialogMs ?? 71, play);
      } else if (active?.id === 'option') {
        startPlayback();
      }
    }
    if (e.keyCode === 39 && onScrubber) after(200, seekFromKey);
    if (e.keyCode === 461) {
      backs.push(view);
      if (view === 'player' && !s.stuckPlayer) showDetail();
      else if (view === 'detail') showHome();
    }
  };
  document.addEventListener('keydown', onKeyDown, true);
  document.addEventListener('keyup', onKeyUp, true);
  cleanups.push(() => {
    document.removeEventListener('keydown', onKeyDown, true);
    document.removeEventListener('keyup', onKeyUp, true);
  });

  if (s.startView === 'home') showHome();
  else if (s.startView === 'detail') showDetail();
  else startPlayback();
  return { log, backs, okUps, video: () => video!, view: () => view };
}

// Runs a helper expression, moving the fake clock until its promise settles.
async function drive<T = Record<string, unknown>>(expression: string, maxMs = 120_000): Promise<T> {
  let result: T | undefined;
  let done = false;
  void (page(expression) as Promise<T>).then((r) => {
    result = r;
    done = true;
  });
  for (let waited = 0; !done && waited <= maxMs; waited += 50) {
    await vi.advanceTimersByTimeAsync(50);
  }
  expect(done).toBe(true);
  return result as T;
}

// The helper polls once per frame (16 ms), so a polled moment is seen up to a frame late.
// drive() moves the clock in steps of 50 ms, so a total elapsed time is seen up to a step late.
const withinDrive = (actual: number, expected: number) => {
  expect(actual).toBeGreaterThanOrEqual(expected);
  expect(actual).toBeLessThan(expected + 67);
};

const withinFrame = (actual: number, expected: number) => {
  expect(actual).toBeGreaterThanOrEqual(expected);
  expect(actual).toBeLessThan(expected + 17);
};

const useFakeClock = () =>
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
    ],
  });
const install = () => {
  page('delete window.__tvTimes');
  page(TIMES_HELPER_SOURCE);
};
const tearDown = () => {
  cleanups.forEach((fn) => fn());
  cleanups = [];
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.useRealTimers();
};
const focusCard = () => document.getElementById('card')!.focus();

describe('installing the helper', () => {
  beforeEach(install);
  afterEach(tearDown);

  it('installs once and accepts the same version again', async () => {
    const evaluate = vi.fn((expression: string) => Promise.resolve(page(expression)));
    await installTimesHelper(evaluate);
    expect(page('window.__tvTimes.version')).toBe(TIMES_HELPER_VERSION);
    await expect(installTimesHelper(evaluate)).resolves.toBeUndefined();
  });

  it('refuses a page that holds a helper of another version', async () => {
    page("window.__tvTimes = { version: 'old' }");
    await expect(
      installTimesHelper((expression: string) => Promise.resolve(page(expression))),
    ).rejects.toThrow('helper of another version');
  });
});

describe('playing without sound', () => {
  afterEach(tearDown);

  // The app's own ways to play: a video with autoplay, which nobody calls play() on, and a theme
  // song that is not in the document.
  it.each(['video', 'audio'])(
    'mutes a %s when it gets its address, and keeps the address',
    (tag) => {
      install();
      const media = document.createElement(tag);
      expect(media.muted).toBe(false);
      media.src = 'https://example.invalid/stream';
      expect(media.muted).toBe(true);
      expect(media.src).toBe('https://example.invalid/stream');
    },
  );
});

describe('the launch numbers', () => {
  beforeEach(install);
  afterEach(tearDown);

  const resources = (list: object[]) =>
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue(list as PerformanceEntry[]);
  const timing = (dcl: number, start: number) =>
    Object.defineProperty(performance, 'timing', {
      configurable: true,
      value: { domContentLoadedEventEnd: dcl, navigationStart: start },
    });
  const picture = (src: string) => {
    const img = document.createElement('img');
    Object.defineProperty(img, 'currentSrc', { value: src });
    return img;
  };

  it('reads the three numbers, ignoring skeleton pictures, other resources and later rows', () => {
    timing(2400, 60);
    resources([
      { initiatorType: 'script', responseEnd: 10 },
      { initiatorType: 'xmlhttprequest', responseEnd: 2900.4 },
      { initiatorType: 'fetch', responseEnd: 2839.2 },
    ]);
    const ends: Record<string, number> = {
      'a.jpg': 3753.4,
      'b.jpg': 4011.2,
      'skeleton.jpg': 9999,
      'later.jpg': 8888,
    };
    vi.spyOn(performance, 'getEntriesByName').mockImplementation(
      (name) => [{ responseEnd: ends[name] }] as unknown as PerformanceEntry[],
    );
    document.body.innerHTML = `<div data-testid="home">
      <div data-testid="row-skeleton"><div class="card card-skeleton"></div></div>
      <div data-testid="row-a"><div class="card"></div><div class="card"></div><div class="card card-skeleton"></div></div>
      <div data-testid="row-b"><div class="card"></div></div>
    </div>`;
    const [skeletonRow, rowA, rowB]: Dom[] = Array.from(
      document.querySelectorAll('[data-testid^="row-"]'),
    );
    skeletonRow.querySelector('.card')!.appendChild(picture('skeleton.jpg'));
    const cards = rowA.querySelectorAll('.card');
    cards[0].appendChild(picture('a.jpg'));
    cards[1].appendChild(picture('b.jpg'));
    cards[2].appendChild(picture('skeleton.jpg'));
    rowB.querySelector('.card')!.appendChild(picture('later.jpg'));
    expect(page(READ_LAUNCH_EXPRESSION)).toEqual({ scriptMs: 2340, dataMs: 2839, homeMs: 4011 });
  });

  it('counts an answer to an XMLHttpRequest on its own', () => {
    timing(1000, 0);
    resources([
      { initiatorType: 'script', responseEnd: 10 },
      { initiatorType: 'xmlhttprequest', responseEnd: 3000.2 },
    ]);
    expect((page(READ_LAUNCH_EXPRESSION) as { dataMs: number }).dataMs).toBe(3000);
  });

  it('gives null for the answer and the pictures when there are none', () => {
    timing(1000, 0);
    resources([{ initiatorType: 'img', responseEnd: 10 }]);
    vi.spyOn(performance, 'getEntriesByName').mockReturnValue([]);
    document.body.innerHTML =
      '<div data-testid="home"><div data-testid="row-a"><div class="card"><img></div></div></div>';
    expect(page(READ_LAUNCH_EXPRESSION)).toEqual({ scriptMs: 1000, dataMs: null, homeMs: null });
  });
});

describe('focusing a card', () => {
  beforeEach(() => {
    useFakeClock();
    install();
  });
  afterEach(tearDown);

  it('presses Down until a card has the focus, 500 ms apart', async () => {
    const app = startApp({ downsToCard: 3 });
    const started = performance.now();
    expect(await drive(FOCUS_CARD_EXPRESSION)).toEqual({});
    expect(app.log.filter((e) => e === 'down:40')).toHaveLength(3);
    expect(app.log.filter((e) => e === 'up:40')).toHaveLength(3);
    // Three presses of 60 ms, each followed by 500 ms.
    withinDrive(performance.now() - started, 3 * 560);
  });

  it('sends no key when a card already has the focus', async () => {
    const app = startApp({ downsToCard: 0 });
    focusCard();
    expect(await drive(FOCUS_CARD_EXPRESSION)).toEqual({});
    expect(app.log).toEqual([]);
  });

  it('does not take a skeleton card for a real one', async () => {
    startApp({ downsToCard: Infinity });
    document.body.innerHTML =
      '<div data-testid="home"><button class="card card-skeleton" id="s"></button></div>';
    document.getElementById('s')!.focus();
    expect(await drive(FOCUS_CARD_EXPRESSION)).toEqual({ failed: true, screen: ['home'] });
  });

  it('fails after six presses and names what is on screen', async () => {
    const app = startApp({ downsToCard: Infinity });
    expect(await drive(FOCUS_CARD_EXPRESSION)).toEqual({ failed: true, screen: ['home'] });
    expect(app.log.filter((e) => e === 'down:40')).toHaveLength(6);
  });
});

describe('opening a card', () => {
  beforeEach(() => {
    useFakeClock();
    install();
  });
  afterEach(tearDown);

  it('measures from OK to the primary button having the focus', async () => {
    const app = startApp({ downsToCard: 0 });
    focusCard();
    const result = await drive<{ openMs: number }>(OPEN_EXPRESSION);
    // 60 ms to the keyup that opens the card, then the app's 513 ms.
    withinFrame(result.openMs, 573);
    expect(app.log).toEqual(['down:13', 'up:13']);
  });

  it('has no openMs when a player shows up instead, and returns the page time of the OK', async () => {
    startApp({ downsToCard: 0, playsAtOnce: true });
    focusCard();
    // Not 0, so that a startedAt that is simply zero is told from the page time of the OK.
    await vi.advanceTimersByTimeAsync(1234);
    const before = performance.now();
    const result = await drive<{ openMs: number | null; startedAt: number }>(OPEN_EXPRESSION);
    expect(result.openMs).toBeNull();
    expect(result.startedAt).toBe(before);
  });

  it('counts a loading player as a player', async () => {
    startApp({ downsToCard: 0, openMs: NEVER });
    focusCard();
    document.body.insertAdjacentHTML('beforeend', '<div data-testid="player-loading"></div>');
    expect((await drive<{ openMs: number | null }>(OPEN_EXPRESSION)).openMs).toBeNull();
  });

  it('fails after 15 s and names what is on screen', async () => {
    startApp({ downsToCard: 0, openMs: NEVER });
    focusCard();
    document.body.insertAdjacentHTML('beforeend', '<div data-testid="detail-skeleton"></div>');
    const started = performance.now();
    expect(await drive(OPEN_EXPRESSION)).toEqual({
      failed: true,
      screen: ['home', 'detail-skeleton'],
    });
    withinDrive(performance.now() - started, 15_000);
  });
});

describe('starting playback', () => {
  beforeEach(() => {
    useFakeClock();
    install();
  });
  afterEach(tearDown);

  it('counts from the OK on the primary button when nothing is asked', async () => {
    const app = startApp({ startView: 'detail' });
    const result = await drive(playExpression(null));
    // 60 ms to the keyup, 71 ms to the start, then the events of the fake player.
    expect(result).toEqual({
      playMs: 131 + 4296,
      sourceMs: 131 + 1880,
      metadataMs: 131 + 4279,
      delivery: 'direct',
      width: 1920,
      height: 1080,
      resumed: false,
    });
    expect(app.log).toEqual(['down:13', 'up:13']);
  });

  it('answers the resume dialog 400 ms after it showed and counts from the answer', async () => {
    const app = startApp({ startView: 'detail', resume: 'dialog' });
    const result = await drive(playExpression(null));
    expect(result).toMatchObject({
      resumed: true,
      playMs: 60 + 4296,
      sourceMs: 60 + 1880,
      metadataMs: 60 + 4279,
    });
    expect(app.okUps).toHaveLength(2);
    // The dialog shows 71 ms after the first keyup; the answer waits 400 ms for it.
    expect(app.okUps[1]! - app.okUps[0]!).toBeGreaterThanOrEqual(71 + 400 + 60);
  });

  it('answers the resume prompt of the player the same way', async () => {
    const app = startApp({ startView: 'detail', resume: 'prompt' });
    const result = await drive(playExpression(null));
    expect(result).toMatchObject({ resumed: true, playMs: 60 + 4296 });
    expect(app.okUps).toHaveLength(2);
  });

  it('answers the prompt of a card that plays at once and counts from the answer', async () => {
    const app = startApp({ downsToCard: 0, playsAtOnce: true, resume: 'prompt' });
    focusCard();
    const opened = await drive<{ startedAt: number }>(OPEN_EXPRESSION);
    const result = await drive(playExpression(opened.startedAt));
    expect(result).toMatchObject({ resumed: true, playMs: 60 + 4296 });
    expect(app.okUps).toHaveLength(2);
  });

  it('counts from the card’s OK when the card plays at once and nothing is asked', async () => {
    const app = startApp({ downsToCard: 0, playsAtOnce: true });
    focusCard();
    const opened = await drive<{ startedAt: number }>(OPEN_EXPRESSION);
    const result = await drive(playExpression(opened.startedAt));
    // 60 ms to the keyup, 513 ms to the player, then the events of the fake player.
    expect(result).toMatchObject({ resumed: false, playMs: 573 + 4296, sourceMs: 573 + 1880 });
    expect(app.okUps).toHaveLength(1);
  });

  it('reports direct play for an address that only contains blob:', async () => {
    startApp({ startView: 'detail', src: 'http://h/x?u=blob:1' });
    expect((await drive(playExpression(null))).delivery).toBe('direct');
  });

  it('measures sourceMs from the restarted clock, not from a loadstart before the answer', async () => {
    startApp({ startView: 'detail', resume: 'dialog', loadBeforeAnswer: true });
    expect((await drive(playExpression(null))).sourceMs).toBe(60 + 1880);
  });

  it('takes the first loadstart, loadedmetadata and playing when each comes twice', async () => {
    startApp({ startView: 'detail', repeatEvents: true });
    expect(await drive(playExpression(null))).toMatchObject({
      playMs: 131 + 4296,
      sourceMs: 131 + 1880,
      metadataMs: 131 + 4279,
    });
  });

  it('presses keys as keyCode events that reach window from the focused element', async () => {
    startApp({ startView: 'detail' });
    const seen: { type: string; keyCode: number; id: string }[] = [];
    const onKey = (e: { type: string; keyCode: number; target: { id: string } }) =>
      seen.push({ type: e.type, keyCode: e.keyCode, id: e.target.id });
    (document.defaultView as Dom).addEventListener('keydown', onKey);
    (document.defaultView as Dom).addEventListener('keyup', onKey);
    cleanups.push(() => {
      (document.defaultView as Dom).removeEventListener('keydown', onKey);
      (document.defaultView as Dom).removeEventListener('keyup', onKey);
    });
    await drive(playExpression(null));
    expect(seen).toEqual([
      { type: 'keydown', keyCode: 13, id: 'primary' },
      { type: 'keyup', keyCode: 13, id: 'primary' },
    ]);
  });

  it('reports HLS for a blob source', async () => {
    startApp({ startView: 'detail', hls: true });
    expect((await drive(playExpression(null))).delivery).toBe('hls');
  });

  it('fails after 30 s when playing never starts and names the player', async () => {
    startApp({ startView: 'detail', neverPlays: true });
    const started = performance.now();
    expect(await drive(playExpression(null))).toEqual({ failed: true, screen: ['player'] });
    // The 30 s count from the OK, after the 2 s the helper looked for a dialog.
    withinDrive(performance.now() - started, 30_000);
  });

  it('ignores the events of a video that is not the player', async () => {
    startApp({ startView: 'detail', strayVideo: true });
    expect((await drive(playExpression(null))).playMs).toBe(131 + 4296);
  });

  it('answers a dialog that shows up to two seconds after the OK', async () => {
    startApp({ startView: 'detail', resume: 'dialog', dialogMs: 1800 });
    expect((await drive(playExpression(null))).resumed).toBe(true);
  });

  it('does not answer a dialog that shows later than that', async () => {
    startApp({ startView: 'detail', resume: 'dialog', dialogMs: 2500 });
    expect(await drive(playExpression(null))).toEqual({
      failed: true,
      screen: ['detail', 'resume-dialog'],
    });
  });

  it('has null for loadstart and loadedmetadata that never came', async () => {
    startApp({ startView: 'detail', noLoadEvents: true });
    const result = await drive(playExpression(null));
    expect(result).toMatchObject({ playMs: 131 + 4296, sourceMs: null, metadataMs: null });
  });
});

describe('seeking', () => {
  beforeEach(() => {
    useFakeClock();
    install();
  });
  afterEach(tearDown);

  it('waits 4 s, shows the bar with the first Right and seeks with the second', async () => {
    const app = startApp({ startView: 'player' });
    void page(SEEK_EXPRESSION);
    await vi.advanceTimersByTimeAsync(3999);
    expect(app.log).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(app.log).toEqual(['down:39']);
    // The scrubber has the focus 60 ms later; the second press comes after 700 ms.
    await vi.advanceTimersByTimeAsync(60 + 699);
    expect(app.log).toEqual(['down:39', 'up:39']);
    await vi.advanceTimersByTimeAsync(1);
    expect(app.log).toEqual(['down:39', 'up:39', 'down:39']);
    await vi.advanceTimersByTimeAsync(60);
    expect(app.log).toEqual(['down:39', 'up:39', 'down:39', 'up:39']);
  });

  it('measures the seek and the moment playback goes on in the same element', async () => {
    startApp({ startView: 'player' });
    const result = await drive<{
      seek: { seekedMs: number; resumedMs: number; reloaded: boolean };
    }>(SEEK_EXPRESSION);
    // keyup 60 ms, commit 200 ms later, the seek lands 520 ms after that, the picture moves on 300 ms later.
    expect(result.seek.seekedMs).toBe(60 + 200 + 520);
    withinFrame(result.seek.resumedMs, 60 + 200 + 520 + 300);
    expect(result.seek.reloaded).toBe(false);
  });

  it('counts the moment playback goes on although no playing event follows inside the buffer', async () => {
    startApp({ startView: 'player', seekMode: 'buffered' });
    const result = await drive<{
      seek: { seekedMs: number; resumedMs: number; reloaded: boolean };
    }>(SEEK_EXPRESSION);
    withinFrame(result.seek.resumedMs, 1080);
    expect(result.seek.reloaded).toBe(false);
  });

  it('takes loadstart of a new element for the landing and follows the new element', async () => {
    startApp({ startView: 'player', seekMode: 'reload' });
    const result = await drive<{
      seek: { seekedMs: number; resumedMs: number; reloaded: boolean };
    }>(SEEK_EXPRESSION);
    // The new stream's loadstart 300 ms after the commit; it is ready after 700 ms but its time
    // has not advanced before 900 ms.
    expect(result.seek.seekedMs).toBe(60 + 200 + 300);
    withinFrame(result.seek.resumedMs, 60 + 200 + 300 + 900);
    expect(result.seek.reloaded).toBe(true);
  });

  it('counts playback as going on at readyState 3', async () => {
    startApp({ startView: 'player', readyState: 3 });
    const result = await drive<{ seek: { resumedMs: number } }>(SEEK_EXPRESSION);
    withinFrame(result.seek.resumedMs, 60 + 200 + 520 + 300);
  });

  it.each(['readyState', 'paused', 'seeking'] as const)(
    'does not count playback as going on while %s says it is not',
    async (afterSeek) => {
      startApp({ startView: 'player', afterSeek });
      const result = await drive<{ seek: { resumedMs: number } }>(SEEK_EXPRESSION);
      // The time advances 300 ms after the seek landed, the property is right 600 ms later.
      withinFrame(result.seek.resumedMs, 60 + 200 + 520 + 300 + 600);
    },
  );

  it('does not measure a seek when the scrubber did not get the focus', async () => {
    const app = startApp({ startView: 'player', scrubber: false });
    expect(await drive(SEEK_EXPRESSION)).toEqual({ seek: null, reason: SEEK_REASON });
    expect(app.log.filter((e) => e === 'down:39')).toHaveLength(1);
  });

  it('fails after 20 s when the seek never lands and names the player', async () => {
    startApp({ startView: 'player', neverSeeks: true });
    const started = performance.now();
    expect(await drive(SEEK_EXPRESSION)).toEqual({ failed: true, screen: ['player'] });
    withinDrive(performance.now() - started, 4000 + 60 + 700 + 20_000);
  });

  it('fails when playback does not go on after the seek', async () => {
    startApp({ startView: 'player', neverResumes: true });
    const started = performance.now();
    expect(await drive(SEEK_EXPRESSION)).toEqual({ failed: true, screen: ['player'] });
    // One deadline of 20 s counts from the second press.
    withinDrive(performance.now() - started, 4000 + 60 + 700 + 20_000);
  });
});

describe('going back to Home', () => {
  beforeEach(() => {
    useFakeClock();
    install();
  });
  afterEach(tearDown);

  it('leaves the player, then the title page, then waits 3 s', async () => {
    const app = startApp({ startView: 'player' });
    const started = performance.now();
    expect(await drive(BACK_EXPRESSION)).toBe(true);
    expect(app.backs).toEqual(['player', 'detail']);
    expect(app.view()).toBe('home');
    // Back, 700 ms; Back; 3 s.
    withinDrive(performance.now() - started, 60 + 700 + 60 + 3000);
  });

  it('presses Back at most five times while a player stays', async () => {
    const app = startApp({ startView: 'player', stuckPlayer: true });
    await drive(BACK_EXPRESSION);
    expect(app.backs).toEqual(['player', 'player', 'player', 'player', 'player']);
  });

  it('counts a loading player as a player', async () => {
    const app = startApp();
    document.body.innerHTML = '<div data-testid="player-loading"></div>';
    await drive(BACK_EXPRESSION);
    expect(app.backs).toHaveLength(5);
  });

  it('presses Back once on a title page', async () => {
    const app = startApp({ startView: 'detail' });
    await drive(BACK_EXPRESSION);
    expect(app.backs).toEqual(['detail']);
  });

  it('presses Back on a title page that is still loading', async () => {
    const app = startApp({ startView: 'detail' });
    document.body.innerHTML = '<div data-testid="detail-skeleton"></div>';
    await drive(BACK_EXPRESSION);
    expect(app.backs).toEqual(['detail']);
  });

  it('never presses Back on Home, which would open the exit dialog', async () => {
    const app = startApp();
    await drive(BACK_EXPRESSION);
    expect(app.log).toEqual([]);
  });

  it('does not press Back on a title page while Home is shown', async () => {
    const app = startApp({ startView: 'detail', homeMounted: true });
    await drive(BACK_EXPRESSION);
    expect(app.log).toEqual([]);
  });
});

// ---- The pass ----

describe('runPass', () => {
  // `results` replaces the result of single steps; every step records its call.
  const tvWith = (results: Record<string, unknown> = {}) => {
    const calls: string[] = [];
    const defaults: Record<string, unknown> = {
      launch: { scriptMs: 1, dataMs: 2, homeMs: 3 },
      focusCard: {},
      open: { openMs: 500, startedAt: 7 },
      play: {
        playMs: 4000,
        sourceMs: 1000,
        metadataMs: 3000,
        delivery: 'hls',
        width: 1920,
        height: 1080,
        resumed: true,
      },
      seek: { seek: { seekedMs: 800, resumedMs: 1000, reloaded: false } },
      back: true,
    };
    const step = (name: string) => (arg?: unknown) => {
      calls.push(arg === undefined ? name : `${name}(${String(arg)})`);
      return Promise.resolve({ ...defaults, ...results }[name]);
    };
    const tv = {
      launch: step('launch'),
      focusCard: step('focusCard'),
      open: step('open'),
      play: step('play'),
      seek: step('seek'),
      back: step('back'),
    };
    return { tv, calls };
  };

  it('runs the steps in order with a launch first and goes back at the end', async () => {
    const { tv, calls } = tvWith();
    const pass = await runPass(tv, { launch: true });
    expect(calls).toEqual(['launch', 'focusCard', 'open', 'play(null)', 'seek', 'back']);
    expect(pass).toEqual({
      launch: { scriptMs: 1, dataMs: 2, homeMs: 3 },
      open: { openMs: 500 },
      play: expect.objectContaining({ playMs: 4000, delivery: 'hls', resumed: true }),
      seek: { seekedMs: 800, resumedMs: 1000, reloaded: false },
      seekReason: null,
      failure: null,
    });
  });

  it('skips the launch with launch: false', async () => {
    const { tv, calls } = tvWith();
    const pass = await runPass(tv, { launch: false });
    expect(calls[0]).toBe('focusCard');
    expect(pass.launch).toBeNull();
  });

  it('hands the page time of the OK to the play step when the card plays at once', async () => {
    const { tv, calls } = tvWith({ open: { openMs: null, startedAt: 7 } });
    const pass = await runPass(tv, { launch: false });
    expect(calls).toContain('play(7)');
    expect(pass.open).toEqual({ openMs: null });
  });

  it('records the reason when the seek was not measured', async () => {
    const { tv } = tvWith({ seek: { seek: null, reason: SEEK_REASON } });
    const pass = await runPass(tv, { launch: false });
    expect(pass.seek).toBeNull();
    expect(pass.seekReason).toBe(SEEK_REASON);
    expect(pass.failure).toBeNull();
  });

  it.each([
    ['focus', 'focusCard', ['focusCard', 'back']],
    ['open', 'open', ['focusCard', 'open', 'back']],
    ['play', 'play', ['focusCard', 'open', 'play(null)', 'back']],
    ['seek', 'seek', ['focusCard', 'open', 'play(null)', 'seek', 'back']],
  ])('stops at a failing %s step, names it and still goes back', async (step, key, expected) => {
    const { tv, calls } = tvWith({ [key]: { failed: true, screen: ['player-loading'] } });
    const pass = await runPass(tv, { launch: false });
    expect(calls).toEqual(expected);
    expect(pass.failure).toEqual({ step, screen: ['player-loading'] });
  });

  it('runs the passes and stops after the first one that failed', async () => {
    const { tv, calls } = tvWith({ focusCard: { failed: true, screen: ['home'] } });
    const passes = await runTimes({ tv, passes: 4, launch: false });
    expect(passes).toHaveLength(1);
    expect(calls).toEqual(['focusCard', 'back']);
    expect(passes[0]!.failure).toEqual({ step: 'focus', screen: ['home'] });
  });

  it('runs all passes when none fails', async () => {
    const { tv, calls } = tvWith();
    expect(await runTimes({ tv, passes: 3, launch: true })).toHaveLength(3);
    expect(calls.filter((c) => c === 'launch')).toHaveLength(3);
  });
});

// ---- Summary, comparison, result file ----

const pass = (over: Record<string, unknown> = {}) => ({
  launch: { scriptMs: 2000, dataMs: 2500, homeMs: 3500 },
  open: { openMs: 500 },
  play: {
    playMs: 4000,
    sourceMs: 1000,
    metadataMs: 3500,
    delivery: 'hls',
    width: 1920,
    height: 1080,
    resumed: false,
  },
  seek: { seekedMs: 800, resumedMs: 1000, reloaded: false },
  seekReason: null,
  failure: null,
  ...over,
});

describe('summarizeTimes', () => {
  it('gives the median and the range per metric and the delivery of each pass', () => {
    const summary = summarizeTimes([
      pass({ play: { ...pass().play, playMs: 3000, delivery: 'direct' } }),
      pass({ play: { ...pass().play, playMs: 5000 } }),
      pass({ play: { ...pass().play, playMs: 4000 } }),
    ]);
    const play = summary.metrics.find((m) => m.name === 'playMs');
    expect(play).toEqual({ name: 'playMs', count: 3, median: 4000, min: 3000, max: 5000 });
    expect(summary.metrics.map((m) => m.name)).toEqual([
      'scriptMs',
      'dataMs',
      'homeMs',
      'openMs',
      'sourceMs',
      'playMs',
      'seekedMs',
      'resumedMs',
    ]);
    expect(summary.deliveries).toEqual(['direct', 'hls', 'hls']);
    expect(summary.total).toBe(3);
  });

  it('leaves null passes out of a median and counts the others', () => {
    const summary = summarizeTimes([
      pass({ open: { openMs: null } }),
      pass({ open: { openMs: 400 } }),
      pass({ open: { openMs: 600 } }),
    ]);
    expect(summary.metrics.find((m) => m.name === 'openMs')).toMatchObject({
      count: 2,
      median: 500,
      min: 400,
      max: 600,
    });
  });

  it('has no median for a metric that is null in every pass, and reads missing steps as null', () => {
    const summary = summarizeTimes([
      pass({ seek: null, seekReason: SEEK_REASON }),
      pass({ launch: null, play: null, seek: null }),
    ]);
    expect(summary.metrics.find((m) => m.name === 'seekedMs')).toMatchObject({
      count: 0,
      median: null,
    });
    expect(summary.metrics.find((m) => m.name === 'scriptMs')).toMatchObject({
      count: 1,
      median: 2000,
    });
    expect(summary.deliveries).toEqual(['hls', null]);
  });
});

describe('formatSummary', () => {
  it('shows median and range, "-" for a metric without values and "n of m passes"', () => {
    const text = formatSummary(
      summarizeTimes([
        pass({ seek: null, play: { ...pass().play, playMs: 3000, delivery: 'direct' } }),
        pass({ open: { openMs: 700 }, seek: null }),
        pass({ launch: { scriptMs: 2200, dataMs: null, homeMs: 3500 }, seek: null }),
      ]),
    );
    const line = (name: string) => text.split('\n').find((l) => l.startsWith(name))!;
    expect(line('playMs')).toMatch(/4000 \[3000-4000\]\s*$/);
    expect(line('openMs')).toMatch(/500 \[500-700\]\s*$/);
    expect(line('scriptMs')).toMatch(/2000 \[2000-2200\]\s*$/);
    expect(line('dataMs')).toMatch(/2500\s+\(2 of 3 passes\)$/);
    expect(line('seekedMs')).toMatch(/seekedMs\s+-\s*$/);
    expect(text).toContain('Delivery: pass 1 direct, pass 2 hls, pass 3 hls');
    expect(text).toContain('over 3 passes');
  });

  it('says "pass" for one pass and "-" for a pass without playback', () => {
    const text = formatSummary(summarizeTimes([pass({ play: null })]));
    expect(text).toContain('over 1 pass (ms)');
    expect(text).toContain('Delivery: pass 1 -');
  });
});

describe('formatPass', () => {
  it('prints a line per step with its numbers', () => {
    const text = formatPass(pass({ play: { ...pass().play, resumed: true } }), 1);
    expect(text).toBe(
      [
        'Pass 2',
        '  launch  scriptMs 2000, dataMs 2500, homeMs 3500',
        '  open    openMs 500',
        '  play    playMs 4000, sourceMs 1000, metadataMs 3500, hls, 1920x1080, resumed',
        '  seek    seekedMs 800, resumedMs 1000, same stream',
      ].join('\n'),
    );
  });

  it('shows "-" for a null, the new stream, the reason and the failure', () => {
    const text = formatPass(
      pass({
        launch: null,
        open: { openMs: null },
        seek: null,
        seekReason: SEEK_REASON,
        failure: { step: 'seek', screen: ['player', 'resume-prompt'] },
      }),
      0,
    );
    expect(text).toContain('open    openMs -');
    expect(text).toContain(`seek    not measured: ${SEEK_REASON}`);
    expect(text).toContain('FAILED in step "seek": on screen: player, resume-prompt');
    expect(text).not.toContain('launch');
    expect(formatPass(pass({ seek: { seekedMs: 1, resumedMs: 2, reloaded: true } }), 0)).toContain(
      'new stream',
    );
  });

  it('describes a failure with nothing known on screen', () => {
    expect(describeFailure({ step: 'open', screen: [] })).toBe(
      'FAILED in step "open": on screen: none of the known screens',
    );
  });
});

describe('formatTimesComparison', () => {
  const run = (playMs: number, label = 'old') => ({
    tool: 'tv:times',
    label,
    passes: [pass({ play: { ...pass().play, playMs } })],
  });

  it('prints old median -> new median with the change in percent, per metric', () => {
    const text = formatTimesComparison(run(4000), run(3000, 'new'));
    expect(text).toContain('Compared with old');
    expect(text).toContain('playMs: 4000 -> 3000 (-25 %)');
    expect(text).toContain('openMs: 500 -> 500 (+0 %)');
  });

  it('names an old run without a label "the old run"', () => {
    const old = { tool: 'tv:times', passes: [pass()] };
    expect(formatTimesComparison(old, run(3000))).toContain('Compared with the old run');
  });

  it('shows "-" for a metric that is missing', () => {
    const old = { tool: 'tv:times', label: 'old', passes: [pass({ seek: null })] };
    expect(formatTimesComparison(old, run(3000))).toContain('seekedMs: - -> 800');
  });
});

describe('parseTimesResultFile', () => {
  it('accepts a tv:times result', () => {
    const text = JSON.stringify({ tool: 'tv:times', passes: [pass()] });
    expect(parseTimesResultFile(text).passes).toHaveLength(1);
  });

  it.each([
    ['not json', 'not valid JSON'],
    [JSON.stringify({ passes: [pass()] }), 'not a tv:times result'],
    [JSON.stringify({ tool: 'tv:times', passes: [] }), 'not a tv:times result'],
    [JSON.stringify({ tool: 'tv:times', passes: [null] }), 'not a tv:times result'],
    ['null', 'not a tv:times result'],
  ])('refuses %s', (text, message) => {
    expect(() => parseTimesResultFile(text)).toThrow(message);
  });
});

describe('the result file', () => {
  const info = {
    bundle: 'index-abc123.js',
    chrome: 120,
    window: { width: 1920, height: 1080, dpr: 1 },
  };
  const args = parseTimesArgs(['--label', 'x'], {});
  const build = (passes: unknown[], over: Record<string, unknown> = {}) =>
    buildTimesResult({
      label: 'x',
      date: '2026-12-20T10:00:00.000Z',
      info: { ...info, ...over },
      args,
      passes,
      checks: null,
    });

  it('holds the label, date, page info, options and every pass', () => {
    const parsed = JSON.parse(serializeTimesResult(build([pass()])));
    expect(parsed).toEqual({
      tool: 'tv:times',
      label: 'x',
      date: '2026-12-20T10:00:00.000Z',
      bundle: 'index-abc123.js',
      chrome: 120,
      window: info.window,
      options: { passes: 3, launch: true, waitSec: 60 },
      passes: [pass()],
    });
  });

  it('accepts the fixed words: reason, steps and screens', () => {
    const failing = pass({
      seek: null,
      seekReason: SEEK_REASON,
      failure: { step: 'play', screen: ['player', 'resume-dialog'] },
    });
    expect(() => serializeTimesResult(build([failing]))).not.toThrow();
  });

  it.each([
    [
      'a url as the delivery',
      { play: { ...pass().play, delivery: 'https://example.invalid/x' } },
      'passes.0.play.delivery',
    ],
    ['a title in the reason', { seekReason: 'Some Title' }, 'passes.0.seekReason'],
    [
      'an id on the screen',
      { failure: { step: 'open', screen: ['abc-123'] } },
      'passes.0.failure.screen.0',
    ],
    ['an unknown step', { failure: { step: 'rename', screen: [] } }, 'passes.0.failure.step'],
  ])('refuses %s and names only the place', (_name, over, place) => {
    let message = '';
    try {
      serializeTimesResult(build([pass(over)]));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toBe(`Refusing to write the result: free text at ${place}`);
  });

  it('refuses a bundle name that is not a plain file name', () => {
    expect(() =>
      serializeTimesResult(build([pass()], { bundle: 'https://example.invalid/a.js' })),
    ).toThrow('bundle name');
  });

  it('accepts a result without a bundle name', () => {
    expect(() => serializeTimesResult(build([pass()], { bundle: null }))).not.toThrow();
  });
});

// ---- Budgets ----

const BUDGET_FILE = JSON.stringify({
  device: 'test TV',
  measured: '2026-12-20',
  scriptMs: 3400,
  dataMs: 4900,
  homeMs: 6700,
  openMs: 700,
  playMs: 3200,
  seekedMs: 1400,
  resumedMs: 3800,
});
// No hlsPlayMs: the file may lack it.
const budgetSet = () => parseBudgetsFile(BUDGET_FILE, 'b.json', TIMES_BUDGETS);
const check = (passes: unknown[], set = budgetSet()) => checkBudgets(budgetMedians(passes), set);
const withBudgetFile = (change: (data: Record<string, unknown>) => void) => {
  const data = JSON.parse(BUDGET_FILE) as Record<string, unknown>;
  change(data);
  return JSON.stringify(data);
};
// A pass that is within every budget and counts for the first-frame budget.
const goodPass = (over: Record<string, unknown> = {}) =>
  pass({
    launch: { scriptMs: 3000, dataMs: 4000, homeMs: 6000 },
    open: { openMs: 600 },
    play: { ...pass().play, playMs: 3000, delivery: 'direct', resumed: true },
    seek: { seekedMs: 1000, resumedMs: 3000, reloaded: false },
    ...over,
  });
const verdictOf = (checks: ReturnType<typeof checkBudgets>, name: string) =>
  checks.find((c: { name: string }) => c.name === name)!;

describe('parseBudgetsFile', () => {
  it('reads the device, the date and the budgets, without the optional one', () => {
    expect(budgetSet()).toMatchObject({
      device: 'test TV',
      measured: '2026-12-20',
      budgets: {
        scriptMs: 3400,
        dataMs: 4900,
        homeMs: 6700,
        openMs: 700,
        playMs: 3200,
        seekedMs: 1400,
        resumedMs: 3800,
      },
    });
  });

  it('accepts a budget of 0', () => {
    const text = withBudgetFile((d) => (d.openMs = 0));
    expect(parseBudgetsFile(text, 'b.json', TIMES_BUDGETS).budgets.openMs).toBe(0);
  });

  it.each([
    ['malformed JSON', '{ nope', 'not valid JSON'],
    ['null', 'null', 'not a JSON object'],
    ['an array', '[]', 'not a JSON object'],
    ['a text budget', withBudgetFile((d) => (d.openMs = '700')), '"openMs" must be a number'],
    ['a null budget', withBudgetFile((d) => (d.openMs = null)), '"openMs" must be a number'],
    ['a negative budget', withBudgetFile((d) => (d.openMs = -1)), '"openMs" must be a number'],
    [
      'an infinite budget',
      withBudgetFile(() => undefined).replace('"openMs":700', '"openMs":1e999'),
      '"openMs" must be a number',
    ],
    ['an unknown key', withBudgetFile((d) => (d.openMss = 5)), 'unknown key "openMss"'],
    ['a value without budget', withBudgetFile((d) => (d.sourceMs = 5)), 'unknown key "sourceMs"'],
    ['a missing budget', withBudgetFile((d) => delete d.seekedMs), 'missing key "seekedMs"'],
    ['a missing device', withBudgetFile((d) => delete d.device), 'missing key "device"'],
    ['a device that is no text', withBudgetFile((d) => (d.device = 5)), '"device" must be a text'],
    [
      'a date that is no text',
      withBudgetFile((d) => (d.measured = 5)),
      '"measured" must be a text',
    ],
  ])('refuses %s and names the file', (_name, text, problem) => {
    expect(() => parseBudgetsFile(text, 'my-budgets.json', TIMES_BUDGETS)).toThrow(
      `Budgets file my-budgets.json: ${problem}`,
    );
  });
});

describe('loadBudgets', () => {
  it.each([TIMES_BUDGETS, MEASURE_BUDGETS])('accepts the shipped $file', (spec) => {
    expect(loadBudgets({ checkBudgets: true, budgets: null }, spec)).toMatchObject({ spec });
  });

  it.each(['tv-times.mjs', 'tv-measure.mjs'])(
    'makes %s exit 2 before it reaches for the TV when the file of --budgets is missing',
    (script) => {
      const result = runTvScript(script, ['--label', 'a', '--budgets', 'x/missing.json']);
      expect(result.stderr).toContain('Budgets file x/missing.json: cannot be read (ENOENT)');
      expect(result.status).toBe(2);
    },
  );

  it('reads nothing with --no-budgets', () => {
    expect(loadBudgets({ checkBudgets: false, budgets: null }, TIMES_BUDGETS)).toBeNull();
  });
});

describe('checkBudgets', () => {
  it('says ok under the budget and exactly at it', () => {
    const checks = check([
      goodPass({ open: { openMs: 700 }, launch: { scriptMs: 3399, dataMs: 1, homeMs: 1 } }),
    ]);
    expect(verdictOf(checks, 'openMs')).toMatchObject({
      verdict: 'ok',
      median: 700,
      missedBy: null,
    });
    expect(verdictOf(checks, 'scriptMs')).toMatchObject({ verdict: 'ok', median: 3399 });
    expect(checks.map((c: { name: string }) => c.name)).toEqual(TIMES_BUDGETS.keys);
  });

  it('says over by the excess, rounded up, once the median passes the budget', () => {
    const checks = check([
      goodPass({ open: { openMs: 701 } }),
      goodPass({ launch: { scriptMs: 3500.5, dataMs: 1, homeMs: 1 } }),
    ]);
    expect(verdictOf(checks, 'openMs')).toMatchObject({
      verdict: 'ok',
      median: 650.5,
    });
    const over = check([goodPass({ open: { openMs: 900 } }), goodPass({ open: { openMs: 901 } })]);
    expect(verdictOf(over, 'openMs')).toMatchObject({
      verdict: 'over',
      median: 900.5,
      budget: 700,
      missedBy: 201,
    });
  });

  it.each([
    [0.4, 700.2, 700.6],
    [0.5, 700, 701],
  ])('rounds an excess of %s ms up to 1, in the check and in the table', (_excess, a, b) => {
    const checks = check([goodPass({ open: { openMs: a } }), goodPass({ open: { openMs: b } })]);
    expect(verdictOf(checks, 'openMs').missedBy).toBe(1);
    const table = formatBudgetTable(checks, budgetSet());
    expect(table).toMatch(/openMs\s+700\.[45]\s+700\s+over by 1 ms/);
  });

  it('holds the median, not a single pass, against the budget', () => {
    const checks = check([
      goodPass({ open: { openMs: 5000 } }),
      goodPass({ open: { openMs: 500 } }),
      goodPass({ open: { openMs: 600 } }),
    ]);
    expect(verdictOf(checks, 'openMs')).toMatchObject({ verdict: 'ok', median: 600 });
  });

  it('reports a value that no pass measured as not measured, never over', () => {
    const checks = check([
      goodPass({ open: { openMs: null }, seek: null, seekReason: SEEK_REASON }),
    ]);
    expect(verdictOf(checks, 'openMs')).toMatchObject({
      verdict: 'not measured',
      median: null,
      missedBy: null,
    });
    expect(verdictOf(checks, 'seekedMs').verdict).toBe('not measured');
    expect(verdictOf(checks, 'resumedMs').verdict).toBe('not measured');
  });

  it('holds the first frame of a resumed start against the budget of its delivery', () => {
    const set = { ...budgetSet(), budgets: { ...budgetSet().budgets, hlsPlayMs: 5000 } };
    const play = { ...goodPass().play, playMs: 6000 };
    const passes = (over: Record<string, unknown>) => [goodPass({ play: { ...play, ...over } })];

    const direct = check(passes({ delivery: 'direct' }), set);
    expect(verdictOf(direct, 'playMs')).toMatchObject({ verdict: 'over', missedBy: 2800 });
    expect(verdictOf(direct, 'hlsPlayMs').verdict).toBe('not measured');

    const hls = check(passes({ delivery: 'hls' }), set);
    expect(verdictOf(hls, 'hlsPlayMs')).toMatchObject({ verdict: 'over', missedBy: 1000 });
    expect(verdictOf(hls, 'playMs').verdict).toBe('not measured');

    const fresh = check(passes({ delivery: 'hls', resumed: false }), set);
    expect(verdictOf(fresh, 'hlsPlayMs').verdict).toBe('not measured');
  });

  it('reports a measured value without a budget as not measured, with its median', () => {
    const checks = check([goodPass({ play: { ...goodPass().play, delivery: 'hls' } })]);
    expect(verdictOf(checks, 'hlsPlayMs')).toMatchObject({ verdict: 'not measured', median: 3000 });
    expect(formatBudgetTable(checks, budgetSet())).toMatch(/hlsPlayMs\s+3000\s+-\s+not measured/);
    expect(exitCodeOf({ failed: false, checks })).toBe(0);
  });

  it('reads a pass without a play step as not measured', () => {
    const checks = check([goodPass({ play: null })]);
    expect(verdictOf(checks, 'playMs').verdict).toBe('not measured');
  });
});

describe('formatBudgetTable', () => {
  it('shows value, median, budget and the verdict, and the device and date', () => {
    const checks = check([
      goodPass({ open: { openMs: 900 }, seek: null, seekReason: SEEK_REASON }),
    ]);
    const lines = formatBudgetTable(checks, budgetSet()).split('\n');
    expect(lines[0]).toBe('Budgets (ms; test TV, measured 2026-12-20)');
    expect(lines[1]!.split(/\s+/)).toEqual(['value', 'median', 'budget', 'verdict']);
    const row = (name: string) => lines.find((l) => l.startsWith(name))!.split(/\s+/);
    expect(row('scriptMs')).toEqual(['scriptMs', '3000', '3400', 'ok']);
    expect(row('openMs').join(' ')).toBe('openMs 900 700 over by 200 ms');
    expect(row('seekedMs').join(' ')).toBe('seekedMs - 1400 not measured');
    expect(lines).toHaveLength(2 + TIMES_BUDGETS.keys.length);
  });
});

describe('exitCodeOf', () => {
  const over = () => check([goodPass({ open: { openMs: 9000 } })]);
  const fine = () => check([goodPass()]);

  it('is 0 when every median is within its budget', () => {
    expect(exitCodeOf({ failed: false, checks: fine() })).toBe(0);
  });

  it('is 3, different from the failure codes, when one median is over', () => {
    expect(EXIT_BUDGET_MISSED).toBe(3);
    expect(exitCodeOf({ failed: false, checks: over() })).toBe(3);
  });

  it('is not triggered by a value that was not measured', () => {
    const checks = check([goodPass({ open: { openMs: null } })]);
    expect(exitCodeOf({ failed: false, checks })).toBe(0);
  });

  it('is 1 for a failed run, over budget or not', () => {
    expect(exitCodeOf({ failed: true, checks: over() })).toBe(1);
    expect(exitCodeOf({ failed: true, checks: null })).toBe(1);
  });

  it('is 0 when the budgets are not checked', () => {
    expect(exitCodeOf({ failed: false, checks: null })).toBe(0);
  });
});

describe('the result file with budgets', () => {
  const info = {
    bundle: 'index-abc.js',
    chrome: 120,
    window: { width: 1920, height: 1080, dpr: 1 },
  };
  const args = parseTimesArgs(['--label', 'x'], {});
  const build = (checks: ReturnType<typeof checkBudgets> | null, passes = [goodPass()]) =>
    buildTimesResult({ label: 'x', date: 'd', info, args, passes, checks });

  it('records per value the budget and whether the median was within it', () => {
    const passes = [goodPass({ open: { openMs: 900 }, seek: null, seekReason: SEEK_REASON })];
    const parsed = JSON.parse(serializeTimesResult(build(check(passes), passes)));
    expect(parsed.budgets.openMs).toEqual({ budget: 700, withinBudget: false });
    expect(parsed.budgets.scriptMs).toEqual({ budget: 3400, withinBudget: true });
    expect(parsed.budgets.seekedMs).toEqual({ budget: 1400, withinBudget: null });
    expect(Object.keys(parsed.budgets)).toEqual(TIMES_BUDGETS.keys);
  });

  it('has no budgets field when the budgets were not checked', () => {
    expect(JSON.parse(serializeTimesResult(build(null)))).not.toHaveProperty('budgets');
    const without = buildTimesResult({
      label: 'x',
      date: 'd',
      info,
      args,
      passes: [goodPass()],
      checks: null,
    });
    expect(without).not.toHaveProperty('budgets');
  });

  it('is still read, and compared, when it comes from before the budgets', () => {
    const old = JSON.parse(
      serializeTimesResult(
        buildTimesResult({ label: 'old', date: 'd', info, args, passes: [pass()], checks: null }),
      ),
    );
    const parsed = parseTimesResultFile(JSON.stringify(old));
    expect(parsed.budgets).toBeUndefined();
    const fresh = JSON.parse(serializeTimesResult(build(check([goodPass()]))));
    expect(formatTimesComparison(parsed, fresh)).toContain('scriptMs:');
    expect(formatTimesComparison(fresh, parsed)).toContain('scriptMs:');
  });
});
