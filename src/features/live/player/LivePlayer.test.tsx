import { setTimeout as pause } from 'node:timers/promises';
import { useState } from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { http, HttpResponse } from 'msw';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../../api/session';
import type { S } from '../../../playback/session/types';
import { getPlatform } from '../../../platform';
import { collectProfileProbe } from '../../../playback/probe';
import { HtmlVideoEngine } from '../../../playback/engine/HtmlVideoEngine';
import { clearInstallationCache } from '../../../playback/session/startSession';
import { BASE_URL, account } from '../../../test/apiFixtures';
import { fakeVideo, installFakeMedia } from '../../../test/fakeVideo';
import { KEY, pressKey } from '../../../test/keys';
import {
  ACCESS_TOKEN,
  INSTALLATION_ID,
  LOWER_UUID,
  playableDecision,
  playbackPlan,
  servePlayback,
  watchDetail,
  watchUserData,
  watchVersion,
  allStopped,
  type PlaybackServerOptions,
} from '../../../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../../../test/renderFlow';
import { serveSettings } from '../../../test/settingsFixtures';
import { liveCapabilities } from './channelSession';
import { LivePlayer } from './LivePlayer';

const server = setupServer();
const api = BASE_URL + '/api/v2/tv';
const time = '2026-07-05T08:00:00Z';
const playlist = '/granted/live.m3u8?signed=one%20two';
let restoreMedia: () => void;
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());
beforeEach(() => {
  clearInstallationCache();
  restoreMedia = installFakeMedia();
});
afterEach(async () => {
  cleanup();
  vi.useRealTimers();
  await allStopped();
  restoreMedia();
  vi.restoreAllMocks();
  server.resetHandlers();
});

function channel(id = 'one'): S['TVChannel'] {
  return { id, name: 'Station ' + id, mode: 'live', tags: [], listed: true, favorite: false };
}
function tune(values: Partial<S['TVTune']> = {}): S['TVTune'] {
  return {
    mode: 'live',
    status: 'session_required',
    server_time: time,
    lineup_revision: '1',
    ...values,
  };
}
function scheduled(): S['TVTune'] {
  return tune({
    mode: 'scheduled',
    status: 'on_air',
    file_id: 'file-1',
    media_item_id: 'm1',
    start_position_seconds: 50,
    slot_end_at: '2026-07-05T08:20:00Z',
  });
}
function live(values: Partial<S['TVLiveSession']> = {}): S['TVLiveSession'] {
  return {
    id: 'session-one',
    channel_id: 'one',
    state: 'ready',
    mode: 'live',
    inventory: { captions: [] },
    expires_at: time,
    heartbeat_interval_seconds: 15,
    timeshift_window_seconds: 60,
    master_url: playlist,
    ...values,
  };
}

function setup(
  slot = tune(),
  options: PlaybackServerOptions = {},
  reportStalls = false,
  hevc = false,
) {
  const playback = servePlayback(server, options);
  serveSettings(server, {
    values: { 'playback.max_bitrate_kbps': 8000, 'playback.buffering_quality_mode': 'never' },
  });
  const starts: S['TVLiveSessionStart'][] = [];
  const stops: string[] = [];
  const tunes: string[] = [];
  const beats: S['TVLiveHeartbeat'][] = [];
  const pages: URLSearchParams[] = [];
  server.use(
    http.post(api + '/channels/:id/tune', ({ params }) => {
      tunes.push(String(params.id));
      return HttpResponse.json(slot);
    }),
    http.post(api + '/channels/:id/session', async ({ params, request }) => {
      starts.push((await request.json()) as S['TVLiveSessionStart']);
      return HttpResponse.json(
        live({ id: 'session-' + params.id, channel_id: String(params.id) }),
        { status: 201 },
      );
    }),
    http.delete(api + '/sessions/:id', ({ params }) => {
      stops.push(String(params.id));
      return new HttpResponse(null, { status: 204 });
    }),
    http.post(api + '/sessions/:id/heartbeat', async ({ request }) => {
      beats.push((await request.json()) as S['TVLiveHeartbeat']);
      return HttpResponse.json(live());
    }),
    http.get(api + '/channels', ({ request }) => {
      const query = new URL(request.url).searchParams;
      pages.push(query);
      const next = query.get('cursor') === 'after';
      return HttpResponse.json<S['TVChannelList']>({
        items: next ? [channel('three')] : [channel(), channel('two')],
        lineup_revision: '1',
        page: next ? { has_more: false } : { has_more: true, next_cursor: 'after' },
        position: next
          ? { offset: 2, total: 3, previous_cursor: 'before' }
          : { offset: 0, total: 3 },
      });
    }),
  );

  function Host() {
    const [selection, select] = useState<S['TVChannel'] | null>({ ...channel(), mode: slot.mode });
    return (
      selection && (
        <LivePlayer
          channel={selection}
          capabilities={{
            state: 'available',
            allowed: true,
            live_hevc: hevc,
            live_stall_reports: reportStalls,
            supported_modes: ['live', 'scheduled'],
            timeshift_window_seconds: 60,
            home_rows: false,
            revision: '1',
          }}
          onClose={() => select(null)}
          onChannel={select}
        />
      )
    );
  }

  const render = () => {
    const session = new Session(memoryStorage());
    session.set({
      accessToken: ACCESS_TOKEN,
      refreshToken: 'r',
      expiresAt: Date.now() + 3600_000,
      user: account,
      profileId: 'p1',
    });
    return renderWithSilo(<Host />, { session });
  };
  return { playback, starts, stops, tunes, beats, pages, render };
}

