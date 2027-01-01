import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkBudgets, exitCodeOf, formatBudgetTable } from './tv-budgets-lib.mjs';
import {
  FOCUS_EXPRESSION,
  HOME_READY_EXPRESSION,
  HAS_FOCUS_EXPRESSION,
  MEASURE_BUDGETS,
  PAIRS,
  PAIR_NAMES,
  RECORDER_SOURCE,
  RECORDER_START,
  RECORDER_VERSION,
  RECORDER_STOP,
  buildSchedule,
  computeMetrics,
  defaultLabel,
  createFocusDriver,
  createTraceRecorder,
  installRecorder,
  formatComparison,
  formatPassTable,
  formatTraceSummary,
  formatWarmTable,
  hashText,
  holdRepeatOffsets,
  measureScenario,
  parseMeasureArgs,
  parseResultFile,
  playExpression,
  runMeasurement,
  summarizeTrace,
  summarizeWarm,
  tracePath,
  warmFps,
} from './tv-measure-lib.mjs';

const NOW = new Date(2026, 11, 20, 9, 5, 7);

const rawSamples = (over: Record<string, unknown> = {}) => ({
  keys: [] as number[][],
  ups: [] as number[],
  focus: [] as number[],
  frames: [] as number[],
  long: [] as number[],
  ...over,
});

describe('parseMeasureArgs', () => {
  it('uses the defaults, a local timestamp label and the device tv', () => {
    expect(parseMeasureArgs([], {}, NOW)).toEqual({
      label: '20261220-090507',
      passes: 3,
      launch: true,
      only: PAIR_NAMES,
      compare: null,
      trace: false,
      out: 'perf-results/tv-measure-20261220-090507.json',
      device: 'tv',
      waitSec: 60,
      checkBudgets: true,
      budgets: null,
    });
  });

  it('reads every option', () => {
    const args = parseMeasureArgs(
      [
        '--label',
        'a.b_c-1',
        '--passes',
        '5',
        '--only',
        'rows-held,rows',
        '--compare',
        'old.json',
        '--trace',
        '--out',
        'x.json',
        '--device',
        'lg',
        '--wait',
        '12.5',
        '--no-launch',
        '--budgets',
        'b.json',
      ],
      {},
      NOW,
    );
    expect(args).toEqual({
      label: 'a.b_c-1',
      passes: 5,
      launch: false,
      only: ['rows', 'rows-held'],
      compare: 'old.json',
      trace: true,
      out: 'x.json',
      device: 'lg',
      waitSec: 12.5,
      checkBudgets: true,
      budgets: 'b.json',
    });
  });

  it('puts the label into the default output name and takes the device from WEBOS_DEVICE', () => {
    const args = parseMeasureArgs(['--label', 'base'], { WEBOS_DEVICE: 'other' }, NOW);
    expect(args.out).toBe('perf-results/tv-measure-base.json');
    expect(args.device).toBe('other');
  });

  it('prefers --device over WEBOS_DEVICE', () => {
    expect(parseMeasureArgs(['--device', 'x'], { WEBOS_DEVICE: 'y' }, NOW).device).toBe('x');
  });

  it.each([
    [['--nope', '1'], 'Unknown option --nope'],
    [['stray'], 'Unexpected argument "stray"'],
    [['--passes'], '--passes needs a value'],
    [['--label', 'a b'], '--label may only use'],
    [['--label', 'ä'], '--label may only use'],
    [['--passes', '0'], '--passes needs a whole number from 1 to 9'],
    [['--passes', '10'], '--passes needs a whole number from 1 to 9'],
    [['--passes', '2.5'], '--passes needs a whole number from 1 to 9'],
    [['--passes', 'two'], '--passes needs a whole number from 1 to 9'],
    [
      ['--only', 'rows,nope'],
      'Unknown pair "nope"; valid pairs: rows, rows-quick, row-held, rows-held',
    ],
    [['--wait', '0'], '--wait needs a positive number'],
    [['--wait', 'x'], '--wait needs a positive number'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseMeasureArgs(argv, {}, NOW)).toThrow(message);
  });
});

describe('tracePath', () => {
  it('swaps the .json ending for .trace.json', () => {
    expect(tracePath('perf-results/a.json')).toBe('perf-results/a.trace.json');
    expect(tracePath('perf-results/a')).toBe('perf-results/a.trace.json');
  });
});

describe('hold schedule', () => {
  it('presses at 0, repeats from 500 every 50 ms below the hold time and releases at the hold time', () => {
    const { events, recordMs } = buildSchedule(PAIRS['row-held'][0]);
    expect(events[0]).toEqual({ at: 0, type: 'keydown', key: 'right', repeat: false });
    const repeats = events.filter((e) => e.repeat).map((e) => e.at);
    expect(repeats[0]).toBe(500);
    expect(repeats[1]).toBe(550);
    expect(repeats[repeats.length - 1]).toBe(1450);
    expect(repeats).toHaveLength(20);
    expect(events[events.length - 1]).toEqual({
      at: 1500,
      type: 'keyup',
      key: 'right',
      repeat: false,
    });
    expect(recordMs).toBe(3000);
  });

  it('has no repeat for a hold of 500 ms or less', () => {
    expect(holdRepeatOffsets(500)).toEqual([]);
    expect(holdRepeatOffsets(300)).toEqual([]);
    expect(holdRepeatOffsets(501)).toEqual([500]);
  });
});

describe('tap schedule', () => {
  it('sends six presses, each a keydown then a keyup, and records 600 ms after the last', () => {
    const { events, recordMs } = buildSchedule(PAIRS.rows[0]);
    expect(events).toHaveLength(12);
    expect(events.slice(0, 2).map((e) => e.type)).toEqual(['keydown', 'keyup']);
    expect(events.filter((e) => e.type === 'keydown').map((e) => e.at)).toEqual([
      0, 400, 800, 1200, 1600, 2000,
    ]);
    expect(events.every((e) => !e.repeat)).toBe(true);
    expect(recordMs).toBe(2600);
  });

  it('paces the quick pair at 150 ms', () => {
    const { events, recordMs } = buildSchedule(PAIRS['rows-quick'][1]);
    expect(events[events.length - 1]!.at).toBe(750);
    expect(recordMs).toBe(1350);
  });
});

describe('playExpression', () => {
  it('names the keys the way the page expects and calls the player', () => {
    const expression = playExpression([{ at: 5, type: 'keydown', key: 'down', repeat: true }]);
    expect(expression).toBe(
      'window.__tvMeasure.play([{"at":5,"type":"keydown","key":"ArrowDown","repeat":true}])',
    );
  });

  it('is the only key source: the lib does not use CDP input any more', () => {
    const source = readFileSync('scripts/tv-measure-lib.mjs', 'utf-8');
    expect(source).not.toContain('Input.dispatchKeyEvent');
  });
});

const metrics = (raw: ReturnType<typeof rawSamples>, sent: number, kind = 'taps') =>
  computeMetrics(raw, sent, kind);

