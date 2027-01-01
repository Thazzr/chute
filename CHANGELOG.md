# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and
[Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/). This file is
generated automatically from the commit messages with [git-cliff](https://git-cliff.org) –
**do not edit it by hand**.

## [0.16.0] - 2027-01-01

### Added

- **profiles**: Submit four-digit PINs automatically
- **live**: Add fullscreen Live TV playback
- **requests**: Ask for a movie or a series that is not in the library
- **requests**: The account's own requests
- **requests**: What the states mean, and the page of a barred profile
- **requests**: More of the account's requests on one screen
- **notifications**: Show what the server told the profile
- **settings**: Say in "About Chute" whose pictures the app shows
- **player**: Give the next episode more room on the end screen
- **player**: Go on to the next episode from the credits, and count down while the last one ends
- **settings**: Show license, source QR and third-party notices in About

### Changed

- **roadmap**: Watching Live TV and the four-digit PIN
- **requests**: Hold the edge cases of the account's requests
- **e2e**: Answer the launch question once it takes keys
- **notifications**: Hold the rules a counter-test found open
- Record the notifications list and what stays the TV's own
- A release once a week, the nightly build in between
- A fault that stops everyone is released at once
- How a release week runs
- **gate**: Reject overflow-wrap anywhere even with a fallback
- Bring what was tried on a TV up to date
- **nightly**: Let a nightly build say which one it is
- **player**: Hold the ways between the end screen's two columns
- Name the tested TVs in one place, and say how the docs stay true
- **guide**: Requests, notifications, watching Live TV, and the short PIN
- How the guide's texts come out with the release
- **roadmap**: What the user tried on the TV on 2026-12-30
- **roadmap**: What the TV allows an app on its Home screen
- **e2e**: End the running read before the notifications come back
- Describe the new layout of the end screen
- **e2e**: Hold back an answer before the page loads
- **player**: Hold the edge cases of the next episode's button and count
- Describe the next episode's button and the count to the end
- **settings**: Merge upstream nightly-build changes
- The end screen and the About page as tried on the TV
- **e2e**: Wait for the last write before the request list is read
- **guide**: Show the pause view

### Fixed

- **live**: Page backward from future guide windows
- **profiles**: Explain refused PINs and keep keypad stable
- **live**: Tolerate transient session failures and retain the viewer context
- **live**: Reconcile guide window and player fixtures
- **notifications**: Keep the focus and the slide when the list changes
- **settings**: Show the text of "About Chute" in the size of the other hints
- **player**: Keep the Up Next caption at the bottom of the mini-player
- **live**: Show channel-sized placeholders while the list loads
- **rows**: The pointer's arrows stand at the ends of the row under it
- **rows**: Larger arrows for the pointer, and a click too many does nothing
- **styles**: Align Guide controls, PIN keys and notification counts on webOS 6
- **styles**: Wrap long words in server notices and Live guide dialogs on webOS 6
- **profiles**: Keep long names inside their tiles on webOS 6
- **ci**: Let no pull request merge while a part of the gate is red
- **ui**: Ask again for a page of a grid that failed at the next step only
- **notifications**: Show what arrived while the app was away after every return
- **live**: Let OK close the channel list while it loads
- **player**: Count to the length the stream has now
- **settings**: Put third-party notices button in its own scrolling row

## [0.15.0] - 2026-12-30

### Added

- **detail**: Show the collections that hold a title

### Changed

- **roadmap**: Chute installed from the Awesome App Store on the TV
- **player**: Read the plan's subtitle inventory without a guard
- **player**: A season name that is too long for the line in every rendering
- **settings**: Remember only that the defaults are shown
- **rows**: Hold the edge cases of a row's page turn

### Fixed

- **live**: Keep Live TV while a read of its state fails
- **tools**: Attach only to Chute's own page on the TV
- **detail**: Ask for a title's collections only where the server answers
- **player**: Reach every season of the episode list with the pointer
- **rows**: Reach every card of a row with the pointer
- **settings**: A server without the settings contract is asked once
- **player**: Keep the arrows of the end screen's row off its cards

## [0.14.0] - 2026-12-30

### Added

- **live**: Add the profile-gated TV guide
- **settings**: Report a problem with a QR code, and read the error log on the TV
- **detail**: Show which episodes a file with several of them holds
- **cards**: Draw the pictures chosen for badges
- **webos**: Show glass behind the top bar on the LG C1
- **player**: A pause shows what you are watching
- **catalog**: Update artwork while a title is on screen
- **server**: Say that a plain HTTP address is not encrypted

### Changed

- **lists**: A red run names why a write failed
- **lists**: Whatever a test holds back is answered when it is over
- **wiki**: New pictures of the top bar, taken on Silo's demo server
- The Live TV guide
- **platform**: Let webOS decide when native audio can omit TrueHD
- **settings**: The dialogs of the rows share one wrapper
- **roadmap**: The state after the round of 2026-12-29
- **roadmap**: The pause view, the badge pictures on the TV, and requests with notifications
- **roadmap**: The app walked on webOS 6 by a contributor
- **roadmap**: The pause view is in, and how seasons outside the view get in reach
- **platform**: Only a C1 is taken to leave out a leading TrueHD track
- **api**: The specification of 2026-12-29, with requests, notifications and missing episodes
- **roadmap**: Arrows for the pointer on every row of cards, and a question to LG
- **nav**: Give the buttons of the walk their sizes before they are measured
- **api**: Generate the Silo event capability and ticket operations
- **rules**: The glass behind the top bar is also drawn on the LG C1
- **roadmap**: A new poster shows while the viewer looks at it
- **readme**: A badge for the listing on Awesome webOS
- **nav**: A menu closed without a pick is forgotten
- **api**: Generate the operation for the collections of a title
- **install**: Chute is in its first app store, the Awesome App Store

### Fixed

- **live**: Keep guide navigation on the same channel
- **live**: Simplify guide window focus handoff
- **live**: The focused cell of the guide keeps its size
- **player**: Pointer movement right after Back no longer brings the bar back
- **playback**: Map AC-3 tracks when the LG C1 omits leading TrueHD
- **settings**: The report names the webOS version, with the firmware in brackets
- **detail**: Give the count of episodes on a card a line of its own
- **live**: The guide keeps its rows on the time scale, its buttons bright and its labels on one line
- **player**: The later episode of a double file is named by its own number
- **nav**: Return to the card after leaving the player quickly
- **library**: Keep rows and carousels visible when a refresh fails
- **playback**: Tell the server the version of webOS, not of the firmware
- **player**: The episode list opened again quickly shows the right season
- **app**: Back lands on the button whose menu opened the screen
- **catalog**: Let artwork refreshes finish during library scans

## [0.13.0] - 2026-12-29

### Added

- **cards**: Draw the badges a server defines itself
- **shell**: Discover and Your Stuff open a menu in the top bar
- **lists**: The bar's menu alone picks the list under Your Stuff

### Changed

- **roadmap**: Bring the open items up to date and name their issues
- **readme**: Say what runs where, where the data goes and who writes the code
- **development**: A picture of the app's layers
- **lists**: A red history test names what read the list once too often
- **roadmap**: Leave the roadmap to the maintainer
- **roadmap**: Missing episodes and files that hold several
- **roadmap**: Server badges, badge pictures and the first file
- The bar's menus and the lists without a switch
- **readme**: The lists are picked in the bar's menu
- **shell**: Hold the rules of the bar's menus
- The grouped top bar in the user guide and the roadmap

### Fixed

- **lists**: A removed title stays out of the list while the server is still answering
- **player**: Find the previous and next episode of a file that holds several
- **player**: Start a title within the profile's preferred quality

## [0.12.0] - 2026-12-29

### Added

- **playback**: Select verified embedded audio tracks on webOS
- **cards**: Show the availability badge on series and seasons
- **app**: Open a title from the launch parameters
- **home**: Show rows of collections on Home and in a library
- **cards**: Label episodes by air date where the series asks for it

### Changed

- **e2e**: ArmVideo waits for the video it arms
- **wiki**: A documentation site on GitHub Pages, built from wiki/
- **wiki**: The first pages, with pictures from Silo's demo server
- Point to the user guide and say how it is built
- **pages**: Publish the latest green build of main as a nightly download
- **gate**: The bundle check fails on CSS that Chromium 79 does not know
- **api**: Generate the Silo Live TV viewer operations
- **roadmap**: Plan a hint for plain HTTP servers and the phone app over an encrypted connection
- **roadmap**: Plan the Samsung player as four packages behind the engine seam
- **roadmap**: A mixed library's shuffle plays both kinds, as in the web app
- **e2e**: Every test arms the video through the one helper
- **e2e**: Walk past an element that is only announced as unavailable
- **e2e**: The settings flows wait for the section they walk to
- Say when a release is made and how the project is maintained
- **rules**: Bring the project's goal and state up to date
- **rules**: Four decisions of 2026-12-28
- **release**: Publish a manifest for the webOS Homebrew Channel
- **release**: Describe the app in package.json for the Homebrew manifest
- **playback**: Hold the start response for early subtitle actions
- **e2e**: Wait for the removal to finish before the two-servers flow presses Back
- Let a contributor's TV prove a fix of what is shown, and keep the roadmap out of pull requests
- **platform**: The adapter answers what was decided by TV model and engine version
- **app**: Pin what a launch on an unknown title shows

### Fixed

- **nav**: Back goes to what is on the screen right after a dialog closes by itself
- **playback**: Preserve queued seeks when a native audio switch fails
- **playback**: Start HLS at the queued seek after an audio mismatch
- **detail**: Let the dark behind a title's text run out without an edge
- **player**: Keep every menu inside the window at 1280x720
- **server**: Return to the open server from a sign-in left unfinished
- **nav**: Reach a pill that starts where the one before it ends
- **player**: Keep the subtitle settings when nothing has played yet
- **settings**: Connection no longer slides into the list of sections under the focus
- **ci**: Deploy the site a second time when the first try fails
- **cards**: The series status sits at one height on every card, and badge texts are readable in full

## [0.11.1] - 2026-12-28

### Changed

- **claude**: Proven fixes merge once green, a release's gate is its pull request's, and a package names every way to what it changes
- **readme**: New screenshots of 0.11.0 from Silo's demo server, with the episode list and For You
- **roadmap**: Plan Live TV for Phase 5
- **changelog**: Leave out commits of a type the changelog has no section for

### Fixed

- **playback**: Prefer native HLS for compatible Dolby Vision 8.1 MKVs
- **playback**: Keep MKV available when offering native Dolby Vision HLS
- **playback**: Limit the Dolby Vision MKV workaround to LG C1 TVs on Chromium 79
- **player**: A focused button of the player's bar is a light glass that can be seen
- **playback**: Reanchor unbuffered Dolby Vision seeks on the LG C1
- **settings**: Start on the first section once profile settings arrive

## [0.11.0] - 2026-12-27

### Added

- **player**: The chapter list shows a picture for every chapter and names the one that plays
- **player**: Episode list in the player, the normal case
- **player**: The episode list's remaining states

### Changed

- **claude**: Mutation runs stay in CI, and the pull request's gate replaces local repeats
- A feature that is open for others to build gets an issue (#43)
- **roadmap**: The player's small additions, and what stays declined
- **roadmap**: Issue numbers for what is open to others, the chapter list on the TV, Dolby Vision 8.1 on the test TV
- **e2e**: The player bar's focus check reads the buttons once their transitions have ended
- **roadmap**: The episode list's normal case is built and seen on the TV, the chapter list too
- **claude**: Docs-only and test-only pull requests merge once green, and a package gets a branch of its own
- **settings**: The date tests no longer depend on the process time zone
- The speed test's retry check and the calendar's restart flow no longer race
- The calendar's and two date tests no longer depend on the process time zone
- **roadmap**: The episode list's remaining states are built and read out on the TV

### Fixed

- **ui**: Restore Flexbox spacing on older webOS TVs (#14)
- **player**: OK on a chapter no longer reopens the Chapters menu
- **ui**: The profile picker's and the library settings' loading skeletons have the shape of what follows
- **profiles**: The picker's skeleton draws as many tiles as the picker showed last
- **player**: A start that was overtaken no longer writes the quality and the subtitle choice
- **profiles**: What one profile read is dropped whenever another one opens, on every way

## [0.10.0] - 2026-12-26

### Added

- **for-you**: The For You tab shows the server's recommendation rows
- **app**: A screen that fails shows a message with a way on, and failures are recorded on the TV
- **shell**: The search magnifier stands left of the Home tab, with a larger symbol
- **player**: A library can be shuffled, and the end screen offers the shuffle's next title
- **calendar**: The Calendar tab shows a week of releases and airings
- **for-you**: Watch Tonight suggests one title at a time
- **settings**: Text size, text weight and high contrast, for this TV
- **player**: A collection, a series and a season can be shuffled
- **settings**: "Less motion" stops slides and fades on this TV
- **player**: Subtitles can be searched and downloaded from the player
- **calendar**: The head follows the web app: a heading, and the week in one panel
- **library**: The Collections view has a heading and says how many there are
- **player**: The menu buttons say what plays: the audio, the subtitle, the quality
- **player**: Forced and SDH subtitles are named on the button and in the menu
- **detail**: Subtitles can be searched and downloaded from a title's page
- **detail**: The picture shows brighter: the shade follows the text column
- **player**: The bar looks like the web player's: eased scrims, quiet discs
- **player**: The info panel names what it shows, and its subtitle row reads like the menu
- **ui**: One shape rule, list rows without frames, and nothing but a card grows with the focus

### Changed

- **roadmap**: The bar's grace period and glass and the settings' selection are confirmed on the TV
- **roadmap**: The rest of Phase 4 comes in two rounds, with two additions
- **api**: The specification of 2026-12-26, with the recommendations and the calendar
- **styles**: Every text size is a multiple of one scale factor
- **claude**: Tests check behaviour, new screens are shown first, and features stop sharing files
- **i18n**: The texts are kept in one file per group and language
- **e2e**: The fake server's routes are kept in one file per part of the app
- **e2e**: The flows and the reachability walks are kept in one file per part of the app
- Where a feature's texts, e2e flows and fake routes live now
- **profiles**: Leaving a profile drops every read but the server's own
- The magnifier stands before the Home tab
- The round for v0.10.0 and its design round, and three rules from it
- Timer counts give way to checks of what happens
- **tools**: The changelog helper's release test starts fewer processes and has a limit that fits a full run
- V0.10.0 is the released state in the roadmap and the README

### Fixed

- **calendar**: Room between the day strip and the first day's heading
- **shell**: Every profile that opens gets a new shell memory
- **cards**: Badges that do not fit are left out whole instead of overlapping
- **player**: The bar's focus is a soft wash, and nothing in it grows
- **player**: The Quality button reads "Auto" in German, which leaves the bar's labels room

## [0.9.3] - 2026-12-26

### Changed

- **roadmap**: V0.9.2 is released and the user reports it working on the test TV (#20)
- **roadmap**: The HLS start position, and what the server's log said about the marker
- **claude**: A fault has an issue before it is fixed, and a pull request has one topic
- **claude**: No link to a Claude session in commits, pull requests and issues
- **roadmap**: The HLS start position is confirmed on the TV

### Fixed

- **search**: Keep results visible below the top bar on webOS 6 (#18)
- **player**: An HLS stream starts loading where it is to play, not at the beginning of its playlist

## [0.9.2] - 2026-12-26

### Changed

- **roadmap**: The transport marker is built, the store round is on hold
- **roadmap**: 0.9.2 holds hardening only
- **claude**: Code stays compact and readable, and a fix replaces before it adds
- **player**: One owner of a load in the recovery, in place of three flags
- **player**: One record per load, and what ran for a replaced load or session ends with it
- **player**: One place holds a waiting seek and a Restore, and one rule says when they are due
- **player**: One session epoch says whether a late answer is still wanted, and the freeze count lives in the load
- **roadmap**: The player hardening for 0.9.2, and where a reconnect differs from the web player

### Fixed

- **player**: A player that a quality or track change replaced can no longer restart the new transcode
- **player**: A player that fails while a change is under way is recovered when the change brought no new stream
- **player**: A seek or a Restore asked while a failed stream is recovered waits for the stream the recovery brings
- **player**: A seek that waits for a stream survives that stream's failure, and counts as the position at once
- **player**: Before the first frame, the position follows every seek the player takes, and a reconnect ends when a picked stream plays
- **player**: A late answer no longer acts on a playback that was stopped, restarted or is being recovered
- **player**: A seek during a reconnect, or one the server did not take before the stream died, is where the stream comes back
- **player**: A seek that waits is where the next request for the playback goes
- **player**: The position the app reports is the player's own, as Silo's web player reports it
- **playback**: Preserve HDR fallback and measure Dolby Vision levels on webOS (#5)
- **player**: A reconnect keeps a seek made since it began, and a lost session starts anew where the viewer is by now

## [0.9.1] - 2026-12-25

### Changed

- **roadmap**: What issue #1 fixed, what is unknown and what is still to build
- **ci**: The CI run sets a release's version tag itself

### Fixed

- **player**: A stream that fails after a quality change recovers instead of ending the playback
- **player**: A media error of hls.js rebuilds the stream twice before it counts as a failure
- **player**: A change that stays on the stream no longer loads it again while paused
- **player**: A new load takes no events from the element before it, and no seek before its metadata
- **auth**: The sign-in code's wait never outlasts the code
- **platform**: A failed write no longer erases the other stored sign-ins
- **service**: The proxy refuses the TV's own network address and reaches IPv6 servers
- **cards**: Recognize Dolby Vision by its full name in combined badges

## [0.9.0] - 2026-12-23

### Added

- **nav**: OK held under the Magic Remote's cursor counts as a hold
- **cards**: A held OK on a title card opens a menu of its actions
- **cards**: A play disc on the card under the pointer
- **cards**: Removing a card asks nothing and offers Undo
- **cards**: The card menu and the play disc on episode and season cards
- **shell**: Search is a symbol beside the avatar, and the top bar shows the time
- **lists**: "Your Stuff" shows the favourites, the watchlist and the history
- **lists**: The favourites and the watchlist save their sort on the server
- **shell**: The top bar stays for a moment after the pointer has left it
- **settings**: A section shows its rows on OK, not on focus
- **shell**: A glass lies behind the top bar over scrolled content

### Changed

- **roadmap**: The first release through the parallel gate
- **roadmap**: The order after 0.8.0, and how card actions and the lists will work
- **api**: The specification of 2026-12-23, with the history removal and the undo of a dismissal
- **roadmap**: The three fixes of 0.8.0's last evening, seen on the TV
- **e2e**: The reachability audit closes every overlay it entered and fails when the focus does not stay
- **nav**: A held OK is handled in the navigation layer instead of in Home
- What the Magic Remote sends for a held OK while its cursor shows
- **e2e**: The audit's rule about open dialogs also watches the menus
- **ui**: Notices have one place for the whole app instead of living in the detail page
- **tv**: The scripts that drive the test TV, and the rules for it, as a project skill
- **player**: The skip pill's symbol and the scrubber's segment colours as in Silo's web player
- **roadmap**: The lists tab takes the web's name, search becomes a symbol beside the avatar
- **roadmap**: The play disc is confirmed on the TV
- **roadmap**: For You and the calendar move into the store round
- **roadmap**: The top bar's magnifier and clock are confirmed on the TV
- **roadmap**: The lists' removals, the single press of a held OK and the episode cards' menu are confirmed on the TV
- **roadmap**: The lists' saved sort is confirmed on the TV
- **settings**: The way from the sections into the rows is pinned down
- **readme**: "Your Stuff", the card actions and the top bar's clock
- **readme**: What 0.9.0 adds

### Fixed

- **player**: No timer outlives a session that the server ended
- **nav**: A held OK presses one thing once

## [0.8.0] - 2026-12-23

### Added

- **player**: The end screen drawn as Silo's web player draws it
- **detail**: Each YouTube trailer's card shows its own still

### Changed

- **roadmap**: HDR10 seen on the TV, the end screen and the loading cue, and HLS through the TV's own player as an idea
- **roadmap**: The loading cue measured on the TV, and HLS stays with hls.js there
- Playing from a card and the trailer cards' own stills, as decided
- **agents**: The implementer works on Opus
- Outside reports about webOS TVs no longer name their source
- **e2e**: The reachability audit returns to a node by focus instead of reloading the app
- **ci**: A version tag no longer starts the CI gate beside the release's own
- A change of look alone is checked lighter
- **roadmap**: The phone app as a remote is not planned
- **roadmap**: A webOS 6 TV is at hand for the tests on older TVs
- **e2e**: The reachability audit checks itself on small static pages
- **ci**: The gate runs as parallel jobs on GitHub, and one run verifies and publishes a release
- Three unit tests no longer depend on how fast the machine is
- The first run of the parallel gate on GitHub, and what v0.8.0 brings

### Fixed

- **player**: The loading cue stays until the first frame instead of going away and coming back
- **player**: The loading cue no longer leaves at the TV's early "playing" while it still seeks to the start
- **detail**: The Play button shows its progress as the web's thin line and no longer grows over its neighbour
- **detail**: The groups of the Cast & Crew row stand apart, with room for their label
- **detail**: The film on screen keeps its badges and watched tick in its box set row
- **nav**: Arrow keys no longer leave an open dialog for the page behind it
- **home**: Rows that arrive after a slow answer have their cards at once
- **nav**: The focus no longer jumps away after a dialog, panel or menu closes

## [0.7.0] - 2026-12-22

### Added

- **settings**: Marker confidence and source above the skip pill, and the limit learned from buffering with its reset
- **settings**: Show Next Up decides when the end screen comes, and the card at the credits is gone
- **settings**: The spoken, metadata and subtitle languages, the subtitle behaviour and forced subtitles
- **settings**: The app's language comes from the profile, and the TV remembers it per profile
- **settings**: The Appearance section, and the date format reaches every date the app writes
- **settings**: Home & Libraries: Home's preferences, and hiding and ordering the libraries
- **settings**: Connection: a speed test for this TV, and the profile at launch as a row

### Changed

- The TV's connection manager tells Wi-Fi from cable, and what its answer must not be read for
- **roadmap**: Settings built today are marked as not yet checked on the TV
- **roadmap**: What the TV walk of the settings showed
- **roadmap**: The TV walk of Home, the detail pages, the library and the search
- **roadmap**: The search for a short word matches the web app's
- **e2e**: The flow tests run in parallel, too
- **roadmap**: The three findings, the speed test and the launch row walked on the TV
- What v0.7.0 holds, and what comes next

### Fixed

- **home**: No line under the hero: its height is a whole number of pixels
- **nav**: Back lands on the element the page was left from, and the search opens its box sets and people

## [0.6.1] - 2026-12-22

### Changed

- **ci**: The gate gets 45 minutes on CI and 55 in the release run
- V0.6.0 was never published, and what v0.6.1 fixes in the settings screen

### Fixed

- **settings**: Back from a row returns to the section list and OK enters a section's rows on a slow machine too

## [0.6.0] - 2026-12-21

### Added

- **settings**: The settings screen shows its sections left and their rows right
- **settings**: The Playback section offers quality, bitrate, skipping and the skip intervals
- **playback**: The player holds Silo's control channel

### Changed

- **roadmap**: A faster launch is not needed
- **roadmap**: The player's control channel joins Phase 4
- **api**: The specification is fetched again and pins the settings' operations
- **e2e**: Every screen is walked with the arrow keys alone
- The Home key, the reachability audit, half stars and the control channel's probe
- **claude**: The full gate runs once per round, and what a TV in standby does
- The roadmap says where the project stands, and the README lists the settings and the dashboard control

### Fixed

- **playback**: The same stream plays on after the Home key
- **detail**: The star rating is saved in half stars, on the server's scale
- **playback**: A playback that stands still without saying so is loaded again

## [0.5.0] - 2026-12-21

### Added

- **app**: A start screen while the app loads
- **library**: One header row with a view switch, the number of titles, Sort and Filter
- **brand**: The painted Chute icon on the launcher and the start screen
- **boot**: The start screen's loading cue is a painted stroke
- **tools**: Tv:times holds its medians against time budgets

### Changed

- **settings**: The auto-play save test checks the row after the server's answer
- **claude**: Record the firmware's device changes and the new MemPalace wing
- **roadmap**: Put a hardening step before Phase 4 and add four TV extras
- **roadmap**: The start screen's hand-over is seamless on the TV
- **roadmap**: Record what the build does and does not lower in CSS
- **app**: Home builds rows ahead, a held key is paced and read screens stay in memory
- The library header, the smoothness step and what the TV measured
- **nav**: A held arrow key steps evenly on the TV's remote
- **tools**: Npm run tv:measure measures the navigation on the TV
- **tools**: Tv:measure compares the median of several warm passes
- **media**: Cards draw pictures at the size the screen shows, the hero reads its own backdrop
- Picture sizes, the hero's two layers and what the row step costs
- **roadmap**: The picture work as measured on the TV with the final build
- Older TVs are left out for now
- The encrypted sign-in, the HDR fallback and what the TV says about requiredACG
- **tools**: Tv:times measures launch, opening a title, playback start and a seek on the TV
- The library header that leaves with the top bar, and tv:times with its first TV numbers
- **readme**: New screenshots, taken on Silo's public demo server
- **claude**: Pictures in the repository come from Silo's public demo server
- **app**: [**BREAKING**] The app is called Chute, with the app ID io.github.thazzr.chute
- **storage**: The names of the device ID key and of the sealed record are pinned
- **readme**: The mark stands without its tile
- **roadmap**: The painted loading stroke is confirmed on the TV
- **e2e**: Two tests wait for the screen before they press a key
- The README, the roadmap and the install guide for the first release as Chute

### Fixed

- **playback**: Keep HDR, Dolby Vision and 4K in the device profile on new LG firmware
- **player**: The skip pill takes the focus as it appears and is reachable with the arrows
- **player**: A playback paused too long ends with a notice and can be continued
- **playback**: HDR follows the display query when the TV's HDR flag cannot be read
- **library**: The library header leaves with the top bar in every view
- **boot**: The loading stroke is painted first
- **boot**: The start screen stays until the launch's first real screen

### Security

- **security**: The stored sign-in is encrypted on the TV

## [0.4.0] - 2026-11-13

### Added

- **player**: Audio and subtitle menus, saved per series or movie, and a subtitle delay
- **player**: Start subtitles from the profile's subtitle settings, as Silo's web app does
- **player**: A slimmer bar with episode buttons, Lucide icons and the web player's seek preview
- **player**: Menus like Silo's web player, and auto-play next in the settings
- **player**: The subtitle appearance as Silo's web dialog, for the profile on all devices
- **detail**: The movie and series hero like Silo's web app
- **detail**: Play, watched, favourite, stars and a More menu like Silo's web app
- **detail**: Season posters, season pages and the episode grid like Silo's web app
- **detail**: The episode page with "More Episodes" like Silo's web app
- **detail**: Cast and crew, extras and "Trailer & mehr" like Silo's web app
- **detail**: Version, audio and subtitle pills like Silo's web app
- **cards**: Quality badges and the watch status on cards like Silo's web app
- **home**: Section titles in the viewer's language like Silo's web app
- **home**: The featured hero carousel on Home and the library tabs like Silo's web app
- **home**: Rows and card captions like Silo's web app
- **detail**: The cover beside the title, the text below at full width
- **nav**: Cards open their page, Play plays, and episode hops do not stack
- **player**: "Als Nächstes" at the credits and at the end, like Silo's web player
- **shell**: The top bar floats over the content
- **detail**: The crew of a season or an episode is a row of person cards
- **player**: The end screen keeps the episode playing in a mini player, as on the web
- **player**: The credits card follows the autoplay setting and keeps the screen while it is open
- **player**: The end screen's "Laufend" row reads the watch progress, as on the web
- **home**: A row drops the cards a row above already shows, where the server marks it

### Changed

- The app behaves like Silo's web app, with every viewer setting
- Only web settings that mean something on a TV; the web client is the reference
- Install guide for users, with Developer Mode and webOS Dev Manager
- No playback speed on the TV, Lucide icons, and the player like the web's
- No aspect ratio choice in the TV app
- **roadmap**: Detail pages like Silo's web app
- **api**: Set the profile headers in one place, and add the detail pages' API paths
- Mark the flows checked on the TV on 2026-11-11
- **api**: Pin the card overlay config, the catalog query and the facet search
- **agents**: Run mutants with --bail and a closed input from Python
- **settings**: Wait for the whole auto-play save before a test ends
- **home**: Smooth focus moves on the TV again
- Two flaky tests no longer race the server's answer
- **api**: Pin the watch progress and the section recipe catalogue
- Close Phase 3; shuffle and the subtitle search move to Phase 4

### Fixed

- **release**: Publish normal releases as the latest; only -rc style tags are pre-releases
- **player**: Subtitles sit just above the controls, and keep the web player's gap at rest
- **library**: The letter rail jumps to a letter instead of filtering by it
- **library**: Call the middle tab "Library" ("Mediathek"), as Silo's web app does
- **build**: Type-check the track menu screen test on Windows too
- **player**: Draw subtitle shadows, outlines and boxes exactly as Silo's web player
- **detail**: The synopsis gives way so the hero's buttons stay on screen
- **nav**: Scrolling back up shows the titles and headings above the focus
- **player**: OK and a click on the picture pause and resume
- **home**: The pointer no longer scrolls Home back to its top
- **shell**: A pointer resting on the top bar no longer keeps it shown
- **nav**: A resting pointer no longer takes the focus when the page moves under it
- **nav**: The first or remembered focus no longer lands wrong when content arrives late
- **profiles**: A profile the server no longer accepts is locked and picked again

## [0.3.0] - 2026-11-11

### Added

- **build**: Project scaffold and webOS build for Chromium 79
- **tools**: Gate, changelog tool and E2E tests over file://
- **platform**: Luna bridge, device and media probes, JS proxy service
- **probe**: TV probe screen, CORS probe and tv-eval tool
- **api**: Generated Silo client, transport layer and token refresh
- **app**: Server check, device-code sign-in, profile picker, first title list
- **playback**: Test playback through Silo playback protocol v3
- **nav**: Spatial navigation, screen stack with focus memory, exit popup, design tokens
- **shell**: Top bar with tabs, avatar menu and server branding
- **servers**: Several servers with their own sign-in, server list, password sign-in
- **profiles**: Profile picker with avatars, kids profiles, create profile, profile at launch
- **shell**: Confirm sign-out from the avatar menu
- **home**: Server home sections as rows of cards with a hero
- **detail**: Detail pages for movies and series with seasons and episodes
- **library**: Movies and Series tabs with recommended rows, browse, filters, alphabet and collections
- **player**: Resume rewatches, resume Continue Watching directly, rewind on resume
- **person**: Person pages with filmography; long texts scroll in the text dialog
- **boxset**: Box set pages, a box set row on movie pages, and box set cards
- **search**: Search tab with an on-screen keyboard, box sets, people and episodes
- **nav**: The Magic Remote wheel scrolls lists
- **library**: Content-rating filter in Browse
- **library**: Watch-state filter in Browse, behind a server probe
- **settings**: Read the profile's effective settings; title art follows ui.title_art
- **spoilers**: Hide unwatched episodes' stills and descriptions when the profile asks
- **detail**: Trailers & More with local extras and a YouTube hand-off
- **detail**: Theme music on detail pages when the profile turns it on
- **detail**: AI translation of descriptions on detail pages
- **settings**: Typed profile settings for the player
- **player**: Playback core for the full player
- **player**: On-screen controls, skips and scrubbing with the remote
- **player**: Scrub previews from trickplay and chapter marks
- **player**: Skip intro, recap and credits
- **player**: Subtitles drawn by the app in the profile's appearance
- **player**: Options panel with info, quality, auto-play next and chapters
- **player**: Overlay in the layout of Silo's web player
- **player**: Fall back to the previous quality when a change does not play
- **player**: Two-column info, a clock above the scrubber and an app language setting
- **settings**: Subtitle appearance for this TV, with a live preview
- **player**: Honour the profile's bitrate cap and keep a seek made during a replan
- **player**: Lower the quality when playback keeps buffering

### Changed

- Adopt the development process from core and add the roadmap
- **claude**: Set permissions for project commands
- **claude**: Record the dev account
- **claude**: Restrict package installs and git output options
- Remove user-specific details from the repository
- AGPL-3.0-or-later license and release goals
- Switch the repository language to English
- Make the LG Content Store the final goal
- Record the first TV probe results
- Plan a Samsung Tizen port after the LG release
- **roadmap**: Phase 0 built, waiting for the TV device test
- **platform**: Put everything webOS-specific behind a Platform adapter
- Rename the working title to silo-tv and the app ID to io.github.thazzr.silotv
- **roadmap**: Keep the TV app dark only
- Phase 1 built, waiting for the TV device test
- Phase 2 state and the resume plan
- **e2e**: Detail page scrolls up without native scrolling; long season rows stay visible
- **detail**: Permanent compositor layers over the backdrop; even scroll up and down
- **api**: Person and box-set operations in the generated client
- **media**: Rows and grids redraw only what a focus move changes; artwork arrives before it is seen
- **tools**: CPU profiles from the TV and a readable profiling build
- **nav**: Arrow keys in rows and grids move by index; DOM focus never scrolls on its own
- Phase 2 search, person pages, box sets and TV performance in the roadmap
- **api**: Settings, theme music, AI translation and capability operations
- **license**: Relicense under MPL-2.0
- **repo**: No machine-specific paths in the repository
- Phase 2 state after filters, title art, spoilers and Trailers & More
- Phase 2 built; theme music and AI translation in the roadmap
- **readme**: Screenshots and a fuller README; commits under the name Thazzr
- **gitignore**: Ignore the Playwright MCP browser output
- **api**: Trickplay, audio and subtitle preferences, subtitle search, shuffles
- **lint**: Ignore agent worktrees and Playwright MCP output
- **roadmap**: Phase 3 state after the playback core, controls, skips and subtitles
- **roadmap**: Decisions for the rest of Phase 3
- **roadmap**: Player overlay in the layout of Silo's web player
- README and roadmap after the TV tests of the player
- **player**: Split the playback controller into modules
- **security**: Pin the refresh edge cases and the progress single flight
- README and roadmap after the player polish, the controller split and the token changes
- **player**: Unit tests for the session modules
- **roadmap**: The player polish, the language choice and the token changes pass the TV test
- **e2e**: Wait for the state the next key needs, so the suite holds on slow machines
- CI and mutation score badges, how the quality checks can be verified
- **tools**: Keep the CI job's summary and outputs out of the baseline CLI tests
- **playback**: Pin the device profile, image prefetch and service transport row by row
- A shorter README with live test results, and a development guide for everything else
- **readme**: Give the feature table a header row
- **playback**: Pin playback recovery, the code sign-in and the navigation adapter
- Contribution guide, security policy, issue forms and release instructions
- **features**: Pin the requests of the library, search, home and detail queries
- No dead code in the repository

### Fixed

- **player**: Diagnostics overlay readable on the TV
- **ui**: TV test findings: tabs switch on OK only, visible progress bars, a steady detail page
- **detail**: The hero holds tall content, blocks snap to measured tops, smoother scroll
- **detail**: Softer page scroll on the TV
- **nav**: The Magic Remote pointer moves the focus but never scrolls
- **home**: Rows load at once; API requests give up after 30 s
- **player**: Stop the session only after the video is unloaded
- **player**: Play HLS with hls.js, so transcodes play on webOS
- **profiles**: Centre the PIN entry and show a backspace key
- **library**: The filter panel moves the focus to the first facet when it arrives late
- **settings**: Keep newer subtitle edits over a late reset and retry failed saves

### Security

- **sec-service**: Restrict the JS proxy service to this app and safe targets
- **security**: Keep the access token in memory and out of HLS and subtitle URLs
- **sec-ci**: Keep the release token away from third-party code


