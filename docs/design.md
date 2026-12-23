# Design

The app should feel like a Silo app on the TV without using Silo's logo, wordmark or icons (Silo trademark policy: colours and the general look may be reused, the marks may not). The visual language follows Silo's own TV clients: dark, monochrome, content first, with focus shown by light fills and outlines instead of colour. Values below are this project's own tokens; they are not copied code.

All sizes are CSS pixels on the 1920×1080 layout. A TV renders it at device pixel ratio 1 or 2, depending on its model and firmware.

## Tokens

| Token | Value | Use |
|---|---|---|
| `--bg` | `#000000` | page background |
| `--surface` | `#0A0A0A` | cards at rest, panels |
| `--surface-raised` | `#15171C` | dialogs, menus, the exit popup |
| `--text` | `#EDEDED` | primary text |
| `--text-secondary` | `rgba(237, 237, 237, 0.6)` | metadata, hints |
| `--hairline` | `rgba(255, 255, 255, 0.12)` | dividers |
| `--chrome` | `rgba(255, 255, 255, 0.07)` fill, `rgba(255, 255, 255, 0.09)` border | pills, chips, inputs at rest |
| `--chrome-selected` | `rgba(255, 255, 255, 0.14)` fill | selected pill or tab |
| `--focus-fill` | `#FFFFFF` with black content | focused buttons and pills |
| `--focus-ring` | 4 px `rgba(255, 255, 255, 0.7)` inside the edge | focused cards |
| `--accent` | none by default; the server's branding accent when it keeps 4.5:1 contrast on `--bg` | small highlights only, never the only focus cue |
| `--error` / `--warning` / `--danger` | `#FF6961` / `#F4C869` / `#FF453A` | messages, sign out |
| `--notice-info` | `#7CC4F5` | the edge of a server message's card in the player; a warning's card uses `--warning` |
| `--progress` | fill `#FFFFFF` (or the server accent when it passes the contrast rule) on a track of `rgba(0, 0, 0, 0.6)` with a 1 px `rgba(255, 255, 255, 0.35)` outline, 6 px high, radius 3 px, inset 10 px from the left, right and bottom edge of the artwork | progress on cards and in the player – it must stay visible on bright artwork (TV test 2026-11-09: a 4 px light bar on the edge of bright posters was almost invisible) |
| `--segment-intro` / `-recap` / `-credits` / `-preview` | `81, 162, 255` / `255, 137, 4` / `194, 122, 255` / `0, 211, 242` (bare channels, drawn at 45 %) | the scrubber's marked stretches and the dot on the preview card, in the colours of Silo's web player (blue, orange, purple, cyan) |
| `--radius-card` | 16 px | every card and still, as in Silo's web app (`rounded-xl`) |
| `--font` | Inter (OFL), bundled: Regular 400, Medium 500, SemiBold 600, Bold 700 | everything; tabular digits for timecodes |

## Layout

- Safe area: 5 % (96 px left/right, 54 px top/bottom) for anything that must stay visible; full-bleed artwork may extend under it.
- Side inset 88 px for the top bar and the home hero; 80 px for row headers and grids; 100 px on detail pages.
- Library header: one row 16 px under the top bar, 75 px high, 16 px above the content (`--library-head` 107 px). It is drawn above the top bar's fade, which reaches 240 px down and would dim the header's controls; dialogs and menus stay above it. With several libraries their switch is a row of its own above it, 16 px apart (198 px). The views switch starts at the 80 px inset and Browse's tools end at it on the right. The header leaves and returns with the top bar, in every view (user decision 2026-12-20): gone while the focus is in the Recommended rows or the grid has scrolled, back at the top or when the pointer reaches the top edge, with the bar's own slide and fade. It takes the bar's state from the shell and keeps the bar shown while the focus or a moving pointer is on it. Where bar and header stood no strip stays empty: the grid, and the rows of a Recommended view without a hero, are drawn up to the window's top edge, and every card keeps its place.
- Poster card 176×264 in rows, 260×390 in browse grids; landscape card 360×200 for Continue Watching and other in-progress rows.
- Card gap 40 px; rows 10 px apart plus 14 px padding above and below each strip.

## Pictures

