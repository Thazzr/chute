// Pure helpers (and the in-page helper's source) for scripts/tv-times.mjs: argument parsing, the
// helper that presses the keys, mutes the app and times the steps in the page, the pass runner, the summary, the
// comparison of two runs and the result file. Everything that talks to the TV is injected, so it
// can be tested without one.
//
// A pass opens a card from Home, starts playback, seeks once and goes back to Home. Every
// duration is measured inside the page with performance.now(), never across the DevTools
// connection. The keys are synthetic keyboard events (isTrusted is false) with the key codes the
// app maps; a press is keydown, then keyup 60 ms later.
//
// The medians are held against budgets (scripts/tv-times-budgets.json, scripts/tv-budgets-lib.mjs):
// the exit code says whether one is exceeded, and the result file records per value whether it was
// within budget.
//
// The tool starts playback and reports progress to the server like a viewer does, so run it with
// the dev profile only. The result file holds only numbers, booleans and fixed words, never a
// URL, a title or an id.
import { budgetsField } from './tv-budgets-lib.mjs';
import {
  cell,
  formatChange,
  formatStat,
  hashText,
  parseToolArgs,
  renderTable,
  statOf,
} from './tv-measure-lib.mjs';

export const USAGE =
  'Usage: npm run tv:times -- --label <name> [--passes <1-9>] [--no-launch] [--compare <file>] [--out <file>] [--device <name>] [--wait <s>] [--budgets <file> | --no-budgets]\nExit codes: 0 ok, 1 a step or the run failed, 2 usage error, 3 a median is over its budget.';

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 */
export function parseTimesArgs(argv, env = {}) {
  const result = parseToolArgs(argv, env, { defaults: { passes: 3 } });
  if (result.label === null) throw new Error('--label is required');
  result.out ??= `perf-results/tv-times-${result.label}.json`;
  return result;
}

// ---- The helper in the page ----

/** The test ids a failure reports as "on screen" (the only page-derived text that is kept). */
export const SCREEN_IDS = [
  'home',
  'detail',
  'detail-skeleton',
  'player',
  'player-loading',
  'resume-dialog',
  'resume-prompt',
];
export const STEPS = ['focus', 'open', 'play', 'seek'];
export const SEEK_REASON = 'the scrubber did not get the focus';

/**
 * Installs the helper once (guarded by window.__tvTimes; evaluates to false when the page holds a
 * helper of another version). The media listeners are capture-phase listeners on document, so
 * they see the events of a video that mounts later. Every step is a function that returns a
 * promise of plain numbers (or { failed: true, screen } when its condition did not come in time);
 * it reads no text and no URL except the scheme of the video's address.
 */
