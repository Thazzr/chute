# Roadmap and features

Goal: the LG TV app should offer everything the Silo web client offers a viewer. The list is derived from the Silo web client (`silo-server/web/src/pages`) and the specification of the official Roku client (`silo-roku/docs/spec.md`, section 3). What the server offers only optionally is shown only when the server reports it through its capabilities.

Status: ⬜ planned · 🟨 built and tested in the browser, not yet checked on the TV · ✅ done and checked on the TV (or, for repository items, done) · ❌ dropped, with the reason

## Where the project stands (2026-12-21)

- **Released:** v0.6.1 (v0.6.0 was tagged but never published: its release run found the timing fault in the settings screen that v0.6.1 fixes). Phases 0 to 3 are in daily use on the test TV (webOS 24 and 26): servers, sign-in and profiles, Home, the libraries, detail pages and search, and the player after Silo's web player.
- **In progress, Phase 4:** the settings screen has its two panes and the first part of the Playback section, and the player holds Silo's control channel (an administrator's message on the screen, pause, resume, seek and stop from the dashboard).
- **Next, in this order:** the rest of the profile settings (Playback's second part, Language & Subtitles, Appearance, Home & Libraries, Connection, This TV); then watchlist, favourites and history with the card actions on a held OK; then For You, the calendar, shuffle, subtitle search, requests and the clock.
- **Open from the hardening:** the start time of HLS, the store permissions (`requiredACG`), and the Browse layout at 1280×720.
- **After that:** Phase 5 (extras), the LG Content Store submission, and the Samsung port.

A 🟨 below means the browser tests cover it and nobody has yet walked through that item on the TV on purpose; much of what is marked so in Phases 1 to 3 is nevertheless used on the TV every day.

## Phase 0 – Feasibility (target v0.1.0)

Answers the platform questions before any real UI is built. Looks do not matter yet.

- ✅ Project scaffold: Vite, React, TypeScript, ESLint/Prettier, Vitest, Playwright, i18n basics
- ✅ Tooling: `tools/verify.ps1` with self-tests, `tools/update-changelog.ps1`, webOS CLI
- 🟨 Build for webOS 6: one classic script, Chromium 79 syntax, polyfills; `appinfo.json`, placeholder icons (runs on webOS 24 and 26; webOS 6 not tested on hardware, and the styles are not safe for Chromium 79, see *Later – older TVs*)
- ✅ Install and launch the app on the TV (webOS 24, 2026-11-08)
- ✅ CORS test on the TV: webOS does not enforce CORS for the packaged app, so the app talks to Silo directly; the JS service works as a fallback (Node v16 on webOS 24)
- ✅ Generated API client from Silo's OpenAPI, transport layer, required headers, token refresh
- ✅ Check a server address (`/system/info`, `api_major == 2`)
- ✅ Sign-in by code/QR (device login)
- ✅ One title through playback protocol v3: direct play and HLS, progress every 10 s, stop (TV 2026-11-10 on webOS 26: MKV direct play, HLS remux and transcode through hls.js)
- ✅ Device profile probe: which codecs, containers and HDR formats the TV really supports (probed on webOS 24: H.264, HEVC Main10, VP9, AV1, Dolby Vision 5/8, DTS, E-AC-3); the player builds Silo's device profile from it on every TV (Phase 3)
- ✅ Diagnostics overlay with plan, route and player state, without secrets (replaced in Phase 3 by the player's Info panel)

## Phase 1 – Foundation: server, account, profiles, shell (target v0.2.0)

- ✅ Platform adapter: everything webOS-specific (Luna calls, device info, key codes, exit, launch parameters, secure storage, the player engine) behind one `Platform` interface with a webOS and a browser implementation, so a Samsung Tizen port (Phase 6) adds an adapter instead of touching the app (runs on webOS 24 and 26)
- ✅ Save several servers and switch between them; each keeps its sign-in (TV 2026-11-11)
- ✅ Sign in by code/QR (offered first) and by password with an on-screen keyboard; sign out (TV 2026-11-09)
- ✅ Profiles: picker, PIN, child profiles, create a profile (TV 2026-11-10); the PIN entry is centred like the picker and its delete key is a backspace icon
- 🟨 A profile whose PIN proof the server no longer accepts (its PIN changed or was set elsewhere, the login ended) is locked again and the picker shows, as in the web app
- ✅ Profile at launch: automatic, every time, after 1 hour, after 12 hours (TV 2026-11-11)
- ✅ Switch profile and server (the profile switch on the TV 2026-11-09, both 2026-11-11)
- ✅ App shell with a top bar: Home, Movies, Series, For You, Calendar, Search, avatar menu; For You and Calendar show "Coming soon" until Phase 4 fills them (TV 2026-11-09)
- 🟨 The top bar floats over the content (user decision 2026-11-12): no band, the hero picture reaches the top edge, a gradient keeps the tabs readable (4.5:1 over white); the bar leaves with the content when it scrolls or goes into its rows and comes back at the top, on key focus, or with the pointer in the top edge
- ✅ Focus navigation with arrows, OK and Back; focus memory; Magic Remote pointer; exit popup on the entry screen (TV 2026-11-09)
- ✅ Server branding from `GET /api/v2/theme/branding`: the server's name, its mark (icon) in the server list and top bar, its wordmark on the sign-in and server screens, its sign-in background and subtitle, and its accent colour for highlights (only when it stays readable on the dark UI; otherwise the default). The app's own launcher icon stays fixed, because webOS reads it from the package (TV 2026-11-11)
- 🟨 Loading, empty and error states
- ✅ German and English: following the TV's language (German when the TV is German, otherwise English) (TV 2026-11-10). The choice the app's settings kept on the TV until 2026-12-22 is now the profile's language, see Phase 4
- ✅ Start screen (user decision 2026-12-20; checked on the TV by the user, 2026-12-21): while the app loads, webOS shows `splash.png` (the mark and the name on black), and the app's own HTML shows the same picture with a stroke painted under the name again and again from its first paint until the first screen replaces it, so the screen is never blank in between. On the TV the hand-over from the picture to the moving cue and on to the first screen is seamless (user, 2026-12-20, webOS firmware 43.22.72, with the earlier bar), and the painted stroke looks right there (user, 2026-12-21). Since then the loop paints first instead of starting with the whole stroke (user finding on the TV, 2026-12-21), and the stroke is painted cleanly there (user, 2026-12-21). With a stored sign-in the start screen stays until Home's shell is there, so the profile screen's loading rows no longer flash in between (user finding and check on the TV, 2026-12-21: "starts perfectly and as expected"). Still to check there: whether webOS draws the app icon over the picture

## Phase 2 – Browse (target v0.3.0)

- ✅ Home built from the server's home sections: Continue Watching, Next Up, Recently Added and every other row the admin configures (TV 2026-11-09)
- 🟨 Rows and cards as in Silo's web app: wide cards for Continue Watching and Next Up with the episode and time-left lines under them, posters with the title and the year ("1997 SERIE") in every other row, the web's sizes; the focused row stays inside the safe area
- 🟨 A card a row above already shows is dropped from a lower row, for the section types the server's recipe catalogue marks (`avoid_duplicates`), as the web app does; on Home and in the library's Recommended view
- 🟨 Row titles in the viewer's language: the server's built-in sections carry a title key, which the app shows in German as the web app does ("Diese Woche im Trend"); a title an admin typed shows as typed
- 🟨 Rows of at most 20 cards plus an "Explore all" card that opens the full, paged page
- 🟨 Library tabs for Movies and Series (the browse grid with its filters checked on the TV, 2026-11-09):
  - one header row like the web app's (user decision 2026-12-20): the views as a segmented switch at the left and, in Browse, the number of titles, Sort and Filter at the right; over the Recommended hero the scrim fades from the top of the screen, so no edge shows under the top bar
  - the header leaves with the top bar in every view and the posters use its place (user decision 2026-12-20: once the view is chosen, going down is for choosing a title); it is back at the top, where Sort and Filter are, or with the pointer at the top edge. Seen on the TV in Recommended and in Browse (2026-12-20)
  - Recommended rows
  - Browse grid with sort, filters (genre, decade, content rating, and watch state – unwatched, watched, in progress – when a silent probe shows the server accepts its rules) and an alphabet rail
  - Collections
- ✅ Tabs and pills switch only on OK or a pointer click, never on focus or hover (TV 2026-11-09, again 2026-11-11)
- ✅ Search with an on-screen keyboard of our own (TV 2026-11-09) (ä ö ü ß, results while typing): matching box sets first, then people (when the server offers them), then movies, series and episodes (episodes when the server offers them), filtered by All, Movies or Series
- ✅ Movie detail page: hero, description, credit line, external ratings, quality badges (TV 2026-11-09)
- ✅ Series detail page with seasons and episodes, cast, recommendations (TV 2026-11-09)
- 🟨 Detail pages like Silo's web app (user decisions 2026-11-11, after measuring the web pages as a viewer). Order: after the player redesign; the missing API paths (watched, favorites, watchlist, ratings, not interested) come first in a package of their own:
  - 🟨 their own season and episode pages, as in the web app; OK on a season or episode card opens its page (also on Home, in search and in the library; Continue Watching and Next Up still play at once), and the remote's Play key plays from the card
  - 🟨 the hero of movie and series pages: poster (not on episode pages), the kicker line ("Series · AMC", "Movie · Studio"), title art or text, tagline, chips (years, rating, seasons and episodes, or runtime and air date), quality badges, ratings as text, the synopsis with More, the credit line with creator, director or writers and the genres; a breadcrumb on season and episode pages
  - TMDB's rating stays text; its logo only if TMDB's terms allow it, checked before the store submission
  - 🟨 the primary button as in the web app: "Start from Episode 1", "Play Next", "Resume", "Play First Episode", "Play Episode"; with progress, one Play button with a progress fill that asks "Resume playback?" (resume or start over), replacing the Resume and Start over pair
  - 🟨 the actions: mark watched or unwatched, favourite, a star rating (one focus stop: OK starts, Left/Right picks in half stars, OK saves, Back cancels, the set value again clears it; the value is the server's score, 1–10 with two per star, as it has been since the specification of 2026-12-21, and before that fix four stars on the TV were stored as two; saving, the server's answer and clearing checked on the TV 2026-12-21), and a More menu with watchlist, not interested, mark unwatched and start over (shuffle joins with Shuffle)
  - 🟨 the series page: a row of season posters with the watched check and progress, specials first (a series with one season lists its episodes directly); the season page: a grid of its episodes (still, "S01E01 · Title", date and runtime, three lines of synopsis)
  - 🟨 the episode page: the still as the backdrop, "Series › Season 1 › Episode 3", runtime and air date with the quality badges, "Play Episode", and "More Episodes" with the current one marked (a sibling's page starts on its card in that row; on the TV 2026-11-13, with Back from the player landing on Play)
  - 🟨 cast and crew: on movies and series one row with the creator or director first, then the writers, then the cast, with group labels, as in the web app; on seasons and episodes a cast row and a crew row of person cards (directors, writers, producers, each person once with all their jobs)
  - 🟨 the sections in the web app's order per page type, with local extras (one row per kind) and "Trailers & More" (YouTube) as two sections; Down and Up walk them block by block
  - 🟨 quality and audio badges on cards, following the profile's card overlay settings (`ui.card_overlays`, `ui.card_overlays_enabled`) or the server's defaults, at most three per corner, with the web's icons where its style shows them; the watch status in the top right (a check, or the episodes left); the web's 16 px card radius
  - left out: media locations (curators only in the web app), download, marker editing, adding to a collection (see *Deliberately not planned*); Watch Party comes in Phase 5
- 🟨 Similar titles
- ✅ Person page from the cast: portrait, dates, biography and filmography, filtered by All, Movies or Series (TV 2026-11-09)
- ✅ Box sets: page with the films in release order and "Play" / "Continue" for the first unwatched film; a box set row on movie pages (the row on the TV 2026-11-09, the page 2026-11-11)
- ✅ Long synopses and biographies scroll in the text dialog (TV 2026-11-11)
- ✅ Smooth scrolling on TV hardware (TV 2026-11-09): memoised rows and cards, artwork prefetched in the direction of travel, arrow keys in rows and grids move by index without the navigation library's layout measuring, permanent compositor layers over large pictures (measured with `npm run tv:profile`)
- 🟨 Smoother navigation, from a comparison with Hopper's notes and a reading of our own code (2026-12-20). Measured on the TV before and after (Chrome 132, device pixel ratio 1). The held keys of the first measurements were sent through the Web Inspector, which turned out to lose keydowns on a busy page, so those numbers count too few moves for both builds; since the same evening `npm run tv:measure` plays the keys in the page, checked against a recording of the real remote (held Right for 2.4 s along a row: 15 moves both; held Up through the rows: 8 moves, 177 ms from move to move, both):
  - ✅ Home builds the rows around the focus ahead while the viewer rests and takes none down while they move (TV 2026-12-20: walking down the rows with single presses, 8.9 instead of 3.8 frames per second on the first pass and 27 instead of 22 on a later one, with 972 instead of 1320 ms and 398 instead of 587 ms of long tasks)
  - ✅ a held arrow key moves the focus about ten times a second, on every second repeat of the remote, so no moves queue up behind the pictures; single presses are never limited. The TV's own remote marks its repeats as repeats, pauses half a second before the first and then repeats every 42–61 ms; it loses no press, a quick press is handled within about 130 ms, and no move follows the release (recorded 2026-12-20, and seen by the user). The limit is therefore 75 ms: at 100 ms it sat on the second repeat, and 7 of 24 steps of a recording took about 147 ms instead of 100
  - 🟨 what a screen read stays in memory for six hours, so Back after a film shows Home and the title's page at once and refreshes them in the background (not yet seen on the TV: it needs a film of more than five minutes)
  - ✅ a compositor layer per card stays, at device pixel ratio 1 too (TV 2026-12-20: without `will-change` on the card art the walk down the rows falls to 2.5–3.3 frames per second, from 12–23)
  - what a step from row to row still costs (TV trace 2026-12-20, about 16 steps in 9.5 s, per step): the engine dividing the page into layers anew 55 ms, our script 60 ms, the DOM focus call 34 ms, waiting for the compositor 28 ms, style, layout and paint about 50 ms together. Pictures are decoded off the main thread. A bare focus call costs 6–14 ms on this TV whatever the page's text-selection settings
  - where the app stood before the picture work (TV 2026-12-20, `npm run tv:measure`, four passes after a launch, the median of the three warm ones with its range): single presses down the rows, one every 400 ms, 24.5 [20–25.6] frames per second with 477 ms of long tasks in six steps (first pass 10.4 and 1163 ms); a held Down through the rows 33 frames per second; a held Right along the first row 9.2 [6.5–12.2] frames per second with 2077 ms of long tasks and a key waiting up to 1–2 s when other rows had been walked in between, and 44–49 frames per second when the same walk was repeated at once
  - why the first row was heavy (TV trace 2026-12-20): its landscape cards drew the 1920×1080 backdrop into 315×177 px, 37 times the pixels, and row posters came as 500×750 for 185×278. Once other rows had been walked the decoded pictures were gone, and in the slow walk the main thread waited 118 ms per move for the compositor (`WaitForCommitCompletion`, 1888 ms in 8 moves, against 50 ms in 20 moves with the pictures still decoded), with memory pressure events. The hero was not the cause: it changed 5–6 times in such a run, never per step
  - ✅ pictures at the size the screen shows: a requested width is the slot's CSS width with its focus scale times the device pixel ratio, read at run time (the widths were fixed numbers for ratio 2, and the TV runs at 1 since its firmware update), landscape cards draw the 300 px backdrop, and the hero reads the full-HD picture of the card it rests on by itself, 600 ms after the last arrow key. On the TV (four passes, the median of the three warm ones, against the build before): a held Right along the first row 47.4 [46.8–48.1] frames per second instead of 9.2, with no long task instead of 2077 ms and a key waiting 70 ms at most instead of 976; a held Down through the rows 42.6 instead of 33 frames per second; single presses down the rows 29.6 instead of 24.5, up the rows and quick presses unchanged (30 and 24–25); the first pass after a launch 16.2 instead of 10.4 frames per second on single presses down the rows and 46 instead of 15.6 on the held Right. The smaller posters alone changed nothing measurable, the landscape cards did. Without the 600 ms wait single presses from row to row had become slower (upwards 23.6 instead of 29.8 frames per second), because every short rest loaded a full-HD picture into the next step
  - known trade-off: at device pixel ratio 2 a landscape card (630 device px) draws the 300 px backdrop upscaled; the server's ladder has no size between 300 and 1920
  - the script of a row step, examined and left as it is (local harness at 6× CPU throttle, 2026-12-20): a step costs 69 ms, 153 ms when it builds a row, and of the 84 ms a built row adds 58 are the engine's. Cards create no React Query observers (their settings come from a context), the focus call runs on a clean DOM, and the 150–225 DOM reads per step come from measuring the two row groups, whose result nobody reads. All avoidable script work together saves 13 % of a step and 8 % of one that builds a row, and each single fix lies inside the run-to-run spread, so it is not built: the pictures were the larger lever
  - ⬜ to decide after the picture work: 9 instead of 12 cards built per row (12–16 % of a row step in the local harness, at the price of building cards while walking right)
  - ⬜ the library's Recommended view with the same row rule as Home
  - 🟨 the hero's backdrop in layers: under a focused card it draws the card's small picture at once and fades the full-HD one in over it when that has loaded; a cross-fade from the previous card's picture is still open
  - ⬜ blurred previews (ThumbHash) in place of the flat colour while a picture loads
  - ⬜ permanent compositor layers for the moving row and grid tracks, only if a TV measurement shows a gain: more layers can cost more than they save
- ✅ The Magic Remote wheel scrolls lists (LG recommendation): one wheel notch is one Up/Down step everywhere; suspended in the player and the probe (TV 2026-11-09)
- ✅ The Magic Remote pointer moves the focus but never scrolls the page at the screen edge (TV 2026-11-10)
- 🟨 Featured hero carousel, as in Silo's web app, on Home and on the Movies and Series tabs (user decision 2026-11-10):
  - it shows the featured section of the home layout or of the library (the title as text, meta, synopsis, Play and More Info, a "01 — 10" indicator; no "Featured — No. 01" line, as the web app shows it on 2026-11-12); a mixed library shows only the tab's kind
  - it turns every 8 s while the focus is elsewhere; Left/Right on the focusable indicator pages, OK pauses
  - in the rows below, the hero shows the focused card as before; the featured section is no longer a row of its own
- ✅ Profile settings read from the server (effective values, gated by the settings contract), shared by the features below (TV 2026-11-11)
- ✅ Trailers & More: local trailers and extras play in the app's player (since the detail pages follow the web app, in an "Extras" section of their own); YouTube videos go to the TV's YouTube app (hand-off verified on webOS 26, 2026-11-10; an embedded YouTube player is not possible from `file://`, YouTube answers error 153; TV 2026-11-11)
- ✅ Theme music on detail pages when the profile turns it on (`ui.theme_music_enabled`, `ui.theme_music_loop`) and the server offers it: quiet, only while the page is on top, stopped at once for the player or any other screen; series use the series' theme (a season's own theme comes later) (TV 2026-11-11)
- ✅ Title art (logo instead of text) following the profile setting `ui.title_art` (TV 2026-11-10)
- ✅ Spoiler protection following the profile settings: a blurred preview (ThumbHash, no CSS filter) instead of the still, and a hidden description, for unwatched episodes (TV 2026-11-11)
- 🟨 AI translation of descriptions when the server offers it: automatic or with a "Translate description" pill, as the server's mode says; the item's description and the shown season's episodes; "Translating…" and "Translated by AI" under the synopsis (detail page only for now)

## Phase 3 – Player (target v0.4.0)

Released in v0.4.0 (2026-11-13). Shuffle and the subtitle search moved to Phase 4 (user decision 2026-11-13).

- ✅ Play, resume and start over, following the server's progress; one resume rule everywhere (past 30 s and more than 5 s before the end, also for a rewatch of a played item); Continue Watching and Next Up cards resume directly (TV 2026-11-09)
- ✅ Rewind on resume: Silo's device setting `player.resume_rewind_seconds` (0–30 s, default 7, 0 turns it off) in the app's settings screen (TV 2026-11-09)
- 🟨 Choose version, audio track and subtitle on the detail page beforehand, as pills under the action row like Silo's web app ("Audio Auto: German · EAC3 · 5.1", "Subtitles Auto: …"; a Version pill only when the title has several versions). Audio and subtitle picks are saved as the title's server preferences; the version holds while the page is open (Silo keeps no version preference: the version played last is the next default)
- ✅ Playback core on protocol v3 (TV 2026-11-10 on webOS 26):
  - an engine interface over the video element (a Tizen engine follows in Phase 6), local seeks and `seek_reanchor`, every replan operation with a loop guard, reconnect after network drops, restarts when the server loses the session, progress while paused, pause in the background, the position before the first frame keeps the resume point
  - progress reports go out one at a time: one waits while another is in flight, the newest wins, nothing is retried
  - the controller is split into small modules in `src/playback/session/` (start, progress, stop, replan, recovery), so the features below extend one module each
  - the session stop goes out 2 s after the video is unloaded: on webOS 26 a stop that aborts a stream the media stack still reads makes every later direct-play MKV hang
  - a load that brings neither metadata nor an error within 20 s asks the server for another route
  - implausible times from webOS (INT64_MAX nanoseconds, "unknown") never reach the overlay or the progress report
- 🟨 Paused too long: the server ends a session that stays paused longer than its admin setting `playback.paused_session_timeout_minutes` (15 minutes by default). The app lists `paused_timeout_v1`, so the server names that end, and the player shows a notice instead of an error: "Die Wiedergabe wurde beendet, weil sie zu lange pausiert war.", with "Fortsetzen bei …" (a new session where the viewer paused, moved back by "Rewind on resume", with the same tracks and quality) and "Zurück" (differs from the web, see below; user decision 2026-12-20)
- ✅ Direct play, HLS remux and transcode verified on the TV (webOS 26, 2026-11-10; again for v0.4.0 on 2026-11-13, with seeking)
  - HLS plays through hls.js over Media Source Extensions: Silo's transcode playlists use HLS variable substitution (`EXT-X-DEFINE`), which webOS's own HLS player cannot read; direct play stays on the native element
  - 🟨 device profile with H.264, HEVC, VP9, AV1, HDR10, HDR10+, Dolby Vision and multichannel audio, as far as the TV supports them (HDR and Dolby Vision titles still to be checked)
- ✅ Controls (TV 2026-11-10 on webOS 26):
  - overlay that hides after 5 s
  - play/pause, skips by the profile's steps (taps add up), scrubbing at 2–16× by holding or with Rewind/Fast Forward
  - scrub previews from the server's trickplay sheets, chapter marks on the scrubber, intro, recap, credits and previews coloured on the track as in the web player
- ✅ Overlay in the layout of Silo's web player, adapted to the TV (user decision 2026-11-10; TV 2026-11-10):
  - Exit at the top left; a full-width scrubber with the buffer
  - below it the title and the episode line; in the middle skip back, play/pause, skip forward (previous and next episode joined with the redesign below)
  - on the right, menu buttons that open their menu above them: Audio, Chapters, Subtitles, a gear for quality, and Info (auto-play next moved to the settings with the redesign below)
  - left out on the TV: volume, marker editing, pop-out, fullscreen
- ✅ Quality menu: Auto plus the plan's qualities with bitrates; a change replans and holds for the current title only (TV 2026-11-10: 720p through hls.js)
- 🟨 A quality change that does not play falls back to the quality before it, at the same position, with a short hint
- ✅ Player polish (user decisions 2026-11-10; TV 2026-11-10 on webOS 26):
  - a menu closes after a successful pick, with the focus back on its button
  - one Info panel in two columns ("Now" and "Source file", with live buffer, bandwidth and dropped frames; limits, server warnings and errors under the source file), also on the blue key; the old diagnostics window is gone; the error page shows short details only (route, code, session)
  - a slim scrub preview card like the web's, without the chapter title (replaced by the web's own card in the redesign below)
  - the time sits above the scrubber on the right, in a mode chosen in the app's settings: elapsed / total · ends at (default), elapsed / total, remaining, ends at; 12 h or 24 h follows the profile's `ui.time_format`
  - one centred loading view from the start; slightly translucent menus and Info panel
- 🟨 The profile's maximum bitrate and "lower quality when buffering" are honoured by the player
  - 🟨 the maximum bitrate goes with every start and replan, and Info shows it
  - 🟨 a seek during a quality or track change waits for it and lands where the viewer asked
  - 🟨 lower quality when buffering, following Silo's buffering-quality design:
    - in `always` mode, a stall of 6 s or two stalls within 2 minutes lower Auto at once, with a "Restore quality" pill;
    - `ask`, or a quality the viewer picked, asks first ("Lower quality" / "Keep quality");
    - `never` only watches;
    - an outage (no media data at all) is no reason to lower;
    - the prompt and the pill hold the focus for 15 s (user decision 2026-11-11)
    - still to check on the TV: whether webOS reports media data on direct play (`progress` events, a growing buffer)
- 🟨 Audio and subtitle menus: changes during playback (replan) are saved for the series or movie, as in Silo's web client; a subtitle no route can show is refused with a note, and the old picture plays on. Audio shows from two tracks on: the web player shows it dimmed with one track, but on a TV a button that does nothing would be a dead focus stop
- 🟨 Subtitles drawn by the app from WebVTT sidecars, in the profile's appearance (size, colours, background style, position)
- 🟨 Subtitle appearance as Silo's web dialog (user decision 2026-11-11, replacing the TV-only page of 2026-11-10): size, font, colours, opacity, outline, background style, colour and opacity, position, with a live preview; each change is saved at once for the profile on all devices (`playback.subtitle_appearance` at `profile`; this TV's own value is dropped, as the web app does), and "Use fallback style" returns to the server's default; opened from "Appearance…" in the player's Subtitles menu and from the settings' Playback section
- ✅ Skip intro, recap, credits and previews; automatic skipping following the profile settings (TV 2026-11-10)
- 🟨 "Als Nächstes" as Silo's web player does it (user decision 2026-11-12, after checking the web live; it replaces the earlier corner-card plan):
  - no card at the credits any more (user decision 2026-12-22: Silo's web player dropped its card; ours, with its 10 s countdown in the credits, went with it, and so did the start at the preview on 2026-12-21). The credits show their skip pill like any segment, and `playback.auto_skip_credits` skips them by itself
  - for series episodes the end screen at the moment the profile's "Show Next Up" names (at the end, or 10 s to 2 min before it; 30 s unless the profile says otherwise; with it off there is no end screen, the episode ends on its page and nothing starts): the finishing episode keeps playing in a mini player on the left (OK returns to the full picture; the end of the episode brings the screen back), and one column on the right with the next episode, Play now with a countdown that starts once the video has ended, the Autoplay switch (`playback.auto_play_next` for the profile), Close, and "Laufend", the titles of the profile's watch progress (`/api/v2/progress`, as the web reads it) without the current series; after the last episode the finished state
  - a movie ends on its page, as on the web
  - on the TV (2026-11-13): the end screen's layout with the mini player and "Laufend"; returning from the mini player, the finished state, and the end screen's moment by the setting still to check there
- 🟨 Still watching: after `player.passout_threshold` automatic starts in a row (default 3, 0 never; kept on this TV only, as Silo's settings contract defines it, and set in the settings) the end screen waits without a countdown; any start the viewer makes resets the count. Like the web, no question pops up.
- ❌ Playback speed: dropped (user decision 2026-11-11). On the TV, direct play through the native video element accepts a new speed but then stutters at about half speed with no sound (TV probe 2026-11-11, webOS 26: 1.5× measured 0.49×, 0.5× measured 0.27×). A difference from the web app's speed slider that the TV forces.
- ❌ Aspect ratio (fit, fill, stretch): dropped (user decision 2026-11-11). Not needed on the TV, where the picture fills the screen as the TV's own settings say.
- 🟨 Subtitle delay in the Subtitles menu (`player.subtitle_sync_ms`, ±100 ms per press up to ±10 s, saved 600 ms after the last press for the profile, as Silo's web client does); an audio delay is not possible with the webOS video element
- 🟨 Start subtitles from the profile's subtitle settings (mode, language, show forced subtitles) exactly as Silo's web app resolves them; with Silo's default settings that is the forced track in the playing audio's language, which also follows an audio change until the viewer picks a subtitle (user decisions 2026-11-11). Bitmap subtitles count as burned in on the TV, which cannot draw them, so a text track wins where the web player would draw PGS itself
- 🟨 Player redesign after Silo's web player (user decisions 2026-11-11, after the TV test of v0.3.0 found the bar bulky; the time keeps its place above the scrubber):
  - 🟨 a slimmer bar with Lucide icons, the web's order (previous episode, back, play, forward, next episode in the middle; icon-only Audio, Chapters, Subtitles with a dot while one plays, a quality pill and Info on the right), and the web player's seek bar and preview card: fine chapter ticks only when the file has chapters, intro, recap, credits and preview tinted on the track with the one under the preview time raised as a pill, and a card with the thumbnail, the time, the chapter and the segment with its range
  - 🟨 previous and next episode as the web player finds them (the current and the next season, playable episodes only; Next crosses into the next season); a press stops the session and opens the episode in the player's place, so Back goes where it would have gone
  - 🟨 the menus like the web player's: audio rows with codec, channel and default badges and a detail line (the active track in blue); subtitle rows with format and source badges and the label line, in the web's source order; the subtitle delay in one row (−, value, +, Reset); chapters with the server's thumbnails; the gear with quality and bitrates only; the clock hides while a menu is open, since the menus open over it
  - 🟨 "Auto-play next episode" left the gear for the settings screen, in a new profile section "Playback": the web player has no toggle for it; it is saved for the profile, and this TV's own value is dropped, as the web app does
  - 🟨 the subtitle appearance as the web's dialog, saved for the profile on all devices as the web app does
- ❌ Sleep timer: dropped (user decision 2026-11-10). LG TVs have a sleep timer of their own, and the progress reported every 10 s keeps the resume point when the TV turns off.

## Hardening – store permissions and measured times (before Phase 4)

Comes before Phase 4 (user decision 2026-12-20). The list grew out of a comparison with Hopper (`wjbeckett/hopper-webos`), another webOS client for Silo: what it had solved and this app had not, and what its notes report from a webOS 22 TV. Such a finding counts here once our own TV or a test confirms it, and no code is taken from Hopper (AGPL).

v0.5.0 (2026-12-21) was cut in the middle of this list: the first release under the name Chute (app ID `io.github.thazzr.chute`, the painted icon, the start screen), with the encrypted sign-in, the HDR fallback, the smoother navigation and the time budgets. An installed 0.4.0 has the old app ID and is not updated by it: 0.5.0 installs beside it and asks for the sign-in again. The open items below follow before Phase 4.

- 🟨 HDR and Dolby Vision detection that survives `requiredACG`. The device profile claims nothing the TV did not confirm
  - 🟨 the fallback (2026-12-20): when the TV's HDR flag cannot be read, HDR10 and HLG follow the engine's display query (`dynamic-range: high`, which the test TV answers with yes), and the display record still counts as exact. A flag that could be read wins. Dolby Vision has no second source and is not claimed then. On the test TV the flag answers, so the fallback cannot be seen there
  - ⬜ open: which Luna calls a store build keeps. The test TV (firmware 43.22.72) does not enforce the field for a Developer Mode install (probe 2026-12-20: a freshly installed probe app with an empty list still got `getSystemInfo` and the config keys). LG's guide names `systemconfig.query` for `getSystemInfo` and `application.launcher` for launching another app, no group for the config service, and none for an app's own service. Hopper reports that webOS 26 refuses the config service to an app that declares the field. To settle on a TV that enforces the field, or through the Seller Lounge Q&A
- ✅ The stored sign-ins are encrypted (2026-12-20): one AES-GCM record under a non-extractable key kept in IndexedDB, with no Luna call and no ACG group. Sign-ins stored in plain text by earlier versions are taken over and their plain copy deleted. On the TV (2026-12-20): the installed app's plain sign-in was taken over at the update, nothing readable is left in the stored data, and the app is still signed in after a restart; reading the key and decrypting take about 25 ms before the first render
  - where the engine has no WebCrypto or IndexedDB, or the key database does not open within three seconds, sign-ins are stored as before, so that such a TV does not ask for a sign-in at every start
  - known limit: the test TV refuses persistent storage (`navigator.storage.persist()` answers no), so the engine may clear the key database under storage pressure; the stored sign-ins are then unreadable and the user signs in again
  - what it protects: the token no longer stands in plain text in the app's data. The key lies in the same data, so it does not protect against someone who can read the TV's file system
- 🟨 Start and seek times measured on the TV and held against budgets before each release: cold launch, opening a title, the start of direct play and of HLS, a seek, held arrow keys on Home
  - ✅ the navigation on Home: `npm run tv:measure` (2026-12-20, checked against a recording of the real remote)
  - ✅ launch, opening a title, the start of direct play and a seek: `npm run tv:times` (2026-12-20). On the TV (three passes, each after a fresh launch, the median with its range): the page's script is done after 2.7 [1.8–3.6] s, the first answer from the server is there after 3.9 [2.2–4.6] s and the first row's pictures after 5.3 [3.2–6.2] s; a title page is open 0.56 [0.42–1.2] s after OK; a resumed direct play shows its first frame 2.5 [1.9–2.5] s after the answer to the resume question; a 30 s skip lands after 1.1 [1.0–1.1] s and plays on after 3.0 [2.9–3.1] s. The launch varies most, and more than half of it passes before the app's script has run
  - ⬜ the start of HLS: the tool plays whatever the server plans, which is direct play on the test TV; a measured HLS start needs a title or a quality setting that makes the server transcode
  - ✅ the budgets (2026-12-21): `npm run tv:times` holds its medians against `scripts/tv-times-budgets.json`, the test TV's medians of 2026-12-20 plus 25 % (script done 3.4 s, first answer 4.9 s, first row's pictures 6.7 s, title page 0.7 s, first frame of a resumed direct play 3.2 s, a skip lands 1.4 s and plays on 3.8 s), and exits non-zero when one is exceeded. On the TV (2026-12-21, three cold launches) all seven were within budget: 2.1 s, 2.4 s, 3.4 s, 0.32 s, 2.1 s, 1.0 s, 2.5 s. Run it before each release
  - ❌ a faster launch: not needed (user decision 2026-12-21: the app's launch time is fine as it is). Measured on the TV that day: the page's script is done 1.0–1.9 s after the launch (it varies between sessions, and the time between closing and starting does not matter), the first answer from the server follows 0.2 s later and the first row's pictures are there after 1.9–3.4 s. Tried and dropped: hls.js evaluated on first use inside the one bundle. It runs in about 10 ms at six times CPU slowdown; what costs is reading the one 1.67 MB script (hls.js 35 %, core-js 12 % by source-map share), and that stays while the app must be one file. The budgets above guard against the launch getting slower
- ⬜ To investigate: the TV's own HLS player once more. Our probe on webOS 26 found that it cannot read Silo's transcode playlists (`EXT-X-DEFINE`); Hopper plays Silo's HLS through it on webOS 22 and measured a start of 4.4–5.0 s there, against 7.2–11.8 s through hls.js. Our hls.js start is measured first
- ✅ The Home key during playback (TV, 2026-12-21; the key was stood in for by bringing the TV's home screen to the front). Hidden, the app pauses within 40 ms and reports once; nothing is lost. Coming back, the TV restores a direct play by itself and that restore fails (the element errors with code 4, "Format error", 250 ms after the page is shown, although the source answers); the app took that for a decoder failure and landed, paused, on a transcode of a title that direct-plays. Now an error within 5 s of the page being shown again, on a stream that had played, loads the same route again at once: the direct stream plays on 2 s after the return, or stays paused where the viewer had paused. A stream through hls.js is resumed by the TV itself. Left hidden, the TV ended the app without notice after about 7 minutes (one observation); the paused session then ends by the server's paused timeout and the position is kept. Checked at length by the user on the TV with the screen on (2026-12-21)
- ✅ A playback that stands still without saying so is noticed and loaded again (2026-12-21). Found while the test TV was in standby with a dark screen: it still starts a playback, and its media player then hangs once its read-ahead is full, with the element claiming to play (`paused` false, no `waiting`, no error) and the app reporting "playing" at the same position for as long as it stood. With the screen on the same titles play through, so this is no fault of normal viewing; what it showed is that the app only noticed a stall the TV announces. A watchdog now checks the position once a second: five seconds without movement, with nothing to explain it, load the same route again at that position (seen on the TV in standby: four freezes in a row, each picked up after 5 to 6 s), and a load that freezes again before it played ten seconds takes the failure path, so nothing loops
- ✅ Every screen is walked with the arrow keys alone (`e2e/reachability.spec.ts`, in the gate since 2026-12-21): 61 screen states at 1920×1080 and 1280×720, and every interactive element must be reached by a key, the one that holds the focus when the screen opens included. Known gaps can only shrink. At 1920×1080 there is none
- 🟨 Focus moves right after a mount (found 2026-12-22 with the settings fix): the navigation library registers a newly mounted element in a queue of its own, so `moveFocusTo`, which first asks whether the target exists, can drop a move to something that mounted in the same commit. The settings screen no longer does that. Every e2e test passes on one throttled core, the way the fault was reproduced (273 of 273 in 35 minutes, v0.6.1). Still to check: the one other place that moves the focus from an effect onto content that may have just mounted, the episode page opened from a "More Episodes" card, which puts the focus on its own card in that row
  - ⬜ the Browse grid at 1280×720 keeps its 1920 px layout: two columns lie right of the window, the Filter button is cut off, and the alphabet rail's letters cannot be reached (the audit's only known gaps)
  - ⬜ to look at, from the audit's direction report (it suggests, nothing is verified): Left from the hero's pause button does not reach "More info"; Down from the alphabet rail's second-last letter does not reach the last; on the end screen Down from "Play now" and Up from the next title's card pass the Autoplay switch; Right from a box set card in the search results does not reach the cards beside it

## Phase 4 – Personal and discovery (from v0.6.0)

- ⬜ "For You" with the server's recommendation rows
- ⬜ Calendar: one week of releases and airings for followed, trending or all titles
- ⬜ Shuffle for a library, collection, series and season, where the server offers that scope. Silo has no shuffle for box sets or people. (Moved from Phase 3, user decision 2026-11-13.)
- ⬜ Search and download subtitles through the server's subtitle providers, in the player's Subtitles menu. (Moved from Phase 3, user decision 2026-11-13.)
- ⬜ Watchlist, favorites and history pages, each with removal (marking watched, favourites, ratings and the watchlist on the detail page come with the detail pages in Phase 2)
- ⬜ Card actions on a held OK (user decision 2026-12-20): holding OK on a card opens its actions (mark watched, favourite, watchlist), the TV's stand-in for the web's hover buttons
- ⬜ The time of day in the top bar, beside the avatar, in the profile's `ui.time_format` (user decision 2026-12-20; the web app has none)
- 🟨 The player's control channel (user request 2026-12-21: messages sent from the web app's dashboard should show on the TV). While something plays, Silo's web player holds a WebSocket to the server for that playback session (`POST /playback/sessions/{session_id}/control/ws-ticket`, then `/control/ws`), says which commands it understands and acknowledges each one. Over it come an administrator's message for the screen (`display_message`), pause, resume, seek, stop and end of the session, the notice that the server restarts or shuts down, a plan that is no longer valid, and events such as new skip markers or a subtitle that became ready. The direct way works (TV probe 2026-12-21, firmware 43.22.72): the server gave a ticket for the running session and accepted the WebSocket from the packaged `file://` app with the protocol `silo.playback-control.v2`; its specification says so too ("an absent, opaque or non-web scheme origin, as packaged apps send, is accepted"), so the JS service is not needed. A connection may last four hours, then a new ticket is needed.
  - ✅ the channel (2026-12-21): it opens as soon as a playback session exists, with a fresh single-use ticket for every connection, says which commands it handles, acknowledges each command at once and reports its result. Any close is followed by a new attempt after 0.5, 1, 2, 5, 10 and then every 30 s (longer when the server names a `Retry-After`, 60 s at most); it ends with the session
  - ✅ on the screen (2026-12-21): an administrator's message and the server's restart and shutdown notices show for 8 s as a card at the top centre, over whatever the player shows, without taking the focus or pausing; a new one replaces the shown one. Pause, resume, play/pause and seek do what the remote's keys do. A stop or an end by an administrator runs the app's normal stop and then shows who ended it and why, with Back (differs from the web, see below). Confirmed on the TV by the user (2026-12-21, firmware 43.22.72): a message sent from the dashboard, pause, resume and stop
  - not handled, and answered as unsupported: the volume (it belongs to the TV, see below), starting another title, switching the audio or subtitle track, and an invalidated plan (no server path sends it yet)
  - ⬜ the channel's events: new skip markers, a subtitle or its translation becoming ready, thumbnails
  - known limit, on the server's side (TV 2026-12-21): after the server process restarted in mid-playback (a container update, by the user's account), it refused every new ticket for the running session with `503` for three and a half minutes (nine attempts), while the progress reports of the same session were accepted; a new playback got its ticket at once. Silo's notes say such a session is rebuilt by the player's next media request, "normally within a few seconds"; for this direct play that did not happen. The app keeps trying every 30 s, as the web player does, and does not reload a playing stream to get the channel back
- ⬜ What the server added between the specifications of 2026-11-17 and 2026-12-21, none of it shown by the app yet: rows of collections on Home and in a library (`section_type: collection_posters`; the app leaves such a row out), episodes that are labelled by air date instead of season and episode numbers (`episode_labels: air_date`, e.g. sports), the availability badge (`availability`: seasons or episodes present out of those released), the "Also in" collections of a title, and a profile that may not make requests (`requests_allowed`)
- ⬜ Requests, when the server offers them:
  - Discover rows
  - request, cancel, notify me
  - My Requests
  - request search for missing titles
- ⬜ Profile settings, in the settings screen that Phase 3 opens with its section "This TV" (user decisions 2026-11-10 and 2026-11-11):
  - ✅ the screen's two panes (2026-12-21, user decision of that day): sections on the left, the rows of the section in focus on the right, each row with a line that says whether it applies to the profile on all devices or to this TV. The rows that existed moved into Playback, Language & Subtitles and This TV; the rows below arrive section by section (plan: playback, language and subtitles, appearance, home and libraries, connection, this TV). On the TV (2026-12-22, v0.6.1's fix): Back from a row returns to the section list, Back there leaves the screen with the focus on the profile menu, and Right and OK both enter a section's rows
    - fixed in v0.6.1 (2026-12-22): on a slow machine Back pressed right after Right left the whole screen instead of returning to the section list, and OK on a section that was not shown yet did not reach its rows. Both came from deciding by what the last render knew: Back now looks where the focus is when the key is pressed, and entering a section's rows waits in the navigation service's own queue behind the rows' registration. Found by the release run on GitHub's slower runner (three e2e tests), reproduced locally on one throttled core (17 of 20 runs, and 10 of 10 for Back) and gone after the fix (30 of 30)
  - every setting Silo's web app offers a viewer that has a meaning on a TV is offered here too, read from the server and written back with the same key and scope; the app behaves as the web app does (rule in `CLAUDE.md`, TV UI rules)
  - a change to a profile setting on the TV is written for the whole profile, and its row says so
  - ✅ playback, first part (2026-12-21): preferred quality (Auto, 480p, 720p, 1080p, 2160p / 4K; a stored `original` shows as Auto, as in the web app), maximum bitrate (the web app's eleven steps in a list, "No limit" removes the stored value, a stored value that is no step stays selectable), lower quality when buffering, skip intros, auto-skip recaps and credits, auto-play next, and the rewind and fast-forward intervals, under the headings Quality, Skipping, Next episode and Skip intervals. A pick is written for the profile, and a value this TV held for the key is dropped only when it was the one in effect, as the web app does; a write that fails leaves the shown value and says so under the row
    - dropped: "start next at the preview". The web app hides the key on every screen because its player never acts on it; the app did act on it and no longer does (`playback.auto_play_next_preview` is not read any more; user decision 2026-12-21 with the settings plan)
  - 🟨 playback, second part (2026-12-22): marker confidence and source (two switches in Skipping, known to the server from settings revision 24) with their line above the skip pill ("90% · Detected"), and under the buffering row the limit the server learned from buffering on this connection ("Limited to 4.5 Mbps after buffering on Oct 17") with its reset, shown only while a limit holds; in the browser, on the TV still to check
  - 🟨 playback, third part (2026-12-22): Show Next Up, one choice over `playback.next_up_enabled` and `playback.next_up_prompt_seconds` as the web offers it (Off, only on a server that knows the switch, settings revision 33; At the end; 10 s, 30 s, 1 min, 2 min before the end), decides when the end screen comes; the card at the credits is gone (see Phase 3); in the browser, on the TV still to check
  - 🟨 language and subtitles, first part (2026-12-22): the spoken language ("Original language" or one of the server's list), the metadata language ("Library default", "Original language", the list and the languages the server suggests), the subtitle language ("None" or the list), the subtitle behaviour (Auto, Always on, Off) and forced subtitles, each written for the profile as the web does; the lists are the settings contract's 46 languages by name plus whatever the profile already holds; a change makes every cached page read again; on the TV (2026-12-22): the rows show the profile's values and the list opens on the current language and closes with Back; what a changed language does to a playback is still to check there
  - ✅ language and subtitles, second part (2026-12-22): the app's language is the profile's `ui.app_language` ("Match device", Deutsch, English) in place of the choice the TV kept; it switches at once, a profile language the app lacks shows English and the row names it, and the screens before a profile is open follow the TV. The TV remembers the language last shown per profile, so a start does not flip from one language to the other, and a settings read that failed keeps that language; on the TV (2026-12-22): English and back to "Match device", the whole screen switching at once
  - ⬜ the settings screen opened before the profile's settings have answered (a cold start, then Settings at once) starts on "This TV" and stays there when the other sections arrive; it should start on the first section once that exists
  - 🟨 appearance (2026-12-22): title art (for this TV, with "apply to all devices" and "use the server's default", as the web app: here the profile's value outranks the TV's), theme music and its repeat, blurred stills and hidden descriptions of unwatched episodes, badges on posters (the switch; without a stored choice the server's default shows), and the date and time format with a preview. The date format is new to the app and reaches every date it writes (air dates, a person's dates, the learned limit's day): `YYYY-MM-DD` is written as such everywhere; the two slash formats set the order of day and month while the app speaks English, since the app writes months as names and German has one order (the web's rule); on the TV (2026-12-22): title art off for this TV with its note and back to the server's default with the focus on the first row, and the date format in the preview and on an episode's page ("1998-12-26"); theme music, the spoiler switches and the badges' switch are still to check there
  - 🟨 home and libraries (2026-12-22): hide watched items from Home, the Next Up mode and "new episodes first" (each shows the server's default while the profile holds none, with a reset to it); the libraries with Show and Hide and an arrow up and down for the order, "Show all" and "Hide all" (user decision 2026-12-21). The app's Movies and Series tabs leave out what the profile hid and follow its order; the server's own list is not filtered for a profile without limits, so the app does both itself. A change to Home's settings or to the hidden libraries makes every page read again; on the TV (2026-12-22): the Next Up mode with its note, a change and the reset, and a library hidden and shown again with the count following; moving a library and the tabs' reaction are still to check there
  - ⬜ connection: the speed test as an action, when the server offers it: the measured speed, "Test speed", and up to which rate Auto plays without converting (user decision 2026-12-21); it refuses while something plays, as the web app does
  - ⬜ this TV: the profile at launch as a row; resume rewind, the still-watching prompt and the player's time display stay
  - left out, decided 2026-12-21:
    - later: signed-in sessions, account and password, per-device exceptions, per-library language overrides, exceptions to the metadata language, the badge editor, the watchlist's automatic request (with requests);
    - Phase 5: the audiobook intervals, notifications, the editor for Home's rows;
    - a TV has no keyboard at hand: typing a language code that the list lacks (the web's "Other…"); the list shows the contract's languages and the value the profile holds;
    - browser-only or without a meaning on a TV: decoding in the browser, shortcut buttons on hover (a held OK replaces them), menu links, poster size, text size, weight and contrast, subtitle brightness, the advisory age, episode counts on unstarted shows, remembering library pages, Your Data, API keys, watch providers, webhook sync, history import, Connect Apps.

## Phase 5 – Extras (after Phase 4)

- ⬜ Watch Party: host and join rooms, host-pick and vote rooms, synchronized playback
- ⬜ Edit home rows
- ⬜ Notifications
- ⬜ Screensaver (user decision 2026-12-20): after some minutes without a key press, artwork from the library instead of a standing screen. Never during playback; any key or pointer movement closes it without acting on the screen behind it. First check what webOS's own screensaver already does for an app that shows a still screen
- ⬜ Diagnostics and "Report a problem" (user decision 2026-12-20): a log that stays on the TV and can be read there, and a QR code to the issue form that carries the app version and the TV model, never titles, server addresses or tokens
- ⬜ Music and audiobooks with an audio player of their own
- ⬜ Launch parameters and deep links (e.g. straight to a title); presence in the LG home launcher
- ⬜ Remote control from the Silo phone app (SiloControl) and sign-in through the phone app. It is feasible on webOS: Hopper ships a JS service that advertises the TV over mDNS and takes the phone's connection, unencrypted on the home network as with Silo's Roku app. It stays in Phase 5 (user decision 2026-12-20); whether LG's review accepts such a service is still open. A service of ours follows the JS service rules in `CLAUDE.md` and asks the viewer before a phone may control the TV

## Phase 6 – Samsung Tizen port (after the LG release)

The same app for Samsung TVs running Tizen. Most of it is shared (UI, i18n, API client, sign-in, focus navigation, screens, playback protocol logic); the port adds what is platform-specific. Planned once the LG version is in the LG Content Store.

- ⬜ Tizen platform adapter: device info (`webapis.productinfo`), key codes (Back 10009, media keys registered through `tizen.tvinputdevice`), exit, launch parameters, storage
- ⬜ Player on Samsung's AVPlay API for 4K, HDR10, HDR10+ and Dolby Vision, with the device profile built from AVPlay's capability queries; protocol v3 logic shared with webOS
- ⬜ Build target for the oldest supported Tizen version (Tizen 5.5 / 2020 models ship Chromium 69 – decide the minimum model year before the port starts)
- ⬜ Packaging: `config.xml` with the network access policy (Tizen allows cross-origin requests by configuration, so no proxy service is needed), Tizen CLI, Samsung author and distributor certificates
- ⬜ Device tests on Samsung TVs in Developer Mode; a Samsung TV of model year 2024 or 2025 is available for them (2026-12-21), so the port starts with that model year and treats older ones like older LG TVs
- ⬜ Samsung Seller Office account and Samsung's app review (check first whether individual sellers can publish in the target countries)
- ⬜ Store material for Samsung: name, icon, screenshots, test account on the demo server

## Release – final goal: the LG Content Store

The project is public and should be as usable for every Silo user as Silo itself. The final goal is a listing in the LG Content Store; the requirements are summarised in `CLAUDE.md` → *LG Content Store rules*.

Repository and project:

- ⬜ Works with any Silo server: the address is entered in the app, nothing is built in
- ✅ License: MPL-2.0 (file-level copyleft that works in app stores; switched from AGPL-3.0 before the first push, 2026-11-09)
- ✅ No server addresses, account names or e-mail addresses in the repository or its history
- ✅ Repository in English (docs, comments, commit messages, changelog)
- ⬜ No code copied from Silo's repositories, so the store build carries only code this project owns
- ✅ CI on GitHub: the gate on every push and pull request, with test counts and coverage in each run's summary and the reports as artifacts
- ✅ Test results on the README: a card with the gate's steps, test counts, coverage and the mutation score, drawn after every CI run on `main` and every mutation run and published on GitHub Pages, so it updates without a commit
- ✅ Development and deployment guide: [`docs/development.md`](development.md)
- ✅ Mutation testing: a weekly StrykerJS run over all app code in 24 parallel shards; the merged report and the score badge are published on GitHub Pages. Baseline from the first full run (2026-11-11): 79.3 % over 15,215 mutants. A run below 77 % fails the workflow.
- ✅ Releases: a version tag publishes a GitHub release with the `.ipk`, its SHA-256, the third-party license notices and notes from git-cliff; only a tag with a pre-release suffix (`-rc.1`) becomes a pre-release (first release v0.3.0, 2026-11-11)
- ✅ Contribution guidelines, issue forms, a pull request template, a security policy with private reporting, a code of conduct and an accessibility statement; contributions under the same MPL-2.0 with a DCO sign-off (no CLA needed for store distribution)
- ⬜ An "About" page in the app's settings: version, licence, link to the source code, and the licence notices of the bundled third-party packages. The notices already ship in the `.ipk` as `THIRD_PARTY_NOTICES.txt` and with each release; the page still has to show them.

LG Content Store:

- 🟨 A name and icon of its own, following the Silo trademark policy.
  - ✅ Name: **Chute** (user decision 2026-12-20), with the repository `Thazzr/chute` and the app ID `io.github.thazzr.chute`. Checked by web search only; before submitting, check the trademark registers and ask the Silo team (trademark@siloserver.org).
  - ✅ Icon and mark: a play triangle of three painted brush strokes in Silo's blue, red and orange (user decision 2026-12-20), as the launcher icons and on the start screen; masters in `art/` (see [design](design.md#icon-and-mark)).
  - ✅ The loading cue of the start screen is a painted stroke in the mark's colours instead of the bar (user idea 2026-12-20; see [design](design.md#start-screen)).
  - The start screen carries the name too: `npm run splash` renders the picture anew
- ⬜ LG QA requirements built in from the start: 5-way navigation and Magic Remote pointer everywhere, a selection effect on every object, exit popup on Back at the entry page, loading cues, 75 px targets and 20 px text at 1080p
- ⬜ `requiredACG` in `appinfo.json` with exactly the ACG groups the app and its service use (LG's list, read 2026-12-20: `systemconfig.query` for `getSystemInfo`, `application.launcher` for handing a trailer to the YouTube app; read 2026-12-22: `network.query` for the connection manager's status, which the speed test will ask for Wi-Fi or cable; open is what happens to the config service, see *Hardening*)
- ⬜ JS service secured: callable only by this app, no requests to the TV itself or link-local addresses
- 🟨 Tokens stored as protected as the platform allows; no credentials in source or file names
  - done (2026-11-10): the access token lives in memory only, only the refresh token is stored; HLS through hls.js and subtitle sidecars authenticate with a header instead of `token=` in the URL (direct play keeps it, a media element cannot send headers). TV 2026-11-10: the sign-in survived the update to the new storage format, and a longer HLS session with pause and resume played through
  - done (2026-12-20): the stored sign-ins are encrypted with WebCrypto (see *Hardening*)
  - open: keymanager3 on webOS 24+ (ACG group `securitykey.operation`) only if a TV probe shows that it protects more
- ⬜ Seller Lounge account (individual or corporate seller)
- ⬜ Demo Silo server for LG's testers: reachable from the internet, with a reviewer account and legally shareable content (e.g. Blender open movies). Candidate: Silo's public demo server, which Hopper's submission names as its reviewer server; ask its operator first
- ⬜ Privacy policy (what the app stores on the TV and sends to the user's own server) and a support page as the seller contact, both published with GitHub Pages
- ⬜ Submission material: screenshots, UX scenario, filled-in self-checklist (always the current form from Seller Lounge)
- ⬜ Device tests on as many webOS versions as possible (24, 25 and newer; 6, 22 and 23 once older TVs are wanted, see *Later – older TVs*). Known risk to check on webOS 22: Hopper reports that Media Source Extensions refuse Dolby audio (AC-3, E-AC-3) there in a buffer shared with video, which is how hls.js plays it
- ✅ For sideloading meanwhile: [`docs/install.md`](install.md) walks users through Developer Mode and installing a release with webOS Dev Manager, without a command line, including how to keep Developer Mode from expiring; installing from source is in [`docs/development.md`](development.md#install-it-on-a-tv)

## Where the TV differs from Silo's web app

The app follows the web app wherever a TV allows it (user decision 2026-11-11). These differences are forced by the remote, the distance or the TV's engine:

- **A top bar, not a sidebar:** the web navigates through a left sidebar; the TV keeps its tabs in a bar that floats over the top of the content and leaves with it, since a remote reaches a row of tabs above the content in one press.
- **No hover:** cards have no play disc and no More button; a held OK will open a card's actions (Phase 4, user decision 2026-12-20). OK on a card opens its page and the remote's Play key plays it. Rows have no scroll arrows; the focus moves them.
- **Half stars only by the arrow keys:** the web sets a half star by dragging over the stars; the TV's pointer sets whole stars, and Left and Right step by half a star.
- **Popovers become list dialogs** with 75 px rows (the More menu, the resume question, later the track pickers); Back closes them.
- **The library's header stays in place:** in the web app the Browse toolbar scrolls away with the list and shows a chip for every active filter. On the TV the views, the number of titles, Sort and Filter stay in one fixed row, and the active filters are a number on the Filter button. Sort and its direction are one list (choosing the active order again turns it round), not a dropdown with an arrow button beside it.
- **"Alle entdecken" is the last card of a row**, not a link beside the row title: a header link would need a focus stop of its own in every row.
- **Breadcrumbs are text:** Back is the way back, so the crumbs on season and episode pages are not focusable.
- **Episode hops do not stack:** moving from an episode to another one of its season through "Weitere Folgen" replaces the page, so one Back leaves the walk and lands on the last episode viewed. The web keeps each hop in the browser history, but a remote has no breadcrumb to jump up with (user, 2026-11-12).
- **The episode grid scrolls** inside the page instead of showing at most four rows first; a long season stays one grid.
- **The cover stands beside the title block**, as tall as it, and the synopsis, credits and buttons run below at full width (user decision 2026-11-12). The web bottom-aligns the poster with a narrow text column, which on a TV hero that cannot scroll left the cover far below the title.
- **A movie's synopsis is cut to the lines that fit** (at most six, at least two, the rest under "Mehr"): the web shows a movie's whole overview and lets the page scroll, but on the TV the hero's buttons and pills must stay on screen. Series, seasons and episodes keep the web's three lines.
- **The crew of a season or an episode is a row of cards** under the cast, not the web's text box with a line of names per job: cards are the one pattern the arrows walk everywhere, and the box's sideways-scrolling lines of text were the only exception (user decision 2026-11-13). The jobs and names are the web's.
- **Profile settings that could not be read count as their defaults in the player** (Show Next Up on, 30 s before the end, like every other setting the player reads); the web treats an unreadable Show Next Up as off and closes the player at the end of the episode.
- **A playback the server ended after a long pause continues from the player** (user decision 2026-12-20): the notice stays in the player and offers "Fortsetzen bei …". The web leaves the player with a toast, and the viewer starts again from the title's page, which is several presses on a remote.
- **Translation of episode overviews** starts from the translate pill in the action row, not from a chip in the grid's heading.
- **Sizes:** text is at least 20 px and targets at least 75 px at 1080p, so captions, badges and chips are larger than the web's, and section headings keep the app's TV type scale.
- **No blur or filters:** glass surfaces are opaque; spoiler protection blurs with a ThumbHash picture instead of a CSS filter.
- **Card badges in one look:** the profile's badge style (classic, pill, plate, …) only decides whether a badge shows its icon; every badge is drawn in one style with 20 px text. Brand wordmarks (Dolby Vision, Dolby Atmos, HDR10, AV1) stay text, because the app's icons come from Lucide only.
- **Playback speed** is left out (see Phase 3): the TV's video element cannot play at another speed cleanly.
- **The volume cannot be set from the dashboard:** on a TV the volume belongs to the TV and its remote, not to the app, so the control channel's `set_volume` is not offered and is answered as unsupported.
- **A playback an administrator ended stays in the player as a notice** (2026-12-21): the heading says who ended it, the reason stands under it, and Back leaves. The web leaves the player and shows the same words for 8 s as a toast over the page behind it; on the TV the reason can be read at leisure, as with the paused-too-long notice.
- **Extras of a TV app** that the web app has no counterpart for (user decision 2026-12-20): the time of day in the top bar, a screensaver, and diagnostics with "Report a problem" on the TV.

## Later – older TVs (not planned for now)

Left out for now (user decision 2026-12-20): TVs with an older browser engine than the test TV are not needed yet. The app is developed and tested on the test TV (webOS 24 and 26). The build still compiles the script for Chromium 79 and the gate still checks it, because that costs nothing; the work below waits until older TVs are wanted.

- ⬜ Styles that work on Chromium 79 (webOS 6) and Chromium 87 (webOS 22). The build lowers JavaScript and core-js fills in missing APIs, but CSS it lowers only in part (audit of the built stylesheet, 2026-12-20):
  - flex `gap` (Chrome 84) stands in 77 rules (57 rows, 12 columns, 8 that wrap) and gets a stand-in where the engine lacks it. The card rows and grids are not among them: their cards are placed by computed positions
  - `inset` (Chrome 87) stays as written where it holds a `var()`, in one rule: the search screen's own position (the scrim of the library stage was the second and lost its `inset` with the new library header). It is written out as `top`/`right`/`bottom`/`left`, the way the build already writes out the others
  - the one `:is()` selector (Chrome 88) needs nothing: the build gives it a `:-webkit-any()` twin
  - the gate's bundle check fails on CSS that Chromium 79 does not know and that has no stand-in (flex `gap`, `inset`, `aspect-ratio`, `:where()`, `:focus-visible`, `:has()`, an `:is()` without its twin)
- ⬜ Start and seek times measured on older TVs, and the budgets held against them
- ⬜ Device tests on webOS 6, 22 and 23 (see *Release*)

## Deliberately not planned

- **Light mode:** the TV app stays dark only, like Silo's own TV apps (user decision 2026-11-08): bright surfaces glare in a dark room and wear OLED panels. Colours remain tokens, so the decision is cheap to revisit.
- **Admin area:** server setup, libraries, users, plugins, metadata editing, media locations (the web app shows file paths to curators only)
- **Collections:** creating or editing them (no Silo TV app offers it)
- **Reading:** e-books, comics, manga, documents
- **Downloads** and offline playback
- **Live TV**, DVR, IPTV: Silo rules these out on principle
- **Browser sign-in** via OIDC/OAuth on the TV, and account sign-up. Code sign-in covers those accounts, because the confirmation happens in the phone's browser.
- **Server discovery on the network** (mDNS): a webOS web app cannot browse for servers; the server address is entered. (The other direction, a phone finding the TV, is in Phase 5.)
