// The nightly build's part of the CI workflow (ci.yml): when its jobs run, and its scripts, run with a
// stub `gh`.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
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
import { jobText, readYaml, stepScript } from './workflow-text';

// The text is written by git-cliff, which starts slowly while a full run keeps every core busy.
vi.setConfig({ testTimeout: 60_000 });

const ROOT = resolve(import.meta.dirname, '..');
const read = () => readYaml('workflows/ci.yml');

describe('the nightly build runs', () => {
  // The job's condition is an expression of GitHub's that reads the same in JavaScript.
  const runs = (event: string, gate: string, tag: string, publish: string) => {
    const condition = /\n {4}if: >-\n((?: {6}.*\n)+)/.exec(jobText(read(), 'nightly-assets'))?.[1];
    return new Function('cancelled', 'github', 'needs', `return ${(condition ?? '').trim()}`)(
      () => false,
      { event_name: event },
      { plan: { outputs: { tag } }, gate: { result: gate }, publish: { result: publish } },
    ) as boolean;
  };

  it('for a push with a green gate, after the release when the push brings one', () => {
    expect(runs('push', 'success', '', 'skipped')).toBe(true);
    expect(runs('push', 'success', 'v0.8.0', 'success')).toBe(true);
  });

  it.each([
    ['push', 'failure', '', 'skipped'],
    ['push', 'success', 'v0.8.0', 'failure'],
    ['push', 'success', 'v0.8.0', 'skipped'],
    ['pull_request', 'success', '', 'skipped'],
    ['workflow_dispatch', 'success', '', 'skipped'],
    ['workflow_dispatch', 'success', 'v0.8.0', 'success'],
  ])('not for %s, gate %s, tag "%s", release %s', (...run) => {
    expect(runs(...run)).toBe(false);
  });

  it('one after the other, and none that waits is cancelled', () => {
    expect(jobText(read(), 'nightly')).toContain(
      '    concurrency:\n      group: nightly\n      queue: max\n',
    );
  });
});