- A picture is asked for at the width its slot takes on the screen: the slot's CSS width, its focus scale included, times the window's device pixel ratio, rounded up (`requestedWidth` in `src/ui/media/cardInfo.ts`). The ratio is read when the request is made, because a firmware update moved the test TV from 2 to 1. The server answers with the narrowest size of its ladder that is at least as wide, so at ratio 1 a row poster (185 px) and a grid poster (260 px) are the 300 px picture.
- Landscape cards (315 px) draw the 300 px backdrop at every ratio. The server's backdrop ladder has nothing between 300 and 1920, and a full-HD picture per card made the row heavy on the TV (see `docs/roadmap.md`).
- Full-bleed backdrops are asked for at 1920: the featured carousel, a title's page, a box set's page.
- The hero under a focused card draws two layers. The card's own small backdrop is there as soon as the hero follows the card. Over it comes the full-HD one from the title's own read, once no arrow key has been pressed for 600 ms; it fades in when it has loaded (240 ms, opacity only). The title's page finds that read in the cache when the card is opened.

## Type (px, weight)

- Home hero title 84 (700), meta 20 (500, secondary), synopsis 22 (400, secondary).
- Row title 36 (600); card title 24 (500, 600 when focused); card second line 20 (400).
- Top bar tab 26 (600).
- Library header: segment 26 (600, selected 700), Sort and Filter 24 (600), number of titles 22 (500, secondary).
- Detail title 84 (700), metadata 24 (500), synopsis 26 (400), section header 36 (600).
- First-run headline 88 (700), body 28 (400). Profile picker title 64 (700).
- Player title 36 (600), series line 20 (500).
- Nothing below 20 px (LG checklist).

## Focus and interaction

- **Cards:** scale 1.05 on whole pixels, the 4 px inner ring, a soft shadow (black 50 %, 20 px blur, 10 px down). Animate only `transform` and `opacity`, 150 ms ease-out.
- **Buttons and pills:** focused = white fill with black content; scale 1.04 for fields and the library's Sort and Filter buttons, no scale for others.
- **Segmented switch** (the library's views and its library chooser, after the web app's): one capsule (white 7 % fill) with the segments inside it edge to edge, each the full 75 px high; the capsule's 2 px outline in white 10 % is drawn over them, so a fill reaches the capsule's edge. Unselected labels are secondary text; the selected segment has a white 20 % fill and white, bold text; the focused one has the white focus fill and does not scale. A segment is as wide as its bold label, so choosing a view moves nothing. The switch is always entered on its selected segment, from every side; Right from its last segment goes to Sort, and Up from the Browse grid to the tool used last.
- **Page scroll** (detail page): `--scroll-transition`, 400 ms `cubic-bezier(0.33, 1, 0.68, 1)` (ease-out cubic), transform only, the page on its own compositor layer (`will-change: transform`). The focused block's first line sits on the top safe-area line (54 px), measured from the real layout; blocks above it fade out (opacity), so nothing shows half-cut at the top. Once scrolled, the backdrop is dimmed to at least 85 % black across the full width.
- **Animating over large images** (TV rule, measured on webOS 24 at 4K raster): an element that fades or moves over a full-screen picture, and the picture itself, sit on permanent compositor layers (`will-change`). Without that, every transition start and end promotes or demotes a layer and re-rasters the picture, which costs a visible ~80 ms frame.
- **Every focusable element has a visible focus state and a hover state** (Magic Remote pointer); hover moves focus. Targets are at least 75×75 px.
- **The pointer never scrolls** (user decision 2026-11-09, TV test): hover moves the focus where the element is, and nothing moves for it, neither a page, a row strip, a grid nor a native scroll box, so a half-visible card at the edge cannot slide away under the cursor. Only the wheel and the arrow keys scroll; the next key press moves on from the hovered element and brings the element it reaches into view. Code (`src/app/nav/origin.ts`): `focusFromPointer()` is true while the focused element is the one the pointer focused; every scroll-to-focus path checks it.
- **Tabs and pills switch only on activation** (OK or a pointer click), never on focus or hover, for every bar: top bar, library views, seasons, and the settings' list of sections. The shown tab keeps a "selected" mark that differs from focus. Down from a focused tab that is not selected enters the content that is shown; coming back up lands on the selected tab (user decision 2026-11-09).
- **The top bar** holds, from the left: the server's mark and name, the row of tabs (the places of the library), and a right group of search, the time of day and the profile. Search is a round symbol button with Lucide's magnifier, the same size and focus ring as the avatar button (75 px). While the search screen is shown it is selected: the selected tab's fill and the accent as a 4 px crescent at its foot, which still shows under the focus ring. The time is plain text in the secondary colour, 24 px, in the profile's time format, at a fixed width of 120 px so that nothing beside it moves when it turns; it is no control and the arrow keys pass it. In a window up to 1600 px wide the six tabs leave the server its mark alone: the name is hidden, the tabs' side padding is 9 px instead of 32, and the gaps are 16 px in the bar and 4 px between tabs and between the buttons of the right group. The player shows no clock.
- **A bar the pointer brought** (the content is away from its top) stays while the pointer moves on it, on the strip along the top edge or on the library header, and for 800 ms after it has left, so that one pixel too far is no loss; coming back in that time keeps it and a later leave starts a full period. A key press and the wheel turned down hide it at once; the wheel turned up does not.
- **A tab with views** (a library, "Your Stuff") has one header row: the view switch on the left, the grid's tools on the right (the count, the sort with its name, the filter or type). Where the row is too narrow the switch keeps its width, the sort's name ends in an ellipsis, and up to 1600 px the count is hidden. Back closes an open panel first, then goes from the grid or a tool to the selected view's pill (with several libraries, from there to the selected library's pill); from there on the shell's rule for Back applies.
- **A held arrow key** moves the focus on every second repeat of the remote, about ten times a second, in the navigation layer and so on every screen; a single press always moves. A TV draws a focus move slower than the remote repeats, and moves that queue up keep the focus running after the key is released. The limit is 75 ms (`HELD_STEP_MS`): a webOS remote repeats every 42–58 ms after a first pause of half a second, so 75 lies clear of one repeat and of two, and the steps come evenly. The player's own seek keys are not part of it.
- **Rows of cards on Home:** the rows from 1 above to 2 below the focused row are built at once, and no row is taken down while arrow keys arrive. After 450 ms without one the window settles to 2 above and 3 below; it never holds more than 8 rows.
- **Focus memory:** returning to a screen or row restores the item that was focused; Back lands on the card you came from.
- **Back:** goes one step back; on the entry screen it opens the exit popup ("Exit the app?" – Exit / Cancel, Cancel focused), Exit calls `platform.exitApp()`.
- **Loading:** skeletons shaped like the layout they replace; a spinner only inside buttons and the player.
- **Play disc:** under the pointer, and only from its movement, a title card that can play shows a round disc in the middle of its picture: `#E8E8EC` with a `#141417` Play symbol, 88 px (the symbol 42 % of it), growing to 1.1 while the cursor is on it. A click on it plays, a click beside it opens the page; a key press takes it away. It is no stop for the arrow keys and exists only on the card that shows it. Its size, opacity and colours are custom properties on `.card` (`--card-play-*`).
- **Notices:** what an action did or could not do is said in one line at the bottom left inside the safe area (raised surface, hairline border, body size), over every screen and its dialogs, for 4 s; a new notice takes the place of the one shown. It is no control: it never takes the focus and lets the pointer through. The player shows none (it has its own notices) and takes a shown one away when it opens.
  - **A notice with a button** ("Removed from Continue Watching", "Undo") stands in the same place for 6 s. Its button is a full target and has the focus; the text beside it still lets the pointer through. An arrow key, Back, the end of its time or a plain notice close it, and the focus goes to where it came from. It is a dialog that is not modal, named by its text, and the page behind it does not move.

