import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SiloClient } from '../../api/client';
import { problem } from '../../test/apiFixtures';
import { controlTicket } from '../../test/playbackFixtures';
import { MINT_TIMEOUT_MS, mintTicket } from './ticket';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

type Answer = { data?: unknown; error?: unknown; response: Response };

function clientAnswering(answer: () => Promise<Answer>) {
  const post = vi.fn(() => answer());
  return { client: { POST: post } as unknown as SiloClient, post };
}

const answering = (answer: Answer) => clientAnswering(() => Promise.resolve(answer));

describe('mintTicket', () => {
  it('asks for the session with the installation id and returns the ticket', async () => {
    const { client, post } = answering({ data: controlTicket(), response: new Response() });
    const result = await mintTicket(client, 's 1', 'install-1');
    expect(result).toEqual({ kind: 'ticket', ticket: controlTicket().ticket });
    expect(post).toHaveBeenCalledWith(
      '/api/v2/playback/sessions/{session_id}/control/ws-ticket',
      expect.objectContaining({
        params: { path: { session_id: 's 1' } },
        body: { installation_id: 'install-1' },
      }),
    );
  });

  it.each([
    ['another protocol', controlTicket({ protocol: 'silo.playback-control.v3' })],
    ['a short ticket', controlTicket({ ticket: 'short' })],
  ])('counts an answer with %s as a failed mint', async (_label, data) => {
    const { client } = answering({ data, response: new Response() });
    expect(await mintTicket(client, 's1', 'i')).toEqual({ kind: 'failed' });
  });

  it('reads a 410 with the paused-timeout code as the paused timeout', async () => {
    const { client } = answering({
      error: problem('playback_session_paused_timeout', 410),
      response: new Response(null, { status: 410 }),
    });
    expect(await mintTicket(client, 's1', 'i')).toEqual({ kind: 'gone', pausedTimeout: true });
  });

  it('reads any other 410 as an ended session', async () => {
    const { client } = answering({
      error: problem('playback_session_ended', 410),
      response: new Response(null, { status: 410 }),
    });
    expect(await mintTicket(client, 's1', 'i')).toEqual({ kind: 'gone', pausedTimeout: false });
  });

  it('passes the Retry-After of a failure on, in seconds', async () => {
    const { client } = answering({
      error: problem('unavailable', 503),
      response: new Response(null, { status: 503, headers: { 'Retry-After': '7' } }),
    });
    expect(await mintTicket(client, 's1', 'i')).toEqual({ kind: 'failed', retryAfter: 7 });
  });

  it('fails without a Retry-After when the answer has none', async () => {
    const { client } = answering({
      error: problem('unavailable', 500),
      response: new Response(null, { status: 500 }),
    });
    expect(await mintTicket(client, 's1', 'i')).toEqual({ kind: 'failed' });
  });

  it('fails on a network error instead of throwing', async () => {
    const { client } = clientAnswering(() => Promise.reject(new TypeError('network')));
    expect(await mintTicket(client, 's1', 'i')).toEqual({ kind: 'failed' });
  });

  it('gives up after 10 s and aborts the request then', async () => {
    const signals: AbortSignal[] = [];
    const post = vi.fn((_path: string, init: { signal: AbortSignal }) => {
      signals.push(init.signal);
      return new Promise<Answer>(() => undefined);
    });
    const result = mintTicket({ POST: post } as unknown as SiloClient, 's1', 'i');
    let settled = false;
    void result.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(9_900);
    expect(settled).toBe(false);
    expect(signals[0]!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(await result).toEqual({ kind: 'failed' });
    expect(signals[0]!.aborted).toBe(true);
    expect(MINT_TIMEOUT_MS).toBe(10_000);
  });
});
