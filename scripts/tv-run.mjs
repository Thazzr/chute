// Evaluates a file with a page expression in the app running on the TV and prints its value.
// Usage: npm run tv:run -- <file> [--shot <png>] [--timeout <ms>] [--device <name>] [--no-helpers]
// The helpers of scripts/tv-page-helpers.js are in scope as `tv`; --no-helpers leaves them out.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { killTree, startInspector } from './tv-eval-lib.mjs';
import {
  formatResult,
  pageExpression,
  parseRunArgs,
  parseWorktrees,
  shotProblem,
} from './tv-run-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { id: appId } = JSON.parse(readFileSync(resolve(root, 'public', 'appinfo.json'), 'utf-8'));

let child;
let exitCode = 0;
try {
  const args = parseRunArgs(process.argv.slice(2), process.env);
  if (args.shot) {
    const list = spawnSync('git', ['worktree', 'list', '--porcelain'], {
      cwd: root,
      encoding: 'utf-8',
    });
    // Without git (a downloaded copy) this folder is the only checkout.
    const problem = shotProblem(args.shot, [root, ...parseWorktrees(list.stdout ?? '')]);
    if (problem) throw new Error(problem);
  }
  const source = readFileSync(args.file, 'utf-8');
  const expression = args.helpers
    ? pageExpression(source, readFileSync(resolve(root, 'scripts', 'tv-page-helpers.js'), 'utf-8'))
    : source;
  const inspector = startInspector({ root, device: args.device, appId });
  child = inspector.child;
  process.on('SIGINT', () => {
    killTree(child);
    process.exit(130);
  });
  const { cdp, socket } = await inspector.connect({ requestTimeoutMs: args.timeoutMs });
  try {
    console.log(formatResult(await cdp.evaluate(expression)));
    if (args.shot) {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      // Resolved as in the check: a `..` behind a link would lead elsewhere as it was typed.
      const target = resolve(args.shot);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, Buffer.from(data, 'base64'));
      console.log(`Saved ${args.shot}`);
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
