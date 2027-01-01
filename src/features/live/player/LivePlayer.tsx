import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toApiError } from '../../../api/client';
import { SelfFocusing, useBackHandler, useReturnFocus } from '../../../app/nav';
import { useSilo } from '../../../app/SiloContext';
import { useLanguage, useT, type MessageKey } from '../../../i18n';
import { HtmlVideoEngine } from '../../../playback/engine/HtmlVideoEngine';
import { isHlsStream } from '../../../playback/engine/PlayerEngine';
import { authHeadersFor, mediaUrlWithToken } from '../../../playback/mediaUrl';
import {
  audioRows,
  subtitleRows,
  tracksForAudioPick,
  tracksForSubtitlePick,
  type TrackText,
} from '../../../playback/menus/trackMenus';
import type { S, SessionState } from '../../../playback/session/types';
import { PlayerSubtitles } from '../../../playback/subtitles/SubtitleOverlay';
import { useProtocolSession, type PlaybackSession } from '../../../playback/usePlaybackSession';
import { useProfileSettings, useServerKnowsSetting } from '../../settings/profileSettings';
import { ChannelSession, nextListing, type ChannelState } from './channelSession';
import { ScheduledChannelSession } from './ScheduledChannelSession';
import type { ControllerDeps } from '../../../playback/session/PlaybackController';
import { LiveControls, type PlaybackActions } from './LiveControls';
import type { Choice } from './ChannelList';
import type { Filter } from '../guide/queries';
import './player.css';

export interface LivePlayerProps {
  channel: S['TVChannel'];
  initialFilter?: Filter;
  capabilities?: S['TVCapabilities'];
  onClose: () => void;
  onChannel: (channel: S['TVChannel']) => void;
}

export interface PlayerView extends LivePlayerProps {
  filter: Filter;
  setFilter: (filter: Filter) => void;
  controller: ChannelSession;
  values: ReturnType<typeof useProfileSettings>['values'];
  retry: () => void;
}

type Scheduled = Extract<ChannelState, { kind: 'scheduled' }>;
type Streaming = Extract<ChannelState, { kind: 'live' }>;
type Ready = Extract<SessionState, { kind: 'ready' }>;
// The signed master supplies the live point and its own grant on every load.
const LIVE_HLS = { hls: true, live: true };

function Fullscreen({ onClose }: Pick<LivePlayerProps, 'onClose'>) {
  useBackHandler(onClose);
  useReturnFocus('shell-tab-live');
  return null;
}

