// The "Install Chromium" step of the set-up action retries the apt-backed install-deps, so a
// short outage of the runner's Ubuntu mirror does not fail the run. The step's shell is run here
// with a stub `npx` (and a stub `sleep`, so the test does not wait).
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { jobText, readYaml, stepScript, stepText } from './workflow-text';

const STEP = 'Install Chromium for the E2E tests';
const action = () => readYaml('actions/setup/action.yml');

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

// A Windows path as Git Bash reads it (C:\a\b -> /c/a/b), so it can sit in PATH after a colon.
const posix = (p: string) =>
  p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, drive: string) => `/${drive.toLowerCase()}`);

// Runs the script with `npx playwright install-deps` failing `failures` times, then succeeding.
// `launches` is whether the stub `node` (the headless-shell launch check) succeeds.
const run = (script: string, failures: number, launches = false) => {
  const dir = mkdtempSync(join(tmpdir(), 'retry-'));
  dirs.push(dir);
  const log = posix(join(dir, 'log'));
  const count = posix(join(dir, 'count'));
  writeFileSync(
    join(dir, 'npx'),
    `#!/bin/bash
echo "npx $*" >> "${log}"
if [ "$2" = "install-deps" ]; then
  n=$(cat "${count}" 2>/dev/null || echo 0)
  n=$((n + 1))
  echo $n > "${count}"
  [ "$n" -gt ${failures} ] || exit 100
fi
`,
  );
  writeFileSync(
    join(dir, 'node'),
    `#!/bin/bash
echo "node $*" >> "${log}"
${launches ? '' : 'exit 1\n'}`,
  );
  chmodSync(join(dir, 'node'), 0o755);
  writeFileSync(join(dir, 'sleep'), `#!/bin/bash\necho "sleep $*" >> "${log}"\n`);
  chmodSync(join(dir, 'npx'), 0o755);
  chmodSync(join(dir, 'sleep'), 0o755);
  const res = spawnSync('bash', ['-e', '-c', `PATH="${posix(dir)}:$PATH"\n${script}`], {
    encoding: 'utf-8',
  });
  let calls: string[] = [];
  try {
    calls = readFileSync(join(dir, 'log'), 'utf-8').trim().split('\n');
  } catch {
    // no stub call was logged; the assertions on `calls` report it
  }
  return { status: res.status, calls };
};

describe('install-deps retry', () => {
  const script = () => stepScript(action(), STEP);
  const deps = (calls: string[]) => calls.filter((c) => c.includes('install-deps'));
  const sleeps = (calls: string[]) => calls.filter((c) => c.startsWith('sleep'));

  const launch = (calls: string[]) => calls.filter((c) => c.startsWith('node'));

  it('skips install-deps when the headless shell starts with the runner libraries', () => {
    const r = run(script(), 99, true);
    expect(launch(r.calls)).toHaveLength(1);
    expect(deps(r.calls)).toEqual([]);
    expect(sleeps(r.calls)).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('checks the launch before it calls install-deps, and only then', () => {
    const r = run(script(), 0);
    expect(launch(r.calls)).toHaveLength(1);
    expect(r.calls.findIndex((c) => c.startsWith('node'))).toBeLessThan(
      r.calls.findIndex((c) => c.includes('install-deps')),
    );
  });

  // A composite action cannot bound its own steps, so the calling step does.
  it('is bounded by a timeout on the calling step and on the job', () => {
    const e2e = jobText(readYaml('workflows/gate.yml'), 'e2e');
    const caller = stepText(e2e, 'Set up with the browser');
    expect(caller).toContain('uses: ./.github/actions/setup\n');
    expect(caller).toMatch(/\n {8}timeout-minutes: 15\n/);
    expect(e2e).toMatch(/\n {4}timeout-minutes: 20\n/);
  });

  it('runs, like every browser step, only when the caller asks for the browser', () => {
    const steps = action()
      .split(/\n {4}- name: /)
      .slice(1);
    const optional = steps.filter((step) => step.includes("if: inputs.browser == 'true'\n"));
    expect(steps).toHaveLength(5);
    expect(optional.map((step) => step.split('\n')[0])).toEqual([
      'Read the Playwright version',
      'Cache the Playwright browser',
      STEP,
    ]);
    expect(action()).toContain("default: 'false'\n");
  });

  it('stays a plain step: nothing that would hide a failure', () => {
    expect(action()).not.toContain('continue-on-error');
    expect(script()).not.toContain('|| true');
    expect(script()).toContain('npx playwright install-deps chromium');
  });

  it('retries after two failures and then succeeds, pausing 30 s and 60 s', () => {
    const r = run(script(), 2);
    expect(deps(r.calls)).toHaveLength(3);
    expect(sleeps(r.calls)).toEqual(['sleep 30', 'sleep 60']);
    expect(r.status).toBe(0);
  });

  it('does not retry or sleep when the first attempt works', () => {
    const r = run(script(), 0);
    expect(deps(r.calls)).toHaveLength(1);
    expect(sleeps(r.calls)).toEqual([]);
    expect(r.status).toBe(0);
  });

  it('fails the step after three failed attempts', () => {
    const r = run(script(), 99);
    expect(deps(r.calls)).toHaveLength(3);
    expect(r.status).not.toBe(0);
  });
});