describe('computeMetrics', () => {
  it('reports sent and seen keydowns', () => {
    const m = metrics(
      rawSamples({
        keys: [
          [0, 1, 2],
          [1, 3, 4],
        ],
      }),
      5,
    );
    expect(m.sent).toBe(5);
    expect(m.seen).toBe(2);
  });

  it('counts focus moves', () => {
    expect(metrics(rawSamples({ focus: [100, 250, 400, 551] }), 1).moves).toBe(4);
  });

  it('gives the median gap of a tapped scenario for an odd number of gaps', () => {
    expect(metrics(rawSamples({ focus: [0, 100, 300, 350] }), 1).stepMs).toBe(100);
  });

  it('gives the mean of the two middle gaps, rounded, for an even number of gaps', () => {
    // gaps 100, 151, 400 and 40 sorted: 40 100 151 400 -> (100 + 151) / 2 = 125.5
    expect(metrics(rawSamples({ focus: [0, 100, 251, 651, 691] }), 1).stepMs).toBe(126);
  });

  it('drops the first gap of a held scenario', () => {
    const raw = rawSamples({ focus: [0, 500, 540, 600, 640] });
    expect(metrics(raw, 1, 'hold').stepMs).toBe(40);
    expect(metrics(raw, 1, 'taps').stepMs).toBe(50);
  });

  it('has no step below two moves when tapped and below three when held', () => {
    expect(metrics(rawSamples({ focus: [100] }), 1).stepMs).toBeNull();
    expect(metrics(rawSamples(), 1).stepMs).toBeNull();
    expect(metrics(rawSamples({ focus: [100, 600] }), 1).stepMs).toBe(500);
    expect(metrics(rawSamples({ focus: [100, 600] }), 1, 'hold').stepMs).toBeNull();
    expect(metrics(rawSamples({ focus: [100, 600, 650] }), 1, 'hold').stepMs).toBe(50);
  });

  it('takes the largest key wait and rounds it', () => {
    const m = metrics(
      rawSamples({
        keys: [
          [0, 10, 15],
          [0, 20, 120.6],
          [0, 30, 31],
        ],
      }),
      3,
    );
    expect(m.maxKeyWaitMs).toBe(101);
  });

  it('has a key wait of 0 without keydowns', () => {
    expect(metrics(rawSamples(), 0).maxKeyWaitMs).toBe(0);
  });

  it('gives fps from frames over their summed gaps, one decimal', () => {
    const m = metrics(rawSamples({ frames: [100, 100, 100] }), 1);
    expect(m.fps).toBe(10);
    expect(metrics(rawSamples({ frames: [60, 60, 60] }), 1).fps).toBe(16.7);
  });

  it('has fps 0 without frames', () => {
    const m = metrics(rawSamples(), 1);
    expect(m.fps).toBe(0);
    expect(m.slowFrames).toBe(0);
    expect(m.worstFrameMs).toBe(0);
  });

  it('counts frame gaps over 50 ms as slow and reports the worst', () => {
    const m = metrics(rawSamples({ frames: [16, 50, 51, 120.4] }), 1);
    expect(m.slowFrames).toBe(2);
    expect(m.worstFrameMs).toBe(120);
  });

  it('counts long tasks and sums their duration', () => {
    const m = metrics(rawSamples({ long: [60, 80.4, 100] }), 1);
    expect(m.longTasks).toBe(3);
    expect(m.longTaskMs).toBe(240);
    expect(metrics(rawSamples(), 1)).toMatchObject({ longTasks: 0, longTaskMs: 0 });
  });

  it('has no moves after release without a keyup', () => {
    expect(metrics(rawSamples({ focus: [100, 200] }), 1).movesAfterRelease).toBeNull();
  });

  it('counts moves more than 20 ms after the keyup was handled', () => {
    const at = (focus: number[]) =>
      metrics(rawSamples({ ups: [1000], focus }), 1).movesAfterRelease;
    expect(at([900, 1020])).toBe(0);
    expect(at([900, 1021])).toBe(1);
    expect(at([1021, 1500, 2000])).toBe(3);
  });

  it('measures the release against the last keyup', () => {
    const m = metrics(
      rawSamples({
        ups: [500, 1000],
        focus: [700, 1100],
      }),
      1,
    );
    expect(m.movesAfterRelease).toBe(1);
  });
});

describe('formatPassTable', () => {
  const scenario = {
    name: 'rows-down',
    moves: 6,
    seen: 21,
    sent: 21,
    stepMs: null,
    fps: 31.5,
    slowFrames: 2,
    worstFrameMs: 120,
    longTaskMs: 300,
    maxKeyWaitMs: 40,
    movesAfterRelease: null,
  };

  it('has a header with the columns in order and a row per scenario, null as -', () => {
    const lines = formatPassTable([
      scenario,
      { ...scenario, name: 'rows-up', stepMs: 410, seen: 18 },
    ]).split('\n');
    expect(lines).toHaveLength(3);
    const header = lines[0]!.split(/\s{2,}/);
    expect(header).toEqual([
      'scenario',
      'moves',
      'keys',
      'step ms',
      'fps',
      'slow frames',
      'worst frame',
      'long task ms',
      'max key wait',
      'moves after release',
    ]);
    expect(lines[1]!.split(/\s{2,}/)).toEqual([
      'rows-down',
      '6',
      '21/21',
      '-',
      '31.5',
      '2',
      '120',
      '300',
      '40',
      '-',
    ]);
    expect(lines[2]!.split(/\s{2,}/).slice(2, 4)).toEqual(['18/21', '410']);
  });
});

describe('comparison', () => {
  const run = (label: string, scenarios: Record<string, unknown>[], extraPass = false) => ({
    label,
    passes: [{ scenarios }, ...(extraPass ? [{ scenarios }] : [])],
  });
  const base = { moves: 6, stepMs: 400, maxKeyWaitMs: 50, longTaskMs: 200, fps: 10 };

  it('prints old -> new with the change in percent, up and down', () => {
    const text = formatComparison(
      run('old', [{ name: 'a', ...base }]),
      run('new', [{ name: 'a', ...base, fps: 15, longTaskMs: 100, moves: 6 }]),
    );
    expect(text).toContain('fps 10 -> 15 (+50 %)');
    expect(text).toContain('longTaskMs 200 -> 100 (-50 %)');
    expect(text).toContain('moves 6 -> 6 (+0 %)');
    expect(text).toContain('Cold pass compared with old');
  });

  it('gives no percent when the old value is 0 or a value is null', () => {
    const text = formatComparison(
      run('old', [{ name: 'a', ...base, longTaskMs: 0, stepMs: null }]),
      run('new', [{ name: 'a', ...base, longTaskMs: 90, stepMs: 300, maxKeyWaitMs: null }]),
    );
    expect(text).toContain('longTaskMs 0 -> 90,');
    expect(text).toContain('stepMs - -> 300,');
    expect(text).toContain('maxKeyWaitMs 50 -> -');
    expect(text).not.toMatch(/longTaskMs 0 -> 90 \(/);
  });

  it('marks a scenario or pass missing in the old run as new', () => {
    const text = formatComparison(
      run('old', [{ name: 'a', ...base }]),
      run(
        'new',
        [
          { name: 'a', ...base },
          { name: 'b', ...base },
        ],
        true,
      ),
    );
    expect(text).toContain('  b: new');
    expect(text.split('\n').filter((l) => l.endsWith(': new'))).toHaveLength(1);
  });

  it('accepts a result and rejects malformed files', () => {
    const good = JSON.stringify(run('x', [{ name: 'a' }]));
    expect(parseResultFile(good).label).toBe('x');
    expect(() => parseResultFile('nope')).toThrow('not valid JSON');
    expect(() => parseResultFile('null')).toThrow('not a tv:measure result');
    expect(() => parseResultFile('{}')).toThrow('not a tv:measure result');
    expect(() => parseResultFile('{"passes":[{}]}')).toThrow('not a tv:measure result');
    expect(() => parseResultFile('{"passes":[{"scenarios":[{"fps":1}]}]}')).toThrow(
      'not a tv:measure result',
    );
  });
});

describe('summarizeTrace', () => {
  const thread = { ph: 'M', name: 'thread_name', pid: 1, tid: 7, args: { name: 'CrRendererMain' } };
  const ev = (name: string, ts: number, dur: number, tid = 7) => ({
    ph: 'X',
    name,
    pid: 1,
    tid,
    ts,
    dur,
  });

  it('subtracts a parent children from its self time and counts a grandchild against its parent only', () => {
    const rows = summarizeTrace(
      [thread, ev('parent', 0, 10_000), ev('child', 1000, 6000), ev('grand', 2000, 2000)],
      1,
    );
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.totalMs]));
    expect(byName).toEqual({ parent: 4, child: 4, grand: 2 });
  });

  it('ignores events of other threads and non-complete events', () => {
    const rows = summarizeTrace(
      [
        thread,
        ev('main', 0, 1000),
        ev('other', 0, 9000, 8),
        { ...ev('instant', 0, 5000), ph: 'B' },
      ],
      1,
    );
    expect(rows.map((r) => r.name)).toEqual(['main']);
  });

  it('treats an event starting when another ends as a sibling and puts the longer first on equal start', () => {
    const rows = summarizeTrace(
      [thread, ev('short', 0, 1000), ev('long', 0, 3000), ev('after', 3000, 1000)],
      1,
    );
    const byName = Object.fromEntries(rows.map((r) => [r.name, r.totalMs]));
    expect(byName).toEqual({ long: 2, short: 1, after: 1 });
  });

  it('sums by name, sorts by self time, limits to the top and gives ms per move', () => {
    const events = [
      thread,
      ev('a', 0, 2000),
      ev('b', 5000, 4000),
      ev('a', 10_000, 3000),
      ev('c', 20_000, 100),
    ];
    const rows = summarizeTrace(events, 5, { top: 2 });
    expect(rows).toEqual([
      { name: 'a', totalMs: 5, msPerMove: 1 },
      { name: 'b', totalMs: 4, msPerMove: 0.8 },
    ]);
  });

  it('has no ms per move without moves', () => {
    expect(summarizeTrace([thread, ev('a', 0, 1000)], 0)[0]!.msPerMove).toBeNull();
  });

  it('breaks equal self times by name and defaults to the top 20', () => {
    const many = Array.from({ length: 25 }, (_, i) =>
      ev(`e${String(i).padStart(2, '0')}`, i * 10, 5),
    );
    const rows = summarizeTrace([thread, ...many.reverse()], 1);
    expect(rows).toHaveLength(20);
    expect(rows[0]!.name).toBe('e00');
  });

  it('fails without a CrRendererMain thread', () => {
    expect(() => summarizeTrace([ev('a', 0, 10)], 1)).toThrow('no CrRendererMain thread');
  });

  it('formats a line per event with total and per move', () => {
    const text = formatTraceSummary([
      { name: 'Layout', totalMs: 12.34, msPerMove: 1.234 },
      { name: 'Paint', totalMs: 1, msPerMove: null },
    ]);
    expect(text).toContain('12.3 ms');
    expect(text).toContain('1.23 ms/move  Layout');
    expect(text).toContain('-');
  });
});

