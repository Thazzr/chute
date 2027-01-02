---
title: Privacy policy
order: 6
---

# Privacy policy

Valid from 31 December 2026, for the Chute app on LG webOS TVs.

**In short:** Chute talks to the Silo server whose address you enter, and to nobody on our side. This project runs no server, has no accounts, and receives no data from the app. There is no advertising, no tracking and no crash report sent anywhere.

Chute is an independent project and not an official Silo app. The Silo server you use is run by you or by somebody you know. What that server stores about you is up to whoever runs it, and this policy does not cover it.

## What stays on your TV

| What | Why | Until |
|---|---|---|
| The addresses of the servers you added | to connect to them again | you remove the server |
| Your sign-in for each server | so that you need not sign in every time | you sign out or remove the server |
| A random number made at the first start | so that your server can tell this TV from your other devices. It is not the TV's serial number | you uninstall the app |
| Settings of this TV, for example the profile used last | to keep them | you uninstall the app |
| The last 20 unexpected errors, without titles, server addresses or sign-in data | so that you can look them up and report them | newer ones replace them, or you uninstall the app |

The sign-in is encrypted where the TV's browser engine offers it. Your password is sent to your server when you sign in and is not stored.

## What your Silo server gets

The app sends your server what it needs to do its work:

- your sign-in, and which profile is open
- what you search for, play, rate, request and put on a list, and how far you have watched
- the random number above, the app's version, and a name for the TV with its model
- which video, sound and HDR formats the TV can play, so that the server can choose a fitting stream
- for the connection speed test, which you start yourself: the measured speed, and whether the TV uses Wi-Fi or a cable

If the address you enter starts with `http://`, this travels unencrypted. The app says so before it connects.

## Other hosts the app loads from

- **Addresses your server hands out,** for example for streams or pictures.
- **YouTube** (`i.ytimg.com`): the still picture of a trailer, when a title's page shows one. If you start the trailer, the TV's YouTube app opens, and Google's own privacy policy applies there.
- **TMDB** (`image.tmdb.org`): the pictures of titles that are not in your library, on the pages for requests and notifications.

YouTube and TMDB see your IP address and which picture is loaded, as with any picture on the web. The app sends them no sign-in, no name and no device number.

## What the app does not touch

It does not use the TV's microphone or camera, does not read the TV's serial number, and does not look at other apps.

## Reporting a problem

**Settings → This TV → Report a problem** shows a QR code with the app's version, the TV's model and its webOS version. Nothing is sent by the TV. Your phone opens a form on GitHub, and only what you submit there is public. GitHub's own privacy policy applies to it.

## Children

The app collects nothing from anybody, children included. What a child's profile may watch is set on your Silo server.

## Deleting your data

Signing out deletes the sign-in on the TV. Uninstalling Chute deletes everything it stored there. For what your Silo server holds, ask whoever runs it.

## Changes and questions

This page changes when the app does; its [history](https://github.com/Thazzr/chute/commits/main/wiki/help/privacy.md) shows every version. For questions, see [Support](./support).
