import { describe, expect, it } from 'vitest';
import { parseDeployArgs, resolveBuild } from './deploy-build.mjs';

describe('parseDeployArgs', () => {
  it('builds and installs its own checkout by default', () => {
    expect(parseDeployArgs([], '/repo')).toEqual({ root: '/repo', build: true, install: true });
  });

  it.each([
    ['build', { build: true, install: false }],
    ['install', { build: false, install: true }],
  ])('--only %s runs that half, in the checkout --root names', (half, expected) => {
    expect(parseDeployArgs(['--only', half, '--root', '/snap'], '/repo')).toEqual({
      root: '/snap',
      ...expected,
    });
  });

  it.each([[['--bogus']], [['--only']], [['--only', 'launch']], [['--root']]])(
    'rejects %j, so that a typing error never installs',
    (argv) => {
      expect(() => parseDeployArgs(argv, '/repo')).toThrow(`got "${argv[0]}"`);
    },
  );
});

describe('resolveBuild', () => {
  it('uses the normal build in dist by default', () => {
    expect(resolveBuild({})).toEqual({ perf: false, viteArgs: ['build'], distDir: 'dist' });
  });

  it('PERF_BUILD=1 builds in perf mode and ships dist-perf', () => {
    expect(resolveBuild({ PERF_BUILD: '1' })).toEqual({
      perf: true,
      viteArgs: ['build', '--mode', 'perf'],
      distDir: 'dist-perf',
    });
  });

  it.each(['0', 'false', 'no', 'off', '', '  '])('PERF_BUILD=%j stays the normal build', (v) => {
    expect(resolveBuild({ PERF_BUILD: v }).distDir).toBe('dist');
  });
});
