// For tests that start one of the tv-* scripts as a process.
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A temporary folder; the caller removes it. */
export const makeFolder = () => mkdtempSync(join(tmpdir(), 'chute-tv-test-'));

/** Writes a file and the folders above it. */
export function put(folder: string, path: string, content: string) {
  const file = join(folder, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
}

/**
 * Runs a script of this folder where it can reach no TV, whatever it does by mistake: the only
 * commands on its PATH are the `tools` given (name to Node source), the device name does not exist,
 * and the home folder, where the ares tools keep their list of devices, is empty.
 */
export function runTvScript(script: string, args: string[], tools: Record<string, string> = {}) {
  const home = makeFolder();
  const bin = join(home, 'bin');
  try {
    mkdirSync(bin);
    for (const [name, source] of Object.entries(tools)) {
      put(bin, name, `#!${process.execPath}\n${source}`);
      chmodSync(join(bin, name), 0o755);
    }
    return spawnSync(process.execPath, [`scripts/${script}`, ...args], {
      encoding: 'utf-8',
      env: { PATH: bin, HOME: home, WEBOS_DEVICE: 'no-such-device' },
    });
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
