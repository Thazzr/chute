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
const commit = (message = 'commit') => {
  git('commit', '--allow-empty', '--no-gpg-sign', '-m', message);
  return git('rev-parse', 'HEAD');
};
/** A merge commit as GitHub writes it for a pull request, with these two parents. */
const merge = (first: string, second: string) => {
  const args = ['-p', first, '-p', second, '-m', 'Merge pull request #1 from owner/branch'];
  const sha = git('commit-tree', '--no-gpg-sign', `${first}^{tree}`, ...args);
  git('reset', '-q', '--hard', sha);
  return sha;
};
const releaseMessage = (version: string, body = 'Release-Summary: What it is about') =>
  `chore(release): ${version}\n\n${body}`;
const lightweight = (name: string) => git('tag', '--no-sign', name);
const annotated = (name: string) => git('tag', '--no-sign', '-a', name, '-m', 'notes');

/** What the script writes for a tag that exists. */
const published = (tag: string, latest: boolean) =>
  `tag=${tag}\nlatest=${latest}\ncreate=false\nsummary=\n`;
const NOTHING = published('', false);
/** What the script writes for a tag the run has to create. */
const created = (tag: string, latest: boolean, summary: string) =>
  `tag=${tag}\nlatest=${latest}\ncreate=true\nsummary=${summary}\n`;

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
    expect(run('--commit', commit())).toMatchObject({ code: 0, output: NOTHING });
  });

  it('is a lightweight tag on it', () => {
    const sha = commit();
    lightweight('v0.8.0');
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: published('v0.8.0', true) });
  });

  it('is an annotated tag on it, by the commit and not by the tag object', () => {
    const sha = commit();
    annotated('v0.8.0');
    const tagObject = git('rev-parse', 'v0.8.0');
    expect(tagObject).not.toBe(sha);
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: published('v0.8.0', true) });
  });

  it('is found by its commit alone: the id of the tag object finds nothing', () => {
    commit();
    annotated('v0.8.0');
    const tagObject = git('rev-parse', 'v0.8.0');
    expect(run('--commit', tagObject)).toMatchObject({ code: 0, output: NOTHING });
  });

  it('is a pre-release tag as well', () => {
    const sha = commit();
    annotated('v0.8.0-rc.1');
    expect(run('--commit', sha)).toMatchObject({
      code: 0,
      output: published('v0.8.0-rc.1', false),
    });
  });

  it('is empty when the tag is on another commit', () => {
    commit();
    annotated('v0.8.0');
    expect(run('--commit', commit())).toMatchObject({ code: 0, output: NOTHING });
  });

  it('ignores a tag that does not start with "v"', () => {
    const sha = commit();
    lightweight('nightly');
    lightweight('v0.8.0');
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: published('v0.8.0', true) });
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

describe('a release commit without its tag', () => {
  it('names the tag to create, with the summary in its body', () => {
    commit();
    const body =
      'Raises the version.\n\nRelease-Summary: Trailers: a new row \nSigned-off-by: Test';
    expect(run('--commit', commit(releaseMessage('0.9.1', body)))).toMatchObject({
      code: 0,
      output: created('v0.9.1', true, 'Trailers: a new row'),
    });
  });

  it('counts as the second parent of a merge commit, too', () => {
    const main = commit();
    const release = commit(releaseMessage('0.9.1'));
    expect(run('--commit', merge(main, release))).toMatchObject({
      code: 0,
      output: created('v0.9.1', true, 'What it is about'),
    });
  });

  it('does not count as the first parent of a merge commit', () => {
    const base = commit();
    const branch = commit();
    git('reset', '-q', '--hard', base);
    const release = commit(releaseMessage('0.9.1'));
    expect(run('--commit', merge(release, branch))).toMatchObject({ code: 0, output: NOTHING });
  });

  it('does not count as the only parent of a commit', () => {
    commit(releaseMessage('0.9.1'));
    expect(run('--commit', commit())).toMatchObject({ code: 0, output: NOTHING });
  });

  it.each([
    'chore(release): 0.9',
    'chore(release): 0.9.1 extra',
    'chore(release): 0.9.1 (#9)',
    'chore(release): v0.9.1',
    'chore(release): 0.9.1-',
    'fix: chore(release): 0.9.1',
  ])('is not a commit with the subject "%s"', (subject) => {
    const sha = commit(`${subject}\n\nRelease-Summary: What it is about`);
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: NOTHING });
  });

  it('can name a pre-release, which is never the latest', () => {
    expect(run('--commit', commit(releaseMessage('0.4.0-rc.1')))).toMatchObject({
      code: 0,
      output: created('v0.4.0-rc.1', false, 'What it is about'),
    });
  });

  it.each([
    ['no summary line', 'Raises the version.'],
    ['an empty summary', 'Release-Summary:\nSigned-off-by: Test'],
    ['a blank summary', 'Release-Summary:  \nSigned-off-by: Test'],
    ['the words only inside a line', 'It has no Release-Summary: at all'],
  ])('is an error with %s', (_, body) => {
    const result = run('--commit', commit(releaseMessage('0.9.1', body)));
    expect(result).toMatchObject({ code: 1, output: '' });
    expect(result.error).toContain('has no "Release-Summary: <text>" line');
  });

  it('is an error with a control character in the summary', () => {
    const sha = commit(releaseMessage('0.9.1', 'Release-Summary: What\tit is about'));
    const result = run('--commit', sha);
    expect(result).toMatchObject({ code: 1, output: '' });
    expect(result.error).toContain('one line without control characters');
  });

  it('is an error when its version is already tagged on another commit', () => {
    const tagged = commit();
    annotated('v0.9.1');
    const result = run('--commit', commit(releaseMessage('0.9.1')));
    expect(result).toMatchObject({ code: 1, output: '' });
    expect(result.error).toContain(`v0.9.1, but that tag is already on ${tagged}`);
  });

  it('is published by its tag when the merge commit carries it', () => {
    const main = commit();
    const sha = merge(main, commit(releaseMessage('0.9.1', 'No summary')));
    annotated('v0.9.1');
    expect(run('--commit', sha)).toMatchObject({ code: 0, output: published('v0.9.1', true) });
  });

  it('is done when it carries the tag itself: a later merge that brings it in releases nothing', () => {
    const base = commit();
    const release = commit(releaseMessage('0.9.1'));
    annotated('v0.9.1');
    git('reset', '-q', '--hard', base);
    expect(run('--commit', merge(commit(), release))).toMatchObject({ code: 0, output: NOTHING });
  });

  // As the plan job checks out: at the default depth of 1 git hides the parents.
  it('is found through a merge commit in a clone of depth 2', () => {
    const main = commit();
    const sha = merge(main, commit(releaseMessage('0.9.1')));
    git('push', '-q', 'origin', 'HEAD:refs/heads/main');
    const remote = `file://${join(dir, 'remote.git')}`;
    work = join(dir, 'clone');
    execFileSync('git', ['clone', '-q', '--depth', '2', '-b', 'main', remote, work]);
    expect(run('--commit', sha)).toMatchObject({
      code: 0,
      output: created('v0.9.1', true, 'What it is about'),
    });
  });
});

