import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import {
  deploySnapshot,
  isPlayerOpen,
  parseSnapshotArgs,
  snapshotPlan,
  snapshotProcesses,
} from './tv-deploy-snapshot-lib.mjs';
import { runTvScript } from './tv-testing.ts';

interface Step {
  command: string;
  args: string[];
  cwd: string;
}

const line = (step: Step) => [step.command, ...step.args].join(' ');

describe('parseSnapshotArgs', () => {
  it('deploys HEAD without patches by default', () => {
    expect(parseSnapshotArgs([])).toEqual({ ref: 'HEAD', patches: [], force: false });
  });

  it('reads the commit, every patch in order and --force', () => {
    expect(
      parseSnapshotArgs(['--patch', 'b.patch', '--ref', 'abc123', '--force', '--patch', 'a.patch']),
    ).toEqual({ ref: 'abc123', patches: ['b.patch', 'a.patch'], force: true });
  });

  it.each([
    [['--bogus'], 'Unknown option --bogus'],
    [['a.patch'], 'Unexpected argument "a.patch"'],
    [['--ref'], '--ref needs a value'],
    [['--patch', '--force'], '--patch needs a value'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseSnapshotArgs(argv)).toThrow(message);
  });

  it('ends the script with exit code 1 and the reason', () => {
    const result = runTvScript('tv-deploy-snapshot.mjs', ['--bogus']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Unknown option --bogus');
  });
});

describe('isPlayerOpen', () => {
  // Written out, not taken from the code: an id that is dropped there must be missed here.
  it.each([
    [['player']],
    [['player-loading']],
    [['player-error']],
    [['player-paused-timeout']],
    [['player-server-ended']],
    [['resume-prompt']],
    [['shell', 'player']],
  ])('says yes to %j', (screens) => {
    expect(isPlayerOpen(screens)).toBe(true);
  });

  it.each([[['shell', 'home']], [['detail']], [[]], [null]])('says no to %j', (screens) => {
    expect(isPlayerOpen(screens)).toBe(false);
  });
});

describe('snapshotPlan', () => {
  it('checks the commit out, applies the patches in order, installs and deploys', () => {
    const plan = snapshotPlan({
      root: '/repo',
      dir: '/tmp/snap',
      ref: 'abc123',
      patches: ['/p/2.patch', '/p/1.patch'],
    });
    expect(line(plan.add)).toBe('git worktree add --detach /tmp/snap abc123');
    expect(plan.prepare.map(line)).toEqual([
      'git apply /p/2.patch',
      'git apply /p/1.patch',
      'npm ci',
      'node /repo/scripts/tv-deploy.mjs --only build --root /tmp/snap',
    ]);
    expect(line(plan.install)).toBe(
      'node /repo/scripts/tv-deploy.mjs --only install --root /tmp/snap',
    );
    expect(line(plan.remove)).toBe('git worktree remove --force /tmp/snap');
  });

  it('runs the steps in the snapshot and the worktree commands in the repository', () => {
    const plan = snapshotPlan({ root: '/repo', dir: '/tmp/snap', ref: 'HEAD', patches: ['/p'] });
    const steps = [...plan.prepare, plan.install];
    expect(steps.map((step) => step.cwd)).toEqual(steps.map(() => '/tmp/snap'));
    expect([plan.add.cwd, plan.remove.cwd]).toEqual(['/repo', '/repo']);
  });
});

describe('deploySnapshot', () => {
  const REMOVE = 'git worktree remove --force /tmp/snap';
  const BUILD = 'node /repo/scripts/tv-deploy.mjs --only build --root /tmp/snap';
  const INSTALL = 'node /repo/scripts/tv-deploy.mjs --only install --root /tmp/snap';

  /** Runs a deploy; `exitCodes` names the commands that fail (or throw). */
  async function deploy(
    options: {
      /** What the first read finds, and the second one when it differs. */
      screens?: string[] | null;
      later?: string[] | null;
      force?: boolean;
      exitCodes?: Record<string, number | Error>;
    } = {},
  ) {
    const plan = snapshotPlan({ root: '/repo', dir: '/tmp/snap', ref: 'HEAD', patches: ['/p'] });
    const commands: string[] = [];
    const log: string[] = [];
    const first = options.screens ?? null;
    const later = options.later === undefined ? first : options.later;
    const readScreens = vi.fn(() => Promise.resolve(commands.length === 0 ? first : later));
    const run = (step: Step) => {
      commands.push(line(step));
      const result = options.exitCodes?.[line(step)] ?? 0;
      return typeof result === 'number' ? Promise.resolve(result) : Promise.reject(result);
    };
    const outcome = await deploySnapshot(
      { force: options.force ?? false, plan },
      { readScreens, run, log: (text) => log.push(text) },
    ).catch((error: Error) => error.message);
    return { outcome, commands, log, readScreens };
  }

  it('runs nothing while a player is open', async () => {
    const { outcome, commands, log } = await deploy({ screens: ['player'] });
    expect(outcome).toBe(1);
    expect(commands).toEqual([]);
    expect(log).toEqual([expect.stringContaining('A player is open')]);
  });

  it('deploys over an open player with --force, without looking', async () => {
    const { outcome, commands, readScreens } = await deploy({ screens: ['player'], force: true });
    expect(outcome).toBe(0);
    expect(commands).toContain(INSTALL);
    expect(readScreens).not.toHaveBeenCalled();
  });

  it('deploys from any other screen and removes the worktree last', async () => {
    const { outcome, commands, log } = await deploy({ screens: ['shell', 'home'] });
    expect(outcome).toBe(0);
    expect(commands).toEqual([
      'git worktree add --detach /tmp/snap HEAD',
      'git apply /p',
      'npm ci',
      BUILD,
      INSTALL,
      REMOVE,
    ]);
    expect(log).toEqual([]);
  });

  it('installs nothing when a player opened during the build', async () => {
    const { outcome, commands, log } = await deploy({ screens: ['shell'], later: ['player'] });
    expect(outcome).toBe(1);
    expect(commands.slice(-2)).toEqual([BUILD, REMOVE]);
    expect(log).toEqual(['The build is ready but was not installed: a player opened meanwhile.']);
  });

  it('installs nothing when only the second read works and finds a player', async () => {
    const { outcome, commands } = await deploy({ screens: null, later: ['player'] });
    expect(outcome).toBe(1);
    expect(commands.slice(-2)).toEqual([BUILD, REMOVE]);
  });

  it.each([
    [null, ['shell']],
    [['shell'], null],
  ])('says so in one line and goes on when a read fails (%j, then %j)', async (screens, later) => {
    const { outcome, commands, log } = await deploy({ screens, later });
    expect(outcome).toBe(0);
    expect(commands).toContain(INSTALL);
    expect(log).toEqual([expect.stringContaining('could not be read')]);
  });

  it.each(['git apply /p', 'npm ci', BUILD, INSTALL])(
    'stops at a failing "%s", removes the worktree and keeps the exit code',
    async (failing) => {
      const { outcome, commands } = await deploy({ exitCodes: { [failing]: 7 } });
      expect(outcome).toBe(7);
      expect(commands.slice(-2)).toEqual([failing, REMOVE]);
    },
  );

  it('removes the worktree when a step throws', async () => {
    const { outcome, commands } = await deploy({ exitCodes: { 'npm ci': new Error('no npm') } });
    expect(outcome).toBe('no npm');
    expect(commands.at(-1)).toBe(REMOVE);
  });

  it('has nothing to remove when the commit cannot be checked out', async () => {
    const add = 'git worktree add --detach /tmp/snap HEAD';
    const { outcome, commands } = await deploy({ exitCodes: { [add]: 128 } });
    expect(outcome).toBe(128);
    expect(commands).toEqual([add]);
  });

  it('fails and names the folder when the worktree stays behind', async () => {
    const { outcome, log } = await deploy({ screens: ['shell'], exitCodes: { [REMOVE]: 1 } });
    expect(outcome).toBe(1);
    expect(log).toEqual([expect.stringContaining('/tmp/snap')]);
  });
});

describe('snapshotProcesses', () => {
  const plan = snapshotPlan({ root: '/repo', dir: '/tmp/snap', ref: 'HEAD', patches: [] });

  /** The processes over fakes: `exits` answers each command, `answers` each read of the TV. */
  function setup({
    exits = () => 0,
    answers = [],
  }: {
    exits?: (command: string) => number | null | Error;
    answers?: ('no connection' | Error | string[])[];
  } = {}) {
    const queue = [...answers];
    const commands: string[] = [];
    const log: string[] = [];
    const inspector = { name: 'inspector' };
    const close = vi.fn();
    const killTree = vi.fn();
    const evaluate = vi.fn<(expression: string) => Promise<unknown>>(() => {
      const answer = queue.shift();
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    });
    const connect = vi.fn(() =>
      queue[0] === 'no connection'
        ? Promise.reject(new Error('no connection'))
        : Promise.resolve({ cdp: { evaluate }, socket: { close } }),
    );
    const spawn = vi.fn<(command: string, args: string[], options: object) => EventEmitter>(
      (command, args) => {
        const child = new EventEmitter();
        const text = [command, ...args].join(' ');
        commands.push(text);
        const exit = exits(text);
        queueMicrotask(() =>
          exit instanceof Error ? child.emit('error', exit) : child.emit('exit', exit),
        );
        return child;
      },
    );
    const processes = snapshotProcesses({
      spawn: spawn as never,
      startInspector: () => ({ child: inspector, connect }) as never,
      killTree,
      helpers: 'const tv = { screens: () => ["from the page"] };',
      log: (text) => log.push(text),
    });
    return {
      ...processes,
      log: (text: string) => log.push(text),
      lines: log,
      commands,
      spawn,
      evaluate,
      connect,
      close,
      killTree,
      inspector,
    };
  }

  it('runs a command in its folder and returns its exit code', async () => {
    const { run, spawn } = setup({ exits: () => 7 });
    expect(await run({ command: 'npm', args: ['ci'], cwd: '/tmp/snap' })).toBe(7);
    expect(spawn).toHaveBeenCalledWith('npm', ['ci'], { cwd: '/tmp/snap', stdio: 'inherit' });
  });

  it('counts a command that a signal ended as failed', async () => {
    const { run } = setup({ exits: () => null });
    expect(await run(plan.install)).toBe(130);
  });

  it('counts a command that does not start as failed and says why', async () => {
    const { run, lines } = setup({ exits: () => new Error('no npm here') });
    expect(await run(plan.install)).toBe(1);
    expect(lines).toContain('no npm here');
  });

  it('asks the page for its screens and ends the inspector', async () => {
    const { readScreens, evaluate, close, killTree, inspector } = setup({ answers: [['shell']] });
    expect(await readScreens()).toEqual(['shell']);
    expect((0, eval)(evaluate.mock.calls[0]![0])).toEqual(['from the page']);
    expect(close).toHaveBeenCalledTimes(1);
    expect(killTree).toHaveBeenCalledWith(inspector);
  });

  it('knows nothing without a connection, and ends the inspector', async () => {
    const { readScreens, killTree, inspector } = setup({ answers: ['no connection'] });
    expect(await readScreens()).toBeNull();
    expect(killTree).toHaveBeenCalledWith(inspector);
  });

  it.each([
    ['first', [new Error('no answer')], 0],
    ['second', [['shell'], new Error('no answer')], 2],
  ])(
    'installs nothing when the app does not answer the %s read',
    async (_which, answers, worktreeCommands) => {
      const io = setup({ answers });
      await expect(deploySnapshot({ force: false, plan }, io)).rejects.toThrow('no answer');
      expect(io.commands.join()).not.toContain('--only install');
      expect(io.close).toHaveBeenCalledTimes(answers.length);
      // What was added is removed again.
      const worktree = io.commands.filter((command) => command.startsWith('git worktree'));
      expect(worktree).toHaveLength(worktreeCommands);
    },
  );

  it('installs nothing after a build that a signal ended', async () => {
    const io = setup({
      answers: [['shell'], ['shell']],
      exits: (command) => (command.includes('--only build') ? null : 0),
    });
    expect(await deploySnapshot({ force: false, plan }, io)).toBe(130);
    expect(io.commands.at(-1)).toContain('git worktree remove');
    expect(io.commands.join()).not.toContain('--only install');
  });

  it('stops the process that runs, and takes a cut-off read for no answer', async () => {
    const io = setup({ answers: ['no connection'] });
    const reading = io.readScreens();
    io.stop();
    expect(io.killTree).toHaveBeenCalledWith(io.inspector);
    await expect(reading).rejects.toThrow('Stopped');
    void io.run(plan.install);
    io.stop();
    expect(io.killTree).toHaveBeenLastCalledWith(io.spawn.mock.results[0]!.value);
  });

  it('has nothing to stop before the first process', () => {
    const io = setup();
    io.stop();
    expect(io.killTree).not.toHaveBeenCalled();
  });
});