describe('createTraceRecorder', () => {
  const fakeSocket = () => {
    let listener: (m: { data: string }) => void = () => {};
    return {
      addEventListener: (_: string, fn: typeof listener) => (listener = fn),
      emit: (message: unknown) => listener({ data: JSON.stringify(message) }),
    };
  };

  it('collects the events until tracingComplete', async () => {
    const socket = fakeSocket();
    const send = vi.fn().mockResolvedValue({});
    const recorder = createTraceRecorder({ send }, socket);
    await recorder.start();
    socket.emit({ method: 'Tracing.dataCollected', params: { value: [{ name: 'a' }] } });
    socket.emit({ method: 'Tracing.dataCollected', params: { value: [{ name: 'b' }] } });
    socket.emit({ id: 9 });
    const stopped = recorder.stop();
    socket.emit({ method: 'Tracing.tracingComplete', params: {} });
    expect(await stopped).toEqual([{ name: 'a' }, { name: 'b' }]);
    expect(send.mock.calls.map((c) => c[0])).toEqual(['Tracing.start', 'Tracing.end']);
    expect(send.mock.calls[0]![1].transferMode).toBe('ReportEvents');
  });

  it('collects one chunk of 200,000 events whole', async () => {
    const socket = fakeSocket();
    const recorder = createTraceRecorder({ send: vi.fn().mockResolvedValue({}) }, socket);
    const chunk = Array.from({ length: 200_000 }, (_, i) => ({ i }));
    socket.emit({ method: 'Tracing.dataCollected', params: { value: chunk } });
    const stopped = recorder.stop();
    socket.emit({ method: 'Tracing.tracingComplete', params: {} });
    expect(await stopped).toHaveLength(200_000);
  });

  it('fails when the trace never completes', async () => {
    const recorder = createTraceRecorder({ send: vi.fn().mockResolvedValue({}) }, fakeSocket(), {
      completeTimeoutMs: 5,
    });
    await expect(recorder.stop()).rejects.toThrow('did not complete');
  });
});

// The events a play expression carries, with the key as its short name; null for other expressions.
const playedEvents = (expression: string) => {
  const prefix = 'window.__tvMeasure.play(';
  if (!expression.startsWith(prefix)) return null;
  const events: { type: string; key: string; at: number }[] = JSON.parse(
    expression.slice(prefix.length, -1),
  );
  return events.map((e) => ({ ...e, key: e.key.replace('Arrow', '').toLowerCase() }));
};

describe('createFocusDriver', () => {
  const setup = (
    initial: Record<string, unknown>,
    onKey?: (
      key: string,
      state: Record<string, unknown> & { x: number; y: number; topbar: boolean },
    ) => void,
  ) => {
    const state = { desc: 'start', topbar: false, card: false, x: 0, y: 0, ...initial };
    const sent: string[] = [];
    const driver = createFocusDriver({
      evaluate: async (expression: string) => {
        for (const e of playedEvents(expression) ?? []) {
          if (e.type !== 'keydown') continue;
          sent.push(e.key);
          onKey?.(e.key, state);
        }
      },
      readFocus: async () => ({ ...state }),
      sleep: async () => {},
    });
    return { driver, sent };
  };

  it('presses Up until the top bar, then Down until a card', async () => {
    const { driver, sent } = setup({ card: true, desc: 'c', x: 5 }, (key, s) => {
      if (key === 'up')
        Object.assign(s, {
          topbar: !s.topbar && s.y === 1,
          card: false,
          y: s.y + 1,
          desc: 'u' + s.y,
        });
      else Object.assign(s, { topbar: false, card: true, x: s.x + 1, desc: 'row' });
    });
    await driver.parkAndEnter();
    expect(sent).toEqual(['up', 'up', 'down']);
  });

  it('does not press Up when the focus is already in the top bar', async () => {
    const { driver, sent } = setup({ topbar: true }, (_key, s) => {
      Object.assign(s, { topbar: false, card: true, x: 9 });
    });
    await driver.parkAndEnter();
    expect(sent).toEqual(['down']);
  });

  it('fails when the first key does not move the focus', async () => {
    const { driver } = setup({ card: true });
    await expect(driver.parkAndEnter()).rejects.toThrow('Key events do not reach the app.');
  });

  it('names where the focus is when parking fails after 12 presses', async () => {
    let n = 0;
    const { driver, sent } = setup({}, (_k, s) => {
      s.x = ++n;
      s.desc = 'stuck';
    });
    await expect(driver.parkAndEnter()).rejects.toThrow(
      'Could not park the focus in the top bar: it is on stuck.',
    );
    expect(sent).toHaveLength(12);
  });

  it('names where the focus is when entering fails after 6 presses', async () => {
    let n = 0;
    const { driver, sent } = setup({ topbar: true }, (_k, s) => {
      s.x = ++n;
      s.desc = 'bar-item';
    });
    await expect(driver.parkAndEnter()).rejects.toThrow(
      'Could not move the focus onto a row card: it is on bar-item.',
    );
    expect(sent).toHaveLength(6);
  });

  it('checks that keys arrive only on the first key press', async () => {
    let ignoreUp = false;
    const { driver, sent } = setup({ topbar: true }, (key, s) => {
      if (key === 'up') {
        if (ignoreUp) {
          ignoreUp = false;
          return;
        }
        Object.assign(s, { topbar: true, card: false, x: s.x + 1 });
      } else Object.assign(s, { topbar: false, card: true, x: s.x + 1 });
    });
    await driver.parkAndEnter();
    // A press that moves nothing is now only retried: the keys have proven to arrive.
    ignoreUp = true;
    await driver.parkAndEnter();
    expect(sent).toEqual(['down', 'up', 'up', 'down']);
  });
});

