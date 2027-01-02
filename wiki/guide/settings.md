---
title: Settings
order: 10
---

# Settings

Open the profile menu (your avatar at the right of the top bar) and choose **Settings**.

![The Settings screen with the sections on the left and the Playback rows on the right](/img/settings-playback.webp)

## How the screen works

- The sections are on the left, the rows of one section on the right.
- Press **OK** on a section to show its rows. **Right** moves into them. **Back** returns to the sections, and **Back** there leaves the screen.
- A change is saved at once. If it cannot be saved, the row says **This setting could not be saved. Try again.**

Every row says what it applies to:

| Line | Meaning |
|---|---|
| **Applies to this profile on all devices** | The same setting as in Silo's web app. Change it here and it changes there, and the other way round. |
| **Applies only to this TV** | Stays on this TV. |

A section or a row shows only when your server knows that setting.

## Playback

**Quality**

- **Preferred quality:** the resolution playback asks for when it starts. **Auto** plays the original file whenever this TV and the connection can handle it. The others are **480p**, **720p**, **1080p** and **2160p / 4K**.
- **Maximum bitrate:** limits how much bandwidth playback may use. **No limit** removes it.
- **Only on this TV**, under each of the two: this TV gets a value of its own, and your other devices keep the profile's. **Use the profile's value** takes it back.
- **Lower quality when buffering:** what happens on **Auto** when playback keeps buffering: **Never**, **Ask first** or **Automatically**. A quality you picked yourself is never lowered without asking.
- If the server has learned a limit from earlier buffering, a row says so, for example "Limited to 4.5 Mbps after buffering on …". **Reset** removes it.

**Skipping**

- **Skip intros:** **Never**, **Ask** (a Skip intro button) or **Automatically**.
- **Show marker confidence** and **Show marker source:** a small line above the skip button that says how sure the marker is and where it came from.
- **Skip recaps automatically**
- **Skip credits automatically**

**Next episode**

- **Show Next Up:** when the screen with the next episode appears: **At the end**, or some seconds or minutes before the end.
- **Auto-play next episode**

**Skip intervals**

- **Rewind** and **Fast-forward:** how far the player jumps back and ahead.

## Language & Subtitles

- **App language:** **Match device** follows the TV. Or choose **Deutsch** or **English**.
- **Spoken language:** which audio plays first when a title has several. **Original language** is the one each title was made in.
- **Metadata language:** the language for titles, descriptions and artwork, where the server has it.
- **Metadata exceptions:** for movies and series made in one language, titles and descriptions in another language than the one above, for example "Japanese → English". **Add exception** asks for the original language first, then for the one to show; **Original language** leaves those titles as they are. Press **OK** on an exception to change or remove it.
- **Subtitle language:** the language subtitles start in, or **None**.
- **Subtitle behavior:** **Auto** shows subtitles when the spoken language is not your subtitle language. **Always on** and **Off** do what they say.
- **Show forced subtitles:** shows subtitles for foreign-language dialogue even when subtitles are off.
- **Subtitle appearance:** opens a dialog that sets size, font, colours, background and position, with a live preview. It is the same dialog as **Appearance…** in the player's Subtitles menu. **Use fallback style** returns to the server's default.

![The Subtitle appearance dialog with its preview and the rows for size, font and colour](/img/settings-subtitle-appearance.webp)

## Appearance

- **Show title art:** shows a title's logo as its name, when it has one. Off always shows the name as text.
- **Theme music** and **Repeat theme music**
- **Blur unwatched episode images** and **Hide unwatched episode descriptions:** spoiler protection.
- **Badges on posters:** small labels such as 4K, Dolby Vision or a rating.
- **Choose badges:** opens a page with every badge to turn on and off, and six styles for them. Two sample posters beside the list show what you get. **Reset badges** brings back what your server's owner has set. Where a badge sits, its colour and its picture are set in Silo's web app.
- **Date format** and **Time format**, with a preview.
- **Text size** (**Default**, **Large**, **Extra large**), **Text weight** (**Default**, **Bolder**) and **Contrast** (**Standard**, **High**). They are set for this TV. **Apply to all devices** shares them with your profile.

## Home & Libraries

- **Next up episodes:** **With Continue Watching** or as a **Separate row**.
- **Show new episodes first**
- **Hide watched items:** takes finished titles out of Home's ordinary rows.
- **Arrange rows:** **Arrange** opens a page with every row of Home and of your libraries, when your server offers it.
  - Pick **Home** or a library at the top. What you change applies to that page only.
  - **OK** on a row picks it up, **Up** and **Down** move it, and **OK** puts it down. **Back** cancels.
  - **Show** or **Hide** beside a row takes effect at once.
  - With Live TV, the **On Now** rows are on the page of Home too. They cannot be the banner.
  - **Banner** names the row whose titles fill the large area at the top of the page. **Change** picks another row, or **No banner**.
  - **Use the server's rows** goes back to what your server sets for this page. Rows you added in Silo's web app are deleted with it, and the app asks first.
- **Libraries:** **Show** or **Hide** each library, and move it up or down. **Show all** and **Hide all** do it for every library. Hidden libraries leave the Movies and Series tabs too.
- **Languages** on a library's row sets its own spoken language, subtitle language, subtitle behavior and forced subtitles, for example Japanese with English subtitles for an anime library. They apply in this library instead of your profile's defaults. What is not changed says **Profile default**, and **Reset to the profile's defaults** takes all four back.

## Connection

- **Connection speed:** what the server measured for this TV, and up to which rate **Auto** plays videos without converting them.
- **Test speed** measures it again. It takes about ten seconds.

This section shows only when your server offers the speed test.

## This TV

- **Profile at launch:** when the app asks who is watching: **Automatic**, **Every time**, **After 1 hour** or **After 12 hours**.
- **Time display in the player:** **Combined**, **Position / length**, **Time left** or **End time**.
- **Rewind on resume:** skips back a little when you resume. **Off** turns it off.
- **Still watching?:** how many episodes start on their own in a row before the next one waits for you. **Never** switches it off.
- **Less motion:** screens and focus change without sliding or fading.
- **QR code on pause:** shows a code while a title is paused that opens it on IMDb or TMDB on your phone. **Off** hides it.
- **Report a problem:** a QR code that opens the [report form](../help/report-a-problem.md) on your phone, with the app version, the TV model and the webOS version filled in.
- **Error log:** the last 20 unexpected errors in the app, with their time and app version. It stays on the TV.

## About Chute

- The app's version and its license, MPL-2.0.
- **Source code:** its address, and a QR code that opens it on your phone.
- Whose pictures the app shows: those of titles that are not in your library come from TMDB.
- **Third-party notices:** the licenses of the software that Chute is built with. **Up** and **Down** scroll, **Back** closes it.

## Settings that are not on the TV

Some settings of Silo's web app have no meaning on a TV, or need a keyboard. Account, password and signed-in devices are among them. Change those in the web app.
