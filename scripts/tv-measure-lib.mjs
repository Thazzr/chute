// Pure helpers (and the in-page recorder's source) for scripts/tv-measure.mjs: argument parsing
// (the options it shares with scripts/tv-times.mjs included), the key schedules, the metrics over
// the recorder's raw samples, the result table, the comparison of two runs and the summary of a
// Chrome trace. Everything that talks to the TV is injected, so it can be tested without one.
//
// The tool sends only the four arrow keys, never OK, Back or a media key, so it cannot start
// playback, leave Home or change anything on the server.
//
// The keys are synthetic keyboard events generated in the page on the remote's timing and queued
// while the page is busy, because key events injected through the Web Inspector are lost on a busy
// page. They are therefore not trusted events (isTrusted is false).

const KEY_NAMES = { left: 'ArrowLeft', up: 'ArrowUp', right: 'ArrowRight', down: 'ArrowDown' };

// The remote's repeat: the first one 500 ms after the press, then one every 50 ms.
const FIRST_REPEAT_MS = 500;
const REPEAT_EVERY_MS = 50;
const TAIL_AFTER_TAP_MS = 600;
const TAIL_AFTER_HOLD_MS = 1500;
const MOVE_AFTER_RELEASE_GRACE_MS = 20;
const SLOW_FRAME_MS = 50;
const STOP_MARGIN_MS = 100;

const taps = (name, key, every) => ({ name, kind: 'taps', key, count: 6, everyMs: every });
const hold = (name, key, holdMs) => ({ name, kind: 'hold', key, holdMs });

/** Pair name -> its two scenarios (out and back), in the order they run. */
export const PAIRS = {
  rows: [taps('rows-down', 'down', 400), taps('rows-up', 'up', 400)],
  'rows-quick': [taps('rows-down-quick', 'down', 150), taps('rows-up-quick', 'up', 150)],
  'row-held': [hold('row-held-right', 'right', 1500), hold('row-held-left', 'left', 3000)],
  'rows-held': [hold('rows-held-down', 'down', 2000), hold('rows-held-up', 'up', 3500)],
};
export const PAIR_NAMES = Object.keys(PAIRS);

const pad2 = (n) => String(n).padStart(2, '0');

/** Local time as YYYYMMDD-HHmmss. */
export function defaultLabel(now) {
  return (
    `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}` +
    `-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`
  );
}

// ---- Arguments ----

/** What a label may contain: it ends up in a file name. */
const LABEL_PATTERN = /^[A-Za-z0-9._-]+$/;
const MAX_PASSES = 9;

const SWITCHES = {
  '--no-launch': (args) => (args.launch = false),
  '--no-budgets': (args) => (args.checkBudgets = false),
};
const VALUES = {
  '--label': (args, value) => {
    if (!LABEL_PATTERN.test(value)) {
      throw new Error(`--label may only use A-Z a-z 0-9 . _ - , got "${value}"`);
    }
    args.label = value;
  },
  '--passes': (args, value) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > MAX_PASSES) {
      throw new Error(`--passes needs a whole number from 1 to ${MAX_PASSES}, got "${value}"`);
    }
    args.passes = n;
  },
  '--wait': (args, value) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) {
      throw new Error(`--wait needs a positive number of seconds, got "${value}"`);
    }
    args.waitSec = n;
  },
  '--compare': (args, value) => (args.compare = value),
  '--out': (args, value) => (args.out = value),
  '--device': (args, value) => (args.device = value),
  '--budgets': (args, value) => (args.budgets = value),
};

/**
 * Parses the options tv:measure and tv:times share. `defaults` are the tool's own first values,
 * `switches` and `values` the options only it has.
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 */
export function parseToolArgs(argv, env, { defaults, switches = {}, values = {} }) {
  const allSwitches = { ...SWITCHES, ...switches };
  const allValues = { ...VALUES, ...values };
  const result = {
    label: null,
    launch: true,
    compare: null,
    out: null,
    device: env.WEBOS_DEVICE || 'tv',
    waitSec: 60,
    checkBudgets: true,
    budgets: null,
    ...defaults,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new Error(`Unexpected argument "${arg}"`);
    if (allSwitches[arg]) {
      allSwitches[arg](result);
      continue;
    }
    if (!allValues[arg]) throw new Error(`Unknown option ${arg}`);
    const value = argv[++i];
    if (value === undefined) throw new Error(`${arg} needs a value`);
    allValues[arg](result, value);
  }
  if (!result.checkBudgets && result.budgets !== null) {
    throw new Error('--budgets and --no-budgets exclude each other');
  }
  return result;
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} [env]
 * @param {Date} [now] only for the default label
 */
