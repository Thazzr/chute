## Project

A native client for LG webOS TVs for the self-hosted media server [Silo](https://github.com/Silo-Server/silo-server). It should do everything the Silo web client offers a viewer (feature plan and phases: [`docs/roadmap.md`](docs/roadmap.md)); it does not need the admin area.

- **Language:** TypeScript. The app is React with Vite. A small webOS JS service in Node is planned in case Phase 0 shows it is needed as a CORS proxy. The tooling in `tools/` is PowerShell.
- **Repository language: English.** Everything in the repository is English: docs, code comments, script output, test names, commit messages and the generated changelog (user decision 2026-11-08). The only German in the repository is the app's German translation, the files in `src/i18n/de/`. Conversation with the user stays German.
- **Public project:** The repository is public, and the app should be as usable for every Silo user as Silo itself. It works with any Silo server.
  - **Nothing user-specific goes into the repository:** no server addresses, account names, e-mail addresses or tokens, neither in files nor in commit messages.
  - Such details live in the git-ignored `CLAUDE.local.md`.
  - **Pictures of the running app in the repository come from Silo's public demo server** (`demo.siloserver.org`), never from a private server (user decision 2026-12-20; the first screenshots showed a private library and were removed from the whole history). The demo signs a visitor in without a credential (`POST /api/v2/auth/demo`), and the app is signed in there through its own device code. The start screen is the one picture taken without the demo: it shows before any server is contacted and holds only the app's own artwork (user decision 2026-12-21).
  - Commits use the name `Thazzr` and the GitHub noreply address, both set in this repository's local git config (user decision 2026-11-09; the history was rewritten to that name before it spread).
  - **No link to a Claude session** in a commit, a pull request or an issue (user decision 2026-12-26): only the user can open it, so it is a dead link for every reader of a public repository, and the reasons belong in the commit body and the issue. `Co-Authored-By` and the "Generated with Claude Code" line stay.
- **Final goal: publication in the LG Content Store and in Samsung's store** (user decisions 2026-11-08 and 2026-12-28). Every decision is measured against LG's app QA (see *LG Content Store rules*), not just against Developer Mode.
  - **The aim beside it is to become Silo's official TV app** (user decision 2026-12-28). Whether and how that happens depends on Silo's answer; until then nothing in the app or the repository claims it, and the name and the description stay as *TV UI rules* say.
- **Next platform: Samsung Tizen** (user decision 2026-11-08, Phase 6). It was planned for after the LG release; a probe on a Samsung TV comes before that (user decision 2026-12-28), so that the port is planned from what the TV answers. From Phase 1 on, platform-specific code lives only behind the `Platform` adapter in `src/platform/` (webOS and browser implementations, and a first Tizen one for the probe). Screens, features, the API layer and the playback protocol logic never call webOS globals, Luna or `ares` specifics directly.
- **License:** MPL-2.0 (user decision 2026-11-09, before anything was published; it was AGPL-3.0-or-later until then). File-level copyleft: changed files stay open, and it works in app stores without a contributor licence agreement. The Exhibit A notice stands once in `README.md` next to `LICENSE`, not in every file. New dependencies must be compatible with MPL-2.0 (permissive licences and MPL are; GPL-only code is not).
- **References** (read for behaviour, do not copy code):
  - `Silo-Server/silo-server`: API docs in `docs/*-api.md` and `docs/architecture/`, the OpenAPI file `contracts/api/v2/openapi.json`, and the React web client in `web/src`.
  - `Silo-Server/silo-roku`: the native Roku client. Its `docs/spec.md` is the best reference for how a TV client behaves.
  - Both are AGPL-3.0-or-later and owned by Silo Media L.L.C. **No code is copied from them**, nor from any other project whose licence does not fit MPL-2.0. The store build should carry only code this project owns, so that distributing it under LG's store terms cannot conflict with someone else's copyleft. Reading them to understand the API and the behaviour is fine.
  - **A device finding from outside** (another project's notes, a forum post, LG's guides) counts here once our own TV or a test confirms it.
- **Test server and dev account:** both are named in `CLAUDE.local.md`. The test server is the user's real server. Work only with the dev account, which has no admin rights, never with the user's main account.
- **Test device:** an LG TV from model year 2021 or later in Developer Mode. The user sets it up once with `ares-setup-device`; only the user types its passphrase.

## Workflow

- Plan before architecture-level changes or broad refactors.
- For larger code blocks (>20 lines), use brief placeholders for unmodified sections, e.g. `// ... existing code ...`.
- Make changes with the edit tools; write code blocks in text only to enumerate hypothetical options.
- Code blocks carry the language and file name in the info string.
- **No dead code** (user decision 2026-11-11). Code that can never take effect is removed, not kept:
  - unused code;
  - values that are always overwritten;
  - unreachable branches;
  - guards another guard already covers;
  - parameters a middleware replaces.

  A surviving mutant whose code can never matter is a reason to remove that code, not an equivalent to accept. Only a check that TypeScript needs to narrow a type stays, and it is written so that it is visibly that.
- **Compact and readable; replace before you add** (user decision 2026-12-25). Code stays short and easy to read. A fault is not fixed by default with one more flag, guard or special case beside the code that has it:
  - first ask whether the code that produced the fault can be rewritten so that the fault cannot happen, and replace it where that is sensible;
  - a fix that only adds is the choice when the existing code is right and merely lacks the case;
  - when a second or third fix lands on the same place, that is the sign to rework the place instead of adding to it.

  A package names this in its acceptance criteria, and the review of a diff asks it: could this have replaced something instead?
- **No list kept in step by hand that fails silently** (user decision 2026-12-26, from a reading of the code against another client's: leaving a profile dropped nine query roots named one by one, and a feature that forgot its root would have shown one profile's data to the next). Such a list is derived from its source, or a check fails when the two drift apart.
- After a completed implementation task, run the relevant verification before answering.
- Commit completed, verified work with Conventional Commits, in English.
- `CHANGELOG.md` is **generated** by [git-cliff](https://git-cliff.org) from the commit messages: config `cliff.toml`, helper `tools/update-changelog.ps1`. **Never edit it by hand.**
  - The commit *subject* becomes the changelog line.
  - Root cause, fix and verification go into the commit *body*.
- **A fault has an issue before it is fixed** (user decision 2026-12-26: a fault found in the server's log during a TV test was fixed under another fault's issue, and its story lay spread over a commit, a pull request and the roadmap).
  - The issue names what was observed, the evidence (a log line, a measurement, the test that shows it), the app version and the device, in English and without server addresses, account names, session ids or tokens.
  - A pull request fixes one issue and names it: `Fixes #n` when its checks prove the fix, which closes the issue at the merge; `Refs #n` when the proof is owed on a TV. Such an issue is closed after the device test, with the result as a comment. For what a contributor's TV may prove, see the rule on a run on a contributor's TV below.
  - A finding beside the package (from a review, a counter-test, a subagent's report) becomes an issue of its own instead of a line in a report or in the roadmap.
  - **Whoever takes an issue is assigned to it** (user decision 2026-12-28: an issue a contributor had taken eleven minutes earlier was started a second time). Taking one means a comment, the assignment and the label `in progress`; before the session takes one for the user it reads the issue's comments and its assignee again. [`MAINTAINERS.md`](MAINTAINERS.md) says the same for everyone, with who merges what and how someone becomes a maintainer.
  - **One pull request, one topic.** A new topic is a new pull request, not one more commit on an open one, and a pull request's title and text are changed only together with the commits they describe.
  - No issue for work inside a running package (a test the counter-test asks for, a review fix), nor for docs.
  - **A pull request that changes only docs or only tests is merged by itself once its gate is green** (user decision 2026-12-27: such a pull request stood green for five hours of a night, and three more waited behind it). The session that opens it switches auto-merge on, with a merge commit. It counts as one only when every changed file is documentation (`*.md`, `docs/`) or test code (`*.test.*`, `e2e/`, `src/test/`); a change to product code, to tooling, to a workflow, to `CLAUDE.md` or to `.claude/` waits for the user, and so does a release commit.
  - **A fix whose checks prove it is merged by the session once its gate is green** (user decision 2026-12-27: four fixes stood green that morning, each waiting for a word). It counts as one only when the pull request is a `fix`, names its issue with `Fixes #n`, and the main session has read its diff and seen the green gate. Still waiting for the user: a pull request with `Refs #n` (its proof is owed on a TV; the next rule names the exception), every feature, every change to the playback session and protocol, and whatever the rule above names. The session reports each such merge with what it fixed, so the user sees it after the merge instead of before.
  - **A run on a contributor's TV proves a fix of what is shown** (user decision 2026-12-29: seven changes waited for the user's one TV). Such a fix with `Refs #n` is merged by the session like one with `Fixes #n` when all of these hold:
    - it changes only how something is drawn, worded or laid out: nothing in the playback session and protocol, the engine, the device profile, sign-in or stored data, and not what a key does;
    - the author or someone else ran that pull request's build on a real TV and says in it which model and webOS version, what was done and what was seen, with a picture or a video that shows nothing private;
    - the main session has read the diff and the report, and the gate is green.

    The session closes the issue with that report as the result, and names the merge in its report to the user. In every case of doubt the pull request waits for the user. A feature is still merged by the user, who may decide on a contributor's run instead of one on the own TV. The walk through `main` before a release stays the user's.
  - **All of this holds for a pull request from outside too** (user decision 2026-12-28: the contributors' pull requests of that day were each merged by hand). The main session reads its diff first, as it does for its own, and reports the merge. A pull request from outside that adds a feature, touches the playback session or protocol, or names its issue with `Refs #n` without such a run on a TV waits for the user like any other.
  - **A package gets a branch of its own under `claude/`** (user decision 2026-12-27: with one branch per session a finished fix waited until the pull request before it was merged). A cloud session may push any branch `claude/<topic>`, so that finished packages go out as pull requests side by side.
  - **A feature gets an issue when it is open for others to build, or when someone asked for it and it was accepted** (user decisions 2026-12-26 and 2026-12-28: testers and contributors with TVs this project lacks asked what they could take on, and requests from outside came as issues). An accepted request carries `accepted`, and `help wanted` only once it is cut for building. `docs/roadmap.md` stays the state of every feature and of where the TV differs from the web app. Such an issue
    - is cut so that one pull request can close it, and carries `help wanted` (`good first issue` for the smallest);
    - names its roadmap line, the decisions already made for it, what the web app does, and what counts as done;
    - is not written for what only the user can do (accounts, the store, the demo server), for what needs a decision that is still open, or for the playback session and protocol.

    The roadmap line names the issue's number, and whoever wants one says so in the issue before building.
- After each completed task, suggest the next sensible steps.
- Do not start a dev server or launch the app on the TV unless the task needs it.

### Division of work: plan and review – implement (adopted from `core`, user decision 2026-11-08)

- **The main session (Opus) plans and reviews. It writes no product code.**
  - It clarifies the requirement and splits it into work packages.
  - It reviews the result, writes commit messages and sets tags.
  - It maintains `README.md`, `CLAUDE.md`, `docs/roadmap.md`, `docs/development.md`, `docs/design.md` and the memory.
  - Code and tests go to a subagent as a package, including small review fixes and tooling scripts.
- **Implementation: subagent `implementer`** (Opus, `.claude/agents/implementer.md`; user decision 2026-12-23, Sonnet until then). One package per call, with
  - the goal,
  - the files or areas involved,
  - the acceptance criteria,
  - the behaviours that must hold,
  - the checks to run.

  The main session makes product decisions beforehand, with the user. A package contains no open question the subagent would have to guess.
  - **A package that changes a rule names every way that leads to the place it changes**, or asks for that list as the first result (user decision 2026-12-27: a fix for what one profile's reads belong to covered the ways through the profile picker and missed the profile that opens by itself, and went back once).
  - **The package names behaviours, not test cases** (user decision 2026-12-26: the briefs listed some 25 test cases for one screen, and they were the reason the tests outgrew the code). The `implementer` chooses the smallest set of tests that holds the behaviours (see *Testing Rules*), and its report names the lines of product code and of test code the package adds. A screen whose tests are more than its code says why.
- **Parallel only what shares no files, and at most three packages at once**: the main session reads every diff, and that is the limit. Parallel packages run with `isolation: "worktree"`; a worktree has no `node_modules`, so run `npm ci` first.
  - **Before packages that compute for long run side by side, the main session checks whether they belong on machines of their own** (a cloud session each, with its own branch and pull request) and proposes that to the user first (user decision 2026-12-26: three packages with mutation runs shared one machine of four cores, each ran two to three times as long as alone, and load turned surviving mutants into timeouts).
  - Shared bottlenecks are the generated API client (`src/api/generated/`), `package.json`/`package-lock.json` and `appinfo.json`. Packages that touch them run one after another.
  - **What every feature touches is kept per feature, so that features do not meet in one file** (user decision 2026-12-26: of 94 commits with code in December, 43 touched the one file of e2e flows, 23 the one of reachability walks, 20 the fake server and 17 the two text files, so nearly every package waited for the one before it). A feature's texts are `src/i18n/<language>/<group>.json`, its flows `e2e/flows/<area>.spec.ts`, its reachability walks `e2e/reachability/<area>.spec.ts` and its fake routes `e2e/fake/<area>.ts`. Shared are only the lists that put them together (`src/i18n/messages.ts`, the areas in `e2e/fakeSilo.ts`): a new group or area adds its lines there, and work inside an existing one does not touch them. A new file of this kind that every feature would have to edit is split the same way before it grows.
- **Review before committing.** The main session
  1. reads the diff (`git diff`) against the package and the house rules, and asks: could this have replaced something, and could fewer tests show the same?
  2. has the subagent `mutation-checker` (Sonnet, `.claude/agents/mutation-checker.md`) check the new tests with targeted counter-tests **where the package changes logic**: the playback session and protocol, the API layer, the navigation layer, and rules that compute or decide something. A screen that puts existing parts together is checked by the diff, its e2e flow and the look (user decision 2026-12-26: counter-tests for every package rewarded each further test, whatever it protected). A StrykerJS run is no part of a package (see *Testing Rules*);
  3. runs the quick checks for the package: `npm run typecheck`, `npm run lint`, the unit tests of the touched area (`npx vitest run <paths>`) and the e2e tests the package touches. All unit tests and all e2e tests run in the pull request's gate on GitHub, which takes about ten minutes and nobody waits for at the machine (user decision 2026-12-26: the whole unit suite ran before every commit, seven minutes each time);
  4. looks at visible changes: in the browser at 1920×1080 with keyboard navigation, and before a release on the TV.

  Findings go back to the `implementer` as a new package. Commit only when diff, counter-tests and quick checks agree.
- **A new screen is shown before it is hardened** (user decision 2026-12-26: 43 fixes stood against 28 features in December, many of them for something the user saw on the TV after its tests were written).
  1. The screen is built with its normal case and one e2e flow, and goes to the TV from a snapshot copy.
  2. The user looks at it.
  3. The edge cases, the remaining states and their tests follow, with whatever the look changed. Only then is the package reviewed and committed.
- **A package that touches playback is run on the TV before its commit**, with the screen confirmed on. What the app requests is recorded there (segment numbers, status codes, never addresses), and the user is asked to read the server's log for that window (user decision 2026-12-26: the faults that mattered last, the wrong first segment and the pause, were found on the TV and in the server's log, not by a test).
- **A change of look alone is checked lighter** (user decision 2026-12-23: a few changed lines spent 25 minutes in checks before anyone saw them on the TV).
  - It counts as one when it changes only how something is drawn: a size, a distance, a colour, a position, a picture, a transition. Anything that changes what a key does, what can take the focus, what is requested or stored, or a text, goes the normal way; so does every case of doubt.
  - **Shown first:** as soon as it is written it is installed on the TV from a snapshot copy, and the checks run while the user looks. A value that is a matter of taste (a size, a gap, a colour) is tried on the running app through the inspector first, and only the chosen value goes into the code.
  - **Checks:** `npm run typecheck`, `npm run lint`, the unit tests of the touched area and the e2e tests the package touches. The `implementer` proves each new or changed test itself, by breaking the rule once and naming the test that fails; no `mutation-checker` run.
  - It gets a test only where the look carries a rule (see *Testing Rules*). Unchanged: the main session's reading of the diff, the commit only when the checks are green, and the pull request's gate.
  - Small findings from one sitting at the TV are collected into one package.
- **The full gate runs for every pull request, not before every commit** (user decision 2026-12-21; it ran before every commit until then, nine minutes each time): the gate on GitHub runs it for every pull request, and a pull request is merged only when it is green there. A release's gate is the gate of its pull request (user decision 2026-12-27: the local run before 0.11.0 took 35 minutes and failed 14 e2e tests on a newer Chromium than the pinned one, while the pull request's gate was green in ten). `tools/verify.ps1` runs locally only before a push that no pull request carries, a release pushed straight to `main` included. A step that fails is traced to its package and fixed in a commit of its own.
- **Subagents** do not commit, tag or push. They start no other subagents and report in the fixed schema of their definition, in English. A report is material, not proof: the main session verifies what it claims.

### For EVERY release (mandatory, in this order)

These steps hung on the end of a phase until 2026-12-28; with a steady stream of pull requests they hang on the release (user decision 2026-12-28). Steps 2 and 5 hold for every commit and every package as before.

1. **Check `README.md`, `docs/roadmap.md` and `docs/development.md` and update them if needed.** This applies when the release changes structure, setup, architecture, commands, verification, CI, dependencies or the state of a feature. Between releases the docs are brought up to date once, when a round's packages are committed, not after each package (user decision 2026-12-26: 83 of December's commits were docs, 34 of them the roadmap); only a decision of the user is written down when it is made. **A pull request from outside does not touch `docs/roadmap.md`** (user decision 2026-12-29: three open ones met in it, and each merge would have sent the others back): its description says what the roadmap should say, and the main session writes the lines of all merged ones together in the round. One that carries a line already is not sent back for it. The README stays short: features, status and links. Setup, commands, TV installation and the checks belong in `docs/development.md`, and test counts in the README's results card, which CI draws.
2. **Commit with a Conventional Commit.** Format `type(scope): description`, e.g. `feat(player): skip intro`.
   - The subject becomes the changelog line, so **always write a body**: root cause, fix, verification, and for a release the result of the TV test.
   - Type → section: `feat`→Added, `fix`→Fixed, `perf`/`refactor`/`docs`/`test`/`chore`/`build`→Changed, `revert`→Removed, `fix(sec…)`/`sec…`→Security.
3. **Generate `CHANGELOG.md` when a release is due.**
   - **A release is due as soon as one of these holds** (user decision 2026-12-28: with pull requests from outside there are no phases any more but a steady stream, and a feature and six fixes lay on `main` without a version):
     1. a feature is merged and confirmed on a TV (MINOR);
     2. a fix is merged for a fault a viewer meets (PATCH, without waiting for more);
     3. a week has passed since the last release and something a viewer can see has come in.

     Changes to docs, tests or the build alone start none. None is made while a merged pull request still owes its proof on a TV (`Refs #n`), while the gate on `main` is red, or before `main` has been installed and walked through on the TV once. The session says when one is due; it is prepared on the user's word.
   - Only a release writes the changelog (user decision 2026-12-26: 24 of December's commits were `docs(changelog): update`, each rewritten by the next release anyway). Between releases the commit history is the record.
   - A release, in this order (user decision 2026-12-23: one CI run verifies and publishes a release, and it finds the tag only on the last commit of the push):
     1. raise the version in `package.json`, `package-lock.json`, `public/appinfo.json` and `service/package.json`;
     2. `pwsh tools/update-changelog.ps1 -Tag v0.X.0` writes the changelog as that version and sets no tag;
     3. commit the version files and `CHANGELOG.md` together as `chore(release): 0.X.0`;
     4. give that commit's body the line `Release-Summary: <short description>`, which becomes the tag's message;
     5. after its pull request's green gate and the user's word, bring it to `main` as the last commit of a push or of a merged pull request (a merge commit or a rebase, never a squash). The CI run then sets the tag `v0.X.0` once its gate is green, and publishes.
   - CI sets the tag (user decision 2026-12-25: a cloud session cannot push tags, and the merge button put a commit above the tagged one twice). Setting it locally still works: `git tag -a v0.X.0 -m "<short description>"` on the last commit, then `git push --atomic origin main v0.X.0`, with nothing committed between the tag and the push.
   - A release commit that reached `main` without its summary line, or a tag that reached GitHub without its commit's run, is published by a manual CI run on `main` with the tag as input (and `summary` when the tag does not exist yet).
4. **Suggest the next steps.**
5. **Carry nothing over.** Before the next package starts, `git status` is clean.

## Versioning

- **Scheme:** SemVer `0.MINOR.PATCH` while the project is pre-1.0. MAJOR stays `0` until the user explicitly declares the app stable for everyday use.
- **Bump:** MINOR when the release contains at least one `feat` or breaking commit, otherwise PATCH.
- **Version in the app:** `package.json`, `package-lock.json`, `public/appinfo.json` and `service/package.json` carry the same version. The release commit raises all four, and the release run checks them against the tag.
- **Tags** are set by the CI run that publishes the release (see *For EVERY release*), or locally; pushing a local tag is a separate, explicit step.

## MemPalace (project memory)

A local MemPalace server is attached to a session on the user's PC as an MCP server (`palace_query` / `palace_exec`). **A cloud session has none** (user decision 2026-12-28): there `CLAUDE.md` and `docs/roadmap.md` are the source for earlier decisions, and the session says so when it knows something only from the conversation. The rules below hold wherever the palace can be reached. This project's wing is `wing_silo_lg`. Hooks file sessions continuously into the project wing `silo_tv`; sessions before 2026-11-17 are in `sessions`.

- **Before stating anything about earlier decisions,** search first: `palace_query FIND "…" IN wing_silo_lg LIMIT 5`. If nothing turns up, say so and invent nothing.
- **Quote what you find verbatim**; do not paraphrase.
- **On conflict, the repository wins.** Transcripts also preserve discarded intermediate states.
- **Store lasting results** (`palace_exec ADD IN wing_silo_lg/decisions "…"`): decisions with their reasons, confirmed findings, device findings from the TV. Never secrets, tokens or credentials. The palace is local, so it may name the test server; the repository may not.

## Project State

- Pre-1.0, with releases, a nightly build, and contributors and testers from outside (2026-12-28; until then the project had neither a release nor an outside user).
- Breaking changes to code and structure are allowed when they improve the foundation. Keep old behaviour only when the user asks for it.
- **An update keeps what the app has stored** (user decision 2026-12-28; until then stored data could be dropped, which was right while nobody but the user had the app installed). When the form of stored data changes (sign-ins, servers, the device's settings), the app moves the old data over. Only where that cannot be done may an update sign a viewer out or reset a setting, and then the commit says so in its subject, so that the changelog does.
- **The Silo server is not disposable.** It is the user's real server. The app changes only what a viewer may change there: progress, watchlist, watched state, the dev profile's preferences. Never call admin endpoints.

## webOS platform rules

- **Target platform: webOS TV 6.0 and newer** (LG from 2021). Its web engine is Chromium 79; webOS 22 ships Chromium 87, 23 Chromium 94, 24 Chromium 108.
  - **Older TVs are left out for now** (user decision 2026-12-20): the app is developed and tested for the test TV (webOS 24 and 26). The script rules below stay, because the build and the gate already hold them at no cost. Work that only older engines need (CSS stand-ins, tests on an old Chromium, device tests on webOS 6, 22 and 23) waits in `docs/roadmap.md` → *Later – older TVs*.
- **Syntax:** The bundle must not contain syntax that Chromium 79 does not know.
  - Vite builds with `build.target: 'chrome79'`, which lowers `?.`/`??` and class fields.
  - `es-check es2019` checks the built bundle in the gate.
- **APIs newer than Chromium 79** (`Array.prototype.at`, `Object.hasOwn`, `structuredClone`, `String.prototype.replaceAll`, `Promise.any`, …) come from `core-js/stable`, imported first in `src/polyfills.ts`. Web APIs that core-js does not cover (e.g. `Intl.DisplayNames`, `AbortSignal.timeout`) must not be used without a check against Chrome 79 and a fallback.
- **CSS newer than Chromium 79** is lowered by the build only in part (audit of the built stylesheet, 2026-12-20).
  - Vite's CSS step (Lightning CSS, with the same target) writes `inset` out as `top`/`right`/`bottom`/`left` and gives `:is()` a `:-webkit-any()` twin.
  - When an edge depends on `var()`, write out `top`, `right`, `bottom` and `left`, as on the search screen. The build leaves `inset` with a variable intact, and Chromium versions before 87 ignore the entire declaration.
  - Write flex `gap` as usual. `src/main.tsx` measures flex spacing once because Grid support alone makes a property check pass. `build/flexGap.ts` generates margins for engines without flex spacing. Keep the direction and wrapping with the gap. Where the visible items differ from the direct children or a margin is already in use, mark the rule with `--flex-gap` (e.g., `--flex-gap: after svg` spaces an icon before bare text). The build consumes the marker. `e2e/flexGap.spec.ts` checks the built stylesheet for missing margins and measures the layout with and without native flex spacing.
  - Keep `:focus-visible` (86), `aspect-ratio` and `:where()` (88), and `:has()` (105) out of the styles, because the build cannot lower them. The bundle check fails on each of them in the built stylesheet, on an `inset` the build left as it is and on an `:is()` without its twin.
- **No ES modules in the shipped HTML.** An installed app runs under `file://`, and there webOS blocks `<script type="module">` and `crossorigin` loads.
  - The build produces one classic script (IIFE, one bundle, no dynamic chunks) loaded with `defer`.
  - The bundle check fails on `type="module"`, `crossorigin`, absolute paths or more than one JS file.
- **CORS:** Silo's `/api/v2` sends no CORS headers (checked 2026-11-08: `OPTIONS` returns 405 without `Access-Control-Allow-Origin`).
  - **webOS does not enforce CORS for the packaged `file://` app** (TV probe 2026-11-08 on webOS 24 / Chrome 120: simple GET, preflighted GET and POST via fetch and XHR all reached the server). The transport default is therefore `direct`.
  - The **transport layer** (`src/api/transport/`) keeps the JS service as a fallback (launch parameter `transport=service`) until older webOS versions (6, 22, 23) are probed too.
  - `<video>`, `<img>` and `<track>` load directly; media elements are not subject to CORS.
- **Device facts** (first test TV, 2026-11-08): webOS 24, Chrome 120, window 1920×1080 at device pixel ratio 2 on a 3840×2160 panel. The JS service runs on Node v16.20.2 there, and `message.sender` is exactly the app ID. The codec matrix and HDR flags are stored in the project memory; the device profile must read them on each TV, never assume them.
  - **The same TV after a firmware update** (probe 2026-11-17: firmware 43.22.72, `sdkVersion` 11.2.0): Chrome 132, window 1920×1080 at device pixel ratio **1**, JS service on Node v20.12.2. Codec matrix and CORS verdict unchanged.
  - A firmware update can change the device pixel ratio, so the panel's resolution comes from the webOS device info (`screenWidth`/`screenHeight`), not from CSS pixels × ratio.
  - **In standby the TV still runs apps, but its media player does not** (2026-12-21): with the screen dark the TV installs and launches apps, answers the inspector and the API, and starts a playback, which then stands still once the player's read-ahead is full (after 50 to 115 s; `paused` stays false, no `waiting`, no error). Nothing the app can read tells the two states apart (`visibilityState` is `visible`, frames are drawn, the power-state Luna call is denied, and a screenshot of the app never holds the video picture). A playback measurement counts only when someone has confirmed that the screen is on.
- **Device identifiers are private:** `com.webos.service.config/getConfigs` with wildcards returns the TV's serial number among ~300 keys. The probe may show it on screen for diagnostics, but app code queries only named keys (e.g. `tv.model.supportHDR`, `tv.config.supportDolbyHDRContents`, `tv.config.supportDolbyTVATMOS`) and never sends device identifiers anywhere.
  - **The connection manager's status holds the network's name and addresses** (TV probe 2026-12-22: `getStatus` answers a Developer Mode app under both service names with `wired.state` and `wifi.state`, and beside them the SSID, the IP addresses, gateway and DNS). App code reads the two states and nothing else from that answer. `navigator.connection.type` is undefined on the TV (only `effectiveType` and `downlink` exist), so the connection manager is the only way to tell Wi-Fi from cable.
  - Since the 2026-11-17 firmware, `getConfigs` refuses wildcards and some named keys (`errorCode` -6, e.g. `tv.model.supportDolbyVisionHDR`), and one refused key fails the whole call. App code therefore asks for each key in a call of its own.
- **JS service code** (if needed) runs on the TV's own Node.js, which is old on older TVs: plain CommonJS JavaScript, ES2019 at most, no optional chaining.
- **`requiredACG`** (ACG permission groups in `appinfo.json`) is mandatory for the Seller Lounge eligibility check from webOS 27 on, and, by LG's guide, enforced for every Luna call once present on webOS 26 (25 and lower ignore it). The test TV does not enforce it for a Developer Mode install (probe 2026-12-20, firmware 43.22.72: an app with an empty list still got every call), so what a store build loses cannot be tested there. Before the first store submission, `appinfo.json` declares every ACG group the app and its JS service use (`[]` if none), and every new Luna call adds its group in the same change. LG's list names `systemconfig.query` for `getSystemInfo`, `application.launcher` for launching another app and `network.query` for `getStatus` of `com.palm.connectionmanager` (the URI in LG's table; the open-source docs name another group for `com.webos.service.connectionmanager`, so the app calls the former), and no group for the config service that answers the HDR flags; the field stays out until it is known what happens to that service. No feature may depend on the config service alone: HDR falls back to the engine's display query when the flag cannot be read.
- **JS service security:** the bundled service may be called by any app on the TV. It only serves our own app (caller check on `message.sender`), only proxies to `/api/v2/`, never to the TV itself or link-local addresses, and never logs headers or bodies.
- **Remote control:**
  - Every interactive element is reachable with the arrow keys and activated with OK.
  - Back (webOS key code 461; `Escape`/`Backspace` in the browser) is defined everywhere.
  - The Magic Remote pointer works too, but is never the only way.
  - While the Magic Remote's cursor shows, OK is the mouse button and sends no key event (TV recording 2026-12-23). A held OK gives `pointerdown`/`mousedown`, a `pointercancel` after 0.9 to 1.6 s, and `pointerup`/`mouseup` at the release, with no `click`; a short press gives the usual `click`. The cursor's show and hide come as key codes 1536 and 1537. A hold under the cursor is therefore timed from `mousedown`.
  - The pointer never scrolls anything, and its hover state comes only from movement (`mousemove`), never from `mouseenter`/`mouseover`: Chromium fires those under a resting cursor whenever the layout under it changes (CI 2026-11-13, top bar; browser, detail page). A key press forgets the pointer.
- **Performance on TV hardware:**
  - Virtualize long rows and grids.
  - Request images at a fitting width (`poster_width`, `backdrop_width`, …): the slot's CSS width, its focus scale included, times the device pixel ratio read at run time (`requestedWidth` in `src/ui/media/cardInfo.ts`). No card draws a full-HD picture: a row of landscape cards with 1920 px backdrops made the main thread wait 118 ms per move for the compositor (TV trace 2026-12-20), so they draw the 300 px one and the hero reads its own.
  - No `backdrop-filter`, no large shadow animations, no layout animations; animate only `transform`/`opacity`.
    - One exception (user decision 2026-12-23): the surface behind the top bar over scrolled content is a blurred glass, on Chromium 120 and newer and on the LG C1 with Chromium 79 (2026-12-29); other engines get a gradient in its place. Measured on the test TV (Chrome 132, a library grid three rows down, the bar sliding in and out): 52 frames per second with the glass, 57 with the gradient it replaces, no long frame added; on the C1, by a contributor, 54 against 58. Another engine gets it only after it was measured there. Nothing else blurs its backdrop, and the glass shows only while the bar is shown over content that is away from its top.
    - Over the video a blur shows nothing at all (TV, 2026-12-26, Chrome 132): the engine accepts `backdrop-filter` on the player's buttons, but the video lies on a plane of its own. For the same reason a look over the video can only be judged by someone in front of the TV: a screenshot shows the overlay over an empty picture.
  - Whatever moves or scales over pictures sits on a permanent compositor layer (`will-change`), e.g. every card's art. A TV at device pixel ratio 2 (the test TV before its 2026-11-17 firmware) rasters at 4K: without the layer, a focus move re-rasters the whole row with its pictures (Home walk on the TV, 2026-11-12: 11 instead of 37 frames per second). The layers stay at device pixel ratio 1 too (the same TV after its firmware update, 2026-12-20: without them the walk down Home's rows runs at 3 instead of 12–23 frames per second).
  - A hidden element that stays mounted (the carousel under the focused card) runs no animation and paints nothing (`visibility: hidden`), or it keeps compositor layers.
  - A held arrow key is paced in the navigation layer (`src/app/nav/arrowPace.ts`), for every screen at once; a screen adds no limit of its own.
  - Rows of cards are never taken down in the frames in which the page slides: the row window (`useRowWindow`) builds at once what the focus needs and trims and builds ahead only when the arrow keys rest.
- **Screen:** The layout is designed for 1920×1080 and scales to 1280×720. Safe area: 5 % margin.

## Silo API rules

- **Only the native API `/api/v2`.** The Jellyfin compatibility API and `/api/v1` are not used.
- **Every API call goes through the generated client.** It is generated with `openapi-typescript` from the pinned specification in `openapi/`, with `npm run generate:api`.
  - Raw `fetch` against API endpoints is forbidden. The only exception is the transport layer itself.
  - If an endpoint is missing from the client, fetch the specification from the server again and regenerate the client. That is a package of its own, not a workaround.
- **Headers on every call:**
  - `X-Silo-Device-Id` (stable per installation), `X-Silo-Device-Name`, `X-Silo-Device-Platform: webos`
  - `X-Silo-Client`, `X-Silo-Client-Version`
  - authenticated calls also `Authorization: Bearer …`, `X-Profile-Id` and, where needed, `X-Profile-Token`
- **Errors** are RFC 9457 problem details.
  - On `401 invalid_token` or `token_refresh_required`, refresh exactly once (single flight: parallel calls wait for the same refresh) and retry exactly once.
  - A refused refresh signs the user out.
  - On 503, keep the tokens and try again later.
- **Media URLs are opaque.** Never build or modify one yourself.
  - When a `<video>` needs the token, append `token=` only to URLs on the Silo server's origin, never to a proxy or transcode-node origin.
- **One outside host: YouTube's pictures for trailer cards** (user decision 2026-12-23). The server gives a trailer only its site and key, no picture and no image proxy, and the web client loads each trailer's still from YouTube. The app does the same: `https://i.ytimg.com/vi/<site_key>/hqdefault.jpg`, built in one place, with the title's backdrop when the picture fails. Nothing else is loaded from outside the user's server, no request to that host carries a token or a header of ours, and the privacy policy names it.
- **Playback only through protocol v3:** `capabilities` → `start` → `progress` (every 10 s, increasing `sequence`) → `DELETE` to stop, `replan` for track and quality changes. The device profile (`client_capabilities`, `client_playback_context`) reports only what the TV really can do.
- **Feature detection, not assumptions:** what the server offers through its capability endpoints (requests, shuffle, watchlist, box sets, AI translation, …) is shown only when the server offers it.

## TV UI rules

- **Like Silo's web app** (user decision 2026-11-11): the app behaves like Silo's web client wherever a TV allows it, so a viewer does not have to relearn anything.
  - Every setting the web app offers a viewer that has a meaning on a TV exists in the app too. It is read from the server and written back on change with the same key and scope. No app-only setting replaces a server setting, and no app rule replaces what a setting decides (e.g. which subtitle starts).
  - A setting without a meaning on a TV (e.g. one that only steers the browser) is left out; it and its reason are listed in `docs/roadmap.md`, as is any other difference a TV forces (remote instead of mouse, no hover scrolling, …).
  - Where Silo's own clients disagree, the web client is the reference.

- **Look:** The app looks like a Silo app. Colours and the three-bar motif may be reused. **Silo's logo, wordmark and icons may not**, except unchanged on a "Connect to Silo" hint.
  - "Silo's icons" means Silo's own artwork: the app icon and the brand marks.
  - UI icons come from [Lucide](https://lucide.dev) (ISC), the open icon set Silo's web player uses, so the same symbol means the same thing in both apps.
  - The player's bar and menus follow the web player's layout as closely as a TV allows (user decision 2026-11-11), scaled to the 20 px text and 75 px targets rule.
- **Name: Chute** (user decision 2026-12-20; the working title was `silo-tv`). Silo's trademark policy does not allow "Silo …", "Silo[word]" or "[word]Silo"; wordplay is allowed, and a chute is where a silo lets its grain out. The description reads "a client for Silo". Repository `Thazzr/chute`, app ID `io.github.thazzr.chute`, JS service `io.github.thazzr.chute.service`; machine identifiers (package name, client header, storage keys) are the lower-case `chute`. The name was checked by web search only (no TV or streaming app of that name; two lapsed US marks); the trademark registers themselves are checked before the first store submission.
- **Text:**
  - UI text exists in German (informal "du") and English.
  - Every key is in both languages, in the file of its group (the first part of the key): `src/i18n/de/<group>.json` and `src/i18n/en/<group>.json`. A new group joins the import list in `src/i18n/messages.ts`; a check fails when it is forgotten.
  - The language follows the TV's language.
- **Focus:** The focused state is always clearly visible and is kept when navigating back: Back lands on the card you came from.
  - A focused button, pill or field has the white fill; a focused card has its ring and grows. **Nothing but a card grows with the focus** (user decision 2026-12-26: the growing was too pronounced beside the web app). The one exception is Play in the player's bar.
  - **The player's bar is the one place with a focus of its own** (user decision 2026-12-26, tuned on the TV; made brighter on 2026-12-27, when the first tint proved too hard to see): its buttons carry a light glass, 35 % white, instead of the white fill, after the web player's. High contrast gives them the white fill and the ring. Before the store submission this is held against LG's rule that every object shows a focus effect.
- **Shapes** (user decision 2026-12-26): whatever triggers or toggles something is a pill; fields and the rows of a list are rounded surfaces (`--radius-control`). A new control takes its shape from the base rule, not from a radius of its own.
- **Nearer to the web app means its look, not its layout** (user decision 2026-12-26, when the player's bar was rebuilt after the web player's: "only the look, not the layout"). No part of a screen is moved, reordered or resized to match the web app without asking first. `docs/design.md` describes the look, and `docs/roadmap.md` → *Where the TV differs from Silo's web app* lists what stays the TV's own.
- **Loading states:** Every loading skeleton matches the layout it replaces (a row skeleton for rows, a grid skeleton for grids).
- **No unexpected failure is invisible** (user decision 2026-12-26; until then a throw while drawing left a blank screen and no trace). The screens sit under an error boundary that offers a way on, and what failed is recorded on the TV, without titles, addresses or tokens.
- **Data** goes through React Query. A `queryFn` throws on errors.

## LG Content Store rules

From LG's app self-checklist, approval process, Back button, Magic Remote and ACG guides (read 2026-11-08). The full checklist is a download in Seller Lounge; re-read it before every submission, because LG rejects outdated checklist forms.

- **Mandatory for QA:**
  - Every navigation key works: Up/Down/Left/Right, OK, Back (461). All apps must support 5-way navigation **and** the Magic Remote pointer; every screen cursor must be operable.
  - Every object provides a selection (focus/hover) effect, "with NO EXCEPTION".
  - Back on the entry page: on webOS 6+ ask whether to exit (our own popup, then `window.close()`); LG's checklist also expects the Home screen on webOS 23–25 – confirm the exact expectation through the Seller Lounge 1:1 Q&A before submitting. Back on other pages goes to the previous page.
  - The filled-in self-checklist with real test results, uploaded with the submission.
- **Recommended, and adopted here:** 1920×1080 layout; clickable targets at least 75×75 px and text at least 20 px at 1080p; a visual cue while loading; the mouse wheel scrolls lists like a mouse; play/pause keys toggle playback.
- **Submission material:** the `.ipk`, images and screenshots, a UX scenario for the testers, the self-checklist, and – because the app needs a server and an account – a reachable demo Silo server with a reviewer account and legally shareable content.
- **Content and privacy:** nothing that facilitates piracy. Live TV is shown only through Silo's own TV API, from tuners and lineups the server's owner has set up; the app takes no playlist or stream address of its own; no credentials or tokens in source or file names; tokens on the TV are stored as protected as the platform allows: sign-ins go through `Platform.openSecretStore()` (one AES-GCM record under a key the app cannot export), and nothing writes a token to the plain `storage`.
- **Approval:** pretest, function test and content test; a failed app comes back with a list of issues. Every update after approval goes through approval again, including new ACG groups.

## Credentials

- **Claude never types passwords, tokens or API keys** into forms, files or commands, and never prints any.
- **Sign-in on the TV:** by code/QR (device login). The user confirms the code on the server's `/activate` page, in a browser that is signed in with the dev account. Otherwise the TV gets whichever account that browser is signed in with.
- **Automated live checks** against the server read their credentials from `.env.local`. The file is git-ignored, only the user fills it, and its content is never shown. Without `.env.local`, live checks are skipped, and that is reported.
- **TV access:** Only the user types the Developer Mode device passphrase (`ares-setup-device`, `ares-novacom --getkey`).

## Testing Rules

- **Every new behaviour gets a test that would fail without it, and tests check behaviour, not how it is built** (user decision 2026-12-26, from a reading of the code against another client's: 17 test files asserted on CSS source text, 94 assertions counted timers, there were 101,000 lines of tests for 43,000 of code, and a change of the font sizes that altered nothing visible broke nine tests).
  - A test stands for something a viewer, the server or another module can notice. It does not assert on CSS source text, on the number of running timers, on a private method, or on a constant against itself.
  - A rule about styles that comes from the platform or the store (text of 20 px, targets of 75 px, no `backdrop-filter`, the compositor layers, nothing newer than Chromium 79) is one check over all stylesheets, not a check per component.
  - A change of look alone gets no unit test. It is shown on the TV, and a pixel test holds it only where a wrong look would break a rule or a flow.
  - A state that an e2e flow or a broader test already shows gets no test of its own.
  - Strict where logic decides something (the playback session, the API layer, navigation, rules that compute), light where a screen puts existing parts together.
  - Existing tests of the kinds named above are replaced or removed when their place is touched, and in the clean-up round in `docs/roadmap.md`. A test goes only when it pins how something is built and the mutation score of the logic it sits in does not fall.
- **Unit and component tests:** Vitest with React Testing Library and jsdom.
  - The API is mocked with MSW.
  - Fixtures are typed against the generated types, so a spec change breaks them.
- **Focus navigation** is tested with keyboard events: arrows, Enter, Back.
- **E2E:** Playwright in Chromium at 1920×1080, loading `dist/index.html` over `file://`, the way the TV loads the app.
  - Operated by keyboard only, like a remote control.
  - Critical flows: sign-in, home, detail page, starting playback, reporting progress.
- **Device test before a release** on the TV, with `main` as it will be released:
  1. install, launch;
  2. walk through the flows the release changes;
  3. check playback with direct play and HLS.

  The result belongs in the body of the release commit.
- **Live checks** against the test server are not built yet. When they come (as `npm run test:live`), they are read-only, except progress and stop of a short test playback.
- **Mutation testing** (StrykerJS, weekly in CI, baseline 77 % on the merged score):
  - **StrykerJS runs in CI only, never locally as part of a package** (user decision 2026-12-26: replacing 65 assertions took a day, nearly all of it local mutation runs, and under load their numbers could not be trusted). The score comes from the weekly run or from a manual run of the workflow; a package's tests are checked by the `mutation-checker`, which breaks the rules the package names.
  - The unit under test is built and called inside each test, never in a `describe` body. Stryker credits a mutant only to code that runs inside a test, so a build at collection time leaves its mutants uncaught even when the tests check the values.
  - A hardening package that targets surviving mutants proves each kill by running the mutant (the mutation-checker's definitions, applied by hand), not by test design alone.
  - A mutant that only a test of how something is built could kill is no reason to write that test: the code is simplified, or the mutant is accepted and named.

## Verification

`tools/verify.ps1` is the full gate. It runs these steps in order:

1. `verify script tests` – its own tests (`tools/verify.Tests.ps1`);
2. `typecheck` – app and tooling configs;
3. `lint` – ESLint and the Prettier check;
4. `unit tests` – Vitest;
5. `build`;
6. `bundle check` – `es-check`, the known CSS gaps of Chromium 79, classic script, relative paths, one JS file, matching versions, the splash picture;
7. `e2e` – Playwright;
8. `package` – `ares-package` as a packaging probe.

A failing step stops nothing, except that a failed `build` skips the three steps that need it. At the end it prints a table with each step's time and result, and it exits non-zero as soon as a result is neither `ok` nor `skipped`. `-Only "<step>"` runs single steps and `-Skip "<step>"` leaves steps out (reported as `skipped`); an unknown name, or both options together, exits 2 before anything runs.

On GitHub the gate runs as parallel jobs (`.github/workflows/gate.yml`): one with every step but `e2e`, eight with a share of the e2e tests each, and one that joins their results into the same table and reports.

Quick checks per package: `npm run typecheck`, `npm run lint`, `npx vitest run <paths>` for the touched area, and `npx playwright test -g "<pattern>"` for the e2e tests it touches (after `npm run build`). The full gate runs on GitHub for every pull request, a release's included, and locally only before a push that no pull request carries (see *Workflow*).