describe('createFocusDriver waiting', () => {
  const clocked = (
    changeAfterMs: number | null,
    initial: Record<string, unknown> = { topbar: true },
  ) => {
    let t = 0;
    const sleeps: number[] = [];
    const sent: string[] = [];
    let pressedAt: number | null = null;
    const base = { desc: 'start', topbar: false, card: false, x: 0, y: 0, ...initial };
    const driver = createFocusDriver({
      evaluate: async (expression: string) => {
        for (const e of playedEvents(expression) ?? []) {
          if (e.type !== 'keydown') continue;
          sent.push(e.key);
          pressedAt = t;
        }
      },
      readFocus: async () =>
        changeAfterMs !== null && pressedAt !== null && t - pressedAt >= changeAfterMs
          ? { ...base, topbar: false, card: true, x: 1 }
          : { ...base },
      sleep: async (ms: number) => {
        sleeps.push(ms);
        t += ms;
      },
    });
    return { driver, sleeps, sent, now: () => t };
  };

  it('waits for a change that arrives after 900 ms and sends no second key', async () => {
    const { driver, sent } = clocked(900);
    await driver.parkAndEnter();
    expect(sent).toEqual(['down']);
  });

  it('fails after 2000 ms when the first key never moves the focus', async () => {
    const { driver, sent, now } = clocked(null);
    await expect(driver.parkAndEnter()).rejects.toThrow('Key events do not reach the app.');
    expect(sent).toEqual(['down']);
    expect(now()).toBe(2000);
  });

  it('settles 700 ms after the change when entering, polling every 100 ms before', async () => {
    const { driver, sleeps } = clocked(300);
    await driver.parkAndEnter();
    expect(sleeps).toEqual([100, 100, 100, 700]);
  });

  it('settles 300 ms after the change when parking', async () => {
    const { driver, sleeps } = clocked(100, { card: true, x: 5 });
    // The scripted focus lands on a card after the key, so the Up press is the only one parking.
    await expect(driver.parkAndEnter()).rejects.toThrow('Could not park');
    expect(sleeps.slice(0, 2)).toEqual([100, 300]);
  });

  it('counts a later key that does not move as an attempt and ends with the maximum', async () => {
    let t = 0;
    let moved = false;
    const sent: string[] = [];
    const driver = createFocusDriver({
      evaluate: async (expression: string) => {
        for (const e of playedEvents(expression) ?? []) {
          if (e.type !== 'keydown') continue;
          sent.push(e.key);
          moved = moved || sent.length === 1;
        }
      },
      readFocus: async () => ({
        desc: 'f',
        topbar: true,
        card: false,
        x: moved ? 1 : 0,
        y: 0,
      }),
      sleep: async (ms: number) => {
        t += ms;
      },
    });
    await expect(driver.parkAndEnter()).rejects.toThrow(
      'Could not move the focus onto a row card: it is on f.',
    );
    // One key moved the focus (verified); the other five found no change within 2000 ms each.
    expect(sent).toHaveLength(6);
    expect(t).toBeGreaterThanOrEqual(5 * 2000);
  });
});

describe('measureScenario and runMeasurement', () => {
  const fake = () => {
    let t = 0;
    const log: string[] = [];
    const plays: { type: string; at: number }[][] = [];
    const focus = { desc: 'f', topbar: false, card: true, x: 0, y: 0 };
    const deps = {
      sleep: async (ms: number) => {
        t += ms;
        log.push(`sleep ${ms}`);
      },
      evaluate: async (expression: string) => {
        const events = playedEvents(expression);
        if (events) {
          log.push('play');
          plays.push(events);
          for (const e of events) {
            if (e.type !== 'keydown') continue;
            focus.x += 1;
            focus.topbar = e.key === 'up';
            focus.card = e.key !== 'up';
          }
        }
        if (expression === RECORDER_START) log.push('start');
        if (expression === RECORDER_STOP) {
          log.push('stop');
          return JSON.stringify(rawSamples({ focus: [1, 2] }));
        }
        return true;
      },
      readFocus: async () => ({ ...focus }),
    };
    return { deps, log, plays, now: () => t };
  };

  it('starts the recorder, plays the whole schedule in one call, records the tail plus 100 ms and returns metrics', async () => {
    const { deps, log, plays, now } = fake();
    const result = await measureScenario(PAIRS.rows[0], deps);
    expect(log).toEqual(['start', 'play', 'sleep 2700', 'stop']);
    expect(plays).toHaveLength(1);
    expect(plays[0]!.filter((e) => e.type === 'keydown').map((e) => e.at)).toEqual([
      0, 400, 800, 1200, 1600, 2000,
    ]);
    expect(now()).toBe(2700);
    expect(result).toMatchObject({ name: 'rows-down', sent: 6, seen: 0, moves: 2 });
  });

  it('names the screensaver when the focus moved but the page reported no focus event', async () => {
    const { deps } = fake();
    const evaluate = deps.evaluate;
    const silent = {
      ...deps,
      evaluate: async (expression: string) =>
        expression === RECORDER_STOP ? JSON.stringify(rawSamples()) : evaluate(expression),
    };
    await expect(measureScenario(PAIRS.rows[0], silent)).rejects.toThrow(
      /screensaver.*Press a key on the remote and run again/,
    );
  });

  it('accepts zero moves when the focus did not move either', async () => {
    const { deps } = fake();
    const evaluate = deps.evaluate;
    const still = {
      ...deps,
      evaluate: async (expression: string) =>
        expression === RECORDER_STOP ? JSON.stringify(rawSamples()) : evaluate(expression),
      readFocus: async () => ({ desc: 'f', topbar: false, card: true, x: 0, y: 0 }),
    };
    await expect(measureScenario(PAIRS.rows[0], still)).resolves.toMatchObject({ moves: 0 });
  });

  it('fails before any key is played when the page has no system focus', async () => {
    const { deps, log } = fake();
    const evaluate = deps.evaluate;
    const blurred = {
      ...deps,
      evaluate: async (expression: string) =>
        expression === HAS_FOCUS_EXPRESSION ? false : evaluate(expression),
    };
    await expect(runMeasurement({ deps: blurred, only: ['rows'], passes: 1 })).rejects.toThrow(
      "The app does not have the TV's focus",
    );
    expect(log).not.toContain('play');
  });

  it('runs the chosen pairs per pass and traces only the last pass', async () => {
    const { deps } = fake();
    const tracing = {
      start: vi.fn().mockResolvedValue(undefined),
      stop: vi.fn().mockResolvedValue([{ a: 1 }]),
    };
    const result = await runMeasurement({ deps, only: ['rows', 'rows-quick'], passes: 2, tracing });
    expect(result.passes).toHaveLength(2);
    expect(result.passes[0]!.scenarios.map((s: { name: string }) => s.name)).toEqual([
      'rows-down',
      'rows-up',
      'rows-down-quick',
      'rows-up-quick',
    ]);
    expect(tracing.start).toHaveBeenCalledTimes(1);
    expect(tracing.stop).toHaveBeenCalledTimes(1);
    expect(result.traceEvents).toEqual([{ a: 1 }]);
  });

  it('has no trace events without tracing', async () => {
    const { deps } = fake();
    const result = await runMeasurement({ deps, only: ['rows'], passes: 1 });
    expect(result.traceEvents).toBeNull();
  });
});