export function parseMeasureArgs(argv, env = {}, now = new Date()) {
  const result = parseToolArgs(argv, env, {
    // A pass takes about 35 s, and the TV's screensaver comes two minutes after the last key.
    defaults: { passes: 3, only: PAIR_NAMES, trace: false },
    switches: { '--trace': (args) => (args.trace = true) },
    values: {
      '--only': (args, value) => {
        const names = value.split(',');
        const unknown = names.find((name) => !PAIR_NAMES.includes(name));
        if (unknown !== undefined) {
          throw new Error(`Unknown pair "${unknown}"; valid pairs: ${PAIR_NAMES.join(', ')}`);
        }
        args.only = PAIR_NAMES.filter((name) => names.includes(name));
      },
    },
  });
  result.label ??= defaultLabel(now);
  result.out ??= `perf-results/tv-measure-${result.label}.json`;
  return result;
}

/** Where the trace of a result file goes: the same name with `.trace.json`. */
export function tracePath(out) {
  return `${out.replace(/\.json$/, '')}.trace.json`;
}

/** Offsets (ms after the press) of the repeats of a key held for holdMs. */
export function holdRepeatOffsets(holdMs) {
  const offsets = [];
  for (let at = FIRST_REPEAT_MS; at < holdMs; at += REPEAT_EVERY_MS) offsets.push(at);
  return offsets;
}

/**
 * The key events of a scenario with their time (ms from the start) and how long to record.
 * A press is keydown then keyup; a hold is keydown, repeats, keyup.
 */
export function buildSchedule(scenario) {
  const events = [];
  if (scenario.kind === 'taps') {
    for (let i = 0; i < scenario.count; i++) {
      const at = i * scenario.everyMs;
      events.push({ at, type: 'keydown', key: scenario.key, repeat: false });
      events.push({ at, type: 'keyup', key: scenario.key, repeat: false });
    }
    return { events, recordMs: (scenario.count - 1) * scenario.everyMs + TAIL_AFTER_TAP_MS };
  }
  events.push({ at: 0, type: 'keydown', key: scenario.key, repeat: false });
  for (const at of holdRepeatOffsets(scenario.holdMs)) {
    events.push({ at, type: 'keydown', key: scenario.key, repeat: true });
  }
  events.push({ at: scenario.holdMs, type: 'keyup', key: scenario.key, repeat: false });
  return { events, recordMs: scenario.holdMs + TAIL_AFTER_HOLD_MS };
}

/** The page expression that starts playing key events (it returns at once). */
export function playExpression(events) {
  const named = events.map((event) => ({ ...event, key: KEY_NAMES[event.key] }));
  return `window.__tvMeasure.play(${JSON.stringify(named)})`;
}

/** Median of numbers: the middle one, or the mean of the two middle ones. */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Median of the gaps between consecutive values, after dropping the first `skip` gaps; null if none. */
function medianGap(times, skip) {
  const gaps = times
    .slice(1)
    .map((t, i) => t - times[i])
    .slice(skip);
  return gaps.length ? Math.round(median(gaps)) : null;
}

const sum = (values) => values.reduce((a, b) => a + b, 0);

/**
 * Metrics of one scenario from the recorder's raw samples.
 * raw: { keys: [repeat, timeStamp, handledAt][], ups: handledAt[], focus: ms[],
 * frames: gapMs[], long: durationMs[] }; sent: keydowns sent; kind: the scenario's kind ('taps' or
 * 'hold'). stepMs is the median gap between focus moves; for a hold the first gap (press to first
 * repeat) is left out.
 */
