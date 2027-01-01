import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { appBuild } from './build/appBuild.ts';
import { flexGap } from './build/flexGap.ts';
import { webosHtml } from './build/webosHtml.ts';
import { buildNotices } from './scripts/third-party-notices.mjs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf-8')) as {
  version: string;
};

// One generated string is both the About dialog's text and the file shipped in the package.
const notices = buildNotices(fileURLToPath(new URL('.', import.meta.url)));
if (notices.problems.length > 0) {
  throw new Error(`Third-party license check failed:\n${notices.problems.join('\n')}`);
}

// Dev only: when SILO_SERVER is set (the origin of a Silo server), the dev server proxies /api to
// it. Silo sends no CORS headers, so a browser on localhost could not call it directly.
const siloServer = process.env.SILO_SERVER;

// On CI (GitHub Actions sets CI=true) the unit tests also write a JUnit file and a coverage report
// for tools/ci-summary.mjs and the uploaded artifacts. Locally the run stays as it is;
// `npm run test:coverage` asks for coverage explicitly.
const ci = Boolean(process.env.CI);

// stryker.config.mjs sets this: a mutation run only needs the tests of src/ (see there).
const mutation = Boolean(process.env.SILO_MUTATION);

export default defineConfig(({ command, mode }) => ({
  base: './',
  plugins: [
    react(),
    webosHtml(),
    {
      name: 'third-party-notices',
      apply: 'build',
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'THIRD_PARTY_NOTICES.txt', source: notices.text });
      },
    },
  ],
  css: { postcss: { plugins: [flexGap] } },
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
    // Tests and the dev server are never a nightly, also where the gate builds one.
    __APP_BUILD__: JSON.stringify(
      command === 'build' ? appBuild(pkg.version, process.env.NIGHTLY) : pkg.version,
    ),
    __THIRD_PARTY_NOTICES__: JSON.stringify(notices.text),
  },
  server: siloServer
    ? { proxy: { '/api': { target: siloServer, changeOrigin: true, secure: true } } }
    : {},
  build: {
    target: 'chrome79',
    // `vite build --mode perf` (npm run perf:scroll) is the local profiling build: readable
    // function names for the CPU profile, written next to dist/ so it never replaces the bundle.
    ...(mode === 'perf' ? { minify: false, outDir: 'dist-perf' } : {}),
    modulePreload: false,
    // One bundle is intentional on webOS (classic script, no dynamic chunks; check:bundle
    // enforces it), so the default 500 kB chunk warning does not apply.
    chunkSizeWarningLimit: 2000,
    cssCodeSplit: false,
    rollupOptions: {
      output: { format: 'iife' },
    },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    // Above Testing Library's asyncUtilTimeout (8 s, src/test/setup.ts), so a waitFor reports its
    // own error instead of the test timing out first.
    testTimeout: 15_000,
    include: mutation
      ? ['src/**/*.test.{ts,tsx}']
      : [
          'src/**/*.test.{ts,tsx}',
          'scripts/**/*.test.{ts,mjs}',
          'build/**/*.test.ts',
          'tests/**/*.test.{js,ts}',
          'tools/**/*.test.{ts,mjs}',
        ],
    ...(ci
      ? { reporters: ['default', 'junit'], outputFile: { junit: 'reports/vitest-junit.xml' } }
      : {}),
    coverage: {
      provider: 'v8',
      enabled: ci,
      reportsDirectory: 'reports/coverage',
      reporter: ['text-summary', 'json-summary', 'html'],
      include: ['src/**'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**', 'src/api/generated/**', 'src/**/*.d.ts'],
    },
  },
}));
