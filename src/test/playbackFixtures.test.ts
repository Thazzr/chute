// The count of open sessions that the playback tests end on: a wrong count either lets a stop leak
// into the next test or makes every test wait for one that never comes.
import { HttpResponse, http } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { currentTransport } from '../api/transport';
import { BASE_URL } from './apiFixtures';
import { SESSION_ID, allStopped, servePlayback, sessionAbandoned } from './playbackFixtures';

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const send = (method: string, path: string) =>
  currentTransport(
    new Request(`${BASE_URL}/api/v2/playback/${path}`, {
      method,
      body: '{}',
      headers: { 'content-type': 'application/json' },
    }),
  );
const start = () => send('POST', 'start');
const stop = () => send('DELETE', SESSION_ID);

/** Waits for the sessions; `open` tells after a moment that it still does. */
function waiting() {
  let done = false;
  const all = allStopped().then(() => (done = true));
  const open = async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return !done;
  };
  return { all, open };
}

describe('allStopped', () => {
  it('waits while a session is open, and ends with its stop', async () => {
    servePlayback(server);
    await start();
    const { all, open } = waiting();
    expect(await open()).toBe(true);
    await stop();
    await all;
  });

  it('still waits for the other session when one of two was abandoned', async () => {
    servePlayback(server);
    await start();
    await start();
    sessionAbandoned();
    const { all, open } = waiting();
    expect(await open()).toBe(true);
    await stop();
    await all;
  });

  it('takes a stop answered with a 503 for none: the client sends it again', async () => {
    servePlayback(server);
    server.use(
      http.delete(
        `${BASE_URL}/api/v2/playback/:sessionId`,
        () => new HttpResponse(null, { status: 503 }),
        { once: true },
      ),
      http.delete(
        `${BASE_URL}/api/v2/playback/:sessionId`,
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    await start();
    const { all, open } = waiting();
    expect((await stop()).status).toBe(503);
    expect(await open()).toBe(true);
    expect((await stop()).status).toBe(204);
    await all;
  });
});