export function computeMetrics(raw, sent, kind) {
  const moves = raw.focus.length;
  const lastUp = raw.ups.length ? raw.ups[raw.ups.length - 1] : null;
  const frameSeconds = sum(raw.frames) / 1000;
  return {
    sent,
    seen: raw.keys.length,
    moves,
    movesAfterRelease:
      lastUp === null
        ? null
        : raw.focus.filter((t) => t > lastUp + MOVE_AFTER_RELEASE_GRACE_MS).length,
    stepMs: medianGap(raw.focus, kind === 'hold' ? 1 : 0),
    maxKeyWaitMs: Math.round(Math.max(0, ...raw.keys.map((k) => k[2] - k[1]))),
    fps: raw.frames.length ? Math.round((raw.frames.length / frameSeconds) * 10) / 10 : 0,
    slowFrames: raw.frames.filter((gap) => gap > SLOW_FRAME_MS).length,
    worstFrameMs: Math.round(Math.max(0, ...raw.frames)),
    longTasks: raw.long.length,
    longTaskMs: Math.round(sum(raw.long)),
  };
}

// ---- The recorder in the page ----

/** 32-bit FNV-1a of a string as 8 hex digits. */
export function hashText(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export const RECORDER_START = `(function () {
  var m = window.__tvMeasure;
  m.keys = []; m.ups = []; m.focus = []; m.frames = []; m.long = [];
  m.on = true;
  m.last = null;
  if (!m.looping) { m.looping = true; requestAnimationFrame(m.tick); }
  return true;
})()`;

export const RECORDER_STOP = `(function () {
  var m = window.__tvMeasure;
  m.on = false;
  m.cancel();
  return JSON.stringify({ keys: m.keys, ups: m.ups, focus: m.focus, frames: m.frames, long: m.long });
})()`;

/**
 * Installs the recorder and the key player once (guarded by window.__tvMeasure; evaluates to
 * false when the page holds a recorder of another version). It records only while `on` (the
 * frame loop too: RECORDER_START begins it, it ends itself after RECORDER_STOP), reads no
 * text, no URLs and no titles, and keeps timestamps as they are.
 */
const RECORDER_BODY = `(function () {
  if (window.__tvMeasure) return window.__tvMeasure.version === '__VERSION__';
  var m = (window.__tvMeasure = { version: '__VERSION__', on: false, keys: [], ups: [], focus: [], frames: [], long: [] });
  // The player: dispatches the key events on their due time, one per task. An event that became
  // due while the page was busy is delivered afterwards, in order and none dropped, like the
  // platform's key queue.
  var KEY_CODES = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
  var channel = new MessageChannel();
  var posted = null;
  // One message is posted per pump, so the handler just runs what was posted.
  channel.port1.onmessage = function () { posted(); };
  m.token = null;
  m.timer = null;
  m.cancel = function () {
    clearTimeout(m.timer);
    m.token = null;
  };
  m.play = function (events) {
    m.cancel();
    var token = (m.token = {});
    var start = performance.now();
    var index = 0;
    function schedule() {
      var wait = start + events[index].at - performance.now();
      if (wait > 0) {
        m.timer = setTimeout(pump, wait);
      } else {
        posted = pump;
        channel.port2.postMessage(0);
      }
    }
    function pump() {
      if (m.token !== token) return;
      var event = events[index];
      var due = start + event.at;
      var now = performance.now();
      if (now < due) {
        m.timer = setTimeout(pump, due - now);
        return;
      }
      index += 1;
      if (m.on) {
        if (event.type === 'keydown') m.keys.push([event.repeat ? 1 : 0, due, now]);
        else m.ups.push(now);
      }
      var code = KEY_CODES[event.key];
      (document.activeElement || document.body).dispatchEvent(new KeyboardEvent(event.type, {
        key: event.key, code: event.key, keyCode: code, which: code,
        repeat: event.repeat, bubbles: true, cancelable: true
      }));
      if (index < events.length) schedule();
    }
    schedule();
    return true;
  };
  document.addEventListener('focusin', function () {
    if (m.on) m.focus.push(performance.now());
  }, true);
  m.looping = false;
  m.last = null;
  // The frame loop runs only while recording, so the app keeps no frame callback afterwards.
  m.tick = function (t) {
    if (!m.on) { m.looping = false; return; }
    if (m.last !== null) m.frames.push(t - m.last);
    m.last = t;
    requestAnimationFrame(m.tick);
  };
  try {
    new PerformanceObserver(function (list) {
      list.getEntries().forEach(function (entry) { if (m.on) m.long.push(entry.duration); });
    }).observe({ entryTypes: ['longtask'] });
  } catch (e) {}
  return true;
})()`;

// Derived from the recorder's text, so a changed recorder (sample shapes included) is never
// mistaken for the one already in the page: a page holding another version is refused.
export const RECORDER_VERSION = hashText(RECORDER_BODY + RECORDER_START + RECORDER_STOP);

export const RECORDER_SOURCE = RECORDER_BODY.replaceAll('__VERSION__', RECORDER_VERSION);

/** Installs the recorder; fails when the page holds one of another version of this tool. */
export async function installRecorder(evaluate) {
  if (!(await evaluate(RECORDER_SOURCE))) {
    throw new Error(
      'The page holds the recorder of another version of this tool: close and reopen the app on the TV (or deploy again) and run again.',
    );
  }
}

// Home is ready when a real card exists: the loading body also renders rows of skeleton cards
// (`.card.card-skeleton`) and stays under [data-testid="home-loading"] until the data is in.
export const HOME_READY_EXPRESSION =
  '!!document.querySelector(\'[data-testid="home"] [data-testid^="row-"] .card:not(.card-skeleton)\') && !document.querySelector(\'[data-testid="home-loading"]\')';

/** Where the focus is, without any text: testid or class, position, and the two regions. */
export const FOCUS_EXPRESSION = `(function () {
  var e = document.activeElement;
  if (!e || e === document.body) return JSON.stringify({ desc: 'nothing', topbar: false, card: false, x: 0, y: 0 });
  var r = e.getBoundingClientRect();
  return JSON.stringify({
    desc: e.getAttribute('data-testid') || String(e.className).slice(0, 40) || e.tagName,
    topbar: !!e.closest('[data-testid="topbar"]'),
    card: !!e.closest('[data-testid^="row-"] .card'),
    x: Math.round(r.left),
    y: Math.round(r.top)
  });
})()`;

export const PAGE_INFO_EXPRESSION = `(function () {
  var script = document.querySelector('script[src]');
  var chrome = /Chrome\\/(\\d+)/.exec(navigator.userAgent);
  return JSON.stringify({
    bundle: script ? script.getAttribute('src').split('/').pop() : null,
    chrome: chrome ? Number(chrome[1]) : null,
    window: { width: window.innerWidth, height: window.innerHeight, dpr: window.devicePixelRatio }
  });
})()`;

// ---- Driving the TV ----

const LOST_FOCUS_MESSAGE =
  "The app does not have the TV's focus. Most likely the TV's screensaver lies over it: it comes about two minutes after the last key on the remote, and this tool's keys do not count. Press a key on the remote and run again; if it came during the run, take fewer passes (--passes) or fewer pairs (--only).";
export const HAS_FOCUS_EXPRESSION = 'document.hasFocus()';

const PARK_MAX = 12;
const PARK_SETTLE_MS = 300;
const ENTER_MAX = 6;
const ENTER_SETTLE_MS = 700;
const MOVE_POLL_MS = 100;
const MOVE_TIMEOUT_MS = 2000;

const signature = (state) => `${state.desc}@${state.x},${state.y}`;

/**
 * Moves the focus to the top bar and then onto a row card. The first key that should move the
 * focus proves that key events reach the app. Keeps that proof across calls.
 */
export function createFocusDriver({ evaluate, readFocus, sleep }) {
  let verified = false;
  // Waits for the focus to move (a TV can take longer than a fixed wait right after a launch),
  // then lets it settle. No move within the limit returns the old state.
  async function press(key, settleMs, state) {
    await evaluate(
      playExpression([
        { at: 0, type: 'keydown', key, repeat: false },
        { at: 0, type: 'keyup', key, repeat: false },
      ]),
    );
    for (let waited = 0; waited < MOVE_TIMEOUT_MS; waited += MOVE_POLL_MS) {
      await sleep(MOVE_POLL_MS);
      if (signature(await readFocus()) !== signature(state)) {
        verified = true;
        await sleep(settleMs);
        return readFocus();
      }
    }
    if (!verified) throw new Error('Key events do not reach the app.');
    return state;
  }
  async function parkAndEnter() {
    let state = await readFocus();
    for (let n = 0; !state.topbar; n++) {
      if (n === PARK_MAX) {
        throw new Error(`Could not park the focus in the top bar: it is on ${state.desc}.`);
      }
      state = await press('up', PARK_SETTLE_MS, state);
    }
    for (let n = 0; !state.card; n++) {
      if (n === ENTER_MAX) {
        throw new Error(`Could not move the focus onto a row card: it is on ${state.desc}.`);
      }
      state = await press('down', ENTER_SETTLE_MS, state);
    }
  }
  return { parkAndEnter };
}

/**
 * Plays a scenario's key events in the page on the remote's timing (a busy page makes them queue
 * up), records until the scenario's tail is over and returns its metrics.
 */
export async function measureScenario(scenario, { evaluate, readFocus, sleep }) {
  const { events, recordMs } = buildSchedule(scenario);
  const before = await readFocus();
  await evaluate(RECORDER_START);
  await evaluate(playExpression(events));
  // The tail plus a margin; keys the page did not get through by then show as seen < sent.
  await sleep(recordMs + STOP_MARGIN_MS);
  const raw = JSON.parse(await evaluate(RECORDER_STOP));
  const sent = events.filter((event) => event.type === 'keydown').length;
  const metrics = computeMetrics(raw, sent, scenario.kind);
  // A page without the system focus moves document.activeElement without a focusin event.
  if (metrics.moves === 0 && signature(before) !== signature(await readFocus())) {
    throw new Error(LOST_FOCUS_MESSAGE);
  }
  return { name: scenario.name, ...metrics };
}

/**
 * Runs the pairs `passes` times. Each pair starts with a fresh parking. `tracing` ({ start, stop })
 * wraps the last pass only; stop returns the trace events.
 * @param {{ deps: any, only: string[], passes: number,
 *   tracing?: { start: () => Promise<unknown>, stop: () => Promise<unknown[]> } | null }} options
 */
export async function runMeasurement({ deps, only, passes, tracing = null }) {
  if (!(await deps.evaluate(HAS_FOCUS_EXPRESSION))) throw new Error(LOST_FOCUS_MESSAGE);
  const driver = createFocusDriver(deps);
  const result = [];
  let traceEvents = null;
  for (let pass = 0; pass < passes; pass++) {
    const traced = tracing !== null && pass === passes - 1;
    if (traced) await tracing.start();
    const scenarios = [];
    for (const name of only) {
      await driver.parkAndEnter();
      for (const scenario of PAIRS[name]) scenarios.push(await measureScenario(scenario, deps));
    }
    if (traced) traceEvents = await tracing.stop();
    result.push({ scenarios });
  }
  return { passes: result, traceEvents };
}

/** Collects the events of a CDP trace between start() and stop(). */
export function createTraceRecorder(cdp, socket, { completeTimeoutMs = 180_000 } = {}) {
  const events = [];
  let complete;
  const completed = new Promise((resolve) => {
    complete = resolve;
  });
  socket.addEventListener('message', (message) => {
    let data;
    try {
      data = JSON.parse(message.data);
    } catch {
      return;
    }
    if (data.method === 'Tracing.dataCollected') {
      // A loop: spreading a large chunk into push() overflows the argument limit.
      for (const event of data.params.value) events.push(event);
    } else if (data.method === 'Tracing.tracingComplete') complete();
  });
  return {
    start: () =>
      cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
          includedCategories: [
            'devtools.timeline',
            'toplevel',
            'cc',
            'gpu',
            'loading',
            'blink',
            'ipc',
            'mojom',
            'viz',
            'input',
          ],
        },
      }),
    async stop() {
      await cdp.send('Tracing.end');
      let timer;
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`The trace did not complete in ${completeTimeoutMs} ms`)),
          completeTimeoutMs,
        );
      });
      try {
        await Promise.race([completed, timeout]);
      } finally {
        clearTimeout(timer);
      }
      return events;
    },
  };
}