const HELPER_BODY = `(function () {
  if (window.__tvTimes) return window.__tvTimes.version === '__VERSION__';
  var t = (window.__tvTimes = { version: '__VERSION__', events: [] });
  var SCREEN_IDS = ${JSON.stringify(SCREEN_IDS)};
  var VIDEO = 'video.player-video';
  var PLAYER = '[data-testid="player"], [data-testid="player-loading"]';
  var TITLE_PAGE = '[data-testid="detail"], [data-testid="detail-skeleton"]';
  var DIALOG = '[data-testid="resume-dialog"], [data-testid="resume-prompt"]';

  // The tool plays without sound. Every element of the app gets its address through this setter:
  // the player's video, which starts by its autoplay attribute, and the title page's theme song,
  // which is not in the document. A wrapped play() would miss the first, an event the second.
  var src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  Object.defineProperty(HTMLMediaElement.prototype, 'src', {
    set: function (address) {
      this.muted = true;
      src.set.call(this, address);
    }
  });

  ['loadstart', 'loadedmetadata', 'playing', 'seeked'].forEach(function (type) {
    document.addEventListener(type, function (e) {
      if (e.target.matches && e.target.matches(VIDEO)) {
        t.events.push({ type: type, at: performance.now(), el: e.target });
      }
    }, true);
  });

  function sleep(ms) {
    return new Promise(function (done) { setTimeout(done, ms); });
  }
  // The app and its navigation library read only keyCode, and the library listens on window.
  function dispatch(type, code) {
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent(type, {
      keyCode: code, bubbles: true
    }));
  }
  // A press is short enough to be a tap: Home opens a card on keyup, and 600 ms would be a hold.
  function press(code) {
    dispatch('keydown', code);
    return sleep(60).then(function () { dispatch('keyup', code); });
  }
  // Polls check() once per frame until it returns something truthy; resolves { value, at } or
  // null at the deadline.
  function waitFor(check, timeoutMs) {
    return new Promise(function (done) {
      var deadline = performance.now() + timeoutMs;
      (function tick() {
        var value = check();
        if (value) return done({ value: value, at: performance.now() });
        if (performance.now() >= deadline) return done(null);
        requestAnimationFrame(tick);
      })();
    });
  }
  function screen() {
    return SCREEN_IDS.filter(function (id) {
      return !!document.querySelector('[data-testid="' + id + '"]');
    });
  }
  function failed() {
    return { failed: true, screen: screen() };
  }
  function matches(selector) {
    return !!document.activeElement && document.activeElement.matches(selector);
  }
  function firstEvent(types, since) {
    var found = null;
    t.events.forEach(function (e) {
      if (types.indexOf(e.type) >= 0 && e.at >= since && (!found || e.at < found.at)) found = e;
    });
    return found;
  }
  var ms = function (from, to) { return Math.round(to - from); };

  t.readLaunch = function () {
    var timing = performance.timing;
    var answers = performance.getEntriesByType('resource')
      .filter(function (r) { return r.initiatorType === 'fetch' || r.initiatorType === 'xmlhttprequest'; })
      .map(function (r) { return r.responseEnd; });
    var rows = Array.prototype.slice.call(document.querySelectorAll('[data-testid="home"] [data-testid^="row-"]'));
    var ends = [];
    var row = rows.filter(function (r) { return r.querySelector('.card:not(.card-skeleton)'); })[0];
    if (row) {
      Array.prototype.forEach.call(row.querySelectorAll('.card:not(.card-skeleton) img'), function (img) {
        performance.getEntriesByName(img.currentSrc).forEach(function (r) { ends.push(r.responseEnd); });
      });
    }
    return {
      scriptMs: Math.round(timing.domContentLoadedEventEnd - timing.navigationStart),
      dataMs: answers.length ? Math.round(Math.min.apply(null, answers)) : null,
      homeMs: ends.length ? Math.round(Math.max.apply(null, ends)) : null
    };
  };

  t.focusCard = function () {
    var presses = 0;
    function step() {
      if (matches('.card:not(.card-skeleton)')) return Promise.resolve({});
      if (presses === 6) return Promise.resolve(failed());
      presses += 1;
      return press(40).then(function () { return sleep(500); }).then(step);
    }
    return step();
  };

  t.open = function () {
    var start = performance.now();
    press(13);
    return waitFor(function () {
      if (matches('[data-testid="detail-primary"]')) return 'detail';
      return document.querySelector(PLAYER) ? 'player' : null;
    }, 15000).then(function (found) {
      if (!found) return failed();
      return { openMs: found.value === 'detail' ? ms(start, found.at) : null, startedAt: start };
    });
  };

  // since: the page time of an OK that already started playback (the card played at once), or
  // null to press OK on the focused primary button now.
  t.play = function (since) {
    var clock = since === null ? performance.now() : since;
    var resumed = false;
    var first = since === null ? press(13) : Promise.resolve();
    return first.then(function () {
      return waitFor(function () { return !!document.querySelector(DIALOG); }, 2000);
    }).then(function (dialog) {
      if (!dialog) return null;
      return sleep(400).then(function () {
        resumed = true;
        clock = performance.now();
        return press(13);
      });
    }).then(function () {
      return waitFor(function () { return firstEvent(['playing'], clock); }, clock + 30000 - performance.now());
    }).then(function (found) {
      if (!found) return failed();
      var video = found.value.el;
      var loadstart = firstEvent(['loadstart'], clock);
      var metadata = firstEvent(['loadedmetadata'], clock);
      return {
        playMs: ms(clock, found.value.at),
        sourceMs: loadstart ? ms(clock, loadstart.at) : null,
        metadataMs: metadata ? ms(clock, metadata.at) : null,
        delivery: video.currentSrc.indexOf('blob:') === 0 ? 'hls' : 'direct',
        width: video.videoWidth,
        height: video.videoHeight,
        resumed: resumed
      };
    });
  };

  t.seek = function () {
    return sleep(4000).then(function () { return press(39); }).then(function () {
      return sleep(700);
    }).then(function () {
      if (!matches('[data-testid="player-scrubber"]')) return { seek: null, reason: '${SEEK_REASON}' };
      var start = performance.now();
      press(39);
      return waitFor(function () { return firstEvent(['seeked', 'loadstart'], start); }, 20000).then(function (landed) {
        if (!landed) return failed();
        // A new stream mounts a new element, so the video is looked up again on every frame.
        var baseline = landed.value.el.currentTime;
        return waitFor(function () {
          var v = document.querySelector(VIDEO);
          return !!v && !v.seeking && !v.paused && v.readyState >= 3 && v.currentTime > baseline;
        }, start + 20000 - performance.now()).then(function (playing) {
          if (!playing) return failed();
          return { seek: {
            seekedMs: ms(start, landed.value.at),
            resumedMs: ms(start, playing.at),
            reloaded: !!firstEvent(['loadstart'], start)
          } };
        });
      });
    });
  };

  // Leaves the player and the title page. Back on Home would open the exit dialog, so it is
  // never pressed there. The app tells the server to stop 2 s after leaving.
  t.back = function () {
    var backs = 0;
    function leavePlayer() {
      if (!document.querySelector(PLAYER) || backs === 5) return Promise.resolve();
      backs += 1;
      return press(461).then(function () { return sleep(700); }).then(leavePlayer);
    }
    return leavePlayer().then(function () {
      if (document.querySelector(TITLE_PAGE) && !document.querySelector('[data-testid="home"]')) return press(461);
    }).then(function () { return sleep(3000); }).then(function () { return true; });
  };
  return true;
})()`;

