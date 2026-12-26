<div align="center">

<img src="art/mark-384.png" alt="The Chute mark: a play triangle made of three brush strokes in blue, red and orange" height="160">

# Chute

**A native TV app for [Silo](https://github.com/Silo-Server/silo-server) on LG webOS TVs**<br>
made for the remote control and the couch

[![CI](https://github.com/Thazzr/chute/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Thazzr/chute/actions/workflows/ci.yml)
[![Mutation score](https://img.shields.io/endpoint?url=https%3A%2F%2Fthazzr.github.io%2Fchute%2Fbadge.json)](https://thazzr.github.io/chute/mutation/)
[![Release](https://img.shields.io/github/v/release/Thazzr/chute?label=release)](https://github.com/Thazzr/chute/releases/latest)
[![License: MPL-2.0](https://img.shields.io/badge/license-MPL--2.0-blue.svg)](LICENSE)
![Platform: LG webOS 6+](https://img.shields.io/badge/platform-LG%20webOS%206%2B-a50034.svg)
![Status: in development](https://img.shields.io/badge/status-in%20development-orange.svg)

</div>

![The Home screen: a hero with the title, its synopsis and Play, and the Continue Watching row below it](docs/screenshots/home.webp)

> [!NOTE]
> Not an official Silo project. "Silo" is a trademark of Silo Media L.L.C.; this app is an independent client for Silo.

A chute is where a silo lets its grain out. This one brings what is on your Silo server to the TV.

## What it does

It works with any Silo server (API v2): you enter the server's address on the TV, nothing is built in.

| Area | What you get |
|---|---|
| **Sign-in from the couch** | a code or QR code you confirm on your phone, or a password with the on-screen keyboard; several servers, each with its own sign-in |
| **Profiles** | a picker with avatars, PIN-protected and kids profiles, creating a profile, and how the app picks the profile at launch |
| **Home** | the rows your server's home page is built from (Continue Watching, Next Up, Recently Added and the rest), with a hero |
| **Movies and Series** | recommended rows, collections, and a browse grid with sort, filters (genre, decade, content rating, watch state) and a letter rail |
| **Detail pages** | laid out like Silo's web app: title art, ratings, quality badges, season and episode pages of their own, cast and crew, similar titles, box sets, and person pages with filmography; mark watched, favourite, rate and add to the watchlist; pick the version, audio and subtitles before playing |
| **Search** | results while you type: box sets, people, movies, series and episodes; the keyboard has ä, ö, ü and ß |
| **Your Stuff** | your favourites, your watchlist and your history as three views of one tab, with the web app's sorts and its type filter; the sort of the favourites and of the watchlist is saved for your profile, as in the web app |
| **Card actions** | hold OK on a title's card for its menu: play or resume at once, play from the beginning, mark watched, favourite, watchlist, not interested, and take a title out of Continue Watching, Next Up or a list, with Undo where the web app has it; under the Magic Remote's pointer a card shows a play disc |
| **Playback** | Silo's playback protocol v3: direct play, and HLS remux and transcode through hls.js; resume and start over, with an optional rewind on resume |
| **The player** | the layout of Silo's web player: a scrubber with buffer, trickplay previews, chapters and coloured intro, recap and credits; skips by your profile's steps; skip intro, recap and credits; previous and next episode; audio and subtitle menus that remember your pick per series or movie, with a subtitle delay; a quality menu that respects your bitrate limit; an Info panel; subtitles in your profile's appearance, set in the web app's dialog with a live preview |
| **Up Next** | an end screen with the episode still playing in a mini player, the next episode and what you are watching elsewhere; your profile's "Show Next Up" decides when it comes, and auto-play whether the next episode starts by itself |
| **Extras** | Trailers & More (a YouTube trailer shows its still from YouTube, the one picture the app loads from outside your server, and opens in the TV's YouTube app), theme music, spoiler protection for unwatched episodes, AI translation of descriptions, each when your profile and server turn it on |
| **Settings like the web app** | your profile's settings on the TV, in the web app's sections: playback (quality, a maximum bitrate, lower quality when buffering, skipping intros, recaps and credits, Next Up and auto-play, the jump intervals), languages and subtitles, appearance (title art, theme music, spoilers, badges, date and time), Home and the libraries shown, and a connection speed test; a change applies to the profile on all devices, as in the web app |
| **From Silo's dashboard** | a message an administrator sends shows on the TV while something plays, and the dashboard can pause, resume, seek and stop the playback |
| **Made for the remote** | arrows, OK and Back everywhere, the Magic Remote pointer and wheel, and focus that comes back to where you were; a top bar with the time of day that steps aside while you browse; a start screen from the first moment, and pages you have seen open again at once |
| **Your server's look** | its name, logo, sign-in background and accent colour |
| **German and English** | following the TV's language, or the language set for the profile |
| **Careful with your sign-in** | the access token stays in memory, the sign-in is stored encrypted on the TV, and HLS and subtitles send the token in a header instead of the URL |

## Screenshots

| | |
|---|---|
| ![Home with the focus on a card in a row: the title's art, its details and the row of posters](docs/screenshots/home-row.webp) | ![The library grid with the view switch, the number of titles, Sort, Filter and the letter rail](docs/screenshots/browse.webp) |
| **Home**: the focused card fills the stage | **Library** with sort, filters and a letter rail |
| ![A movie's page with title art, badges, rating, synopsis, Play and the audio and subtitle choices](docs/screenshots/movie-detail.webp) | ![A series' page with title art, rating, synopsis, Resume and the first episodes](docs/screenshots/series-detail.webp) |
| **Movie page**: title art, ratings, audio and subtitles | **Series page**: resume where you stopped |
| ![The episodes of a season and the Cast & Crew row below them](docs/screenshots/episodes.webp) | ![Search with the on-screen keyboard and results while typing](docs/screenshots/search.webp) |
| **Episodes** and Cast & Crew | **Search** with an on-screen keyboard for the remote |
| ![The start screen: the mark of three brush strokes, the name Chute and a painted stroke in blue, red and orange under it](docs/screenshots/start.webp) | ![The player: the picture with the title, the timeline, skip back and forward, pause, quality and info](docs/screenshots/player.webp) |
| **Start screen**: a stroke is painted while the app loads | **Player** after Silo's web player |

<sub>Taken at 1920×1080 against Silo's public demo server; the start screen shows before any server is contacted. Posters, stills and logos belong to their rights holders and are not covered by this project's license.</sub>

## Test results

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://thazzr.github.io/chute/status/test-results-dark.svg">
  <img alt="Test results of the latest CI run on main: the gate's steps, unit and end-to-end test counts, code coverage and the mutation score" src="https://thazzr.github.io/chute/status/test-results-light.svg">
</picture>

This card updates itself after every CI run on `main` and every weekly mutation run:

- **CI** runs the full gate on every push to `main` and on every pull request: types, lint, unit and component tests, the webOS bundle check, end-to-end tests in a browser driven like a remote, and packaging. → [CI runs](https://github.com/Thazzr/chute/actions/workflows/ci.yml)
- **Mutation testing** changes the code in thousands of small ways and counts how many of these changes the tests catch. A run below the 77 % baseline fails. → [Mutation report](https://thazzr.github.io/chute/mutation/)
- **On a real TV:** every phase ends with a test of its flows, with direct play and HLS.

What each check does, and how to run it yourself: [Tests and quality checks](docs/development.md#tests-and-quality-checks).

## Status

Early development, before 1.0: the [releases](https://github.com/Thazzr/chute/releases) can be installed in Developer Mode, and things may still change between them. v0.5.0 was the first release under the name Chute; the earlier ones carried the working title `silo-tv`. v0.6.1 added the player's control channel: a message an administrator sends from Silo's dashboard shows on the TV, and the dashboard can pause, resume and stop the playback. v0.7.0 adds your profile's settings in the web app's sections, with a connection speed test. v0.8.0 ends an episode or a film the way the web app does, gives every trailer its own still and keeps the focus where a dialog left it. v0.9.0 adds the card actions on a held OK and "Your Stuff" with your favourites, your watchlist and your history. The goal is a listing in the LG Content Store.

| Phase | Scope | State |
|---|---|---|
| 0 · Feasibility | build for webOS, CORS, API client, code sign-in, a first playback | ✅ on the TV (webOS 24 and 26); webOS 6 itself not yet tested on hardware |
| 1 · Foundation | servers, sign-in, profiles, app shell, TV navigation | 🟨 on the TV (all flows, 2026-11-11); loading, empty and error states still to finish |
| 2 · Browse | home, libraries, detail pages, search, person pages, extras | 🟨 mostly on the TV; the detail pages after Silo's web app and the featured hero are built and partly checked there; AI translation still to check |
| 3 · Player | playback, the overlay after Silo's web player, skips, quality, audio and subtitles, Up Next and the end screen | 🟨 released in v0.4.0; on the TV (2026-11-13): direct play with seeking, HLS, auto-play and the end screen; HDR titles still to check |
| Hardening | an encrypted sign-in, HDR detection that does not hang on one TV service, measured start times | 🟨 mostly released in v0.5.0: the sign-in is encrypted, the HDR fallback is built, and launch, opening a title, the start of playback and seeking are measured on the TV and held against budgets; the start of HLS and the store permissions are open |
| 4 · Personal | profile settings, the player's control channel, For You, calendar, watchlist, requests, shuffle, subtitle search, card actions on a held OK | 🟨 in progress; in v0.10.0, looked at on the TV (2026-12-26): For You, the calendar, shuffle, the subtitle search, "Watch Tonight", text size, weight, contrast and less motion, and a design round that brings the look nearer to Silo's web app; requests follow in a round of their own; in v0.9.0: the card actions on a held OK and "Your Stuff" with favourites, watchlist and history (on the TV, 2026-12-23); in v0.7.0: every settings section (playback, languages and subtitles, appearance, Home and libraries, connection, this TV; walked on the TV, 2026-12-22, what the playback settings do to a running title still to check); in v0.6.1: the control channel (on the TV, 2026-12-21); the pages are planned |
| 5 · Extras | Watch Party, notifications, music and audiobooks, a screensaver, diagnostics | ⬜ planned |
| 6 · Samsung Tizen | the same app for Samsung TVs | ⬜ after the LG release |

Every feature and its state: [roadmap](docs/roadmap.md).

## Try it on your TV

It is not in the LG Content Store yet. It is developed and tested on a 2024 LG TV (webOS 24 and 26); it is compiled for TVs from 2021 on (webOS 6), but its layout is not adapted to their older browser engines yet, and they are untested. You can install it in Developer Mode, from the file of a [release](https://github.com/Thazzr/chute/releases/latest), with a desktop program and no command line. You need a Silo server.

→ **[Install Chute on your LG TV](docs/install.md)**, step by step

## How it is built

- It talks only to Silo's native `/api/v2`, through a client generated from Silo's OpenAPI specification.
- It is written from scratch against Silo's documentation. No code is taken from Silo's repositories.
- It is built for the TV's old browser engine: React and TypeScript, compiled for Chromium 79 (webOS 6) into one classic script.
- Direct play uses the TV's own video element; HLS plays through [hls.js](https://github.com/video-dev/hls.js).
- Everything webOS-specific sits behind one platform adapter, so a Samsung Tizen port adds an adapter instead of touching the app.
- It is written with heavy AI assistance (Claude Code): one session plans and reviews, a subagent implements each package, and every change passes the full gate.

| Area | Choice |
|---|---|
| UI | React, Vite, TanStack Query, [Norigin spatial navigation](https://github.com/NoriginMedia/Norigin-Spatial-Navigation) for the remote |
| Playback | `<video>` and hls.js over Media Source Extensions; Silo playback protocol v3 |
| Tests | Vitest, React Testing Library, MSW, Playwright, StrykerJS |
| TV tooling | `@webos-tools/cli` |

## Documentation

| Document | What is in it |
|---|---|
| [Install on your TV](docs/install.md) | Developer Mode and installing a release without a command line, keeping it running, updates |
| [Development and deployment](docs/development.md) | setup, commands, running in the browser, installing from source, diagnostics, tests and CI |
| [Roadmap](docs/roadmap.md) | every feature by phase, with its state |
| [Design](docs/design.md) | colours, type, layout and focus rules |
| [Changelog](CHANGELOG.md) | generated from the commit history |
| [`CLAUDE.md`](CLAUDE.md) | the house rules for every change |
| [Tools](tools/README.md) | the gate, CI and mutation tooling |

## Contributing

Issues, ideas and pull requests are welcome. Reports from webOS versions other than the test TV's are especially useful. How to report and how to contribute: [`CONTRIBUTING.md`](CONTRIBUTING.md). Security problems go to a [private report](SECURITY.md), never into a public issue. Everyone follows the [code of conduct](CODE_OF_CONDUCT.md); what the app does for accessibility is in [`ACCESSIBILITY.md`](ACCESSIBILITY.md).

## License

[Mozilla Public License 2.0](LICENSE) (`MPL-2.0`). Anyone may use, change and share the app, also through app stores. Whoever shares a modified version must publish the source code of the files they changed under the same license; files of their own may carry another license.

This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
