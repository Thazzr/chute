// Measures the app's arrow-key navigation on Home on the TV and writes the numbers as JSON, so
// runs before and after a change are comparable. The recorder and the key player run in the page
// (installed through the webOS Web Inspector); frame gaps, long tasks and focus moves are recorded
// there.
// The tool starts with a launch of the app (close, 3 s, launch) and waits for Home. --no-launch
// takes the app as it stands; then the Home tab must be open on the TV.
// --passes is 3 by default (maximum 9): the first pass is cold, the others are warm, and the warm
// ones are summarised as a median with its range, which is the number to compare. A pass takes
// about 35 s. About two minutes after the last real key the TV's screensaver takes the focus from
// the app and the run stops, so measure more passes with fewer pairs (--only).
// Usage: npm run tv:measure -- [--label <text>] [--passes <n>] [--only <pair>[,<pair>]]
//        [--no-launch] [--compare <file>] [--trace] [--out <file>] [--device <name>] [--wait <s>]
//        [--budgets <file> | --no-budgets]
// After the warm table another one holds the frames per second of the held keys down and up the
// rows against their floors (scripts/tv-measure-budgets.json, or the file of --budgets;
// --no-budgets skips the check). Exit codes: 0 ok, 1 the run failed, 2 usage error (also a missing
// or malformed budgets file), 3 a median is under its budget.
// --trace records the whole last pass (about 35 s with all pairs, a lot of events), so combine it
// with --only <pair>, for example --only rows --trace.
// The keys are synthetic keyboard events generated in the page on the remote's timing and queued
// while the page is busy, because key events injected through the Web Inspector are lost on a busy
// page; they are therefore not trusted events (isTrusted is false).
// The tool sends only the four arrow keys, never OK, Back or a media key, so it cannot start
// playback, leave Home or change anything on the server.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EXIT_BUDGET_MISSED,
  budgetsField,
  checkBudgets,
  exitCodeOf,
  formatBudgetTable,
  loadBudgets,
} from './tv-budgets-lib.mjs';
import { killTree, relaunchApp, sleep, startInspector, waitUntil } from './tv-eval-lib.mjs';
import {
  FOCUS_EXPRESSION,
  HOME_READY_EXPRESSION,
  MEASURE_BUDGETS,
  PAGE_INFO_EXPRESSION,
  installRecorder,
  createTraceRecorder,
  formatComparison,
  formatPassTable,
  formatTraceSummary,
  formatWarmTable,
  parseMeasureArgs,
  parseResultFile,
  runMeasurement,
  summarizeTrace,
  summarizeWarm,
  tracePath,
  warmFps,
} from './tv-measure-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { id: appId } = JSON.parse(readFileSync(resolve(root, 'public', 'appinfo.json'), 'utf-8'));

let args;
let budgetSet;
try {
  args = parseMeasureArgs(process.argv.slice(2), process.env);
  // Read before anything is sent to the TV; a bad file is a usage error like a bad flag.
  budgetSet = loadBudgets(args, MEASURE_BUDGETS);
} catch (error) {
  console.error(error.message);
  process.exit(2);
}

let child;
let exitCode;
try {
  // Read before anything is sent to the TV.
  const old = args.compare ? parseResultFile(readFileSync(args.compare, 'utf-8')) : null;
  if (args.launch) await relaunchApp({ root, device: args.device, appId });
  const inspector = startInspector({ root, device: args.device, appId });
  child = inspector.child;
  process.on('SIGINT', () => {
    killTree(child);
    process.exit(130);
  });
  // Tracing.end can take long on the TV.
  const { cdp, socket } = await inspector.connect({ requestTimeoutMs: 120_000 });
  try {
    await waitUntil(cdp, HOME_READY_EXPRESSION, args.waitSec).catch(() => {
      throw new Error('the app did not reach Home: open the Home tab on the TV');
    });
    await installRecorder((expression) => cdp.evaluate(expression));
    const info = JSON.parse(await cdp.evaluate(PAGE_INFO_EXPRESSION));
    const deps = {
      evaluate: (expression) => cdp.evaluate(expression),
      readFocus: async () => JSON.parse(await cdp.evaluate(FOCUS_EXPRESSION)),
      sleep,
    };
    const tracing = args.trace ? createTraceRecorder(cdp, socket) : null;
    const { passes, traceEvents } = await runMeasurement({
      deps,
      only: args.only,
      passes: args.passes,
      tracing,
    });
    const checks = budgetSet && checkBudgets(warmFps(passes), budgetSet);
    const result = {
      label: args.label,
      date: new Date().toISOString(),
      bundle: info.bundle,
      chrome: info.chrome,
      window: info.window,
      traced: args.trace,
      passes,
      ...budgetsField(checks),
    };
    const out = resolve(args.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, JSON.stringify(result, null, 2));
    passes.forEach((pass, i) => console.log(`Pass ${i + 1}\n${formatPassTable(pass.scenarios)}\n`));
    const warm = summarizeWarm(passes);
    if (warm) console.log(`${formatWarmTable(warm, passes.length)}\n`);
    if (checks) console.log(`${formatBudgetTable(checks, budgetSet)}\n`);
    console.log(`Result written to ${out}`);
    if (old) console.log(`\n${formatComparison(old, result)}`);
    if (traceEvents) {
      const file = resolve(tracePath(args.out));
      writeFileSync(file, JSON.stringify(traceEvents));
      const moves = passes[passes.length - 1].scenarios.reduce((n, s) => n + s.moves, 0);
      console.log(`\nTrace written to ${file} (Chrome DevTools, Performance, "Load profile")`);
      console.log(
        'A traced pass runs slower and is not comparable with an untraced one. --trace records the whole last pass; combine it with --only <pair>.\n',
      );
      console.log(formatTraceSummary(summarizeTrace(traceEvents, moves)));
    }
    exitCode = exitCodeOf({ failed: false, checks });
    if (exitCode === EXIT_BUDGET_MISSED) {
      console.error('\nAt least one median is under its budget.');
    }
  } finally {
    socket.close();
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
} finally {
  if (child) killTree(child);
}
process.exit(exitCode);