/** Holds the answer to the channel list until the returned function is called. */
function holdChannels() {
  let answer!: () => void;
  const ready = new Promise<void>((resolve) => (answer = resolve));
  // Without an answer of its own the request goes on to the handler of `setup`.
  server.use(http.get(api + '/channels', () => ready));
  return answer;
}

function serveLists() {
  server.use(
    http.get(api + '/collections', () =>
      HttpResponse.json<S['TVCollectionList']>({
        items: [{ id: 'a', name: 'Arts', channel_count: 10, channel_ids: [], hidden: false }],
        uncollected_count: 0,
        lineup_revision: '1',
      }),
    ),
    http.get(api + '/groups', () =>
      HttpResponse.json<S['TVGroupList']>({
        items: [],
        lineup_revision: '1',
      }),
    ),
  );
}

async function picture() {
  await screen.findByRole('button', { name: 'Pause' }, { timeout: 5000 });
  const video = screen.getByTestId('live-player').querySelector('video')!;
  fakeVideo(video).paused = false;
  fireEvent.loadedMetadata(video);
  fireEvent.playing(video);
  return video;
}

function mediaError(status: number) {
  vi.spyOn(HtmlVideoEngine.prototype, 'error', 'get').mockReturnValue({
    code: 2,
    message: '',
    httpStatus: status,
  });
  return vi.spyOn(HtmlVideoEngine.prototype, 'setSource');
}

/** Moves the faked time on, after a pause in real time: the fake server's answers arrive in that. */
async function advance(ms: number) {
  await act(async () => {
    await pause(10);
    await vi.advanceTimersByTimeAsync(ms);
  });
}

/** In steps, because one long step can be over before a late answer has arrived. */
async function advanceUntil(done: () => boolean) {
  for (let ms = 0; ms < 20_000 && !done(); ms += 250) await advance(250);
  expect(done()).toBe(true);
}

