// Helpers for pages driven by `npm run tv:run`, which puts this file in front of the expression it
// evaluates in the running app. They are one object, `tv`; `scripts/tv-run-lib.mjs` does the rest.
//
// What they return may end up in a log or a chat, so it holds screen ids, focus keys with the ids
// masked, counts, lengths and booleans: never a title, a name, an address, a token or a request URL.
//
// The TV's engine runs this file as it is, without a build: nothing newer than Chromium 79 here.

// eslint-disable-next-line @typescript-eslint/no-unused-vars -- the evaluated expression uses it
const tv = (function () {
  const KEYS = { left: 37, up: 38, right: 39, down: 40, enter: 13, back: 461 };
  // Test ids of the root element of each screen, and of the pages inside the shell. The navigator
  // mounts only the top of its stack, so what is found here is what the viewer sees.
  const SCREENS = [
    'server-screen',
    'servers-screen',
    'signin-screen',
    'password-screen',
    'profiles-screen',
    'shell',
    'home',
    'library-screen',
    'search',
    'section-grid',
    'collection-page',
    'detail',
    'person',
    'boxset',
    'settings-screen',
    'player',
    'player-loading',
    'player-error',
    'player-paused-timeout',
    'player-server-ended',
    'resume-prompt',
  ];
  // The words the app's own focus keys are made of. Any other word came from the server.
  const KEY_WORDS = new Set(
    (
      'screen shell bar tab home movies series music search avatar menu settings launch signout ' +
      'hero play info pager buttons retry row rows card grid gcard stack back confirm cancel exit ' +
      'offer yes no detail watched favorite rating translate pill pills season seasons version ' +
      'edition audio subtitle subtitles synopsis more close person boxset lib library view browse ' +
      'sort filter dialog facet all clear done alpha collection collections osk remove add input ' +
      'connect server profile create name pin kids save signin change new code password username ' +
      'submit resume start over player continue scrubber quality chapter appearance delay minus ' +
      'plus reset off end autoplay mini skip forward buffering bitrate next up mode episodes first ' +
      'learned limit libraries speed test title art badges date format language metadata forced ' +
      'hide intro credits recap marker confidence source spoiler images overviews theme loop time ' +
      'rewind still watching'
    ).split(' '),
  );
  // Keys that end in something the server named: the rest is masked even if it spells known words.
  const NAMED =
    /^(profile|server-remove|server|password-provider|lib-dialog-value|settings-library)-(?!(?:add|connect|input)$)/;
  const CONTENT_ID = /^(movie|series|season|episode|person|collection)-(tmdb|imdb|tvdb)-/;
  const EVENTS = [
    'mousedown',
    'mouseup',
    'click',
    'dblclick',
    'contextmenu',
    'pointerdown',
    'pointerup',
    'pointercancel',
    'touchstart',
    'touchend',
    'keydown',
    'keyup',
  ];
  const MAX_EVENTS = 400;

  function sleep(ms) {
    return new Promise((done) => setTimeout(done, ms));
  }

  function send(type, name, repeat) {
    const keyCode = KEYS[name];
    if (!keyCode) throw new Error('Unknown key "' + name + '"');
    (document.activeElement || document.body).dispatchEvent(
      new KeyboardEvent(type, { keyCode, which: keyCode, repeat, bubbles: true, cancelable: true }),
    );
  }

  /** Presses a key (left, up, right, down, enter, back) and waits for the app to settle. */
  async function tap(name, waitMs = 600) {
    send('keydown', name, false);
    await sleep(60);
    send('keyup', name, false);
    await sleep(waitMs);
  }

  /** Holds a key for `ms` with the remote's repeats: the first after 500 ms, then every 100 ms. */
  async function hold(name, ms) {
    send('keydown', name, false);
    for (let at = 0; at < ms;) {
      const step = Math.min(at === 0 ? 500 : 100, ms - at);
      await sleep(step);
      at += step;
      if (at < ms) send('keydown', name, true);
    }
    send('keyup', name, false);
  }

  /** Waits until `condition()` is true; rejects after `timeoutMs`. */
  async function waitFor(condition, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (!condition()) {
      if (Date.now() >= deadline)
        throw new Error('waitFor: still false after ' + timeoutMs + ' ms');
      await sleep(100);
    }
  }

  /** Taps a key until `condition()` is true, at most `max` times; tells whether it became true. */
  async function tapUntil(name, condition, max = 20) {
    for (let i = 0; i < max && !condition(); i++) await tap(name, 450);
    return condition();
  }

  /** Whether an element with this test id is on the page. */
  function has(testId) {
    return document.querySelector('[data-testid="' + testId + '"]') !== null;
  }

  /** Test ids of the screens on the page, the shell before the page inside it. */
  function screens() {
    return SCREENS.filter(has);
  }

  /** A focus key with everything that did not come from the app itself replaced by `#`. */
  function maskKey(key) {
    const parts = key.split(':');
    const named = NAMED.exec(parts[0]);
    const words = parts[0].split('-');
    const foreign = words.findIndex((word) => !KEY_WORDS.has(word));
    const head = named
      ? named[1] + '-#'
      : foreign < 0
        ? parts[0]
        : words.slice(0, foreign).concat('#').join('-');
    const ids = parts.slice(1).map((part) => {
      const id = CONTENT_ID.exec(part);
      return id ? id[0] + '#' : '#';
    });
    return [head].concat(ids).join(':');
  }

  function rawFocus() {
    const element = document.activeElement || document.body;
    return element.getAttribute('data-focus-key') || element.getAttribute('data-testid');
  }

  /** The focused element's key, masked; the tag name when it has none (`body`: no focus). */
  function focusKey() {
    const key = rawFocus();
    return key ? maskKey(key) : (document.activeElement || document.body).tagName.toLowerCase();
  }

  /** Whether the unmasked focus key equals a string or matches a pattern. */
  function focused(match) {
    const key = rawFocus() || '';
    return typeof match === 'string' ? key === match : match.test(key);
  }

  /** Presses Back until Home shows with the focus in the top bar; tells whether it got there. */
  function toHome() {
    return tapUntil('back', () => has('home') && focused(/^shell-/), 6);
  }

  /** Where the app is: screens, focus, open dialogs and menus, cards on the page, the video. */
  function state() {
    const video = document.querySelector('video');
    return {
      screens: screens(),
      focus: focusKey(),
      dialogs: document.querySelectorAll('[role="dialog"],[role="alertdialog"],[role="menu"]')
        .length,
      cards: document.querySelectorAll('[data-focus-key^="card:"],[data-focus-key^="gcard:"]')
        .length,
      video: video && {
        paused: video.paused,
        readyState: video.readyState,
        seconds: Math.round(video.currentTime),
      },
    };
  }

  /** Starts recording key, mouse, pointer and touch events; the page keeps them between two runs. */
  function recordOn() {
    recordOff();
    const log = [];
    const listener = (e) => {
      if (log.length < MAX_EVENTS) log.push(describeEvent(e));
    };
    EVENTS.forEach((type) => window.addEventListener(type, listener, true));
    window.__tvRecorder = { log, listener };
  }

  /** The recorded events as "<ms since the first> <type> <details>" (the first 400), or null. */
  function recordRead() {
    if (!window.__tvRecorder) return null;
    const log = window.__tvRecorder.log;
    return log.map((entry) => Math.round(entry.at - log[0].at) + ' ' + entry.text);
  }

  /** Stops recording and forgets the events. */
  function recordOff() {
    if (!window.__tvRecorder) return;
    const listener = window.__tvRecorder.listener;
    EVENTS.forEach((type) => window.removeEventListener(type, listener, true));
    delete window.__tvRecorder;
  }

  function describeEvent(e) {
    const details = [e.type];
    if (e.keyCode) {
      // Keys that write a character are not told apart: they may spell a PIN or a password. The
      // space bar is one of them, or it would show where the words end.
      const writes =
        e.keyCode === 32 ||
        (e.keyCode >= 48 && e.keyCode <= 111) ||
        (e.keyCode >= 186 && e.keyCode <= 229);
      details.push(writes ? 'character' : 'k' + e.keyCode);
    }
    if (e.repeat) details.push('repeat');
    if (e.button !== undefined) details.push('b' + e.button);
    if (e.pointerType) details.push(e.pointerType);
    if (!e.isTrusted) details.push('synthetic');
    return { at: performance.now(), text: details.join(' ') };
  }

  return {
    sleep,
    tap,
    hold,
    waitFor,
    tapUntil,
    toHome,
    has,
    screens,
    maskKey,
    focusKey,
    focused,
    state,
    recordOn,
    recordRead,
    recordOff,
  };
})();