// Derived from the helper's text, so a changed helper is never mistaken for the one already in
// the page: a page holding another version is refused.
export const TIMES_HELPER_VERSION = hashText(HELPER_BODY);

export const TIMES_HELPER_SOURCE = HELPER_BODY.replaceAll('__VERSION__', TIMES_HELPER_VERSION);

/** Installs the helper; fails when the page holds one of another version of this tool. */
export async function installTimesHelper(evaluate) {
  if (!(await evaluate(TIMES_HELPER_SOURCE))) {
    throw new Error(
      'The page holds the helper of another version of this tool: close and reopen the app on the TV (or deploy again) and run again.',
    );
  }
}

const call = (name, arg = '') => `window.__tvTimes.${name}(${arg})`;
export const READ_LAUNCH_EXPRESSION = call('readLaunch');
export const FOCUS_CARD_EXPRESSION = call('focusCard');
export const OPEN_EXPRESSION = call('open');
export const SEEK_EXPRESSION = call('seek');
export const BACK_EXPRESSION = call('back');
export const playExpression = (since) => call('play', JSON.stringify(since));

// ---- The pass ----

/**
 * One pass. `tv` holds the steps as functions: launch() (resolves to the launch numbers),
 * focusCard(), open(), play(since), seek(), back(). A step that did not come in time resolves to
 * { failed: true, screen }; the pass records it and stops, then goes back anyway so the TV is not
 * left in the player.
 * @returns the pass: { launch, open, play, seek, seekReason, failure }
 */