describe('Live TV', () => {
  it('tunes with the installation and bitrate, keeps account credentials off the master', async () => {
    const { starts, stops, render } = setup();
    render();
    const video = await picture();
    expect(video.src).toBe(BASE_URL + playlist);
    expect(video.playbackRate).toBe(1);
    Object.defineProperty(video, 'playbackRate', {
      configurable: true,
      writable: true,
      value: 1.5,
    });
    fireEvent.rateChange(video);
    expect(video.playbackRate).toBe(1);
    expect(starts[0]).toMatchObject({
      installation_id: INSTALLATION_ID,
      player_instance_id: LOWER_UUID,
      attempt_id: LOWER_UUID,
      client_capabilities: { max_bitrate: 8000000 },
    });
    expect(starts[0]).not.toHaveProperty('replace_session_id');
    expect(document.body).not.toHaveTextContent(playlist);
    await pressKey(19);
    expect(fakeVideo(video).pause).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Go to live' }));
    expect(video.src).toBe(BASE_URL + playlist);
    expect(fakeVideo(video).seeks).toEqual([]);
    expect(fakeVideo(video).play).toHaveBeenCalledOnce();
    expect(starts).toHaveLength(1);
    await pressKey(413);
    await waitFor(() => expect(stops).toEqual(['session-one']));
    expect(video).not.toBeInTheDocument();
  });

  it('refreshes the program at its server-clock boundary without tuning or reloading the picture', async () => {
    const early: S['TVProgram'] = {
      id: 'early',
      channel_id: 'one',
      title: 'Breakfast News',
      start_at: '2026-07-05T07:00:00Z',
      end_at: '2026-07-05T08:00:01Z',
      categories: [],
      is_live: true,
      is_new: false,
    };
    const { render, tunes, starts } = setup(tune({ program: early }));
    const lookup = vi.fn();
    server.use(
      http.get(api + '/on-now', ({ request }) => {
        lookup(new URL(request.url).searchParams.get('channel_id'));
        return HttpResponse.json<S['TVOnNow']>({
          lineup_revision: '1',
          server_time: early.end_at,
          timezone: 'UTC',
          utc_offsets: [],
          items: [
            {
              channel: channel(),
              now: {
                program: {
                  ...early,
                  id: 'later',
                  title: 'Morning Sports',
                  start_at: early.end_at,
                  end_at: '2026-07-05T09:00:00Z',
                },
              },
            },
          ],
        });
      }),
    );
    render();
    const video = await picture();
    expect(screen.getByText('Breakfast News')).toBeVisible();
    expect(await screen.findByText('Morning Sports')).toBeVisible();
    expect(lookup).toHaveBeenCalledWith('one');
    expect(screen.queryByText('Breakfast News')).toBeNull();
    expect(tunes).toHaveLength(1);
    expect(starts).toHaveLength(1);
    expect(video).toBeInTheDocument();
  });

  it('makes captions selectable when both the live inventory and video expose the service', async () => {
    const { render } = setup();
    const track = { kind: 'captions', label: 'CC1', mode: 'disabled' };
    const list = Object.assign(new EventTarget(), { 0: track, length: 1 });
    vi.spyOn(HTMLMediaElement.prototype, 'textTracks', 'get').mockReturnValue(
      list as unknown as TextTrackList,
    );
    server.use(
      http.post(api + '/channels/:id/session', () =>
        HttpResponse.json(live({ inventory: { captions: ['CC1'] } }), { status: 201 }),
      ),
    );
    render();
    await picture();
    fireEvent.click(await screen.findByRole('button', { name: 'Subtitles' }));
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    expect(track.mode).toBe('showing');
  });

  it('does not retune when a subtitle settings observer retries an unavailable contract', async () => {
    const { render, tunes, playback } = setup(scheduled());
    server.use(
      http.get(
        BASE_URL + '/api/v2/settings/contract/capabilities',
        () => new HttpResponse(null, { status: 404 }),
      ),
    );
    const { queryClient } = render();
    const first = await picture();
    await act(async () => {
      await queryClient.resetQueries({ queryKey: ['settings'] });
    });
    await pressKey(KEY.right);
    expect(first).toBeInTheDocument();
    expect(tunes).toHaveLength(1);
    expect(playback.start).toHaveLength(1);
  });

  it('uses the server-adjusted position for the live edge on an alternate file', async () => {
    const base = playbackPlan();
    const alternate = playbackPlan({
      effective_media_file_id: 'alternate',
      timeline: { ...base.timeline, source_start_seconds: 55, player_start_seconds: 55 },
    });
    const { render } = setup(scheduled(), { start: [playableDecision(alternate)] });
    render();
    const video = await picture();
    const state = fakeVideo(video);
    state.currentTime = 43;
    fireEvent.click(screen.getByRole('button', { name: 'Go to live' }));
    expect(state.currentTime).toBeGreaterThanOrEqual(55);
    expect(state.currentTime).toBeLessThan(58);
    await pressKey(417);
    expect(state.currentTime).toBeLessThan(58);
  });

  it('starts scheduled HLS and its audio replan at their assigned segments without seeking twice', async () => {
    const starts: (number | undefined)[] = [];
    vi.spyOn(HtmlVideoEngine.prototype, 'setSource').mockImplementation((_url, options) => {
      starts.push(options.startAt?.());
    });
    const base = playbackPlan();
    const hls = (position: number) =>
      playableDecision(
        playbackPlan({
          stream: { ...base.stream, protocol: 'hls', url: base.stream.url + '&at=' + position },
          timeline: { ...base.timeline, player_start_seconds: position },
        }),
      );
    const { render, playback } = setup(scheduled(), {
      start: [hls(50)],
      replan: [hls(51)],
      watch: watchDetail({
        versions: [
          watchVersion({
            audio_tracks: [
              { default: true, title: 'Original' },
              { default: false, title: 'Commentary' },
            ],
          }),
        ],
      }),
    });
    render();
    await picture();
    fireEvent.click(screen.getByRole('button', { name: 'Audio' }));
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await waitFor(() =>
      expect(playback.replan[0]?.body).toMatchObject({
        operation: 'track_change',
        learned_limit: 'ignore',
        selected_tracks: { audio: { id: 'file:file-1:audio:1', index: 1 } },
      }),
    );
    await waitFor(() => expect(starts).toEqual([50, 51]));
    const reloaded = await picture();
    expect(fakeVideo(reloaded).seeks).toEqual([]);
    expect(playback.start).toHaveLength(1);
  });

  it('keeps the session after transient startup and heartbeat failures', async () => {
    const { render, tunes, stops } = setup();
    let reads = 0;
    let beats = 0;
    server.use(
      http.post(api + '/channels/:id/session', () =>
        HttpResponse.json(live({ state: 'starting', heartbeat_interval_seconds: 1 })),
      ),
      http.get(api + '/sessions/:id', () => {
        if (++reads === 1) return new HttpResponse(null, { status: 503 });
        return HttpResponse.json(live({ heartbeat_interval_seconds: 1 }));
      }),
      http.post(api + '/sessions/:id/heartbeat', () => {
        if (++beats === 1) return HttpResponse.error();
        if (beats === 2) return new HttpResponse(null, { status: 503 });
        return HttpResponse.json(live({ heartbeat_interval_seconds: 1 }));
      }),
    );
    render();
    const video = await picture();
    await waitFor(() => expect(beats).toBeGreaterThanOrEqual(3), { timeout: 5000 });
    expect(video).toBeInTheDocument();
    expect(tunes).toEqual(['one']);
    expect(stops).toEqual([]);
    await pressKey(413);
    await waitFor(() => expect(stops).toEqual(['session-one']));
  }, 10_000);

  it('waits for Play after expiry of a paused session', async () => {
    const { render, tunes, stops } = setup();
    let expired = false;
    server.use(
      http.post(api + '/channels/:id/session', () =>
        HttpResponse.json(live({ heartbeat_interval_seconds: 1 })),
      ),
      http.post(api + '/sessions/:id/heartbeat', () => {
        if (!expired) {
          expired = true;
          return HttpResponse.json(live({ state: 'ended', end_reason: 'expired' }));
        }
        return HttpResponse.json(live({ heartbeat_interval_seconds: 1 }));
      }),
    );
    render();
    const video = await picture();
    fireEvent.pause(video);
    await waitFor(() => expect(video).not.toBeInTheDocument(), { timeout: 2000 });
    expect(tunes).toEqual(['one']);
    await pressKey(415);
    await waitFor(() => expect(tunes).toEqual(['one', 'one']));
    await picture();
    await pressKey(413);
    await waitFor(() => expect(stops).toHaveLength(2));
  });

  it('retunes three times, with a fresh budget after a stable minute', async () => {
    const { render, tunes, stops } = setup();
    let ending = true;
    let stableBeats = 0;
    server.use(
      http.post(api + '/channels/:id/session', () =>
        HttpResponse.json(live({ heartbeat_interval_seconds: 1 })),
      ),
      http.post(api + '/sessions/:id/heartbeat', () => {
        if (!ending) stableBeats++;
        return HttpResponse.json(
          ending
            ? live({ state: 'ended', end_reason: 'upstream_lost' })
            : live({ heartbeat_interval_seconds: 1 }),
        );
      }),
    );
    render();
    await picture();
    await waitFor(() => expect(tunes).toHaveLength(2), { timeout: 2000 });
    ending = false;
    await picture();
    const clock = vi.spyOn(Date, 'now');
    const at = Date.now();
    clock.mockReturnValue(at + 60_001);
    await waitFor(() => expect(document.querySelector('video')).not.toBeNull());
    await waitFor(() => expect(stableBeats).toBeGreaterThanOrEqual(2), { timeout: 3000 });
    ending = true;
    await waitFor(() => expect(tunes).toHaveLength(5), { timeout: 5000 });
    expect(await screen.findByRole('alert', {}, { timeout: 2000 })).toHaveTextContent(
      'The channel has stopped.',
    );
    expect(tunes).toHaveLength(5);
    await waitFor(() => expect(stops).toHaveLength(5));
  }, 12_000);

  it('offers HEVC once then retunes without it on a decode error', async () => {
    const probe = await collectProfileProbe();
    vi.spyOn(getPlatform(), 'probeMedia').mockReturnValue(
      probe.media.map((row) => ({ ...row, mse: true, canPlayType: 'probably' })),
    );
    const { render, starts, tunes, stops } = setup(tune(), {}, false, true);
    render();
    const video = await picture();
    expect(starts[0]?.client_capabilities?.video_codecs).toContain('hevc');
    fakeVideo(video).error = { code: 3, message: '' };
    fireEvent.error(video);
    await waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1]?.client_capabilities?.video_codecs).toBeUndefined();
    const fallback = await picture();
    fakeVideo(fallback).error = { code: 3, message: '' };
    server.use(http.get(api + '/sessions/:id', () => HttpResponse.json(live())));
    fireEvent.error(fallback);
    await screen.findByRole('alert');
    expect(tunes).toHaveLength(2);
    await waitFor(() => expect(stops).toHaveLength(2));
  });

  it('polls until ready, heartbeats while paused, handles an unknown end reason without restarting', async () => {
    const { render, stops } = setup();
    const events: string[] = [];
    server.use(
      http.post(api + '/channels/:id/session', () => {
        events.push('start');
        return HttpResponse.json(live({ state: 'starting', master_url: '' }), { status: 201 });
      }),
      http.get(api + '/sessions/:id', () => {
        events.push('read');
        if (!events.includes('paused'))
          return HttpResponse.json(live({ heartbeat_interval_seconds: 1 }));
        return HttpResponse.json({ ...live(), state: 'ended', end_reason: 'new_reason' });
      }),
      http.post(api + '/sessions/:id/heartbeat', async ({ request }) => {
        const body = (await request.json()) as S['TVLiveHeartbeat'];
        events.push(body.is_paused ? 'paused' : 'playing');
        return new HttpResponse(null, { status: 410 });
      }),
    );
    render();
    await waitFor(() => expect(events).toEqual(['start']));
    expect(document.querySelector('video')).toBeNull();
    const video = await picture();
    fireEvent.pause(video);
    expect(await screen.findByRole('alert')).toHaveTextContent('The channel has stopped.');
    expect(events).toEqual(['start', 'read', 'paused', 'read']);
    await waitFor(() => expect(stops).toEqual(['session-one']));
    expect(document.querySelector('video')).toBeNull();
  });

  it('names the channel-list failure and offers retry', async () => {
    const { render, stops } = setup();
    server.use(http.get(api + '/channels', () => new HttpResponse(null, { status: 503 })));
    render();
    await picture();
    await pressKey(KEY.up);
    expect(await screen.findByRole('alert')).toHaveTextContent(/channel list/i);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
    await pressKey(KEY.back);
    await pressKey(33);
    expect(await screen.findByText('Could not read the channel list.')).toBeInTheDocument();
    await pressKey(413);
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it.each([
    ['OK', KEY.enter],
    ['Back', KEY.back],
  ])('closes the channel list with %s while it loads', async (_name, key) => {
    const { render, stops } = setup();
    const answer = holdChannels();
    render();
    await picture();
    await pressKey(KEY.down);
    const list = document.querySelector<HTMLElement>('.live-channel-list')!;
    expect(within(list).getByRole('button', { name: 'Channels' })).toHaveFocus();
    await pressKey(key);
    expect(list).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
    answer();
    await pressKey(413);
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it('gives the focus to the channel when the list arrives, and at once when it is opened again', async () => {
    const { render, stops, pages } = setup();
    const answer = holdChannels();
    // Kept while the list is closed, as in the app; the client of the tests drops it.
    render().queryClient.setQueryDefaults(['tv'], { gcTime: Infinity });
    await picture();
    await pressKey(KEY.down);
    answer();
    const current = await screen.findByRole('button', { name: 'Station one' });
    await waitFor(() => expect(current).toHaveFocus());
    await pressKey(KEY.back);
    expect(screen.getByRole('button', { name: 'Pause' })).toHaveFocus();
    await pressKey(KEY.down);
    expect(screen.getByRole('button', { name: 'Station one' })).toHaveFocus();
    expect(pages).toHaveLength(1);
    await pressKey(KEY.back);
    await pressKey(413);
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it('enters a different collection from the end, wraps and pages within it in either direction', async () => {
    const { render, tunes, pages, stops } = setup();
    serveLists();
    const arts = Array.from({ length: 10 }, (_, i) => channel(String(i)));
    server.use(
      http.get(api + '/channels', ({ request }) => {
        const query = new URL(request.url).searchParams;
        if (query.get('collection_id') !== 'a') return;
        pages.push(query);
        const around = query.get('around');
        if (around === 'one') return new HttpResponse(null, { status: 404 });
        const cursor = query.get('cursor');
        const offset = Number(query.get('offset') ?? cursor ?? Math.floor(Number(around) / 8) * 8);
        return HttpResponse.json<S['TVChannelList']>({
          items: arts.slice(offset, offset + 8),
          lineup_revision: '1',
          position: { offset, total: arts.length, previous_cursor: offset ? '0' : undefined },
          page: offset ? { has_more: false } : { has_more: true, next_cursor: '8' },
        });
      }),
    );
    render().queryClient.setQueryDefaults(['tv'], { gcTime: Infinity });
    await picture();
    await pressKey(KEY.up);
    await screen.findByRole('button', { name: 'Station one' });
    await pressKey(KEY.back);
    fireEvent.click(screen.getByRole('button', { name: 'Channel lists' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Arts' }));
    await screen.findByRole('button', { name: 'Station 0' });
    expect(tunes).toEqual(['one']);
    await pressKey(34);
    await waitFor(() => expect(tunes.at(-1)).toBe('9'));
    await picture();
    fireEvent.click(screen.getByRole('button', { name: 'Next channel' }));
    await waitFor(() => expect(tunes.at(-1)).toBe('0'));
    await picture();
    await pressKey(34);
    await waitFor(() => expect(tunes.at(-1)).toBe('9'));
    await picture();
    await pressKey(KEY.down);
    fireEvent.click(await screen.findByRole('button', { name: 'Station 8' }));
    await waitFor(() => expect(tunes.at(-1)).toBe('8'));
    await picture();
    fireEvent.click(screen.getByRole('button', { name: 'Previous channel' }));
    await waitFor(() => expect(tunes.at(-1)).toBe('7'));
    await picture();
    await pressKey(33);
    await waitFor(() => expect(tunes).toEqual(['one', '9', '0', '9', '8', '7', '8']));
    expect(pages.slice(1).every((page) => page.get('collection_id') === 'a')).toBe(true);
    await picture();
    await pressKey(413);
    await waitFor(() => expect(stops).toHaveLength(tunes.length));
  });

  it.each([200, 503])(
    'keeps playing on an empty list and ignores a late %i from the old list',
    async (status) => {
      const { render, tunes, stops } = setup();
      serveLists();
      if (status === 503)
        server.use(
          http.get(api + '/channels', () => new HttpResponse(null, { status }), { once: true }),
        );
      const answer = holdChannels();
      server.use(
        http.get(api + '/channels', ({ request }) => {
          if (new URL(request.url).searchParams.get('favorites_only') === 'true')
            return HttpResponse.json<S['TVChannelList']>({ items: [], lineup_revision: '1' });
        }),
      );
      const { queryClient } = render();
      await picture();
      await pressKey(33);
      const lists = screen.getByRole('button', { name: 'Channel lists' });
      fireEvent.click(lists);
      fireEvent.click(await screen.findByRole('button', { name: 'Favorites' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('No channels found');
      answer();
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      await pressKey(KEY.back);
      expect(screen.queryByText('Could not read the channel list.')).toBeNull();
      expect(tunes).toEqual(['one']);
      await pressKey(34);
      await waitFor(() => expect(queryClient.isFetching()).toBe(0));
      expect(tunes).toEqual(['one']);
      fireEvent.click(lists);
      expect(screen.getByRole('button', { name: 'Favorites' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      fireEvent.click(screen.getByRole('button', { name: 'All channels' }));
      await screen.findByRole('button', { name: 'Station one' });
      await pressKey(KEY.back);
      expect(lists).toHaveFocus();
      await pressKey(413);
      await waitFor(() => expect(stops).toEqual(['session-one']));
    },
  );

  it('follows lineup pages and replaces the previous stream on remote channel changes', async () => {
    const { render, starts, stops, tunes, pages } = setup();
    const view = render();
    await picture();
    await pressKey(KEY.up);
    await screen.findByRole('button', { name: 'Station one' });
    await pressKey(KEY.down);
    await pressKey(KEY.down);
    await pressKey(KEY.enter);
    await screen.findByRole('button', { name: 'Station three' });
    expect(pages[0]?.get('around')).toBe('one');
    expect(pages[1]?.get('cursor')).toBe('after');
    expect(pages[1]?.has('around')).toBe(false);
    await pressKey(KEY.up);
    await pressKey(KEY.enter);
    await screen.findByRole('button', { name: 'Station one' });
    expect(pages[2]?.get('cursor')).toBe('before');
    expect(pages[2]?.has('around')).toBe(false);
    await pressKey(KEY.back);
    await pressKey(33);
    await waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1]?.replace_session_id).toBe('session-one');
    expect(starts[1]?.attempt_id).not.toBe(starts[0]?.attempt_id);
    expect(starts[1]?.player_instance_id).toBe(starts[0]?.player_instance_id);
    await waitFor(() => expect(stops).toEqual(['session-one']));
    await picture();
    await pressKey(34);
    await waitFor(() => expect(tunes).toEqual(['one', 'two', 'one']));
    await picture();
    await pressKey(413);
    await waitFor(() => expect(stops).toEqual(['session-one', 'session-two', 'session-one']));
    view.unmount();
  });

  it('reloads the same master after a retired epoch but reports the actual reason after a dead master', async () => {
    const { render, starts, stops } = setup();
    const source = mediaError(410);
    let reads = 0;
    server.use(
      http.get(api + '/sessions/:id', () =>
        HttpResponse.json(
          ++reads === 1
            ? live()
            : live({ state: 'ended', end_reason: 'outranked', master_url: '' }),
        ),
      ),
    );
    render();
    const video = await picture();
    fireEvent.error(video);
    await waitFor(() => expect(source).toHaveBeenCalledTimes(2));
    expect(source.mock.calls[1]).toEqual([BASE_URL + playlist, { hls: true, live: true }]);
    fireEvent.error(video);
    expect(await screen.findByRole('alert')).toHaveTextContent('limit has been reached');
    expect(starts).toHaveLength(1);
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it('keeps heartbeating through a 503 and loads the replacement master once when ready', async () => {
    const { render, stops, tunes } = setup();
    const source = mediaError(503);
    const replacement = '/granted/new.m3u8?signed=two%20three';
    const next = live({ master_url: replacement, heartbeat_interval_seconds: 1 });
    const heartbeat = vi.fn();
    let reads = 0;
    server.use(
      http.post(api + '/channels/:id/session', () =>
        HttpResponse.json(live({ heartbeat_interval_seconds: 1 }), { status: 201 }),
      ),
      http.post(api + '/sessions/:id/heartbeat', () => {
        heartbeat();
        return HttpResponse.json(next);
      }),
      http.get(api + '/sessions/:id', () => {
        reads++;
        return HttpResponse.json(reads === 1 ? live({ state: 'starting', master_url: '' }) : next);
      }),
    );
    const view = render();
    await screen.findByRole('button', { name: 'Pause' });
    const video = document.querySelector('video')!;
    fireEvent.error(video);
    await waitFor(() => expect(reads).toBe(1));
    expect(source).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    await waitFor(() => expect(video.src).toBe(BASE_URL + replacement));
    await waitFor(() => expect(heartbeat).toHaveBeenCalled());
    fireEvent.playing(video);
    expect(source).toHaveBeenCalledTimes(2);
    expect(tunes).toEqual(['one']);
    expect(stops).toEqual([]);
    view.unmount();
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it('waits through a reconnecting 410 but does not reload twice before playback', async () => {
    const { render, starts, stops } = setup();
    const source = mediaError(410);
    let reads = 0;
    server.use(
      http.get(api + '/sessions/:id', () =>
        HttpResponse.json(++reads === 1 ? live({ state: 'reconnecting' }) : live()),
      ),
    );
    render();
    const video = await picture();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.error(video);
    await advance(100);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(source).toHaveBeenCalledOnce();
    await advanceUntil(() => source.mock.calls.length === 2);
    fireEvent.error(video);
    await advance(3000);
    vi.useRealTimers();
    expect(await screen.findByRole('alert')).toHaveTextContent('could not be played');
    expect(source).toHaveBeenCalledTimes(2);
    expect(starts).toHaveLength(1);
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it('limits repeated 503s on a ready session and leaves a retry to the viewer', async () => {
    const { render, starts, stops } = setup();
    const source = mediaError(503);
    server.use(http.get(api + '/sessions/:id', () => HttpResponse.json(live())));
    render();
    const video = await picture();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    // Every error ends in a new load of the source or in the player giving up.
    for (let loads = 2; loads <= 8 && video.isConnected; loads++) {
      fireEvent.error(video);
      await advanceUntil(() => source.mock.calls.length === loads || !video.isConnected);
    }
    vi.useRealTimers();
    expect(source).toHaveBeenNthCalledWith(2, BASE_URL + playlist, { hls: true, live: true });
    expect(screen.getByRole('alert')).toHaveTextContent('could not be played');
    expect(starts).toHaveLength(1);
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it('cancels a pending 503 recovery when the viewer stops', async () => {
    const { render, stops } = setup();
    const source = mediaError(503);
    const read = vi.fn();
    server.use(
      http.get(api + '/sessions/:id', () => {
        read();
        return HttpResponse.json(live());
      }),
    );
    render();
    const video = await picture();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    fireEvent.error(video);
    await advanceUntil(() => read.mock.calls.length === 1);
    expect(stops).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Stop watching' }));
    await advanceUntil(() => stops.length === 1);
    await advance(30_000);
    expect(stops).toEqual(['session-one']);
    expect(read).toHaveBeenCalledOnce();
    expect(source).toHaveBeenCalledOnce();
  });

  it('ignores a late 503 recovery after Channel Up starts the next stream', async () => {
    const { render, stops } = setup();
    const source = mediaError(503);
    const next = live({ id: 'session-two', channel_id: 'two', master_url: '/granted/two.m3u8' });
    let answer!: () => void;
    const pending = new Promise<void>((resolve) => (answer = resolve));
    let reads = 0;
    server.use(
      http.post(api + '/channels/two/session', () => HttpResponse.json(next, { status: 201 })),
      http.get(api + '/sessions/session-one', async () => {
        reads++;
        await pending;
        return HttpResponse.json(live({ master_url: '/granted/recovered.m3u8' }));
      }),
    );
    render();
    fireEvent.error(await picture());
    await waitFor(() => expect(reads).toBe(1));
    await pressKey(33);
    await waitFor(() => expect(stops).toEqual(['session-one']));
    const video = await picture();

    // The old session answers after its replacement is already playing.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    answer();
    await advance(10_000);
    vi.useRealTimers();
    expect(reads).toBe(1);
    expect(source).toHaveBeenCalledTimes(2);
    expect(video.src).toBe(BASE_URL + next.master_url);
    expect(stops).toEqual(['session-one']);
    await pressKey(413);
    await waitFor(() => expect(stops).toEqual(['session-one', 'session-two']));
  });

  it('shows a lost permission instead of retrying a 503 when access was revoked', async () => {
    const { render, starts, stops } = setup();
    const source = mediaError(503);
    server.use(
      http.get(api + '/sessions/:id', () =>
        HttpResponse.json({ type: 'permission_denied' }, { status: 403 }),
      ),
    );
    render();
    fireEvent.error(await picture());
    expect(await screen.findByRole('alert')).toHaveTextContent('do not have access');
    expect(starts).toHaveLength(1);
    await waitFor(() => expect(stops).toEqual(['session-one']));
    expect(source).toHaveBeenCalledOnce();
  });

  it('reports only stalls during playback and ignores the initial wait, pauses, repeated waits and seeks', async () => {
    const { render, beats } = setup(tune(), {}, true);
    server.use(
      http.post(api + '/channels/:id/session', () =>
        HttpResponse.json(live({ heartbeat_interval_seconds: 1 }), { status: 201 }),
      ),
    );
    render();
    await screen.findByRole('button', { name: 'Pause' });
    const video = document.querySelector('video')!;
    fireEvent.waiting(video);
    fireEvent.playing(video);
    fireEvent.pause(video);
    fireEvent.waiting(video);
    fireEvent.playing(video);
    fireEvent.seeking(video);
    fireEvent.waiting(video);
    fireEvent.playing(video);
    fireEvent.waiting(video);
    fireEvent.waiting(video);
    await waitFor(() => expect(beats).toHaveLength(1));
    expect(beats[0]).toMatchObject({ is_paused: false, stall_count: 1 });
    expect(beats[0]!.stalled_ms).toBeGreaterThan(0);
  });

  it('starts a fresh TV session when two consecutive scheduled slots play the same item', async () => {
    const { render, playback } = setup(scheduled());
    server.use(
      http.post(
        api + '/channels/:id/tune',
        () => HttpResponse.json({ ...scheduled(), slot_end_at: '2026-07-05T08:00:01Z' }),
        { once: true },
      ),
    );
    render();
    await picture();
    await waitFor(() => expect(playback.start).toHaveLength(2));
    expect(playback.start[1]?.body).toMatchObject({ origin: 'tv', progress_persistence: 'client' });
    await waitFor(() => expect(playback.stop).toHaveLength(1));
  });

  it('stops a late session after the player closed', async () => {
    const { render, stops } = setup();
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    const started = vi.fn();
    server.use(
      http.post(api + '/channels/:id/session', async () => {
        started();
        await promise;
        return HttpResponse.json(live(), { status: 201 });
      }),
    );
    const view = render();
    await waitFor(() => expect(started).toHaveBeenCalledOnce());
    view.unmount();
    resolve();
    await waitFor(() => expect(stops).toEqual(['session-one']));
  });

  it('stops while hidden, then tunes afresh after waking', async () => {
    const { render, stops, tunes } = setup();
    render();
    const video = await picture();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(stops).toEqual(['session-one']));
    expect(video).not.toBeInTheDocument();
    visibility.mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    await picture();
    expect(tunes).toEqual(['one', 'one']);
  });

  it('shows the reason for a refusal, keeps details private and retries only by hand', async () => {
    const { render, tunes } = setup();
    server.use(
      http.post(
        api + '/channels/:id/session',
        () =>
          HttpResponse.json(
            {
              type: 'https://example.test/tv_stream_limit_reached',
              detail: 'private',
              errors: [{ code: 'conversion_too_slow' }],
            },
            { status: 409 },
          ),
        { once: true },
      ),
    );
    render();
    expect(await screen.findByRole('alert')).toHaveTextContent('too busy');
    expect(document.body).not.toHaveTextContent('private');
    expect(tunes).toEqual(['one']);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await picture();
    expect(tunes).toHaveLength(2);
  });

  it('asks again after a gap and at the scheduled boundary using the server clock', async () => {
    const { render, tunes, playback } = setup();
    const gap = tune({
      status: 'unavailable',
      mode: 'scheduled',
      reason: 'no_program',
      retry_after_seconds: 1,
    });
    server.use(
      http.post(api + '/channels/:id/tune', () => {
        tunes.push('one');
        const answer =
          tunes.length === 1
            ? gap
            : tunes.length === 2
              ? { ...scheduled(), slot_end_at: '2026-07-05T08:00:01Z' }
              : tune();
        return HttpResponse.json(answer);
      }),
    );
    render();
    expect(await screen.findByRole('alert')).toHaveTextContent('No program');
    expect(tunes).toHaveLength(1);
    await waitFor(() => expect(playback.start).toHaveLength(1));
    await waitFor(() => expect(tunes).toHaveLength(3));
    await picture();
    await waitFor(() => expect(playback.stop).toHaveLength(1));
  });

  it('starts the scheduled file at the live point via v3, bypasses resume and limits forward seeks', async () => {
    const { render, playback, starts } = setup(scheduled(), {
      watch: watchDetail({ user_data: watchUserData({ position_seconds: 900 }) }),
    });
    const view = render();
    const video = await picture();
    expect(playback.start[0]?.body).toMatchObject({
      file_id: 'file-1',
      origin: 'tv',
      progress_persistence: 'client',
      bandwidth_cap_kbps: 8000,
      learned_limit: 'ignore',
      protocol_version: 3,
    });
    expect(playback.start[0]?.body).not.toHaveProperty('allow_alternate_versions');
    expect(playback.start[0]?.body.start_position).toBeGreaterThanOrEqual(50);
    expect(playback.start[0]?.body.start_position).toBeLessThan(55);
    const state = fakeVideo(video);
    state.currentTime = 49;
    await pressKey(412);
    expect(state.currentTime).toBe(39);
    await pressKey(417);
    await pressKey(417);
    expect(state.currentTime).toBeGreaterThanOrEqual(50);
    expect(state.currentTime).toBeLessThan(55);
    await pressKey(19);
    await waitFor(() => expect(playback.progress[0]?.body).toMatchObject({ is_paused: true }));
    expect(starts).toEqual([]);
    view.unmount();
    await waitFor(() => expect(playback.stop).toHaveLength(1));
  });

  it('only offers HEVC when the server and both hvc1 profiles support the active HLS path', async () => {
    const probe = await collectProfileProbe();
    probe.hlsJs = true;
    probe.panel = { width: 3840, height: 2160 };
    probe.media = probe.media.map((row) => ({ ...row, mse: true }));
    expect(liveCapabilities(probe, true, null)).toMatchObject({
      video_codecs: ['hevc'],
      max_width: 3840,
      max_height: 2160,
    });
    expect(liveCapabilities(probe, false, null)).not.toHaveProperty('video_codecs');
    probe.media = probe.media.filter((row) => row.id !== 'hevc-main10-51');
    expect(liveCapabilities(probe, true, null)).not.toHaveProperty('video_codecs');
  });
});