describe('the scripts of the nightly build', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'nightly-steps-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const bash = (step: string, env: Record<string, string>) =>
    spawnSync('bash', ['-e', '-c', stepScript(read(), step)], {
      cwd: dir,
      env: { ...process.env, ...env },
      encoding: 'utf-8',
    });

  it('give the package the name its links use, with a checksum that names it', () => {
    mkdirSync(join(dir, 'out'));
    expect(bash('Name and checksum the .ipk', {}).status).not.toBe(0);
    writeFileSync(join(dir, 'out', 'io.github.thazzr.chute_0.8.0_all.ipk'), 'package');
    expect(bash('Name and checksum the .ipk', {}).status).toBe(0);
    const ipk = 'io.github.thazzr.chute_nightly_all.ipk';
    expect(readFileSync(join(dir, 'out', ipk), 'utf-8')).toBe('package');
    expect(readFileSync(join(dir, 'out', `${ipk}.sha256`), 'utf-8')).toMatch(
      new RegExp(`^[0-9a-f]{64} [ *]${ipk}\n$`),
    );
  });

  it('write what came in since the last release, which the tag "nightly" is not', () => {
    // Late in the evening in New York and the next day in UTC, whose date the title has.
    const date = '2026-12-29T22:00:00-05:00';
    const git = (...args: string[]) =>
      execFileSync('git', args, {
        cwd: dir,
        env: { ...process.env, GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date },
        encoding: 'utf-8',
      }).trim();
    const commit = (subject: string) => {
      git('commit', '-q', '--allow-empty', '-m', subject);
      return git('rev-parse', 'HEAD');
    };
    const write = (sha: string) => {
      const env = {
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_REPOSITORY: 'owner/repo',
        GITHUB_SHA: sha,
        TZ: 'America/New_York',
      };
      expect(bash('Write the title and the text', env).status).toBe(0);
      return readFileSync(join(dir, 'notes.md'), 'utf-8');
    };
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    git('config', 'commit.gpgsign', 'false');
    copyFileSync(join(ROOT, 'cliff.toml'), join(dir, 'cliff.toml'));
    symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'junction');
    writeFileSync(join(dir, 'package.json'), '{"version":"0.8.0"}');

    commit('feat(home): first row');
    const release = commit('chore(release): 0.8.0');
    git('tag', 'v0.8.0');
    expect(write(release)).toContain('## Changes since 0.8.0\n\nNo changes since 0.8.0.\n');

    commit('fix(home): second row');
    git('tag', 'nightly');
    const sha = commit('feat(player): skip intro');
    const text = write(sha);
    expect(text).toContain('[latest release](https://github.com/owner/repo/releases/latest)');
    expect(text).toContain(`](https://github.com/owner/repo/commit/${sha})`);
    expect(text).toMatch(
      /## Changes since 0\.8\.0\n\n### Added\n- \*\*player\*\*: Skip intro\n### Fixed\n- \*\*home\*\*: Second row\n$/,
    );
    expect(readFileSync(join(dir, 'title.txt'), 'utf-8')).toBe(
      `Nightly 2026-12-30 · ${sha.slice(0, 7)}\n`,
    );
  });

  // Runs the publishing step against a GitHub with this `nightly` tag, how the run's commit relates to it
  // and whether there is a release. The call `failing` is refused `failures` times. Returns the calls that
  // write.
  const publish = (
    github: { tag?: string; order?: string; release?: boolean },
    failing = 'none',
    failures = 99,
  ) => {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    mkdirSync(join(dir, 'nightly', 'out'), { recursive: true });
    writeFileSync(join(dir, 'nightly', 'title.txt'), 'The title\n');
    writeFileSync(join(dir, 'nightly', 'out', 'app.ipk'), 'package');
    writeFileSync(
      join(bin, 'gh'),
      `#!/bin/bash
case "$*" in
  *${failing}*)
    echo >> '${dir}/refused'
    [ "$(wc -l < '${dir}/refused')" -gt ${failures} ] || exit 1
    ;;
  *matching-refs*) echo '${github.tag ?? ''}' ;;
  *compare/${github.tag}...new-sha*) echo '${github.order}' ;;
  'release view nightly') exit ${github.release ? 0 : 1} ;;
esac
case "$*" in
  *matching-refs* | *compare* | 'release view'*) ;;
  *) printf '%s\\n' "$*" >> '${dir}/writes' ;;
esac
`,
      { mode: 0o755 },
    );
    writeFileSync(join(bin, 'sleep'), `#!/bin/bash\necho "$1" >> '${dir}/pauses'\n`, {
      mode: 0o755,
    });
    const { status } = bash('Update the nightly release', {
      PATH: `${bin}:${process.env.PATH}`,
      GH_REPO: 'owner/repo',
      GITHUB_SHA: 'new-sha',
    });
    const writes = join(dir, 'writes');
    return {
      status,
      writes: existsSync(writes) ? readFileSync(writes, 'utf-8').trim().split('\n') : [],
    };
  };
  const MARKED = '--prerelease --latest=false --title The title --notes-file notes.md';
  const MOVE =
    'api --method PATCH repos/owner/repo/git/refs/tags/nightly --silent -f sha=new-sha -F force=true';

  it('create the tag and a pre-release the first time', () => {
    expect(publish({})).toEqual({
      status: 0,
      writes: [
        'api --method POST repos/owner/repo/git/refs --silent -f ref=refs/tags/nightly -f sha=new-sha',
        `release create nightly ${MARKED} out/app.ipk`,
      ],
    });
  });

  it.each(['ahead', 'identical'])('update the release in place when the commit is %s', (order) => {
    expect(publish({ tag: 'old-sha', order, release: true })).toEqual({
      status: 0,
      writes: [
        MOVE,
        `release edit nightly --draft=false ${MARKED}`,
        'release upload nightly --clobber out/app.ipk',
      ],
    });
  });

  it('upload the files again when GitHub refuses them a few times', () => {
    const github = { tag: 'old-sha', order: 'ahead', release: true };
    const { status, writes } = publish(github, 'upload', 2);
    expect(status).toBe(0);
    expect(writes.at(-1)).toBe('release upload nightly --clobber out/app.ipk');
  });

  it("wait longer before each new upload, and give up well inside the job's 10 minutes", () => {
    const github = { tag: 'old-sha', order: 'ahead', release: true };
    expect(publish(github, 'upload').status).not.toBe(0);
    const pauses = readFileSync(join(dir, 'pauses'), 'utf-8').trim().split('\n').map(Number);
    expect(pauses.length).toBeGreaterThan(2);
    expect(pauses).toEqual([...new Set(pauses)].sort((a, b) => a - b));
    expect(pauses.reduce((sum, pause) => sum + pause, 0)).toBeLessThan(300);
  });

  it('leave a newer nightly build alone', () => {
    const newer = { tag: 'newer-sha', order: 'behind', release: true };
    expect(publish(newer)).toEqual({ status: 0, writes: [] });
  });

  it("fail, and write nothing, when the tag is not in the commit's history", () => {
    const foreign = { tag: 'foreign-sha', order: 'diverged', release: true };
    expect(publish(foreign)).toEqual({ status: 1, writes: [] });
  });

  it.each(['matching-refs', 'compare'])('fail when GitHub refuses the call "%s"', (call) => {
    const github = { tag: 'old-sha', order: 'ahead', release: true };
    expect(publish(github, call).status).not.toBe(0);
  });
});