describe('a named tag that does not exist', () => {
  const MAIN = ['--ref', 'refs/heads/main'];

  it('is to be created with the given summary, by a run on main', () => {
    const sha = commit();
    const args = ['--commit', sha, '--tag', 'v0.9.1', ...MAIN, '--summary=-- a new row '];
    expect(run(...args)).toMatchObject({
      code: 0,
      output: created('v0.9.1', true, '-- a new row'),
    });
  });

  it.each([[[]], [['--summary=']], [['--summary= ']]])(
    'is an error with the summary %j',
    (args) => {
      commit();
      const result = run('--tag', 'v0.9.1', ...MAIN, ...args);
      expect(result).toMatchObject({ code: 1, output: '' });
      expect(result.error).toContain('"v0.9.1" does not exist on the remote: give a summary');
    },
  );

  it.each(['refs/heads/feature', 'refs/heads/main2', 'refs/tags/main'])(
    'is an error in a run on %s',
    (ref) => {
      commit();
      const result = run('--tag', 'v0.9.1', '--ref', ref, '--summary=New');
      expect(result).toMatchObject({ code: 1, output: '' });
      expect(result.error).toContain('only a run on main creates it');
    },
  );

  it.each(['0.9.1', 'v0.9', 'v0.9.1 extra', 'v0.9.1+build', 'xv0.9.1', 'v0.9.1\nlatest=true'])(
    'is an error with the name %j',
    (name) => {
      commit();
      const result = run('--tag', name, ...MAIN, '--summary=New');
      expect(result).toMatchObject({ code: 1, output: '' });
      expect(result.error).toContain('is no version tag');
    },
  );

  it.each(['one\ntwo', 'one\rtwo', 'one\n', 'one\u001btwo'])(
    'is an error with the summary %j, which is not one line',
    (summary) => {
      commit();
      const result = run('--tag', 'v0.9.1', ...MAIN, `--summary=${summary}`);
      expect(result).toMatchObject({ code: 1, output: '' });
      expect(result.error).toContain('one line without control characters');
    },
  );

  it('is not the latest when a higher version exists', () => {
    commit();
    annotated('v0.10.0');
    expect(run('--tag', 'v0.9.1', ...MAIN, '--summary=New')).toMatchObject({
      code: 0,
      output: created('v0.9.1', false, 'New'),
    });
  });
});

describe('a named tag', () => {
  it('is taken when it exists, whatever the commit is', () => {
    commit();
    annotated('v0.8.0');
    expect(run('--commit', commit(), '--tag', 'v0.8.0')).toMatchObject({
      code: 0,
      output: published('v0.8.0', true),
    });
  });

  it('is not created again: the summary is ignored, whatever it is', () => {
    commit();
    annotated('v0.8.0');
    expect(run('--tag', 'v0.8.0', '--summary=one\ntwo')).toMatchObject({
      code: 0,
      output: published('v0.8.0', true),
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
      output: published('v0.8.0', true),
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
    expect(run('--commit', sha).output).toBe(published('v0.8.1', true));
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