export async function runPass(tv, { launch }) {
  const pass = {
    launch: launch ? await tv.launch() : null,
    open: null,
    play: null,
    seek: null,
    seekReason: null,
    failure: null,
  };
  const fail = (step, result) => {
    pass.failure = { step, screen: result.screen };
    return pass;
  };
  try {
    const focus = await tv.focusCard();
    if (focus.failed) return fail('focus', focus);
    const opened = await tv.open();
    if (opened.failed) return fail('open', opened);
    pass.open = { openMs: opened.openMs };
    // A card that plays at once has no title page: the clock of the play step starts at its OK.
    const played = await tv.play(opened.openMs === null ? opened.startedAt : null);
    if (played.failed) return fail('play', played);
    pass.play = played;
    const sought = await tv.seek();
    if (sought.failed) return fail('seek', sought);
    pass.seek = sought.seek;
    pass.seekReason = sought.reason ?? null;
    return pass;
  } finally {
    await tv.back();
  }
}

/** Runs the passes in order; stops after the first pass that failed. */
export async function runTimes({ tv, passes, launch }) {
  const results = [];
  for (let i = 0; i < passes; i++) {
    const pass = await runPass(tv, { launch });
    results.push(pass);
    if (pass.failure) break;
  }
  return results;
}

// ---- Summary ----

const METRICS = [
  ['scriptMs', 'launch'],
  ['dataMs', 'launch'],
  ['homeMs', 'launch'],
  ['openMs', 'open'],
  ['sourceMs', 'play'],
  ['playMs', 'play'],
  ['seekedMs', 'seek'],
  ['resumedMs', 'seek'],
];

const valueOf = (pass, [name, group]) => pass[group]?.[name] ?? null;

/**
 * Per metric the median and range over the passes in which it is not null, and how many passes
 * counted. `total` is the number of passes.
 */
export function summarizeTimes(passes) {
  return {
    total: passes.length,
    metrics: METRICS.map((metric) => {
      const values = passes.map((pass) => valueOf(pass, metric)).filter((v) => v !== null);
      return { name: metric[0], count: values.length, ...statOf(values) };
    }),
    deliveries: passes.map((pass) => pass.play?.delivery ?? null),
  };
}

/** The summary as a table; a metric that did not count in every pass says how many did. */
export function formatSummary(summary) {
  const rows = summary.metrics.map((m) => [
    m.name,
    formatStat(m),
    m.count > 0 && m.count < summary.total ? `(${m.count} of ${summary.total} passes)` : '',
  ]);
  const delivery = summary.deliveries.map((d, i) => `pass ${i + 1} ${d ?? '-'}`).join(', ');
  return [
    `Median [min-max] over ${summary.total} pass${summary.total === 1 ? '' : 'es'} (ms)`,
    renderTable(rows),
    `Delivery: ${delivery}`,
  ].join('\n');
}

const parts = (pairs) =>
  pairs
    .filter(([, value]) => value !== undefined)
    .map(([name, value]) => `${name} ${cell(value)}`)
    .join(', ');

/** The lines of one pass: a line per step with its numbers. */
export function formatPass(pass, index) {
  const lines = [`Pass ${index + 1}`];
  if (pass.launch) {
    const l = pass.launch;
    lines.push(
      `  launch  ${parts([
        ['scriptMs', l.scriptMs],
        ['dataMs', l.dataMs],
        ['homeMs', l.homeMs],
      ])}`,
    );
  }
  if (pass.open) lines.push(`  open    ${parts([['openMs', pass.open.openMs]])}`);
  if (pass.play) {
    const p = pass.play;
    lines.push(
      `  play    ${parts([
        ['playMs', p.playMs],
        ['sourceMs', p.sourceMs],
        ['metadataMs', p.metadataMs],
      ])}, ${p.delivery}, ${p.width}x${p.height}, ${p.resumed ? 'resumed' : 'no resume prompt'}`,
    );
  }
  if (pass.seek) {
    const s = pass.seek;
    lines.push(
      `  seek    ${parts([
        ['seekedMs', s.seekedMs],
        ['resumedMs', s.resumedMs],
      ])}, ${s.reloaded ? 'new stream' : 'same stream'}`,
    );
  } else if (pass.seekReason) lines.push(`  seek    not measured: ${pass.seekReason}`);
  if (pass.failure) lines.push(`  ${describeFailure(pass.failure)}`);
  return lines.join('\n');
}

