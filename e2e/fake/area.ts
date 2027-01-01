import type { IncomingHttpHeaders, ServerResponse } from 'node:http';
import type { FakeOptions } from '../fakeSilo.ts';
import type { arrangedRows } from './homeRows.ts';

/** What more than one area of the fake server reads or writes; every server has its own. */
export interface FakeContext {
  /** The titles marked watched: Home's cards write them, the episode list reads them too. */
  watched: Set<string>;
  /** The values written for the profile through the settings contract; the library list reads the hidden ones. */
  profileSettings: Map<string, unknown>;
  /** Whether the translation of "Second Title" was requested; its detail page then carries it. */
  translated: boolean;
  /** The subtitles downloaded for the playing file, by release name; every plan after that lists them, and so does the file's own list. */
  storedSubtitles: string[];
  /** With `arrangeRows`, how the profile has arranged Home and the libraries, whose pages follow it. */
  arranged?: ReturnType<typeof arrangedRows>;
}

/**
 * One request, and the ways to answer it. Each way returns true, so that an area can answer and
 * say so in one statement.
 */
export interface FakeRequest {
  method: string;
  path: string;
  /** Method and path in one, as the areas list their routes: `GET /api/v2/profiles`. */
  route: string;
  params: URLSearchParams;
  headers: IncomingHttpHeaders;
  body: string;
  send(status: number, body: unknown): true;
  /** 200 with something that is not JSON. */
  sendFile(contentType: string, data: string | Buffer): true;
  /** 204 without a body. */
  sendNothing(): true;
  /** For an answer with headers of its own, which carries `cors` as well. */
  res: ServerResponse;
  cors: Record<string, string>;
}

/** The routes of one part of the app, with the state only they need. */
export interface AreaRoutes {
  /** The paths whose request body `Seen` records. */
  recordedBodies?: RegExp;
  /** Answers the request and returns true (also when the point is that no answer comes), or returns false when it is another area's. */
  answer(request: FakeRequest): boolean;
}

/** Sets up one area for one server. */
export type Area = (options: FakeOptions, context: FakeContext) => AreaRoutes;