describe('recorder source', () => {
  // The recorder runs in a page, so the tests drive jsdom the way the tool drives the TV: with
  // string expressions evaluated in its global scope. Time, timers and the message channel are
  // stubbed in the page so that a test decides when a task runs.
  const page = (expression: string): unknown => (0, eval)(expression);
  const read = (expression: string) => JSON.parse(page(`JSON.stringify(${expression})`) as string);
  const focusChange = () =>
    page("document.body.dispatchEvent(new Event('focusin', { bubbles: true }))");
  const frame = (t: number) => page(`window.__frames.shift()(${t})`);
  const setNow = (t: number) => page(`window.__now = ${t}`);
  const flushTask = () => page('window.__posts.shift()()');
  const runTimer = () => page('window.__timers.shift().fn()');

  const install = () => {
    page(`
      window.__saved = {
        raf: window.requestAnimationFrame,
        observer: window.PerformanceObserver,
        channel: window.MessageChannel,
        setTimeout: window.setTimeout,
        clearTimeout: window.clearTimeout,
        now: performance.now,
      };
      window.__frames = [];
      window.__posts = [];
      window.__timers = [];
      window.__now = 0;
      window.requestAnimationFrame = function (cb) { window.__frames.push(cb); };
      performance.now = function () { return window.__now; };
      window.setTimeout = function (fn, ms) { window.__timers.push({ fn: fn, ms: ms }); return 1; };
      window.clearTimeout = function () { window.__timers.length = 0; };
      window.MessageChannel = function () {
        var channel = this;
        this.port1 = {};
        this.port2 = {
          postMessage: function () { window.__posts.push(function () { channel.port1.onmessage(); }); },
        };
      };
      delete window.__tvMeasure;
    `);
    page(RECORDER_SOURCE);
    page(`
      window.__log = [];
      document.body.innerHTML = '<button id="b">x</button>';
      document.getElementById('b').focus();
      if (!window.__logging) {
        window.__logging = true;
        ['keydown', 'keyup'].forEach(function (type) {
          document.body.addEventListener(type, function (e) {
            window.__log.push([e.type, e.key, e.keyCode, e.which, e.repeat, e.isTrusted, e.target.id]);
          });
        });
      }
    `);
  };
  const play = (events: { at: number; type: string; key: string; repeat: boolean }[]) =>
    page(`window.__tvMeasure.play(${JSON.stringify(events)})`);
  const down = (at: number, repeat = false) => ({ at, type: 'keydown', key: 'ArrowDown', repeat });
  const up = (at: number) => ({ at, type: 'keyup', key: 'ArrowDown', repeat: false });

  afterEach(() => {
    page(`
      window.requestAnimationFrame = window.__saved.raf;
      window.PerformanceObserver = window.__saved.observer;
      window.MessageChannel = window.__saved.channel;
      window.setTimeout = window.__saved.setTimeout;
      window.clearTimeout = window.__saved.clearTimeout;
      performance.now = window.__saved.now;
      window.__tvMeasure.cancel();
      delete window.__tvMeasure;
      document.body.innerHTML = '';
    `);
  });

  it('dispatches every event in order on the focused element with its codes, bubbling', () => {
    install();
    play([down(0), up(0), down(0, true), up(0)]);
    for (let i = 0; i < 4; i++) flushTask();
    expect(read('window.__log')).toEqual([
      ['keydown', 'ArrowDown', 40, 40, false, false, 'b'],
      ['keyup', 'ArrowDown', 40, 40, false, false, 'b'],
      ['keydown', 'ArrowDown', 40, 40, true, false, 'b'],
      ['keyup', 'ArrowDown', 40, 40, false, false, 'b'],
    ]);
  });

  it('uses the key codes of the four arrows', () => {
    install();
    play(
      ['ArrowLeft', 'ArrowUp', 'ArrowRight'].map((key) => ({
        at: 0,
        type: 'keydown',
        key,
        repeat: false,
      })),
    );
    for (let i = 0; i < 3; i++) flushTask();
    expect(read('window.__log.map(function (l) { return l[2]; })')).toEqual([37, 38, 39]);
  });

  it('does not dispatch an event before it is due', () => {
    install();
    play([down(0), down(100)]);
    flushTask();
    expect(read('window.__log')).toHaveLength(1);
    setNow(50);
    runTimer();
    expect(read('window.__log')).toHaveLength(1);
    setNow(100);
    runTimer();
    expect(read('window.__log')).toHaveLength(2);
  });

  it('queues events that became due while the page was blocked: one per task, none dropped', () => {
    install();
    page(RECORDER_START);
    play([down(0), down(10), down(20)]);
    setNow(100);
    flushTask();
    expect(read('window.__log')).toHaveLength(1);
    expect(read('window.__posts.length')).toBe(1);
    flushTask();
    expect(read('window.__log')).toHaveLength(2);
    flushTask();
    expect(read('window.__log')).toHaveLength(3);
    expect(read('window.__posts.length')).toBe(0);
    // Each sample carries the due time and the later dispatch time.
    expect(read('__tvMeasure.keys')).toEqual([
      [0, 0, 100],
      [0, 10, 100],
      [0, 20, 100],
    ]);
  });

  it('records keydown and keyup samples only while recording and keeps repeat flags', () => {
    install();
    play([down(0), up(0)]);
    flushTask();
    flushTask();
    expect(read('[__tvMeasure.keys, __tvMeasure.ups]')).toEqual([[], []]);
    page(RECORDER_START);
    play([down(0), down(0, true), up(0)]);
    for (let i = 0; i < 3; i++) flushTask();
    expect(read('__tvMeasure.keys')).toEqual([
      [0, 0, 0],
      [1, 0, 0],
    ]);
    expect(read('__tvMeasure.ups')).toEqual([0]);
  });

  it('stop cancels what has not been dispatched: nothing fires afterwards and seen < sent', () => {
    install();
    page(RECORDER_START);
    play([down(0), down(10), down(20)]);
    flushTask();
    const raw = JSON.parse(page(RECORDER_STOP) as string);
    expect(raw.keys).toHaveLength(1);
    setNow(100);
    page('window.__posts.splice(0).forEach(function (f) { f(); })');
    page('window.__timers.splice(0).forEach(function (t) { t.fn(); })');
    expect(read('window.__log')).toHaveLength(1);
  });

  it('starts clean with a second play after a stop', () => {
    install();
    page(RECORDER_START);
    play([down(0), down(500)]);
    flushTask();
    page(RECORDER_STOP);
    page(RECORDER_START);
    setNow(1000);
    play([down(0)]);
    // The first play's pending timer is gone; only the new play delivers.
    expect(read('window.__timers.length')).toBe(0);
    flushTask();
    expect(read('window.__log')).toHaveLength(2);
    expect(read('__tvMeasure.keys')).toEqual([[0, 1000, 1000]]);
  });

  it('records focus changes only while on', () => {
    install();
    focusChange();
    expect(read('__tvMeasure.focus')).toEqual([]);
    page(RECORDER_START);
    focusChange();
    expect(read('__tvMeasure.focus')).toHaveLength(1);
  });

  it('records frame gaps only while on; the first frame after a start is the reference', () => {
    install();
    page(RECORDER_START);
    frame(100);
    frame(130);
    frame(200);
    const raw: Record<string, number[]> = JSON.parse(page(RECORDER_STOP) as string);
    expect(raw.frames).toEqual([30, 70]);
    expect(Object.keys(raw).sort()).toEqual(['focus', 'frames', 'keys', 'long', 'ups']);
  });

  it('requests no frame before the first start', () => {
    install();
    expect(page('window.__frames.length')).toBe(0);
  });

  it('stops requesting frames after a stop: the pending callback runs once and ends the loop', () => {
    install();
    page(RECORDER_START);
    frame(10);
    page(RECORDER_STOP);
    expect(page('window.__frames.length')).toBe(1);
    frame(20);
    expect(page('window.__frames.length')).toBe(0);
  });

  it('runs exactly one loop after start, stop, start', () => {
    install();
    page(RECORDER_START);
    page(RECORDER_STOP);
    page(RECORDER_START);
    expect(page('window.__frames.length')).toBe(1);
    frame(10);
    frame(40);
    expect(page('window.__frames.length')).toBe(1);
    expect(read('__tvMeasure.frames')).toEqual([30]);
  });

  it('installs on a fresh page and reuses a recorder of the same version', async () => {
    install();
    const evaluate = async (expression: string) => page(expression);
    page('delete window.__tvMeasure');
    await expect(installRecorder(evaluate)).resolves.toBeUndefined();
    expect(page('window.__tvMeasure.version')).toBe(RECORDER_VERSION);
    page('window.__first = window.__tvMeasure');
    await installRecorder(evaluate);
    expect(page('window.__first === window.__tvMeasure')).toBe(true);
  });

  it('refuses a recorder of another version and one without a version', async () => {
    install();
    const evaluate = async (expression: string) => page(expression);
    page('window.__tvMeasure.version = 1');
    await expect(installRecorder(evaluate)).rejects.toThrow(
      'The page holds the recorder of another version of this tool: close and reopen the app on the TV (or deploy again) and run again.',
    );
    page('delete window.__tvMeasure.version');
    await expect(installRecorder(evaluate)).rejects.toThrow('another version');
  });

  it('stores a long task while recording, not while off, and watches only longtask entries', () => {
    install();
    page(`
      delete window.__tvMeasure;
      window.PerformanceObserver = function (callback) {
        window.__observer = { callback: callback, options: null };
        this.observe = function (options) { window.__observer.options = options; };
      };
    `);
    page(RECORDER_SOURCE);
    const entry = (duration: number) =>
      page(
        `window.__observer.callback({ getEntries: function () { return [{ duration: ${duration} }]; } })`,
      );
    expect(read('window.__observer.options')).toEqual({ entryTypes: ['longtask'] });
    entry(40);
    expect(read('__tvMeasure.long')).toEqual([]);
    page(RECORDER_START);
    entry(75);
    expect(read('__tvMeasure.long')).toEqual([75]);
  });

  it('ends the frame loop after a stop and records frames again after a new start', () => {
    install();
    page(RECORDER_START);
    frame(10);
    page(RECORDER_STOP);
    frame(20);
    expect(page('window.__frames.length')).toBe(0);
    page(RECORDER_START);
    // The loop had ended, so a new start has to request a frame itself.
    expect(page('window.__frames.length')).toBe(1);
    // The first frame of the restart is the reference, however long ago the last frame was.
    frame(1000);
    expect(read('__tvMeasure.frames')).toEqual([]);
    frame(1016);
    expect(read('__tvMeasure.frames')).toEqual([16]);
  });

  it('gives the event a code and makes it cancelable', () => {
    install();
    page(`
      window.__extra = [];
      window.__extraHandler = function (e) {
        e.preventDefault();
        window.__extra.push([e.code, e.cancelable, e.defaultPrevented]);
      };
      document.body.addEventListener('keydown', window.__extraHandler);
    `);
    play([down(0)]);
    flushTask();
    page("document.body.removeEventListener('keydown', window.__extraHandler)");
    expect(read('window.__extra')).toEqual([['ArrowDown', true, true]]);
  });

  it('dispatches on the body when nothing is focused', () => {
    install();
    page(
      "Object.defineProperty(document, 'activeElement', { get: function () { return null; }, configurable: true })",
    );
    play([down(0)]);
    flushTask();
    page('delete document.activeElement');
    expect(read('window.__log.map(function (l) { return l[6]; })')).toEqual(['']);
  });

  it('does not dispatch an event that was already posted when the recorder stopped', () => {
    install();
    page(RECORDER_START);
    play([down(0), down(10), down(20)]);
    setNow(100);
    flushTask();
    expect(read('window.__posts.length')).toBe(1);
    page(RECORDER_STOP);
    flushTask();
    expect(read('window.__log')).toHaveLength(1);
  });

  it('a second play without a stop drops the remaining events of the first', () => {
    install();
    page(RECORDER_START);
    play([down(0), down(500)]);
    flushTask();
    expect(read('window.__timers.length')).toBe(1);
    play([down(0)]);
    // The first play's pending timer is cleared by the second play.
    expect(read('window.__timers.length')).toBe(0);
    flushTask();
    setNow(600);
    expect(read('window.__log')).toHaveLength(2);
  });

  it('does not install twice', () => {
    install();
    page('window.__first = window.__tvMeasure');
    page(RECORDER_SOURCE);
    expect(page('window.__first === window.__tvMeasure')).toBe(true);
  });

  it('survives a page without PerformanceObserver', () => {
    install();
    page('delete window.__tvMeasure; window.PerformanceObserver = undefined');
    expect(() => page(RECORDER_SOURCE)).not.toThrow();
  });

  it('reads no text: the focus expression returns only testid or class and position', () => {
    install();
    page(`
      document.body.innerHTML = '<button class="card" data-testid="c1">Secret title</button>';
      document.querySelector('button').focus();
    `);
    const state = JSON.parse(page(FOCUS_EXPRESSION) as string);
    expect(state.desc).toBe('c1');
    expect(JSON.stringify(state)).not.toContain('Secret');
  });
});

