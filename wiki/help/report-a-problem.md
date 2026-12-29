---
title: Report a problem
order: 3
---

# Report a problem

Reports make Chute better, most of all from TVs the project does not have.

→ **[Open the report form](https://github.com/Thazzr/chute/issues/new/choose)** (you need a free GitHub account)

## Never post these

::: warning Keep your server private
The issue tracker is public. Never post:

- your **server's address**
- **account names**
- **e-mail addresses**
- **tokens** or passwords

Check screenshots and photos too. A browser's address bar or a sign-in screen can show them. If you need an example address, write `https://silo.example.com`.
:::

## Start from the TV

Open **Settings → This TV → Report a problem** and scan the QR code with your phone. The form opens with the app version, the TV model and the webOS version filled in. Nothing else is in the code.

## What the form asks

| Field | Where to find it |
|---|---|
| **What happened** | What you saw, and what you expected instead. |
| **Steps to reproduce** | The keys from a known screen, for example "Home → Down → OK on the first card → Play". |
| **TV model** | On the back of the TV, or in the TV's settings, for example `OLED65C2`. |
| **webOS version** | In the TV's settings under "About this TV" or "TV information". |
| **App version** | The version of the release you installed. It is in the name of the `.ipk` file, for example `io.github.thazzr.chute_0.11.0_all.ipk`. |
| **Silo server version** | Optional. Ask whoever runs the server. |
| **Playback** | For playback problems: **Direct play**, HLS (remux) or HLS (transcode). The player's **Info** panel shows it under **Method**. |
| **Details** | The details from the error page or from **Info**. |

At the end you confirm that the report holds no server address, account name, e-mail address or token.

## Details from the TV

### From an error page

A playback error shows a short line under the message, like `Remux · 3 · 1a2b3c4d`: the method, a code and a short session number. Type it into the report or take a photo of it. It is safe to share.

### From the error log

**Settings → This TV → Error log** lists the last unexpected errors in the app. Take a photo of the entries from the time of the problem.

### From the Info panel

While a title plays, open **Info** in the player's bar, or press the blue key. A photo of the panel tells most of what is needed: the method and its reason, the codecs, the buffer and any notice from the server.

::: tip
A photo of the Info panel shows the title you are watching and its file's format. If you do not want to share that, type the lines instead.
:::

## Where a report belongs

- **A problem in Chute:** the [report form](https://github.com/Thazzr/chute/issues/new/choose).
- **A problem with the server itself** (libraries, converting, accounts), or one that shows in Silo's web app too: [Silo's issue tracker](https://github.com/Silo-Server/silo-server/issues).
- **A security problem:** never in a public issue. Report it privately at [github.com/Thazzr/chute/security/advisories/new](https://github.com/Thazzr/chute/security/advisories/new).
- **An idea:** the same form page has a feature request. The [roadmap](https://github.com/Thazzr/chute/blob/main/docs/roadmap.md) shows what is planned already.

## Before you report

- Try the steps in [Playback problems](playback-problems.md).
- Check that you run the [newest release](https://github.com/Thazzr/chute/releases).
- Search the [open issues](https://github.com/Thazzr/chute/issues). Someone may have reported it already, and a comment with your TV model helps there.