// ---- Output ----

const TABLE_COLUMNS = [
  ['scenario', 'name'],
  ['moves', 'moves'],
  ['keys', (s) => `${s.seen}/${s.sent}`],
  ['step ms', 'stepMs'],
  ['fps', 'fps'],
  ['slow frames', 'slowFrames'],
  ['worst frame', 'worstFrameMs'],
  ['long task ms', 'longTaskMs'],
  ['max key wait', 'maxKeyWaitMs'],
  ['moves after release', 'movesAfterRelease'],
];

export const cell = (value) => (value === null || value === undefined ? '-' : String(value));

export function renderTable(rows) {
  const widths = rows[0].map((_, c) => Math.max(...rows.map((row) => row[c].length)));
  return rows
    .map((row) =>
      row
        .map((text, c) => (c === 0 ? text.padEnd(widths[c]) : text.padStart(widths[c])))
        .join('  '),
    )
    .join('\n');
}

const headers = () => TABLE_COLUMNS.map(([title]) => title);

/** One table for a pass: a row per scenario, null as `-`. */
export function formatPassTable(scenarios) {
  return renderTable([
    headers(),
    ...scenarios.map((s) =>
      TABLE_COLUMNS.map(([, key]) => cell(typeof key === 'function' ? key(s) : s[key])),
    ),
  ]);
}

