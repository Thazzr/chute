// The release part of the CI workflow (ci.yml), read as text.
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  expressionsInScripts,
  jobNames,
  jobText,
  readYaml,
  stepScript,
  stepText,
} from './workflow-text';

const read = () => readYaml('workflows/ci.yml');
const job = (name: string) => jobText(read(), name);

describe('when CI runs', () => {
  it('runs on pushes to main, on pull requests and by hand with an optional tag and summary, never on a tag push', () => {
    const triggers = read().slice(read().indexOf('\non:\n'), read().indexOf('\npermissions:\n'));
    expect(triggers).toMatch(/\n {2}push:\n {4}branches: \[main\]\n {2}pull_request:\n/);
    expect(triggers).toMatch(/\n {2}workflow_dispatch:\n {4}inputs:\n {6}tag:\n/);
    expect(triggers).toMatch(/\n {6}summary:\n {8}description: [^\n]+\n {8}type: string\n/);
    expect(triggers).not.toContain('tags:');
    expect(triggers).not.toContain('required: true');
  });

  it('cancels only an older run of the same pull request: every other run is its own group', () => {
    expect(read()).toMatch(
      /\nconcurrency:\n {2}group: ci-\$\{\{ github\.event_name == 'pull_request' && github\.ref \|\| github\.run_id \}\}\n {2}cancel-in-progress: true\n/,
    );
  });
});

describe('the token', () => {
  it('is read-only at the top and writes only in the publish job', () => {
    expect(read()).toMatch(/^permissions:\n {2}contents: read\n/m);
    expect(read().match(/: write/g)).toHaveLength(1);
    expect(job('publish')).toContain('    permissions:\n      contents: write\n');
  });

  it('reaches exactly two places: the env of the steps that set the tag and create the release', () => {
    expect(read().match(/GH_TOKEN/g)).toHaveLength(2);
    expect(read().match(/github\.token/g)).toHaveLength(2);
    expect(read()).not.toMatch(/secrets[.:]/);
    for (const name of ['Set the tag', 'Create the release']) {
      const step = stepText(job('publish'), name);
      const env = step.slice(step.indexOf('env:'), step.indexOf('run: |'));
      expect(env).toContain('GH_TOKEN: ${{ github.token }}');
      expect(env).toContain('GH_REPO: ${{ github.repository }}');
      expect(env).toContain('TAG: ${{ needs.plan.outputs.tag }}');
    }
  });

  it('never meets third-party code: publish has no checkout, no set-up and no npm', () => {
    const publish = job('publish');
    expect(publish).not.toContain('actions/checkout');
    expect(publish).not.toContain('actions/setup');
    expect(publish).not.toMatch(/\b(npm|npx|node)\b/);
  });

  it('is not left in the working copy by any checkout', () => {
    const checkouts = read().match(/uses: actions\/checkout@/g) ?? [];
    expect(checkouts).toHaveLength(3);
    expect(read().match(/persist-credentials: false/g)).toHaveLength(checkouts.length);
  });
});

describe('the jobs', () => {
  it('are plan, gate, assets and publish, each waiting for what it needs', () => {
    expect(jobNames(read())).toEqual(['plan', 'gate', 'assets', 'publish']);
    expect(job('plan')).not.toContain('needs:');
    expect(job('gate')).toContain('    needs: plan\n');
    expect(job('assets')).toContain('    needs: [plan, gate]\n');
    expect(job('publish')).toContain('    needs: [plan, assets]\n');
  });

  // An `always()` would let a release past a failed gate; without one a job waits for success.
  it('publish nothing after a failed gate, and nothing without a tag', () => {
    expect(read()).not.toMatch(/always\(\)|failure\(\)|cancelled\(\)|continue-on-error/);
    expect(job('assets')).toContain('    if: needs.plan.outputs.tag\n');
  });

  it('are bounded in time', () => {
    const minutes = (name: string) => /^ {4}timeout-minutes: (\d+)$/m.exec(job(name))?.[1];
    expect(['plan', 'assets', 'publish'].map(minutes)).toEqual(['5', '10', '10']);
  });
});

