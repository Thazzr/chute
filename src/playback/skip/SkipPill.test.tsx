/// <reference types="node" />
import { readFileSync } from 'node:fs';
// The skip pill on the real PlayerScreen: segments from the watch detail, the profile's skip
// settings, keys. The session loads with real timers (MSW needs them); then the clock is faked so
// the 5 s rules run exactly.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { setupServer } from 'msw/node';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Session } from '../../api/session';
import type { components } from '../../api/generated/schema';
import { account } from '../../test/apiFixtures';
import { fontSizesPx } from '../../test/cssFontSize';
import { fakeVideo, installFakeMedia } from '../../test/fakeVideo';
import { pressAsDrawn } from '../../test/keys';
import {
  ACCESS_TOKEN,
  allStopped,
  playbackCapabilities,
  servePlayback,
  watchDetail,
  watchVersion,
} from '../../test/playbackFixtures';
import { memoryStorage, renderWithSilo } from '../../test/renderFlow';
import { serveSettings } from '../../test/settingsFixtures';
import { PlayerScreen } from '../PlayerScreen';
import { clearInstallationCache } from '../session/startSession';
import { SkipPillButton } from './SkipPill';
import { PILL_MS } from './useSkipPill';

type S = components['schemas'];

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }));
afterAll(() => server.close());

let restoreMedia: () => void;
beforeEach(() => {
  window.localStorage.clear();
  clearInstallationCache();
  restoreMedia = installFakeMedia();
});
afterEach(async () => {
  // A stop sent under a test's fake clock waits on that clock.
  if (vi.isFakeTimers()) vi.advanceTimersByTime(0);
  vi.useRealTimers();
  restoreMedia();
  cleanup();
  await allStopped();
  server.resetHandlers();
});

const K = { ok: 13, left: 37, up: 38, right: 39, down: 40, back: 461 };
const tap = (keyCode: number) => {
  fireEvent.keyDown(window, { keyCode });
  fireEvent.keyUp(window, { keyCode });
};
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

const INTRO = { kind: 'intro', start_seconds: 10, end_seconds: 60 } as const;
const RECAP = { kind: 'recap', start_seconds: 100, end_seconds: 130 } as const;
const CREDITS = { kind: 'credits', start_seconds: 5300, end_seconds: 5400 } as const;
const PREVIEW = { kind: 'preview', start_seconds: 200, end_seconds: 230 } as const;

interface Options {
  list?: S['MarkerOccurrence'][];
  singular?: Partial<Pick<S['WatchFileVersion'], 'intro' | 'recap' | 'credits' | 'preview'>>;
  /** The server lists marker_segments_v1. */
  capability?: boolean;
  values?: Record<string, unknown>;
  /** The settings reads wait for this; the test then runs on real timers. */
  gate?: Promise<void>;
}

function renderPlayer(options: Options = {}) {
  const { list = [], singular = {}, capability = true, values = {} } = options;
  const calls = servePlayback(server, {
    capabilities: playbackCapabilities({
      features: [
        'playback_plan_v3',
        'sequenced_progress_v1',
        ...(capability ? ['marker_segments_v1'] : []),
      ],
    }),
    watch: watchDetail({ versions: [watchVersion({ marker_segments: list, ...singular })] }),
  });
  // 11 s is no default: seeing the label means the profile's values have arrived.
  serveSettings(server, {
    gate: options.gate,
    values: { 'player.video_skip_back_seconds': 15, ...values },
  });
  const session = new Session(memoryStorage());
  session.set({
    accessToken: ACCESS_TOKEN,
    refreshToken: 'r',
    expiresAt: Date.now() + 3600_000,
    user: account,
    profileId: 'p1',
  });
  const onExit = vi.fn();
  const view = renderWithSilo(
    <PlayerScreen contentId="m1" title="First Title" onExit={onExit} onEpisode={vi.fn()} />,
    {
      session,
    },
  );
  return { calls, view, onExit };
}

async function mount(options: Options = {}) {
  const { view, onExit } = renderPlayer(options);
  await screen.findByTestId('player');
  const video = view.container.querySelector('video')!;
  const state = fakeVideo(video);
  state.duration = 5400;
  fireEvent.loadedMetadata(video);
  fireEvent.playing(video);
  await screen.findByLabelText('15 seconds back');
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'],
  });
  /** The video is at `seconds`. */
  const at = (seconds: number) => {
    state.currentTime = seconds;
    fireEvent.timeUpdate(video);
  };
  return { video, state, onExit, at };
}