// ---- Warm passes ----

const WARM_METRICS = [
  'moves',
  'stepMs',
  'fps',
  'slowFrames',
  'worstFrameMs',
  'longTasks',
  'longTaskMs',
  'maxKeyWaitMs',
  'movesAfterRelease',
];
const RANGED_METRICS = ['stepMs', 'fps', 'longTaskMs', 'maxKeyWaitMs'];

const round1 = (n) => Math.round(n * 10) / 10;

export function statOf(values) {
  const present = values.filter((v) => v !== null && v !== undefined);
  if (!present.length) return { median: null, min: null, max: null };
  return {
    median: round1(median(present)),
    min: Math.min(...present),
    max: Math.max(...present),
  };
}

/**
 * Per scenario and metric the median, min and max over the warm passes (passes 2 to n; the first
 * pass is cold and never enters). Nulls are left out; `seen` is the lowest. Null below two passes.
 */
export function summarizeWarm(passes) {
  if (passes.length < 2) return null;
  const warm = passes.slice(1);
  return warm[0].scenarios.map((first) => {
    const runs = warm.map((pass) => pass.scenarios.find((s) => s.name === first.name));
    return {
      name: first.name,
      sent: first.sent,
      seen: Math.min(...runs.map((run) => run.seen)),
      stats: Object.fromEntries(
        WARM_METRICS.map((key) => [key, statOf(runs.map((run) => run[key]))]),
      ),
    };
  });
}