describe('plan', () => {
  it('looks for a tag on a push and on a manual run with a tag, never on a pull request', () => {
    const step = stepText(read(), 'Find the version tag to publish');
    expect(step).toContain("if: github.event_name == 'push' || inputs.tag\n");
    expect(step).toContain('TAG: ${{ inputs.tag }}');
    expect(step).toContain('SUMMARY: ${{ inputs.summary }}');
    // "=" and not a space: a summary may start with a dash.
    expect(step).toContain(
      'node scripts/release-tag.mjs --commit "$GITHUB_SHA" --tag "$TAG" --ref "$GITHUB_REF" --summary="$SUMMARY"\n',
    );
  });

  it.each(['tag', 'latest', 'create', 'summary'])('hands on the output %s', (name) => {
    expect(job('plan')).toContain(`      ${name}: \${{ steps.release.outputs.${name} }}\n`);
  });

  it("reads the commit's parents: a merge's second parent may be the release commit", () => {
    expect(stepText(job('plan'), 'Check out')).toContain('          fetch-depth: 2\n');
  });

  it("checks the versions in the tag's own tree", () => {
    const plan = job('plan');
    const find = plan.indexOf('scripts/release-tag.mjs');
    const checkout = plan.indexOf('ref: refs/tags/${{ steps.release.outputs.tag }}');
    const check = plan.indexOf('node scripts/release-check.mjs "$TAG"');
    expect(find).toBeGreaterThan(0);
    expect(checkout).toBeGreaterThan(find);
    expect(check).toBeGreaterThan(checkout);
    expect(stepText(plan, 'Check that the tag matches the versions')).toContain(
      '        if: steps.release.outputs.tag\n',
    );
  });

  it("checks the versions in the run's own commit when the tag is still to be created", () => {
    expect(stepText(job('plan'), 'Check out the tag')).toContain(
      "        if: steps.release.outputs.tag && steps.release.outputs.create != 'true'\n",
    );
  });

  it('fails when the versions do not match: the check is the whole command', () => {
    const step = stepText(read(), 'Check that the tag matches the versions');
    expect(/\n {8}run: (.*)\n/.exec(step)?.[1]).toBe('node scripts/release-check.mjs "$TAG"');
  });

  it('installs nothing', () => {
    expect(job('plan')).not.toMatch(/run: npm|npx|\.github\/actions\/setup/);
  });
});

describe('gate', () => {
  it("calls the reusable gate, for the tag when there is one and for the run's commit when it is still to be created", () => {
    expect(job('gate')).toContain('    uses: ./.github/workflows/gate.yml\n');
    expect(job('gate')).toContain(
      "ref: ${{ needs.plan.outputs.create == 'true' && github.sha || needs.plan.outputs.tag && format('refs/tags/{0}', needs.plan.outputs.tag) }}",
    );
  });
});

