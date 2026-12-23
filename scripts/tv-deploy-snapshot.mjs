// Deploys a commit, with patches on top if wanted, from a temporary worktree, so that the checkout
// can be worked in meanwhile.
// Usage: npm run tv:deploy:snapshot -- [--ref <commit>] [--patch <file>]... [--force]
// It refuses while a player is open on the TV, at the start and again before the install; --force
// deploys without looking. The environment (WEBOS_DEVICE, SILO_SERVER, ...) reaches tv-deploy.mjs as
// it is.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  deploySnapshot,
  parseSnapshotArgs,
  snapshotPlan,
  snapshotProcesses,
} from './tv-deploy-snapshot-lib.mjs';
import { killTree, startInspector } from './tv-eval-lib.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { id: appId } = JSON.parse(readFileSync(resolve(root, 'public', 'appinfo.json'), 'utf-8'));

const { run, readScreens, stop } = snapshotProcesses({
  spawn,
  startInspector: () => startInspector({ root, device: process.env.WEBOS_DEVICE || 'tv', appId }),
  killTree,
  helpers: readFileSync(resolve(root, 'scripts', 'tv-page-helpers.js'), 'utf-8'),
  log: console.log,
});
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

let exitCode;
try {
  const { ref, patches, force } = parseSnapshotArgs(process.argv.slice(2));
  const plan = snapshotPlan({
    root,
    dir: resolve(tmpdir(), `chute-snapshot-${randomUUID()}`),
    ref,
    patches: patches.map((patch) => resolve(patch)),
  });
  exitCode = await deploySnapshot({ force, plan }, { readScreens, run, log: console.log });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  exitCode = 1;
}
process.exit(exitCode);
