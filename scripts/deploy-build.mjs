// What tv-deploy.mjs does and ships.

/**
 * `--only build` or `--only install` runs one half of a deploy, so that a caller can look at the TV
 * between the two. `--root <dir>` deploys another checkout, whatever version of this script it has.
 *
 * @param {string[]} argv arguments after the script name
 * @param {string} ownRoot the checkout the script lies in
 */
export function parseDeployArgs(argv, ownRoot) {
  const result = { root: ownRoot, build: true, install: true };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (flag === '--root' && value) {
      result.root = value;
    } else if (flag === '--only' && (value === 'build' || value === 'install')) {
      result.build = value === 'build';
      result.install = value === 'install';
    } else {
      throw new Error(`Usage: tv-deploy.mjs [--only build|install] [--root <dir>], got "${flag}"`);
    }
  }
  return result;
}

// Which build is shipped. PERF_BUILD=1 selects the profiling build (readable function
// names for CPU profiles, see vite.config.ts "perf" mode) in dist-perf/; same app ID, so it
// replaces the installed app. Everything else uses the normal build in dist/.
export function resolveBuild(env) {
  const flag = env.PERF_BUILD?.trim().toLowerCase();
  const perf = Boolean(flag) && !['0', 'false', 'no', 'off'].includes(flag);
  return perf
    ? { perf: true, viteArgs: ['build', '--mode', 'perf'], distDir: 'dist-perf' }
    : { perf: false, viteArgs: ['build'], distDir: 'dist' };
}
