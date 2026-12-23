import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { makeFolder, put, runTvScript } from './tv-testing.ts';

const BUILD = ['vite.js build', 'check-bundle.mjs', 'ares-package.js dist service -o out -n'];
const INSTALL = [
  'ares-install.js -d no-such-device out/io.github.thazzr.chute_1.2.3_all.ipk',
  'ares-launch.js -d no-such-device io.github.thazzr.chute',
];
// Each stub writes down its name and arguments, in the folder it was started in.
const RECORD = `
const [, script, ...args] = process.argv;
fs.appendFileSync('calls.txt', [path.basename(script), ...args].join(' ') + '\\n');
`;

describe('tv-deploy.mjs', () => {
  let root: string;

  beforeEach(() => {
    root = makeFolder();
    put(root, 'package.json', '{ "version": "1.2.3" }');
    put(root, 'calls.txt', '');
    const load = "const fs = require('node:fs'), path = require('node:path');";
    put(root, 'node_modules/vite/bin/vite.js', load + RECORD);
    for (const tool of ['package', 'install', 'launch']) {
      put(root, `node_modules/@webos-tools/cli/bin/ares-${tool}.js`, load + RECORD);
    }
    put(
      root,
      'scripts/check-bundle.mjs',
      `import fs from 'node:fs'; import path from 'node:path';${RECORD}`,
    );
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const deploy = (...args: string[]) => {
    const { status } = runTvScript('tv-deploy.mjs', [...args, '--root', root]);
    const calls = readFileSync(join(root, 'calls.txt'), 'utf-8').split('\n').filter(Boolean);
    return { status, calls };
  };

  it('builds, installs and launches, in this order', () => {
    expect(deploy()).toEqual({ status: 0, calls: [...BUILD, ...INSTALL] });
  });

  it('--only build does not touch the TV', () => {
    expect(deploy('--only', 'build')).toEqual({ status: 0, calls: BUILD });
  });

  it('--only install builds nothing', () => {
    expect(deploy('--only', 'install')).toEqual({ status: 0, calls: INSTALL });
  });

  it('stops at a failing step and keeps its exit code', () => {
    put(root, 'scripts/check-bundle.mjs', 'process.exit(3);');
    expect(deploy()).toEqual({ status: 3, calls: [BUILD[0]] });
  });
});