/** The budgets of tv:measure (see tv-budgets-lib.mjs): the least frames per second of a held key. */
export const MEASURE_BUDGETS = {
  file: 'tv-measure-budgets.json',
  keys: PAIRS['rows-held'].map((scenario) => scenario.name),
  optional: [],
  unit: 'fps',
  missed: 'under',
};

/** Scenario name -> its warm median of frames per second; empty without a warm pass. */
export function warmFps(passes) {
  const warm = summarizeWarm(passes) ?? [];
  return Object.fromEntries(warm.map((scenario) => [scenario.name, scenario.stats.fps.median]));
}

/** `25.1 [19.4-27]`: the median, and the range unless min equals max. */
export function formatStat(stat) {
  if (stat.median === null) return '-';
  return stat.min === stat.max ? String(stat.median) : `${stat.median} [${stat.min}-${stat.max}]`;
}

/** The warm summary as a table with the same columns as a pass; ranges on the four timing ones. */
export function formatWarmTable(summary, passCount) {
  const rows = summary.map((item) =>
    TABLE_COLUMNS.map(([, key]) => {
      if (typeof key === 'function') return key(item);
      if (key === 'name') return item.name;
      return RANGED_METRICS.includes(key)
        ? formatStat(item.stats[key])
        : cell(item.stats[key].median);
    }),
  );
  return [`Warm passes 2 to ${passCount} (median)`, renderTable([headers(), ...rows])].join('\n');
}

// ---- Comparison ----

const COMPARED = ['fps', 'longTaskMs', 'moves', 'stepMs', 'maxKeyWaitMs'];

/** Parses a saved result; throws when it is not one. */
export function parseResultFile(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('The comparison file is not valid JSON.');
  }
  const valid =
    data !== null &&
    Array.isArray(data.passes) &&
    data.passes.length > 0 &&
    data.passes.every(
      (pass) =>
        pass !== null &&
        Array.isArray(pass.scenarios) &&
        pass.scenarios.every((s) => s !== null && typeof s.name === 'string'),
    );
  if (!valid) throw new Error('The comparison file is not a tv:measure result.');
  return data;
}

