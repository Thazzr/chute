import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import type { Area, FakeContext, FakeRequest } from './fake/area.ts';
import { authArea, type AuthOptions } from './fake/auth.ts';
import { boxSetsArea, type BoxSetOptions } from './fake/boxSets.ts';
import { calendarArea, type CalendarOptions } from './fake/calendar.ts';
import { catalogArea, type CatalogOptions } from './fake/catalog.ts';
import { connectionArea, type ConnectionOptions } from './fake/connection.ts';
import { detailArea, type DetailOptions } from './fake/detail.ts';
import { episodesArea, type EpisodeOptions } from './fake/episodes.ts';
import { routeStills, type ExtrasOptions, type StillRequest } from './fake/extras.ts';
import { homeArea, type HomeOptions } from './fake/home.ts';
import { arrangedRows } from './fake/homeRows.ts';
import { libraryArea, type LibraryOptions } from './fake/library.ts';
import { listsArea, type ListOptions } from './fake/lists.ts';
import { liveArea, type LiveOptions } from './fake/live.ts';
import { mediaArea } from './fake/media.ts';
import { notificationsArea, type NotificationOptions } from './fake/notifications.ts';
import { peopleArea, type PeopleOptions } from './fake/people.ts';
import { playbackArea, type PlaybackOptions } from './fake/playback.ts';
import { recommendationsArea } from './fake/recommendations.ts';
import { requestsArea, routeTmdb, type RequestOptions } from './fake/requests.ts';
import { settingsArea, type SettingsOptions } from './fake/settings.ts';
import { shuffleArea, type ShuffleOptions } from './fake/shuffle.ts';
import { subtitleSearchArea, type SubtitleSearchOptions } from './fake/subtitleSearch.ts';
import { themesArea, type ThemeOptions } from './fake/themes.ts';
import { translationArea, type TranslationOptions } from './fake/translation.ts';
import { watchArea, type WatchOptions } from './fake/watch.ts';
import { watchPartyArea, type WatchPartyOptions } from './fake/watchParty.ts';
import { watchTonightArea, type WatchTonightOptions } from './fake/watchTonight.ts';

export type { FakeProfile } from './fake/auth.ts';
export type { StillRequest } from './fake/extras.ts';
export { routeControlSocket, type ControlSocketHandle } from './fake/playback.ts';

// A fake Silo server on 127.0.0.1 with permissive CORS (like probe.spec.ts, a real server instead
// of page.route(): Playwright does not apply the response-side CORS check to routed requests).
// It speaks just enough of /api/v2 for the app's flows. Every part of the app has its routes, their
// options and their fixtures in a file of its own in `fake/`; this file puts the parts together.
// Every instance has its own origin (its own port), which is what the app keys servers and sessions
// by.

/** The remote's Play key (415) on the focused element; the browser has no such key to press. */
export const pressPlayKey = (page: Page) =>
  page.evaluate(
    "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 415, bubbles: true }))",
  );

export interface Seen {
  method: string;
  path: string;
  search: string;
  authorization: string | undefined;
  profileId: string | undefined;
  /** The request body, for the calls whose area records it (`recordedBodies`); empty for the others. */
  body: string;
}

export interface FakeOptions
  extends
    AuthOptions,
    BoxSetOptions,
    CalendarOptions,
    CatalogOptions,
    ConnectionOptions,
    DetailOptions,
    EpisodeOptions,
    ExtrasOptions,
    HomeOptions,
    LibraryOptions,
    ListOptions,
    LiveOptions,
    NotificationOptions,
    PeopleOptions,
    PlaybackOptions,
    RequestOptions,
    SettingsOptions,
    ShuffleOptions,
    SubtitleSearchOptions,
    ThemeOptions,
    TranslationOptions,
    WatchOptions,
    WatchPartyOptions,
    WatchTonightOptions {
  /** Requests to these exact paths are answered with 500 (the error screens and their Retry buttons). */
  failing?: string[];
}

/**
 * Who answers a request: the first area that takes it. No two areas share a route, so only the
 * place of `authArea` matters: with `rejectProfileTokenOnce` it refuses the first request that
 * carries a profile token and that no area before it took.
 */
const AREAS: Area[] = [
  mediaArea,
  detailArea,
  episodesArea,
  boxSetsArea,
  peopleArea,
  watchArea,
  authArea,
  calendarArea,
  catalogArea,
  connectionArea,
  homeArea,
  libraryArea,
  listsArea,
  liveArea,
  notificationsArea,
  playbackArea,
  recommendationsArea,
  requestsArea,
  settingsArea,
  shuffleArea,
  subtitleSearchArea,
  themesArea,
  translationArea,
  watchPartyArea,
  watchTonightArea,
];

const servers: Server[] = [];

/**
 * Starts a server. A card of a YouTube video loads its still from YouTube, so a server that lists
 * videos needs the test's `page`: the fake then answers YouTube's picture host itself (`stills`
 * records the requests). Without it the start fails, before a request can reach the real host. The
 * same holds for a server that takes requests or tells what became of them, whose titles have their pictures from TMDB.
 */
export async function startFakeSilo(
  options: FakeOptions = {},
  page?: Page,
): Promise<{ origin: string; seen: Seen[]; stills: StillRequest[] }> {
  const stills = await routeStills(options, page);
  await routeTmdb(options, page);
  const context: FakeContext = {
    watched: new Set(),
    profileSettings: new Map(),
    translated: false,
    storedSubtitles: [],
    arranged: options.arrangeRows ? arrangedRows() : undefined,
  };
  const areas = AREAS.map((area) => area(options, context));
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => handle(Buffer.concat(chunks).toString('utf8')));
    const handle = (body: string) => {
      const method = req.method ?? '';
      const path = url.pathname;
      seen.push({
        method,
        path,
        search: url.search,
        authorization: req.headers.authorization,
        profileId: req.headers['x-profile-id'] as string | undefined,
        body: areas.some((area) => area.recordedBodies?.test(path)) ? body : '',
      });
      const answer = (status: number, contentType: string, data: string | Buffer): true => {
        res.writeHead(status, { ...cors, 'Content-Type': contentType });
        res.end(data);
        return true;
      };
      const request: FakeRequest = {
        method,
        path,
        route: `${method} ${path}`,
        params: url.searchParams,
        headers: req.headers,
        body,
        send: (status, json) => answer(status, 'application/json', JSON.stringify(json)),
        sendFile: (contentType, data) => answer(200, contentType, data),
        sendNothing: () => {
          res.writeHead(204, cors);
          res.end();
          return true;
        },
        res,
        cors,
      };
      if (options.failing?.includes(path)) {
        request.send(500, { title: 'server error', status: 500 });
      } else if (!areas.some((area) => area.answer(request))) {
        request.send(404, { title: 'not found', status: 404 });
      }
    };
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen, stills };
}

/** Closes every fake server this process started; each spec file registers it with `test.afterAll`. */
export async function stopFakeServers() {
  for (const server of servers) server.closeAllConnections();
  await Promise.all(servers.map((server) => new Promise((done) => server.close(done))));
}
