// tools/update-changelog.ps1 and the release procedure it is part of, in a scratch repository with a
// bare remote: raise the version, write the changelog, commit, tag, push.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  appendFileSync,
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A run of the script starts PowerShell, npx and git-cliff: 2 s alone, 6 s and more while a full run
// keeps every core busy, and comparing two changelogs takes two runs.
vi.setConfig({ testTimeout: 60_000 });

const ROOT = resolve(import.meta.dirname, '..');

let dir: string;
let work: string;

const git = (...args: string[]) =>
  execFileSync('git', args, {
    cwd: work,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
const commit = (subject: string) => {
  git('add', '-A');
  git('commit', '-q', '--allow-empty', '-m', subject);
};
const changelog = () => readFileSync(join(work, 'CHANGELOG.md'), 'utf-8');
const update = (...args: string[]) => {
  const script = join(work, 'tools', 'update-changelog.ps1');
  const result = spawnSync('pwsh', ['-NoProfile', '-File', script, ...args], { encoding: 'utf-8' });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
};
/** The commit and the tag of a release; a case that needs its changelog runs the script itself. */
const release = (version: string) => {
  commit(`chore(release): ${version}`);
  git('tag', '-a', `v${version}`, '-m', 'What it is about');
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'update-changelog-'));
  work = join(dir, 'work');
  mkdirSync(join(work, 'tools'), { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', join(dir, 'remote.git')]);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  git('config', 'tag.gpgsign', 'false');
  git('config', 'core.autocrlf', 'false');
  git('remote', 'add', 'origin', join(dir, 'remote.git'));
  copyFileSync(join(ROOT, 'cliff.toml'), join(work, 'cliff.toml'));
  copyFileSync(
    join(ROOT, 'tools', 'update-changelog.ps1'),
    join(work, 'tools', 'update-changelog.ps1'),
  );
  // git-cliff comes from this repository's node_modules; the scratch repository does not track it.
  symlinkSync(join(ROOT, 'node_modules'), join(work, 'node_modules'), 'junction');
  appendFileSync(join(work, '.git', 'info', 'exclude'), 'node_modules\n');
  commit('feat(home): first row');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('update-changelog.ps1', () => {
  it('lists the commits since the last version as unreleased', () => {
    expect(update().code).toBe(0);
    expect(changelog()).toContain('## [Unreleased]');
    expect(changelog()).toContain('- **home**: First row');
  });

  it('-Tag writes them as that version and creates no tag', () => {
    expect(update('-Tag', 'v0.1.0').code).toBe(0);
    expect(changelog()).toMatch(/## \[0\.1\.0\] - \d{4}-\d\d-\d\d\n\n### Added\n\n- \*\*home\*\*/);
    expect(changelog()).not.toContain('Unreleased');
    expect(git('tag')).toBe('');
  });

  it('-Tag refuses a tag that exists and leaves the changelog alone', () => {
    release('0.1.0');
    commit('fix(home): second row');
    const before = 'The changelog of 0.1.0\n';
    writeFileSync(join(work, 'CHANGELOG.md'), before);
    const { code, output } = update('-Tag', 'v0.1.0');
    expect(code).not.toBe(0);
    expect(output).toContain('v0.1.0 already exists');
    expect(changelog()).toBe(before);
  });
});

describe('a release', () => {
  // The version's date (UTC) is the day the script ran before there is a tag, and the day of the tagged
  // commit after it: a release across midnight differs, and only in that line.
  it('has the changelog a plain run writes after the tag, byte for byte', () => {
    release('0.1.0');
    commit('fix(home): second row');
    expect(update('-Tag', 'v0.2.0').code).toBe(0);
    release('0.2.0');
    const released = changelog();
    expect(released).toContain('## [0.2.0]');
    expect(released).toContain('## [0.1.0]');
    expect(released).not.toContain('release');
    expect(update().code).toBe(0);
    expect(changelog()).toBe(released);
    expect(git('status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  it('is found by the CI run for the pushed commit', () => {
    release('0.1.0');
    git('push', '-q', '--atomic', 'origin', 'main', 'v0.1.0');
    const head = git('ls-remote', 'origin', 'refs/heads/main').split('\t')[0] ?? '';
    const found = spawnSync(
      process.execPath,
      [join(ROOT, 'scripts', 'release-tag.mjs'), '--commit', head],
      { cwd: work, encoding: 'utf-8', env: { ...process.env, GITHUB_OUTPUT: '' } },
    );
    expect(found.stdout).toBe('Release tag: v0.1.0\n');
  });
});
