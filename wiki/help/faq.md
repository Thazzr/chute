---
title: Questions and answers
order: 4
---

# Questions and answers

## About the app

### Is Chute an official Silo app?

No. Chute is an independent client for Silo. It is free and open source under the MPL-2.0 license.

### What does it cost?

Nothing. You need your own Silo server, or access to one.

### Which TVs does it run on?

LG TVs from 2021 on (webOS 6 and newer). The project's page lists [which webOS versions it was tested on](https://github.com/Thazzr/chute#before-you-install-it). On older TVs some screens may not look right yet.

### Is it in the LG Content Store?

Not yet. That is the goal. Today you get it from the [Awesome App Store](https://tolgakurtuluss.github.io/awesome-webos/#io.github.thazzr.chute), a community store for LG TVs, or as a file from the [releases page](https://github.com/Thazzr/chute/releases). Both need LG's Developer Mode. See [Getting started](../guide/getting-started.md).

### Is the Awesome App Store safe?

It is a community project, made neither by LG nor by us, and being listed there is no security check. For Chute it installs the file of our latest release and compares it with its checksum first. If you would rather not have it on your TV, install the file yourself.

### Will there be a version for Samsung TVs?

It is planned for after the LG release.

### Which languages does it speak?

English and German. It follows the TV's language, or the **App language** of your profile.

## Installing and signing in

### Chute disappeared from my TV. Why?

The Developer Mode session ran out. It lasts 1000 hours, and then the TV removes every app installed that way. The Awesome App Store goes too. Turn Developer Mode on again, install Chute again, and extend the session from time to time. The [install guide](https://github.com/Thazzr/chute/blob/main/docs/install.md) explains it.

### How do I update?

With the Awesome App Store: open its **Library** on the TV and update Chute there. A new release reaches the store within a day.

Without the store: download the new `.ipk` from the [releases page](https://github.com/Thazzr/chute/releases) and install it the same way as the first time. It replaces the old version.

### The TV shows a code. Where do I type it?

On your server's `/activate` page, in a browser that is signed in to your account. The quickest way is to scan the QR code with your phone. See [Getting started](../guide/getting-started.md#sign-in).

### The TV signed in with the wrong account.

The TV gets the account of the browser that confirmed the code. Choose **Sign out** in the profile menu, and confirm the new code in a browser signed in to the right account.

### Can I sign in without a phone?

Yes. Choose **Sign in with password** on the sign-in screen, if your account has a password on the server.

### Can I use more than one server?

Yes. **Switch server** in the profile menu lists your servers. **Add server** adds one, each with its own sign-in.

### Can the app find my server by itself?

No. You type the address once.

## Watching

### Why is there no playback speed?

The TV's video player cannot change the speed cleanly. It stutters and loses the sound.

### Why can't I change the volume in the app?

The volume belongs to the TV and its remote.

### Where is the sleep timer?

In the player, in the menu of the gear: see [Sleep timer](../guide/player.md#sleep-timer). It pauses playback. To switch the TV off, use the TV's own; Chute saves your position every few seconds, so you resume where it switched off.

### The app stopped my paused film.

The server ends a playback that stays paused for a long time. Choose **Resume from …** on the notice. The time limit is set on the server.

### Why are episode pictures blurred?

That is spoiler protection. Turn it off under **Settings → Appearance**: **Blur unwatched episode images**.

### For You, Requests, Calendar or Notifications is missing.

They are in the menu of the **Discover** tab, and only when your server offers them. For **Requests** your profile also needs the permission to make them.

### How do I get a card's menu?

Hold **OK** on the card, or press the yellow key. See [The remote](../guide/remote.md).

### A setting I changed on the TV changed in the web app too.

That is intended. Most settings belong to your profile and apply on all devices. Each row in the settings says which kind it is.

## What Chute does not do

### Is there Live TV?

Yes, when your server offers TV channels. See [Live TV](../guide/live-tv.md).

### What else is planned but not there yet?

Music and audiobooks. The [roadmap](https://github.com/Thazzr/chute/blob/main/docs/roadmap.md) has the full list.

### What is not planned?

- The **admin area**: setting up the server, libraries and users stays in Silo's web app.
- **Downloads** and offline playback.
- A **light mode**. The app stays dark, which is easier on the eyes in a dark room and on OLED screens.
- **E-books**, comics and other reading.

## Privacy

### What does Chute send, and where?

Chute talks to your Silo server and nowhere else, with two exceptions, both for pictures the server does not have: the stills of YouTube trailers come from YouTube's image host, and the pictures of titles you can [request](../guide/personal.md#requests) come from TMDB's. The app sends no sign-in and no title along with them. Both hosts see your IP address, as with any picture on the web.

The full list is in the [privacy policy](./privacy).

### Where is my sign-in kept?

On the TV, encrypted. Removing a server under **Switch server**, or **Sign out**, removes it.