describe('assets and publish', () => {
  it('publish the .ipk and the notices the gate built, and build nothing', () => {
    const uploaded = [
      ...jobText(readYaml('workflows/gate.yml'), 'checks').matchAll(/\n {10}name: (\S+)\n/g),
    ].map((match) => match[1]);
    const downloads = [
      ...job('assets').matchAll(/\n {10}name: (\S+)\n {10}path: (out|dist)\n/g),
    ].map((match) => [match[1], match[2]]);
    expect(downloads).toEqual([
      ['ipk', 'out'],
      ['third-party-notices', 'dist'],
    ]);
    for (const [name] of downloads) expect(uploaded).toContain(name);
    // npm ci runs in the set-up action, and npx only for the notes.
    expect(job('assets')).not.toMatch(/\bnpm\b|ares-package|vite|verify\.ps1/);
    const npx = job('assets').match(/\bnpx [^\n]*/g) ?? [];
    expect(npx).toHaveLength(1);
    expect(npx[0]).toMatch(/^npx --no-install git-cliff /);
  });

  it('check out the tag or the commit it will be on, with the full history, which git-cliff reads', () => {
    expect(job('assets')).toContain(
      "ref: ${{ needs.plan.outputs.create == 'true' && github.sha || format('refs/tags/{0}', needs.plan.outputs.tag) }}\n          fetch-depth: 0\n",
    );
  });

  it('tag the commit locally for the notes, only when the tag is to be created', () => {
    const step = stepText(job('assets'), 'Tag the commit locally');
    expect(step).toContain("        if: needs.plan.outputs.create == 'true'\n");
    expect(step).toContain('SUMMARY: ${{ needs.plan.outputs.summary }}');
    expect(job('assets').indexOf(step)).toBeLessThan(job('assets').indexOf('git-cliff -c'));
  });

  it('set the tag on GitHub only in publish, only when it is to be created, and before the release', () => {
    const publish = job('publish');
    expect(read().match(/git\/(tags|refs)"/g)).toEqual(['git/tags"', 'git/refs"']);
    const step = stepText(publish, 'Set the tag');
    expect(step.match(/git\/(tags|refs)"/g)).toHaveLength(2);
    expect(step).toContain("        if: needs.plan.outputs.create == 'true'\n");
    expect(step).toContain('SUMMARY: ${{ needs.plan.outputs.summary }}');
    expect(publish.indexOf('name: Create the release')).toBeGreaterThan(publish.indexOf(step));
  });

  it('hand over the same artifact: the .ipk, its checksum, the Homebrew manifest, the notices and the notes', () => {
    expect(job('assets')).toMatch(
      /name: release-assets\n {10}path: \|\n {12}out\/\*\.ipk\n {12}out\/\*\.ipk\.sha256\n {12}out\/\*\.manifest\.json\n {12}dist\/THIRD_PARTY_NOTICES\.txt\n {12}notes\.md\n {10}retention-days: 7\n {10}if-no-files-found: error\n/,
    );
    expect(job('publish')).toMatch(/name: release-assets\n {10}path: release\n/);
  });

  it('checksum exactly one .ipk before the upload', () => {
    const assets = job('assets');
    expect(assets).toContain('Expected exactly one .ipk in out/, found $count');
    expect(assets.indexOf('sha256sum')).toBeGreaterThan(assets.indexOf('name: ipk\n'));
    expect(assets.indexOf('name: release-assets')).toBeGreaterThan(assets.indexOf('sha256sum'));
  });

  it('build the notes from the tag annotation and the section of the tag, without the header', () => {
    const step = stepText(read(), 'Write the release notes');
    expect(step).toContain(`git for-each-ref "refs/tags/$TAG" --format='%(contents)'`);
    expect(step).toContain('git-cliff -c cliff.toml --current --strip header');
  });

  it('verify the tag and attach the notes, one .ipk, its checksum, the Homebrew manifest and the third-party notices', () => {
    const step = stepText(read(), 'Create the release');
    expect(step).toContain('Expected exactly one .ipk, found $count');
    expect(step).toMatch(/gh release create "\$TAG" --verify-tag [^\n]*--notes-file notes\.md/);
    expect(step).toMatch(/gh release create [^\n]*"\$\{channel\[@\]\}"/);
    expect(step).toContain(
      'out/*.ipk out/*.ipk.sha256 out/*.manifest.json dist/THIRD_PARTY_NOTICES.txt',
    );
  });

  // The "Create the release" script, with gh replaced by an echo, run for one tag.
  const channelFor = (tag: string, latest: string) => {
    const script = stepScript(read(), 'Create the release');
    const part = script.slice(script.indexOf('version='), script.indexOf('gh release create'));
    return execFileSync('bash', ['-e', '-c', `${part}echo "\${channel[@]}"`], {
      env: { ...process.env, TAG: tag, LATEST: latest },
    })
      .toString()
      .trim();
  };

  it('mark a tag with a SemVer pre-release suffix as a pre-release', () => {
    expect(channelFor('v0.4.0-rc.1', 'false')).toBe('--latest=false --prerelease');
  });

  it('make every other tag a normal release, the latest one when the plan says so', () => {
    expect(channelFor('v0.3.0', 'true')).toBe('--latest=true');
    expect(channelFor('v0.3.0', 'false')).toBe('--latest=false');
    expect(job('plan')).toContain('      latest: ${{ steps.release.outputs.latest }}\n');
    expect(stepText(read(), 'Create the release')).toContain(
      'LATEST: ${{ needs.plan.outputs.latest }}',
    );
  });
});

describe('the scripts of assets and publish, run', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'release-steps-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('assets tags the commit with the summary, which the notes then read', () => {
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf-8' });
    const identity = ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid'];
    git('init', '-q');
    git('config', 'tag.gpgsign', 'false');
    git(...identity, 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'commit');
    // Git takes a line with "#" for a comment, and the shell must leave the rest alone.
    const summary = '#4: "quotes", $HOME and `id`';
    // No identity of its own, as on the runner.
    const env = { ...process.env, HOME: dir, TAG: 'v0.8.0', SUMMARY: summary };
    const script = stepScript(read(), 'Tag the commit locally');
    expect(spawnSync('bash', ['-e', '-c', script], { cwd: dir, env }).status).toBe(0);
    expect(git('for-each-ref', 'refs/tags/v0.8.0', '--format=%(objecttype) %(contents)')).toBe(
      `tag ${summary}\n\n`,
    );
    expect(git('rev-parse', 'v0.8.0^{commit}')).toBe(git('rev-parse', 'HEAD'));
  });

  // Runs "Set the tag" with a stub `gh` that answers the call for `failing` with an error.
  const setTag = (failing: string) => {
    const calls = join(dir, 'gh-calls');
    writeFileSync(
      join(dir, 'gh'),
      `#!/bin/bash\nprintf '%s\\n' "$*" >> "${calls}"\n[[ "$*" == *"${failing}"* ]] && exit 1\necho object-sha\n`,
      { mode: 0o755 },
    );
    const { status } = spawnSync('bash', ['-e', '-c', stepScript(read(), 'Set the tag')], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        GH_REPO: 'owner/repo',
        GITHUB_SHA: 'commit-sha',
        TAG: 'v0.8.0',
        SUMMARY: 'What it is about',
      },
    });
    return { status, gh: readFileSync(calls, 'utf-8').trim().split('\n') };
  };
  const TAG_CALL =
    'api --method POST repos/owner/repo/git/tags --jq .sha -f tag=v0.8.0 -f message=What it is about -f object=commit-sha -f type=commit';

  it("publish creates the tag object on the run's commit, then the ref that names it", () => {
    expect(setTag('nothing')).toEqual({
      status: 0,
      gh: [
        TAG_CALL,
        'api --method POST repos/owner/repo/git/refs --silent -f ref=refs/tags/v0.8.0 -f sha=object-sha',
      ],
    });
  });

  it('publish stops when the tag object cannot be created, and fails when the ref cannot', () => {
    expect(setTag('git/tags')).toEqual({ status: 1, gh: [TAG_CALL] });
    rmSync(join(dir, 'gh-calls'));
    expect(setTag('git/refs').status).toBe(1);
  });

  // Runs a step with `count` packages in `out` and a stub `gh` that notes its arguments, one a line.
  const run = (step: string, out: string, count: number) => {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(join(bin, 'gh'), `#!/bin/bash\nprintf '%s\\n' "$@" >> "${dir}/gh-calls"\n`, {
      mode: 0o755,
    });
    mkdirSync(join(dir, out), { recursive: true });
    for (let i = 1; i <= count; i++) {
      writeFileSync(join(dir, out, `app${i}.ipk`), 'package');
      writeFileSync(join(dir, out, `app${i}.ipk.sha256`), 'sum');
    }
    writeFileSync(join(dir, out, 'app.manifest.json'), '{}');
    const { status } = spawnSync('bash', ['-e', '-c', stepScript(read(), step)], {
      cwd: dir,
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        TAG: 'v0.8.0',
        LATEST: 'true',
      },
    });
    const calls = join(dir, 'gh-calls');
    return { status, gh: existsSync(calls) ? readFileSync(calls, 'utf-8').trim().split('\n') : [] };
  };

  it.each([0, 2])('assets fails with %i packages', (count) => {
    expect(run('Checksum the .ipk', 'out', count).status).toBe(1);
  });

  it('assets writes the checksum of the one package', () => {
    expect(run('Checksum the .ipk', 'out', 1).status).toBe(0);
    expect(readFileSync(join(dir, 'out', 'app1.ipk.sha256'), 'utf-8')).toMatch(
      /^[0-9a-f]{64} [ *]app1\.ipk\n$/,
    );
  });

  it("assets writes the manifest of the one package under the app's id, and fails when it cannot", () => {
    const repo = resolve(import.meta.dirname, '..');
    const appinfo = readFileSync(join(repo, 'public/appinfo.json'), 'utf-8');
    const { id, version } = JSON.parse(appinfo) as { id: string; version: string };
    for (const name of ['out', 'public', 'scripts']) mkdirSync(join(dir, name));
    const script = 'scripts/homebrew-manifest.mjs';
    copyFileSync(join(repo, script), join(dir, script));
    writeFileSync(join(dir, 'public/appinfo.json'), appinfo);
    writeFileSync(join(dir, 'package.json'), '{"description":"An example"}');
    const step = stepText(job('assets'), 'Write the Homebrew manifest');
    const command = /\n {8}run: (.*)\n/.exec(step)?.[1] ?? '';
    const write = () => spawnSync('bash', ['-e', '-c', command], { cwd: dir }).status;

    expect(write()).toBe(1);
    const ipk = `${id}_${version}_all.ipk`;
    writeFileSync(join(dir, 'out', ipk), 'package');
    expect(write()).toBe(0);
    expect(
      JSON.parse(readFileSync(join(dir, 'out', `${id}.manifest.json`), 'utf-8')),
    ).toMatchObject({ id, version, ipkUrl: ipk });
  });

  it.each([0, 2])('publish fails with %i packages and creates no release', (count) => {
    expect(run('Create the release', 'release/out', count)).toEqual({ status: 1, gh: [] });
  });

  it('publish creates one release of the tag with the four files', () => {
    expect(run('Create the release', 'release/out', 1)).toEqual({
      status: 0,
      gh: [
        ...['release', 'create', 'v0.8.0', '--verify-tag', '--title', 'Chute 0.8.0'],
        ...['--notes-file', 'notes.md', '--latest=true'],
        ...['out/app1.ipk', 'out/app1.ipk.sha256', 'out/app.manifest.json'],
        'dist/THIRD_PARTY_NOTICES.txt',
      ],
    });
  });
});

