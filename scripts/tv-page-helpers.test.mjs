// Plain JavaScript: the tooling's TypeScript config has no DOM types, and adding them for this file
// would change how the e2e tests are checked.
import { readFileSync, readdirSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PLAYER_SCREENS } from './tv-deploy-snapshot-lib.mjs';
import { pageExpression } from './tv-run-lib.mjs';

/** The helpers as a run on the TV gets them: evaluated in the page, anew each time. */
const load = () =>
  (0, eval)(pageExpression('tv', readFileSync('scripts/tv-page-helpers.js', 'utf-8')));

function page(html, focus) {
  document.body.innerHTML = html;
  if (focus) document.querySelector(focus).focus();
}

/** Every key event the page gets, as "<type> <key code>", with "repeat" for a repeat. */
function watchKeys(onDown) {
  const seen = [];
  const listener = (e) => {
    seen.push(`${e.type} ${e.keyCode}${e.repeat ? ' repeat' : ''}`);
    if (e.type === 'keydown') onDown?.(e.keyCode);
  };
  // In the capture phase: the app's navigation lets no repeat of OK through to the bubble phase.
  window.addEventListener('keydown', listener, true);
  window.addEventListener('keyup', listener, true);
  cleanups.push(() => {
    window.removeEventListener('keydown', listener, true);
    window.removeEventListener('keyup', listener, true);
  });
  return seen;
}
const cleanups = [];

afterEach(() => {
  vi.useRealTimers();
  cleanups.splice(0).forEach((cleanup) => cleanup());
  load().recordOff();
  document.body.innerHTML = '';
});

describe('maskKey', () => {
  it.each([
    ['card:home-1:movie-tmdb-603', 'card:#:movie-tmdb-#'],
    ['card:continue-watching:the-last-harvest', 'card:#:#'],
    ['card:row:movie-the-last-harvest', 'card:#:#'],
    ['gcard:library-4:series-tvdb-81189', 'gcard:#:series-tvdb-#'],
    ['season:3', 'season:#'],
    ['profile-0b7c1f5e-3a52-4a57-9f0e-1d2c3b4a5968', 'profile-#'],
    ['profile-play-back-time', 'profile-#'],
    ['server-https://media.example.test:8443', 'server-#:#:#'],
    ['server-remove-https://media.example.test', 'server-remove-#:#'],
    ['password-provider-acme', 'password-provider-#'],
    ['lib-dialog-value-genre-music', 'lib-dialog-value-#'],
    ['settings-library-movies', 'settings-library-#'],
    ['player-menu-subtitle-17', 'player-menu-subtitle-#'],
    ['the-last-harvest', '#'],
    ['12345', '#'],
    // The on-screen keyboards: a key of its own for each character.
    ['pin-4', 'pin-#'],
    ['osk:a', 'osk:#'],
    ['osk:7', 'osk:#'],
    ['osk:ß', 'osk:#'],
    // Only whole words count as known.
    ['row-homeland', 'row-#'],
    ['card-home123456789', 'card-#'],
    ['row-Home', 'row-#'],
    ['card:row:Die Zärtlichen', 'card:#:#'],
  ])('turns %s into %s', (key, masked) => {
    expect(load().maskKey(key)).toBe(masked);
  });

  it.each([
    'shell-tab-movies',
    'hero-play',
    'detail-watched',
    'profile-add',
    'server-connect',
    'player-menu-subtitle-off',
    'settings-libraries-all',
  ])('keeps %s, a key of the app itself', (key) => {
    expect(load().maskKey(key)).toBe(key);
  });
});

describe('screens', () => {
  it('lists the shell and the page inside it', () => {
    page('<div data-testid="home"></div><main data-testid="shell"></main>');
    expect(load().screens()).toEqual(['shell', 'home']);
  });

  it.each(PLAYER_SCREENS)('reports %s, which the app still draws', (id) => {
    page(`<div data-testid="${id}"></div>`);
    expect(load().screens()).toEqual([id]);
    // A renamed test id would let a deploy pass over an open player.
    const source = readdirSync('src/playback', { recursive: true, encoding: 'utf-8' })
      .filter((file) => file.endsWith('.tsx') && !file.includes('.test.'))
      .map((file) => readFileSync(`src/playback/${file}`, 'utf-8'))
      .join('\n');
    expect(source).toMatch(new RegExp(`(data-testid|testId)="${id}"`));
  });
});

