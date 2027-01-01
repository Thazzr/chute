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
![Status: in development](https://img.shields.io/badge/status-in%20development-orange.svg)<br>
[![User guide](https://img.shields.io/badge/user%20guide-online-2ea44f.svg)](https://thazzr.github.io/chute/)
[![Available on Awesome webOS](https://img.shields.io/badge/available%20on-Awesome%20webOS-fc60a8.svg?logo=awesomelists&logoColor=white)](https://tolgakurtuluss.github.io/awesome-webos/)

</div>

![The Home screen: a hero with the title, its synopsis and Play, and the Continue Watching row below it](docs/screenshots/home.webp)

> [!NOTE]
> Not an official Silo project. "Silo" is a trademark of Silo Media L.L.C.; this app is an independent client for Silo.

A chute is where a silo lets its grain out. This one brings what is on your Silo server to the TV.

## Before you install it

**Which TVs it runs on**

| webOS | State |
|---|---|
| 24 and 26 | developed and tested here, on the maintainer's own LG TV; webOS 26 also by a contributor on an LG C2 |
| 6 | tested by a contributor on an LG C1 (webOS 6.5.3), Dolby Vision included; some screens may not look right yet |
| 22 and 23 | nobody has reported a test yet; [yours would help](https://thazzr.github.io/chute/contribute/testing-on-your-tv) |

**Where your data goes**

- The app talks to the Silo server whose address you enter, and to streaming addresses that server hands out.
- There are two exceptions, both for pictures your server does not have: a YouTube trailer's still comes from YouTube's picture host, and the pictures of titles that are not in your library come from TMDB's. These hosts therefore see your IP address, as with any picture on the web. The app sends no sign-in and no title along.
- No analytics, no advertising, no crash reports sent anywhere, no account with this project.
- Your sign-in stays on the TV, encrypted where the TV's browser engine offers it. Signing out or removing the server deletes it.

**What it cannot do yet**

- Watch Party, and music and audiobooks are missing. Requests have no search of their own yet, and which series notify you is set in Silo's web app. Silo's admin area is not planned.
- Known faults are public: [open bugs](https://github.com/Thazzr/chute/issues?q=is%3Aissue+is%3Aopen+label%3Abug).

**Who makes it, and how**

- [@Thazzr](https://github.com/Thazzr) maintains it, with [contributors](https://github.com/Thazzr/chute/graphs/contributors) who build and test on their own TVs. Who decides what is written down in [`MAINTAINERS.md`](MAINTAINERS.md).
- Claude Code, an AI coding agent, wrote most of the code. The maintainer decides what is built and how it behaves, reads the code and tests it on a real TV.
- Every pull request has to pass the full gate before it is merged, and `main` is walked through on a TV before a release.
- Each release is built by GitHub from the tagged source, with a SHA-256 checksum beside the file. You can also [build it yourself](docs/development.md#install-it-on-a-tv).

## What it does

It works with any Silo server (API v2): you enter the server's address on the TV, nothing is built in.

| Area | What you get |
|---|---|
| **Sign-in from the couch** | a code or QR code you confirm on your phone, or a password with the on-screen keyboard; several servers, each with its own sign-in |
| **Profiles** | a picker with avatars, PIN-protected and kids profiles (a four-digit PIN opens the profile with its last digit), creating a profile, and how the app picks the profile at launch |
| **Home** | the rows your server's home page is built from (Continue Watching, Next Up, Recently Added and the rest), with a hero |
| **Movies and Series** | recommended rows, collections, and a browse grid with sort, filters (genre, decade, content rating, watch state) and a letter rail |
| **Detail pages** | laid out like Silo's web app: title art, ratings, quality badges, season and episode pages of their own, cast and crew, similar titles, box sets, the collections a title is in, and person pages with filmography; mark watched, favourite, rate and add to the watchlist; pick the version, audio and subtitles before playing |
| **Search** | results while you type: box sets, people, movies, series and episodes; the keyboard has ä, ö, ü and ß |
| **Live TV** | a guide to your server's TV channels: what runs now and what comes next, along a time line or channel by channel, with a search, filters and favourites; OK plays a channel, with the channel keys, a list of channels, pausing and the way back to live |
| **Requests** | on a server that takes them: rows of movies and series your library does not have, each title with a page of its own; ask for a movie or for the seasons you want, see how far each request of your account is, and take it back while it waits |
| **Notifications** | new episodes, titles from your watchlist that arrived and what became of a request, with the number of unread ones in the menu |
| **Your Stuff** | your favourites, your watchlist and your history, picked in the menu of one tab, with the web app's sorts and its type filter; the sort of the favourites and of the watchlist is saved for your profile, as in the web app |
| **Card actions** | hold OK on a title's card for its menu: play or resume at once, play from the beginning, mark watched, favourite, watchlist, not interested, and take a title out of Continue Watching, Next Up or a list, with Undo where the web app has it; under the Magic Remote's pointer a card shows a play disc |
| **Playback** | Silo's playback protocol v3: direct play, and HLS remux and transcode through hls.js; resume and start over, with an optional rewind on resume |
| **The player** | the layout of Silo's web player: a scrubber with buffer, trickplay previews, chapters and coloured intro, recap and credits; skips by your profile's steps; skip intro and recap, and go from the credits straight to the next episode; previous and next episode; audio and subtitle menus that remember your pick per series or movie, with a subtitle delay; a quality menu that respects your bitrate limit; an Info panel; while it is paused, what you are watching, with the description and the cast; subtitles in your profile's appearance, set in the web app's dialog with a live preview |
| **Up Next** | an end screen with the episode still playing in a mini player, the next episode, a count to its start as this one ends, and what you are watching elsewhere; your profile's "Show Next Up" decides when it comes, and auto-play whether the next episode starts by itself |
| **Extras** | Trailers & More (a YouTube trailer shows its still from YouTube and opens in the TV's YouTube app), theme music, spoiler protection for unwatched episodes, AI translation of descriptions, each when your profile and server turn it on |
| **Settings like the web app** | your profile's settings on the TV, in the web app's sections: playback (quality, a maximum bitrate, lower quality when buffering, skipping intros, recaps and credits, Next Up and auto-play, the jump intervals), languages and subtitles, appearance (title art, theme music, spoilers, badges, date and time), Home and the libraries shown, and a connection speed test; a change applies to the profile on all devices, as in the web app |
| **From Silo's dashboard** | a message an administrator sends shows on the TV while something plays, and the dashboard can pause, resume, seek and stop the playback |
| **Made for the remote** | arrows, OK and Back everywhere, the Magic Remote pointer and wheel, with arrows on long rows for the pointer, and focus that comes back to where you were; a top bar with the time of day that steps aside while you browse; a start screen from the first moment, and pages you have seen open again at once |
| **Your server's look** | its name, logo, sign-in background and accent colour |
| **German and English** | following the TV's language, or the language set for the profile |
| **Careful with your sign-in** | the access token stays in memory, the sign-in is stored encrypted on the TV, HLS and subtitles send the token in a header instead of the URL, and the app tells you when the address you enter is not encrypted |
| **When something goes wrong** | a QR code that opens the report form on your phone with the app's version and your TV filled in, and a list of the last unexpected errors; neither holds a title, a server address or a token |

## Screenshots

| | |
|---|---|
| ![Home with the focus on a card in a row: the title's art, its details and the row of posters](docs/screenshots/home-row.webp) | ![The library grid with the view switch, the number of titles, Sort, Filter and the letter rail](docs/screenshots/browse.webp) |
| **Home**: the focused card fills the stage | **Library** with sort, filters and a letter rail |
| ![A movie's page with title art, badges, rating, synopsis, Play and the audio and subtitle choices](docs/screenshots/movie-detail.webp) | ![A series' page with title art, rating, synopsis, Resume and the first episodes](docs/screenshots/series-detail.webp) |
| **Movie page**: title art, ratings, audio and subtitles | **Series page**: resume where you stopped |
| ![The episodes of a season and the Cast & Crew row below them](docs/screenshots/episodes.webp) | ![Search with the on-screen keyboard and results while typing](docs/screenshots/search.webp) |
| **Episodes** and Cast & Crew | **Search** with an on-screen keyboard for the remote |
| ![The player with its episode list open: the season, the episodes with their stills and the one that plays](docs/screenshots/player-episodes.webp) | ![For You: the Watch Tonight button, a row of highly rated titles and the recently added ones](docs/screenshots/for-you.webp) |
| **Episode list** in the player | **For You** with Watch Tonight |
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
- **On a real TV:** before a release the app is installed on an LG TV and the changed flows are walked through, with direct play and HLS.

What each check does, and how to run it yourself: [Tests and quality checks](docs/development.md#tests-and-quality-checks).

## Status

Before 1.0 and in active development. It can be used every day for movies and series, and things may still change between [releases](https://github.com/Thazzr/chute/releases). What changed in each one is in the [changelog](CHANGELOG.md).

| Area | State |
|---|---|
| Sign-in, profiles, several servers | ✅ released |
| Home, libraries, detail pages, search, personal lists, calendar | ✅ released |
| Player: direct play, HLS, subtitles, skips, Up Next, HDR10 and Dolby Vision | ✅ released |
| Your profile's settings | 🟨 most of them; the rest is listed in [#154](https://github.com/Thazzr/chute/issues/154) |
| Live TV | ✅ released: the guide and watching a channel, from a contributor ([#92](https://github.com/Thazzr/chute/issues/92)) |
| Requests | 🟨 asking for a title and following your requests; the search comes next ([#147](https://github.com/Thazzr/chute/issues/147)) |
| Notifications | 🟨 the list and the number of unread ones; muting a series comes next ([#150](https://github.com/Thazzr/chute/issues/150)) |
| Watch Party, music and audiobooks | ⬜ planned |
| [Awesome App Store](https://tolgakurtuluss.github.io/awesome-webos/#io.github.thazzr.chute), a community store for LG TVs | ✅ listed since 2026-12-30 |
| LG Content Store | ⬜ the goal, not submitted yet |
| Samsung TVs (Tizen) | ⬜ a first draft, not run on a TV yet |

Every feature and its state: [roadmap](docs/roadmap.md).

## Try it on your TV

Chute is in its first app store: the **[Awesome App Store](https://tolgakurtuluss.github.io/awesome-webos/#io.github.thazzr.chute)**, a community store for LG TVs. You put the store on the TV once, with a free desktop program and no command line, and from then on you install and update Chute on the TV itself. The file of a [release](https://github.com/Thazzr/chute/releases/latest) works without the store.

You need a Silo server, an LG TV from 2021 or later, and LG's Developer Mode: it is not in the LG Content Store yet.

→ **[Install Chute on your LG TV](docs/install.md)**, step by step

## How it is built

- It talks only to Silo's native `/api/v2`, through a client generated from Silo's OpenAPI specification.
- It is written from scratch against Silo's documentation. No code is taken from Silo's repositories.
- It is built for the TV's old browser engine: React and TypeScript, compiled for Chromium 79 (webOS 6) into one classic script.
- Direct play uses the TV's own video element; HLS plays through [hls.js](https://github.com/video-dev/hls.js).
- Everything webOS-specific sits behind one platform adapter, so a Samsung Tizen port adds an adapter instead of touching the app.

| Area | Choice |
|---|---|
| UI | React, Vite, TanStack Query, [Norigin spatial navigation](https://github.com/NoriginMedia/Norigin-Spatial-Navigation) for the remote |
| Playback | `<video>` and hls.js over Media Source Extensions; Silo playback protocol v3 |
| Tests | Vitest, React Testing Library, MSW, Playwright, StrykerJS |
| TV tooling | `@webos-tools/cli` |

## Documentation

| Document | What is in it |
|---|---|
| [User guide](https://thazzr.github.io/chute/) | the app screen by screen, help when something does not play, and how to contribute |
| [Install on your TV](docs/install.md) | Developer Mode, installing from the Awesome App Store or from a file without a command line, keeping it running, updates |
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

The TMDB logo in the app's settings belongs to TMDB and is not covered by this license. Chute uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.

This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/.