describe('hardening: parser', () => {
  it('accepts 9 passes and rejects 10', () => {
    expect(parseMeasureArgs(['--passes', '9'], {}, NOW).passes).toBe(9);
    expect(() => parseMeasureArgs(['--passes', '10'], {}, NOW)).toThrow('from 1 to 9');
  });

  it('rejects an empty label', () => {
    expect(() => parseMeasureArgs(['--label', ''], {}, NOW)).toThrow('--label may only use');
  });

  it('pads month, day, hour, minute and second to two digits in the default label', () => {
    expect(defaultLabel(new Date(2026, 2, 5, 9, 7, 4))).toBe('20260305-090704');
  });
});

describe('hardening: runMeasurement order', () => {
  const run = async (only: string[], passes: number, withTracing: boolean) => {
    const calls: string[] = [];
    const focus = { desc: 'f', topbar: false, card: true, x: 0, y: 0 };
    const deps = {
      sleep: async () => {},
      evaluate: async (expression: string) => {
        const events = playedEvents(expression);
        if (events) {
          // A single tap (two events) is the focus driver's key; a scenario has more.
          if (events.length === 2) calls.push('press');
          for (const e of events) {
            if (e.type !== 'keydown') continue;
            focus.x += 1;
            focus.topbar = e.key === 'up';
            focus.card = e.key !== 'up';
          }
        }
        if (expression === RECORDER_START) calls.push('scenario');
        if (expression === RECORDER_STOP) return JSON.stringify(rawSamples({ focus: [1, 2] }));
        return true;
      },
      readFocus: async () => ({ ...focus }),
    };
    const tracing = withTracing
      ? {
          start: async () => void calls.push('trace-start'),
          stop: async () => {
            calls.push('trace-stop');
            return [];
          },
        }
      : null;
    await runMeasurement({ deps, only, passes, tracing });
    return calls;
  };

  it('parks before the first scenario of every pair in every pass', async () => {
    expect(await run(['rows', 'rows-quick'], 2, false)).toEqual([
      ...['press', 'press', 'scenario', 'scenario'],
      ...['press', 'scenario', 'scenario'],
      ...['press', 'scenario', 'scenario'],
      ...['press', 'scenario', 'scenario'],
    ]);
  });

  it('starts and stops the trace once, around the last pass only', async () => {
    expect(await run(['rows'], 2, true)).toEqual([
      ...['press', 'press', 'scenario', 'scenario'],
      'trace-start',
      ...['press', 'scenario', 'scenario'],
      'trace-stop',
    ]);
  });
});

describe('hardening: createTraceRecorder', () => {
  const fakeSocket = () => {
    let listener: (m: { data: string }) => void = () => {};
    return {
      addEventListener: (_: string, fn: typeof listener) => (listener = fn),
      emit: (message: unknown) => listener({ data: JSON.stringify(message) }),
    };
  };
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is not completed by an unrelated message', async () => {
    const socket = fakeSocket();
    const recorder = createTraceRecorder({ send: vi.fn().mockResolvedValue({}) }, socket);
    let done = false;
    const stopped = recorder.stop().then(() => (done = true));
    socket.emit({ id: 3, result: {} });
    socket.emit({ method: 'Tracing.bufferUsage', params: {} });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(done).toBe(false);
    socket.emit({ method: 'Tracing.tracingComplete', params: {} });
    await stopped;
    expect(done).toBe(true);
  });

  it('leaves no timer pending once the trace completed', async () => {
    vi.useFakeTimers();
    const socket = fakeSocket();
    const recorder = createTraceRecorder({ send: vi.fn().mockResolvedValue({}) }, socket);
    const stopped = recorder.stop();
    await vi.advanceTimersByTimeAsync(0);
    socket.emit({ method: 'Tracing.tracingComplete', params: {} });
    await stopped;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('waits 180000 ms by default and then rejects', async () => {
    vi.useFakeTimers();
    const recorder = createTraceRecorder({ send: vi.fn().mockResolvedValue({}) }, fakeSocket());
    let failure: Error | null = null;
    recorder.stop().catch((error: Error) => (failure = error));
    await vi.advanceTimersByTimeAsync(179_999);
    expect(failure).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(failure).not.toBeNull();
  });

  it('starts the trace in ReportEvents mode with exactly these categories', async () => {
    const send = vi.fn().mockResolvedValue({});
    await createTraceRecorder({ send }, fakeSocket()).start();
    expect(send).toHaveBeenCalledWith('Tracing.start', {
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
    });
  });
});

describe('hardening: table', () => {
  const full = {
    name: 'rows-down',
    moves: 6,
    seen: 6,
    sent: 6,
    stepMs: 1,
    fps: 1,
    slowFrames: 1,
    worstFrameMs: 1,
    longTaskMs: 1,
    maxKeyWaitMs: 1,
    movesAfterRelease: 1,
  };

  it('widens a column to its longest cell, name left and numbers right', () => {
    const lines = formatPassTable([
      { ...full, name: 'a-very-long-scenario-name', moves: 1234567 },
    ]).split('\n');
    expect(lines[0]!.startsWith(`${'scenario'.padEnd(25)}    moves  `)).toBe(true);
    expect(lines[1]!.startsWith('a-very-long-scenario-name  1234567  ')).toBe(true);
  });

  it('shows - for a key a scenario lacks', () => {
    const lines = formatPassTable([{ name: 'x', moves: 1, seen: 1, sent: 1 }]).split('\n');
    expect(lines[1]!.split(/\s{2,}/)).toEqual(['x', '1', '1/1', '-', '-', '-', '-', '-', '-', '-']);
  });
});

