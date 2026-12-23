---
name: tv
description: Look at, drive, measure or deploy to the LG test TV. Use it whenever a task needs the running app on the TV - reading its state, walking through screens with keys, recording what the remote sends, taking a screenshot, measuring, or installing a build (a commit, or uncommitted patches).
---

# The test TV

Run everything from the repository root. The device is addressed by its `ares` name (`tv`, or `WEBOS_DEVICE`).

## Commands

Write a page expression into a file outside the repository or under `out/`, then evaluate it in the running app:

```bash
echo 'tv.state()' > out/state.js
npm run tv:run -- out/state.js
```

- It prints the value (strings as they are, anything else as JSON) and exits non-zero on an error or a rejected promise.
- `--shot out/now.png` saves a screenshot afterwards. A screenshot never holds the video picture.
- `--timeout <ms>` is for walks longer than a minute, `--device <name>` for another TV, `--no-helpers` leaves out `tv`.
- Connecting starts the app when it is not running.

A walk is an async function that returns what it saw:

```js
(async function () {
  const log = [];
  await tv.toHome();
  await tv.tapUntil('down', () => tv.focused(/^card:/), 6);
  log.push(tv.state());
  await tv.tap('enter');
  await tv.waitFor(() => tv.has('detail'));
  log.push(tv.state());
  return log;
})();
```

Deploy the checkout as it is, or a commit with patches on top (from a temporary worktree, so work in the checkout can go on):

```bash
npm run tv:deploy
npm run tv:deploy:snapshot -- --ref HEAD --patch out/change.patch
```

Measure: `npm run tv:times` (loading times), `npm run tv:measure` (frames), `npm run tv:profile` (CPU profile). The head of each script in `scripts/` explains its options.

## Helpers (`scripts/tv-page-helpers.js`)

- Keys: `tap(name, waitMs)`, `hold(name, ms)`, `tapUntil(name, condition, max)`, `toHome()`. Names: `left up right down enter back`.
- Waiting: `waitFor(condition, timeoutMs)`, `sleep(ms)`.
- Reading: `state()`, `screens()`, `focusKey()` (ids masked), `focused(keyOrPattern)`, `has(testId)`, `maskKey(key)`.
- Events of the real remote: evaluate `tv.recordOn()`, let the user press, evaluate `tv.recordRead()`, then `tv.recordOff()`.

## Rules

- Only the user runs `ares-setup-device` and `ares-novacom`; they need the device passphrase. Never address the TV by its network address.
- Never deploy over an open player. `tv:deploy:snapshot` checks this itself, at the start and again before it installs; before `tv:deploy`, read `tv.screens()`. Do not use `--force` to get around it unless the user says so. Any other deploy needs no asking.
- Do not press keys while the user operates the TV.
- Before a playback measurement, have someone confirm that the screen is on. A dark TV runs apps, but its media player stalls.
- Print only screen names, masked keys, counts and numbers, never titles, names, addresses or tokens. Never list network requests unfiltered: stream URLs carry a signed query.
- Never record events while a PIN, a password or a search is being entered: the arrow and OK presses on an on-screen keyboard tell what was typed.
- Put back whatever a walk changes on the server (a setting, a watched state, a list). Never call an admin endpoint.
- Keep screenshots under `out/` or outside the repository. Pictures of the app in the repository come only from Silo's public demo server.
