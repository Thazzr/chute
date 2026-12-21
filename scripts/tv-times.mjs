// Measures how long the app's main flows take on the TV and writes the numbers as JSON, so runs
// before and after a change are comparable. One pass: launch the app and wait for Home, focus a
// card, open it, start playback, seek once, go back to Home. The durations are measured in the
// page (installed through the webOS Web Inspector) with performance.now().
// Usage: npm run tv:times -- --label <name> [--passes <n>] [--no-launch] [--compare <file>]
//        [--out <file>] [--device <name>] [--wait <s>] [--budgets <file> | --no-budgets]
// Every pass starts with a launch (close, 3 s, launch, inspector) unless --no-launch is given;
// then the Home tab must be open on the TV. The tool plays a title and reports progress to the
// server like a viewer does: use the dev profile.
// After the summary a table holds each median against its budget (scripts/tv-times-budgets.json,
// or the file of --budgets; --no-budgets skips the check). Exit codes: 0 ok, 1 a step or the run
// failed, 2 usage error (also a missing or malformed budgets file), 3 a median is over its budget.
// The keys are synthetic keyboard events (isTrusted is false), a press is keydown, then keyup
// 60 ms later. The result file holds only numbers, booleans and fixed words.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killTree, sleep, startInspector, waitUntil } from './tv-eval-lib.mjs';
import { HOME_READY_EXPRESSION, PAGE_INFO_EXPRESSION } from './tv-measure-lib.mjs';
import {
  BACK_EXPRESSION,
  FOCUS_CARD_EXPRESSION,
  OPEN_EXPRESSION,
  READ_LAUNCH_EXPRESSION,
  SEEK_EXPRESSION,
  EXIT_OVER_BUDGET,
  USAGE,
  buildTimesResult,
  checkBudgets,
  closeArgs,
  describeFailure,
  exitCodeOf,
  formatBudgetTable,
  formatPass,
  formatSummary,
  formatTimesComparison,
  installTimesHelper,
  launchArgs,
  loadBudgets,
  parseTimesArgs,
  parseTimesResultFile,
  playExpression,
  runTimes,
  serializeTimesResult,
  summarizeTimes,
} from './tv-times-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { id: appId } = JSON.parse(readFileSync(resolve(root, 'public', 'appinfo.json'), 'utf-8'));
const aresLaunch = resolve(root, 'node_modules', '@webos-tools', 'cli', 'bin', 'ares-launch.js');
const defaultBudgetsFile = resolve(root, 'scripts', 'tv-times-budgets.json');
const CLOSE_SETTLE_MS = 3000;
// A step can wait for 30 s in the page, so the DevTools request needs more than its default.
const STEP_REQUEST_TIMEOUT_MS = 120_000;

let args;
try {
  args = parseTimesArgs(process.argv.slice(2), process.env);
} catch (error) {
  console.error(`${error.message}\n${USAGE}`);
  process.exit(2);
}

// Read before anything is sent to the TV; a bad file is a usage error like a bad flag.
let budgetSet = null;
if (args.checkBudgets) {
  try {
    budgetSet = loadBudgets(
      args.budgets === null ? defaultBudgetsFile : resolve(args.budgets),
      (file) => readFileSync(file, 'utf-8'),
    );
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    process.exit(2);
  }
}

let child;
let session = null;
let exitCode;

function ares(aresArgs) {
  return spawnSync(process.execPath, [aresLaunch, ...aresArgs], { cwd: root, encoding: 'utf-8' });
}

function closeSession() {
  session?.socket.close();
  if (child) killTree(child);
  session = null;
}

// Starts an inspector on the running app, waits for Home and installs the helper.
async function connect() {
  const inspector = startInspector({ root, device: args.device, appId });
  child = inspector.child;
  session = await inspector.connect({ requestTimeoutMs: STEP_REQUEST_TIMEOUT_MS });
  await waitUntil(session.cdp, HOME_READY_EXPRESSION, args.waitSec).catch(() => {
    throw new Error('the app did not reach Home: open the Home tab on the TV');
  });
  await installTimesHelper((expression) => session.cdp.evaluate(expression));
}

const evaluate = (expression) => session.cdp.evaluate(expression);

const tv = {
  async launch() {
    closeSession();
    // A close of an app that is not running fails; that is fine.
    ares(closeArgs(args.device, appId));
    await sleep(CLOSE_SETTLE_MS);
    const launched = ares(launchArgs(args.device, appId));
    if (launched.status !== 0) {
      throw new Error(`ares-launch failed:\n${launched.stdout}${launched.stderr}`);
    }
    await connect();
    return evaluate(READ_LAUNCH_EXPRESSION);
  },
  focusCard: () => evaluate(FOCUS_CARD_EXPRESSION),
  open: () => evaluate(OPEN_EXPRESSION),
  play: (since) => evaluate(playExpression(since)),
  seek: () => evaluate(SEEK_EXPRESSION),
  back: () => evaluate(BACK_EXPRESSION),
};

try {
  // Read before anything is sent to the TV.
  const old = args.compare ? parseTimesResultFile(readFileSync(args.compare, 'utf-8')) : null;
  process.on('SIGINT', () => {
    closeSession();
    process.exit(130);
  });
  // Without a launch the app is used as it stands: connect once, here.
  if (!args.launch) await connect();
  const passes = await runTimes({ tv, passes: args.passes, launch: args.launch });
  // The page of the last pass is still open; it is the same bundle as in every other pass.
  const info = JSON.parse(await evaluate(PAGE_INFO_EXPRESSION));
  const checks = budgetSet && checkBudgets(passes, budgetSet.budgets);
  const result = buildTimesResult({
    label: args.label,
    date: new Date().toISOString(),
    info,
    args,
    passes,
    checks,
  });
  const out = resolve(args.out);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, serializeTimesResult(result));
  passes.forEach((pass, i) => console.log(`${formatPass(pass, i)}\n`));
  console.log(`${formatSummary(summarizeTimes(passes))}\n`);
  if (checks) console.log(`${formatBudgetTable(checks, budgetSet)}\n`);
  console.log(`Result written to ${out}`);
  if (old) console.log(`\n${formatTimesComparison(old, result)}`);
  const failed = passes.find((pass) => pass.failure);
  if (failed) {
    console.error(`\nThe run stopped early. ${describeFailure(failed.failure)}`);
  }
  exitCode = exitCodeOf({ failed: Boolean(failed), checks });
  if (exitCode === EXIT_OVER_BUDGET) console.error('\nAt least one median is over its budget.');
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
} finally {
  closeSession();
}
process.exit(exitCode);