/** What failed and what was on screen, for the console. */
export function describeFailure({ step, screen }) {
  const shown = screen.length ? screen.join(', ') : 'none of the known screens';
  return `FAILED in step "${step}": on screen: ${shown}`;
}

// ---- Budgets ----

/** The budgets of tv:times (see tv-budgets-lib.mjs): the most milliseconds a step may take. */
export const TIMES_BUDGETS = {
  file: 'tv-times-budgets.json',
  keys: ['scriptMs', 'dataMs', 'homeMs', 'openMs', 'playMs', 'hlsPlayMs', 'seekedMs', 'resumedMs'],
  optional: ['hlsPlayMs'],
  unit: 'ms',
  missed: 'over',
};

/**
 * Budget name -> its median, null when no pass measured it. The first frame has a budget per
 * delivery, both for a resumed start, the case a viewer meets most: a pass without the resume
 * question measures something else and does not count.
 */
export function budgetMedians(passes) {
  const firstFrame = (delivery) =>
    statOf(
      passes.map(({ play }) => (play?.delivery === delivery && play.resumed ? play.playMs : null)),
    ).median;
  return {
    ...Object.fromEntries(summarizeTimes(passes).metrics.map((m) => [m.name, m.median])),
    playMs: firstFrame('direct'),
    hlsPlayMs: firstFrame('hls'),
  };
}

// ---- Comparison and result file ----

/** Per metric: the old median -> the new median with the change in percent. */
export function formatTimesComparison(oldRun, newRun) {
  const before = summarizeTimes(oldRun.passes);
  const after = summarizeTimes(newRun.passes);
  const lines = [`Compared with ${oldRun.label ?? 'the old run'} (median, ms)`];
  for (const metric of after.metrics) {
    const old = before.metrics.find((m) => m.name === metric.name);
    lines.push(`  ${metric.name}: ${formatChange(old.median, metric.median)}`);
  }
  return lines.join('\n');
}

/** Parses a saved result; throws when it is not a tv:times result. */
export function parseTimesResultFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('The comparison file is not valid JSON.');
  }
  const valid =
    data !== null &&
    data.tool === 'tv:times' &&
    Array.isArray(data.passes) &&
    data.passes.length > 0 &&
    data.passes.every((pass) => pass !== null && typeof pass === 'object');
  if (!valid) throw new Error('The comparison file is not a tv:times result.');
  return data;
}

/** `checks` comes from checkBudgets, or is null when the budgets were not checked. */
export function buildTimesResult({ label, date, info, args, passes, checks }) {
  return {
    tool: 'tv:times',
    label,
    date,
    bundle: info.bundle,
    chrome: info.chrome,
    window: info.window,
    options: { passes: args.passes, launch: args.launch, waitSec: args.waitSec },
    passes,
    ...budgetsField(checks),
  };
}

const ALLOWED_WORDS = new Set(['direct', 'hls', SEEK_REASON, ...STEPS, ...SCREEN_IDS]);
const BUNDLE_NAME = /^[A-Za-z0-9._-]+$/;

function findPageText(value, path) {
  if (typeof value === 'string') return ALLOWED_WORDS.has(value) ? null : path;
  if (value === null || typeof value !== 'object') return null;
  for (const [key, inner] of Object.entries(value)) {
    const found = findPageText(inner, `${path}.${key}`);
    if (found) return found;
  }
  return null;
}

/**
 * The result as JSON. It refuses a result in which a pass holds any string outside the fixed
 * words, so that no URL, title or id from the page can reach a file, and a bundle name that is
 * not a plain file name. The refusal names the place, never the text.
 */
export function serializeTimesResult(result) {
  const offender = findPageText(result.passes, 'passes');
  if (offender) throw new Error(`Refusing to write the result: free text at ${offender}`);
  // A missing name (null) is allowed; the test reads it as the text "null", a plain name.
  if (!BUNDLE_NAME.test(result.bundle)) {
    throw new Error('Refusing to write the result: the bundle name is not a plain file name');
  }
  return JSON.stringify(result, null, 2);
}