## Icon and mark

The mark is a play triangle made of three brush strokes, pulled from top to bottom: a long blue one, a shorter red one and a short orange one, in Silo's three colours (user decisions 2026-12-20). It is painted, not drawn: flat, matte paint in a few tones per colour, ragged where the brush lands and thinning out where it runs dry. Silo's own logo, wordmark and icons are not used.

- **Files:** the launcher icons `public/icon.png` (80×80) and `public/largeIcon.png` (130×130) on a calm night-blue tile, and the masters in `art/`: `icon-1024.png` (full detail), `icon-small-1024.png` (simplified, with fewer and bolder streaks; the two launcher icons are scaled from it), `mark.png` (the mark alone on a transparent ground), `mark-384.png` (the same, 384 px high, for the README) and `mark-splash.png` (the mark as it stands on the start screen).
- The pictures are artwork: nothing in the repository regenerates them, and the bundle check holds the launcher icons to their sizes. A new size is scaled from a master, the small ones from the simplified master.
- The mark stands without its tile wherever the ground is the page's own (the start screen, the README); the tile belongs to the launcher icons.

## Start screen

One picture, shown twice: by webOS while the app loads (`public/splash.png`, the `splashBackground` of `appinfo.json`) and by the boot view in `index.html`, which is on screen from the first paint until the launch's first real screen is there. The hand-over from the picture must not be visible, so `e2e/boot.spec.ts` compares the two pixel for pixel.

