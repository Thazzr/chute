// The script against a real remote: a bare repository beside the working copy.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const SCRIPT = resolve(import.meta.dirname, 'release-tag.mjs');

let dir: string;
let work: string;
let output: string;

const git = (...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
    cwd: work,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
const commit = () => {
  git('commit', '--allow-empty', '--no-gpg-sign', '-m', 'commit');
  return git('rev-parse', 'HEAD');
};
const lightweight = (name: string) => git('tag', '--no-sign', name);
const annotated = (name: string) => git('tag', '--no-sign', '-a', name, '-m', 'notes');

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'release-tag-'));
  work = join(dir, 'work');
  output = join(dir, 'output');
  writeFileSync(output, '');
  execFileSync('git', ['init', '-q', '--bare', join(dir, 'remote.git')]);
  execFileSync('git', ['init', '-q', work]);
  git('remote', 'add', 'origin', join(dir, 'remote.git'));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Pushes the tags, forgets them locally (a CI checkout has none) and runs the script. */
function run(...args: string[]) {
  const names = git('tag').split('\n').filter(Boolean);
  if (names.length > 0) {
    git('push', '-q', 'origin', '--tags');
    git('tag', '-d', ...names);
  }
  const result = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: work,
    encoding: 'utf-8',
    env: { ...process.env, GITHUB_OUTPUT: output },
  });
  return { code: result.status, error: result.stderr, output: readFileSync(output, 'utf-8') };
}

describe('the tag of a commit', () => {
  it('is empty when the remote has no tag at all', () => {
    expect(run('--commit', commit())).toMatchObject({ code: 0, output: 'tag=\nlatest=false\n' });
  });

  it('is a lightweight tag on it', () => {
    const sha = commit();
    lightweight('v0.8.0');
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: 'tag=v0.8.0\nlatest=true\n' });
  });

  it('is an annotated tag on it, by the commit and not by the tag object', () => {
    const sha = commit();
    annotated('v0.8.0');
    const tagObject = git('rev-parse', 'v0.8.0');
    expect(tagObject).not.toBe(sha);
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: 'tag=v0.8.0\nlatest=true\n' });
  });

  it('is found by its commit alone: the id of the tag object finds nothing', () => {
    commit();
    annotated('v0.8.0');
    const tagObject = git('rev-parse', 'v0.8.0');
    expect(run('--commit', tagObject)).toMatchObject({ code: 0, output: 'tag=\nlatest=false\n' });
  });

  it('is a pre-release tag as well', () => {
    const sha = commit();
    annotated('v0.8.0-rc.1');
    expect(run('--commit', sha)).toMatchObject({
      code: 0,
      output: 'tag=v0.8.0-rc.1\nlatest=false\n',
    });
  });

  it('is empty when the tag is on another commit', () => {
    commit();
    annotated('v0.8.0');
    expect(run('--commit', commit())).toMatchObject({ code: 0, output: 'tag=\nlatest=false\n' });
  });

  it('ignores a tag that does not start with "v"', () => {
    const sha = commit();
    lightweight('nightly');
    lightweight('v0.8.0');
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: 'tag=v0.8.0\nlatest=true\n' });
  });

  it('is an error when two version tags are on it, and both are named', () => {
    const sha = commit();
    annotated('v0.8.0');
    lightweight('v0.9.0');
    const result = run('--commit', sha);
    expect(result).toMatchObject({ code: 1, output: '' });
    expect(result.error).toContain('v0.8.0, v0.9.0');
  });
});

describe('a named tag', () => {
  it('is taken when it exists, whatever the commit is', () => {
    commit();
    annotated('v0.8.0');
    expect(run('--commit', commit(), '--tag', 'v0.8.0')).toMatchObject({
      code: 0,
      output: 'tag=v0.8.0\nlatest=true\n',
    });
  });

  it('is an error when it does not exist', () => {
    commit();
    lightweight('v0.8.0');
    const result = run('--tag', 'v0.8');
    expect(result).toMatchObject({ code: 1, output: '' });
    expect(result.error).toContain('"v0.8" does not exist');
  });

  it('counts as not given when it is empty, as in a run for a push', () => {
    const sha = commit();
    lightweight('v0.8.0');
    expect(run('--commit', sha, '--tag', '')).toMatchObject({
      code: 0,
      output: 'tag=v0.8.0\nlatest=true\n',
    });
  });
});

describe('the latest mark', () => {
  // Every tag sits on a commit of its own, and the working copy has moved on.
  const tagAll = (...names: string[]) => {
    for (const name of names) {
      commit();
      annotated(name);
    }
    return commit();
  };
  const latestOf = (tag: string) => /latest=(.*)/.exec(run('--tag', tag).output)?.[1];

  it('goes to a named tag that is the highest version, by number and not by text', () => {
    tagAll('v0.9.0', 'v0.10.0', 'v0.2.11');
    expect(latestOf('v0.10.0')).toBe('true');
  });

  it.each(['v0.10.1', 'v0.11.0', 'v1.0.0'])('does not go to v0.10.0 when there is %s', (higher) => {
    tagAll('v0.10.0', higher);
    expect(latestOf('v0.10.0')).toBe('false');
  });

  it('compares the major number first: v1.0.0 is higher than v0.9.7', () => {
    tagAll('v0.9.7', 'v1.0.0');
    expect(latestOf('v1.0.0')).toBe('true');
  });

  it('never goes to a named pre-release', () => {
    tagAll('v0.9.0', 'v0.10.0-rc.1');
    expect(latestOf('v0.10.0-rc.1')).toBe('false');
  });

  it('is not held back by a higher pre-release or a tag that is no version', () => {
    tagAll('v0.9.0', 'v0.10.0-rc.1', 'very-new', 'v9');
    expect(latestOf('v0.9.0')).toBe('true');
  });

  it('goes to a version with build metadata too, which is a normal version', () => {
    tagAll('v0.9.0+build.1');
    expect(latestOf('v0.9.0+build.1')).toBe('true');
  });

  it('goes to the tag of a pushed commit whatever other versions there are', () => {
    commit();
    annotated('v0.9.0');
    const sha = commit();
    annotated('v0.8.1');
    expect(run('--commit', sha).output).toBe('tag=v0.8.1\nlatest=true\n');
  });
});

describe('a wrong call', () => {
  it('fails without a commit and a tag', () => {
    expect(run()).toMatchObject({ code: 1, output: '' });
  });

  it('fails when the remote cannot be read, instead of finding no tag', () => {
    const sha = commit();
    git('remote', 'set-url', 'origin', join(dir, 'absent.git'));
    expect(run('--commit', sha)).toMatchObject({ code: 1, output: '' });
  });
});
