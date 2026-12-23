// The reusable gate (gate.yml): the jobs read as text, and the shard's own script run with a stub.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_FILES, joinShards } from './ci-summary.mjs';
import { jobNames, jobText, readYaml, stepScript, stepText } from './workflow-text';

const read = () => readYaml('workflows/gate.yml');
const job = (name: string) => jobText(read(), name);

describe('the jobs of the gate', () => {
  it('are checks, e2e and report, bounded in time, read-only and without a token', () => {
    const yaml = read();
    expect(jobNames(yaml)).toEqual(['checks', 'e2e', 'report']);
    const minutes = jobNames(yaml).map(
      (name) => /^ {4}timeout-minutes: (\d+)$/m.exec(job(name))?.[1],
    );
    expect(minutes).toEqual(['20', '20', '10']);
    expect(yaml).toMatch(/^permissions:\n {2}contents: read\n\n/m);
    expect(yaml.match(/permissions:/g)).toHaveLength(1);
    expect(yaml).not.toMatch(/github\.token|GH_TOKEN|GITHUB_TOKEN|secrets/);
  });

  it('are called by another workflow only, and check out what it names', () => {
    expect(read()).toMatch(/\non:\n {2}workflow_call:\n {4}inputs:\n {6}ref:\n/);
    for (const name of jobNames(read())) {
      expect(job(name)).toMatch(
        /uses: actions\/checkout@[^\n]*\n {8}with:\n {10}ref: \$\{\{ inputs\.ref \}\}\n {10}persist-credentials: false\n/,
      );
      expect(job(name)).toContain('uses: ./.github/actions/setup\n');
    }
  });

  it('checks runs every step but e2e and keeps the .ipk, the notices and the reports', () => {
    const checks = job('checks');
    expect(checks).toContain('run: pwsh -NoProfile -File tools/verify.ps1 -Skip e2e\n');
    expect(checks).toMatch(/name: ipk\n {10}path: out\/\*\.ipk\n/);
    expect(checks).toMatch(
      /name: third-party-notices\n {10}path: dist\/THIRD_PARTY_NOTICES\.txt\n/,
    );
    expect(checks).toMatch(/name: checks-reports\n {10}path: reports\/\n/);
    expect(checks.match(/if: always\(\)/g)).toHaveLength(3);
  });

  it('e2e runs its shards to the end, each with the browser, a build and a blob report', () => {
    const e2e = job('e2e');
    expect(e2e).toContain('      fail-fast: false\n');
    // Numbered from 1 without a gap; `strategy.job-total` then is the number of the last one.
    const shards = /\n {8}shard: \[([\d, ]+)\]\n/.exec(e2e)?.[1]?.split(', ').map(Number) ?? [];
    expect(shards.length).toBeGreaterThan(1);
    expect(shards).toEqual(shards.map((_, index) => index + 1));
    expect(e2e).toContain("          browser: 'true'\n");
    expect(e2e.indexOf('run: npm run build')).toBeGreaterThan(e2e.indexOf('actions/setup'));
    expect(e2e.indexOf('playwright test')).toBeGreaterThan(e2e.indexOf('run: npm run build'));
    expect(stepText(e2e, 'Run the shard')).toContain(
      'SHARD: ${{ matrix.shard }}/${{ strategy.job-total }}',
    );
    const upload = stepText(e2e, 'Upload the blob report');
    expect(upload).toContain('if: always()');
    expect(upload).toMatch(
      /name: blob-report-\$\{\{ matrix\.shard \}\}\n {10}path: blob-report\/\n/,
    );
  });

  // A release waits for the called workflow to succeed, so nothing may turn a failure into a success.
  it('fail the gate when they fail', () => {
    expect(read()).not.toMatch(/continue-on-error|failure\(\)|cancelled\(\)/);
  });

  it('go on after a failure only to upload what there is, apart from the report', () => {
    for (const name of ['checks', 'e2e']) {
      expect(job(name)).not.toMatch(/^ {4}if:/m);
      const steps = job(name).split(/\n {6}- name: /);
      const always = steps.filter((step) => step.includes('if: always()'));
      expect(always.length).toBeGreaterThan(0);
      for (const step of always) expect(step).toContain('uses: actions/upload-artifact@');
    }
  });

  it('only e2e asks for the browser', () => {
    expect(read().match(/browser:/g)).toHaveLength(1);
  });

  it('uses every artifact name once', () => {
    const uploads = read()
      .split(/\n {6}- name: /)
      .filter((step) => step.includes('actions/upload-artifact@'))
      .map((step) => /\n {10}name: ([^\n]+)\n/.exec(step)?.[1]);
    expect(uploads).toHaveLength(7);
    expect(new Set(uploads).size).toBe(uploads.length);
  });
});