/** Leaving the player releases the active channel session. */
export function LivePlayer(props: LivePlayerProps) {
  const { client, baseUrl } = useSilo();
  const [filter, setFilter] = useState(props.initialFilter ?? {});
  const { known, values } = useProfileSettings();
  // A missing settings contract falls back to the defaults. Another observer (e.g. subtitles)
  // can retry the read later, but must never trigger another tune of a playing channel.
  const [settled, setSettled] = useState(known);
  if (known && !settled) setSettled(true);
  const [state, setState] = useState<ChannelState>({ kind: 'loading' });
  const controller = useMemo(
    () => new ChannelSession(client, baseUrl, setState),
    [client, baseUrl],
  );
  const id = props.channel.id;
  const retry = () => controller.tune(id, props.capabilities, values['playback.max_bitrate_kbps']);
  const start = useEffectEvent(retry);
  const terminal = useEffectEvent(
    () =>
      state.kind === 'paused-expired' ||
      (state.kind === 'error' && state.message !== 'live.player.unavailable'),
  );
  useEffect(() => {
    if (!settled) return;
    const resume = () => {
      if (document.visibilityState === 'hidden') {
        controller.dispose();
        if (!terminal()) setState({ kind: 'loading' });
      } else if (!terminal()) start();
    };
    if (document.visibilityState !== 'hidden') start();
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [id, controller, settled]);
  useEffect(() => () => controller.dispose(), [controller]);

  const view = { ...props, controller, retry, values, filter, setFilter };
  return (
    <SelfFocusing>
      <div className="live-picture" data-testid="live-player">
        <Fullscreen onClose={props.onClose} />
        {state.kind === 'scheduled' ? (
          <ScheduledPlayer key={state.revision} view={view} slot={state} />
        ) : state.kind === 'live' ? (
          <Picture view={view} stream={state} />
        ) : (
          <PlayerMessage
            view={view}
            paused={state.kind === 'paused-expired'}
            message={state.kind === 'error' ? state.message : undefined}
          />
        )}
      </div>
    </SelfFocusing>
  );
}

function PlayerMessage({
  view,
  message,
  paused = false,
}: {
  view: PlayerView;
  message?: MessageKey;
  paused?: boolean;
}) {
  const t = useT();
  return (
    <>
      {!paused && (
        <div className="live-message" role={message ? 'alert' : 'status'}>
          {!message && <span className="spinner" aria-hidden />}
          {t(message ?? 'player.loading')}
        </div>
      )}
      <LiveControls view={view} failed={!!message} resume={paused ? view.retry : undefined} />
    </>
  );
}

function ScheduledPlayer({ view, slot }: { view: PlayerView; slot: Scheduled }) {
  const { values } = view;
  const [ended, setEnded] = useState(false);
  const createSession = useMemo(
    () => (deps: ControllerDeps) => new ScheduledChannelSession(deps, slot.slot),
    [slot.slot],
  );
  const playback = useProtocolSession(
    slot.item,
    undefined,
    () => setEnded(true),
    {
      known: true,
      quality: values['playback.preferred_quality'],
      bandwidthCapKbps: values['playback.max_bitrate_kbps'],
      bufferingMode: values['playback.buffering_quality_mode'],
      bufferingKnown: useServerKnowsSetting('playback.buffering_quality_mode'),
      subtitle: {
        mode: values['playback.subtitle_mode'],
        language: values['playback.subtitle_language'],
        showForced: values['playback.show_forced_subtitles'],
      },
    },
    createSession,
  );
  const state = playback.state;
  // A shorter version can finish before the next slot. The tune timer still owns that boundary.
  if (ended) return <PlayerMessage view={view} message="live.player.unavailable" />;
  if (state.kind === 'ready') {
    return (
      <Picture key={state.loadId} view={view} stream={slot} playback={playback} ready={state} />
    );
  }
  if (state.kind === 'loading' || state.kind === 'starting') return <PlayerMessage view={view} />;
  return (
    <PlayerMessage
      view={view}
      message={state.kind === 'error' ? 'live.player.failed' : 'live.player.stopped'}
    />
  );
}

/** A live stream can span several listings. Refresh the title without restarting the stream. */
function useProgram(stream: Scheduled | Streaming) {
  const { client, baseUrl, session } = useSilo();
  const id = stream.kind === 'live' ? stream.session.channel_id : undefined;
  const query = useQuery({
    queryKey: ['tv', 'player-program', baseUrl, session.get()?.profileId, id],
    enabled: !!id,
    initialData: () =>
      stream.kind === 'live' ? { program: stream.program, refreshAt: stream.refreshAt } : undefined,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchInterval: (query) => {
      const { data, status } = query.state;
      if (!data || status === 'error') return 60_000;
      return Math.max(500, data.refreshAt - Date.now());
    },
    queryFn: async ({ signal }) => {
      const { data, error, response } = await client.GET('/api/v2/tv/on-now', {
        params: { query: { channel_id: id } },
        signal,
      });
      if (!data) throw toApiError(error, response);
      const program = data.items[0]?.now?.program;
      return { program, refreshAt: nextListing(data.server_time, program) };
    },
  });
  if (stream.kind === 'scheduled') return stream.program;
  return query.isError || query.isFetching ? undefined : query.data?.program;
}

function Picture({
  view,
  stream,
  playback,
  ready,
}: {
  view: PlayerView;
  stream: Streaming | Scheduled;
  playback?: PlaybackSession;
  ready?: Ready;
}) {
  const t = useT();
  const language = useLanguage();
  const { session, baseUrl } = useSilo();
  const { controller } = view;
  const program = useProgram(stream);
  const video = useRef<HTMLVideoElement>(null);
  const engine = useRef<HtmlVideoEngine | null>(null);
  const [paused, setPaused] = useState(ready?.autoplay === false);
  const [waiting, setWaiting] = useState(!paused);
  const [position, setPosition] = useState(0);
  const [captions, setCaptions] = useState<Choice[]>([]);
  const [lifted, setLifted] = useState(true);
  const hls = !ready || isHlsStream(ready.plan.stream);
  const nativeHls = ready?.nativeHls;
  const mediaUrl = stream.kind === 'live' ? stream.url : ready!.mediaUrl;
  const attach = playback?.attachEngine;
  const takeStart = playback?.takeStart;
  const onMedia = useEffectEvent((event: 'playing' | 'waiting' | 'seeking' | 'pause') => {
    if (stream.kind === 'live') controller.playback(event);
    if (event === 'playing') {
      setWaiting(false);
      setPaused(false);
      playback?.onPlaying();
    } else if (event === 'pause') {
      setPaused(true);
      setWaiting(false);
      playback?.onPause();
    } else if (event === 'waiting') {
      setWaiting(true);
      playback?.onWaiting();
    } else playback?.onSeeking();
  });
  const onError = useEffectEvent(() => {
    if (playback) playback.onMediaError(engine.current?.error ?? { code: 0, message: '' });
    else
      void controller.mediaFailed(
        engine.current?.error?.httpStatus,
        () => {
          engine.current?.setSource(mediaUrl, LIVE_HLS);
        },
        engine.current?.error?.code === 3,
      );
  });
  const onTime = useEffectEvent(() => {
    if (playback) setPosition(playback.reading()?.position ?? 0);
  });
  const onEnd = useEffectEvent(() => {
    if (playback) playback.onEnded();
    else controller.fail('live.player.stopped');
  });
  const onMetadata = useEffectEvent(() => playback?.onLoadedMetadata());

  useLayoutEffect(() => {
    const player = new HtmlVideoEngine(video.current!);
    engine.current = player;
    attach?.(player);
    player.on('loadedmetadata', onMetadata);
    player.on('playing', () => onMedia('playing'));
    player.on('pause', () => {
      if (!player.ended) onMedia('pause');
    });
    player.on('waiting', () => onMedia('waiting'));
    player.on('seeking', () => onMedia('seeking'));
    player.on('timeupdate', onTime);
    player.on('ended', onEnd);
    player.on('error', onError);
    // A live master carries its own grant. Only library HLS requests carry account credentials.
    player.setSource(
      mediaUrl,
      !attach
        ? LIVE_HLS
        : hls
          ? {
              hls,
              nativeHls,
              startAt: takeStart,
              headers: (url) => authHeadersFor(url, baseUrl, session.get()),
              nativeUrl: () => mediaUrlWithToken(mediaUrl, baseUrl, session.get()?.accessToken),
            }
          : { hls },
    );
    return () => {
      attach?.(null);
      player.release();
      engine.current = null;
    };
  }, [attach, baseUrl, hls, mediaUrl, nativeHls, session, takeStart]);

  const inventory = stream.kind === 'live' ? stream.session.inventory.captions : undefined;
  useEffect(() => {
    const list = video.current?.textTracks;
    if (!inventory?.length || !list?.addEventListener) return;
    const read = () => {
      const tracks = Array.from(list).filter((track) => track.kind === 'captions');
      const pick = (selected: TextTrack | null) => {
        for (const track of tracks) track.mode = track === selected ? 'showing' : 'disabled';
      };
      setCaptions(
        tracks.length
          ? [
              {
                title: t('player.menu.subtitles.off'),
                checked: !tracks.some((track) => track.mode === 'showing'),
                pick: () => pick(null),
              },
              ...tracks.map((track, i) => ({
                title: track.label || inventory[i] || t('player.menu.track.unknown', { n: i + 1 }),
                checked: track.mode === 'showing',
                pick: () => pick(track),
              })),
            ]
          : [],
      );
    };
    read();
    list.addEventListener('addtrack', read);
    list.addEventListener('change', read);
    return () => {
      list.removeEventListener('addtrack', read);
      list.removeEventListener('change', read);
    };
  }, [inventory, t]);

  const tracks = useMemo(() => {
    if (!ready || !playback) return { audio: [], subtitles: captions };
    const trackText: TrackText = {
      unknown: (n) => t('player.menu.track.unknown', { n }),
      audio: t('player.menu.audio.generic'),
      stereo: t('player.menu.audio.stereo'),
      bitDepth: (depth) => t('player.menu.audio.bitDepth', { depth }),
      forced: t('player.menu.subtitles.forced'),
      sdh: t('player.menu.subtitles.sdh'),
    };
    const { plan, media } = ready;
    const audio = audioRows(plan, media, language, trackText).map((row) => ({
      title: row.title,
      checked: row.checked,
      pick: () => void playback.trackChange(tracksForAudioPick(plan, row.index), 'audio'),
    }));
    const subtitles = subtitleRows(plan, language, trackText).map((row) => ({
      title: [row.language, row.detail].filter(Boolean).join(' · '),
      checked: row.checked,
      pick: () => void playback.trackChange(tracksForSubtitlePick(plan, row.item), 'subtitle'),
    }));
    if (subtitles.length)
      subtitles.unshift({
        title: t('player.menu.subtitles.off'),
        checked: !plan.selected_tracks.subtitle,
        pick: () => void playback.trackChange(tracksForSubtitlePick(plan, null), 'subtitle'),
      });
    return { audio, subtitles };
  }, [ready, playback, captions, language, t]);

  const actions: PlaybackActions = {
    ...tracks,
    paused,
    toggle: () => {
      const player = engine.current;
      if (!player) return;
      if (player.paused) void player.play();
      else player.pause();
    },
    step: playback
      ? (delta) => void playback.seekTo(Math.max(0, (playback.reading()?.position ?? 0) + delta))
      : undefined,
    goLive: () => {
      if (stream.kind === 'scheduled') {
        void playback?.seekTo('live');
        void engine.current?.play();
      } else {
        // Starting from the master again follows the server's hold-back and extra buffer.
        controller.playback('seeking');
        engine.current?.setSource(mediaUrl, LIVE_HLS);
        void engine.current?.play();
      }
    },
  };
  return (
    <>
      <video
        className="live-video"
        ref={video}
        autoPlay={ready?.autoplay ?? true}
        preload="auto"
        onRateChange={(event) => {
          if (event.currentTarget.playbackRate !== 1) event.currentTarget.playbackRate = 1;
        }}
      />
      {waiting && (
        <div role="status" className="live-message">
          <span className="spinner" aria-hidden />
          {t('player.loading')}
        </div>
      )}
      {ready && <PlayerSubtitles plan={ready.plan} position={position} lifted={lifted} />}
      <LiveControls view={view} actions={actions} program={program} onVisible={setLifted} />
    </>
  );
}
