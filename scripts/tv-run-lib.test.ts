import { mkdirSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  formatResult,
  pageExpression,
  parseRunArgs,
  parseWorktrees,
  shotProblem,
} from './tv-run-lib.mjs';
import { makeFolder, runTvScript } from './tv-testing.ts';

describe('parseRunArgs', () => {
  it('needs only a file and defaults the rest', () => {
    expect(parseRunArgs(['walk.js'], {})).toEqual({
      file: 'walk.js',
      shot: null,
      timeoutMs: 60_000,
      device: 'tv',
      helpers: true,
    });
  });

  it('takes the device from WEBOS_DEVICE and lets --device win', () => {
    const env = { WEBOS_DEVICE: 'living-room' };
    expect(parseRunArgs(['walk.js'], env).device).toBe('living-room');
    expect(parseRunArgs(['walk.js', '--device', 'bedroom'], env).device).toBe('bedroom');
  });

  it('reads all options, before and after the file', () => {
    expect(
      parseRunArgs(['--no-helpers', '--shot', 'a.png', 'walk.js', '--timeout', '1500'], {}),
    ).toEqual({ file: 'walk.js', shot: 'a.png', timeoutMs: 1500, device: 'tv', helpers: false });
  });

  it.each([
    [[], 'Name the file'],
    [['walk.js', '--bogus'], 'Unknown option --bogus'],
    [['walk.js', 'second.js'], 'Unexpected extra argument "second.js"'],
    [['walk.js', '--shot'], '--shot needs a value'],
    [['walk.js', '--shot', '--no-helpers'], '--shot needs a value'],
    [['walk.js', '--timeout', '0'], 'positive number of milliseconds, got "0"'],
    [['walk.js', '--timeout', '-5'], 'positive number of milliseconds, got "-5"'],
    [['walk.js', '--timeout', 'soon'], 'positive number of milliseconds, got "soon"'],
  ])('rejects %j', (argv, message) => {
    expect(() => parseRunArgs(argv, {})).toThrow(message);
  });
});

describe('the script', () => {
  it('exits 1 with the reason on an unknown option', () => {
    const result = runTvScript('tv-run.mjs', ['walk.js', '--bogus']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('Unknown option --bogus');
  });

  it('refuses a screenshot inside the repository before it reads the file', () => {
    const result = runTvScript('tv-run.mjs', ['no-such-walk.js', '--shot', 'docs/now.png']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('--shot docs/now.png lies inside the repository');
  });

  it('refuses a screenshot inside another checkout that git knows of', () => {
    const git = `
      if (process.argv.slice(2).join(' ') === 'worktree list --porcelain') {
        console.log('worktree /work/app');
      }`;
    const shot = (path: string) =>
      runTvScript('tv-run.mjs', ['no-such-walk.js', '--shot', path], { git }).stderr;
    expect(shot('/work/app/docs/now.png')).toContain('lies inside the repository');
    // An allowed path gets as far as the missing file.
    expect(shot('/work/app/out/now.png')).toContain('no such file');
  });
});

describe('pageExpression', () => {
  const evaluate = (expression: string): unknown => (0, eval)(expression);

  it('has the value of the source, with the helpers in scope', () => {
    expect(evaluate(pageExpression('tv.answer;\n// the end', 'const tv = { answer: 42 };'))).toBe(
      42,
    );
  });

  it('can be evaluated twice in one page and lets the source reuse a name', () => {
    const expression = pageExpression('const tv = 1; tv + 1', 'const tv = { answer: 42 };');
    expect(evaluate(expression)).toBe(2);
    expect(evaluate(expression)).toBe(2);
  });
});

describe('formatResult', () => {
  it('prints a string as it is, also one that is JSON', () => {
    expect(formatResult('{"a":1}')).toBe('{"a":1}');
  });

  it('prints anything else as JSON and names undefined', () => {
    expect(formatResult({ a: 1 })).toBe('{\n  "a": 1\n}');
    expect(formatResult(null)).toBe('null');
    expect(formatResult(undefined)).toBe('undefined');
  });
});

describe('shotProblem', () => {
  const main = resolve('/work/app');
  const nested = resolve('/work/app/.claude/worktrees/one');
  const checkouts = [nested, main];

  it.each([
    '/work/app/now.png',
    '/work/app/docs/now.png',
    '/work/app/output/now.png',
    '/work/app/Out/x.png',
    '/work/app/out',
  ])('refuses %s, inside the repository', (path) => {
    expect(shotProblem(path, checkouts)).toContain('inside the repository');
  });

  it.each(['/work/app/out/now.png', '/work/app/out/walk/now.png'])('allows %s', (path) => {
    expect(shotProblem(path, checkouts)).toBeNull();
  });

  it.each(['/work/now.png', '/work/app-shots/now.png', '/elsewhere/now.png'])(
    'allows %s, outside the repository',
    (path) => {
      expect(shotProblem(path, checkouts)).toBeNull();
    },
  );

  it('is not fooled by a path that leaves out/ again', () => {
    expect(shotProblem('/work/app/out/../docs/now.png', checkouts)).toContain(
      'inside the repository',
    );
  });

  it('judges a path in a worktree by that worktree, whatever the order of the list', () => {
    for (const list of [checkouts, [...checkouts].reverse()]) {
      expect(shotProblem(`${nested}/out/now.png`, list)).toBeNull();
      expect(shotProblem(`${nested}/docs/now.png`, list)).toContain('inside the repository');
    }
  });
});

describe('shotProblem with links', () => {
  let folder: string;
  let checkout: string;
  beforeEach(() => {
    folder = realpathSync(makeFolder());
    checkout = join(folder, 'app');
    mkdirSync(join(checkout, 'docs'), { recursive: true });
    mkdirSync(join(checkout, 'out'));
  });
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  it('refuses a link outside the repository that leads into it', () => {
    symlinkSync(join(checkout, 'docs'), join(folder, 'pictures'));
    expect(shotProblem(join(folder, 'pictures/now.png'), [checkout])).toContain('inside the');
    expect(shotProblem(join(folder, 'pictures/new/now.png'), [checkout])).toContain('inside the');
  });

  it('refuses a folder in out/ that leads out of it, back into the repository', () => {
    symlinkSync(join(checkout, 'docs'), join(checkout, 'out/docs'));
    expect(shotProblem(join(checkout, 'out/docs/now.png'), [checkout])).toContain('inside the');
  });

  it('allows a link that leads out of the repository', () => {
    mkdirSync(join(folder, 'elsewhere'));
    symlinkSync(join(folder, 'elsewhere'), join(checkout, 'shots'));
    expect(shotProblem(join(checkout, 'shots/now.png'), [checkout])).toBeNull();
  });

  it('refuses a link to a file that does not exist, which writing would create', () => {
    symlinkSync(join(checkout, 'docs/now.png'), join(folder, 'now.png'));
    expect(() => shotProblem(join(folder, 'now.png'), [checkout])).toThrow('link to nowhere');
  });

  it('knows a checkout that is itself reached through a link', () => {
    symlinkSync(checkout, join(folder, 'link'));
    const problem = shotProblem(join(checkout, 'docs/now.png'), [join(folder, 'link')]);
    expect(problem).toContain('inside the');
  });
});

describe('parseWorktrees', () => {
  it('returns the folder of every worktree', () => {
    const list =
      'worktree /work/app\nHEAD 1111\nbranch refs/heads/main\n\nworktree /tmp/a b\nHEAD 2222\ndetached\n';
    expect(parseWorktrees(list)).toEqual(['/work/app', '/tmp/a b']);
  });
});