const pill = () => screen.queryByTestId('player-skip');
const pillFocused = () => pill()?.getAttribute('data-focused') === 'true';
const isOpen = () => screen.getByTestId('player-osd').getAttribute('data-visible') === 'true';

describe('the skip pill in ask mode', () => {
  it('shows on entering a segment, holds the focus, and OK skips with one seek to its end', async () => {
    const { state, at } = await mount({ list: [INTRO] });
    at(9);
    expect(pill()).toBeNull();
    at(10);
    expect(pill()).toHaveTextContent('Skip intro');
    expect(pillFocused()).toBe(true);
    expect(pill()).toHaveFocus();
    // A skip pill has no fill: it holds the focus while it shows, not for 5 s.
    expect(screen.queryByTestId('player-skip-fill')).toBeNull();
    tap(K.ok);
    expect(state.seeks).toEqual([60]);
    // OK on the pill is the pill's, not a play or pause.
    expect(state.play).not.toHaveBeenCalled();
    expect(state.pause).not.toHaveBeenCalled();
    expect(pill()).toBeNull();
    expect(isOpen()).toBe(false);
  });

  it('has OK from the moment it is drawn', async () => {
    const { video, state } = await mount({ list: [INTRO] });
    vi.useRealTimers();
    state.currentTime = 10;
    await pressAsDrawn(
      K.ok,
      () => video.dispatchEvent(new Event('timeupdate')),
      () => pill() !== null,
    );
    expect(state.play).not.toHaveBeenCalled();
    expect(state.seeks).toEqual([60]);
  });

  it('holds the focus for as long as the segment lasts, so OK skips late into it', async () => {
    const { state, at } = await mount({ list: [INTRO] });
    at(10);
    advance(PILL_MS - 1);
    expect(pillFocused()).toBe(true);
    advance(1);
    expect(pillFocused()).toBe(true);
    advance(60_000);
    at(50);
    expect(pillFocused()).toBe(true);
    expect(pill()).toHaveFocus();
    tap(K.ok);
    expect(state.seeks).toEqual([60]);
    expect(state.play).not.toHaveBeenCalled();
    expect(isOpen()).toBe(false);
  });

  it('takes the focus from a pointer that moves over it, not from one that only rests on it', async () => {
    const { at } = await mount({ list: [INTRO] });
    at(10);
    tap(K.down); // opens the overlay on the pill
    tap(K.down); // the scrubber
    expect(pillFocused()).toBe(false);
    fireEvent.mouseEnter(pill()!);
    expect(pillFocused()).toBe(false);
    fireEvent.mouseMove(pill()!);
    expect(pillFocused()).toBe(true);
  });

  it('is reached with Right from the last button, activates with OK, and Left goes back', async () => {
    const { state, at } = await mount({ list: [INTRO] });
    at(10);
    tap(K.up); // opens the overlay on the pill
    tap(K.down); // scrubber
    tap(K.down); // play/pause
    tap(K.right); // forward
    tap(K.right); // the gear
    tap(K.right); // info, the last button
    expect(document.querySelector('[data-focus-key="info"]')).toHaveAttribute(
      'data-focused',
      'true',
    );
    tap(K.right);
    expect(pillFocused()).toBe(true);
    expect(pill()).toHaveFocus();
    tap(K.left);
    expect(pillFocused()).toBe(false);
    expect(document.querySelector('[data-focus-key="info"]')).toHaveAttribute(
      'data-focused',
      'true',
    );
    tap(K.right);
    tap(K.ok);
    expect(state.seeks).toEqual([60]);
    // The pill is gone, so the focus is back on the scrubber.
    expect(pill()).toBeNull();
    expect(document.querySelector('[data-focus-key="scrubber"]')).toHaveAttribute(
      'data-focused',
      'true',
    );
  });

  it('is not reached with Right while there is no pill', async () => {
    await mount({ list: [INTRO] });
    tap(K.up);
    tap(K.down);
    tap(K.right);
    tap(K.right);
    tap(K.right);
    tap(K.right);
    expect(document.querySelector('[data-focus-key="info"]')).toHaveAttribute(
      'data-focused',
      'true',
    );
  });

  it('Back dismisses the pill first, then hides the overlay, then leaves', async () => {
    const { at, onExit } = await mount({ list: [INTRO] });
    at(10);
    tap(K.up);
    expect(isOpen()).toBe(true);
    expect(pill()).toBeInTheDocument();
    tap(K.back);
    expect(pill()).toBeNull();
    expect(isOpen()).toBe(true);
    tap(K.back);
    expect(isOpen()).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
    tap(K.back);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('Back on a pill with the overlay closed only dismisses it, and it stays dismissed for that segment', async () => {
    const { at, onExit } = await mount({ list: [INTRO] });
    at(10);
    tap(K.back);
    expect(pill()).toBeNull();
    expect(isOpen()).toBe(false);
    expect(onExit).not.toHaveBeenCalled();
    at(20);
    expect(pill()).toBeNull();
    // Another segment still offers its pill.
    tap(K.back);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('offers the recap, the preview and the credits with their own texts', async () => {
    const { at } = await mount({ list: [RECAP, PREVIEW, CREDITS] });
    at(110);
    expect(pill()).toHaveTextContent('Skip recap');
    at(210);
    expect(pill()).toHaveTextContent('Skip preview');
    at(5310);
    expect(pill()).toHaveTextContent('Skip credits');
  });

  it('finds the second of two intros', async () => {
    const { state, at } = await mount({
      list: [INTRO, { kind: 'intro', start_seconds: 1500, end_seconds: 1550 }],
    });
    at(1510);
    expect(pill()).toHaveTextContent('Skip intro');
    tap(K.ok);
    expect(state.seeks).toEqual([1550]);
  });

  it('offers nothing when the file has no segments', async () => {
    const { at } = await mount();
    at(30);
    expect(pill()).toBeNull();
    expect(screen.queryAllByTestId('player-scrubber-band')).toHaveLength(0);
  });
});

describe('intro mode', () => {
  it('never: no pill and no skip', async () => {
    const { state, at } = await mount({
      list: [INTRO],
      values: { 'playback.intro_skip_mode': 'never' },
    });
    at(20);
    expect(pill()).toBeNull();
    expect(state.seeks).toEqual([]);
  });

  it('always: skips once on entering, offers "Watch intro" for 5 s, OK goes back without skipping again', async () => {
    const { state, at } = await mount({
      list: [INTRO],
      values: { 'playback.intro_skip_mode': 'always' },
    });
    at(10);
    expect(state.seeks).toEqual([60]);
    expect(pill()).toHaveTextContent('Watch intro');
    expect(pillFocused()).toBe(true);
    tap(K.ok);
    expect(state.seeks).toEqual([60, 10]);
    expect(pill()).toBeNull();
    // The video is back in the intro: no second automatic skip.
    at(10);
    at(11);
    expect(state.seeks).toEqual([60, 10]);
    expect(pill()).toBeNull();
  });

  it('always: "Watch intro" goes after 5 s', async () => {
    const { at } = await mount({
      list: [INTRO],
      values: { 'playback.intro_skip_mode': 'always' },
    });
    at(10);
    advance(4999);
    expect(pill()).toHaveTextContent('Watch intro');
    advance(1);
    expect(pill()).toBeNull();
  });

  it('always: seeking back into a skipped intro does not skip again', async () => {
    const { state, at } = await mount({
      list: [INTRO],
      values: { 'playback.intro_skip_mode': 'always' },
    });
    at(10);
    at(60);
    advance(5000);
    at(30);
    expect(state.seeks).toEqual([60]);
  });
});

const MEDIA = { rewind: 412, blue: 406 };
const osdFocus = (name: string) =>
  document.querySelector(`[data-focus-key="${name}"]`)?.getAttribute('data-focused') === 'true';

describe('where the focus goes when a skip pill appears', () => {
  it('moves to the pill from the scrubber of an open overlay', async () => {
    const { at } = await mount({ list: [INTRO] });
    tap(K.up);
    expect(osdFocus('scrubber')).toBe(true);
    at(10);
    expect(isOpen()).toBe(true);
    expect(pillFocused()).toBe(true);
    expect(osdFocus('scrubber')).toBe(false);
    expect(pill()).toHaveFocus();
  });

  it('moves to the pill from a button of the row', async () => {
    const { at, state } = await mount({ list: [INTRO] });
    tap(K.up);
    tap(K.down);
    expect(osdFocus('playPause')).toBe(true);
    at(10);
    expect(pillFocused()).toBe(true);
    expect(osdFocus('playPause')).toBe(false);
    tap(K.ok);
    expect(state.seeks).toEqual([60]);
  });

  it('returns the focus to the shown pill when the overlay hides by itself', async () => {
    const { at } = await mount({ list: [INTRO] });
    at(10);
    tap(K.down); // the overlay opens on the pill
    tap(K.down); // the scrubber
    expect(pillFocused()).toBe(false);
    advance(5000);
    expect(isOpen()).toBe(false);
    expect(pillFocused()).toBe(true);
  });

  it('stays where it is while a scrub runs', async () => {
    const { at } = await mount({ list: [INTRO] });
    tap(K.up);
    tap(MEDIA.rewind);
    await vi.waitFor(() => expect(screen.getByTestId('player-scrub')).toBeInTheDocument());
    at(10);
    expect(pill()).toBeInTheDocument();
    expect(pillFocused()).toBe(false);
  });

  it('stays where it is while a skip waits for its commit', async () => {
    const { at } = await mount({ list: [INTRO] });
    tap(K.up);
    tap(K.right); // a tap on the scrubber adds a skip, which waits for its commit
    at(10);
    expect(pill()).toBeInTheDocument();
    expect(pillFocused()).toBe(false);
    expect(osdFocus('scrubber')).toBe(true);
  });

  it('stays where it is while Info is open', async () => {
    const { at } = await mount({ list: [INTRO] });
    tap(MEDIA.blue);
    expect(osdFocus('info')).toBe(true);
    at(10);
    expect(pill()).toBeInTheDocument();
    expect(pillFocused()).toBe(false);
    expect(osdFocus('info')).toBe(true);
  });

  it('is taken again by the next segment after the focus was moved away', async () => {
    const { at } = await mount({ list: [INTRO, RECAP] });
    at(10);
    tap(K.down);
    tap(K.down);
    expect(pillFocused()).toBe(false);
    at(110);
    expect(pill()).toHaveTextContent('Skip recap');
    expect(pillFocused()).toBe(true);
  });

  it('is taken by "Watch intro" after an automatic skip', async () => {
    const { at } = await mount({
      list: [INTRO],
      values: { 'playback.intro_skip_mode': 'always' },
    });
    tap(K.up);
    tap(K.down);
    expect(osdFocus('playPause')).toBe(true);
    at(10);
    expect(pill()).toHaveTextContent('Watch intro');
    expect(pillFocused()).toBe(true);
    expect(screen.getByTestId('player-skip-fill')).toBeInTheDocument();
  });
});

describe('moving to and from the skip pill', () => {
  it.each([
    ['Up', K.up],
    ['Down', K.down],
  ])('%s with the overlay hidden opens it on the pill', async (_name, key) => {
    const { at } = await mount({ list: [INTRO] });
    at(10);
    expect(isOpen()).toBe(false);
    tap(key);
    expect(isOpen()).toBe(true);
    expect(pillFocused()).toBe(true);
  });

  it.each([
    ['Left', K.left],
    ['Right', K.right],
  ])('%s with the overlay hidden still opens it on the scrubber', async (_name, key) => {
    const { at } = await mount({ list: [INTRO] });
    at(10);
    tap(key);
    expect(isOpen()).toBe(true);
    expect(osdFocus('scrubber')).toBe(true);
    expect(pillFocused()).toBe(false);
  });

  it('Up from the scrubber goes to the pill, Down returns, Up on the pill goes to Exit', async () => {
    const { at } = await mount({ list: [INTRO] });
    at(10);
    tap(K.down);
    tap(K.down);
    expect(osdFocus('scrubber')).toBe(true);
    tap(K.up);
    expect(pillFocused()).toBe(true);
    tap(K.down);
    expect(osdFocus('scrubber')).toBe(true);
    tap(K.up);
    tap(K.up);
    expect(osdFocus('close')).toBe(true);
    expect(pillFocused()).toBe(false);
  });

  it('Up from the scrubber goes to Exit when there is no pill', async () => {
    await mount({ list: [INTRO] });
    tap(K.up);
    tap(K.up);
    expect(osdFocus('close')).toBe(true);
  });
});

describe('while the profile settings are unknown', () => {
  it('starts nothing, then skips once when the settings say always', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const { calls, view } = renderPlayer({
      list: [INTRO],
      values: { 'playback.intro_skip_mode': 'always' },
      gate,
    });
    // The start waits for the profile's values (its quality preference), so no frame can play
    // before the skip modes are known.
    await screen.findByTestId('player-loading');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls.start).toHaveLength(0);
    open();
    await screen.findByTestId('player');
    const video = view.container.querySelector('video')!;
    const state = fakeVideo(video);
    state.duration = 5400;
    fireEvent.loadedMetadata(video);
    fireEvent.playing(video);
    state.currentTime = 20;
    fireEvent.timeUpdate(video);
    expect(await screen.findByText('Watch intro')).toBeInTheDocument();
    expect(state.seeks).toEqual([60]);
    expect(screen.queryByText('Skip intro')).toBeNull();
  });
});

describe('recap and credits', () => {
  it('skip by themselves once when their settings say so', async () => {
    const { state, at } = await mount({
      list: [RECAP, { kind: 'credits', start_seconds: 3000, end_seconds: 3100 }],
      values: { 'playback.auto_skip_recap': true, 'playback.auto_skip_credits': true },
    });
    at(100);
    expect(state.seeks).toEqual([130]);
    expect(pill()).toBeNull();
    // Back into the recap: not again.
    at(110);
    expect(state.seeks).toEqual([130]);
    at(3000);
    expect(state.seeks).toEqual([130, 3100]);
  });

  it('show a pill when their settings say so', async () => {
    const { state, at } = await mount({ list: [RECAP, CREDITS] });
    at(100);
    expect(pill()).toHaveTextContent('Skip recap');
    at(5300);
    expect(pill()).toHaveTextContent('Skip credits');
    expect(state.seeks).toEqual([]);
  });

  it('credits to the end skip to the end of the stream, which ends it', async () => {
    const { state, at, video, onExit } = await mount({
      list: [CREDITS],
      values: { 'playback.auto_skip_credits': true },
    });
    at(5300);
    expect(state.seeks).toEqual([5400]);
    state.ended = true;
    fireEvent.ended(video);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('a pill for credits that run to the end also seeks to the end', async () => {
    const { state, at } = await mount({
      list: [{ kind: 'credits', start_seconds: 5300, end_seconds: 5398.5 }],
    });
    at(5300);
    tap(K.ok);
    expect(state.seeks).toEqual([5400]);
  });

  it('never skip a preview by themselves', async () => {
    const { state, at } = await mount({
      list: [PREVIEW],
      values: {
        'playback.intro_skip_mode': 'always',
        'playback.auto_skip_recap': true,
        'playback.auto_skip_credits': true,
      },
    });
    at(210);
    expect(state.seeks).toEqual([]);
    expect(pill()).toHaveTextContent('Skip preview');
  });
});

describe('where the segments come from', () => {
  it('uses the list when the server has marker_segments_v1', async () => {
    const { at } = await mount({
      list: [INTRO],
      singular: { recap: { start_seconds: 100, end_seconds: 130 } },
    });
    at(110);
    expect(pill()).toBeNull();
    at(20);
    expect(pill()).toBeInTheDocument();
  });

  it('uses the singular fields on a server without it', async () => {
    const { at } = await mount({
      capability: false,
      list: [INTRO],
      singular: { recap: { start_seconds: 100, end_seconds: 130 } },
    });
    at(20);
    expect(pill()).toBeNull();
    at(110);
    expect(pill()).toHaveTextContent('Skip recap');
  });

  it('has no segments with the capability but only singular fields', async () => {
    const { at } = await mount({
      singular: { intro: { start_seconds: 10, end_seconds: 60 } },
    });
    at(20);
    expect(pill()).toBeNull();
  });
});

describe('scrubber bands', () => {
  it('draw every kind, previews included, at their fractions of the track', async () => {
    await mount({
      list: [
        { kind: 'intro', start_seconds: 540, end_seconds: 1080 },
        { kind: 'recap', start_seconds: 0, end_seconds: 270 },
        { kind: 'preview', start_seconds: 2000, end_seconds: 2100 },
        { kind: 'credits', start_seconds: 4860, end_seconds: 5400 },
      ],
    });
    const bands = screen.getAllByTestId('player-scrubber-band');
    // One band per kind, previews included, each carrying its kind for its colour.
    expect(bands.map((b) => b.getAttribute('data-kind'))).toEqual([
      'recap',
      'intro',
      'preview',
      'credits',
    ]);
    expect(bands.map((b) => [b.style.left, b.style.width]).filter((_, i) => i !== 2)).toEqual([
      ['0%', '5%'],
      ['10%', '10%'],
      ['90%', '10%'],
    ]);
    expect(Number.parseFloat(bands[2]!.style.left)).toBeCloseTo((2000 / 5400) * 100, 2);
  });
});

describe('the provenance line above the pill', () => {
  const line = () => screen.queryByTestId('player-skip-provenance');
  const SHOW = { 'playback.show_marker_source': true, 'playback.show_marker_confidence': true };
  const singular = {
    intro: { ...INTRO, start_seconds: 10, end_seconds: 60, confidence: 0.82, source: 'scanner' },
    recap: { start_seconds: 100, end_seconds: 130, source: 'manual' },
    credits: {
      start_seconds: 5300,
      end_seconds: 5400,
      confidence: 0.5,
      source: 'online',
      provider: 'introdb',
    },
    preview: { start_seconds: 200, end_seconds: 230, confidence: 0.1 },
  } as const;
  const markers = { list: [INTRO, RECAP, CREDITS, PREVIEW], singular };

  it.each([
    ['intro', 10, '82% · Detected'],
    ['recap', 100, 'Edited'],
    ['credits', 5300, '50% · TheIntroDB'],
    ['preview', 200, '10%'],
  ] as const)('shows above the %s pill, in the pill’s box', async (_kind, at, text) => {
    const { at: seek } = await mount({ ...markers, values: SHOW });
    seek(at);
    expect(pill()).not.toBeNull();
    expect(line()).toHaveTextContent(text);
    // Above the pill, in the box that moves with it.
    expect(line()!.nextElementSibling).toBe(pill());
    expect(line()!.parentElement).toHaveClass('player-skip-box');
    // Not a stop and not hit by the pointer.
    expect(line()).not.toHaveAttribute('tabindex');
    expect(line()).not.toHaveAttribute('data-focus-key');
  });

  it('shows above "Watch intro" with the provenance of the intro that was skipped', async () => {
    const { at } = await mount({
      ...markers,
      values: { ...SHOW, 'playback.intro_skip_mode': 'always' },
    });
    at(10);
    expect(pill()).toHaveTextContent('Watch intro');
    expect(line()).toHaveTextContent('82% · Detected');
  });

  it('on "Watch intro" is the skipped intro’s, not the segment the playhead is in or the first', async () => {
    const { at } = await mount({
      list: [
        { kind: 'recap', start_seconds: 0, end_seconds: 5 },
        INTRO,
        { kind: 'credits', start_seconds: 100, end_seconds: 130 },
      ],
      singular: {
        recap: { start_seconds: 0, end_seconds: 5, source: 'manual' },
        intro: { start_seconds: 10, end_seconds: 60, source: 'scanner' },
        credits: { start_seconds: 100, end_seconds: 130, source: 'online' },
      },
      values: { 'playback.show_marker_source': true, 'playback.intro_skip_mode': 'always' },
    });
    at(10);
    expect(pill()).toHaveTextContent('Watch intro');
    expect(line()).toHaveTextContent('Detected');
    // The playhead has moved into the credits, whose source is another: the pill is still the intro's.
    at(110);
    expect(pill()).toHaveTextContent('Watch intro');
    expect(line()).toHaveTextContent('Detected');
  });

  it('leaves with the pill', async () => {
    const { at } = await mount({ ...markers, values: SHOW });
    at(10);
    expect(line()).not.toBeNull();
    tap(K.ok);
    expect(pill()).toBeNull();
    expect(line()).toBeNull();
  });

  it('is not drawn while both settings are off', async () => {
    const { at } = await mount(markers);
    at(10);
    expect(pill()).not.toBeNull();
    expect(line()).toBeNull();
  });

  it('shows only the part whose setting is on', async () => {
    const { at } = await mount({ ...markers, values: { 'playback.show_marker_confidence': true } });
    at(10);
    expect(line()).toHaveTextContent(/^82%$/);
  });

  it('is not drawn when the marker has nothing to show', async () => {
    const { at } = await mount({ list: [INTRO], values: SHOW });
    at(10);
    expect(pill()).not.toBeNull();
    expect(line()).toBeNull();
  });
});

describe('the pill’s box', () => {
  const offer = { mode: 'skip', kind: 'intro', provenance: {} } as const;
  const box = (raised: boolean) => {
    render(
      <SkipPillButton
        pill={offer}
        focused={false}
        filling={false}
        raised={raised}
        provenance={null}
        onActivate={vi.fn()}
        onFocus={vi.fn()}
      />,
    );
    return screen.getByTestId('player-skip').parentElement!;
  };

  it('is marked raised while the controls are open, the hook that lifts the pill above them', () => {
    expect(box(true)).toHaveAttribute('data-raised', 'true');
  });

  it('is marked not raised while they are closed', () => {
    expect(box(false)).toHaveAttribute('data-raised', 'false');
  });
});

describe('the pill’s icon', () => {
  it.each([
    { name: 'Skip intro', offer: { mode: 'skip', kind: 'intro', provenance: {} } },
    { name: 'Skip recap', offer: { mode: 'skip', kind: 'recap', provenance: {} } },
    { name: 'Skip credits', offer: { mode: 'skip', kind: 'credits', provenance: {} } },
    { name: 'Skip preview', offer: { mode: 'skip', kind: 'preview', provenance: {} } },
    { name: 'Watch intro', offer: { mode: 'watch', kind: 'intro', provenance: {} } },
  ] as const)(
    'is the filled skip symbol after "$name", hidden from the name',
    ({ name, offer }) => {
      renderWithSilo(
        <SkipPillButton
          pill={offer}
          focused={false}
          filling={false}
          raised={false}
          provenance={null}
          onActivate={vi.fn()}
          onFocus={vi.fn()}
        />,
      );
      const button = screen.getByRole('button', { name });
      const icon = button.querySelector('svg')!;
      expect(icon).toHaveClass('lucide-skip-forward', 'player-skip-icon');
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      expect(icon).toHaveAttribute('fill', 'currentColor');
      // The bar beside the triangle is a line: without a stroke the symbol reads as Play.
      expect(icon).toHaveAttribute('stroke-width', '1.9');
      expect(Number(icon.getAttribute('width'))).toBeGreaterThanOrEqual(28);
      expect(icon.previousElementSibling).toHaveTextContent(name);
    },
  );
});

describe('skip pill styles', () => {
  const css = readFileSync('src/styles.css', 'utf-8');

  it('is at least 75 px high with 20 px text, and white with dark text when focused', () => {
    const base = /\.player-skip \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(Number(/height: (\d+)px/.exec(base)?.[1])).toBeGreaterThanOrEqual(75);
    expect(fontSizesPx(base)[0]).toBeGreaterThanOrEqual(20);
    const focused = /\.player-skip\[data-focused='true'\][^{]*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(focused).toContain('background: var(--focus-fill)');
    expect(focused).toContain('color: var(--focus-content)');
  });

  it('sets label and icon in one centred line, both above the fill', () => {
    const base = /\.player-skip \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(base).toContain('display: inline-flex');
    expect(base).toContain('align-items: center');
    expect(base).toContain('justify-content: center');
    expect(base).toContain('gap: 16px');
    expect(css).toMatch(/\.player-skip-text,\s*\.player-skip-icon \{[^}]*position: relative/);
  });

  it('draws the provenance label at 20 px, muted, on a dark ground, without a pointer or a filter', () => {
    const rule = /\.player-skip-provenance \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(fontSizesPx(rule)[0]).toBeGreaterThanOrEqual(20);
    expect(rule).toContain('color: var(--text-secondary)');
    expect(rule).toMatch(/background: rgba\(21, 23, 28, 0\.\d+\)/);
    expect(rule).toContain('pointer-events: none');
    expect(rule).not.toContain('backdrop-filter');
    expect(rule).not.toContain('animation');
  });

  it('raises the box with the pill, and lines the label up with the pill’s right edge', () => {
    expect(css).toMatch(/\.player-skip-box\[data-raised='true'\] \{[^}]*bottom: calc/);
    const box = /\.player-skip-box \{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(box).toContain('align-items: flex-end');
    expect(box).toContain('flex-direction: column');
  });

  it('animates the fill with a transform only', () => {
    expect(/@keyframes player-skip-fill \{([^}]*\{[^}]*\})/.exec(css)?.[1]).toContain('transform');
  });
});
