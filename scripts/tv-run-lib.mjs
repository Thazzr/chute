// Helpers for scripts/tv-run.mjs: argument parsing, the page expression, the printed result and
// where a screenshot may go.
import { existsSync, lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

export const DEFAULT_RUN_TIMEOUT_MS = 60_000;

const VALUE_FLAGS = { '--shot': 'shot', '--timeout': 'timeoutMs', '--device': 'device' };

/**
 * @param {string[]} argv arguments after the script name
 * @param {Record<string, string | undefined>} env
 */
export function parseRunArgs(argv, env) {
  const result = {
    file: null,
    shot: null,
    timeoutMs: DEFAULT_RUN_TIMEOUT_MS,
    device: env.WEBOS_DEVICE || 'tv',
    helpers: true,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const key = VALUE_FLAGS[arg];
    if (key) {
      const value = argv[++i];
      if (value === undefined || value.startsWith('--')) throw new Error(`${arg} needs a value`);
      result[key] = key === 'timeoutMs' ? Number(value) : value;
      if (key === 'timeoutMs' && !(result.timeoutMs > 0)) {
        throw new Error(`--timeout needs a positive number of milliseconds, got "${value}"`);
      }
    } else if (arg === '--no-helpers') {
      result.helpers = false;
    } else if (arg.startsWith('--')) {
      throw new Error(`Unknown option ${arg}`);
    } else if (result.file === null) {
      result.file = arg;
    } else {
      throw new Error(`Unexpected extra argument "${arg}"`);
    }
  }
  if (result.file === null) throw new Error('Name the file with the page expression to evaluate');
  return result;
}

/**
 * The expression to evaluate: a block whose value is the source's last statement. The helpers'
 * names end with the block, so a second run in the same page can declare them again, and the inner
 * block lets the source use the same names for its own.
 */
export function pageExpression(source, helpers) {
  return `{\n${helpers}\n{\n${source}\n}\n}`;
}

/** Strings as they are, everything else as JSON; JSON has no undefined, so that is named. */
export function formatResult(value) {
  if (typeof value === 'string') return value;
  return value === undefined ? 'undefined' : JSON.stringify(value, null, 2);
}

/** The folders of `git worktree list --porcelain`. */
export function parseWorktrees(porcelain) {
  return porcelain
    .split('\n')
    .filter((line) => line.startsWith('worktree '))
    .map((line) => line.slice('worktree '.length));
}

/** Where a file written to `path` really ends up; the file and its last folders need not exist. */
function realTarget(path) {
  if (existsSync(path)) return realpathSync(path);
  // Writing would follow such a link and create its target.
  if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`${path} is a link to nowhere`);
  return join(realTarget(dirname(path)), basename(path));
}

/**
 * Why a screenshot may not be saved at `path`, or null. The repository is public and the app shows
 * a private library, so inside any of its checkouts only the git-ignored out/ is allowed.
 */
export function shotProblem(path, checkouts) {
  const target = realTarget(resolve(path));
  const parts = checkouts
    .map((checkout) => relative(realTarget(checkout), target).split(sep))
    .filter(([first]) => first !== '..')
    // A worktree may lie inside the main checkout; the innermost one says what the path means.
    .sort((a, b) => a.length - b.length)[0];
  if (parts === undefined || (parts[0] === 'out' && parts.length > 1)) return null;
  return `--shot ${path} lies inside the repository; save it under out/ or outside of it`;
}
