// Everything before a plan plays: the server's capabilities (cached per server), the watch data
// of the item, the device profile and the start request with its answer mapped to an outcome.
import { toApiError, type SiloClient } from '../../api/client';
import { partVersion } from '../../features/detail/versions';
import { toChapters } from '../osd/previewMath';
import { bufferingFields, clientFeatures, type BufferingMode } from './bufferingQuality';
import {
  buildClientCapabilities,
  buildPlaybackContext,
  CLIENT_FEATURES,
  HLS_VARIABLE_SUBSTITUTION,
  nativeDolbyVisionProbe,
  type ClientCapabilities,
  type PlaybackContext,
} from '../deviceProfile';
import { collectProfileProbe } from '../probe';
import { resumePoint } from '../resume';
import type { PartyPreparation } from '../room';
import type { SubtitleWatchFields } from '../subtitleAuto';
import { trackFields, type Item, type Tracks, type Version } from './facts';
import { SessionError, type Heading, type Plan, type S } from './types';

/** What the capabilities document tells about the server. */
export interface Installation {
  id: string;
  trickplay: boolean;
  /** `marker_segments_v1`: the versions list every marker occurrence, not one per kind. */
  markerList: boolean;
  /** `plan_active_quality_v1`: plans name the quality entry they deliver. */
  activeQuality: boolean;
  /** The server can remux to HLS and negotiate literal playlist URLs. */
  literalRemux?: boolean;
  dv8CompatibilityIds?: boolean;
  /** A Watch Party's room can go on with another version of a file that does not play for somebody. */
  partyFallback?: boolean;
}

// The server's installation id, per server, for the whole app run. Every mutation carries it.
const installations = new Map<string, Installation>();

/** Test hook. */
export function clearInstallationCache(): void {
  installations.clear();
}

/** The server was replaced or restored: its capabilities are read again on the next load. */
export function forgetInstallation(baseUrl: string): void {
  installations.delete(baseUrl);
}

export async function loadInstallation(client: SiloClient, baseUrl: string): Promise<Installation> {
  const cached = installations.get(baseUrl);
  if (cached) return cached;
  const { data, response } = await client.GET('/api/v2/playback/capabilities', {});
  if (!data) throw new SessionError(response.status === 404 ? 'unsupported' : 'failed');
  const supported =
    data.state === 'available' &&
    data.allowed &&
    data.protocol_versions.includes(3) &&
    data.features.includes('sequenced_progress_v1') &&
    Boolean(data.installation_id);
  if (!supported || !data.installation_id) throw new SessionError('unsupported');
  const literalRemux =
    data.features.includes(HLS_VARIABLE_SUBSTITUTION) &&
    data.deliveries.includes('server_remux_hls');
  const known = {
    id: data.installation_id,
    trickplay: data.features.includes('trickplay_v1'),
    markerList: data.features.includes('marker_segments_v1'),
    activeQuality: data.features.includes('plan_active_quality_v1'),
    ...(literalRemux && { literalRemux }),
    ...(data.features.includes('dv8_base_layer_compatibility_ids_v1') && {
      dv8CompatibilityIds: true,
    }),
    ...(data.features.includes('watch_party_source_fallback_v1') && { partyFallback: true }),
  };
  installations.set(baseUrl, known);
  return known;
}

export type DolbyVisionMkv = 'dv8' | 'fixedHdr10Base' | null;

export interface WatchData {
  fileId: string;
  dolbyVisionMkv: DolbyVisionMkv;
  resume: number | null;
  heading: Heading;
  versions: Version[];
  item: Item;
  /** The title's merged subtitle settings, for choosing the subtitle to start with. */
  subtitles: SubtitleWatchFields;
}

function dolbyVisionMkv(file: S['WatchFileVersion'], fixedFile: boolean): DolbyVisionMkv {
  const track = file.video_tracks?.[0];
  if (
    file.container !== 'mkv' ||
    track?.dv_profile !== 8 ||
    track.dv_enhancement_layer !== 'none' ||
    track.dv_el_present
  )
    return null;
  // Without ID negotiation the claim covers every base layer on every selectable version.
  return fixedFile && track.dv_bl_compat_id_present && track.dv_bl_compat_id === 1
    ? 'fixedHdr10Base'
    : 'dv8';
}

