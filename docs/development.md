# Development and deployment

How to build Chute, run it in the browser, install it on an LG TV and check it. The house rules for changes are in [`CLAUDE.md`](../CLAUDE.md); the feature plan is in [`roadmap.md`](roadmap.md).

- [Requirements and setup](#requirements-and-setup)
- [Run it in the browser](#run-it-in-the-browser)
- [Install it on a TV](#install-it-on-a-tv)
- [Diagnostics on the TV](#diagnostics-on-the-tv)
- [Commands](#commands)
- [Tests and quality checks](#tests-and-quality-checks)
- [The Silo API client](#the-silo-api-client)
- [Project layout](#project-layout)
- [Commits, changelog and versions](#commits-changelog-and-versions)

## Requirements and setup

- Node.js 24, version 24.24 or newer, and npm. `package.json` names the version under `engines`, and the workflows read it there.
- PowerShell 7 (`pwsh`) for the gate and the changelog tooling
- For the TV: an LG TV from 2021 or later (webOS 6 and newer) in Developer Mode

```bash
npm ci
```

```bash
npx playwright install chromium --only-shell
```

## Run it in the browser

```bash
npm run dev
```

The Vite dev server opens the app at `http://localhost:5173`. Arrow keys, Enter and Escape or Backspace stand in for the remote's arrows, OK and Back.

**Against a real Silo server:** Silo sends no CORS headers, so the browser cannot call it directly. Start the dev server with `SILO_SERVER` set, for example `SILO_SERVER=https://silo.example.com npm run dev`. It then forwards `/api` to that server. In the app, enter the dev server itself (`http://localhost:5173`) as the server address, not the real one. The packaged app on the TV needs none of this: webOS does not enforce CORS for an installed app.

Launch parameters work as query strings in the browser:

| Parameter | Effect |
|---|---|
| `?server=<address>` | pre-fills the server address |
| `?title=<id>` | opens the page of the title with this id in Silo, once a profile is open; Back goes to Home |
| `?probe` | opens the diagnostics probe instead of the app |
| `?transport=direct` or `?transport=service` | how the app talks to Silo (default `direct`; `service` uses the bundled JS service as a proxy) |

## Install it on a TV

The app is not in the LG Content Store yet. To install a release without a command line, follow [`install.md`](install.md). To install it from source:

1. Install LG's **Developer Mode** app on the TV, sign in with an LG developer account and turn Developer Mode on. The Developer Mode session expires unless you extend it in that app.
2. Connect the TV once. The passphrase is shown in the Developer Mode app.

   ```bash
   npx ares-setup-device --add tv --info "{'host':'<TV-IP>','port':'9922','username':'prisoner'}"
   ```

   ```bash
   npx ares-novacom --device tv --getkey
   ```

3. Build, package, install and launch:

   ```bash
   npm run tv:deploy
   ```

`tv:deploy` installs on the device named `tv`; `WEBOS_DEVICE` names another one. It passes launch parameters from the environment:

- `SILO_SERVER` pre-fills the server.
- `PROBE=1` opens the diagnostics probe instead of the app.
- `TRANSPORT=direct|service` chooses how the app talks to Silo (default `direct`).

To open a title, also in the app that runs already:

```bash
npx ares-launch --device tv --params '{"title":"<id>"}' io.github.thazzr.chute
```

An id the server doesn't know opens the message that the title is not available, and Back goes to Home from there too.

**A released `.ipk`:** each [release](https://github.com/Thazzr/chute/releases) carries the package with its SHA-256, the manifest for the webOS Homebrew Channel and the license notices of the bundled third-party packages. With the TV connected as above (steps 1 and 2), install it with:

```bash
npx ares-install --device tv io.github.thazzr.chute_<version>_all.ipk
```

Between releases, every CI run keeps the package it built as the artifact `ipk` for 30 days (open a run under [Actions → CI](https://github.com/Thazzr/chute/actions/workflows/ci.yml); downloading needs a GitHub account).

## Diagnostics on the TV

| Command | What it does |
|---|---|
| `PROBE=1 npm run tv:deploy` | opens the probe: the codecs, containers, HDR flags and network checks of this TV |
| `npm run tv:eval` | reads the probe report, or any expression, from the running app through the webOS Web Inspector |
| `npm run tv:run -- <file> [--shot out/now.png]` | evaluates a page expression in the running app, with the helpers of `scripts/tv-page-helpers.js` in scope as `tv` (for example `tv.state()`); the helpers return screen names, focus keys with their ids masked, counts and numbers, never titles or addresses |
| `npm run tv:deploy:snapshot -- [--ref <commit>] [--patch <file>]…` | deploys a commit, with patches on top, from a temporary worktree; it refuses while a player is open on the TV, at the start and again before it installs (`--force` skips both checks) |
| `npm run tv:deploy -- --only build` / `--only install` | the two halves of `tv:deploy`: build and package without touching the TV, or install and launch what was built |
| `npm run tv:profile` | records a sampling CPU profile of the running app into `perf-results/*.cpuprofile` and prints the most expensive functions (`--seconds`, `--interval`, `--out`). Deploy with `PERF_BUILD=1 npm run tv:deploy` first for readable function names. |
| `npm run tv:measure` | measures the navigation on Home on the TV: single presses, quick presses and held arrow keys on the remote's own timing (first repeat after 500 ms, then one every 50 ms), and for each the focus moves, the time between two moves, frames per second, slow frames, long tasks and how long a key waited. The keys are keyboard events generated in the page and queued while the page is busy; keys injected through the Web Inspector are lost on a busy page (TV 2026-12-20), the real remote's are not. It launches the app and waits for Home (`--no-launch` takes the app as it stands, with the Home tab open). Three passes of about 35 s by default (`--passes`, up to 9); the first one is the cold one, and the others are summed up as a median with its range, which is the number to compare: a single pass of the same build differs by up to 30 % from one run to the next. Writes `perf-results/tv-measure-<label>.json`; `--compare <file>` prints the change against an earlier run, `--trace` adds a Chrome trace of the last pass and its main-thread summary, best with `--only <pair>` (`--label`, `--passes`, `--only`, `--out`). The row scenarios need seven rows or more on Home. The frames per second of the held keys down and up the rows are held against the floors in `scripts/tv-measure-budgets.json` (the test TV's warm medians of 2026-12-31 minus 25 %), with the table, the exit codes, `--budgets` and `--no-budgets` of `tv:times`; use `--no-budgets` with `--trace`, which slows the last pass. About two minutes after the last key on the remote the TV's own screensaver lies over the app and takes its focus, because the tool's keys do not count for it; the run then stops and says so. It plays only the four arrow keys, so it starts nothing and changes nothing. |
| `npm run tv:times` | measures how long the main flows take on the TV: the launch (the page's script done, the first answer from the server, the first row's pictures), opening a title, the start of playback (address set, metadata, first frame, and whether it is direct play or HLS) and a 30 s skip (landed, playing on), then goes back to Home. Three passes by default (`--passes`, up to 9), each after a fresh launch; `--no-launch` uses the app as it stands, with the Home tab open. The summary is the median with its range, and a pass that fails stops the run. The keys are keyboard events generated in the page, as in `tv:measure`. It plays the first card the focus reaches and reports progress like a viewer, so the signed-in profile's position in that title moves: use the dev profile. It plays without sound, and the app stays mute until its next launch. `--label` names `perf-results/tv-times-<label>.json`, which holds only numbers and fixed words (no title, no address); `--compare <file>` prints the change against an earlier run. After the summary the medians are held against the budgets in `scripts/tv-times-budgets.json` (the test TV's medians of 2026-12-20 plus 25 %): a table says per value `ok`, `over by <n> ms` or `not measured`, the result file records it, and the tool exits 3 when a median is over its budget (1 is a failed run, 2 a usage error). `--budgets <file>` reads another file, `--no-budgets` skips the check; the first frame counts only for a resumed start, and direct play and HLS have a budget each: a run measures the one the server chose, the other is `not measured`. HLS has no number yet. |
| `npm run perf:scroll` | local scroll profiling against a fake server: an unminified build, CPU throttle 6, task time per key, long tasks, slow frames, React commits and renders per key press, and the compositor layers at rest (not part of the gate). Scenarios `homewalk`, `home`, `recommended`, `browse`; pick one with `-- -g homewalk`. `PERF_THROTTLE`, `PERF_ROWS` (Home rows, default 7), `PERF_FEATURED=0` (no carousel, for commits before it) and `PERF_LABEL` (names `perf-results/scroll-<label>.json`) adjust a run. |

The rules for working with the test TV (never deploy over an open player, what may be printed, who types the device passphrase) are in `.claude/skills/tv/SKILL.md`.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | the Vite dev server in the browser |
| `npm run build` | the production bundle in `dist/`: one classic script for webOS |
| `npm run check:bundle` | checks `dist/` for webOS: ES2019 syntax, the known CSS gaps of Chromium 79, a classic script, relative paths, one JS file, matching versions, the splash picture |
| `npm run package` | builds the `.ipk` in `out/` |
| `npm run tv:deploy` | builds, packages, installs and launches on the TV |
| `npm run verify` | the full gate, see below |
| `npm run typecheck` / `npm run lint` | TypeScript for the app, the tooling and the service; ESLint and Prettier |
| `npm test` | the unit and component tests (Vitest) |
| `npm run test:e2e` | the end-to-end tests (Playwright) on the built bundle |
| `npm run test:coverage` | the unit tests with a coverage report in `reports/coverage/` |
| `npm run test:mutation` | the mutation run with [StrykerJS](https://stryker-mutator.io); hours for all files, `STRYKER_SHARD=3/24` runs one of the 24 shards the CI uses |
| `npm run openapi:update` | refreshes the slim Silo API spec from `SILO_SERVER` (no address is stored) |
| `npm run generate:api` | regenerates the typed API client from `openapi/silo-v2.json` |
| `npm run splash` | renders the start screen picture `public/splash.png` with Playwright's Chromium (see [design](design.md#start-screen)) |

## Tests and quality checks

### The gate

`tools/verify.ps1` (also `npm run verify`) is the gate every change passes. It runs eight steps in order:

1. **verify script tests**: the gate's own tests
2. **typecheck**: the app, the tooling and the service
3. **lint**: ESLint and the Prettier check
4. **unit tests**: Vitest with React Testing Library and jsdom; the API is mocked with MSW, and fixtures are typed against the generated API types
5. **build**
6. **bundle check**: `es-check` for ES2019 (Chromium 79 on webOS 6), none of the CSS that Chromium 79 does not know and the build cannot lower (`aspect-ratio`, `inset` with a variable, `:where()`, `:focus-visible`, `:has()`, an `:is()` without its twin), a classic script, relative paths, one JS file, matching versions, a 1920×1080 PNG as the splash picture
7. **e2e**: Playwright in Chromium at 1920×1080. It loads `dist/index.html` over `file://`, the way the TV loads the app, and drives it by keyboard only, like a remote. `e2e/flows/<area>.spec.ts` hold the flows of each part of the app, `e2e/boot.spec.ts` the start screen, and `e2e/reachability/<area>.spec.ts` walk every screen with the arrow keys alone, at 1920×1080 and 1280×720, and fail on an interactive element no key reaches, on a key that leaves nothing focused and on a key that moves the focus out of a modal dialog that stays open, or out of a menu that says it keeps the focus (`data-focus-trap` on its root; the player's menus, the sort list and the avatar menu carry it). After each walk it presses Back once in every dialog or menu that held the focus, and fails when the focus does not stay where that put it: when it is on another element, or on nothing visible, 400 ms later (the navigation library restores a lost focus after 300 ms), or when no arrow key moves it until it is set again (`AUDIT_DUMP=1` prints each walk's counts, among them `closed`, the overlays checked this way, and `unprobed`, the checks that could not be finished; `AUDIT_DUMP=all` every element it saw; its direction report is printed and never fails). They share the fake Silo server in `e2e/fakeSilo.ts`. `e2e/audit.selftest.spec.ts` checks the audit itself on small static pages, so that an audit that no longer reports a kind of failure fails the gate.
8. **package**: `ares-package` as a packaging probe

A failing step stops nothing, except that a failed build skips the three steps that need it. The gate ends with a table of each step's time and result and exits non-zero unless every step is `ok` or `skipped`. `-Only "<step>"` runs single steps and `-Skip "<step>"` leaves steps out. For a quick check while working: `npm run typecheck`, `npm run lint` and `npx vitest run <paths>`.

Before a phase ends, its flows are also tested on a real TV, with direct play and HLS.

### Continuous integration

- **CI** ([`.github/workflows/ci.yml`](../.github/workflows/ci.yml)) runs the gate on every push to `main` and on every pull request, on GitHub's Ubuntu runners.
  - The gate runs as parallel jobs ([`.github/workflows/gate.yml`](../.github/workflows/gate.yml)): `Checks` with every step but the e2e tests (`tools/verify.ps1 -Skip e2e`), eight `E2E` jobs with a share of the e2e tests each (`--shard`), and `Report`, which merges the shards' reports and joins everything into one table. Its `e2e` row is `ok` only when every shard passed, with the time of the longest shard.
  - Each run's summary (on the `Report` job) shows the gate's table, the unit and E2E test counts and the code coverage.
  - The JUnit files, the coverage report, the Playwright report and the `.ipk` are kept as artifacts for 30 days; the jobs' intermediate artifacts for 7.
  - A newer push to a pull request cancels the older run; runs on `main` are never cancelled.
  - No secrets are used.
  - A pushed version tag alone starts nothing; see *Releases* below.
- **Mutation testing** ([`.github/workflows/mutation.yml`](../.github/workflows/mutation.yml)) runs StrykerJS over all app code once a week and on demand.
  - Stryker changes the code in small ways (a `<` becomes `<=`, a condition becomes `true`, …) and counts how many of these mutants the tests catch.
  - The files are split into 24 shards that run in parallel and are merged into one report. Results are cached, so a weekly run only re-tests code or tests that changed.
  - The first full run (2026-11-11) scored 79.3 % over 15,215 mutants. The workflow fails when the merged score drops below the baseline of 77 % (`MUTATION_BREAK`).
  - One pitfall: Stryker credits a mutant only to tests that run the code inside a test. A unit built once in a `describe` body leaves its mutants uncaught, even when the tests check its values.
- **GitHub Pages** ([`.github/workflows/pages.yml`](../.github/workflows/pages.yml)) publishes the site after each CI run on `main`, each mutation run and each push to `main` that changes the wiki:
  - the [user guide](https://thazzr.github.io/chute/) at the site's root, built from `wiki/` of the latest release (see *The user guide* below);
  - the [test results card](https://thazzr.github.io/chute/status/test-results-dark.svg) in the README, drawn from the latest CI run and the latest mutation run;
  - the [mutation report](https://thazzr.github.io/chute/mutation/);
  - the badge data.

  It is the only workflow that deploys the site. The others hand it their results as artifacts.

### The user guide

The site at <https://thazzr.github.io/chute/> is built with [VitePress](https://vitepress.dev) from the Markdown pages in `wiki/`. It has a package and a lock file of its own, so nothing of it reaches the app or the `.ipk`.

- A page lies directly in `wiki/guide/`, `wiki/help/` or `wiki/contribute/` and carries `title` and `order` in its frontmatter. The sidebar is read from these; a page without them, or in another place, fails the build.
- Pictures lie in `wiki/public/img/` as WebP and come from Silo's public demo server, like every picture of the running app in this repository.
- Inside `wiki/`: `npm ci` once, `npm run dev` for a live preview (restart it after adding a page), `npm run build` to build and check every link, `npm test` for the sidebar's tests. Do not run the preview with `--host`: the development server is not made to be reachable from the network.
- [`.github/workflows/wiki.yml`](../.github/workflows/wiki.yml) builds the wiki on every pull request that touches it. The Pages workflow publishes it: the pages about the app (`index.md`, `guide/`, `help/`) as they are in the latest release, `contribute/` and the site's machinery from `main`. So a text comes to `main` with its feature and goes public with the release, and so does a correction. A link from `contribute/` to a page that is not released yet stops the deploy until the release.

## The Silo API client

The app talks only to Silo's native `/api/v2`, through a client generated with `openapi-typescript` from the pinned specification in `openapi/silo-v2.json`. Raw `fetch` calls against the API are not allowed outside the transport layer (`src/api/transport/`).

When an endpoint is missing, refresh the specification and regenerate the client:

```bash
npm run openapi:update
```

```bash
npm run generate:api
```

`openapi:update` reads the server from `SILO_SERVER` and stores a slimmed copy of its specification, never the address.

## Project layout

![How Chute is built, from top to bottom: the Silo server; the app with its screens, navigation, playback logic and Silo client, written once for every TV; two fixed interfaces, Platform and PlayerEngine; below them the parts per TV brand. The LG side with the webOS adapter and the web player works today. The Samsung side, a Tizen adapter as a first draft and a planned AVPlay player, does not run yet.](architecture.webp)

Whatever depends on the TV goes below the two interfaces. The app asks what the TV can do, never which TV it is.

| Path | What is there |
|---|---|
| `src/api/` | the generated client, the transport layer (direct or through the JS service), sign-in tokens and refresh |
| `src/app/` | app root, flow and routing, the shell with the top bar, focus navigation (`nav/`), server list, the connection for the server's events (`eventSocket.ts`), and the WebSocket that opens with a one-use ticket and renews it, for events and parties alike (`ticketSocket.ts`) |
| `src/features/` | the screens, a folder for each area: sign-in, home, library, detail, Live TV, settings and the rest |
| `src/features/watchParty/` | the Watch Party: `party.tsx` holds the connection above the screens, so that it outlives the room's page and the player; `room/` is the room's protocol, the server's clock and keeping in step, without React; `picker/` is choosing a title. The player knows a room only through `src/playback/room.ts` |
| `src/playback/` | the player: engine over the video element and hls.js, the protocol v3 session (`session/`), the overlay (`osd/`), menus, skips, subtitles, the device profile |
| `src/platform/` | the `Platform` adapter: everything webOS-specific, with a browser implementation (a Tizen one follows in Phase 6); `shared/` holds what both use, among it the encrypted store for sign-ins |
| `src/ui/` | shared UI: cards, rows, grids, skeletons, images |
| `src/i18n/` | German and English texts, one file per group and language (`de/<group>.json`, `en/<group>.json`), put together in `messages.ts` |
| `src/probe/` | the diagnostics probe |
| `service/` | the optional webOS JS service that can proxy API calls |
| `e2e/` | Playwright tests |
| `scripts/` | build, bundle check, TV deploy and diagnostics scripts (Node) |
| `tools/` | the gate, CI and mutation tooling, the changelog script, see [`tools/README.md`](../tools/README.md) |
| `openapi/` | the pinned Silo API specification |

## Commits, changelog and versions

- Commits follow [Conventional Commits](https://www.conventionalcommits.org) in English, with a body that says why.
- `CHANGELOG.md` is generated by [git-cliff](https://git-cliff.org) from the commit subjects (`pwsh tools/update-changelog.ps1`) and is never edited by hand. Only a release writes it; between releases the commit history is the record.
- Versions are SemVer `0.MINOR.PATCH` while the project is before 1.0. `package.json`, `public/appinfo.json` and `service/package.json` carry the same version.
- **Nightly build:** the same run updates the pre-release [Nightly](https://github.com/Thazzr/chute/releases/tag/nightly) after every green push to `main`, a release's push included: the tag `nightly` moves to the commit, and the files and the text are replaced. It keeps the last release's version number, because LG allows three numbers only and a higher one would keep the TV from offering the next release. It is always marked as a pre-release: the Awesome App Store takes GitHub's latest normal release. Fetch tags with `git fetch --tags --force`, or leave them out, because this one moves.
- **Releases:** the CI run for a push to `main` also publishes a release when the pushed commit is a release commit or carries a version tag. One run verifies and publishes; a pushed tag alone starts nothing.
  1. Raise the version in `package.json`, `package-lock.json`, `public/appinfo.json` and `service/package.json`.
  2. `pwsh tools/update-changelog.ps1 -Tag v0.X.0` writes the changelog as that version. It sets no tag and refuses one that exists.
  3. Commit the version files and `CHANGELOG.md` as `chore(release): 0.X.0`, with the line `Release-Summary: <short description>` in the body. The line must not wrap.
  4. Bring the commit to `main` as the last commit of a push, or as the last commit of a pull request merged with a merge commit or a rebase. A squash merge changes the subject, and nothing is released.
  - The run sets the annotated tag `v0.X.0` on the pushed commit (the merge commit, when there is one) with the summary as its message, after its gate is green. A release commit without the summary line, or for a version that is tagged on another commit, fails the run.
  - The tag can still be set locally instead: `git tag -a v0.X.0 -m "<short description>"` on the last commit, then `git push --atomic origin main v0.X.0`.
  - The run's `Plan` job finds the tag and checks that it and the versions agree (`scripts/release-tag.mjs`, `scripts/release-check.mjs`) and that the user guide has every new feature (`scripts/release-guide.mjs`, which already runs in the release's pull request); the gate runs on the tag, or on the commit the tag will be on; `Release assets` takes the `.ipk` the gate built and writes its SHA-256, the Homebrew manifest (`scripts/homebrew-manifest.mjs`: id, version and title from `appinfo.json`, the description from `package.json`) and the notes (the tag's message and that version's changelog section); `Publish the release` creates the GitHub release with the `.ipk`, the checksum and `THIRD_PARTY_NOTICES.txt`. Only that last job holds a token that can write (it also sets the tag), and it runs no code from the repository or from npm.
  - A tag with a SemVer pre-release suffix (`v0.4.0-rc.1`) becomes a pre-release; every other tag becomes a normal release, marked as the latest.
  - The [Awesome webOS](https://tolgakurtuluss.github.io/awesome-webos/) catalog, and with it the store app on people's TVs, takes the latest release by itself once a day. It wants one `.ipk` in the release and leaves an app out whose file was replaced afterwards ([its rules](https://github.com/tolgakurtuluss/awesome-webos/blob/main/CATALOG.md)). So a faulty release is followed by a new one and never given another file.
  - By hand: run the CI workflow with the tag as its input `tag`. A tag that does not exist yet also needs the input `summary` and a run on `main`, and is set on that run's commit after the gate. If the release itself fails after the tag was set, run all jobs again, not only the failed ones. For a tag that exists, e.g. one that reached GitHub without its commit's run, it runs the gate for that tag first, marks the release as the latest only when no higher version exists, and works for tags from v0.8.0 on (older trees lack the gate's jobs).
- The build writes `THIRD_PARTY_NOTICES.txt` into the bundle (`scripts/third-party-notices.mjs`). It fails when a bundled package has a license that is not compatible with the MPL-2.0.