describe('focus', () => {
  const CARD = '<button data-focus-key="card:home-1:movie-tmdb-603">The Last Harvest</button>';

  it('names the focused element with its ids masked and matches the real key', () => {
    page(CARD, 'button');
    const tv = load();
    expect(tv.focusKey()).toBe('card:#:movie-tmdb-#');
    expect(tv.focused('card:home-1:movie-tmdb-603')).toBe(true);
    expect(tv.focused('card:home-1')).toBe(false);
    expect(tv.focused(/^card:/)).toBe(true);
    expect(tv.focused(/^shell-/)).toBe(false);
  });

  it('falls back to the masked test id, then to the tag', () => {
    page('<button data-testid="row-the-last-harvest">x</button>', 'button');
    expect(load().focusKey()).toBe('row-#');
    page('<button>The Last Harvest</button>', 'button');
    expect(load().focusKey()).toBe('button');
    page('');
    expect(load().focusKey()).toBe('body');
  });
});

describe('state', () => {
  it('counts and names, without any text of the page', () => {
    page(
      `<main data-testid="shell"><div data-testid="home">
        <button data-focus-key="card:home-1:movie-tmdb-603">The Last Harvest</button>
        <button data-focus-key="gcard:4:the-last-harvest">The Last Harvest</button>
      </div></main><div role="dialog"></div><div role="menu"></div><div role="alertdialog"></div>`,
      'button',
    );
    expect(load().state()).toEqual({
      screens: ['shell', 'home'],
      focus: 'card:#:movie-tmdb-#',
      dialogs: 3,
      cards: 2,
      video: null,
    });
  });

  it('reads the video', () => {
    page('<div data-testid="player"><video></video></div>');
    const video = document.querySelector('video');
    video.currentTime = 12.4;
    expect(load().state()).toMatchObject({
      screens: ['player'],
      video: { paused: true, readyState: 0, seconds: 12 },
    });
  });
});

describe('keys', () => {
  it.each([
    ['left', 37],
    ['up', 38],
    ['right', 39],
    ['down', 40],
    ['enter', 13],
    ['back', 461],
  ])('taps %s on the focused element with the code of the remote', async (name, code) => {
    page('<button>x</button>', 'button');
    const targets = [];
    document.querySelector('button').addEventListener('keydown', (e) => targets.push(e.target));
    const seen = watchKeys();
    await load().tap(name, 0);
    expect(seen).toEqual([`keydown ${code}`, `keyup ${code}`]);
    expect(targets).toHaveLength(1);
  });

  it('rejects a key the remote does not have', async () => {
    await expect(load().tap('ok', 0)).rejects.toThrow('Unknown key "ok"');
  });

  it('holds a key with the repeats of the remote until the time is over', async () => {
    vi.useFakeTimers();
    const seen = watchKeys();
    const held = load().hold('enter', 750);
    await vi.advanceTimersByTimeAsync(499);
    expect(seen).toEqual(['keydown 13']);
    await vi.advanceTimersByTimeAsync(250);
    expect(seen).toEqual([
      'keydown 13',
      'keydown 13 repeat',
      'keydown 13 repeat',
      'keydown 13 repeat',
    ]);
    await vi.advanceTimersByTimeAsync(1);
    await held;
    expect(seen.slice(4)).toEqual(['keyup 13']);
  });

  it('taps until the condition is true, and no further than the limit', async () => {
    vi.useFakeTimers();
    let presses = 0;
    watchKeys(() => presses++);
    const reached = load().tapUntil('down', () => presses === 3);
    await vi.runAllTimersAsync();
    expect(await reached).toBe(true);
    expect(presses).toBe(3);
    const missed = load().tapUntil('down', () => false, 2);
    await vi.runAllTimersAsync();
    expect(await missed).toBe(false);
    expect(presses).toBe(5);
  });

  it('goes back until Home has the focus in the top bar', async () => {
    vi.useFakeTimers();
    page('<div data-testid="detail"></div>');
    const seen = watchKeys(() => {
      if (seen.length === 1)
        page(
          '<div data-testid="home"><button data-focus-key="card:1:2">x</button></div>',
          'button',
        );
      else
        page(
          '<div data-testid="home"><button data-focus-key="shell-tab-home">x</button></div>',
          'button',
        );
    });
    const home = load().toHome();
    await vi.runAllTimersAsync();
    expect(await home).toBe(true);
    expect(seen).toEqual(['keydown 461', 'keyup 461', 'keydown 461', 'keyup 461']);
  });
});