export async function loadWatch(
  client: SiloClient,
  contentId: string,
  pickedFileId: string | undefined,
  /** The quality the playback starts with; asked only when there are files to choose from. */
  quality: () => Promise<string>,
): Promise<WatchData> {
  const { data, error, response } = await client.GET('/api/v2/watch/{id}', {
    params: { path: { id: contentId } },
  });
  if (!data) throw toApiError(error, response);
  // The file the viewer picked, else the one watched last, else the first within the quality in the
  // edition the server recommends.
  const wanted = pickedFileId ?? data.user_data?.last_file_id;
  const recommended = data.playback_variants?.[0]?.parts[0];
  const version =
    data.versions.find((v) => v.file_id === wanted) ??
    (data.versions.length > 1
      ? partVersion(recommended?.versions.length ? recommended : data, await quality())
      : data.versions[0]);
  if (!version) throw new SessionError('noFile');
  // One rule for every entry: the detail page's. A rewatch that stopped partway resumes too.
  const resume = resumePoint(data.user_data, version.duration_seconds);
  const heading: Heading = {
    title: data.title,
    ...(data.series_title ? { seriesTitle: data.series_title } : {}),
    ...(data.season_number !== undefined ? { seasonNumber: data.season_number } : {}),
    ...(data.episode_number !== undefined ? { episodeNumber: data.episode_number } : {}),
    ...(data.episode_labels ? { episodeLabels: data.episode_labels } : {}),
    ...(data.air_date ? { airDate: data.air_date } : {}),
  };
  const versions = data.versions.map((v) => ({
    fileId: v.file_id,
    trickplay: v.trickplay_available,
    chapters: toChapters(v.chapters),
    markers: {
      marker_segments: v.marker_segments,
      intro: v.intro,
      recap: v.recap,
      credits: v.credits,
      preview: v.preview,
    },
    videoCodec: v.codec_video,
    resolution: v.resolution,
    hdr: v.hdr,
    container: v.container,
    fileSize: v.file_size,
    bitrateKbps: v.bitrate,
    ...(v.edition_raw || v.edition_key ? { edition: v.edition_raw || v.edition_key } : {}),
    audioTracks: v.audio_tracks ?? [],
    subtitleTracks: v.subtitle_tracks ?? [],
    ...(v.effective_audio_track_index !== undefined
      ? { effectiveAudioIndex: v.effective_audio_track_index }
      : {}),
    ...(v.effective_audio_language ? { effectiveAudioLanguage: v.effective_audio_language } : {}),
  }));
  const item: Item = {
    isEpisode: data.type === 'episode',
    isMovie: data.type === 'movie',
    ...(data.series_id ? { seriesId: data.series_id } : {}),
    ...(data.year !== undefined ? { year: data.year } : {}),
  };
  const subtitles: SubtitleWatchFields = {
    effective_subtitle_mode: data.effective_subtitle_mode,
    effective_subtitle_language: data.effective_subtitle_language,
    effective_show_forced_subtitles: data.effective_show_forced_subtitles,
    effective_subtitle_track_signature: data.effective_subtitle_track_signature,
  };
  return {
    fileId: version.file_id,
    dolbyVisionMkv: dolbyVisionMkv(
      version,
      versions.length === 1 || version.file_id === pickedFileId,
    ),
    resume,
    heading,
    versions,
    item,
    subtitles,
  };
}

export interface DeviceProfile {
  capabilities: ClientCapabilities;
  context: PlaybackContext;
  nativeHlsFailed: boolean;
  nativeHls(plan: Plan): boolean;
}

/** What the device can play and the context it plays in, read from the TV. */
export async function readDeviceProfile(
  server: Installation,
  dolbyVisionMkv: DolbyVisionMkv,
  nativeHlsFailed = false,
): Promise<DeviceProfile> {
  const device = await collectProfileProbe();
  const native =
    dolbyVisionMkv && server.literalRemux && !nativeHlsFailed
      ? nativeDolbyVisionProbe(device)
      : null;
  const probe = native ?? device;
  const capabilities = buildClientCapabilities(probe);
  const context = buildPlaybackContext(probe, capabilities);
  if (native || nativeHlsFailed) {
    const direct = context.deliveries.original_http!;
    const hls = context.deliveries.hls!;
    const hdr = capabilities.hdr_details!;
    direct.hdr_details = {
      ...hdr,
      dolby_vision_profiles: hdr.dolby_vision_profiles.filter((p) => p !== 8),
      dolby_vision_profile_levels: hdr.dolby_vision_profile_levels?.filter((p) => p.profile !== 8),
    };
    // Without a delivery override the failed route would inherit DV8 from the display again.
    hls.hdr_details = native ? hdr : direct.hdr_details;
    if (native) {
      hls.features.push('native_hls_playback_v1');
    } else if (server.dv8CompatibilityIds || dolbyVisionMkv === 'fixedHdr10Base') {
      direct.validated_claims.push('client_dv8_base_layer_fallback_v1');
      if (server.dv8CompatibilityIds) direct.dv8_base_layer_compatibility_ids = [1];
    }
  }

  // The C1 requested segment zero even with mediaOption set to 81 s. Let hls.js start a
  // non-DV transcode at the right segment only when MSE accepted both output codecs.
  const mse = native && device.hlsJs ? buildPlaybackContext(device).deliveries.hls : null;
  return {
    capabilities,
    context,
    nativeHlsFailed,
    nativeHls(plan) {
      if (!native) return false;
      const recipe = plan.effective_recipe;
      return !(
        plan.delivery === 'server_transcode_hls' &&
        !plan.claims.video.dolby_vision &&
        mse?.video_codecs.includes(recipe.video_codec ?? '') &&
        mse.audio_decode_codecs.includes(recipe.audio_codec ?? '')
      );
    },
  };
}