describe.each([
  'workflows/ci.yml',
  'workflows/gate.yml',
  'workflows/wiki.yml',
  'actions/setup/action.yml',
])('%s', (file) => {
  it('has no expression inside a script', () => {
    expect(expressionsInScripts(readYaml(file))).toEqual([]);
  });

  it('pins every third-party action to a SHA, the same one everywhere', () => {
    const uses = (path: string) =>
      [...readYaml(path).matchAll(/uses: ([^\s.]\S*)( # v\S+)?/g)].map((match) => match[0]);
    const known = new Set([...uses('workflows/mutation.yml'), ...uses('workflows/pages.yml')]);
    const own = uses(file);
    expect(own.length).toBeGreaterThan(0);
    for (const action of own) {
      expect(action).toMatch(/@[0-9a-f]{40} # v\d/);
      // The browser cache is the one use of actions/cache itself; mutation.yml uses its two halves.
      const twin = action.replace('actions/cache@', 'actions/cache/restore@');
      expect(known.has(twin)).toBe(true);
    }
  });
});

it('the script check itself finds an expression in a one-line and in a block script', () => {
  const yaml =
    '- run: echo ${{ a }}\n- run: |\n    echo\n\n    ${{ b }}\n  env:\n    X: ${{ c }}\n';
  expect(expressionsInScripts(yaml)).toEqual(['- run: echo ${{ a }}', '${{ b }}']);
});

// `engines.node` in package.json keeps every workflow off Node before 24.24.0, in which a request
// that one test gave up can fail a later one (issue #26). A `node-version` beside it would win.
it('every setup-node step takes the version from package.json', () => {
  const steps = readdirSync('.github', { recursive: true, encoding: 'utf-8' })
    .filter((file) => /\.ya?ml$/.test(file))
    .flatMap((file) =>
      readYaml(file)
        .split(/\n *- /)
        .map((step) => ({ file, step })),
    )
    .filter(({ step }) => step.includes('actions/setup-node@'));
  expect(steps.length).toBeGreaterThan(0);
  for (const { file, step } of steps) {
    expect(step.match(/node-version.*/g), file).toEqual(['node-version-file: package.json']);
  }
});