describe('waitFor', () => {
  it('goes on once the condition is true and rejects when it stays false', async () => {
    vi.useFakeTimers();
    let ready = false;
    const tv = load();
    const waiting = tv.waitFor(() => ready);
    setTimeout(() => (ready = true), 900);
    await vi.advanceTimersByTimeAsync(1000);
    await expect(waiting).resolves.toBeUndefined();
    const failing = expect(tv.waitFor(() => false, 500)).rejects.toThrow(
      'still false after 500 ms',
    );
    await vi.advanceTimersByTimeAsync(600);
    await failing;
  });
});

describe('the event recorder', () => {
  const press = (keyCode, repeat = false) =>
    window.dispatchEvent(new KeyboardEvent('keydown', { keyCode, repeat }));

  it('keeps recording between two runs and ends with recordOff', () => {
    load().recordOn();
    press(13);
    press(13, true);
    window.dispatchEvent(new MouseEvent('mousedown', { button: 0 }));
    expect(load().recordRead()).toEqual([
      expect.stringMatching(/^0 keydown k13 synthetic$/),
      expect.stringMatching(/^\d+ keydown k13 repeat synthetic$/),
      expect.stringMatching(/^\d+ mousedown b0 synthetic$/),
    ]);
    load().recordOff();
    expect(load().recordRead()).toBeNull();
  });

  it('starts anew and leaves no listener behind', () => {
    const add = vi.spyOn(window, 'addEventListener');
    const remove = vi.spyOn(window, 'removeEventListener');
    cleanups.push(() => vi.restoreAllMocks());
    load().recordOn();
    press(13);
    load().recordOn();
    press(40);
    expect(load().recordRead()).toEqual([expect.stringContaining('k40')]);
    load().recordOff();
    expect(add).toHaveBeenCalled();
    expect(remove.mock.calls).toEqual(add.mock.calls);
  });

  it('names the kind of pointer', () => {
    load().recordOn();
    window.dispatchEvent(Object.assign(new Event('pointercancel'), { pointerType: 'mouse' }));
    expect(load().recordRead()).toEqual(['0 pointercancel mouse synthetic']);
  });

  it.each([32, 48, 57, 65, 105, 111, 186, 190, 222, 229])(
    'does not tell which character key %i is',
    (keyCode) => {
      load().recordOn();
      press(keyCode);
      expect(load().recordRead()).toEqual(['0 keydown character synthetic']);
    },
  );

  it.each(['shiftKey', 'ctrlKey', 'altKey'])('nor with %s held', (modifier) => {
    load().recordOn();
    window.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 65, key: 'A', [modifier]: true }));
    expect(load().recordRead()).toEqual(['0 keydown character synthetic']);
  });

  it('records nothing of the element an event goes to', () => {
    page('<button data-focus-key="card:1:movie-tmdb-603">The Last Harvest</button>', 'button');
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    cleanups.push(() => vi.restoreAllMocks());
    load().recordOn();
    const button = document.querySelector('button');
    button.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, bubbles: true }));
    button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(load().recordRead()).toEqual(['0 keydown k13 synthetic', '0 click b0 synthetic']);
  });

  it.each([461, 1536, 415, 33])('tells key %i of the remote', (keyCode) => {
    load().recordOn();
    press(keyCode);
    expect(load().recordRead()).toEqual([`0 keydown k${keyCode} synthetic`]);
  });

  it('stops at 400 events', () => {
    load().recordOn();
    for (let i = 0; i < 401; i++) press(13);
    expect(load().recordRead()).toHaveLength(400);
  });
});