export interface StartRequest {
  installationId: string;
  fileId: string;
  /** A file the viewer picked is the one to play, not one of its alternate versions. */
  pinnedFile: boolean;
  origin?: 'tv';
  /** See `PlayerRoom.preparation`. */
  preparation?: PartyPreparation;
  profileId: string;
  attemptId: string;
  quality: string;
  /** The profile's bitrate cap in kbit/s; null sends nothing. */
  bandwidthCapKbps?: number | null;
  /** The buffering-quality setting and whether the server knows it; absent = `always`, unknown. */
  buffering?: { feature: boolean; mode: BufferingMode };
  position: number;
  tracks: Tracks;
  capabilities: ClientCapabilities;
  context: PlaybackContext;
}

export function requestStart(client: SiloClient, start: StartRequest) {
  const buffering = start.buffering ?? { feature: false, mode: 'always' as const };
  return client.POST('/api/v2/playback/start', {
    body: {
      installation_id: start.installationId,
      protocol_version: 3,
      client_features: clientFeatures(CLIENT_FEATURES, buffering.feature),
      file_id: start.fileId,
      // A file the viewer picked is the one to play, not one of its alternate versions.
      ...(start.pinnedFile ? { allow_alternate_versions: false } : {}),
      ...(start.origin ? { origin: start.origin, progress_persistence: 'client' } : {}),
      watch_party_preparation: start.preparation,
      profile_id: start.profileId,
      playback_attempt_id: start.attemptId,
      quality_preference: start.quality,
      ...(start.bandwidthCapKbps != null ? { bandwidth_cap_kbps: start.bandwidthCapKbps } : {}),
      // A start carries no kept estimate: only the mode's learned-limit control.
      ...bufferingFields({ ...buffering, auto: start.quality === 'auto', keptKbps: null }),
      subtitle_fidelity_preference: 'compatible',
      start_position: start.position,
      // Left out unless the viewer picked one: then the server decides from the preferences.
      ...trackFields(start.tracks),
      client_capabilities: start.capabilities,
      client_playback_context: start.context,
    },
  });
}

/** What the server's answer to a start means for the session. */
export type StartOutcome =
  | { kind: 'playable'; plan: Plan; sessionId: string }
  | { kind: 'terminal'; message?: string; reason?: string }
  /** The server was replaced or restored: read its capabilities again, new attempt. */
  | { kind: 'installationChanged' }
  | { kind: 'failed'; reason: 'unsupported' | 'failed' };

type StartAnswer = Awaited<ReturnType<typeof requestStart>>;

/** The session the server made for a start; none when it refused or found no route. */
export function startedSession({ data }: StartAnswer): string | undefined {
  return data?.session_id ?? data?.playback_plan?.session_id;
}

export function interpretStart(answer: StartAnswer, retryInstallation: boolean): StartOutcome {
  const { data, error, response } = answer;
  if (!data) {
    const problem = toApiError(error, response);
    if (problem.code === 'installation_changed' && retryInstallation) {
      return { kind: 'installationChanged' };
    }
    return { kind: 'failed', reason: response.status === 426 ? 'unsupported' : 'failed' };
  }
  const sessionId = startedSession(answer);
  if (data.outcome === 'playable' && data.playback_plan && sessionId) {
    return { kind: 'playable', plan: data.playback_plan, sessionId };
  }
  return { kind: 'terminal', message: data.terminal?.message, reason: data.terminal?.reason };
}
