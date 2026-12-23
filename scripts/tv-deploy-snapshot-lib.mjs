// Helpers for scripts/tv-deploy-snapshot.mjs: argument parsing, the check for an open player, the
// commands, the order they run in, and the processes (over injected functions).
import { pageExpression } from './tv-run-lib.mjs';

/** What the player shows as its own page (test ids): the playback, and the pages before and after. */
export const PLAYER_SCREENS = [
  'player',
  'player-loading',
  'player-error',
  'player-paused-timeout',
  'player-server-ended',
  'resume-prompt',
];

/** @param {string[]} argv arguments after the script name */
export function parseSnapshotArgs(argv) {
  const result = { ref: 'HEAD', patches: [], force: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') {
      result.force = true;
    } else if (arg === '--ref' || arg === '--patch') {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      if (arg === '--ref') result.ref = value;
      else result.patches.push(value);
    } else {
      throw new Error(
        arg.startsWith('--') ? `Unknown option ${arg}` : `Unexpected argument "${arg}"`,
      );
    }
  }
  return result;
}

/** Whether a player is open. `screens` are the ids on the TV, null when nothing could be read. */
export function isPlayerOpen(screens) {
  return screens !== null && screens.some((id) => PLAYER_SCREENS.includes(id));
}

/**
 * The commands of a snapshot deploy. `patches` are absolute paths, because they are applied in the
 * snapshot's folder `dir`. The deploy script is this checkout's own: a commit from before the script
 * could stop between building and installing would install at once.
 */
export function snapshotPlan({ root, dir, ref, patches }) {
  const git = (cwd, ...args) => ({ command: 'git', args, cwd });
  const deploy = (half) => ({
    command: 'node',
    args: [`${root}/scripts/tv-deploy.mjs`, '--only', half, '--root', dir],
    cwd: dir,
  });
  return {
    add: git(root, 'worktree', 'add', '--detach', dir, ref),
    prepare: [
      ...patches.map((patch) => git(dir, 'apply', patch)),
      { command: 'npm', args: ['ci'], cwd: dir },
      deploy('build'),
    ],
    install: deploy('install'),
    remove: git(root, 'worktree', 'remove', '--force', dir),
  };
}

/**
 * Runs a snapshot deploy and returns the exit code. The first command that fails ends it, and the
 * worktree is removed in every outcome. The TV is read before the work starts and again before the
 * install, because someone may start a film while the app is built.
 *
 * @param {{ force: boolean, plan: ReturnType<typeof snapshotPlan> }} job
 * @param {{
 *   readScreens: () => Promise<string[] | null>,
 *   run: (step: { command: string, args: string[], cwd: string }) => Promise<number>,
 *   log: (line: string) => void,
 * }} io
 */
export async function deploySnapshot({ force, plan }, { readScreens, run, log }) {
  /** Whether a player is in the way; says `refusal` when there is one. */
  const blocked = async (refusal) => {
    if (force) return false;
    const screens = await readScreens();
    if (screens === null) log('The app on the TV could not be read; going on without the check.');
    if (!isPlayerOpen(screens)) return false;
    log(refusal);
    return true;
  };
  const prepareAndInstall = async () => {
    for (const step of plan.prepare) {
      const code = await run(step);
      if (code !== 0) return code;
    }
    if (await blocked('The build is ready but was not installed: a player opened meanwhile.')) {
      return 1;
    }
    return run(plan.install);
  };

  if (await blocked('A player is open on the TV; nothing was deployed (--force deploys anyway).')) {
    return 1;
  }
  // git takes a worktree it could not finish away again by itself.
  const added = await run(plan.add);
  if (added !== 0) return added;
  let code;
  let removed;
  try {
    code = await prepareAndInstall();
  } finally {
    removed = await run(plan.remove);
    if (removed !== 0) log(`Still there: ${plan.add.args[3]} (git worktree remove --force)`);
  }
  return code || removed;
}

/**
 * What a snapshot deploy starts: the commands and the inspector that reads the TV, one at a time.
 * `stop` ends only the process that runs right now. A command that was cut off counts as failed, so
 * the deploy ends and still removes its worktree.
 *
 * @param {{
 *   spawn: typeof import('node:child_process').spawn,
 *   startInspector: () => ReturnType<typeof import('./tv-eval-lib.mjs').startInspector>,
 *   killTree: (child: import('node:child_process').ChildProcess) => void,
 *   helpers: string,
 *   log: (line: string) => void,
 * }} deps `helpers` is the source of tv-page-helpers.js
 */
export function snapshotProcesses({ spawn, startInspector, killTree, helpers, log }) {
  let current = null;
  let stopped = false;
  return {
    /** Runs a command and returns its exit code. */
    run({ command, args, cwd }) {
      log(`> ${command} ${args.join(' ')}`);
      return new Promise((done) => {
        current = spawn(command, args, { cwd, stdio: 'inherit' });
        current.on('error', (error) => {
          log(error.message);
          done(1);
        });
        current.on('exit', (code) => done(code ?? 130));
      });
    },
    /**
     * The ids of the screens on the TV, or null when the inspector does not connect. An app that is
     * connected but does not answer rejects: a player may be open in it.
     */
    async readScreens() {
      const inspector = startInspector();
      current = inspector.child;
      try {
        const connection = await inspector.connect().catch(() => null);
        if (stopped) throw new Error('Stopped');
        if (!connection) return null;
        try {
          return await connection.cdp.evaluate(pageExpression('tv.screens()', helpers));
        } finally {
          connection.socket.close();
        }
      } finally {
        killTree(inspector.child);
      }
    },
    stop() {
      stopped = true;
      if (current) killTree(current);
    },
  };
}