describe('hardening: comparison', () => {
  const run = (scenario: Record<string, unknown>, label?: string) => ({
    ...(label === undefined ? {} : { label }),
    passes: [{ scenarios: [{ name: 'a', ...scenario }] }],
  });

  it('rounds the percent to the nearest whole number, up and down', () => {
    const up = formatComparison(run({ moves: 3 }), run({ moves: 4 }));
    const down = formatComparison(run({ moves: 3 }), run({ moves: 2 }));
    expect(up).toContain('moves 3 -> 4 (+33 %)');
    expect(down).toContain('moves 3 -> 2 (-33 %)');
  });

  it('prints a metric missing in the old scenario without a percent', () => {
    const text = formatComparison(run({}), run({ stepMs: 120 }));
    expect(text).toContain('stepMs - -> 120,');
  });

  it('calls a result without a label the old run', () => {
    expect(formatComparison(run({}), run({}))).toContain('Cold pass compared with the old run');
    expect(formatComparison(run({}, 'base'), run({}))).toContain('Cold pass compared with base');
  });

  it('lists the compared metrics in the documented order', () => {
    const scenario = { fps: 1, longTaskMs: 1, moves: 1, stepMs: 1, maxKeyWaitMs: 1 };
    expect(formatComparison(run(scenario), run(scenario))).toBe(
      [
        'Cold pass compared with the old run',
        '  a: fps 1 -> 1 (+0 %), longTaskMs 1 -> 1 (+0 %), moves 1 -> 1 (+0 %), stepMs 1 -> 1 (+0 %), maxKeyWaitMs 1 -> 1 (+0 %)',
        'Warm passes compared with the old run',
        '  no warm passes in both runs',
      ].join('\n'),
    );
  });
});

describe('hardening: trace summary', () => {
  const thread = { ph: 'M', name: 'thread_name', pid: 1, tid: 7, args: { name: 'CrRendererMain' } };
  const ev = (name: string, ts: number, dur: number | undefined, pid = 1, tid = 7) => ({
    ph: 'X',
    name,
    pid,
    tid,
    ts,
    dur,
  });

  it('does not take a complete event named thread_name for the main thread', () => {
    const impostor = { ...thread, ph: 'X', ts: 0, dur: 5 };
    expect(() => summarizeTrace([impostor, ev('a', 0, 10)], 1)).toThrow('no CrRendererMain');
  });

  it('ignores an event of the same tid in another process and an event without duration', () => {
    const rows = summarizeTrace(
      [thread, ev('main', 0, 1000), ev('other-process', 0, 5000, 2), ev('nodur', 0, undefined)],
      1,
    );
    expect(rows.map((r) => r.name)).toEqual(['main']);
  });

  it('keeps a parent self time at 0 when a child reaches past its end', () => {
    const rows = summarizeTrace([thread, ev('parent', 0, 5000), ev('child', 1000, 8000)], 1);
    expect(rows).toEqual([
      { name: 'child', totalMs: 8, msPerMove: 8 },
      { name: 'parent', totalMs: 0, msPerMove: 0 },
    ]);
  });

  it('formats the header and right-aligned numbers at their widths', () => {
    expect(
      formatTraceSummary([
        { name: 'Layout', totalMs: 12.34, msPerMove: 1.234 },
        { name: 'Paint', totalMs: 1, msPerMove: null },
      ]),
    ).toBe(
      [
        'Main thread self time, top events',
        '     12.3 ms     1.23 ms/move  Layout',
        '      1.0 ms        - ms/move  Paint',
      ].join('\n'),
    );
  });
});

describe('hardening: parseResultFile', () => {
  it.each([
    '{"passes":[]}',
    '{"passes":[null]}',
    '{"passes":[{"scenarios":[null]}]}',
    '{"passes":[{"scenarios":[]},null]}',
    '{"passes":[{"scenarios":[]},{}]}',
    '{"passes":[{"scenarios":[{"name":"a"},null]}]}',
    '{"passes":[{"scenarios":[{"name":"a"},{"fps":1}]}]}',
    '5',
    '"text"',
  ])('rejects %s with the tool message', (text) => {
    expect(() => parseResultFile(text)).toThrow('The comparison file is not a tv:measure result.');
  });
});

describe('recorder version', () => {
  it('hashes fixed strings to pinned values and a one-character change gives another hash', () => {
    expect(hashText('')).toBe('811c9dc5');
    expect(hashText('abc')).toBe('1a47e90b');
    expect(hashText('abd')).toBe('1f47f0ea');
  });

  it('is derived from the recorder text: the installed text carries the hash of the body, start and stop', () => {
    const body = RECORDER_SOURCE.replaceAll(RECORDER_VERSION, '__VERSION__');
    expect(hashText(body + RECORDER_START + RECORDER_STOP)).toBe(RECORDER_VERSION);
    expect(RECORDER_VERSION).toMatch(/^[0-9a-f]{8}$/);
  });

  it('pins the version of the current recorder, so a changed recorder shows up here', () => {
    // Update this value together with any change to the recorder, start or stop expression.
    expect(RECORDER_VERSION).toBe('5d253eba');
  });
});

describe('warm summary', () => {
  const sc = (over: Record<string, unknown> = {}) => ({
    name: 'a',
    sent: 6,
    seen: 6,
    moves: 6,
    stepMs: 100,
    fps: 20,
    slowFrames: 1,
    worstFrameMs: 80,
    longTasks: 1,
    longTaskMs: 60,
    maxKeyWaitMs: 40,
    movesAfterRelease: null,
    ...over,
  });
  const pass = (...scenarios: Record<string, unknown>[]) => ({ scenarios });
  const cold = pass(sc({ fps: 1, stepMs: 9999, seen: 1 }));

  it('takes median, min and max over three warm passes and ignores the cold pass', () => {
    const summary = summarizeWarm([
      cold,
      pass(sc({ fps: 25 })),
      pass(sc({ fps: 19.4 })),
      pass(sc({ fps: 27 })),
    ])!;
    expect(summary[0]!.stats.fps).toEqual({ median: 25, min: 19.4, max: 27 });
    expect(summary[0]!.seen).toBe(6);
  });

  it('takes the mean of the two middle values for two warm passes', () => {
    const summary = summarizeWarm([cold, pass(sc({ fps: 20 })), pass(sc({ fps: 25 }))])!;
    expect(summary[0]!.stats.fps).toEqual({ median: 22.5, min: 20, max: 25 });
  });

  it('rounds the median to one decimal', () => {
    const summary = summarizeWarm([cold, pass(sc({ fps: 20 })), pass(sc({ fps: 20.5 }))])!;
    expect(summary[0]!.stats.fps.median).toBe(20.3);
  });

  it('takes the single warm pass as it is, and has no summary below two passes', () => {
    const one = summarizeWarm([cold, pass(sc({ fps: 21 }))])!;
    expect(one[0]!.stats.fps).toEqual({ median: 21, min: 21, max: 21 });
    expect(summarizeWarm([cold])).toBeNull();
    expect(summarizeWarm([])).toBeNull();
  });

  it('computes over the non-null values and is null when none is left', () => {
    const summary = summarizeWarm([
      cold,
      pass(sc({ stepMs: null, movesAfterRelease: null })),
      pass(sc({ stepMs: 100 })),
      pass(sc({ stepMs: 140 })),
    ])!;
    expect(summary[0]!.stats.stepMs).toEqual({ median: 120, min: 100, max: 140 });
    expect(summary[0]!.stats.movesAfterRelease).toEqual({ median: null, min: null, max: null });
  });

  it('keeps sent and takes the lowest seen, per scenario', () => {
    const summary = summarizeWarm([
      pass(sc(), sc({ name: 'b' })),
      pass(sc({ seen: 6 }), sc({ name: 'b', seen: 5 })),
      pass(sc({ seen: 4 }), sc({ name: 'b', seen: 6 })),
    ])!;
    expect(
      summary.map((i: { name: string; sent: number; seen: number }) => [i.name, i.sent, i.seen]),
    ).toEqual([
      ['a', 6, 4],
      ['b', 6, 5],
    ]);
  });

  it('prints a range in each of the four timing columns, each with its own numbers', () => {
    const summary = summarizeWarm([
      cold,
      pass(sc({ stepMs: 100, fps: 19.4, longTaskMs: 60, maxKeyWaitMs: 40 })),
      pass(sc({ stepMs: 120, fps: 27, longTaskMs: 90, maxKeyWaitMs: 70 })),
      pass(sc({ stepMs: 110, fps: 25.1, longTaskMs: 75, maxKeyWaitMs: 55, seen: 5 })),
    ])!;
    const lines = formatWarmTable(summary, 4).split('\n');
    expect(lines[0]).toBe('Warm passes 2 to 4 (median)');
    expect(lines[1]!.split(/\s{2,}/)[0]).toBe('scenario');
    // scenario, moves, keys, step ms, fps, slow frames, worst frame, long task ms, max key wait, after release
    expect(lines[2]!.split(/\s{2,}/)).toEqual([
      'a',
      '6',
      '5/6',
      '110 [100-120]',
      '25.1 [19.4-27]',
      '1',
      '80',
      '75 [60-90]',
      '55 [40-70]',
      '-',
    ]);
  });

  it('shows only the median in a column without a range, though the passes differ', () => {
    const summary = summarizeWarm([
      cold,
      pass(sc({ moves: 8, slowFrames: 10 })),
      pass(sc({ moves: 9, slowFrames: 14 })),
      pass(sc({ moves: 9, slowFrames: 12 })),
    ])!;
    const row = formatWarmTable(summary, 4)
      .split('\n')[2]!
      .split(/\s{2,}/);
    expect(row[1]).toBe('9');
    expect(row[5]).toBe('12');
  });

  it('treats a metric missing from every warm pass as null, in the table and the comparison', () => {
    const lacking = (over: Record<string, unknown> = {}) => {
      const rest: Record<string, unknown> = sc(over);
      delete rest.stepMs;
      return rest;
    };
    const old = { label: 'old', passes: [cold, pass(lacking()), pass(lacking())] };
    const summary = summarizeWarm(old.passes)!;
    expect(summary[0]!.stats.stepMs).toEqual({ median: null, min: null, max: null });
    expect(
      formatWarmTable(summary, 3)
        .split('\n')[2]!
        .split(/\s{2,}/)[3],
    ).toBe('-');
    const fresh = {
      label: 'new',
      passes: [cold, pass(sc({ stepMs: 90 })), pass(sc({ stepMs: 99 }))],
    };
    const text = formatComparison(old, fresh);
    expect(text).toContain('stepMs - -> 94.5 [90-99],');
  });

  it('computes over the other passes when a metric is missing from one', () => {
    const without: Record<string, unknown> = sc();
    delete without.stepMs;
    const summary = summarizeWarm([
      cold,
      pass(without),
      pass(sc({ stepMs: 100 })),
      pass(sc({ stepMs: 140 })),
    ])!;
    expect(summary[0]!.stats.stepMs).toEqual({ median: 120, min: 100, max: 140 });
  });
});