- **Picture** (1920×1080, `npm run splash`): black; the mark (`art/mark-splash.png`, 91×132 px, shown unscaled with its top left at (927, 380), which puts its painted centre at x 960, y 445); the name in Inter 500 at 64 px, centred, on the line from y 571 to 635; nothing else. The place of the loading stroke under the name stays empty, and there is no other text (LG: as little text as possible on a splash).
- **Boot view:** the picture scaled to the viewport, and under the name a painted stroke (`public/boot-stroke.png`, 331×29 px, with its top left at (795, 684)): one pull from left to right in the mark's colours, a third each, blue running through violet into red and through red-orange into orange (user decisions 2026-12-20: a stroke instead of a framed bar, equal thirds, soft runs through the mixed colours). It is painted again and again in a loop of 2.8 s, and painting comes first (user decision 2026-12-21: with the whole stroke in the still, the first thing to move was its fading). The loop starts in the picture's state, with nothing seen: a black cover with a ragged edge (`public/boot-cover.png`) slides away to the right and unveils the stroke over 1.5 s, the stroke stands, fades out, and returns under the cover, which has jumped back meanwhile. Only the cover's `transform` and the stroke's `opacity` change, each on a layer of its own, so the loop keeps running while the bundle loads. It tells that the app is loading, not how far it is. It is decorative (`aria-hidden`).
- **How long it stays:** the boot view is one element beside the app's root, over everything the app draws, and `src/app/bootView.ts` removes it once and for good. It goes at the app's first commit, except while a launch with a stored sign-in is only on its way to Home (the profiles are being read, or the remembered or only profile is being opened): then it stays, its stroke running on, until Home's shell is there. Without that wait the profile screen's loading rows flashed between the start screen and Home (user finding on the TV, 2026-12-21). It goes at once when there is something to see or do (a PIN, the profile list, an error, the sign-in), and on any key press, so that nothing a key opens stays hidden under it.
- Mark and name are part of the picture (`scripts/generate-splash.mjs`); the stroke's and the cover's places stand in the inline style of `index.html`, which must keep clear of the name's line. The stroke and the cover are artwork in `public/`, used by the boot view alone.

## Player

- **Overlay:** hides 5 s after the last key press. Exit at the top left, a full-width scrubber, the title and episode line below it, playback controls in the middle and the menu buttons on the right. Menus open above their button.
- **Bottom-right corner:** it holds one pill at a time.
  - The skip pill (intro, recap, credits, preview) wins over the buffering prompt.
  - The skip pill carries the web player's symbol after its label (Lucide `SkipForward`, filled, 36 px beside the 28 px text), the same for every kind and for "Watch intro".
  - With the profile's marker switches on, a small label sits right above the skip pill, right-aligned with it, and moves and leaves with it: 20 px text in `--text-secondary` on `rgba(21, 23, 28, 0.85)`, radius 20 px, padding 6 × 16 px, 12 px above the pill, no border, shadow or animation, never focused and never hit by the pointer. It reads the confidence ("90%", German "90 %") and the source ("Detected", "Edited", or the provider's name) joined by " · ", each only when its switch is on and the marker has it; with nothing to say there is no label. It shows for all four kinds and for "Watch intro".
  - A new skip pill takes the focus as it appears, also while the overlay shows, unless a scrub runs, a skip waits for its commit, or a menu or Info is open (user decision 2026-11-17).
  - While the overlay is hidden, the skip pill keeps the focus for as long as it shows, so OK skips during the whole segment. Up or Down then opens the overlay on the pill. Only "Watch intro", which lasts 5 s, shows a fill (user decision 2026-11-17).
  - In the overlay the pill stands above the scrubber's right end: Up from the scrubber reaches it, Down returns to the scrubber, Up goes on to Exit, and Right from the last button of the row reaches it too.
  - The buffering prompt ("Lower quality" / "Keep quality") and the undo pill ("Restore quality") hold the focus for 15 s, with a countdown line along their bottom edge that freezes while playback is paused (user decision 2026-11-11).
- **Menus and the Info panel** are slightly translucent `--surface-raised`. An applied pick closes the menu with the focus back on its button.
- **Paused too long:** when the server ends a session that stayed paused too long, a notice takes the player's place: one sentence in the normal text colour (it is not an error, so no error colour and no details line), "Fortsetzen bei {time}" with the focus, and "Zurück" below it. OK, Play and Play/Pause continue where the viewer paused; Back leaves the player (user decision 2026-12-20).
- **Messages from the server:** an administrator's message, and the server's notice that it restarts or shuts down, show as a card at the top centre inside the safe area, at most 900 px wide: a title (28 px, semibold, two lines at most) and the text under it (24 px, six lines at most) on an opaque dark surface, with a 6 px bar on its left edge in `--notice-info` for a message and `--warning` for a notice. It stays 8 s (the time stands while the app is hidden), fades by opacity, takes no focus and does not pause; a new one replaces it. It sits above the end screen too. The Exit button (top left) and the bar's title line (bottom) stay free.
- **Ended by an administrator:** a notice in the player's place, like the paused-too-long one: the heading says that an administrator ended the session (or carries the server's own title), the reason stands under it when one was given, and "Zurück" has the focus; OK and Back leave the player.