/** ` (+x %)` from two values; empty when either is missing or the old one is 0. */
function percentText(oldValue, newValue) {
  if (oldValue === null || newValue === null || oldValue === undefined || newValue === undefined) {
    return '';
  }
  if (oldValue === 0) return '';
  const percent = Math.round(((newValue - oldValue) / oldValue) * 100);
  return ` (${percent >= 0 ? '+' : ''}${percent} %)`;
}

export const formatChange = (oldValue, newValue) =>
  `${cell(oldValue)} -> ${cell(newValue)}${percentText(oldValue, newValue)}`;

/** Lines comparing the new run with the old one: the cold pass, then the warm medians. */
export function formatComparison(oldRun, newRun) {
  const label = oldRun.label ?? 'the old run';
  const lines = [`Cold pass compared with ${label}`];
  const oldCold = oldRun.passes[0].scenarios;
  for (const scenario of newRun.passes[0].scenarios) {
    const before = oldCold.find((s) => s.name === scenario.name);
    if (!before) {
      lines.push(`  ${scenario.name}: new`);
      continue;
    }
    const parts = COMPARED.map((key) => `${key} ${formatChange(before[key], scenario[key])}`);
    lines.push(`  ${scenario.name}: ${parts.join(', ')}`);
  }
  lines.push(`Warm passes compared with ${label}`);
  const oldWarm = summarizeWarm(oldRun.passes);
  const newWarm = summarizeWarm(newRun.passes);
  if (!oldWarm || !newWarm) {
    const missing = !oldWarm && !newWarm ? 'both runs' : !oldWarm ? 'the old run' : 'the new run';
    lines.push(`  no warm passes in ${missing}`);
    return lines.join('\n');
  }
  for (const item of newWarm) {
    const before = oldWarm.find((o) => o.name === item.name);
    if (!before) {
      lines.push(`  ${item.name}: new`);
      continue;
    }
    const parts = COMPARED.map((key) => {
      const [o, n] = [before.stats[key], item.stats[key]];
      return `${key} ${formatStat(o)} -> ${formatStat(n)}${percentText(o.median, n.median)}`;
    });
    lines.push(`  ${item.name}: ${parts.join(', ')}`);
  }
  return lines.join('\n');
}

// ---- Trace ----

/**
 * Self time per event name on the page's main thread (CrRendererMain): an event's dur minus the
 * dur of its direct children, over complete events, found by a stack sweep. Times in ms.
 */
export function summarizeTrace(events, moves, { top = 20 } = {}) {
  const thread = events.find(
    (e) => e.ph === 'M' && e.name === 'thread_name' && e.args?.name === 'CrRendererMain',
  );
  if (!thread) throw new Error('The trace has no CrRendererMain thread.');
  const own = events
    .filter((e) => e.ph === 'X' && e.pid === thread.pid && e.tid === thread.tid && e.dur > 0)
    .sort((a, b) => a.ts - b.ts || b.dur - a.dur);
  const selfUs = new Map();
  const stack = [];
  const close = (entry) => {
    const self = Math.max(0, entry.dur - entry.childDur);
    selfUs.set(entry.name, (selfUs.get(entry.name) ?? 0) + self);
  };
  for (const e of own) {
    while (stack.length && stack[stack.length - 1].end <= e.ts) close(stack.pop());
    if (stack.length) stack[stack.length - 1].childDur += e.dur;
    stack.push({ name: e.name, dur: e.dur, end: e.ts + e.dur, childDur: 0 });
  }
  while (stack.length) close(stack.pop());
  return [...selfUs.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
    .slice(0, top)
    .map(([name, us]) => ({
      name,
      totalMs: us / 1000,
      msPerMove: moves > 0 ? us / 1000 / moves : null,
    }));
}

export function formatTraceSummary(rows) {
  const lines = rows.map(
    (r) =>
      `${r.totalMs.toFixed(1).padStart(9)} ms ${(r.msPerMove === null ? '-' : r.msPerMove.toFixed(2)).padStart(8)} ms/move  ${r.name}`,
  );
  return ['Main thread self time, top events', ...lines].join('\n');
}