describe('the floors of the held keys', () => {
  const pass = (fps: Record<string, number>) => ({
    scenarios: Object.entries(fps).map(([name, value]) => ({ name, fps: value })),
  });
  const set = {
    spec: MEASURE_BUDGETS,
    device: 'test TV',
    measured: '2026-12-31',
    budgets: { 'rows-held-down': 32, 'rows-held-up': 37 },
  };
  const table = (checks: ReturnType<typeof checkBudgets>) => formatBudgetTable(checks, set);

  it('holds the warm median against the floor: at it is ok, below it exits 3', () => {
    const checks = checkBudgets(
      warmFps([
        pass({ 'rows-held-down': 5, 'rows-held-up': 60 }),
        pass({ 'rows-held-down': 32, 'rows-held-up': 30 }),
        pass({ 'rows-held-down': 32, 'rows-held-up': 38 }),
      ]),
      set,
    );
    expect(table(checks)).toMatch(/rows-held-down\s+32\s+32\s+ok/);
    expect(table(checks)).toMatch(/rows-held-up\s+34\s+37\s+under by 3 fps/);
    expect(exitCodeOf({ failed: false, checks })).toBe(3);
  });

  it('does not measure without the pair (--only) or without a warm pass', () => {
    const one = pass({ 'rows-held-down': 5, 'rows-held-up': 5 });
    for (const passes of [[pass({ 'rows-down': 5 }), pass({ 'rows-down': 5 })], [one]]) {
      const checks = checkBudgets(warmFps(passes), set);
      expect(checks.map((c: { verdict: string }) => c.verdict)).toEqual([
        'not measured',
        'not measured',
      ]);
      expect(exitCodeOf({ failed: false, checks })).toBe(0);
    }
  });
});

describe('warm comparison', () => {
  const sc = (name: string, fps: number, over: Record<string, unknown> = {}) => ({
    name,
    sent: 6,
    seen: 6,
    moves: 6,
    stepMs: 100,
    fps,
    longTaskMs: 60,
    maxKeyWaitMs: 40,
    ...over,
  });
  const run = (label: string | undefined, ...fps: number[]) => ({
    ...(label === undefined ? {} : { label }),
    passes: fps.map((value) => ({ scenarios: [sc('a', value)] })),
  });

  it('compares the cold pass and then the warm medians with their ranges', () => {
    const text = formatComparison(run('old', 1, 10, 20, 30), run('new', 2, 20, 30, 40));
    const lines = text.split('\n');
    expect(lines[0]).toBe('Cold pass compared with old');
    expect(lines[1]).toContain('fps 1 -> 2 (+100 %)');
    expect(lines[2]).toBe('Warm passes compared with old');
    // medians 20 -> 30 from ranges [10-30] and [20-40]
    expect(lines[3]).toContain('fps 20 [10-30] -> 30 [20-40] (+50 %)');
    expect(lines[3]).toContain('moves 6 -> 6 (+0 %)');
  });

  it('says which run has no warm passes', () => {
    expect(formatComparison(run('old', 1), run('new', 1, 2))).toContain(
      'no warm passes in the old run',
    );
    expect(formatComparison(run('old', 1, 2), run('new', 1))).toContain(
      'no warm passes in the new run',
    );
    expect(formatComparison(run('old', 1), run('new', 1))).toContain('no warm passes in both runs');
  });

  it('marks a scenario missing in the old warm passes as new', () => {
    const newRun = {
      label: 'new',
      passes: [1, 2].map((v) => ({ scenarios: [sc('a', v), sc('b', v)] })),
    };
    const text = formatComparison(run('old', 1, 2), newRun);
    expect(text.split('\n').filter((l) => l.endsWith('b: new'))).toHaveLength(2);
  });

  it('gives no percent in the warm block when the old median is missing or 0', () => {
    const old = { passes: [1, 2].map((v) => ({ scenarios: [sc('a', v, { stepMs: null })] })) };
    const text = formatComparison(old, run('new', 1, 2));
    expect(text).toContain('stepMs - -> 100,');
  });
});

describe('Home-ready expression', () => {
  // The page is evaluated as a string, like the tool does on the TV.
  const setBody = (html: string) => (0, eval)(`document.body.innerHTML = ${JSON.stringify(html)}`);
  afterEach(() => setBody(''));
  const ready = () => (0, eval)(HOME_READY_EXPRESSION) as boolean;

  it('is false while Home loads: skeleton rows with skeleton cards under home-loading', () => {
    setBody(`
      <div data-testid="home">
        <div role="status" data-testid="home-loading">
          <div data-testid="row-skeleton"><div class="card card-skeleton"></div></div>
        </div>
      </div>`);
    expect(ready()).toBe(false);
  });

  it('is true with a real card and no loading body', () => {
    setBody(`
      <div data-testid="home"><div data-testid="row-a"><button class="card"></button></div></div>`);
    expect(ready()).toBe(true);
  });

  it('is false with a real card while home-loading is still there', () => {
    setBody(`
      <div data-testid="home">
        <div data-testid="home-loading"></div>
        <div data-testid="row-a"><button class="card"></button></div>
      </div>`);
    expect(ready()).toBe(false);
  });

  it('is false with a real card in a row outside Home', () => {
    setBody(`
      <div data-testid="home"></div>
      <div data-testid="row-a"><button class="card"></button></div>`);
    expect(ready()).toBe(false);
  });

  it('is false with skeleton cards only', () => {
    setBody(
      '<div data-testid="home"><div data-testid="row-a"><div class="card card-skeleton"></div></div></div>',
    );
    expect(ready()).toBe(false);
  });
});