## Settings

Two panes inside the screen frame, like Silo's web app (user decision 2026-12-21): the sections as a list on the left (about 420 px), the rows of one section on the right.

- **Sections:** Playback, Language & Subtitles, This TV, and later Appearance, Home & Libraries and Connection. A section is listed only when it has a row to show, so a server that knows none of a section's settings does not show the section.
- **Which rows show:** those of the selected section. A section is selected only when it is activated, with OK or a click, like a tab (user decision 2026-12-23: with the rows following the focus, everything jumped on the way down the list). The selected entry has the selected tab's fill and the accent as a 4 px bar at its left edge, which still shows under the focus; without a server accent the bar takes the text's colour.
- **Keys:** the screen opens on the first section, selected. Up and Down in the list move the focus only: nothing is drawn or asked of the server for a section that is passed. OK selects the focused section, shows its rows from the top and leaves the focus on the entry. Right from any entry enters the rows of the selected section, on the row that last had the focus there; Left from a row's left edge and Back return to the selected entry; Back on the list leaves the screen. Up and Down stay inside a pane. Left and Right walk a row's pills in their order, also where a narrow window wraps them.
- **Pointer:** moving over a section moves the focus only, a click selects it. The rows scroll with the focus by a transform, never under the pointer.
- **A row** is a title, a hint, a line that says what the setting applies to ("this profile on all devices" or "only this TV"), and its control: pills for a few choices, an entry that opens a dialog for more.
- **Groups:** a section with many rows names its groups with a small heading above the first row of each (Playback: Quality, Skipping, Next episode, Skip intervals). A heading takes no focus, and one whose rows the server does not know is not drawn.
- **A long list of choices** (the maximum bitrate, Show Next Up, the three languages) opens in the dialog the detail page uses for its choices: it opens on the current value, which carries the check mark; OK picks and closes, Back closes without a change, and the focus returns to the row.
- **Saving:** a pick is sent at once and the row shows what the server answered, not what was pressed. While the answer is awaited the row takes no second pick; when the write fails, the row keeps its value and a line under it says that it was not saved, until the next write succeeds or the section is left.
- **A setting with three rows** (title art): the switch, "Apply to all devices" and, while a choice is stored, the button "Use the server's default". One line under the second row says where the value in effect comes from (every device, this TV, the server's default with its value) and stands in for the scope line. The three rows are busy together.
- **A setting with a server default** (the Next Up mode, new episodes first, title art): while the profile holds no value the row marks the server's default and a line says so ("Using the server's default (Off)."); once it holds one, a button "Use the server's default" stands under the row and returns to it.
- **A list to arrange** (the libraries): one row per entry with its name, its state in the hint's look ("Shown", "Hidden"), the two pills and two square buttons with an arrow up and down. A move keeps the focus on the pressed arrow, so several presses carry an entry along. A control whose press would change nothing (the first entry's Up, "Show all" with nothing hidden) is dimmed and Left and Right pass over it.
- **A preview line** (date and time): the current moment written by the two formats in effect, in the hint's look, with the date format's row.
- **A line of information with an action** (the limit learned from buffering, under the buffering row): the fact as the row's name, the scope line, and one button of the pills' look ("Reset"). The row exists only while there is something to show; when it leaves while it holds the focus, the focus goes to the row above it. While the action runs the button is disabled, and a failure is said under the name until the next try.
- **A reading with an action** (the connection speed): the name, the reading and what follows from it as two lines in the hint's look, the scope line, then one button of the pills' look. While the action runs the button is disabled and names what it does ("Testing…"); the reading changes only when the server's new value is here. What went wrong stands under the button in the error's look until the next try or the next success; a wait the server asks for stands there in the hint's look and leaves when the time is up.
- **Height:** both panes reach down to the bottom safe-area margin.

## Branding from the server

`GET /api/v2/theme/branding` may provide a server name, a mark, a wordmark, a sign-in background, a sign-in subtitle and an accent colour. The app shows the mark in the server list and the top bar, the wordmark and background on the server and sign-in screens, and the accent only where it passes the contrast check above. Without branding it shows the server's name (or host) and a neutral initial badge. The app's own launcher icon is fixed in the package and never changes per server.