describe('the report job', () => {
  it('runs after a failed gate too', () => {
    expect(job('report')).toContain('    needs: [checks, e2e]\n    if: always()\n');
  });

  it("collects the shards' and the checks' reports where the tools read them", () => {
    const shards = stepText(read(), "Download the shards' reports");
    expect(shards).toContain('pattern: blob-report-*\n');
    expect(shards).toContain('merge-multiple: true\n');
    expect(shards).toContain(`path: ${DEFAULT_FILES.shards}\n`);
    expect(stepText(read(), 'Make the folder for the shards')).toContain(
      `mkdir -p ${DEFAULT_FILES.shards}\n`,
    );
    expect(stepText(read(), 'Download the reports of the checks')).toMatch(
      /name: checks-reports\n {10}path: reports\n/,
    );
  });

  it('merges first, then writes the summary and the status, each even after a failed step', () => {
    const report = job('report');
    const order = [
      'npx playwright merge-reports --config playwright.config.ts blob-report',
      'node tools/ci-summary.mjs',
      'node tools/status-card.mjs collect --out status/ci-status.json',
    ].map((command) => report.indexOf(`if: always()\n        run: ${command}\n`));
    expect(order[0]).toBeGreaterThan(0);
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });

  it.each([
    ['ci-status', 'status/ci-status.json', 90],
    ['reports', 'reports/', 30],
    ['playwright-report', 'playwright-report/', 30],
  ])('uploads %s, even when the gate failed', (name, path, days) => {
    const step = job('report')
      .split(/\n {6}- name: /)
      .find((text) => text.includes(`\n          name: ${name}\n`));
    expect(step).toContain('if: always()\n        uses: actions/upload-artifact@');
    expect(step).toContain(`path: ${path}\n          retention-days: ${days}\n`);
  });
});

describe("the shard's script", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'shard-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  // Runs the step with a stub `npx` that takes no time, writes the blob folder and exits with `code`.
  const run = (code: number) => {
    const bin = join(dir, 'bin');
    mkdirSync(bin);
    writeFileSync(
      join(bin, 'npx'),
      `#!/bin/bash\necho "$*" > calls\nmkdir -p blob-report\nexit ${code}\n`,
      { mode: 0o755 },
    );
    const result = spawnSync('bash', ['-e', '-c', stepScript(read(), 'Run the shard')], {
      cwd: dir,
      encoding: 'utf-8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, SHARD: '2/4' },
    });
    return {
      status: result.status,
      calls: readFileSync(join(dir, 'calls'), 'utf-8').trim(),
      line: readFileSync(join(dir, 'blob-report', 'shard-2.txt'), 'utf-8'),
    };
  };
  const row = (line: string) => joinShards('e2e      -  skipped (-Skip)', [line]);

  it('runs its share of the tests and leaves a line the summary reads', () => {
    const { status, calls, line } = run(0);
    expect(status).toBe(0);
    expect(calls).toBe('playwright test --shard=2/4 --reporter=list,blob');
    expect(line).toMatch(/^e2e 2\/4 {2}0:0\d {2}ok\n$/);
    expect(row(line)).toMatch(/no result, 0:0\d, no result, no result/);
  });

  it("fails with the tests' exit code and says so in the line", () => {
    const { status, line } = run(3);
    expect(status).toBe(3);
    expect(line).toMatch(/^e2e 2\/4 {2}0:0\d {2}failed\n$/);
    expect(row(line)).toMatch(/no result, 0:0\d failed, no result, no result/);
  });
});
