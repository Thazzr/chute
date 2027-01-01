---
title: The player
order: 5
---

# The player

## Starting

Choose **Play** or **Resume** on a title's page, or play a card directly. While the video loads you see **Loading …**

If you stopped earlier, the app continues there. With **Rewind on resume** set in the [settings](settings.md), it skips back a few seconds so you find your way into the scene.

## The bar

Press any arrow key to show the bar. It hides again after five seconds without a key press.

![The player's bar with Exit at the top left, the timeline, the transport buttons in the middle and the menu buttons on the right](/img/player-bar.webp)

- **Exit** at the top left leaves the player.
- The **timeline** runs across the screen. It shows what has loaded, chapter marks, and the intro, recap and credits in colour. The clock above its right end shows the time.
- In the middle: **Previous episode**, skip back, **Play** / **Pause**, skip forward, **Next episode**. The episode buttons show for series only.
- On the right, the menu buttons: **Episodes**, **Audio**, **Chapters**, **Just said**, **Subtitles**, the gear and **Info**. A button shows only when the title has something for it. The gear shows the quality that plays; its menu holds the quality and the sleep timer.

## While paused

Pause, and the app tells you what you are watching: the title, the year or the episode, the description and the cast. **Back** hides it together with the bar and leaves the plain picture; any arrow key brings both back.

Beside the text stands a QR code. Scan it with your phone to open the film or the episode on IMDb or TMDB, for example to look up an actor. The code is missing when your server does not know the title there, and while you shuffle episodes. To do without it, turn off **QR code on pause** under **Settings → This TV**.

![A paused film: its title art, the year, the description and the cast above the player's bar](/img/player-paused.webp)

## Skipping and seeking

With the focus on the timeline:

- A short press on **Left** or **Right** skips by your steps (**Rewind** and **Fast-forward** in the settings). Quick presses add up to one jump.
- Holding **Left** or **Right** scans through the title, first at 2× and up to 16×. A small preview picture shows where you are, when the server has previews. Press **OK** to play from there, or **Back** to cancel.
- The remote's Rewind and Fast Forward keys scan too.

All keys are listed under [The remote](remote.md#in-the-player).

## Skip intro, recap and credits

When the server knows where an intro, a recap or the credits are, a button appears at the bottom right: **Skip intro**, **Skip recap** or **Skip credits**. It has the focus as it appears, so one press on **OK** skips. **Back** hides it.

Where only the credits are left of an episode, the button says **Next episode** and starts that at once.

In the settings you choose whether intros are skipped **Never**, on request (**Ask**) or **Automatically**. After an automatic skip, **Watch intro** takes you back for a few seconds.

## The menus

A menu opens above its button. Choose an entry with **OK**. **Back** closes the menu without a change.

### Episodes

The seasons and episodes of the series, opened on the episode that plays. Choose another one to switch to it.

When the seasons do not fit in one line, two arrows appear beside them as soon as you move the Magic Remote's pointer. A click turns the seasons by a page. With the keys, **Left** and **Right** reach every season.

### Audio

The audio tracks, each with its language, format and channels. It shows when the title has two or more tracks. Your pick is remembered for the series or the movie.

### Chapters

The title's chapters, with pictures. The one that plays says **Now playing**. OK jumps to a chapter.

### Just said

Missed a line? **Just said**, the speech bubble, lists the last lines that were spoken in the 30 seconds before you opened it. OK on a line plays it again. The first time, it can take a few seconds until the server has read the subtitles.

It works for movies and episodes that have subtitles as text. When there are none in your language, it shows the lines in another one and says which.

The button is there only when your server offers it, and Silo has it off by default. The server's owner turns it on by starting the server with the environment variable `SILO_DIALOGUE_ENABLED=true`. It needs no AI provider, and no subtitle text leaves the server for it.

### Subtitles


- The subtitle tracks, and **Off**. **Forced** marks a track for foreign-language dialogue only, **SDH** one for the hard of hearing.
- **Delay:** moves the subtitles earlier or later in steps of 100 ms, when they do not match the speech. **Reset** returns to zero.
- **Appearance…:** size, font, colours, background and position, with a live preview. It is saved for your profile on all devices.
- **Search subtitles…:** searches your server's subtitle providers and downloads the one you choose. It shows only when the server has providers.

### Quality

![The Quality menu open in the player, with Auto and the available qualities](/img/player-quality-menu.webp)

**Auto** plays the original file whenever your TV and connection can handle it. The other entries are lower qualities with their bitrates, which the server converts for you. A change holds for the title that plays. Your usual quality is **Preferred quality** in the settings.

### Sleep timer

In the gear's menu, below the quality: choose 15 to 90 minutes, or **At the end of this episode** (**At the end of this film**). When the time is up, playback pauses, and no other episode starts by itself. The menu says how many minutes are left. The timer goes along to the next episode and ends when you leave the player. **Off** stops it.

The TV itself stays on. To switch it off, use the TV's own sleep timer.

### Info

**Info** shows how the title plays: the method (**Direct play**, **Remux** or **Transcode**), the video and audio formats, the buffer and the connection. The blue key on the remote opens it too. It is the first place to look when something is wrong. See [Playback problems](../help/playback-problems.md).

![The Info panel open in the player with the Playback and Source file columns](/img/player-info-panel.webp)

## At the end of an episode

Shortly before an episode ends, the **Up next** screen appears. The episode keeps playing in a small picture on the left, and the next one is described on the right. Press **OK** on the small picture to return to the full one.

![The Up next screen with the episode still playing in a small picture and the next episode beside it](/img/player-up-next.webp)

- **Play Next Up** starts the next episode now. Otherwise it starts by itself as this one ends; the countdown shows how long that is.
- **Auto-play** switches that off and on.
- **Close** stays with the current episode.
- **On Deck**, under the small picture, shows other titles you are in the middle of. **Left** leads there, **Right** back to the next episode.
- **Coming Up** takes that place when nothing is on deck: up to three episodes after the next one. Choose one with **OK** to jump ahead.
- **More like this** takes it after the last episode of a series: titles your server recommends. **OK** opens a title's page.

When the screen comes is **Show Next Up** in the settings. After several episodes that started on their own, the next one waits for you. That number is **Still watching?** in the settings.

A movie ends on its page.

## Notices while you watch

- **Playback keeps buffering:** choose **Lower quality** or **Keep quality**. After a lowering, **Restore quality** takes it back.
- A message from your server's administrator shows as a card at the top. An administrator can also pause, resume or stop your playback from Silo's dashboard.
- **Playback stopped because it was paused for too long.** The server ended the session. Choose **Resume from …** to carry on where you paused.

## What the player does not have

- **Playback speed:** the TV cannot play at another speed cleanly.
- **Volume:** it belongs to your TV and its remote.
